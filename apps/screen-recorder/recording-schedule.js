'use strict';

const {normalizeTarget} = require('./native-core.js');

const MAX_POLL_GAP_MS = 2000;
const MAX_DURATION_MS = 86400 * 1000;

function normalizeJob({startAt, deadlineAt = startAt + MAX_POLL_GAP_MS, durationMs, target}) {
  if (!Number.isSafeInteger(startAt) || startAt < 0 || !Number.isSafeInteger(deadlineAt) ||
      deadlineAt < startAt || deadlineAt - startAt > MAX_POLL_GAP_MS) {
    throw new Error('INVALID_SCHEDULE_TIME');
  }
  if (!Number.isSafeInteger(durationMs) || durationMs < 1000 || durationMs > MAX_DURATION_MS ||
      durationMs % 1000 !== 0) {
    throw new Error('INVALID_SCHEDULE_DURATION');
  }
  return {version: 1, startAt, deadlineAt, durationMs, target: normalizeTarget(target)};
}

const copyJob = job => job && {...job, target: {...job.target}};
const skipped = reason => ({status: 'skipped', reason});

// One resident owner per store. load() reads a persisted object or null, and
// save(value) atomically replaces it and resolves after the write is committed.
// Poll with the current eligible recorder target, or null if unavailable.
// startRecording receives the exact persisted target and a bounded duration.
function createRecordingSchedule({load, save, startRecording, now = Date.now}) {
  if (![load, save, startRecording, now].every(callback => typeof callback === 'function')) {
    throw new TypeError('INVALID_SCHEDULE_CALLBACK');
  }

  let job;
  let lastPollAt = null;
  let writesFailed = false;
  let pending = Promise.resolve();

  function time() {
    const value = now();
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('INVALID_SCHEDULE_CLOCK');
    return value;
  }

  function serialize(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }

  async function readJob() {
    if (job === undefined) {
      const stored = await load();
      if (stored !== null && (stored?.version !== 1 || stored.deadlineAt === undefined)) {
        throw new Error('INVALID_STORED_SCHEDULE');
      }
      job = stored === null ? null : normalizeJob(stored);
    }
    return job;
  }

  async function writeJob(next) {
    lastPollAt = null;
    try {
      await save(copyJob(next));
    } catch (error) {
      writesFailed = true;
      throw error;
    }
    job = next;
    writesFailed = false;
  }

  return {
    async enable(options) {
      const next = normalizeJob(options);
      return serialize(async () => {
        if (next.startAt <= time()) throw new Error('SCHEDULE_START_NOT_FUTURE');
        await writeJob(next);
        return copyJob(next);
      });
    },

    cancel() {
      return serialize(() => writeJob(null));
    },

    getJob() {
      return serialize(async () => copyJob(await readJob()));
    },

    async tick(currentTarget, {resumed = false} = {}) {
      const observedAt = time();
      let observedTarget;
      try { observedTarget = normalizeTarget(currentTarget); }
      catch { /* An unavailable or incomplete observation cannot match. */ }

      let recording;
      const outcome = await serialize(async () => {
        const current = await readJob();
        if (!current) return {status: 'idle'};

        const checkedAt = time();
        const previous = resumed ? null : lastPollAt;
        let reason;
        if (checkedAt < observedAt || (previous !== null && observedAt < previous)) {
          reason = 'clock-changed';
        } else if (checkedAt > current.deadlineAt) {
          reason = 'expired';
        } else if (writesFailed) {
          reason = 'storage-error';
        } else if (checkedAt < current.startAt) {
          lastPollAt = observedAt;
          return {status: 'pending'};
        } else if (previous === null || checkedAt - previous > MAX_POLL_GAP_MS ||
            observedAt < current.startAt) {
          reason = 'not-resident';
        } else if (JSON.stringify(current.target) !== JSON.stringify(observedTarget)) {
          reason = 'target-mismatch';
        }

        // Clear the one-shot job durably before calling the capture host.
        await writeJob(null);
        if (reason) return skipped(reason);

        const readyAt = time();
        if (readyAt < checkedAt) return skipped('clock-changed');
        if (readyAt > current.deadlineAt) return skipped('expired');
        if (readyAt - previous > MAX_POLL_GAP_MS) return skipped('not-resident');

        recording = startRecording({target: {...current.target}, durationMs: current.durationMs});
        return {status: 'started'};
      });
      await recording;
      return outcome;
    },
  };
}

module.exports = {createRecordingSchedule};
