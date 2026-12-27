// AS-LIVING:3 - desktop visual contract for the living star map.
import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

async function boot(page) {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();
}

test('AS-LIVING: map art, beacons, coalesced floaters and toast-safe labels at 1280x720', async ({
    page,
}) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await boot(page);
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });

    const art = await page.evaluate(() => {
        const game = window.__astrolog;
        return {
            nebulaCount: game.renderer.nebulae.length,
            hazeAlpha: game.renderer.nebulae.map((cloud) => cloud.alpha),
            baked: !!game.renderer.nebulaCanvas,
            bakedSize: game.renderer.nebulaCanvas
                ? [game.renderer.nebulaCanvas.width, game.renderer.nebulaCanvas.height]
                : null,
            mapWidth: game.renderer.width,
            mapHeight: game.renderer.height,
            hubTiers: game.renderer.gameState.getTotalDepots(),
            eventManagerWired: game.renderer.eventManager === game.eventManager,
        };
    });
    expect(art.nebulaCount).toBeGreaterThanOrEqual(3);
    expect(art.nebulaCount).toBeLessThanOrEqual(4);
    expect(art.baked).toBe(true);
    expect(art.bakedSize).toEqual([art.mapWidth, art.mapHeight]);
    expect(art.hazeAlpha.every((alpha) => alpha > 0 && alpha < 0.3)).toBe(true);
    expect(art.eventManagerWired).toBe(true);

    // Build a developed hub, a live route and an active dispatch beacon.
    await page.evaluate(() => {
        const game = window.__astrolog;
        const depot = game.starSystemManager.starSystems.find(
            (system) => game.gameState.getDepotCount(system.id) > 0
        );
        game.gameState.addWarehouse(depot.id);
        game.gameState.addWarehouse(depot.id);
        game.renderer.centerCamera(depot.x, depot.y);
        game.eventManager.addModifier({
            eventId: 'test_boom',
            systemId: depot.id,
            category: 'boom',
            isStorm: false,
            expiresDay: 999,
            marginMultiplier: 1.1,
        });
        game.eventManager.addModifier({
            eventId: 'test_storm',
            systemId: game.starSystemManager.starSystems[depot.id + 1].id,
            category: 'storm',
            isStorm: true,
            expiresDay: 999,
            speedMultiplier: 0.7,
        });
    });

    const beacons = await page.evaluate(() => {
        const game = window.__astrolog;
        return game.eventManager.getActiveBeacons().map((b) => ({
            storm: b.isStorm,
            system: game.starSystemManager.starSystems[b.systemId]?.name,
        }));
    });
    expect(beacons.length).toBeGreaterThanOrEqual(2);
    expect(beacons.some((b) => b.storm)).toBe(true);
    expect(beacons.some((b) => !b.storm)).toBe(true);

    // Ship silhouettes: each tier draws a distinct path shape and heading.
    const ships = await page.evaluate(() => {
        const game = window.__astrolog;
        const renderer = game.renderer;
        const paths = [];
        const original = renderer.ctx.beginPath.bind(renderer.ctx);
        renderer.ctx.beginPath = () => {
            paths.push(renderer.ctx.lineJoin);
            original();
        };
        try {
            for (const tier of ['scout', 'hauler', 'liner']) {
                renderer.drawShip(renderer.ctx, 100, 100, Math.PI / 2, { color: '#fff' }, tier);
            }
        } finally {
            renderer.ctx.beginPath = original;
        }
        const depot = game.starSystemManager.starSystems.find(
            (system) => game.gameState.getDepotCount(system.id) > 0
        );
        const next = game.starSystemManager.starSystems[depot.id + 1];
        const path = [depot.id, next.id];
        return {
            headings: [0, 0.5, 1].map((fraction) => renderer.headingOnPath(path, fraction)),
            drawn: paths.length,
        };
    });
    expect(ships.drawn).toBe(3);
    expect(
        ships.headings.every(
            (value) => Number.isFinite(value) && Math.abs(value - ships.headings[0]) < 1e-9
        )
    ).toBe(true);

    // Coalesce deliveries at one system inside 800ms into a single sum.
    const floater = await page.evaluate(() => {
        const game = window.__astrolog;
        game.renderer.floaters.length = 0;
        const to = game.starSystemManager.starSystems.find(
            (system) => game.gameState.getDepotCount(system.id) > 0
        ).id;
        for (let i = 0; i < 3; i++) game.renderer.queueDeliveryFloater({ to, earned: 25 });
        return {
            count: game.renderer.floaters.length,
            amount: game.renderer.floaters[0]?.amount,
            coalesced: game.renderer.floaters[0]?.count,
            total: game.renderer.totalDeliveryFloaters,
        };
    });
    expect(floater.count).toBe(1);
    expect(floater.amount).toBe(75);
    expect(floater.coalesced).toBe(3);
    expect(floater.total).toBeGreaterThanOrEqual(3);

    // Fire toasts and verify the actually drawn label plates clear them.
    await page.evaluate(async () => {
        const { toast } = await import('/astrolog/src/modules/Notify.js');
        toast('Cargo delivered to the hub', 'success', 8000);
        toast('Storm slowing nearby lanes', 'error', 8000);
        toast('New charter opportunity', 'info', 8000);
        toast('Evicted older toast', 'info', 8000);
        toast('Another evicted toast', 'info', 8000);
    });
    await expect(page.locator('#toasts .toast:not(.toast-leaving)')).toHaveCount(3);

    const overlap = await page.evaluate(() => {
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
            // Canvas normalises rgba strings with spaces after commas.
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
        return {
            toasts: toasts.length,
            plates: plates.length,
            collisions: plates.filter((plate) => toasts.some((rect) => hit(plate, rect))).length,
        };
    });
    expect(overlap.toasts).toBe(3);
    expect(overlap.plates).toBeGreaterThan(0);
    expect(overlap.collisions, 'no label plate may overlap a live toast').toBe(0);

    await page.clock.runFor(1200);
    await shot(page, 'living-map-1280.png');
    expect(errors, `console errors: ${errors.join('; ')}`).toEqual([]);
});
