// Unit tests for deterministic Galactic Dispatches (AS-LIVING:1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventManager, DISPATCH_IDS, FIRST_EVENT_DAY } from '../../src/modules/Events.js';
import { Charter } from '../../src/modules/Charter.js';
import {
    MarketPressure,
    netDailyIncome,
    tripDays,
    tripProgress,
} from '../../src/modules/Economy.js';
import { SaveManager, migrateSaveData, SAVE_VERSION } from '../../src/modules/SaveManager.js';
import { GameState } from '../../src/modules/GameState.js';
import { bestTradesFrom, routeNetPerDay, previewRoute } from '../../src/modules/Planner.js';
import { renderRouteList } from '../../src/modules/AssetPanels.js';
import { Random } from '../../src/modules/Random.js';
import { RouteManager } from '../../src/modules/Route.js';
import { StarSystemManager } from '../../src/modules/StarSystem.js';
import { VehicleManager } from '../../src/modules/Vehicle.js';
import { AICompetitorManager } from '../../src/modules/AICompetitor.js';
import { tierTradeoffs } from '../../src/modules/TierBuyPanel.js';
import { RoutePlannerPanel } from '../../src/modules/RoutePlannerPanel.js';
import { UIManager } from '../../src/modules/UIManager.js';

function system(id, exportsList = [], importsList = [], population = 100) {
    return {
        id,
        name: `System ${id}`,
        x: id * 10,
        y: 0,
        population,
        exports: exportsList,
        imports: importsList,
        color: '#fff',
    };
}
const good = (id, price) => ({ id, name: id, price });

function fixture() {
    const random = new Random(7);
    const gameState = new GameState();
    gameState.initializeSystem(0);
    gameState.initializeSystem(1);
    gameState.initializeSystem(2);
    gameState.addDepot(0);
    gameState.addDepot(1);
    const starSystemManager = new StarSystemManager(gameState, random);
    starSystemManager.starSystems = [
        system(0, [good('minerals', 10)], []),
        system(1, [], [good('minerals', 50), good('medicine', 100)], 400),
        system(2, [], [good('food', 20)], 800),
    ];
    starSystemManager.hyperLanes = [
        { from: 0, to: 1 },
        { from: 1, to: 2 },
    ];
    const vehicleManager = new VehicleManager();
    vehicleManager.createVehicle('hauler');
    vehicleManager.createVehicle('hauler');
    const pressure = new MarketPressure();
    const routeManager = new RouteManager(gameState, starSystemManager, vehicleManager, pressure);
    routeManager.eventManager = null;
    const aiCompetitorManager = new AICompetitorManager(
        gameState,
        starSystemManager,
        vehicleManager,
        routeManager,
        random,
        pressure
    );
    aiCompetitorManager.aiPlayers = [
        {
            id: 'ai',
            name: 'Rival',
            credits: 50000,
            depots: { 2: 1 },
            warehouses: {},
            vehicles: [],
            routes: [],
            tradeRights: [],
        },
    ];
    routeManager.createRoute(0, 1, 'minerals', 0);
    pressure.sourceFns = [
        () => routeManager.routes,
        () => aiCompetitorManager.aiPlayers.flatMap((ai) => ai.routes),
    ];
    pressure.refresh();
    const events = new EventManager(123);
    pressure.eventManager = events;
    routeManager.eventManager = events;
    return {
        events,
        gameState,
        routeManager,
        vehicleManager,
        starSystemManager,
        aiCompetitorManager,
        marketPressure: pressure,
        charter: new Charter(),
        random,
    };
}

function force(world, id) {
    world.events.pendingEvent = null;
    world.events.lastEventId = null;
    // Drive the isolated RNG to the requested dispatch deterministically.
    for (let i = 0; i < 100; i++) {
        const event = world.events.triggerEvent(world);
        if (event.id === id) return event;
        world.events.pendingEvent = null;
    }
    throw new Error(`dispatch ${id} never selected`);
}

test('isolated RNG and 14-18 day cadence; no consecutive repeat', () => {
    const world = fixture();
    const events = world.events;
    const worldState = world.random.getState();
    assert.equal(events.nextEventDay, FIRST_EVENT_DAY);
    assert.ok(events.rng.seed === (123 ^ 0x9e3779b9) >>> 0);
    const first = events.triggerEvent(world);
    assert.equal(world.random.getState(), worldState, 'world RNG untouched');
    events.resolveChoice('B', world);
    assert.ok(events.nextEventDay >= world.gameState.day + 14);
    assert.ok(events.nextEventDay <= world.gameState.day + 18);
    assert.notEqual(events.triggerEvent(world).id, first.id);
});

test('suppression rules', () => {
    const world = fixture();
    const { events, charter } = world;
    assert.equal(events.shouldTrigger(14, charter), true);
    assert.equal(events.shouldTrigger(13, charter), false);
    charter.status = 'won';
    assert.equal(events.shouldTrigger(20, charter), false);
    charter.status = 'running';
    charter.charterId = 'express';
    assert.equal(events.shouldTrigger(99, charter), false);
    charter.charterId = 'standard';
    events.pendingEvent = { id: 'trade_boom' };
    assert.equal(events.shouldTrigger(20, charter), false);
});

test('all five dispatches resolve with their specified modifiers', () => {
    for (const id of DISPATCH_IDS) {
        const world = fixture();
        world.gameState.credits = 100000;
        const event = force(world, id);
        assert.equal(event.id, id);
        assert.equal(event.choices[1].cost, 0);
        assert.match(event.title.length > 0 ? 'ok' : '', /ok/);
        const a = world.events.resolveChoice('A', world);
        assert.deepEqual(a, { ok: true, eventId: id, choice: 'A' });
        assert.equal(world.events.activeModifiers.length, 1);
        assert.equal(world.events.resolvedCount, 1);
        assert.equal(world.events.pendingEvent, null);
    }
});

test('unaffordable A disables the button and returns an error', () => {
    const world = fixture();
    const event = force(world, 'rival_embargo');
    world.gameState.credits = event.choices[0].cost - 1;
    const before = world.gameState.credits;
    assert.deepEqual(world.events.resolveChoice('A', world), {
        ok: false,
        error: 'Insufficient credits',
    });
    assert.equal(world.gameState.credits, before);
    assert.equal(world.events.pendingEvent.id, event.id);
    assert.deepEqual(world.events.resolveChoice('B', world), {
        ok: true,
        eventId: 'rival_embargo',
        choice: 'B',
    });
    assert.equal(world.gameState.credits, before + 8000);
});

test('trade_boom A/Luxury-free targeting and margin scope', () => {
    const world = fixture();
    world.gameState.credits = 100000;
    const event = force(world, 'trade_boom');
    assert.notEqual(event.target.goodId, 'luxury');
    world.events.resolveChoice('A', world);
    assert.equal(
        world.events.marginMultiplier({
            to: event.target.systemId,
            good: event.target.goodId,
            path: [0, 1],
        }),
        1.4
    );
    assert.equal(
        world.events.marginMultiplier({ to: 999, good: event.target.goodId, path: [0, 1] }),
        1
    );
});

test('solar storm B slows path routes; A cancels the storm', () => {
    const world = fixture();
    world.gameState.credits = 100000;
    force(world, 'solar_storm');
    world.events.resolveChoice('B', world);
    assert.equal(world.events.isStormActive(), true);
    const route = world.routeManager.routes[0];
    if ((route.path ?? []).includes(world.events.activeModifiers[0].systemId)) {
        assert.equal(world.events.speedMultiplier(route), 0.7);
    }
    force(world, 'solar_storm');
    world.events.resolveChoice('A', world);
    assert.equal(world.events.getActiveBeacons()[0].isStorm, false);
});

test('fuel subsidy changes fuel, not margin; spot rebate pays immediately', () => {
    const world = fixture();
    world.gameState.credits = 100000;
    force(world, 'fuel_subsidy');
    world.events.resolveChoice('A', world);
    assert.equal(world.events.fuelMultiplier({ to: 0, path: [0, 1] }), 0.65);
    assert.equal(world.events.marginMultiplier({ to: 0, path: [0, 1] }), 1);
    const before = world.gameState.credits;
    force(world, 'fuel_subsidy');
    world.events.resolveChoice('B', world);
    assert.equal(world.gameState.credits, before + 10000);
});

test('emergency medical grants a free depot or a port slot', () => {
    const world = fixture();
    world.gameState.credits = 100000;
    const event = force(world, 'emergency_medical');
    assert.ok(['medicine', 'food'].includes(event.target.goodId));
    const target = event.target.systemId;
    const hadDepot = world.gameState.getDepotCount(target) > 0;
    const slots = world.gameState.getPortSlots(target);
    world.events.resolveChoice('A', world);
    if (hadDepot) {
        assert.equal(world.gameState.getPortSlots(target), slots + 1);
    } else {
        assert.equal(world.gameState.getDepotCount(target), 1);
    }
});

test('rival embargo A charges the contesting rival exactly once', () => {
    const world = fixture();
    world.gameState.credits = 100000;
    // Give the rival two touching assets on the contested lane: one depot and
    // one active route. The bond must still be charged exactly once.
    const rival = world.aiCompetitorManager.aiPlayers[0];
    rival.depots[1] = 1;
    rival.routes.push({
        id: 0,
        from: 1,
        to: 2,
        good: 'minerals',
        path: [1, 2],
        active: true,
    });
    const event = force(world, 'rival_embargo');
    assert.deepEqual(event.target.rivalIds, [rival.id]);
    const before = rival.credits;
    world.events.resolveChoice('A', world);
    assert.equal(rival.credits, before - 15000);
    assert.equal(
        world.marketPressure.eventManager.marginMultiplier({ to: event.target.systemId }),
        1.25
    );
});

test('dispatch modifiers respect their goodId; only matching goods are affected', () => {
    const world = fixture();
    const events = world.events;
    events.addModifier({
        id: 'scoped',
        eventId: 'trade_boom',
        category: 'boom',
        isStorm: false,
        scope: 'system',
        systemId: 1,
        goodId: 'minerals',
        marginMultiplier: 1.4,
        speedMultiplier: 1,
        fuelMultiplier: 1,
        label: 'minerals only',
        expiresDay: 100,
    });
    assert.equal(events.marginMultiplier({ to: 1, good: 'minerals' }), 1.4);
    assert.equal(events.marginMultiplier({ to: 1, good: 'medicine' }), 1);
    assert.equal(events.marginMultiplier({ to: 2, good: 'minerals' }), 1);
    // A path-scoped storm must not leak onto a different cargo either.
    events.activeModifiers[0].scope = 'path';
    events.activeModifiers[0].systemId = 1;
    events.activeModifiers[0].path = [0, 1];
    assert.equal(events.marginMultiplier({ path: [0, 1], good: 'minerals' }), 1.4);
    assert.equal(events.marginMultiplier({ path: [0, 1], good: 'medicine' }), 1);
    // Path-scoped modifiers follow every system the route touches, including
    // the origin and intermediate hops, not only the destination.
    events.activeModifiers[0].goodId = null;
    assert.equal(events.marginMultiplier({ from: 1, to: 2, path: [1, 2] }), 1.4);
    assert.equal(events.marginMultiplier({ from: 0, to: 2, path: [0, 1, 2] }), 1.4);
    assert.equal(events.marginMultiplier({ from: 2, to: 0, path: [2, 1, 0] }), 1.4);
    assert.equal(events.marginMultiplier({ from: 2, to: 0, path: [2, 0] }), 1);
});

test('route list, planner and HUD agree on Net/day under an active dispatch', () => {
    const world = fixture();
    const { events, routeManager, marketPressure, vehicleManager } = world;
    const route = routeManager.routes[0];
    const vehicle = vehicleManager.getVehicle(route.vehicleId);
    // The fixture depot sits at the origin, so both ends carry the 0.1 bonus
    // the paid payout and the route list read from game state.
    const warehouseBonus =
        world.gameState.getWarehouseCount(route.from) + world.gameState.getWarehouseCount(route.to);
    const routeBonus = warehouseBonus * 0.1;
    const hudIncome = () =>
        netDailyIncome(routeManager.routes, vehicleManager.vehicles, 0, events) +
        1500 * vehicleManager.vehicles.length;
    const planned = routeNetPerDay(route, vehicle, routeBonus, events);
    assert.equal(planned, hudIncome(), 'planner and HUD use the same net/day basis');

    events.addModifier({
        id: 'sync',
        eventId: 'trade_boom',
        category: 'boom',
        isStorm: false,
        scope: 'system',
        systemId: route.to,
        goodId: route.good,
        marginMultiplier: 1.4,
        speedMultiplier: 1,
        fuelMultiplier: 1,
        label: 'sync',
        expiresDay: 100,
    });
    marketPressure.reapply();
    const plannedAfter = routeNetPerDay(route, vehicle, routeBonus, events);
    // Daily income (net) is the authoritative figure; the planner's per-route
    // net uses the identical integer margin and multipliers, to the credit.
    assert.equal(plannedAfter, hudIncome());
    assert.ok(plannedAfter > planned);
    assert.equal(route.effectiveProfit, marketPressure.margin(route));

    // The rendered route list is the third surface; it must not square the
    // dispatch multiplier by applying it a second time to an already-adjusted
    // MarketPressure margin.
    const container = { innerHTML: '' };
    const originalDocument = globalThis.document;
    globalThis.document = { getElementById: () => container };
    try {
        renderRouteList({
            ...world,
            routeManager: {
                getActiveRoutes: () => [route],
            },
        });
    } finally {
        globalThis.document = originalDocument;
    }
    const trueMargin = marketPressure.margin(route);
    assert.equal(trueMargin, route.effectiveProfit);
    assert.match(container.innerHTML, new RegExp(`Margin: ${trueMargin}cr/unit`));
    assert.match(container.innerHTML, new RegExp(`Net/day: ${plannedAfter} cr`));
    // The list must print the un-squared margin and a net/day that agrees with
    // the planner: margin x capacity - fuel, no second dispatch multiplier.
    assert.doesNotMatch(container.innerHTML, new RegExp(`Margin: ${trueMargin * 1.4}cr/unit`));
    assert.match(
        container.innerHTML,
        new RegExp(
            `Net/trip: ${Math.floor(trueMargin * vehicle.capacity * (1 + routeBonus)) - 500}cr`
        )
    );
    const preview = previewRoute(
        {
            starSystemManager: world.starSystemManager,
            gameState: world.gameState,
            vehicleManager: world.vehicleManager,
            routeManager: world.routeManager,
            marketPressure,
            eventManager: events,
        },
        0,
        1,
        { vehicle }
    );
    const option = preview.options.find((o) => o.good === route.good);
    const candidate = {
        from: route.from,
        to: route.to,
        good: route.good,
        path: route.path,
        profit: route.profit,
    };
    assert.equal(
        option.margin,
        marketPressure.marginWithCounts(candidate, marketPressure.prospectiveCounts(candidate))
    );
    assert.equal(option.netPerDay, routeNetPerDay(candidate, vehicle, 0, events, option.margin));
});

test('expiry, modifier cap and clamping', () => {
    const events = new EventManager(1);
    for (let i = 0; i < 6; i++)
        events.addModifier({ id: `m${i}`, marginMultiplier: 2, expiresDay: i });
    assert.equal(events.activeModifiers.length, 3);
    assert.equal(events.expireModifiers(4), 1);
    events.addModifier({
        id: 'slow',
        scope: 'all',
        marginMultiplier: 0.1,
        speedMultiplier: 0.1,
        fuelMultiplier: 2,
    });
    assert.equal(events.marginMultiplier({}), 0.5);
    assert.equal(events.speedMultiplier({}), 0.5);
    assert.equal(events.fuelMultiplier({}), 1.5);
    assert.equal(events.getActiveBeacons().length, 3);
});

test('v6 -> v7 migration defaults for Day <14 and Day >14', () => {
    const before = migrateSaveData({ version: 6, rng: { seed: 42 }, gameState: { day: 9 } });
    assert.equal(before.version, SAVE_VERSION);
    assert.equal(before.events.nextEventDay, 14);
    assert.equal(before.events.rngState, (42 ^ 0x9e3779b9) >>> 0);
    const after = migrateSaveData({ version: 6, rng: { seed: 42 }, gameState: { day: 30 } });
    assert.equal(after.events.nextEventDay, 35);
});

test('pending event serializes and restores; reload stays paused', () => {
    const world = fixture();
    const event = force(world, 'fuel_subsidy');
    const manager = new SaveManager();
    manager.storageKey = 'events-test-save';
    globalThis.localStorage = {
        store: new Map(),
        getItem(key) {
            return this.store.get(key) ?? null;
        },
        setItem(key, value) {
            this.store.set(key, value);
        },
        removeItem(key) {
            this.store.delete(key);
        },
    };
    manager.saveGame(
        world.gameState,
        world.starSystemManager,
        world.vehicleManager,
        world.routeManager,
        world.aiCompetitorManager,
        world.random,
        world.charter,
        null,
        'hauler',
        world.events
    );
    const saved = manager.loadGame();
    assert.equal(saved.version, SAVE_VERSION);
    assert.equal(saved.events.pendingEvent.id, event.id);
    const restored = new EventManager(1);
    restored.restore(saved.events);
    assert.equal(restored.pendingEvent.id, event.id);
    assert.deepEqual(restored.resolveChoice('B', world), {
        ok: true,
        eventId: 'fuel_subsidy',
        choice: 'B',
    });
    delete globalThis.localStorage;
});

test('same-day margin, speed and fuel sync across economy helpers', () => {
    const world = fixture();
    const { events, routeManager, marketPressure } = world;
    const route = routeManager.routes[0];
    const vehicles = world.vehicleManager.vehicles;
    const baseline = marketPressure.margin(route);
    const baseIncome = netDailyIncome(routeManager.routes, vehicles, 0, events);
    events.addModifier({
        id: 'sync',
        eventId: 'trade_boom',
        category: 'boom',
        isStorm: false,
        scope: 'all',
        systemId: route.to,
        goodId: route.good,
        marginMultiplier: 1.4,
        speedMultiplier: 0.7,
        fuelMultiplier: 0.65,
        label: 'sync test',
        expiresDay: 100,
    });
    marketPressure.reapply();
    assert.equal(marketPressure.margin(route), baseline * 1.4);
    // One source of truth: the cached margin, the printed margin and the payout
    // all read the same integer (base profit x pressure x dispatch modifiers).
    assert.equal(route.effectiveProfit, marketPressure.margin(route));
    assert.equal(
        route.effectiveProfit,
        Math.floor(route.profit * marketPressure.factor(route) * 1.4)
    );
    const withEvent = marketPressure.prospectiveMargin(route);
    const withoutEvent = marketPressure.marginWithCounts(
        route,
        marketPressure.prospectiveCounts(route)
    );
    marketPressure.eventManager = null;
    assert.ok(
        withEvent > marketPressure.prospectiveMargin(route),
        'dispatch multiplier raises the prospective margin'
    );
    marketPressure.eventManager = events;
    assert.equal(withEvent, withoutEvent);
    marketPressure.reapply();
    assert.notEqual(netDailyIncome(routeManager.routes, vehicles, 0, events), baseIncome);
    const vehicle = vehicles[0];
    // netDailyIncome is the no-warehouse-bonus basis the HUD and planner use:
    // floor((margin x capacity - fuel) x per-day) - upkeep of the whole fleet,
    // where margin is the cached true margin (effectiveProfit = 56 after
    // reapply) and fuel/speed come from the dispatch multipliers.
    const expected = Math.floor(
        (route.effectiveProfit * vehicle.capacity -
            Math.round(500 * events.fuelMultiplier(route))) *
            tripProgress(route.path, vehicle.speed, events.speedMultiplier(route)) -
            1500 * vehicles.length
    );
    assert.equal(netDailyIncome(routeManager.routes, vehicles, 0, events), expected);
    assert.equal(tripDays(route.path, 0.7), 2.9);
});

test('trade_boom targets any reachable non-Luxury importer, not only owned depots', () => {
    const world = fixture();
    // System 2 imports food and is reachable from depot 0; system 1 (owned
    // depot) imports minerals and medicine. No owned-depot bias.
    const seen = new Set();
    for (let i = 0; i < 40; i++) {
        world.events.pendingEvent = null;
        world.events.lastEventId = null;
        const event = world.events.triggerEvent(world);
        if (event.id !== 'trade_boom') continue;
        seen.add(event.target.systemId);
    }
    assert.ok(seen.has(2) || seen.has(1), 'boom targets a reachable importer');
    assert.ok(
        [...seen].every((id) => [1, 2].includes(id)),
        'never targets a non-importer'
    );
    // With no reachable importer at all, the fallback is any non-Luxury importer.
    const isolated = fixture();
    isolated.starSystemManager.hyperLanes = [];
    isolated.starSystemManager.findPath = () => null;
    isolated.starSystemManager.starSystems[1].imports.push(good('luxury', 999));
    const event = isolated.events.triggerEvent(isolated);
    if (event.id === 'trade_boom') {
        assert.notEqual(event.target.goodId, 'luxury');
        assert.ok([1, 2].includes(event.target.systemId));
    }
});

test('trade_boom B is scoped to the same target system (not global)', () => {
    const world = fixture();
    world.gameState.credits = 100000;
    const event = force(world, 'trade_boom');
    world.events.resolveChoice('B', world);
    const modifier = world.events.activeModifiers[0];
    assert.equal(modifier.scope, 'system');
    assert.equal(modifier.systemId, event.target.systemId);
    assert.equal(modifier.marginMultiplier, 1.2);
    assert.equal(
        world.events.marginMultiplier({ to: event.target.systemId, good: event.target.goodId }),
        1.2
    );
    assert.equal(
        world.events.marginMultiplier({ to: 9 - event.target.systemId, good: event.target.goodId }),
        1
    );
});

test('solar_storm can target any system on an active route, not only destinations', () => {
    const world = fixture();
    // Route 0 -> 1 -> 2 spans systems 0, 1 and 2; add a long active route so
    // intermediates are eligible too.
    world.routeManager.routes[0].path = [0, 1, 2];
    const seen = new Set();
    for (let i = 0; i < 60; i++) {
        world.events.pendingEvent = null;
        world.events.lastEventId = null;
        const event = world.events.triggerEvent(world);
        if (event.id === 'solar_storm') seen.add(event.target.systemId);
    }
    assert.ok([...seen].every((id) => [0, 1, 2].includes(id)));
    // Fallback with no active routes: the first player depot.
    const idle = fixture();
    idle.routeManager.routes.forEach((r) => (r.active = false));
    for (let i = 0; i < 60; i++) {
        idle.events.pendingEvent = null;
        idle.events.lastEventId = null;
        const event = idle.events.triggerEvent(idle);
        if (event.id === 'solar_storm') assert.equal(event.target.systemId, 0);
    }
});

test('emergency_medical picks the highest-population unowned relief importer, then falls back to system 0', () => {
    const world = fixture();
    world.starSystemManager.starSystems[2] = system(2, [], [good('food', 20)], 800);
    world.starSystemManager.starSystems[1] = system(
        1,
        [],
        [good('medicine', 100), good('food', 30)],
        400
    );
    const event = force(world, 'emergency_medical');
    assert.equal(event.target.systemId, 2);
    assert.equal(event.target.goodId, 'food');

    // When cities with owned depots are the only importers, the fallback is the
    // highest-population importer — never a populated non-importer.
    const owned = fixture();
    owned.starSystemManager.starSystems[0].imports = [good('medicine', 90)];
    owned.starSystemManager.starSystems[1].imports = [good('food', 90)];
    owned.starSystemManager.starSystems[2].imports = [];
    const fallback = force(owned, 'emergency_medical');
    assert.ok([0, 1].includes(fallback.target.systemId));
    assert.ok(['medicine', 'food'].includes(fallback.target.goodId));

    // No relief importer exists at all: system 0.
    const dry = fixture();
    dry.starSystemManager.starSystems.forEach((s) => (s.imports = []));
    const none = force(dry, 'emergency_medical');
    assert.equal(none.target.systemId, 0);
});

test('rival_embargo covers rival sites outside player endpoints, top-route fallback and multi-rival charges', () => {
    // Rival depot at system 2, which no player route ends at or touches except
    // as a destination: it is a rival site regardless.
    const world = fixture();
    world.gameState.credits = 100000;
    world.routeManager.routes[0].path = [0, 1];
    const event = force(world, 'rival_embargo');
    assert.equal(event.target.systemId, 2);
    assert.deepEqual(event.target.rivalIds, ['ai']);

    // Two rivals at the selected site: both are charged the arbitration bond.
    const shared = fixture();
    shared.gameState.credits = 100000;
    shared.aiCompetitorManager.aiPlayers.push({
        id: 'ai2',
        name: 'Rival 2',
        credits: 80000,
        depots: { 2: 1 },
        warehouses: {},
        vehicles: [],
        routes: [],
        tradeRights: [],
    });
    const two = force(shared, 'rival_embargo');
    assert.deepEqual([...two.target.rivalIds].sort(), ['ai', 'ai2']);
    shared.events.resolveChoice('A', shared);
    assert.equal(shared.aiCompetitorManager.aiPlayers[1].credits, 80000 - 15000);

    // No rival site at all: fall back to the top player route's endpoint.
    const noRival = fixture();
    noRival.aiCompetitorManager.aiPlayers = [];
    const top = noRival.routeManager.routes[0];
    const fallback = force(noRival, 'rival_embargo');
    assert.equal(fallback.target.systemId, top.to);
    assert.deepEqual(fallback.target.rivalIds, []);
    // Later-routed changes to the top route's profit/revenue follow the current ranking.
    noRival.routeManager.routes.push({
        id: 99,
        from: 1,
        to: 2,
        good: 'food',
        path: [1, 2],
        profit: 500,
        active: true,
    });
    noRival.routeManager.routes[1].effectiveProfit = 900;
    const retargeted = force(noRival, 'rival_embargo');
    assert.equal(retargeted.target.systemId, 2);
});

test('restore() validates and caps saved dispatch state', () => {
    const world = fixture();
    const manager = new EventManager(1);
    manager.restore({
        rngState: 'not-a-number',
        nextEventDay: 'tomorrow',
        lastEventId: 'invented_dispatch',
        resolvedCount: NaN,
        pendingEvent: {
            id: 'trade_boom',
            target: { systemId: 1, goodId: 'minerals' },
            choices: [
                { key: 'A', cost: 1 },
                { key: 'B', cost: -500 },
            ],
            offeredDay: 14,
        },
        activeModifiers: [
            ...Array.from({ length: 6 }, (_, i) => ({
                id: `m${i}`,
                marginMultiplier: 1.1,
                expiresDay: 100,
            })),
            null,
            { id: 42 },
            { id: 'bad-scope', scope: 'galaxy', marginMultiplier: 'high' },
        ],
    });
    // Costs and choices come from the catalog, never from the saved object.
    assert.equal(manager.pendingEvent.choices.find((c) => c.key === 'A').cost, 15000);
    assert.equal(manager.pendingEvent.choices.find((c) => c.key === 'B').cost, 0);
    assert.equal(manager.lastEventId, null);
    assert.equal(manager.resolvedCount, 0);
    assert.equal(manager.nextEventDay, FIRST_EVENT_DAY);
    // Malformed entries dropped, numeric fields sanitised, list capped at three.
    assert.ok(manager.activeModifiers.length <= 3);
    assert.equal(manager.activeModifiers.at(-1).id, 'bad-scope');
    assert.equal(manager.activeModifiers.at(-1).scope, 'all');
    assert.equal(manager.activeModifiers.at(-1).marginMultiplier, 1);
    assert.equal(manager.activeModifiers.at(-1).speedMultiplier, 1);
    assert.equal(manager.activeModifiers.at(-1).expiresDay, 0);
    // Unknown dispatch ids are dropped on restore; the saved pending event is
    // rebuilt from the catalog with the saved target.
    const other = new EventManager(1);
    other.restore({ pendingEvent: { id: 'mystery' }, activeModifiers: [] });
    assert.equal(other.pendingEvent, null);
    // Sanitised pending events can be resolved with the normal credits check.
    assert.deepEqual(manager.resolveChoice('A', world), {
        ok: false,
        error: 'Insufficient credits',
    });
});

test('rival routes are exempt from the player dispatch multipliers, including after loading an old save', () => {
    const world = fixture();
    const { events, marketPressure } = world;
    const rival = world.aiCompetitorManager.aiPlayers[0];
    // A rival route on the very lane and good a 'all'-scope dispatch hits.
    const rivalRoute = {
        id: 'ai_route_0',
        from: 0,
        to: 1,
        good: 'minerals',
        vehicleId: 'ai_vehicle_0',
        path: [0, 1],
        buyPrice: 10,
        sellPrice: 50,
        profit: 40,
        tripDays: 2,
        active: true,
        hasExclusiveRights: false,
        owner: 'rival',
    };
    rival.routes.push(rivalRoute);
    rival.vehicle = { id: 'ai_vehicle_0' };
    // A player route on the same lane — the control that DOES see the modifiers.
    const playerRoute = world.routeManager.routes[0];
    assert.equal(playerRoute.owner, 'player');
    world.gameState.credits = 100000;
    events.addModifier({
        id: 'rival_exempt',
        eventId: 'fuel_subsidy',
        category: 'contract',
        isStorm: false,
        scope: 'all',
        systemId: 0,
        goodId: null,
        marginMultiplier: 1.5,
        speedMultiplier: 0.7,
        fuelMultiplier: 0.65,
        label: 'all-scope dispatch',
        expiresDay: 100,
    });
    assert.equal(events.marginMultiplier(rivalRoute), 1);
    assert.equal(events.speedMultiplier(rivalRoute), 1);
    assert.equal(events.fuelMultiplier(rivalRoute), 1);
    assert.equal(events.marginMultiplier(playerRoute), 1.5);
    assert.equal(events.speedMultiplier(playerRoute), 0.7);
    assert.equal(events.fuelMultiplier(playerRoute), 0.65);
    // Market pressure must not leak the player's dispatch margin into a rival's
    // cached effectiveProfit.
    marketPressure.sourceFns = [
        () => world.routeManager.routes,
        () => world.aiCompetitorManager.aiPlayers.flatMap((ai) => ai.routes),
    ];
    marketPressure.refresh();
    assert.equal(
        rivalRoute.effectiveProfit,
        Math.floor(rivalRoute.profit * marketPressure.factor(rivalRoute))
    );
    assert.ok(
        playerRoute.effectiveProfit >
            Math.floor(playerRoute.profit * marketPressure.factor(playerRoute))
    );

    // Old save: ownership is absent from the serialized routes; restore must
    // stamp it from the list the route was loaded from, never guess by id.
    const manager = new SaveManager();
    const playerMgr = { routes: [] };
    manager.restoreRoutes(playerMgr, [
        {
            id: 'ai0_route_0',
            from: 0,
            to: 1,
            good: 'minerals',
            vehicleId: 0,
            path: [0, 1],
            buyPrice: 10,
            sellPrice: 50,
            profit: 40,
            tripDays: 2,
            active: true,
            hasExclusiveRights: false,
        },
    ]);
    assert.equal(playerMgr.routes[0].owner, 'player');
    const aiMgr = { aiPlayers: [] };
    manager.restoreAIPlayers(aiMgr, [
        {
            id: 0,
            name: 'Rival',
            credits: 0,
            aggression: 0.5,
            efficiency: 0.8,
            depots: {},
            warehouses: {},
            vehicles: [],
            routes: [
                {
                    id: 'route_0',
                    from: 0,
                    to: 1,
                    good: 'minerals',
                    vehicleId: 'ai_vehicle_0',
                    path: [0, 1],
                    buyPrice: 10,
                    sellPrice: 50,
                    profit: 40,
                    tripDays: 2,
                    active: true,
                    hasExclusiveRights: false,
                },
            ],
            tradeRights: [],
        },
    ]);
    const restoredRival = aiMgr.aiPlayers[0].routes[0];
    assert.equal(restoredRival.owner, 'rival');
    assert.equal(events.marginMultiplier(restoredRival), 1);
    assert.equal(events.speedMultiplier(restoredRival), 1);
    assert.equal(events.fuelMultiplier(restoredRival), 1);
    // The player's restored legacy route (no owner) does see the dispatch.
    assert.equal(events.marginMultiplier(playerMgr.routes[0]), 1.5);
});

// R2: the freighter shop and every planner panel must read the SAME dispatch
// modifiers as the payouts: margin, storm speed and fuel rebate. The shop
// (tierTradeoffs) and the planner summary were the two surfaces that ignored
// speed/fuel; the planner's BestTrades path must agree too.
test('freighter shop, planner summary and BestTrades apply storm speed and fuel rebate', () => {
    const world = fixture();
    const { events, routeManager, marketPressure, vehicleManager } = world;
    const route = routeManager.routes[0];
    const vehicle = vehicleManager.getVehicle(route.vehicleId);
    const ctx = {
        starSystemManager: world.starSystemManager,
        gameState: world.gameState,
        vehicleManager,
        routeManager,
        marketPressure,
        eventManager: events,
    };
    const shopBefore = tierTradeoffs(route, events);
    const plannerBefore = routeNetPerDay(route, vehicle, 0, events);

    events.addModifier({
        id: 'storm-fuel',
        eventId: 'solar_storm',
        category: 'storm',
        isStorm: true,
        scope: 'all',
        systemId: route.to,
        goodId: null,
        marginMultiplier: 0.85,
        speedMultiplier: 0.7,
        fuelMultiplier: 0.65,
        label: 'storm + fuel rebate',
        expiresDay: 100,
    });
    marketPressure.reapply();
    const trueMargin = marketPressure.margin(route);
    assert.equal(route.effectiveProfit, trueMargin);

    // Every tier row is re-priced by the dispatch: margin x capacity - fuel at
    // the dispatch speed and fuel multipliers, floored.
    const shopAfter = tierTradeoffs(route, events);
    for (const row of shopAfter) {
        const before = shopBefore.find((b) => b.id === row.id);
        const expected = Math.floor(
            (trueMargin * row.capacity - Math.round(500 * events.fuelMultiplier(route))) *
                tripProgress(route.path, row.speed, events.speedMultiplier(route))
        );
        assert.equal(row.netPerDay, expected, `${row.id} shop net/day matches the payout formula`);
        assert.notEqual(row.netPerDay, before.netPerDay, `${row.id} moved under the dispatch`);
    }
    // The shop and the route list agree to the credit for the hauler (the R2
    // probe: shop reported 6,250 while the route list gave 4,375).
    const hauler = shopAfter.find((r) => r.id === 'hauler');
    assert.equal(hauler.netPerDay, routeNetPerDay(route, vehicle, 0, events));
    // Planner per-route net moved with the same modifiers and agrees with the
    // HUD basis (netDailyIncome for one freighter route, no upkeep difference).
    assert.notEqual(routeNetPerDay(route, vehicle, 0, events), plannerBefore);
    assert.equal(
        routeNetPerDay(route, vehicle, 0, events),
        Math.floor(
            (trueMargin * vehicle.capacity - Math.round(500 * events.fuelMultiplier(route))) *
                tripProgress(route.path, vehicle.speed, events.speedMultiplier(route))
        )
    );
    // BestTrades (bestTradesFrom) receives the same ctx.eventManager and its
    // row must not contradict the planner's preview for the same lane.
    const preview = previewRoute(ctx, route.from, route.to, { vehicle });
    const option = preview.options.find((o) => o.good === route.good);
    assert.ok(option, 'preview still offers the route good');
    const best = bestTradesFrom(ctx, route.from, { limit: 5 });
    const bestRow = best.find((row) => row.to === route.to && row.good === route.good);
    if (bestRow) assert.equal(bestRow.netPerDay, option.netPerDay);
    // Without a dispatch manager the shop falls back to the base numbers.
    const plainShop = tierTradeoffs(route, null);
    assert.ok(
        plainShop.some((row) => row.netPerDay !== shopAfter.find((s) => s.id === row.id).netPerDay)
    );
});

test('planner panel summary shows storm speed, fuel rebate and margin from the dispatch', () => {
    const world = fixture();
    const { events, routeManager, marketPressure } = world;
    const route = routeManager.routes[0];
    const html = () => {
        const originalDocument = globalThis.document;
        globalThis.document = { getElementById: () => null, addEventListener: () => {} };
        try {
            const panel = new RoutePlannerPanel({ ctx: { ...world, eventManager: events } });
            Object.assign(panel, { fromId: route.from, toId: route.to, goodId: route.good });
            return panel.renderPreview().html;
        } finally {
            globalThis.document = originalDocument;
        }
    };
    const summary = (text) => text.match(/<p id="plan-summary">(.*?)<\/p>/s)[1];
    const before = summary(html());
    assert.match(before, new RegExp(`${tripDays(route.path)} days/trip · fuel 500cr/trip$`));

    events.addModifier({
        id: 'storm-fuel',
        eventId: 'solar_storm',
        category: 'storm',
        isStorm: true,
        scope: 'all',
        systemId: route.to,
        goodId: null,
        marginMultiplier: 0.85,
        speedMultiplier: 0.7,
        fuelMultiplier: 0.65,
        label: 'storm + fuel rebate',
        expiresDay: 100,
    });
    marketPressure.reapply();
    const after = summary(html());
    assert.ok(after.includes(`${tripDays(route.path, 0.7)} days/trip · fuel 325cr/trip`), after);
    assert.ok(after.includes('Dispatch: speed ×0.7 · fuel ×0.65 · margin ×0.85'), after);
});

test('a dispatch choice states its effect once, and says what is missing when unaffordable', () => {
    const choices = [
        { key: 'A', label: 'Sign', cost: 12000, description: '-35% fuel for 18 days.' },
        { key: 'B', label: 'Rebate', cost: 0, description: 'Free: rebate paid now.' },
    ];
    for (const view of UIManager.eventChoiceViews(choices, 50000)) {
        assert.equal(view.note, '', `${view.key} must not repeat its effect or cost`);
        assert.equal(view.disabled, false);
    }
    const [a, b] = UIManager.eventChoiceViews(choices, 100);
    assert.equal(a.disabled, true);
    assert.match(a.note, /^Requires 12.000 cr — you have 100 cr$/);
    assert.equal(b.disabled, false);
    // A choice without effect text still tells the player B is always there.
    const [bare] = UIManager.eventChoiceViews([{ key: 'B', label: 'Skip' }], 0);
    assert.match(bare.note, /always available/);
});

test('speedMultiplierForNextDay drops storms that expire on the coming day', () => {
    const events = new EventManager(42);
    const route = { path: [0, 1], from: 0, to: 1, good: 'minerals' };
    events.addModifier({
        eventId: 'ending',
        systemId: 1,
        scope: 'system',
        category: 'storm',
        isStorm: true,
        expiresDay: 7,
        speedMultiplier: 0.7,
    });
    events.addModifier({
        eventId: 'ongoing',
        systemId: 1,
        scope: 'system',
        category: 'storm',
        isStorm: true,
        expiresDay: 8,
        speedMultiplier: 0.8,
    });

    // The active modifier is still visible for UI beacons and today's economy.
    assert.equal(events.speedMultiplier(route), 0.7 * 0.8);
    // advanceWorldDay() increments the day, then expires `expiresDay < day`,
    // so `ending` is gone by the time the next step interpolates.
    assert.equal(events.speedMultiplierForNextDay(route, 7), 0.8);
    assert.equal(events.activeModifiers.length, 2, 'the query must not mutate state');
    assert.equal(events.speedMultiplierForNextDay(route, 8), 1);
});
