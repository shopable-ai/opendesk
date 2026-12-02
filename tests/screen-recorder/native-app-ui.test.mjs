import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {setImmediate as flushActions} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const entry = new URL('../../apps/screen-recorder/native-app.js', import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const runEntry = new AsyncFunction('FloatingWindow', 'File', 'Execution', 'automation',
  'recorderRuntime', 'Dialog', 'page', 'console', 'setInterval', 'clearInterval', 'System', 'ui',
  readFileSync(entry, 'utf8') + '\n//# sourceURL=' + entry.href);

const primary = {id: 'display-1', index: 1, isPrimary: true};
const secondary = {id: 'display-2', index: 2, isPrimary: false};
const selectedRegion = {type: 'region', displayId: primary.id, displayIndex: primary.index, x: 20, y: 30, width: 640, height: 480};
const selectedWindow = {type: 'window', windowId: 101, windowOwnerPid: 222};
const outputRoot = '/movies/OpenDesk Screen Recorder';
const receipt = {output: outputRoot + '/recording-session.mp4', durationMs: 65_000, sizeBytes: 1000};

async function launch({permission = true, displays = [primary], confirm = () => false,
  regionAvailable = true, selectRegion = () => selectedRegion, selectWindow = () => selectedWindow,
  openPath, platform = 'darwin', keepControlsVisible = false, prompt = () => null, storedProfile, loadProfileError, saveProfile = () => {},
  trustedWindowApi} = {}) {
  const buttons = new Map();
  const labels = new Map();
  const actions = new Map();
  const intervals = new Map();
  const calls = {start: [], stop: 0, shutdown: 0, quit: 0, engine: [], regionSelections: 0, permissionChecks: 0, settings: [], confirm: [], prompt: [], profileSave: [], open: [], log: []};
  const state = {phase: 'idle', busy: false, blocked: false, elapsedMs: 0};
  const fixture = {displays, permission, state, calls};
  const startPending = Promise.withResolvers();
  const stopPending = Promise.withResolvers();
  let onAutoStop;
  let engine = 'openscreen';
  let published = null;
  const windows = [];
  let onAppAction;

  class FloatingWindow {
    constructor(options) {
      this.options = options;
      this.visible = false;
      windows.push(this);
    }
    addButton(id, label, icon, action) {
      buttons.set(id, {label, icon});
      actions.set(id, action);
    }
    addLabel(id, text) { labels.set(id, {text}); }
    addSeparator() {}
    on(event, handler) { if (event === 'close') this.closeHandler = handler; }
    onError() {}
    async updateButton(id, patch) { Object.assign(buttons.get(id), patch); }
    async updateLabel(id, patch) { Object.assign(labels.get(id), patch); }
    async show() { this.visible = true; return this.getState(); }
    async hide() { if (!keepControlsVisible) this.visible = false; return this.getState(); }
    async getState() { return {status: this.visible ? 'visible' : 'hidden', visible: this.visible, bounds: {height: 88}}; }
    dismiss() { this.visible = false; this.closeHandler(); }
  }

  const recorder = {
    displays: () => fixture.displays,
    status: () => ({...state}),
    result: () => published,
    outputRoot: () => outputRoot,
    capabilities: () => ({engine, regionAvailable: platform === 'darwin' && regionAvailable, windowAvailable: platform === 'darwin',
      recording: {supported: platform === 'darwin', targets: {region: engine === 'opendesk-native'}}}),
    async checkPermission() {
      calls.permissionChecks++;
      if (!fixture.permission) throw new Error('SCREEN_RECORDING_PERMISSION_REQUIRED');
    },
    setEngine(value) { calls.engine.push(value); engine = value; },
    async selectRegion() { calls.regionSelections++; return selectRegion(); },
    async selectWindow(signal) { return selectWindow(signal); },
    async start(options) {
      calls.start.push(options);
      published = null;
      Object.assign(state, {phase: 'starting', busy: true});
      try {
        await startPending.promise;
        state.phase = 'recording';
      } catch (error) {
        Object.assign(state, {phase: 'failed', busy: false});
        throw error;
      }
    },
    async shutdown() {
      calls.shutdown++;
      return state.busy ? this.stop() : published;
    },
    async stop() {
      calls.stop++;
      state.phase = 'stopping';
      try {
        published = await stopPending.promise;
        Object.assign(state, {phase: 'saved', busy: false, elapsedMs: published.durationMs});
        return published;
      } catch (error) {
        const blocked = error.captureEnded !== true;
        Object.assign(state, {phase: 'failed', busy: blocked, blocked});
        throw error;
      }
    },
  };
  const modules = new Map([
    ['native-core.js', ''],
    ['openscreen-runtime.js', ''],
    ['native-runtime.js', 'module.exports = recorderRuntime;'],
  ]);
  const scriptDir = fileURLToPath(new URL('.', entry));
  await runEntry(FloatingWindow, {
    join,
    read(path) {
      const name = path.slice(scriptDir.length);
      assert.ok(path.startsWith(scriptDir) && modules.has(name), 'unexpected module read: ' + path);
      return modules.get(name);
    },
  }, {scriptDir}, {
    app: {
      getCapabilities: () => ({enabled: true, available: true, guardQuit: true, closeBehavior: 'quit'}),
      onAction(handler) { onAppAction = handler; },
      async quit() { calls.quit++; },
    },
  }, {
    createRecordingProfileStore() {
      const defaults = () => ({version: 1, showCursor: true, autoStopSeconds: 0});
      return {
        available: platform === 'darwin', defaults,
        async load() { if (loadProfileError) throw loadProfileError; return storedProfile || defaults(); },
        async save(value) { calls.profileSave.push(value); await saveProfile(value); }
      };
    },
    createNativeRecorder: (_visible, options) => { onAutoStop = options.onAutoStop; return recorder; },
    async openLocalRecordingPath(path) { calls.open.push(path); await openPath?.(path); },
  }, {
    async confirm(options) { calls.confirm.push(options); return confirm(); },
    async prompt(options) { calls.prompt.push(options); return prompt(options); },
    async alert(options) { calls.confirm.push(options); },
  }, {
    async requestPermissions(options) { calls.settings.push(options); },
  }, {
    log(message) { calls.log.push(message); },
  }, callback => {
    const id = Symbol('interval');
    intervals.set(id, callback);
    return id;
  }, id => intervals.delete(id), {getPlatformInfo: () => ({os: platform})}, trustedWindowApi);

  const dispatch = id => actions.get(id)();
  return Object.assign(fixture, {
    windows,
    onAutoStop: event => onAutoStop(event),
    openFromShell: () => onAppAction({id: 'opendesk.open', source: 'tray-menu'}),
    closeFromOS: () => onAppAction({id: 'app.quit-requested', source: 'window-close'}),
    button: id => buttons.get(id),
    label: id => labels.get(id),
    // Dispatch bypasses native disabled handling to model a callback already queued by the host.
    dispatch,
    click(id) {
      assert.equal(buttons.get(id).disabled, false, id + ' should be enabled');
      return dispatch(id);
    },
    async tick() {
      assert.equal(intervals.size, 1);
      await intervals.values().next().value();
    },
    startPending,
    stopPending,
  });
}

test('trusted macOS console keeps the App Mode main window through real recorder state transitions', async () => {
  const mainBounds = {x: 200, y: 400, width: 860, height: 274};
  let bounds = mainBounds;
  let visible = false;
  const messages = [];
  const floating = [];
  let dispatch;
  const app = await launch({storedProfile: {version: 2, countdown: 0}, trustedWindowApi: {
    async createTrustedWindow(spec) {
      assert.equal(spec.id, 'screenRecorder');
      const bytes = readFileSync(new URL(spec.content.file, entry));
      assert.equal(spec.content.sha256, createHash('sha256').update(bytes).digest('hex'));
      const state = () => ({nativeWindowId: 75, visible, bounds});
      return {
        async show() { visible = true; return state(); },
        async getState() { return state(); },
        on(event, handler) { if (event === 'message') dispatch = handler; },
        async postMessage(message) { messages.push(message); },
        async setBounds(next) { bounds = next; },
        async setAlwaysOnTop(enabled) { floating.push(enabled); },
      };
    },
  }});
  const press = () => dispatch({value: {type: 'action', action: 'start'}});
  assert.equal(messages.at(-1).live, null);
  const starting = press();
  await flushActions();
  assert.deepEqual(bounds, {x: 429.5, y: 588, width: 401, height: 86});
  assert.equal(visible, true);
  assert.equal(messages.at(-1).live.canStop, false);
  app.startPending.resolve();
  await starting;
  assert.equal(messages.at(-1).live.phase, 'recording');
  assert.equal(messages.at(-1).live.canStop, true);
  const stopping = press();
  await flushActions();
  assert.equal(messages.at(-1).live.phase, 'stopping');
  assert.equal(messages.at(-1).live.canStop, false);
  app.stopPending.resolve(receipt);
  await stopping;
  assert.deepEqual(bounds, mainBounds);
  assert.deepEqual(floating, [true, false]);
  assert.equal(messages.at(-1).live, null);
  assert.equal(messages.at(-1).result, receipt.output);
});

async function beginRecording(ui) {
  const start = ui.click('record');
  ui.startPending.resolve();
  await start;
}

async function saveRecording(ui) {
  await beginRecording(ui);
  const stop = ui.click('record');
  ui.stopPending.resolve(receipt);
  await stop;
}

function assertActionsDisabled(ui, ids) {
  for (const id of ids) assert.equal(ui.button(id).disabled, true, id + ' should be disabled');
}

test('renders starting before the recorder acknowledges start', async () => {
  const ui = await launch();
  const start = ui.click('record');
  await flushActions();
  assert.equal(ui.label('status').text, '正在启动录制…');
  assert.equal(ui.button('record').busy, true);
  ui.startPending.resolve();
  await start;
});

test('shows elapsed time and an enabled stop action while recording', async () => {
  const ui = await launch();
  await beginRecording(ui);
  ui.state.elapsedMs = 3_725_900;
  await ui.tick();
  assert.equal(ui.label('status').text, '● 录制中 · 01:02:05');
  const {label, icon, active, disabled, busy} = ui.button('record');
  assert.deepEqual({label, icon, active, disabled, busy}, {
    label: '停止并保存录屏', icon: {text: '停止'}, active: true, disabled: false, busy: false,
  });
});

test('renders saving before the recorder publishes a result', async () => {
  const ui = await launch();
  await beginRecording(ui);
  const stop = ui.click('record');
  await flushActions();
  assert.equal(ui.label('status').text, '正在保存…');
  assert.equal(ui.button('record').busy, true);
  ui.stopPending.resolve(receipt);
  await stop;
});

test('disables competing toolbar actions during start, recording and save', async () => {
  const ui = await launch({displays: [primary, secondary]});
  const competing = ['tools', 'display', 'region', 'engine', 'cursor', 'settings', 'video', 'folder', 'advanced'];
  const start = ui.click('record');
  await flushActions();
  assertActionsDisabled(ui, ['record', ...competing]);
  ui.startPending.resolve();
  await start;
  assertActionsDisabled(ui, competing);
  const stop = ui.click('record');
  await flushActions();
  assertActionsDisabled(ui, ['record', ...competing]);
  ui.stopPending.resolve(receipt);
  await stop;
});

test('hides the standby console through capture and saving, then restores it', async () => {
  const ui = await launch();
  const [transport, controls] = ui.windows;
  assert.ok(transport.visible && controls.visible);
  assert.equal(controls.options.position.margin, transport.options.position.margin + 88 + 12);
  const start = ui.click('record');
  await flushActions();
  assert.equal(ui.calls.start.length, 1);
  assert.ok(transport.visible && !controls.visible);
  ui.startPending.resolve();
  await start;
  const stop = ui.click('record');
  await flushActions();
  assert.ok(transport.visible && !controls.visible);
  ui.stopPending.resolve(receipt);
  await stop;
  assert.ok(transport.visible && controls.visible);
});

test('does not start capture when the host leaves the standby console visible', async () => {
  const ui = await launch({keepControlsVisible: true});
  ui.startPending.resolve();
  await ui.click('record');
  assert.equal(ui.calls.start.length, 0);
  assert.ok(ui.windows[1].visible);
  assert.equal(ui.label('status').text, '未能开始录制，请重试');
});

test('collapses the standby console and reopens after dismissal', async () => {
  const ui = await launch();
  const [transport, controls] = ui.windows;
  await ui.click('tools');
  assert.ok(transport.visible && !controls.visible);
  await ui.click('tools');
  assert.ok(controls.visible);
  controls.dismiss();
  await flushActions();
  assert.equal(ui.button('tools').label, '展开录屏控制台');
  await ui.click('tools');
  assert.ok(ui.windows[2].visible);
  assert.equal(ui.label('source').text, '屏幕 1 · MP4');
});

test('reopens the same standby console from the App Shell only when idle', async () => {
  const ui = await launch();
  const [transport, controls] = ui.windows;
  await ui.click('tools');
  await ui.openFromShell();
  assert.deepEqual(ui.windows, [transport, controls]);
  assert.ok(transport.visible && controls.visible);
  await ui.click('tools');
  await beginRecording(ui);
  await ui.openFromShell();
  assert.ok(transport.visible && !controls.visible);
  const stop = ui.click('record');
  ui.stopPending.resolve(receipt);
  await stop;
  assert.ok(!controls.visible);
  assert.equal(ui.calls.start.length, 1);
});

test('Windows keeps native controls usable with capture unavailable', async () => {
  const ui = await launch({platform: 'windows'});
  assert.ok(ui.windows.every(window => window.visible && !window.options.keyboardNavigation));
  assert.equal(ui.label('status').text, '录制不可用 · 检查引擎');
  assertActionsDisabled(ui, ['record', 'region', 'engine', 'cursor', 'settings']);
  assert.equal(ui.calls.permissionChecks, 0);
});

test('runs only one start for repeated record callbacks while start is pending', async () => {
  const ui = await launch();
  const start = ui.click('record');
  ui.dispatch('record');
  await flushActions();
  ui.dispatch('record');
  ui.startPending.resolve();
  await start;
  assert.equal(ui.calls.start.length, 1);
  assert.equal(ui.calls.stop, 0);
});

test('runs only one stop for repeated record callbacks while save is pending', async () => {
  const ui = await launch();
  await beginRecording(ui);
  const stop = ui.click('record');
  ui.dispatch('record');
  await flushActions();
  ui.dispatch('record');
  ui.stopPending.resolve(receipt);
  await stop;
  assert.equal(ui.calls.stop, 1);
  assert.equal(ui.calls.start.length, 1);
});

test('keeps recording disabled when permission is denied at launch', async () => {
  const ui = await launch({permission: false});
  assert.equal(ui.label('status').text, '请开启屏幕录制权限');
  assertActionsDisabled(ui, ['record', 'region']);
  await ui.dispatch('record');
  assert.equal(ui.calls.start.length, 0);
  assert.equal(ui.calls.permissionChecks, 1);
  assert.deepEqual(ui.calls.settings, []);
});

test('opens settings while permission stays denied and enables recording after a later recheck', async () => {
  const ui = await launch({permission: false});
  await ui.click('settings');
  assert.deepEqual(ui.calls.settings, [{capabilities: ['screenCapture'], openSettings: true, forceOpenSettings: true}]);
  assert.equal(ui.calls.permissionChecks, 3);
  assertActionsDisabled(ui, ['record']);
  ui.permission = true;
  await ui.click('settings');
  assert.equal(ui.calls.permissionChecks, 4);
  assert.equal(ui.calls.settings.length, 1);
  assert.equal(ui.label('status').text, '准备就绪');
  assert.equal(ui.button('record').disabled, false);
});

test('keeps full-screen MP4 when the experimental MOV prompt is declined', async () => {
  const ui = await launch();
  await ui.click('engine');
  assert.equal(ui.calls.confirm.length, 1);
  assert.equal(ui.calls.confirm[0].defaultAction, 'cancel');
  assert.deepEqual(ui.calls.engine, []);
  assert.equal(ui.label('source').text, '屏幕 1 · MP4');
  assert.equal(ui.button('region').disabled, false);
});

test('switches to experimental MOV only after consent resolves', async () => {
  const consent = Promise.withResolvers();
  const ui = await launch({confirm: () => consent.promise});
  const change = ui.click('engine');
  await flushActions();
  assert.equal(ui.calls.confirm.length, 1);
  assert.deepEqual(ui.calls.engine, []);
  consent.resolve(true);
  await change;
  assert.deepEqual(ui.calls.engine, ['opendesk-native']);
  assert.equal(ui.label('source').text, '屏幕 1 · MOV');
  assert.equal(ui.label('status').text, '系统录制 · 试用');
  assert.equal(ui.button('region').disabled, false);
});

test('offers region from MP4 and commits MOV only after the region is selected', async () => {
  const selection = Promise.withResolvers();
  const ui = await launch({confirm: () => true, selectRegion: () => selection.promise});
  const choosing = ui.click('region');
  await flushActions();
  assert.equal(ui.calls.confirm[0].confirmText, '继续选区');
  assert.equal(ui.calls.regionSelections, 1);
  assert.deepEqual(ui.calls.engine, []);
  assert.equal(ui.label('source').text, '屏幕 1 · MP4');
  selection.resolve(selectedRegion);
  await choosing;
  assert.deepEqual(ui.calls.engine, ['opendesk-native']);
  assert.equal(ui.label('source').text, '选区 · 屏幕 1 · MOV');
  assert.equal(ui.calls.start.length, 0);
  await beginRecording(ui);
  assert.deepEqual(ui.calls.start[0].target, selectedRegion);
});

test('keeps the previous source when the region confirmation or selector is canceled', async () => {
  let consent = false;
  const ui = await launch({displays: [primary, secondary], confirm: () => consent,
    selectRegion: () => { throw new Error('CANCELED'); }});
  await ui.click('display');
  await ui.click('region');
  assert.equal(ui.calls.regionSelections, 0);
  consent = true;
  await ui.click('region');
  assert.equal(ui.calls.regionSelections, 1);
  assert.deepEqual(ui.calls.engine, []);
  assert.deepEqual(ui.label('status'), {text: '选区已取消', tone: 'secondary'});
  assert.equal(ui.label('source').text, '屏幕 2 · MP4');
  assert.equal(ui.button('record').disabled, false);
});

test('disables the region action when the host lacks region recording support', async () => {
  const ui = await launch({regionAvailable: false});
  assertActionsDisabled(ui, ['region']);
  assert.equal(ui.button('record').disabled, false);
});

test('requires explicit reselection when the selected display is removed', async () => {
  const ui = await launch({displays: [primary, secondary]});
  ui.displays = [secondary];
  await ui.tick();
  assert.equal(ui.label('status').text, '来源已变化，请重选');
  assert.equal(ui.label('source').text, '未选来源 · MP4');
  assertActionsDisabled(ui, ['record']);
  await ui.dispatch('record');
  assert.equal(ui.calls.start.length, 0);
  await ui.click('display');
  assert.equal(ui.label('source').text, '屏幕 2 · MP4');
  await beginRecording(ui);
  assert.deepEqual(ui.calls.start, [{confirmed: true, target: {
    type: 'display', displayId: secondary.id, displayIndex: secondary.index,
  }, showCursor: true}]);
});

test('clears a source that disappears before capture starts', async () => {
  const ui = await launch({displays: [primary, secondary]});
  ui.displays = [secondary];
  const start = ui.click('record');
  ui.startPending.reject(new Error('TARGET_UNAVAILABLE'));
  await start;
  assert.equal(ui.label('status').text, '来源已变化，请重选');
  assert.equal(ui.label('source').text, '未选来源 · MP4');
  assertActionsDisabled(ui, ['record']);
  assert.equal(ui.button('display').disabled, false);
});

test('canceling a window pick retains the prior region and MOV engine', async () => {
  const ui = await launch({confirm: () => true, selectWindow: () => { throw new Error('CANCELED'); }});
  await ui.click('region');
  await ui.click('window');
  assert.deepEqual(ui.calls.engine, ['opendesk-native']);
  assert.equal(ui.label('source').text, '选区 · 屏幕 1 · MOV');
  assert.equal(ui.label('status').text, '选窗已取消');
});

test('a picked window selects MP4 and a closed window requires explicit reselection', async () => {
  const ui = await launch({confirm: () => true});
  await ui.click('region');
  await ui.click('window');
  assert.deepEqual(ui.calls.engine, ['opendesk-native', 'openscreen']);
  await ui.tick();
  assert.equal(ui.label('source').text, '窗口 · MP4');
  const start = ui.click('record');
  ui.startPending.reject(new Error('TARGET_UNAVAILABLE'));
  await start;
  assert.deepEqual(ui.calls.start, [{confirmed: true, target: selectedWindow, showCursor: true}]);
  assert.equal(ui.label('status').text, '来源已变化，请重选');
  assertActionsDisabled(ui, ['record', 'video', 'folder']);
  assert.equal(ui.button('window').disabled, false);
});

test('offers retry and keeps output actions disabled after a recoverable save failure', async () => {
  const ui = await launch();
  await beginRecording(ui);
  const stop = ui.click('record');
  ui.stopPending.reject(Object.assign(new Error('OUTPUT_NOT_CONFIRMED'), {captureEnded: true}));
  await stop;
  assert.deepEqual(ui.label('status'), {text: '保存失败，请检查磁盘', tone: 'error'});
  assertActionsDisabled(ui, ['video', 'folder']);
  assert.equal(ui.button('record').disabled, false);
  assert.equal(ui.calls.log.some(message => message.startsWith('SCREEN_RECORDER_RESULT=')), false);
});

test('locks the record action when stopping leaves capture state uncertain', async () => {
  const ui = await launch();
  await beginRecording(ui);
  const stop = ui.click('record');
  ui.stopPending.reject(new Error('STOP_TIMEOUT'));
  await stop;
  assert.deepEqual(ui.label('status'), {text: '录制状态不明，请退出', tone: 'error'});
  assertActionsDisabled(ui, ['record', 'video', 'folder']);
});

test('shows the published duration and enables output actions after saving', async () => {
  const ui = await launch();
  await saveRecording(ui);
  assert.deepEqual(ui.label('status'), {text: '已保存 · 01:05', tone: 'success'});
  assert.equal(ui.button('video').disabled, false);
  assert.equal(ui.button('folder').disabled, false);
});

for (const [action, path] of [['video', receipt.output], ['folder', outputRoot]]) {
  test('opens the correct published ' + action + ' path', async () => {
    const ui = await launch();
    await saveRecording(ui);
    await ui.click(action);
    assert.deepEqual(ui.calls.open, [path]);
  });
}

test('reports when the published video can no longer be opened', async () => {
  const ui = await launch({openPath: () => { throw new Error('OUTPUT_NOT_FOUND'); }});
  await saveRecording(ui);
  await ui.click('video');
  assert.deepEqual(ui.label('status'), {text: '视频打不开，查目录', tone: 'error'});
});


test('native main window close waits for recording finalization before quitting once', async () => {
  const ui = await launch();
  await beginRecording(ui);
  const closing = ui.closeFromOS();
  await flushActions();
  assert.equal(ui.calls.shutdown, 1);
  assert.equal(ui.calls.stop, 1);
  assert.equal(ui.calls.quit, 0, 'host and helper must survive until receipt');
  await ui.closeFromOS();
  ui.stopPending.resolve(receipt);
  await closing;
  assert.equal(ui.calls.quit, 1);
  assert.equal(ui.calls.log.filter(v => v.startsWith('SCREEN_RECORDER_RESULT=')).length, 1);
});

test('native main close while idle exits without starting a recording', async () => {
  const ui = await launch();
  await ui.closeFromOS();
  assert.equal(ui.calls.start.length, 0);
  assert.equal(ui.calls.stop, 0);
  assert.equal(ui.calls.quit, 1);
});

test('closing the standby console is not an application quit', async () => {
  const ui = await launch();
  ui.windows[1].dismiss();
  await flushActions();
  assert.equal(ui.calls.shutdown, 0);
  assert.equal(ui.calls.quit, 0);
  assert.ok(ui.windows[0].visible);
});

test('failed finalization warns and does not announce a saved file on native close', async () => {
  const ui = await launch();
  await beginRecording(ui);
  const closing = ui.closeFromOS();
  await flushActions();
  ui.stopPending.reject(new Error('FINALIZATION_FAILED'));
  await closing;
  assert.equal(ui.calls.quit, 1);
  assert.match(ui.calls.confirm.at(-1).title, /未能确认保存/);
  assert.ok(ui.calls.log.some(v => v.includes('SCREEN_RECORDER_QUIT_FINALIZE_FAILED')));
  assert.ok(!ui.calls.log.some(v => v.startsWith('SCREEN_RECORDER_RESULT=')));
});

test('native auto-stop dialog applies valid settings; cancel and invalid input leave the setting unchanged', async () => {
  const entries = ['10', null, '1.5', '86401'];
  const ui = await launch({prompt: () => entries.shift()});
  assert.equal(ui.button('autoStop').label, '自动停止：关闭');
  await ui.click('autoStop');
  assert.equal(ui.button('autoStop').label, '自动停止：10 秒');
  for (let i = 0; i < 3; i++) {
    await ui.click('autoStop');
    assert.equal(ui.button('autoStop').label, '自动停止：10 秒');
  }
  assert.deepEqual(ui.calls.prompt.map(v => v.defaultValue), ['0', '10', '10', '10']);
  assert.equal(ui.label('status').text, '请输入 0–86400 的整数秒');
  await beginRecording(ui);
  assert.equal(ui.calls.start[0].autoStopSeconds, 10);
  assertActionsDisabled(ui, ['autoStop']);
  await ui.dispatch('autoStop');
  assert.equal(ui.calls.prompt.length, 4);
});

test('native auto-stop setting can be disabled and completion publishes once with shared output handling', async () => {
  const entries = ['10', '0'];
  const ui = await launch({prompt: () => entries.shift()});
  await ui.click('autoStop');
  await ui.click('autoStop');
  assert.equal(ui.button('autoStop').label, '自动停止：关闭');
  await saveRecording(ui);
  assert.equal(ui.calls.start[0].autoStopSeconds, undefined);
  ui.onAutoStop({result: receipt, error: null});
  await flushActions();
  assert.equal(ui.calls.log.filter(v => v.startsWith('SCREEN_RECORDER_RESULT=')).length, 1);
});

test('restores persisted cursor and timer, then starts with the resulting settings', async () => {
  const ui = await launch({storedProfile:{version:1,showCursor:false,autoStopSeconds:30}});
  assert.equal(ui.button('cursor').icon.text, '无指针');
  assert.equal(ui.button('autoStop').label, '自动停止：30 秒');
  await ui.click('cursor');
  assert.deepEqual(ui.calls.profileSave, [{version:1,showCursor:true,autoStopSeconds:30}]);
  await beginRecording(ui);
  assert.equal(ui.calls.start[0].showCursor, true);
  assert.equal(ui.calls.start[0].autoStopSeconds, 30);
});

test('failed profile writes keep the prior settings; malformed file falls back to defaults', async () => {
  const ui = await launch({
    loadProfileError: new Error('BAD_JSON'),
    saveProfile: () => { throw new Error('DISK_UNAVAILABLE'); },
    prompt: () => '30',
  });
  assert.equal(ui.label('status').text, '无法读取录屏设置，已使用默认值');
  await ui.click('cursor');
  assert.equal(ui.button('cursor').icon.text, '指针');
  await ui.click('autoStop');
  assert.equal(ui.button('autoStop').label, '自动停止：关闭');
  await beginRecording(ui);
  assert.equal(ui.calls.start[0].showCursor, true);
  assert.equal(ui.calls.start[0].autoStopSeconds, undefined);
});

test('shortcut help describes actual focused capabilities and cannot launch capture', async () => {
  for (const platform of ['darwin', 'win32']) {
    const ui = await launch({platform});
    await ui.click('shortcuts');
    const dialog = ui.calls.confirm.at(-1);
    assert.equal(dialog.title, '快捷键帮助');
    assert.ok(dialog.message.includes(platform === 'darwin' ? 'Tab / Shift+Tab' : '没有录屏工具栏键盘导航'));
    assert.match(dialog.message, /没有全局或可自定义快捷键/);
    assert.equal(ui.calls.start.length, 0);
  }
});

test('quit waits for an in-flight preference write without beginning a recording', async () => {
  const saved = Promise.withResolvers();
  const ui = await launch({saveProfile: () => saved.promise});
  const action = ui.click('cursor');
  await flushActions();
  const quit = ui.closeFromOS();
  assert.equal(ui.calls.quit, 0);
  saved.resolve();
  await Promise.all([action, quit]);
  assert.equal(ui.calls.quit, 1);
  assert.equal(ui.calls.start.length, 0);
});
