import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { PURCHASE_PULSE, pulse, pulsePlan } from '../../src/modules/Feedback.js';

test('purchase pulse class name is stable for CSS wiring', () => {
    assert.equal(PURCHASE_PULSE, 'purchase-pulse');
});

test('pulsePlan skips missing elements, empty classes and reduced motion', () => {
    const element = { classList: { add() {}, remove() {} } };
    assert.equal(pulsePlan(element, PURCHASE_PULSE, false), true);
    assert.equal(pulsePlan(element, PURCHASE_PULSE, true), false);
    assert.equal(pulsePlan(element, '', false), false);
    assert.equal(pulsePlan(null, PURCHASE_PULSE, false), false);
    assert.equal(pulsePlan({}, PURCHASE_PULSE, false), false);
});

test('a second pulse cancels the first fallback timer so it cannot clear the new class early', () => {
    const timers = mock.timers;
    timers.enable({ apis: ['setTimeout'] });
    try {
        const classes = new Set();
        const listeners = new Set();
        const element = {
            offsetWidth: 100,
            classList: {
                add: (cls) => classes.add(cls),
                remove: (cls) => classes.delete(cls),
            },
            addEventListener: (_type, fn) => listeners.add(fn),
            removeEventListener: (_type, fn) => listeners.delete(fn),
        };
        // matchMedia should report no reduced-motion preference.
        globalThis.matchMedia = () => ({ matches: false });

        pulse(element, PURCHASE_PULSE, 250);
        assert.equal(classes.has(PURCHASE_PULSE), true);
        assert.equal(listeners.size, 1);

        // Re-trigger before the first fallback fires. The old timer/listener
        // must be cancelled so it cannot remove the fresh pulse class.
        pulse(element, PURCHASE_PULSE, 250);
        assert.equal(listeners.size, 1);

        timers.tick(200);
        assert.equal(classes.has(PURCHASE_PULSE), true, 'first timer must not clear the new pulse');

        timers.tick(50);
        assert.equal(classes.has(PURCHASE_PULSE), false, 'second timer clears the pulse');
        assert.equal(listeners.size, 0);
    } finally {
        timers.reset();
        delete globalThis.matchMedia;
    }
});
