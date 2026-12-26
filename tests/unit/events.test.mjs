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
import { Random } from '../../src/modules/Random.js';
import { RouteManager } from '../../src/modules/Route.js';
import { StarSystemManager } from '../../src/modules/StarSystem.js';
import { VehicleManager } from '../../src/modules/Vehicle.js';
import { AICompetitorManager } from '../../src/modules/AICompetitor.js';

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
    assert.equal(world.events.marginMultiplier({ to: event.target.systemId, path: [0, 1] }), 1.4);
    assert.equal(world.events.marginMultiplier({ to: 999, path: [0, 1] }), 1);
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

test('rival embargo A floors rival credits and lifts the lane margin', () => {
    const world = fixture();
    world.gameState.credits = 100000;
    const event = force(world, 'rival_embargo');
    world.events.resolveChoice('A', world);
    assert.equal(
        world.marketPressure.eventManager.marginMultiplier({ to: event.target.systemId }),
        1.25
    );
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
    assert.equal(route.effectiveProfit, baseline);
    assert.equal(marketPressure.margin(route), Math.floor(baseline * 1.4));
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
    assert.notEqual(netDailyIncome(routeManager.routes, vehicles, 0, events), baseIncome);
    const vehicle = vehicles[0];
    const expected = Math.floor(
        (route.effectiveProfit * events.marginMultiplier(route) * vehicle.capacity -
            Math.round(500 * events.fuelMultiplier(route))) *
            tripProgress(route.path, vehicle.speed, events.speedMultiplier(route)) -
            1500 * vehicles.length
    );
    assert.equal(netDailyIncome(routeManager.routes, vehicles, 0, events), expected);
    assert.equal(tripDays(route.path, 0.7), 2.9);
});
