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

    // The backdrop must be baked from the WORLD seed at cold boot, before the
    // renderer existed when startNewGame()/loadSavedGame() ran.
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const { createNebulae } = await import('/astrolog/src/modules/Starfield.js');
                const game = window.__astrolog;
                return JSON.stringify(game.renderer.nebulae) === JSON.stringify(createNebulae(42));
            })
        )
        .toBe(true);

    // The baked tile must be seamless: the parallax layer wraps it, so the two
    // opposite edge columns must not differ by a visible RGB jump.
    const seam = await page.evaluate(() => {
        const canvas = window.__astrolog.renderer.nebulaCanvas;
        const ctx = canvas.getContext('2d');
        const { width, height } = canvas;
        const left = ctx.getImageData(0, 0, 1, height).data;
        const right = ctx.getImageData(width - 1, 0, 1, height).data;
        const top = ctx.getImageData(0, 0, width, 1).data;
        const bottom = ctx.getImageData(0, height - 1, width, 1).data;
        const maxColumn = (a, b) => {
            let worst = 0;
            for (let i = 0; i < a.length; i += 4) {
                for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(a[i + c] - b[i + c]));
            }
            return worst;
        };
        return { vertical: maxColumn(left, right), horizontal: maxColumn(top, bottom) };
    });
    expect(seam.vertical, 'left/right tile edges must match').toBeLessThan(8);
    expect(seam.horizontal, 'top/bottom tile edges must match').toBeLessThan(8);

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

    // The screenshot scene puts all three tiers on LIVE routes, so the
    // silhouettes are the ones a player actually sees, not a probe-only draw.
    const liveShips = await page.evaluate(() => {
        const game = window.__astrolog;
        const systems = game.starSystemManager.starSystems;
        const origin = systems.find((s) => game.gameState.getDepotCount(s.id) > 0);
        const tiers = ['scout', 'hauler', 'liner'];
        const ids = [];
        for (const tier of tiers) {
            const vehicle = game.vehicleManager.createVehicle(tier);
            const destination = systems[(origin.id + 1 + ids.length * 3) % systems.length];
            game.routeManager.routes.push({
                id: 900 + ids.length,
                active: true,
                from: origin.id,
                to: destination.id,
                path: [origin.id, destination.id],
                good: origin.exports[0]?.id ?? 'minerals',
                vehicleId: vehicle.id,
            });
            vehicle.position = 0;
            ids.push(vehicle.id);
        }
        game.renderer.dayProgress = 0.5;
        game.renderer.render();
        const points = ids.map((id) => ({
            id,
            tier: game.vehicleManager.getVehicle(id).tier,
            point: game.renderer.lastVehiclePoints.get(id),
        }));
        return {
            points,
            distinct: new Set(
                points.map((p) => `${Math.round(p.point.x)},${Math.round(p.point.y)}`)
            ).size,
        };
    });
    expect(liveShips.points.map((p) => p.tier)).toEqual(['scout', 'hauler', 'liner']);
    expect(liveShips.points.every((p) => Number.isFinite(p.point?.x))).toBe(true);
    expect(liveShips.distinct).toBe(3);

    // Visual interpolation uses the multiplier of the NEXT day: a storm that
    // expires on the coming tick must not leave ships lurching forward.
    const expiringStorm = await page.evaluate(() => {
        const game = window.__astrolog;
        const day = game.gameState.day;
        const route = game.routeManager.routes[0];
        const previous = game.eventManager.activeModifiers;
        game.eventManager.activeModifiers = [
            {
                eventId: 'expiring_probe',
                systemId: route.to,
                scope: 'system',
                category: 'storm',
                isStorm: true,
                expiresDay: day,
                speedMultiplier: 0.7,
            },
        ];
        const result = {
            today: game.eventManager.speedMultiplier(route),
            upcoming: game.renderer.eventSpeedForNextDay(route),
        };
        game.eventManager.activeModifiers = previous;
        return result;
    });
    expect(expiringStorm.today).toBeCloseTo(0.7, 5);
    expect(expiringStorm.upcoming).toBe(1);

    // Visual continuity across the expiry tick: sample the ship just before
    // and just after the day turns over. The pre-tick render must already use
    // the un-stormed multiplier so neither player nor rival ships lurch.
    const continuity = await page.evaluate(async () => {
        const { tripProgress } = await import('/astrolog/src/modules/Economy.js');
        const game = window.__astrolog;
        const renderer = game.renderer;
        const route = game.routeManager.routes.find(
            (r) => game.vehicleManager.getVehicle(r.vehicleId)?.tier === 'scout'
        );
        const events = game.eventManager;
        const previousDay = game.gameState.day;
        const previous = events.activeModifiers;
        const vehicle = game.vehicleManager.getVehicle(route.vehicleId);
        const originalPosition = vehicle.position;
        vehicle.position = 0;
        events.activeModifiers = [
            {
                eventId: 'expiring_visual',
                systemId: route.to,
                scope: 'system',
                category: 'storm',
                isStorm: true,
                expiresDay: previousDay,
                speedMultiplier: 0.7,
            },
        ];
        renderer.dayProgress = 0.98;
        renderer.render();
        const before = renderer.lastVehiclePoints.get(vehicle.id);
        game.gameState.day = previousDay + 1;
        events.expireModifiers(game.gameState.day);
        // The simulation advances one full day with the now-unstormed speed.
        vehicle.position += tripProgress(route.path, vehicle.speed, 1);
        renderer.dayProgress = 0;
        renderer.render();
        const after = renderer.lastVehiclePoints.get(vehicle.id);
        vehicle.position = originalPosition;
        game.gameState.day = previousDay;
        events.activeModifiers = previous;
        return { distance: Math.hypot(after.x - before.x, after.y - before.y) };
    });
    expect(continuity.distance, 'ships must not jump on the storm-expiry tick').toBeLessThan(8);

    // Hub tiers cover warehouse-only systems and counts above four.
    const hubs = await page.evaluate(() => {
        const game = window.__astrolog;
        const renderer = game.renderer;
        const ctx = renderer.ctx;
        const systems = game.starSystemManager.starSystems;
        const plain = systems.find((s) => game.gameState.getDepotCount(s.id) === 0);
        game.gameState.warehouses[plain.id] = 2;
        const developed = systems.find(
            (s) => s.id !== plain.id && game.gameState.getDepotCount(s.id) > 0
        );
        game.gameState.warehouses[developed.id] = 5;
        let rings = 0;
        let overflow = null;
        const arc = ctx.arc.bind(ctx);
        const fillText = ctx.fillText.bind(ctx);
        ctx.arc = (x, y, radius, ...rest) => {
            if (Math.abs(radius - 16) < 0.01) rings++;
            return arc(x, y, radius, ...rest);
        };
        ctx.fillText = (text, x, y, ...rest) => {
            if (String(text).startsWith('×')) overflow = String(text);
            return fillText(text, x, y, ...rest);
        };
        try {
            renderer.drawShip(renderer.ctx, 100, 100, 0, { color: '#fff' }, 'scout');
            renderer.renderStarSystems(ctx);
        } finally {
            ctx.arc = arc;
            ctx.fillText = fillText;
        }
        return { rings, overflow, warehouseOnly: game.gameState.getWarehouseCount(plain.id) };
    });
    expect(hubs.warehouseOnly).toBe(2);
    expect(hubs.rings, 'warehouse-only systems also get a hub ring').toBeGreaterThanOrEqual(2);
    expect(hubs.overflow).toBe('×5');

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

    // Drawn glyph bounds, not queue length. Three independent scenes:
    // (1) two deliveries at one system 800ms apart (just outside the coalesce
    // window), (2) simultaneous deliveries at neighbouring systems,
    // (3) three near-simultaneous readouts at one system (age-lane drift).
    const glyphCases = await page.evaluate(() => {
        const game = window.__astrolog;
        const renderer = game.renderer;
        const ctx = renderer.ctx;
        const systems = game.starSystemManager.starSystems;
        const origin = systems.find((s) => game.gameState.getDepotCount(s.id) > 0);
        const neighbour = systems[origin.id + 1];
        const now = Date.now();
        const cases = [
            [
                { id: origin.id, x: origin.x, y: origin.y, amount: 30, born: now - 800, count: 1 },
                { id: origin.id, x: origin.x, y: origin.y, amount: 35, born: now, count: 1 },
            ],
            [
                { id: origin.id, x: origin.x, y: origin.y, amount: 40, born: now, count: 1 },
                {
                    id: neighbour.id,
                    x: neighbour.x,
                    y: neighbour.y,
                    amount: 55,
                    born: now,
                    count: 1,
                },
            ],
            [
                { id: origin.id, x: origin.x, y: origin.y, amount: 30, born: now - 799, count: 1 },
                { id: origin.id, x: origin.x, y: origin.y, amount: 35, born: now - 5, count: 1 },
                {
                    id: neighbour.id,
                    x: neighbour.x,
                    y: neighbour.y,
                    amount: 40,
                    born: now,
                    count: 1,
                },
            ],
        ];
        const hit = (a, b) =>
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return cases.map((floaters) => {
            renderer.floaters = floaters;
            const boxes = [];
            const fillText = ctx.fillText.bind(ctx);
            ctx.fillText = (text, x, y, ...rest) => {
                const width = ctx.measureText(text).width;
                boxes.push({
                    left: x - width / 2,
                    right: x + width / 2,
                    top: y - 16,
                    bottom: y + 3,
                });
                return fillText(text, x, y, ...rest);
            };
            try {
                renderer.renderDeliveryFloaters(ctx);
            } finally {
                ctx.fillText = fillText;
            }
            let collisions = 0;
            for (let i = 0; i < boxes.length; i++) {
                for (let j = i + 1; j < boxes.length; j++) {
                    if (hit(boxes[i], boxes[j])) collisions++;
                }
            }
            return { boxes: boxes.length, collisions };
        });
    });
    expect(glyphCases.map((item) => item.boxes)).toEqual([2, 2, 3]);
    for (const item of glyphCases) {
        expect(item.collisions, 'floater glyphs must never overlap').toBe(0);
    }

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

    // Capture while the coalesced floater is still alive (lifetime 1000 ms):
    // advance just enough for the toasts to settle in, never past the expiry.
    await page.clock.runFor(300);
    await shot(page, 'living-map-1280.png');
    expect(errors, `console errors: ${errors.join('; ')}`).toEqual([]);
});

// Regression: a kept (selected/owned) label under stacked one-line toasts on
// a normal desktop frame must shift below the WHOLE toast stack and still
// draw. Testing each toast against the original box lands the label inside
// the next toast and then drops it.
test('AS-LIVING: a kept label under stacked toasts shifts below the stack and still draws', async ({
    page,
}) => {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();

    await page.evaluate(async () => {
        const { toast } = await import('/astrolog/src/modules/Notify.js');
        toast('Cargo delivered', 'success', 9000);
        toast('Storm nearby', 'error', 9000);
        toast('Charter ready', 'info', 9000);
    });
    await expect(page.locator('#toasts .toast:not(.toast-leaving)')).toHaveCount(3);

    const result = await page.evaluate(() => {
        const renderer = window.__astrolog.renderer;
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
        const stackBottom = Math.max(...toasts.map((rect) => rect.bottom));
        // Put the selected star's label inside every toast's column and inside
        // one of them, at the top of the map.
        renderer.zoomCamera(1, null);
        const world = renderer.screenToWorld(120, 60);
        const selected = {
            id: 9999,
            name: 'Selected Star',
            x: world.x,
            y: world.y,
            exports: [],
        };
        renderer.setSelectedSystem(selected);
        const original = renderer.starSystemManager.starSystems;
        renderer.starSystemManager.starSystems = [selected];
        let found = null;
        try {
            const planned = renderer.planLabels();
            found = planned.find((label) => label.id === 9999) ?? null;
        } finally {
            renderer.starSystemManager.starSystems = original;
            renderer.setSelectedSystem(null);
        }
        const hit = (a, b) =>
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const legend = renderer.legendHitBox();
        return {
            toasts: toasts.length,
            stackBottom,
            legend,
            found: Boolean(found),
            box: found?.box ?? null,
            collisions: found ? toasts.filter((rect) => hit(found.box, rect)).length : -1,
            insideFrame: found ? found.box.bottom <= renderer.height && found.box.top >= 0 : false,
            legendHits: found ? (legend ? (hit(found.box, legend) ? 1 : 0) : 0) : 0,
        };
    });
    expect(result.toasts).toBe(3);
    expect(result.found, 'the kept label must still be drawn under stacked toasts').toBe(true);
    expect(result.collisions, 'the shifted kept label must clear every toast').toBe(0);
    expect(result.box.top, 'kept label sits below the whole toast stack').toBeGreaterThanOrEqual(
        result.stackBottom
    );
    expect(result.insideFrame).toBe(true);
    expect(result.legendHits, 'the shifted kept label must clear the legend').toBe(0);
});

// Regression: on a frame too short for the stack of toasts, the kept label is
// DROPPED rather than painted below the legend/HUD inset or off the canvas.
test('AS-LIVING: an overshooting kept label is dropped instead of painted over the legend', async ({
    page,
}) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1280, height: 180 });
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();

    await page.evaluate(async () => {
        const { toast } = await import('/astrolog/src/modules/Notify.js');
        toast('Cargo delivered', 'success', 9000);
        toast('Storm nearby', 'error', 9000);
        toast('Charter ready', 'info', 9000);
    });
    await expect(page.locator('#toasts .toast:not(.toast-leaving)')).toHaveCount(3);

    const result = await page.evaluate(() => {
        const renderer = window.__astrolog.renderer;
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
        const world = renderer.screenToWorld(120, 60);
        const selected = { id: 9998, name: 'Short Frame', x: world.x, y: world.y, exports: [] };
        renderer.setSelectedSystem(selected);
        const original = renderer.starSystemManager.starSystems;
        renderer.starSystemManager.starSystems = [selected];
        let planned = [];
        try {
            planned = renderer.planLabels();
        } finally {
            renderer.starSystemManager.starSystems = original;
            renderer.setSelectedSystem(null);
        }
        const plates = [];
        const fillRect = ctx.fillRect.bind(ctx);
        ctx.fillRect = (x, y, w, h) => {
            if (String(ctx.fillStyle).replace(/\s/g, '') === 'rgba(3,8,12,0.72)') {
                plates.push({ left: x, top: y, right: x + w, bottom: y + h });
            }
            return fillRect(x, y, w, h);
        };
        try {
            renderer.renderLabels(ctx);
        } finally {
            ctx.fillRect = fillRect;
        }
        const hit = (a, b) =>
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const legend = renderer.legendHitBox();
        return {
            planned: planned.length,
            legendHits: plates.filter((p) => (legend ? hit(p, legend) : false)).length,
            toastHits: plates.filter((p) => toasts.some((t) => hit(p, t))).length,
            offCanvas: plates.filter((p) => p.bottom > renderer.height + 1 || p.top < -1).length,
        };
    });
    expect(result.planned, 'no label fits between the toasts and the legend').toBe(0);
    expect(result.legendHits, 'nothing is painted over the legend').toBe(0);
    expect(result.toastHits, 'nothing is painted over a toast').toBe(0);
    expect(result.offCanvas, 'nothing is painted off the canvas').toBe(0);
});

// The toast/label contract must hold at short desktop frames and when a
// desktop window holds a narrow canvas: the viewport (not the canvas) decides
// which toast layout applies.
for (const viewport of [
    { width: 1280, height: 180 },
    { width: 360, height: 150 },
    { width: 1280, height: 260 },
    { width: 900, height: 342 },
    { width: 382, height: 280 },
]) {
    test(`AS-LIVING: toast-safe labels stay inside the frame at ${viewport.width}x${viewport.height}`, async ({
        page,
    }) => {
        await page.clock.install();
        await page.setViewportSize(viewport);
        await page.goto(URL);
        await page.waitForFunction(
            () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
        );
        await freezeClock(page);
        const welcome = page.locator('#welcome-modal');
        if (await welcome.isVisible()) await welcome.locator('.start-button').click();
        await expect(welcome).toBeHidden();

        await page.evaluate(async () => {
            const { toast } = await import('/astrolog/src/modules/Notify.js');
            for (const message of [
                'Cargo delivered to the hub district',
                'Storm slowing every nearby lane',
                'A new charter opportunity is available',
            ]) {
                toast(message, 'info', 9000);
            }
        });
        await expect(page.locator('#toasts .toast:not(.toast-leaving)')).toHaveCount(3);

        const result = await page.evaluate(() => {
            const renderer = window.__astrolog.renderer;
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
            const fillRect = ctx.fillRect.bind(ctx);
            ctx.fillRect = (x, y, w, h) => {
                if (String(ctx.fillStyle).replace(/\s/g, '') === 'rgba(3,8,12,0.72)') {
                    plates.push({ left: x, top: y, right: x + w, bottom: y + h });
                }
                return fillRect(x, y, w, h);
            };
            try {
                renderer.renderLabels(ctx);
            } finally {
                ctx.fillRect = fillRect;
            }
            const hit = (a, b) =>
                a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
            return {
                collisions: plates.filter((plate) => toasts.some((rect) => hit(plate, rect)))
                    .length,
                outside: plates.filter(
                    (p) =>
                        p.left < -3 ||
                        p.right > renderer.width + 3 ||
                        p.top < -3 ||
                        p.bottom > renderer.height + 3
                ).length,
                plates: plates.length,
                viewportWidth: window.innerWidth,
            };
        });
        expect(result.viewportWidth).toBe(viewport.width);
        expect(result.collisions, 'no drawn label may touch a live toast').toBe(0);
        expect(result.outside, 'every drawn label stays on the canvas').toBe(0);
        // Labels are dropped rather than painted outside the legal band (the
        // no-overlap gate above is the contract). Only the phone layout
        // (390x844 class) is guaranteed to have room for a label under the
        // band; short desktop frames may legitimately show that many toasts
        // and no labels at all.
        if (viewport.width <= 600 && viewport.height >= 700) {
            expect(result.plates, 'a label survives inside the legal band').toBeGreaterThan(0);
        }

        if (viewport.width === 900) {
            // The review's desktop-window-with-narrow-canvas case: the canvas
            // is 550px but the viewport is 900px, so desktop toast placement
            // still applies. Labels must not touch toasts OR the legend.
            const narrow = await page.evaluate(() => {
                const renderer = window.__astrolog.renderer;
                renderer.setViewport(550, 342, 1);
                const ctx = renderer.ctx;
                const canvasRect = renderer.canvas.getBoundingClientRect();
                const toasts = [...document.querySelectorAll('#toasts .toast:not(.toast-leaving)')]
                    .map((node) => {
                        const r = node.getBoundingClientRect();
                        return {
                            left: r.left - canvasRect.left,
                            top: r.top - canvasRect.top,
                            right: r.right - canvasRect.left,
                            bottom: r.bottom - canvasRect.top,
                        };
                    })
                    .filter((r) => r.right > 0 && r.left < 550);
                const legend = renderer.legendHitBox();
                const plates = [];
                const fillRect = ctx.fillRect.bind(ctx);
                ctx.fillRect = (x, y, w, h) => {
                    if (String(ctx.fillStyle).replace(/\s/g, '') === 'rgba(3,8,12,0.72)') {
                        plates.push({ left: x, top: y, right: x + w, bottom: y + h });
                    }
                    return fillRect(x, y, w, h);
                };
                try {
                    renderer.renderLabels(ctx);
                } finally {
                    ctx.fillRect = fillRect;
                }
                const hit = (a, b) =>
                    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
                return {
                    toasts: plates.filter((p) => toasts.some((t) => hit(p, t))).length,
                    legend: plates.filter((p) => hit(p, legend)).length,
                    outside: plates.filter((p) => p.right > 553 || p.bottom > 345).length,
                    plates: plates.length,
                    viewportWidth: window.innerWidth,
                };
            });
            expect(narrow.viewportWidth).toBe(900);
            // Short frames: no drawn plate may ever sit over the legend/HUD
            // inset or below the canvas, even when the toasts leave no room.
            const shortFrame = await page.evaluate(() => {
                const renderer = window.__astrolog.renderer;
                const ctx = renderer.ctx;
                const canvasRect = renderer.canvas.getBoundingClientRect();
                const toasts = [
                    ...document.querySelectorAll('#toasts .toast:not(.toast-leaving)'),
                ].map((node) => {
                    const r = node.getBoundingClientRect();
                    return {
                        left: r.left - canvasRect.left,
                        top: r.top - canvasRect.top,
                        right: r.right - canvasRect.left,
                        bottom: r.bottom - canvasRect.top,
                    };
                });
                const legend = renderer.legendHitBox();
                const plates = [];
                const original = ctx.fillRect.bind(ctx);
                ctx.fillRect = (x, y, w, h) => {
                    if (String(ctx.fillStyle).replace(/\s/g, '') === 'rgba(3,8,12,0.72)') {
                        plates.push({ left: x, top: y, right: x + w, bottom: y + h });
                    }
                    return original(x, y, w, h);
                };
                try {
                    renderer.renderLabels(ctx);
                } finally {
                    ctx.fillRect = original;
                }
                const hit = (a, b) =>
                    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
                return {
                    plates: plates.length,
                    legend: legend ? plates.filter((p) => hit(p, legend)).length : 0,
                    below: plates.filter((p) => p.bottom > renderer.height + 1 || p.top < -1)
                        .length,
                    toasts: plates.filter((p) => toasts.some((t) => hit(p, t))).length,
                };
            });
            expect(shortFrame.legend, 'no label may be painted over the legend').toBe(0);
            expect(shortFrame.below, 'no label may be painted off the canvas').toBe(0);
            expect(shortFrame.toasts, 'no label may be painted over a live toast').toBe(0);

            expect(narrow.plates, 'labels still draw on the narrow canvas').toBeGreaterThan(0);
            expect(narrow.toasts, 'narrow canvas still uses desktop toast rules').toBe(0);
            expect(narrow.legend, 'labels must not cover the legend').toBe(0);
            expect(narrow.outside, 'labels stay inside the narrow canvas').toBe(0);
        }
    });
}

test('AS-LIVING: a saved charter reloads with its own nebula seed', async ({ page }) => {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();

    // Save from a different seed, then reload: the baked backdrop must follow
    // the save's RNG seed rather than the default STARFIELD_SEED.
    const expected = await page.evaluate(async () => {
        const { createNebulae } = await import('/astrolog/src/modules/Starfield.js');
        const game = window.__astrolog;
        game.random.seed = 4242;
        game.saveGame();
        return JSON.stringify(createNebulae(4242));
    });
    await page.reload();
    await page.waitForFunction(() => window.__astrolog?.renderer?.nebulae?.length >= 3);
    const actual = await page.evaluate(() => JSON.stringify(window.__astrolog.renderer.nebulae));
    expect(actual).toBe(expected);
});
