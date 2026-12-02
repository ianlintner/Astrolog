import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    boxesOverlap,
    estimateLabelWidth,
    labelBox,
    LABEL_FONT_SIZE,
    LABEL_MIN_ZOOM,
    layoutLabels,
    showLabelsForZoom,
} from '../../src/modules/LabelLayout.js';

const boxAt = (x, y, text = 'Alpha') => labelBox(text, x, y);
const candidate = (id, x, y, keep = false) => ({ id, text: 'Alpha', box: boxAt(x, y), keep });

test('labels are at least 12 px and wider text gets a wider box', () => {
    assert.ok(LABEL_FONT_SIZE >= 12);
    assert.ok(estimateLabelWidth('Alpha Prime') > estimateLabelWidth('Alpha'));

    const box = boxAt(100, 50);
    assert.ok(box.left < 100 && box.right > 100);
    assert.equal(box.bottom, 50);
    assert.ok(box.top < box.bottom);
    assert.ok(box.right - box.left > 24);
});

test('box overlap is strict at edges and grows with padding', () => {
    const a = { left: 0, top: 0, right: 10, bottom: 10 };
    const touching = { left: 10, top: 0, right: 20, bottom: 10 };
    const overlapping = { left: 9, top: 9, right: 20, bottom: 20 };

    assert.equal(boxesOverlap(a, touching), false);
    assert.equal(boxesOverlap(a, overlapping), true);
    assert.equal(boxesOverlap(a, touching, 2), true);
});

test('normal labels hide below the zoom threshold', () => {
    assert.equal(showLabelsForZoom(LABEL_MIN_ZOOM - 0.01), false);
    assert.equal(showLabelsForZoom(LABEL_MIN_ZOOM), true);
    assert.equal(showLabelsForZoom(1), true);
});

test('a colliding label is skipped, a clear one is drawn', () => {
    const drawn = layoutLabels([
        candidate('a', 100, 50),
        candidate('b', 102, 50),
        candidate('c', 400, 50),
    ]);

    assert.deepEqual(
        drawn.map((item) => item.id),
        ['a', 'c']
    );
});

test('kept labels always draw, even when they overlap and zoom is low', () => {
    const drawn = layoutLabels(
        [
            candidate('selected', 100, 50, true),
            candidate('owned', 104, 50, true),
            candidate('other', 400, 50),
        ],
        { zoom: 0.4 }
    );

    assert.deepEqual(
        drawn.map((item) => item.id),
        ['selected', 'owned']
    );
});

test('a kept label reserves its box against normal labels at high zoom', () => {
    const drawn = layoutLabels([
        candidate('normal-first', 100, 50),
        candidate('owned', 102, 50, true),
        candidate('clear', 400, 50),
    ]);

    assert.deepEqual(
        drawn.map((item) => item.id),
        ['owned', 'clear']
    );
});
