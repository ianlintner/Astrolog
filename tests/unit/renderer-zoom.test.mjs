import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Renderer } from '../../src/modules/Renderer.js';

function makeRenderer() {
    const canvas = {
        width: 800,
        height: 600,
        getContext: () => ({}),
    };
    return new Renderer(canvas, null, null, null, null, null);
}

test('zoomCamera with a focal keeps the world point under it anchored across frames', () => {
    const renderer = makeRenderer();
    const focal = { x: 200, y: 150 };
    const world = renderer.screenToWorld(focal.x, focal.y);

    renderer.zoomCamera(1.5, focal);
    const anchored = renderer.worldToScreen(world.x, world.y);
    assert.ok(Math.abs(anchored.x - focal.x) < 1e-9);
    assert.ok(Math.abs(anchored.y - focal.y) < 1e-9);

    // updateCamera() runs every frame; the focal must not drift back.
    for (let i = 0; i < 30; i += 1) renderer.updateCamera();
    const afterFrames = renderer.worldToScreen(world.x, world.y);
    assert.ok(Math.abs(afterFrames.x - focal.x) < 1e-9);
    assert.ok(Math.abs(afterFrames.y - focal.y) < 1e-9);
    assert.equal(renderer.camera.x, renderer.camera.targetX);
    assert.equal(renderer.camera.y, renderer.camera.targetY);
});

test('zoomCamera without a focal keeps the original origin-zoom behaviour', () => {
    const renderer = makeRenderer();
    renderer.zoomCamera(2);
    assert.equal(renderer.camera.zoom, 2);
    assert.equal(renderer.camera.x, 0);
    assert.equal(renderer.camera.y, 0);
});

test('nearest-star hit test picks the closest star and scales with zoom', () => {
    const renderer = makeRenderer();
    renderer.starSystemManager = {
        starSystems: [
            { id: 1, x: 0, y: 0 },
            { id: 2, x: 10, y: 0 },
            { id: 3, x: 40, y: 0 },
        ],
    };
    assert.equal(renderer.findSystemAtPosition(9, 0, 15).id, 2);
    assert.equal(renderer.findSystemAtPosition(0.5, 0, 15).id, 1);
    assert.equal(renderer.findSystemAtPosition(25, 0, 5), null);
    // A wider screen-space radius at low zoom reaches the same world point.
    renderer.camera.zoom = 0.5;
    assert.equal(renderer.findSystemAtPosition(9, 0, 22 / 0.5).id, 2);
    assert.equal(renderer.findSystemAtPosition(9, 0, 22 / 1).id, 2);
});

test('legend toggles cleanly and exposes a tap box', () => {
    const renderer = makeRenderer();
    renderer.setViewport(390, 700, 1);
    renderer.ctx.measureText = (text) => ({ width: text.length * 7 });
    assert.equal(renderer.legendExpanded, false);
    const box = renderer.legendHitBox();
    assert.ok(box.top > 0 && box.bottom <= renderer.height);
    assert.equal(
        renderer.isLegendHit((box.left + box.right) / 2, (box.top + box.bottom) / 2),
        true
    );
    assert.equal(renderer.toggleLegend(), true);
    assert.equal(renderer.legendExpanded, true);
    assert.equal(renderer.toggleLegend(), false);
});
