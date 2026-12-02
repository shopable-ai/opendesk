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
const {createNativeRecorder, openLocalRecordingPath} = loadRecordingModule('native-runtime.js', {
  './native-core.js': loadRecordingModule('native-core.js'),
  './openscreen-runtime.js': loadRecordingModule('openscreen-runtime.js'),
});

const TITLE = 'OpenDesk Screen Recorder';
const shell = automation.app.getCapabilities();
if (!shell.enabled || !shell.available) throw new Error('APP_MODE_UNAVAILABLE');
const toolbar = new FloatingWindow({
  id: 'screenRecorder', title: TITLE, theme: 'dark', alwaysOnTop: true, draggable: true,
  orientation: 'horizontal', toolbar: {maxColumns: 10, maxRows: 1},
  position: {mode: 'anchor', horizontal: 'center', vertical: 'bottom', margin: 16, display: 'active'},
});
const recorder = createNativeRecorder(() => !closed && toolbar.getState());
let selected = null, showCursor = true, notice = '', permissionOK = false, capabilities;
let closed = false, quitting = false, operation = null, timer = null, ticking = false;
let phase = 'idle';
const patch = (id, values) => toolbar.updateButton(id, values);
const label = (id, text, tone) => toolbar.updateLabel(id, {text, tone});
function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
function errorMessage(error) { return String(error?.code || error?.message || error); }
function pickDisplay(advance = false) {
  const displays = recorder.displays().filter(item => item.id !== 'primary' && item.hardwareId !== 'unknown:primary');
  const index = displays.findIndex(item => item.id === selected?.displayId);
  const display = advance && index >= 0 ? displays[(index + 1) % displays.length]
    : displays.find(item => item.isPrimary) || displays[0];
  selected = display ? {type: 'display', displayIndex: display.index, displayId: display.id} : null;
}
async function refreshPermissions() {
  capabilities = recorder.capabilities();
  permissionOK = false;
  if (shell.guardQuit !== true) { notice = '宿主缺少退出守卫'; return; }
  if (!capabilities.recording.supported) { notice = capabilities.recording.reason || '录屏暂不可用'; return; }
  try { await recorder.checkPermission(); permissionOK = true; notice = ''; }
  catch (_) { notice = '需要屏幕录制权限'; }
}
async function render() {
  if (closed || quitting) return;
  const state = recorder.status();
  phase = state.phase;
  const available = capabilities?.recording.supported === true;
  const native = capabilities?.engine === 'opendesk-native';
  const capturing = phase === 'recording';
  const canEdit = !operation && !state.busy;
  const result = recorder.result();
  let detail = notice;
  let tone = notice ? 'warning' : 'secondary';
  if (!detail) {
    if (phase === 'recording') { detail = '正在录屏 · 无音频'; tone = 'warning'; }
    else if (phase === 'starting') detail = '正在启动…';
    else if (phase === 'stopping') detail = '正在保存…';
    else if (phase === 'selecting') detail = '拖动选择录制区域';
    else if (phase === 'saved') { detail = '已保存 ' + (result?.container === 'video/mp4' ? 'MP4' : 'MOV'); tone = 'success'; }
    else if (phase === 'failed') { detail = state.error; tone = 'error'; }
    else if (phase === 'canceled') detail = '已取消选区';
    else detail = native ? '系统录屏 · MOV' : 'OpenScreen · MP4';
  }
  await Promise.all([
    patch('display', {label: '全屏 · 显示器 ' + (selected?.displayIndex || '—'), active: selected?.type === 'display',
      disabled: !canEdit || !available}),
    patch('region', {label: native ? '选择录制区域' : '区域录制使用系统录屏', active: selected?.type === 'region',
      disabled: !canEdit || !available || !permissionOK || capabilities?.recording.targets?.region !== true}),
    patch('record', {label: capturing ? '停止并保存' : '开始录屏', icon: capturing ? 'stop.fill' : 'play.fill',
      active: capturing, busy: phase === 'starting' || phase === 'stopping',
      disabled: !!operation || state.blocked || (!capturing && (!available || !permissionOK || state.busy || !selected))}),
    label('clock', clock(state.elapsedMs), capturing ? 'warning' : 'secondary'),
    label('status', detail, tone),
    patch('engine', {label: native ? '切换到 OpenScreen MP4' : '切换到系统录屏 MOV', active: native, disabled: !canEdit}),
    patch('cursor', {label: showCursor ? '隐藏录制中的指针' : '录制鼠标指针', active: showCursor, disabled: !canEdit}),
    patch('settings', {disabled: !canEdit}),
    patch('video', {disabled: !canEdit || !result}),
    patch('folder', {disabled: !canEdit || !result}),
  ]);
}
function run(task) {
  if (operation || closed || quitting) return;
  notice = '';
  const active = Promise.resolve().then(async () => {
    try { if (!closed && !quitting) await task(); }
    catch (error) { notice = errorMessage(error); console.log('SCREEN_RECORDER_ACTION_ERROR=' + notice); }
  });
  operation = active;
  return active.finally(async () => {
    if (operation === active) operation = null;
    await render();
  });
}
function logResult(result) {
  if (result) console.log('SCREEN_RECORDER_RESULT=' + JSON.stringify(result));
}
function requestExit() {
  if (quitting) return;
  quitting = true;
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
      await Dialog.alert({title: '保存录屏失败', message});
    } finally { await automation.app.quit(); }
  })();
}

toolbar.addButton('display', '全屏', 'display', () => run(() => pickDisplay(selected?.type === 'display')));
toolbar.addButton('region', '选择录制区域', 'viewfinder', () => run(async () => { selected = await recorder.selectRegion(); }));
toolbar.addSeparator('sourceControls');
toolbar.addButton('record', '开始录屏', 'play.fill', () => run(async () => {
  if (recorder.status().phase === 'recording') { logResult(await recorder.stop()); return; }
  if (!permissionOK || !selected) throw new Error('RECORDING_NOT_READY');
  await recorder.start({confirmed: true, target: selected, showCursor});
}));
toolbar.addLabel('clock', '00:00', {width: 60, alignment: 'center'});
toolbar.addLabel('status', '正在检查录屏能力…', {width: 150});
toolbar.addSeparator('recordControls');
toolbar.addButton('engine', '切换录屏引擎', 'film.fill', () => run(async () => {
  recorder.setEngine(capabilities.engine === 'openscreen' ? 'opendesk-native' : 'openscreen');
  pickDisplay();
  await refreshPermissions();
}));
toolbar.addButton('cursor', '录制鼠标指针', 'location.fill', () => run(() => { showCursor = !showCursor; }));
toolbar.addButton('settings', '检查屏幕录制权限', 'gearshape.fill', () => run(async () => {
  await page.requestPermissions({capabilities: ['screenCapture'], openSettings: true});
  await refreshPermissions();
}));
toolbar.addButton('video', '打开成片', 'play.rectangle.fill', () => run(() => openLocalRecordingPath(recorder.result()?.output)));
toolbar.addButton('folder', '打开保存目录', 'folder.fill', () => run(() => openLocalRecordingPath(recorder.outputRoot())));
toolbar.on('close', () => { closed = true; void requestExit(); });
toolbar.onError(error => console.log('SCREEN_RECORDER_UI_ERROR=' + errorMessage(error)));
if (shell.guardQuit === true) automation.app.onAction(event => {
  if (event.id === 'app.quit-requested') return requestExit();
}, {guardQuit: true});

await refreshPermissions();
pickDisplay();
await render();
const shown = await toolbar.show();
console.log('SCREEN_RECORDER_NATIVE_UI_READY=' + JSON.stringify(shown));
timer = setInterval(async () => {
  if (closed || quitting || ticking) return;
  ticking = true;
  try {
    // The native close button hides the window without canceling the execution.
    // Quitting here keeps the bridge alive until recording finalization completes.
    const window = await toolbar.getState();
    if (window.status === 'hidden' && !window.visible) { await requestExit(); return; }
    const state = recorder.status();
    if (state.phase !== phase) await render();
    else if (state.phase === 'recording') await label('clock', clock(state.elapsedMs), 'warning');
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
