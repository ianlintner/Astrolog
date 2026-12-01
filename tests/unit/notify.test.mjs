import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createToastQueue } from '../../src/modules/Notify.js';

test('toast queue keeps the newest entries and evicts the oldest past capacity', () => {
    const queue = createToastQueue(2);
    const first = queue.add('first', 'info', 3000);
    assert.deepEqual(first.entry, { id: 1, message: 'first', kind: 'info', ms: 3000 });
    assert.equal(first.evicted, null);
    assert.equal(queue.size, 1);

    assert.equal(queue.add('second', 'success', 3000).evicted, null);
    const third = queue.add('third', 'error', 1000);
    assert.equal(third.evicted.id, first.entry.id);
    assert.equal(third.evicted.message, 'first');
    assert.equal(queue.size, 2);
});

test('toast queue removes by id, ignores unknown ids and clears', () => {
    const queue = createToastQueue(3);
    const a = queue.add('a', 'info', 3000).entry;
    const b = queue.add('b', 'error', 2000).entry;

    assert.deepEqual(queue.remove(a.id), a);
    assert.equal(queue.remove(a.id), null);
    assert.equal(queue.remove(999), null);
    assert.equal(queue.size, 1);

    assert.deepEqual(queue.clear(), [b]);
    assert.equal(queue.size, 0);
    assert.equal(queue.add('after clear', 'info', 3000).entry.id, a.id + 2);
});
