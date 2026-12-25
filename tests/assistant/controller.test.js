import assert from 'node:assert/strict';
import test from 'node:test';

await import('../../apps/ai-assistant/store.js');
await import('../../apps/ai-assistant/task-contract.js');
await import('../../apps/ai-assistant/model-channel.js');
await import('../../apps/ai-assistant/task-runtime.js');
await import('../../apps/ai-assistant/session.js');
await import('../../apps/ai-assistant/controller.js');

const Controller = globalThis.OpenDeskAssistantController;

const CONTROL_IDS = new Set([
  'newConversation', 'recentCount', 'archivedCount', 'recentMore', 'recentOverflow',
  'archivedMore', 'archivedOverflow', 'archivedEmpty', 'currentTitle', 'conversationState',
  'titleInput', 'renameConversation', 'archiveConversation', 'deleteConversation', 'modelState', 'globalStatus',
  'modelHelp', 'refreshModel', 'toggleHelp', 'messageEmpty', 'messageTranscript', 'messageOverflow', 'composer',
  'send', 'stop', 'taskStatus', 'taskPreview', 'confirmTask', 'cancelTask', 'composerHint',
  'candidateSaveRow', 'candidateSavePath', 'saveCandidate', 'draftStatus', 'saveDraft',
]);
for (let index = 0; index < 64; index += 1) {
  CONTROL_IDS.add(`recentItem${index}`);
  CONTROL_IDS.add(`recent${index}`);
  CONTROL_IDS.add(`recentDelete${index}`);
  CONTROL_IDS.add(`archivedItem${index}`);
  CONTROL_IDS.add(`archived${index}`);
  CONTROL_IDS.add(`archivedDelete${index}`);
}
for (let index = 0; index < 120; index += 1) CONTROL_IDS.add(`messageRow${index}`);

const CONTROL_PATCH_FIELDS = new Set([
  'text', 'icon', 'active', 'busy', 'error', 'value', 'checked', 'disabled',
  'visible', 'classes', 'source', 'options',
]);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function memoryFile() {
  const files = new Map();
  const dirs = new Set(['/data', '/data/assistant', '/data/assistant/events']);
  function normalize(...parts) {
    const joined = parts.join('/').replace(/\\/g, '/').replace(/\/+/, '/');
    return joined.startsWith('/') ? joined : '/' + joined;
  }
  return {
    join: normalize,
    realPath(target) {
      const key = normalize(target);
      if (!files.has(key) && !dirs.has(key)) throw Object.assign(new Error('not found'), {code: 'ENOENT'});
      return key;
    },
    ensureDir(dir) { dirs.add(normalize(dir)); },
    exists(target) { return files.has(normalize(target)) || dirs.has(normalize(target)); },
    listDir(dir) {
      const root = normalize(dir).replace(/\/$/, '') + '/';
      const names = new Set();
      for (const key of [...files.keys(), ...dirs]) {
        if (!key.startsWith(root)) continue;
        const rest = key.slice(root.length);
        if (rest && !rest.includes('/')) names.add(rest);
      }
      return [...names];
    },
    async readJSON(target) {
      const value = files.get(normalize(target));
      if (typeof value === 'string') return JSON.parse(value);
      return clone(value);
    },
    async writeJSON(target, value) {
      const key = normalize(target);
      if (files.has(key)) throw Object.assign(new Error('immutable write'), {code: 'ATOMIC_REPLACE_UNSUPPORTED'});
      files.set(key, clone(value));
    },
    writeNew(target, value) {
      const key = normalize(target);
      if (files.has(key)) throw Object.assign(new Error('file exists'), {code: 'EEXIST'});
      dirs.add(key.slice(0, key.lastIndexOf('/')) || '/');
      files.set(key, String(value));
    },
    read(target) {
      const key = normalize(target);
      if (!files.has(key)) throw Object.assign(new Error('not found'), {code:'ENOENT'});
      return String(files.get(key));
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(res => { resolve = res; });
  return {promise, resolve};
}

function createFakeUI(options = {}) {
  const controls = new Map();
  const invalidPatches = [];
  const closed = deferred();
  let closeListener = null;

  function control(id) {
    if (!CONTROL_IDS.has(id)) throw Object.assign(new Error(`unsupported control: ${id}`), {code: 'NOT_FOUND'});
    if (controls.has(id)) return controls.get(id);
    const state = {id, value: '', text: '', visible: true, disabled: false, classes: []};
    const listeners = new Map();
    const handle = {
      state,
      updates: [],
      async getState() { return {...state}; },
      async update(patch) {
        const unknown = Object.keys(patch).filter(field => !CONTROL_PATCH_FIELDS.has(field));
        if (unknown.length > 0) {
          invalidPatches.push({id, fields: unknown, patch: clone(patch)});
          throw Object.assign(new Error(`unknown control patch fields: ${unknown.join(', ')}`), {code: 'INVALID_SPEC'});
        }
        if (options.failOnceFor === id && !handle.failed) {
          handle.failed = true;
          throw Object.assign(new Error(`driver rejected ${id}`), {code: 'UNSUPPORTED_CAPABILITY'});
        }
        Object.assign(state, clone(patch));
        handle.updates.push(clone(patch));
        return {...state};
      },
      on(event, listener) {
        const entries = listeners.get(event) || [];
        entries.push(listener);
        listeners.set(event, entries);
        return () => listeners.set(event, entries.filter(item => item !== listener));
      },
      async emit(event, fields = {}) {
        for (const listener of listeners.get(event) || []) await listener({type: event, targetId: id, ...fields});
      },
    };
    controls.set(id, handle);
    return handle;
  }

  const handle = {
    control,
    async show() { options.onShow?.(); },
    async close() {
      if (closeListener) await closeListener({type: 'close'});
      closed.resolve();
    },
    waitUntilClosed() { return closed.promise; },
    on(event, listener) {
      if (event === 'close') closeListener = listener;
      return () => { if (closeListener === listener) closeListener = null; };
    },
  };
  return {
    controls,
    invalidPatches,
    async createWindow(spec) {
      options.onCreate?.(spec, handle);
      assert.match(spec.content.html, /id="messageRow0"/);
      assert.match(spec.content.html, /id="taskPreview"/);
      assert.match(spec.content.html, /id="confirmTask"/);
      assert.match(spec.content.html, /placeholder="描述你想完成的事"/);
      assert.doesNotMatch(spec.content.html, /id="taskIntent"|id="assetKind"|id="assetRef"/);
      return handle;
    },
  };
}

function envelope() {
  return {
    schemaVersion: 1,
    kind: 'task',
    task: 'calculator.pressAndRead',
    buttons: ['2', '5', '×', '4', '+', '1', '0', '='],
    multiplier: '',
    message: 'ignored by preview',
  };
}

function taskService(executions) {
  return {
    shouldHandle: text => /Calculator/.test(String(text)),
    async plan() { return envelope(); },
    freezeEnvelope(value) { return Object.freeze({...value, buttons: Object.freeze([...value.buttons])}); },
    preview(value) { return `可信预览：${value.buttons.join(' ')}`; },
    async execute(value, context) {
      executions.push({value, context});
      await context.onProgress({phase: 'click', stage: 'single', key: '2'});
      return {task: value.task, result: '110'};
    },
    resultText(result) { return `真实显示区结果：${result.result}`; },
  };
}

async function waitFor(predicate, iterations = 80) {
  for (let index = 0; index < iterations; index += 1) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  throw new Error('condition was not reached');
}

async function offlineAssistant(file = memoryFile(), options = {}) {
  let requests = 0, shows = 0;
  const ui = createFakeUI({onShow() { shows++; }, ...options});
  const offline = {getCapabilities: () => ({supported: false}), run() { requests++; }, generate() { requests++; }};
  const controller = Controller.create({
    ui, file, appDataRoot: '/data', mainWindowId: 'assistant-main',
    execution: {id: 'offline', workdir: '/data', scriptDir: '/bundle/assistant'},
    system: {getPlatformInfo: () => ({os: 'windows'})}, screen: {getDisplays: () => [{width: 1280, height: 800}]},
    taskService: taskService([]), llm: offline, agent: offline, logger: {error() {}, log() {}},
  });
  await controller.open('startup');
  const control = id => ui.controls.get(id);
  const click = id => control(id).emit('click');
  const composer = control('composer');
  const input = async value => {
    composer.state.value = value;
    await composer.emit('input', {value});
  };
  async function events() {
    const root = '/data/assistant/events';
    return Promise.all(file.listDir(root).map(name => file.readJSON(file.join(root, name))));
  }
  return {controller, control, click, composer, input, events, requests: () => requests, shows: () => shows};
}

test('Windows recall and local actions leave composer text intact without a full sidebar repaint', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {controller, control, click, composer, input, events, requests, shows} = await offlineAssistant();
  assert.equal(control('recent63').updates.length, 0);
  const draft = '  甲乙\nDraft 👋\n';
  await input(draft);
  const writes = composer.updates.filter(patch => 'value' in patch).length;
  await click('toggleHelp');
  assert.equal(control('modelHelp').state.visible, true);
  await click('toggleHelp');
  assert.equal(control('modelHelp').state.visible, false);
  await click('refreshModel');
  assert.match(control('globalStatus').state.text, /已刷新/);
  await controller.open('second-instance');
  assert.equal(shows(), 2);
  assert.equal(controller.state().windowGeneration, 1);
  assert.equal(composer.updates.filter(patch => 'value' in patch).length, writes);
  assert.equal(composer.state.value, draft);
  t.mock.timers.tick(500);
  await waitFor(() => /已保存/.test(control('draftStatus').state.text));
  await controller.close();
  const history = await events();
  assert.deepEqual(history.filter(e => e.type === 'conversation.draft').map(e => e.payload.draft), [draft]);
  assert.equal(history.some(e => e.type.startsWith('request.')), false);
  assert.equal(requests(), 0);
});

test('failed draft write blocks switching and guarded quit, then recovers and survives a cold reopen', async () => {
  const file = memoryFile();
  const {controller, control, click, composer, input, shows} = await offlineAssistant(file);
  const id = controller.state().selectedConversationId;
  const write = file.writeJSON;
  file.writeJSON = async (path, event) => {
    if (event.type === 'conversation.draft') throw new Error('disk full');
    return write(path, event);
  };
  await input('第一份\n未发送 🙂\n');
  await click('newConversation');
  assert.equal(controller.state().selectedConversationId, id);
  assert.equal((await controller.close()).open, true);
  assert.ok(shows() > 1, 'a tray quit failure must reveal the hidden window');
  assert.match(control('draftStatus').state.text, /未保存|保存失败/);
  assert.equal(composer.state.value, '第一份\n未发送 🙂\n');
  file.writeJSON = write;
  await click('saveDraft');
  assert.match(control('draftStatus').state.text, /已保存/);
  assert.doesNotMatch(control('globalStatus').state.text, /保存失败|界面错误/);
  assert.equal(controller.state().lastError, null);
  assert.equal((await controller.close()).open, false);
  const reopened = await offlineAssistant(file);
  assert.equal(reopened.controller.state().selectedConversationId, id);
  assert.equal(reopened.composer.state.value, '第一份\n未发送 🙂\n');
  await reopened.controller.close();
});

test('blur and rapid new clicks cannot duplicate or transfer a draft; archive and restore preserve it', async () => {
  const {controller, control, click, composer, input, events} = await offlineAssistant();
  const first = controller.state().selectedConversationId;
  control('titleInput').state.value = '   ';
  await control('titleInput').emit('input');
  await click('renameConversation');
  assert.match(control('globalStatus').state.text, /标题/);
  control('titleInput').state.value = '  标题甲  ';
  await click('renameConversation');
  assert.equal(control('titleInput').state.value, '标题甲');
  await input('草稿甲');
  await Promise.all([composer.emit('change'), click('newConversation'), click('newConversation')]);
  assert.equal(control('recentCount').state.text, '2');
  assert.equal(composer.state.value, '');
  await input('草稿乙');
  await click('archiveConversation');
  assert.equal(controller.state().selectedConversationId, first);
  assert.equal(composer.state.value, '草稿甲');
  await click('archived0');
  assert.equal(composer.state.value, '草稿乙');
  await click('deleteConversation');
  assert.match(control('deleteConversation').state.text, /确认/);
  await controller.open('tray-primary');
  assert.doesNotMatch(control('deleteConversation').state.text, /确认/);
  await controller.close();
  const history = await events();
  assert.deepEqual(history.filter(e => e.type === 'conversation.draft').map(e => e.payload.draft), ['草稿甲', '草稿乙']);
  assert.equal(history.some(e => e.type.startsWith('request.')), false);
});

test('late draft writes do not clobber a subsequent edit, including reverting to empty', async () => {
  const file = memoryFile();
  const {controller, click, input, composer, control, events} = await offlineAssistant(file);
  const write = file.writeJSON;
  const started = deferred(), release = deferred();
  file.writeJSON = async (path, event) => {
    started.resolve();
    await release.promise;
    return write(path, event);
  };
  await input('旧草稿');
  const saving = click('saveDraft');
  await started.promise;
  await input('');
  release.resolve();
  await saving;
  assert.equal(composer.state.value, '');
  assert.doesNotMatch(control('draftStatus').state.text, /已保存/);
  await click('send');
  assert.match(control('draftStatus').state.text, /请输入/);
  await controller.close();
  const history = await events();
  assert.deepEqual(history.filter(e => e.type === 'conversation.draft').map(e => e.payload.draft), ['旧草稿', '']);
  assert.equal(history.some(e => e.type.startsWith('request.')), false);
});

test('a failed composer read cannot erase a saved draft or leave a stale error after retry', async () => {
  const {controller, click, input, composer, control, events} = await offlineAssistant();
  await input('只保存在本机');
  await click('saveDraft');
  const get = composer.getState;
  composer.getState = async () => ({value: null});
  assert.equal((await controller.close()).open, true);
  assert.match(control('draftStatus').state.text, /无法读取/);
  composer.getState = get;
  await click('saveDraft');
  assert.equal(controller.state().lastError, null);
  await controller.close();
  assert.deepEqual((await events()).filter(e => e.type === 'conversation.draft').map(e => e.payload.draft), ['只保存在本机']);
});

test('transient show failure reuses the mounted main window and protects the in-memory draft', async () => {
  let attempt = 0;
  const {controller, input, composer} = await offlineAssistant(memoryFile(), {
    onShow() { if (++attempt === 2) throw new Error('temporary window failure'); },
  });
  await input('继续编辑');
  await controller.open('tray-primary');
  assert.equal(controller.state().windowGeneration, 1);
  assert.equal(composer.state.value, '继续编辑');
  await controller.close();
});

test('unexpected window destruction preserves pending input without reading a closed control', async () => {
  let window;
  const file = memoryFile();
  const {controller, composer, input} = await offlineAssistant(file, {onCreate(_, handle) { window = handle; }});
  await input('尚未触发计时器');
  composer.getState = async () => { throw new Error('closed control'); };
  window.control = () => { throw new Error('closed window'); };
  await window.close();
  await waitFor(() => !controller.state().open);
  assert.equal(controller.state().lastError, null);
  const next = await offlineAssistant(file);
  assert.equal(next.composer.state.value, '尚未触发计时器');
  await next.controller.close();
});

function placementController(displays, onCreate, os = 'windows', getPos = () => ({x: -10, y: 32})) {
  return Controller.create({
    ui: createFakeUI({onCreate}), file: memoryFile(), appDataRoot: '/data',
    execution: {id: 'placement-test', workdir: '/data', scriptDir: '/bundle/assistant'},
    taskService: taskService([]), mainWindowId: 'assistant-main',
    system: {getPlatformInfo: () => ({os})}, screen: {getDisplays: () => displays},
    mouse: {getPos},
    llm: {getCapabilities: () => ({supported: false})}, agent: {getCapabilities: () => ({supported: false})},
  });
}

test('Windows assistant fits the active logical display and preserves larger layouts', async () => {
  const primary = {x: 0, y: 0, width: 1920, height: 1080, isPrimary: true};
  const small = {x: -900, y: 0, width: 900, height: 640, pixelWidth: 1350, pixelHeight: 960};
  for (const [displays, os, expected] of [
    [[{width: 1024, height: 768}], 'windows', [1024, 720]],
    [[primary, small], 'windows', [900, 640]],
    [[primary], 'windows', [1040, 720]],
    [[small], 'darwin', [1040, 720]],
  ]) {
    const positions = [];
    const controller = placementController(displays, spec => positions.push(spec.position), os);
    await controller.open('startup');
    await controller.open('repeat');
    await controller.close();
    assert.equal(positions.length, 1);
    assert.equal(positions[0].display, 'active');
    assert.deepEqual(positions[0].size, {width: expected[0], height: expected[1]});
  }
});

test('Windows assistant leaves display selection to the host when the cursor is unavailable', async () => {
  const displays = [{width: 1920, height: 1080}, {width: 960, height: 720}];
  const controller = placementController(displays, spec => assert.equal(spec.position.display, 'active'),
    'windows', () => { throw new Error('cursor unavailable'); });
  await controller.open('startup');
  await controller.close();
});

test('Windows assistant retries only work-area overflow, retaining the same window identity', async () => {
  const attempts = [];
  const controller = placementController([{width: 1024, height: 768}], spec => {
    assert.equal(spec.id, 'assistant-main');
    const {width, height} = spec.position.size;
    attempts.push({width, height});
    if (width > 960 || height > 678) {
      throw Object.assign(new Error('createWindow: INVALID_SPEC: window does not fit display work area'), {code: 'INVALID_SPEC'});
    }
  });
  await controller.open('startup');
  assert.equal(controller.state().windowGeneration, 1);
  assert.equal(attempts.length, 2);
  await controller.close();
  for (const code of ['UI_DRIVER_FAILURE', 'INVALID_SPEC']) {
    let calls = 0;
    const failure = Object.assign(new Error('other window failure'), {code});
    const broken = placementController([], () => { calls++; throw failure; });
    await assert.rejects(broken.open('startup'), error => error === failure);
    assert.equal(calls, 1);
  }
});

test('actual Controller render updates supported message rows immediately and exposes trusted preview/confirmation controls', async () => {
  const ui = createFakeUI();
  const executions = [];
  const controller = Controller.create({
    ui,
    file: memoryFile(),
    appDataRoot: '/data',
    execution: {id: 'app-test', workdir: '/data', scriptDir: '/bundle/opendesk'},
    taskService: taskService(executions),
    llm: {getCapabilities: () => ({supported: true, configured: true}), async generate() { return {data: '普通回复'}; }},
    agent: {getCapabilities: () => ({supported: false, configured: false})},
  });
  await controller.open('test');
  const composer = ui.controls.get('composer');
  composer.state.value = '打开 Calculator，计算 25 × 4 + 10';
  await ui.controls.get('send').emit('click');

  await waitFor(() => ui.controls.get('confirmTask').state.visible === true);
  assert.match(ui.controls.get('messageRow1').state.text, /打开 Calculator/);
  assert.match(ui.controls.get('messageRow0').state.text, /正在生成回复/);
  assert.match(ui.controls.get('messageTranscript').state.text, /打开 Calculator/);
  assert.match(ui.controls.get('taskStatus').state.text, /确认前不会启动新的业务 Execution/);
  assert.match(ui.controls.get('taskPreview').state.text, /可信预览/);
  assert.equal(executions.length, 0);

  await ui.controls.get('confirmTask').emit('click');
  await waitFor(() => executions.length === 1 && /真实显示区结果：110/.test(ui.controls.get('messageRow0').state.text));
  assert.match(ui.controls.get('messageTranscript').state.text, /真实显示区结果：110/);
  assert.doesNotMatch(ui.controls.get('messageTranscript').state.text, /\[completed\]/);
  assert.equal(Object.isFrozen(executions[0].value), true);
  assert.equal(ui.controls.get('taskPreview').state.visible, false);

  composer.state.value = '普通聊天问题';
  await ui.controls.get('send').emit('click');
  await waitFor(() => /普通回复/.test(ui.controls.get('messageRow0').state.text));
  assert.equal(executions.length, 1, 'ordinary chat must not reach the Calculator executor');
  await controller.close();
});

test('natural-language entry creates a trusted task preview without exposing task setup controls', async () => {
  const ui = createFakeUI();
  const controller = Controller.create({
    ui,
    file: memoryFile(),
    appDataRoot: '/data',
    execution: {id: 'app-test', workdir: '/data', scriptDir: '/bundle/opendesk'},
    taskService: taskService([]),
    llm: {getCapabilities: () => ({supported: true, configured: true}), async generate() { return {data: 'unused'}; }},
    agent: {getCapabilities: () => ({supported: false, configured: false})},
  });
  await controller.open('test');

  ui.controls.get('composer').state.value = '打开 Calculator，计算 25 × 4 + 10';
  await ui.controls.get('send').emit('click');

  await waitFor(() => ui.controls.get('confirmTask').state.visible === true);
  assert.equal(ui.controls.has('taskIntent'), false);
  assert.equal(ui.controls.has('assetKind'), false);
  await controller.close();
});

test('assistant rendering only sends fields supported by ControlHandle.update', async () => {
  const ui = createFakeUI();
  const controller = Controller.create({
    ui,
    file: memoryFile(),
    appDataRoot: '/data',
    execution: {id: 'app-test', workdir: '/data', scriptDir: '/bundle/opendesk'},
    taskService: taskService([]),
    llm: {getCapabilities: () => ({supported: true, configured: true}), async generate() { return {data: '回复'}; }},
    agent: {getCapabilities: () => ({supported: false, configured: false})},
  });
  await controller.open('test');
  assert.deepEqual(ui.invalidPatches, []);
  assert.equal(ui.controls.get('recentDelete0').state.text, '删除');
  assert.equal(ui.controls.get('deleteConversation').state.text, '删除当前对话');
  await controller.close();
});

test('a real-time Custom UI control update failure is surfaced in the assistant window, not only logged', async () => {
  const ui = createFakeUI({failOnceFor: 'messageRow1'});
  const logs = [];
  const controller = Controller.create({
    ui,
    file: memoryFile(),
    appDataRoot: '/data',
    execution: {id: 'app-test', workdir: '/data', scriptDir: '/bundle/opendesk'},
    taskService: taskService([]),
    logger: {error: value => logs.push(value), log() {}},
    llm: {getCapabilities: () => ({supported: true, configured: true}), async generate() { return {data: '回复'}; }},
    agent: {getCapabilities: () => ({supported: false, configured: false})},
  });
  await controller.open('test');
  ui.controls.get('composer').state.value = '普通聊天问题';
  await ui.controls.get('send').emit('click');
  await waitFor(() => ui.controls.get('globalStatus').updates.some(patch => /界面错误：render:messageRow1/.test(patch.text || '')));
  assert.ok(logs.some(value => /render:messageRow1/.test(value)));
  await controller.close();
});

test('Windows uses one editable conversation title and retains the native assistant name', async () => {
  for (const os of ['windows', 'darwin']) {
    let page;
    const controller = placementController([{width: 1280, height: 800}], spec => { page = spec; }, os);
    await controller.open('startup');
    await controller.close();
    assert.equal(page.title, 'OpenDesk · AI 助手');
    assert.equal(page.content.html.includes('<strong>AI 助手</strong>'), os === 'darwin');
    assert.equal(page.content.html.includes('id="currentTitle"'), os === 'darwin');
    assert.equal(page.content.html.match(/id="titleInput"/g).length, 1);
    assert.match(page.content.html, /id="titleInput"[^>]+aria-label="对话标题"/);
    for (const id of ['newConversation', 'renameConversation', 'archiveConversation', 'deleteConversation']) {
      assert.ok(page.content.html.includes('id="' + id + '"'));
    }
  }
});
