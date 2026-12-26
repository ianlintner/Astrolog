import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';

const URL = '/astrolog/?seed=42&test=1';

test('freighter drawn position glides between day ticks without changing state', async ({
    page,
}) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();

    // Create one active player route directly through the game APIs: enough
    // for a deterministic drawn point without depending on UI crop/coords.
    const routeId = await page.evaluate(() => {
        const game = window.__astrolog;
        const { starSystemManager, gameState, vehicleManager, routeManager } = game;
        const systems = starSystemManager.starSystems;
        for (const from of systems) {
            for (const to of systems) {
                if (from.id === to.id || !starSystemManager.findPath(from.id, to.id)) continue;
                for (const exp of from.exports) {
                    const imp = to.imports.find((good) => good.id === exp.id);
                    if (!imp || imp.price <= exp.price) continue;
                    if (gameState.getDepotCount(from.id) === 0) gameState.addDepot(from.id);
                    if (gameState.getDepotCount(to.id) === 0) gameState.addDepot(to.id);
                    const vehicle = vehicleManager.getAvailableVehicles()[0];
                    if (!vehicle) return null;
                    const result = routeManager.createRoute(from.id, to.id, exp.id, vehicle.id);
                    if (!result.success) continue;
                    const route = routeManager.routes.find(
                        (r) => r.active && r.vehicleId === vehicle.id
                    );
                    if (route) {
                        game.uiManager.updateAll();
                        return route.id;
                    }
                }
            }
        }
        return null;
    });
    expect(routeId, 'expected to create a player route').not.toBeNull();

    // Step to the next real day tick, so both samples land inside one day. How
    // much of the first day passed before the clock froze depends on load time.
    const currentDay = () => page.evaluate(() => window.__astrolog.gameState.day);
    const loadedDay = await currentDay();
    for (let step = 0; step < 60 && (await currentDay()) === loadedDay; step++) {
        await page.clock.runFor(100);
    }
    const start = { day: await currentDay() };
    expect(start.day).toBe(loadedDay + 1);

    const sample = () =>
        page.evaluate(() => {
            const game = window.__astrolog;
            const entry = [...game.renderer.lastVehiclePoints.entries()][0];
            return {
                day: game.gameState.day,
                progress: game.renderer.dayProgress,
                vehicleId: entry?.[0],
                point: entry?.[1],
                simPosition: entry ? game.vehicleManager.getVehicle(entry[0])?.position : null,
            };
        });

    await page.clock.runFor(1000);
    const first = await sample();
    await page.clock.runFor(2000);
    const second = await sample();

    expect(first.day).toBe(start.day);
    expect(second.day).toBe(first.day);
    expect(first.vehicleId).toBeDefined();
    expect(second.vehicleId).toBe(first.vehicleId);
    expect(first.progress).toBeGreaterThan(0);
    expect(second.progress).toBeGreaterThan(first.progress);
    expect(second.progress).toBeLessThan(1);
    expect(second.simPosition).toBe(first.simPosition);
    expect(
        Math.hypot(second.point.x - first.point.x, second.point.y - first.point.y)
    ).toBeGreaterThan(0);

    expect(consoleErrors, `console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
