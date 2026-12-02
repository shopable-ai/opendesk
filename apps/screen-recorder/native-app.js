'use strict';

// App Mode loads a plain script. Resolve only these three package-owned modules.
function loadRecordingModule(name, dependencies = {}) {
  const module = {exports: {}};
  const require = specifier => {
    if (!Object.prototype.hasOwnProperty.call(dependencies, specifier)) throw new Error('UNKNOWN_RECORDING_MODULE');
    return dependencies[specifier];
  };
  const path = File.join(Execution.scriptDir, name);
  eval(File.read(path) + '\n//# sourceURL=' + path);
  return module.exports;
}
const {createNativeRecorder, openLocalRecordingPath, createRecordingProfileStore} = loadRecordingModule('native-runtime.js', {
  './native-core.js': loadRecordingModule('native-core.js'),
  './openscreen-runtime.js': loadRecordingModule('openscreen-runtime.js'),
});

const TITLE = 'OpenDesk Screen Recorder';
const shell = automation.app.getCapabilities();
if (!shell.enabled || !shell.available) throw new Error('APP_MODE_UNAVAILABLE');
const macOS = System.getPlatformInfo().os === 'darwin';
const placement = {mode: 'anchor', horizontal: 'center', vertical: 'bottom', margin: 16, display: 'active'};
const toolbar = new FloatingWindow({
  id: 'screenRecorder', title: TITLE, theme: 'dark', alwaysOnTop: true, draggable: true,
  keyboardNavigation: macOS,
  toolbar: {maxColumns: 3, maxRows: 1}, position: placement,
});
const recorder = createNativeRecorder(() => !closed && toolbar.getState(), {
  onAutoStop({result, error}) {
    if (error) {
      console.log('SCREEN_RECORDER_AUTO_STOP_ERROR=' + errorMessage(error));
      feedback = {text: result ? '计时器故障 · 已提前保存' : '自动停止保存失败', tone: 'error'};
    }
    logResult(result);
    void render().catch(() => {});
  },
});
const profileStore = createRecordingProfileStore();
let profile = profileStore.defaults();
let selected = null, displays = [], permissionOK = false, capabilities;
let feedback = null;
let closed = false, quitting = false, operation = null, timer = null, ticking = false;
let windowPicker = null;
let controls, controlsVisible = false, controlsExpanded = true, startingCapture = false, transportHeight;
let renderTail = Promise.resolve();
const rendered = new Map();
const textIcon = text => ({text});

function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const parts = minutes >= 60 ? [Math.floor(minutes / 60), minutes % 60, seconds % 60] : [minutes, seconds % 60];
  return parts.map(part => String(part).padStart(2, '0')).join(':');
}
function errorMessage(error) { return String(error?.code || error?.message || error); }
function refreshDisplays() {
  displays = recorder.displays()
    .filter(item => item.id !== 'primary' && item.hardwareId !== 'unknown:primary')
    .sort((a, b) => a.index - b.index);
  if (selected && selected.type !== 'window' &&
      !displays.some(item => item.id === selected.displayId && item.index === selected.displayIndex)) {
    selected = null;
    feedback = {text: '来源已变化，请重选', tone: 'warning'};
  }
}
function pickDisplay(advance = false) {
  refreshDisplays();
  const index = displays.findIndex(item => item.id === selected?.displayId);
  const display = advance && selected?.type === 'display' && index >= 0 ? displays[(index + 1) % displays.length]
    : displays.find(item => item.isPrimary) || displays[0];
  selected = display ? {type: 'display', displayIndex: display.index, displayId: display.id} : null;
  feedback = null;
}
async function refreshPermissions() {
  capabilities = recorder.capabilities();
  permissionOK = false;
  if (!macOS) return;
  try { await recorder.checkPermission(); permissionOK = true; }
  catch (error) {
    if (errorMessage(error) !== 'SCREEN_RECORDING_PERMISSION_REQUIRED') throw error;
  }
}

function statusLabel(state, native, available) {
  switch (state.phase) {
  case 'recording': return {text: '● 录制中 · ' + clock(state.elapsedMs), tone: 'warning'};
  case 'starting': return {text: '正在启动录制…', tone: 'warning'};
  case 'stopping': return {text: '正在保存…', tone: 'warning'};
    case 'selecting': return {text: windowPicker ? '选择录制窗口' : '拖动选区 · Esc 取消', tone: 'primary'};
  }
  if (state.blocked) return {text: '录制状态不明，请退出', tone: 'error'};
  if (shell.guardQuit !== true) return {text: '请更新 OpenDesk 宿主', tone: 'error'};
  if (!available) return {text: '录制不可用 · 检查引擎', tone: 'error'};
  if (!permissionOK) return {text: '请开启屏幕录制权限', tone: 'warning'};
  if (feedback) return feedback;
  if (!selected) return {text: '没有可用的录制来源', tone: 'warning'};
  if (state.phase === 'failed') return {text: '录制已中断，可重试', tone: 'error'};
  if (state.phase === 'saved') return {text: '已保存 · ' + clock(state.elapsedMs), tone: 'success'};
  return {text: native ? '系统录制 · 试用' : '准备就绪 · 无音频', tone: 'secondary'};
}

function render() {
  const next = renderTail.then(async () => {
    if (closed || quitting) return;
    const state = recorder.status();
    const {showCursor, autoStopSeconds} = profile;
    const native = capabilities?.engine === 'opendesk-native';
    const available = capabilities?.recording.supported === true;
    const ready = shell.guardQuit === true && available && permissionOK;
    const capturing = state.phase === 'recording';
    const canEdit = !operation && !state.busy;
    const starting = (startingCapture && !state.busy) || state.phase === 'starting';
    const compact = startingCapture || state.busy;
    const showControls = controlsExpanded && !compact;
    if (showControls && !controls && transportHeight !== undefined) controls = createControls();
    const panel = controls;
    if (panel && !showControls && controlsVisible) {
      await panel.hide();
      if ((await panel.getState()).visible) throw new Error('RECORDING_CONTROLS_STILL_VISIBLE');
      controlsVisible = false;
    }
    const format = native ? 'MOV' : 'MP4';
    const source = selected?.type === 'window' ? '窗口' : selected?.type === 'region' ? '选区 · 屏幕 ' + selected.displayIndex
      : selected ? '屏幕 ' + selected.displayIndex : '未选来源';
    const result = canEdit && recorder.result();
    const buttons = {
      record: {label: capturing ? '停止并保存录屏' : '开始录制屏幕', icon: textIcon(capturing ? '停止' : '录制'),
        active: capturing || (ready && canEdit && !!selected), busy: starting || state.phase === 'stopping',
        disabled: Boolean(operation || state.blocked || (!capturing && (!ready || !canEdit || !selected)))},
      tools: {label: showControls ? '收起录屏控制台' : '展开录屏控制台',
        icon: textIcon(showControls ? '收起' : '展开'), disabled: !canEdit || compact},
      display: {label: selected && selected.type !== 'display' ? '切回全屏录制' : '选择全屏显示器',
        disabled: !canEdit || displays.length === 0 || (selected?.type === 'display' && displays.length === 1)},
      region: {label: native ? '选择录制区域' : '选择录制区域（MOV 试用）',
        disabled: !canEdit || shell.guardQuit !== true || !permissionOK || capabilities?.regionAvailable !== true},
      window: {label: '选择录制窗口',
        disabled: !canEdit || shell.guardQuit !== true || !permissionOK || capabilities?.windowAvailable !== true},
      engine: {label: native ? '切换到 MP4 全屏录制' : '切换到 MOV 系统录制试用', icon: textIcon(native ? 'MP4' : 'MOV'), disabled: !canEdit || !capabilities?.regionAvailable},
      cursor: {label: showCursor ? '隐藏录制中的指针' : '录制鼠标指针', icon: textIcon(showCursor ? '指针' : '无指针'), disabled: !canEdit || !available},
      autoStop: {label: autoStopSeconds ? '自动停止：' + autoStopSeconds + ' 秒' : '自动停止：关闭',
        icon: textIcon(autoStopSeconds ? '计时开' : '计时'), active: autoStopSeconds > 0, disabled: !canEdit || !available},
      settings: {label: permissionOK ? '复查屏幕录制权限' : '打开设置并复查屏幕录制权限', disabled: !canEdit || !macOS},
      video: {disabled: !result},
      folder: {disabled: !result},
      shortcuts: {disabled: !canEdit},
      advanced: {disabled: !canEdit},
    };
    const status = starting ? {text: '正在启动录制…', tone: 'warning'} : statusLabel(state, native, available);
    const changed = async (id, values, update) => {
      const key = JSON.stringify(values);
      if (rendered.get(id) === key) return;
      await update(id, values);
      rendered.set(id, key);
    };
    const updates = Object.entries(buttons).map(([id, values]) => {
      const window = id === 'record' || id === 'tools' ? toolbar : panel;
      return window && changed(id, values, (id, patch) => window.updateButton(id, patch));
    });
    updates.push(changed('status', status, (id, patch) => toolbar.updateLabel(id, patch)));
    if (panel) updates.push(changed('source', {text: source + ' · ' + format, tone: 'secondary'},
      (id, patch) => panel.updateLabel(id, patch)));
    await Promise.all(updates);
    if (panel && showControls && !closed && !quitting && !controlsVisible && panel === controls) {
      const shown = await panel.show();
      if (panel === controls) controlsVisible = shown.visible;
    }
  });
  renderTail = next.catch(error => console.log('SCREEN_RECORDER_UI_ERROR=' + errorMessage(error)));
  return next;
}

function run(task, failure, {canceled = '选区已取消', invalidateSource = false} = {}) {
  if (operation || closed || quitting) return;
  feedback = null;
  const active = Promise.resolve().then(async () => {
    try { if (!closed && !quitting) await task(); }
    catch (error) {
      const code = errorMessage(error);
      console.log('SCREEN_RECORDER_ACTION_ERROR=' + code);
      if (code === 'SCREEN_RECORDING_PERMISSION_REQUIRED') { permissionOK = false; return; }
      if (code === 'CANCELED') { feedback = {text: canceled, tone: 'secondary'}; return; }
      if (code === 'NO_RECORDING_WINDOWS') { feedback = {text: '没有可录制的窗口', tone: 'warning'}; return; }
      if (code === 'TARGET_UNAVAILABLE' || code === 'REGION_OUTSIDE_DISPLAY') {
        if (invalidateSource) selected = null;
        feedback = {text: '来源已变化，请重选', tone: 'warning'};
        return;
      }
      feedback = {text: code === 'RECORDING_BUSY' ? '另一个录屏正在运行' : failure, tone: 'error'};
    }
  });
  operation = active;
  void render().catch(() => {});
  return active.finally(async () => {
    if (operation === active) operation = null;
    await render();
  });
}
let lastLoggedOutput;
function logResult(result) {
  if (!result || result.output === lastLoggedOutput) return;
  lastLoggedOutput = result.output;
  console.log('SCREEN_RECORDER_RESULT=' + JSON.stringify(result));
}
function confirmMOV(selectingRegion) {
  return Dialog.confirm({
    title: '试用系统录制（MOV）',
    message: '系统录制支持区域选取，视频保存为 MOV。选好来源后点击「录制」开始。全屏录制推荐使用 MP4。',
    confirmText: selectingRegion ? '继续选区' : '切换到 MOV',
    cancelText: '保留 MP4', defaultAction: 'cancel', level: 'warning',
  });
}
function requestExit() {
  if (quitting) return;
  quitting = true;
  windowPicker?.abort();
  if (timer !== null) clearInterval(timer);
  return (async () => {
    try {
      if (operation) await operation;
      const saving = recorder.status().busy;
      const result = await recorder.shutdown();
      if (saving) logResult(result);
    } catch (error) {
      const message = errorMessage(error);
      console.log('SCREEN_RECORDER_QUIT_FINALIZE_FAILED=' + message);
      await Dialog.alert({title: '退出前未能确认保存', message: '请检查保存目录。若没有这次的成片，请重新录制。\n\n' + message, level: 'error'});
    } finally { await automation.app.quit(); }
  })();
}

toolbar.addButton('record', '开始录制屏幕', textIcon('录制'), () => {
  if (recorder.status().phase === 'recording') {
    return run(async () => logResult(await recorder.stop()), '保存失败，请检查磁盘');
  }
  if (!permissionOK || shell.guardQuit !== true || !capabilities?.recording.supported || !selected) return;
  return run(async () => {
    startingCapture = true;
    try {
      await render();
      const {showCursor, autoStopSeconds} = profile;
      if (!closed && !quitting) await recorder.start({confirmed: true, target: selected, showCursor, ...(autoStopSeconds ? {autoStopSeconds} : {})});
    } finally { startingCapture = false; }
  }, '未能开始录制，请重试', {invalidateSource: true});
});
toolbar.addLabel('status', '正在检查录制能力…', {width: 164});
toolbar.addSeparator('transportTools');
toolbar.addButton('tools', '收起录屏控制台', textIcon('收起'), () => run(() => {
  if (!recorder.status().busy) controlsExpanded = !controlsExpanded;
}, '无法切换控制台'));

async function applyProfile(patch) {
  if (closed || quitting || recorder.status().busy) return;
  const next = {...profile, ...patch};
  if (profileStore.available) await profileStore.save(next);
  profile = next;
}

function createControls() {
  const panel = new FloatingWindow({
    title: '录屏控制台', theme: 'dark', alwaysOnTop: true, draggable: true,
    keyboardNavigation: macOS,
    toolbar: {maxColumns: 6, maxRows: 2},
    position: {...placement, margin: placement.margin + transportHeight + 12},
  });
  panel.addButton('display', '选择全屏显示器', textIcon('全屏'), () => run(() => pickDisplay(true), '无法读取显示器'));
  panel.addButton('region', '选择录制区域', textIcon('区域'), () => run(async () => {
    const enableNative = capabilities.engine === 'openscreen';
    if (enableNative && !await confirmMOV(true)) return;
    const region = await recorder.selectRegion();
    if (enableNative) {
      recorder.setEngine('opendesk-native');
      capabilities = recorder.capabilities();
    }
    selected = region;
  }, '无法打开选区，请重试'));
  panel.addButton('window', '选择录制窗口', textIcon('窗口'), () => run(async () => {
    windowPicker = new AbortController();
    try {
      const window = await recorder.selectWindow(windowPicker.signal);
      recorder.setEngine('openscreen');
      capabilities = recorder.capabilities();
      selected = window;
    } finally {
      windowPicker = null;
    }
  }, '无法打开选窗，请重试', {canceled: '选窗已取消'}));
  panel.addLabel('source', '未选来源', {width: 136});
  panel.addButton('engine', '切换到 MOV 系统录制试用', textIcon('MOV'), () => run(async () => {
    const enableNative = capabilities.engine === 'openscreen';
    if (enableNative && !await confirmMOV(false)) return;
    recorder.setEngine(enableNative ? 'opendesk-native' : 'openscreen');
    pickDisplay();
    await refreshPermissions();
  }, '无法切换录制引擎'));
  panel.addButton('cursor', '隐藏录制中的指针', textIcon('指针'), () => run(() => applyProfile({showCursor: !profile.showCursor}), '指针设置未保存，已保留原设置'));
  panel.addButton('settings', '复查屏幕录制权限', textIcon('权限'), () => run(async () => {
    await refreshPermissions();
    if (!permissionOK) {
      await page.requestPermissions({capabilities: ['screenCapture'], openSettings: true, forceOpenSettings: true});
      await refreshPermissions();
    }
  }, '无法检查录制权限'));
  panel.addSeparator('resultControls');
  panel.addButton('video', '打开录屏视频', textIcon('视频'), () => run(async () => {
    await openLocalRecordingPath(recorder.result()?.output);
  }, '视频打不开，查目录'));
  panel.addButton('folder', '打开录屏目录', textIcon('目录'), () => run(async () => {
    await openLocalRecordingPath(recorder.outputRoot());
  }, '无法打开录屏目录'));
  panel.addButton('autoStop', '自动停止：关闭', textIcon('计时'), () => run(async () => {
    if (recorder.status().busy || capabilities?.recording.supported !== true) return;
    const input = await Dialog.prompt({
      title: '自动停止',
      message: (profileStore.available ? '保存为本机设置。' : '仅在当前应用会话生效。') +
        '录制实际启动后开始计时。输入 1–86400 秒，0 为关闭。',
      defaultValue: String(profile.autoStopSeconds),
      confirmText: '应用', cancelText: '取消',
    });
    if (input === null || closed || quitting) return;
    const value = input.trim();
    if (!/^\d{1,5}$/.test(value) || Number(value) > 86400) {
      feedback = {text: '请输入 0–86400 的整数秒', tone: 'error'};
      return;
    }
    await applyProfile({autoStopSeconds: Number(value)});
  }, '计时设置未保存，已保留原设置'));
  panel.addButton('shortcuts', '查看快捷键帮助', textIcon('键盘'), () => run(() => Dialog.alert({
    title: '快捷键帮助',
    message: macOS ? '点击工具栏标题栏聚焦。\nTab / Shift+Tab：在可用按钮间移动。\n空格 / Return：执行聚焦按钮。\n这些按键仅在工具栏聚焦时生效；没有全局或可自定义快捷键。'
      : '当前平台没有录屏工具栏键盘导航，也没有全局或可自定义快捷键。',
  }), '无法打开快捷键帮助'));
  panel.addButton('advanced', '查看高级功能支持情况', textIcon('高级'), () => run(() => Dialog.alert({
    title: '高级功能支持情况',
    message: '当前应用尚未提供截图、聚光灯、屏幕涂鸦、排除窗口、添加水印、提词器、按键显示、定时录制。\n\n暂停、系统声音、麦克风和摄像头也暂不可用。',
  }), '无法打开高级功能说明'));
  panel.on('close', () => {
    if (controls !== panel) return;
    controls = undefined;
    controlsVisible = false;
    controlsExpanded = false;
    rendered.clear();
    void render().catch(() => {});
  });
  panel.onError(error => console.log('SCREEN_RECORDER_UI_ERROR=' + errorMessage(error)));
  return panel;
}
toolbar.on('close', () => { closed = true; void requestExit(); });
toolbar.onError(error => console.log('SCREEN_RECORDER_UI_ERROR=' + errorMessage(error)));
automation.app.onAction(event => {
  if (event.id === 'app.quit-requested') return requestExit();
  if (event.id === 'opendesk.open' && !closed && !quitting && !startingCapture && !recorder.status().busy) {
    controlsExpanded = true;
    return render();
  }
}, {guardQuit: shell.guardQuit === true});

await refreshPermissions();
pickDisplay();
try { profile = await profileStore.load(); }
catch (error) {
  console.log('SCREEN_RECORDER_PROFILE_LOAD_ERROR=' + errorMessage(error));
  feedback = {text: '无法读取录屏设置，已使用默认值', tone: 'warning'};
}
await render();
const shown = await toolbar.show();
transportHeight = shown.bounds.height;
await render();
console.log('SCREEN_RECORDER_NATIVE_UI_READY=' + JSON.stringify(shown));
timer = setInterval(async () => {
  if (closed || quitting || ticking) return;
  ticking = true;
  try {
    // Older development manifests kept the main window alive by hiding it.
    // The current manifest uses the native pre-close quit guard instead.
    if (shell.closeBehavior === 'hide') {
      const window = await toolbar.getState();
      if (window.status === 'hidden' && !window.visible) { await requestExit(); return; }
    }
    if (!operation && !recorder.status().busy) refreshDisplays();
    await render();
  } catch (error) { console.log('SCREEN_RECORDER_UI_ERROR=' + errorMessage(error)); }
  finally { ticking = false; }
}, 250);

const api = automation.app.automation;
if (api?.available) {
  try {
    await api.register({libraryPath: Execution.scriptDir, operations: [
      {name:'screenRecorder.status',version:1,scopes:['metadata.read'],inputSchema:{type:'object',additionalProperties:false},outputSchema:{type:'object',properties:{phase:{type:'string'},busy:{type:'boolean'},blocked:{type:'boolean'},elapsedMs:{type:'number'}},required:['phase','busy','blocked','elapsedMs'],additionalProperties:false},handler:()=>{const s=recorder.status();return {phase:s.phase,busy:s.busy,blocked:s.blocked,elapsedMs:s.elapsedMs};}},
      {name:'screenRecorder.result',version:1,scopes:['content.read'],inputSchema:{type:'object',additionalProperties:false},outputSchema:{type:'object',properties:{available:{type:'boolean'},output:{type:'string'},sizeBytes:{type:'number'},durationMs:{type:'number'},playbackVerified:{type:'boolean'}},required:['available','output','sizeBytes','durationMs','playbackVerified'],additionalProperties:false},handler:()=>{const r=recorder.result();return {available:!!r,output:r?.output||'',sizeBytes:r?.sizeBytes||0,durationMs:r?.durationMs||0,playbackVerified:false};}}
    ]});
  } catch (error) { console.log('SCREEN_RECORDER_AUTOMATION_UNAVAILABLE=' + errorMessage(error)); }
}
