import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import core from '../../apps/screen-recorder/native-core.js';
import backend from '../../apps/screen-recorder/openscreen-runtime.js';

const settings = {position: 'bottomLeft', size: 18, style: 'dark'};
const file = name => readFileSync(new URL('../../apps/screen-recorder/' + name, import.meta.url), 'utf8');
const html = file('native-key-display.html');
const entry = file('native-app.js');

test('trusted editor resource is pinned and shipped', () => {
  assert.ok(entry.includes(createHash('sha256').update(html).digest('hex')));
  assert.ok(file('.release/app-mode-runtime-files.txt').split(String.fromCharCode(10)).includes('native-key-display.html'));
});

function editor(status) {
  const nodes = new Map(), messages = [], keys = new Map();
  let receive;
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {style: {}, attrs: new Map(), listeners: new Map(),
      addEventListener(type, handler) { this.listeners.set(type, handler); },
      setAttribute(name, value) { this.attrs.set(name, value); }, focus() { this.focused = true; }});
    return nodes.get(id);
  };
  const examples = ['⌘ + S', 'Ctrl + Z'].map(example => Object.assign(node(example), {dataset: {example}}));
  runInNewContext(html.split('<script>')[1].split('</script>')[0], {
    document: {getElementById: node, querySelectorAll: () => examples, addEventListener: (name, handler) => keys.set(name, handler)},
    window: {OpenDeskApp: {postMessage: value => messages.push(structuredClone(value)), onMessage: handler => receive = handler}},
  });
  receive({type: 'initialize', settings: {...settings, enabled: false}, status});
  return {node, examples, keys, messages, receive};
}

test('preview is a draft, examples do not arm, Escape cancels, and apply is single-flight', () => {
  const {node, examples, keys, messages, receive} = editor('ready');
  assert.equal(node('enabled').focused, true);
  examples[1].onclick();
  assert.equal(node('sample').textContent, 'Ctrl + Z');
  assert.equal(node('enabled').checked, false);
  node('position').value = 'topRight';
  node('size').value = '26';
  node('style').value = 'light';
  node('style').listeners.get('input')();
  assert.equal(node('sample').style.right, '8px');
  assert.equal(node('sample').style.fontSize, '26px');
  assert.equal(node('sample').style.color, '#17202a');
  keys.get('keydown')({key: 'Escape', preventDefault() {}});
  assert.deepEqual(messages.splice(0), [{type: 'cancel'}]);
  node('enabled').checked = true;
  node('apply').onclick();
  node('apply').onclick();
  assert.deepEqual(messages, [{type: 'apply', settings: {enabled: true, position: 'topRight', size: 26, style: 'light'}}]);
  receive({type: 'error', status: 'secure-input'});
  assert.match(node('error').textContent, /安全输入/);
  assert.equal(node('apply').disabled, false);
});

for (const status of ['permission-required', 'secure-input', 'unsupported', 'unknown']) {
  test('permission state cannot arm: ' + status, () => {
    const {node, messages} = editor(status);
    assert.equal(node('enabled').disabled, true);
    assert.ok(node('status').textContent.length > 0);
    node('enabled').checked = true;
    node('apply').onclick();
    assert.deepEqual(messages, [{type: 'apply', settings: {...settings, enabled: false}}]);
  });
}

test('start schema accepts appearance only', () => {
  assert.deepEqual(core.validateKeyDisplay(settings), settings);
  for (const override of [{size: 31}, {size: 12.5}, {position: 'center'}, {style: 'video'}, {keys: []}, {enabled: true}]) {
    assert.throws(() => core.validateKeyDisplay({...settings, ...override}), /INVALID_KEY_DISPLAY/);
  }
});

test('manual start consumes one opt-in, canceled countdown clears it, schedule leaves it alone', async () => {
  const body = entry.slice(entry.indexOf('async function startCapture('), entry.indexOf('const sameTarget'));
  const target = {type: 'display', displayId: '1'}, requests = [];
  const context = {target, keyDisplay: {...settings, enabled: true}, waitCountdown: async () => false,
    closed: false, quitting: false, startingCapture: false, selected: target, consoleEditing: false,
    consoleEditGeneration: 0, nextAutoStopSeconds: 0, captureAutoStopSeconds: 0, profile: {countdown: 3},
    render: async () => {}, scheduledTargetReady: async () => true, sameTarget: () => true,
    spotlightEditor: null, keyDisplayEditor: null, spotlight: {enabled: false}, watermark: null,
    libraryWindow: null, teleprompter: null, presentation: true, capabilities: {engine: 'openscreen'},
    PROFILE_OPTIONS: false, cameraSettings: {enabled: false}, drawingTarget: null,
    recorder: {capabilities: () => ({}), start: async opts => { requests.push(structuredClone(opts)); }}};
  const start = runInNewContext(body + 'startCapture', context);
  assert.equal(await start(target), false);
  assert.equal(context.keyDisplay.enabled, false);
  assert.equal(requests.length, 0);
  context.keyDisplay.enabled = true;
  assert.equal(await start(target, {target, durationMs: 60_000}, 0, () => true), true);
  assert.equal(context.keyDisplay.enabled, true);
  assert.equal(requests[0].keyDisplay, undefined);
  context.profile.countdown = 0;
  assert.equal(await start(target), true);
  assert.equal(context.keyDisplay.enabled, false);
  assert.deepEqual(requests[1].keyDisplay, settings);
  assert.equal(await start(target), true);
  assert.equal(requests[2].keyDisplay, undefined);
});

function transport({version = 1, status = 'ready', capture} = {}) {
  return backend.makeOpenScreenBackend({directory: '/macos', stat: () => ({type: 'file'}), now: () => 0,
    delay: async () => {}, run: async (_program, [action, ...args], options) => {
      switch (action) {
        case 'audio-features': return {stdout: JSON.stringify({keyDisplayVersion: version, spotlightVersion: 1, drawingVersion: 1})};
        case 'region-capability': return {stdout: '{"guardedRegionVersion":1}'};
        case 'key-display-status': return {stdout: JSON.stringify({status})};
        case 'create-session': return {stdout: '{"directory":"/tmp/opendesk-openscreen-test"}'};
        case 'preflight-publish': case 'cleanup': return {};
        case 'record': capture(JSON.parse(options.input || args[2]), args[2]); throw new Error('controlled test stop');
        case 'status': return {stdout: '{"phase":"failed"}'};
        default: assert.fail('Unexpected bridge action ' + action);
      }
    }});
}

test('older bridges and window source fail before invoking record', async () => {
  const older = transport({version: 0});
  const current = transport({status: 'unrecognized'});
  await Promise.all([older.discover(), current.discover()]);
  assert.equal(await older.keyDisplayStatus(), 'unsupported');
  assert.equal(await current.keyDisplayStatus(), 'unknown');
  await assert.rejects(older.start({target: {type: 'display', displayId: '1'}, keyDisplay: settings}), /KEY_DISPLAY_SOURCE_UNSUPPORTED/);
  await assert.rejects(current.start({target: {type: 'window', windowId: 2, windowOwnerPid: 3}, keyDisplay: settings}), /KEY_DISPLAY_SOURCE_UNSUPPORTED/);
});

for (const type of ['display', 'region']) {
  test('appearance, drawing stdin, Spotlight and transport exclusions coexist: ' + type, async () => {
    let request, requestArgument;
    const recorder = transport({capture: (value, argument) => { request = value; requestArgument = argument; }});
    await recorder.discover();
    assert.equal(recorder.recordingCapabilities().keyDisplay, true);
    assert.equal(await recorder.keyDisplayStatus(), 'ready');
    const spotlight = {mode: 'fixed', radius: 23, opacity: 65, x: 0, y: 0};
    const drawingMarks = [{kind: 'pen', color: '#ff626b', width: 4, points: [[1000, 2000], [2100, 3000]]}];
    const displayGeometry = {x: -800, y: 0, width: 800, height: 600, pixelWidth: 1600, pixelHeight: 1200, scale: 2};
    const target = {type, displayId: '7', ...(type === 'region' ? {x: -700, y: 20, width: 500, height: 400} : {})};
    await assert.rejects(recorder.start({target, output: '/movies/video.mp4', fps: 30, indicatorWindowId: 101,
      keyDisplay: settings, spotlight, drawingMarks, displayGeometry}));
    assert.ok(request, 'mock actually reached record');
    assert.deepEqual(request.keyDisplay, settings);
    assert.deepEqual(request.spotlight, spotlight);
    assert.deepEqual(request.drawingMarks, drawingMarks);
    assert.equal(requestArgument, '-');
    assert.deepEqual(request.excludedWindowIds, [101]);
    assert.equal(request.source.type, type);
  });
}
