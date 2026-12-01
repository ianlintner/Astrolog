import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DayCache } from '../../src/modules/DayCache.js';
import { bestTradeRow, bestTradesHtml } from '../../src/modules/BestTradesPanel.js';
import { hoverDetails, hoverHtml } from '../../src/modules/HoverTooltip.js';
import { bestTradesFrom } from '../../src/modules/Planner.js';
import { createWorld } from '../../scripts/sim.mjs';

test('bestTradeRow keeps planner fields for the view', () => {
    const row = bestTradeRow({
        to: 7,
        toName: 'Gamma',
        goodName: 'Ore',
        netPerDay: 1234,
        hops: 3,
        ok: false,
        reason: 'Needs a depot at Gamma',
    });
    assert.deepEqual(row, {
        toId: 7,
        toName: 'Gamma',
        goodName: 'Ore',
        netPerDay: 1234,
        hops: 3,
        ok: false,
        reason: 'Needs a depot at Gamma',
    });
});

test('bestTradesHtml renders an empty state and disabled blocked rows', () => {
    assert.match(bestTradesHtml([]), /No profitable trades reachable from here/);

    const html = bestTradesHtml([
        {
            toId: 5,
            toName: 'Alpha',
            goodName: 'Luxury Goods',
            netPerDay: 10050,
            hops: 1,
            ok: true,
            reason: '',
        },
        {
            toId: 9,
            toName: 'Beta',
            goodName: 'Ore',
            netPerDay: 500,
            hops: 2,
            ok: false,
            reason: 'Needs a depot at Beta',
        },
    ]);

    assert.match(html, /data-plan-to="5"/);
    assert.doesNotMatch(html, /data-plan-to="5" disabled/);
    assert.match(html, /class="best-trade-row blocked"/);
    assert.match(html, /data-plan-to="9" disabled/);
    assert.match(html, /Needs a depot at Beta/);
    assert.match(html, /10 050 cr\/day/);
});

test('hoverDetails reports port slots and caches best net/day only for depot systems', () => {
    const world = createWorld(42);
    const startId = world.routeManager.routes.find((route) => route.active).from;
    const start = world.starSystemManager.getSystem(startId);
    const cache = new DayCache();
    let computes = 0;
    const countingCache = {
        get(day, key, compute) {
            computes += 1;
            return cache.get(day, key, compute);
        },
        has: (day, key) => cache.has(day, key),
    };

    const details = hoverDetails(world, start, world.gameState.day, countingCache);
    assert.equal(details.name, start.name);
    assert.equal(details.depots, 1);
    assert.equal(details.slotsUsed, 1);
    assert.equal(details.slots, 2);
    assert.equal(details.bestNetPerDay, bestTradesFrom(world, start.id, { limit: 1 })[0].netPerDay);
    assert.equal(computes, 1);
    hoverDetails(world, start, world.gameState.day, countingCache);
    assert.equal(computes, 2); // the cache, not hoverDetails, decides whether to recompute

    const empty = world.starSystemManager.starSystems.find(
        (system) => world.gameState.getDepotCount(system.id) === 0
    );
    const plain = hoverDetails(world, empty, world.gameState.day, countingCache);
    assert.equal(plain.bestNetPerDay, null);
    assert.equal(countingCache.has(world.gameState.day, empty.id), false);
});

test('hoverHtml includes name, port slots and best net/day', () => {
    const html = hoverHtml({
        name: 'Alpha',
        population: 7,
        depots: 1,
        warehouses: 0,
        slotsUsed: 1,
        slots: 2,
        exports: ['Ore'],
        imports: ['Food'],
        bestNetPerDay: 10050,
    });
    assert.match(html, /<strong>Alpha<\/strong>/);
    assert.match(html, /Port Slots: 1 \/ 2 in use/);
    assert.match(html, /Best: <span class="profit">10 050 cr\/day<\/span>/);
});
