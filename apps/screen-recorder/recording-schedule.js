'use strict';

const {normalizeTarget} = require('./native-core.js');

const MAX_POLL_GAP_MS = 2000;
const MAX_DURATION_MINUTES = 720;
const MAX_JOBS = 16;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_DATE = 8.64e15 - 3 * DAY_MS;

const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE;
const sameTarget = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const copyJob = job => ({...job, target: {...job.target}});

function normalizeJob({id, name, startAt, durationMs, target, repeat}, legacy = false) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('INVALID_SCHEDULE_ID');
  if (typeof name !== 'string' || !name.trim() || name.length > 40) throw new Error('INVALID_SCHEDULE_NAME');
  if (!validTime(startAt)) throw new Error('INVALID_SCHEDULE_TIME');
  if (!Number.isSafeInteger(durationMs) || durationMs < 1000 || durationMs > MAX_DURATION_MINUTES * MINUTE_MS ||
      durationMs % (legacy ? 1000 : MINUTE_MS) !== 0) throw new Error('INVALID_SCHEDULE_DURATION');
  if (repeat !== 'once' && repeat !== 'daily') throw new Error('INVALID_SCHEDULE_REPEAT');
  return {id, name: name.trim(), startAt, durationMs, repeat, target: normalizeTarget(target)};
}

// Resolve civil time explicitly. Date constructors differ between JS hosts in a fold.
function resolveLocal(year, month, day, hour, minute, second = 0, ms = 0) {
  const nominal = Date.UTC(year, month, day, hour, minute, second, ms);
  const offsets = new Set([-1, 0, 1].map(offset => new Date(nominal + offset * DAY_MS).getTimezoneOffset()));
  const matches = [...offsets].map(offset => nominal + offset * MINUTE_MS).filter(value =>
    value - new Date(value).getTimezoneOffset() * MINUTE_MS === nominal);
  return matches.length ? Math.min(...matches) : NaN;
}

function parseLocalStart(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error('INVALID_SCHEDULE_TIME');
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const nominal = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (nominal.toISOString().slice(0, 16) !== value) throw new Error('INVALID_SCHEDULE_TIME');
  const startAt = resolveLocal(year, month - 1, day, hour, minute);
  if (!validTime(startAt)) throw new Error('INVALID_SCHEDULE_TIME');
  return startAt;
}

function localOccurrence(reference, date, offset = 0) {
  return resolveLocal(date.getFullYear(), date.getMonth(), date.getDate() + offset,
    reference.getHours(), reference.getMinutes(), reference.getSeconds(), reference.getMilliseconds());
}

function nextDaily(job, checkedAt) {
  const reference = new Date(job.startAt);
  const date = new Date(Math.max(job.startAt, checkedAt));
  for (let offset = 0; offset <= 3; offset++) {
    const next = localOccurrence(reference, date, offset);
    if (next > job.startAt && next > checkedAt && validTime(next)) return next;
  }
  return null;
}

function overlap(a, b) {
  const intersects = (x, y) => x < y + b.durationMs && y < x + a.durationMs;
  if (intersects(a.startAt, b.startAt)) return true;
  if (a.repeat === 'once' && b.repeat === 'once') return false;
  if (a.repeat === 'daily' && b.repeat === 'daily') {
    const wallMs = value => value - new Date(value).getTimezoneOffset() * MINUTE_MS;
    const delta = ((wallMs(b.startAt) - wallMs(a.startAt)) % DAY_MS + DAY_MS) % DAY_MS;
    return intersects(0, delta) || intersects(0, delta - DAY_MS);
  }
  const daily = a.repeat === 'daily' ? a : b;
  const once = daily === a ? b : a;
  return [-1, 0, 1].some(offset => {
    const next = localOccurrence(new Date(daily.startAt), new Date(once.startAt), offset);
    return next >= daily.startAt && next < once.startAt + once.durationMs && once.startAt < next + daily.durationMs;
  });
}

function defaultZone() {
  // Goja hosts may lack Intl. Fixed reference instants avoid treating a normal DST jump as a zone change.
  return [typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '',
    new Date(0).getTimezoneOffset(), new Date(180 * DAY_MS).getTimezoneOffset(),
    new Date(Date.UTC(2026, 0, 1)).getTimezoneOffset(), new Date(Date.UTC(2026, 6, 1)).getTimezoneOffset()].join('/');
}

function createRecordingSchedule({load, save, startRecording, now = Date.now, zone = defaultZone,
  monotonicNow = typeof performance !== 'undefined' ? () => performance.now() : null}) {
  let jobs, lastId = 0, pending = Promise.resolve();
  // Consent and the original native selection object are intentionally process-local.
  const armed = new Map();
  const revoking = new Set();
  const starting = new Map();

  function disarmAll() {
    for (const arm of armed.values()) arm.cancelled = true;
    for (const arm of starting.values()) arm.cancelled = true;
    armed.clear();
  }

  function sample() {
    const wall = now();
    const elapsed = monotonicNow ? monotonicNow() : null;
    if (!validTime(wall) || (monotonicNow && !Number.isFinite(elapsed))) {
      disarmAll();
      throw new Error('INVALID_SCHEDULE_CLOCK');
    }
    return {wall, zone: zone(), elapsed};
  }

  function discontinuity(before, after) {
    const wall = after.wall - before.wall;
    const elapsed = after.elapsed - before.elapsed;
    return before.zone !== after.zone || wall < 0 ||
      (before.elapsed !== null && (elapsed < 0 || Math.abs(wall - elapsed) > 500));
  }

  function serialize(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }

  async function readJobs() {
    if (jobs !== undefined) return jobs;
    const stored = await load();
    let entries;
    if (stored === null) entries = [];
    else if (stored?.version === 1 && validTime(stored.deadlineAt) && stored.deadlineAt >= stored.startAt &&
             stored.deadlineAt - stored.startAt <= MAX_POLL_GAP_MS) {
      entries = [normalizeJob({...stored, id: 1, repeat: 'once'}, true)];
    } else if (stored?.version === 2 && Array.isArray(stored.jobs) && stored.jobs.length <= MAX_JOBS) {
      entries = stored.jobs.map(item => normalizeJob(item, item?.repeat === 'once'));
    } else throw new Error('INVALID_STORED_SCHEDULE');
    if (new Set(entries.map(job => job.id)).size !== entries.length) throw new Error('INVALID_STORED_SCHEDULE');
    lastId = Math.max(lastId, ...entries.map(job => job.id));
    jobs = entries;
    return jobs;
  }

  async function writeJobs(next) {
    try { await save(next.length ? {version: 2, jobs: next.map(copyJob)} : null); }
    catch (error) {
      disarmAll();
      throw error;
    }
    jobs = next;
  }

  function revoke(id, remove) {
    const inFlight = armed.get(id) || starting.get(id);
    if (inFlight) inFlight.cancelled = true;
    revoking.add(id);
    return serialize(async () => {
      try {
        const current = await readJobs();
        if (!current.some(job => job.id === id)) {
          if (inFlight) return;
          throw new Error('SCHEDULE_JOB_MISSING');
        }
        armed.delete(id);
        if (remove) await writeJobs(current.filter(job => job.id !== id));
      } finally { revoking.delete(id); }
    });
  }

  return {
    list() {
      return serialize(async () => (await readJobs()).map(job => ({...copyJob(job), enabled: armed.has(job.id)})));
    },

    update(options) {
      return serialize(async () => {
        const current = await readJobs();
        const isNew = options.id === undefined;
        const id = isNew ? lastId + 1 : options.id;
        const previous = current.find(job => job.id === id);
        if (!isNew && !previous) throw new Error('SCHEDULE_JOB_MISSING');
        if (isNew && current.length >= MAX_JOBS) throw new Error('SCHEDULE_LIST_FULL');
        const startAt = parseLocalStart(options.localStart);
        if (options.expectedStartAt !== undefined && options.expectedStartAt !== startAt) throw new Error('SCHEDULE_ZONE_MISMATCH');
        const next = normalizeJob({...options, id, startAt});
        const observed = sample();
        if (next.startAt <= observed.wall) throw new Error('SCHEDULE_START_NOT_FUTURE');
        if (previous && !sameTarget(previous.target, next.target)) throw new Error('SCHEDULE_TARGET_CHANGED');
        if (options.enabled) {
          if (options.confirmed !== true) throw new Error('SCHEDULE_CONSENT_REQUIRED');
          if (current.some(job => job.id !== id && armed.has(job.id) && overlap(job, next))) {
            throw new Error('SCHEDULE_CONFLICT');
          }
        }
        await writeJobs([...current.filter(job => job.id !== id), next].sort((a, b) => a.id - b.id));
        lastId = Math.max(lastId, id);
        const oldArm = armed.get(id) || starting.get(id);
        if (oldArm) oldArm.cancelled = true;
        armed.delete(id);
        if (options.enabled) armed.set(id, {target: options.target, consent: observed, last: null});
        return {...copyJob(next), enabled: armed.has(id)};
      });
    },

    disable: id => revoke(id, false),
    remove: id => revoke(id, true),
    clear() {
      disarmAll();
      return serialize(() => {
        disarmAll();
        return writeJobs([]);
      });
    },

    async tick(currentTarget, {resumed = false} = {}) {
      const observed = sample();
      let recording;
      const outcome = await serialize(async () => {
        const current = await readJobs();
        const checked = sample();
        const updated = [];
        const due = [];
        let changed = false;
        for (const job of current) {
          const arm = armed.get(job.id);
          if (!arm || arm.cancelled || revoking.has(job.id)) {
            updated.push(job);
            continue;
          }
          const previous = arm.last;
          if (discontinuity(previous || arm.consent, observed) || discontinuity(observed, checked)) {
            armed.delete(job.id);
            updated.push(job);
            due.push({job, reason: 'clock-changed'});
            continue;
          }
          arm.last = resumed ? null : observed;
          if (checked.wall < job.startAt) {
            updated.push(job);
            continue;
          }
          changed = true;
          const deadlineAt = job.startAt + MAX_POLL_GAP_MS;
          let reason;
          if (checked.wall > deadlineAt) reason = 'expired';
          else if (resumed || !previous || checked.wall - previous.wall > MAX_POLL_GAP_MS || observed.wall < job.startAt) {
            reason = 'not-resident';
          } else if (currentTarget !== arm.target) reason = 'target-mismatch';
          const next = job.repeat === 'daily' ? nextDaily(job, checked.wall) : null;
          if (next !== null) updated.push({...job, startAt: next});
          if (next === null || reason === 'target-mismatch') armed.delete(job.id);
          due.push({job: {...job, deadlineAt}, arm, previous, reason});
        }
        // Consume each occurrence before consulting the capture host, including skipped ones.
        for (const item of due) if (!item.reason) starting.set(item.job.id, item.arm);
        try { if (changed) await writeJobs(updated); }
        finally { for (const item of due) starting.delete(item.job.id); }
        if (!due.length) return {status: armed.size ? 'pending' : 'idle'};
        const eligible = due.filter(item => !item.reason);
        if (!eligible.length) return {status: 'skipped', reason: due[0].reason};
        if (eligible.length > 1) return {status: 'skipped', reason: 'conflict'};

        const {job, arm, previous} = eligible[0];
        const ready = sample();
        if (arm.cancelled || revoking.has(job.id)) return {status: 'skipped', reason: 'cancelled'};
        if (discontinuity(checked, ready)) {
          disarmAll();
          return {status: 'skipped', reason: 'clock-changed'};
        }
        if (ready.wall > job.deadlineAt) return {status: 'skipped', reason: 'expired'};
        if (ready.wall - previous.wall > MAX_POLL_GAP_MS) return {status: 'skipped', reason: 'not-resident'};
        const stillDue = () => {
          const latest = sample();
          const clockChanged = discontinuity(ready, latest);
          if (clockChanged) disarmAll();
          return !clockChanged && !arm.cancelled && !revoking.has(job.id) && latest.wall <= job.deadlineAt &&
            latest.wall - previous.wall <= MAX_POLL_GAP_MS;
        };
        starting.set(job.id, arm);
        recording = Promise.resolve().then(() => stillDue() && startRecording(copyJob(job), arm.target, stillDue)).finally(() => {
          if (starting.get(job.id) === arm) starting.delete(job.id);
        });
        return {status: 'started'};
      });
      if (await recording === false) return {status: 'skipped', reason: 'capture-unavailable'};
      return outcome;
    },
  };
}

module.exports = {createRecordingSchedule, MAX_DURATION_MINUTES};
