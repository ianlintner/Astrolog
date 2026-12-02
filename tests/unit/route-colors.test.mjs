import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    aiRouteStyle,
    GOOD_ROUTE_PALETTE,
    routeColorForGood,
    routeLegend,
} from '../../src/modules/RouteColors.js';

test('every shipped good has a fixed, distinct route colour', () => {
    const ids = Object.keys(GOOD_ROUTE_PALETTE);
    const colors = ids.map((id) => routeColorForGood(id));

    assert.ok(ids.length >= 6);
    assert.equal(new Set(colors).size, colors.length);
    for (const id of ids) {
        assert.match(routeColorForGood(id), /^#[0-9a-f]{6}$/i);
    }
});

test('an unknown good gets a deterministic palette colour', () => {
    const first = routeColorForGood('unlisted-good');
    const second = routeColorForGood('unlisted-good');

    assert.equal(first, second);
    assert.ok(Object.values(GOOD_ROUTE_PALETTE).some((entry) => entry.color === first));
});

test('routeLegend lists distinct goods once, in palette order', () => {
    const legend = routeLegend(['luxury', 'food', 'food', 'unknown']);

    assert.deepEqual(
        legend.map((entry) => entry.label),
        ['Food', 'Luxury Goods', 'unknown']
    );
    assert.equal(new Set(legend.map((entry) => entry.color)).size, legend.length);
});

test('each AI rival gets a distinct colour and dash pattern', () => {
    const first = aiRouteStyle(0);
    const second = aiRouteStyle(1);

    assert.notEqual(first.color, second.color);
    assert.notDeepEqual(first.dash, second.dash);
    assert.deepEqual(aiRouteStyle(0), first);
    assert.deepEqual(aiRouteStyle(4), aiRouteStyle(0));
});
