'use strict';

const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const test = require('node:test');
const core = require('../../apps/voice-input-receiver/core');
const createService = require('../../apps/voice-input-receiver/service');
const createBuffer = require('../../apps/voice-input-receiver/voice-buffer');
const segments = '/v1/voice-input/segments';

function fixture() {
  const buffer = createBuffer();
  const service = createService(core, randomUUID, buffer);
  const {peer} = service.enable();
  const applied = [];
  const target = {title: 'Fixture.txt', async insert(text, allowed) {
    if (!allowed()) core.fail(503, 'REQUEST_STOPPED');
    applied.push(text);
  }};
  const send = (method, path, body, epoch = peer.pairingEpoch) => service.route({body: {
    method, path, senderId: peer.senderId, pairingEpoch: epoch, ...(body ? {body} : {}),
  }});
  const delivery = (sequence, payload = '你好\n') => ({version: 1, formatVersion: 1, ...peer,
    deliveryId: randomUUID(), segmentId: randomUUID(), sequence, kind: 'segment', payload, payloadHash: core.sha256(payload)});
  return {service, buffer, target, applied, send, delivery};
}

test('a bound editor receives each accepted segment exactly once in the session', async () => {
  const {service, buffer, target, applied, send, delivery} = fixture();
  const held = delivery(1, '缓存');
  assert.equal((await send('POST', segments, held)).body.state, 'RECEIVED');
  const first = delivery(2);
  service.bind(target);
  assert.equal((await send('POST', segments, held)).body.state, 'RECEIVED');
  assert.equal(buffer.getText(), '缓存');
  const initial = await send('POST', segments, first);
  assert.equal(initial.status, 202);
  assert.equal(initial.body.state, 'APPLIED');
  assert.deepEqual((await send('POST', segments, first)).body, initial.body);
  assert.deepEqual((await send('GET', segments + '/' + first.deliveryId)).body, initial.body);
  assert.equal((await send('POST', segments, {...first, sequence: 3})).body.error.code, 'ID_CONFLICT');
  assert.equal((await send('POST', segments, delivery(1))).body.error.code, 'STALE_SEQUENCE');
  assert.equal((await send('POST', segments, delivery(3), randomUUID())).status, 403);
  assert.equal((await send('POST', segments, delivery(3))).status, 202);
  assert.deepEqual(applied, ['你好\n', '你好\n']);
});

test('pause and revoke during target lookup stop input before submission', async () => {
  for (const action of ['togglePause', 'revoke']) {
    const {service, target, applied, send, delivery} = fixture();
    const insert = target.insert;
    let continueLookup;
    const lookup = new Promise(resolve => { continueLookup = resolve; });
    target.insert = async (text, allowed) => { await lookup; await insert(text, allowed); };
    service.bind(target);
    const pending = send('POST', segments, delivery(1));
    assert.equal((await send('POST', segments, delivery(2))).status, 429);
    service[action]();
    continueLookup();
    assert.equal((await pending).body.error.code, 'REQUEST_STOPPED');
    assert.deepEqual(applied, []);
  }
});

test('an uncertain native result survives exact retry without repeated input', async () => {
  const {service, applied, send, delivery} = fixture();
  service.bind({title: 'Fixture.txt', async insert(text) {
    applied.push(text);
    throw Error('result lost');
  }});
  const first = delivery(1);
  const unknown = await send('POST', segments, first);
  assert.equal(unknown.status, 503);
  assert.equal(unknown.body.state, 'UNKNOWN');
  assert.deepEqual(await send('POST', segments, first), unknown);
  assert.equal(service.state().applyReady, false);
  assert.deepEqual(applied, ['你好\n']);
});
