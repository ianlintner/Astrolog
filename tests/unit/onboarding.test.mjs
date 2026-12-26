// Unit tests for the DOM-free onboarding state and the v4 -> v5 save migration.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Onboarding, completedOnboardingState } from '../../src/modules/Onboarding.js';
import { SaveManager, SAVE_VERSION, migrateSaveData } from '../../src/modules/SaveManager.js';

const OPTIONS = { starterDepots: 2, starterVehicles: 2 };

describe('Onboarding state machine', () => {
    test('a fresh charter has four pending steps', () => {
        const onboarding = new Onboarding(null, OPTIONS);
        assert.equal(onboarding.doneCount, 0);
        assert.equal(onboarding.isHidden, false);
        assert.deepEqual(Object.keys(onboarding.state.steps), [
            'depot',
            'route',
            'delivery',
            'freighter',
        ]);
        assert.ok(Object.values(onboarding.state.steps).every((done) => done === false));
    });

    test('each gameplay event ticks exactly its step once', () => {
        const onboarding = new Onboarding(null, OPTIONS);
        assert.deepEqual(onboarding.observe('depot', { depotCount: 3 }), [
            { step: 'depot', label: 'Build a new depot' },
        ]);
        assert.deepEqual(onboarding.observe('depot', { depotCount: 4 }), []);
        assert.deepEqual(onboarding.observe('route', { routeId: 'route-7' }), [
            { step: 'route', label: 'Create a route' },
        ]);
        assert.deepEqual(onboarding.observe('route', { routeId: 'route-7' }), []);
        assert.deepEqual(onboarding.state.playerRouteIds, ['route-7']);
        assert.deepEqual(onboarding.observe('delivery', { routeId: 'route-7' }), [
            { step: 'delivery', label: 'Make your first delivery' },
        ]);
        assert.deepEqual(onboarding.observe('freighter', { vehicleCount: 3 }), [
            { step: 'freighter', label: 'Buy a freighter' },
        ]);
        assert.equal(onboarding.doneCount, 4);
        assert.equal(onboarding.isComplete, true);
        assert.equal(onboarding.state.completed, true);
        assert.equal(onboarding.isHidden, true);
        assert.deepEqual(onboarding.observe('freighter', { vehicleCount: 4 }), []);
    });

    test('a delivery on a starter route or unknown route does not tick', () => {
        const onboarding = new Onboarding(null, OPTIONS);
        onboarding.observe('delivery', { routeId: 'starter-route' });
        onboarding.observe('delivery', { routeId: undefined });
        assert.equal(onboarding.state.steps.delivery, false);
        assert.deepEqual(onboarding.state.playerRouteIds, []);
    });

    test('counts at the starter baseline do not tick without a real purchase', () => {
        const onboarding = new Onboarding(null, OPTIONS);
        onboarding.observe('depot', { depotCount: 2 });
        onboarding.observe('freighter', { vehicleCount: 2 });
        assert.equal(onboarding.doneCount, 0);
    });

    test('dismiss hides the panel, reset restores a fresh first run', () => {
        const onboarding = new Onboarding(null, OPTIONS);
        onboarding.observe('depot', { depotCount: 3 });
        onboarding.dismiss();
        assert.equal(onboarding.isHidden, true);
        onboarding.reset(OPTIONS);
        assert.equal(onboarding.doneCount, 0);
        assert.equal(onboarding.isHidden, false);
        assert.deepEqual(onboarding.state.playerRouteIds, []);
    });

    test('serialize and restore round-trip preserves partial progress', () => {
        const onboarding = new Onboarding(null, OPTIONS);
        onboarding.observe('route', { routeId: 'r9' });
        const restored = Onboarding.restore(JSON.parse(JSON.stringify(onboarding.serialize())), {
            starterDepots: 99,
            starterVehicles: 99,
        });
        assert.equal(restored.state.steps.route, true);
        assert.equal(restored.state.steps.delivery, false);
        assert.deepEqual(restored.state.playerRouteIds, ['r9']);
        // Persisted baselines win over defaults supplied by the caller.
        assert.equal(restored.state.starterDepots, 2);
        assert.equal(restored.state.starterVehicles, 2);
    });

    test('relabelled depot step keeps old save keys and baselines intact', () => {
        const saved = {
            steps: { depot: true, route: false, delivery: false, freighter: false },
            playerRouteIds: [],
            dismissed: false,
            completed: false,
            starterDepots: 2,
            starterVehicles: 2,
        };
        const restored = Onboarding.restore(JSON.parse(JSON.stringify(saved)));
        assert.deepEqual(Object.keys(restored.state.steps), [
            'depot',
            'route',
            'delivery',
            'freighter',
        ]);
        assert.equal(restored.state.steps.depot, true);
        assert.equal(restored.state.starterDepots, 2);
        assert.equal(restored.doneCount, 1);
    });

    test('completedOnboardingState hides the checklist for returning players', () => {
        const state = completedOnboardingState();
        const onboarding = new Onboarding(state, OPTIONS);
        assert.equal(onboarding.isComplete, true);
        assert.equal(onboarding.isHidden, true);
    });
});

describe('v4 -> v6 save migration', () => {
    test('a v4 save becomes v6 with the checklist complete and a standard charter', () => {
        const parsed = { version: 4, gameState: { credits: 12345 } };
        const result = migrateSaveData(parsed);
        assert.equal(result.version, SAVE_VERSION);
        assert.equal(result.charter.charterId, 'standard');
        assert.equal(result.gameState.credits, 12345);
        assert.deepEqual(result.onboarding.steps, {
            depot: true,
            route: true,
            delivery: true,
            freighter: true,
        });
        assert.equal(result.onboarding.completed, true);
        assert.equal(result.onboarding.dismissed, false);
    });

    test('v2/v3 saves are accepted and marked onboarded', () => {
        for (const version of [2, 3]) {
            const result = migrateSaveData({ version });
            assert.equal(result.version, SAVE_VERSION);
            assert.equal(result.onboarding.completed, true);
        }
    });

    test('a v5 save gains a standard charter and keeps its partial checklist', () => {
        const onboarding = { steps: { depot: true }, completed: false };
        const result = migrateSaveData({ version: 5, onboarding });
        assert.equal(result.version, SAVE_VERSION);
        assert.equal(result.onboarding, onboarding);
        assert.equal(result.charter.charterId, 'standard');
    });

    test('a v6 save migrates to v7 and round-trips its express charter', () => {
        const saved = {
            version: 6,
            charter: { charterId: 'express', status: 'running', reason: null, continued: false },
            gameState: { credits: 1234, day: 7 },
        };
        const result = migrateSaveData(JSON.parse(JSON.stringify(saved)));
        assert.equal(result.version, 7);
        assert.ok(result.events, 'v6 saves gain an events state');
        assert.equal(result.charter.charterId, 'express');
        assert.equal(result.gameState.credits, 1234);
        assert.equal(result.gameState.day, 7);
    });

    test('unknown versions are rejected', () => {
        assert.equal(migrateSaveData(null), null);
        assert.equal(migrateSaveData({}), null);
        assert.equal(migrateSaveData({ version: 1 }), null);
        assert.equal(migrateSaveData({ version: SAVE_VERSION + 1 }), null);
    });

    test('SaveManager.loadGame applies the migration', () => {
        const store = new Map();
        globalThis.localStorage = {
            getItem: (key) => store.get(key) ?? null,
            setItem: (key, value) => store.set(key, value),
            removeItem: (key) => store.delete(key),
        };
        try {
            const manager = new SaveManager();
            store.set(manager.storageKey, JSON.stringify({ version: 4, gameState: { day: 9 } }));
            const loaded = manager.loadGame();
            assert.equal(loaded.version, SAVE_VERSION);
            assert.equal(loaded.gameState.day, 9);
            assert.equal(new Onboarding(loaded.onboarding).isHidden, true);
        } finally {
            delete globalThis.localStorage;
        }
    });

    test('SaveManager loads a v5 save as standard with credits and day untouched', () => {
        const store = new Map();
        globalThis.localStorage = {
            getItem: (key) => store.get(key) ?? null,
            setItem: (key, value) => store.set(key, value),
            removeItem: (key) => store.delete(key),
        };
        try {
            const manager = new SaveManager();
            store.set(
                manager.storageKey,
                JSON.stringify({
                    version: 5,
                    timestamp: 1,
                    charter: { status: 'running', reason: null, continued: false },
                    gameState: { credits: 654321, day: 42 },
                })
            );
            const loaded = manager.loadGame();
            assert.equal(loaded.charter.charterId, 'standard');
            assert.equal(loaded.gameState.credits, 654321);
            assert.equal(loaded.gameState.day, 42);
        } finally {
            delete globalThis.localStorage;
        }
    });
});
