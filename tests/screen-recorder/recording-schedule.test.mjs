import assert from 'node:assert/strict';
import test from 'node:test';
import scheduler from '../../apps/screen-recorder/recording-schedule.js';

const target = {type: 'window', windowId: 1, windowOwnerPid: 2};
const plan = {name: 'Fixture', localStart: '2026-06-01T10:00', durationMs: 60_000, target,
  repeat: 'once', enabled: true, confirmed: true};
const local = value => +new Date(value);

function fixture(start = '2026-06-01T09:55', options = {}) {
  let wall = local(start), elapsed = 0, zone = 'test-zone';
  const disk = options.disk || {value: null};
  const starts = [];
  const gate = {beforeSave: async () => {}, beforeStart: () => {}};
  const schedule = scheduler.createRecordingSchedule({
    now: () => wall, monotonicNow: () => elapsed, zone: () => zone,
    load: async () => structuredClone(disk.value),
    async save(value) { await gate.beforeSave(value); disk.value = structuredClone(value); },
    async startRecording(job, source, stillDue) {
      assert.equal(source, target);
      assert.ok(!disk.value?.jobs.some(item => item.id === job.id && item.startAt === job.startAt));
      const result = await gate.beforeStart(job, stillDue);
      if (result !== false) starts.push(job);
      return result;
    },
  });
  const setTime = (value, monotonicDelta = value - wall) => { wall = value; elapsed += monotonicDelta; };
  async function approach(startAt) {
    setTime(startAt - 750);
    await schedule.tick(target);
    setTime(startAt);
  }
  return {schedule, starts, disk, gate, setTime, approach, setZone: value => { zone = value; }};
}

const active = async schedule => (await schedule.list()).filter(job => job.enabled);

test('validates consent, local calendar dates, minutes and repeat mode', async () => {
  const {schedule} = fixture();
  for (const patch of [{confirmed: false}, {localStart: '2026-06-01T09:55'}, {localStart: '2026-02-30T10:00'},
    {expectedStartAt: 0}, {durationMs: 0}, {durationMs: 1000}, {durationMs: 721 * 60_000}, {name: ' '},
    {target: null}, {repeat: 'weekly'}]) {
    await assert.rejects(schedule.update({...plan, ...patch}));
  }
  assert.deepEqual(await schedule.list(), []);
});

test('duplicate due ticks consume once before calling the exact target', async () => {
  const {schedule, starts, approach} = fixture();
  const job = await schedule.update(plan);
  await approach(job.startAt);
  assert.deepEqual(await Promise.all([schedule.tick(target), schedule.tick(target)]), [{status: 'started'}, {status: 'idle'}]);
  assert.deepEqual(starts.map(row => row.id), [job.id]);
  assert.deepEqual(await schedule.list(), []);
});

test('edits by identity, rejects changed sources and supports disable, remove and fresh re-enable', async () => {
  const {schedule} = fixture();
  const first = await schedule.update(plan);
  const second = await schedule.update({...plan, localStart: '2026-06-01T10:02', enabled: false, confirmed: false});
  await assert.rejects(schedule.update({...plan, id: first.id, target: {...target, windowId: 99}}), /TARGET_CHANGED/);
  await schedule.disable(first.id);
  assert.deepEqual(await active(schedule), []);
  await assert.rejects(schedule.update({...plan, id: second.id, confirmed: false}), /CONSENT/);
  await schedule.update({...plan, id: second.id, name: 'Edited'});
  await schedule.remove(first.id);
  assert.deepEqual((await schedule.list()).map(({id, name, enabled}) => [id, name, enabled]), [[second.id, 'Edited', true]]);
  await assert.rejects(schedule.update({...plan, id: first.id}), /JOB_MISSING/);
});

test('rejects once/once, once/daily and daily/daily overlap including midnight and accepts adjacent intervals', async () => {
  const {schedule} = fixture();
  await schedule.update({...plan, localStart: '2026-06-01T10:00', durationMs: 120_000});
  await assert.rejects(schedule.update({...plan, localStart: '2026-06-01T10:01'}), /CONFLICT/);
  await schedule.update({...plan, localStart: '2026-06-01T10:02'});
  await schedule.update({...plan, localStart: '2026-06-01T23:50', repeat: 'daily', durationMs: 30 * 60_000});
  await assert.rejects(schedule.update({...plan, localStart: '2026-06-12T00:05'}), /CONFLICT/);
  await assert.rejects(schedule.update({...plan, localStart: '2026-06-12T00:05', repeat: 'daily'}), /CONFLICT/);
  await schedule.update({...plan, localStart: '2026-06-12T00:20', repeat: 'daily'});
});

test('failed commit disables all tasks and recovery does not re-arm them', async () => {
  const {schedule, starts, approach, gate} = fixture();
  const job = await schedule.update(plan);
  await schedule.update({...plan, localStart: '2026-06-01T10:02'});
  await approach(job.startAt);
  gate.beforeSave = async () => { throw new Error('disk failure'); };
  await assert.rejects(schedule.tick(target), /disk failure/);
  gate.beforeSave = async () => {};
  assert.deepEqual(await active(schedule), []);
  assert.deepEqual(await schedule.tick(target), {status: 'idle'});
  assert.deepEqual(starts, []);
});

test('cancellation during a due commit wins and a removed daily row cannot be started', async () => {
  const {schedule, starts, approach, gate} = fixture();
  const job = await schedule.update({...plan, repeat: 'daily'});
  await approach(job.startAt);
  const entered = Promise.withResolvers(), saved = Promise.withResolvers();
  gate.beforeSave = async value => { if (value) { entered.resolve(); await saved.promise; } };
  const tick = schedule.tick(target);
  await entered.promise;
  const remove = schedule.remove(job.id);
  saved.resolve();
  assert.deepEqual(await tick, {status: 'skipped', reason: 'cancelled'});
  await remove;
  assert.deepEqual(await schedule.list(), []);
  assert.deepEqual(starts, []);
});

test('removal after a one-time commit invalidates the guard during asynchronous native validation', async () => {
  const {schedule, approach, gate} = fixture();
  const job = await schedule.update(plan);
  await approach(job.startAt);
  const entered = Promise.withResolvers(), validated = Promise.withResolvers();
  gate.beforeStart = async (_job, stillDue) => {
    entered.resolve();
    await validated.promise;
    assert.equal(stillDue(), false);
    return false;
  };
  const tick = schedule.tick(target);
  await entered.promise;
  await schedule.remove(job.id);
  validated.resolve();
  assert.deepEqual(await tick, {status: 'skipped', reason: 'capture-unavailable'});
});

test('resume and multi-day gaps skip without backfill, then a timely daily occurrence starts', async () => {
  const {schedule, starts, approach, setTime} = fixture();
  const job = await schedule.update({...plan, repeat: 'daily'});
  await approach(job.startAt);
  assert.deepEqual(await schedule.tick(target, {resumed: true}), {status: 'skipped', reason: 'not-resident'});
  setTime(local('2026-06-10T12:00'));
  assert.deepEqual(await schedule.tick(target), {status: 'skipped', reason: 'expired'});
  const [next] = await schedule.list();
  assert.equal(next.startAt, local('2026-06-11T10:00'));
  await approach(next.startAt);
  assert.deepEqual(await schedule.tick(target), {status: 'started'});
  assert.equal(starts.length, 1);
  assert.equal((await schedule.list())[0].startAt, local('2026-06-12T10:00'));
});

for (const change of ['backward', 'forward with monotonic clock', 'zone']) {
  test(change + ' changes disarm without capture', async () => {
    const {schedule, starts, approach, setTime, setZone} = fixture();
    const job = await schedule.update({...plan, repeat: 'daily'});
    await approach(job.startAt);
    if (change === 'backward') setTime(job.startAt - 1000, 10);
    if (change === 'forward with monotonic clock') setTime(job.startAt + 1000, 0);
    if (change === 'zone') setZone('changed');
    assert.deepEqual(await schedule.tick(target), {status: 'skipped', reason: 'clock-changed'});
    assert.deepEqual(await active(schedule), []);
    assert.deepEqual(starts, []);
  });
}

test('an equivalent replacement selection still requires fresh explicit consent', async () => {
  const {schedule, approach, starts} = fixture();
  const job = await schedule.update({...plan, repeat: 'daily'});
  await approach(job.startAt);
  assert.deepEqual(await schedule.tick({...target}), {status: 'skipped', reason: 'target-mismatch'});
  assert.deepEqual(await active(schedule), []);
  assert.deepEqual(starts, []);
});

test('v1 seconds survive disabled and v2 relaunch never reuses consent', async () => {
  const startAt = local(plan.localStart);
  const disk = {value: {version: 1, name: 'Old', startAt, deadlineAt: startAt + 2000, durationMs: 10_000, target}};
  const first = fixture(undefined, {disk});
  const [legacy] = await first.schedule.list();
  assert.equal(legacy.enabled, false);
  assert.equal(legacy.durationMs, 10_000);
  await first.schedule.update({...plan, localStart: '2026-06-01T10:01'});
  assert.equal(disk.value.version, 2);
  const second = fixture(undefined, {disk});
  await second.approach(startAt + 60_000);
  assert.equal((await second.schedule.list()).length, 2);
  assert.deepEqual(await active(second.schedule), []);
  assert.deepEqual(second.starts, []);
});

test('New York spring gap is skipped and fall fold runs once at the earlier offset',
  {skip: process.env.TZ !== 'America/New_York'}, async () => {
    const spring = fixture('2026-03-07T00:00');
    await assert.rejects(spring.schedule.update({...plan, localStart: '2026-03-08T02:30'}), /INVALID_SCHEDULE_TIME/);
    const first = await spring.schedule.update({...plan, localStart: '2026-03-07T02:30', repeat: 'daily'});
    await spring.approach(first.startAt);
    await spring.schedule.tick(target);
    assert.equal((await spring.schedule.list())[0].startAt, Date.parse('2026-03-09T02:30:00-04:00'));

    const fall = fixture('2026-11-01T00:00');
    const fold = await fall.schedule.update({...plan, localStart: '2026-11-01T01:30', repeat: 'daily'});
    assert.equal(fold.startAt, Date.parse('2026-11-01T01:30:00-04:00'));
    await fall.approach(fold.startAt);
    assert.deepEqual(await fall.schedule.tick(target), {status: 'started'});
    await fall.approach(Date.parse('2026-11-01T01:30:00-05:00'));
    assert.deepEqual(await fall.schedule.tick(target), {status: 'pending'});
    assert.equal(fall.starts.length, 1);
  });
