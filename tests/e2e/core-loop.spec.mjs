import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

test('core loop: seed, build a route, advance time, save and reset', async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    const failedRequests = [];
    const dialogs = [];

    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('requestfailed', (request) =>
        failedRequests.push(`${request.method()} ${request.url()} ${request.failure()?.errorText}`)
    );
    page.on('response', (response) => {
        if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`);
    });
    // Any native dialog is a regression: record and dismiss it so the test can
    // still finish while the final assertion reports what fired.
    page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        dialog.dismiss();
    });

    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );

    // The installed clock otherwise keeps running in real time, so a day could
    // tick between a snapshot and the Save click or reload checks further down.
    // Frozen, only the runFor() below advances the game.
    await freezeClock(page);

    const welcome = page.locator('#welcome-modal');
    await expect(welcome).toBeVisible();
    await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();

    // Centre the map on the starting depot so a route to it has both ends on screen.
    await page.evaluate(() => {
        const { starSystemManager, gameState, renderer } = window.__astrolog;
        const depot = starSystemManager.starSystems.find((s) => gameState.getDepotCount(s.id) > 0);
        renderer.centerCamera(depot.x, depot.y);
    });

    // Find a system with a profitable route to an existing depot that is also on screen.
    const plan = await page.evaluate(() => {
        const game = window.__astrolog;
        const { starSystemManager, gameState, renderer, canvas } = game;
        const rect = canvas.getBoundingClientRect();
        const depotIds = starSystemManager.starSystems
            .filter((sys) => gameState.getDepotCount(sys.id) > 0)
            .map((sys) => sys.id);
        const candidates = [];

        for (const system of starSystemManager.starSystems) {
            const screen = renderer.worldToScreen(system.x, system.y);
            const point = { x: rect.left + screen.x, y: rect.top + screen.y };
            const onScreen = (p) =>
                p.x >= 10 && p.y >= 10 && p.x <= rect.right - 10 && p.y <= rect.bottom - 10;
            if (!onScreen(point)) continue;
            for (const depotId of depotIds) {
                const depot = starSystemManager.getSystem(depotId);
                const depotScreen = renderer.worldToScreen(depot.x, depot.y);
                const toPoint = { x: rect.left + depotScreen.x, y: rect.top + depotScreen.y };
                if (depotId === system.id || !onScreen(toPoint)) continue;
                for (const exportGood of system.exports) {
                    const importGood = depot.imports.find((good) => good.id === exportGood.id);
                    if (
                        importGood &&
                        importGood.price > exportGood.price &&
                        starSystemManager.findPath(system.id, depotId)
                    ) {
                        candidates.push({
                            systemId: system.id,
                            systemName: system.name,
                            from: system.id,
                            to: depotId,
                            good: exportGood.id,
                            profit: importGood.price - exportGood.price,
                            point,
                            toPoint,
                        });
                    }
                }
            }
        }
        candidates.sort((a, b) => b.profit - a.profit);
        return candidates[0] || null;
    });
    expect(plan, 'expected a visible system with a profitable route to a depot').not.toBeNull();

    await page.mouse.click(plan.point.x, plan.point.y);
    await expect(page.locator('#selected-system')).toContainText(plan.systemName);

    await page.locator('#btn-buy-depot').click();
    expect(
        await page.evaluate((id) => window.__astrolog.gameState.getDepotCount(id), plan.systemId)
    ).toBe(1);
    await expect(
        page.locator('.toast-success').filter({ hasText: 'Depot purchased' })
    ).toContainText('Depot purchased');
    await shot(page, 'ux-toast-1280.png');

    const spareVehicleId = await page.evaluate(
        () => window.__astrolog.vehicleManager.getAvailableVehicles()[0].id
    );
    // Plan on the map only: origin is already selected, so Plan from here, then click B.
    await page.locator('#btn-plan-from').click();
    await expect(page.locator('#route-preview')).toContainText('click the destination');
    await page.mouse.click(plan.toPoint.x, plan.toPoint.y);
    const preview = page.locator('#route-preview');
    await expect(preview).toContainText('days/trip');
    const netPerDay = await preview.locator('.plan-net-day').first().textContent();
    expect(parseInt(netPerDay.replace(/\s/g, ''), 10)).toBeGreaterThan(0);
    // The prospective headline must use the same basis as the HUD's Daily
    // Income (net): current net plus the displayed delta, with no hidden
    // warehouse bonus mixed in.
    const headline = await page.evaluate(() => ({
        hudNet: parseInt(
            document.getElementById('daily-income').textContent.replace(/[^\d-]/g, ''),
            10
        ),
        delta: parseInt(
            document.querySelector('.plan-delta-day').textContent.replace(/[^\d-]/g, ''),
            10
        ),
        note: document.getElementById('plan-prospective').textContent,
    }));
    const expectedNet = headline.hudNet + headline.delta;
    expect(headline.note).toContain(expectedNet.toLocaleString('en-US').replace(/,/g, '\u00a0'));
    expect(await page.evaluate(() => window.__astrolog.renderer.plan?.path.length)).toBeGreaterThan(
        1
    );
    await expect(page.locator('#btn-plan-create')).toBeEnabled();
    await preview.scrollIntoViewIfNeeded();
    const box = await preview.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    await shot(page, 'ux-planner-1280.png');
    await page.locator('#btn-plan-create').click();
    await expect(page.locator('#route-count')).toHaveText('2');
    await expect(
        page.locator('.toast-success').filter({ hasText: /Route created:/ })
    ).toBeVisible();
    await expect(preview).toBeHidden();
    await expect(page.locator('#route-list')).toContainText('Net/day:');

    const readStats = () =>
        page.evaluate(() => ({
            day: window.__astrolog.gameState.day,
            credits: window.__astrolog.gameState.credits,
        }));
    const before = await readStats();
    await page.clock.runFor(60_000);
    const after = await readStats();
    expect(after.day).toBeGreaterThanOrEqual(12);
    expect(after.credits).toBeGreaterThan(before.credits);
    await expect(page.locator('#day')).toHaveText(String(after.day));

    // Closing a route drops it from the list and frees its freighter.
    const routeId = await page.evaluate(
        (id) =>
            window.__astrolog.routeManager.routes.find((r) => r.active && r.vehicleId === id).id,
        spareVehicleId
    );
    await page.locator(`[data-close-route="${routeId}"]`).click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#confirm-modal')).toBeHidden();
    await expect(page.locator('#route-count')).toHaveText('2');

    await page.locator(`[data-close-route="${routeId}"]`).click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await shot(page, 'ux-confirm-1280.png');
    await page.locator('#confirm-ok').click();
    await expect(page.locator('#confirm-modal')).toBeHidden();
    await expect(page.locator('#route-count')).toHaveText('1');
    await expect(page.locator('#vehicle-list')).toContainText('Status: Idle');
    expect(
        await page.evaluate(
            (id) => window.__astrolog.vehicleManager.getVehicle(id).assignedRoute,
            spareVehicleId
        )
    ).toBeNull();

    // The 60-second advance also triggers autosaves, so remove the autosaved
    // entry and stop the interval: this must prove the Save button itself works.
    await page.evaluate(() => {
        clearInterval(window.__astrolog.autoSaveInterval);
        localStorage.removeItem('space-logistics-tycoon-save');
    });
    expect(
        await page.evaluate(() => localStorage.getItem('space-logistics-tycoon-save'))
    ).toBeNull();

    await page.locator('#btn-save-game').click();
    const persisted = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('space-logistics-tycoon-save'))
    );
    expect(persisted?.version).toBe(7);
    expect(persisted?.gameState?.day).toBe(after.day);
    expect(persisted?.gameState?.credits).toBe(after.credits);

    const saved = await readStats();
    await page.reload();
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    expect(await readStats()).toEqual(saved);

    // A saved game must never reopen the welcome overlay.
    const welcomeAfterReload = page.locator('#welcome-modal');
    await expect(welcomeAfterReload).toBeHidden();

    await page.locator('#btn-reset-game').click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.locator('#confirm-cancel').click();
    await expect(page.locator('#confirm-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBe(after.day);

    await page.locator('#btn-reset-game').click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.locator('#confirm-ok').click();
    // waitForFunction's default rAF polling stalls under a paused Playwright
    // clock; use a timer poll so the post-reset reload is observed reliably.
    await page.waitForFunction(() => window.__astrolog?.gameState?.day === 1, null, {
        polling: 100,
    });
    await expect(page.locator('#day')).toHaveText('1');

    // The smoke server must survive malformed URL encoding and keep serving.
    expect((await page.request.get('/astrolog/%ZZ')).status()).toBe(404);
    expect((await page.request.get('/astrolog/')).status()).toBe(200);

    expect(consoleErrors, `console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(failedRequests, `failed requests: ${failedRequests.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('manual route form inside <details> still creates a route', async ({ page }) => {
    const dialogs = [];
    page.on('dialog', (dialog) => {
        dialogs.push(dialog.message());
        dialog.dismiss();
    });
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    // A day tick re-renders the dropdowns and can reset a half-made selection.
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();

    // Give a profitable pair depots at both ends, then use only the dropdowns.
    const pair = await page.evaluate(() => {
        const game = window.__astrolog;
        const { starSystemManager, gameState } = game;
        for (const from of starSystemManager.starSystems) {
            for (const to of starSystemManager.starSystems) {
                if (from.id === to.id || !starSystemManager.findPath(from.id, to.id)) continue;
                for (const exp of from.exports) {
                    const imp = to.imports.find((good) => good.id === exp.id);
                    if (imp && imp.price > exp.price) {
                        for (const id of [from.id, to.id]) {
                            if (gameState.getDepotCount(id) === 0) gameState.addDepot(id);
                        }
                        game.uiManager.updateAll();
                        return { from: from.id, to: to.id, good: exp.id };
                    }
                }
            }
        }
        return null;
    });
    expect(pair, 'expected a profitable pair of systems').not.toBeNull();

    const details = page.locator('#route-form-advanced');
    await expect(details).not.toHaveJSProperty('open', true);
    await details.locator('summary').click();
    await page.locator('#route-from').selectOption(String(pair.from));
    await page.locator('#route-to').selectOption(String(pair.to));
    await page.locator('#route-good').selectOption(pair.good);
    const vehicleId = await page.evaluate(
        () => window.__astrolog.vehicleManager.getAvailableVehicles()[0].id
    );
    await page.locator('#route-vehicle').selectOption(String(vehicleId));
    await page.locator('#btn-create-route').click();
    await expect(page.locator('#route-count')).toHaveText('2');
    await expect(
        page.locator('.toast-success').filter({ hasText: /Route created:/ })
    ).toBeVisible();
    expect(dialogs).toEqual([]);
});

test('best trades from here and hover tooltip on the map', async ({ page }) => {
    const dialogs = [];
    const pageErrors = [];
    page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        dialog.dismiss();
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    // A day tick re-renders the best-trades list under the hover and click steps.
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();

    // The starting system is selected at boot: its best trades render once.
    const best = page.locator('#best-trades');
    await expect(best).toBeVisible();
    const rowCount = await best.locator('.best-trade-row').count();
    expect(rowCount).toBeGreaterThanOrEqual(1);
    expect(rowCount).toBeLessThanOrEqual(3);

    const enabledPlan = best.locator('[data-plan-to]:not([disabled])').first();
    await expect(enabledPlan).toBeVisible();
    const destId = Number(await enabledPlan.getAttribute('data-plan-to'));
    const destName = await page.evaluate(
        (id) => window.__astrolog.starSystemManager.getSystem(id).name,
        destId
    );
    await enabledPlan.click();
    const preview = page.locator('#route-preview');
    await expect(preview).toBeVisible();
    await expect(preview).toContainText(destName);
    await expect(preview).toContainText('days/trip');
    await page.locator('#btn-plan-cancel').click();
    await expect(preview).toBeHidden();

    const hover = await page.evaluate(() => {
        const { starSystemManager, gameState, renderer, canvas } = window.__astrolog;
        const depot = starSystemManager.starSystems.find(
            (system) => gameState.getDepotCount(system.id) > 0
        );
        renderer.centerCamera(depot.x, depot.y);
        const screen = renderer.worldToScreen(depot.x, depot.y);
        const rect = canvas.getBoundingClientRect();

        // Find a screen point with no star under it for the hide assertion.
        let empty = null;
        for (let y = 12; y < rect.height - 12 && !empty; y += 20) {
            for (let x = 12; x < rect.width - 12; x += 20) {
                const world = renderer.screenToWorld(x, y);
                if (!renderer.findSystemAtPosition(world.x, world.y)) {
                    empty = { x: rect.left + x, y: rect.top + y };
                    break;
                }
            }
        }
        return {
            name: depot.name,
            x: rect.left + screen.x,
            y: rect.top + screen.y,
            empty,
        };
    });
    expect(hover.empty, 'expected an empty screen point').not.toBeNull();

    const tooltip = page.locator('#tooltip');
    await page.mouse.move(hover.x, hover.y);
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(hover.name);
    await expect(tooltip).toContainText('Port Slots');
    await expect(tooltip).toContainText('Best:');
    await shot(page, 'ux-best-trades-1280.png');

    await page.mouse.move(hover.empty.x, hover.empty.y);
    await expect(tooltip).toBeHidden();
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
