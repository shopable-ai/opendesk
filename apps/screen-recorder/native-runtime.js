const {makeNativeRecorder} = require('./native-core.js');
const {makeOpenScreenBackend} = require('./openscreen-runtime.js');


const PROFILE_DEFAULT = Object.freeze({version: 1, showCursor: true, autoStopSeconds: 0});
const PROFILE_LIMIT = 1024;

function validateRecordingProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 3 || value.version !== 1 || typeof value.showCursor !== 'boolean' ||
      !Number.isInteger(value.autoStopSeconds) || value.autoStopSeconds < 0 || value.autoStopSeconds > 86400) {
    throw new Error('INVALID_RECORDING_PROFILE');
  }
  return {...PROFILE_DEFAULT, showCursor: value.showCursor, autoStopSeconds: value.autoStopSeconds};
}

function createRecordingProfileStore({
  platform = System.getPlatformInfo().os, home = System.getEnv('HOME', ''), fs = File,
} = {}) {
  const available = platform === 'darwin' && typeof home === 'string' && home.startsWith('/') &&
    typeof fs.readJSON === 'function' && typeof fs.writeJSON === 'function';
  const defaults = () => ({...PROFILE_DEFAULT});
  const support = available ? fs.join(home, 'Library', 'Application Support') : null;
  const folderName = 'com.opendesk.screen-recorder';
  const folder = available ? fs.join(support, folderName) : null;
  const path = available ? fs.join(folder, 'settings.json') : null;
  function checkLocation() {
    // Never read an aliased profile or write through an aliased app directory.
    if (!fs.stat(folder)) return;
    const canonicalFolder = fs.join(fs.realPath(support), folderName);
    if (fs.realPath(folder) !== canonicalFolder ||
        (fs.stat(path) && fs.realPath(path) !== fs.join(canonicalFolder, 'settings.json'))) {
      throw new Error('RECORDING_PROFILE_ALIAS');
    }
  }
  return {
    available, defaults,
    async load() {
      if (!available) return defaults();
      checkLocation();
      return validateRecordingProfile(await fs.readJSON(path, {defaultValue: defaults(), maxBytes: PROFILE_LIMIT}));
    },
    async save(value) {
      if (!available) throw new Error('RECORDING_PROFILE_UNAVAILABLE');
      checkLocation();
      await fs.writeJSON(path, validateRecordingProfile(value), {maxBytes: PROFILE_LIMIT});
    },
  };
}

function createNativeRecorder(visible, {engine = 'openscreen', onAutoStop} = {}) {
  if (typeof visible !== 'function') throw new Error('VISIBLE_INDICATOR_CALLBACK_REQUIRED');
  let selectedEngine = engine;
  let sequence = 0;
  const platform = System.getPlatformInfo().os;
  const openScreen = makeOpenScreenBackend({
    directory: File.join(Execution.scriptDir, 'bin', 'macos'),
    stat: path => File.stat(path),
    run: (path, args, opts) => Command.run(path, args, opts),
    delay: ms => sleep(ms),
    now: () => Date.now(),
  });

  function outputRoot() {
    const home = System.getEnv('HOME', '');
    if (platform !== 'darwin' || typeof home !== 'string' || !home.startsWith('/')) {
      throw new Error('NATIVE_MACOS_OUTPUT_ROOT_UNAVAILABLE');
    }
    return File.join(home, 'Movies', 'OpenDesk Screen Recorder');
  }
  async function checkPermission() {
    const report = await page.checkPermissions({capabilities: ['screenCapture']});
    if (report?.ok !== true) throw new Error('SCREEN_RECORDING_PERMISSION_REQUIRED');
  }
  function capabilities() {
    const native = Screen.getCaptureCapabilities();
    const regionAvailable = native.selector?.supported === true && native.recording?.supported === true &&
      native.recording.targets?.region === true;
    const recording = openScreen.recordingCapabilities();
    const command = Command.getCapabilities();
    const supportsCommand = platform === 'darwin' && command.enabled && command.supported;
    const windowAvailable = Boolean(supportsCommand && recording.supported && recording.targets.window);
    const shared = {...native, engine: selectedEngine, regionAvailable, windowAvailable};
    if (selectedEngine === 'opendesk-native') return shared;
    return {...shared, recording: {
      ...recording,
      supported: Boolean(supportsCommand && recording.supported),
      reason: supportsCommand ? recording.reason : '当前宿主无法启动 OpenScreen Helper',
    }};
  }
  const recorder = makeNativeRecorder({
    capabilities,
    displays: () => Screen.getDisplays(),
    checkPermission,
    selectRegion: opts => Screen.selectRegion(opts),
    selectWindow: (indicatorWindowId, signal) => openScreen.pickWindow(indicatorWindowId, signal),
    start: ({indicatorWindowId, ...opts}) => selectedEngine === 'openscreen'
      ? openScreen.start({...opts, indicatorWindowId})
      : Screen.startRecording(opts),
    visible,
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: id => clearTimeout(id),
    onAutoStop,
    now: () => Date.now(),
    stat: path => File.stat(path),
    acquire: () => {
      const root = outputRoot();
      File.ensureDir(root);
      const lock = File.open(File.join(root, '.capture.lock'), 'a');
      try { if (!lock.tryLock()) throw new Error('RECORDING_BUSY'); return lock; }
      catch (error) { lock.close(); throw error; }
    },
    newOutput: extension => File.join(outputRoot(), 'recording-' + Date.now() + '-' +
      String(Execution.id).replace(/[^A-Za-z0-9_-]/g, '_') + '-' + (++sequence) + extension),
  });
  function setEngine(value) {
    if (value !== 'openscreen' && value !== 'opendesk-native') throw new Error('UNKNOWN_RECORDING_ENGINE');
    if (recorder.status().busy) throw new Error('RECORDING_BUSY');
    selectedEngine = value;
  }
  setEngine(engine);
  return {...recorder, outputRoot, checkPermission, setEngine};
}

async function openLocalRecordingPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || !File.stat(path)) throw new Error('OUTPUT_NOT_FOUND');
  const c = Command.getCapabilities();
  if (!c.enabled || !c.supported) throw new Error('OPEN_FILE_COMMAND_UNAVAILABLE');
  const r = await Command.run('/usr/bin/open', [path], {timeout: 15000, emitOutput: false, maxOutputBytes: 65536});
  if (r.exitCode !== 0) throw new Error('OPEN_FILE_FAILED');
}

module.exports = {createNativeRecorder, openLocalRecordingPath, createRecordingProfileStore};
