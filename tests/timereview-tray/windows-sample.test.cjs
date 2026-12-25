'use strict';

// Build only the stdin-driven source. Never execute the Windows production sampler.
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {launch, reports} = require('./windows-harness.cjs');
const repo = path.resolve(__dirname, '../..');
const state = path.join(repo, '.runtime/tests/timereview-windows');
fs.mkdirSync(state, {recursive: true});
const run = fs.mkdtempSync(path.join(state, 'fixture-'));
const fixture = path.join(run, process.platform === 'win32' ? 'fixture.exe' : 'fixture');
const selected = {Selected: 1234, PID: 987, Foreground: 1234, Name: '合成画板.exe'};
const scope = ['--window', '987:1234'];

test.before(() => {
  execFileSync('go', ['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-tags', 'timereview_fixture',
    '-o', fixture, './apps/timereview/native/windows-sample'],
    {cwd: repo, env: {...process.env, GOPROXY: 'off', GOTOOLCHAIN: 'local'}});
});

function sample(args, state) {
  return execFileSync(fixture, args, {input: JSON.stringify({...selected, ...state}), encoding: 'utf8'});
}

test('native scope fails closed before app lookup and checks focus again after it', () => {
  for (const args of [[], ['--window'], ['--window', ':'], ['--window', '0:1234'], ['--window', '987:1234:5'],
    ['--window', '1:4294967296'], ['--foreground', '987:1234']]) {
    const result = spawnSync(fixture, args, {input: '{}', encoding: 'utf8'});
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
  }
  for (const [input, state] of [
    [{PID: 123}, 'stale'], [{Foreground: 1111}, 'outside'], [{Idle: true}, 'idle'],
    [{Switch: true}, 'unavailable'], [{Name: ''}, 'unavailable'], [{Name: 'OpenDesk-UI-Host.exe'}, 'outside'],
    [{Name: 'LockApp.exe'}, 'outside'], [{InputError: true}, 'unavailable'],
  ]) assert.deepEqual(JSON.parse(sample(scope, input)), {state});
  assert.deepEqual(JSON.parse(sample(['--foreground'], {})), {state: 'active', name: selected.Name});
});

test('start from the app, sample a single fixture window, save to disk and reopen in a new viewer', async t => {
  const states = [{Foreground: 4321}, {}, {}, {Foreground: 4321}, {}, {}];
  const samples = states.map(state => (_, args) => {
    assert.deepEqual(args, scope);
    return JSON.parse(sample(args, state));
  });
  function localFile(file) {
    assert.equal(path.win32.dirname(file), reports);
    return path.join(run, path.win32.basename(file));
  }
  const storage = {
    write: (file, json) => fs.writeFileSync(localFile(file), json, {flag: 'wx'}),
    read: file => JSON.parse(fs.readFileSync(localFile(file), 'utf8')),
  };
  const app = launch({samples, storage});
  await app.ready;
  await app.restrict(scope[1]);
  await app.click('startTracking');
  for (let i = 1; i < states.length; i++) await app.tick();
  await app.click('stopTracking');
  const file = app.controls.reportPath.value;
  assert.deepEqual(storage.read(file), {code: 0, data: {list: [
    {name: selected.Name, createTime: '2026-12-03 09:00:02', durationSeconds: 2},
    {name: selected.Name, createTime: '2026-12-03 09:00:08', durationSeconds: 2},
  ]}});
  await app.trigger('app.quit-requested');
  const viewer = launch({storage});
  await viewer.ready;
  viewer.controls.reportPath.value = file;
  await viewer.click('readReport');
  assert.match(viewer.controls.summary.text, /2026-12-03.*2 条记录/);
  assert.match(viewer.controls.rows.text, /09:00:02.*合成画板.exe.*2 s/);
  assert.match(viewer.controls.rows.text, /09:00:08.*合成画板.exe.*2 s/);
  assert.equal(viewer.controls.rows.text, app.controls.rows.text);
  assert.equal(viewer.calls.commands.length, 0);
  t.diagnostic(path.relative(repo, localFile(file)));
});
