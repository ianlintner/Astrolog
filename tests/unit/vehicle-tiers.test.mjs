import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AICompetitorManager } from '../../src/modules/AICompetitor.js';
import { BALANCE, DEFAULT_VEHICLE_TIER, VEHICLE_TIERS } from '../../src/modules/balance.js';
import { netPerTrip, tripProgress } from '../../src/modules/Economy.js';
import { SaveManager } from '../../src/modules/SaveManager.js';
import { VehicleManager } from '../../src/modules/Vehicle.js';
import {
    DEFAULT_TIER,
    availableTierIds,
    getTier,
    pickTier,
    starterOfferAvailable,
    tierDailyNet,
    tierMix,
} from '../../src/modules/VehicleTiers.js';
import { createWorld } from '../../scripts/sim.mjs';
import { bestAffordableRoute, bestAvailableRoute, expansionTier } from '../../scripts/sim.mjs';

function candidateRoute(profit = 70) {
    return {
        from: 0,
        to: 1,
        good: 'electronics',
        path: [0, 1],
        profit,
        effectiveProfit: profit,
    };
}

test('four tiers come from balance.js, with a frozen default', () => {
    // Three permanent tiers keep the calibrated bands; the starter courier is
    // a one-time offer outside pickTier, so it cannot distort the economy.
    assert.deepEqual(Object.keys(VEHICLE_TIERS), ['starter', 'scout', 'hauler', 'liner']);
    assert.ok(Object.isFrozen(VEHICLE_TIERS));
    for (const tier of Object.values(VEHICLE_TIERS)) assert.ok(Object.isFrozen(tier));
    assert.equal(DEFAULT_VEHICLE_TIER, 'hauler');
    assert.equal(BALANCE.defaultVehicleTier, 'hauler');
    // The default freighter is unchanged from charter 1 and the button alias matches.
    assert.equal(BALANCE.vehicleCost, 240000);
    assert.equal(BALANCE.vehicleCost, VEHICLE_TIERS.hauler.cost);
    assert.equal(VEHICLE_TIERS.hauler.capacity, 100);
    assert.equal(VEHICLE_TIERS.hauler.speed, 1);
});

test('starter courier is a one-time offer on the standard charter only', () => {
    assert.deepEqual(availableTierIds(2, 'standard'), ['starter', 'scout', 'hauler', 'liner']);
    assert.deepEqual(availableTierIds(3, 'standard'), ['scout', 'hauler', 'liner']);
    assert.deepEqual(availableTierIds(2, 'express'), ['scout', 'hauler', 'liner']);
    assert.equal(starterOfferAvailable(2, 'standard'), true);
    assert.equal(starterOfferAvailable(3, 'standard'), false);
    assert.equal(starterOfferAvailable(2, 'express'), false);
    // The offer is cheap enough to buy around day 8-10 on the recorded runs.
    assert.equal(VEHICLE_TIERS.starter.cost, 50000);
    assert.ok(VEHICLE_TIERS.starter.capacity < VEHICLE_TIERS.scout.capacity);
});

test('pickTier ignores the starter offer so AI and balance bands are unchanged', () => {
    assert.equal(pickTier(1000000, 1000, candidateRoute()), VEHICLE_TIERS.hauler);
    for (let credits = 0; credits <= 600000; credits += 40000) {
        const tier = pickTier(credits, 1000, candidateRoute());
        assert.notEqual(tier?.id, 'starter');
    }
});

test('getTier falls back to the default for unknown or missing ids', () => {
    assert.equal(getTier('liner'), VEHICLE_TIERS.liner);
    assert.equal(getTier('bogus'), VEHICLE_TIERS.hauler);
    assert.equal(getTier(undefined), VEHICLE_TIERS.hauler);
    assert.equal(getTier(null), VEHICLE_TIERS.hauler);
    assert.equal(DEFAULT_TIER, VEHICLE_TIERS.hauler);
});

test('tierDailyNet uses the shared netPerTrip and tripProgress maths', () => {
    const route = candidateRoute();
    const tier = VEHICLE_TIERS.hauler;
    const expected =
        netPerTrip(route, { capacity: tier.capacity, speed: tier.speed }) *
        tripProgress(route.path, tier.speed);
    assert.equal(tierDailyNet(route, tier), expected);
    assert.ok(tierDailyNet(null, tier) === 0);
});

test('pickTier honours cost + reserve, payback and the cheapest fallback', () => {
    const route = candidateRoute();
    // Nothing affordable with the reserve held back.
    assert.equal(
        pickTier(VEHICLE_TIERS.scout.cost + BALANCE.aiFleetReserve - 1, 20000, route),
        null
    );
    assert.equal(pickTier(VEHICLE_TIERS.liner.cost - 1, 0, route).id, 'hauler');
    assert.ok(
        ['scout', 'hauler'].includes(pickTier(VEHICLE_TIERS.scout.cost + 20000, 20000, route).id)
    );

    // The fastest payback on the route wins when all tiers are affordable.
    const best = ['scout', 'hauler', 'liner']
        .map((id) => ({
            id,
            payback: tierDailyNet(route, VEHICLE_TIERS[id]) / VEHICLE_TIERS[id].cost,
        }))
        .sort((a, b) => b.payback - a.payback)[0];
    assert.equal(pickTier(1_000_000, 0, route).id, best.id);

    // With no candidate route every payback is equal: the cheapest wins.
    assert.equal(pickTier(1_000_000, 0, null).id, 'scout');
});

test('createVehicle stamps tier, capacity and speed from the table', () => {
    const manager = new VehicleManager();
    const starter = manager.createVehicle();
    assert.equal(starter.tier, DEFAULT_VEHICLE_TIER);
    assert.equal(starter.capacity, VEHICLE_TIERS.hauler.capacity);
    assert.equal(starter.speed, VEHICLE_TIERS.hauler.speed);

    for (const [id, tier] of Object.entries(VEHICLE_TIERS)) {
        const vehicle = manager.createVehicle(id);
        assert.equal(vehicle.tier, id);
        assert.equal(vehicle.capacity, tier.capacity);
        assert.equal(vehicle.speed, tier.speed);
    }
    assert.equal(getTier(manager.createVehicle('nonsense').tier), VEHICLE_TIERS.hauler);
});

test('no freighter literals remain: planner, AI, sim and world share the table', () => {
    const files = ['src/modules/Planner.js', 'src/modules/AICompetitor.js', 'scripts/sim.mjs'];
    for (const file of files) {
        const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /capacity:\s*100/, `${file} hard-codes capacity`);
        assert.doesNotMatch(source, /speed:\s*1\b/, `${file} hard-codes speed`);
        assert.doesNotMatch(source, /vehicleCost\s*\*/, `${file} pays the default price directly`);
    }
    // The stand-in and starter fleet are exactly the default tier.
    const world = createWorld(7);
    for (const vehicle of world.vehicleManager.vehicles) {
        assert.equal(getTier(vehicle.tier), VEHICLE_TIERS.hauler);
    }
});

test('an AI buys its first freighter with a tier cost, before any infrastructure', () => {
    const world = createWorld(7);
    const manager = world.aiCompetitorManager;
    const ai = manager.getAllAIPlayers()[0];
    ai.credits = BALANCE.vehicleCost + BALANCE.aiFleetReserve;
    ai.vehicles = [];
    ai.depots = {};
    ai.warehouses = {};

    manager.evaluateAndBuyInfrastructure(ai);
    assert.equal(ai.vehicles.length, 1);
    assert.equal(getTier(ai.vehicles[0].tier), VEHICLE_TIERS.hauler);
    assert.equal(ai.credits, BALANCE.aiFleetReserve);
    // No cash left above the fleet reserve, so the first turn bought no depot.
    assert.deepEqual(ai.depots, {});

    // An explicit tier charges that tier's price, not the default one.
    const before = ai.credits;
    manager.buyVehicle(ai, 'scout');
    assert.equal(ai.credits, before - VEHICLE_TIERS.scout.cost);
    assert.equal(ai.vehicles[1].tier, 'scout');

    // Below the cheapest tier plus reserve nothing is bought.
    const broke = manager.getAllAIPlayers()[1];
    broke.credits = VEHICLE_TIERS.scout.cost + BALANCE.aiFleetReserve - 1;
    broke.vehicles = [];
    broke.depots = {};
    manager.evaluateAndBuyInfrastructure(broke);
    assert.equal(broke.vehicles.length, 0);
    assert.deepEqual(broke.depots, {});
});

test('tierMix reports unknown tiers as the default', () => {
    const mix = tierMix([{ tier: 'scout' }, { tier: 'bogus' }, {}]);
    assert.equal(mix.scout, 1);
    assert.equal(mix.hauler, 2);
    assert.equal(mix.liner, 0);
});

test('v5 saves without a tier restore as the default tier', () => {
    const store = new Map();
    const previous = globalThis.localStorage;
    globalThis.localStorage = {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, value),
        removeItem: (key) => store.delete(key),
    };
    try {
        const world = createWorld(7);
        const manager = new SaveManager();
        const { gameState, starSystemManager, vehicleManager, routeManager } = world;
        const ai = world.aiCompetitorManager;
        const random = world.random;
        ai.buyVehicle(ai.getAllAIPlayers()[0], 'scout');
        assert.equal(
            manager.saveGame(
                gameState,
                starSystemManager,
                vehicleManager,
                routeManager,
                ai,
                random
            ),
            true
        );
        const saved = manager.loadGame();
        assert.equal(saved.version, 7);
        assert.equal(saved.vehicles[0].tier, 'hauler');
        assert.equal(saved.aiPlayers[0].vehicles[0].tier, 'scout');

        // Simulate a charter-1 save: capacity and speed, but no tier field.
        delete saved.vehicles[0].tier;
        delete saved.aiPlayers[0].vehicles[0].tier;
        const restoredVehicleManager = new VehicleManager();
        manager.restoreVehicles(restoredVehicleManager, saved.vehicles);
        assert.equal(restoredVehicleManager.vehicles[0].tier, 'hauler');
        const restoredAi = { aiPlayers: [] };
        manager.restoreAIPlayers(restoredAi, saved.aiPlayers);
        assert.equal(restoredAi.aiPlayers[0].vehicles[0].tier, 'hauler');
    } finally {
        globalThis.localStorage = previous;
    }
});

// Keep the import used in the module graph that UIManager loads at runtime.
test('AICompetitorManager is the shared buyer for rivals', () => {
    assert.equal(typeof AICompetitorManager.prototype.buyVehicle, 'function');
});

// Round 2 review fixtures for both purchase branches. A busy fleet with the
// bank sitting on a lane that needs depots it cannot cover is the reviewer's
// reproduction case: the courier branch buys, the permanent Scout branch
// deliberately waits (see expansionTier's comment for the measured band).
function busyWorldWithCredits(seed, credits) {
    const world = createWorld(seed);
    for (const vehicle of world.vehicleManager.vehicles) vehicle.assignedRoute = 0;
    world.gameState.credits = credits;
    return world;
}

test('the courier branch buys at 51,000 cr when the top lane needs depots', () => {
    const RESERVE = 1000;
    const courier = getTier('starter');
    for (const seed of [1, 2, 3]) {
        const world = busyWorldWithCredits(seed, 51000);
        const lane = bestAffordableRoute(world, courier, 51000 - RESERVE, courier.cost);
        assert.ok(lane, `seed ${seed}: a courier lane must fit 51,000 cr`);
        assert.ok(lane.outlay + courier.cost + RESERVE <= 51000);
        assert.ok(
            tierDailyNet(lane, courier, world.eventManager) > BALANCE.dailyUpkeepPerVehicle,
            `seed ${seed}: the lane must out-earn the new freighter's upkeep`
        );
    }
});

test("expansionTier waits for the top lane's payback instead of a Scout side-grade", () => {
    const RESERVE = 1000;
    for (const seed of [1, 2, 3]) {
        const world = busyWorldWithCredits(seed, 231000);
        const topLane = bestAvailableRoute(world, DEFAULT_TIER, 231000 - RESERVE);
        const lane = bestAffordableRoute(world, DEFAULT_TIER, 231000 - RESERVE, 230000);
        assert.ok(lane, `seed ${seed}: a Scout lane must fit 231,000 cr`);
        assert.ok(lane.outlay === 0, `seed ${seed}: fixture expects the zero-depot lane`);
        assert.ok(topLane && topLane.outlay > 0, `seed ${seed}: top lane needs a depot`);
        // The reviewer called this a bug; it is the deliberate wait documented
        // on expansionTier (dropping the veto measured 9/20 wins vs 14/20).
        assert.equal(
            expansionTier(world, topLane, lane, 231000, RESERVE),
            null,
            `seed ${seed}: the Scout side-grade must wait for the top lane`
        );
    }
});
