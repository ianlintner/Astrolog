import { expect, test } from '@playwright/test';

const URL = '/astrolog/?seed=42&test=1';

test('desktop mouse: click selects, drag pans, wheel zooms', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await page.locator('#welcome-modal .start-button').click();

    const target = await page.evaluate(() => {
        const { starSystemManager, gameState, renderer, canvas } = window.__astrolog;
        const depot = starSystemManager.starSystems.find((s) => gameState.getDepotCount(s.id) > 0);
        const other = starSystemManager.starSystems.find((s) => s.id !== depot.id);
        renderer.centerCamera(other.x, other.y);
        const screen = renderer.worldToScreen(other.x, other.y);
        const rect = canvas.getBoundingClientRect();
        return { name: other.name, x: rect.left + screen.x, y: rect.top + screen.y, rect };
    });

    await page.mouse.click(target.x, target.y);
    await expect(page.locator('#selected-system')).toContainText(target.name);

    // Drag from empty space in the canvas corner.
    const before = await page.evaluate(() => ({ ...window.__astrolog.renderer.camera }));
    const from = { x: target.rect.left + 6, y: target.rect.top + 6 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
    await page.mouse.up();
    const panned = await page.evaluate(() => ({ ...window.__astrolog.renderer.camera }));
    expect(panned.x - before.x).toBeGreaterThan(30);
    expect(panned.y - before.y).toBeGreaterThan(20);

    await page.mouse.wheel(0, -120);
    await expect
        .poll(() => page.evaluate(() => window.__astrolog.renderer.camera.zoom))
        .toBeGreaterThan(before.zoom);

    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});
