import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    classifyGesture,
    classifySingle,
    pinchZoomRatio,
    pointerDistance,
    pointerMidpoint,
    TAP_MAX_MS,
    TAP_SLOP_PX,
} from '../../src/modules/Gestures.js';

const pointer = (id, x, y, time = 0) => ({ id, x, y, time });

test('pointer geometry helpers', () => {
    assert.equal(pointerDistance(pointer(1, 0, 0), pointer(2, 3, 4)), 5);
    assert.deepEqual(pointerMidpoint(pointer(1, 0, 0), pointer(2, 10, 20)), { x: 5, y: 10 });
});

test('a short, still pointer is a tap', () => {
    const origin = pointer(1, 10, 10, 0);
    assert.equal(classifySingle(origin, pointer(1, 10, 10, 100), 100), 'tap');
    assert.equal(classifySingle(origin, pointer(1, 10 + TAP_SLOP_PX, 10, 200), 200), 'tap');
    assert.equal(classifySingle(origin, pointer(1, 10, 10, TAP_MAX_MS), TAP_MAX_MS), 'tap');
});

test('movement past slop or time past the limit is a drag', () => {
    const origin = pointer(1, 10, 10, 0);
    assert.equal(classifySingle(origin, pointer(1, 19, 10, 10), 10), 'drag');
    assert.equal(
        classifySingle(origin, pointer(1, 10, 10, TAP_MAX_MS + 1), TAP_MAX_MS + 1),
        'drag'
    );
});

test('pinch ratio follows finger separation and guards bad inputs', () => {
    assert.equal(pinchZoomRatio(100, 200), 2);
    assert.equal(pinchZoomRatio(100, 50), 0.5);
    assert.equal(pinchZoomRatio(0, 50), 1);
    assert.equal(pinchZoomRatio(100, 0), 1);
});

test('classifyGesture reports pinch focal midpoint and ratio', () => {
    const a = pointer(1, 100, 100, 0);
    const b = pointer(2, 200, 100, 0);
    const bMoved = pointer(2, 300, 100, 100);
    const result = classifyGesture([a, bMoved], { 1: a, 2: b }, 100, 100);
    assert.equal(result.kind, 'pinch');
    assert.equal(result.ratio, 2);
    assert.deepEqual(result.focal, { x: 200, y: 100 });
});

test('classifyGesture reports tap and drag for one pointer, none for zero', () => {
    const a = pointer(1, 100, 100, 0);
    assert.equal(classifyGesture([a], { 1: a }, null, 50).kind, 'tap');
    assert.equal(classifyGesture([pointer(1, 130, 100, 50)], { 1: a }, null, 50).kind, 'drag');
    assert.deepEqual(classifyGesture([], {}, null, 50), { kind: 'none', focal: null });
});
