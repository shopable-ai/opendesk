'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {launch, root, manifest, prefs, reports, report} = require('./windows-harness.cjs');

test('startup, queued second instances, tray activation, hide/reopen contract and quit', async () => {
  const {ready, calls, item, trigger} = launch();
  await Promise.all([ready, trigger('opendesk.open', 'second-instance')]);
  assert.equal(calls.windows, 1);
  assert.equal(calls.spec.id, manifest.window.mainId);
  assert.equal(manifest.window.closeBehavior, 'hide');
  assert.equal(manifest.singleInstance, true);
  assert.equal(calls.spec.kind, 'normal');
  assert.ok(!calls.spec.alwaysOnTop);
  assert.match(item('status').label, /Windows.*采集/);
  for (const id of ['report', 'language', 'language.zh', 'language.en', 'quit']) {
    assert.ok(item(id).enabled && item(id).visible, id);
  }
  for (const id of ['login', 'logout', 'pause', 'autostart', 'autostart.approval', 'account', 'tasks']) {
    assert.ok(!item(id).visible && !item(id).enabled, id);
    await trigger(item(id).action);
  }
  const before = calls.shows;
  const updates = calls.reportUpdates;
  assert.ok(before >= 1);
  await trigger('opendesk.open', 'tray-primary');
  await trigger(item('report').action);
  await trigger('opendesk.open', 'second-instance');
  assert.equal(calls.shows, before + 3);
  assert.equal(calls.reportUpdates, updates);
  await Promise.all([trigger('timereview.quit'), trigger('app.quit-requested')]);
  await trigger('opendesk.open');
  assert.equal(calls.quits, 1);
  assert.equal(calls.windows, 1);
  assert.equal(calls.shows, before + 3);
  assert.deepEqual(calls.commands, []);
  assert.deepEqual(calls.reads, [prefs]);
});

test('read an explicit days response, show only times and app names, clear without writes', async () => {
  const files = new Map([[report, {code: 1000, data: {list: [
    {createTime: '2026-12-03 09:02:00.000000', name: 'Editor', title: 'PRIVATE', path: 'SECRET'},
    {createTime: '2026-12-03 09:01:00.000000', name: '编辑器'},
  ]}}]]);
  const {ready, calls, controls, click, trigger, editPath} = launch({files});
  await ready;
  assert.match(controls.summary.text, /未打开/);
  controls.reportPath.value = '"' + report + '"';
  await click('readReport');
  assert.match(controls.summary.text, /2026-12-03.*2 条记录/);
  assert.match(controls.rows.text, /09:02.*Editor/);
  assert.match(controls.rows.text, /09:01.*编辑器/);
  assert.doesNotMatch(JSON.stringify(controls), /PRIVATE|SECRET/);
  await trigger('opendesk.open', 'second-instance');
  assert.deepEqual(calls.reads, [prefs, report]);
  assert.match(controls.rows.text, /Editor/);
  await click('clearReport');
  assert.doesNotMatch(controls.rows.text, /Editor|编辑器|09:0/);
  assert.match(controls.summary.text, /未打开/);
  assert.equal(controls.reportPath.value, '');
  controls.reportPath.value = report;
  await click('readReport');
  controls.reportPath.value = 'D:/Review/another.json';
  await editPath();
  assert.doesNotMatch(controls.rows.text, /Editor/);
  assert.match(controls.summary.text, /未打开/);
  assert.equal(files.size, 1);
});

test('bad paths, missing files, bad dates, failed responses and empty days are distinct', async () => {
  const files = new Map();
  const {ready, calls, controls, click} = launch({files});
  await ready;
  for (const invalid of ['', 'relative.json', '//remote/share/data.json', 'D:/log.txt']) {
    controls.reportPath.value = invalid;
    await click('readReport');
    assert.match(controls.summary.text, /路径/);
  }
  assert.deepEqual(calls.reads, [prefs]);
  controls.reportPath.value = report;
  await click('readReport');
  assert.match(controls.summary.text, /无法读取/);
  const row = {name: 'Editor', userId: 42, createTime: '2026-12-03 09:02:00.000000'};
  for (const bad of [
    {code: 401, data: {list: []}},
    {code: 1000, data: {list: [{...row, createTime: '2026-02-30 10:10:00'}]}},
    {code: 1000, data: {list: [row, {...row, userId: 43}]}},
    {code: 1000, data: {list: [row, {...row, createTime: '2026-12-04 09:02:00'}]}},
  ]) {
    files.set(report, bad);
    await click('readReport');
    assert.match(controls.summary.text, /格式/);
    assert.equal(controls.rows.text, '');
  }
  files.set(report, {code: 1000, data: {list: []}});
  await click('readReport');
  assert.match(controls.summary.text, /没有活动记录/);
});

test('language menu and window share persisted state, failed save restores selection', async () => {
  const files = new Map();
  const first = launch({files});
  await first.ready;
  await first.trigger('timereview.language.en');
  assert.equal(first.controls.language.value, 'en');
  assert.match(first.item('language.en').label, /✓/);
  assert.equal(files.get(prefs).locale, 'en');
  await first.trigger('timereview.quit');
  const next = launch({files, readOnly: true});
  await next.ready;
  assert.match(next.controls.heading.text, /report/i);
  await next.choose('zh-CN');
  assert.equal(next.controls.language.value, 'en');
  assert.match(next.controls.feedback.text, /save/i);
  const valid = launch({files});
  await valid.ready;
  await valid.choose('zh-CN');
  assert.equal(files.get(prefs).locale, 'zh-CN');
  assert.match(valid.item('language.zh').label, /✓/);
});

test('window failure leaves retry and quit, corrupt preferences preserved', async () => {
  const files = new Map([[prefs, {locale: 'broken'}]]);
  const app = launch({files, failCreate: true});
  await app.ready;
  assert.match(app.item('status').label, /重试|retry/i);
  assert.equal(app.calls.toast, app.item('status').label);
  assert.ok(app.item('quit').enabled);
  await app.trigger('timereview.report');
  assert.equal(app.calls.shows, 1);
  assert.equal(files.get(prefs).locale, 'broken');
  assert.match(app.controls.feedback.text, /偏好|preference/i);
});

test('macOS still attempts its own helper and reports launch failure', async () => {
  const {ready, calls, item} = launch({os: 'darwin'});
  await ready;
  assert.deepEqual(calls.commands, ['/usr/bin/install']);
  assert.match(item('status').label, /could not start activity tracking/);
  assert.equal(item('login').enabled, true);
  assert.equal(calls.windows, 0);
});

test('a destroyed native report window reopens once without re-reading the file', async () => {
  const files = new Map([[report, {code: 0, data: {list: [
    {createTime: '2026-12-03 09:02:00', name: 'Editor'},
  ]}}]]);
  const {ready, calls, controls, click, trigger, destroy} = launch({files});
  await ready;
  controls.reportPath.value = report;
  await click('readReport');
  destroy();
  files.delete(report);
  await Promise.all([trigger('opendesk.open', 'second-instance'), trigger('timereview.report')]);
  assert.equal(calls.windows, 2);
  assert.equal(controls.reportPath.value, report);
  assert.match(controls.rows.text, /09:02.*Editor/);
  assert.deepEqual(calls.reads, [prefs, report]);
  await click('clearReport');
  destroy();
  await trigger('opendesk.open');
  assert.doesNotMatch(controls.rows.text, /Editor/);
  assert.ok(!controls.reportPath.value);
});

const editor = {state: 'active', name: '合成画板.exe', title: 'PROHIBITED', pid: 987, path: 'SECRET', text: 'PRIVATE'};

test('explicit window session freezes scope, skips gaps, saves and reopens a readable local report', async () => {
  const app = launch({samples: [{state: 'outside', name: 'PROHIBITED'}, editor, editor, {state: 'idle'}, editor]});
  const {calls, controls, item, files} = app;
  await app.ready;
  assert.equal(app.scheduled(), false);
  assert.equal(controls.stopTracking.disabled, true);
  await app.restrict('987:54321');
  await Promise.all([app.click('startTracking'), app.click('startTracking')]);
  assert.equal(calls.commands.length, 1);
  assert.ok(item('pause').enabled && item('pause').visible);
  assert.match(item('pause').label, /停止并保存/);
  assert.match(item('status').label, /指定窗口/);
  assert.match(controls.trackingStatus.text, /等待指定窗口/);
  assert.ok(controls.startTracking.disabled && controls.onlyWindow.disabled && controls.windowTarget.disabled);
  await app.tick();
  await app.tick();
  await app.tick();
  assert.match(controls.trackingStatus.text, /空闲/);
  assert.equal(files.size, 0);
  app.destroy();
  await app.tick();
  await app.trigger('opendesk.open', 'second-instance');
  assert.ok(controls.onlyWindow.checked && controls.windowTarget.value === '987:54321');
  await app.trigger(item('pause').action);
  assert.equal(app.scheduled(), false);
  assert.ok(!item('pause').enabled && !item('pause').visible);
  assert.ok(!controls.startTracking.disabled && controls.stopTracking.disabled);
  const saved = controls.reportPath.value;
  assert.equal(path.win32.dirname(saved), reports);
  assert.match(controls.trackingStatus.text, /保存并重新读取/);
  assert.deepEqual(calls.reads, [prefs, saved]);
  assert.deepEqual(files.get(saved), {code: 0, data: {list: [
    {name: editor.name, createTime: '2026-12-03 09:00:02', durationSeconds: 2},
    {name: editor.name, createTime: '2026-12-03 09:00:08', durationSeconds: 0},
  ]}});
  assert.match(controls.rows.text, /09:00:02.*合成画板.exe.*2 s/);
  assert.doesNotMatch(JSON.stringify(controls), /PROHIBITED|SECRET|PRIVATE/);
  assert.equal(calls.samples.length, 5);
  assert.ok(calls.commands.every(program => program === path.join(root, 'bin', 'windows', 'timereview-sample.exe')));
  for (const {args, options} of calls.samples) {
    assert.deepEqual(args, ['--window', '987:54321']);
    assert.equal(options.emitOutput, false);
    assert.equal(options.envMode, 'replace');
    assert.ok(options.hideWindow && options.signal.aborted && options.timeout > 0);
  }
  await app.trigger('timereview.quit');
  const reopened = launch({files});
  await reopened.ready;
  assert.deepEqual(reopened.calls.reads, [prefs]);
  reopened.controls.reportPath.value = saved;
  await reopened.click('readReport');
  assert.equal(reopened.controls.rows.text, controls.rows.text);
  assert.deepEqual(reopened.calls.commands, []);
});

test('invalid or expired scope never falls back to the unscoped source', async () => {
  const app = launch({samples: [{state: 'stale'}]});
  await app.ready;
  for (const value of ['', '1', '1:0', '-1:4', '4294967296:4', '2:012', '1:2 --foreground']) {
    await app.restrict(value);
    await app.click('startTracking');
    assert.match(app.controls.trackingStatus.text, /PID:HWND/);
  }
  assert.deepEqual(app.calls.commands, []);
  await app.restrict('123:456');
  await app.click('startTracking');
  assert.match(app.controls.trackingStatus.text, /身份不符/);
  assert.deepEqual(app.calls.samples.map(s => s.args), [['--window', '123:456']]);
  assert.equal(app.files.size, 0);
  assert.equal(app.scheduled(), false);
});

test('a relative or UNC data root cannot start sampling or read preferences', async () => {
  for (const dataRoot of ['relative', '\\\\host\\share']) {
    const app = launch({dataRoot});
    await app.ready;
    await app.click('startTracking');
    assert.match(app.controls.trackingStatus.text, /本地磁盘/);
    assert.deepEqual(app.calls.reads, []);
    assert.deepEqual(app.calls.commands, []);
    assert.ok(!app.scheduled());
  }
});

test('normal tracking never bridges a sleep gap or app switch and quit saves once', async () => {
  const app = launch({samples: [editor, editor, {state: 'active', name: 'Calendar.exe'}]});
  await app.ready;
  await app.click('startTracking');
  await app.tick(60000);
  await app.tick();
  await app.choose('en');
  assert.match(app.item('pause').label, /Stop and save/);
  await Promise.all([app.trigger('app.quit-requested'), app.trigger('timereview.quit')]);
  assert.equal(app.calls.quits, 1);
  assert.equal(app.scheduled(), false);
  assert.ok(app.calls.samples.every(sample => sample.args.join() === '--foreground'));
  const [day] = [...app.files.values()].filter(value => value.data);
  assert.deepEqual(day.data.list.map(r => [r.name, r.durationSeconds]), [[editor.name, 0], [editor.name, 0], ['Calendar.exe', 0]]);
});

test('stop aborts in-flight observation and rejects its late result', async () => {
  let notify;
  const started = new Promise(resolve => { notify = resolve; });
  const app = launch({samples: [editor, signal => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve({state: 'active', name: 'Late.exe'}));
    notify();
  })]});
  await app.ready;
  await app.click('startTracking');
  const ticking = app.tick();
  await started;
  await Promise.all([ticking, app.click('stopTracking')]);
  assert.equal(app.scheduled(), false);
  assert.deepEqual([...app.files.values()][0].data.list.map(r => r.name), [editor.name]);
});

test('write failure retains unsaved activity through a quit request until retry or explicit discard', async () => {
  for (const discard of [true, false]) {
    const storage = {failWrite: true};
    const app = launch({storage, samples: [editor]});
    await app.ready;
    await app.click('startTracking');
    await app.trigger('app.quit-requested');
    assert.equal(app.scheduled(), false);
    assert.equal(app.calls.quits, 0);
    assert.match(app.controls.stopTracking.text, /重试/);
    assert.match(app.controls.discardTracking.text, /放弃/);
    await app.click('clearReport');
    assert.ok(app.controls.discardTracking.visible);
    assert.ok(app.controls.startTracking.disabled);
    storage.failWrite = false;
    await app.click(discard ? 'discardTracking' : 'stopTracking');
    assert.ok(!app.controls.discardTracking.visible);
    assert.equal(app.files.size, discard ? 0 : 1);
    assert.ok(!app.controls.startTracking.disabled);
    await app.trigger('timereview.quit');
    assert.equal(app.calls.quits, 1);
  }
});

test('missing helper, malformed name, no usable sample and readback error cannot report success', async () => {
  const storage = {failReadback: true};
  const app = launch({storage, samples: [null, {state: 'active', name: 'D:\\Secret\\bad.exe'}, {state: 'idle'}, editor]});
  await app.ready;
  for (let i = 0; i < 2; i++) {
    await app.click('startTracking');
    assert.match(app.controls.trackingStatus.text, /中断/);
    assert.equal(app.scheduled(), false);
  }
  await app.click('startTracking');
  await app.click('stopTracking');
  assert.match(app.controls.trackingStatus.text, /未生成文件/);
  assert.equal(app.files.size, 0);
  await app.click('startTracking');
  await app.click('stopTracking');
  assert.match(app.controls.trackingStatus.text, /未能核对/);
  assert.match(app.controls.summary.text, /无法读取/);
  assert.equal(app.files.size, 1);
  storage.failReadback = false;
  await app.click('readReport');
  assert.match(app.controls.rows.text, /合成画板/);
  assert.match(app.controls.trackingStatus.text, /已关闭/);
});

test('date boundary stops before observing the next day and does not overwrite an existing file', async () => {
  const start = '2026-12-03T23:59:59';
  const app = launch({start, samples: [editor]});
  await app.ready;
  await app.click('startTracking');
  await app.tick();
  assert.match(app.controls.trackingStatus.text, /日期已变更/);
  assert.equal(app.calls.commands.length, 1);
  assert.equal(app.scheduled(), false);
  assert.match(app.controls.rows.text, /23:59:59/);
  const second = launch({start, files: app.files, samples: [{state: 'active', name: 'Other.exe'}]});
  await second.ready;
  await second.click('startTracking');
  await second.click('stopTracking');
  assert.match(second.controls.trackingStatus.text, /未保存/);
  await second.click('stopTracking');
  assert.equal(second.files.size, 2);
  assert.match(second.controls.rows.text, /Other.exe/);
  assert.equal(second.files.get(app.controls.reportPath.value).data.list[0].name, editor.name);
});

test('Windows report sums complete durations, keeps zero seconds and omits partial totals on imported days', async () => {
  const list = [40, 34, 16, 12, 24, 18, 0].map((durationSeconds, i) => ({
    createTime: '2026-12-03 09:0' + i + ':00', name: 'Editor', durationSeconds,
  }));
  const files = new Map([[report, {code: 0, data: {list}}]]);
  const {ready, controls, click, trigger} = launch({files});
  await ready;
  controls.reportPath.value = report;
  await click('readReport');
  assert.match(controls.summary.text, /7 条记录.*合计 144 秒/);
  assert.match(controls.rows.text, /09:06:00.*Editor.*0 s$/);
  await trigger('timereview.language.en');
  assert.match(controls.summary.text, /144 s total/);
  for (const value of [undefined, -1, 1.25, '30', 86400]) {
    list[0].durationSeconds = value;
    await click('readReport');
    assert.match(controls.rows.text, /09:00:00    Editor\n/);
    assert.doesNotMatch(controls.summary.text, /total/);
  }
});
