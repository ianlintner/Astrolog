import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

// On this seed StarCorp moves onto the starter lane before Day 45 on its own.
const URL = '/astrolog/?seed=2&test=1';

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

// Keep every info toast with the day it appeared; they leave after 3 seconds.
async function recordNotices(page) {
    await page.evaluate(() => {
        window.__notices = [];
        new MutationObserver((changes) => {
            for (const node of changes.flatMap((change) => [...change.addedNodes])) {
                if (!node.classList?.contains('toast-info')) continue;
                window.__notices.push({
                    day: window.__astrolog.gameState.day,
                    text: node.textContent,
                });
            }
        }).observe(document.body, { childList: true, subtree: true });
    });
}

test('AS-LIVING: two rivals expand, contest lanes and report their strategies by Day 45', async ({
    page,
}) => {
    const { errors, dialogs } = watchErrors(page);
    await boot(page);
    await recordNotices(page);
    const startMargin = await page.evaluate(
        () => window.__astrolog.routeManager.getActiveRoutes()[0].effectiveProfit
    );
    const day = await reachMidGame(page);
    expect(day).toBeGreaterThanOrEqual(45);

    const state = await page.evaluate(() => {
        const game = window.__astrolog;
        const manager = game.aiCompetitorManager;
        const rivals = manager.getAllAIPlayers();
        const key = (route) => `${route.from}>${route.to}:${route.good}`;
        const starter = game.routeManager.getActiveRoutes()[0];
        const contest = rivals[0].routes.find((r) => r.active && key(r) === key(starter));
        return {
            depots: Object.fromEntries(rivals.map((ai) => [ai.name, manager.getAIDepotCount(ai)])),
            strategies: Object.fromEntries(rivals.map((ai) => [ai.name, ai.strategy])),
            idle: rivals.reduce(
                (sum, ai) => sum + ai.vehicles.filter((v) => v.assignedRoute === null).length,
                0
            ),
            rivalRoutes: rivals.map((ai) => ai.routes.filter((route) => route.active).length),
            starCorpFleet: rivals[0].vehicles.length,
            dashRows: game.renderer.legendRows().filter((row) => row.dash?.length > 0).length,
            contest: contest ? key(contest) : null,
            starter: key(starter),
            margin: starter.effectiveProfit,
            lane: [starter.from, starter.to].map((id) => manager.systemName(id)).join(' → '),
            notices: window.__notices,
        };
    });

    expect(Object.keys(state.depots).sort()).toEqual(['Galactic Express', 'StarCorp Industries']);
    for (const count of Object.values(state.depots)) expect(count).toBeGreaterThanOrEqual(3);
    expect(state.strategies).toEqual({
        'StarCorp Industries': 'hub-contest',
        'Galactic Express': 'scout-blitz',
    });
    for (const routes of state.rivalRoutes) expect(routes).toBeGreaterThan(0);
    expect(state.starCorpFleet, 'StarCorp buys more freighters').toBeGreaterThan(1);
    expect(state.dashRows).toBeGreaterThanOrEqual(2);
    // Every purchased rival freighter is working a route, not sitting idle.
    expect(state.idle).toBe(0);

    // The contest is StarCorp's own choice: the test only let the days pass. The
    // player's margin drops and one notice names the lane.
    expect(state.contest, 'StarCorp runs the starter lane').toBe(state.starter);
    expect(state.margin).toBeLessThan(startMargin);
    const contests = state.notices.filter(({ text }) => text.includes('contesting'));
    expect(contests.map(({ text }) => text)).toEqual([
        `StarCorp Industries is now contesting your ${state.lane} lane.`,
    ]);
    // Each rival speaks at most once every ten days.
    for (const name of Object.keys(state.depots)) {
        const days = state.notices.filter(({ text }) => text.startsWith(name)).map((n) => n.day);
        expect(days.length, `${name} reported its expansion`).toBeGreaterThan(0);
        for (let i = 1; i < days.length; i++) {
            expect(days[i] - days[i - 1]).toBeGreaterThanOrEqual(10);
        }
    }

    // Keep the sidebar compact for the visual record: collapse the player's
    // own detail sections and let Rival Intelligence own the panel.
    await page.evaluate(() => {
        for (const id of ['section-routes', 'section-assets', 'section-management']) {
            document.getElementById(id).open = false;
        }
        const game = window.__astrolog;
        game.uiManager.setSelectedSystem(null);
        game.uiManager.updateAll();
        // Frame every rival lane in the map area left of the sidebar.
        const stars = game.aiCompetitorManager
            .getAllAIPlayers()
            .flatMap((ai) => ai.routes.filter((r) => r.active).flatMap((r) => r.path))
            .map((id) => game.starSystemManager.getSystem(id));
        const [xs, ys] = [stars.map((star) => star.x), stars.map((star) => star.y)];
        const [left, right] = [Math.min(...xs), Math.max(...xs)];
        const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
        const { camera } = game.renderer;
        camera.zoom = Math.min(1.2, 640 / (right - left), 460 / (bottom - top));
        camera.x = 500 - ((left + right) / 2) * camera.zoom;
        camera.y = 370 - ((top + bottom) / 2) * camera.zoom;
        camera.targetX = camera.x;
        camera.targetY = camera.y;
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
