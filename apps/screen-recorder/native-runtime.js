const {makeNativeRecorder, validateStart, recordingPath} = require('./native-core.js');
const {makeOpenScreenBackend} = require('./openscreen-runtime.js');


const PROFILE_DEFAULT = Object.freeze({version: 1, showCursor: true, autoStopSeconds: 0});
const PROFILE_OPTIONS = Object.freeze({audioMode: 'none', microphoneId: '', microphoneGain: 1, fps: 30,
  maxHeight: 1080, countdown: 0, filePrefix: 'recording', folder: '', format: 'mp4', globalShortcuts: false});
const PROFILE_LIMIT = 4096;

function validateRecordingProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![1, 2].includes(value.version) || typeof value.showCursor !== 'boolean' ||
      !Number.isInteger(value.autoStopSeconds) || value.autoStopSeconds < 0 || value.autoStopSeconds > 86400) {
    throw new Error('INVALID_RECORDING_PROFILE');
  }
  const base = {...PROFILE_DEFAULT, showCursor: value.showCursor, autoStopSeconds: value.autoStopSeconds};
  if (value.version === 1) {
    if (Object.keys(value).length !== 3) throw new Error('INVALID_RECORDING_PROFILE');
    return base;
  }
  const {audioMode, microphoneId, microphoneGain, fps, maxHeight, filePrefix, countdown, folder, format, globalShortcuts} = value;
  if (Object.keys(value).length !== 3 + Object.keys(PROFILE_OPTIONS).length ||
      ![0, 3, 5, 10].includes(countdown) || !['mp4', 'mov'].includes(format) || typeof globalShortcuts !== 'boolean' ||
      typeof folder !== 'string' || (folder && !recordingPath(folder)) || folder.includes('\0') || folder.length > 1024 ||
      [audioMode, microphoneId, microphoneGain, fps, maxHeight, filePrefix].includes(undefined)) {
    throw new Error('INVALID_RECORDING_PROFILE');
  }
  validateStart({confirmed: true, target: {type: 'display', displayId: 'profile', displayIndex: 1},
    audioMode, microphoneId, microphoneGain, fps, maxHeight, filePrefix});
  return {...base, version: 2, audioMode, microphoneId, microphoneGain, fps, maxHeight, filePrefix, countdown, folder, format, globalShortcuts};
}

function createRecorderJSONStore(fileName, {
  platform = System.getPlatformInfo().os, home = System.getEnv(platform === 'windows' ? 'USERPROFILE' : 'HOME', ''), fs = File,
} = {}, maxBytes = PROFILE_LIMIT) {
  const windows = platform === 'windows';
  const available = typeof home === 'string' && (windows ? /^[A-Za-z]:\\/.test(home) : platform === 'darwin' && home.startsWith('/')) &&
    typeof fs.readJSON === 'function' && typeof fs.writeJSON === 'function';
  const support = !available ? null : windows ? fs.join(home, 'AppData', 'Local') : fs.join(home, 'Library', 'Application Support');
  const folderName = 'com.opendesk.screen-recorder';
  const folder = available ? fs.join(support, folderName) : null;
  const path = available ? fs.join(folder, fileName) : null;
  function checkLocation() {
    // Never read an aliased profile or write through an aliased app directory.
    if (!fs.stat(folder)) return;
    const canonicalFolder = fs.join(fs.realPath(support), folderName);
    if (fs.realPath(folder) !== canonicalFolder ||
        (fs.stat(path) && fs.realPath(path) !== fs.join(canonicalFolder, fileName))) {
      throw new Error('RECORDING_PROFILE_ALIAS');
    }
  }
  return {
    available,
    async load(defaultValue) {
      if (!available) return defaultValue;
      checkLocation();
      return fs.readJSON(path, {defaultValue, maxBytes});
    },
    async save(value) {
      if (!available) throw new Error('RECORDING_PROFILE_UNAVAILABLE');
      checkLocation();
      await fs.writeJSON(path, value, {maxBytes});
    },
  };
}

function createRecordingProfileStore(options) {
  const store = createRecorderJSONStore('settings.json', options);
  const defaults = () => ({...PROFILE_DEFAULT});
  return {available: store.available, defaults,
    async load() { return validateRecordingProfile(await store.load(defaults())); },
    async save(value) { await store.save(validateRecordingProfile(value)); },
  };
}

function createRecordingScheduleStore(options) {
  const store = createRecorderJSONStore('schedule.json', options, 32 * 1024);
  return {available: store.available, load: () => store.load(null), save: store.save};
}

function createRecordingWatermarkStore(options) {
  return createRecorderJSONStore('watermark.json', options);
}

function windowsBackend() {
  const command = Command.getCapabilities();
  const executable = File.join(Execution.scriptDir, 'bin', 'windows', 'recorder.exe');
  return require('./windows-runtime.js').makeWindowsBackend({
    executable, enabled:command.enabled && command.supported && File.stat(executable)?.type === 'file',
    fs:File, run:(...args) => Command.run(...args), delay:ms => sleep(ms), displays:() => Screen.getDisplays(),
  });
}

function createNativeRecorder(visible, {engine = 'openscreen', onAutoStop} = {}) {
  if (typeof visible !== 'function') throw new Error('VISIBLE_INDICATOR_CALLBACK_REQUIRED');
  let selectedEngine = engine;
  let selectedFolder = '';
  let sequence = 0;
  const platform = System.getPlatformInfo().os;
  const windows = platform === 'windows' ? windowsBackend() : null;
  const openScreen = windows || makeOpenScreenBackend({
    directory: File.join(Execution.scriptDir, 'bin', 'macos'),
    stat: path => File.stat(path),
    stageWatermark: (path, bytes) => {
      // The Bridge owns the fresh private directory. Publish an exclusive 0600
      // inode first, then write bytes before starting any Helper process.
      File.writeNew(path, '');
      File.writeBytes(path, bytes);
    },
    removeWatermark: path => File.remove(path),
    run: (path, args, opts) => Command.run(path, args, opts),
    delay: ms => sleep(ms),
    now: () => Date.now(),
  });

  function defaultOutputRoot() {
    const home = System.getEnv(platform === 'windows' ? 'USERPROFILE' : 'HOME', '');
    if (windows) {
      if (!recordingPath(home)) throw new Error('RECORDING_OUTPUT_FOLDER_UNAVAILABLE');
      return File.join(File.realPath(home), 'Videos', 'OpenDesk Screen Recorder');
    }
    if (platform !== 'darwin' || typeof home !== 'string' || !home.startsWith('/')) {
      throw new Error('NATIVE_MACOS_OUTPUT_ROOT_UNAVAILABLE');
    }
    return File.join(File.realPath(home), 'Movies', 'OpenDesk Screen Recorder');
  }
  const outputRoot = () => selectedFolder || defaultOutputRoot();
  function setOutputFolder(path) {
    if (recorder.status().busy) throw new Error('RECORDING_BUSY');
    if (path && (!recordingPath(path) || File.stat(path)?.type !== 'directory' || File.realPath(path) !== path)) {
      throw new Error('RECORDING_OUTPUT_FOLDER_UNAVAILABLE');
    }
    selectedFolder = path;
  }
  async function checkPermission() {
    if (windows) {
      if (!windows.recordingCapabilities().supported) throw new Error('NATIVE_RECORDING_UNSUPPORTED');
      return;
    }
    if (selectedEngine === 'opendesk-native') {
      // A successful screenshot can omit other apps on Monterey. The MOV
      // recorder needs the native screen-capture grant of its Runtime host.
      const {stdout} = await Command.run(System.getExecutablePath(), ['permissions', 'status', '--json'],
        {timeout: 5000, emitOutput: false, maxOutputBytes: 65536});
      const {permissions} = JSON.parse(stdout);
      if (!permissions?.some(item => item.id === 'screen-capture' && item.status === 'granted')) {
        throw new Error('SCREEN_RECORDING_PERMISSION_REQUIRED');
      }
      return;
    }
    const report = await page.checkPermissions({capabilities: ['screenCapture']});
    if (report?.ok !== true) throw new Error('SCREEN_RECORDING_PERMISSION_REQUIRED');
  }
  function capabilities() {
    const native = Screen.getCaptureCapabilities();
    const recording = openScreen.recordingCapabilities();
    if (windows) return {...native, engine:'windows-mf', selector:{supported:recording.targets.region}, recording,
      regionAvailable:recording.targets.region, windowAvailable:recording.targets.window, openScreenAvailable:false, nativeAvailable:false};
    const command = Command.getCapabilities();
    const supportsCommand = platform === 'darwin' && command.enabled && command.supported;
    const openScreenAvailable = Boolean(supportsCommand && recording.supported);
    const nativeAvailable = native.recording?.supported === true && native.recording.targets?.display === true;
    const regionAvailable = native.selector?.supported === true && (selectedEngine === 'openscreen'
      ? openScreenAvailable && recording.targets.region === true
      : native.recording?.supported === true && native.recording.targets?.region === true);
    const windowAvailable = openScreenAvailable && recording.targets.window === true;
    const shared = {...native, engine: selectedEngine, regionAvailable, windowAvailable, openScreenAvailable, nativeAvailable};
    if (selectedEngine === 'opendesk-native') return shared;
    return {...shared, recording: {
      ...recording,
      supported: openScreenAvailable,
      reason: supportsCommand ? recording.reason : '当前宿主无法启动 OpenScreen Helper',
    }};
  }
  const recorder = makeNativeRecorder({
    capabilities,
    displays: () => Screen.getDisplays(),
    checkPermission,
    selectRegion: opts => windows ? windows.selectRegion(opts) : Screen.selectRegion(opts),
    selectWindow: (indicatorWindowId, signal) => openScreen.pickWindow(indicatorWindowId, signal),
    start: ({indicatorWindowId, displayGeometry, ...opts}) => selectedEngine === 'openscreen'
      ? openScreen.start({...opts, indicatorWindowId, displayGeometry})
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
      if (File.realPath(root) !== root) throw new Error('RECORDING_OUTPUT_FOLDER_UNAVAILABLE');
      const lockRoot = defaultOutputRoot();
      File.ensureDir(lockRoot);
      const locks = [];
      try {
        for (const directory of new Set([lockRoot, root])) {
          const lock = File.open(File.join(directory, '.capture.lock'), 'a');
          locks.push(lock);
          if (!lock.tryLock()) throw new Error('RECORDING_BUSY');
        }
        return {close() { try { locks.at(-1).close(); } finally { if (locks.length === 2) locks[0].close(); } }};
      } catch (error) {
        for (const lock of locks) lock.close();
        throw error;
      }
    },
    newOutput: (extension, prefix) => File.join(outputRoot(), prefix + '-' + Date.now() + '-' +
      String(Execution.id).replace(/[^A-Za-z0-9_-]/g, '_') + '-' + (++sequence) + extension),
  });
  function setEngine(value) {
    if ((windows && value !== 'openscreen') || (value !== 'openscreen' && value !== 'opendesk-native')) throw new Error('UNKNOWN_RECORDING_ENGINE');
    if (recorder.status().busy) throw new Error('RECORDING_BUSY');
    selectedEngine = value;
  }
  setEngine(engine);
  return {...recorder, outputRoot, checkPermission, setEngine, setOutputFolder, discover: openScreen.discover,
    recordingDuration: windows?.durationMs,
    windowsScreenshot: windows && {capture:windows.captureScreenshot, checkPermission,
      selectRegion:() => windows.selectRegion({screenshot:true})},
    microphones: openScreen.microphones, windows: openScreen.windows, cameraPiPStatus: openScreen.cameraPiPStatus,
    keyDisplayStatus: openScreen.keyDisplayStatus};
}

async function openLocalRecordingPath(path, {reveal = false} = {}) {
  const entry = recordingPath(path) && File.stat(path);
  if (!entry || (reveal && entry.type !== 'file')) throw new Error('OUTPUT_NOT_FOUND');
  const c = Command.getCapabilities();
  if (!c.enabled || !c.supported) throw new Error('OPEN_FILE_COMMAND_UNAVAILABLE');
  if (System.getPlatformInfo().os === 'windows') return windowsBackend().open(path, reveal);
  const r = await Command.run('/usr/bin/open', reveal ? ['-R', path] : [path],
    {timeout: 15000, emitOutput: false, maxOutputBytes: 65536});
  if (r.exitCode !== 0) throw new Error('OPEN_FILE_FAILED');
}

module.exports = {createNativeRecorder, openLocalRecordingPath, createRecordingProfileStore, createRecordingScheduleStore, createRecordingWatermarkStore, PROFILE_OPTIONS};
