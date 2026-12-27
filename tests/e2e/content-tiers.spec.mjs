import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

async function boot(page) {
    const errors = [];
    const dialogs = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        dialog.dismiss();
    });
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    // Autosave must not race the explicit Save click below.
    await page.evaluate(() => clearInterval(window.__astrolog.autoSaveInterval));
    return { errors, dialogs };
}

test('tier buy panel: trade-off readout, scout purchase, liner failure and saved choice', async ({
    page,
}) => {
    const { errors, dialogs } = await boot(page);
    const options = page.locator('#vehicle-tier-options [data-tier]');
    // Three permanent tiers plus the new one-time starter courier offer.
    await expect(options).toHaveCount(4);
    await expect(page.locator('#vehicle-tier-options [data-tier="starter"]')).toBeVisible();
    await expect(page.locator('#vehicle-tier-options [data-tier="hauler"]')).toHaveAttribute(
        'aria-pressed',
        'true'
    );

    // Every number on the panel is derived from balance.js.
    const expected = await page.evaluate(async () => {
        const { BALANCE } = await import('/astrolog/src/modules/balance.js');
        const { tierTradeoffs } = await import('/astrolog/src/modules/TierBuyPanel.js');
        return tierTradeoffs().map((row) => ({
            ...row,
            matches: row.cost === BALANCE.vehicleTiers[row.id].cost,
        }));
    });
    for (const row of expected) {
        await expect(page.locator(`[data-tier-row="${row.id}"]`)).toContainText(row.label);
        await expect(page.locator(`[data-tier-row="${row.id}"]`)).toContainText(row.capacity + 'u');
        expect(row.matches, `balance.js cost for ${row.id}`).toBe(true);
    }
    await expect(page.locator('#vehicle-tier-tradeoff')).toContainText('cr/day');
    await expect(page.locator('#btn-buy-vehicle')).toContainText('240 000');
    // The panel scrolls at 720px: bring the shop into view for the committed capture.
    await page.locator('#btn-buy-vehicle').scrollIntoViewIfNeeded();
    await shot(page, 'content-tiers-1280.png');

    // Selecting a tier retitles the button and re-highlights the trade-off row.
    await page.locator('[data-tier="scout"]').first().click();
    await expect(page.locator('[data-tier="scout"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-tier-row="scout"]')).toHaveClass(/tier-row-selected/);
    await expect(page.locator('#btn-buy-vehicle')).toContainText('230 000');
    await expect(page.locator('#btn-buy-vehicle')).toHaveAttribute(
        'title',
        'Cost: 230 000 credits'
    );

    // The test harness starts nearly broke; fund the shop so the tier choice
    // is the only constraint on this purchase.
    await page.evaluate(() => {
        window.__astrolog.gameState.credits = 1_000_000;
        window.__astrolog.uiManager.updateAll();
    });
    const before = await page.evaluate(() => ({
        credits: window.__astrolog.gameState.credits,
        fleet: window.__astrolog.vehicleManager.getCount(),
    }));
    await page.locator('#btn-buy-vehicle').click();
    const after = await page.evaluate(() => ({
        credits: window.__astrolog.gameState.credits,
        fleet: window.__astrolog.vehicleManager.getCount(),
        tier: window.__astrolog.vehicleManager.vehicles.at(-1).tier,
    }));
    const scoutCost = expected.find((row) => row.id === 'scout').cost;
    expect(after.credits).toBe(before.credits - scoutCost);
    // The one-time offer is retired as soon as the fleet leaves the starter size.
    await expect(page.locator('#vehicle-tier-options [data-tier="starter"]')).toBeHidden();
    expect(after.fleet).toBe(before.fleet + 1);
    expect(after.tier).toBe('scout');
    await expect(page.locator('#vehicle-list')).toContainText('Scout');

    // A purchase the player cannot afford uses the existing error toast, not a dialog.
    await page.evaluate(() => {
        window.__astrolog.gameState.credits = 1000;
        window.__astrolog.uiManager.updateAll();
    });
    await page.locator('[data-tier="liner"]').first().click();
    await expect(page.locator('#btn-buy-vehicle')).toContainText('480 000');
    await expect(page.locator('#btn-buy-vehicle')).toHaveClass(/tier-unaffordable/);
    const broke = await page.evaluate(() => window.__astrolog.vehicleManager.getCount());
    await page.locator('#btn-buy-vehicle').click();
    await expect(page.locator('.toast-error')).toContainText('Not enough credits!');
    expect(await page.evaluate(() => window.__astrolog.vehicleManager.getCount())).toBe(broke);

    // Save/reload keeps the selected tier, even when it is unaffordable.
    await page.locator('#btn-save-game').click();
    const persisted = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('space-logistics-tycoon-save'))
    );
    expect(persisted.selectedTier).toBe('liner');
    await page.reload();
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('[data-tier="liner"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#btn-buy-vehicle')).toContainText('480 000');

    expect(errors, `console/page errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});
