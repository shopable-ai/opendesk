import assert from 'node:assert/strict';
import test from 'node:test';
import { CAPACITY_DROP_REASON, createConversationQueue, mergeIntoPending } from './reference.mjs';

test('empty key and closed queue reject before extracting text', () => {
  let textCalls = 0;
  const queue = createConversationQueue({ textOf: () => { textCalls++; } });
  assert.equal(queue.submit('', 'ignored'), false);
  queue.closeSubmissions();
  assert.equal(queue.submit('session-one', 'ignored'), false);
  assert.equal(textCalls, 0);
});

test('merge enqueues no new payload, extends text in order, and refreshes timestamp', () => {
  const older = { payload: 'older', texts: ['A'], enqueuedAt: 4 };
  const last = { payload: 'original', texts: ['B'], enqueuedAt: 6 };
  const pending = [older, last];
  const times = [7, 7.125];
  assert.equal(mergeIntoPending(pending, { payload: 'new', texts: ['C'] }, 1, () => times.shift()), true);
  assert.deepEqual(pending, [older, { payload: 'original', texts: ['B', 'C'], enqueuedAt: 7.125 }]);
  assert.equal(mergeIntoPending(pending, { texts: ['D'] }, 1, () => 8.125), true);
  assert.deepEqual(last.texts, ['B', 'C', 'D']);
  assert.deepEqual(older.texts, ['A']);
});

test('zero window, empty queue and window exceeded all return false', () => {
  const last = { texts: ['original'], enqueuedAt: 4 };
  const item = { texts: ['next'], enqueuedAt: 5 };
  const unexpectedClock = () => assert.fail('a disabled or empty queue reads no clock');
  assert.equal(mergeIntoPending([last], item, 0, unexpectedClock), false);
  assert.equal(mergeIntoPending([], item, 1, unexpectedClock), false);
  assert.equal(mergeIntoPending([last], item, 1, () => 5.001), false);
  assert.deepEqual(last, { texts: ['original'], enqueuedAt: 4 });
});

test('default capacity is three per key and drops oldest pending item on overflow', () => {
  const events = [];
  const queue = createConversationQueue({
    monotonic: () => 1,
    onDispatch: key => events.push(['dispatch', key]),
    onDropped: (item, reason) => events.push(['drop', item.key, item.payload, reason]),
  });
  assert.equal(queue.submit('A', 'one'), true);
  assert.equal(queue.submit('A', 'two'), true);
  assert.equal(queue.submit('B', 'other'), true);
  assert.equal(queue.submit('A', 'three'), true);
  assert.equal(queue.submit('A', 'four'), true);
  assert.deepEqual(events, [['dispatch', 'A'], ['dispatch', 'B'], ['drop', 'A', 'one', CAPACITY_DROP_REASON]]);
  assert.deepEqual([queue.takeNext('A').payload, queue.takeNext('A').payload, queue.takeNext('A').payload],
    ['two', 'three', 'four']);
  assert.equal(queue.takeNext('B').payload, 'other');
});

test('new input merges only into pending work and dispatches once until drained', () => {
  const started = [];
  const queue = createConversationQueue({
    mergeWindowMs: 1000,
    monotonic: () => 1,
    onDispatch: key => started.push(key),
  });
  queue.submit('A', 'running');
  const running = queue.takeNext('A');
  queue.submit('A', 'pending');
  queue.submit('A', 'merged');
  assert.deepEqual(running.texts, ['running']);
  assert.deepEqual(queue.takeNext('A').texts, ['pending', 'merged']);
  assert.deepEqual(started, ['A']);
  assert.equal(queue.takeNext('A'), undefined);
  queue.submit('A', 'new');
  assert.deepEqual(started, ['A', 'A']);
});
