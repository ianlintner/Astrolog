import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    AI_STRATEGIES,
    AICompetitorManager,
    aiStrategyLabel,
    defaultAIStrategy,
} from '../../src/modules/AICompetitor.js';
import { BALANCE } from '../../src/modules/balance.js';
import { SaveManager, SAVE_VERSION } from '../../src/modules/SaveManager.js';
import { createWorld } from '../../scripts/sim.mjs';

function bareManager() {
    const world = createWorld(11);
    return world.aiCompetitorManager;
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

test('contest alerts cover both directions of a player lane', () => {
    const manager = bareManager();
    manager.playerLaneScores = () => new Map([['5>9:7', 100]]);
    assert.equal(manager.playerLaneHasPair(9, 5, 7), true);
    assert.equal(manager.playerLaneHasPair(5, 9, 7), true);
    assert.equal(manager.playerLaneHasPair(9, 5, 8), false);
});

test('expansion skips lanes blocked by exclusive trade rights', () => {
    const world = createWorld(1);
    const manager = world.aiCompetitorManager;
    const ai = manager.getAllAIPlayers()[0];
    for (let turn = 0; turn < 6; turn++) manager.processAITurn(ai);
    const [from] = manager.getDepotSystemIds(ai);
    const candidate = manager.expansionCandidates(ai, manager.getDepotSystemIds(ai))[0];
    const route = manager.routeBetween(from, candidate.id, manager.expansionVehicle(ai));
    assert.ok(route, 'fixture needs an unblocked route to an expansion candidate');

    // Any exclusive right that findBestRoute rejects must also reject the
    // expansion candidate (stub the shared gate to prove both call sites).
    const realIsBlocked = manager.routeManager.isRouteBlocked;
    manager.routeManager.isRouteBlocked = () => true;
    assert.deepEqual(manager.expansionCandidates(ai, manager.getDepotSystemIds(ai)), []);
    assert.equal(manager.routeBetween(route.from, route.to, manager.expansionVehicle(ai)), null);
    manager.routeManager.isRouteBlocked = realIsBlocked;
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

test('lane key matcher parses endpoints instead of matching substrings', () => {
    const manager = bareManager();
    assert.equal(manager.laneKeyMatchesSystem('1>10:good', 1), true);
    assert.equal(manager.laneKeyMatchesSystem('1>10:good', 10), true);
    assert.equal(manager.laneKeyMatchesSystem('1>10:good', 0), false);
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
    manager.queueAlert(starCorp, 'stale', 12);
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
