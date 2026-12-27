import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=3&test=1';

function watchErrors(page) {
    const errors = [];
    const dialogs = [];
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        dialog.dismiss();
    });
    return { errors, dialogs };
}

async function boot(page) {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
}

// Drive the real day clock into mid-game. Dispatches pause it, so each one is
// resolved before the next day is advanced.
async function reachMidGame(page, targetDay = 45) {
    for (let step = 0; step < targetDay + 20; step++) {
        const day = await page.evaluate(() => window.__astrolog.gameState.day);
        if (day >= targetDay) return day;
        await page.clock.runFor(5_000);
        const modal = page.locator('#event-modal');
        if (await modal.isVisible()) {
            await page.locator('[data-event-choice="B"]').click();
            await expect(modal).toBeHidden();
        }
    }
    throw new Error('mid-game day was not reached');
}

test('AS-LIVING: two rivals expand, contest lanes and report their strategies by Day 45', async ({
    page,
}) => {
    const { errors, dialogs } = watchErrors(page);
    await boot(page);
    const day = await reachMidGame(page);
    expect(day).toBeGreaterThanOrEqual(45);

    const state = await page.evaluate(() => {
        const game = window.__astrolog;
        const rivals = game.aiCompetitorManager.getAllAIPlayers();
        return {
            depots: Object.fromEntries(
                rivals.map((ai) => [ai.name, game.aiCompetitorManager.getAIDepotCount(ai)])
            ),
            strategies: Object.fromEntries(rivals.map((ai) => [ai.name, ai.strategy])),
            idle: rivals.reduce(
                (sum, ai) => sum + ai.vehicles.filter((v) => v.assignedRoute === null).length,
                0
            ),
            rivalRoutes: rivals.reduce(
                (sum, ai) => sum + ai.routes.filter((route) => route.active).length,
                0
            ),
            dashRows: game.renderer.legendRows().filter((row) => row.dash?.length > 0).length,
        };
    });

    expect(Object.keys(state.depots).sort()).toEqual(['Galactic Express', 'StarCorp Industries']);
    for (const count of Object.values(state.depots)) expect(count).toBeGreaterThanOrEqual(3);
    expect(state.strategies).toEqual({
        'StarCorp Industries': 'hub-contest',
        'Galactic Express': 'scout-blitz',
    });
    expect(state.rivalRoutes).toBeGreaterThan(0);
    expect(state.dashRows).toBeGreaterThanOrEqual(2);
    // Every purchased rival freighter is working a route, not sitting idle.
    expect(state.idle).toBe(0);

    // Prove the contest end to end at mid-game: give the player a lane that a
    // rival is about to take, let the rival assign it, then advance a day and
    // verify the throttled alert reaches an info toast. The route choice is
    // pinned only so the assertion is deterministic across seeds.
    const contest = await page.evaluate(() => {
        const game = window.__astrolog;
        const manager = game.aiCompetitorManager;
        const ai = manager.getAllAIPlayers()[0];
        const target = ai.routes.find((route) => route.active && route.path?.length > 1);
        if (!target) return null;
        const playerVehicle = game.vehicleManager.createVehicle();
        playerVehicle.assignedRoute = `e2e_player_${target.id}`;
        // Start from a clean alert gate so the contest is always observable.
        ai.lastAlertDay = null;
        game.routeManager.routes.push({
            vehicleId: playerVehicle.id,
            id: `e2e_player_${target.id}`,
            from: target.from,
            to: target.to,
            good: target.good,
            path: target.path,
            profit: target.profit,
            buyPrice: target.buyPrice,
            sellPrice: target.sellPrice,
            active: true,
            owner: 'player',
        });
        const vehicle = ai.vehicles.find((v) => v.assignedRoute);
        vehicle.assignedRoute = null;
        ai.routes = ai.routes.filter((route) => route !== target);
        const realFind = manager.findBestRoute;
        manager.findBestRoute = () => target;
        manager.evaluateAndCreateRoutes(ai);
        manager.findBestRoute = realFind;
        document.getElementById('toasts')?.replaceChildren();
        game.advanceDay();
        return {
            toasts: [...document.querySelectorAll('#toasts .toast-info')].map(
                (node) => node.textContent
            ),
        };
    });
    expect(contest, 'a live rival lane is needed for the contest check').not.toBeNull();
    expect(contest.toasts.some((message) => message.includes('contesting'))).toBe(true);

    // Keep the sidebar compact for the visual record: collapse the player's
    // own detail sections and let Rival Intelligence own the panel.
    await page.evaluate(() => {
        for (const id of ['section-routes', 'section-assets', 'section-management']) {
            document.getElementById(id).open = false;
        }
        const game = window.__astrolog;
        game.uiManager.setSelectedSystem(null);
        game.uiManager.updateAll();
        // Frame one of the live rival lanes so its dashed stroke is visible.
        const rival = game.aiCompetitorManager.getAllAIPlayers()[1];
        const route = rival.routes.find((r) => r.active && r.path?.length > 1);
        if (route) {
            const ends = route.path.map((id) => game.starSystemManager.getSystem(id));
            const midX = (ends[0].x + ends[ends.length - 1].x) / 2;
            const midY = (ends[0].y + ends[ends.length - 1].y) / 2;
            game.renderer.camera.zoom = 0.9;
            game.renderer.camera.x = 480 - midX * 0.9;
            game.renderer.camera.y = 300 - midY * 0.9;
            game.renderer.camera.targetX = game.renderer.camera.x;
            game.renderer.camera.targetY = game.renderer.camera.y;
        } else {
            game.renderer.camera.zoom = 0.55;
            game.renderer.camera.x = 0;
            game.renderer.camera.y = 0;
            game.renderer.camera.targetX = 0;
            game.renderer.camera.targetY = 0;
        }
        game.renderer.render();
    });
    await page.locator('#section-competitors summary').click();
    await expect(page.locator('#section-competitors')).toHaveJSProperty('open', true);
    await page.evaluate(() => {
        const panel = document.getElementById('ui-panel');
        panel.scrollTop = panel.scrollHeight;
    });
    const panel = await page.locator('#ai-competitors').textContent();
    expect(panel).toContain('Rival Intelligence');
    expect(panel).toContain('Hub Contest');
    expect(panel).toContain('Scout Blitz');
    expect(panel).toMatch(/Depots: [3-9]/);

    await shot(page, 'living-rivals-1280.png');

    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('AS-LIVING: rival intelligence stays compact at small viewports', async ({ page }) => {
    for (const viewport of [
        { width: 750, height: 342 },
        { width: 390, height: 844 },
    ]) {
        await page.setViewportSize(viewport);
        await boot(page);
        // The drawer handle overlays sidebar summaries at these sizes, so open
        // the section directly rather than fighting a compact-layout overlay.
        await page.locator('#section-competitors').evaluate((el) => {
            el.open = true;
        });
        const panel = page.locator('#ai-competitors');
        await expect(panel).toContainText('Rival Intelligence');
        const box = await panel.boundingBox();
        expect(box.x, `left edge at ${viewport.width}`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `right edge at ${viewport.width}`).toBeLessThanOrEqual(
            viewport.width + 1
        );
    }
});
