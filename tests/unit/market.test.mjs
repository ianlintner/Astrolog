// Market pressure, port slots, route closing and AI lane pressure.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AICompetitorManager } from '../../src/modules/AICompetitor.js';
import { BALANCE } from '../../src/modules/balance.js';
import { MarketPressure, routeMargin } from '../../src/modules/Economy.js';
import { GameState } from '../../src/modules/GameState.js';
import { Random } from '../../src/modules/Random.js';
import { RouteManager } from '../../src/modules/Route.js';
import { SaveManager } from '../../src/modules/SaveManager.js';
import { VehicleManager } from '../../src/modules/Vehicle.js';

function fixture() {
    const gameState = new GameState();
    const starSystems = {
        starSystems: [
            {
                id: 0,
                name: 'Alpha',
                exports: [{ id: 'electronics', name: 'Electronics', price: 50 }],
                imports: [],
                x: 0,
                y: 0,
                population: 5,
            },
            {
                id: 1,
                name: 'Beta',
                exports: [],
                imports: [{ id: 'electronics', name: 'Electronics', price: 150 }],
                x: 150,
                y: 0,
                population: 5,
            },
        ],
        hyperLanes: [],
        getSystem(id) {
            return this.starSystems[id];
        },
        findPath(from, to) {
            return [from, to];
        },
    };
    const vehicles = new VehicleManager();
    const routes = new RouteManager(gameState, starSystems, vehicles);
    const ai = new AICompetitorManager(gameState, starSystems, vehicles, routes, new Random(42));
    const pressure = new MarketPressure();
    pressure.sourceFns = [() => routes.routes, () => ai.aiPlayers.flatMap((p) => p.routes)];
    routes.marketPressure = pressure;
    routes.aiCompetitorManager = ai;
    ai.marketPressure = pressure;
    gameState.initializeSystem(0);
    gameState.initializeSystem(1);
    // These tests exercise slots and exclusive rights, not the opening budget: start
    // rich enough to buy any of them whatever the balance pass sets their prices to.
    gameState.credits = (BALANCE.exclusiveRightsCost + BALANCE.portSlotCost) * 4;
    return { gameState, starSystems, vehicles, routes, ai, pressure };
}

function makePlayerRoute(f) {
    const vehicle = f.vehicles.createVehicle();
    return f.routes.createRoute(0, 1, 'electronics', vehicle.id).route;
}

function makeRival(f, name = 'Rival') {
    const rival = f.ai.createAIPlayer(name, 'medium');
    rival.depots = { 0: 1, 1: 1 };
    f.ai.buyVehicle(rival);
    f.ai.buyVehicle(rival);
    return rival;
}

test("prospective counts price a new route without mutating today's pressure", () => {
    const f = fixture();
    const first = makePlayerRoute(f);
    f.pressure.refresh();
    const before = f.pressure.margin(first);
    const candidate = { from: 0, to: 1, good: 'electronics', profit: 100 };
    const current = f.pressure.factor(first);
    const future = f.pressure.prospectiveFactor(first);
    assert.ok(future < current);
    assert.ok(f.pressure.prospectiveMargin(first) < before);
    assert.equal(f.pressure.factor(first), current, 'prospection must not mutate counts');
    const counts = f.pressure.prospectiveCounts(first);
    assert.equal(counts.lanes.get('0>1:electronics'), 2);
    assert.equal(counts.exportMarkets.get('export:0:electronics'), 2);
    assert.equal(counts.importMarkets.get('import:1:electronics'), 2);
    assert.equal(f.pressure.lanes.get('0>1:electronics'), 1);
    assert.equal(
        f.pressure.marginWithCounts(candidate, counts),
        f.pressure.prospectiveMargin(candidate)
    );
});

test("a second player route on the same lane lowers both routes' margins", () => {
    const f = fixture();
    const first = makePlayerRoute(f);
    f.pressure.refresh();
    const before = routeMargin(first);
    assert.equal(before, 100);

    const second = makePlayerRoute(f);
    assert.ok(routeMargin(first) < before, 'incumbent margin should erode');
    assert.equal(routeMargin(second), routeMargin(first));
});

test("a rival route on the player's lane lowers the player's margin", () => {
    const f = fixture();
    const playerRoute = makePlayerRoute(f);
    f.pressure.refresh();
    const before = routeMargin(playerRoute);

    const rival = makeRival(f);
    f.ai.evaluateAndCreateRoutes(rival);
    assert.equal(rival.routes.length, 1);
    assert.ok(routeMargin(playerRoute) < before, 'rival traffic should saturate the lane');
});

test('margin recovers gradually after a route closes', () => {
    const f = fixture();
    const first = makePlayerRoute(f);
    const second = makePlayerRoute(f);
    const saturated = routeMargin(first);
    assert.ok(saturated < 100);

    assert.equal(f.routes.closeRoute(second.id).success, true);
    const recovering = routeMargin(first);
    assert.ok(recovering > saturated, 'closing a route frees margin immediately');
    assert.ok(recovering < 100, 'recovery is not instant');

    for (let day = 0; day < 5; day++) f.pressure.refresh();
    assert.equal(routeMargin(first), 100);
});

test('a third route at a two-slot system is refused until a slot is bought', () => {
    const f = fixture();
    assert.equal(
        f.routes.createRoute(0, 1, 'electronics', f.vehicles.createVehicle().id).success,
        true
    );
    assert.equal(
        f.routes.createRoute(0, 1, 'electronics', f.vehicles.createVehicle().id).success,
        true
    );

    const refused = f.routes.createRoute(0, 1, 'electronics', f.vehicles.createVehicle().id);
    assert.equal(refused.success, false);
    assert.match(refused.error, /port slots? in use/i);
    assert.equal(f.routes.getActiveRoutes().length, 2);

    // Both endpoints are at capacity; buying one slot at each frees the lane.
    assert.equal(f.gameState.spend(BALANCE.portSlotCost * 2), true);
    f.gameState.addPortSlot(0);
    f.gameState.addPortSlot(1);
    assert.equal(
        f.routes.createRoute(0, 1, 'electronics', f.vehicles.createVehicle().id).success,
        true
    );
    assert.equal(f.routes.getActiveRoutes().length, 3);
});

test('closing a route frees its freighter, slot and exclusive right', () => {
    const f = fixture();
    const vehicle = f.vehicles.getVehicle(makePlayerRoute(f).vehicleId);
    const route = f.routes.routes[0];

    assert.equal(f.routes.purchaseExclusiveRights(route.id).success, true);
    assert.equal(f.gameState.tradeRights.length, 1);

    assert.equal(f.routes.closeRoute(route.id).success, true);
    assert.equal(route.active, false);
    assert.equal(route.hasExclusiveRights, false);
    assert.equal(vehicle.assignedRoute, null);
    assert.equal(vehicle.position, 0);
    assert.equal(f.gameState.tradeRights.length, 0);
    assert.equal(
        f.routes.createRoute(0, 1, 'electronics', f.vehicles.createVehicle().id).success,
        true
    );
});

test('exclusive rights evict a rival already on the lane', () => {
    const f = fixture();
    const rival = makeRival(f);
    f.ai.evaluateAndCreateRoutes(rival);
    assert.equal(rival.routes.filter((r) => r.active).length, 1);

    makePlayerRoute(f);
    assert.equal(f.routes.purchaseExclusiveRights(0).success, true);
    assert.equal(rival.routes.filter((r) => r.active).length, 0);
    assert.equal(rival.vehicles[0].assignedRoute, null);
});

test('a rival never routes a player-protected pair', () => {
    const f = fixture();
    makePlayerRoute(f);
    assert.equal(f.routes.purchaseExclusiveRights(0).success, true);
    assert.equal(f.routes.isRouteBlocked(0, 1, 'electronics', f.ai), true);

    const rival = makeRival(f, 'Blocked Rival');
    for (let turn = 0; turn < 10; turn++) f.ai.evaluateAndCreateRoutes(rival);
    assert.equal(rival.routes.length, 0);
});

test('closed routes and idle freighters survive a save round-trip', () => {
    const f = fixture();
    const route = makePlayerRoute(f);
    f.routes.closeRoute(route.id);

    const restoredRoutes = new RouteManager(f.gameState, f.starSystems, f.vehicles, f.pressure);
    new SaveManager().restoreRoutes(restoredRoutes, new SaveManager().serializeRoutes(f.routes));
    assert.equal(restoredRoutes.routes.length, 1);
    assert.equal(restoredRoutes.routes[0].active, false);
    assert.equal(restoredRoutes.getActiveRoutes().length, 0);
    assert.equal(f.vehicles.getVehicle(route.vehicleId).assignedRoute, null);
});
