import assert from 'node:assert/strict';
import { test } from 'node:test';
import { panelStateKey, readPanelOpen, savePanelOpen } from '../../src/modules/PanelSections.js';

const storage = (values = {}) => ({
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => {
        values[key] = value;
    },
});

test('panel state keys are namespaced and stable', () => {
    assert.equal(panelStateKey('section-competitors'), 'astrolog:panel:section-competitors');
});

test('readPanelOpen falls back to the section default when nothing is stored', () => {
    assert.equal(readPanelOpen(storage(), 'section-routes', true), true);
    assert.equal(readPanelOpen(storage(), 'section-competitors', false), false);
});

test('readPanelOpen honours stored open and closed values over the default', () => {
    assert.equal(
        readPanelOpen(
            storage({ 'astrolog:panel:section-routes': 'closed' }),
            'section-routes',
            true
        ),
        false
    );
    assert.equal(
        readPanelOpen(
            storage({ 'astrolog:panel:section-competitors': 'open' }),
            'section-competitors',
            false
        ),
        true
    );
});

test('readPanelOpen ignores unknown values', () => {
    assert.equal(
        readPanelOpen(
            storage({ 'astrolog:panel:section-routes': 'true' }),
            'section-routes',
            false
        ),
        false
    );
});

test('panel state survives an unavailable storage backend', () => {
    const broken = {
        getItem() {
            throw new Error('storage disabled');
        },
        setItem() {
            throw new Error('storage disabled');
        },
    };
    assert.equal(readPanelOpen(broken, 'section-routes', true), true);
    assert.equal(readPanelOpen(null, 'section-routes', true), true);
    assert.doesNotThrow(() => savePanelOpen(broken, 'section-routes', false));
    assert.doesNotThrow(() => savePanelOpen(null, 'section-routes', false));
});

test('savePanelOpen writes values that readPanelOpen can restore', () => {
    const store = storage();
    savePanelOpen(store, 'section-management', false);
    assert.equal(readPanelOpen(store, 'section-management', true), false);
    savePanelOpen(store, 'section-management', true);
    assert.equal(readPanelOpen(store, 'section-management', false), true);
});
