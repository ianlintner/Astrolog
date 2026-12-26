// First ten minutes: the checklist says how, and a useless second depot is refused.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ONBOARDING_STEPS, nextStepHint } from '../../src/modules/Onboarding.js';
import { depotPurchaseBlock, selectedSystemHtml } from '../../src/modules/SelectedSystemPanel.js';
import { BALANCE } from '../../src/modules/balance.js';

const stateWith = (...done) => ({
    steps: Object.fromEntries(ONBOARDING_STEPS.map((key) => [key, done.includes(key)])),
});

describe('next-step hint', () => {
    test('names the control for the first unfinished step', () => {
        assert.match(nextStepHint(stateWith()), /Buy Depot at a star that needs one/);
        assert.match(nextStepHint(stateWith('depot')), /select your depot, then press Plan/);
        assert.match(nextStepHint(stateWith('route')), /Buy Depot/);
        assert.match(nextStepHint(stateWith('depot', 'route')), /wait.*on its way/);
        assert.equal(nextStepHint(stateWith(...ONBOARDING_STEPS)), '');
    });

    test('the freighter step quotes the real cheapest price until it is affordable', () => {
        const cheapest = Math.min(...Object.values(BALANCE.vehicleTiers).map((t) => t.cost));
        const state = stateWith('depot', 'route', 'delivery');
        assert.ok(
            nextStepHint(state, cheapest - 1)
                .replace(/\u00a0/g, '')
                .includes(`${cheapest} cr`)
        );
        assert.match(nextStepHint(state, cheapest), /pick a freighter/);
    });
});

describe('second depot at the same star', () => {
    const ctx = (depots) => ({
        selectedSystem: { id: 7, name: 'Rigel', population: 9, exports: [], imports: [] },
        gameState: {
            getDepotCount: () => depots,
            getWarehouseCount: () => 0,
            getPortSlots: () => 2,
        },
        routeManager: { routes: [] },
    });

    test('is blocked with a reason, and the first depot is not', () => {
        assert.equal(depotPurchaseBlock(ctx(0)), null);
        assert.match(depotPurchaseBlock(ctx(1)), /already have a depot at Rigel/);
        assert.equal(depotPurchaseBlock({ ...ctx(1), selectedSystem: null }), null);
    });

    test('the system panel says one depot is enough', () => {
        assert.match(selectedSystemHtml(ctx(1), ctx(1).selectedSystem), /1 · one is enough/);
        assert.doesNotMatch(selectedSystemHtml(ctx(0), ctx(0).selectedSystem), /one is enough/);
    });
});
