'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..', '..');
const controllerFile = path.join(repo, 'apps/opendesk/flow-runner/controller.js');
vm.runInThisContext(fs.readFileSync(controllerFile, 'utf8'), {filename: controllerFile});
const Runner = globalThis.OpenDeskFlowRunner;

function FileAPI(overrides = {}) {
  const api = {
    join: path.join,
    path: value => path.resolve(value),
    stat(p) {
      try {
        const stat = fs.statSync(p);
        return {type: stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other'};
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    listDir: p => fs.readdirSync(p),
    read: p => fs.readFileSync(p, 'utf8'),
    write(p, content) {
      fs.mkdirSync(path.dirname(p), {recursive: true});
      fs.writeFileSync(p, content);
    },
    ensureDir: p => fs.mkdirSync(p, {recursive: true}),
    remove: p => fs.unlinkSync(p),
  };
  return Object.assign(api, overrides);
}

function FakeUI() {
  const windows = [];
  return {
    windows,
    async createWindow(spec) {
      const controls = new Map();
      const listeners = new Map();
      const window = {
        spec,
        controls,
        shown: false,
        hidden: false,
        closed: false,
        control(id) {
          if (!controls.has(id)) {
            const state = {};
            const handlers = {};
            controls.set(id, {
              id,
              state,
              handlers,
              on(type, callback) { handlers[type] = callback; },
              async update(patch) { Object.assign(state, patch); return {id, ...state}; },
              async getState() { return {id, ...state}; },
            });
          }
          return controls.get(id);
        },
        on(type, callback) { listeners.set(type, callback); },
        showCount: 0,
        async show() { this.shown = true; this.hidden = false; this.showCount++; },
        async getState() { return {visible: this.shown && !this.closed}; },
        async hide() { this.hidden = true; this.shown = false; },
        async close() {
          if (this.closed) return;
          this.closed = true;
          const callback = listeners.get('close');
          if (callback) callback({type: 'close'});
        },
      };
      windows.push(window);
      return window;
    },
  };
}

function ToolbarCapture() {
  let current = null;
  class FakeToolbar {
    constructor(spec) {
      current = this;
      this.spec = spec;
      this.id = 'flow-runner-test-toolbar';
      this.buttons = new Map();
      this.labels = new Map();
      this.handlers = new Map();
      this.closed = false;
      this.closedPromise = new Promise(resolve => { this.resolveClosed = resolve; });
    }
    addButton(id, label, icon, callback) { this.buttons.set(id, {id, label, icon, callback, disabled: false}); }
    addLabel(id, text, options) { this.labels.set(id, {id, text, ...(options || {})}); }
    async updateButton(id, patch) { Object.assign(this.buttons.get(id), patch); }
    async updateLabel(id, patch) { Object.assign(this.labels.get(id), patch); }
    on(type, callback) { this.handlers.set(type, callback); }
    onError(callback) { this.errorHandler = callback; }
    async show() { return {bounds: null}; }
    waitUntilClosed() { return this.closedPromise; }
    async close() {
      if (this.closed) return;
      this.closed = true;
      const callback = this.handlers.get('close');
      if (callback) callback({type: 'close'});
      this.resolveClosed();
    }
  }
  return {FakeToolbar, current: () => current};
}

async function waitFor(predicate, message = 'condition') {
  for (let i = 0; i < 50; i++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail(`timed out waiting for ${message}`);
}

async function fixture(options = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-runner-'));
  const runnableRoot = path.join(temp, 'recipes');
  if (options.createRoot !== false) fs.mkdirSync(runnableRoot, {recursive: true});
  const scriptNames = options.scriptNames === undefined ? ['a.js'] : options.scriptNames;
  if (options.createRoot !== false) {
    for (const name of scriptNames) fs.writeFileSync(path.join(runnableRoot, name), `// ${name}\n`);
    if (options.order) {
      fs.writeFileSync(path.join(runnableRoot, '.opendesk-runner.json'), JSON.stringify({schemaVersion: 1, order: options.order}));
    }
  }
  const ui = FakeUI();
  const toolbarCapture = ToolbarCapture();
  const calls = [];
  const confirmations = [];
  const command = options.command || {
    async run(executable, args, commandOptions) {
      calls.push({executable, args, options: commandOptions});
      return {exitCode: 0, stdout: '', stderr: ''};
    },
  };
  const app = Runner.createApp({
    runnableRoot,
    flowCatalog: options.flowCatalog === true,
    managedRunnableRoot: options.managedRunnableRoot !== false,
    openListOnStart: options.openListOnStart !== false,
    hideListOnClose: options.hideListOnClose === true,
    openRuntimeLog: options.openRuntimeLog,
    openPermissions: options.openPermissions,
    failureFeedback: options.failureFeedback,
    file: options.file || FileAPI(),
    command,
    execution: {workdir: temp},
    system: {getExecutablePath: () => '/fake/opendesk', getPlatformInfo: () => ({os: options.os || 'darwin'})},
    ui,
    dialog: options.dialog || {
      async confirm(spec) {
        confirmations.push(spec);
        return false;
      },
    },
    FloatingWindow: toolbarCapture.FakeToolbar,
    AbortController,
    logger: {log() {}, error() {}},
  });
  const appRun = app.run();
  const toolbar = toolbarCapture.current();
  if (options.openListOnStart !== false) {
    await waitFor(() => ui.windows.length > 0 && app.state().loading === false, 'startup list');
  }
  async function cleanup() {
    await toolbar.close();
    await appRun;
    fs.rmSync(temp, {recursive: true, force: true});
  }
  return {temp, runnableRoot, ui, toolbar, calls, confirmations, app, appRun, cleanup};
}

async function click(window, id) {
  const control = window.control(id);
  assert.equal(typeof control.handlers.click, 'function', `${id} should have a click handler`);
  return control.handlers.click({type: 'click'});
}

test('persistent Runtime Log returns focus only to its visible main-window trigger', async () => {
  let restoreFocus;
  const f = await fixture({
    scriptNames: [],
    openListOnStart: false,
    hideListOnClose: true,
    openRuntimeLog(restore) { restoreFocus = restore; },
  });
  try {
    const main = await f.app.prepareList();
    await main.show();
    assert.ok(main.spec.content.html.includes('<button id="openRuntimeLog" data-opendesk-dialog-focus>运行日志</button>'));
    await click(main, 'openRuntimeLog');
    const shows = main.showCount;
    await restoreFocus();
    assert.equal(main.showCount, shows + 1);
    await click(main, 'closeList');
    await restoreFocus();
    assert.equal(main.showCount, shows + 1);
  } finally {
    await f.cleanup();
  }
});

test('execution failure exposes direct permission remediation without disabling Runtime Log', async () => {
  let permissionOpens = 0;
  let logOpens = 0;
  let rejectRun;
  const f = await fixture({
    openRuntimeLog() { logOpens++; },
    openPermissions() { permissionOpens++; },
    failureFeedback(name, error, blocked) { return {text: [name, error.message, blocked].join(' '), permission: true}; },
    command: {run() { return new Promise((_, reject) => { rejectRun = reject; }); }},
  });
  try {
    const main = f.ui.windows[0];
    assert.equal(main.control('openSystemPermissions').state.visible, false);
    const pending = click(main, 'run0');
    await waitFor(() => !!rejectRun, 'run start');
    await click(main, 'openRuntimeLog');
    rejectRun(new Error('accessibility denied'));
    await pending;
    assert.match(main.control('flowRunnerStatus').state.text, /a\.js accessibility denied false/);
    assert.equal(main.control('openSystemPermissions').state.visible, true);
    await click(main, 'openSystemPermissions');
    assert.equal(permissionOpens, 1);
    await click(main, 'openRuntimeLog');
    assert.equal(logOpens, 2);
  } finally {
    await f.cleanup();
  }
});

async function selectAllAndRun(f) {
  const window = await f.app.openList();
  for (let index = 0; index < f.app.entries().length; index++) {
    window.control(`select${index}`).state.checked = true;
  }
  return click(window, 'runSelected');
}

test('toolbar can start without a list and defaults to the active display bottom-right corner', async () => {
  const f = await fixture({openListOnStart: false});
  try {
    assert.equal(f.ui.windows.length, 0);
    assert.deepEqual(f.toolbar.spec.position, {
      mode: 'anchor',
      horizontal: 'right',
      vertical: 'bottom',
      margin: 16,
      display: 'active',
    });
  } finally {
    await f.cleanup();
  }
});

test('prepared list stays hidden until open and reuses the same normal window after hide', async () => {
  const f = await fixture({openListOnStart: false, hideListOnClose: true});
  try {
    const prepared = await f.app.prepareList();
    assert.equal(f.ui.windows.length, 1);
    assert.equal(prepared, f.ui.windows[0]);
    assert.equal(prepared.spec.kind, 'normal');
    assert.equal(prepared.spec.alwaysOnTop, false);
    assert.equal(prepared.shown, false);
    assert.equal(f.app.state().listPrepared, true);
    assert.equal(f.app.state().listVisible, false);
    assert.equal(f.toolbar.buttons.get('list').active, false);

    const opened = await f.app.openList('tray');
    assert.equal(opened, prepared);
    assert.equal(prepared.shown, true);
    assert.equal(f.app.state().listVisible, true);
    assert.equal(f.toolbar.buttons.get('list').active, false, 'the toolbar list button now owns only the compact selector state');

    await click(prepared, 'closeList');
    assert.equal(prepared.hidden, true);
    assert.equal(f.app.state().listVisible, false);
    assert.equal(f.toolbar.buttons.get('list').active, false);

    assert.equal(await f.app.openList('reopen'), prepared);
    assert.equal(f.ui.windows.length, 1);
    assert.equal(prepared.spec.alwaysOnTop, false, 'reopening must not promote the reused list window');
  } finally {
    await f.cleanup();
  }
});

test('automation list uses compact icon controls with accessible labels', () => {
  const html = Runner.buildListHTML([{name: 'daily-report.js'}], {
    configValid: true,
    configError: '',
    loadError: null,
    loading: false,
    running: false,
    rowCapacity: 32,
    selectedEntryKeys: new Set(),
    runnableRoot: '/tmp/recipes',
    statusMessage: '',
  });

  assert.match(html, /id="name0"[^>]*data-icon="doc\.text\.fill"/);
  assert.match(html, /id="run0"[^>]*class="run icon-button"[^>]*data-icon="play\.fill"[^>]*aria-label="[^"]+"/);
  assert.match(html, /id="up0"[^>]*data-icon="square\.and\.arrow\.up"/);
  assert.match(html, /id="down0"[^>]*data-icon="square\.and\.arrow\.down"/);
  assert.match(html, /id="delete0"[^>]*class="delete icon-button"[^>]*data-icon="trash\.fill"[^>]*aria-label="删除第 1 个流程"/);
  for (const [id, icon] of [
    ['runSelected', 'play.fill'],
    ['stopRun', 'stop.fill'],
    ['openDirectory', 'folder.fill'],
    ['refresh', 'arrow.clockwise'],
    ['restoreOrder', 'arrow.counterclockwise'],
    ['closeList', 'xmark'],
  ]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*class="[^"]*icon-button[^"]*"[^>]*data-icon="${icon.replace('.', '\\.') }"[^>]*title="[^"]+"[^>]*aria-label="[^"]+"`));
  }
  assert.match(html, /id="emptyRefresh"[^>]*aria-label="空列表时刷新自动化列表"/);
  assert.match(html, /id="errorRefresh"[^>]*aria-label="加载失败后重新扫描自动化目录"/);
});

test('automation manager keeps every row and delete action in fixed grid cells while controls update', async () => {
  const f = await fixture({scriptNames: ['a.js', 'b.js']});
  try {
    const window = f.ui.windows[0];
    const html = window.spec.content.html;
    const css = window.spec.content.css;

    assert.match(html, /<div id="listHeader" class="list-header">/);
    assert.match(html, /<div id="row0" class="list-row">[\s\S]*id="select0"[\s\S]*id="delete0"[\s\S]*<\/div>/);
    assert.match(html, /<div id="row1" class="list-row">[\s\S]*id="select1"[\s\S]*id="delete1"[\s\S]*<\/div>/);
    assert.match(css, /\.list-header,\.list-row\{display:grid;grid-template-columns:26px 34px minmax\(0,1fr\) 34px 34px 34px 34px/);
    assert.match(css, /\.select\{grid-column:1/);
    assert.match(css, /\.index\{grid-column:2/);
    assert.match(css, /\.name\{grid-column:3/);
    assert.match(css, /\.run\{grid-column:4/);
    assert.match(css, /\.up\{grid-column:5/);
    assert.match(css, /\.down\{grid-column:6/);
    assert.match(css, /\.delete\{grid-column:7/);
    assert.equal(window.control('row0').state.visible, true);
    assert.equal(window.control('row1').state.visible, true);
  } finally {
    await f.cleanup();
  }
});

test('compact selector presents current selection and makes overflow discoverable without changing its five-row layout', () => {
  const html = Runner.buildCompactSelectorHTML([
    {name: 'a.js'}, {name: 'b.js'}, {name: 'c.js'},
    {name: 'd.js'}, {name: 'e.js'}, {name: 'f.js'},
  ], 'b.js');

  assert.match(html, /当前流程<\/span><strong>b\.js<\/strong><span class="compact-count">共 6 个流程 · 可滚动查看/);
  assert.match(html, /class="compact-list has-overflow"/);
  assert.match(html, /class="compact-entry selected"[^>]*aria-pressed="true"/);
  assert.doesNotMatch(html, /<p class="compact-title">选择流程<\/p>/);
});

test('automation list keeps Runtime-hidden icon and grid controls out of layout', async () => {
  const f = await fixture({scriptNames: ['a.js']});
  try {
    const window = f.ui.windows[0];
    assert.match(window.spec.content.css, /\[hidden\]\{display:none!important\}/);
    for (const id of ['emptyState', 'emptyOpenDirectory', 'emptyRefresh', 'errorRefresh']) {
      assert.equal(window.control(id).state.visible, false, `${id} must stay hidden in the ready layout`);
    }
    // Neither bridge needs a patch for an unused slot that starts hidden.
    assert.match(window.spec.content.css, /\.is-hidden,\[hidden\]\{display:none!important\}/);
    for (const id of ['row1', 'select1', 'index1', 'name1', 'run1', 'up1', 'down1', 'delete1']) {
      assert.match(window.spec.content.html, new RegExp('id="' + id + '" class="[^"]* is-hidden"'));
      assert.equal(window.control(id).state.visible, undefined, id);
    }
  } finally {
    await f.cleanup();
  }
});

test('empty startup still creates the main list page with legal empty actions', async () => {
  const f = await fixture({scriptNames: []});
  try {
    assert.equal(f.ui.windows.length, 1);
    const window = f.ui.windows[0];
    assert.equal(window.shown, true);
    assert.equal(f.app.state().viewState, 'empty');
    assert.equal(f.app.state().selectedEntryKey, null);
    assert.equal(f.toolbar.buttons.get('run').disabled, true);
    assert.equal(f.toolbar.buttons.get('stop').disabled, true);
    assert.equal(window.control('runSelected').state.disabled, true);
    assert.equal(window.control('refresh').state.disabled, false);
    assert.equal(window.control('openDirectory').state.disabled, false);
    assert.equal(window.control('emptyTitle').state.visible, true);
    assert.equal(window.control('emptyRefresh').state.visible, true);
    assert.match(window.spec.content.html, /暂无可运行的流程/);
  } finally {
    await f.cleanup();
  }
});

test('empty refreshes to ready in the same window', async () => {
  const f = await fixture({scriptNames: []});
  try {
    const window = f.ui.windows[0];
    fs.writeFileSync(path.join(f.runnableRoot, 'a.js'), '// a\n');
    assert.equal(await click(window, 'refresh'), true);
    assert.equal(f.ui.windows.length, 1);
    assert.equal(f.ui.windows[0], window);
    assert.equal(f.app.state().viewState, 'ready');
    assert.deepEqual(f.app.entries().map(entry => entry.name), ['a.js']);
    assert.equal(f.app.state().selectedEntryKey, 'a.js');
    assert.equal(window.control('emptyTitle').state.visible, false);
    assert.equal(window.control('name0').state.text, 'a.js');
    assert.equal(window.control('name0').state.visible, true);
    assert.equal(f.toolbar.buttons.get('run').disabled, false);
  } finally {
    await f.cleanup();
  }
});

test('App Mode list close hides and reopens the same main window', async () => {
  const f = await fixture({hideListOnClose: true});
  try {
    const window = f.ui.windows[0];
    await click(window, 'closeList');
    assert.equal(window.hidden, true);
    assert.equal(window.closed, false);

    await f.app.openList('reopen');
    assert.equal(f.ui.windows.length, 1);
    assert.equal(f.ui.windows[0], window);
    assert.equal(window.shown, true);
    assert.equal(window.hidden, false);
  } finally {
    await f.cleanup();
  }
});

test('App Mode recreates a list destroyed by the native host even when the footer normally hides it', async () => {
  const f = await fixture({hideListOnClose: true});
  try {
    const original = f.ui.windows[0];
    await original.close();
    const replacement = await f.app.openList();
    assert.notEqual(replacement, original);
    assert.equal(f.ui.windows.length, 2);
    assert.equal(replacement.shown, true);
    await click(replacement, 'closeList');
    assert.equal(replacement.hidden, true);
    assert.equal(await f.app.openList(), replacement);
  } finally {
    await f.cleanup();
  }
});

test('ready refreshes to empty, clears stale selection, and keeps the same window', async () => {
  const f = await fixture({scriptNames: ['a.js']});
  try {
    const window = f.ui.windows[0];
    window.control('select0').state.checked = true;
    await window.control('select0').handlers.change({type: 'change'});
    assert.deepEqual(f.app.state().selectedEntryKeys, ['a.js']);
    fs.rmSync(path.join(f.runnableRoot, 'a.js'));
    assert.equal(await click(window, 'refresh'), true);
    assert.equal(f.ui.windows.length, 1);
    assert.equal(f.app.state().viewState, 'empty');
    assert.equal(f.app.state().selectedEntryKey, null);
    assert.deepEqual(f.app.state().selectedEntryKeys, []);
    assert.equal(window.control('name0').state.visible, false);
    assert.equal(window.control('emptyTitle').state.visible, true);
    assert.equal(f.toolbar.buttons.get('run').disabled, true);
  } finally {
    await f.cleanup();
  }
});

test('row Delete requires explicit confirmation, removes the local file, and selects the next automation', async () => {
  let accepted = false;
  const confirmations = [];
  const f = await fixture({
    scriptNames: ['a.js', 'b.js'],
    dialog: {
      async confirm(spec) {
        confirmations.push(spec);
        return accepted;
      },
    },
  });
  try {
    const window = f.ui.windows[0];
    assert.equal(await click(window, 'delete0'), false);
    assert.equal(fs.existsSync(path.join(f.runnableRoot, 'a.js')), true);
    assert.equal(confirmations[0].defaultAction, 'cancel');
    assert.equal(confirmations[0].confirmText, '永久删除');
    assert.match(confirmations[0].message, /a\.js/);
    assert.match(confirmations[0].message, /不能撤销/);

    accepted = true;
    assert.equal(await click(window, 'delete0'), true);
    assert.equal(fs.existsSync(path.join(f.runnableRoot, 'a.js')), false);
    assert.deepEqual(f.app.entries().map(entry => entry.name), ['b.js']);
    assert.equal(f.app.state().selectedEntryKey, 'b.js');
    assert.equal(f.app.state().pendingDeleteKey, null);
    assert.equal(window.control('name0').state.text, 'b.js');
    assert.equal(window.control('delete0').state.disabled, false);
    assert.equal(window.control('delete1').state.visible, false);
    const config = JSON.parse(fs.readFileSync(path.join(f.runnableRoot, '.opendesk-runner.json'), 'utf8'));
    assert.deepEqual(config.order, ['b.js']);
  } finally {
    await f.cleanup();
  }
});

test('row Delete uninstalls a Flow without removing its independent business data', async () => {
  const installId = 'flow-' + 'd'.repeat(32);
  const calls = [];
  const catalog = JSON.stringify({
    ok: true,
    result: {flows: [{installId, name: 'Daily Export', state: 'ready'}]},
  });
  const f = await fixture({
    flowCatalog: true,
    scriptNames: [],
    dialog: {confirm: async () => true},
    command: {
      async run(executable, args, options) {
        calls.push({executable, args, options});
        if (args[0] === 'flow' && args[1] === 'list') {
          return {exitCode: 0, stdout: catalog, stderr: ''};
        }
        if (args[0] === 'flow' && args[1] === 'uninstall') {
          return {exitCode: 0, stdout: JSON.stringify({ok: true, result: {installId}}), stderr: ''};
        }
        throw new Error(`unexpected command: ${args.join(' ')}`);
      },
    },
  });
  try {
    const window = f.ui.windows[0];
    assert.equal(await click(window, 'delete0'), true);
    const uninstall = calls.find(call => call.args[0] === 'flow' && call.args[1] === 'uninstall');
    assert.deepEqual(uninstall.args, ['flow', 'uninstall', installId]);
    assert.equal(uninstall.args.includes('--remove-data'), false);
    assert.deepEqual(f.app.entries(), []);
    assert.equal(f.app.state().viewState, 'empty');
    assert.equal(f.app.state().selectedEntryKey, null);
    assert.equal(window.control('emptyTitle').state.visible, true);
  } finally {
    await f.cleanup();
  }
});

test('empty run guard is safe even when invoked at controller level', async () => {
  const f = await fixture({scriptNames: []});
  try {
    assert.deepEqual(await f.app.requestRun([], 'test'), {status: 'empty', completed: 0, total: 0});
    assert.deepEqual(await f.app.requestRun(undefined, 'test'), {status: 'empty', completed: 0, total: 0});
    assert.equal(f.calls.length, 0);
  } finally {
    await f.cleanup();
  }
});

test('scan error is distinct from legal empty', async () => {
  const f = await fixture({createRoot: false, managedRunnableRoot: false, scriptNames: []});
  try {
    assert.equal(f.app.state().viewState, 'error');
    assert.equal(f.app.state().entryCount, 0);
    assert.equal(f.app.state().loadError.code, 'RUNNABLE_ROOT_NOT_FOUND');
    const window = f.ui.windows[0];
    assert.equal(window.control('emptyTitle').state.visible, false);
    assert.equal(window.control('errorTitle').state.visible, true);
    assert.equal(f.toolbar.buttons.get('run').disabled, true);
  } finally {
    await f.cleanup();
  }
});

test('managed default script root is created and becomes legal empty', async () => {
  const f = await fixture({createRoot: false, managedRunnableRoot: true, scriptNames: []});
  try {
    assert.equal(fs.statSync(f.runnableRoot).isDirectory(), true);
    assert.equal(f.app.state().viewState, 'empty');
    assert.equal(f.app.state().loadError, null);
  } finally {
    await f.cleanup();
  }
});

test('Stop immediately after Run cancels before Command.run can start', async () => {
  const f = await fixture({openListOnStart: false});
  try {
    const pending = f.toolbar.buttons.get('run').callback();
    const stopped = await f.toolbar.buttons.get('stop').callback();
    const outcome = await pending;
    assert.equal(stopped, true);
    assert.deepEqual(outcome, {status: 'canceled', completed: 0, total: 1});
    assert.equal(f.calls.length, 0);
    assert.equal(f.app.state().running, false);
  } finally {
    await f.cleanup();
  }
});

test('Stop aborts an in-flight child and prevents the remaining selected queue', async () => {
  let firstSignal;
  let started = 0;
  const command = {
    run(executable, args, options) {
      started++;
      firstSignal = options.signal;
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('canceled'), {code: 'CANCELED'})), {once: true});
      });
    },
  };
  const f = await fixture({scriptNames: ['a.js', 'b.js'], command});
  try {
    const pending = selectAllAndRun(f);
    for (let i = 0; i < 20 && started === 0; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(started, 1);
    assert.ok(firstSignal);
    assert.equal(await f.toolbar.buttons.get('stop').callback(), true);
    const outcome = await pending;
    assert.equal(firstSignal.aborted, true);
    assert.deepEqual(outcome, {status: 'canceled', completed: 0, total: 2});
    assert.equal(started, 1);
  } finally {
    await f.cleanup();
  }
});

test('list keeps Stop visible and wired while its Floating Toolbar is covered', async () => {
  let started = 0;
  const command = {
    run(executable, args, options) {
      started++;
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('canceled'), {code: 'CANCELED'})), {once: true});
      });
    },
  };
  const f = await fixture({command});
  try {
    const window = f.ui.windows[0];
    const pending = click(window, 'run0');
    for (let i = 0; i < 20 && started === 0; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(started, 1);
    assert.equal(window.control('stopRun').state.disabled, false);
    assert.equal(await click(window, 'stopRun'), true);
    assert.deepEqual(await pending, {status: 'canceled', completed: 0, total: 1});
    assert.equal(window.control('stopRun').state.disabled, true);
  } finally {
    await f.cleanup();
  }
});

test('Run Selected follows current list order and gives each child a distinct log directory', async () => {
  const f = await fixture({scriptNames: ['a.js', 'b.js'], order: ['b.js', 'a.js']});
  try {
    const outcome = await selectAllAndRun(f);
    assert.deepEqual(outcome, {status: 'succeeded', completed: 2, total: 2});
    assert.deepEqual(f.calls.map(call => path.basename(call.args[1])), ['b.js', 'a.js']);
    assert.equal(f.calls[0].options.signal, f.calls[1].options.signal);
    const firstLog = f.calls[0].args[f.calls[0].args.indexOf('-log-dir') + 1];
    const secondLog = f.calls[1].args[f.calls[1].args.indexOf('-log-dir') + 1];
    assert.notEqual(firstLog, secondLog);
  } finally {
    await f.cleanup();
  }
});

test('queue is fail-fast after the first child failure', async () => {
  let calls = 0;
  const command = {
    async run() {
      calls++;
      throw Object.assign(new Error('fixture failed'), {code: 'EXIT_NONZERO', exitCode: 9});
    },
  };
  const f = await fixture({scriptNames: ['a.js', 'b.js'], command});
  try {
    const outcome = await selectAllAndRun(f);
    assert.equal(outcome.status, 'failed');
    assert.equal(outcome.completed, 0);
    assert.equal(outcome.failedEntry, 'a.js');
    assert.equal(calls, 1);
  } finally {
    await f.cleanup();
  }
});

test('a canceled run fully releases state so a later run can start', async () => {
  let calls = 0;
  const command = {
    async run() {
      calls++;
      return {exitCode: 0, stdout: '', stderr: ''};
    },
  };
  const f = await fixture({command, openListOnStart: false});
  try {
    const first = f.toolbar.buttons.get('run').callback();
    assert.equal(await f.toolbar.buttons.get('stop').callback(), true);
    assert.equal((await first).status, 'canceled');
    assert.equal(f.app.state().running, false);
    const second = await f.toolbar.buttons.get('run').callback();
    assert.deepEqual(second, {status: 'succeeded', completed: 1, total: 1});
    assert.equal(calls, 1);
  } finally {
    await f.cleanup();
  }
});

test('Run stays owned until final UI cleanup settles, then the next run owns Stop', async () => {
  const f = await fixture({openListOnStart: false});
  let releaseCleanup;
  let cleanupEntered;
  const entered = new Promise(resolve => { cleanupEntered = resolve; });
  const cleanup = new Promise(resolve => { releaseCleanup = resolve; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const updateButton = f.toolbar.updateButton.bind(f.toolbar);
    let delayCleanup = true;
    let started = false;
    let sawBusy = false;
    f.toolbar.updateButton = async (id, patch) => {
      if (started && id === 'run' && patch.disabled) sawBusy = true;
      if (delayCleanup && sawBusy && id === 'run' && !patch.disabled && !f.app.state().activeRun) {
        delayCleanup = false;
        cleanupEntered();
        await cleanup;
      }
      return updateButton(id, patch);
    };
    started = true;
    const first = f.toolbar.buttons.get('run').callback();
    const stop = f.app.stopRun();
    await entered;
    assert.equal(f.app.state().running, true, 'pending final UI cleanup must retain run ownership');
    assert.equal(f.toolbar.buttons.get('run').callback(), first, 'a repeated Run must join cleanup');
    releaseCleanup();
    assert.equal(await stop, true);
    assert.equal((await first).status, 'canceled');
    assert.equal(f.app.state().activeRun, null);
    assert.equal(f.app.state().running, false);
    const second = f.toolbar.buttons.get('run').callback();
    assert.equal(f.app.state().activeRun.canceled, false);
    assert.equal(await f.app.stopRun(), true);
    assert.equal((await second).status, 'canceled');
    assert.deepEqual(await f.toolbar.buttons.get('run').callback(), {status: 'succeeded', completed: 1, total: 1});
    assert.equal(f.toolbar.buttons.get('run').disabled, false);
    assert.equal(f.toolbar.buttons.get('stop').disabled, true);
    assert.equal(await f.app.stopRun(), false);
  } finally {
    releaseCleanup();
    await f.cleanup();
  }
});

test('compact selector defaults to first sorted script and keeps toolbar label in sync', async () => {
  const f = await fixture({openListOnStart: false, scriptNames: ['c.js', 'a.js', 'b.js']});
  try {
    await waitFor(
      () => f.app.state().entryCount === 3 && f.toolbar.labels.get('entry').text === 'a.js',
      'entry load and toolbar synchronization',
    );
    assert.deepEqual(f.app.entries().map(entry => entry.name), ['a.js', 'b.js', 'c.js']);
    assert.equal(f.app.state().selectedEntryKey, 'a.js');
    assert.equal(f.toolbar.labels.get('entry').text, 'a.js');
  } finally {
    await f.cleanup();
  }
});

test('compact selector changes selected script without auto-running and closes after selection', async () => {
  const f = await fixture({openListOnStart: false, scriptNames: ['a.js', 'b.js', 'c.js']});
  try {
    await f.toolbar.buttons.get('list').callback();
    assert.equal(f.app.state().selectorVisible, true);
    assert.equal(f.app.state().listVisible, false);
    const selector = f.ui.windows[0];
    assert.match(selector.spec.content.html, /当前流程<\/span><strong>a\.js<\/strong><span class="compact-count">共 3 个流程/);
    assert.match(selector.spec.content.css, /overflow-y:auto/);
    await click(selector, 'compactEntry1');
    assert.equal(f.app.state().selectedEntryKey, 'b.js');
    assert.equal(f.app.state().selectorVisible, false);
    assert.equal(f.toolbar.labels.get('entry').text, 'b.js');
    assert.equal(f.calls.length, 0);
  } finally {
    await f.cleanup();
  }
});

test('toolbar Run executes selected script rather than the first script', async () => {
  const f = await fixture({openListOnStart: false, scriptNames: ['a.js', 'b.js', 'c.js']});
  try {
    assert.equal(await f.app.selectEntry('b.js'), true);
    const outcome = await f.toolbar.buttons.get('run').callback();
    assert.deepEqual(outcome, {status: 'succeeded', completed: 1, total: 1});
    assert.equal(f.calls.length, 1);
    assert.equal(path.basename(f.calls[0].args[1]), 'b.js');
    assert.equal(f.app.state().selectedEntryKey, 'b.js');
  } finally {
    await f.cleanup();
  }
});

test('Flow Catalog entries use stable install identity, manifest display name, and explicit flow run', async () => {
  const installId = 'flow-' + 'a'.repeat(32);
  const catalog = JSON.stringify({
    ok: true,
    command: 'flow.list',
    result: {flows: [{installId, name: 'Export Orders', state: 'ready'}]},
  });
  const fCalls = [];
  const f = await fixture({
    flowCatalog: true,
    scriptNames: [],
    command: {
      async run(executable, args, options) {
        fCalls.push({executable, args, options});
        if (args[0] === 'flow' && args[1] === 'list') return {exitCode: 0, stdout: catalog, stderr: ''};
        if (args[0] === 'flow' && args[1] === 'run') return {exitCode: 0, stdout: '', stderr: ''};
        throw new Error(`unexpected command: ${args.join(' ')}`);
      },
    },
  });
  try {
    assert.deepEqual(f.app.entries().map(entry => ({name: entry.name, displayName: entry.displayName, kind: entry.kind})), [
      {name: `flow:${installId}`, displayName: 'Export Orders', kind: 'flow'},
    ]);
    assert.equal(f.app.state().selectedEntryKey, `flow:${installId}`);
    assert.equal(f.toolbar.labels.get('entry').text, 'Export Orders');
    assert.equal(fCalls.filter(call => call.args[0] === 'flow' && call.args[1] === 'run').length, 0);
    const outcome = await f.toolbar.buttons.get('run').callback();
    assert.deepEqual(outcome, {status: 'succeeded', completed: 1, total: 1});
    const flowRun = fCalls.find(call => call.args[0] === 'flow' && call.args[1] === 'run');
    assert.deepEqual(flowRun.args.slice(0, 3), ['flow', 'run', installId]);
    assert.equal(flowRun.args.includes('-script'), false);
  } finally {
    await f.cleanup();
  }
});

test('plain JS and MJS imports remain discoverable as local Flow records until explicit run', async () => {
  const installId = 'local-' + 'b'.repeat(32);
  const calls = [];
  const f = await fixture({
    flowCatalog: true,
    scriptNames: [],
    command: {
      async run(executable, args, options) {
        calls.push({executable, args, options});
        if (args[0] === 'flow' && args[1] === 'list') {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ok: true, result: {flows: [{installId, name: '本地 MJS Flow', state: 'ready', origin: 'js'}]}}),
            stderr: '',
          };
        }
        if (args[0] === 'flow' && args[1] === 'run') return {exitCode: 0, stdout: '', stderr: ''};
        throw new Error(`unexpected command: ${args.join(' ')}`);
      },
    },
  });
  try {
    assert.deepEqual(f.app.entries().map(entry => ({name: entry.name, displayName: entry.displayName})), [
      {name: `flow:${installId}`, displayName: '本地 MJS Flow'},
    ]);
    assert.equal(calls.some(call => call.args[0] === 'flow' && call.args[1] === 'run'), false);
    await f.toolbar.buttons.get('run').callback();
    assert.deepEqual(calls.find(call => call.args[0] === 'flow' && call.args[1] === 'run').args.slice(0, 3), ['flow', 'run', installId]);
  } finally {
    await f.cleanup();
  }
});

test('Runner keeps bare odpkg on the protected -script path and displays authenticated package metadata', async () => {
  const fCalls = [];
  const f = await fixture({
    flowCatalog: true,
    scriptNames: ['sealed.odpkg'],
    command: {
      async run(executable, args, options) {
        fCalls.push({executable, args, options});
        if (args[0] === 'flow' && args[1] === 'list') return {exitCode: 0, stdout: JSON.stringify({ok: true, result: {flows: []}}), stderr: ''};
        if (args[0] === 'package' && args[1] === 'inspect') {
          return {exitCode: 0, stdout: JSON.stringify({ok: true, result: {manifest: {packageId: 'protected-export'}}}), stderr: ''};
        }
        if (args[0] === '-script') return {exitCode: 0, stdout: '', stderr: ''};
        throw new Error(`unexpected command: ${args.join(' ')}`);
      },
    },
  });
  try {
    assert.equal(f.app.entries()[0].displayName, 'protected-export');
    assert.equal(f.toolbar.labels.get('entry').text, 'protected-export');
    assert.equal(fCalls.filter(call => call.args[0] === '-script').length, 0);
    const outcome = await f.toolbar.buttons.get('run').callback();
    assert.equal(outcome.status, 'succeeded');
    const runCall = fCalls.find(call => call.args[0] === '-script');
    assert(runCall, 'bare odpkg was not sent through -script');
    assert.equal(runCall.args[1].endsWith('sealed.odpkg'), true);
  } finally {
    await f.cleanup();
  }
});

test('running disables Run and compact selection while Stop remains enabled', async () => {
  let started = 0;
  let release;
  const command = {
    run() {
      started++;
      return new Promise(resolve => { release = () => resolve({exitCode: 0, stdout: '', stderr: ''}); });
    },
  };
  const f = await fixture({openListOnStart: false, scriptNames: ['a.js', 'b.js', 'c.js'], command});
  try {
    await f.app.selectEntry('b.js');
    const pending = f.toolbar.buttons.get('run').callback();
    await waitFor(() => started === 1, 'selected script run');
    assert.equal(f.toolbar.buttons.get('run').disabled, true);
    assert.equal(f.toolbar.buttons.get('stop').disabled, false);
    assert.equal(f.toolbar.buttons.get('list').disabled, true);
    assert.equal(await f.app.selectEntry('c.js'), false);
    assert.equal(f.app.state().selectedEntryKey, 'b.js');
    release();
    assert.equal((await pending).status, 'succeeded');
  } finally {
    await f.cleanup();
  }
});

test('refresh preserves selected script by name and selects the old-order successor when it disappears', async () => {
  const f = await fixture({openListOnStart: false, scriptNames: ['a.js', 'b.js', 'c.js']});
  try {
    await f.app.selectEntry('b.js');
    assert.equal(await f.app.rescan(), true);
    assert.equal(f.app.state().selectedEntryKey, 'b.js');
    fs.rmSync(path.join(f.runnableRoot, 'b.js'));
    assert.equal(await f.app.rescan(), true);
    assert.equal(f.app.state().selectedEntryKey, 'c.js');
    assert.equal(f.toolbar.labels.get('entry').text, 'c.js');
  } finally {
    await f.cleanup();
  }
});

test('Manage scripts closes compact selector and opens the existing full manager', async () => {
  const f = await fixture({openListOnStart: false, scriptNames: ['a.js', 'b.js']});
  try {
    await f.toolbar.buttons.get('list').callback();
    const selector = f.ui.windows[0];
    await click(selector, 'compactManage');
    assert.equal(f.app.state().selectorVisible, false);
    assert.equal(f.app.state().listVisible, true);
    assert.equal(f.ui.windows.length, 2);
    const manager = f.ui.windows[1];
    assert.equal(manager.shown, true);
    assert.match(manager.spec.content.html, /id="runSelected"/);
    assert.match(manager.spec.content.html, /id="restoreOrder"/);
  } finally {
    await f.cleanup();
  }
});

test('refresh that outgrows the natively hidden manager keeps it hidden', async () => {
  const f = await fixture({openListOnStart: false, hideListOnClose: true});
  try {
    const original = await f.app.openList();
    await original.hide(); // The App Mode title-bar close hides without a JS close event.
    assert.equal(f.app.state().listVisible, true);
    for (let i = 0; i < 32; i++) {
      fs.writeFileSync(path.join(f.runnableRoot, 'extra-' + i + '.js'), '');
    }
    assert.equal(await f.app.rescan(), true);
    assert.equal(original.closed, true);
    assert.equal(f.app.state().listVisible, false);
    const rebuilt = await f.app.prepareList();
    assert.equal(rebuilt.showCount, 0);
    await f.toolbar.buttons.get('list').callback();
    await click(f.ui.windows.at(-1), 'compactManage');
    assert.equal(rebuilt.showCount, 1);
  } finally {
    await f.cleanup();
  }
});

test('script-list toolbar button toggles only the compact selector', async () => {
  const f = await fixture({openListOnStart: false, scriptNames: ['a.js', 'b.js']});
  try {
    await f.toolbar.buttons.get('list').callback();
    assert.equal(f.app.state().selectorVisible, true);
    assert.equal(f.app.state().listVisible, false);
    assert.equal(f.toolbar.buttons.get('list').active, true);
    await f.toolbar.buttons.get('list').callback();
    assert.equal(f.app.state().selectorVisible, false);
    assert.equal(f.app.state().listVisible, false);
    assert.equal(f.toolbar.buttons.get('list').active, false);
  } finally {
    await f.cleanup();
  }
});

test('Windows and Darwin share the native caption, layout and initial control states', async () => {
  for (const scriptNames of [[], ['报表 & 汇总.js']]) {
    const outputs = [];
    for (const os of ['windows', 'darwin']) {
      const f = await fixture({os, scriptNames, openRuntimeLog() {}, openPermissions() {}});
      try {
        const win = f.ui.windows[0];
        const {title, content: {html, css}} = win.spec;
        assert.equal(title, 'OpenDesk — 自动化');
        assert.doesNotMatch(html, />自动化<\/strong>/);
        assert.match(html, /<header>[\s\S]*id="rootStatus"[\s\S]*id="entryCount"[\s\S]*id="openRuntimeLog"[\s\S]*<\/header>/);
        assert.equal(win.control('rootStatus').state.text, '自动化目录：' + f.runnableRoot);
        assert.equal(win.control('flowRunnerStatus').state.text, scriptNames.length ? '当前流程：报表 & 汇总.js' : '');
        const states = Array.from(win.controls, ([id, control]) => [id, control.state]);
        outputs.push({html: html.replaceAll(f.runnableRoot, '<root>'), css, states: states.filter(([id]) => id !== 'rootStatus')});
      } finally { await f.cleanup(); }
    }
    assert.deepEqual(outputs[0], outputs[1]);
  }
});

function desktopTest(name, check) {
  for (const os of ['windows', 'darwin']) test(os + ' ' + name, () => check(os));
}

desktopTest('shows one empty guide and moves directory and refresh actions on rescan', async os => {
  let logs = 0;
  const f = await fixture({os, scriptNames: [], openRuntimeLog() { logs++; }});
  try {
    const win = f.ui.windows[0];
    const {html, css} = win.spec.content;
    const state = id => win.control(id).state;
    assert.equal(html.split('暂无可运行的流程').length - 1, 1);
    assert.match(html, /class="empty-actions">\s*<button id="emptyOpenDirectory"[^>]*>打开目录<\/button>\s*<button id="emptyRefresh"[^>]*>刷新<\/button>/);
    assert.match(css, /\.empty-actions\s*\{[^}]*display:flex/);
    assert.match(css, /\.state-action[^{}]*\{[^}]*font-size:1\dpx/);
    assert.ok(state('rootStatus').text.includes(f.runnableRoot));
    assert.equal(state('entryCount').text, '0 个流程');
    assert.doesNotMatch(state('flowRunnerStatus').text, /暂无|JavaScript/);
    assert.equal(state('openDirectory').visible, false);
    assert.equal(state('refresh').visible, false);
    await click(win, 'openRuntimeLog');
    assert.equal(logs, 1);
    await click(win, 'emptyOpenDirectory');
    assert.equal(f.calls[0].executable, os === 'windows' ? 'explorer.exe' : '/usr/bin/open');
    assert.deepEqual(f.calls[0].args, [f.runnableRoot]);
    const script = path.join(f.runnableRoot, '报表.js');
    fs.writeFileSync(script, '');
    await click(win, 'emptyRefresh');
    assert.equal(state('emptyTitle').visible, false);
    assert.equal(state('emptyState').visible, false);
    assert.equal(state('emptyOpenDirectory').visible, false);
    assert.equal(state('openDirectory').visible, true);
    assert.equal(state('refresh').visible, true);
    assert.deepEqual(state('row0').classes, ['list-row']);
    assert.deepEqual(state('run0').classes, ['run', 'icon-button']);
    assert.equal(state('run0').text, '运行 报表.js');
    assert.equal(state('entryCount').text, '1 个流程');
    assert.match(state('flowRunnerStatus').text, /报表\.js/);
    fs.unlinkSync(script);
    await click(win, 'refresh');
    assert.equal(f.ui.windows.length, 1);
    assert.equal(state('row0').visible, false);
    assert.equal(state('name0').text, '');
    assert.equal(state('delete0').visible, false);
    assert.equal(state('emptyState').visible, true);
    assert.equal(state('emptyRefresh').visible, true);
    assert.equal(state('refresh').visible, false);
    assert.doesNotMatch(state('flowRunnerStatus').text, /暂无|JavaScript/);
  } finally { await f.cleanup(); }
});

desktopTest('keeps the directory and rows visible while an invalid order blocks running', async os => {
  const f = await fixture({os, order: ['a.js', 'a.js']});
  try {
    const win = f.ui.windows[0];
    const state = id => win.control(id).state;
    assert.equal(state('rootStatus').text, '自动化目录：' + f.runnableRoot);
    assert.match(state('flowRunnerStatus').text, /排序配置无效/);
    assert.equal(state('emptyState').visible, false);
    assert.equal(state('errorTitle').visible, true);
    assert.equal(state('row0').visible, true);
    assert.equal(state('run0').disabled, true);
    assert.equal(state('restoreOrder').visible, true);
    assert.equal(await click(win, 'restoreOrder'), true);
    assert.equal(state('errorTitle').visible, false);
    assert.equal(state('restoreOrder').visible, false);
    assert.equal(state('run0').disabled, false);
    assert.equal(f.calls.length, 0);
  } finally { await f.cleanup(); }
});

desktopTest('keeps long names inside a scrollable aligned grid and labels the footer', async os => {
  const name = '每日订单核对'.repeat(10) + '&汇总.js';
  const f = await fixture({os, scriptNames: [name, ...Array.from({length: 34}, (_, i) => i + '.js')]});
  try {
    const win = f.ui.windows[0];
    const {html, css} = win.spec.content;
    assert.match(html, /&amp;汇总\.js/);
    assert.equal(win.control('row34').state.visible, true);
    assert.match(css, /\.list-grid\s*\{[^}]*overflow:auto/);
    assert.match(css, /\.list-header,\s*\.list-row\s*\{[^}]*grid-template-columns:[^}]*min-width:[1-9]\d\dpx/);
    assert.match(css, /\.name\s*\{[^}]*display:block[^}]*text-overflow:ellipsis/);
    assert.match(css, /footer\s*\{[^}]*flex-wrap:wrap/);
    assert.match(css, /#stopRun:not\(:disabled\)\s*\{[^}]*background:/);
    assert.match(css, /button:focus-visible/);
    assert.doesNotMatch(css, /\\|<\/style|@\s*import|url\s*\(|image-set\s*\(/i);
    for (const [id, label] of [['colRun', '运行'], ['colUp', '上移'], ['colDown', '下移'], ['colDelete', '删除']]) {
      assert.match(html, new RegExp('id="' + id + '"[^>]*>' + label + '</p>'), id);
    }
    for (const [id, label] of [['runSelected', '运行所选'], ['stopRun', '停止'], ['openDirectory', '打开目录'], ['refresh', '刷新'], ['closeList', '关闭']]) {
      assert.match(html, new RegExp('id="' + id + '"[^>]*>' + label + '</button>'), id);
    }
  } finally { await f.cleanup(); }
});

desktopTest('updates Run and Stop before the rows, cancels the queue and allows a retry', async os => {
  let starts = 0;
  const f = await fixture({os, scriptNames: ['a.js', 'b.js'], command: {
    async run(executable, args, {signal}) {
      if (++starts > 1) return {exitCode: 0};
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('stopped')), {once: true});
      });
    },
  }});
  try {
    const win = f.ui.windows[0];
    const updates = [];
    for (const id of ['runSelected', 'stopRun', 'row0', 'row31']) {
      const control = win.control(id);
      const update = control.update.bind(control);
      control.update = patch => { updates.push(id); return update(patch); };
    }
    win.control('select0').state.checked = true;
    win.control('select1').state.checked = true;
    const pending = click(win, 'runSelected');
    await waitFor(() => starts === 1, 'first command');
    assert.deepEqual(updates.slice(0, 2).sort(), ['runSelected', 'stopRun']);
    assert.ok(!updates.includes('row31'), 'unused placeholder rows should not delay Run');
    assert.equal(win.control('runSelected').state.disabled, true);
    assert.equal(win.control('stopRun').state.disabled, false);
    assert.equal(win.control('select1').state.disabled, true);
    assert.equal(await f.app.selectEntry('b.js'), false);
    assert.match(win.control('flowRunnerStatus').state.text, /正在运行 1\/2：a\.js/);
    updates.length = 0;
    assert.equal(await click(win, 'stopRun'), true);
    assert.deepEqual(await pending, {status: 'canceled', completed: 0, total: 2});
    assert.deepEqual(updates.slice(0, 2).sort(), ['runSelected', 'stopRun']);
    assert.equal(starts, 1);
    assert.equal(win.control('stopRun').state.disabled, true);
    assert.equal(win.control('runSelected').state.disabled, false);
    assert.match(win.control('flowRunnerStatus').state.text, /已停止/);
    assert.equal((await click(win, 'run1')).status, 'succeeded');
    assert.equal(starts, 2);
  } finally { await f.cleanup(); }
});

desktopTest('selection does not run and Stop during the status update prevents launch', async os => {
  const f = await fixture({os, scriptNames: ['a.js', 'b.js']});
  try {
    const win = f.ui.windows[0];
    const status = win.control('flowRunnerStatus');
    assert.equal(await f.app.selectEntry('b.js'), true);
    assert.match(status.state.text, /当前流程：b\.js/);
    const select = win.control('select1');
    select.state.checked = true;
    await select.handlers.change();
    assert.equal(win.control('runSelected').state.disabled, false);
    assert.equal(f.calls.length, 0);
    const update = status.update.bind(status);
    let stopping;
    status.update = patch => {
      if (patch.text.startsWith('正在运行')) stopping = click(win, 'stopRun');
      return update(patch);
    };
    assert.equal((await click(win, 'runSelected')).status, 'canceled');
    assert.equal(await stopping, true);
    assert.equal(f.calls.length, 0);
    assert.equal(win.control('stopRun').state.disabled, true);
  } finally { await f.cleanup(); }
});
