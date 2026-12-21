import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

function watchPage(page) {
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
    return { errors, dialogs };
}

async function boot(page) {
    const watched = watchPage(page);
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    return watched;
}

// Give the existing test hooks a winning state for the active charter. The
// extra active route records are enough for the express route condition, and
// the seeded credits leave headroom for a day of upkeep.
async function forceWin(page) {
    await page.evaluate(async () => {
        const { BALANCE } = await import('/astrolog/src/modules/balance.js');
        const game = window.__astrolog;
        const template = game.routeManager.routes[0];
        const spareVehicleId = game.vehicleManager.vehicles[1].id;
        while (game.routeManager.getActiveRoutes().length < 3) {
            game.routeManager.routes.push({
                ...template,
                id: game.routeManager.routes.length + 100,
                vehicleId: spareVehicleId,
                active: true,
            });
        }
        game.gameState.credits = BALANCE.charters[game.charter.charterId].target + 100000;
    });
    await page.clock.runFor(5000);
}

test('charter selection: Express win copy, then Standard again', async ({ page }) => {
    const { errors, dialogs } = await boot(page);

    // The welcome step offers both charters, defaulting to Standard.
    await expect(page.locator('#welcome-modal')).toBeVisible();
    const options = page.locator('#charter-options [data-charter]');
    await expect(options).toHaveCount(2);
    // The first-run charter choice is not dismissible with Escape.
    await page.keyboard.press('Escape');
    await expect(page.locator('#welcome-modal')).toBeVisible();

    await expect(page.locator('[data-charter="standard"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#charter-target-text')).toHaveText('1 500 000');
    await expect(page.locator('[data-charter="standard"] .charter-difficulty')).toHaveText(
        'Recommended'
    );
    await expect(page.locator('[data-charter="express"] .charter-difficulty')).toHaveText(
        'Hard · Veteran'
    );
    await expect(page.locator('[data-charter="standard"] .charter-select')).toContainText(
        'SELECTED'
    );
    await expect(page.locator('[data-charter="express"] .charter-select')).toContainText('SELECT');

    await page.locator('[data-charter="express"]').click();
    await expect(page.locator('[data-charter="express"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-charter="express"] .charter-select')).toContainText(
        'SELECTED'
    );
    await expect(page.locator('[data-charter="standard"] .charter-select')).toContainText('SELECT');
    await expect(page.locator('#charter-target-text')).toHaveText('2 000 000');
    await expect(page.locator('#charter-days-text')).toHaveText('100');
    await expect(page.locator('#charter-goal-extra')).toContainText('3 active routes');
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();

    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe('express');
    await expect(page.locator('#charter-progress-text')).toContainText('2 000 000 cr');
    await expect(page.locator('#charter-progress-text')).toContainText('Day 1 / 100');

    await forceWin(page);
    let reason = page.locator('#charter-overlay #charter-result-reason');
    await expect(page.locator('#charter-overlay')).toBeVisible();
    await expect(reason).toContainText('2 000 000 credits on Day');
    await expect(reason).toContainText('active routes');

    await shot(page, 'content-charter2-win-1280.png');

    const saved = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('space-logistics-tycoon-save'))
    );
    expect(saved.version).toBe(6);
    expect(saved.charter.charterId).toBe('express');
    expect(saved.charter.status).toBe('won');
    expect(
        await page.evaluate(() => JSON.parse(localStorage.getItem('astrolog-best-express')))
    ).not.toBeNull();

    // A second charter can change shape: restart, choose Standard, force a win.
    await page.locator('#btn-charter-restart').click();
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await expect(page.locator('[data-charter="standard"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe('standard');
    await expect(page.locator('#charter-progress-text')).toContainText('1 500 000 cr');

    await forceWin(page);
    reason = page.locator('#charter-overlay #charter-result-reason');
    await expect(reason).toHaveText(/You reached 1\u00a0500\u00a0000 credits on Day \d+\./);
    await expect(reason).not.toContainText('active routes');
    expect(
        await page.evaluate(() => JSON.parse(localStorage.getItem('astrolog-best')))
    ).not.toBeNull();

    expect(errors, `console/page errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('charter selection: Express loss explains a missed route condition', async ({ page }) => {
    const { errors, dialogs } = await boot(page);
    await page.locator('[data-charter="express"]').click();
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();

    await page.evaluate(() => {
        const game = window.__astrolog;
        game.routeManager.routes = [];
        game.gameState.day = 99;
        game.gameState.credits = 2100000;
    });
    await page.clock.runFor(2 * 5000);
    const reason = page.locator('#charter-overlay #charter-result-reason');
    await expect(reason).toContainText('deadline');
    await expect(reason).toContainText('only had 0 active routes');
    await expect(reason).toContainText('needs 3');

    expect(errors, `console/page errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('Help mid-game keeps the current charter and does not wipe progress', async ({ page }) => {
    const { errors, dialogs } = await boot(page);
    await page.locator('[data-charter="express"]').click();
    await page.locator('#welcome-modal .start-button').click();

    // Play a day, then open Help. The picker is locked in this mode.
    await page.clock.runFor(5000);
    const before = await page.evaluate(() => ({
        charter: window.__astrolog.charter.charterId,
        day: window.__astrolog.gameState.day,
        routes: window.__astrolog.routeManager.routes.length,
        credits: window.__astrolog.gameState.credits,
    }));
    expect(before.charter).toBe('express');
    expect(before.day).toBe(2);

    await page.locator('#help-button').click();
    const welcome = page.locator('#welcome-modal');
    await expect(welcome).toBeVisible();
    await expect(page.locator('#charter-options')).toBeHidden();
    await expect(page.locator('#charter-target-text')).toHaveText('2 000 000');
    await expect(welcome.locator('#welcome-start')).toContainText('CLOSE HELP');
    await expect(page.locator('#welcome-esc-hint')).toBeVisible();
    const saveBefore = await page.evaluate(() =>
        localStorage.getItem('space-logistics-tycoon-save')
    );

    // Escape dismisses Help without touching the save, charter or game state.
    await page.keyboard.press('Escape');
    await expect(welcome).toBeHidden();
    const after = await page.evaluate(() => ({
        charter: window.__astrolog.charter.charterId,
        day: window.__astrolog.gameState.day,
        routes: window.__astrolog.routeManager.routes.length,
        credits: window.__astrolog.gameState.credits,
    }));
    expect(after).toEqual(before);
    expect(await page.evaluate(() => localStorage.getItem('space-logistics-tycoon-save'))).toBe(
        saveBefore
    );

    expect(errors, `console/page errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('Express loss short on both conditions does not claim the target was reached', async ({
    page,
}) => {
    const { errors, dialogs } = await boot(page);
    await page.locator('[data-charter="express"]').click();
    await page.locator('#welcome-modal .start-button').click();

    await page.evaluate(() => {
        const game = window.__astrolog;
        game.routeManager.routes = [];
        game.gameState.day = 99;
        game.gameState.credits = 500000;
    });
    await page.clock.runFor(2 * 5000);
    const reason = page.locator('#charter-overlay #charter-result-reason');
    await expect(reason).toContainText('the target was not reached');
    await expect(reason).not.toContainText('you reached');

    expect(errors, `console/page errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});
