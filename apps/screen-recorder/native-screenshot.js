'use strict';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_END = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
const BOUNDS = ['x', 'y', 'width', 'height'];
const DISPLAY_FIELDS = ['type', 'displayId', 'displayIndex'];
const DISPLAY_GEOMETRY = [...BOUNDS, 'pixelWidth', 'pixelHeight'];
let sequence = 0;

function failure(code, cause) {
  return Object.assign(new Error(code), {code, cause});
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function normalizeTarget(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) throw failure('INVALID_SCREENSHOT_TARGET');
  const {type, displayId, displayIndex} = target;
  if (type === 'window') {
    const {windowId, windowOwnerPid} = target;
    if (Object.keys(target).length !== 3 || !positiveInteger(windowId) || windowId > 0xffffffff ||
        !positiveInteger(windowOwnerPid) || windowOwnerPid > 0x7fffffff) throw failure('INVALID_SCREENSHOT_TARGET');
    return {type, windowId, windowOwnerPid};
  }
  const fields = type === 'activeWindow' ? ['type'] : type === 'display' ? DISPLAY_FIELDS : [...DISPLAY_FIELDS, ...BOUNDS];
  if (!['activeWindow', 'display', 'region'].includes(type) || Object.keys(target).some(key => !fields.includes(key))) {
    throw failure('INVALID_SCREENSHOT_TARGET');
  }
  if (type === 'activeWindow') return {type};
  if (!positiveInteger(displayIndex) || typeof displayId !== 'string' || !displayId.trim()) {
    throw failure('DISPLAY_IDENTITY_REQUIRED');
  }
  if (type === 'display') return {type, displayId, displayIndex};
  const {x, y, width, height} = target;
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !positiveInteger(width) || !positiveInteger(height)) {
    throw failure('INVALID_SCREENSHOT_REGION');
  }
  return {type, displayId, displayIndex, x, y, width, height};
}

function resolveDisplay(screen, {displayId, displayIndex}) {
  const display = screen.getDisplays().find(item => item.id === displayId && item.index === displayIndex);
  if (!display || display.id === 'primary' || display.hardwareId === 'unknown:primary' ||
      !Number.isSafeInteger(display.x) || !Number.isSafeInteger(display.y) ||
      !['width', 'height', 'pixelWidth', 'pixelHeight'].every(key => positiveInteger(display[key]))) {
    throw failure('TARGET_UNAVAILABLE');
  }
  return {...display};
}

function regionClip(region, display) {
  const x = region.x - display.x;
  const y = region.y - display.y;
  if (x < 0 || y < 0 || region.width > display.width - x || region.height > display.height - y) {
    throw failure('REGION_OUTSIDE_DISPLAY');
  }

  // macOS indexed clips crop a full display PNG in display-local pixels.
  const scaleX = display.pixelWidth / display.width;
  const scaleY = display.pixelHeight / display.height;
  const left = Math.round(x * scaleX);
  const top = Math.round(y * scaleY);
  const width = Math.round((x + region.width) * scaleX) - left;
  const height = Math.round((y + region.height) * scaleY) - top;
  if (!positiveInteger(width) || !positiveInteger(height)) throw failure('INVALID_SCREENSHOT_REGION');
  return {x: left, y: top, width, height};
}

function verifyPNG(fs, output, result, source, dimensions) {
  if (result?.path !== output || result.mimeType !== 'image/png' || result.source !== source ||
      typeof result.backend !== 'string' || !result.backend.trim() ||
      !positiveInteger(result.width) || !positiveInteger(result.height) || !positiveInteger(result.sizeBytes) ||
      (dimensions && (result.width !== dimensions.width || result.height !== dimensions.height))) {
    throw failure('INVALID_SCREENSHOT_RESULT');
  }
  const file = fs.stat(output);
  if (file?.type !== 'file' || file.size !== result.sizeBytes || fs.realPath(output) !== output) {
    throw failure('INVALID_SCREENSHOT_FILE');
  }
  const bytes = new Uint8Array(fs.readBytes(output));
  const header = new DataView(bytes.buffer);
  if (bytes.length !== file.size || bytes.length < 57 ||
      !PNG_SIGNATURE.every((value, i) => bytes[i] === value) ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 || // IHDR
      header.getUint32(16) !== result.width || header.getUint32(20) !== result.height ||
      !PNG_END.every((value, i) => bytes[bytes.length - PNG_END.length + i] === value)) {
    throw failure('INVALID_SCREENSHOT_FILE');
  }
  const {mimeType, width, height, sizeBytes, backend} = result;
  return {output, mimeType, width, height, sizeBytes, source, backend};
}

// App Mode supplies the output directory. Selection returns a global logical region
// that can be passed directly to capture; activeWindow resolves at capture time.
function createNativeScreenshot({
  outputRoot,
  platform = System.getPlatformInfo().os,
  screen = Screen,
  pageApi = page,
  fs = File,
  executionId = () => Execution.id,
  now = Date.now,
  captureWindow, windowsScreenshot,
} = {}) {
  let busy = false;
  const macOS = platform === 'darwin';
  const windows = platform === 'windows' && typeof windowsScreenshot?.capture === 'function' &&
    typeof windowsScreenshot?.checkPermission === 'function';
  const canCheckPermission = macOS && typeof pageApi?.checkPermissions === 'function';
  const canReadDisplays = typeof screen?.getDisplays === 'function';
  const canCapture = (windows || (canCheckPermission && typeof pageApi.screenshot === 'function')) &&
    typeof outputRoot === 'function' && ['ensureDir', 'join', 'writeNew', 'stat', 'realPath', 'readBytes', 'remove']
      .every(method => typeof fs?.[method] === 'function');
  const canSelectRegion = () => windows ? canReadDisplays && typeof windowsScreenshot.selectRegion === 'function' : canCheckPermission && canReadDisplays && typeof screen.selectRegion === 'function' &&
    screen.getCaptureCapabilities?.()?.selector?.supported === true;

  function capabilities() {
    return {
      supported: canCapture,
      targets: {display: canCapture && canReadDisplays, region: canCapture && canReadDisplays, activeWindow: canCapture && !windows,
        window: canCapture && (windows || typeof captureWindow === 'function')},
      regionSelection: canSelectRegion(),
    };
  }

  async function checkPermission() {
    if (windows) return windowsScreenshot.checkPermission();
    const report = await pageApi.checkPermissions({capabilities: ['screenCapture']});
    if (report?.ok !== true) throw failure('SCREEN_RECORDING_PERMISSION_REQUIRED');
  }

  async function selectRegion() {
    if (busy) throw failure('SCREENSHOT_BUSY');
    if (!canSelectRegion()) throw failure('SCREENSHOT_REGION_SELECTION_UNSUPPORTED');
    busy = true;
    try {
      await checkPermission();
      const selection = windows ? await windowsScreenshot.selectRegion() : await screen.selectRegion({dimOutside: true, movable: true, resizable: true});
      const {displayId, displayIndex, x, y, width, height} = selection || {};
      const target = normalizeTarget({type: 'region', displayId, displayIndex, x, y, width, height});
      regionClip(target, resolveDisplay(screen, target));
      return target;
    } finally {
      busy = false;
    }
  }

  async function capture(input) {
    if (busy) throw failure('SCREENSHOT_BUSY');
    if (!canCapture) throw failure('NATIVE_SCREENSHOT_UNSUPPORTED');
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'target')) {
      throw failure('INVALID_SCREENSHOT_INPUT');
    }
    const target = normalizeTarget(input.target);
    const activeWindow = target.type === 'activeWindow';
    const specificWindow = target.type === 'window';
    if (windows && activeWindow) throw failure('INVALID_SCREENSHOT_TARGET');
    if (!windows && specificWindow && typeof captureWindow !== 'function') throw failure('SCREENSHOT_WINDOW_TARGET_UNSUPPORTED');
    if (!activeWindow && !specificWindow && !canReadDisplays) throw failure('NATIVE_SCREENSHOT_UNSUPPORTED');
    busy = true;
    let ownedOutput;
    let root;
    try {
      await checkPermission();
      const display = activeWindow || specificWindow ? null : resolveDisplay(screen, target);
      const clip = target.type === 'region' ? regionClip(target, display) : null;
      const source = clip ? 'clip' : specificWindow ? 'window' : activeWindow ? 'activeWindow' : 'screen';
      const dimensions = clip || (display && {width: display.pixelWidth, height: display.pixelHeight});

      const directory = outputRoot();
      if (typeof directory !== 'string' || (windows ? !/^[A-Za-z]:\\/.test(directory) : !directory.startsWith('/')) || directory.includes('\0')) {
        throw failure('SCREENSHOT_OUTPUT_ROOT_UNAVAILABLE');
      }
      root = fs.join(directory);
      const id = executionId();
      if (typeof id !== 'string' || !id.trim()) throw failure('SCREENSHOT_EXECUTION_ID_UNAVAILABLE');
      fs.ensureDir(root);
      const output = fs.join(root, 'screenshot-' + now() + '-' + id.replace(/[^A-Za-z0-9_-]/g, '_') + '-' + (++sequence) + '.png');
      if (windows) {
        // The helper publishes with no replacement. Never delete a file if
        // publication was refused because another process owns the path.
        if (fs.stat(output)) throw failure('INVALID_OR_EXISTING_OUTPUT');
        const result = await windowsScreenshot.capture(target, output);
        if (result?.path !== output) throw failure('INVALID_SCREENSHOT_RESULT');
        ownedOutput = output;
        if (display) {
          const current = resolveDisplay(screen, target);
          if (DISPLAY_GEOMETRY.some(key => current[key] !== display[key])) throw failure('TARGET_UNAVAILABLE');
        }
        return verifyPNG(fs, output, result, source, dimensions);
      }
      // Reserve the path exclusively before handing it to the screenshot API, which overwrites its destination.
      fs.writeNew(output, '');
      ownedOutput = output;
      const options = {target: activeWindow ? 'activeWindow' : 'screen', path: output, type: 'png', returnType: 'object'};
      if (display) options.displayIndex = target.displayIndex;
      if (clip) options.clip = clip;
      let result;
      if (specificWindow) {
        await captureWindow(target, output);
        const bytes = new Uint8Array(fs.readBytes(output));
        if (bytes.length < 24) throw failure('INVALID_SCREENSHOT_FILE');
        const header = new DataView(bytes.buffer);
        result = {path: output, mimeType: 'image/png', source, backend: 'macos-screencapture', sizeBytes: bytes.length,
          width: header.getUint32(16), height: header.getUint32(20)};
      } else result = await pageApi.screenshot(options);
      if (display) {
        const current = resolveDisplay(screen, target);
        if (DISPLAY_GEOMETRY.some(key => current[key] !== display[key])) throw failure('TARGET_UNAVAILABLE');
      }
      return verifyPNG(fs, output, result, source, dimensions);
    } catch (error) {
      if (ownedOutput) {
        try {
          if (fs.realPath(root) !== root) throw failure('SCREENSHOT_OUTPUT_ROOT_CHANGED');
          if (fs.stat(ownedOutput)) fs.remove(ownedOutput);
        } catch (cleanupError) {
          throw Object.assign(failure('SCREENSHOT_CLEANUP_FAILED', error), {cleanupError, output: ownedOutput});
        }
      }
      throw error;
    } finally {
      busy = false;
    }
  }

  return {capabilities, selectRegion, capture};
}

module.exports = {createNativeScreenshot};
