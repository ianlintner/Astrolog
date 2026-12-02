import assert from 'node:assert/strict';
import test from 'node:test';

import {
    drawerForPlannerStep,
    isPhoneWidth,
    setDrawerExpanded,
    toggleDrawer,
} from '../../src/modules/PhoneDrawer.js';

test('phone breakpoint covers 390px but not desktop', () => {
    assert.equal(isPhoneWidth(390), true);
    assert.equal(isPhoneWidth(600), true);
    assert.equal(isPhoneWidth(601), false);
    assert.equal(isPhoneWidth(1280), false);
});

test('drawer toggles and sets expanded state', () => {
    assert.deepEqual(toggleDrawer({ expanded: false }), { expanded: true });
    assert.deepEqual(toggleDrawer({ expanded: true }), { expanded: false });
    assert.deepEqual(setDrawerExpanded(true), { expanded: true });
    assert.deepEqual(setDrawerExpanded(0), { expanded: false });
});

test('planning collapses for destination tap and reopens for confirmation', () => {
    assert.equal(drawerForPlannerStep(true, 'origin'), false);
    assert.equal(drawerForPlannerStep(false, 'preview'), true);
    assert.equal(drawerForPlannerStep(false, 'idle'), false);
});
