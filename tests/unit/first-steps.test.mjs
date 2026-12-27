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
        const delivering = {
            ...stateWith('depot', 'route'),
            playerRouteIds: [7],
        };
        assert.match(
            nextStepHint(stateWith(), BALANCE.depotCost),
            /Buy Depot at a star that needs one/
        );
        assert.match(nextStepHint(stateWith('depot')), /select your depot, then press Plan/);
        assert.match(nextStepHint(stateWith('route'), BALANCE.depotCost), /Buy Depot|Depot/);
        assert.match(nextStepHint(delivering), /wait.*on its way/);
        assert.equal(nextStepHint(stateWith(...ONBOARDING_STEPS)), '');
    });

    test('never says to wait without an active player route to deliver', () => {
        const delivering = stateWith('depot', 'route');
        assert.match(nextStepHint(delivering), /create a route.*press Plan/);
        const closed = {
            ...delivering,
            playerRouteIds: [7],
        };
        assert.match(
            nextStepHint(closed, 0, {
                routeManager: { routes: [{ id: 7, active: false }] },
            }),
            /create a new route/
        );
        assert.match(
            nextStepHint({ ...closed, playerRouteIds: [7] }, 0, {
                routeManager: { routes: [{ id: 7, active: true }] },
            }),
            /wait.*on its way/
        );
    });

    test('the freighter step quotes the real cheapest price until it is affordable', () => {
        const state = stateWith('depot', 'route', 'delivery');
        // With no ctx the hint describes the permanent tiers; the one-time
        // starter courier is only counted when the live fleet is supplied.
        const permanent = Object.values(BALANCE.vehicleTiers)
            .filter((tier) => !tier.starterOnly)
            .sort((a, b) => a.cost - b.cost);
        const cheapest = permanent[0];
        assert.ok(
            nextStepHint(state, cheapest.cost - 1)
                .replace(/\u00a0/g, '')
                .includes(`${cheapest.cost} cr`)
        );
        assert.ok(nextStepHint(state, cheapest.cost).includes(`pick ${cheapest.label}, then Buy`));
        const nextCheapest = permanent[1] ?? cheapest;
        assert.match(nextStepHint(state, nextCheapest.cost), /pick a freighter, then press Buy/);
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
        assert.match(selectedSystemHtml(ctx(1), ctx(1).selectedSystem), /1 · enough/);
        assert.doesNotMatch(selectedSystemHtml(ctx(0), ctx(0).selectedSystem), /· enough/);
    });
});
