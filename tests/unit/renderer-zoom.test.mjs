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

test('legend hit box equals the drawn pill/panel and no legend means no hit box', () => {
    // A persistent recording context: drawing fills a rect, and the exact same
    // coordinates must be reported by legendHitBox().
    const ctx = {
        rects: [],
        font: '',
        textAlign: '',
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        fillRect(x, y, w, h) {
            this.rects.push({ left: x, top: y, right: x + w, bottom: y + h });
        },
        strokeRect() {},
        fillText() {},
        measureText(text) {
            return { width: String(text).length * 7 };
        },
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        setLineDash() {},
    };
    const canvas = { width: 800, height: 600, getContext: () => ctx };
    const renderer = new Renderer(canvas, null, null, null, null, null);
    renderer.setViewport(390, 700, 1);
    // With no active routes/rivals, nothing is drawn and nothing is clickable.
    assert.deepEqual(renderer.legendRows(), []);
    assert.equal(renderer.legendHitBox(), null);
    assert.equal(renderer.isLegendHit(20, 680), false);

    renderer.routeManager = { routes: [{ active: true, good: 'food' }] };
    const rows = renderer.legendRows();
    assert.ok(rows.length > 0);
    assert.equal(renderer.legendExpanded, false);

    function assertDrawnMatchesHitBox() {
        ctx.rects.length = 0;
        renderer.renderLegend(ctx);
        assert.equal(ctx.rects.length, 1, 'legend draws exactly one backing rect');
        const drawn = ctx.rects[0];
        const box = renderer.legendHitBox();
        for (const edge of ['left', 'top', 'right', 'bottom']) {
            assert.equal(box[edge], drawn[edge], `${edge} edge of hit box matches drawn rect`);
        }
        assert.equal(
            renderer.isLegendHit((box.left + box.right) / 2, (box.top + box.bottom) / 2),
            true
        );
        return box;
    }

    const collapsed = assertDrawnMatchesHitBox();
    assert.equal(renderer.toggleLegend(), true);
    const expanded = assertDrawnMatchesHitBox();
    assert.ok(expanded.top < collapsed.top, 'expanded panel reaches higher');
    assert.equal(renderer.toggleLegend(), false);
    assertDrawnMatchesHitBox();

    // Desktop draws at left=10, bottom=height-10 (not the phone geometry).
    renderer.setViewport(1280, 720, 1);
    renderer.legendExpanded = true;
    const desktop = assertDrawnMatchesHitBox();
    assert.equal(desktop.left, 10);
    assert.equal(desktop.bottom, 710);
});
