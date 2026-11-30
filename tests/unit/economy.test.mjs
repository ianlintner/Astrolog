import assert from 'node:assert/strict';
import test from 'node:test';
import { AICompetitorManager } from '../../src/modules/AICompetitor.js';
import { BALANCE } from '../../src/modules/balance.js';
import { dailyUpkeep, fuelCost, netDailyIncome, tripDays } from '../../src/modules/Economy.js';
import { GameState } from '../../src/modules/GameState.js';
import { Random } from '../../src/modules/Random.js';
import { RouteManager } from '../../src/modules/Route.js';
import { StarSystemManager } from '../../src/modules/StarSystem.js';
import { VehicleManager } from '../../src/modules/Vehicle.js';

function pathOf(hops) {
    return Array.from({ length: hops + 1 }, (_, i) => i);
}

function routeWithHops(hops, vehicleId = 0, profit = 70) {
    return {
        id: 0,
        from: 0,
        to: hops,
        good: 'electronics',
        vehicleId,
        path: pathOf(hops),
        profit,
        active: true,
        hasExclusiveRights: false,
    };
}

function freighter(id = 0, assignedRoute = 0) {
    return { id, capacity: 100, speed: 1, assignedRoute, position: 0 };
}

test('same margin: a 4-hop route earns less net per day than a 1-hop route', () => {
    const vehicle = freighter();
    const short = netDailyIncome([routeWithHops(1)], [vehicle], 0);
    const long = netDailyIncome([routeWithHops(4)], [vehicle], 0);

    assert.equal(tripDays(pathOf(1)), BALANCE.baseDays + BALANCE.daysPerHop);
    assert.equal(tripDays(pathOf(4)), BALANCE.baseDays + 4 * BALANCE.daysPerHop);
    assert.ok(long < short, `expected ${long} < ${short}`);
});

test('an idle freighter still costs daily upkeep', () => {
    const assigned = freighter(0, 0);
    const idle = freighter(1, null);
    const one = netDailyIncome([], [assigned], 0);
    const two = netDailyIncome([], [assigned, idle], 0);

    assert.equal(dailyUpkeep(2) - dailyUpkeep(1), BALANCE.dailyUpkeepPerVehicle);
    assert.equal(one, -dailyUpkeep(1));
    assert.equal(two, -dailyUpkeep(2));
});

test('fuel is charged once per completed trip', () => {
    const gameState = new GameState();
    const systems = {
        getSystem: (id) => ({
            id,
            name: `S${id}`,
            exports: id === 0 ? [{ id: 'electronics', name: 'Electronics', price: 50 }] : [],
            imports: id === 1 ? [{ id: 'electronics', name: 'Electronics', price: 120 }] : [],
        }),
        findPath: () => pathOf(3),
    };
    const vehicles = new VehicleManager();
    const routes = new RouteManager(gameState, systems, vehicles);
    const vehicle = vehicles.createVehicle();
    gameState.initializeSystem(0);
    gameState.initializeSystem(1);
    gameState.addDepot(0);
    gameState.addDepot(1);

    assert.equal(routes.createRoute(0, 1, 'electronics', vehicle.id).success, true);
    const before = gameState.credits;
    let earned = 0;
    const days = tripDays(pathOf(3));
    for (let i = 0; i < days; i++) earned += routes.processRoutes();

    assert.equal(earned, 70 * vehicle.capacity);
    assert.equal(gameState.credits, before + earned - fuelCost(pathOf(3)));
});

test('credits may go negative and bankruptcy needs consecutive negative days', () => {
    const gameState = new GameState();

    assert.equal(gameState.spend(100000), false);
    assert.equal(gameState.credits, 10000, 'purchases must not overdraw');

    gameState.chargeRunningCost(10001);
    assert.equal(gameState.credits, -1, 'running costs may overdraw');
    assert.equal(gameState.isBankrupt(), false);

    for (let i = 0; i < BALANCE.bankruptDays; i++) gameState.advanceDay();
    assert.equal(gameState.isBankrupt(), true);

    gameState.credits = 1;
    gameState.advanceDay();
    assert.equal(gameState.isBankrupt(), false);
});

test('save format v3 persists the negative-credit streak and trip length', async () => {
    const { SaveManager } = await import('../../src/modules/SaveManager.js');
    const store = new Map();
    const previous = globalThis.localStorage;
    globalThis.localStorage = {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, value),
        removeItem: (key) => store.delete(key),
    };

    try {
        const gameState = new GameState();
        gameState.negativeCreditDays = 2;
        const random = new Random(42);
        const starSystems = new StarSystemManager(gameState, random);
        const vehicles = new VehicleManager();
        const routes = new RouteManager(gameState, starSystems, vehicles);
        const ai = new AICompetitorManager(gameState, starSystems, vehicles, routes, random);
        const manager = new SaveManager();

        assert.equal(manager.version, 3);
        assert.equal(manager.saveGame(gameState, starSystems, vehicles, routes, ai, random), true);
        const saved = manager.loadGame();
        assert.equal(saved.version, 3);
        assert.equal(saved.gameState.negativeCreditDays, 2);

        const restoredState = new GameState();
        manager.restoreGameState(restoredState, saved.gameState);
        assert.equal(restoredState.negativeCreditDays, 2);

        // Older v2 saves still load, with safe defaults for the new fields.
        store.set(
            manager.storageKey,
            JSON.stringify({
                ...saved,
                version: 2,
                gameState: { ...saved.gameState, negativeCreditDays: undefined },
            })
        );
        const migrated = manager.loadGame();
        assert.equal(migrated.version, 2);
        manager.restoreGameState(restoredState, migrated.gameState);
        assert.equal(restoredState.negativeCreditDays, 0);
    } finally {
        globalThis.localStorage = previous;
    }
});

function buildHeadlessGame(seed) {
    const gameState = new GameState();
    const random = new Random(seed);
    const starSystems = new StarSystemManager(gameState, random);
    const vehicles = new VehicleManager();
    const routes = new RouteManager(gameState, starSystems, vehicles);
    const ai = new AICompetitorManager(gameState, starSystems, vehicles, routes, random);

    ai.createAIPlayer('StarCorp Industries', 'medium');
    ai.createAIPlayer('Galactic Express', 'easy');
    starSystems.generateStarSystems();
    starSystems.generateHyperLanes();
    starSystems.assignSystemEconomies();

    // Starter package, mirroring Game.setupInitialPlayerState().
    let start = null;
    for (const sys of starSystems.starSystems) {
        if (start) break;
        const neighbours = starSystems.hyperLanes
            .filter((lane) => lane.from === sys.id || lane.to === sys.id)
            .map((lane) => (lane.from === sys.id ? lane.to : lane.from));
        for (const id of neighbours) {
            const other = starSystems.getSystem(id);
            for (const exp of sys.exports) {
                const imp = other.imports.find((good) => good.id === exp.id);
                if (imp && imp.price > exp.price) {
                    start = { from: sys.id, to: id, good: exp.id };
                    break;
                }
            }
            if (start) break;
        }
    }
    assert.ok(start, 'seed 42 should have a profitable starting route');
    gameState.addDepot(start.from);
    gameState.addDepot(start.to);
    const first = vehicles.createVehicle();
    vehicles.createVehicle();
    assert.equal(routes.createRoute(start.from, start.to, start.good, first.id).success, true);

    return { gameState, starSystems, vehicles, routes, ai };
}

function advanceDay(game) {
    game.gameState.advanceDay();
    game.gameState.maintainTradeRights(game.routes);
    game.gameState.chargeRunningCost(dailyUpkeep(game.vehicles.getCount()));
    game.routes.processRoutes();
    game.ai.getAllAIPlayers().forEach((player) => {
        game.ai.processAIRoutes(player);
        if (game.gameState.day % 3 === 0) game.ai.processAITurn(player);
    });
}

test('headless seed-42 run: both AIs own an active route by day 30', () => {
    const game = buildHeadlessGame(42);
    while (game.gameState.day < 30) advanceDay(game);

    assert.equal(game.gameState.day, 30);
    for (const player of game.ai.getAllAIPlayers()) {
        const active = game.ai.getAIActiveRoutesCount(player);
        assert.ok(active >= 1, `${player.name} has ${active} active routes; expected >= 1`);
    }
});
