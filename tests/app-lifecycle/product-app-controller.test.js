'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sourceFile = path.resolve(__dirname, '..', '..', 'apps', 'opendesk', 'app-controller.js');
vm.runInThisContext(fs.readFileSync(sourceFile, 'utf8'), {filename: sourceFile});
const ProductAppController = globalThis.OpenDeskProductAppController;

function harness(options = {}) {
  let listener = null;
  let subscriptions = 0;
  let unsubscriptions = 0;
  const flowRunnerCalls = [];
  const schedulerOpenCalls = [];
  const schedulerNewCalls = [];
  const inspectorCalls = [];
  const permissionCalls = [];
  const errors = [];
  const runtimeLogCalls = [];
  const runtimeLogTriggers = [];
  const developerCalls = [];
  const officialReferenceCalls = [];
  const appRuntime = {
    onAction(callback) {
      subscriptions++;
      listener = callback;
      return () => { unsubscriptions++; listener = null; };
    },
    quit: options.quit,
  };
  const flowRunner = {
    async activateOfficialAction(id, settings) { officialReferenceCalls.push({id, settings}); },
    async open(source) {
      flowRunnerCalls.push(source);
      if (options.rejectFlowRunnerSource === source) throw new Error('flow runner action rejected');
    },
  };
  const schedulerCenter = {
    async open(source) { schedulerOpenCalls.push(source); },
    async openCreate(source) { schedulerNewCalls.push(source); },
  };
  const inspectorLauncher = {
    async open(source) {
      inspectorCalls.push(source);
      if (options.rejectInspectorSource === source) throw new Error('inspector action rejected');
    },
  };
  const permissionsCenter = {
    async open(source) { permissionCalls.push(source); },
  };
  const about = {
    async open() {},
  };
  const controller = ProductAppController.create({
    appRuntime,
    flowRunner,
    schedulerCenter,
    inspectorLauncher,
    permissionsCenter,
    about,
    officialShell: options.officialShell,
    runtimeLog: {async open(source, trigger) { runtimeLogCalls.push(source); runtimeLogTriggers.push(trigger); }},
    developerTools: {async activate(id) { developerCalls.push(id); }},
    createPromptShortcuts: options.createPromptShortcuts,
    logger: {error(message) { errors.push(String(message)); }},
  });
  return {
    controller,
    dispatch(event) {
      assert.equal(typeof listener, 'function', 'App action listener must remain registered');
      listener(event);
    },
    flowRunnerCalls,
    schedulerOpenCalls,
    schedulerNewCalls,
    inspectorCalls,
    permissionCalls,
    runtimeLogCalls,
    runtimeLogTriggers,
    developerCalls,
    officialReferenceCalls,
    errors,
    get subscriptions() { return subscriptions; },
    get unsubscriptions() { return unsubscriptions; },
  };
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
}

const promptAction = {id: 'opendesk.prompt-shortcuts', source: 'tray-menu'};
const quitAction = {id: 'app.quit-requested', source: 'tray-menu'};

test('the native Apps submenu opens the marketplace through the official shell', async () => {
  const activations = [];
  const fixture = harness({officialShell: {async activate(id) { activations.push(id); }}});
  fixture.controller.start();
  fixture.dispatch({id: 'opendesk.marketplace', source: 'tray-primary'});
  fixture.dispatch({id: 'opendesk.marketplace', source: 'tray-menu'});
  await settle();
  assert.deepEqual(activations, ['opendesk.marketplace']);
  assert.deepEqual(fixture.errors, []);
});

test('the retired menu action cannot open the tool or block product actions', async () => {
  let attempts = 0;
  const f = harness({createPromptShortcuts() { attempts++; }});
  f.controller.start();
  f.dispatch(promptAction);
  f.dispatch({id: 'scheduler.open', source: 'tray-menu'});
  await settle();
  assert.equal(attempts, 0);
  assert.deepEqual(f.schedulerOpenCalls, ['tray-menu']);
  assert.equal(f.controller.state().failedActions, 0);
});

test('native Quit calls the product shutdown once and a failed Quit can be retried', async () => {
  let quits = 0, rejectQuit;
  const f = harness({quit() {
    if (++quits === 1) return new Promise((_, reject) => { rejectQuit = reject; });
  }});
  f.controller.start();
  f.dispatch(quitAction);
  f.dispatch(quitAction);
  await settle();
  assert.equal(quits, 1);
  rejectQuit(new Error('fixture'));
  await settle();
  f.dispatch(quitAction);
  await settle();
  assert.equal(quits, 2);
});

test('routes Scheduler Center, Inspector and Permissions Center actions through one durable controller', async () => {
  const f = harness();
  f.controller.start();
  f.dispatch({id: 'scheduler.open', source: 'tray-menu'});
  f.dispatch({id: 'scheduler.new', source: 'tray-menu'});
  f.dispatch({id: 'inspector.open', source: 'tray-menu'});
  f.dispatch({id: 'permissions.open', source: 'tray-menu'});
  await settle();
  assert.deepEqual(f.schedulerOpenCalls, ['tray-menu']);
  assert.deepEqual(f.schedulerNewCalls, ['tray-menu']);
  assert.deepEqual(f.inspectorCalls, ['tray-menu']);
  assert.deepEqual(f.permissionCalls, ['tray-menu']);
  assert.equal(f.subscriptions, 1);
  assert.equal(f.unsubscriptions, 0);
});

test('routes main-window Runtime Log and permissions independently of native menu dispatch', async () => {
  const f = harness();
  f.controller.start();
  f.dispatch({id: 'runtime.log', source: 'tray-menu'});
  f.dispatch({id: 'opendesk.status', source: 'tray-menu'});
  f.dispatch({id: 'opendesk.inspector.open', source: 'tray-menu'});
  f.dispatch({id: 'opendesk.debug.detailed', source: 'tray-menu'});
  f.dispatch({id: 'opendesk.api-docs', source: 'tray-menu'});
  f.dispatch({id: 'opendesk.examples', source: 'tray-menu'});
  const restoreFocus = () => {};
  assert.equal(await f.controller.dispatch({id: 'runtime.log', source: 'main-window'}, restoreFocus), true);
  assert.equal(await f.controller.dispatch({id: 'permissions.open', source: 'main-window'}), true);
  await settle();
  assert.deepEqual(f.runtimeLogCalls, ['tray-menu', 'main-window']);
  assert.deepEqual(f.runtimeLogTriggers, [undefined, restoreFocus]);
  assert.deepEqual(f.permissionCalls, ['main-window']);
  assert.deepEqual(f.developerCalls, ['opendesk.status', 'opendesk.inspector.open']);
  assert.deepEqual(f.officialReferenceCalls, [
    {id: 'opendesk.api-docs', settings: {notifyOnSuccess: false}},
    {id: 'opendesk.examples', settings: {notifyOnSuccess: false}},
  ]);
  assert.equal(f.subscriptions, 1);
});

test('Flow Runner hide or close does not unsubscribe the product action dispatcher', async () => {
  const f = harness();
  f.controller.start();
  f.controller.start();

  // Flow Runner window lifecycle is deliberately outside this controller. These
  // state transitions therefore cannot dispose the App Shell listener.
  const flowRunnerWindow = {hidden: false, closed: false};
  flowRunnerWindow.hidden = true;
  f.dispatch({id: 'scheduler.open', source: 'flow-runner-hidden'});
  flowRunnerWindow.closed = true;
  f.dispatch({id: 'scheduler.open', source: 'flow-runner-closed'});
  await settle();

  assert.deepEqual(f.schedulerOpenCalls, ['flow-runner-hidden', 'flow-runner-closed']);
  assert.equal(f.subscriptions, 1, 'start is idempotent');
  assert.equal(f.unsubscriptions, 0, 'only unified Runtime teardown owns listener cleanup');
});

test('one rejected action is logged and the next action still runs', async () => {
  const f = harness({rejectFlowRunnerSource: 'reject-me'});
  f.controller.start();
  f.dispatch({id: 'flow-runner.open', source: 'reject-me'});
  await settle();
  f.dispatch({id: 'scheduler.open', source: 'after-rejection'});
  await settle();

  assert.deepEqual(f.flowRunnerCalls, ['reject-me']);
  assert.deepEqual(f.schedulerOpenCalls, ['after-rejection']);
  assert.equal(f.errors.length, 1);
  assert.match(f.errors[0], /\[APP_ACTION\] action=flow-runner\.open stage=dispatch/);
  assert.match(f.errors[0], /flow runner action rejected/);
  assert.deepEqual(f.controller.state(), {started: true, handledActions: 1, failedActions: 1});
});

test('Inspector launch failures are isolated and use the Inspector log prefix', async () => {
  const f = harness({rejectInspectorSource: 'reject-inspector'});
  f.controller.start();
  f.dispatch({id: 'inspector.open', source: 'reject-inspector'});
  await settle();
  f.dispatch({id: 'scheduler.open', source: 'after-inspector-rejection'});
  await settle();

  assert.deepEqual(f.inspectorCalls, ['reject-inspector']);
  assert.deepEqual(f.schedulerOpenCalls, ['after-inspector-rejection']);
  assert.equal(f.errors.length, 1);
  assert.match(f.errors[0], /\[INSPECTOR\] action=inspector\.open stage=dispatch/);
  assert.match(f.errors[0], /inspector action rejected/);
  assert.deepEqual(f.controller.state(), {started: true, handledActions: 1, failedActions: 1});
});

test('Developer tools use the run log root and stop updating retired debug menu items', async () => {
  const originalDeveloperTools = globalThis.OpenDeskDeveloperTools;
  const menuUpdates = [];
  const inspectorCalls = [];
  let rootFolderOpens = 0;
  const controls = new Map();
  let statusWindowCreates = 0;
  try {
    const developerToolsFile = path.resolve(__dirname, '..', '..', 'apps', 'opendesk', 'developer-tools.js');
    vm.runInThisContext(fs.readFileSync(developerToolsFile, 'utf8'), {filename: developerToolsFile});
    const appRuntime = {
      getCapabilities() { return {packageId: 'com.opendesk.desktop'}; },
      async updateMenuItem(id, patch) { menuUpdates.push({id, patch}); },
    };
    const runtimeLog = {
      state() { return {runRoot: '/data/runs'}; },
      async openRootDirectory() { rootFolderOpens++; },
    };
    const tools = globalThis.OpenDeskDeveloperTools.create({
      appRuntime,
      flowRunner: {state() { return {active: true, flowRunner: {listVisible: true}}; }},
      schedulerClient: {getCapabilities() { return {available: true, endpoint: 'app-loopback'}; }},
      runtimeLog,
      inspectorLauncher: {
        getCapabilities() {
          return {available: true, url: 'http://127.0.0.1:54321/accessibility-workbench/'};
        },
        async open(source) {
          inspectorCalls.push(source);
          return {status: 'opened'};
        },
      },
      execution: {id: 'app-001'},
      productPaths: {appDataRoot: '/data'},
      ui: {
        async notify() {},
        async createWindow() {
          statusWindowCreates++;
          const closeHandlers = [];
          return {
            control(id) {
              if (!controls.has(id)) controls.set(id, []);
              return {
                async update(patch) { controls.get(id).push(patch); },
                on() {},
              };
            },
            on(event, handler) { if (event === 'close') closeHandlers.push(handler); },
            async show() {},
            async close() { for (const handler of closeHandlers) handler(); },
          };
        },
      },
    });

    await tools.initialize();
    assert.equal(tools.state().inspectorScope, 'local-only');
    assert.equal(tools.state().inspectorAvailable, true);
    await tools.activate('opendesk.debug.detailed');
    await tools.activate('opendesk.logs.open');
    assert.equal(rootFolderOpens, 1);
    await tools.activate('opendesk.inspector.open', 'tray-menu');
    assert.deepEqual(inspectorCalls, ['tray-menu']);
    await Promise.all([
      tools.activate('opendesk.status'),
      tools.activate('opendesk.status'),
    ]);
    assert.equal(statusWindowCreates, 1);
    assert.equal(tools.state().statusOpen, true);
    assert.equal(controls.get('executionId').at(-1).text, 'app-001');
    assert.equal(controls.get('flowRunner').at(-1).text, '已显示');
    assert.equal(controls.get('inspectorScope').at(-1).text, '仅本机 loopback');
    assert.deepEqual(menuUpdates, []);
  } finally {
    if (originalDeveloperTools === undefined) delete globalThis.OpenDeskDeveloperTools;
    else globalThis.OpenDeskDeveloperTools = originalDeveloperTools;
  }
});

test('Runtime Log reads canonical artifacts, tails detailed events, and rebuilds after close', async () => {
  const originals = Object.fromEntries(['File', 'Command', 'System', 'ui', 'OpenDeskProductPaths']
    .map(key => [key, globalThis[key]]));
  const root = '/data/.runtime/flow-runner/runs';
  const run = `${root}/run-001`;
  const schedulerRun = `${root}/scheduler-20260912-110100-000000`;
  const contents = new Map([
    [`${run}/summary.json`, JSON.stringify({
      execution_id: 'exec-001', source: '/recipes/daily.js', status: 'failed', error: 'summary failure',
      started_at: '2026-09-12T10:00:00Z', finished_at: '2026-09-12T10:00:01Z',
    })],
    [`${run}/agent_summary.json`, JSON.stringify({executionId: 'exec-001', status: 'failed', errors: [{message: 'agent failure'}]})],
    [`${run}/stdout.log`, 'x'.repeat(600 * 1024)],
    [`${run}/stderr.log`, 'hello stderr'],
    [`${run}/events.ndjson`, '{"kind":"execution.started"}\n{"kind":"execution.failed"}\n'],
  ]);
  const directories = new Set([root, run]);
  const commandCalls = [];
  const windows = [];
  const windowSpecs = [];
  const controls = new Map();
  let restores = 0;
  let openerError = null;
  let tailError = null;
  const failedReads = new Map();
  const notices = [];
  try {
    globalThis.File = {
      join: (...parts) => path.posix.join(...parts),
      stat(filename) {
        if (filename === schedulerRun && directories.has(filename)) {
          return {type: 'directory', modifiedAt: '2026-09-12T11:01:01Z'};
        }
        if (directories.has(filename)) return {type: 'directory'};
        if (contents.has(filename)) return {type: 'file', size: contents.get(filename).length};
        return null;
      },
      listDir(filename) {
        return filename === root
          ? Array.from(directories).filter(directory => directory !== root).map(directory => path.posix.basename(directory))
          : [];
      },
      read(filename) {
        if (failedReads.has(filename)) throw failedReads.get(filename);
        return contents.get(filename);
      },
    };
    globalThis.Command = {async run(command, args, options) {
      commandCalls.push({command, args, options});
      if (command === '/usr/bin/open' && openerError) throw openerError;
      if (command === '/usr/bin/tail' && tailError) throw tailError;
      return {exitCode: 0, stdout: args.includes(`${run}/stdout.log`) ? 'tailed stdout' : '', stderr: ''};
    }};
    globalThis.System = {getPlatformInfo() { return {os: 'darwin'}; }};
    globalThis.OpenDeskProductPaths = {appDataRoot: '/data'};
    globalThis.ui = {async toast(spec) { notices.push(spec); }, async createWindow(spec) {
      const closeHandlers = [];
      const win = {
        control(id) {
          if (!controls.has(id)) controls.set(id, {updates: [], handlers: {}});
          const record = controls.get(id);
          return {
            async update(patch) { record.updates.push(patch); },
            on(event, handler) { record.handlers[event] = handler; },
          };
        },
        on(event, handler) { if (event === 'close') closeHandlers.push(handler); },
        async show() {},
        async close() { for (const handler of closeHandlers) await handler(); },
      };
      windowSpecs.push(spec);
      windows.push(win);
      return win;
    }};
    const runtimeLogFile = path.resolve(__dirname, '..', '..', 'apps', 'opendesk', 'runtime-log.js');
    vm.runInThisContext(fs.readFileSync(runtimeLogFile, 'utf8'), {filename: runtimeLogFile});
    const runtimeLog = globalThis.OpenDeskRuntimeLog.create({
      flowRunner: {state() { return {
        latestExecution: {entryPath: '/recipes/daily.js', logDir: run, status: 'failed'},
        flowRunner: {running: true},
      }; }},
    });
    await Promise.all([
      runtimeLog.open('main-window', () => { restores++; }),
      runtimeLog.open('tray-menu'),
    ]);
    assert.equal(windows.length, 1);
    assert.doesNotMatch(windowSpecs[0].content.html, /<pre\b/i,
      'Runtime Log content must stay within the Custom UI v1 element allowlist');
    assert.match(windowSpecs[0].content.html, /<p id="stdout" class="log-output"><\/p>/);
    assert.match(windowSpecs[0].content.html, /<p id="stderr" class="log-output"><\/p>/);
    assert.match(windowSpecs[0].content.html, /<p id="summary" class="log-output"><\/p>/);
    assert.equal(controls.get('automation').updates.at(-1).text, 'daily.js');
    assert.equal(controls.get('executionId').updates.at(-1).text, 'exec-001');
    assert.equal(controls.get('runStatus').updates.at(-1).text, '失败');
    assert.ok(windowSpecs[0].content.html.includes('<label for="logView">日志视图</label>'));
    assert.ok(windowSpecs[0].content.html.includes('<select id="logView" aria-label="日志视图">'));
    assert.ok(windowSpecs[0].content.html.includes('<section id="executionDetails" aria-label="当前显示的执行" hidden>'));
    assert.ok(windowSpecs[0].content.html.includes('<section id="logPanels" class="logs" hidden>'));
    assert.equal(controls.get('executionDetails').updates.at(-1).visible, true);
    assert.equal(controls.get('logPanels').updates.at(-1).visible, true);
    for (const panel of ['stdout', 'stderr', 'summary']) {
      assert.ok(windowSpecs[0].content.html.includes('tabindex="0" aria-labelledby="' + panel + 'Label"'));
    }
    assert.equal(controls.get('stdout').updates.filter(update => update.text !== undefined).at(-1).text, 'tailed stdout');
    assert.deepEqual(commandCalls[0], {
      command: '/usr/bin/tail',
      args: ['-c', String(128 * 1024), `${run}/stdout.log`],
      options: {timeout: 10000, maxOutputBytes: 256 * 1024, hideWindow: true},
    });
    assert.equal(controls.get('stderr').updates.filter(update => update.text !== undefined).at(-1).text, 'hello stderr');
    tailError = Object.assign(new Error('Tail failed'), {stderr: 'Permission denied'});
    await runtimeLog.refresh();
    assert.equal(controls.get('stdout').updates.at(-1).text, '');
    assert.equal(controls.get('stderr').updates.at(-1).text, 'hello stderr');
    assert.match(controls.get('summary').updates.at(-1).text, /exec-001/);
    assert.equal(controls.get('notice').updates.at(-1).visible, true);
    assert.match(controls.get('notice').updates.at(-1).text, /stdout\.log · Permission denied/);
    assert.match(runtimeLog.state().lastError, /Permission denied/);
    tailError = null;
    directories.add(schedulerRun);
    contents.set(`${schedulerRun}/summary.json`, JSON.stringify({
      execution_id: 'scheduler-001', source: 'scheduler:file:scheduled.js',
      script_snapshot_path: `${schedulerRun}/scheduled.js`, status: 'timed_out',
      started_at: '2026-09-12T11:01:00Z', finished_at: '2026-09-12T11:01:01Z',
    }));
    contents.set(`${schedulerRun}/stdout.log`, 'scheduler stdout');
    contents.set(`${schedulerRun}/stderr.log`, '');
    contents.set(`${schedulerRun}/events.ndjson`, '{"kind":"scheduler.completed"}\n');
    await runtimeLog.refresh('scheduler completed');
    assert.equal(runtimeLog.state().selectedDirectory, schedulerRun);
    assert.equal(controls.get('automation').updates.at(-1).text, 'scheduled.js');
    assert.equal(controls.get('executionId').updates.at(-1).text, 'scheduler-001');
    assert.equal(controls.get('runStatus').updates.at(-1).text, '已超时');
    assert.equal(controls.get('notice').updates.at(-1).visible, false);
    assert.equal(runtimeLog.state().lastError, '');
    const summaryPath = schedulerRun + '/summary.json';
    const agentSummaryPath = schedulerRun + '/agent_summary.json';
    const validSummary = contents.get(summaryPath);
    contents.set(summaryPath, '{');
    contents.set(agentSummaryPath, '{}');
    failedReads.set(agentSummaryPath, new Error('Summary read denied'));
    await runtimeLog.refresh();
    assert.match(controls.get('notice').updates.at(-1).text, /summary\.json · .+\nagent_summary\.json · Summary read denied/);
    assert.equal(controls.get('stdout').updates.at(-1).text, 'scheduler stdout');
    contents.set(summaryPath, validSummary);
    contents.delete(agentSummaryPath);
    failedReads.delete(agentSummaryPath);
    await controls.get('logView').handlers.change({value: 'detailed'});
    assert.match(controls.get('summary').updates.filter(update => update.text !== undefined).at(-1).text, /Events tail/);
    const eventsPath = schedulerRun + '/events.ndjson';
    failedReads.set(eventsPath, new Error('Events read denied'));
    await runtimeLog.refresh();
    assert.match(controls.get('notice').updates.at(-1).text, /events\.ndjson · Events read denied/);
    assert.match(controls.get('summary').updates.at(-1).text, /scheduler-001/);
    assert.equal(controls.get('stdout').updates.at(-1).text, 'scheduler stdout');
    failedReads.delete(eventsPath);
    assert.equal(controls.get('openDirectory').updates.at(-1).text, '打开所选日志目录');
    await controls.get('openDirectory').handlers.click();
    assert.deepEqual(commandCalls.at(-1).args, [schedulerRun]);
    await runtimeLog.openRootDirectory();
    assert.deepEqual(commandCalls.at(-1).args, [root]);
    assert.equal(commandCalls.at(-1).options.hideWindow, true);
    openerError = Object.assign(new Error('open rejected'), {stderr: 'Access denied'});
    await controls.get('openDirectory').handlers.click();
    assert.match(controls.get('notice').updates.at(-1).text, /Access denied.*刷新记录/);
    assert.equal(controls.get('tryRootDirectory').updates.at(-1).visible, true);
    await assert.rejects(runtimeLog.openRootDirectory(), /open rejected/);
    assert.match(notices.at(-1).message, /Access denied/);
    openerError = null;
    directories.delete(schedulerRun);
    await controls.get('openDirectory').handlers.click();
    assert.match(controls.get('notice').updates.at(-1).text, /目录不存在或已移动/);
    await controls.get('tryRootDirectory').handlers.click();
    assert.deepEqual(commandCalls.at(-1).args, [root]);
    await runtimeLog.open('tray-menu');
    assert.equal(windows.length, 1);
    await windows[0].close();
    assert.equal(restores, 1);
    directories.delete(run);
    const emptyRun = root + '/empty-run';
    directories.add(emptyRun);
    await runtimeLog.open('tray-menu');
    assert.equal(windows.length, 2);
    assert.equal(runtimeLog.state().detailMode, 'detailed');
    assert.equal(controls.get('logView').updates.at(-1).value, 'detailed');
    assert.equal(controls.get('automation').updates.at(-1).text, 'empty-run');
    assert.equal(controls.get('runStatus').updates.at(-1).text, '未知');
    assert.equal(controls.get('notice').updates.at(-1).text, '该次运行暂无可读取的日志。');
    assert.equal(controls.get('executionDetails').updates.at(-1).visible, true);
    await controls.get('openDirectory').handlers.click();
    assert.deepEqual(commandCalls.at(-1).args, [emptyRun]);
    directories.delete(emptyRun);
    await runtimeLog.refresh();
    assert.equal(controls.get('notice').updates.at(-1).text, '暂无执行记录。');
    assert.equal(controls.get('executionDetails').updates.at(-1).visible, false);
    assert.equal(controls.get('logPanels').updates.at(-1).visible, false);
    assert.equal(controls.get('openDirectory').updates.at(-1).text, '打开运行日志根目录');
    await windows[1].close();
    assert.equal(restores, 1);
    assert.ok(windowSpecs[1].content.html.includes('<strong>运行日志</strong>'));

    globalThis.System.getPlatformInfo = () => ({os: 'windows'});
    await runtimeLog.open('main-window');
    assert.equal(windowSpecs[2].title, '运行日志');
    assert.ok(!windowSpecs[2].content.html.includes('<strong>运行日志</strong>'));
    assert.ok(windowSpecs[2].content.html.includes('id="location"'));
    await windows[2].close();
  } finally {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
});
