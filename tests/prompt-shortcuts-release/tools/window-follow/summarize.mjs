import { readFileSync } from 'node:fs';

// The same nearest-rank convention as configurable-tool-menu/summarize-latency.mjs.
const limits = { 'app-switch': [300, 500], 'window-switch': [300, 500], hide: [300, 500], 'drag-end': [200, null] };
const minimum = 30;
const maxGapMs = 50;
const settleMs = 150;
const tolerance = 2;
const clock = 'macos-system-uptime-seconds';
const finite = Number.isFinite;
const integer = Number.isSafeInteger;
const time = x => finite(x) && x > 0;
const label = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(x);
const pid = x => integer(x) && x > 1;
const processID = x => pid(x?.pid) && integer(x.birthUs) && x.birthUs > 0;
const windowID = x => processID(x) && integer(x.id) && x.id > 0 && x.id <= 0xffffffff;
const sameProcess = (a, b) => processID(a) && processID(b) && a.pid === b.pid && a.birthUs === b.birthUs;
const sameWindow = (a, b) => sameProcess(a, b) && a.id === b.id;
const processEvidence = ({ pid, birthUs }) => ({ pid, birthUs });
const windowEvidence = row => row && { ...processEvidence(row), id: row.id, frame: row.frame };
const frame = x => Array.isArray(x) && x.length === 4 && x.every(finite) && x[2] > 0 && x[3] > 0;
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
const ms = (a, b) => (b - a) * 1000;
const fmt = x => Number(x.toFixed(3));
const phases = new Set(['native-hint', 'events-hint', 'poll-sample']);
const stats = values => {
  const v = [...values].sort((a, b) => a - b);
  const rank = p => v.length ? fmt(v[Math.ceil(p * v.length) - 1]) : null;
  return { n: v.length, p50Ms: rank(.5), p95Ms: rank(.95), maxMs: rank(1) };
};
function need(ok, reason) { if (!ok) throw new Error(reason); }

function index(source, name, sourceKind, bootId, trials, multi = false) {
  need(source?.clock === clock && source.bootId === bootId && source.kind === sourceKind && Array.isArray(source.rows),
    'Invalid clock, boot ID or source kind: ' + name);
  const result = new Map();
  for (const row of source.rows) {
    need(trials.has(row?.trial), 'Unknown trial in ' + name);
    if (multi) {
      if (!result.has(row.trial)) result.set(row.trial, []);
      result.get(row.trial).push(row);
    } else {
      need(!result.has(row.trial), 'Duplicate trial in ' + name);
      result.set(row.trial, row);
    }
  }
  return result;
}

function measure(plan, start, hints, rows, nextStart, previousStart) {
  need(start && time(start.t), 'missing or invalid external input marker');
  need(start.t > previousStart && start.t < nextStart, 'out-of-order external input markers');
  need(hints?.length, 'missing JS callback evidence');
  need(rows?.length, 'missing observer evidence');
  const t = start.t;
  const drag = plan.scenario === 'drag-end';
  const dragStart = start.dragStartT;
  need(!drag || time(dragStart) && dragStart > previousStart && dragStart < t,
    'missing or invalid independent drag start marker');
  const preReleaseTargets = [];
  let previousEnd = -Infinity;
  let before, dragBefore, duringDrag = 0, first, priorPost, last, count = 0;
  for (const row of rows) {
    need(time(row.t0) && time(row.t1) && row.t0 >= previousEnd && row.t1 >= row.t0 && row.t1 < nextStart,
      'invalid, out-of-order, or overlapping observer interval');
    need(ms(row.t0, row.t1) <= maxGapMs && (previousEnd === -Infinity || ms(previousEnd, row.t1) <= maxGapMs),
      'observer gap or read exceeded 50 ms');
    previousEnd = row.t1;
    need(row.cgReadable === true && typeof row.frontStable === 'boolean' && processID(row.front) &&
      sameWindow(row.toolbarIdentity, plan.toolbar) &&
      (row.toolbar === null || sameWindow(row.toolbar, plan.toolbar) && frame(row.toolbar.frame)) &&
      (row.target === null || windowID(row.target) && sameProcess(row.target, row.front) && frame(row.target.frame)) &&
      typeof row.focusedAXStable === 'boolean', 'unreadable or unpinned observer sample');
    const inFront = row.frontStable && sameProcess(row.front, plan.front);
    const focusedTarget = inFront && row.focusedAXStable && sameWindow(row.target, plan.target);
    if (row.t1 <= t) {
      before = row;
      if (drag && row.t1 <= dragStart) dragBefore = { row, focusedTarget };
      if (drag && row.t0 >= dragStart) {
        need(focusedTarget, 'lost independently verified focus during drag');
        need(row.toolbar !== null, 'toolbar disappeared during drag');
        preReleaseTargets.push(row);
        duringDrag++;
      }
      continue;
    }
    if (row.t0 < t) continue; // A read spanning the trigger cannot prove a post-trigger observation.
    if (!priorPost) need(ms(t, row.t1) <= maxGapMs * 2, 'missing observer coverage at trigger');
    priorPost = row;
    if (drag) need(row.toolbar !== null, 'toolbar disappeared during drag settling');
    if (plan.scenario === 'hide' && row.toolbar && before?.toolbar)
      need(near(row.toolbar.frame, before.toolbar.frame), 'toolbar moved before disappearing');
    const aligned = plan.scenario !== 'hide' && focusedTarget && row.toolbar !== null &&
      near(row.toolbar.frame, [row.target.frame[0] + plan.offset[0], row.target.frame[1] + plan.offset[1],
        ...plan.toolbarSize]);
    const correct = plan.scenario === 'hide' ? inFront && row.toolbar === null :
      aligned && (!plan.targetFrame || near(row.target.frame, plan.targetFrame));
    if (correct) {
      first ??= row;
      last = row;
      count++;
    } else {
      need(!first, 'reverted after first correct observer sample');
      if (plan.scenario !== 'hide' && row.toolbar !== null) {
        need(drag && aligned, 'wrong visible toolbar in post-trigger observer sample');
      }
    }
  }
  need(before && before.frontStable && ms(before.t1, t) <= maxGapMs, 'no stable observation before trigger');
  if (plan.scenario === 'app-switch' || plan.scenario === 'hide') {
    need(!sameProcess(before.front, plan.front), 'observer did not establish a different foreground before trigger');
    if (plan.scenario === 'hide') need(before.toolbar !== null, 'toolbar was already hidden before trigger');
  } else if (plan.scenario === 'window-switch') {
    need(sameProcess(before.front, plan.front) && before.focusedAXStable && before.target &&
      !sameWindow(before.target, plan.target), 'observer did not establish a different focused window in the same process');
  }
  need(first && last && count >= 2 && ms(first.t1, last.t1) >= settleMs, 'no sustained correct independent observation');
  let dragMovementFrom;
  if (drag) {
    need(dragBefore?.focusedTarget && dragBefore.row.toolbar && ms(dragBefore.row.t1, dragStart) <= maxGapMs && duringDrag,
      'no independent visible toolbar coverage at drag start');
    const endPosition = first.target.frame.slice(0, 2);
    const origin = [dragBefore.row, ...preReleaseTargets].find(row => !near(row.target.frame.slice(0, 2), endPosition));
    need(origin, 'no independent target movement before drag release');
    dragMovementFrom = { interval: [origin.t0, origin.t1], target: windowEvidence(origin.target),
      endTarget: windowEvidence(first.target) };
  }
  let lastHint = -Infinity;
  for (const hint of hints) {
    need(time(hint.t) && hint.t >= t && hint.t >= lastHint && hint.t < nextStart && phases.has(hint.phase),
      'invalid JS callback timestamp or phase');
    lastHint = hint.t;
  }
  const wake = hints[0];
  need(wake.t <= first.t1, 'JS callback not observed before first correct sample');
  return { phase: wake.phase, inputToJSMs: ms(t, wake.t), jsToObservationMs: ms(wake.t, first.t1),
    totalMs: ms(t, first.t1), beforeTrigger: { t1: before.t1, front: processEvidence(before.front),
      target: windowEvidence(before.target), toolbar: windowEvidence(before.toolbar) },
    ...(drag ? { dragMovementFrom } : {}),
    firstCorrectInterval: [first.t0, first.t1], verifiedThrough: last.t1 };
}

function summarize(run) {
  need(run?.version === 1 && label(run.bootId) && ['synthetic', 'isolated'].includes(run.mode) && Array.isArray(run.plan),
    'Invalid run manifest');
  const trials = new Map();
  for (const p of run.plan) {
    need(label(p?.trial) && !trials.has(p.trial) && Object.hasOwn(limits, p.scenario) &&
      processID(p.front) && windowID(p.toolbar) && (p.scenario === 'hide' ||
        sameProcess(p.target, p.front) && windowID(p.target) && Array.isArray(p.offset) &&
        p.offset.length === 2 && p.offset.every(finite) && Array.isArray(p.toolbarSize) &&
        p.toolbarSize.length === 2 && p.toolbarSize.every(x => finite(x) && x > 0) &&
        (p.scenario === 'drag-end' ? frame(p.targetFrame) : p.targetFrame === undefined || frame(p.targetFrame))),
      'Invalid or duplicate plan entry');
    trials.set(p.trial, p);
  }
  const starts = index(run.starts, 'starts', 'external-input', run.bootId, trials);
  const js = index(run.js, 'js', 'js-callback', run.bootId, trials, true);
  const observer = index(run.observer, 'observer', 'independent-windowserver', run.bootId, trials, true);
  const results = Object.fromEntries(Object.keys(limits).map(s => [s, []]));
  // Serial trials: bound an observation to its own next trigger, even across scenarios.
  const planned = [...trials.values()];
  let previous = -Infinity;
  for (const [i, p] of planned.entries()) {
    const start = starts.get(p.trial);
    const next = planned.slice(i + 1).map(x => starts.get(x.trial)?.t).find(time) ?? Infinity;
    try {
      results[p.scenario].push({ trial: p.trial, ...measure(p, start, js.get(p.trial), observer.get(p.trial), next, previous) });
    } catch (error) { results[p.scenario].push({ trial: p.trial, error: error.message }); }
    if (time(start?.t)) previous = Math.max(previous, start.t);
  }
  const scenarios = Object.fromEntries(Object.entries(results).map(([scenario, rows]) => {
    const good = rows.filter(r => !r.error);
    const [p95LimitMs, maxLimitMs] = limits[scenario];
    const complete = rows.length >= minimum && rows.length === good.length;
    const p95 = good.map(r => r.totalMs).sort((a, b) => a - b)[Math.ceil(.95 * good.length) - 1];
    return [scenario, { planned: rows.length, minimum, missingOrInvalid: rows.length - good.length, complete,
      total: stats(good.map(r => r.totalMs)), inputToJS: stats(good.map(r => r.inputToJSMs)),
      jsToObservation: stats(good.map(r => r.jsToObservationMs)), p95LimitMs, maxLimitMs,
      thresholdMet: complete && p95 <= p95LimitMs + 1e-6 &&
        (maxLimitMs === null || good.every(r => r.totalMs <= maxLimitMs + 1e-6)),
      trials: rows.map(r => r.error ? r : { ...r, totalMs: fmt(r.totalMs), inputToJSMs: fmt(r.inputToJSMs),
        jsToObservationMs: fmt(r.jsToObservationMs) }) }];
  }));
  return { mode: run.mode, clock, bootId: run.bootId, method: 'nearest rank; observer interval end is the conservative completion bound',
    offlineGateMet: Object.values(scenarios).every(s => s.thresholdMet), scenarios };
}

try {
  need(process.argv.length === 3, 'Usage: node summarize.mjs RUN.json');
  const result = summarize(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  console.log(JSON.stringify(result, null, 2));
  if (!result.offlineGateMet) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
