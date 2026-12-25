'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..', '..');
const controllerFile = path.join(repo, 'apps', 'opendesk', 'recorder', 'controller-core.js');
vm.runInThisContext(fs.readFileSync(controllerFile, 'utf8'), {filename: controllerFile});
const RecordingConsole = globalThis.OpenDeskSimpleRecordingConsole;
const registeredIcons = new Set(JSON.parse(fs.readFileSync(path.join(repo,'pkg/customui/assets/toolbar-icons-v1.json'),'utf8')).icons.map(icon=>icon.name));

function capability(available, permission = available ? 'authorized' : 'denied', hostAuthorized = true) {
  return {
    capture: {
      available,
      supported: true,
      hostAuthorized,
      permission,
      limitations: available ? [] : ['fixture capture is unavailable'],
    },
    actions: {available: true},
    basicGeneration: {available: true},
  };
}

class FakeFloatingWindow {
  constructor(options) {
    this.options = options;
    this.buttons = new Map();
    this.controls = new Map();
    this.handlers = new Map();
    this.shown = false;
    this.closed = false;
    this.id = options.id;
  }

  addButton(id, label, icon, handler) {
    assert.ok(registeredIcons.has(icon), 'Core button must use a registered Runtime icon: '+icon);
    this.buttons.set(id, {label, icon, handler, patch: null});
  }

  addSeparator() {}

  addSwitch(id, label, options, handler) {
    this.controls.set(id, {label, options, handler, patch: null});
  }

  on(event, handler) { this.handlers.set(event, handler); }
  onError() {}

  async updateButton(id, patch) {
    const button = this.buttons.get(id);
    assert.ok(button, `unknown button ${id}`);
    button.patch = {...(button.patch || {}), ...patch};
  }

  async updateControl(id, patch) {
    const control = this.controls.get(id);
    assert.ok(control, `unknown control ${id}`);
    control.patch = {...(control.patch || {}), ...patch};
  }

  async show() {
    this.shown = true;
    return {bounds: {x: 0, y: 0, width: 800, height: 80}};
  }

  async getState() { return {status: this.closed ? 'closed' : this.shown ? 'visible' : 'hidden'}; }
  async waitUntilClosed() { return {status: 'closed'}; }
  async close() {
    this.closed = true;
    const handler = this.handlers.get('close');
    if (handler) handler();
  }
}

function fixture(initialCapability = capability(true), options = {}) {
  let nextCapability = initialCapability;
  const calls = {capabilities: 0, start: 0, activeWindow: 0, stop: 0, pause: 0, resume: 0, exclude: 0, measurement: 0, build: 0, generate: 0, command: 0};
  const alerts = [];
  const copied = [];
  const saved = {
    recordingDir: '/repo/.runtime/recordings/rec-permission-recovery',
    rawFile: '/repo/.runtime/recordings/rec-permission-recovery/events.ndjson',
    manifestFile: '/repo/.runtime/recordings/rec-permission-recovery/manifest.json',
    counts: {observed: 3, persisted: 3},
    issues: [],
  };
  const actions = {
    actionsFile: '/repo/.runtime/recordings/rec-permission-recovery/actions.json',
    readiness: 'ready',
    issues: [],
  };
  const generated = {
    scriptFile: '/repo/.runtime/recordings/rec-permission-recovery/basic.recipe.js',
    candidateFile: '/repo/.runtime/recordings/rec-permission-recovery/basic.candidate.json',
    timing: {speedMultiplier: 1, minimumDelayMs: 10, maximumDelayMs: 100},
  };
  let toolbar = null;
  const recorder = {
    getCapabilities() {
      calls.capabilities++;
      if (nextCapability instanceof Error) throw nextCapability;
      return nextCapability;
    },
    async start(options) {
      calls.start++;
      calls.startOptions = options;
	  let captureState = 'recording';
      return {
		status() { return {captureState, counts: {observed: 0}}; },
        async stop() { calls.stop++; return saved; },
		async pause() { calls.pause++; captureState = 'paused'; },
		async resume() { calls.resume++; captureState = 'recording'; },
		async excludeControlClick() { calls.exclude++; },
      };
    },
    async buildActions(recordingDir) {
      calls.build++;
      assert.equal(recordingDir, saved.recordingDir);
      return actions;
    },
    async generateScript(actionsFile, options) {
      calls.generateOptions = options;
      calls.generate++;
      assert.equal(actionsFile, actions.actionsFile);
      return generated;
    },
  };
  const app = RecordingConsole.createApp({
    recorder,
    FloatingWindow: class extends FakeFloatingWindow {
      constructor(options) {
        super(options);
        toolbar = this;
      }
    },
    getActiveWindow: async () => {
      calls.activeWindow++;
      return {pid: 912, title: 'Recorder Test Target'};
    },
    dialog: {async alert(input) { alerts.push(input); }},
    command: {async run(executable, args, options) {
      calls.command++;
      calls.lastCommand = {executable, args, options};
      return {exitCode: 0, stdout: 'fixture run', stderr: ''};
    }},
    file: {
      join: path.posix.join,
      ensureDir() {},
      read(filename) {
        assert.equal(filename, generated.scriptFile);
        return '// generated fixture';
      },
    },
    execution: {workdir: '/repo', scriptDir: '/repo/apps/opendesk/recorder'},
    system: {product: {website: 'https://opendesk.example'}},
    sleep: async () => {},
    copyText: async value => { copied.push(String(value)); },
    countdownStepMs: 0,
    logger: {log() {}, error() {}},
	openMeasurement: async () => { calls.measurement++; },
    ...options,
  });
  return {
    app,
    calls,
    alerts,
    copied,
    saved,
    actions,
    generated,
    toolbar: () => toolbar,
    setCapability(value) { nextCapability = value; },
  };
}

test('Measurement opens independently and pauses Recorder without auto-resume', async () => {
  const f = fixture(capability(true));
  await f.app.show();
  const measurement = f.toolbar().buttons.get('measurement');
  assert.ok(measurement, 'Recorder must expose an independent Measurement button');

  await measurement.handler({type: 'click'});
  assert.equal(f.calls.measurement, 1);
  assert.equal(f.calls.start, 0, 'Measurement must not start recording');

  await f.app.start();
  assert.equal(f.app.state().phase, 'recording');
  await measurement.handler({type: 'click', bounds: {x: 10, y: 10, width: 20, height: 20}});

  assert.equal(f.calls.exclude, 1, 'toolbar click must be excluded before pausing');
  assert.equal(f.calls.pause, 1, 'recording must use the formal pause transition');
  assert.equal(f.calls.resume, 0, 'Measurement exit must never resume recording');
  assert.equal(f.calls.measurement, 2);
  assert.equal(f.app.state().phase, 'paused');
  assert.equal(f.app.state().nativeStatus.captureState, 'paused');
});

test('Recorder starts unavailable without entering ready or calling Recorder.start', async () => {
  const f = fixture(capability(false, 'denied'));
  await f.app.show();
  assert.equal(f.app.state().phase, 'unavailable');
  assert.equal(f.toolbar().buttons.get('capture').patch.disabled, true);
  assert.equal(f.toolbar().buttons.get('capture').patch.label, '录制需要授权（查看详情）');

  await f.app.start();
  assert.equal(f.app.state().phase, 'unavailable');
  assert.equal(f.calls.start, 0);
  assert.equal(f.calls.activeWindow, 0);
  assert.equal(f.calls.capabilities, 2, 'initialization and start preflight are silent reads');
});

test('Recorder keeps non-permission capture failures distinct from authorization failures', async () => {
  const f = fixture(capability(false, 'unsupported'));
  await f.app.show();
  assert.equal(f.toolbar().buttons.get('capture').patch.label, '暂不能录制，请查看详情');
  assert.equal(f.toolbar().buttons.get('capture').patch.disabled, true);
});

test('host authorization gate is diagnosed separately from system permission', async () => {
  const f = fixture(capability(false, 'denied', false));
  await f.app.show();

  assert.equal(f.toolbar().buttons.get('capture').patch.label, '暂不能录制，请查看详情');
  await f.app.showDetails();

  assert.equal(f.calls.start, 0);
  assert.match(f.alerts.at(-1).message, /入口授权：未允许；系统权限：denied/);
  assert.match(f.alerts.at(-1).message, /-allow-recorder-capture/);
});

test('view details silently refreshes Recorder capability and restores manual start without auto-starting', async () => {
  const f = fixture(capability(false, 'denied'));
  await f.app.show();
  f.setCapability(capability(true));

  await f.app.showDetails();

  assert.equal(f.calls.capabilities, 2, 'view details must read current capabilities again');
  assert.equal(f.app.state().phase, 'ready');
  assert.match(f.app.state().detail, /请手动点击“开始录制”/);
  assert.equal(f.toolbar().buttons.get('capture').patch.disabled, false);
  assert.equal(f.toolbar().buttons.get('capture').patch.label, '开始录制');
  assert.equal(f.calls.start, 0, 'capability recovery must not start native capture');
  assert.match(f.alerts.at(-1).message, /采集能力：可用/);
});

test('start preflight refreshes to unavailable before countdown, target lookup, or Recorder.start', async () => {
  const f = fixture(capability(true));
  await f.app.show();
  f.setCapability(capability(false, 'denied'));

  await f.app.start();

  assert.equal(f.calls.capabilities, 2);
  assert.equal(f.app.state().phase, 'unavailable');
  assert.match(f.app.state().detail, /输入监控/);
  assert.equal(f.calls.activeWindow, 0);
  assert.equal(f.calls.start, 0);
});

test('capability check errors block start and are reported as unreliable rather than ready', async () => {
  const f = fixture(capability(true));
  await f.app.show();
  f.setCapability(new Error('fixture capability probe failed'));

  await f.app.start();
  await f.app.showDetails();

  assert.equal(f.app.state().phase, 'unavailable');
  assert.match(f.app.state().detail, /无法可靠检查当前录制条件/);
  assert.equal(f.calls.start, 0);
  assert.equal(f.calls.activeWindow, 0);
  assert.match(f.alerts.at(-1).message, /无法可靠检查当前录制条件/);
});

test('manual start runs countdown, capture, pause, resume, stop, save, build, and generate in order', async () => {
  const f = fixture(capability(true));
  await f.app.show();

  await f.app.start();
  assert.equal(f.app.state().phase, 'recording');
  assert.equal(f.calls.capabilities, 2, 'manual start must perform a second capability read');
  assert.equal(f.calls.activeWindow, 1);
  assert.equal(f.calls.start, 1);

  await f.app.pauseOrResume();
  assert.equal(f.app.state().phase, 'paused');
  await f.app.pauseOrResume();
  assert.equal(f.app.state().phase, 'recording');

  await f.app.stop();
  const finished = f.app.state();
  assert.equal(f.calls.pause, 1);
  assert.equal(f.calls.resume, 1);
  assert.equal(f.calls.stop, 1);
  assert.equal(f.calls.build, 1);
  assert.equal(f.calls.generate, 1);
  assert.equal(f.calls.command, 0, 'generation must not automatically replay');
  assert.equal(finished.phase, 'generated');
  assert.deepEqual(finished.saved, f.saved);
  assert.deepEqual(finished.actions, f.actions);
  assert.equal(finished.generated.scriptFile, f.generated.scriptFile);
  assert.equal(finished.generated.candidateFile, f.generated.candidateFile);
});

const windowsRoot = 'C:\\OpenDesk 测试';
function windowsFixture(options = {}) {
  const f = fixture(capability(true), {
    system: {product: {website: 'https://opendesk.example'}, getPlatformInfo: () => ({os: 'windows'})},
    execution: {workdir: windowsRoot, scriptDir: path.win32.join(windowsRoot, 'recorder')},
    file: {join: path.win32.join, ensureDir() {}, read: () => '// generated fixture'},
    ...options,
  });
  f.saved.recordingDir = path.win32.join(windowsRoot, '.runtime', 'recordings', 'rec-test');
  f.generated.scriptFile = path.win32.join(f.saved.recordingDir, 'basic.recipe.js');
  return f;
}

test('Windows selects the generated script in File Explorer without executing it', async () => {
  const f = windowsFixture();
  await f.app.show();
  const button = f.toolbar().buttons.get('finder');
  await f.app.start();
  await f.app.stop();
  await button.handler();
  assert.equal(f.calls.lastCommand.executable, 'explorer.exe');
  assert.deepEqual(f.calls.lastCommand.args, ['/select,', f.generated.scriptFile]);
  assert.equal(f.calls.lastCommand.options.cwd, windowsRoot);
  assert.equal(button.label, '在文件资源管理器中显示生成脚本');
  assert.equal(button.patch.label, button.label);
  assert.equal(f.app.state().detail, '已在文件资源管理器中显示生成文件。');
});

test('Windows opens the recording directory when generation is blocked', async () => {
  const f = windowsFixture();
  f.actions.readiness = 'blocked';
  await f.app.start();
  await f.app.stop();
  const button = f.toolbar().buttons.get('finder');
  await button.handler();
  assert.equal(f.calls.lastCommand.executable, 'explorer.exe');
  assert.deepEqual(f.calls.lastCommand.args, [f.saved.recordingDir]);
  assert.equal(button.patch.label, '在文件资源管理器中打开录制目录');
  assert.equal(f.app.state().detail, '已在文件资源管理器中打开录制目录。');
});

test('Windows starts native capture on the active window and replays only on request with opendesk.exe', async () => {
  const f = windowsFixture();
  await f.app.start();
  assert.deepEqual(f.calls.startOptions.within, {processId: 912, title: 'Recorder Test Target'});
  await f.app.stop();
  assert.equal(f.calls.command, 0);
  await f.app.runGenerated();
  assert.equal(f.calls.lastCommand.executable, path.win32.join(windowsRoot, 'dist', 'opendesk.exe'));
  assert.deepEqual(f.calls.lastCommand.args.slice(0, 2), ['-script', f.generated.scriptFile]);
});

test('Windows respects the supplied OpenDesk executable', async () => {
  const openDeskBinary = 'D:\\Portable\\OpenDesk.exe';
  const f = windowsFixture({openDeskBinary});
  await f.app.start();
  await f.app.stop();
  await f.app.runGenerated();
  assert.equal(f.calls.lastCommand.executable, openDeskBinary);
});

test('Windows platform override reports File Explorer failure without losing the generated script', async () => {
  const command = {async run() { throw new Error('denied'); }};
  const f = fixture(capability(true), {platform: 'windows', command});
  await f.app.start();
  await f.app.stop();
  await f.app.reveal();
  assert.equal(f.app.state().detail, '无法打开文件资源管理器：denied');
  assert.equal(f.app.state().phase, 'generated');
});

test('macOS keeps Finder selection, directory opening and the extensionless replay binary', async () => {
  const f = fixture(capability(true), {platform: 'darwin'});
  await f.app.start();
  await f.app.stop();
  await f.app.reveal();
  assert.equal(f.calls.lastCommand.executable, '/usr/bin/open');
  assert.deepEqual(f.calls.lastCommand.args, ['-R', f.generated.scriptFile]);
  assert.equal(f.toolbar().buttons.get('finder').patch.label, '在 Finder 显示生成脚本');
  await f.app.runGenerated();
  assert.equal(f.calls.lastCommand.executable, '/repo/dist/opendesk');
  f.actions.readiness = 'blocked';
  await f.app.start();
  await f.app.stop();
  await f.app.reveal();
  assert.equal(f.calls.lastCommand.executable, '/usr/bin/open');
  assert.deepEqual(f.calls.lastCommand.args, [f.saved.recordingDir]);
  assert.equal(f.app.state().detail, '已在 Finder 打开录制目录。');
});

test('Recorder localizes Windows labels, status and failures through the product adapter', () => {
  const root = path.join(repo, 'apps', 'opendesk');
  const en = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'en-US.json'), 'utf8'));
  const context = {System: {product: {locale: {translate: (key, fallback) => en[key] || fallback}}}};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'localization.js'), 'utf8'), context);
  const {text} = context.OpenDeskProductI18n;
  assert.equal(text('在文件资源管理器中打开录制目录'), 'Open recording folder in File Explorer');
  assert.equal(text('在文件资源管理器中显示生成脚本'), 'Show generated script in File Explorer');
  assert.equal(text('已在文件资源管理器中打开录制目录。'), 'Opened recording folder in File Explorer.');
  assert.equal(text('已在文件资源管理器中显示生成文件。'), 'Revealed generated file in File Explorer.');
  assert.equal(text('无法打开文件资源管理器'), 'Could not open File Explorer');
});

for (const [name, invalidCapability] of [
  ['unavailable', capability(false, 'denied')],
  ['check-error', new Error('fixture capability probe failed')],
]) {
  test(`capability ${name} refresh and blocked restart preserve saved recording artifacts`, async () => {
    const f = fixture(capability(true));
    await f.app.start();
    await f.app.stop();
    await f.app.runGenerated();
    const before = f.app.state();
    assert.equal(before.phase, 'run-succeeded');
    assert.deepEqual(before.saved, f.saved);
    assert.deepEqual(before.actions, f.actions);
    assert.equal(before.generated.scriptFile, f.generated.scriptFile);
    assert.equal(before.generated.candidateFile, f.generated.candidateFile);
    assert.equal(before.run.status, 'succeeded');

    f.setCapability(invalidCapability);
    await f.app.showDetails();
    await f.app.start();
    const after = f.app.state();

    assert.equal(f.calls.start, 1, 'blocked restart must not create another native recorder session');
    assert.equal(f.calls.activeWindow, 1, 'blocked restart must return before target lookup or artifact cleanup');
    assert.deepEqual(after.saved, before.saved, 'saved recording/raw/manifest state must survive refresh');
    assert.deepEqual(after.actions, before.actions, 'built actions must survive refresh');
    assert.deepEqual(after.generated, before.generated, 'generated script and candidate must survive refresh');
    assert.deepEqual(after.run, before.run, 'previous generated run result must survive refresh');
    assert.match(after.detail, /已有录制\/生成结果已保留|无法可靠检查当前录制条件/);
  });
}

test('Recorder defaults to semantic generation and requires an explicit compatibility switch for coordinates', async()=>{
  const semantic=fixture();await semantic.app.show();await semantic.app.start();await semantic.app.stop();
  assert.equal(semantic.calls.generateOptions.mode,'semantic');assert.equal(semantic.calls.generateOptions.pointerMotion,'instant');
  assert.match(semantic.toolbar().controls.get('pointerMotion').label,/兼容物理回放/);
  const basic=fixture();await basic.app.show();await basic.toolbar().controls.get('pointerMotion').handler({type:'change',checked:true});
  await basic.app.start();await basic.app.stop();
  assert.equal(basic.calls.generateOptions.mode,'basic');assert.equal(basic.calls.generateOptions.pointerMotion,'smooth');
});
test('generation mode never upgrades static refinement to business authoring',()=>{
  const prompt=RecordingConsole.buildAgentRefinementPrompt({execution:{workdir:'/repo'},generated:{mode:'semantic',scriptFile:'/repo/.runtime/recordings/rec-test/semantic.recipe.js'}});
  assert.match(prompt,/recorder-script-refiner\/SKILL.md/);assert.match(prompt,/不补业务、不运行桌面/);
});

test('the actual toolbar callback hands off a task and saved actions without a candidate', async () => {
  const writes = new Map(), copied = [];
  const root = '/repo/.runtime/recordings/rec-partial';
  const task = {schemaVersion:'recorder-task/v1', description:'25 × 4 + 10；清空后按 6 × 本次读取结果',
    successConditions:'两次实际显示读取和 firstResult 数据依赖', allowedSideEffects:'仅 Calculator 按钮和读取', declaredAt:'2026-09-30T00:00:00Z'};
  const f = fixture(capability(true), {task, refinementScope:'complete-task', copyText:text => copied.push(text),
    recorder: {getCapabilities:()=>capability(true), start:async()=>({status:()=>({captureState:'recording'}),
      stop:async()=>({recordingDir:root})}), buildActions:async()=>({actionsFile:root+'/actions.json',readiness:'ready'}),
      generateScript:async()=>{throw new Error('SEMANTIC_GAP');}},
    file:{join:path.posix.join,ensureDir(){},read(){throw new Error('no candidate');},writeJSON:async(p,v)=>writes.set(p,cloneValue(v))}});
  function cloneValue(v){return JSON.parse(JSON.stringify(v));}
  await f.app.show(); await f.app.start(); await f.app.stop();
  assert.equal(f.app.state().phase,'generation-error');
  assert.equal(f.toolbar().buttons.get('agentPrompt').patch.disabled,false);
  await f.toolbar().buttons.get('agentPrompt').handler();
  assert.equal(copied.length,1);assert.match(copied[0],/候选：尚未生成/);
  assert.match(copied[0],/human-to-recipe\/SKILL.md/);assert.match(copied[0],/网页对话不能凭本地路径/);
  assert.deepEqual(writes.get(f.app.state().taskFile),task);
  assert.equal(writes.size,1,'copy must reuse the fixed user declaration');
});

test('business handoff diagnoses missing task and damaged readiness, and refuses mixed recordings',()=>{
  const input={scope:'complete-task',execution:{workdir:'/repo'},saved:{recordingDir:'/repo/.runtime/recordings/rec-partial'},
    actions:{actionsFile:'/repo/.runtime/recordings/rec-partial/actions.json',readiness:'blocked'}};
  const prompt=RecordingConsole.buildAgentRefinementPrompt(input);
  assert.match(prompt,/任务材料缺失/);assert.match(prompt,/readiness=blocked/);assert.match(prompt,/禁止生产生成/);
  assert.throws(()=>RecordingConsole.buildAgentRefinementPrompt({...input,generated:{scriptFile:'/repo/.runtime/recordings/rec-other/flow.js'}}),/不同录制包/);
  assert.throws(()=>RecordingConsole.buildAgentRefinementPrompt({...input,actions:{actionsFile:'/elsewhere/actions.json'}}),/同一录制包/);
});

test('Agent refinement prompt carries fixed recording lineage into explicit business continuation',()=>{
  const prompt=RecordingConsole.buildAgentRefinementPrompt({scope:'complete-task',
    execution:{workdir:'/repo'},
    saved:{recordingDir:'/repo/.runtime/recordings/rec-test'},
    actions:{actionsFile:'/repo/.runtime/recordings/rec-test/actions.json',readiness:'ready'},
    generated:{mode:'semantic',scriptFile:'/repo/.runtime/recordings/rec-test/semantic.recipe.js',candidateFile:'/repo/.runtime/recordings/rec-test/semantic.candidate.json'},
  });
  assert.match(prompt,/\.\/\.runtime\/recordings\/rec-test/);
  assert.match(prompt,/actions\.json/);
  assert.match(prompt,/semantic\.candidate\.json/);
  assert.match(prompt,/human-to-recipe/);
  assert.match(prompt,/Human\/Agent Workflow/);
  assert.match(prompt,/已知/);
  assert.match(prompt,/未知/);
  assert.match(prompt,/原始录制和原候选只读/);
  assert.match(prompt,/Agent 新动作\/观察分开保留/);
  assert.match(prompt,/application-engineer/);
  assert.match(prompt,/普通 OpenDesk JavaScript Recipe/);
  assert.match(prompt,/独立 Gate/);
  assert.match(prompt,/工作目录/);
  assert.doesNotMatch(prompt,/S1.?S12|H1.?H8/);
});

test('Recorder copy button forwards saved actions and Candidate into the formal Agent continuation prompt',async()=>{
  const f=fixture(capability(true),{refinementScope:'complete-task'});await f.app.show();await f.app.start();await f.app.stop();await f.app.copyAgentPrompt();
  assert.equal(f.copied.length,1);
  assert.match(f.copied[0],/rec-permission-recovery/);
  assert.match(f.copied[0],/actions\.json/);
  assert.match(f.copied[0],/basic\.candidate\.json/);
  assert.match(f.copied[0],/关键片段/);
  assert.match(f.copied[0],/先分别核对包完整性、业务覆盖和证据范围/);
});

test('Agent refinement prompt rejects artifacts from a different recording package',()=>{
  assert.throws(()=>RecordingConsole.buildAgentRefinementPrompt({scope:'complete-task',
    execution:{workdir:'/repo'},
    saved:{recordingDir:'/repo/.runtime/recordings/rec-a'},
    actions:{actionsFile:'/repo/.runtime/recordings/rec-b/actions.json',readiness:'ready'},
    generated:{mode:'semantic',scriptFile:'/repo/.runtime/recordings/rec-a/semantic.recipe.js'},
  }),/同一录制包/);
});
