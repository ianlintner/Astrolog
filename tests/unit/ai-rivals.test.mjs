import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    AI_STRATEGIES,
    AICompetitorManager,
    aiStrategyLabel,
    defaultAIStrategy,
    normalizeAIStrategy,
    normalizeAlertDay,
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

test('shared viability gates reject loss-making lanes in bootstrap and expansion', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    for (let turn = 0; turn < 6; turn++) manager.processAITurn(ai);
    const vehicle = manager.expansionVehicle(ai);
    const [depot] = manager.getDepotSystemIds(ai);
    const realMargin = manager.marketPressure.factor;
    // A crush event multiplier that makes every lane a loss must stop both
    // call sites, not just assignment.
    manager.marketPressure.factor = () => 0;
    assert.equal(manager.findRoutePartner(depot, vehicle, ai), null);
    assert.deepEqual(manager.expansionCandidates(ai, manager.getDepotSystemIds(ai)), []);
    manager.marketPressure.factor = realMargin;
});

test('expansion checks both directions and never uses player dispatch modifiers', () => {
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    for (let turn = 0; turn < 6; turn++) manager.processAITurn(ai);
    const depot = manager.getDepotSystemIds(ai)[0];
    const vehicle = manager.expansionVehicle(ai);
    // An owned depot exports to, and imports from, a nearby system. Both
    // directions must be priced with the raw market margin.
    const reverse = manager.routeCandidates(depot, 19, vehicle, ai, { allowUnowned: true });
    const forward = manager.routeCandidates(19, depot, vehicle, ai, { allowUnowned: true });
    assert.ok(reverse.length || forward.length, 'fixture needs at least one viable direction');
    for (const { route } of [...reverse, ...forward]) {
        assert.equal(route.effectiveProfit, route.profit);
        assert.ok(route.profit > 0);
    }
    const realMargin = manager.marketPressure.margin;
    let called = false;
    manager.marketPressure.margin = () => {
        called = true;
        return 100000;
    };
    manager.expansionCandidates(ai, manager.getDepotSystemIds(ai));
    manager.marketPressure.margin = realMargin;
    assert.equal(called, false, 'rivals must never use the player-only margin helper');
});

test('an inbound-only system is ranked for expansion and an import-only depot still grows', () => {
    // Search the generated map for a system whose only viable lane to the
    // rival's depot runs INBOUND (new system → depot). That is exactly the
    // shape the old gate dropped.
    const manager = bareManager();
    const ai = manager.getAllAIPlayers()[0];
    ai.credits = 5_000_000;
    const vehicle = manager.cheapestTier();
    // Pick an import-only first depot: it buys from its partner but exports
    // nothing back, so its only lane is inbound.
    let importOnly = null;
    outer: for (const a of manager.starSystemManager.starSystems) {
        for (const b of manager.starSystemManager.starSystems) {
            if (a.id === b.id) continue;
            const out = manager.routeCandidates(a.id, b.id, vehicle, ai, { allowUnowned: true });
            const inb = manager.routeCandidates(b.id, a.id, vehicle, ai, { allowUnowned: true });
            if (out.length === 0 && inb.length > 0) {
                importOnly = { id: a.id, partner: b.id };
                break outer;
            }
        }
    }
    assert.ok(importOnly, 'fixture needs an import-only system');

    // Force this system as the rival's first depot and its partner as the
    // second. The import-only system must still appear in expansionCandidates.
    ai.depots = { [importOnly.partner]: 1 };
    const inbound = manager
        .expansionCandidates(ai, [importOnly.partner])
        .find((c) => c.id === importOnly.id);
    assert.ok(inbound, 'a system with only an inbound lane must be ranked for expansion');
    // The lane runs from the depot (partner) into the new system (which only
    // buys), proving the opposite direction from the depot is priced too.
    const endpoints = [inbound.route.from, inbound.route.to].sort((x, y) => x - y);
    assert.deepEqual(
        endpoints,
        [importOnly.id, importOnly.partner].sort((x, y) => x - y),
        'the inbound lane must join the new system and the owned depot'
    );

    // And an import-only first depot must still get its second depot on the
    // next turn (the check both directions fix), not sit stranded at one.
    const manager2 = bareManager();
    const ai2 = manager2.getAllAIPlayers()[0];
    ai2.credits = 5_000_000;
    ai2.depots = { [importOnly.id]: 1 };
    for (let turn = 0; turn < 3; turn++) manager2.processAITurn(ai2);
    assert.ok(
        manager2.getDepotSystemIds(ai2).length >= 2,
        'an import-only first depot must still acquire a second depot'
    );
});

test('hub and frontier strategies prefer different systems under equal profit', () => {
    const manager = bareManager();
    const [hub, frontier] = manager.getAllAIPlayers();
    const lane = '5>9:7';
    manager.playerLaneScores = () => new Map([[lane, 1000]]);
    // Traffic at system 5 must lift a hub candidate and depress a frontier one
    // even when the exact good pair does not match the player's lane.
    const candidateFrom5 = { from: 5, to: 9, good: 3, path: [5, 9] };
    const candidateFrom42 = { from: 42, to: 43, good: 3, path: [42, 43] };
    const hub5 = manager.routeStrategyScore(hub, candidateFrom5, 100, 1);
    const hub42 = manager.routeStrategyScore(hub, candidateFrom42, 100, 1);
    const scout5 = manager.routeStrategyScore(frontier, candidateFrom5, 100, 1);
    const scout42 = manager.routeStrategyScore(frontier, candidateFrom42, 100, 1);
    assert.ok(hub5 > hub42, 'hub contest must reward a busy player hub');
    assert.ok(scout42 > scout5, 'scout blitz must avoid player traffic');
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
    const withDay = { aiPlayers: [], gameState: { day: 42 } };
    saveManager.restoreAIPlayers(withDay, future);
    assert.equal(withDay.aiPlayers[0].lastAlertDay, null, 'future alert days are rejected');
    assert.equal(normalizeAlertDay(1000000, 42), null, 'a day past now is not a valid alert day');
    assert.equal(normalizeAlertDay(42, 42), 42, 'today still counts as a valid alert day');
    assert.equal(normalizeAlertDay('12', 42), 12, 'numeric strings still normalise');
    assert.equal(normalizeAIStrategy('toString', 'easy'), 'scout-blitz');
    assert.equal(normalizeAlertDay({ nested: 1 }), null);
});
