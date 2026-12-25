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
const windowsOS = System.getPlatformInfo().os === 'windows';
const nativeCore = loadRecordingModule('native-core.js');
const {createNativeRecorder, openLocalRecordingPath, createRecordingProfileStore, createRecordingScheduleStore, createRecordingWatermarkStore, PROFILE_OPTIONS} = loadRecordingModule('native-runtime.js', {
  './native-core.js': nativeCore,
  ...(windowsOS ? {'./windows-runtime.js': loadRecordingModule('windows-runtime.js')} : {}),
  './openscreen-runtime.js': loadRecordingModule('openscreen-runtime.js'),
});

const TITLE = 'OpenDesk Screen Recorder';
const shell = automation.app.getCapabilities();
if (!shell.enabled || !shell.available) throw new Error('APP_MODE_UNAVAILABLE');
const macOS = System.getPlatformInfo().os === 'darwin';
const presentation = (macOS || windowsOS) && typeof ui !== 'undefined' && typeof ui.createTrustedWindow === 'function';
// Only the Windows setup console and its forms include the system frame.
// The topmost transport uses the HTML dimensions on both platforms.
const frame = windowsOS ? {width:16, height:39} : {width:0, height:0};
const consoleStyle = windowsOS ? {kind:'normal', chrome:'system', theme:'dark'} : {kind:'floating', chrome:'none'};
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
    consoleHidden = false;
    if (error) {
      console.log('SCREEN_RECORDER_AUTO_STOP_ERROR=' + errorMessage(error));
      if (error.stopReason === 'window-closed') showClosedWindowFeedback(false);
      else feedback = {text: result ? '计时器故障 · 已提前保存' : '自动停止保存失败', tone: 'error'};
    }
    logResult(result);
    void render().catch(() => {});
  },
});
const profileStore = createRecordingProfileStore();
const watermarkModule = presentation ? loadRecordingModule('recording-watermark.js') : null;
const watermark = watermarkModule && watermarkModule.createWatermarkController({
  store: createRecordingWatermarkStore(), fs: File, command: Command,
});
const scheduleStore = presentation && createRecordingScheduleStore();
const scheduleModule = scheduleStore?.available && loadRecordingModule('recording-schedule.js', {'./native-core.js': nativeCore});
const schedule = scheduleModule && scheduleModule.createRecordingSchedule({...scheduleStore, startRecording: startScheduled,
  monotonicNow: typeof automation.app.automation?.monotonicMs === 'function' ? () => automation.app.automation.monotonicMs() : undefined});
let profile = {...PROFILE_OPTIONS, ...profileStore.defaults()};
let cameraSettings = {enabled: false, deviceId: '', shape: 'circle', position: 'bottom-right', widthPercent: 24};
let selected = null, displays = [], permissionOK = false, capabilities;
let namedWindow;
let feedback = null;
let closed = false, quitting = false, operation = null, timer = null, ticking = false;
let captureFinalization;
let windowPicker = null;
let controls, controlsVisible = false, controlsExpanded = true, startingCapture = false, transportHeight;
let countdownEnd = 0, cancelCountdown, auxiliary = null, advancedExpanded = false, toolsPanel;
let excludedWindows = [], suppressSetup = false, folderInvalid = false, teleprompter, openLibraryWindow, libraryWindow;
let preferencesModule, toolPanelsModule, cameraPanelModule, drawingModule, appliedDrawing, drawingTarget;
let spotlight = {enabled: false, mode: 'follow', radius: 23, opacity: 65, x: 0.5, y: 0.5};
let spotlightEditor, spotlightPanelSequence = 0;
let keyDisplay = {enabled: false, position: 'bottomLeft', size: 18, style: 'dark'};
let keyDisplayEditor, keyDisplayPanelSequence = 0;
let renderTail = Promise.resolve();
let consoleResizeTail = Promise.resolve();
let consoleWindow, consoleVisible = false, consoleHidden = false, transportVisible = false;
let transportDragLocked = false;
let transportChromeUnavailable = false;
let consoleStateKey, consoleContentHeight, consoleReadyBounds, transportWidth, consoleReopenGeneration = 0;
let consoleForm, consoleFormSequence = 0;
let soundPanel, soundOpening, soundPanelSequence = 0;
let scheduleDraftTarget, scheduleStatus = '', scheduleStorageError = false;
let scheduleVisible = false, consoleEditing = false;
let consoleEditGeneration = 0;
let nextAutoStopSeconds = 0, captureAutoStopSeconds = 0;
const rendered = new Map();
const textIcon = text => ({text});

function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const parts = minutes >= 60 ? [Math.floor(minutes / 60), minutes % 60, seconds % 60] : [minutes, seconds % 60];
  return parts.map(part => String(part).padStart(2, '0')).join(':');
}
function errorMessage(error) { return String(error?.code || error?.message || error); }
function cameraRequiresMP4() {
  return cameraSettings.enabled && capabilities?.engine === 'opendesk-native';
}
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
  if (!macOS && !(windowsOS && capabilities.recording.supported)) return;
  try { await recorder.checkPermission(); permissionOK = true; }
  catch (error) {
    if (errorMessage(error) !== 'SCREEN_RECORDING_PERMISSION_REQUIRED') throw error;
  }
}

function canSwitchFormat() {
  return capabilities?.openScreenAvailable === true && capabilities?.nativeAvailable === true;
}

function windowsError(code) {
  switch (code) {
  case 'WINDOW_MINIMIZED': return '请还原录制窗口后重试';
  case 'WINDOW_HUNG': case 'PRINT_WINDOW_FAILED': case 'WINDOW_FRAME_EMPTY': return '窗口无法捕获，请重选窗口或区域';
  case 'H264_ENCODER_UNAVAILABLE': return 'H.264 编码不可用，请检查媒体功能';
  case 'AUDIO_MODE_UNSUPPORTED': case 'AUDIO_DEVICE_LOST': return '音源不可用，请检查连接并重新选择声音';
  case 'MICROPHONE_ACCESS_DENIED': return '请在 Windows 隐私和安全性设置中允许桌面应用访问麦克风';
  case 'MICROPHONE_UNAVAILABLE': case 'MICROPHONE_NO_DATA': case 'INVALID_MICROPHONE': return '麦克风无法采集，请在声音设置中重新选择设备';
  case 'SYSTEM_AUDIO_ACCESS_DENIED': case 'SYSTEM_AUDIO_UNAVAILABLE': return '无法采集系统声音，请检查默认输出设备';
  case 'AUDIO_ENCODE_FAILED': case 'AUDIO_DURATION_MISMATCH': return '保存声音失败，请检查媒体组件和音频设备';
  case 'OUTPUT_CREATE_FAILED': return '无法写入视频，请检查保存目录和剩余空间';
  case 'WINDOWS_CHROME_UNAVAILABLE': return '无法切换录制控制条，请更新完整录屏器包';
  case 'WINDOWS_ENGINE_TIMEOUT': return '录制引擎响应超时，请重试';
  case 'RECORDING_OUTPUT_FOLDER_UNAVAILABLE': return '保存目录不可用，请在录制设置中重选';
  }
}

function statusLabel(state, native, available) {
  switch (state.phase) {
  case 'recording': return {text: '● 录制中 · ' + clock(state.elapsedMs), tone: 'warning'};
  case 'paused': return {text: '已暂停 · ' + clock(state.elapsedMs), tone: 'warning'};
  case 'starting': return {text: '正在启动录制…', tone: 'warning'};
  case 'stopping': return {text: '正在保存…', tone: 'warning'};
  case 'selecting': return {text: windowPicker ? '选择录制窗口' : '拖动选区 · Esc 取消', tone: 'primary', inHeader: true};
  }
  if (state.blocked) return {text: '录制状态不明，请退出', tone: 'error'};
  if (shell.guardQuit !== true) return {text: '请更新 OpenDesk 宿主', tone: 'error'};
  if (!available) return {text: windowsOS && presentation ? '录制引擎不可用，请检查组件或重新检查' : '录制不可用 · 检查引擎', tone:'error'};
  if (!permissionOK) return feedback?.permissionRefresh ? feedback : {text: '请开启屏幕录制权限', tone: 'warning'};
  if (folderInvalid) return {text: '保存目录不可用，请重选', tone: 'error'};
  if (feedback) return feedback;
  if (cameraRequiresMP4()) return {text: cameraCaptureError('CAMERA_PIP_REQUIRES_MP4'), tone: 'warning'};
  if (!selected) return {text: '没有可用的录制来源', tone: 'warning'};
  if (state.phase === 'failed' && state.error === 'DRAWING_OVERLAY_LOST') {
    return {text: '涂鸦覆盖层已丢失，录制中断 · 请重选来源', tone: 'error'};
  }
  if (state.phase === 'failed') return {text: (windowsOS && windowsError(state.error)) || cameraCaptureError(String(state.error || '')) || '录制已中断，可重试', tone: 'error'};
  if (state.phase === 'saved') {
    return {text: '已保存 · ' + clock(state.elapsedMs), tone: 'success', ...(presentation && {inResult: true})};
  }
  return {text: native ? (canSwitchFormat() ? '系统录制 · 试用' : '系统录制') : '准备就绪', tone: 'secondary'};
}

function render() {
  const next = renderTail.then(async () => {
    if (closed || quitting) return;
    const state = recorder.status();
    const {showCursor} = profile;
    const captureInProgress = state.busy || startingCapture;
    const autoStopSeconds = captureInProgress ? captureAutoStopSeconds : nextAutoStopSeconds;
    const native = capabilities?.engine === 'opendesk-native';
    const cameraBlocked = cameraRequiresMP4();
    const available = capabilities?.recording.supported === true;
    const ready = shell.guardQuit === true && available && permissionOK && !folderInvalid;
    const capturing = state.phase === 'recording' || state.phase === 'paused';
    const canEdit = !operation && !state.busy;
    const starting = (startingCapture && !state.busy) || state.phase === 'starting';
    const compact = startingCapture || state.busy;
    if (compact && consoleForm && !consoleForm.capturingScreenshot) await closeConsoleForm(consoleForm, {restore: false});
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
    const windowName = selected?.type === 'window' && namedWindow?.target === selected ? namedWindow : null;
    const source = selected?.type === 'window' ? (windowName ? displayWindowLabel(windowName.label) : '窗口 ' + selected.windowId)
      : selected?.type === 'region' ? '选区 · 屏幕 ' + selected.displayIndex
      : selected ? '屏幕 ' + selected.displayIndex : '未选来源';
    const result = canEdit && recorder.result();
    const recovery = recorder.recovery();
    const buttons = {
      record: {label: countdownEnd ? '取消录制倒计时' : capturing ? '停止并保存录屏' : '开始录制屏幕',
        icon: countdownEnd ? textIcon('取消') : capturing ? (presentation ? 'stop.fill' : textIcon('停止')) : 'video.circle.fill',
        active: capturing || (ready && canEdit && !!selected), busy: !countdownEnd && (starting || state.phase === 'stopping'),
        disabled: !countdownEnd && Boolean(operation || state.blocked || (!capturing && (!ready || !canEdit || !selected || cameraBlocked)))},
      transport: {label: state.phase === 'paused' ? '继续录制' : '暂停录制',
        icon: state.phase === 'paused' ? 'play.fill' : 'pause.fill',
        disabled: !capturing || !!operation || capabilities?.recording?.pause !== true},
      tools: {label: showControls ? '收起录屏控制台' : '展开录屏控制台',
        icon: textIcon(showControls ? '收起' : '展开'), disabled: !canEdit || compact},
      display: {label: selected && selected.type !== 'display' ? '切回全屏录制' : '选择全屏显示器',
        disabled: !canEdit || displays.length === 0 || (selected?.type === 'display' && displays.length === 1)},
      region: {label: '选择录制区域',
        disabled: !canEdit || shell.guardQuit !== true || !permissionOK || capabilities?.regionAvailable !== true},
      window: {label: '选择录制窗口',
        disabled: !canEdit || shell.guardQuit !== true || !permissionOK || capabilities?.windowAvailable !== true},
      engine: {label: native ? '切换到 MP4 录制' : '切换到 MOV 系统录制试用', icon: textIcon(native ? 'MP4' : 'MOV'), disabled: !canEdit || !canSwitchFormat()},
      cursor: {label: showCursor ? '隐藏录制中的指针' : '录制鼠标指针', icon: textIcon(showCursor ? '指针' : '无指针'), disabled: !canEdit || !available},
      autoStop: {label: autoStopSeconds ? '自动停止：' + autoStopSeconds + ' 秒' : '自动停止：关闭',
        icon: textIcon(autoStopSeconds ? '计时开' : '计时'), active: autoStopSeconds > 0, disabled: !canEdit || !available},
      settings: {label: permissionOK ? '复查屏幕录制权限' : '打开设置并复查屏幕录制权限', disabled: !canEdit || !macOS},
      video: {disabled: !result},
      folder: {disabled: !result},
      recovery: {disabled: !canEdit || !recovery},
      shortcuts: {disabled: !canEdit},
      advanced: {disabled: !canEdit},
      preferences: {disabled: !canEdit},
      library: {disabled: !canEdit || !macOS},
      camera: {disabled: !canEdit},
    };
    const countdownTime = countdownEnd ? Math.max(1, Math.ceil((countdownEnd - Date.now()) / 1000)) + ' 秒' : '';
    const status = countdownTime ? {text: '即将开始 · ' + countdownTime, tone: 'primary'}
      : starting ? {text: '正在启动录制…', tone: 'warning'} : statusLabel(state, native, available);
    const changed = async (id, values, update) => {
      const key = JSON.stringify(values);
      if (rendered.get(id) === key) return;
      await update(id, values);
      rendered.set(id, key);
    };
    if (presentation) {
      if (state.phase === 'stopping') consoleHidden = false;
      const showConsole = !suppressSetup && !consoleHidden;
      const showTransport = !suppressSetup && compact && state.phase !== 'selecting';
      if (consoleVisible && !showConsole) {
        await consoleWindow.hide();
        if ((await consoleWindow.getState()).visible) throw new Error('RECORDING_CONTROLS_STILL_VISIBLE');
        consoleVisible = false;
        await dismissConsoleSound();
        if (consoleHidden) await closeConsoleForm(consoleForm, {restore: false});
      }
      if (showTransport) {
        if (transportChromeUnavailable) {
          cancelCountdown?.();
          throw new Error('WINDOWS_CHROME_UNAVAILABLE');
        }
        const width = countdownTime ? 236 : 304;
        if (width !== transportWidth) {
          if (!transportVisible) await consoleResizeTail;
          const {bounds} = await consoleWindow.getState();
          const height = 54;
          const centerX = bounds.x + bounds.width / 2;
          const centerY = bounds.y + bounds.height / 2;
          const display = displays.find(d => centerX >= d.x && centerX < d.x + d.width &&
            centerY >= d.y && centerY < d.y + d.height);
          const left = transportVisible ? bounds.x : centerX - width / 2;
          const x = display ? Math.max(display.x, Math.min(left, display.x + display.width - width)) : left;
          if (!transportVisible) {
            consoleReadyBounds = bounds;
            await consoleWindow.setAlwaysOnTop(true);
            transportVisible = true;
          }
          if (!transportDragLocked && native && selected?.type === 'region') {
            await consoleWindow.setDraggable(false);
            transportDragLocked = true;
          }
          try {
            await consoleWindow.setBounds({x, y: bounds.y + bounds.height - height, width, height,
              ...(windowsOS ? {chrome: 'none'} : {})});
          } catch (error) {
            cancelCountdown?.();
            // A rejected first transition left the setup frame intact. Do not
            // repeat the same unsupported request when rendering the error.
            if (windowsOS && transportWidth === undefined && error.code === 'UNSUPPORTED_CAPABILITY') {
              transportChromeUnavailable = true;
              await consoleWindow.setAlwaysOnTop(false);
              transportVisible = false;
              throw new Error('WINDOWS_CHROME_UNAVAILABLE');
            }
            throw error;
          }
          transportWidth = width;
        }
      } else if (transportVisible) {
        await consoleWindow.setAlwaysOnTop(false);
        await consoleWindow.setBounds(windowsOS ? {...consoleReadyBounds, chrome: 'system'} : consoleReadyBounds);
        if (transportDragLocked) {
          await consoleWindow.setDraggable(true);
          transportDragLocked = false;
        }
        transportWidth = undefined;
        transportVisible = false;
      }
      await publishConsole({type: 'state', windowsOS, status, canEdit: canEdit && !compact, permissionOK,
        live: showTransport ? {counting: !!countdownTime, phase: starting ? 'starting' : state.phase, text: status.text,
          time: countdownTime || clock(state.elapsedMs),
          fixed: transportDragLocked,
          canPause: !buttons.transport.disabled, canStop: !buttons.record.disabled || !!countdownTime,
          canScreenshot: (!windowsOS || !!capabilities?.recording?.screenshot) && capturing && !operation, canHide: capturing && !operation} : null,
        canStart: !buttons.record.disabled && !compact && !state.blocked,
        canSelectRegion: !buttons.region.disabled && !compact,
        screenshotAvailable: !windowsOS || !!capabilities?.recording?.screenshot,
        sourceMode: selected?.type === 'window' ? '窗口' : selected?.type === 'region' ? '区域' : selected ? '全屏' : '',
        sourceDescription: source, sourceFormat: selected ? format : '',
        sourceWindowTitle: windowName?.title ? displayWindowLabel(windowName.title) : '',
        region: selected?.type === 'region' ? selected.width + ' × ' + selected.height : '',
        audioMode: usableAudioMode(), audioModes: capabilities?.recording?.audioModes || [],
        cameraAvailable: !windowsOS || capabilities?.recording?.cameraPiP === true,
        cameraStatus: windowsOS && !capabilities?.recording?.cameraPiP ? '暂不支持' : cameraBlocked ? '需要 MP4' : cameraSettings.enabled ? '已开启' : '关闭',
        autoStop: autoStopSeconds || 0, countdown: profile.countdown || 0,
        videoOptions: canEdit && capabilities?.recording?.videoOptions === true,
        result: result?.output || null, duration: result ? clock(result.durationMs) : '',
        canRecover: canEdit && !!recovery,
        fps: String(profile.fps || 30), quality: String(profile.maxHeight || 1080),
      });
      if (showConsole && !consoleVisible && consoleWindow) {
        consoleVisible = (await consoleWindow.show()).visible;
      }
      await changed('tray.pause', {visible: capturing, enabled: !buttons.transport.disabled,
        label: state.phase === 'paused' ? '继续录制' : '暂停录制'}, (id, values) => automation.app.updateMenuItem(id, values));
      await changed('tray.stop', {visible: capturing || !!countdownEnd || state.phase === 'stopping',
        enabled: !buttons.record.disabled && state.phase !== 'stopping',
        label: countdownEnd ? '取消录制倒计时' : state.phase === 'stopping' ? '正在保存…' : '停止并保存录屏'},
      (id, values) => automation.app.updateMenuItem(id, values));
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

function run(task, failure, {canceled = '选区已取消', invalidateSource = false, selection = false} = {}) {
  if (operation || closed || quitting) return;
  feedback = null;
  const active = Promise.resolve().then(async () => {
    try { if (!closed && !quitting) return await task(); }
    catch (error) {
      const code = errorMessage(error);
      console.log('SCREEN_RECORDER_ACTION_ERROR=' + code + ' ' + String(error?.message || ''));
      if (error?.stopReason === 'window-closed') {
        showClosedWindowFeedback(false);
        return;
      }
      if (code === 'SCREEN_RECORDING_PERMISSION_REQUIRED') { permissionOK = false; return; }
      if (code === 'CANCELED') {
        feedback = {text: selection && selected ? canceled + ' · 保留当前来源' : canceled,
          tone: 'secondary', ...(selection && {inHeader: true})};
        return;
      }
      const hint = windowsOS && windowsError(code);
      if (hint) { feedback = {text:hint, tone:'error'}; return; }
      if (code === 'NO_RECORDING_WINDOWS') {
        feedback = {text: '没有可录制的窗口', tone: 'warning', ...(selection && {inHeader: true})};
        return;
      }
      if (code === 'WINDOW_REGION_UNAVAILABLE') {
        feedback = {text: '窗口可见区域不足，请重选窗口或手动框选', tone: 'warning', inHeader: true};
        return;
      }
      if (code === 'WINDOW_UNAVAILABLE' || code === 'TARGET_UNAVAILABLE' || code === 'REGION_OUTSIDE_DISPLAY' || code === 'REGION_DISPLAY_CHANGED') {
        if (invalidateSource) selected = null;
        feedback = {text: '来源已变化，请重选', tone: 'warning'};
        return;
      }
      if (code === 'EXCLUDED_WINDOW_UNAVAILABLE') {
        feedback = {text: '排除窗口已变化，请在工具箱中重选', tone: 'warning'};
        return;
      }
      if (code === 'OPENSCREEN_WINDOW_EXCLUSION_NOT_CONFIRMED') {
        feedback = {text: '无法确认窗口排除，录制已取消', tone: 'error'};
        return;
      }
      if (code.startsWith('RECORDING_WATERMARK_')) {
        feedback = {text: error.message, tone: 'warning'};
        return;
      }
      if (code === 'RECORDING_OUTPUT_FOLDER_UNAVAILABLE') {
        feedback = {text: '无法写入保存目录，请在设置中重选', tone: 'error'};
        return;
      }
      const cameraReason = cameraCaptureError(code);
      if (cameraReason) {
        feedback = {text: cameraReason, tone: 'error'};
        return;
      }
      if (code.startsWith('DRAWING_')) {
        feedback = {text: '屏幕涂鸦无法启动，请重选来源或在工具箱关闭涂鸦', tone: 'error'};
        return;
      }
      if (code === 'REGION_TRANSPORT_NO_SPACE') {
        feedback = {text: 'MOV 需要在选区外放置停止栏，请缩小选区', tone: 'warning'};
        return;
      }
      const keyDisplayReason = {
        KEY_DISPLAY_SOURCE_UNSUPPORTED: '按键显示仅支持 MP4 整屏或区域录制，请重选来源后再次启用',
        KEY_DISPLAY_PERMISSION_REQUIRED: '请在系统设置中允许输入监控，再打开按键显示',
        KEY_DISPLAY_SECURE_INPUT: '安全输入已启用，请退出安全输入后再打开按键显示',
        KEY_DISPLAY_TAP_UNAVAILABLE: '无法启用输入监控，请检查权限后再打开按键显示',
        KEY_DISPLAY_DISPLAY_UNAVAILABLE: '按键显示所在的显示器已变化，请重选来源',
        KEY_DISPLAY_REGION_TOO_SMALL: '选区放不下按键浮层，请扩大选区或减小字号',
      }[code];
      if (keyDisplayReason) { feedback = {text: keyDisplayReason, tone: 'warning'}; return; }
      if (code === 'SPOTLIGHT_SOURCE_UNSUPPORTED' || code === 'SPOTLIGHT_DISPLAY_UNAVAILABLE') {
        feedback = {text: code === 'SPOTLIGHT_SOURCE_UNSUPPORTED'
          ? '请选用 MP4 的整屏或区域录制，或关闭聚光灯' : '聚光灯所在显示器已变化，请重选来源', tone: 'warning'};
        return;
      }
      if (error?.recovery?.path && recorder.recovery()?.path === error.recovery.path) {
        feedback = {text: '保存失败', tone: 'warning'};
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
    if (selection) await focusConsole({restoreControl: true});
  });
}
function showClosedWindowFeedback(saved) {
  if (selected?.type === 'window') {
    selected = null;
    namedWindow = null;
  }
  feedback = {text: saved ? '目标窗口已关闭 · 已保存' : '目标窗口已关闭 · 保存失败', tone: saved ? 'success' : 'error'};
}
let lastLoggedOutput;
function logResult(result) {
  if (!result || result.output === lastLoggedOutput) return;
  if (result.stopReason === 'window-closed') showClosedWindowFeedback(true);
  lastLoggedOutput = result.output;
  console.log('SCREEN_RECORDER_RESULT=' + JSON.stringify(result));
}

function openSavedRecordingFolder() {
  const output = recorder.result()?.output;
  if (windowsOS && output) return openLocalRecordingPath(output, {reveal:true});
  if (!output?.startsWith('/')) throw new Error('OUTPUT_NOT_FOUND');
  return openLocalRecordingPath(output.slice(0, output.lastIndexOf('/')) || '/');
}

function revealRetainedRecording() {
  return openLocalRecordingPath(recorder.recovery()?.path, {reveal: true});
}
function confirmMOV() {
  return Dialog.confirm({
    title: '试用系统录制（MOV）',
    message: '系统录制支持区域选取，视频保存为 MOV。选好来源后点击「录制」开始。全屏录制推荐使用 MP4。',
    confirmText: '切换到 MOV',
    cancelText: '保留 MP4', defaultAction: 'cancel', level: 'warning',
  });
}
function requestExit() {
  if (quitting) return;
  quitting = true;
  const pendingSave = captureFinalization;
  cancelCountdown?.();
  windowPicker?.abort();
  if (timer !== null) clearInterval(timer);
  return (async () => {
    try {
      const isSaving = () => ['recording', 'paused', 'stopping'].includes(recorder.status().phase);
      let saving = isSaving();
      const showSaving = async () => {
        if (!consoleWindow || !transportVisible) return;
        await consoleWindow.postMessage({type: 'saving'});
        await consoleWindow.show();
      };
      if (saving) await showSaving().catch(() => {});
      if (operation) await operation;
      if (!saving && isSaving()) {
        saving = true;
        await showSaving().catch(() => {});
      }
      const result = await (pendingSave || recorder.shutdown());
      if (saving) logResult(result);
    } catch (error) {
      const message = errorMessage(error);
      console.log('SCREEN_RECORDER_QUIT_FINALIZE_FAILED=' + message);
      const retained = recorder.recovery();
      if (retained && error?.recovery?.path === retained.path) {
        const reveal = await Dialog.confirm({title: '保存失败，视频已暂存',
          message: '定位暂存视频后，可以将它移到所需目录。\n\n' + retained.path,
          confirmText: windowsOS ? '在文件资源管理器中定位' : '在访达中定位', cancelText: '退出', level: 'warning'});
        if (reveal) await revealRetainedRecording();
      } else {
        await Dialog.alert({title: '退出前未能确认保存', message: '请检查保存目录。若没有这次的成片，请重新录制。\n\n' + message, level: 'error'});
      }
    } finally {
      await Promise.allSettled([closeAuxiliary('quit'), closeConsoleForm(consoleForm, {restore: false}), teleprompter?.close(), libraryWindow?.close()]);
      await syncShortcuts(false).catch(() => {});
      await automation.app.quit();
    }
  })();
}

function stopAction() {
  if (cancelCountdown) { cancelCountdown(); return; }
  if (!closed && !quitting && !operation && ['recording', 'paused'].includes(recorder.status().phase)) {
    consoleHidden = false;
    return run(async () => {
      captureFinalization = recorder.stop();
      try { logResult(await captureFinalization); }
      finally { captureFinalization = undefined; }
    }, '保存失败，请检查磁盘');
  }
}

function startAction() {
  if (startingCapture || recorder.status().busy) return;
  if (!permissionOK || folderInvalid || shell.guardQuit !== true || !capabilities?.recording.supported || !selected) return;
  if (cameraRequiresMP4()) return;
  return run(async () => {
    return startCapture(selected);
  }, '未能开始录制，请重试', {invalidateSource: true});
}

function recordAction() {
  if (cancelCountdown || recorder.status().busy) return stopAction();
  return startAction();
}

function hideConsole() {
  const {phase, busy} = recorder.status();
  if (startingCapture || operation || suppressSetup || (busy && !['recording', 'paused'].includes(phase))) return;
  consoleHidden = true;
  return render();
}

async function focusConsole({restoreControl = false} = {}) {
  if (!consoleWindow || !consoleVisible || consoleHidden || suppressSetup || closed || quitting) return;
  try { await consoleWindow.show(windowsOS ? {} : {focus:true}); }
  catch (error) { console.log('SCREEN_RECORDER_UI_FOCUS_ERROR=' + errorMessage(error)); }
  if (restoreControl && consoleVisible && !consoleHidden && !closed && !quitting) {
    await consoleWindow.postMessage({type: 'focus'}).catch(() => {});
  }
}

async function positionRegionTransport(target) {
  const margin = 16;
  const gap = 12;
  const initial = await consoleWindow.getState();
  const {bounds} = initial;
  const regionRight = target.x + target.width;
  const regionBottom = target.y + target.height;
  const edgeX = rect => rect.x + rect.width;
  const edgeY = rect => rect.y + rect.height;
  const avoidsRegion = rect => edgeX(rect) <= target.x - gap || rect.x >= regionRight + gap ||
    edgeY(rect) <= target.y - gap || rect.y >= regionBottom + gap;
  const fits = (rect, area) => rect.x >= area.x && rect.y >= area.y &&
    edgeX(rect) <= edgeX(area) && edgeY(rect) <= edgeY(area);
  const readable = state => state.visible && state.onScreen !== false && avoidsRegion(state.bounds) &&
    displays.some(display => fits(state.bounds, display));
  if (readable(initial)) return;

  const options = [];
  for (const display of displays) {
    const left = display.x + margin;
    const top = display.y + margin + 16;
    const right = edgeX(display) - margin;
    const bottom = edgeY(display) - margin;
    for (const [x, y, maxX, maxY] of [
      [left, top, right, Math.min(bottom, target.y - gap)],
      [left, Math.max(top, regionBottom + gap), right, bottom],
      [left, top, Math.min(right, target.x - gap), bottom],
      [Math.max(left, regionRight + gap), top, right, bottom],
    ]) {
      if (maxX - x < bounds.width || maxY - y < bounds.height) continue;
      options.push({...bounds, x: Math.max(x, Math.min(bounds.x, maxX - bounds.width)),
        y: Math.max(y, Math.min(bounds.y, maxY - bounds.height))});
    }
  }
  const distance = rect => Math.hypot(rect.x - bounds.x, rect.y - bounds.y);
  options.sort((a, b) => distance(a) - distance(b));
  for (const option of options) {
    try { await consoleWindow.setBounds(option); }
    catch (error) {
      console.log('SCREEN_RECORDER_REGION_TRANSPORT_MOVE=' + errorMessage(error));
      continue;
    }
    if (readable(await consoleWindow.getState())) return;
  }
  throw new Error('REGION_TRANSPORT_NO_SPACE');
}

async function startCapture(target, job, editGeneration, stillDue) {
  startingCapture = true;
  consoleHidden = false;
  captureAutoStopSeconds = job ? job.durationMs / 1000 : nextAutoStopSeconds;
  try {
    const {enabled: cameraEnabled, ...cameraPiP} = cameraSettings;
    const useCamera = !job && cameraEnabled;
    if (useCamera) {
      let cameraStatus;
      try { cameraStatus = await recorder.cameraPiPStatus({requestAccess: false}); }
      catch (error) { throw new Error('CAMERA_PIP_HELPER_UNAVAILABLE: ' + errorMessage(error)); }
      if (cameraStatus.authorization !== 'authorized' && !(windowsOS && cameraStatus.authorization === 'on-start')) throw new Error('CAMERA_PERMISSION_REQUIRED');
      if (!cameraStatus.devices.some(device => device.id === cameraPiP.deviceId)) throw new Error('CAMERA_DEVICE_UNAVAILABLE');
      if (!cameraStatus.cameraShapes?.includes(cameraPiP.shape)) throw new Error('CAMERA_SHAPE_UNAVAILABLE');
      if (closed || quitting) return false;
    }
    const {enabled: showKeys, ...keyDisplayConfig} = keyDisplay;
    if (!job) keyDisplay = {enabled: false, ...keyDisplayConfig};
    const stamp = watermark?.request(recorder.capabilities());
    const shouldStart = !job && profile.countdown ? waitCountdown(profile.countdown) : Promise.resolve(true);
    await render();
    if (!await shouldStart || closed || quitting) return false;
    // Place the full recording bar before choosing its location outside a MOV crop.
    if (presentation && !job && profile.countdown) await render();
    if (job && !await scheduledTargetReady(job, target)) return false;
    if (spotlightEditor) await spotlightEditor.close();
    if (keyDisplayEditor) await keyDisplayEditor.close();
    const {showCursor} = profile;
    const {enabled: useSpotlight, ...spotlightConfig} = spotlight;
    const prompt = teleprompter?.getState();
    if (prompt?.captureBlocked) throw new Error('TELEPROMPTER_EDITOR_ACTIVE');
    if (prompt?.visible && capabilities.engine !== 'openscreen') await teleprompter.close();
    if (libraryWindow) { await libraryWindow.close(); libraryWindow = null; }
    if (presentation && target.type === 'region' && (windowsOS || capabilities.engine === 'opendesk-native')) {
      await positionRegionTransport(target);
    }
    const params = PROFILE_OPTIONS ? {
      audioMode: usableAudioMode(), microphoneId: profile.microphoneId, microphoneGain: profile.microphoneGain,
      filePrefix: profile.filePrefix, ...(capabilities.recording.videoOptions ? {fps: profile.fps, maxHeight: profile.maxHeight} : {}),
      ...(capabilities.engine === 'openscreen' && target.type !== 'window' ? {excludedWindows} : {}),
      ...(capabilities.engine === 'openscreen' && prompt?.nativeWindowId ? {overlayWindowIds: [prompt.nativeWindowId]} : {}),
    } : {};
    if (closed || quitting || (job && (!stillDue() || selected !== target || !sameTarget(target, job.target) ||
        consoleEditing || editGeneration !== consoleEditGeneration))) return false;
    await recorder.start({confirmed: true, target, showCursor, ...params,
      ...(!job && useSpotlight ? {spotlight: spotlightConfig} : {}),
      ...(!job && showKeys ? {keyDisplay: keyDisplayConfig} : {}),
      ...(stamp ? {watermark: stamp} : {}),
      ...(!job && drawingTarget === target && appliedDrawing?.enabled && appliedDrawing.marks.length
        ? {drawingMarks: appliedDrawing.marks} : {}),
      ...(job ? {audioMode: 'none', microphoneId: '', microphoneGain: 1} : {}),
      ...(useCamera ? {cameraPiP} : {}),
      ...(captureAutoStopSeconds ? {autoStopSeconds: captureAutoStopSeconds} : {})});
    if (!job) nextAutoStopSeconds = 0;
    return true;
  } finally { startingCapture = false; }
}

const sameTarget = (a, b) => a && JSON.stringify(nativeCore.normalizeTarget(a)) === JSON.stringify(b);
function scheduleReady(target) {
  const state = recorder.status();
  return target && shell.guardQuit === true && !closed && !quitting && !state.busy && !state.blocked &&
    permissionOK && !folderInvalid && capabilities?.recording?.supported === true &&
    capabilities.recording.targets?.[target.type] === true;
}

async function scheduledTargetReady(job, target) {
  await refreshPermissions();
  refreshDisplays();
  if (!scheduleReady(job.target) || selected !== target || !sameTarget(selected, job.target)) return false;
  if (job.target.type !== 'window') return true; // The recorder rechecks display identity and region bounds.
  const {windowId, windowOwnerPid} = job.target;
  const windows = await recorder.windows();
  return windows.some(window => window.windowId === windowId && window.windowOwnerPid === windowOwnerPid);
}

function startScheduled(job, target, stillDue) {
  if (operation || consoleEditing || auxiliary || libraryWindow || teleprompter?.getState()?.captureBlocked || !scheduleReady(job.target) ||
      selected !== target || !sameTarget(selected, job.target)) return false;
  // Reserve the same operation slot used by manual capture before waiting on any native query.
  // Pass the original selection to retain the native recorder's region provenance.
  const editGeneration = consoleEditGeneration;
  return run(() => startCapture(target, job, editGeneration, stillDue), '定时录制启动失败').then(started => started === true);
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
  return run(async () => {
    try { await (phase === 'paused' ? recorder.resume() : recorder.pause()); }
    catch (error) {
      if (!windowsOS || errorMessage(error) !== 'WINDOWS_ENGINE_TIMEOUT') throw error;
      // A late acknowledgement can leave the UI and encoder in opposite states.
      await recorder.stop();
      feedback = {text:'暂停或继续超时，已停止并保存', tone:'warning'};
    }
  }, '操作失败，请停止并保存录像');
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
  if (closed || quitting || recorder.status().busy) return false;
  const next = PROFILE_OPTIONS ? {...PROFILE_OPTIONS, ...profile, ...patch, version: 2} : {...profile, ...patch};
  if (profileStore.available) await profileStore.save(next);
  profile = next;
  return true;
}

const soundModes = [
  ['mixed', '系统声音和麦克风'], ['system', '系统声音'], ['microphone', '麦克风'], ['none', '不录制声音'],
];

function usableAudioMode() {
  return capabilities?.recording?.audioModes?.includes(profile.audioMode) ? profile.audioMode : 'none';
}

async function closeAuxiliary(reason = 'replaced') {
  if (!auxiliary) return;
  const window = auxiliary;
  auxiliary = null;
  if (soundPanel?.window === window) soundPanel.reason ||= reason;
  return window.close();
}

function dismissConsoleSound() {
  if (soundOpening) soundOpening.cancelled = true;
  if (soundPanel?.window === auxiliary) return closeAuxiliary('mainHidden');
}

function auxiliaryClosed(window) {
  if (auxiliary !== window) return;
  auxiliary = null;
  return focusConsole({restoreControl: true});
}

async function openPanel(title, configure) {
  await closeAuxiliary();
  if (closed || quitting || startingCapture) return;
  const window = new FloatingWindow({title, theme: 'dark', orientation: 'vertical', draggable: true, alwaysOnTop: true,
    position: {...placement, vertical: 'center'}});
  configure(window);
  window.on('close', () => auxiliaryClosed(window));
  window.onError(error => console.log('SCREEN_RECORDER_UI_ERROR=' + errorMessage(error)));
  auxiliary = window;
  try { await window.show(); }
  catch (error) { if (auxiliary === window) await closeAuxiliary(); throw error; }
}

function panelActions(window, apply) {
  window.addButton('dismiss', '取消并关闭', textIcon('取消'), () => window.close());
  window.addButton('apply', '应用设置', textIcon('应用'), async () => {
    if (auxiliary !== window || recorder.status().busy || operation || quitting) return;
    try {
      await apply();
      if (auxiliary === window) await window.close();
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
    select('countdown', '开始前倒计时', [[0, '关闭'], [3, '3 秒'], [5, '5 秒'], [10, '10 秒']]);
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
      value: canSwitchFormat() ? draft.format : (capabilities.engine === 'opendesk-native' ? 'mov' : 'mp4'),
      width: 310, disabled: !canSwitchFormat()}, event => { if (canSwitchFormat()) draft.format = event.value; });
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
      if (canSwitchFormat()) recorder.setEngine(draft.format === 'mov' ? 'opendesk-native' : 'openscreen');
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
    profile: canSwitchFormat() ? profile : {...profile, format: capabilities.engine === 'opendesk-native' ? 'mov' : 'mp4'},
    canConfigureVideo: capabilities?.recording?.videoOptions === true,
    canSelectFormat: canSwitchFormat(),
    windowsOS, shortcutsAvailable: !windowsOS && typeof globalShortcut !== 'undefined',
    async onApply(patch) {
      if (closed || quitting || recorder.status().busy || operation) throw new Error('RECORDING_BUSY');
      const commit = Promise.resolve().then(async () => {
        const previous = profile;
        try {
          if ('folder' in patch) recorder.setOutputFolder(patch.folder);
          if ('globalShortcuts' in patch) await syncShortcuts(patch.globalShortcuts);
          if (!await applyProfile(patch)) throw new Error('RECORDING_BUSY');
        } catch (error) {
          if ('folder' in patch) recorder.setOutputFolder(previous.folder);
          if ('globalShortcuts' in patch) await syncShortcuts(previous.globalShortcuts);
          throw error;
        }
        if ('folder' in patch) folderInvalid = false;
        if ('format' in patch) {
          recorder.setEngine(patch.format === 'mov' ? 'opendesk-native' : 'openscreen');
          pickDisplay();
          try { await refreshPermissions(); }
          catch (error) {
            console.log('SCREEN_RECORDER_SETTINGS_PERMISSION_ERROR=' + errorMessage(error));
            feedback = {text: '默认格式已保存，请重新检查屏幕录制权限', tone: 'warning', permissionRefresh: true};
          }
        }
        return true;
      });
      // Capture entry points and quit share this slot. The settings panel owns any error message.
      const settled = commit.catch(() => {});
      operation = settled;
      void render().catch(() => {});
      try {
        return await commit;
      } finally {
        if (operation === settled) operation = null;
        void render().catch(() => {});
      }
    },
    onClose: auxiliaryClosed,
  });
}

async function openSpotlight() {
  if (!presentation || (capabilities?.recording.spotlight !== true && !spotlight.enabled)) {
    return Dialog.alert({title: '聚光灯', message: '聚光灯需要支持此功能的 macOS MP4 录制引擎。'});
  }
  await closeAuxiliary();
  if (closed || quitting || startingCapture || recorder.status().busy) return;
  let window;
  for (const [width, height] of [[720, 425], [580, 465], [360, 350]]) {
    try {
      window = await ui.createTrustedWindow({id: 'recorderSpotlight-' + ++spotlightPanelSequence,
        title: '聚光灯', kind: 'normal', position: {mode: 'anchor', size: {width, height},
          horizontal: 'center', vertical: 'center', display: 'active'},
        content: {file: 'native-spotlight.html', sha256: 'f1270ac1b6ed8f004d72985467b9a2cf2218111f9573d4894745669467dab45d'}});
      break;
    } catch (error) {
      if (width === 360 || error?.code !== 'INVALID_SPEC' ||
          !String(error.message).includes('do not fit the selected display work area')) throw error;
    }
  }
  let applying = false;
  spotlightEditor = auxiliary = window;
  window.on('close', () => {
    if (spotlightEditor === window) spotlightEditor = undefined;
    return auxiliaryClosed(window);
  });
  window.on('message', async ({value}) => {
    if (auxiliary !== window || applying || closed || quitting) return;
    if (value?.type === 'cancel') return window.close();
    if (value?.type !== 'apply') return;
    try {
      if (operation || startingCapture || recorder.status().busy) throw new Error('RECORDING_BUSY');
      const {enabled, ...settings} = value.settings;
      if (typeof enabled !== 'boolean') throw new Error('INVALID_SPOTLIGHT');
      if (enabled && capabilities?.recording.spotlight !== true) throw new Error('SPOTLIGHT_SOURCE_UNSUPPORTED');
      const next = {enabled, ...nativeCore.validateSpotlight(settings)};
      applying = true;
      await run(async () => {
        try {
          await window.close();
          spotlight = next;
        } catch (error) {
          applying = false;
          console.log('SCREEN_RECORDER_SPOTLIGHT_SETTINGS_ERROR=' + errorMessage(error));
          await window.postMessage({type: 'error'}).catch(() => {});
        }
      }, '无法应用聚光灯设置');
    } catch (error) {
      applying = false;
      console.log('SCREEN_RECORDER_SPOTLIGHT_SETTINGS_ERROR=' + errorMessage(error));
      await window.postMessage({type: 'error'}).catch(() => {});
    }
  });
  try {
    await window.show();
    await window.postMessage({type: 'initialize', settings: spotlight, available: capabilities?.recording.spotlight === true});
  } catch (error) {
    if (auxiliary === window) await closeAuxiliary();
    throw error;
  }
}

async function keyDisplayStatus() {
  const current = recorder.capabilities();
  if (current.engine !== 'openscreen' || current.recording.keyDisplay !== true || selected?.type === 'window') return 'unsupported';
  return recorder.keyDisplayStatus();
}

async function openKeyDisplay() {
  if (!presentation) return Dialog.alert({title: '按键显示', message: '按键显示仅支持 macOS 下的 MP4 整屏或区域录制。'});
  await closeAuxiliary();
  const status = await keyDisplayStatus();
  if (closed || quitting || startingCapture || recorder.status().busy) return;
  let window;
  for (const [width, height] of [[720, 395], [580, 405], [360, 390]]) {
    try {
      window = await ui.createTrustedWindow({id: 'recorderKeyDisplay-' + ++keyDisplayPanelSequence,
        title: '按键显示', kind: 'normal', position: {mode: 'anchor', size: {width, height},
          horizontal: 'center', vertical: 'center', display: 'active'},
        content: {file: 'native-key-display.html', sha256: '31913fcf8220f5df8c766580391d374a64b74c4e89f012b8d98e6851620943bf'}});
      break;
    } catch (error) {
      if (width === 360 || error?.code !== 'INVALID_SPEC' ||
          !String(error.message).includes('do not fit the selected display work area')) throw error;
    }
  }
  if (closed || quitting || startingCapture || recorder.status().busy) return window.close();
  let applying = false;
  keyDisplayEditor = auxiliary = window;
  window.on('close', () => {
    if (keyDisplayEditor === window) keyDisplayEditor = undefined;
    return auxiliaryClosed(window);
  });
  window.on('message', async ({value}) => {
    if (auxiliary !== window || applying || closed || quitting) return;
    if (value?.type === 'cancel') return window.close();
    if (value?.type !== 'apply') return;
    applying = true;
    const canApply = () => auxiliary === window && !closed && !quitting && !operation &&
      !startingCapture && !recorder.status().busy;
    const applyError = async status => {
      applying = false;
      await window.postMessage({type: 'error', status}).catch(() => {});
    };
    try {
      if (!canApply()) return applyError();
      const {enabled, ...settings} = value.settings;
      if (typeof enabled !== 'boolean') throw new Error('INVALID_KEY_DISPLAY');
      const next = {enabled, ...nativeCore.validateKeyDisplay(settings)};
      if (enabled) {
        const current = await keyDisplayStatus();
        if (current !== 'ready') return applyError(current);
      }
      if (!canApply()) return applyError();
      await window.close();
      if (!closed && !quitting && !startingCapture && !recorder.status().busy) keyDisplay = next;
    } catch { await applyError(); }
  });
  try {
    await window.show();
    await window.postMessage({type: 'initialize', settings: keyDisplay, status});
  } catch (error) {
    if (auxiliary === window) await closeAuxiliary();
    throw error;
  }
}

function recordingPreviewBoard() {
  let sourceWindow;
  if (selected?.type === 'window') {
    try {
      sourceWindow = window.list({pid: selected.windowOwnerPid}).find(item =>
        item.pid === selected.windowOwnerPid && item.handle === selected.windowId);
    } catch (_) { /* The preview can use a placeholder when the target is unavailable. */ }
  }
  return watermarkModule.previewBoard(selected, recorder.displays(), profile.maxHeight, sourceWindow);
}

async function openToolPanel(tool) {
  await closeAuxiliary();
  if (closed || quitting || startingCapture) return;
  if (tool === 'watermark' && watermark) {
    auxiliary = await watermark.open({capabilities: recorder.capabilities(), board: recordingPreviewBoard(), onClose: auxiliaryClosed});
    return;
  }
  const {openNativeToolPanel} = toolPanelsModule ??= loadRecordingModule('native-tool-panels.js');
  auxiliary = await openNativeToolPanel({tool, onClose: auxiliaryClosed});
}

function cameraCaptureError(code) {
  if (code.includes('CAMERA_PIP_REQUIRES_MP4')) return '摄像头画中画需要 MP4。请切换格式或关闭摄像头。';
  if (code.includes('CAMERA_PIP_HELPER_UNAVAILABLE')) return '摄像头画中画不可用，请检查录屏组件版本。';
  if (code.includes('CAMERA_PERMISSION_REQUIRED')) return '摄像头权限已变化。请打开摄像头设置复查。';
  if (code.includes('CAMERA_DEVICE_UNAVAILABLE')) return '已选摄像头不可用，请打开摄像头设置更换设备。';
  if (code.includes('CAMERA_SHAPE_UNAVAILABLE')) return '当前录屏组件不支持所选镜头形状。请更换形状或更新组件。';
  if (code.includes('CAMERA_SHAPE_NOT_CONFIRMED')) return '成片的镜头形状与设置不符，视频未保存。';
  if (code.includes('CAMERA_')) return '摄像头画中画不可用，请打开摄像头设置复查设备和权限。';
  return '';
}

async function openCameraSettings() {
  if (!presentation) return Dialog.alert({title: '摄像头', message: '当前宿主无法配置摄像头画中画。'});
  await closeAuxiliary();
  if (closed || quitting || startingCapture || recorder.status().busy) return;
  const settings = {...cameraSettings};
  const supported = capabilities?.recording?.supported === true &&
    (capabilities.engine === 'openscreen' || (windowsOS && capabilities.recording.cameraPiP === true));
  const panel = cameraPanelModule ??= loadRecordingModule('native-camera-panel.js');
  await panel.openCameraPanel({settings, supported, board: recordingPreviewBoard(), cameraPiPStatus: recorder.cameraPiPStatus,
    onOpen(window) {
      if (auxiliary || closed || quitting || startingCapture || recorder.status().busy) return false;
      auxiliary = window;
      return true;
    },
    onApply(next) {
      if (closed || quitting || startingCapture || recorder.status().busy || (next.enabled && !supported)) return false;
      const {enabled, ...pip} = next;
      if (enabled) nativeCore.validateCameraPiP(pip);
      cameraSettings = enabled ? next : {...settings, enabled: false};
      void render().catch(() => {});
      return true;
    },
    onClose: auxiliaryClosed,
  });
}

async function openDrawing() {
  if (!presentation) return Dialog.alert({title: '屏幕涂鸦', message: '当前宿主不支持屏幕涂鸦。'});
  await closeAuxiliary();
  if (closed || quitting || startingCapture || recorder.status().busy) return;
  const target = selected;
  const geometry = target?.type === 'region' ? target : displays.find(display => display.id === target?.displayId);
  const reason = !permissionOK ? '请先开启屏幕录制权限。'
    : capabilities?.engine !== 'openscreen' || !capabilities.recording?.drawing ? '当前录制引擎不支持屏幕涂鸦。'
    : !target ? '请先选择显示器或录制区域。'
    : target.type === 'window' ? '窗口录制不支持屏幕涂鸦，请选择显示器或区域。'
    : target.type === 'region' && !capabilities.recording.targets?.region ? '当前引擎不支持受保护的区域录制。'
    : !geometry ? '来源已变化，请重选。' : '';
  const {openNativeDrawing} = drawingModule ??= loadRecordingModule('native-drawing.js');
  auxiliary = await openNativeDrawing({
    committed: drawingTarget === target ? appliedDrawing : undefined,
    reason, aspect: geometry ? geometry.width / geometry.height : null,
    apply(drawing) {
      if (closed || quitting || startingCapture || recorder.status().busy || selected !== target) return;
      appliedDrawing = drawing;
      drawingTarget = target;
    },
    onClose: auxiliaryClosed,
  });
}

let screenshots, library, lastScreenshot;
let screenshotChoices = new Map();

async function screenshotTarget(type, currentTarget, {live = false, review = false} = {}) {
  await closeAuxiliary();
  if (!screenshots) {
    const {createNativeScreenshot} = loadRecordingModule('native-screenshot.js');
    screenshots = createNativeScreenshot({outputRoot: recorder.outputRoot, windowsScreenshot: recorder.windowsScreenshot, captureWindow: async (target, path) => {
      const alive = async () => (await recorder.windows()).some(window => window.windowId === target.windowId &&
        window.windowOwnerPid === target.windowOwnerPid);
      if (!await alive()) throw new Error('TARGET_UNAVAILABLE');
      const captured = await Command.run('/usr/sbin/screencapture', ['-x', '-t', 'png', '-l', String(target.windowId), path],
        {timeout: 10000, emitOutput: false});
      if (captured.exitCode !== 0 || !await alive()) throw new Error('WINDOW_SCREENSHOT_FAILED');
    }});
  }
  let result;
  const form = review && consoleForm?.type === 'screenshot' ? consoleForm : undefined;
  const hideSetup = async () => {
    if (form?.window) await form.window.hide();
    suppressSetup = !live;
    await render();
    if (!presentation) await toolbar.hide();
  };
  try {
    let target = currentTarget;
    if (!target && type === 'window') {
      windowPicker = new AbortController();
      try { ({target} = await recorder.selectWindow(windowPicker.signal, hideSetup)); }
      finally { windowPicker = null; }
    } else {
      await hideSetup();
      if (!target && type === 'region') target = await screenshots.selectRegion();
      else if (!target) {
        const display = displays.find(item => item.id === selected?.displayId) || displays.find(item => item.isPrimary) || displays[0];
        if (!display) throw new Error('TARGET_UNAVAILABLE');
        target = {type, displayId: display.id, displayIndex: display.index};
      }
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
    if (windowsOS ? capabilities?.regionAvailable : Screen.getCaptureCapabilities?.()?.selector?.supported === true) choices.set('region', {type: 'region'});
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
    return openConsoleForm({type: 'screenshot', permissionOK, current: choices.has('current') ? current : '',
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
  const form = consoleForm;
  form.capturingScreenshot = true;
  try {
    const target = screenshotChoices.get(choice);
    if (!target) throw new Error('TARGET_UNAVAILABLE');
    const result = await screenshotTarget(target.type, choice === 'region' ? null : target, {review: true});
    if (!result) return;
    lastScreenshot = result;
    await form.window.postMessage({type: 'screenshotResult', summary: result.width + ' × ' + result.height + ' PNG'});
  } catch (error) {
    const code = errorMessage(error);
    const message = code === 'CANCELED' ? '已取消选区。' : code === 'SCREEN_RECORDING_PERMISSION_REQUIRED' ? '请开启屏幕录制权限。'
      : code === 'TARGET_UNAVAILABLE' ? '截图来源已变化，请重新选择。' : '截图失败，请检查权限和保存目录。';
    await form.window.postMessage({type: 'screenshotResult', error: message});
    throw error;
  } finally {
    form.capturingScreenshot = false;
    if (consoleForm === form && !form.closing && !quitting && !closed) {
      await render();
      await form.window.show(windowsOS ? {} : {focus: true});
    }
  }
}

async function openLibrary() {
  if (!library) {
    const {createRecordingLibrary} = loadRecordingModule('recording-library.js');
    library = createRecordingLibrary({outputRoot: recorder.outputRoot, openPath: openLocalRecordingPath,
      durationMs: recorder.recordingDuration});
    const {createRecordingLibraryWindow} = loadRecordingModule('recording-library-ui.js');
    openLibraryWindow = createRecordingLibraryWindow({library, onError: error => console.log('SCREEN_RECORDER_LIBRARY_ERROR=' + errorMessage(error))});
  }
  await closeAuxiliary();
  const window = await openLibraryWindow();
  if (!window || window === libraryWindow) return;
  libraryWindow = window;
  window.on('close', () => {
    if (libraryWindow !== window) return;
    libraryWindow = undefined;
    return focusConsole({restoreControl: true});
  });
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
    return openConsoleForm({type: 'exclusion', reason, windows: windows.map(window => ({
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
  const {window} = consoleForm;
  try {
    if (!permissionOK || capabilities.engine !== 'openscreen' || selected?.type !== 'display') {
      throw new Error('EXCLUSION_UNAVAILABLE');
    }
    const chosen = new Set(ids);
    const targets = chosen.size ? (await listExcludableWindows()).filter(window => chosen.has(windowIdentity(window))) : [];
    if (targets.length !== chosen.size) throw new Error('EXCLUSION_WINDOW_UNAVAILABLE');
    excludedWindows = targets.map(({windowId, windowOwnerPid}) => ({windowId, windowOwnerPid}));
    await window.postMessage({type: 'exclusionResult', ok: true});
  } catch (error) {
    await window.postMessage({type: 'exclusionResult', ok: false});
    throw error;
  }
}

async function chooseRegion() {
  await closeAuxiliary();
  selected = await recorder.selectRegion();
  namedWindow = undefined;
}

async function chooseWindow({asRegion = false} = {}) {
  if (consoleForm?.type === 'source') await closeConsoleForm(consoleForm, {restore: false});
  await closeAuxiliary();
  windowPicker = new AbortController();
  try {
    const choice = await recorder.selectWindow(windowPicker.signal, async () => {
      suppressSetup = true;
      await render();
      if (!presentation) await toolbar.hide();
    }, {includeBounds: asRegion});
    windowPicker = null;
    if (quitting) return;
    if (asRegion) {
      const region = await recorder.selectRegion({windowBounds: choice.bounds ?? null});
      if (!quitting) {
        selected = region;
        namedWindow = undefined;
      }
      return;
    }
    const {target, label, title} = choice;
    if (!windowsOS) recorder.setEngine('openscreen');
    capabilities = recorder.capabilities();
    selected = target;
    namedWindow = label ? {target, label, title: typeof title === 'string' ? title : ''} : undefined;
  } finally {
    windowPicker = null;
    if (suppressSetup) {
      suppressSetup = false;
      if (!presentation && !quitting) await toolbar.show();
    }
  }
}

async function requestScreenPermission() {
  if (windowsOS) { await recorder.discover(); return refreshPermissions(); }
  await refreshPermissions();
  if (!permissionOK) {
    await page.requestPermissions({capabilities: ['screenCapture'], openSettings: true, forceOpenSettings: true});
    await refreshPermissions();
  }
}

let sourceChoices = new Map();
let sourceDisplayTab = 'display';
function displayWindowLabel(label) {
  const characters = Array.from(label);
  return characters.length > 512 ? characters.slice(0, 511).join('') + '…' : label;
}
async function openSource() {
  refreshDisplays();
  const choices = new Map();
  const display = displays.map(item => {
    const id = 'display:' + item.index;
    choices.set(id, {type: 'display', displayIndex: item.index, displayId: item.id});
    return {id, label: '显示器 ' + item.index,
      details: item.pixelWidth + ' × ' + item.pixelHeight + (item.isPrimary ? ' · 主显示器' : '')};
  });
  sourceChoices = choices;
  const mode = selected?.type || 'display';
  const current = (selected?.displayIndex ? 'display:' + selected.displayIndex : display[0]?.id) || null;
  await openConsoleForm({type: 'source', windowsOS, mode, selected: current, display, permissionOK, displayTab: sourceDisplayTab,
    regionFormat: capabilities.engine === 'opendesk-native' ? 'MOV' : 'MP4',
    windowAvailable: capabilities.windowAvailable === true,
    region: permissionOK && capabilities.regionAvailable === true});
}

async function applySource(choice) {
  if (choice?.mode === 'region') {
    if (!permissionOK || !capabilities.regionAvailable) return;
    return chooseRegion();
  }
  const candidate = sourceChoices.get(choice?.id);
  if (!candidate || choice.mode !== 'display') throw new Error('TARGET_UNAVAILABLE');
  refreshDisplays();
  if (!displays.some(item => item.id === candidate.displayId && item.index === candidate.displayIndex)) {
    throw new Error('TARGET_UNAVAILABLE');
  }
  if (capabilities.engine !== 'openscreen' && capabilities.openScreenAvailable) {
    if (!windowsOS) recorder.setEngine('openscreen');
    capabilities = recorder.capabilities();
  }
  selected = candidate;
  namedWindow = undefined;
  sourceDisplayTab = choice.tab === 'monitor' ? 'monitor' : 'display';
}

async function applyAutoStop(seconds) {
  if (recorder.status().busy || !Number.isInteger(seconds) || seconds < 0 || seconds > 86400) return;
  nextAutoStopSeconds = seconds;
  await consoleForm.window.postMessage({type: 'autoResult', ok: true});
}

const soundContent = {file: 'native-sound.html', sha256: 'e87ef1b4a1238e06a8d1a5c72b850f424f6eb1a1c0c312cb4fbee4c4d0c335d3'};
function soundSurfaceEvent(type, details) {
  console.log('SCREEN_RECORDER_SOUND_SURFACE=' + JSON.stringify({type, ...details}));
}

async function openConsoleSoundSettings() {
  if (soundOpening || soundPanel || operation || closed || quitting) return;
  const request = {cancelled: false};
  soundOpening = request;
  try { await showConsoleSoundSettings(request); }
  catch (error) {
    if (request.cancelled) return;
    console.log('SCREEN_RECORDER_SOUND_SETTINGS_ERROR=' + errorMessage(error));
    if (!consoleHidden && !closed && !quitting) {
      feedback = {text: '无法打开声音设置', tone: 'error', inHeader: true};
      await render();
    }
  } finally { soundOpening = null; }
}

async function showConsoleSoundSettings(request) {
  if (soundPanel || !consoleVisible || consoleHidden || startingCapture || recorder.status().busy) return;
  await closeAuxiliary();
  if (request.cancelled || closed || quitting || startingCapture) return;
  const main = await consoleWindow.getState();
  if (!main.onScreen) return;
  const modes = capabilities?.recording?.audioModes || [];
  let devices;
  let note = '';
  if (modes.includes('microphone')) {
    try {
      devices = await recorder.microphones();
    } catch (error) {
      note = '无法读取可用麦克风。现有设备设置将保留。';
      console.log('SCREEN_RECORDER_AUDIO_DEVICES_ERROR=' + errorMessage(error));
    }
  }
  if (request.cancelled || closed || quitting || consoleHidden || operation || startingCapture) return;
  const selectedDevice = devices?.findIndex(device => device.id === profile.microphoneId) ?? -1;
  if (profile.microphoneId && devices && selectedDevice < 0) {
    note = '已选麦克风不在可用列表中。连接原设备，或选择当前可用的设备后应用。';
  }
  const index = ++soundPanelSequence;
  const window = await ui.createTrustedWindow({id: 'recorderSound-' + index,
    title: '声音设置', ...(windowsOS ? consoleStyle : {kind: 'floating', chrome: 'system'}),
    position: {mode: 'anchor', horizontal: 'center', vertical: 'center', display: 'active', size: {width: 460, height: 400}},
    content: soundContent});
  if (request.cancelled) return window.close();
  const panel = {window, index, devices, applying: false};
  soundPanel = panel;
  auxiliary = window;
  window.on('close', async () => {
    if (soundPanel !== panel) return;
    soundPanel = null;
    if (auxiliary === window) auxiliary = null;
    soundSurfaceEvent('closed', {index, windowId: panel.windowId, reason: panel.reason || 'system'});
    if (panel.reason !== 'mainHidden' && consoleVisible && !consoleHidden && !closed && !quitting) {
      await consoleWindow.postMessage({type: 'restoreSoundFocus'}).catch(() => {});
    }
  });
  let resolveReady, timeout;
  const ready = new Promise(resolve => { resolveReady = resolve; });
  window.on('message', ({value}) => {
    if (soundPanel !== panel || !value || closed || quitting) return;
    if (value.type === 'initialized') resolveReady(value.value);
    if (value.type === 'layout') soundSurfaceEvent('layout', {index, windowId: panel.windowId, ...value.value});
    if (!panel.windowId || panel.applying) return;
    if (value.type === 'cancel' || value.type === 'escape') {
      panel.reason = value.type;
      return window.close();
    }
    if (value.type === 'soundApply') return applyConsoleSound(panel, value.value);
  });
  try {
    await window.postMessage({type: 'initialize', owner: main.id, windowsOS, modes, audioMode: usableAudioMode(),
      devices: (devices || []).map(device => device.label), deviceEditable: !!devices,
      selected: selectedDevice, gain: profile.microphoneGain, note});
    const layout = await Promise.race([ready, new Promise(resolve => { timeout = setTimeout(resolve, 1500); })]);
    if (!layout || (!windowsOS && !layout.linked) || !Number.isInteger(layout.naturalHeight) || !Number.isInteger(layout.viewportHeight)) {
      throw new Error('SOUND_SETTINGS_OWNER_UNAVAILABLE');
    }
    if (request.cancelled || soundPanel !== panel || auxiliary !== window || closed || quitting || consoleHidden || operation || startingCapture) {
      return window.close();
    }
    const {bounds: anchor} = await consoleWindow.getState();
    const {bounds} = await window.getState();
    const height = Math.max(300, Math.min(720, layout.naturalHeight + bounds.height - layout.viewportHeight));
    const sides = {preferredSides: ['below', 'above', 'left', 'right'], align: 'center', gap: 10};
    try {
      await window.setSize(bounds.width, height);
      if (!windowsOS) await window.setRelativeTo(anchor, sides);
    } catch (error) {
      if (error?.code !== 'INVALID_SPEC') throw error;
      await window.setSize(bounds.width, bounds.height);
      if (!windowsOS) await window.setRelativeTo(anchor, sides);
    }
    if (request.cancelled) return window.close();
    const shown = await window.show();
    panel.windowId = shown.nativeWindowId;
    if (request.cancelled) return window.close();
    await window.postMessage({type: 'present'});
    soundSurfaceEvent('opened', {index, windowId: panel.windowId, mainWindowId: main.nativeWindowId,
      bounds: shown.bounds, naturalHeight: layout.naturalHeight});
  } catch (error) {
    if (soundPanel === panel) await closeAuxiliary('openFailed');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function applyConsoleSound(panel, patch) {
  const {window, devices} = panel;
  const onError = text => window.postMessage({type: 'error', text}).catch(() => {});
  if (operation || startingCapture || recorder.status().busy || auxiliary !== window) {
    return onError('录屏正在使用声音设置，请稍后重试。');
  }
  panel.applying = true;
  return run(async () => {
    try {
      const {audioMode, device, gain} = patch || {};
      const modes = capabilities?.recording?.audioModes || [];
      if (audioMode !== 'none' && !modes.includes(audioMode)) throw new Error('AUDIO_MODE_UNAVAILABLE');
      if (!Number.isInteger(device) || device < -1 || (device >= 0 && !devices?.[device]) ||
          !Number.isFinite(gain) || gain < 0 || gain > 2) throw new Error('INVALID_SOUND_SETTINGS');
      const changes = devices ? {audioMode, microphoneId: devices[device]?.id || '', microphoneGain: gain} : {audioMode};
      if (!await applyProfile(changes)) throw new Error('RECORDING_BUSY');
      feedback = {text: '声音设置已应用', tone: 'primary', inHeader: true};
      soundSurfaceEvent('source', {index: panel.index, mode: audioMode, gain: profile.microphoneGain});
      panel.reason = 'apply';
      if (soundPanel === panel) await window.close();
    } catch (error) {
      panel.applying = false;
      await onError('无法保存声音设置。请检查音源是否可用。');
      throw error;
    }
  }, '声音设置未保存');
}

async function publishConsole(state) {
  if (!consoleWindow) return;
  const key = JSON.stringify(state);
  if (consoleStateKey === key) return;
  await consoleWindow.postMessage(state);
  consoleStateKey = key;
}

function scheduleTargetLabel(target) {
  if (target?.type === 'window') {
    const label = namedWindow && sameTarget(namedWindow.target, target) ? displayWindowLabel(namedWindow.label) + ' · ' : '';
    return label + '窗口 ' + target.windowId + ' · 进程 ' + target.windowOwnerPid;
  }
  if (target?.type === 'region') return '屏幕 ' + target.displayIndex + ' · ' + target.width + ' × ' + target.height +
    ' · (' + target.x + ', ' + target.y + ')';
  return target ? '全屏 · 显示器 ' + target.displayIndex : '未选来源';
}

async function publishSchedule(open = false, error = '', refresh = false) {
  let jobs = [];
  if (schedule) {
    try { jobs = await schedule.list(); }
    catch { scheduleStorageError = true; }
  }
  if (closed || quitting) return;
  await consoleWindow.postMessage({type: 'schedule', open,
    jobs: jobs.map(job => ({...job, target: scheduleTargetLabel(job.target),
      matchesSource: Boolean(scheduleDraftTarget && sameTarget(scheduleDraftTarget, job.target))})),
    target: scheduleTargetLabel(scheduleDraftTarget), maxMinutes: scheduleModule?.MAX_DURATION_MINUTES || 0,
    canEdit: Boolean(schedule && scheduleDraftTarget && selected === scheduleDraftTarget),
    canEnable: Boolean(schedule && scheduleReady(scheduleDraftTarget)), canRecover: Boolean(schedule && scheduleStorageError),
    status: !schedule ? '当前宿主不支持定时录制。' : scheduleStorageError ? '任务存储异常，自动启动已停止。' : scheduleStatus,
    error, refresh});
}

async function openSchedule() {
  await refreshPermissions();
  scheduleDraftTarget = selected;
  await publishSchedule(true);
}

async function editSchedule(input) {
  if (!schedule || !scheduleVisible || !input) return;
  try {
    if (input.action === 'clear') {
      if (!scheduleStorageError) return;
      await schedule.clear();
      scheduleStatus = '任务已清除。';
    } else if (input.action === 'remove' || input.action === 'disable') {
      const remove = input.action === 'remove';
      await (remove ? schedule.remove(input.id) : schedule.disable(input.id));
      scheduleStatus = remove ? '任务已移除。' : '任务已停用。';
    } else if (input.action === 'save') {
      if (!consoleEditing) throw new Error('SCHEDULE_CONSENT_REQUIRED');
      if (selected !== scheduleDraftTarget || !scheduleDraftTarget || (input.enabled && !scheduleReady(scheduleDraftTarget))) {
        throw new Error('SCHEDULE_TARGET_CHANGED');
      }
      if (!Number.isSafeInteger(input.minutes)) throw new Error('INVALID_SCHEDULE_DURATION');
      if (!Number.isSafeInteger(input.expectedStartAt)) throw new Error('INVALID_SCHEDULE_TIME');
      await schedule.update({id: input.id, name: input.name, localStart: input.localStart,
        expectedStartAt: input.expectedStartAt, durationMs: input.minutes * 60_000,
        repeat: input.repeat, enabled: input.enabled === true, target: scheduleDraftTarget, confirmed: input.confirmed});
      scheduleStatus = input.enabled ? '任务已启用。' : '任务已保存，当前停用。';
    } else return;
    scheduleStorageError = false;
    await publishSchedule();
  } catch (error) {
    const message = ({SCHEDULE_TARGET_CHANGED: '来源或录制权限已变化，请关闭后重选来源。',
      INVALID_SCHEDULE_NAME: '请填写任务名称。', INVALID_SCHEDULE_TIME: '请选择有效的本地开始时间。',
      SCHEDULE_START_NOT_FUTURE: '开始时间须在将来。', INVALID_SCHEDULE_DURATION: '请填写 1–720 分钟内的整数。',
      SCHEDULE_ZONE_MISMATCH: '控制台与运行环境的时间不一致，请重启应用后重新设置。',
      INVALID_SCHEDULE_REPEAT: '请选择重复方式。', SCHEDULE_JOB_MISSING: '任务已变化，请返回列表。',
      SCHEDULE_LIST_FULL: '任务已达上限，请先移除一项。', SCHEDULE_CONFLICT: '与已启用的录制任务时间冲突。',
      SCHEDULE_CONSENT_REQUIRED: '请确认授权所选来源的定时录制。'})[errorMessage(error)];
    if (!message) scheduleStorageError = true;
    await publishSchedule(false, message || '任务更新失败。');
  }
}

async function pollSchedule() {
  if (!schedule) return;
  try {
    const outcome = await schedule.tick(selected);
    if (outcome.status === 'pending' || outcome.status === 'idle' || closed || quitting) return;
    scheduleStorageError = false;
    scheduleStatus = outcome.status === 'started' ? '定时录制已启动。' :
      ({'not-resident': '应用未持续运行，任务已跳过。', 'expired': '开始时间已错过，任务已跳过。',
        'clock-changed': '系统时钟或时区已变化，任务已停用。', 'conflict': '任务开始时间冲突，已跳过。',
        'cancelled': '任务已取消。', 'target-mismatch': '录制来源已变化，任务已跳过。',
        'storage-error': '任务存储异常，任务已跳过。'})[outcome.reason] || '录制无法启动，任务已跳过。';
    if (outcome.status === 'skipped' && !feedback) feedback = {text: scheduleStatus, tone: 'warning'};
    if (scheduleVisible) await publishSchedule(false, '', true);
  } catch (error) {
    if (!scheduleStorageError) console.log('SCREEN_RECORDER_SCHEDULE_ERROR=' + errorMessage(error));
    scheduleStorageError = true;
    if (scheduleVisible) await publishSchedule(false, '', true);
  }
}

const consoleActions = {
  start: startAction,
  quit: requestExit,
  stop: stopAction,
  cancelCountdown: () => cancelCountdown?.(),
  hideConsole,
  pause: transportAction,
  liveScreenshot() {
    const target = recorder.status().target;
    if (target && ['recording', 'paused'].includes(recorder.status().phase)) {
      return run(() => screenshotTarget(target.type, target, {live: true}), '截图失败，请检查权限和保存目录');
    }
  },
  source: () => run(openSource, '无法打开录制来源'),
  sourceApply: choice => run(() => applySource(choice), '无法选择录制来源', {selection: choice?.mode === 'region'}),
  pickWindow: () => {
    if (permissionOK && capabilities.windowAvailable) {
      return run(chooseWindow, '无法打开选窗，请重试', {canceled: '选窗已取消', selection: true});
    }
  },
  pickWindowRegion: () => {
    if (permissionOK && capabilities.windowAvailable && capabilities.regionAvailable) {
      return run(() => chooseWindow({asRegion: true}), '无法按窗口选区域，请重试', {selection: true});
    }
  },
  region: () => run(chooseRegion, '无法打开选区，请重试', {selection: true}),
  camera: () => run(openCameraSettings, '无法打开摄像头设置'),
  preferences: () => run(openPreferences, '无法打开录制设置'),
  auto: () => run(() => openConsoleForm({type: 'auto', seconds: nextAutoStopSeconds}), '无法打开自动停止设置'),
  autoApply: seconds => run(() => applyAutoStop(seconds), '无法应用自动停止'),
  screenshot: () => run(openScreenshot, '无法打开截图'),
  screenshotApply: choice => run(() => applyScreenshot(choice), '截图失败，请检查权限和保存目录'),
  screenshotOpen: () => lastScreenshot && run(() => openLocalRecordingPath(lastScreenshot.output), '无法打开截图'),
  drawing: () => run(openDrawing, '无法打开屏幕涂鸦'),
  exclude: () => run(openExclusion, '无法打开排除窗口'),
  excludeApply: ids => run(() => applyExclusion(ids), '无法应用排除窗口'),
  schedule: () => run(openSchedule, '无法打开定时录制'),
  scheduleEdit: input => run(() => editSchedule(input), '无法更新录制任务') || publishSchedule(false, '当前正在处理另一项操作。'),
  consoleEditing: value => {
    if (value?.editing === true && !consoleEditing) consoleEditGeneration++;
    consoleEditing = value?.editing === true;
    scheduleVisible = value?.scheduleVisible === true;
  },
  prompt: () => run(openTeleprompter, '无法打开提词器'),
  library: () => run(openLibrary, '无法打开视频列表'),
  video: () => run(() => openLocalRecordingPath(recorder.result()?.output), '视频打不开，查目录'),
  folder: () => run(openSavedRecordingFolder, '无法打开录屏目录'),
  recovery: () => run(revealRetainedRecording, '无法定位暂存视频'),
  permission: () => run(requestScreenPermission, '无法检查录制权限'),
  permissionCheck: () => run(windowsOS ? requestScreenPermission : refreshPermissions, '无法检查录制权限'),
  soundSettings: openConsoleSoundSettings,
  soundMenuFailed: reason => {
    console.log('SCREEN_RECORDER_SOUND_MENU_ERROR=' + reason);
    feedback = {text: '无法打开声音菜单', tone: 'error', inHeader: true};
    return render();
  },
  consoleMenuFailed: reason => {
    console.log('SCREEN_RECORDER_CONSOLE_MENU_ERROR=' + reason);
    feedback = {text: '无法打开录屏菜单', tone: 'error', inHeader: true};
    return render();
  },
  audioMode: value => {
    if (value !== 'none' && !capabilities?.recording?.audioModes?.includes(value)) return;
    return run(async () => {
      if (!await applyProfile({audioMode: value})) throw new Error('RECORDING_BUSY');
      feedback = {text: '声音来源已更新', tone: 'primary', inHeader: true};
      soundSurfaceEvent('source', {mode: value});
    }, '声音设置未保存');
  },
  fps: value => {
    if (capabilities?.recording?.videoOptions && [24, 30, 60].includes(Number(value))) {
      return run(() => applyProfile({fps: Number(value)}), '帧率设置未保存');
    }
  },
  quality: value => {
    if (capabilities?.recording?.videoOptions && [720, 1080, 2160].includes(Number(value))) {
      return run(() => applyProfile({maxHeight: Number(value)}), '画质设置未保存');
    }
  },
};
consoleActions.spotlight = () => run(openSpotlight, '无法打开聚光灯');
consoleActions.keys = () => run(openKeyDisplay, '无法打开按键显示');
for (const [id, title] of [['watermark', '水印']]) {
  consoleActions[id] = () => run(() => openToolPanel(id), '无法打开' + title);
}

const consoleContent = {file: 'native-console.html', sha256: '4ccfd3d98e940ce0a113ac7e96725ee3da1032edbc09bd0f073eb16bfcea8976'};
const consoleForms = {
  source: {title: '录制来源', width: 470, actions: ['sourceApply', 'pickWindow', 'pickWindowRegion', 'permission']},
  auto: {title: '自动停止', width: 360, actions: ['autoApply']},
  screenshot: {title: '截图', width: 460, actions: ['screenshotApply', 'screenshotOpen']},
  exclusion: {title: '排除窗口', width: 460, actions: ['excludeApply']},
};

async function closeConsoleForm(form, {restore = true, alreadyClosed = false} = {}) {
  if (!form || consoleForm !== form || form.closing) return;
  form.closing = true;
  clearTimeout(form.readyTimeout);
  form.ready?.(false);
  try {
    if (!alreadyClosed) await form.window?.close();
  } finally {
    consoleForm = undefined;
    consoleEditing = false;
    await consoleWindow.postMessage({type: 'formActive', active: false}).catch(() => {});
    if (restore) await focusConsole({restoreControl: true});
  }
}

async function layoutConsoleForm(form) {
  if (form.closing || consoleForm !== form || form.height === form.appliedHeight) return;
  const {height, width, window} = form;
  const {bounds} = await consoleWindow.getState();
  await window.setSize(width + frame.width, height + frame.height);
  await window.setRelativeTo(bounds, {preferredSides: ['above', 'below', 'right', 'left'], gap: 8});
  form.appliedHeight = height;
}

async function openConsoleForm(message) {
  const {type} = message;
  if (consoleForm || closed || quitting || !consoleVisible || consoleHidden) return;
  const {title, width: preferredWidth, actions} = consoleForms[type];
  const {bounds} = await consoleWindow.getState();
  if (consoleForm || closed || quitting || !consoleVisible || consoleHidden) return;
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  const display = displays.find(d => x >= d.x && x < d.x + d.width && y >= d.y && y < d.y + d.height);
  const width = Math.min(preferredWidth, display ? display.width - 16 : preferredWidth);
  const maxHeight = Math.min(540, display ? display.height - 128 : 540);
  const form = {type, width, layout: Promise.resolve()};
  consoleForm = form;
  if (!consoleEditing) consoleEditGeneration++;
  consoleEditing = true;
  try {
    await consoleWindow.postMessage({type: 'formActive', active: true});
    const window = await ui.createTrustedWindow({id: 'recorderForm-' + ++consoleFormSequence, title, ...consoleStyle,
      position: {mode: 'absolute', bounds: {x: bounds.x, y: bounds.y, width:width + frame.width, height: Math.min(320, maxHeight)}}, content: consoleContent});
    if (consoleForm !== form || form.closing) { await window.close(); return; }
    form.window = window;
    window.on('close', () => closeConsoleForm(form, {alreadyClosed: true}));
    const ready = new Promise(resolve => {
      form.ready = resolve;
      form.readyTimeout = setTimeout(() => resolve(false), 2500);
    });
    window.on('message', async ({value: event}) => {
      if (consoleForm !== form || form.closing || closed || quitting || event?.type !== 'action') return;
      const {action, value} = event;
      if (action === 'formHeight') {
        if (!Number.isInteger(value) || value < 1 || value > maxHeight) return;
        form.height = value;
        form.ready(true);
        if (!form.shown) return;
        form.layout = form.layout.then(() => layoutConsoleForm(form)).catch(error => {
          console.log('SCREEN_RECORDER_FORM_RESIZE_ERROR=' + errorMessage(error));
        });
        return form.layout;
      }
      if (action === 'formDismiss') return closeConsoleForm(form);
      if (!actions.includes(action)) return;
      if (action === 'permission' || action === 'sourceApply' && value?.mode === 'region') {
        await closeConsoleForm(form, {restore: action === 'permission'});
      }
      return consoleActions[action](value);
    });
    await window.postMessage({type: 'formMode', maxHeight});
    await window.postMessage(message);
    if (!await ready) {
      if (form.closing) return;
      throw new Error('RECORDER_FORM_LAYOUT_UNAVAILABLE');
    }
    await layoutConsoleForm(form);
    if (form.closing || consoleForm !== form) return;
    await window.show(windowsOS ? {} : {focus:true});
    form.shown = true;
    await layoutConsoleForm(form);
  } catch (error) {
    await closeConsoleForm(form);
    throw error;
  } finally {
    clearTimeout(form.readyTimeout);
  }
}

async function createConsole() {
  // Keep the controls nonactivating: ScreenCaptureKit can omit the foreground
  // application's menu when its only visible window is excluded from capture.
  const window = await ui.createTrustedWindow({id: 'screenRecorder', title: '录屏控制台', ...consoleStyle,
    ...(macOS ? {draggable:true, resizableWidth:false, cornerRadius:13} : {}),
    position: {...placement, ...(windowsOS ? {vertical:'center'} : {}), size:{width:860 + frame.width, height:244 + frame.height}},
    content: consoleContent});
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
        const targetHeight = display ? Math.min(value + frame.height, display.height - 64) : value + frame.height;
        if (bounds.height === targetHeight) return;
        const top = bounds.y + bounds.height - targetHeight;
        const y = display ? Math.max(display.y + 36, Math.min(top, display.y + display.height - targetHeight - 28)) : top;
        await window.setBounds({...bounds, height: targetHeight, y});
      }).catch(error => {
        console.log('SCREEN_RECORDER_UI_RESIZE_ERROR=' + errorMessage(error));
      });
      return consoleResizeTail;
    }
    if (consoleForm && action !== 'hideConsole') return;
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
  add('spotlight', '聚光灯', openSpotlight);
  add('drawing', '屏幕涂鸦', openDrawing);
  add('exclude', '排除窗口', openExclusion);
  add('watermark', '水印', unavailable('水印', '当前发布的 OpenScreen 录制路径没有水印合成。'));
  add('prompt', '提词器', openTeleprompter);
  add('keys', '按键显示', openKeyDisplay);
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
  panel.addButton('region', '选择录制区域', textIcon('区域'), () => run(chooseRegion, '无法打开选区，请重试'));
  panel.addButton('window', '选择录制窗口', textIcon('窗口'), consoleActions.pickWindow);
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
  panel.addButton('camera', '摄像头', 'camera.fill', () => run(openCameraSettings, '无法打开摄像头设置'));
  panel.addButton('engine', '切换到 MOV 系统录制试用', textIcon('MOV'), () => run(async () => {
    if (!canSwitchFormat()) return;
    const enableNative = capabilities.engine === 'openscreen';
    if (enableNative && !await confirmMOV()) return;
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
    await openSavedRecordingFolder();
  }, '无法打开录屏目录'));
  panel.addButton('recovery', '在访达中定位暂存视频', textIcon('恢复'),
    () => run(revealRetainedRecording, '无法定位暂存视频'));
  panel.addButton('autoStop', '自动停止：关闭', textIcon('计时'), () => run(async () => {
    if (recorder.status().busy || capabilities?.recording.supported !== true) return;
    const input = await Dialog.prompt({
      title: '自动停止',
      message: '仅用于下一次手动录制，暂停不计入时长。输入 1–86400 秒，0 为关闭。',
      defaultValue: String(nextAutoStopSeconds),
      confirmText: '应用', cancelText: '取消',
    });
    if (input === null || closed || quitting) return;
    const value = input.trim();
    if (!/^\d{1,5}$/.test(value) || Number(value) > 86400) {
      feedback = {text: '请输入 0–86400 的整数秒', tone: 'error'};
      return;
    }
    nextAutoStopSeconds = Number(value);
  }, '无法应用自动停止'));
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
  if (presentation) {
    if (closed || quitting) return;
    if (event.id === 'recorder.stop') return stopAction();
    if (event.id === 'recorder.pause') return transportAction();
    if (event.id === 'opendesk.open') {
      consoleReopenGeneration += 1;
      consoleHidden = false;
      if (consoleWindow) return render().then(() => focusConsole());
    }
    return;
  }
  if (event.id === 'opendesk.open' && !closed && !quitting && !startingCapture && !recorder.status().busy) {
    controlsExpanded = true;
    return render();
  }
}, {guardQuit: shell.guardQuit === true});

try { await recorder.discover?.(); }
catch (error) { console.log('SCREEN_RECORDER_FEATURES_ERROR=' + errorMessage(error)); }
capabilities = recorder.capabilities();
pickDisplay();
try { await watermark?.load(); }
catch (error) {
  console.log('SCREEN_RECORDER_WATERMARK_SETTINGS_ERROR=' + errorMessage(error));
  feedback = {text: '无法读取水印设置，已关闭水印', tone: 'warning'};
}
try {
  // Keep the legacy field readable without rearming a timer on launch.
  profile = {...profile, ...await profileStore.load(), autoStopSeconds: 0};
  if (PROFILE_OPTIONS) {
    try { recorder.setOutputFolder(profile.folder); }
    catch (error) { folderInvalid = true; }
    try { await syncShortcuts(profile.globalShortcuts); }
    catch (error) { feedback = {text: '快捷键注册失败 · 检查权限或冲突', tone: 'warning'}; }
  }
}
catch (error) {
  console.log('SCREEN_RECORDER_PROFILE_LOAD_ERROR=' + errorMessage(error));
  feedback = {text: '无法读取录屏设置，已使用默认值', tone: 'warning'};
}
if (capabilities.nativeAvailable && (!capabilities.openScreenAvailable || profile.format === 'mov')) {
  recorder.setEngine('opendesk-native');
}
try { await refreshPermissions(); }
catch (error) { console.log('SCREEN_RECORDER_PERMISSION_CHECK_ERROR=' + errorMessage(error)); }
const windowAccessibility = capabilities.recording?.windowAccessibility;
console.log('SCREEN_RECORDER_NATIVE_PERMISSION=' + JSON.stringify({screenCapture: permissionOK, windowAccessibility}));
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
    // App Mode hides the native main window without emitting a public UI event.
    if (presentation && consoleVisible && !consoleHidden && !suppressSetup) {
      const reopenGeneration = consoleReopenGeneration;
      const window = await consoleWindow.getState();
      if (window.status === 'hidden' && reopenGeneration === consoleReopenGeneration &&
          consoleVisible && !consoleHidden && !suppressSetup) {
        consoleVisible = false;
        consoleHidden = true;
        await dismissConsoleSound();
        await closeConsoleForm(consoleForm, {restore: false});
      }
    }
    // The legacy native toolbar still quits when its window is closed.
    if (!presentation && shell.closeBehavior === 'hide') {
      const window = await toolbar.getState();
      if (window.status === 'hidden' && !window.visible) { await requestExit(); return; }
    }
    if (!operation && !recorder.status().busy) refreshDisplays();
    await pollSchedule();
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
