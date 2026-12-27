import assert from 'node:assert/strict';
import test from 'node:test';
import { BALANCE } from '../../src/modules/balance.js';
import { netPerTrip, tripProgress } from '../../src/modules/Economy.js';
import {
    bestComparisonRoute,
    TIER_MARKERS,
    tierMarker,
    tierTradeoff,
    tierTradeoffs,
} from '../../src/modules/TierBuyPanel.js';

const route = {
    from: 0,
    to: 1,
    good: 'electronics',
    path: [0, 1],
    profit: 70,
    effectiveProfit: 70,
};

test('tier readout values all come from balance.js and the shared economy', () => {
    const rows = tierTradeoffs(route);
    assert.deepEqual(
        rows.map((row) => row.id),
        ['starter', 'scout', 'hauler', 'liner']
    );
    for (const row of rows) {
        const tier = BALANCE.vehicleTiers[row.id];
        assert.equal(row.cost, tier.cost);
        assert.equal(row.capacity, tier.capacity);
        assert.equal(row.speed, tier.speed);
        assert.equal(row.label, tier.label);
        assert.equal(
            row.netPerDay,
            Math.floor(netPerTrip(route, tier) * tripProgress(route.path, tier.speed))
        );
        assert.equal(row.daysPerHop, 2 / tier.speed);
        assert.ok(Object.isFrozen(row));
    }
    assert.deepEqual(
        rows.map((row) => row.cost),
        [50000, 230000, 240000, 480000]
    );
    assert.deepEqual(
        rows.map((row) => row.capacity),
        [25, 50, 100, 220]
    );
    assert.deepEqual(
        tierTradeoffs(),
        rows.map((row) => ({ ...row, netPerDay: 0 }))
    );
    assert.equal(tierTradeoff('unknown').id, BALANCE.defaultVehicleTier);
});

test('bestComparisonRoute prefers the best active route then a planner candidate', () => {
    assert.equal(bestComparisonRoute([], []), null);
    const candidate = { netPerDay: 10, path: [0, 1], effectiveProfit: 10 };
    assert.equal(bestComparisonRoute([], [candidate, { netPerDay: 5 }]), candidate);
    const active = { active: true, effectiveProfit: 30, path: [0, 1] };
    assert.equal(
        bestComparisonRoute([{ active: false, effectiveProfit: 999 }, active], [candidate]),
        active
    );
    assert.equal(
        bestComparisonRoute([
            { active: true, profit: 1 },
            { active: true, profit: 2 },
        ]).profit,
        2
    );
});

test('map markers reuse one sprite shape with a tier size/colour hint', () => {
    assert.deepEqual(Object.keys(TIER_MARKERS), ['starter', 'scout', 'hauler', 'liner']);
    for (const tier of Object.values(BALANCE.vehicleTiers)) {
        const marker = tierMarker(tier.id);
        assert.equal(typeof marker.color, 'string');
        assert.ok(marker.radius >= 3 && marker.radius <= 6);
    }
    assert.deepEqual(tierMarker('unknown'), TIER_MARKERS.hauler);
});
