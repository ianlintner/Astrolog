import assert from 'node:assert/strict';
import test from 'node:test';

import { WelcomeModal } from '../../src/modules/Welcome.js';

// WelcomeModal's constructor needs a DOM (document.getElementById,
// querySelectorAll). The gamepad edge state machine itself only needs the
// per-controller map and the id helpers, so build a minimal instance-shaped
// object around the real methods: no DOM, no rAF, no modal.
function makeGamepadHost() {
    const modal = Object.create(WelcomeModal.prototype);
    modal.gamepadPressed = new Map();
    modal.gamepadIds = new WeakMap();
    modal.nextGamepadId = 0;
    return modal;
}

const pad = (index, pressed, extra = {}) => ({
    index,
    connected: true,
    buttons: [{ pressed }],
    ...extra,
});

test('advanceGamepad records the first reading without firing an edge', () => {
    const host = makeGamepadHost();
    assert.equal(host.advanceGamepad([pad(0, true)]), false);
    assert.equal(host.gamepadPressed.get('pad-0'), true);
    assert.equal(host.advanceGamepad([pad(0, true)]), false);
    assert.equal(host.advanceGamepad([pad(0, false)]), false);
    assert.equal(host.advanceGamepad([pad(0, true)]), true);
});

test('advanceGamepad fires only for the controller that was freshly pressed', () => {
    const host = makeGamepadHost();
    host.advanceGamepad([pad(0, false), pad(1, false)]);
    // Second controller presses while the first is idle.
    assert.equal(host.advanceGamepad([pad(0, false), pad(1, true)]), true);
    // Holding it does not re-fire.
    assert.equal(host.advanceGamepad([pad(0, false), pad(1, true)]), false);
});

test('an absent controller is not a release for another controller', () => {
    const host = makeGamepadHost();
    // Pad 0 is held from the very first reading; pad 1 appears later held too,
    // so neither counts as a fresh edge.
    host.advanceGamepad([pad(0, true)]);
    // Pad 0 leaves getGamepads for one poll while still held.
    assert.equal(host.advanceGamepad([]), false);
    // When it returns held, it is a new controller: no launch until released.
    assert.equal(host.advanceGamepad([pad(0, true)]), false);
    assert.equal(host.advanceGamepad([pad(0, false)]), false);
    assert.equal(host.advanceGamepad([pad(0, true)]), true);
});

test('anonymous pads (no index) get per-object ids and never inherit an edge', () => {
    const host = makeGamepadHost();
    const first = { connected: true, buttons: [{ pressed: true }] };
    assert.equal(host.advanceGamepad([first]), false);
    // A brand-new object in the same slot, still held: new identity => no edge.
    const second = { connected: true, buttons: [{ pressed: true }] };
    assert.equal(host.advanceGamepad([second]), false);
    assert.equal(host.advanceGamepad([second, first]), false);
    // Release + press the second object: it fires once.
    second.buttons[0].pressed = false;
    assert.equal(host.advanceGamepad([second]), false);
    second.buttons[0].pressed = true;
    assert.equal(host.advanceGamepad([second]), true);
});

test('restarting polling clears held state so a stale A cannot launch', () => {
    const host = makeGamepadHost();
    host.advanceGamepad([pad(0, true)]);
    host.gamepadPressed.clear();
    // Still held after the clear: first reading again, no edge.
    assert.equal(host.advanceGamepad([pad(0, true)]), false);
});
