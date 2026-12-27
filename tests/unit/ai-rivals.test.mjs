import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    AI_STRATEGIES,
    AICompetitorManager,
    aiStrategyLabel,
    defaultAIStrategy,
    normalizeAIStrategy,
    normalizeAlertDay,
    normalizeContest,
} from '../../src/modules/AICompetitor.js';
import { BALANCE, VEHICLE_TIERS } from '../../src/modules/balance.js';
import { netPerTrip, tripProgress } from '../../src/modules/Economy.js';
import { SaveManager, SAVE_VERSION } from '../../src/modules/SaveManager.js';
import { advanceWorldDay } from '../../src/modules/World.js';
import { createWorld, playCharter } from '../../scripts/sim.mjs';

function bareManager() {
    const world = createWorld(11);
    return world.aiCompetitorManager;
}

// A rival mid-expansion: two trading depots and a working ship.
function establishedRival(manager, index = 0) {
    const ai = manager.getAllAIPlayers()[index];
    for (let turn = 0; turn < 2; turn++) manager.processAITurn(ai);
    assert.equal(manager.getDepotSystemIds(ai).length, 2, 'fixture needs two depots');
    assert.equal(ai.routes.length, 1, 'fixture needs a working ship');
    return ai;
}

// Record a player trade route without touching the player's ships or credits.
function tradeAsPlayer(manager, { from, to, good }, profit = 100) {
    const route = { from, to, good, profit, path: [from, to], active: true, owner: 'player' };
    manager.routeManager.routes.push(route);
    return route;
}

test('createAIPlayer keeps 2-argument compatibility with a deterministic strategy', () => {
    const manager = bareManager();
    const medium = manager.createAIPlayer('Legacy Medium', 'medium');
    const easy = manager.createAIPlayer('Legacy Easy', 'easy');
    const hard = manager.createAIPlayer('Legacy Hard', 'hard');
    const explicit = manager.createAIPlayer('Explicit', 'easy', 'hub-contest');
    const bogus = manager.createAIPlayer('Bogus', 'medium', 'nonsense');

    assert.equal(medium.strategy, 'hub-contest');
    assert.equal(easy.strategy, 'scout-blitz');
    assert.equal(hard.strategy, 'hub-contest');
    assert.equal(explicit.strategy, 'hub-contest');
    assert.equal(bogus.strategy, defaultAIStrategy('medium'));
    assert.equal(defaultAIStrategy('easy'), 'scout-blitz');
    assert.equal(aiStrategyLabel('hub-contest'), 'Hub Contest');
    assert.equal(aiStrategyLabel('scout-blitz'), 'Scout Blitz');
    assert.ok(Object.keys(AI_STRATEGIES).length >= 2);
});

test('World gives the two rivals their distinct strategies', () => {
    const { aiCompetitorManager } = createWorld(3);
    const [starCorp, express] = aiCompetitorManager.getAllAIPlayers();
    assert.equal(starCorp.name, 'StarCorp Industries');
    assert.equal(starCorp.strategy, 'hub-contest');
    assert.equal(express.name, 'Galactic Express');
    assert.equal(express.strategy, 'scout-blitz');
});

test('rivals expand past two depots and stop at aiMaxDepots', () => {
    const manager = bareManager();
    for (const ai of manager.getAllAIPlayers()) {
        assert.equal(manager.getDepotSystemIds(ai).length, 0);
        ai.credits = 5_000_000;
        // One free freighter per depot is the expansion gate.
        for (let i = 0; i < BALANCE.aiMaxDepots; i++) {
            manager.buyVehicle(ai, 'scout');
        }
        for (let turn = 0; turn < 30; turn++) manager.processAITurn(ai);
        const depots = manager.getDepotSystemIds(ai).length;
        assert.ok(depots > 2, `${ai.name} only reached ${depots} depots`);
        assert.equal(depots, BALANCE.aiMaxDepots, `${ai.name} exceeded the depot cap`);
    }
});

test('purchased rival vehicles get assigned to valid routes', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    ai.credits = 5_000_000;
    for (let i = 0; i < 4; i++) manager.buyVehicle(ai, 'scout');
    for (let turn = 0; turn < 20; turn++) manager.processAITurn(ai);

    const assigned = new Set(ai.routes.map((route) => route.vehicleId));
    for (const vehicle of ai.vehicles) {
        assert.ok(assigned.has(vehicle.id), `${vehicle.id} never got a route`);
        assert.equal(vehicle.assignedRoute, ai.routes.find((r) => r.vehicleId === vehicle.id)?.id);
    }
    for (const route of ai.routes) {
        assert.ok(manager.getDepotSystemIds(ai).includes(route.from));
        assert.ok(manager.getDepotSystemIds(ai).includes(route.to));
        assert.equal(route.owner, 'rival');
    }
});

test('drainAlerts throttles each rival to at most one notice per ten days', () => {
    const manager = bareManager();
    const [a, b] = manager.getAllAIPlayers();
    assert.equal(manager.queueAlert(a, 'first', 12), true);
    assert.equal(manager.queueAlert(a, 'too soon', 21), false);
    assert.equal(manager.queueAlert(b, 'other rival', 22), true);
    assert.equal(manager.queueAlert(a, 'later', 22), true);

    assert.deepEqual(manager.drainAlerts(), ['first', 'other rival', 'later']);
    assert.deepEqual(manager.drainAlerts(), [], 'draining empties the queue');
    assert.equal(a.lastAlertDay, 22);
    assert.equal(b.lastAlertDay, 22);
    assert.equal(BALANCE.aiAlertIntervalDays, 10);
});

test('queueAlert throttles same-day notices even when lastAlertDay is null', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    assert.equal(manager.queueAlert(ai, 'first', 0), true);
    assert.equal(manager.queueAlert(ai, 'same day', 0), false);
    assert.equal(manager.queueAlert(ai, 'day 9', 9), false);
    assert.equal(manager.queueAlert(ai, 'day 10', 10), true);
    assert.deepEqual(manager.drainAlerts(), ['first', 'day 10']);
});

test('queueAlert normalises saved numeric-string days', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    ai.lastAlertDay = '42';
    assert.equal(manager.queueAlert(ai, 'blocked', 45), false);
    assert.equal(manager.queueAlert(ai, 'allowed', 52), true);
    assert.deepEqual(manager.drainAlerts(), ['allowed']);
});

test('a contest is the same good between the same two systems, either way round', () => {
    const manager = bareManager();
    manager.playerLaneScores = () => new Map([['5>9:food', 100]]);
    assert.equal(manager.contestsPlayerLane({ from: 5, to: 9, good: 'food' }), true);
    assert.equal(manager.contestsPlayerLane({ from: 9, to: 5, good: 'food' }), true);
    // Another good on the pair, or a shared hub, does not saturate the lane.
    assert.equal(manager.contestsPlayerLane({ from: 9, to: 5, good: 'luxury' }), false);
    assert.equal(manager.contestsPlayerLane({ from: 5, to: 8, good: 'food' }), false);
});

test('expansion and assignment skip lanes blocked by exclusive trade rights', () => {
    const manager = bareManager();
    const ai = establishedRival(manager);
    const depots = manager.getDepotSystemIds(ai);
    const [candidate] = manager.expansionCandidates(ai, depots);
    assert.ok(candidate, 'fixture needs an unblocked expansion candidate');

    // The player protects that one lane: the lane goes, other lanes stay.
    const { from, to, good } = candidate.route;
    manager.gameState.addTradeRight(from, to, good, 0);
    const after = manager.expansionCandidates(ai, depots);
    assert.ok(after.length > 0);
    const isLane = ({ route }) => route.from === from && route.to === to && route.good === good;
    assert.equal(after.some(isLane), false);

    // Any right the shared rule rejects stops every rival decision.
    manager.routeManager.isRouteBlocked = () => true;
    assert.deepEqual(manager.expansionCandidates(ai, depots), []);
    assert.equal(manager.hasUsableRoute(ai, depots, ai.vehicles[0]), false);
    assert.equal(manager.findBestRoute(ai, depots, ai.vehicles[0]), null);
});

test("a rival's own right never bars it, but the player's and other rivals' rights do", () => {
    const manager = bareManager();
    const [ai, other] = manager.getAllAIPlayers();
    const right = { from: 3, to: 4, good: 'food' };
    ai.tradeRights = [{ ...right }];
    assert.equal(manager.isRightBlocked(3, 4, 'food', ai), false);
    assert.equal(manager.isRightBlocked(3, 4, 'food', other), true);

    // Holding a right of its own must not let a rival back in past the player's.
    manager.gameState.addTradeRight(3, 4, 'food', 0);
    assert.equal(manager.isRightBlocked(3, 4, 'food', ai), true);
});

test('rival fleet growth is capped per depot', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    ai.credits = 5_000_000;
    for (let turn = 0; turn < 60; turn++) manager.processAITurn(ai);
    const depots = manager.getDepotSystemIds(ai).length;
    assert.equal(depots, BALANCE.aiMaxDepots);
    assert.ok(
        ai.vehicles.length <= depots + 1,
        `fleet ${ai.vehicles.length} exceeded the per-depot cap ${depots + 1}`
    );
});

test('a rival opens a hub only when its network needs one', () => {
    const manager = bareManager();
    const ai = establishedRival(manager);
    ai.credits = BALANCE.aiFleetReserve + BALANCE.depotCost * 10;
    const depots = manager.getDepotSystemIds(ai);

    // One busy ship and a free lane for the next: save for the ship instead.
    manager.hasUsableRoute = () => true;
    manager.openDepot(ai);
    assert.equal(manager.getDepotSystemIds(ai).length, 2);

    // No free lane left between the depots: a new hub is what makes work.
    manager.hasUsableRoute = () => false;
    manager.openDepot(ai);
    assert.equal(manager.getDepotSystemIds(ai).length, 3);
    assert.equal(ai.credits, BALANCE.aiFleetReserve + BALANCE.depotCost * 9);

    // A ship per depot, all busy: expand even with free lanes left.
    manager.hasUsableRoute = () => true;
    while (ai.vehicles.length < 3) {
        manager.buyVehicle(ai);
        ai.vehicles.at(-1).assignedRoute = 'busy';
    }
    ai.credits = BALANCE.aiFleetReserve + BALANCE.depotCost;
    manager.openDepot(ai);
    assert.equal(manager.getDepotSystemIds(ai).length, 4);
    assert.ok(
        depots.every((id) => ai.depots[id] === 1),
        'earlier depots are kept'
    );
});

test('exclusive rights never spend the money saved for the next freighter', () => {
    const manager = bareManager();
    const ai = establishedRival(manager);
    manager.random.next = () => 0;
    const goal = BALANCE.aiFleetReserve + VEHICLE_TIERS.hauler.cost;
    ai.credits = goal + BALANCE.exclusiveRightsCost - 1;
    manager.evaluateAndBidOnExclusiveRights(ai);
    assert.equal(ai.tradeRights.length, 0);
    ai.credits += 1;
    manager.evaluateAndBidOnExclusiveRights(ai);
    assert.equal(ai.tradeRights.length, 1);
    assert.equal(ai.credits, goal);

    // With a full fleet there is no freighter left to save for.
    while (ai.vehicles.length < BALANCE.aiMaxDepots + 1) manager.buyVehicle(ai);
    assert.equal(manager.savingsGoal(ai), BALANCE.aiFleetReserve);
});

test('player traffic is matched on whole system ids, weighted by margin', () => {
    const manager = bareManager();
    manager.playerLaneScores = () =>
        new Map([
            ['1>10:food', 100],
            ['20>30:luxury', 300],
        ]);
    assert.equal(manager.playerTrafficShare({ from: 1, to: 50 }), 0.25);
    assert.equal(manager.playerTrafficShare({ from: 50, to: 10 }), 0.25);
    assert.equal(manager.playerTrafficShare({ from: 30, to: 50 }), 0.75);
    assert.equal(manager.playerTrafficShare({ from: 1, to: 30 }), 1);
    assert.equal(manager.playerTrafficShare({ from: 0, to: 2 }), 0);
    manager.playerLaneScores = () => new Map();
    assert.equal(manager.playerTrafficShare({ from: 1, to: 10 }), 0);
});

test('v7 saves with and without strategy/lastAlertDay restore cleanly', () => {
    const manager = bareManager();
    const saveManager = new SaveManager();
    const [starCorp, express] = manager.getAllAIPlayers();
    starCorp.lastAlertDay = 42;
    const serialized = saveManager.serializeAIPlayers(manager);
    assert.equal(serialized[0].strategy, 'hub-contest');
    assert.equal(serialized[0].lastAlertDay, 42);
    assert.equal(serialized[1].strategy, 'scout-blitz');

    const restored = { aiPlayers: [] };
    // A current alert queued after the saved day must survive restore; the
    // gate uses the persisted day, not a fresh null sentinel.
    manager.queueAlert(starCorp, 'current', 52);
    // game.js sets gameState.day to the saved day before restoring rivals.
    manager.gameState.day = 42;
    saveManager.restoreAIPlayers(manager, serialized);
    assert.deepEqual(manager.drainAlerts(), [], 'loading a save drops pending alerts');
    assert.equal(manager.aiPlayers[0].strategy, 'hub-contest');
    assert.equal(manager.aiPlayers[0].lastAlertDay, 42);
    assert.equal(manager.aiPlayers[1].strategy, 'scout-blitz');

    // Ticket-1 v7 saves predate both fields; defaults must be backfilled.
    const legacy = serialized.map(({ strategy, lastAlertDay, ...rest }) => rest);
    saveManager.restoreAIPlayers(restored, legacy);
    assert.equal(restored.aiPlayers[0].strategy, 'hub-contest');
    assert.equal(restored.aiPlayers[0].lastAlertDay, null);
    assert.equal(restored.aiPlayers[1].strategy, 'scout-blitz');
    assert.equal(restored.aiPlayers[1].lastAlertDay, null);
    assert.equal(SAVE_VERSION, 7);
});

test('shared viability gates reject loss-making lanes in every decision', () => {
    // Every margin is crushed to the 1 cr floor, so no lane pays for its fuel.
    const crush = (manager) => {
        manager.marketPressure.prospectiveMargin = () => 1;
    };
    const manager = bareManager();
    const ai = establishedRival(manager);
    const depots = manager.getDepotSystemIds(ai);
    crush(manager);
    assert.deepEqual(manager.expansionCandidates(ai, depots), []);
    assert.equal(manager.hasUsableRoute(ai, depots, ai.vehicles[0]), false);
    assert.equal(manager.findBestRoute(ai, depots, ai.vehicles[0]), null);

    // Bootstrap uses the same gate: a fresh rival opens no depot at all.
    const fresh = bareManager();
    crush(fresh);
    const newcomer = fresh.getAllAIPlayers()[0];
    for (let turn = 0; turn < 3; turn++) fresh.processAITurn(newcomer);
    assert.deepEqual(newcomer.depots, {});
});

test('a depot is only bought for a lane that out-earns the upkeep of its ship', () => {
    const manager = bareManager();
    const ai = establishedRival(manager);
    const ship = ai.vehicles[0];
    for (const { route } of manager.expansionCandidates(ai, manager.getDepotSystemIds(ai))) {
        const stores = (ai.warehouses[route.from] ?? 0) + (ai.warehouses[route.to] ?? 0);
        const perDay = netPerTrip(route, ship, stores * 0.1) * tripProgress(route.path, ship.speed);
        assert.ok(perDay > BALANCE.dailyUpkeepPerVehicle, `${route.from}>${route.to}: ${perDay}`);
    }
});

test('expansion prices both directions of every pair and keeps the better one', () => {
    const manager = bareManager();
    const ai = establishedRival(manager);
    const depots = manager.getDepotSystemIds(ai);
    const ship = manager.nextShip(ai);
    const ranked = new Map(manager.expansionCandidates(ai, depots).map((c) => [c.id, c]));
    const options = { allowUnowned: true, minPerDay: BALANCE.dailyUpkeepPerVehicle };
    const seen = { inbound: 0, outbound: 0, inboundOnly: 0 };
    for (const { id } of manager.starSystemManager.starSystems) {
        if (depots.includes(id)) continue;
        const lanes = (from, to) => manager.routeCandidates(from, to, ship, ai, options);
        const outbound = depots.flatMap((depot) => lanes(depot, id));
        const inbound = depots.flatMap((depot) => lanes(id, depot));
        const scores = [...outbound, ...inbound].map(({ route, perDay }) =>
            manager.routeStrategyScore(ai, route, perDay)
        );
        assert.equal(ranked.has(id), scores.length > 0, `system ${id} ranked iff it can trade`);
        if (scores.length) assert.equal(ranked.get(id).score, Math.max(...scores));
        seen.inbound += inbound.length;
        seen.outbound += outbound.length;
        if (inbound.length && !outbound.length) seen.inboundOnly++;
    }
    assert.ok(seen.inbound && seen.outbound && seen.inboundOnly, JSON.stringify(seen));
});

test('a system whose only lane runs INTO a depot is ranked for expansion', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    const [depot] = manager.findProfitableSystems(ai);
    ai.depots = { [depot]: 1 };
    // The depot sells nothing, so every lane that joins it runs inbound.
    manager.starSystemManager.getSystem(depot).exports = [];
    const candidates = manager.expansionCandidates(ai, [depot]);
    assert.ok(candidates.length > 0, 'an inbound-only system must be ranked');
    for (const { id, route } of candidates) {
        assert.equal(route.from, id);
        assert.equal(route.to, depot);
    }
});

test('an import-only or export-only first depot still gets a partner and a route', () => {
    for (const side of ['exports', 'imports']) {
        const manager = bareManager();
        const ai = manager.getAllAIPlayers()[0];
        const [depot] = manager.findProfitableSystems(ai);
        manager.starSystemManager.getSystem(depot)[side] = [];
        ai.depots = { [depot]: 1 };
        manager.processAITurn(ai);
        assert.equal(manager.getDepotSystemIds(ai).length, 2, `no ${side}: second depot`);
        assert.equal(ai.routes.length, 1, `no ${side}: working route`);
        assert.equal(ai.routes[0][side === 'exports' ? 'to' : 'from'], depot);
    }
});

test('rivals never use player dispatch modifiers and price in their own traffic', () => {
    const manager = bareManager();
    const ai = establishedRival(manager);
    const depots = manager.getDepotSystemIds(ai);
    const before = manager.expansionCandidates(ai, depots);
    // A boom on every lane is the player's alone.
    manager.marketPressure.eventManager.activeModifiers = [
        { scope: 'all', marginMultiplier: 2, speedMultiplier: 1.5, fuelMultiplier: 0.5 },
    ];
    assert.deepEqual(manager.expansionCandidates(ai, depots), before);

    // A lane the player already works is priced with this ship added to it.
    const lane = before[0].route;
    tradeAsPlayer(manager, lane, lane.profit);
    manager.marketPressure.refresh();
    const [shared] = manager.routeCandidates(lane.from, lane.to, ai.vehicles[0], ai, {
        allowUnowned: true,
    });
    assert.equal(shared.route.good, lane.good);
    assert.ok(shared.route.effectiveProfit < lane.profit);
});

test('no ship is ever sent to duplicate a lane its company already works', () => {
    const manager = bareManager();
    for (const ai of manager.getAllAIPlayers()) {
        ai.credits = 5_000_000;
        for (let turn = 0; turn < 60; turn++) manager.processAITurn(ai);
        const keys = ai.routes.map((r) => `${r.from}>${r.to}:${r.good}`);
        assert.ok(keys.length > 2);
        assert.equal(new Set(keys).size, keys.length);
    }
});

test('hub and frontier strategies prefer different systems under equal profit', () => {
    const manager = bareManager();
    const [hub, frontier] = manager.getAllAIPlayers();
    // A rich player lane 5 → 9 and a poor one 60 → 61.
    manager.playerLaneScores = () =>
        new Map([
            ['5>9:luxury', 300],
            ['60>61:food', 20],
        ]);
    const lane = (from, to, good) => ({ from, to, good, path: [from, to] });
    const score = (ai, route) => manager.routeStrategyScore(ai, route, 100);
    // Traffic counts even when the exact pair and good do not match.
    const busy = lane(5, 7, 'food');
    const minor = lane(60, 62, 'food');
    const quiet = lane(42, 43, 'food');
    const contested = lane(5, 9, 'luxury');
    assert.ok(score(hub, contested) > score(hub, busy), "the player's own lane is worth most");
    assert.ok(score(hub, busy) > score(hub, minor), 'a richer player hub is worth more');
    assert.ok(score(hub, minor) > score(hub, quiet), 'hub contest rewards any player hub');
    assert.ok(score(frontier, quiet) > score(frontier, minor), 'scout blitz avoids traffic');
    assert.ok(score(frontier, minor) > score(frontier, busy), 'busier is worse for scouts');
    // At equal profit the frontier rival leans towards the shorter hop.
    assert.ok(score(frontier, quiet) > score(frontier, { ...quiet, path: [42, 50, 43] }));
});

test('the strategies shape the fleets', () => {
    const manager = bareManager();
    const [hub, frontier] = manager.getAllAIPlayers();
    for (const ai of [hub, frontier]) {
        ai.credits = 20_000_000;
        for (let turn = 0; turn < 60; turn++) manager.processAITurn(ai);
        assert.ok(ai.vehicles.length > 2);
    }
    assert.ok(hub.vehicles.every((v) => v.tier === 'liner'));
    assert.ok(frontier.vehicles.every((v) => v.tier === 'scout'));
    // Short of a hauler, StarCorp keeps saving; it does not settle for a scout.
    hub.credits = VEHICLE_TIERS.hauler.cost + BALANCE.aiFleetReserve - 1;
    assert.equal(manager.pickStrategyTier(hub), null);
    hub.credits += 1;
    assert.equal(manager.pickStrategyTier(hub).id, 'hauler');
});

test('a contest notice waits for the throttle, survives a save and lapses if stale', () => {
    const manager = bareManager();
    const ai = establishedRival(manager);
    const route = ai.routes[0];
    route.contest = 'pending';
    const playerRoute = tradeAsPlayer(manager, route);
    manager.gameState.day = 20;
    manager.drainAlerts();
    ai.lastAlertDay = 15;
    manager.announceContests(ai);
    assert.deepEqual(manager.drainAlerts(), [], 'throttled behind the day 15 notice');
    assert.equal(route.contest, 'pending');

    const saveManager = new SaveManager();
    saveManager.restoreAIPlayers(manager, saveManager.serializeAIPlayers(manager));
    const restored = manager.getAllAIPlayers()[0];
    assert.equal(restored.routes[0].contest, 'pending');

    // On the first free day it goes out ahead of any new hub notice.
    manager.gameState.day = 25;
    manager.hasUsableRoute = () => false;
    manager.processAITurn(restored);
    assert.equal(manager.getDepotSystemIds(restored).length, 3, 'fixture opens a hub that turn');
    const [notice, ...rest] = manager.drainAlerts();
    assert.deepEqual(rest, []);
    assert.match(notice, /StarCorp Industries is now contesting your .+ → .+ lane\./);
    assert.ok(notice.includes(manager.systemName(route.from)));
    assert.equal(restored.routes[0].contest, 'announced');
    manager.gameState.day = 60;
    manager.announceContests(restored);
    assert.deepEqual(manager.drainAlerts(), [], 'one contest is announced once');

    // The player leaves before the notice is due: there is nothing to announce.
    restored.routes[0].contest = 'pending';
    playerRoute.active = false;
    manager.announceContests(restored);
    assert.deepEqual(manager.drainAlerts(), []);
    assert.equal(restored.routes[0].contest, null);
    assert.equal(normalizeContest('announced'), 'announced');
    for (const bad of [undefined, 'toString', true, {}]) assert.equal(normalizeContest(bad), null);
});

test('StarCorp chooses to contest the starter lane on its own', () => {
    // Nothing is staged: the player keeps the starter route and the days pass.
    const world = createWorld(2);
    const manager = world.aiCompetitorManager;
    const [starter] = world.routeManager.getActiveRoutes();
    const before = starter.effectiveProfit;
    const notices = [];
    while (world.gameState.day < 45) {
        advanceWorldDay(world);
        notices.push(...manager.drainAlerts());
    }
    const contest = manager.getAllAIPlayers()[0].routes.find((r) => r.contest);
    assert.ok(contest, 'StarCorp never entered the lane');
    assert.deepEqual(
        [contest.from, contest.to, contest.good],
        [starter.from, starter.to, starter.good]
    );
    assert.ok(starter.effectiveProfit < before, "the player's margin feels it");
    assert.ok(notices.some((text) => text.includes('contesting your')));
});

test('both rivals grow their networks and fleets within the caps in real charters', () => {
    for (const seed of [2, 5, 9]) {
        const world = createWorld(seed);
        const manager = world.aiCompetitorManager;
        while (world.gameState.day < 90) {
            advanceWorldDay(world);
            for (const ai of manager.getAllAIPlayers()) {
                const depots = manager.getDepotSystemIds(ai).length;
                assert.ok(depots <= BALANCE.aiMaxDepots);
                assert.ok(ai.vehicles.length <= Math.max(1, depots + 1));
            }
        }
        for (const ai of manager.getAllAIPlayers()) {
            const label = `seed ${seed} ${ai.name}`;
            assert.ok(manager.getAIDepotCount(ai) >= 3, `${label}: depots`);
            assert.ok(ai.vehicles.length >= 2, `${label}: fleet`);
            assert.equal(manager.idleShip(ai), null, `${label}: every ship works`);
        }
    }
    const run = playCharter(5, 'idle');
    assert.ok(run.minRivalVehicles >= 2);
    assert.equal(run.rivalIdleVehicles, 0);
});

test('fleet growth never buys a ship without a usable lane', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    for (let turn = 0; turn < 6; turn++) manager.processAITurn(ai);
    const before = ai.vehicles.length;
    const depots = manager.getDepotSystemIds(ai);
    const realHasUsableRoute = manager.hasUsableRoute;
    manager.hasUsableRoute = () => false;
    ai.credits = 5_000_000;
    for (let turn = 0; turn < 5; turn++) manager.processAITurn(ai);
    manager.hasUsableRoute = realHasUsableRoute;
    assert.equal(ai.vehicles.length, before, 'no ship may be bought into an unusable fleet');
    assert.equal(depots.length >= 2, true);
});

test('save restore validates strategy keys and alert days', () => {
    const manager = bareManager();
    const saveManager = new SaveManager();
    const source = saveManager.serializeAIPlayers(manager);
    const corrupt = source.map((a) => ({
        ...a,
        strategy: 'toString',
        lastAlertDay: { nested: 1 },
    }));
    const restored = { aiPlayers: [] };
    saveManager.restoreAIPlayers(restored, corrupt);
    assert.equal(restored.aiPlayers[0].strategy, 'hub-contest');
    assert.equal(restored.aiPlayers[0].lastAlertDay, null);
    // A future alert day would suppress every later notice: it is rejected
    // when the current day is known, and accepted only while it is not.
    const future = source.map((a) => ({ ...a, lastAlertDay: 1000000 }));
    saveManager.restoreAIPlayers(restored, future);
    assert.equal(restored.aiPlayers[0].lastAlertDay, 1000000);
    // Even then the queue itself never lets a future day mute a rival.
    assert.equal(manager.queueAlert(restored.aiPlayers[0], 'not muted', 42), true);
    assert.equal(restored.aiPlayers[0].lastAlertDay, 42);
    assert.equal(manager.queueAlert(restored.aiPlayers[0], 'throttled', 45), false);
    manager.drainAlerts();
    const withDay = { aiPlayers: [], gameState: { day: 42 } };
    saveManager.restoreAIPlayers(withDay, future);
    assert.equal(withDay.aiPlayers[0].lastAlertDay, null, 'future alert days are rejected');
    assert.equal(normalizeAlertDay(1000000, 42), null, 'a day past now is not a valid alert day');
    assert.equal(normalizeAlertDay(42, 42), 42, 'today still counts as a valid alert day');
    assert.equal(normalizeAlertDay('12', 42), 12, 'numeric strings still normalise');
    assert.equal(normalizeAIStrategy('toString', 'easy'), 'scout-blitz');
    assert.equal(normalizeAlertDay({ nested: 1 }), null);
});
