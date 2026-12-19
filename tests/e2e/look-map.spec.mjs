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

async function startGame(page) {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    // Exact-day assertions below: only runFor() may advance the game.
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
}

// Pick a profitable, on-screen origin -> owned-depot pair using the same map
// geometry the player clicks through in core-loop.spec.mjs.
async function findPlan(page) {
    return page.evaluate(() => {
        const { starSystemManager, gameState, renderer, canvas } = window.__astrolog;
        const rect = canvas.getBoundingClientRect();
        const onScreen = (point) =>
            point.x >= 10 &&
            point.y >= 10 &&
            point.x <= rect.right - 10 &&
            point.y <= rect.bottom - 10;
        const screen = (system) => {
            const point = renderer.worldToScreen(system.x, system.y);
            return { x: rect.left + point.x, y: rect.top + point.y };
        };
        const depotIds = starSystemManager.starSystems
            .filter((system) => gameState.getDepotCount(system.id) > 0)
            .map((system) => system.id);
        const candidates = [];

        for (const system of starSystemManager.starSystems) {
            const point = screen(system);
            if (!onScreen(point)) continue;
            for (const depotId of depotIds) {
                if (depotId === system.id) continue;
                const depot = starSystemManager.getSystem(depotId);
                const toPoint = screen(depot);
                if (!onScreen(toPoint)) continue;
                for (const exportGood of system.exports) {
                    const importGood = depot.imports.find((good) => good.id === exportGood.id);
                    if (
                        importGood &&
                        importGood.price > exportGood.price &&
                        starSystemManager.findPath(system.id, depotId)
                    ) {
                        candidates.push({
                            id: system.id,
                            name: system.name,
                            to: depotId,
                            toPoint,
                            point,
                        });
                    }
                }
            }
        }
        return candidates[0] || null;
    });
}

test('map art: parallax, glow, markers, labels and good-coloured routes at 1280x720', async ({
    page,
}) => {
    const { errors, dialogs } = watchPage(page);
    await startGame(page);
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });

    await page.evaluate(() => {
        const { starSystemManager, gameState, renderer } = window.__astrolog;
        const depot = starSystemManager.starSystems.find(
            (system) => gameState.getDepotCount(system.id) > 0
        );
        renderer.centerCamera(depot.x, depot.y);
    });

    const plan = await findPlan(page);
    expect(plan, 'expected a visible profitable pair').not.toBeNull();
    await page.mouse.click(plan.point.x, plan.point.y);
    await expect(page.locator('#selected-system')).toContainText(plan.name);
    await page.locator('#btn-buy-depot').click();
    await page.locator('#btn-plan-from').click();
    await page.mouse.click(plan.toPoint.x, plan.toPoint.y);
    await expect(page.locator('#route-preview')).toContainText('days/trip');
    await page.locator('#btn-plan-create').click();
    await expect(page.locator('#route-count')).toHaveText('2');

    await page.clock.runFor(60_000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBeGreaterThanOrEqual(12);

    const art = await page.evaluate(() => {
        const game = window.__astrolog;
        const renderer = game.renderer;
        const before = renderer.camera.x;
        renderer.panCamera(100, 0);
        return {
            layers: renderer.starfield.layers.length,
            parallaxFactors: renderer.starfield.layers.map((layer) => layer.factor),
            glows: renderer.glowCache.size,
            rivalMarkers: renderer.rivalSystems.size,
            activeGoods: game.routeManager.routes
                .filter((route) => route.active)
                .map((r) => r.good),
            panMoved: renderer.camera.x !== before,
            scrollWidth: document.documentElement.scrollWidth,
        };
    });
    expect(art.layers, 'expected three parallax star layers').toBe(3);
    expect(art.parallaxFactors[0]).toBeLessThan(art.parallaxFactors[2]);
    expect(art.glows, 'expected cached star glow gradients').toBeGreaterThan(0);
    expect(art.rivalMarkers, 'expected rival depot markers').toBeGreaterThan(0);
    expect(art.activeGoods.length).toBeGreaterThanOrEqual(2);
    expect(art.panMoved).toBe(true);
    expect(art.scrollWidth).toBeLessThanOrEqual(1280);

    const fold = await page.evaluate(() =>
        ['charter-hud', 'btn-plan-from'].map((id) => {
            const box = document.getElementById(id).getBoundingClientRect();
            return { id, bottom: box.bottom };
        })
    );
    for (const element of fold) {
        expect(element.bottom, `${element.id} below the fold`).toBeLessThanOrEqual(720);
    }

    await shot(page, 'look-map-1280.png');
    const paintedPixels = await page.evaluate(() => {
        const canvas = document.getElementById('gameCanvas');
        const ctx = canvas.getContext('2d');
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let painted = 0;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] > 12 || data[i + 1] > 18 || data[i + 2] > 24) painted++;
        }
        return painted;
    });
    expect(paintedPixels, 'expected starfield, halos and lanes to paint pixels').toBeGreaterThan(
        2000
    );
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('map starts framed on the selected system and legend collapses on click', async ({ page }) => {
    const { errors } = watchPage(page);
    await startGame(page);
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });

    const start = await page.evaluate(() => {
        const game = window.__astrolog;
        const point = game.renderer.worldToScreen(
            game.initialStartingSystem.x,
            game.initialStartingSystem.y
        );
        return {
            point,
            width: game.renderer.width,
            height: game.renderer.height,
            legendExpanded: game.renderer.legendExpanded,
            box: game.renderer.legendHitBox(),
        };
    });
    expect(start.point.x).toBeGreaterThan(0);
    expect(start.point.x).toBeLessThan(start.width);
    expect(start.point.y).toBeGreaterThan(0);
    expect(start.point.y).toBeLessThan(start.height);
    expect(start.legendExpanded).toBe(true);

    await page.mouse.click(
        (start.box.left + start.box.right) / 2,
        (start.box.top + start.box.bottom) / 2
    );
    expect(await page.evaluate(() => window.__astrolog.renderer.legendExpanded)).toBe(false);
    const collapsed = await page.evaluate(() => window.__astrolog.renderer.legendHitBox());
    await page.mouse.click(
        (collapsed.left + collapsed.right) / 2,
        (collapsed.top + collapsed.bottom) / 2
    );
    expect(await page.evaluate(() => window.__astrolog.renderer.legendExpanded)).toBe(true);
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

test('legend hit box matches drawn rect; empty legend does not swallow star taps', async ({
    page,
}) => {
    const { errors } = watchPage(page);
    await startGame(page);

    const result = await page.evaluate(() => {
        const game = window.__astrolog;
        const renderer = game.renderer;
        const ctx = renderer.ctx;
        const rects = [];
        const original = ctx.fillRect.bind(ctx);
        ctx.fillRect = (x, y, w, h) => {
            rects.push({ left: x, top: y, right: x + w, bottom: y + h });
            original(x, y, w, h);
        };
        try {
            renderer.renderLegend(ctx);
        } finally {
            ctx.fillRect = original;
        }
        const box = renderer.legendHitBox();
        const drawn = rects[rects.length - 1] ?? null;
        return { box, drawn, rows: renderer.legendRows().length };
    });
    expect(result.rows).toBeGreaterThan(0);
    expect(result.drawn).not.toBeNull();
    for (const edge of ['left', 'top', 'right', 'bottom']) {
        expect(result.box[edge], `legend ${edge} edge`).toBe(result.drawn[edge]);
    }

    // With no routes/rivals, no legend is drawn: a star under the old phantom
    // box must still be found by the input handler's hit test.
    const tapped = await page.evaluate(() => {
        const { renderer, inputHandler, starSystemManager } = window.__astrolog;
        const routeManager = renderer.routeManager;
        const ai = renderer.aiCompetitorManager;
        renderer.routeManager = { routes: [] };
        renderer.aiCompetitorManager = { getAllAIPlayers: () => [] };
        const noHit = renderer.isLegendHit(30, renderer.height - 30);
        const system = starSystemManager.starSystems[0];
        // Put the star inside the old phantom-box corner, then hit-test it.
        const targetX = 30;
        const targetY = renderer.height - 30;
        renderer.camera.x = targetX - system.x;
        renderer.camera.y = targetY - system.y;
        renderer.camera.targetX = renderer.camera.x;
        renderer.camera.targetY = renderer.camera.y;
        // Fake pointer at the star's canvas-local position.
        const rect = renderer.canvas.getBoundingClientRect();
        const found = inputHandler.systemAt(
            { clientX: rect.left + targetX, clientY: rect.top + targetY },
            'mouse'
        );
        renderer.routeManager = routeManager;
        renderer.aiCompetitorManager = ai;
        return { noHit, found: found?.id ?? null, expected: system.id };
    });
    expect(tapped.noHit).toBe(false);
    expect(tapped.found).toBe(tapped.expected);
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

test('map end state: charter result overlay over the styled map at 1280x720', async ({ page }) => {
    const { errors, dialogs } = watchPage(page);
    await startGame(page);

    const text = await page.locator('#charter-progress-text').textContent();
    const target = Number(text.split('/')[1].split('cr')[0].replace(/[^\d]/g, ''));
    await page.evaluate((value) => {
        window.__astrolog.gameState.credits = value;
    }, target + 100000);
    await page.clock.runFor(5000);

    const overlay = page.locator('#charter-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.locator('#charter-result-title')).toContainText('won');
    await expect(page.locator('#day')).toHaveText('2');

    await shot(page, 'look-end-1280.png');
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});
