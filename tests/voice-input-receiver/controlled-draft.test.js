'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createDraft = require('../../apps/voice-input-receiver/controlled-draft');
const createService = require('../../apps/voice-input-receiver/service');
const createBuffer = require('../../apps/voice-input-receiver/voice-buffer');
const core = require('../../apps/voice-input-receiver/core');
const {randomUUID} = require('node:crypto');

function draftFixture(initial) {
  let value = initial;
  let writes = 0;
  const read = () => value;
  const control = {
    async getState() { return {value}; },
    async update(patch) { value = patch.value; writes++; },
  };
  return {control, read, writes: () => writes};
}

test('visible draft preserves the original through no binding, replay and reconnect', async () => {
  const original = '原稿 · Original\n\n';
  const fixture = draftFixture(original);
  let destination;
  const receiver = createService(core, randomUUID, createBuffer(),
    (text, signal) => destination ? destination.insert(text, signal) :
      {actionState: 'not_started', code: 'TARGET_NOT_FOUND'});
  const {peer} = receiver.enable();
  function build(payload, sequence) {
    const body = {version: 1, formatVersion: 1, ...peer, deliveryId: randomUUID(), segmentId: randomUUID(),
      ...(receiver.configuration().bindingId ? {bindingId: receiver.configuration().bindingId} : {}),
      sequence, kind: 'segment', payload, payloadHash: core.sha256(payload)};
    return {body: {method: 'POST', path: '/v1/voice-input/segments', senderId: peer.senderId,
      pairingEpoch: peer.pairingEpoch, body}};
  }

  assert.equal((await receiver.route(build('等待授权的合成文本', 1))).body.state, 'RECEIVED');
  assert.equal(fixture.read(), original);
  destination = createDraft(fixture.control, Buffer.byteLength);
  receiver.setBound(true);
  const fragments = ['# 第一段 English 🧪\n', '- 第二段 **Markdown**\n', '> 第三段 ✅\n'];
  let lastRequest;
  let lastReceipt;
  for (const [offset, part] of fragments.entries()) {
    lastRequest = build(part, offset + 2);
    const result = await receiver.route(lastRequest);
    assert.equal(result.status, 202);
    assert.equal(result.body.state, 'APPLIED');
    lastReceipt = result.body;
  }
  const replay = await receiver.route(lastRequest);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, lastReceipt);
  assert.equal(fixture.writes(), 3);

  receiver.revoke();
  receiver.enable();
  assert.equal((await receiver.route(lastRequest)).body.error.code, 'EPOCH_REVOKED');
  assert.equal(fixture.read(), original + fragments.join(''));
});

test('draft aborts before the setter and requires its own readback after submission', async () => {
  const fixture = draftFixture('original');
  const canceled = new AbortController();
  canceled.abort();
  const draft = createDraft(fixture.control, Buffer.byteLength);
  assert.deepEqual(await draft.insert('ignored', canceled.signal), {actionState: 'not_started', code: 'CANCELED'});
  assert.equal(fixture.writes(), 0);
  const mismatched = createDraft({...fixture.control, async update() {}}, Buffer.byteLength);
  assert.deepEqual(await mismatched.insert('not visible'), {actionState: 'unknown', code: 'READBACK_UNCONFIRMED'});
  assert.equal(fixture.read(), 'original');
});

test('Windows starts in the local draft and keeps it on menu, pairing and second launch', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '../../apps/voice-input-receiver');
  const controls = new Map();
  const shown = [];
  let dispatch;
  const app = {
    getCapabilities: () => ({available: true, packageId: 'com.opendesk.voice-input-receiver', mainWindowId: 'main'}),
    onAction(handler) { dispatch = handler; },
    async updateMenuItem() {},
  };
  const ui = {async createWindow(spec) {
    const html = fs.readFileSync(path.join(dir, spec.content.file), 'utf8');
    const local = new Map();
    for (const [, id] of html.matchAll(/\bid="([\w-]+)"/g)) {
      const state = {id, value: ''};
      local.set(id, {state, async getState() {return state;}, on(event, fn) {this[event] = fn;},
        async update(patch) {Object.assign(state, patch);}});
      if (spec.content.file === 'workflow.html') controls.set(id, local.get(id));
    }
    return {on() {}, controls: () => [], control: id => local.get(id), async show() {shown.push(spec.title);}, async hide() {}};
  }};
  const context = {automation: {app}, Execution: {scriptDir: dir}, File: {join: path.join, exists: () => false,
    read: file => fs.readFileSync(file, 'utf8')}, System: {getPlatformInfo: () => ({os: 'windows', arch: 'amd64'})},
    crypto: {randomUUID}, ui, Webhook: {listen: () => ({close() {}})}};
  const source = fs.readFileSync(path.join(dir, 'main.js'), 'utf8');
  await require('node:vm').runInNewContext('(async () => {' + source + '\n})()', context);
  const state = id => controls.get(id).state;
  assert.equal(shown.length, 1);
  assert.equal(state('tools-body').visible, true);
  assert.equal(state('find-external').visible, false);
  assert.equal(state('run-test').disabled, false);
  await controls.get('run-test').click();
  assert.match(state('test-status').text, /已读回确认/);
  const original = state('draft').value;
  assert.match(original, /中文和 English/);
  await dispatch({id: 'voice-pairing.open'});
  assert.match(state('notice').text, /Windows.*手机/);
  await dispatch({id: 'opendesk.open', source: 'second-instance'});
  assert.equal(shown.length, 3);
  assert.equal(state('draft').value, original);
  assert.equal(new Set(shown).size, 1);
});
