import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    bakeNebulaCanvas,
    createNebulae,
    createStarfield,
    hexToRgba,
    STARFIELD_TILE,
    starAppearanceForColor,
    wrap,
} from '../../src/modules/Starfield.js';

test('the same seed yields the same starfield, a different seed does not', () => {
    assert.deepEqual(createStarfield(7), createStarfield(7));
    assert.notDeepEqual(createStarfield(7), createStarfield(8));
});

test('star layers are deterministic, bounded and genuinely parallaxed', () => {
    const field = createStarfield(42);
    assert.equal(field.tile, STARFIELD_TILE);
    assert.equal(field.layers.length, 3);

    const factors = field.layers.map((layer) => layer.factor);
    assert.deepEqual(
        factors,
        [...factors].sort((a, b) => a - b)
    );
    assert.ok(factors[0] > 0 && factors[2] < 1);

    let total = 0;
    for (const layer of field.layers) {
        assert.ok(layer.stars.length > 0);
        total += layer.stars.length;
        for (const star of layer.stars) {
            assert.ok(star.x >= 0 && star.x < STARFIELD_TILE);
            assert.ok(star.y >= 0 && star.y < STARFIELD_TILE);
            assert.ok(star.radius > 0 && star.radius <= 2);
            assert.ok(star.alpha > 0 && star.alpha <= 1);
            assert.match(star.color, /^#[0-9a-f]{6}$/i);
            assert.match(star.tint, /^rgba\(\d+,\d+,\d+,[\d.]+\)$/);
        }
    }
    assert.ok(total > 500);
});

test('nebulae are deterministic, bounded, low-alpha and three or four in count', () => {
    for (const seed of [0, 1, 42, 20261201, 0xffffffff]) {
        const clouds = createNebulae(seed);
        assert.deepEqual(clouds, createNebulae(seed));
        assert.ok(clouds.length === 3 || clouds.length === 4, `seed ${seed}`);
        const hues = new Set(clouds.map((cloud) => cloud.color));
        assert.ok(hues.size >= 2 && hues.size <= 3);
        for (const cloud of clouds) {
            assert.match(cloud.color, /^#[0-9a-f]{6}$/i);
            assert.ok(cloud.alpha > 0 && cloud.alpha < 0.3);
            assert.ok(cloud.x > 0 && cloud.x < 1 && cloud.y > 0 && cloud.y < 1);
            assert.ok(cloud.radius > 0 && cloud.radius < 1);
            assert.ok(cloud.aspect > 0 && cloud.rotation >= 0);
        }
    }
    assert.notDeepEqual(createNebulae(42), createNebulae(43));
});

test('bakeNebulaCanvas is a no-op without a DOM (Node unit tests)', () => {
    assert.equal(bakeNebulaCanvas(createNebulae(42), 1280, 720), null);
    assert.equal(bakeNebulaCanvas([], 0, 0), null);
});

test('wrap handles negative camera offsets', () => {
    assert.equal(wrap(-3, 10), 7);
    assert.equal(wrap(23, 10), 3);
    assert.equal(wrap(10, 10), 0);
});

test('star appearance is colour-keyed and accepts either letter case', () => {
    assert.deepEqual(starAppearanceForColor('#FFF'), starAppearanceForColor('#fff'));

    const known = ['#fff', '#ffa', '#aaf', '#faa', '#faf'].map(starAppearanceForColor);
    assert.ok(new Set(known.map((item) => item.haloRadius)).size >= 3);
    for (const item of known) {
        assert.ok(item.haloRadius > item.radius);
        assert.ok(item.glowAlpha > 0 && item.glowAlpha <= 1);
    }

    const fallback = starAppearanceForColor('#123456');
    assert.ok(fallback.radius > 0 && fallback.haloRadius > fallback.radius);
});

test('hexToRgba expands shorthand and long colours', () => {
    assert.equal(hexToRgba('#fff', 0.5), 'rgba(255,255,255,0.5)');
    assert.equal(hexToRgba('#4fc3f7', 0), 'rgba(79,195,247,0)');
});
