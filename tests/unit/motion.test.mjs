import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY_MS, dayProgress, pointOnPath, visualPosition } from '../../src/modules/Motion.js';

test('dayProgress: mid-day is 0.5 and out-of-range now is clamped', () => {
    assert.equal(dayProgress(2500, 0), 0.5);
    assert.equal(dayProgress(0, 0), 0);
    assert.equal(dayProgress(DAY_MS, 0), 1);
    assert.equal(dayProgress(-50, 1000), 0);
    assert.equal(dayProgress(99_999, 1000), 1);
    assert.equal(dayProgress(2000, 1000, 2000), 0.5);
    assert.equal(dayProgress(NaN, 0), 0);
});

test('visualPosition: half way through a day is halfway between tick positions', () => {
    assert.equal(visualPosition(0.2, 0.1, 0.5), 0.25);
    assert.equal(visualPosition(0.2, 0.1, 0), 0.2);
    assert.ok(Math.abs(visualPosition(0.2, 0.1, 1) - 0.3) < 1e-12);
});

test('visualPosition: clamps at the destination, never overshoots or wraps', () => {
    // Documented policy: clamp to 1 at trip completion, not wrap to 0.
    assert.equal(visualPosition(0.95, 0.1, 0.5), 1);
    assert.equal(visualPosition(0.95, 0.1, 1), 1);
    assert.equal(visualPosition(0.95, 0.1, 0), 0.95);
    assert.equal(visualPosition(1.2, 0.1, 0.5), 1);
});

test('visualPosition: frozen progress keeps the same drawn point', () => {
    const frozen = 0.4;
    assert.equal(visualPosition(0.1, 0.2, frozen), visualPosition(0.1, 0.2, frozen));
    assert.ok(Math.abs(visualPosition(0.1, 0.2, frozen) - 0.18) < 1e-12);
});

test('visualPosition: degenerate paths never return NaN', () => {
    assert.equal(visualPosition(0, 0, 0.5), 0);
    assert.ok(Number.isFinite(visualPosition(undefined, undefined, undefined)));
    assert.ok(Number.isFinite(visualPosition(NaN, NaN, NaN)));
});

test('pointOnPath: interpolates across multi-hop paths and endpoints', () => {
    const systems = {
        1: { x: 0, y: 0 },
        2: { x: 100, y: 0 },
        3: { x: 100, y: 100 },
    };
    assert.deepEqual(pointOnPath([1, 2, 3], systems, 0), { x: 0, y: 0 });
    assert.deepEqual(pointOnPath([1, 2, 3], systems, 0.25), { x: 50, y: 0 });
    assert.deepEqual(pointOnPath([1, 2, 3], systems, 0.5), { x: 100, y: 0 });
    assert.deepEqual(pointOnPath([1, 2, 3], systems, 1), { x: 100, y: 100 });
});

test('pointOnPath: degenerate paths and missing systems return finite points', () => {
    assert.deepEqual(pointOnPath([], {}, 0.5), { x: 0, y: 0 });
    assert.deepEqual(pointOnPath([1], { 1: { x: 5, y: 7 } }, 0.5), { x: 0, y: 0 });
    assert.deepEqual(pointOnPath([1, 2], { 1: { x: 5, y: 7 } }, 0.5), { x: 0, y: 0 });
    assert.deepEqual(pointOnPath(null, {}, NaN), { x: 0, y: 0 });
});
