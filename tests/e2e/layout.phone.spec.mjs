import { expect, test } from '@playwright/test';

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
