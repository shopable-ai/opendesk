import assert from 'node:assert/strict';
import test from 'node:test';
import { createLifecycleConversationQueue, DispatchRuntimeError } from '../reference.mjs';
import { readMergeWindowMs } from '../caller/window-config.mjs';

// Manual scheduling places work on either side of the pool's start boundary.
function controlledPool() {
  const waiting = [];
  const running = new Set();
  const submitted = [];
  const shutdowns = [];
  const canceled = [];
  let nextError;
  let closed = false;

  function finish(task) {
    task.done = true;
    running.delete(task);
    for (const callback of task.callbacks) callback(task);
  }

  return {
    submitted, shutdowns, canceled,
    failNext(error) { nextError = error; },
    submit(run, item) {
      submitted.push(item.payload);
      if (nextError) {
        const error = nextError;
        nextError = undefined;
        throw error;
      }
      if (closed) throw new DispatchRuntimeError('pool has shut down');
      const task = { run, item, callbacks: [], done: false };
      waiting.push(task);
      return {
        addDoneCallback(callback) {
          if (task.done) callback(task);
          else task.callbacks.push(callback);
        },
      };
    },
    startNext() {
      const task = waiting.shift();
      assert.ok(task, 'pool has a job to start');
      running.add(task);
      const work = Promise.resolve().then(() => task.run(task.item));
      task.settled = work.then(() => finish(task), error => {
        finish(task);
        throw error;
      });
      return task.settled;
    },
    shutdown(options) {
      shutdowns.push(options);
      closed = true;
      if (options.cancelFutures) {
        for (const task of waiting.splice(0)) {
          canceled.push(task.item.payload);
          finish(task);
        }
      }
      if (options.wait) return Promise.all([...running].map(task => task.settled)).then(() => undefined);
    },
  };
}

test('the active item is excluded from the pending count and only pending text is merged', async () => {
  const pool = controlledPool();
  const seen = [];
  const queue = createLifecycleConversationQueue({
    pool, worker: item => seen.push(item), mergeWindowMs: 200, monotonic: () => 1,
  });
  assert.equal(queue.pendingCount('A'), 0);
  assert.equal(queue.submit('A', 'in flight'), true);
  assert.equal(queue.pendingCount('A'), 0);
  queue.submit('A', 'tail');
  queue.submit('A', 'merged');
  queue.submit('B', 'other');
  assert.equal(queue.pendingCount('A'), 1);
  assert.deepEqual(pool.submitted, ['in flight', 'other']);
  await pool.startNext();
  assert.equal(queue.pendingCount('A'), 0);
  assert.deepEqual(pool.submitted, ['in flight', 'other', 'tail']);
  await pool.startNext();
  await pool.startNext();
  assert.deepEqual(seen.map(item => [item.payload, item.texts]), [
    ['in flight', ['in flight']], ['other', ['other']], ['tail', ['tail', 'merged']],
  ]);
  queue.submit('A', 'fresh');
  assert.equal(pool.submitted.at(-1), 'fresh');
});

test('worker exception is reported and completion still dispatches the next item', async () => {
  const pool = controlledPool();
  const failure = new Error('synthetic worker failure');
  const logged = [];
  const seen = [];
  const queue = createLifecycleConversationQueue({
    pool,
    worker(item) {
      if (item.payload === 'reject') return Promise.reject(failure);
      seen.push(item.payload);
    },
    onWorkerError: (...args) => logged.push(args),
  });
  queue.submit('A', 'reject');
  queue.submit('A', 'next');
  await pool.startNext();
  assert.deepEqual(logged, [['ai.queue.worker_failed key=%s', 'A', failure]]);
  await pool.startNext();
  assert.deepEqual(seen, ['next']);
});

test('a completed future may call back immediately and its result is unused', () => {
  const seen = [];
  const pool = {
    submit(run, item) {
      run(item);
      return { addDoneCallback: callback => callback(new Proxy({}, {
        get: () => assert.fail('the queue callback must not read the Future'),
      })) };
    },
  };
  const queue = createLifecycleConversationQueue({ pool, worker: item => seen.push(item.payload) });
  queue.submit('A', 'first');
  queue.submit('A', 'second');
  assert.deepEqual(seen, ['first', 'second']);
});

test('pool RuntimeError loses the popped item and a new same-key submit restarts the remainder', async () => {
  const pool = controlledPool();
  const drops = [];
  const seen = [];
  const queue = createLifecycleConversationQueue({
    pool, worker: item => seen.push(item.payload), onDropped: item => drops.push(item.payload),
  });
  pool.failNext(new DispatchRuntimeError('synthetic pool failure'));
  assert.equal(queue.submit('X', 'first attempt lost'), true);
  assert.equal(queue.pendingCount('X'), 0);
  queue.submit('A', 'running');
  queue.submit('A', 'next attempt lost');
  queue.submit('A', 'retained');
  pool.failNext(new DispatchRuntimeError('synthetic redispatch failure'));
  await pool.startNext();
  assert.equal(queue.pendingCount('A'), 1);
  assert.deepEqual(drops, []);
  assert.deepEqual(pool.submitted, ['first attempt lost', 'running', 'next attempt lost']);
  queue.submit('A', 'fresh');
  await pool.startNext();
  await pool.startNext();
  assert.deepEqual(seen, ['running', 'retained', 'fresh']);
});

test('non-RuntimeError from pool submit propagates and the dispatch claim persists', () => {
  const pool = controlledPool();
  const failure = new TypeError('synthetic pool type error');
  const queue = createLifecycleConversationQueue({ pool, worker() {} });
  pool.failNext(failure);
  assert.throws(() => queue.submit('A', 'popped'), error => error === failure);
  assert.equal(queue.pendingCount('A'), 0);
  queue.submit('A', 'pending');
  assert.equal(queue.pendingCount('A'), 1);
  assert.deepEqual(pool.submitted, ['popped']);
});

test('callback registration errors are outside the pool submit recovery', () => {
  const error = new DispatchRuntimeError('synthetic callback registration error');
  const submitted = [];
  const pool = {
    submit(_run, item) {
      submitted.push(item.payload);
      return { addDoneCallback() { throw error; } };
    },
  };
  const queue = createLifecycleConversationQueue({ pool, worker() {} });
  assert.throws(() => queue.submit('A', 'popped'), thrown => thrown === error);
  queue.submit('A', 'pending');
  assert.equal(queue.pendingCount('A'), 1);
  assert.deepEqual(submitted, ['popped']);
});

for (const wait of [false, true]) {
  test('stop clears pending, cancels scheduled futures and preserves running work (wait=' + wait + ')', async () => {
    const pool = controlledPool();
    const gate = Promise.withResolvers();
    const seen = [];
    const drops = [];
    const queue = createLifecycleConversationQueue({
      pool,
      worker: async item => { await gate.promise; seen.push(item.payload); },
      onDropped: item => drops.push(item.payload),
    });
    queue.submit('A', 'running');
    queue.submit('A', 'pending');
    queue.submit('B', 'scheduled');
    const running = pool.startNext();
    const stopped = wait ? queue.stop(true) : queue.stop();
    assert.deepEqual(pool.shutdowns, [{ wait, cancelFutures: true }]);
    assert.equal(queue.pendingCount('A'), 0);
    assert.equal(queue.pendingCount('B'), 0);
    assert.equal(queue.submit('A', 'rejected'), false);
    assert.deepEqual(pool.canceled, ['scheduled']);
    assert.deepEqual(seen, []);
    assert.deepEqual(drops, []);
    assert.deepEqual(pool.submitted, ['running', 'scheduled']);
    if (wait) {
      let joined = false;
      stopped.then(() => { joined = true; });
      await Promise.resolve();
      assert.equal(joined, false);
    } else {
      assert.equal(stopped, undefined);
    }
    gate.resolve();
    await running;
    await stopped;
    assert.deepEqual(seen, ['running']);
    assert.deepEqual(pool.submitted, ['running', 'scheduled']);
  });
}

test('stop between submit guard and enqueue leaves a late item pending with no dispatch', () => {
  const pool = controlledPool();
  const queue = createLifecycleConversationQueue({
    pool, worker() {},
    textOf(payload) { queue.stop(); return payload; },
  });
  assert.equal(queue.submit('A', 'past closed guard'), true);
  assert.equal(queue.pendingCount('A'), 1);
  assert.deepEqual(pool.submitted, []);
  assert.equal(queue.submit('A', 'later'), false);
  queue.stop();
  assert.equal(queue.pendingCount('A'), 0);
  assert.equal(pool.shutdowns.length, 2);
});

test('stop after pop and before pool acceptance makes the popped item disappear', () => {
  const pool = controlledPool();
  const drops = [];
  const queue = createLifecycleConversationQueue({
    pool: {
      submit(run, item) {
        queue.stop();
        return pool.submit(run, item);
      },
      shutdown: options => pool.shutdown(options),
    },
    worker: () => assert.fail('post-shutdown task must not run'),
    onDropped: item => drops.push(item.payload),
  });
  assert.equal(queue.submit('A', 'popped'), true);
  assert.equal(queue.pendingCount('A'), 0);
  assert.deepEqual(pool.submitted, ['popped']);
  assert.deepEqual(drops, []);
  assert.equal(queue.submit('A', 'rejected'), false);
});

test('cancellation before callback registration still triggers the closed dispatch path', () => {
  const pool = controlledPool();
  let callbacks = 0;
  const queue = createLifecycleConversationQueue({
    pool: {
      submit(run, item) {
        const future = pool.submit(run, item);
        queue.submit(item.key, 'pending');
        queue.stop();
        return {
          addDoneCallback(callback) {
            future.addDoneCallback(task => {
              callbacks++;
              callback(task);
            });
          },
        };
      },
      shutdown: options => pool.shutdown(options),
    },
    worker: () => assert.fail('the canceled item must not run'),
  });
  assert.equal(queue.submit('A', 'scheduled'), true);
  assert.equal(callbacks, 1);
  assert.deepEqual(pool.canceled, ['scheduled']);
  assert.deepEqual(pool.submitted, ['scheduled']);
  assert.equal(queue.pendingCount('A'), 0);
});

test('pool shutdown failure propagates after the queue closes and clears pending', () => {
  const pool = controlledPool();
  const failure = new DispatchRuntimeError('synthetic shutdown failure');
  const queue = createLifecycleConversationQueue({
    pool: { submit: pool.submit, shutdown() { throw failure; } },
    worker() {},
  });
  queue.submit('A', 'first');
  queue.submit('A', 'pending');
  assert.throws(() => queue.stop(), error => error === failure);
  assert.equal(queue.pendingCount('A'), 0);
  assert.equal(queue.submit('A', 'rejected'), false);
});

test('the production default window reaches the queue and includes exactly 1500 ms', async () => {
  const pool = controlledPool();
  const seen = [];
  let now = 1;
  const queue = createLifecycleConversationQueue({
    pool, worker: item => seen.push(item.texts),
    mergeWindowMs: readMergeWindowMs({}), monotonic: () => now,
  });
  queue.submit('A', 'running');
  queue.submit('A', 'pending');
  now = 2.5;
  queue.submit('A', 'at bound');
  now = 4.001;
  queue.submit('A', 'past refreshed bound');
  assert.equal(queue.pendingCount('A'), 2);
  await pool.startNext();
  await pool.startNext();
  await pool.startNext();
  assert.deepEqual(seen, [['running'], ['pending', 'at bound'], ['past refreshed bound']]);
});
