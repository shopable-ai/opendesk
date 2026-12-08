export const CAPACITY_DROP_REASON = '队列已满，丢弃最早的一条';

export function mergeIntoPending(pending, item, windowSeconds, monotonic) {
  if (windowSeconds <= 0 || pending.length === 0) return false;

  const last = pending.at(-1);
  if (monotonic() - last.enqueuedAt > windowSeconds) return false;

  for (const text of item.texts) last.texts.push(text);
  last.enqueuedAt = monotonic();
  return true;
}

function createQueueState({
  maxPending = 3,
  mergeWindowMs = 0,
  monotonic = () => performance.now() / 1000,
  textOf = payload => payload,
  onDropped = () => {},
} = {}) {
  const capacity = Math.max(1, Math.trunc(maxPending));
  const windowSeconds = Math.max(0, Math.trunc(mergeWindowMs)) / 1000;
  const queues = new Map();
  const inFlight = new Set();
  let closed = false;

  return {
    queues,
    inFlight,
    get closed() { return closed; },

    submit(key, payload, dispatch) {
      if (closed || !key) return false;

      const item = { key, payload, texts: [textOf(payload)], enqueuedAt: monotonic() };
      const pending = queues.get(key) ?? [];
      queues.set(key, pending);
      if (!mergeIntoPending(pending, item, windowSeconds, monotonic)) {
        pending.push(item);
        while (pending.length > capacity) {
          const dropped = pending.shift();
          try {
            onDropped(dropped, CAPACITY_DROP_REASON);
          } catch {
            // The sample logs callback errors and continues submission.
          }
        }
      }
      if (!inFlight.has(key)) {
        inFlight.add(key);
        dispatch(key);
      }
      return true;
    },

    closeSubmissions() {
      closed = true;
    },
  };
}

// Legacy manual drain for the initial submit/merge reference.
export function createConversationQueue(options = {}) {
  const { onDispatch = () => {} } = options;
  const state = createQueueState(options);
  const { queues, inFlight } = state;

  return {
    submit: (key, payload) => state.submit(key, payload, onDispatch),
    takeNext(key) {
      if (!inFlight.has(key)) return undefined;
      const item = queues.get(key).shift();
      if (item === undefined) {
        inFlight.delete(key);
        queues.delete(key);
      }
      return item;
    },
    closeSubmissions: state.closeSubmissions,
  };
}

// Pool adapters use this type for Python RuntimeError from submit.
export class DispatchRuntimeError extends Error {}

// Pool interface: submit(run, item) returns { addDoneCallback(callback) }.
// shutdown({ wait, cancelFutures }) can return a Promise to model joining in JS.
// State transitions are synchronous. Each pool call is outside the queue's critical section.
export function createLifecycleConversationQueue(options) {
  const { pool, worker, onWorkerError = () => {} } = options;
  const state = createQueueState(options);
  const { queues, inFlight } = state;

  function reportWorkerError(item, error) {
    onWorkerError('ai.queue.worker_failed key=%s', item.key, error);
  }

  function run(item) {
    try {
      const result = worker(item);
      if (result instanceof Promise) return result.catch(error => reportWorkerError(item, error));
    } catch (error) {
      reportWorkerError(item, error);
    }
  }

  function dispatch(key) {
    const pending = queues.get(key);
    if (state.closed || !pending?.length) {
      inFlight.delete(key);
      if (pending?.length === 0) queues.delete(key);
      return;
    }

    const item = pending.shift();
    let future;
    try {
      future = pool.submit(run, item);
    } catch (error) {
      if (!(error instanceof DispatchRuntimeError)) throw error;
      inFlight.delete(key);
      return;
    }

    future.addDoneCallback(() => dispatch(key));
  }

  return {
    submit: (key, payload) => state.submit(key, payload, dispatch),
    pendingCount: key => queues.get(key)?.length ?? 0,
    stop(wait = false) {
      state.closeSubmissions();
      queues.clear();
      return pool.shutdown({ wait, cancelFutures: true });
    },
  };
}
