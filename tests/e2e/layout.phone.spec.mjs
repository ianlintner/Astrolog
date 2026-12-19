import { expect, test } from '@playwright/test';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

async function boot(page) {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    return errors;
}

test('phone layout boots at 390x844 without page or console errors', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await page.goto('/astrolog/?seed=42&test=1');
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await expect(page.locator('#ui-panel h1')).toContainText('Astrolog');

    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

test('phone touch: tap selects, drag pans, pinch zooms', async ({ page }) => {
    const errors = await boot(page);

    // Centre the starting system on the canvas and get its client point.
    const target = await page.evaluate(() => {
        const { starSystemManager, gameState, renderer, canvas } = window.__astrolog;
        const depot = starSystemManager.starSystems.find((s) => gameState.getDepotCount(s.id) > 0);
        renderer.centerCamera(depot.x, depot.y);
        const screen = renderer.worldToScreen(depot.x, depot.y);
        const rect = canvas.getBoundingClientRect();
        return {
            name: depot.name,
            x: rect.left + screen.x,
            y: rect.top + screen.y,
            stageX: rect.left + rect.width / 2,
            stageY: rect.top + rect.height / 2,
            touchAction: canvas.style.touchAction,
        };
    });
    expect(target.touchAction).toBe('none');

    await page.touchscreen.tap(target.x, target.y);
    await expect(page.locator('#selected-system')).toContainText(target.name);

    // Drag on empty space near the bottom-left of the canvas.
    const beforePan = await page.evaluate(() => ({ ...window.__astrolog.renderer.camera }));
    const cdp = await page.context().newCDPSession(page);
    // Points are relative to the canvas rect so the test holds at any layout.
    const rect = await page.evaluate(() => {
        const r = window.__astrolog.canvas.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    const dragStart = { x: rect.left + rect.width / 2, y: rect.top + rect.height - 60 };
    await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: dragStart.x, y: dragStart.y, id: 1 }],
    });
    for (let step = 1; step <= 4; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: dragStart.x, y: dragStart.y - step * 16, id: 1 }],
        });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const afterPan = await page.evaluate(() => ({ ...window.__astrolog.renderer.camera }));
    expect(Math.abs(afterPan.y - beforePan.y)).toBeGreaterThan(20);

    // Two fingers spreading apart zoom in. Fingers sit on the canvas rect.
    const beforeZoom = await page.evaluate(() => window.__astrolog.renderer.camera.zoom);
    const centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const spread = Math.max(2, Math.min(rect.width / 2 - 1, 12));
    await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [
            { x: centre.x - spread / 2, y: centre.y, id: 1 },
            { x: centre.x + spread / 2, y: centre.y, id: 2 },
        ],
    });
    await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
            { x: centre.x - spread, y: centre.y, id: 1 },
            { x: centre.x + spread, y: centre.y, id: 2 },
        ],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const afterZoom = await page.evaluate(() => window.__astrolog.renderer.camera.zoom);
    expect(afterZoom).toBeGreaterThan(beforeZoom);

    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

const noHorizontalOverflow = (page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('phone layout: drawer handle and hints stay inside the viewport', async ({ page }) => {
    await boot(page);

    const boxes = await page.evaluate(() => {
        const box = (selector) => {
            const r = document.querySelector(selector).getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        };
        const canvas = document.getElementById('gameCanvas');
        const canvasRect = canvas.getBoundingClientRect();
        const ctx = canvas.getContext('2d');
        const renderer = window.__astrolog.renderer;
        const hintBox = renderer.instructionHintBox(ctx);
        return {
            handle: box('#drawer-handle'),
            toggle: box('#drawer-toggle'),
            help: box('#help-button'),
            hint: {
                left: canvasRect.left + hintBox.left,
                right: canvasRect.left + hintBox.right,
                text: hintBox.text,
                maxRight: canvasRect.left + renderer.width - 160,
            },
        };
    });
    for (const [name, box] of Object.entries({ handle: boxes.handle, toggle: boxes.toggle })) {
        expect(box.left, `${name} left ${box.left}`).toBeGreaterThanOrEqual(-0.5);
        expect(box.right, `${name} right ${box.right}`).toBeLessThanOrEqual(390.5);
        expect(box.top, `${name} top ${box.top}`).toBeGreaterThanOrEqual(-0.5);
        expect(box.bottom, `${name} bottom ${box.bottom}`).toBeLessThanOrEqual(844.5);
    }
    expect(boxes.hint.right, `hint right ${boxes.hint.right}`).toBeLessThanOrEqual(
        boxes.hint.maxRight
    );
    expect(boxes.hint.right, `hint right ${boxes.hint.right}`).toBeLessThan(boxes.help.left);
    // The phone hint is the short form; its actual drawn text must not be the
    // long desktop phrase that would collide with the fixed buttons.
    expect(boxes.hint.text).toMatch(/pan|pinch|tap/i);
    expect(boxes.hint.text.split('|').length).toBeLessThanOrEqual(2);
});

test('phone layout: full-width canvas, contained overlays and bottom drawer', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    // Welcome must fit 390px while open as well as after dismissal.
    await expect(page.locator('#welcome-modal')).toBeVisible();
    expect(await noHorizontalOverflow(page), 'overflow with welcome open').toBe(true);
    await page.locator('#welcome-start').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await noHorizontalOverflow(page), 'overflow after welcome').toBe(true);

    const canvasWidth = await page
        .locator('#gameCanvas')
        .evaluate((el) => el.getBoundingClientRect().width);
    expect(canvasWidth).toBeGreaterThanOrEqual(380);

    const help = await page.locator('#help-button').boundingBox();
    expect(help.x).toBeGreaterThanOrEqual(0);
    expect(help.y).toBeGreaterThanOrEqual(0);
    expect(help.x + help.width).toBeLessThanOrEqual(390);
    expect(help.y + help.height).toBeLessThanOrEqual(844);

    const toggle = page.locator('#drawer-toggle');
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox.width).toBeGreaterThanOrEqual(44);
    expect(toggleBox.height).toBeGreaterThanOrEqual(44);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    const collapsed = await page.locator('#ui-panel').boundingBox();
    await shot(page, 'look-map-390.png');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect
        .poll(() => page.locator('#ui-panel').evaluate((el) => el.getBoundingClientRect().height))
        .toBeGreaterThan(collapsed.height + 100);
    expect(await noHorizontalOverflow(page), 'overflow with drawer open').toBe(true);
    await page.locator('#btn-plan-from').scrollIntoViewIfNeeded();
    await shot(page, 'look-drawer-390.png');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect
        .poll(() => page.locator('#ui-panel').evaluate((el) => el.getBoundingClientRect().height))
        .toBeLessThan(collapsed.height + 10);
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

test('phone layout: start a route by tapping the map and confirm it', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await boot(page);

    // Pick a profitable pair with depots at both ends, then frame both on the
    // map so the entire flow happens through touch input on the phone layout.
    const pair = await page.evaluate(async () => {
        const game = window.__astrolog;
        const { starSystemManager, gameState, renderer } = game;
        const { previewRoute } = await import('/astrolog/src/modules/Planner.js');
        for (const from of starSystemManager.starSystems) {
            for (const to of starSystemManager.starSystems) {
                if (from.id === to.id || !starSystemManager.findPath(from.id, to.id)) continue;
                gameState.addDepot(from.id);
                gameState.addDepot(to.id);
                if (!previewRoute(game.plannerCtx, from.id, to.id).ok) continue;
                renderer.camera.zoom = 0.5;
                renderer.centerCamera((from.x + to.x) / 2, (from.y + to.y) / 2);
                game.uiManager.updateAll();
                const rect = game.canvas.getBoundingClientRect();
                const a = renderer.worldToScreen(from.x, from.y);
                const b = renderer.worldToScreen(to.x, to.y);
                const point = (p) => ({ x: rect.left + p.x, y: rect.top + p.y });
                const start = point(a);
                const end = point(b);
                const visible = (p) => p.x >= 12 && p.x <= 378 && p.y >= 12 && p.y <= 770;
                if (visible(start) && visible(end)) {
                    return { from: from.id, to: to.id, name: from.name, start, end };
                }
            }
        }
        return null;
    });
    expect(pair, 'expected a visible profitable pair with depots').not.toBeNull();

    await page.touchscreen.tap(pair.start.x, pair.start.y);
    await expect(page.locator('#selected-system')).toContainText(pair.name);
    // Selecting a system peeks the drawer so the map stays usable.
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-expanded', 'false');
    await expect
        .poll(() => page.locator('#ui-panel').evaluate((el) => el.getBoundingClientRect().height))
        .toBeLessThan(70);

    // Open the drawer only to press Plan from here; planning peeks it again.
    await page.locator('#drawer-toggle').click();
    await expect
        .poll(() => page.locator('#ui-panel').evaluate((el) => el.getBoundingClientRect().height))
        .toBeGreaterThan(300);
    await page.locator('#btn-plan-from').click();
    await expect(page.locator('#route-preview')).toContainText('click the destination');
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-expanded', 'false');
    // Wait out the drawer's close transition so the destination tap hits the map.
    await expect
        .poll(() => page.locator('#ui-panel').evaluate((el) => el.getBoundingClientRect().height))
        .toBeLessThan(70);

    await page.touchscreen.tap(pair.end.x, pair.end.y);
    // Preview opens the drawer so the route can be confirmed.
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-expanded', 'true');
    const preview = page.locator('#route-preview');
    await expect(preview).toContainText('days/trip');
    await expect
        .poll(() => page.locator('#ui-panel').evaluate((el) => el.getBoundingClientRect().height))
        .toBeGreaterThan(300);
    await page.locator('#btn-plan-create').scrollIntoViewIfNeeded();
    await page.locator('#btn-plan-create').click();
    await expect(preview).toBeHidden();
    await expect(page.locator('#route-list')).toContainText('Net/day:');
    expect(await noHorizontalOverflow(page), 'overflow after route creation').toBe(true);
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

test('AS-POLISH:2 phone: 55dvh drawer, 44px controls, framed start and tap-legend', async ({
    page,
}) => {
    await boot(page);

    const start = await page.evaluate(() => {
        const game = window.__astrolog;
        const point = game.renderer.worldToScreen(
            game.initialStartingSystem.x,
            game.initialStartingSystem.y
        );
        const rect = game.canvas.getBoundingClientRect();
        return { point, width: rect.width, height: rect.height };
    });
    expect(start.point.x).toBeGreaterThanOrEqual(0);
    expect(start.point.x).toBeLessThanOrEqual(start.width);
    expect(start.point.y).toBeGreaterThanOrEqual(0);
    expect(start.point.y).toBeLessThanOrEqual(start.height);

    // Legend starts compact; a tap on its pill expands it, another collapses.
    const collapsed = await page.evaluate(() => window.__astrolog.renderer.legendExpanded);
    expect(collapsed).toBe(false);
    const box = await page.evaluate(() => window.__astrolog.renderer.legendHitBox());
    const canvasRect = await page.locator('#gameCanvas').boundingBox();
    const midX = canvasRect.x + (box.left + box.right) / 2;
    const midY = canvasRect.y + (box.top + box.bottom) / 2;
    await page.touchscreen.tap(midX, midY);
    expect(await page.evaluate(() => window.__astrolog.renderer.legendExpanded)).toBe(true);
    await page.touchscreen.tap(midX, midY);
    expect(await page.evaluate(() => window.__astrolog.renderer.legendExpanded)).toBe(false);

    // HUD hint must stay left of the mute/help button cluster. Read the
    // renderer's own box and verify it against the rect actually painted.
    const hint = await page.evaluate(() => {
        const canvas = document.getElementById('gameCanvas');
        const ctx = canvas.getContext('2d');
        const renderer = window.__astrolog.renderer;
        const rects = [];
        const original = ctx.fillRect.bind(ctx);
        ctx.fillRect = (x, y, w, h) => {
            rects.push({ left: x, top: y, right: x + w, bottom: y + h });
            original(x, y, w, h);
        };
        let box;
        try {
            box = renderer.instructionHintBox(ctx);
            renderer.renderInstructions(ctx);
        } finally {
            ctx.fillRect = original;
        }
        const drawn = rects.find((r) => r.top === 6 && r.left === 6);
        return {
            right: box.right,
            drawnRight: drawn?.right ?? null,
            text: box.text,
            width: renderer.width,
        };
    });
    expect(hint.drawnRight).toBe(hint.right);
    const help = await page.locator('#help-button').boundingBox();
    const mute = await page.locator('#btn-mute').boundingBox();
    expect(hint.right).toBeLessThan(Math.min(help.x, mute.x));

    await page.locator('#drawer-toggle').click();
    const panelHeight = await page
        .locator('#ui-panel')
        .evaluate((el) => el.getBoundingClientRect().height);
    expect(panelHeight).toBeLessThanOrEqual(844 * 0.58);

    const small = await page.evaluate(() => {
        const panel = document.getElementById('ui-panel');
        const selectors = [
            '#onboarding-dismiss',
            '.action-buttons button',
            '.tier-option',
            '.best-trade-plan',
            '#btn-plan-from',
            '#btn-create-route',
            '#btn-save-game',
            '#btn-reset-game',
            '#btn-buy-exclusive',
            '.route-close-btn',
            'details > summary',
        ];
        return selectors.flatMap((selector) =>
            [...panel.querySelectorAll(selector)]
                .filter((el) => el.getBoundingClientRect().height > 0)
                .filter((el) => {
                    const r = el.getBoundingClientRect();
                    return r.bottom <= window.innerHeight && r.top >= 44;
                })
                .filter((el) => el.getBoundingClientRect().height < 44)
                .map((el) => `${selector}: ${el.getBoundingClientRect().height}`)
        );
    });
    expect(small, `undersized touch targets: ${small.join(', ')}`).toEqual([]);
    expect(await noHorizontalOverflow(page), 'overflow with 44px controls').toBe(true);
});
