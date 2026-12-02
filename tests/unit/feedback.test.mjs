import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PURCHASE_PULSE, pulsePlan } from '../../src/modules/Feedback.js';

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
