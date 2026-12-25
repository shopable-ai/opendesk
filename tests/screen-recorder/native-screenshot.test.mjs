import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path/posix';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {crc32, deflateSync} from 'node:zlib';
import screenshot from '../../apps/screen-recorder/native-screenshot.js';

const root = '/Users/fixture/Movies/OpenDesk Screen Recorder';
const activeWindow = {type: 'activeWindow'};
const displayTarget = {type: 'display', displayId: '202', displayIndex: 2};
const region = {...displayTarget, type: 'region', x: -95, y: -70, width: 35, height: 25};

function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

function png(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))),
    pngChunk('IEND'),
  ]);
}

function fixture({platform = 'darwin', permission = true, selector = true, select, capture, captureWindow,
  file, windowsCapture, directory = root, partialScreen = false} = {}) {
  const calls = [];
  const files = new Map();
  const displays = [
    {id: '101', index: 1, x: 0, y: 0, width: 128, height: 96, pixelWidth: 128, pixelHeight: 96},
    {id: '202', index: 2, x: -120, y: -90, width: 120, height: 90, pixelWidth: 240, pixelHeight: 180},
  ];
  const screen = {
    getCaptureCapabilities: () => ({selector: {supported: selector}, recording: {supported: false}}),
    selectRegion(options) {
      calls.push(['selectRegion', options]);
      return select ? select() : {...region, type: undefined, scaleFactor: 2, pixelWidth: 70, pixelHeight: 50};
    },
  };
  if (!partialScreen) screen.getDisplays = () => displays;
  const pageApi = {
    async checkPermissions(options) {
      calls.push(['permission', options]);
      return {ok: permission};
    },
    async screenshot(options) {
      calls.push(['screenshot', options]);
      const {width, height} = options.clip ?? (options.displayIndex === 2 ? {width: 240, height: 180} : {width: 12, height: 8});
      const bytes = png(width, height);
      const result = {path: options.path, mimeType: 'image/png', width, height, sizeBytes: bytes.length,
        source: options.clip ? 'clip' : options.target, backend: 'darwin-screencapture'};
      files.set(options.path, bytes);
      return capture ? capture({options, result, bytes, files, displays}) : result;
    },
  };
  const fs = {
    join: (...segments) => path.join(...segments),
    ensureDir(directoryPath) { calls.push(['ensureDir', directoryPath]); },
    writeNew(output, contents) {
      calls.push(['writeNew', output]);
      if (files.has(output)) throw new Error('EXISTS');
      files.set(output, Buffer.from(contents));
    },
    realPath: name => name,
    stat(name) { return files.has(name) ? {type: 'file', size: files.get(name).length} : null; },
    readBytes(name) { return Uint8Array.from(files.get(name)).buffer; },
    remove(name) { calls.push(['remove', name]); files.delete(name); },
  };
  Object.assign(fs, file?.({fs: {...fs}, files}));
  const service = screenshot.createNativeScreenshot({
    platform, screen, pageApi, fs, outputRoot: () => directory, executionId: () => 'execution/123', now: () => 1000,
    windowsScreenshot: windowsCapture && {
      checkPermission: async () => calls.push(['permission']),
      capture: (target,output) => windowsCapture({target,output,files,calls}),
    },
    captureWindow: captureWindow && ((target, output) => captureWindow({target, output, files, calls})),
  });
  return {service, files, calls, displays};
}

test('loads through App Mode CommonJS evaluation with the documented Runtime globals', () => {
  const source = readFileSync(new URL('../../apps/screen-recorder/native-screenshot.js', import.meta.url), 'utf8');
  const capture = runInNewContext(
    '(function () { const module = {exports: {}}; eval(source); return module.exports; })()',
    {source, System: {getPlatformInfo: () => ({os: 'darwin'})}, Screen: {}, File: {}, page: {}},
  );
  const service = capture.createNativeScreenshot({outputRoot: () => root});
  assert.equal(service.capabilities().supported, false);
  assert.equal(typeof service.selectRegion, 'function');
  assert.equal(typeof service.capture, 'function');
});

test('takes an explicit display screenshot through the native API and verifies the saved PNG', async () => {
  const {service, files, calls} = fixture();
  const result = await service.capture({target: displayTarget});
  assert.equal(path.dirname(result.output), root);
  assert.match(path.basename(result.output), /^screenshot-1000-execution_123-\d+\.png$/);
  assert.deepEqual(calls, [
    ['permission', {capabilities: ['screenCapture']}],
    ['ensureDir', root],
    ['writeNew', result.output],
    ['screenshot', {target: 'screen', displayIndex: 2, path: result.output, type: 'png', returnType: 'object'}],
  ]);
  assert.deepEqual(result, {output: result.output, mimeType: 'image/png', width: 240, height: 180,
    sizeBytes: files.get(result.output).length, source: 'screen', backend: 'darwin-screencapture'});
  assert.equal(files.size, 1);
});

test('selects a logical region and captures it in Retina pixels on a negative-coordinate display', async () => {
  const {service, calls} = fixture();
  const target = await service.selectRegion();
  assert.deepEqual(target, region);
  assert.deepEqual(calls, [['permission', {capabilities: ['screenCapture']}],
    ['selectRegion', {dimOutside: true, movable: true, resizable: true}]]);
  const result = await service.capture({target});
  assert.deepEqual(calls.at(-1), ['screenshot', {target: 'screen', displayIndex: 2, path: result.output,
    type: 'png', returnType: 'object', clip: {x: 50, y: 40, width: 70, height: 50}}]);
  assert.equal(result.source, 'clip');
  assert.equal(result.width, 70);
  assert.equal(result.height, 50);
});

test('uses active-window capture without display APIs and explicitly rejects a fixed window', async () => {
  const {service, calls} = fixture({partialScreen: true});
  assert.deepEqual(service.capabilities(), {supported: true,
    targets: {display: false, region: false, activeWindow: true, window: false}, regionSelection: false});
  await assert.rejects(service.capture({target: {type: 'window', windowId: 50, windowOwnerPid: 80}}),
    {code: 'SCREENSHOT_WINDOW_TARGET_UNSUPPORTED'});
  assert.deepEqual(calls, []);
  const result = await service.capture({target: activeWindow});
  assert.deepEqual(calls.at(-1), ['screenshot', {target: 'activeWindow', path: result.output, type: 'png', returnType: 'object'}]);
  assert.equal(result.source, 'activeWindow');
});

test('uses the injected exact-window backend and verifies its saved PNG', async () => {
  const target = {type: 'window', windowId: 50, windowOwnerPid: 80};
  const {service, calls, files} = fixture({partialScreen: true, captureWindow({target, output, files, calls}) {
    assert.equal(files.get(output).length, 0);
    calls.push(['captureWindow', target, output]);
    files.set(output, png(20, 10));
  }});
  assert.equal(service.capabilities().targets.window, true);
  const result = await service.capture({target});
  assert.deepEqual(calls.at(-1), ['captureWindow', target, result.output]);
  assert.deepEqual(result, {output: result.output, mimeType: 'image/png', width: 20, height: 10,
    sizeBytes: files.get(result.output).length, source: 'window', backend: 'macos-screencapture'});
});

test('cleans up when an exact-window backend leaves the reserved PNG empty', async () => {
  const {service, files} = fixture({captureWindow() {}});
  await assert.rejects(service.capture({target: {type: 'window', windowId: 50, windowOwnerPid: 80}}),
    {code: 'INVALID_SCREENSHOT_FILE'});
  assert.equal(files.size, 0);
});

test('unsupported platform and denied permissions stop before selection or disk writes', async () => {
  const unsupported = fixture({platform: 'win32'});
  assert.deepEqual(unsupported.service.capabilities(), {supported: false,
    targets: {display: false, region: false, activeWindow: false, window: false}, regionSelection: false});
  await assert.rejects(unsupported.service.selectRegion(), {code: 'SCREENSHOT_REGION_SELECTION_UNSUPPORTED'});
  await assert.rejects(unsupported.service.capture({target: activeWindow}), {code: 'NATIVE_SCREENSHOT_UNSUPPORTED'});
  assert.deepEqual(unsupported.calls, []);

  const denied = fixture({permission: false});
  await assert.rejects(denied.service.capture({target: activeWindow}), {code: 'SCREEN_RECORDING_PERMISSION_REQUIRED'});
  await assert.rejects(denied.service.selectRegion(), {code: 'SCREEN_RECORDING_PERMISSION_REQUIRED'});
  assert.deepEqual(denied.calls.map(([kind]) => kind), ['permission', 'permission']);
});

test('a preselected region can be captured with the selector unavailable', async () => {
  const {service, calls} = fixture({selector: false});
  assert.deepEqual(service.capabilities(), {supported: true,
    targets: {display: true, region: true, activeWindow: true, window: false}, regionSelection: false});
  await assert.rejects(service.selectRegion(), {code: 'SCREENSHOT_REGION_SELECTION_UNSUPPORTED'});
  assert.deepEqual(calls, []);
  assert.equal((await service.capture({target: region})).source, 'clip');
});

test('rejects missing, synthetic and stale display identities and out-of-display regions before saving', async () => {
  const {service, calls, displays} = fixture();
  await assert.rejects(service.capture(), {code: 'INVALID_SCREENSHOT_INPUT'});
  await assert.rejects(service.capture({target: {type: 'display', displayIndex: 0}}), {code: 'DISPLAY_IDENTITY_REQUIRED'});
  await assert.rejects(service.capture({target: {...region, width: 1.5}}), {code: 'INVALID_SCREENSHOT_REGION'});
  assert.deepEqual(calls, []);

  await assert.rejects(service.capture({target: {...displayTarget, displayIndex: 1}}), {code: 'TARGET_UNAVAILABLE'});
  displays[0] = {...displays[0], id: 'primary', hardwareId: 'unknown:primary'};
  await assert.rejects(service.capture({target: {type: 'display', displayId: 'primary', displayIndex: 1}}),
    {code: 'TARGET_UNAVAILABLE'});
  await assert.rejects(service.capture({target: {...region, width: 100}}), {code: 'REGION_OUTSIDE_DISPLAY'});
  assert.deepEqual(calls.map(([kind]) => kind), ['permission', 'permission', 'permission']);
});

test('discards capture if display identity or geometry changes while the native API is running', async () => {
  for (const changes of [{id: '503'}, {index: 3}, {x: -130}, {pixelWidth: 180}]) {
    const {service, calls, files} = fixture({capture({result, displays}) {
      Object.assign(displays[1], changes);
      return result;
    }});
    await assert.rejects(service.capture({target: displayTarget}), {code: 'TARGET_UNAVAILABLE'});
    assert.equal(calls.at(-1)[0], 'remove');
    assert.equal(files.size, 0);
  }
});

test('preserves selector cancellation and releases the busy state', async () => {
  const canceled = Object.assign(new Error('Selection canceled'), {code: 'CANCELED'});
  const {service, calls} = fixture({select() { throw canceled; }});
  await assert.rejects(service.selectRegion(), error => error === canceled);
  assert.deepEqual(calls.map(([kind]) => kind), ['permission', 'selectRegion']);
  assert.ok((await service.capture({target: activeWindow})).output);
});

test('serializes capture and selection and allocates a fresh path for repeated captures', async () => {
  let resolve;
  const blocked = new Promise(done => { resolve = done; });
  const {service, files} = fixture({async capture({result}) { await blocked; return result; }});
  const pending = service.capture({target: activeWindow});
  await assert.rejects(service.capture({target: activeWindow}), {code: 'SCREENSHOT_BUSY'});
  await assert.rejects(service.selectRegion(), {code: 'SCREENSHOT_BUSY'});
  resolve();
  const first = await pending;
  const second = await service.capture({target: activeWindow});
  assert.notEqual(first.output, second.output);
  assert.deepEqual([...files.keys()], [first.output, second.output]);
});

test('rejects invalid capture receipts and cleans up only the reserved output', async () => {
  for (const changes of [{path: '/elsewhere.png'}, {mimeType: 'image/jpeg'}, {width: 1}, {source: 'screen'},
    {backend: ''}, {sizeBytes: 0}]) {
    const target = changes.width || changes.source ? region : activeWindow;
    const {service, files} = fixture({capture({result}) { return {...result, ...changes}; }});
    files.set('/elsewhere.png', png(1, 1));
    await assert.rejects(service.capture({target}), {code: 'INVALID_SCREENSHOT_RESULT'});
    assert.deepEqual([...files.keys()], ['/elsewhere.png']);
  }
});

test('rejects missing files, wrong byte counts, corrupt PNG boundaries and file size mismatches', async () => {
  const substitute = [
    () => null,
    bytes => bytes.subarray(1),
    bytes => Buffer.concat([Buffer.from([0]), bytes.subarray(1)]),
    bytes => Buffer.concat([bytes.subarray(0, -1), Buffer.from([0])]),
    bytes => {
      const next = Buffer.from(bytes);
      next.writeUInt32BE(25, 16);
      return next;
    },
  ];
  for (const replace of substitute) {
    const {service, files} = fixture({capture({options, result, bytes, files}) {
      const replacement = replace(bytes);
      if (replacement) files.set(options.path, replacement);
      else files.delete(options.path);
      return result;
    }});
    await assert.rejects(service.capture({target: activeWindow}), {code: 'INVALID_SCREENSHOT_FILE'});
    assert.equal(files.size, 0);
  }
});

test('honors exclusive reservation and rejects invalid output roots', async () => {
  const original = png(1, 1);
  const collided = fixture({file({fs, files}) {
    return {writeNew(output, contents) { files.set(output, original); fs.writeNew(output, contents); }};
  }});
  await assert.rejects(collided.service.capture({target: activeWindow}), /EXISTS/);
  assert.deepEqual([...collided.files.values()], [original]);
  assert.deepEqual(collided.calls.map(([kind]) => kind), ['permission', 'ensureDir', 'writeNew']);

  const invalid = fixture({directory: 'relative/output'});
  await assert.rejects(invalid.service.capture({target: activeWindow}), {code: 'SCREENSHOT_OUTPUT_ROOT_UNAVAILABLE'});
  assert.deepEqual(invalid.calls.map(([kind]) => kind), ['permission']);
});

test('propagates native failure and reports cleanup failure with both underlying errors', async () => {
  const nativeError = new Error('native backend failed after writing');
  const cleanupError = new Error('filesystem refused removal');
  const capture = () => { throw nativeError; };
  const recoverable = fixture({capture});
  await assert.rejects(recoverable.service.capture({target: activeWindow}), error => error === nativeError);
  assert.equal(recoverable.files.size, 0);

  const dirty = fixture({capture, file: () => ({remove() { throw cleanupError; }})});
  await assert.rejects(dirty.service.capture({target: activeWindow}), error =>
    error.code === 'SCREENSHOT_CLEANUP_FAILED' && error.cause === nativeError &&
    error.cleanupError === cleanupError && dirty.files.has(error.output));
});

test('Windows WIC captures a verified PNG and removes only files it published', async () => {
  const target = {type:'window',windowId:50,windowOwnerPid:80};
  for (const outcome of ['ok','damaged','occupied']) {
    const {service,files,calls} = fixture({platform:'windows', directory:'D:\\Clips',
      windowsCapture({target:actual,output,files}) {
        assert.deepEqual(actual,target);
        assert.equal(files.has(output),false);
        if (outcome === 'occupied') {
          files.set(output,'keep'); throw new Error('OUTPUT_EXISTS');
        }
        const bytes = png(20,10);
        if (outcome === 'damaged') bytes[0] = 0;
        files.set(output,bytes);
        return {path:output,mimeType:'image/png',width:20,height:10,sizeBytes:bytes.length,backend:'windows-wic',source:'window'};
      }});
    assert.equal(service.capabilities().targets.activeWindow,false);
    if (outcome === 'occupied') {
      await assert.rejects(service.capture({target}),/OUTPUT_EXISTS/);
      assert.deepEqual([...files.values()],['keep']);
    } else if (outcome === 'damaged') {
      await assert.rejects(service.capture({target}),/INVALID_SCREENSHOT_FILE/);
      assert.equal(files.size,0);
    } else {
      const result = await service.capture({target});
      assert.equal(result.backend,'windows-wic'); assert.deepEqual(files.get(result.output),png(20,10));
    }
    assert.ok(!calls.some(([name]) => name === 'writeNew'));
  }
});
