import assert from 'node:assert/strict';
import path from 'node:path/posix';
import test from 'node:test';
import preferences from '../../apps/screen-recorder/native-preferences-ui.js';
import runtime from '../../apps/screen-recorder/native-runtime.js';
import {makeNativeRecorder} from '../../apps/screen-recorder/native-core.mjs';

const defaults = {...runtime.PROFILE_OPTIONS, version: 2, showCursor: true, autoStopSeconds: 0};
const capabilities = {canConfigureVideo: true, canSelectFormat: true, shortcutsAvailable: true};

async function open(options = {}) {
  const fields = new Map();
  const listeners = new Map();
  const patches = [];
  const sizes = [];
  let spec;
  let closes = 0;
  let returnedFocus = 0;
  let closeError;
  const window = {
    control(id) {
      if (!fields.has(id)) fields.set(id, {});
      const field = fields.get(id);
      return {
        async update(patch) { Object.assign(field, patch); },
        async getState() { return {...field}; },
        on(event, callback) { listeners.set(id + ':' + event, callback); },
      };
    },
    async getState() { return {bounds: {width: 390}}; },
    async setSize(width, height) { sizes.push([width, height]); },
    on(event, callback) { listeners.set(event, callback); },
    async show() {},
    async close() {
      if (closeError) throw closeError;
      closes++;
      await listeners.get('close')();
    },
  };
  await preferences.openNativePreferences({
    profile: defaults, ...capabilities,
    async onApply(patch) { patches.push(patch); return true; },
    ...options,
    onClose() { returnedFocus++; },
    uiApi: {async createWindow(next) { spec = next; return window; }},
  });
  return {
    field: id => fields.get(id),
    click: id => listeners.get(id + ':click')(),
    key: (key, repeat = false) => listeners.get('key')({fields: {key, repeat}}),
    close: () => window.close(),
    failClose: error => { closeError = error; },
    get closes() { return closes; },
    get returnedFocus() { return returnedFocus; },
    patches, sizes, spec,
  };
}

test('settings open on Recording with the macOS defaults and list format as a preference', async () => {
  const ui = await open();
  const html = ui.spec.content.html;
  assert.match(html, /id="tab-recording"[^>]+aria-pressed="true"/);
  assert.match(html, /id="page-storage"[^>]+hidden/);
  assert.match(html, /id="page-shortcuts"[^>]+hidden/);
  for (const [key, value] of Object.entries({fps: '30', maxHeight: '1080', countdown: '0', format: 'mp4', folder: '', filePrefix: 'recording'})) {
    assert.equal(ui.field(key).value, value);
  }
  assert.equal(ui.field('showCursor').checked, true);
  assert.equal(ui.field('globalShortcuts').checked, false);
  assert.match(html, /默认录制格式/);
  assert.match(html, /开始前倒计时/);
  assert.match(html, /MP4 使用 OpenScreen，MOV 使用 macOS 系统录制。更改并应用后将切回主显示器。本次格式见控制台来源摘要。/);
  assert.match(html, /⌘⇧⌥R/);
  assert.match(html, /⌘⇧⌥P/);
});

test('unavailable settings retain their values and explain why they cannot be edited', async () => {
  const ui = await open({canConfigureVideo: false, canSelectFormat: false, shortcutsAvailable: false,
    profile: {...defaults, fps: 60, maxHeight: 2160, format: 'mov', globalShortcuts: true}});
  const html = ui.spec.content.html;
  assert.match(html, /id="fps"[^>]+aria-describedby="videoUnavailable"/);
  assert.match(html, /当前录制引擎无法调整帧率或分辨率/);
  assert.match(html, /当前录制不支持区域选择，无法切换格式。本次格式见控制台来源摘要/);
  assert.match(html, /当前 Runtime 无法注册系统全局快捷键/);
  for (const [id, key, value] of [['fps', 'value', '60'], ['maxHeight', 'value', '2160'], ['format', 'value', 'mov'], ['globalShortcuts', 'checked', true]]) {
    assert.deepEqual(ui.field(id), {[key]: value, disabled: true});
  }
  ui.field('showCursor').checked = false;
  await ui.click('apply');
  assert.deepEqual(ui.patches, [{showCursor: false}]);
});

for (const [name, dismiss] of [
  ['Cancel', ui => ui.click('cancel')], ['in-window close', ui => ui.click('dismiss')],
  ['Escape', ui => ui.key('Escape')], ['system close event', ui => ui.close()],
]) {
  test(name + ' discards the shared draft and returns through the close callback', async () => {
    const ui = await open();
    ui.field('fps').value = '60';
    await ui.click('tab-storage');
    ui.field('format').value = 'mov';
    await ui.click('tab-recording');
    assert.equal(ui.field('fps').value, '60');
    await ui.click('tab-storage');
    assert.equal(ui.field('format').value, 'mov');
    assert.deepEqual(ui.sizes, [[390, 391], [390, 462], [390, 391]]);
    await dismiss(ui);
    assert.deepEqual(ui.patches, []);
    assert.equal(ui.returnedFocus, 1);
    const reopened = await open();
    assert.equal(reopened.field('fps').value, '30');
    assert.equal(reopened.field('format').value, 'mp4');
  });
}

test('apply preserves an untouched stored path, including literal trailing whitespace', async () => {
  const profile = {...defaults, folder: '/movies/Archive '};
  const unchanged = await open({profile});
  await unchanged.click('apply');
  assert.equal(unchanged.closes, 1);
  assert.deepEqual(unchanged.patches, []);

  const edited = await open({profile});
  edited.field('filePrefix').value = '  A-test_1  ';
  await edited.click('apply');
  assert.deepEqual(edited.patches, [{filePrefix: 'A-test_1'}]);

  const changedDirectory = await open({profile});
  changedDirectory.field('folder').value = '  /movies/New  ';
  await changedDirectory.click('apply');
  assert.deepEqual(changedDirectory.patches, [{folder: '/movies/New'}]);
});

test('failed validation keeps edits and re-enables actions; a corrected application survives store recreation', async () => {
  let disk;
  const writes = [];
  const makeStore = () => runtime.createRecordingProfileStore({platform: 'darwin', home: '/isolated-home', fs: {
    join: path.join, stat: () => null,
    async readJSON(_, options) { return disk ? JSON.parse(disk) : options.defaultValue; },
    async writeJSON(file, value) { writes.push(file); disk = JSON.stringify(value); },
  }});
  const store = makeStore();
  const entered = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  let attempts = 0;
  const ui = await open({async onApply(patch) {
    attempts++;
    if (attempts === 1) { entered.resolve(); await proceed.promise; }
    await store.save({...defaults, ...patch});
    return true;
  }});
  ui.field('fps').value = '24';
  await ui.click('tab-storage');
  ui.field('format').value = 'mov';
  ui.field('filePrefix').value = 'bad/prefix';
  const applying = ui.click('apply');
  await entered.promise;
  assert.equal(ui.field('apply').text, '应用中…');
  assert.equal(ui.field('cancel').disabled, true);
  await ui.click('apply');
  await ui.key('Escape');
  proceed.resolve();
  await applying;
  assert.equal(attempts, 1);
  assert.deepEqual(writes, []);
  assert.equal(ui.closes, 0);
  assert.match(ui.field('settingsError').text, /文件名前缀需为/);
  assert.equal(ui.field('filePrefix').value, 'bad/prefix');
  assert.equal(ui.field('apply').disabled, false);
  assert.equal(ui.field('apply').text, '应用');

  ui.field('filePrefix').value = ' A-test_1 ';
  await ui.click('apply');
  assert.deepEqual(writes, ['/isolated-home/Library/Application Support/com.opendesk.screen-recorder/settings.json']);
  assert.equal(ui.closes, 1);
  const reopened = await open({profile: await makeStore().load()});
  assert.equal(reopened.field('fps').value, '24');
  assert.equal(reopened.field('format').value, 'mov');
  assert.equal(reopened.field('filePrefix').value, 'A-test_1');
});

test('a close failure after commit reports the saved state and closing again does not resubmit', async () => {
  const ui = await open();
  ui.field('format').value = 'mov';
  ui.failClose(new Error('CLOSE_FAILED'));
  await ui.click('apply');
  assert.equal(ui.field('settingsError').text, '设置已应用，关闭窗口失败。');
  assert.equal(ui.field('apply').disabled, false);
  ui.failClose();
  await ui.click('apply');
  assert.deepEqual(ui.patches, [{format: 'mov'}]);
  assert.equal(ui.closes, 1);
});

test('the engine capability chooses the output extension and verifies the receipt container', async () => {
  const profile = {...defaults, format: 'mov'};
  const display = {id: 'display-a', index: 1};
  for (const [engine, extension, container] of [
    ['openscreen', '.mp4', 'video/mp4'], ['opendesk-native', '.mov', 'video/quicktime'],
  ]) {
    // The same saved preference can be displayed while either engine handles the current source.
    const ui = await open({profile, canConfigureVideo: engine === 'openscreen'});
    assert.equal(ui.field('format').value, 'mov');
    let outputOnDisk;
    const recorder = makeNativeRecorder({
      capabilities: () => ({recording: {supported: true, targets: {display: true},
        ...(engine === 'openscreen' ? {format: {engine, extension, container}} : {})}}),
      displays: () => [display], checkPermission: async () => {}, visible: async () => true,
      acquire: () => ({close() {}}), now: () => 1000,
      stat: file => file === outputOnDisk ? {type: 'file', size: 1000} : null,
      newOutput(suffix) { assert.equal(suffix, extension); return '/isolated-movies/recording' + suffix; },
      async start({output, target}) {
        return {output, async stop() {
          outputOnDisk = output;
          return {id: 'fixture', output, target, container, codec: 'H.264', fps: 30,
            durationMs: 1000, sizeBytes: 1000, pixelWidth: 800, pixelHeight: 600, finalized: true};
        }};
      },
    });
    await recorder.start({confirmed: true, target: {type: 'display', displayId: display.id, displayIndex: display.index}});
    const receipt = await recorder.stop();
    assert.equal(receipt.engine, engine);
    assert.equal(receipt.container, container);
    assert.ok(receipt.output.endsWith(extension));
    assert.equal(receipt.playbackVerified, false);
  }
});
