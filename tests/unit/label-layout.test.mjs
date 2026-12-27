import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    boxesOverlap,
    clampLabelBox,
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

test('clamped label boxes stay inside the viewport and clear HUD/legend insets', () => {
    const width = 390;
    const height = 700;
    const options = { margin: 4, top: 52, bottom: 56 };
    for (const x of [-200, 0, 200, 389, 700]) {
        for (const y of [-100, 20, 350, 690, 900]) {
            const box = clampLabelBox(boxAt(x, y), width, height, options);
            assert.ok(box.left >= 0 && box.right <= width, `${x},${y} x bounds`);
            assert.ok(
                box.top >= options.top && box.bottom <= height - options.bottom,
                `${x},${y} y bounds`
            );
        }
    }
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

test('excludedRects hide ordinary labels but never kept labels', () => {
    const toast = { left: 80, top: 20, right: 260, bottom: 70 };
    // `under-toast` is the ONLY label near the toast: it must be skipped
    // because of excludedRects, not because a kept label happened to sit on
    // top of it.
    const drawn = layoutLabels(
        [
            candidate('under-toast', 170, 60),
            candidate('far', 700, 60),
            candidate('owned-under-toast', 170, 60, true),
        ],
        { excludedRects: [toast] }
    );
    assert.deepEqual(
        drawn.map((item) => item.id),
        ['far', 'owned-under-toast']
    );

    // No kept label in the scene: the toast rect alone still excludes.
    const alone = layoutLabels([candidate('under-toast', 170, 60), candidate('far', 700, 60)], {
        excludedRects: [toast],
    });
    assert.deepEqual(
        alone.map((item) => item.id),
        ['far']
    );

    // Kept labels always draw (contract: they are what the player is looking
    // at); only ordinary labels are filtered by excludedRects. The renderer
    // guarantees kept boxes never sit on a toast before they get here.
    const keptOnly = layoutLabels([candidate('kept-in-toast', 170, 60, true)], {
        excludedRects: [toast],
    });
    assert.deepEqual(
        keptOnly.map((item) => item.id),
        ['kept-in-toast']
    );

    // Omitted excludedRects preserves the original behaviour.
    assert.deepEqual(
        layoutLabels([candidate('a', 170, 60)]).map((item) => item.id),
        ['a']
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
