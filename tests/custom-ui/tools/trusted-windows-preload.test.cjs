'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const url = 'https://unique.opendesk.invalid/index.html';
const nonce = 'window-token';
const script = fs.readFileSync(path.resolve(__dirname, '../../../pkg/customui/winhost/trusted-bridge.js'), 'utf8')
  .replace('__CONFIG__', JSON.stringify({url, nonce}));

function preload({href = url, top = true} = {}) {
  const sent = [];
  const listeners = new Map();
  const context = vm.createContext({TextEncoder, location: {href}, chrome: {webview: {
    postMessage: text => sent.push(JSON.parse(text)),
    addEventListener: (type, cb) => listeners.set(type, cb)
  }}, addEventListener() {}});
  const run = source => vm.runInContext(source, context);
  run('globalThis.window = globalThis; globalThis.top = ' + (top ? 'globalThis' : '{}') + '; class HTMLInputElement {}');
  run(script);
  return {sent, context, run, receive: data => listeners.get('message')({data})};
}

test('preload installs only on the exact top-level document', () => {
  for (const options of [{href: url + '#changed'}, {href: 'https://other.invalid/index.html'}, {top: false}]) {
    const {run, sent} = preload(options);
    assert.equal(run('typeof OpenDeskApp'), 'undefined');
    assert.deepEqual(sent, []);
  }
});

test('bridge exposes bounded JSON and checks nonce and current URL in both directions', () => {
  const {run, context, sent, receive} = preload();
  assert.deepEqual(sent, [{nonce, kind: 'ready', json: 'null'}]);
  assert.equal(run('Object.keys(OpenDeskApp).join(",")'), 'postMessage,onMessage');
  assert.equal(run('Object.isFrozen(OpenDeskApp)'), true);
  assert.equal(run('typeof RTCPeerConnection + "," + typeof showOpenFilePicker'), 'undefined,undefined');
  run('const received = []; const off = OpenDeskApp.onMessage(value => received.push(value));');
  receive({nonce: 'other', kind: 'message', json: '"ghost"'});
  receive({nonce, kind: 'message', json: '1e400'});
  receive({nonce, kind: 'message', json: 'null'});
  assert.equal(run('JSON.stringify(received)'), '[null]');
  run('off();');
  receive({nonce, kind: 'message', json: '"after unsubscribe"'});
  assert.equal(run('JSON.stringify(received)'), '[null]');

  for (const invalid of ['undefined', '() => 1', 'NaN', 'Array(4096).fill(null)', '"€".repeat(21845)',
    'JSON.parse("[".repeat(33) + "0" + "]".repeat(33))', '(() => { const x = {}; x.x = x; return x; })()']) {
    assert.throws(() => run('OpenDeskApp.postMessage(' + invalid + ')'));
  }
  run('OpenDeskApp.postMessage("€".repeat(21844) + "ab");');
  assert.equal(Buffer.byteLength(sent[1].json), 65536);
  run('OpenDeskApp.onMessage(value => received.push(value));');
  context.location.href += '#changed';
  receive({nonce, kind: 'message', json: '"destination changed"'});
  assert.equal(run('JSON.stringify(received)'), '[null]');
  assert.throws(() => run('OpenDeskApp.postMessage(null)'), /document has changed/);
});
