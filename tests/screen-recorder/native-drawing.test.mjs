import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import drawingModule from '../../apps/screen-recorder/native-drawing.js';
import openScreenModule from '../../apps/screen-recorder/openscreen-runtime.js';

const {openNativeDrawing, validateDrawing} = drawingModule;
const {makeOpenScreenBackend} = openScreenModule;
const html = readFileSync(new URL('../../apps/screen-recorder/native-drawing.html', import.meta.url), 'utf8');
const pen = {kind: 'pen', color: '#ff626b', width: 4, points: [[1000, 3000], [10000, 9000]]};
const textMark = {kind: 'text', color: '#ffffff', width: 2, points: [[2000, 4000]], text: '屏幕重点'};
const fixture = {enabled: true, marks: [pen, textMark]};

test('mark validation copies input and bounds points, counts, shape arity and text', () => {
  const value = validateDrawing(fixture);
  assert.deepEqual(value, fixture);
  assert.notEqual(value.marks[0].points[0], pen.points[0]);
  for (const mark of [{...pen, kind: 'ellipse'}, {...pen, points: [[-1, 0]]}, {...pen, points: [[0, 1.5]]},
    {...pen, kind: 'arrow', points: [[1, 2], [1, 2]]}, {...pen, kind: 'rectangle', points: [[0, 3]]},
    {...pen, points: Array(49).fill([1, 2])}, {...textMark, text: '\u0000'}, {...textMark, text: '界'.repeat(41)}]) {
    assert.throws(() => validateDrawing({enabled: true, marks: [mark]}), /INVALID_DRAWING/);
  }
  assert.throws(() => validateDrawing({enabled: false, marks: Array(25).fill(pen)}), /INVALID_DRAWING/);
  const max = validateDrawing({enabled: true, marks: Array(24).fill({...pen, points: Array(48).fill([10000, 10000])})});
  const values = item => 1 + (item && typeof item === 'object' ? Object.values(item).reduce((n, v) => n + values(v), 0) : 0);
  const message = {type: 'initialize', drawing: max, reason: '', aspect: 1.6};
  assert.ok(values(message) < 4096);
  assert.ok(Buffer.byteLength(JSON.stringify(message)) < 65536);
});

async function host(options = {}) {
  const handlers = {}, sent = [], applied = [];
  let closeCount = 0;
  const window = {on: (event, callback) => {handlers[event] = callback;}, postMessage: value => sent.push(value),
    show: async () => {}, close: async () => {closeCount++; handlers.close();}};
  const uiApi = {createTrustedWindow: async spec => {
    assert.equal(spec.content.file, 'native-drawing.html');
    assert.equal(spec.content.sha256, createHash('sha256').update(html).digest('hex'));
    return window;
  }};
  await openNativeDrawing({uiApi, committed: fixture, apply: value => applied.push(value), ...options});
  return {applied, sent, closed: () => closeCount, send: value => handlers.message({value}), nativeClose: () => handlers.close()};
}

test('trusted panel rejects invalid data, applies once after close and discards Cancel / native close', async () => {
  const panel = await host();
  assert.deepEqual(panel.sent[0], {type: 'initialize', drawing: fixture, reason: '', aspect: null});
  await panel.send({type: 'apply', drawing: {enabled: true}});
  assert.equal(panel.sent.at(-1).type, 'error');
  await Promise.all([panel.send({type: 'apply', drawing: fixture}), panel.send({type: 'apply', drawing: fixture})]);
  assert.deepEqual(panel.applied, [fixture]);
  assert.equal(panel.closed(), 1);
  const canceled = await host();
  await canceled.send({type: 'cancel'});
  await canceled.send({type: 'apply', drawing: fixture});
  assert.deepEqual(canceled.applied, []);
  const nativeClose = await host();
  nativeClose.nativeClose();
  await nativeClose.send({type: 'apply', drawing: fixture});
  assert.deepEqual(nativeClose.applied, []);
  const denied = await host({reason: '请先开启屏幕录制权限。'});
  await denied.send({type: 'apply', drawing: fixture});
  assert.equal(denied.sent[0].reason, '请先开启屏幕录制权限。');
  assert.deepEqual(denied.applied, []);
});

function workbench(closedReason = '') {
  const nodes = new Map(), calls = [], outgoing = [];
  const ctx = new Proxy({}, {get: (_, key) => (...args) => calls.push([key, ...args]), set: () => true});
  const document = {getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {value: {tool: 'pen', width: '4', color: '#ff626b', text: '重点'}[id],
      setAttribute() {}, style: {setProperty() {}}, focus() {document.activeElement = this;}, getContext: () => ctx,
      getBoundingClientRect: () => ({x: 0, y: 0, width: 400, height: 200}), setPointerCapture() {}, hasPointerCapture: () => false});
    return nodes.get(id);
  }};
  let receive, escape;
  const bridge = {onMessage: callback => {receive = callback;}, postMessage: value => outgoing.push(JSON.parse(JSON.stringify(value)))};
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], {document,
    window: {OpenDeskApp: bridge, devicePixelRatio: 2}, ResizeObserver: class { observe() {} },
    addEventListener(_, callback) {escape = callback;}});
  receive({type: 'initialize', drawing: {enabled: true, marks: []}, reason: closedReason, aspect: 2});
  return {get: document.getElementById, calls, outgoing, escape: () => escape({key: 'Escape', preventDefault() {}})};
}

test('panel script uses real pointer and keyboard mark geometry, undo, clear and gesture cancel', () => {
  const ui = workbench();
  const canvas = ui.get('canvas');
  const tool = ui.get('tool');
  const drag = (kind, release = 'onpointerup') => {
    tool.value = kind;
    tool.onchange();
    const event = (clientX, clientY) => ({button: 0, pointerId: 1, clientX, clientY});
    canvas.onpointerdown(event(30, 20));
    canvas.onpointermove(event(100, 80));
    canvas[release](event(160, 100));
  };
  drag('pen');
  drag('arrow');
  drag('rectangle');
  drag('text');
  drag('pen', 'onpointercancel');
  assert.equal(ui.get('status').textContent, '4 个标记');
  for (const cmd of ['lineTo', 'rect', 'fillText']) assert.ok(ui.calls.some(([key]) => key === cmd));
  ui.get('undo').onclick();
  assert.equal(ui.get('status').textContent, '3 个标记');
  ui.get('clear').onclick();
  assert.equal(ui.get('status').textContent, '0 个标记');
  drag('pen');
  tool.value = 'arrow';
  tool.onchange();
  canvas.focus();
  const key = (key, shiftKey) => canvas.onkeydown({key, shiftKey, preventDefault() {}});
  key('Enter');
  key('ArrowRight', true);
  ui.escape();
  assert.equal(ui.outgoing.length, 1, 'Escape discards the in-progress gesture');
  key('Enter');
  key('ArrowDown', false);
  key('Enter');
  ui.get('apply').onclick();
  ui.get('apply').onclick();
  const {drawing} = ui.outgoing[1];
  assert.equal(ui.outgoing.length, 2);
  assert.deepEqual(drawing.marks[0].points, [[750, 1000], [2500, 4000], [4000, 5000]]);
  assert.deepEqual(drawing.marks[1].points, [[6000, 5000], [6000, 5200]]);
  assert.deepEqual(validateDrawing(drawing), drawing);
});

test('disabled editor stays keyboard navigable through cancel without emitting apply', () => {
  const ui = workbench('请先开启屏幕录制权限。');
  assert.equal(ui.get('canvas').tabIndex, -1);
  assert.equal(ui.get('apply').disabled, true);
  ui.get('apply').onclick();
  ui.escape();
  assert.deepEqual(ui.outgoing, [{type: 'ready'}, {type: 'cancel'}]);
});

for (const type of ['display', 'region', 'window', 'legacy']) {
  test('OpenScreen drawing routing for ' + type, async () => {
    const commands = [];
    let settle;
    const complete = new Promise((resolve) => {settle = resolve;});
    const json = value => ({stdout: JSON.stringify(value)});
    const session = '/tmp/openscreen-session.fixture';
    const backend = makeOpenScreenBackend({directory: '/bin', stat: () => ({type: 'file'}), now: () => 0, delay: async () => {},
      run: async (_, args, opts) => {
        commands.push([args, opts]);
        switch (args[0]) {
          case 'audio-features': return json(type === 'legacy' ? {} : {drawingVersion: 1});
          case 'region-capability': return json({guardedRegionVersion: 1});
          case 'create-session': return json({directory: session});
          case 'record': return complete;
          case 'status': return json({phase: 'recording'});
          default: return json({});
        }
      }});
    await backend.discover();
    const bounds = {x: -900, y: 20, width: 400, height: 200};
    const displayGeometry = {x: -1000, y: 0, width: 1000, height: 800, pixelWidth: 2000, pixelHeight: 1600, scale: 2};
    const target = type === 'window' ? {type, windowId: 11, windowOwnerPid: 22}
      : {type: type === 'region' ? type : 'display', displayId: '1', ...(type === 'region' ? bounds : {})};
    const starting = backend.start({target, displayGeometry, output: '/out.mp4', indicatorWindowId: 99,
      overlayWindowIds: [66], fps: 30, drawingMarks: fixture.marks});
    if (type === 'window' || type === 'legacy') {
      await assert.rejects(starting, /DRAWING_SOURCE_UNSUPPORTED/);
      assert.equal(commands.length, 2);
      return;
    }
    const handle = await starting;
    const [args, options] = commands.find(([args]) => args[0] === 'record');
    assert.deepEqual(args, ['record', session, '/bin/openscreen-screencapturekit-helper', '-']);
    const request = JSON.parse(options.input);
    assert.deepEqual(request.drawingMarks, fixture.marks);
    assert.deepEqual(request.excludedWindowIds, [99, 66]);
    assert.equal(request.source.type, type);
    if (type === 'region') assert.deepEqual(request.source, {displayId: 1, type, sourceId: 'screen:1:0', bounds, displayGeometry});
    settle(json({}));
    await handle.completion;
  });
}
