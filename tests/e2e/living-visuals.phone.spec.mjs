// AS-LIVING:3 - phone (390x844) toast/label separation and map capture.
import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

test('AS-LIVING phone: live toasts never overlap drawn star labels', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });

    // A toast band at the top of the phone map, with three live entries.
    await page.evaluate(async () => {
        const { toast } = await import('/astrolog/src/modules/Notify.js');
        toast('Route delivered a large shipment', 'success', 9000);
        toast('Storm warning near the hub', 'error', 9000);
        toast('New dispatch available', 'info', 9000);
    });
    await expect(page.locator('#toasts .toast:not(.toast-leaving)')).toHaveCount(3);

    const inspected = await page.evaluate(() => {
        const game = window.__astrolog;
        const renderer = game.renderer;
        const ctx = renderer.ctx;
        const canvasRect = renderer.canvas.getBoundingClientRect();
        const toasts = [...document.querySelectorAll('#toasts .toast:not(.toast-leaving)')].map(
            (node) => {
                const r = node.getBoundingClientRect();
                return {
                    left: r.left - canvasRect.left,
                    top: r.top - canvasRect.top,
                    right: r.right - canvasRect.left,
                    bottom: r.bottom - canvasRect.top,
                };
            }
        );
        const plates = [];
        const original = ctx.fillRect.bind(ctx);
        ctx.fillRect = (x, y, w, h) => {
            if (String(ctx.fillStyle).replace(/\s/g, '') === 'rgba(3,8,12,0.72)') {
                plates.push({ left: x, top: y, right: x + w, bottom: y + h });
            }
            original(x, y, w, h);
        };
        try {
            renderer.renderLabels(ctx);
        } finally {
            ctx.fillRect = original;
        }
        const hit = (a, b) =>
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const toastBottom = Math.max(...toasts.map((rect) => rect.bottom));
        return {
            toastCount: toasts.length,
            toastTop: Math.min(...toasts.map((rect) => rect.top)),
            toastBottom,
            labels: plates.length,
            collisions: plates.filter((plate) => toasts.some((rect) => hit(plate, rect))).length,
            topmostLabel: plates.length ? Math.min(...plates.map((plate) => plate.top)) : null,
            nebulae: renderer.nebulae.length,
            baked: !!renderer.nebulaCanvas,
        };
    });
    expect(inspected.toastCount).toBe(3);
    expect(inspected.toastTop).toBeGreaterThanOrEqual(58);
    expect(inspected.labels).toBeGreaterThan(0);
    expect(inspected.collisions, 'labels must clear the live toast band').toBe(0);
    expect(inspected.topmostLabel, 'all labels clamp below the toast band').toBeGreaterThanOrEqual(
        inspected.toastBottom + 6 - 0.01
    );
    expect(inspected.nebulae).toBeGreaterThanOrEqual(3);
    expect(inspected.baked).toBe(true);

    await shot(page, 'living-map-390.png');

    // With no live toast, the phone band returns to the original 58px inset.
    await page.evaluate(() => document.getElementById('toasts').replaceChildren());
    const emptyInset = await page.evaluate(() => {
        const renderer = window.__astrolog.renderer;
        const saved = renderer.liveToastRects.bind(renderer);
        renderer.liveToastRects = () => [];
        const ctx = renderer.ctx;
        const plates = [];
        const original = ctx.fillRect.bind(ctx);
        ctx.fillRect = (x, y, w, h) => {
            if (String(ctx.fillStyle).replace(/\s/g, '') === 'rgba(3,8,12,0.72)')
                plates.push({ top: y, bottom: y + h });
            original(x, y, w, h);
        };
        try {
            renderer.renderLabels(ctx);
        } finally {
            ctx.fillRect = original;
            renderer.liveToastRects = saved;
        }
        return plates.length ? Math.min(...plates.map((plate) => plate.top)) : null;
    });
    expect(emptyInset).toBeGreaterThanOrEqual(58);

    expect(errors, `console errors: ${errors.join('; ')}`).toEqual([]);
});
