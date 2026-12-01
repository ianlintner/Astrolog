// First-run onboarding smoke: checklist, map planner, delivery floater and welcome persistence.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const URL = '/astrolog/?seed=42&test=1';
const screenshots = resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/screenshots');
mkdirSync(screenshots, { recursive: true });

async function waitForGame(page) {
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
}

test('first-run checklist, delivery floater, welcome once and New charter', async ({ page }) => {
    const dialogs = [];
    const pageErrors = [];
    page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        dialog.dismiss();
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.clock.install();
    await page.goto(URL);
    await waitForGame(page);

    // Fresh run: the welcome modal opens and Start dismisses it for good.
    const welcome = page.locator('#welcome-modal');
    await expect(welcome).toBeVisible();
    await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();
    // The help button still opens it on demand.
    await page.locator('#help-button').click();
    await expect(welcome).toBeVisible();
    await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();

    const checklist = page.locator('#onboarding-checklist');
    await expect(checklist).toBeVisible();
    await expect(checklist).toContainText('Charter: reach');
    await expect(checklist).toContainText('(0/4 complete)');
    const depotStep = checklist.locator('[data-step="depot"]');
    const routeStep = checklist.locator('[data-step="route"]');
    const deliveryStep = checklist.locator('[data-step="delivery"]');
    await expect(depotStep).toHaveClass(/pending/);

    // Buy a real depot through the UI to tick step 1.
    await page.evaluate(() => {
        const game = window.__astrolog;
        const target = game.starSystemManager.starSystems.find(
            (system) => game.gameState.getDepotCount(system.id) === 0
        );
        game.uiManager.setSelectedSystem(target);
    });
    await page.locator('#btn-buy-depot').click();
    await expect(depotStep).toHaveClass(/done/);
    await expect(checklist.locator('[data-step="depot"]')).toContainText('Place a depot');

    // A connected profitable pair, with depots at both ends, for the map planner.
    const pair = await page.evaluate(() => {
        const { starSystemManager, gameState } = window.__astrolog;
        for (const from of starSystemManager.starSystems) {
            for (const to of starSystemManager.starSystems) {
                if (from.id === to.id || !starSystemManager.findPath(from.id, to.id)) continue;
                for (const exp of from.exports) {
                    const imp = to.imports.find((good) => good.id === exp.id);
                    if (imp && imp.price > exp.price) return { from: from.id, to: to.id };
                }
            }
        }
        return null;
    });
    expect(pair, 'expected a connected profitable pair').not.toBeNull();

    const destination = await page.evaluate(({ from, to }) => {
        const { gameState, starSystemManager, renderer, canvas, uiManager } = window.__astrolog;
        for (const id of [from, to]) {
            if (gameState.getDepotCount(id) === 0) gameState.addDepot(id);
        }
        uiManager.setSelectedSystem(starSystemManager.getSystem(from));
        const system = starSystemManager.getSystem(to);
        renderer.centerCamera(system.x, system.y);
        const point = renderer.worldToScreen(system.x, system.y);
        const rect = canvas.getBoundingClientRect();
        return { x: rect.left + point.x, y: rect.top + point.y };
    }, pair);

    // Create a route via the map planner: Plan from here, click B, then Create.
    await page.locator('#btn-plan-from').click();
    await expect(page.locator('#route-preview')).toContainText('click the destination');
    await page.mouse.click(destination.x, destination.y);
    await expect(page.locator('#route-preview')).toContainText('days/trip');
    await page.locator('#btn-plan-create').click();
    await expect(routeStep).toHaveClass(/done/);
    await expect(checklist).toContainText('(2/4 complete)');
    await page.screenshot({ path: resolve(screenshots, 'ux-checklist-1280.png') });

    // The CSS pulse lasts 600 ms, shorter than one clock step: observe it at
    // the moment pulseCredits() fires rather than after runFor() finishes.
    await page.evaluate(() => {
        window.__pulseSeen = false;
        const ui = window.__astrolog.uiManager;
        const original = ui.pulseCredits.bind(ui);
        ui.pulseCredits = () => {
            original();
            if (document.getElementById('credits').classList.contains('credits-pulse')) {
                window.__pulseSeen = true;
            }
        };
    });

    // Advance the clock until the player-created route delivers. The renderer
    // counts every queued floater even if it is off-screen.
    let deliveryAt = null;
    for (let day = 0; day < 40; day += 1) {
        await page.clock.runFor(5000);
        const tick = await page.evaluate(() => ({
            floaters: window.__astrolog.renderer.totalDeliveryFloaters,
            done: window.__astrolog.onboarding.state.steps.delivery,
            pulse: window.__pulseSeen,
            day: window.__astrolog.gameState.day,
        }));
        if (tick.done && tick.floaters > 0) {
            deliveryAt = tick;
            break;
        }
    }
    expect(deliveryAt, 'expected a delivery on the player-created route').not.toBeNull();
    expect(deliveryAt.floaters).toBeGreaterThan(0);
    expect(deliveryAt.pulse, 'credits should pulse on the delivery tick').toBe(true);
    await expect(deliveryStep).toHaveClass(/done/);

    // Step 4 and the final hide: the checklist disappears once all four are done.
    await page.evaluate(() => {
        window.__astrolog.gameState.credits = 500000;
        window.__astrolog.uiManager.updateAll();
    });
    await page.locator('#btn-buy-vehicle').click();
    await expect(checklist).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.onboarding.state.completed)).toBe(true);

    // Save and reload: no welcome, no checklist for a returning player.
    await page.locator('#btn-save-game').click();
    await page.reload();
    await waitForGame(page);
    await expect(welcome).toBeHidden();
    await expect(checklist).toBeHidden();

    // New charter resets in place and shows the welcome again.
    await page.evaluate(() => window.__astrolog.newCharter());
    await expect(welcome).toBeVisible();
    await expect(checklist).toBeVisible();
    await expect(checklist.locator('[data-step="depot"]')).toHaveClass(/pending/);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
