import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {setImmediate as flushActions} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const entry = new URL('../../apps/screen-recorder/native-app.js', import.meta.url);
const consoleHtml = readFileSync(new URL('native-console.html', entry), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const runEntry = new AsyncFunction('FloatingWindow', 'File', 'Execution', 'automation',
  'recorderRuntime', 'Dialog', 'page', 'console', 'setInterval', 'clearInterval', 'System', 'ui', 'Date', 'performance', 'Command', 'globalShortcut',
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
  trustedWindowApi, drawing = false, scheduleDisk = {job: null}, scheduleSave = async () => {},
  windowsForCapture = () => [{...selectedWindow, label: 'Fixture A'}], configuredOutputRoot = outputRoot,
  spotlight = false, videoOptions = false, globalShortcut} = {}) {
  const buttons = new Map();
  const labels = new Map();
  const actions = new Map();
  const intervals = new Map();
  const menu = new Map();
  const calls = {start: [], stop: 0, shutdown: 0, quit: 0, engine: [], regionSelections: 0, permissionChecks: 0, settings: [], confirm: [], prompt: [], profileSave: [], open: [], log: []};
  const state = {phase: 'idle', busy: false, blocked: false, elapsedMs: 0};
  const fixture = {displays, permission, state, calls, now: 100_000};
  const startPending = Promise.withResolvers();
  const stopPending = Promise.withResolvers();
  let onAutoStop;
  let engine = 'openscreen';
  let folder = '';
  let published = null;
  let retained = null;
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
    recovery: () => retained,
    outputRoot: () => configuredOutputRoot,
    windows: windowsForCapture,
    capabilities: () => ({engine, regionAvailable: platform === 'darwin' && regionAvailable, windowAvailable: platform === 'darwin',
      recording: {drawing, supported: platform === 'darwin', spotlight, videoOptions,
        targets: {display: true, window: engine === 'openscreen', region: true}}}),
    async checkPermission() {
      calls.permissionChecks++;
      if (!fixture.permission) throw new Error('SCREEN_RECORDING_PERMISSION_REQUIRED');
    },
    setEngine(value) { calls.engine.push(value); engine = value; },
    setOutputFolder(value) { folder = value; },
    async selectRegion() { calls.regionSelections++; return selectRegion(); },
    async selectWindow(signal, prepare) {
      await prepare?.();
      const {label = '', title, ...target} = await selectWindow(signal);
      return {target, label, title};
    },
    async start(options) {
      calls.start.push(options);
      calls.lastStartFolder = folder;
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
        if (!blocked && error.recovery) retained = error.recovery;
        Object.assign(state, {phase: 'failed', busy: blocked, blocked});
        throw error;
      }
    },
  };
  const modules = new Map([
    ['native-core.js', readFileSync(new URL('native-core.js', entry), 'utf8')],
    ['openscreen-runtime.js', ''],
    ['native-runtime.js', 'module.exports = recorderRuntime;'],
    ['native-preferences-ui.js', readFileSync(new URL('native-preferences-ui.js', entry), 'utf8')],
    ['native-drawing.js', readFileSync(new URL('native-drawing.js', entry), 'utf8')],
    ['recording-schedule.js', readFileSync(new URL('recording-schedule.js', entry), 'utf8')],
    ['recording-watermark.js', readFileSync(new URL('recording-watermark.js', entry), 'utf8')],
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
      async updateMenuItem(id, patch) { menu.set(id, {...menu.get(id), ...patch}); },
      async quit() { calls.quit++; },
    },
  }, {
    ...(storedProfile?.format ? {PROFILE_OPTIONS: {}} : {}),
    createRecordingWatermarkStore() {
      return {available: true, async load(defaults) { return {...defaults}; }};
    },
    createRecordingScheduleStore() {
      return {available: platform === 'darwin', load: async () => structuredClone(scheduleDisk.job),
        async save(job) {
          await scheduleSave(job);
          scheduleDisk.job = structuredClone(job);
        }};
    },
    createRecordingProfileStore() {
      const defaults = () => ({version: 1, showCursor: true, autoStopSeconds: 0});
      return {
        available: platform === 'darwin', defaults,
        async load() { if (loadProfileError) throw loadProfileError; return storedProfile || defaults(); },
        async save(value) { calls.profileSave.push(value); await saveProfile(value); }
      };
    },
    createNativeRecorder: (_visible, options) => { onAutoStop = options.onAutoStop; return recorder; },
    async openLocalRecordingPath(path, options) {
      calls.open.push(options ? {path, ...options} : path);
      await openPath?.(path, options);
    },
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
  }, id => intervals.delete(id), {getPlatformInfo: () => ({os: platform})}, trustedWindowApi, class extends Date { static now() { return fixture.now; } },
  {now: () => fixture.now}, {getCapabilities: () => ({enabled: false, supported: false})}, globalShortcut);

  const dispatch = id => actions.get(id)();
  return Object.assign(fixture, {
    windows,
    menu,
    onAutoStop: event => onAutoStop(event),
    finishAutomatically(result, error) {
      published = result;
      Object.assign(state, {phase: result ? 'saved' : 'failed', busy: false, elapsedMs: result?.durationMs ?? 0});
      onAutoStop({result, error});
    },
    openFromShell: () => onAppAction({id: 'opendesk.open', source: 'tray-menu'}),
    stopFromShell: () => onAppAction({id: 'recorder.stop', source: 'tray-menu'}),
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

test('console height measures the main element and ignores the trusted settings page', () => {
  const definition = consoleHtml.match(/^function updateHeight\(\) \{[\s\S]*?^\}/m)[0];
  const measure = new Function('$', 'send', definition + '\nupdateHeight();');
  const calls = [];
  const element = id => id === 'live' ? {hidden: true} : {getBoundingClientRect: () => ({height: 297})};
  measure(element, (...args) => calls.push(args));
  assert.deepEqual(calls, [['height', 297]]);
  assert.doesNotMatch(consoleHtml, /<dialog[^>]+id="sound-dialog"/);
});

test('schedule form sends an existing ID only when editing a saved task', () => {
  const handler = consoleHtml.match(/^\$\('schedule-editor'\)\.onsubmit = event => \{[\s\S]*?^\};/m)[0];
  const fields = {
    'schedule-editor': {},
    'schedule-input-name': {value: 'Fixture'},
    'schedule-start': {value: '2026-12-03T14:30'},
    'schedule-minutes': {valueAsNumber: 1},
    'schedule-repeat': {value: 'once'},
    'schedule-enabled': {checked: true},
    'schedule-consent': {checked: true},
  };
  const install = new Function('$', 'scheduleEditId', 'requestScheduleEdit', handler);
  for (const id of [undefined, 4]) {
    let input;
    install(key => fields[key], id, value => { input = value; });
    fields['schedule-editor'].onsubmit({preventDefault() {}});
    assert.deepEqual(input, JSON.parse(JSON.stringify(input)));
    assert.equal(Object.hasOwn(input, 'id'), id !== undefined);
    assert.equal(input.id, id);
    assert.equal(input.confirmed, true);
  }
});

test('a long window title keeps the source mode and format separate from the name', () => {
  const definition = consoleHtml.match(/^function renderSourceSummary\([^\n]+\{[\s\S]*?^\}/m)[0];
  const attributes = new Map();
  const source = {
    toggleAttribute: (name, on) => on ? attributes.set(name, '') : attributes.delete(name),
    setAttribute: (name, value) => attributes.set(name, value),
  };
  const summary = {}, name = {};
  const elements = {source, 'source-summary': summary, 'source-window-name': name};
  const render = new Function('$', definition + '\nreturn renderSourceSummary;')(key => elements[key]);

  const title = '很长的测试窗口标题'.repeat(10) + ' A';
  const label = '应用 — ' + title;
  render({sourceMode: '窗口', sourceDescription: label, sourceFormat: 'MP4', sourceWindowTitle: title});
  assert.ok(attributes.has('data-window'));
  assert.equal(summary.textContent, '窗口 · MP4');
  assert.equal(name.hidden, false);
  assert.equal(name.textContent, title);
  assert.equal(source.title, '窗口 · ' + label + ' · MP4');
  assert.equal(attributes.get('aria-label'), '录制来源 ' + source.title);

  render({sourceMode: '窗口', sourceDescription: label, sourceFormat: 'MP4'});
  assert.equal(name.textContent, label);

  render({sourceMode: '全屏', sourceDescription: '屏幕 1', sourceFormat: 'MOV'});
  assert.ok(!attributes.has('data-window'));
  assert.equal(summary.textContent, '全屏 · 屏幕 1 · MOV');
  assert.equal(name.hidden, true);
  assert.equal(name.textContent, '');
});

test('transport shows countdown seconds while the capture is starting', () => {
  const definition = consoleHtml.match(/^function renderLive\(live\) \{[\s\S]*?^\}/m)[0];
  const elements = {
    live: {hidden: false, dataset: {}}, console: {}, 'live-state': {}, 'live-clock': {},
    'live-remaining': {}, 'live-shot': {}, 'live-pause': {dataset: {icon: 'pause'}, setAttribute() {}},
    'close-transport': {},
    'live-stop': {setAttribute() {}, querySelector: () => ({})},
  };
  const render = new Function('$', 'closeMenu', 'dialogs',
    'let stopFocusPending = false;\n' + definition + '\nreturn renderLive;')(
    key => elements[key], () => {}, []);

  render({counting: true, phase: 'starting', time: '5 秒', canStop: true});
  assert.equal(elements.live.dataset.phase, 'countdown');
  assert.equal(elements['live-clock'].textContent, '5 秒');
  assert.equal(elements['live-clock'].hidden, false);

  render({counting: false, phase: 'starting', text: '正在启动'});
  assert.equal(elements['live-clock'].hidden, true);
  render({counting: false, phase: 'recording', time: '00:01'});
  assert.equal(elements['live-clock'].textContent, '00:01');
  assert.equal(elements['live-clock'].hidden, false);
});

test('transport Tab reaches stop in both directions and skips disabled controls', () => {
  const definition = consoleHtml.match(/^function moveWindowFocus\(event\) \{[\s\S]*?^\}/m)[0];
  const document = {activeElement: null};
  const buttons = Array.from({length: 3}, () => ({disabled: false, tabIndex: 0,
    matches() { return this.disabled; }, getClientRects: () => [1], focus() { document.activeElement = this; }}));
  const [screenshot, pause, stop] = buttons;
  const live = {hidden: false, querySelectorAll: () => buttons};
  const console = {querySelectorAll: () => []};
  const move = new Function('$', 'document', 'menuOpen', 'dialogs', definition + '\nreturn moveWindowFocus;')(
    id => id === 'live' ? live : console, document, false, []);
  const tab = (modifiers = {}) => {
    const event = {...modifiers, preventDefault() { this.handled = true; }};
    move(event);
    return Boolean(event.handled);
  };

  assert.equal(tab({shiftKey: true}), true);
  assert.equal(document.activeElement, stop);
  assert.equal(tab(), true);
  assert.equal(document.activeElement, screenshot);
  pause.disabled = true;
  assert.equal(tab(), true);
  assert.equal(document.activeElement, stop);
  assert.equal(tab({shiftKey: true}), true);
  assert.equal(document.activeElement, screenshot);
  assert.equal(tab({altKey: true}), false);
  live.hidden = true;
  assert.equal(tab(), false);
  live.hidden = false;
  buttons.forEach(button => { button.disabled = true; });
  assert.equal(tab(), false);
});

test('trusted sound menu keeps disabled rows visible and only dispatches available choices', async () => {
  const definition = consoleHtml.match(/^async function openSoundMenu\(\) \{[\s\S]*?^\}/m)[0];
  const open = new Function('surface', 'const {audio, state, document, bridge, send} = surface; '
    + 'let lastFocus, menuOpen = false; ' + definition + '\nreturn openSoundMenu();');
  const attributes = new Map();
  const audio = {setAttribute: (key, value) => attributes.set(key, value), focus() { document.activeElement = this; }};
  const document = {hasFocus: () => true};
  const actions = [];
  let rows, selected = 'mixed';
  const bridge = {async showMenu(items) {
    assert.equal(attributes.get('aria-expanded'), 'true');
    rows = items;
    return selected;
  }};
  const surface = {audio, state: {audioMode: 'none', audioModes: ['none', 'system']},
    document, bridge, send: (...args) => actions.push(args)};
  await open(surface);
  assert.deepEqual(rows.map(row => row?.id), ['mixed', 'system', 'microphone', 'none', undefined, 'soundSettings']);
  assert.equal(rows[3].checked, true);
  assert.equal(rows[0].enabled, false);
  assert.equal(rows[2].enabled, false);
  assert.equal(attributes.get('aria-expanded'), 'false');
  assert.deepEqual(actions, []);
  selected = 'system';
  await open(surface);
  selected = 'soundSettings';
  await open(surface);
  assert.deepEqual(actions, [['audioMode', 'system'], ['soundSettings']]);
});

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
      assert.equal(spec.chrome, 'none');
      assert.equal(spec.draggable, true);
      assert.equal(spec.resizableWidth, true);
      const bytes = readFileSync(new URL(spec.content.file, entry));
      assert.equal(spec.content.sha256, createHash('sha256').update(bytes).digest('hex'));
      const state = () => ({nativeWindowId: 75, visible, status: visible ? 'visible' : 'hidden', bounds});
      return {
        async show() { visible = true; return state(); },
        async hide() { visible = false; return state(); },
        async getState() { return state(); },
        on(event, handler) { assert.equal(event, 'message'); dispatch = handler; },
        async postMessage(message) { messages.push(message); },
        async setBounds(next) { bounds = next; },
        async setAlwaysOnTop(enabled) { floating.push(enabled); },
      };
    },
  }});
  const press = action => dispatch({value: {type: 'action', action}});
  assert.equal(messages.at(-1).live, null);
  visible = false;
  await app.tick();
  assert.equal(visible, false);
  await app.openFromShell();
  assert.equal(visible, true);
  for (let i = 0; i < 2; i++) {
    await press('hideConsole');
    assert.equal(visible, false);
    assert.equal(app.calls.quit, 0);
    await app.openFromShell();
    assert.equal(visible, true);
  }
  const starting = press('start');
  await flushActions();
  assert.deepEqual(bounds, {x: 396, y: 620, width: 468, height: 54});
  assert.equal(visible, true);
  assert.equal(messages.at(-1).live.canStop, false);
  app.startPending.resolve();
  await starting;
  assert.equal(messages.at(-1).live.phase, 'recording');
  assert.equal(messages.at(-1).live.canStop, true);
  await press('hideConsole');
  assert.equal(visible, false);
  assert.equal(app.menu.get('tray.stop').enabled, true);
  const stopping = app.stopFromShell();
  await flushActions();
  assert.equal(visible, true);
  assert.equal(messages.at(-1).live.phase, 'stopping');
  assert.equal(messages.at(-1).live.canStop, false);
  app.stopPending.resolve(receipt);
  await stopping;
  assert.deepEqual(bounds, mainBounds);
  assert.deepEqual(floating, [true, false]);
  assert.equal(messages.at(-1).live, null);
  assert.equal(messages.at(-1).result, receipt.output);
  await press('stop');
  assert.equal(app.calls.start.length, 1);
  assert.equal(app.calls.stop, 1);
  await dispatch({value: {type: 'action', action: 'folder'}});
  assert.deepEqual(app.calls.open, [outputRoot]);
});

async function launchSchedule(options = {}) {
  const messages = [], drawingWindows = [];
  const scheduleDisk = options.scheduleDisk || {job: null};
  let bounds = {x: 200, y: 400, width: 860, height: 274};
  let visible = false;
  let dispatch;
  const app = await launch({storedProfile: {version: 2, countdown: 0, showCursor: true, autoStopSeconds: 0},
    displays: [{...primary, x: 0, y: 0, width: 1200, height: 720}], ...options, scheduleDisk, trustedWindowApi: {
    createWindow: options.createPreferenceWindow,
    async createTrustedWindow(spec) {
      if (spec.content.file === 'native-drawing.html') {
        const handlers = {}, messages = [];
        const window = {messages, show: async () => {}, close: async () => handlers.close(),
          on(event, handler) { handlers[event] = handler; },
          postMessage: async message => messages.push(structuredClone(message)),
          send: value => handlers.message({value})};
        drawingWindows.push(window);
        return window;
      }
      if (spec.id !== 'screenRecorder') return options.createToolWindow(spec);
      const state = () => ({nativeWindowId: 75, visible, bounds});
      return {
        async show() { visible = true; return state(); },
        async hide() { visible = false; return state(); },
        async getState() { return state(); },
        on(_event, handler) { dispatch = handler; },
        postMessage(message) {
          options.checkMessage?.(message);
          messages.push(message);
          return Promise.resolve();
        },
        async setBounds(next) { bounds = next; },
        async setAlwaysOnTop() {},
      };
    },
  }});
  const send = (action, value) => dispatch({value: {type: 'action', action, value}});
  const setEditing = (editing, scheduleVisible = editing) => send('consoleEditing', {editing, scheduleVisible});
  const startAt = Math.ceil((app.now + 1) / 60_000) * 60_000;
  const start = new Date(startAt);
  const localStart = new Date(startAt - start.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const input = {action: 'save', name: 'Fixture', localStart, expectedStartAt: startAt, minutes: 1,
    repeat: 'once', enabled: true, confirmed: true};
  async function arm(patch = {}) {
    await send('schedule');
    setEditing(true);
    await send('scheduleEdit', {...input, ...patch});
    setEditing(false);
    app.now = startAt - 1000;
    await app.tick();
    app.now = startAt;
  }
  return Object.assign(app, {messages, drawingWindows, scheduleDisk, send, setEditing, arm, input, bounds: () => bounds, visible: () => visible});
}

function preferencesFixture() {
  const fields = new Map();
  const actions = new Map();
  const handlers = new Map();
  const window = {
    control(id) {
      if (!fields.has(id)) fields.set(id, {});
      const field = fields.get(id);
      return {
        async update(patch) { Object.assign(field, patch); },
        async getState() { return {...field}; },
        on(event, handler) { actions.set(id + ':' + event, handler); },
      };
    },
    on(event, handler) { handlers.set(event, handler); },
    async close() { await handlers.get('close')?.(); },
    async show() {},
  };
  return {window, fields, click: id => actions.get(id + ':click')()};
}

for (const outcome of ['commit', 'rollback']) {
  test('saving directory and prefix blocks recording until settings ' + outcome, async () => {
    const preferences = preferencesFixture();
    const writeStarted = Promise.withResolvers();
    const writeGate = Promise.withResolvers();
    const shortcuts = new Map();
    const app = await launchSchedule({
      storedProfile: {version: 2, showCursor: true, autoStopSeconds: 0,
        audioMode: 'none', microphoneId: '', microphoneGain: 1, fps: 30, maxHeight: 1080,
        countdown: 0, format: 'mp4', folder: '/movies/old', filePrefix: 'old', globalShortcuts: true},
      videoOptions: true,
      createPreferenceWindow: async () => preferences.window,
      globalShortcut: {
        async register(key, callback) { shortcuts.set(key, callback); },
        async unregister(key) { shortcuts.delete(key); },
      },
      async saveProfile(profile) {
        writeStarted.resolve(profile);
        await writeGate.promise;
      },
    });
    await app.send('preferences');
    preferences.fields.get('folder').value = '/movies/new';
    preferences.fields.get('filePrefix').value = 'new';
    const apply = preferences.click('apply');
    const requested = await writeStarted.promise;
    assert.equal(requested.filePrefix, 'new');
    assert.equal(requested.folder, '/movies/new');
    const start = shortcuts.get('CommandOrControl+Shift+Alt+R');
    assert.equal(typeof start, 'function');
    const competing = start();
    await flushActions();
    const duringSave = app.calls.start.map(({filePrefix}) => ({filePrefix, folder: app.calls.lastStartFolder}));
    if (outcome === 'rollback') writeGate.reject(new Error('DISK_UNAVAILABLE'));
    else writeGate.resolve();
    app.startPending.resolve();
    await Promise.all([apply, competing]);
    assert.deepEqual(duringSave, []);
    if (outcome === 'rollback') assert.match(preferences.fields.get('settingsError').text, /无法应用设置/);
    await start();
    const expected = outcome === 'commit' ? 'new' : 'old';
    assert.equal(app.calls.start.length, 1);
    assert.equal(app.calls.start[0].filePrefix, expected);
    assert.equal(app.calls.lastStartFolder, '/movies/' + expected);
  });
}

for (const [code, message] of [
  ['REGISTRATION_FAILED', /辅助功能和输入监控/],
  ['ALREADY_REGISTERED', /快捷键已被占用/],
]) {
  test('shortcut settings explain ' + code + ' and roll back partial registration', async () => {
    const preferences = preferencesFixture();
    const shortcuts = new Map();
    const app = await launchSchedule({
      storedProfile: {version: 2, showCursor: true, audioMode: 'none', fps: 30, maxHeight: 1080,
        countdown: 0, format: 'mp4', folder: '/movies/old', filePrefix: 'old', globalShortcuts: false},
      videoOptions: true,
      createPreferenceWindow: async () => preferences.window,
      globalShortcut: {
        register(key, callback) {
          if (key.endsWith('+P')) {
            throw Object.assign(new Error(code), {code, operation: 'globalShortcut.register'});
          }
          shortcuts.set(key, callback);
        },
        unregister(key) { shortcuts.delete(key); },
      },
    });
    await app.send('preferences');
    preferences.fields.get('globalShortcuts').checked = true;
    await preferences.click('apply');
    assert.match(preferences.fields.get('settingsError').text, message);
    assert.equal(preferences.fields.get('globalShortcuts').checked, true);
    assert.equal(preferences.fields.get('apply').disabled, false);
    assert.deepEqual(app.calls.profileSave, []);
    assert.equal(shortcuts.size, 0);
  });
}

test('the console displays and applies all supported recording frame rates', async () => {
  const options = consoleHtml.match(/<select id="fps">(.*?)<\/select>/s)[1];
  assert.deepEqual([...options.matchAll(/<option value="(\d+)"/g)].map(match => match[1]), ['24', '30', '60']);
  const app = await launchSchedule({videoOptions: true, storedProfile: {version: 2, format: 'mp4', countdown: 0, fps: 24, maxHeight: 1080}});
  assert.equal(app.messages.at(-1).fps, '24');
  await app.send('fps', '60');
  await app.send('fps', '24');
  await app.send('fps', '25');
  assert.deepEqual(app.calls.profileSave.map(profile => profile.fps), [60, 24]);
  assert.equal(app.messages.at(-1).fps, '24');
  const start = app.send('start');
  app.startPending.resolve();
  await start;
  assert.equal(app.calls.start[0].fps, 24);
});

test('Spotlight editor validates drafts, discards cancel and passes only applied settings to recording', async () => {
  const editors = [];
  const app = await launchSchedule({spotlight: true, createToolWindow(spec) {
    const bytes = readFileSync(new URL(spec.content.file, entry));
    assert.equal(spec.content.sha256, createHash('sha256').update(bytes).digest('hex'));
    const events = new Map();
    const window = {
      messages: [],
      on(event, handler) { events.set(event, handler); },
      async show() {},
      async close() { await events.get('close')(); },
      async postMessage(message) { this.messages.push(message); },
      send(value) { return events.get('message')({value}); },
    };
    editors.push(window);
    return window;
  }});
  await app.send('spotlight');
  const settings = {enabled: true, mode: 'fixed', radius: 31, opacity: 80, x: 0.7, y: 0.3};
  assert.equal(editors[0].messages[0].settings.enabled, false);
  await editors[0].send({type: 'apply', settings: {...settings, radius: 46}});
  assert.deepEqual(editors[0].messages.at(-1), {type: 'error'});
  await editors[0].send({type: 'cancel'});
  await app.send('spotlight');
  assert.equal(editors[1].messages[0].settings.enabled, false);
  await editors[1].send({type: 'apply', settings});
  await app.send('spotlight');
  assert.deepEqual(editors[2].messages[0].settings, settings);
  await editors[2].send({type: 'cancel'});
  const starting = app.send('start');
  await flushActions();
  const {enabled, ...config} = settings;
  assert.deepEqual(app.calls.start[0].spotlight, config);
  app.startPending.resolve();
  await starting;
});

test('selector instructions, cancellation and an empty window picker stay in the console header', async () => {
  const app = await launchSchedule({
    selectRegion() { throw new Error('CANCELED'); },
    selectWindow() { throw new Error('NO_RECORDING_WINDOWS'); },
  });
  const status = () => app.messages.findLast(message => message.type === 'state').status;
  app.state.phase = 'selecting';
  await app.tick();
  assert.deepEqual(status(), {text: '拖动选区 · Esc 取消', tone: 'primary', inHeader: true});
  app.state.phase = 'idle';
  await app.send('region');
  assert.deepEqual(status(), {text: '选区已取消 · 保留当前来源', tone: 'secondary', inHeader: true});
  assert.deepEqual(app.messages.at(-1), {type: 'focus'});
  await app.send('pickWindow');
  assert.deepEqual(status(), {text: '没有可录制的窗口', tone: 'warning', inHeader: true});
  assert.match(consoleHtml, /$('feedback-row').hidden = state.status.inHeader ||/);
});

test('rechecks console permission without reopening System Settings', async () => {
  const app = await launchSchedule({permission: false});
  const state = () => app.messages.findLast(message => message.type === 'state');
  assert.equal(state().permissionOK, false);
  assert.equal(state().canStart, false);
  await app.send('permissionCheck');
  assert.equal(state().canStart, false);
  app.permission = true;
  await app.send('permissionCheck');
  assert.equal(state().permissionOK, true);
  assert.equal(state().canStart, true);
  assert.deepEqual(app.calls.settings, []);
});

test('a region overlapping the compact console moves the visible transport outside the crop before recording', async () => {
  const display = {...primary, x: 0, y: 0, width: 1200, height: 720};
  const target = {...selectedRegion, x: 200, y: 480, width: 800, height: 200};
  const ui = await launchSchedule({displays: [display], selectRegion: () => target,
    storedProfile: {version: 2, countdown: 0, format: 'mov'}});
  await ui.send('region');
  const start = ui.send('start');
  await flushActions();
  assert.deepEqual(ui.calls.start[0].target, target);
  assert.equal(ui.bounds().height, 54);
  assert.ok(ui.bounds().y + ui.bounds().height < target.y);
  ui.startPending.resolve();
  await start;
  assert.equal(ui.messages.findLast(message => message.type === 'state').live.canStop, true);
  const stop = ui.send('stop');
  ui.stopPending.resolve(receipt);
  await stop;
  assert.deepEqual(ui.bounds(), {x: 200, y: 400, width: 860, height: 274});
});

test('a region with no visible transport position remains selected without starting capture', async () => {
  const display = {...primary, x: 0, y: 0, width: 1200, height: 720};
  const target = {...selectedRegion, x: 8, y: 8, width: 1184, height: 704};
  const ui = await launchSchedule({displays: [display], selectRegion: () => target,
    storedProfile: {version: 2, countdown: 0, format: 'mov'}});
  await ui.send('region');
  await ui.send('start');
  const state = ui.messages.findLast(message => message.type === 'state');
  assert.equal(ui.calls.start.length, 0);
  assert.equal(state.status.text, '请缩小选区，为录制控制栏留出空间');
  assert.equal(state.sourceMode, '区域');
  assert.equal(state.canStart, true);
  assert.deepEqual(ui.bounds(), {x: 200, y: 400, width: 860, height: 274});
});

test('MP4 allows a near-full region with an independently excluded transport', async () => {
  const display = {...primary, x: 0, y: 0, width: 1200, height: 720};
  const target = {...selectedRegion, x: 8, y: 8, width: 1184, height: 704};
  const ui = await launchSchedule({displays: [display], selectRegion: () => target});
  await ui.send('region');
  const start = ui.send('start');
  await flushActions();
  assert.deepEqual(ui.calls.start[0].target, target);
  assert.equal(ui.bounds().height, 54);
  assert.ok(ui.bounds().y >= target.y && ui.bounds().y + ui.bounds().height < target.y + target.height);
  ui.startPending.resolve();
  await start;
  assert.equal(ui.messages.findLast(message => message.type === 'state').live.canStop, true);
});

test('resident schedule requires local opt-in and uses the live transport and bounded normal capture', async () => {
  const ui = await launchSchedule();
  await ui.send('schedule');
  ui.setEditing(true);
  await ui.send('scheduleEdit', {...ui.input, confirmed: false});
  assert.equal(ui.scheduleDisk.job, null);
  assert.ok(ui.messages.find(message => message.type === 'schedule' && message.error.includes('授权')));
  ui.setEditing(false);
  await ui.arm();
  assert.deepEqual(ui.scheduleDisk.job.jobs[0].target, {type: 'display', displayId: primary.id, displayIndex: 1});
  const tick = ui.tick();
  await flushActions();
  assert.equal(ui.scheduleDisk.job, null);
  assert.equal(ui.messages.findLast(message => message.type === 'state').live.phase, 'starting');
  assert.deepEqual(ui.calls.start[0], {confirmed: true, target: {type: 'display', displayId: primary.id, displayIndex: 1},
    showCursor: true, audioMode: 'none', microphoneId: '', microphoneGain: 1, autoStopSeconds: 60});
  ui.startPending.resolve();
  await tick;
  const live = ui.messages.findLast(message => message.type === 'state').live;
  assert.equal(live.remaining, '01:00');
  assert.equal(live.canStop, true);
  assert.deepEqual(ui.calls.settings, []);
  await ui.tick();
  assert.equal(ui.calls.start.length, 1);
});

for (const reason of ['permissions revoked', 'editing', 'manual recording', 'start missed', 'display removed']) {
  test('resident schedule skips when ' + reason, async () => {
    const ui = await launchSchedule();
    await ui.arm();
    if (reason === 'permissions revoked') ui.permission = false;
    if (reason === 'editing') ui.setEditing(true);
    if (reason === 'start missed') ui.now += 3000;
    if (reason === 'display removed') ui.displays = [secondary];
    if (reason === 'manual recording') {
      const manual = ui.send('start');
      ui.startPending.resolve();
      await manual;
    }
    ui.startPending.resolve();
    await ui.tick();
    assert.equal(ui.scheduleDisk.job, null);
    assert.equal(ui.calls.start.length, reason === 'manual recording' ? 1 : 0);
    assert.deepEqual(ui.calls.settings, []);
  });
}

test('relaunch retains schedules as disabled and an individual removal clears only its job', async () => {
  const first = await launchSchedule();
  await first.arm();
  const second = await launchSchedule({scheduleDisk: first.scheduleDisk});
  await second.tick();
  await second.send('schedule');
  second.setEditing(false, true);
  const {jobs} = second.messages.findLast(message => message.type === 'schedule');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].enabled, false);
  await second.send('scheduleEdit', {action: 'remove', id: jobs[0].id});
  assert.equal(second.scheduleDisk.job, null);
  await second.tick();
  assert.deepEqual(second.calls.start, []);
});

test('schedule bridge lists independent tasks and reports conflicts without replacing either row', async () => {
  const ui = await launchSchedule();
  await ui.send('schedule');
  ui.setEditing(true);
  await ui.send('scheduleEdit', {...ui.input, name: 'Every day', repeat: 'daily'});
  await ui.send('scheduleEdit', {...ui.input, name: 'Draft', enabled: false, confirmed: false});
  const message = () => ui.messages.findLast(item => item.type === 'schedule');
  const [daily, draft] = message().jobs;
  assert.deepEqual(message().jobs.map(job => [job.name, job.repeat, job.enabled]),
    [['Every day', 'daily', true], ['Draft', 'once', false]]);
  await ui.send('scheduleEdit', {...ui.input, id: draft.id, name: draft.name});
  assert.match(message().error, /冲突/);
  assert.deepEqual(message().jobs.map(job => [job.id, job.enabled]), [[daily.id, true], [draft.id, false]]);
  await ui.send('scheduleEdit', {action: 'disable', id: daily.id});
  await ui.send('scheduleEdit', {...ui.input, id: draft.id, name: 'Edited'});
  assert.deepEqual(message().jobs.map(job => [job.name, job.enabled]), [['Every day', false], ['Edited', true]]);
});

test('quit wins while the due job is still clearing on disk', async () => {
  const clearing = Promise.withResolvers();
  const ui = await launchSchedule({scheduleSave: job => job ? undefined : clearing.promise});
  await ui.arm();
  const tick = ui.tick();
  await flushActions();
  assert.ok(ui.scheduleDisk.job);
  await ui.closeFromOS();
  clearing.resolve();
  await tick;
  assert.deepEqual(ui.calls.start, []);
  assert.equal(ui.calls.quit, 1);
});

test('confirmed window label stays outside capture payload and a missing window never falls back', async () => {
  let candidates = [{...selectedWindow, label: 'Fixture A', title: '窗口 A'}, {windowId: 102, windowOwnerPid: 222, label: 'Fixture B'}];
  const click = Promise.withResolvers();
  const ui = await launchSchedule({windowsForCapture: () => candidates, selectWindow: () => click.promise});
  await ui.send('source');
  const source = ui.messages.findLast(message => message.type === 'source');
  assert.equal(source.mode, 'display');
  assert.equal(source.windowAvailable, true);
  assert.equal(source.window, undefined);
  const picking = ui.send('pickWindow');
  await flushActions();
  assert.equal(ui.visible(), false);
  click.resolve(candidates[0]);
  await picking;
  assert.equal(ui.visible(), true);
  const pickedState = ui.messages.findLast(message => message.type === 'state');
  assert.equal(pickedState.sourceDescription, 'Fixture A');
  assert.equal(pickedState.sourceWindowTitle, '窗口 A');
  assert.equal(pickedState.sourceFormat, 'MP4');
  await ui.arm();
  assert.deepEqual(ui.scheduleDisk.job.jobs[0].target, selectedWindow);
  candidates = candidates.slice(1);
  const tick = ui.tick();
  ui.startPending.resolve();
  await tick;
  assert.deepEqual(ui.calls.start, []);
});

test('lists native window names without starting the picker and commits only an explicitly confirmed identity', async () => {
  const a = {...selectedWindow, label: 'Fixture — A'};
  const b = {windowId: 102, windowOwnerPid: 223, label: a.label, title: '窗口 B'};
  let reads = 0;
  const ui = await launchSchedule({windowsForCapture() {
    reads++;
    return [a, b, {windowId: 75, windowOwnerPid: 7, label: 'Console'},
      {windowId: 76, windowOwnerPid: 7, label: 'Another recorder window'},
      {windowId: 103, windowOwnerPid: 0, label: 'Invalid'},
      {windowId: 104, windowOwnerPid: 224, label: 'Ambiguous'},
      {windowId: 104, windowOwnerPid: 224, label: 'Conflicting'}];
  }, selectWindow() { assert.fail('listing must not invoke desktop selection'); }});
  const last = type => ui.messages.findLast(message => message.type === type);
  await ui.send('source');
  const {session} = last('source');
  assert.equal(reads, 0);
  await ui.send('sourceWindows', {session, request: 1});
  const list = last('sourceWindows');
  const {windows} = last('sourceWindowBatch');
  assert.equal(list.selected, null);
  assert.deepEqual(windows.map(({label, details}) => [label, details]),
    [[a.label, '窗口 101'], [b.label, '窗口 102']]);
  assert.match(last('state').sourceDescription, /屏幕 1/);
  await ui.send('sourceApply', {mode: 'window', session, request: 2, id: windows[1].id});
  assert.equal(reads, 2);
  assert.equal(last('sourceWindowResult').ok, true);
  assert.equal(last('state').sourceDescription, b.label);
  assert.equal(last('state').sourceWindowTitle, b.title);
  assert.equal(last('state').sourceFormat, 'MP4');
  await ui.arm();
  assert.deepEqual(ui.scheduleDisk.job.jobs[0].target, {type: 'window', windowId: b.windowId, windowOwnerPid: b.windowOwnerPid});
});

test('delivers a large window list within trusted JSON limits, discards partial delivery and retries', async () => {
  const windows = Array.from({length: 1100}, (_, index) => ({windowId: 1000 + index, windowOwnerPid: 222,
    label: '窗<'.repeat(350) + '🪟 ' + index}));
  let rejected = false;
  let sent = 0;
  const ui = await launchSchedule({windowsForCapture: () => windows, checkMessage(message) {
    let nodes = 0;
    const inspect = value => {
      nodes++;
      assert.notEqual(value, undefined, 'the native bridge rejects undefined values');
      if (value && typeof value === 'object') Object.values(value).forEach(inspect);
    };
    inspect(message);
    assert.ok(nodes <= 4096);
    const json = JSON.stringify(message).replaceAll('<', '\u003c');
    assert.ok(Buffer.byteLength(json) <= 65536);
    if (message.type === 'sourceWindowBatch' && ++sent === 2) {
      rejected = true;
      throw new Error('INVALID_SPEC');
    }
  }});
  const last = type => ui.messages.findLast(message => message.type === type);
  await ui.send('source');
  const {session} = last('source');
  await ui.send('sourceWindows', {session, request: 1});
  assert.ok(rejected);
  assert.match(last('sourceWindows').error, /请刷新窗口列表/);
  const stale = last('sourceWindowBatch').windows[0].id;
  await ui.send('sourceApply', {session, request: 2, mode: 'window', id: stale});
  assert.match(last('sourceWindowResult').error, /重新选择/);
  await ui.send('sourceWindows', {session, request: 3});
  const complete = ui.messages.filter(message => message.type === 'sourceWindowBatch' && message.request === 3)
    .flatMap(message => message.windows);
  assert.equal(complete.length, windows.length);
  assert.equal(last('sourceWindows').selected, null);
  assert.equal(Array.from(complete.at(-1).label).length, 512);
  assert.equal(complete.at(-1).details, '窗口 2099');
  const id = complete.at(-1).id;
  windows.at(-1).label += ' changed beyond the display limit';
  await ui.send('sourceApply', {session, request: 4, mode: 'window', id});
  assert.match(last('sourceWindowResult').error, /重新选择/);
  await ui.send('sourceWindows', {session, request: 5});
  await ui.send('sourceApply', {session, request: 6, mode: 'window', id: last('sourceWindowBatch').windows.at(-1).id});
  assert.equal(last('sourceWindowResult').ok, true);
  assert.equal(last('state').sourceDescription, complete.at(-1).label);
});

test('rejects stale list tokens, changed window identity or title, and window enumeration errors', async () => {
  const original = {...selectedWindow, label: 'Fixture A'};
  let windows = () => [original];
  const ui = await launchSchedule({windowsForCapture: () => windows()});
  const last = type => ui.messages.findLast(message => message.type === type);
  await ui.send('source');
  const {session} = last('source');
  let request = 0;
  const refresh = async () => {
    await ui.send('sourceWindows', {session, request: ++request});
    return last('sourceWindowBatch').windows[0].id;
  };
  const stale = await refresh();
  assert.notEqual(await refresh(), stale);
  const confirm = async id => {
    await ui.send('sourceApply', {mode: 'window', session, request: ++request, id});
    assert.match(last('state').sourceDescription, /屏幕 1/);
    assert.deepEqual(ui.calls.engine, []);
    return last('sourceWindowResult').error;
  };
  assert.match(await confirm(stale), /所选窗口已变化/);
  for (const changed of [[], [{...original, windowOwnerPid: 999}], [{...original, label: 'Renamed'}]]) {
    windows = () => [original];
    const id = await refresh();
    windows = () => changed;
    assert.match(await confirm(id), /所选窗口已变化/);
  }
  windows = () => [original];
  const id = await refresh();
  windows = () => { throw new Error('BRIDGE_FAILED'); };
  assert.match(await confirm(id), /无法读取窗口/);
  windows = () => [original];
  const permittedId = await refresh();
  ui.permission = false;
  await confirm(permittedId);
  assert.equal(last('sourceWindowResult').permissionOK, false);
});

test('canceling during a fresh window check invalidates the session and keeps the prior source', async () => {
  const original = {...selectedWindow, label: 'Fixture A'};
  const fresh = Promise.withResolvers();
  let windows = [original];
  const ui = await launchSchedule({windowsForCapture: () => windows});
  const last = type => ui.messages.findLast(message => message.type === type);
  await ui.send('source');
  const {session} = last('source');
  await ui.send('sourceWindows', {session, request: 1});
  const [{id}] = last('sourceWindowBatch').windows;
  windows = fresh.promise;
  const pending = ui.send('sourceApply', {mode: 'window', session, request: 2, id});
  await flushActions();
  await ui.send('sourceCancel', session);
  fresh.resolve([original]);
  await pending;
  assert.equal(last('sourceWindowResult'), undefined);
  assert.match(last('state').sourceDescription, /屏幕 1/);
  assert.deepEqual(ui.calls.engine, []);
  await ui.send('source');
  assert.notEqual(last('source').session, session);
  await ui.send('sourceWindows', {session, request: 3});
  assert.equal(last('sourceWindows').session, session);
});

test('an in-flight window listing does not block the independent desktop picker', async () => {
  const original = {...selectedWindow, label: 'Fixture A'};
  const listing = Promise.withResolvers();
  const ui = await launchSchedule({windowsForCapture: () => listing.promise, selectWindow: () => original});
  await ui.send('source');
  const {session} = ui.messages.findLast(message => message.type === 'source');
  const pending = ui.send('sourceWindows', {session, request: 1});
  await flushActions();
  await ui.send('sourceCancel', session);
  await ui.send('pickWindow');
  listing.resolve([original]);
  await pending;
  assert.equal(ui.messages.some(message => message.type === 'sourceWindows'), false);
  assert.equal(ui.messages.findLast(message => message.type === 'state').sourceDescription, original.label);
});

test('source dialog filters visible window names, discards the draft on Esc and retains desktop selection', () => {
  const body = consoleHtml.slice(consoleHtml.indexOf('let sourceData,'), consoleHtml.indexOf('for (const button of autoDialog.querySelectorAll'));
  const messages = consoleHtml.slice(consoleHtml.indexOf("  if (message.type === 'source')"),
    consoleHtml.indexOf("  if (message.type === 'exclusion')"));
  const element = () => ({value: '', children: [], attributes: new Map(),
    focus() { this.focused = true; },
    setAttribute(name, value) { this.attributes.set(name, value); },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren() { this.children = []; },
    querySelectorAll() { return this.children; },
  });
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const tabs = ['display', 'monitor', 'window', 'region'].map(source => ({dataset: {source}, setAttribute() {}, focus() { this.focused = true; }}));
  const dialog = {querySelectorAll: () => tabs, close() { this.open = false; }};
  const actions = [];
  const receive = new Function('$', 'sourceDialog', 'document', 'send', 'showConsoleDialog', body +
    '\nreturn message => {\n' + messages + '};')(get, dialog, {createElement: element},
    (...args) => actions.push(args), target => { target.open = true; });
  const open = session => receive({type: 'source', session, mode: 'display', permissionOK: true, windowAvailable: true,
    display: [{id: 'display:1', label: 'Display'}], selected: 'display:1'});
  const list = (request = 1) => {
    receive({type: 'sourceWindowBatch', session: 1, request, windows: [{id: 'a', label: 'Fixture — A'}]});
    receive({type: 'sourceWindowBatch', session: 1, request, windows: [{id: 'b', label: 'Fixture — B'}]});
    receive({type: 'sourceWindows', session: 1, request, permissionOK: true, windowAvailable: true, selected: null});
  };
  open(1);
  tabs[2].onclick();
  assert.deepEqual(actions, [['sourceWindows', {session: 1, request: 1}]]);
  list();
  get('source-refresh').onclick();
  assert.deepEqual(actions.at(-1), ['sourceWindows', {session: 1, request: 2}]);
  list(1);
  assert.equal(get('source-list').children.length, 0);
  list(2);
  assert.equal(get('source-apply').disabled, true);
  const search = get('source-search');
  search.value = ' fixture — b ';
  search.oninput();
  assert.equal(get('source-list').children.length, 1);
  get('source-list').children[0].onclick();
  assert.equal(get('source-apply').disabled, false);
  search.value = 'missing';
  search.oninput();
  assert.equal(get('source-apply').disabled, true);
  assert.match(get('source-window-status').textContent, /未找到匹配窗口/);
  search.value = 'fixture — b';
  search.oninput();
  get('source-apply').onclick();
  get('source-apply').onclick();
  assert.deepEqual(actions.slice(2), [['sourceApply', {mode: 'window', id: 'b', session: 1, request: 3}]]);
  dialog.oncancel({preventDefault() {}});
  assert.deepEqual(actions.at(-1), ['sourceCancel', 1]);
  open(2);
  assert.equal(search.value, '');
  tabs[2].onclick();
  list();
  assert.equal(get('source-list').children.length, 0);
  get('source-pick').onclick();
  assert.deepEqual(actions.slice(-2), [['sourceCancel', 2], ['pickWindow']]);
});

test('scheduled region forwards the original picker object to the normal recorder', async () => {
  const ui = await launchSchedule();
  await ui.send('region');
  await ui.arm();
  const tick = ui.tick();
  ui.startPending.resolve();
  await tick;
  assert.equal(ui.calls.start[0].target, selectedRegion);
});

test('editing during deferred target validation invalidates the reserved scheduled start', async () => {
  const candidates = [{...selectedWindow, label: 'Fixture A'}];
  const validating = Promise.withResolvers();
  let deferred = false;
  const ui = await launchSchedule({windowsForCapture: () => deferred ? validating.promise : candidates,
    selectWindow: () => candidates[0]});
  await ui.send('pickWindow');
  await ui.arm();
  deferred = true;
  const tick = ui.tick();
  await flushActions();
  ui.setEditing(true);
  ui.setEditing(false);
  validating.resolve(candidates);
  ui.startPending.resolve();
  await tick;
  assert.equal(ui.scheduleDisk.job, null);
  assert.deepEqual(ui.calls.start, []);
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

test('offers region without changing the current MP4 format', async () => {
  const selection = Promise.withResolvers();
  const ui = await launch({confirm: () => true, selectRegion: () => selection.promise});
  const choosing = ui.click('region');
  await flushActions();
  assert.equal(ui.calls.confirm.length, 0);
  assert.equal(ui.calls.regionSelections, 1);
  assert.deepEqual(ui.calls.engine, []);
  assert.equal(ui.label('source').text, '屏幕 1 · MP4');
  selection.resolve(selectedRegion);
  await choosing;
  assert.deepEqual(ui.calls.engine, []);
  assert.equal(ui.label('source').text, '选区 · 屏幕 1 · MP4');
  assert.equal(ui.calls.start.length, 0);
  await beginRecording(ui);
  assert.deepEqual(ui.calls.start[0].target, selectedRegion);
});

test('keeps the selected display when the region selector is canceled', async () => {
  const ui = await launch({displays: [primary, secondary],
    selectRegion: () => { throw new Error('CANCELED'); }});
  await ui.click('display');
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

test('keeps the recording source and shows how to recover from a missing excluded window', async () => {
  const ui = await launch();
  const start = ui.click('record');
  ui.startPending.reject(new Error('EXCLUDED_WINDOW_UNAVAILABLE'));
  await start;
  assert.equal(ui.label('status').text, '排除窗口已变化，请在工具箱中重选');
  assert.equal(ui.label('source').text, '屏幕 1 · MP4');
  assert.equal(ui.button('record').disabled, false);
});

test('canceling a window pick retains the prior region and MP4 engine', async () => {
  const ui = await launch({confirm: () => true, selectWindow: () => { throw new Error('CANCELED'); }});
  await ui.click('region');
  await ui.click('window');
  assert.deepEqual(ui.calls.engine, []);
  assert.equal(ui.label('source').text, '选区 · 屏幕 1 · MP4');
  assert.equal(ui.label('status').text, '选窗已取消 · 保留当前来源');
});

test('a picked window selects MP4 and a closed window requires explicit reselection', async () => {
  const ui = await launch({confirm: () => true});
  await ui.click('region');
  await ui.click('window');
  assert.deepEqual(ui.calls.engine, ['openscreen']);
  await ui.tick();
  assert.equal(ui.label('source').text, '窗口 101 · MP4');
  const start = ui.click('record');
  ui.startPending.reject(new Error('TARGET_UNAVAILABLE'));
  await start;
  assert.deepEqual(ui.calls.start, [{confirmed: true, target: selectedWindow, showCursor: true}]);
  assert.equal(ui.label('status').text, '来源已变化，请重选');
  assertActionsDisabled(ui, ['record', 'video', 'folder']);
  assert.equal(ui.button('window').disabled, false);
});

test('closing the window during recording clears the source and reflects the save outcome', async () => {
  for (const saved of [true, false]) {
    const ui = await launch();
    await ui.click('window');
    await beginRecording(ui);
    const stopReason = 'window-closed';
    ui.finishAutomatically(saved ? {...receipt, stopReason} : null,
      saved ? null : Object.assign(new Error('Writer failed'), {stopReason}));
    await ui.tick();
    assert.equal(ui.label('status').text, saved ? '目标窗口已关闭 · 已保存' : '目标窗口已关闭 · 保存失败');
    assert.equal(ui.label('source').text, '未选来源 · MP4');
    assert.equal(ui.button('record').disabled, true);
    assert.equal(ui.button('video').disabled, !saved);
    assert.equal(ui.calls.log.filter(line => line.startsWith('SCREEN_RECORDER_RESULT=')).length, saved ? 1 : 0);
  }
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

test('a retained recording can be revealed without enabling published output actions', async () => {
  const ui = await launch();
  await beginRecording(ui);
  const stop = ui.click('record');
  const recovery = {path: '/private/tmp/session/capture.mp4', sizeBytes: 1000};
  ui.stopPending.reject(Object.assign(new Error('Destination already exists'), {captureEnded: true, recovery}));
  await stop;
  assert.equal(ui.button('recovery').disabled, false);
  assertActionsDisabled(ui, ['video', 'folder']);
  await ui.click('recovery');
  assert.deepEqual(ui.calls.open, [{path: recovery.path, reveal: true}]);
  assert.equal(ui.calls.log.some(message => message.startsWith('SCREEN_RECORDER_RESULT=')), false);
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
    const ui = await launch({configuredOutputRoot: '/new-settings-folder'});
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

test('explicit exit during a tray save awaits that save and reports its failure once', async () => {
  const ui = await launchSchedule();
  const start = ui.send('start');
  ui.startPending.resolve();
  await start;
  const stop = ui.stopFromShell();
  await flushActions();
  const quit = ui.closeFromOS();
  await flushActions();
  assert.equal(ui.calls.quit, 0);
  ui.stopPending.reject(Object.assign(new Error('FINALIZATION_FAILED'), {captureEnded: true}));
  await Promise.all([stop, quit]);
  assert.equal(ui.calls.stop, 1);
  assert.equal(ui.calls.quit, 1);
  assert.equal(ui.calls.confirm.length, 1);
  assert.match(ui.calls.confirm[0].title, /未能确认保存/);
  assert.equal(ui.calls.log.filter(v => v.startsWith('SCREEN_RECORDER_RESULT=')).length, 0);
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


for (const scenario of ['manual display', 'manual region', 'schedule', 'reselect']) {
  test('drawing is bound to its selection and manual start: ' + scenario, async () => {
    const app = await launchSchedule({drawing: true});
    if (scenario === 'manual region') await app.send('region');
    await app.send('drawing');
    const mark = {kind: 'text', color: '#ffffff', width: 4, points: [[1800, 3200]], text: '重点'};
    const drawing = {enabled: true, marks: [mark]};
    await app.drawingWindows.at(-1).send({type: 'apply', drawing});
    await app.send('drawing');
    const reopened = app.drawingWindows.at(-1);
    assert.deepEqual(reopened.messages[0].drawing, drawing);
    await reopened.send({type: 'cancel'});
    if (scenario === 'reselect') await app.send('region');
    if (scenario === 'schedule') await app.arm();
    const starting = scenario === 'schedule' ? app.tick() : app.send('start');
    await flushActions();
    assert.deepEqual(app.calls.start[0].drawingMarks, scenario.startsWith('manual') ? [mark] : undefined);
    app.startPending.resolve();
    await starting;
    assert.equal(app.messages.findLast(message => message.type === 'state').live.canStop, true);
  });
}
