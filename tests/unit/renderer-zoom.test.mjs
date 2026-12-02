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
