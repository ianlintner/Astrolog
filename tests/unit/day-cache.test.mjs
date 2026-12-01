import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DayCache } from '../../src/modules/DayCache.js';

test('same day and key reuse the computed value', () => {
    const cache = new DayCache();
    let calls = 0;
    const compute = () => {
        calls += 1;
        return ['trade'];
    };

    const first = cache.get(1, 'sys-3', compute);
    const second = cache.get(1, 'sys-3', compute);

    assert.equal(calls, 1);
    assert.equal(first, second);
    assert.equal(cache.has(1, 'sys-3'), true);
});

test('a new day drops every entry', () => {
    const cache = new DayCache();
    let calls = 0;
    const compute = () => `value-${++calls}`;

    assert.equal(cache.get(1, 'sys-3', compute), 'value-1');
    assert.equal(cache.get(1, 'sys-4', compute), 'value-2');
    assert.equal(cache.get(2, 'sys-3', compute), 'value-3');
    assert.equal(cache.has(1, 'sys-3'), false);
    assert.equal(cache.has(2, 'sys-3'), true);
    assert.equal(cache.get(2, 'sys-3', compute), 'value-3');
    assert.equal(calls, 3);
});

test('a new key on the same day computes once and keeps the old key', () => {
    const cache = new DayCache();
    const seen = [];
    const compute = (key) => {
        seen.push(key);
        return key;
    };

    assert.equal(
        cache.get(5, 'a', () => compute('a')),
        'a'
    );
    assert.equal(
        cache.get(5, 'b', () => compute('b')),
        'b'
    );
    assert.equal(
        cache.get(5, 'a', () => compute('a')),
        'a'
    );
    assert.deepEqual(seen, ['a', 'b']);
});

test('clear forces a recompute on the same day', () => {
    const cache = new DayCache();
    let calls = 0;
    const compute = () => ++calls;

    assert.equal(cache.get(7, 'sys-9', compute), 1);
    cache.clear();
    assert.equal(cache.has(7, 'sys-9'), false);
    assert.equal(cache.get(7, 'sys-9', compute), 2);
});
