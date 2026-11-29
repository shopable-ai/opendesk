import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const output = '.runtime/tests/prompt-shortcuts-release/20261128-window-follow/offline-correlator';
mkdirSync(output, { recursive: true });
const bootId = 'fixture-boot';
const source = kind => ({ kind, bootId, clock: 'macos-system-uptime-seconds', rows: [] });
const run = { version: 1, bootId, mode: 'synthetic', plan: [], starts: source('external-input'),
  js: source('js-callback'), observer: source('independent-windowserver') };
const toolbar = { pid: 50, birthUs: 100, id: 7 };
for (const scenario of ['app-switch', 'window-switch', 'hide', 'drag-end']) {
  const front = { pid: scenario === 'hide' ? 93 : 92, birthUs: 1000 };
  const target = { ...front, id: 7 }; // Same window number in a different process is not the same identity.
  for (let i = 0; i < 30; i++) {
    const trial = scenario + '-' + i;
    const t = 10 + run.plan.length;
    const targetFrame = [-120, 30, 700, 600];
    const waiting = scenario === 'hide' ? { ...toolbar, frame: [-130, 30, 50, 25] } : null;
    const ready = scenario === 'hide' ? null : { ...toolbar, frame: [-130, 30, 50, 25] };
    run.plan.push({ trial, scenario, toolbar, target, front, targetFrame, offset: [-10, 0], toolbarSize: [50, 25] });
    run.starts.rows.push({ trial, t, ...(scenario === 'drag-end' ? { dragStartT: t - .035 } : {}) });
    run.js.rows.push({ trial, t: t + .01, phase: 'events-hint' });
    for (let j = scenario === 'drag-end' ? -3 : -1; j <= 16; j++) {
      const endpoint = t + .02 * j;
      const sourceFront = j <= 0 && (scenario === 'app-switch' || scenario === 'hide') ? { pid: 91, birthUs: 1000 } : front;
      const sourceTarget = sourceFront !== front ? null :
        { ...target, id: j <= 0 && scenario === 'window-switch' ? 8 : target.id,
          frame: scenario === 'drag-end' && j < 2 + i % 3 ? [j <= -2 ? -220 : -155, 30, 700, 600] : targetFrame };
      run.observer.rows.push({ trial, t0: endpoint - .004, t1: endpoint, front: sourceFront, toolbarIdentity: toolbar,
        toolbar: scenario === 'drag-end' ? { ...toolbar, frame: [sourceTarget.frame[0] - 10, 30, 50, 25] } :
          j >= 2 + i % 3 ? ready : waiting, target: sourceTarget,
        cgReadable: true, frontStable: true, focusedAXStable: sourceTarget !== null });
    }
  }
}
const analyzer = fileURLToPath(new URL('./summarize.mjs', import.meta.url));
function runCase(name, edit = () => {}) {
  const receipt = structuredClone(run);
  edit(receipt);
  const input = join(output, name + '.json');
  writeFileSync(input, JSON.stringify(receipt));
  return spawnSync(process.execPath, [analyzer, input], { encoding: 'utf8' });
}
function checkResult(p, status) {
  assert.equal(p.status, status, p.stderr || p.stdout.slice(0, 500));
  if (status === 2) return assert.match(p.stderr, /Invalid|Duplicate/);
  const report = JSON.parse(p.stdout);
  assert.equal(report.offlineGateMet, status === 0);
  return report;
}
const check = (name, status, edit) => checkResult(runCase(name, edit), status);
const baseline = check('complete', 0);
for (const result of Object.values(baseline.scenarios)) {
  assert.deepEqual(result.total, { n: 30, p50Ms: 60, p95Ms: 80, maxMs: 80 });
  assert.deepEqual(result.inputToJS, { n: 30, p50Ms: 10, p95Ms: 10, maxMs: 10 });
}
writeFileSync(join(output, 'complete-summary.json'), JSON.stringify(baseline, null, 2));
assert.equal(check('missing-trial', 1, r => { r.starts.rows.shift(); }).scenarios['app-switch'].total.n, 29);
check('duplicate-trigger', 2, r => { r.starts.rows.push(r.starts.rows[0]); });
check('wall-clock', 2, r => { r.js.clock = 'wall-clock'; });
check('other-boot', 2, r => { r.observer.bootId = 'different-boot'; });
check('missing-js-callback', 1, r => { r.js.rows.shift(); });
check('unreadable-not-hidden', 1, r => {
  for (const row of r.observer.rows) if (row.trial === 'hide-0' && row.toolbar === null) row.cgReadable = false;
});
check('stale-process', 1, r => {
  for (const row of r.observer.rows) if (row.trial === 'window-switch-0') row.target.birthUs++;
});
check('flicker-after-first-correct', 1, r => {
  r.observer.rows.filter(row => row.trial === 'app-switch-0').at(-1).toolbar = null;
});
const wrongVisible = runCase('wrong-visible-before-first-correct', r => {
  const trigger = r.starts.rows[0];
  const early = r.observer.rows.find(row => row.trial === trigger.trial && row.t0 >= trigger.t);
  early.toolbar = { ...toolbar, frame: [370, 30, 50, 25] };
});
const noopDrag = runCase('noop-drag', r => {
  const p = r.plan.find(row => row.scenario === 'drag-end');
  for (const row of r.observer.rows) if (row.trial === p.trial) {
    row.target.frame = p.targetFrame;
    row.toolbar.frame = [p.targetFrame[0] - 10, 30, 50, 25];
  }
});
assert.deepEqual([wrongVisible.status, noopDrag.status], [1, 1], 'wrong visible frame and no-op drag must both fail');
assert.match(checkResult(wrongVisible, 1).scenarios['app-switch'].trials[0].error, /wrong visible/);
assert.match(checkResult(noopDrag, 1).scenarios['drag-end'].trials[0].error, /no independent target movement/);
const earlyDrag = check('drag-aligned-by-release', 0, r => {
  const p = r.plan.find(row => row.scenario === 'drag-end');
  const rows = r.observer.rows.filter(row => row.trial === p.trial);
  const release = r.starts.rows.find(row => row.trial === p.trial).t;
  for (const row of rows) if (row.t1 >= release) {
    row.target.frame = p.targetFrame;
    row.toolbar.frame = [p.targetFrame[0] - 10, 30, 50, 25];
  }
});
assert.equal(earlyDrag.scenarios['drag-end'].trials[0].totalMs, 20);
assert.equal(earlyDrag.scenarios['drag-end'].trials[0].dragMovementFrom.target.frame[0], -220);
const dragFlicker = check('drag-hides-and-reappears', 1, r => {
  const start = r.starts.rows.find(row => row.trial === 'drag-end-0');
  r.observer.rows.find(row => row.trial === start.trial && row.t0 >= start.dragStartT && row.t1 < start.t).toolbar = null;
});
assert.match(dragFlicker.scenarios['drag-end'].trials[0].error, /disappeared during drag/);
const hideMisposition = check('hide-moves-before-disappearing', 1, r => {
  const start = r.starts.rows.find(row => row.trial === 'hide-0');
  const row = r.observer.rows.find(row => row.trial === start.trial && row.t0 >= start.t);
  row.toolbar = { ...row.toolbar, frame: [row.toolbar.frame[0] + 400, ...row.toolbar.frame.slice(1)] };
});
assert.match(hideMisposition.scenarios.hide.trials[0].error, /moved before disappearing/);
const noDragStart = check('missing-drag-start', 1, r => {
  delete r.starts.rows.find(row => row.trial === 'drag-end-0').dragStartT;
});
assert.match(noDragStart.scenarios['drag-end'].trials[0].error, /drag start marker/);
check('oversampled-observation-gap', 1, r => {
  r.observer.rows.splice(4, 4);
});
check('drag-ends-at-wrong-geometry', 1, r => { r.plan.find(p => p.scenario === 'drag-end').targetFrame[0] += 10; });
for (const [scenario, mutate, reason] of [
  ['app-switch', (row, plan) => { row.front = plan.front; }, /different foreground/],
  ['window-switch', (row, plan) => { row.target.id = plan.target.id; }, /different focused window/],
  ['hide', row => { row.toolbar = null; }, /already hidden/],
]) {
  const trial = scenario + '-0';
  const invalid = check('noop-' + scenario, 1, r => {
    const t = r.starts.rows.find(row => row.trial === trial).t;
    mutate(r.observer.rows.findLast(row => row.trial === trial && row.t1 <= t), r.plan.find(row => row.trial === trial));
  });
  assert.match(invalid.scenarios[scenario].trials[0].error, reason);
}
const slow = check('slow-at-tail', 1, r => {
  // Leave valid, dense independent coverage; only the preregistered latency budget fails.
  const key = 'app-switch-0';
  const rows = r.observer.rows.filter(row => row.trial === key);
  const template = rows.at(-1);
  const start = r.starts.rows[0].t;
  for (const row of rows) row.toolbar = null;
  const additions = [];
  for (let j = 17; j <= 37; j++) {
    const t1 = start + .02 * j;
    additions.push({ ...template, t0: t1 - .004, t1, toolbar: j >= 27 ? { ...toolbar, frame: [-130, 30, 50, 25] } : null });
  }
  r.observer.rows.splice(rows.length, 0, ...additions);
});
assert.equal(slow.scenarios['app-switch'].complete, true);
assert.equal(slow.scenarios['app-switch'].total.maxMs, 540);

const adapter = fileURLToPath(new URL('./adapt-open-code-observer.mjs', import.meta.url));
// Use one show and one hide trial as the Swift trace would emit them.
const observed = run.observer.rows.filter(row => ['app-switch-0', 'hide-0'].includes(row.trial));
const rawRows = observed.map(r => ({ label: r.trial, t0: r.t0, t1: r.t1, frontPID: r.front.pid,
  frontStable: r.frontStable, focusedAXStable: r.focusedAXStable, cgReadable: r.cgReadable,
  toolbar: r.toolbar && { id: r.toolbar.id, frame: r.toolbar.frame },
  target: r.trial === 'hide-0' || !r.target ? null : { id: r.target.id, frame: r.target.frame }, ignored: 'must not be copied' }));
const identityRows = observed.map(r => ({ trial: r.trial, t0: r.t0, t1: r.t1, front: r.front,
  toolbarIdentity: r.toolbarIdentity, observedTarget: run.plan[0].front })).reverse();
const raw = join(output, 'swift-synthetic.ndjson');
const identity = join(output, 'swift-identity-synthetic.json');
function adapt(rows, pins) {
  writeFileSync(raw, rows.map(r => JSON.stringify(r)).join(String.fromCharCode(10)));
  writeFileSync(identity, JSON.stringify({ bootId, clock: run.observer.clock, rows: pins }));
  return spawnSync(process.execPath, [adapter, raw, identity], { encoding: 'utf8' });
}
const missingPin = adapt(rawRows, identityRows.slice(1));
assert.equal(missingPin.status, 2);
assert.match(missingPin.stderr, /independently verified identity/);
const wrongWindow = structuredClone(rawRows);
wrongWindow.find(r => r.toolbar).toolbar.id++;
const wrong = adapt(wrongWindow, identityRows);
assert.equal(wrong.status, 2);
assert.match(wrong.stderr, /independently verified identity/);
const unreadableRows = structuredClone(rawRows);
const unreadable = unreadableRows.find(r => r.label === 'hide-0' && r.toolbar === null);
unreadable.cgReadable = false;
const preserved = adapt(unreadableRows, identityRows);
assert.equal(preserved.status, 0, preserved.stderr);
assert.equal(JSON.parse(preserved.stdout).rows.find(r => r.t0 === unreadable.t0).cgReadable, false);
const adapted = adapt(rawRows, identityRows);
assert.equal(adapted.status, 0, adapted.stderr);
assert.deepEqual(JSON.parse(adapted.stdout), { ...run.observer, rows: observed.map(r =>
  r.trial === 'hide-0' ? { ...r, target: null } : r) });
writeFileSync(join(output, 'swift-normalized-synthetic.json'), adapted.stdout);
console.log('25 synthetic cases passed (120 planned trials in the complete run). Evidence: ' + output);
