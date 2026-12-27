import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorld } from '../../scripts/sim.mjs';
import { fuelCost, netDailyIncome, netPerTrip, tripDays } from '../../src/modules/Economy.js';
import { bestTradesFrom, previewRoute } from '../../src/modules/Planner.js';
import { BALANCE } from '../../src/modules/balance.js';

const SEED = 7;

// A fresh seeded world with no routes and every freighter idle.
function freshWorld(seed = SEED) {
    const world = createWorld(seed);
    for (const route of world.routeManager.getActiveRoutes()) {
        world.routeManager.closeRoute(route.id);
    }
    world.marketPressure.refresh();
    return world;
}

function profitableGoods(from, to) {
    return from.exports.filter((e) => {
        const imp = to.imports.find((i) => i.id === e.id);
        return imp && imp.price > e.price;
    });
}

// First connected pair satisfying `accept`, scanning in a fixed order.
function findPair(world, accept = () => true) {
    const { starSystemManager } = world;
    for (const from of starSystemManager.starSystems) {
        for (const to of starSystemManager.starSystems) {
            if (from.id === to.id) continue;
            const path = starSystemManager.findPath(from.id, to.id);
            if (path && accept(from, to, path)) return { from, to, path };
        }
    }
    throw new Error('no matching pair in seeded world');
}

function giveDepots(world, ...ids) {
    for (const id of ids) world.gameState.addDepot(id);
}

test('best trades put actionable routes ahead of depot-blocked ones', () => {
    const world = freshWorld(42);
    const { from, to } = findPair(world, (f, t) => profitableGoods(f, t).length > 0);
    // Only the origin has a depot: routes to `to` are actionable, all others
    // are blocked by "Needs a depot" even if their delta would rank higher.
    giveDepots(world, from.id);
    const rows = bestTradesFrom(world, from.id, { limit: 8 });
    const blocked = rows.filter((r) => !r.ok);
    if (blocked.length > 0) {
        assert.ok(rows[0].ok, 'the first row must be pressable');
        const firstBlocked = rows.findIndex((r) => !r.ok);
        assert.ok(
            rows.slice(0, firstBlocked).every((r) => r.ok),
            'all actionable rows must precede blocked ones'
        );
        assert.ok(blocked.every((r) => r.depotsNeeded >= 1));
    }
});

test('options[0] equals what the game computes for the created route', () => {
    const world = freshWorld();
    const { from, to } = findPair(world, (f, t) => profitableGoods(f, t).length > 0);
    giveDepots(world, from.id, to.id);
    world.gameState.addWarehouse(from.id);

    const vehicle = world.vehicleManager.getAvailableVehicles()[0];
    const preview = previewRoute(world, from.id, to.id);
    assert.equal(preview.ok, true);
    assert.equal(preview.reason, null);
    const best = preview.options[0];

    const created = world.routeManager.createRoute(from.id, to.id, best.good, vehicle.id);
    assert.equal(created.success, true);
    const route = created.route;
    // One route on a lane is unpressured, so the fresh margin is the preview margin.
    route.effectiveProfit = world.marketPressure.margin(route);
    assert.equal(best.margin, route.effectiveProfit);
    assert.equal(best.buy, route.buyPrice);
    assert.equal(best.sell, route.sellPrice);
    assert.deepEqual(preview.path, route.path);
    assert.equal(preview.tripDays, route.tripDays);
    assert.equal(preview.tripDays, tripDays(route.path));
    assert.equal(preview.fuel, fuelCost(route.path));
    assert.equal(preview.hops, route.path.length - 1);
    assert.equal(best.netPerTrip, netPerTrip(route, vehicle, 0.1));
    assert.equal(best.netPerDay, Math.floor(best.netPerTrip / route.tripDays));
});

test('margin follows market pressure when present and base profit when absent', () => {
    const world = freshWorld();
    const { from, to } = findPair(world, (f, t) => profitableGoods(f, t).length > 0);
    const good = profitableGoods(from, to)[0];
    const base = to.imports.find((i) => i.id === good.id).price - good.price;

    const withPressure = previewRoute(world, from.id, to.id).options.find(
        (o) => o.good === good.id
    );
    assert.equal(
        withPressure.margin,
        world.marketPressure.margin({ from: from.id, to: to.id, good: good.id, profit: base })
    );

    const bare = { ...world, marketPressure: null };
    const without = previewRoute(bare, from.id, to.id).options.find((o) => o.good === good.id);
    assert.equal(without.margin, base);

    // A stub pressure proves the planner defers to it.
    const stub = { ...world, marketPressure: { margin: () => 1 } };
    assert.equal(
        previewRoute(stub, from.id, to.id).options.find((o) => o.good === good.id).margin,
        1
    );
});

test('options are one per profitable good and sorted by netPerDay', () => {
    const world = freshWorld();
    const { from, to } = findPair(world, (f, t) => profitableGoods(f, t).length >= 2);
    const preview = previewRoute(world, from.id, to.id);
    assert.equal(preview.options.length, profitableGoods(from, to).length);
    assert.equal(new Set(preview.options.map((o) => o.good)).size, preview.options.length);
    for (let i = 1; i < preview.options.length; i++) {
        assert.ok(preview.options[i - 1].netPerDay >= preview.options[i].netPerDay);
    }
    for (const o of preview.options) assert.ok(o.sell > o.buy);
});

test('every reason branch is reported, in order, with numbers kept when computable', () => {
    const world = freshWorld();
    const { starSystemManager, gameState, routeManager, vehicleManager } = world;
    const { from, to } = findPair(world, (f, t) => profitableGoods(f, t).length > 0);

    // 1. same system
    const same = previewRoute(world, from.id, from.id);
    assert.equal(same.ok, false);
    assert.match(same.reason, /must be different/);
    assert.equal(same.options.length, 0);

    // 2. no path: an isolated system with no hyperlanes
    const isolatedId = starSystemManager.starSystems.length;
    starSystemManager.starSystems.push({
        id: isolatedId,
        name: 'Nowhere',
        x: 0,
        y: 0,
        exports: [],
        imports: [],
    });
    gameState.initializeSystem(isolatedId);
    const noPath = previewRoute(world, from.id, isolatedId);
    assert.equal(noPath.ok, false);
    assert.match(noPath.reason, /No hyperlane path/);
    assert.equal(noPath.path, null);

    // unknown system
    assert.match(previewRoute(world, from.id, 99999).reason, /Unknown/);

    // 3. no profitable good (adjacent path exists, but nothing to trade)
    const dud = findPair(world, (f, t) => profitableGoods(f, t).length === 0);
    const noGood = previewRoute(world, dud.from.id, dud.to.id);
    assert.equal(noGood.ok, false);
    assert.match(noGood.reason, /No profitable good/);
    assert.equal(noGood.options.length, 0);
    assert.equal(noGood.tripDays, tripDays(noGood.path));

    // 4. missing depot names both systems, then just the missing one
    const noDepots = previewRoute(world, from.id, to.id);
    assert.equal(noDepots.ok, false);
    assert.ok(noDepots.reason.includes(from.name) && noDepots.reason.includes(to.name));
    assert.match(noDepots.reason, /depot/i);
    assert.ok(noDepots.options.length > 0, 'numbers survive a blocked preview');
    assert.equal(noDepots.fuel, fuelCost(noDepots.path));

    giveDepots(world, from.id);
    const oneDepot = previewRoute(world, from.id, to.id);
    assert.ok(oneDepot.reason.includes(to.name));
    assert.ok(!oneDepot.reason.includes(from.name));
    giveDepots(world, to.id);

    // 5. port slots full, naming the system
    for (let i = 0; i < gameState.getPortSlots(from.id); i++) {
        routeManager.routes.push({ id: 900 + i, active: true, from: from.id, to: isolatedId });
    }
    const full = previewRoute(world, from.id, to.id);
    assert.equal(full.ok, false);
    assert.match(full.reason, /Port slots full/);
    assert.ok(full.reason.includes(from.name));
    assert.ok(full.options.length > 0);

    // closed routes free their slot
    for (const r of routeManager.routes.filter((r) => r.id >= 900)) r.active = false;
    assert.equal(previewRoute(world, from.id, to.id).ok, true);

    // 6. no idle freighter
    for (const v of vehicleManager.vehicles) v.assignedRoute = 0;
    const busy = previewRoute(world, from.id, to.id);
    assert.equal(busy.ok, false);
    assert.match(busy.reason, /No idle freighter/);
    assert.ok(busy.options.length > 0);

    // an explicit idle vehicle overrides the fleet check
    const explicit = previewRoute(world, from.id, to.id, {
        vehicle: { capacity: 100, speed: 1, assignedRoute: null },
    });
    assert.equal(explicit.ok, true);
});

test('rule order: depot is reported before port slots and freighters', () => {
    const world = freshWorld();
    const { from, to } = findPair(world, (f, t) => profitableGoods(f, t).length > 0);
    for (let i = 0; i < 2; i++) {
        world.routeManager.routes.push({ id: 900 + i, active: true, from: from.id, to: to.id });
    }
    for (const v of world.vehicleManager.vehicles) v.assignedRoute = 0;
    assert.match(previewRoute(world, from.id, to.id).reason, /depot/i);
    giveDepots(world, from.id, to.id);
    assert.match(previewRoute(world, from.id, to.id).reason, /Port slots full/);
});

test('a stand-in freighter prices the trip when none is idle', () => {
    const world = freshWorld();
    const { from, to } = findPair(world, (f, t) => profitableGoods(f, t).length > 0);
    const idle = previewRoute(world, from.id, to.id).options[0];
    for (const v of world.vehicleManager.vehicles) v.assignedRoute = 0;
    const standIn = previewRoute(world, from.id, to.id).options[0];
    assert.deepEqual(standIn, idle);
});

test('bestTradesFrom: at most limit, reachable only, sorted, with blocked reasons', () => {
    const world = freshWorld();
    const { starSystemManager } = world;
    const source = findPair(world, (f, t) => profitableGoods(f, t).length > 0).from.id;
    const trades = bestTradesFrom(world, source, { limit: 5 });
    assert.ok(trades.length > 0 && trades.length <= 5);
    for (const t of trades) {
        assert.equal(t.from, source);
        assert.notEqual(t.to, source);
        assert.deepEqual(t.path, starSystemManager.findPath(source, t.to));
        assert.ok(t.good !== undefined && t.netPerDay !== undefined);
        assert.equal(t.options, undefined);
        // Flattened to the best option of the matching preview.
        const full = previewRoute(world, source, t.to);
        assert.equal(t.netPerDay, full.options[0].netPerDay);
        assert.equal(t.good, full.options[0].good);
        assert.equal(t.ok, full.ok);
        assert.equal(t.reason, full.reason);
    }
    for (let i = 1; i < trades.length; i++) {
        assert.ok(trades[i - 1].netPerDay >= trades[i].netPerDay);
    }
    // No depots yet, so the blocked reason is exposed to the UI.
    assert.ok(trades.some((t) => t.ok === false && /depot/i.test(t.reason)));
    assert.equal(bestTradesFrom(world, source).length, 3);
    assert.equal(bestTradesFrom(world, source, { limit: 0 }).length, 0);
});

test('bestTradesFrom never offers an unreachable system', () => {
    const world = freshWorld();
    const { starSystemManager, gameState } = world;
    const isolatedId = starSystemManager.starSystems.length;
    starSystemManager.starSystems.push({
        id: isolatedId,
        name: 'Nowhere',
        x: 0,
        y: 0,
        exports: [],
        imports: [{ id: 'x', name: 'X', price: 999 }],
    });
    gameState.initializeSystem(isolatedId);
    for (const system of starSystemManager.starSystems.slice(0, -1)) {
        assert.ok(
            !bestTradesFrom(world, system.id, { limit: 1000 }).some((t) => t.to === isolatedId)
        );
    }
    assert.deepEqual(bestTradesFrom(world, isolatedId, { limit: 10 }), []);
    assert.deepEqual(bestTradesFrom(world, 99999), []);
});

test('bestTradesFrom is deterministic for a seed', () => {
    const a = createWorld(11);
    const b = createWorld(11);
    for (const id of [0, 17, 42, 99]) {
        assert.deepEqual(
            bestTradesFrom(a, id, { limit: 10 }),
            bestTradesFrom(b, id, { limit: 10 })
        );
    }
});

test('bestTradesFrom on a 100-system world finishes in under 50 ms', () => {
    const world = freshWorld();
    assert.equal(world.starSystemManager.starSystems.length, 100);
    bestTradesFrom(world, 0); // warm up the JIT
    const start = performance.now();
    bestTradesFrom(world, 50, { limit: 3 });
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 50, `took ${elapsed.toFixed(2)} ms`);
});

function settledWorld(seed = 7) {
    const world = createWorld(seed);
    for (let i = 0; i < 10; i++) world.marketPressure.refresh();
    return world;
}

function dailyNet(world) {
    return netDailyIncome(
        world.routeManager.routes,
        world.vehicleManager.vehicles,
        world.gameState.tradeRights.length
    );
}

function createFromPreview(world, preview, option) {
    const vehicle = world.vehicleManager.getAvailableVehicles()[0];
    world.gameState.addDepot(preview.from);
    world.gameState.addDepot(preview.to);
    return world.routeManager.createRoute(preview.from, preview.to, option.good, vehicle.id);
}

// Prospective preview must equal the realized change once the pressure counts
// have settled: the true delta includes erosion on the player's other routes.
test('previewRoute deltaNetPerDay matches realized net change on a fresh lane', () => {
    const world = settledWorld();
    const { starSystemManager, routeManager } = world;
    const starter = routeManager.routes[0];
    let pair = null;
    for (const from of starSystemManager.starSystems) {
        for (const to of starSystemManager.starSystems) {
            if (from.id === to.id) continue;
            const path = starSystemManager.findPath(from.id, to.id);
            if (!path || path.length !== 2) continue;
            if (
                [starter.from, starter.to].includes(from.id) ||
                [starter.from, starter.to].includes(to.id)
            )
                continue;
            if (profitableGoods(from, to).length > 0) {
                pair = { from, to };
                break;
            }
        }
        if (pair) break;
    }
    assert.ok(pair, 'a fresh one-hop lane should exist in seed 7');
    const preview = previewRoute(world, pair.from.id, pair.to.id);
    const option = preview.options[0];
    assert.equal(option.saturation, 0);
    const before = dailyNet(world);
    assert.equal(createFromPreview(world, preview, option).success, true);
    for (let i = 0; i < 10; i++) world.marketPressure.refresh();
    assert.ok(
        Math.abs(dailyNet(world) - before - option.deltaNetPerDay) <= 1,
        `preview ${option.deltaNetPerDay} vs realized ${dailyNet(world) - before}`
    );
});

test('previewRoute deltaNetPerDay accounts for saturation on a duplicate lane', () => {
    const world = settledWorld();
    const starter = world.routeManager.routes[0];
    const preview = previewRoute(world, starter.from, starter.to);
    const option = preview.options.find((o) => o.saturation > 0);
    assert.ok(option, 'a second good on the starter lane should cannibalize it');
    const before = dailyNet(world);
    assert.equal(createFromPreview(world, preview, option).success, true);
    for (let i = 0; i < 10; i++) world.marketPressure.refresh();
    assert.ok(
        Math.abs(dailyNet(world) - before - option.deltaNetPerDay) <= 1,
        `preview ${option.deltaNetPerDay} vs realized ${dailyNet(world) - before}`
    );
    // The advertised net/day is the candidate's own post-saturation income.
    const created = world.routeManager.routes.at(-1);
    assert.ok(Math.abs(created.effectiveProfit - option.margin) <= 1);
});

test('warehouse bonus stays out of the delta: preview matches Daily Income (net) change', () => {
    const world = settledWorld();
    const starter = world.routeManager.routes[0];
    // Warehouses boost delivered credits but not netDailyIncome (the HUD's
    // Daily Income (net)), so the prospective delta must use the same basis.
    world.gameState.addWarehouse(starter.from);
    world.gameState.addWarehouse(starter.to);
    const preview = previewRoute(world, starter.from, starter.to);
    const fresh = preview.options.find((o) => o.saturation === 0);
    const eroding = preview.options.find((o) => o.saturation > 0);
    assert.ok(fresh && eroding, 'the starter pair should offer both kinds of option');

    for (const option of [fresh, eroding]) {
        const scenario = settledWorld();
        const s = scenario.routeManager.routes[0];
        scenario.gameState.addWarehouse(s.from);
        scenario.gameState.addWarehouse(s.to);
        const built = previewRoute(scenario, s.from, s.to);
        const picked = built.options.find((o) => o.good === option.good);
        const before = dailyNet(scenario);
        assert.equal(createFromPreview(scenario, built, picked).success, true);
        for (let i = 0; i < 10; i++) scenario.marketPressure.refresh();
        assert.ok(
            Math.abs(dailyNet(scenario) - before - picked.deltaNetPerDay) <= 1,
            `${option.good}: warehouse-aware delta ${picked.deltaNetPerDay} vs realized ${
                dailyNet(scenario) - before
            }`
        );
    }
});

test("bestTradesFrom ranks by prospective delta, not today's margin", () => {
    const world = settledWorld();
    const trades = bestTradesFrom(world, world.routeManager.routes[0].from, { limit: 10 });
    assert.ok(trades.length > 1);
    for (let i = 1; i < trades.length; i++) {
        assert.ok(
            trades[i - 1].deltaNetPerDay >= trades[i].deltaNetPerDay,
            'prospective deltas must be sorted descending'
        );
    }
});

// A row whose only blocker is an affordable depot must offer the next step
// (Buy depot) instead of a disabled Plan button: the row keeps its real
// reason and depot count, and is priced as it will run once the depot exists.
test('bestTradesFrom offers an affordable depot setup as the next step', () => {
    const world = freshWorld(42);
    const start = 0;
    const depotCost = BALANCE.depotCost;
    const scout = BALANCE.vehicleTiers.scout;
    // A bank that covers one depot and nothing else: with an idle freighter
    // already parked, the lane costs only its depots, so it is actionable.
    const trades = bestTradesFrom(world, start, {
        limit: 12,
        credits: depotCost,
        cheapestTier: scout,
    });
    const row = trades.find((t) => t.depotsNeeded > 0 && t.setup);
    assert.ok(row, 'an affordable depot must yield an enabled next step');
    assert.equal(row.ok, false);
    assert.match(row.reason, /^Needs a depot at /);
    assert.equal(row.setup.depotOutlay, row.depotsNeeded * depotCost);
    assert.equal(row.setup.needsFreighter, false);
    assert.equal(row.setup.tierCost, 0);
    assert.equal(row.setup.tierLabel, null);
    // The opened preview keeps the depot count: the row still reports setup.
    assert.equal(row.depotsNeeded, row.setup.depotOutlay / depotCost);
    // Below the depot price the row stays genuinely blocked.
    const broke = bestTradesFrom(world, start, {
        limit: 12,
        credits: depotCost - 1,
        cheapestTier: scout,
    });
    assert.equal(
        broke.some((t) => t.setup),
        false
    );
});

test('bestTradesFrom setup with no idle freighter needs the cheapest tier too', () => {
    const world = freshWorld(42);
    // No idle ship: the planner sees an empty idle list.
    const noIdle = {
        ...world,
        vehicleManager: { getAvailableVehicles: () => [] },
    };
    const start = 0;
    const depotCost = BALANCE.depotCost;
    const scout = BALANCE.vehicleTiers.scout;
    const depotOnly = bestTradesFrom(noIdle, start, {
        limit: 12,
        credits: depotCost,
        cheapestTier: scout,
    });
    assert.equal(
        depotOnly.some((t) => t.setup),
        false,
        'no ship: a depot-only setup must not be offered'
    );
    const withShip = bestTradesFrom(noIdle, start, {
        limit: 12,
        credits: depotCost + scout.cost,
        cheapestTier: scout,
    }).filter((t) => t.depotsNeeded > 0);
    if (withShip.length > 0) {
        for (const trade of withShip) {
            if (!trade.setup) continue;
            assert.equal(trade.setup.needsFreighter, true);
            assert.equal(trade.setup.tierCost, scout.cost);
            assert.equal(trade.setup.tierLabel, scout.label);
            assert.equal(trade.setup.depotOutlay, trade.depotsNeeded * depotCost);
        }
        assert.ok(
            withShip.some((t) => t.setup),
            'a funded depot+tier setup is actionable'
        );
    }
});
