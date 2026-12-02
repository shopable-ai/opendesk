'use strict';

// App Mode loads a plain script. Resolve only explicitly supplied package modules.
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
const {createNativeRecorder, openLocalRecordingPath, createRecordingProfileStore, PROFILE_OPTIONS} = loadRecordingModule('native-runtime.js', {
  './native-core.js': loadRecordingModule('native-core.js'),
  './openscreen-runtime.js': loadRecordingModule('openscreen-runtime.js'),
});

const TITLE = 'OpenDesk Screen Recorder';
const shell = automation.app.getCapabilities();
if (!shell.enabled || !shell.available) throw new Error('APP_MODE_UNAVAILABLE');
const macOS = System.getPlatformInfo().os === 'darwin';
const presentation = macOS && typeof ui !== 'undefined' && typeof ui.createTrustedWindow === 'function';
const placement = {mode: 'anchor', horizontal: 'center', vertical: 'bottom', margin: 16, display: 'active'};
const toolbar = new FloatingWindow({
  id: presentation ? 'recorderTransport' : 'screenRecorder', title: TITLE, theme: 'dark', alwaysOnTop: true, draggable: true,
  keyboardNavigation: macOS,
  toolbar: {maxColumns: 4, maxRows: 1}, position: placement,
});
const recorder = createNativeRecorder(() => {
  if (presentation) return consoleWindow?.getState();
  return !closed && toolbar.getState();
}, {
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
let countdownEnd = 0, cancelCountdown, auxiliary = null, advancedExpanded = false, toolsPanel;
let excludedWindows = [], suppressSetup = false, folderInvalid = false, teleprompter, openLibraryWindow, libraryWindow;
let preferencesModule, toolPanelsModule;
let renderTail = Promise.resolve();
let consoleResizeTail = Promise.resolve();
let consoleWindow, consoleVisible = false, transportVisible = false;
let consoleStateKey, consoleContentHeight, consoleReadyBounds;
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
  case 'paused': return {text: '已暂停 · ' + clock(state.elapsedMs), tone: 'warning'};
  case 'starting': return {text: '正在启动录制…', tone: 'warning'};
  case 'stopping': return {text: '正在保存…', tone: 'warning'};
    case 'selecting': return {text: windowPicker ? '选择录制窗口' : '拖动选区 · Esc 取消', tone: 'primary'};
  }
  if (state.blocked) return {text: '录制状态不明，请退出', tone: 'error'};
  if (shell.guardQuit !== true) return {text: '请更新 OpenDesk 宿主', tone: 'error'};
  if (!available) return {text: '录制不可用 · 检查引擎', tone: 'error'};
  if (!permissionOK) return {text: '请开启屏幕录制权限', tone: 'warning'};
  if (folderInvalid) return {text: '保存目录不可用，请重选', tone: 'error'};
  if (feedback) return feedback;
  if (!selected) return {text: '没有可用的录制来源', tone: 'warning'};
  if (state.phase === 'failed') return {text: '录制已中断，可重试', tone: 'error'};
  if (state.phase === 'saved') return {text: '已保存 · ' + clock(state.elapsedMs), tone: 'success'};
  return {text: native ? '系统录制 · 试用' : '准备就绪', tone: 'secondary'};
}

function render() {
  const next = renderTail.then(async () => {
    if (closed || quitting) return;
    const state = recorder.status();
    const {showCursor, autoStopSeconds} = profile;
    const native = capabilities?.engine === 'opendesk-native';
    const available = capabilities?.recording.supported === true;
    const ready = shell.guardQuit === true && available && permissionOK && !folderInvalid;
    const capturing = state.phase === 'recording' || state.phase === 'paused';
    const canEdit = !operation && !state.busy;
    const starting = (startingCapture && !state.busy) || state.phase === 'starting';
    const compact = startingCapture || state.busy;
    const showControls = !presentation && controlsExpanded && !compact && !suppressSetup;
    if (showControls && !controls && transportHeight !== undefined) controls = createControls();
    const panel = controls;
    if (compact && auxiliary) await closeAuxiliary();
    if (toolsPanel && !showControls && (await toolsPanel.getState()).visible) await toolsPanel.hide();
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
      record: {label: countdownEnd ? '取消录制倒计时' : capturing ? '停止并保存录屏' : '开始录制屏幕',
        icon: countdownEnd ? textIcon('取消') : capturing ? (presentation ? 'stop.fill' : textIcon('停止')) : 'video.circle.fill',
        active: capturing || (ready && canEdit && !!selected), busy: !countdownEnd && (starting || state.phase === 'stopping'),
        disabled: !countdownEnd && Boolean(operation || state.blocked || (!capturing && (!ready || !canEdit || !selected)))},
      transport: {label: state.phase === 'paused' ? '继续录制' : '暂停录制',
        icon: state.phase === 'paused' ? 'play.fill' : 'pause.fill',
        disabled: !capturing || !!operation || capabilities?.recording?.pause !== true},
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
      preferences: {disabled: !canEdit},
      library: {disabled: !canEdit || !macOS},
      camera: {disabled: !canEdit},
    };
    const status = countdownEnd ? {text: '即将开始 · ' + Math.max(1, Math.ceil((countdownEnd - Date.now()) / 1000)) + ' 秒', tone: 'primary'}
      : starting ? {text: '正在启动录制…', tone: 'warning'} : statusLabel(state, native, available);
    const changed = async (id, values, update) => {
      const key = JSON.stringify(values);
      if (rendered.get(id) === key) return;
      await update(id, values);
      rendered.set(id, key);
    };
    if (presentation) {
      const showConsole = !suppressSetup;
      const showTransport = !suppressSetup && compact && state.phase !== 'selecting';
      if (consoleVisible && !showConsole) {
        await consoleWindow.hide();
        if ((await consoleWindow.getState()).visible) throw new Error('RECORDING_CONTROLS_STILL_VISIBLE');
        consoleVisible = false;
      }
      if (showTransport !== transportVisible) {
        const {bounds} = await consoleWindow.getState();
        if (showTransport) {
          consoleReadyBounds = bounds;
          const width = Math.min(bounds.width, autoStopSeconds ? 489 : 401);
          const height = 86;
          await consoleWindow.setBounds({x: bounds.x + (bounds.width - width) / 2,
            y: bounds.y + bounds.height - height, width, height});
          await consoleWindow.setAlwaysOnTop(true);
        } else {
          await consoleWindow.setAlwaysOnTop(false);
          await consoleWindow.setBounds(consoleReadyBounds);
        }
        transportVisible = showTransport;
      }
      if (showConsole && !consoleVisible && consoleWindow) {
        consoleVisible = (await consoleWindow.show()).visible;
      }
      await publishConsole({type: 'state', status, canEdit: canEdit && !compact, permissionOK,
        live: showTransport ? {counting: !!countdownEnd, phase: state.phase, text: status.text,
          time: countdownEnd ? Math.max(1, Math.ceil((countdownEnd - Date.now()) / 1000)) + ' 秒' : clock(state.elapsedMs),
          remaining: capturing && autoStopSeconds ? clock(Math.max(0, autoStopSeconds * 1000 - state.elapsedMs)) : '',
          canPause: !buttons.transport.disabled, canStop: !buttons.record.disabled || !!countdownEnd,
          canScreenshot: capturing && !operation} : null,
        canStart: !buttons.record.disabled && !compact && !state.blocked,
        canSelectRegion: !buttons.region.disabled && !compact,
        sourceMode: selected?.type === 'window' ? '窗口' : selected?.type === 'region' ? '区域' : '全屏',
        sourceDescription: source + (selected ? ' · ' + format : ''),
        region: selected?.type === 'region' ? selected.width + ' × ' + selected.height : '',
        audioMode: usableAudioMode(), audioModes: capabilities?.recording?.audioModes || [],
        autoStop: autoStopSeconds || 0, countdown: profile.countdown || 0,
        videoOptions: canEdit && capabilities?.recording?.videoOptions === true,
        result: result?.output || null, duration: result ? clock(result.durationMs) : '',
        fps: String(profile.fps || 30), quality: String(profile.maxHeight || 1080),
      });
      return;
    }
    const updates = Object.entries(buttons).map(([id, values]) => {
      const window = ['record', 'transport', 'tools'].includes(id) ? toolbar : panel;
      return window && changed(id, values, (id, patch) => window.updateButton(id, patch));
    });
    updates.push(changed('status', status, (id, patch) => toolbar.updateLabel(id, patch)));
    if (panel) updates.push(changed('source', {text: source + ' · ' + format, tone: 'secondary'},
      (id, patch) => panel.updateLabel(id, patch)));
    if (panel && typeof panel.updateControl === 'function') {
      updates.push(changed('sound', {value: usableAudioMode(), disabled: !canEdit || !capabilities?.recording?.audioModes?.length},
        (id, patch) => panel.updateControl(id, patch)));
    }
    await Promise.all(updates);
    if (panel && showControls && !closed && !quitting && !controlsVisible && panel === controls) {
      const shown = await panel.show();
      if (panel === controls) controlsVisible = shown.visible;
    }
    if (showControls && advancedExpanded && panel) {
      if (!toolsPanel) toolsPanel = createAdvanced((await panel.getState()).bounds?.height || 80);
      if (!(await toolsPanel.getState()).visible) await toolsPanel.show();
    } else if (toolsPanel && (await toolsPanel.getState()).visible) await toolsPanel.hide();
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
      console.log('SCREEN_RECORDER_ACTION_ERROR=' + code + ' ' + String(error?.message || ''));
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
  cancelCountdown?.();
  windowPicker?.abort();
  if (timer !== null) clearInterval(timer);
  return (async () => {
    try {
      if (operation) await operation;
      const saving = recorder.status().busy;
      if (presentation && saving && transportVisible) await consoleWindow.postMessage({type: 'saving'}).catch(() => {});
      const result = await recorder.shutdown();
      if (saving) logResult(result);
    } catch (error) {
      const message = errorMessage(error);
      console.log('SCREEN_RECORDER_QUIT_FINALIZE_FAILED=' + message);
      await Dialog.alert({title: '退出前未能确认保存', message: '请检查保存目录。若没有这次的成片，请重新录制。\n\n' + message, level: 'error'});
    } finally {
      await Promise.allSettled([closeAuxiliary(), teleprompter?.close(), libraryWindow?.close()]);
      await syncShortcuts(false).catch(() => {});
      await automation.app.quit();
    }
  })();
}

function recordAction() {
  if (cancelCountdown) { cancelCountdown(); return; }
  if (['recording', 'paused'].includes(recorder.status().phase)) {
    return run(async () => logResult(await recorder.stop()), '保存失败，请检查磁盘');
  }
  if (!permissionOK || folderInvalid || shell.guardQuit !== true || !capabilities?.recording.supported || !selected) return;
  return run(async () => {
    startingCapture = true;
    try {
      const shouldStart = profile.countdown ? waitCountdown(profile.countdown) : Promise.resolve(true);
      await render();
      if (!await shouldStart) return;
      const {showCursor, autoStopSeconds} = profile;
      const prompt = teleprompter?.getState();
      if (prompt?.captureBlocked) throw new Error('TELEPROMPTER_EDITOR_ACTIVE');
      if (prompt?.visible && capabilities.engine !== 'openscreen') await teleprompter.close();
      if (libraryWindow) { await libraryWindow.close(); libraryWindow = null; }
      const params = PROFILE_OPTIONS ? {
        audioMode: usableAudioMode(), microphoneId: profile.microphoneId, microphoneGain: profile.microphoneGain,
        filePrefix: profile.filePrefix, ...(capabilities.recording.videoOptions ? {fps: profile.fps, maxHeight: profile.maxHeight} : {}),
        ...(capabilities.engine === 'openscreen' && selected.type === 'display' ? {excludedWindows} : {}),
        ...(capabilities.engine === 'openscreen' && prompt?.nativeWindowId ? {overlayWindowIds: [prompt.nativeWindowId]} : {}),
      } : {};
      if (!closed && !quitting) await recorder.start({confirmed: true, target: selected, showCursor,
        ...params, ...(autoStopSeconds ? {autoStopSeconds} : {})});
    } finally { startingCapture = false; }
  }, '未能开始录制，请重试', {invalidateSource: true});
}

function waitCountdown(seconds) {
  countdownEnd = Date.now() + seconds * 1000;
  return new Promise(resolve => {
    const finish = start => {
      clearTimeout(id);
      countdownEnd = 0;
      cancelCountdown = null;
      resolve(start);
    };
    const id = setTimeout(() => finish(true), seconds * 1000);
    cancelCountdown = () => finish(false);
  });
}

function transportAction() {
  const phase = recorder.status().phase;
  if (!capabilities?.recording?.pause || !['recording', 'paused'].includes(phase)) return;
  return run(() => phase === 'paused' ? recorder.resume() : recorder.pause(), '操作失败，请停止并保存录像');
}

if (!presentation) {
  toolbar.addButton('record', '开始录制屏幕', 'video.circle.fill', recordAction);
  toolbar.addButton('transport', '暂停录制', 'pause.fill', transportAction);
  toolbar.addLabel('status', '正在检查录制能力…', {width: 164});
  toolbar.addSeparator('transportTools');
  toolbar.addButton('tools', '收起录屏控制台', textIcon('收起'), () => run(() => {
    if (!recorder.status().busy) controlsExpanded = !controlsExpanded;
  }, '无法切换控制台'));
}

async function applyProfile(patch) {
  if (closed || quitting || recorder.status().busy) return;
  const next = PROFILE_OPTIONS ? {...PROFILE_OPTIONS, ...profile, ...patch, version: 2} : {...profile, ...patch};
  if (profileStore.available) await profileStore.save(next);
  profile = next;
}

const soundModes = [
  ['mixed', '系统声音和麦克风'], ['system', '系统声音'], ['microphone', '麦克风'], ['none', '不录制声音'],
];

function usableAudioMode() {
  return capabilities?.recording?.audioModes?.includes(profile.audioMode) ? profile.audioMode : 'none';
}

async function closeAuxiliary() {
  if (!auxiliary) return;
  const window = auxiliary;
  auxiliary = null;
  return window.close();
}

async function openPanel(title, configure) {
  await closeAuxiliary();
  if (closed || quitting || startingCapture) return;
  const window = new FloatingWindow({title, theme: 'dark', orientation: 'vertical', draggable: true, alwaysOnTop: true,
    position: {...placement, vertical: 'center'}});
  configure(window);
  window.on('close', () => {
    if (auxiliary === window) auxiliary = null;
    void consoleWindow?.postMessage({type: 'focus'}).catch(() => {});
  });
  window.onError(error => console.log('SCREEN_RECORDER_UI_ERROR=' + errorMessage(error)));
  auxiliary = window;
  try { await window.show(); }
  catch (error) { if (auxiliary === window) await closeAuxiliary(); throw error; }
}

function panelActions(window, apply) {
  window.addButton('dismiss', '取消并关闭', textIcon('取消'), closeAuxiliary);
  window.addButton('apply', '应用设置', textIcon('应用'), async () => {
    if (auxiliary !== window || recorder.status().busy || operation || quitting) return;
    try {
      await apply();
      if (auxiliary === window) await closeAuxiliary();
      await render();
    } catch (error) {
      console.log('SCREEN_RECORDER_PREFS_ERROR=' + errorMessage(error));
      if (auxiliary === window) await Dialog.alert({title: '无法应用设置', message: '请检查设置值和系统权限。', level: 'error'});
    }
  });
}

function optionList(values) {
  return values.map(([value, label]) => ({value: String(value), label}));
}

async function openSoundSettings() {
  const micAvailable = capabilities?.recording?.audioModes?.includes('microphone');
  const devices = micAvailable ? await recorder.microphones() : [];
  return openPanel('声音设置', window => {
    window.addLabel('micTitle', micAvailable ? '麦克风输入' : '当前录制格式或系统不支持麦克风', {width: 240});
    const choices = optionList([['default', '系统默认设备'], ...devices.slice(0, 11).map((device, i) =>
      [i, Array.from(device.label).slice(0, 40).join('')])]);
    const selectedIndex = devices.findIndex(device => device.id === profile.microphoneId);
    let deviceIndex = selectedIndex >= 0 && selectedIndex < 11 ? String(selectedIndex) : 'default';
    let gain = profile.microphoneGain;
    if (choices.length > 1) {
      window.addSelect('device', '麦克风设备', {options: choices, value: deviceIndex, width: 310}, event => { deviceIndex = event.value; });
    } else {
      window.addLabel('deviceStatus', micAvailable ? '未检测到可选设备' : '请使用支持的 MP4 来源', {width: 240, tone: 'secondary'});
    }
    window.addLabel('gainTitle', '麦克风音量', {width: 240});
    window.addSlider('gain', '麦克风音量', {min: 0, max: 2, step: 0.05, value: gain, width: 310, disabled: !micAvailable},
      event => { gain = event.value; });
    panelActions(window, () => applyProfile({microphoneId: deviceIndex === 'default' ? '' : devices[Number(deviceIndex)].id, microphoneGain: gain}));
  });
}

function openRecordingSettings() {
  return openPanel('录制设置', window => {
    const draft = {...profile};
    const canConfigureVideo = capabilities?.recording?.videoOptions === true;
    const select = (key, title, choices, disabled = false) => {
      window.addLabel(key + 'Title', title, {width: 240});
      window.addSelect(key, title, {options: optionList(choices), value: String(draft[key]), width: 310, disabled},
        event => { draft[key] = Number(event.value); });
    };
    select('fps', '帧率', [[24, '24 帧/秒'], [30, '30 帧/秒'], [60, '60 帧/秒']], !canConfigureVideo);
    select('maxHeight', '分辨率上限（保持比例）', [[720, '720p'], [1080, '1080p'], [2160, '2160p']], !canConfigureVideo);
    select('countdown', '倒计时', [[0, '关闭'], [3, '3 秒'], [5, '5 秒'], [10, '10 秒']]);
    window.addSwitch('showPointer', '录制鼠标指针', {value: draft.showCursor, width: 310}, event => { draft.showCursor = event.checked; });
    window.addLabel('quality', '画质：由录制引擎控制', {width: 240, tone: 'secondary'});
    panelActions(window, () => applyProfile(draft));
  });
}

function openStorageSettings() {
  return openPanel('保存设置', window => {
    const draft = {...profile};
    window.addLabel('formatTitle', '默认录制格式', {width: 240});
    window.addSelect('format', '默认录制格式', {options: optionList([['mp4', 'MP4 · OpenScreen'], ['mov', 'MOV · 系统录制']]),
      value: draft.format, width: 310, disabled: !capabilities?.regionAvailable}, event => { draft.format = event.value; });
    window.addLabel('folderTitle', '保存目录', {width: 240});
    window.addInput('outputFolder', '保存目录', {value: draft.folder, placeholder: '默认「影片 / OpenDesk Screen Recorder」',
      maxLength: 256, width: 310}, event => { draft.folder = event.value.trim(); });
    window.addLabel('prefixTitle', '文件名前缀', {width: 240});
    window.addInput('outputPrefix', '文件名前缀', {value: draft.filePrefix, maxLength: 40, width: 310},
      event => { draft.filePrefix = event.value.trim(); });
    panelActions(window, async () => {
      draft.folder = (await window.getControlState('outputFolder')).value.trim();
      draft.filePrefix = (await window.getControlState('outputPrefix')).value.trim();
      recorder.setOutputFolder(draft.folder);
      try { await applyProfile(draft); }
      catch (error) { recorder.setOutputFolder(profile.folder); throw error; }
      folderInvalid = false;
      recorder.setEngine(draft.format === 'mov' ? 'opendesk-native' : 'openscreen');
      pickDisplay();
      await refreshPermissions();
    });
  });
}

const activeShortcuts = new Set();
async function syncShortcuts(enable) {
  if (typeof globalShortcut === 'undefined') {
    if (enable) throw new Error('GLOBAL_SHORTCUT_UNAVAILABLE');
    return;
  }
  if (!enable) {
    for (const key of activeShortcuts) {
      await globalShortcut.unregister(key);
      activeShortcuts.delete(key);
    }
    return;
  }
  try {
    for (const [key, callback] of [['CommandOrControl+Shift+Alt+R', recordAction], ['CommandOrControl+Shift+Alt+P', transportAction]]) {
      if (activeShortcuts.has(key)) continue;
      await globalShortcut.register(key, callback);
      activeShortcuts.add(key);
    }
  } catch (error) {
    await syncShortcuts(false);
    throw error;
  }
}

function openShortcuts() {
  return openPanel('快捷键设置', window => {
    let enabled = profile.globalShortcuts;
    window.addLabel('localKeys', '窗口内：Tab 选控件，回车执行', {width: 240});
    window.addSwitch('enableGlobal', '启用系统全局快捷键', {value: enabled, width: 310, disabled: typeof globalShortcut === 'undefined'},
      event => { enabled = event.checked; });
    window.addLabel('recordKeys', '⌘⇧⌥R  开始 / 停止', {width: 240});
    window.addLabel('transportKeys', '⌘⇧⌥P  暂停 / 继续', {width: 240});
    panelActions(window, async () => {
      await syncShortcuts(enabled);
      try { await applyProfile({globalShortcuts: enabled}); }
      catch (error) { await syncShortcuts(profile.globalShortcuts); throw error; }
    });
  });
}

async function openPreferences() {
  if (!presentation) return openRecordingSettings();
  await closeAuxiliary();
  if (closed || quitting || startingCapture) return;
  const {openNativePreferences} = preferencesModule ??= loadRecordingModule('native-preferences-ui.js');
  auxiliary = await openNativePreferences({
    profile,
    canConfigureVideo: capabilities?.recording?.videoOptions === true,
    canSelectFormat: capabilities?.regionAvailable === true,
    shortcutsAvailable: typeof globalShortcut !== 'undefined',
    async onApply(patch) {
      if (closed || quitting || recorder.status().busy || operation) throw new Error('RECORDING_BUSY');
      const previous = profile;
      try {
        if ('folder' in patch) recorder.setOutputFolder(patch.folder);
        if ('globalShortcuts' in patch) await syncShortcuts(patch.globalShortcuts);
        await applyProfile(patch);
      } catch (error) {
        if ('folder' in patch) recorder.setOutputFolder(previous.folder);
        if ('globalShortcuts' in patch) await syncShortcuts(previous.globalShortcuts);
        throw error;
      }
      if ('folder' in patch) folderInvalid = false;
      if ('format' in patch) {
        recorder.setEngine(patch.format === 'mov' ? 'opendesk-native' : 'openscreen');
        pickDisplay();
        await refreshPermissions();
      }
      return true;
    },
    onClose(window) {
      if (auxiliary === window) auxiliary = null;
      return consoleWindow?.postMessage({type: 'focus'}).catch(() => {});
    },
  });
}

async function openToolPanel(tool) {
  await closeAuxiliary();
  if (closed || quitting || startingCapture) return;
  const {openNativeToolPanel} = toolPanelsModule ??= loadRecordingModule('native-tool-panels.js');
  auxiliary = await openNativeToolPanel({tool, onClose(window) {
    if (auxiliary === window) auxiliary = null;
    return consoleWindow?.postMessage({type: 'focus'}).catch(() => {});
  }});
}

let screenshots, library, lastScreenshot;
let screenshotChoices = new Map();

async function screenshotTarget(type, currentTarget, {live = false, review = false} = {}) {
  await closeAuxiliary();
  if (!screenshots) {
    const {createNativeScreenshot} = loadRecordingModule('native-screenshot.js');
    screenshots = createNativeScreenshot({outputRoot: recorder.outputRoot, captureWindow: async (target, path) => {
      const alive = async () => (await recorder.windows()).some(window => window.windowId === target.windowId &&
        window.windowOwnerPid === target.windowOwnerPid);
      if (!await alive()) throw new Error('TARGET_UNAVAILABLE');
      const captured = await Command.run('/usr/sbin/screencapture', ['-x', '-t', 'png', '-l', String(target.windowId), path],
        {timeout: 10000, emitOutput: false});
      if (captured.exitCode !== 0 || !await alive()) throw new Error('WINDOW_SCREENSHOT_FAILED');
    }});
  }
  let result;
  suppressSetup = !live;
  try {
    await render();
    if (!presentation) await toolbar.hide();
    let target = currentTarget;
    if (!target && type === 'region') target = await screenshots.selectRegion();
    else if (!target && type === 'display') {
      const display = displays.find(item => item.id === selected?.displayId) || displays.find(item => item.isPrimary) || displays[0];
      if (!display) throw new Error('TARGET_UNAVAILABLE');
      target = {type, displayId: display.id, displayIndex: display.index};
    } else if (!target) {
      windowPicker = new AbortController();
      try { target = await recorder.selectWindow(windowPicker.signal); }
      finally { windowPicker = null; }
    }
    if (quitting) return;
    result = await screenshots.capture({target});
  } finally {
    suppressSetup = false;
    if (!presentation && !quitting) await toolbar.show();
  }
  feedback = {text: '截图已保存', tone: 'success'};
  console.log('SCREEN_RECORDER_SCREENSHOT=' + JSON.stringify(result));
  if (review) return result;
  const show = await Dialog.confirm({title: '截图已保存', message: result.width + ' × ' + result.height + ' PNG',
    confirmText: '打开截图', cancelText: '完成'});
  if (show) await openLocalRecordingPath(result.output);
}

async function openScreenshot() {
  if (presentation) {
    await closeAuxiliary();
    refreshDisplays();
    const display = displays.find(item => item.id === selected?.displayId) || displays.find(item => item.isPrimary) || displays[0];
    const choices = new Map();
    const current = selected?.type === 'display' ? '当前录制来源 · 显示器 ' + selected.displayIndex
      : selected?.type === 'region' ? '当前录制来源 · ' + selected.width + ' × ' + selected.height
        : '当前录制来源 · 窗口';
    if (selected) {
      const {type, windowId, windowOwnerPid, displayId, displayIndex, x, y, width, height} = selected;
      choices.set('current', type === 'window' ? {type, windowId, windowOwnerPid}
        : type === 'region' ? {type, displayId, displayIndex, x, y, width, height} : {type, displayId, displayIndex});
    }
    if (display) choices.set('display', {type: 'display', displayId: display.id, displayIndex: display.index});
    if (Screen.getCaptureCapabilities?.()?.selector?.supported === true) choices.set('region', {type: 'region'});
    let windows = [];
    if (permissionOK) {
      const ownId = (await consoleWindow.getState()).nativeWindowId;
      try {
        windows = (await recorder.windows()).filter(item => item.windowId !== ownId).slice(0, 80).map(item => {
          const id = 'window:' + item.windowOwnerPid + ':' + item.windowId;
          choices.set(id, {type: 'window', windowId: item.windowId, windowOwnerPid: item.windowOwnerPid});
          return {id, label: Array.from(item.label).slice(0, 110).join('')};
        });
      } catch (error) {
        if (errorMessage(error) !== 'NO_RECORDING_WINDOWS') console.log('SCREEN_RECORDER_SCREENSHOT_WINDOWS=' + errorMessage(error));
      }
    }
    lastScreenshot = null;
    screenshotChoices = choices;
    return consoleWindow.postMessage({type: 'screenshot', permissionOK, current: choices.has('current') ? current : '',
      display: display ? '显示器 ' + display.index + ' · ' + display.pixelWidth + ' × ' + display.pixelHeight : '',
      region: choices.has('region'), windows});
  }
  return openPanel('截图', window => {
    const shot = (id, label, icon) => window.addButton(id, label, icon,
      () => run(() => screenshotTarget(id), '截图失败，请检查权限和保存目录'));
    shot('display', '全屏截图', 'display');
    shot('region', '区域截图', 'crop');
    shot('window', '选择窗口截图', 'photo.on.rectangle');
  });
}

async function applyScreenshot(choice) {
  try {
    const target = screenshotChoices.get(choice);
    if (!target) throw new Error('TARGET_UNAVAILABLE');
    const result = await screenshotTarget(target.type, choice === 'region' ? null : target, {review: true});
    if (!result) return;
    lastScreenshot = result;
    await consoleWindow.postMessage({type: 'screenshotResult', summary: result.width + ' × ' + result.height + ' PNG'});
  } catch (error) {
    const code = errorMessage(error);
    const message = code === 'CANCELED' ? '已取消选区。' : code === 'SCREEN_RECORDING_PERMISSION_REQUIRED' ? '请开启屏幕录制权限。'
      : code === 'TARGET_UNAVAILABLE' ? '截图来源已变化，请重新选择。' : '截图失败，请检查权限和保存目录。';
    await consoleWindow.postMessage({type: 'screenshotResult', error: message});
    throw error;
  }
}

async function openLibrary() {
  if (!library) {
    const {createRecordingLibrary} = loadRecordingModule('recording-library.js');
    library = createRecordingLibrary({outputRoot: recorder.outputRoot, openPath: openLocalRecordingPath});
    const {createRecordingLibraryWindow} = loadRecordingModule('recording-library-ui.js');
    openLibraryWindow = createRecordingLibraryWindow({library, onError: error => console.log('SCREEN_RECORDER_LIBRARY_ERROR=' + errorMessage(error))});
  }
  await closeAuxiliary();
  libraryWindow = await openLibraryWindow();
}

function openTeleprompter() {
  if (!teleprompter) {
    const {createNativeTeleprompter} = loadRecordingModule('native-teleprompter.js');
    teleprompter = createNativeTeleprompter();
  }
  return teleprompter.openEditor();
}

const windowIdentity = window => window.windowOwnerPid + ':' + window.windowId;

async function listExcludableWindows() {
  const ownId = (await consoleWindow.getState()).nativeWindowId;
  try { return (await recorder.windows()).filter(window => window.windowId !== ownId); }
  catch (error) {
    if (errorMessage(error) !== 'NO_RECORDING_WINDOWS') throw error;
    return [];
  }
}

async function openExclusion() {
  if (presentation) {
    const supported = capabilities.engine === 'openscreen' && selected?.type === 'display';
    const reason = !supported ? '排除窗口适用于 OpenScreen 全屏 MP4。'
      : !permissionOK ? '请开启屏幕录制权限后读取窗口。' : '';
    const windows = reason ? [] : await listExcludableWindows();
    const choices = new Set(excludedWindows.map(windowIdentity));
    return consoleWindow.postMessage({type: 'exclusion', reason, windows: windows.map(window => ({
      id: windowIdentity(window), label: window.label, checked: choices.has(windowIdentity(window)),
    }))});
  }
  if (capabilities.engine !== 'openscreen' || selected?.type !== 'display') {
    return Dialog.alert({title: '排除窗口', message: '排除窗口适用于 OpenScreen 全屏 MP4。'});
  }
  const windows = (await recorder.windows()).slice(0, 12);
  const current = new Set(excludedWindows.map(windowIdentity));
  return openPanel('排除窗口', panel => {
    if (!windows.length) panel.addLabel('empty', '没有可排除的窗口', {width: 240});
    windows.forEach((window, index) => {
      const id = windowIdentity(window);
      panel.addCheckbox('excluded' + index, Array.from(window.label).slice(0, 37).join(''), {value: current.has(id), width: 310},
        event => event.checked ? current.add(id) : current.delete(id));
    });
    panelActions(panel, () => {
      excludedWindows = windows.filter(window => current.has(windowIdentity(window)))
        .map(({windowId, windowOwnerPid}) => ({windowId, windowOwnerPid}));
    });
  });
}

async function applyExclusion(ids) {
  try {
    if (!permissionOK || capabilities.engine !== 'openscreen' || selected?.type !== 'display') {
      throw new Error('EXCLUSION_UNAVAILABLE');
    }
    const chosen = new Set(ids);
    const targets = chosen.size ? (await listExcludableWindows()).filter(window => chosen.has(windowIdentity(window))) : [];
    if (targets.length !== chosen.size) throw new Error('EXCLUSION_WINDOW_UNAVAILABLE');
    excludedWindows = targets.map(({windowId, windowOwnerPid}) => ({windowId, windowOwnerPid}));
    await consoleWindow.postMessage({type: 'exclusionResult', ok: true});
  } catch (error) {
    await consoleWindow.postMessage({type: 'exclusionResult', ok: false});
    throw error;
  }
}

async function chooseRegion() {
  const enableNative = capabilities.engine === 'openscreen';
  if (enableNative && !presentation && !await confirmMOV(true)) return;
  await closeAuxiliary();
  const region = await recorder.selectRegion();
  if (enableNative) {
    recorder.setEngine('opendesk-native');
    capabilities = recorder.capabilities();
  }
  selected = region;
}

async function chooseWindow() {
  await closeAuxiliary();
  windowPicker = new AbortController();
  try {
    const window = await recorder.selectWindow(windowPicker.signal);
    recorder.setEngine('openscreen');
    capabilities = recorder.capabilities();
    selected = window;
  } finally {
    windowPicker = null;
  }
}

async function requestScreenPermission() {
  await refreshPermissions();
  if (!permissionOK) {
    await page.requestPermissions({capabilities: ['screenCapture'], openSettings: true, forceOpenSettings: true});
    await refreshPermissions();
  }
}

let sourceChoices = new Map();
async function openSource() {
  refreshDisplays();
  const choices = new Map();
  const display = displays.map(item => {
    const id = 'display:' + item.index;
    choices.set(id, {type: 'display', displayIndex: item.index, displayId: item.id});
    return {id, label: '显示器 ' + item.index,
      details: item.pixelWidth + ' × ' + item.pixelHeight + (item.isPrimary ? ' · 主显示器' : '')};
  });
  let windows = [], windowError = '';
  if (!permissionOK || !capabilities.windowAvailable) windowError = '当前没有可用的窗口录制能力。';
  else {
    const ownId = (await consoleWindow.getState()).nativeWindowId;
    try {
      windows = (await recorder.windows()).filter(item => item.windowId !== ownId).slice(0, 80).map(item => {
        const id = 'window:' + item.windowOwnerPid + ':' + item.windowId;
        choices.set(id, {type: 'window', windowId: item.windowId, windowOwnerPid: item.windowOwnerPid});
        return {id, label: Array.from(item.label).slice(0, 110).join('')};
      });
    } catch (error) {
      if (errorMessage(error) !== 'NO_RECORDING_WINDOWS') windowError = '无法读取可录制窗口。';
    }
  }
  sourceChoices = choices;
  const mode = selected?.type || 'display';
  const current = mode === 'window' ? 'window:' + selected.windowOwnerPid + ':' + selected.windowId
    : (selected?.displayIndex ? 'display:' + selected.displayIndex : display[0]?.id) || null;
  await consoleWindow.postMessage({type: 'source', mode, selected: current, display, window: windows, windowError,
    region: permissionOK && capabilities.regionAvailable === true});
}

async function applySource(choice) {
  if (choice?.mode === 'region') {
    if (!permissionOK || !capabilities.regionAvailable) return;
    return chooseRegion();
  }
  const candidate = sourceChoices.get(choice?.id);
  if (!candidate || candidate.type !== choice.mode) throw new Error('TARGET_UNAVAILABLE');
  if (candidate.type === 'window') {
    if (!(await recorder.windows()).some(item => item.windowId === candidate.windowId && item.windowOwnerPid === candidate.windowOwnerPid)) {
      throw new Error('TARGET_UNAVAILABLE');
    }
  } else {
    refreshDisplays();
    if (!displays.some(item => item.id === candidate.displayId && item.index === candidate.displayIndex)) {
      throw new Error('TARGET_UNAVAILABLE');
    }
  }
  if (capabilities.engine !== 'openscreen') {
    recorder.setEngine('openscreen');
    capabilities = recorder.capabilities();
  }
  selected = candidate;
}

async function applyAutoStop(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 86400) return;
  try {
    await applyProfile({autoStopSeconds: seconds});
    await consoleWindow.postMessage({type: 'autoResult', ok: true});
  } catch (error) {
    await consoleWindow.postMessage({type: 'autoResult', ok: false});
    throw error;
  }
}

let soundDevices;
async function showConsoleSoundSettings() {
  const modes = capabilities?.recording?.audioModes || [];
  let note = '';
  soundDevices = undefined;
  if (modes.includes('microphone')) {
    try {
      soundDevices = await recorder.microphones();
    } catch (error) {
      note = '无法读取可用麦克风。现有设备设置将保留。';
      console.log('SCREEN_RECORDER_AUDIO_DEVICES_ERROR=' + errorMessage(error));
    }
  }
  const devices = soundDevices || [];
  const selected = devices.findIndex(device => device.id === profile.microphoneId);
  if (profile.microphoneId && soundDevices && selected < 0) note = '已选麦克风不在可用列表中，请重新选择设备。';
  await consoleWindow.postMessage({type:'sound', modes, audioMode:usableAudioMode(),
    devices:devices.map(device => device.label), deviceEditable:!!soundDevices, selected, gain:profile.microphoneGain, note});
}

async function applyConsoleSound(patch) {
  try {
    const {audioMode, device, gain} = patch;
    const modes = capabilities?.recording?.audioModes || [];
    if (audioMode !== 'none' && !modes.includes(audioMode)) throw new Error('AUDIO_MODE_UNAVAILABLE');
    if (!Number.isInteger(device) || device < -1 || (device >= 0 && !soundDevices?.[device]) ||
        !Number.isFinite(gain) || gain < 0 || gain > 2) throw new Error('INVALID_SOUND_SETTINGS');
    const changes = {audioMode};
    if (soundDevices) {
      changes.microphoneId = soundDevices[device]?.id || '';
      changes.microphoneGain = gain;
    }
    await applyProfile(changes);
    await consoleWindow.postMessage({type:'soundResult', ok:true});
  } catch (error) {
    await consoleWindow.postMessage({type:'soundResult', ok:false});
    throw error;
  }
}

async function publishConsole(state) {
  if (!consoleWindow) return;
  const key = JSON.stringify(state);
  if (consoleStateKey === key) return;
  await consoleWindow.postMessage(state);
  consoleStateKey = key;
}

const consoleActions = {
  start: recordAction,
  pause: transportAction,
  liveScreenshot() {
    const target = recorder.status().target;
    if (target && ['recording', 'paused'].includes(recorder.status().phase)) {
      return run(() => screenshotTarget(target.type, target, {live: true}), '截图失败，请检查权限和保存目录');
    }
  },
  source: () => run(openSource, '无法打开录制来源'),
  sourceApply: choice => run(() => applySource(choice), '无法选择录制来源'),
  region: () => run(chooseRegion, '无法打开选区，请重试'),
  camera: () => run(() => openToolPanel('camera'), '无法打开摄像头状态'),
  preferences: () => run(openPreferences, '无法打开录制设置'),
  auto: () => consoleWindow.postMessage({type: 'auto', seconds: profile.autoStopSeconds || 0}),
  autoApply: seconds => run(() => applyAutoStop(seconds), '计时设置未保存'),
  screenshot: () => run(openScreenshot, '无法打开截图'),
  screenshotApply: choice => run(() => applyScreenshot(choice), '截图失败，请检查权限和保存目录'),
  screenshotOpen: () => lastScreenshot && run(() => openLocalRecordingPath(lastScreenshot.output), '无法打开截图'),
  exclude: () => run(openExclusion, '无法打开排除窗口'),
  excludeApply: ids => run(() => applyExclusion(ids), '无法应用排除窗口'),
  prompt: () => run(openTeleprompter, '无法打开提词器'),
  library: () => run(openLibrary, '无法打开视频列表'),
  video: () => run(() => openLocalRecordingPath(recorder.result()?.output), '视频打不开，查目录'),
  folder: () => run(() => openLocalRecordingPath(recorder.outputRoot()), '无法打开录屏目录'),
  permission: () => run(requestScreenPermission, '无法检查录制权限'),
  soundSettings: () => run(showConsoleSoundSettings, '无法打开声音设置'),
  soundApply: patch => run(() => applyConsoleSound(patch), '声音设置未保存'),
  audioMode: value => {
    if (capabilities?.recording?.audioModes?.includes(value)) return run(() => applyProfile({audioMode: value}), '声音设置未保存');
  },
  fps: value => {
    if (capabilities?.recording?.videoOptions && [30, 60].includes(Number(value))) {
      return run(() => applyProfile({fps: Number(value)}), '帧率设置未保存');
    }
  },
  quality: value => {
    if (capabilities?.recording?.videoOptions && [720, 1080, 2160].includes(Number(value))) {
      return run(() => applyProfile({maxHeight: Number(value)}), '画质设置未保存');
    }
  },
};
for (const [id, title] of [['spotlight', '聚光灯'], ['drawing', '屏幕涂鸦'], ['watermark', '水印'], ['keys', '按键显示']]) {
  consoleActions[id] = () => run(() => openToolPanel(id), '无法打开' + title);
}

async function createConsole() {
  const window = await ui.createTrustedWindow({id: 'screenRecorder', title: '录屏控制台', kind: 'normal',
    position: {...placement, size: {width: 860, height: 274}},
    content: {file: 'native-console.html', sha256: '8feba74863142fcec7f2df41acba4081a32d23d1d70132d5907e38445492143f'}});
  consoleWindow = window;
  window.on('message', event => {
    if (quitting || closed || !event.value) return;
    const {type, action, value} = event.value;
    if (type !== 'action') return;
    if (action === 'height') {
      if (transportVisible || startingCapture || !Number.isInteger(value) || value < 200 || value > 950 || value === consoleContentHeight) return;
      consoleContentHeight = value;
      consoleResizeTail = consoleResizeTail.then(async () => {
        if (value !== consoleContentHeight || transportVisible || startingCapture || closed || quitting) return;
        const {bounds} = await window.getState();
        const centerX = bounds.x + bounds.width / 2;
        const centerY = bounds.y + bounds.height / 2;
        const display = displays.find(d => centerX >= d.x && centerX < d.x + d.width &&
          centerY >= d.y && centerY < d.y + d.height);
        const targetHeight = display ? Math.min(value + 32, display.height - 64) : value + 32;
        if (bounds.height === targetHeight) return;
        const top = bounds.y + bounds.height - targetHeight;
        const y = display ? Math.max(display.y + 36, Math.min(top, display.y + display.height - targetHeight - 28)) : top;
        await window.setBounds({...bounds, height: targetHeight, y});
      }).catch(error => {
        console.log('SCREEN_RECORDER_UI_RESIZE_ERROR=' + errorMessage(error));
      });
      return consoleResizeTail;
    }
    if (Object.prototype.hasOwnProperty.call(consoleActions, action)) return consoleActions[action](value);
  });
  return window;
}

function createAdvanced(panelHeight) {
  const window = new FloatingWindow({title: '高级工具箱', theme: 'dark', draggable: true, alwaysOnTop: true,
    keyboardNavigation: macOS, toolbar: {maxColumns: 5, maxRows: 2},
    position: {...placement, margin: placement.margin + transportHeight + panelHeight + 24}});
  const add = (id, label, action) => window.addButton(id, label, textIcon(Array.from(label).slice(0, 4).join('')),
    () => run(action, '无法打开' + label));
  const unavailable = (title, message) => () => Dialog.alert({title, message});
  add('screenshot', '截图', openScreenshot);
  add('spotlight', '聚光灯', unavailable('聚光灯', '当前宿主没有鼠标穿透聚光灯覆盖层。'));
  add('drawing', '屏幕涂鸦', unavailable('屏幕涂鸦', '当前宿主没有可写入录制成片的桌面绘图覆盖层。'));
  add('exclude', '排除窗口', openExclusion);
  add('watermark', '水印', unavailable('水印', '当前发布的 OpenScreen 录制路径没有水印合成。'));
  add('prompt', '提词器', openTeleprompter);
  add('keys', '按键显示', unavailable('按键显示', '组合键显示当前不可用。'));
  add('schedule', '定时录制', unavailable('定时录制', '当前包未提供录制任务调度。'));
  add('storage', '保存设置', openStorageSettings);
  add('shortcutSettings', '快捷键设置', openShortcuts);
  window.on('close', () => { if (toolsPanel === window) { toolsPanel = null; advancedExpanded = false; } });
  return window;
}

function createControls() {
  const panel = new FloatingWindow({
    title: '录屏控制台', theme: 'dark', alwaysOnTop: true, draggable: true,
    toolbar: {maxColumns: 6, maxRows: 3},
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
  if (typeof panel.addSelect === 'function') {
    panel.addSelect('sound', '声音', {width: 180, value: usableAudioMode(), options: [
      ...soundModes.map(([value, label]) => ({value, label,
        ...(macOS && value !== 'none' && !capabilities?.audioModes?.includes(value) ? {disabled: true} : {})})),
      {value: 'settings', label: '声音设置…', ...(macOS ? {separatorBefore: true} : {})},
    ]}, event => run(async () => {
      if (event.value === 'settings') {
        await panel.updateControl('sound', {value: usableAudioMode()});
        await openSoundSettings();
      } else if (capabilities?.recording?.audioModes?.includes(event.value)) {
        await applyProfile({audioMode: event.value});
      } else {
        await panel.updateControl('sound', {value: usableAudioMode()});
        throw new Error('AUDIO_MODE_UNSUPPORTED');
      }
    }, '声音模式不可用，已保留原设置'));
  }
  panel.addButton('camera', '摄像头', 'camera.fill', () => run(() => Dialog.alert({title: '摄像头',
    message: '当前原生采集链路没有摄像头画中画合成。摄像头未开启。'}), '无法打开摄像头状态'));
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
  panel.addButton('advanced', '高级工具箱', textIcon('高级'), () => run(() => { advancedExpanded = !advancedExpanded; }, '无法打开高级工具箱'));
  panel.addButton('preferences', '录制设置', 'gearshape.fill', () => run(openRecordingSettings, '无法打开录制设置'));
  panel.addButton('library', '视频列表', 'play.rectangle.fill', () => run(openLibrary, '无法打开视频列表'));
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

try { await recorder.discover?.(); }
catch (error) { console.log('SCREEN_RECORDER_FEATURES_ERROR=' + errorMessage(error)); }
await refreshPermissions();
pickDisplay();
try {
  profile = {...PROFILE_OPTIONS, ...(presentation ? {countdown: 3} : {}), ...await profileStore.load()};
  if (PROFILE_OPTIONS) {
    try { recorder.setOutputFolder(profile.folder); }
    catch (error) { folderInvalid = true; }
    if (profile.format === 'mov' && capabilities.regionAvailable) {
      recorder.setEngine('opendesk-native');
      capabilities = recorder.capabilities();
    }
    try { await syncShortcuts(profile.globalShortcuts); }
    catch (error) { feedback = {text: '快捷键注册失败 · 检查权限或冲突', tone: 'warning'}; }
  }
}
catch (error) {
  console.log('SCREEN_RECORDER_PROFILE_LOAD_ERROR=' + errorMessage(error));
  feedback = {text: '无法读取录屏设置，已使用默认值', tone: 'warning'};
}
let shown;
if (presentation) {
  await createConsole();
  await render();
  shown = await consoleWindow.getState();
} else {
  await render();
  shown = await toolbar.show();
  transportHeight = shown.bounds.height;
  await render();
}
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
