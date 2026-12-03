'use strict';

const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const test = require('node:test');
const core = require('../../apps/voice-input-receiver/core');
const createService = require('../../apps/voice-input-receiver/service');
const createBuffer = require('../../apps/voice-input-receiver/voice-buffer');
const createBufferOperations = require('../../apps/voice-input-receiver/buffer-automation');
const segments = '/v1/voice-input/segments';
const health = '/v1/health';
const acknowledged = {actionState: 'acknowledged', verified: true};

function fixture({insert = async () => acknowledged, buffer = createBuffer()} = {}) {
  const submitted = [];
  const service = createService(core, randomUUID, buffer, (text, signal) => {
    submitted.push(text);
    return insert(text, signal);
  });
  const {peer} = service.enable();
  service.setBound(true);
  const send = (method, path, body, {session = peer, signal} = {}) => service.route({signal, body: {
    method, path, senderId: session.senderId, pairingEpoch: session.pairingEpoch, ...(body ? {body} : {}),
  }});
  const delivery = (sequence, payload = '你好\n', session = peer) => ({version: 1, formatVersion: 1, ...session,
    bindingId: service.configuration().bindingId,
    deliveryId: randomUUID(), segmentId: randomUUID(), sequence, kind: 'segment', payload, payloadHash: core.sha256(payload)});
  const lookup = (delivery, options) => send('GET', segments + '/' + delivery.deliveryId, undefined, options);
  return {service, buffer, peer, submitted, send, delivery, lookup};
}

function deferred() {
  let settle;
  const promise = new Promise(resolve => { settle = resolve; });
  return {promise, settle};
}

test('authorized prompt shortcuts recovery copies the current session cache without consuming it', async () => {
  const {service, buffer, send, delivery} = fixture({
    insert: async () => ({actionState: 'not_started', code: 'TARGET_NOT_FOUND'}),
  });
  const writes = [];
  const [statusOperation, copyOperation] = createBufferOperations({receiver: service, buffer, sessionId: randomUUID(),
    writeText: text => writes.push(text)});
  const host = {clientId: 'prompt-shortcuts-voice-buffer', scopes: ['metadata.read', 'content.read'], fence: invoke => invoke()};
  assert.throws(() => statusOperation.handler({}, {...host, scopes: ['metadata.read']}), {code: 'PERMISSION_DENIED'});
  const status = () => statusOperation.handler({}, host);
  const copy = ({sessionId, revision}) => copyOperation.handler({sessionId, revision}, host);
  const empty = status();
  const pending = delivery(1, '# 草稿\nVoice 🙂');
  assert.equal((await send('POST', segments, pending)).body.state, 'RECEIVED');
  assert.throws(() => copy(empty), {code: 'STALE_BUFFER'});
  assert.deepEqual(writes, []);
  const ready = status();
  assert.equal(copy(ready).count, 1);
  assert.deepEqual(writes, [pending.payload]);
  assert.deepEqual(status(), ready);
  service.revoke();
  assert.equal(status().enabled, false);
  assert.throws(() => copy(ready), {code: 'STALE_BUFFER'});
});

test('readiness starts enabled and each fresh delivery uses the current focus exactly once', async () => {
  const editors = {first: [], second: []};
  let focused = 'first';
  const {service, peer, send, delivery, lookup} = fixture({insert: async text => {
    editors[focused].push(text);
    return acknowledged;
  }});
  assert.deepEqual(service.enable().peer, peer);
  const ready = (await send('GET', health)).body;
  assert.equal(ready.deviceId, peer.targetDeviceId);
  assert.equal(ready.receiveReady, true);
  assert.equal(ready.applyReady, true);
  assert.deepEqual(ready.capabilities, ['bound-textedit', 'controlled-draft', 'targetBindingV1']);
  const first = delivery(1, '# 标题\nHello 🕊\n');
  const initial = await send('POST', segments, first);
  assert.equal(initial.status, 202);
  assert.equal(initial.body.state, 'APPLIED');
  assert.equal(initial.body.applyStatus, 'PROVED');
  focused = 'second';
  assert.deepEqual((await send('POST', segments, first)).body, initial.body);
  assert.deepEqual((await lookup(first)).body, initial.body);
  assert.equal((await send('POST', segments, {...first, sequence: 3})).body.error.code, 'ID_CONFLICT');
  assert.equal((await send('POST', segments, delivery(1))).body.error.code, 'STALE_SEQUENCE');
  assert.equal((await send('POST', segments, delivery(2))).body.state, 'APPLIED');
  assert.deepEqual(editors, {first: [first.payload], second: ['你好\n']});
});

test('target changes cannot redirect a fresh delivery or replace the receipt of an earlier write', async () => {
  const {service, buffer, submitted, send, delivery, lookup} = fixture();
  const first = delivery(1);
  const delayed = delivery(2, 'A 的延迟文字');
  const written = await send('POST', segments, first);
  service.setBound(true);
  const current = (await send('GET', health)).body;
  assert.notEqual(current.bindingId, first.bindingId);
  assert.deepEqual((await lookup(first)).body, written.body);
  assert.deepEqual((await send('POST', segments, first)).body, written.body);
  assert.equal((await send('POST', segments, {...first, bindingId: current.bindingId})).body.error.code, 'ID_CONFLICT');
  const cached = await send('POST', segments, delayed);
  assert.equal(cached.body.bindingId, first.bindingId);
  assert.equal(cached.body.state, 'RECEIVED');
  assert.equal(cached.body.cacheReason, 'TARGET_BINDING_CHANGED');
  const {bindingId, ...legacy} = delivery(3, '旧版发送器的正文');
  assert.equal((await send('POST', segments, legacy)).body.cacheReason, 'BINDING_REQUIRED');
  assert.deepEqual((await send('POST', segments, delayed)).body, cached.body);
  assert.deepEqual(submitted, [first.payload]);
  assert.equal(buffer.getText(), delayed.payload + legacy.payload);
  service.setBound(false);
  const unbound = (await send('GET', health)).body;
  assert.equal(unbound.bindingId, null);
  assert.equal(unbound.receiveReady, true);
  assert.equal(unbound.applyReady, false);
});

test('known preflight failures are cached once and never replayed after focus recovers or cache clears', async () => {
  for (const code of ['TARGET_NOT_FOUND', 'ACTION_NOT_SUPPORTED', 'PERMISSION_DENIED', 'STATE_UNKNOWN', 'STALE_TARGET']) {
    let ready = false;
    const {service, buffer, submitted, send, delivery, lookup} = fixture({insert: async () => {
      if (ready) return acknowledged;
      throw {actionState: 'not_started', code, phase: code === 'STALE_TARGET' ? 'focus_recheck' : 'insert_text_at_focus'};
    }});
    const first = delivery(1, '缓存');
    const result = await send('POST', segments, first);
    assert.equal(result.status, 202, code);
    assert.equal(result.body.state, 'RECEIVED', code);
    assert.equal(result.body.applyStatus, 'NOT_REQUESTED', code);
    assert.equal(service.state().applyReady, true, code);
    assert.deepEqual((await lookup(first)).body, result.body, code);
    ready = true;
    service.togglePause();
    service.togglePause();
    assert.deepEqual((await send('POST', segments, first)).body, result.body, code);
    assert.equal(buffer.getText(), '缓存', code);
    buffer.clear();
    assert.deepEqual((await send('POST', segments, first)).body, result.body, code);
    assert.equal((await send('POST', segments, delivery(2))).body.state, 'APPLIED', code);
    assert.deepEqual(submitted, ['缓存', '你好\n'], code);
    assert.equal(buffer.count(), 0, code);
  }
});

test('pause blocks new deliveries and resume re-enables the same connection', async () => {
  const {service, buffer, peer, submitted, send, delivery} = fixture();
  service.togglePause();
  assert.equal(service.state().enabled, true);
  const paused = (await send('GET', health)).body;
  assert.equal(paused.receiveReady, false);
  assert.equal(paused.applyReady, false);
  const first = delivery(1);
  assert.equal((await send('POST', segments, first)).body.error.code, 'PAUSED');
  assert.deepEqual(submitted, []);
  assert.equal(buffer.count(), 0);
  service.togglePause();
  assert.deepEqual(service.configuration().peer, peer);
  assert.equal((await send('GET', health)).body.applyReady, true);
  assert.equal((await send('POST', segments, first)).body.state, 'APPLIED');
});

test('an unconfirmed write keeps a terminal receipt without disabling later deliveries', async () => {
  for (const fault of [{actionState: 'unknown', code: 'PERMISSION_DENIED'}, {actionState: 'acknowledged'}, Error('result lost')]) {
    const {service, buffer, submitted, send, delivery, lookup} = fixture({insert: async text => {
      if (text === 'uncertain') throw fault;
      return acknowledged;
    }});
    const first = delivery(1, 'uncertain');
    const result = await send('POST', segments, first);
    assert.equal(result.status, 503);
    assert.equal(result.body.state, 'UNKNOWN');
    assert.equal(result.body.applyStatus, 'UNCONFIRMED');
    assert.deepEqual(await send('POST', segments, first), result);
    assert.deepEqual((await lookup(first)).body, result.body);
    assert.equal(service.state().applyReady, true);
    assert.equal((await send('POST', segments, delivery(2))).body.state, 'APPLIED');
    assert.deepEqual(submitted, ['uncertain', '你好\n']);
    assert.equal(buffer.count(), 0);
  }
});

test('pause, revoke, and request cancellation stop a delivery waiting at the native submission boundary', async () => {
  for (const [reason, stop] of [['abort', ({controller}) => controller.abort()],
    ['pause', ({service}) => service.togglePause()], ['revoke', ({service}) => service.revoke()]]) {
    const {promise, settle} = deferred();
    const writes = [];
    const {service, buffer, submitted, send, delivery, lookup} = fixture({insert: async (text, signal) => {
      await promise;
      if (signal.aborted) return {actionState: 'not_started', code: 'CANCELED'};
      writes.push(text);
      return acknowledged;
    }});
    const controller = new AbortController();
    const first = delivery(1);
    const result = send('POST', segments, first, {signal: controller.signal});
    assert.equal((await send('POST', segments, delivery(2))).body.error.code, 'BUSY');
    stop({controller, service});
    settle();
    const cancelled = await result;
    assert.equal(cancelled.body.error.code, 'REQUEST_STOPPED');
    assert.deepEqual(writes, []);
    if (reason === 'revoke') {
      assert.equal((await lookup(first)).body.error.code, 'EPOCH_REVOKED');
      assert.equal((await send('POST', segments, first)).body.error.code, 'EPOCH_REVOKED');
    } else {
      assert.equal((await lookup(first)).body.state, 'CANCELLED');
      if (service.state().paused) service.togglePause();
      assert.deepEqual(await send('POST', segments, first), cancelled);
    }
    assert.equal(buffer.count(), 0);
    assert.deepEqual(submitted, [first.payload]);
  }
});

test('a request already cancelled before insertion is terminal without calling the native action', async () => {
  const {buffer, submitted, send, delivery, lookup} = fixture();
  const controller = new AbortController();
  controller.abort();
  const first = delivery(1);
  const result = await send('POST', segments, first, {signal: controller.signal});
  assert.equal(result.body.error.code, 'REQUEST_STOPPED');
  assert.equal((await lookup(first)).body.state, 'CANCELLED');
  assert.deepEqual(await send('POST', segments, first), result);
  assert.deepEqual(submitted, []);
  assert.equal(buffer.count(), 0);
});

test('a late proven or uncertain native write still produces a receipt after the request is cancelled', async () => {
  for (const [outcome, expected] of [[acknowledged, 'APPLIED'], [{actionState: 'unknown'}, 'UNKNOWN']]) {
    const {promise, settle} = deferred();
    const {buffer, submitted, send, delivery, lookup} = fixture({insert: () => promise});
    const controller = new AbortController();
    const first = delivery(1);
    const result = send('POST', segments, first, {signal: controller.signal});
    controller.abort();
    settle(outcome);
    const late = await result;
    assert.equal(late.body.state, expected);
    assert.deepEqual((await lookup(first)).body, late.body);
    assert.deepEqual((await send('POST', segments, first)).body, late.body);
    assert.deepEqual(submitted, [first.payload]);
    assert.equal(buffer.count(), 0);
  }
});

test('revoke clears cache and prevents late outcomes from entering a replacement session', async () => {
  for (const outcome of [acknowledged, {actionState: 'not_started', code: 'TARGET_NOT_FOUND'}, {actionState: 'unknown'}]) {
    const {promise, settle} = deferred();
    const {service, buffer, peer, send, delivery, lookup} = fixture({insert: async text => {
      if (text === 'cache first') return {actionState: 'not_started', code: 'TARGET_NOT_FOUND'};
      if (text === 'old') return promise;
      return acknowledged;
    }});
    assert.equal((await send('POST', segments, delivery(1, 'cache first'))).body.state, 'RECEIVED');
    const old = delivery(2, 'old');
    const inFlight = send('POST', segments, old);
    service.revoke();
    assert.equal(service.state().enabled, false);
    assert.equal(buffer.count(), 0);
    const reopened = service.enable();
    assert.notEqual(reopened.peer.pairingEpoch, peer.pairingEpoch);
    assert.equal(reopened.nextSequence, 1);
    assert.equal((await send('GET', health)).body.error.code, 'EPOCH_REVOKED');
    assert.equal((await send('GET', health, undefined, {session: reopened.peer})).body.applyReady, true);
    settle(outcome);
    const settled = await inFlight;
    if (outcome.actionState === 'not_started') {
      assert.equal(settled.body.error.code, 'REQUEST_STOPPED');
    } else {
      assert.equal(settled.body.state, outcome.actionState === 'acknowledged' ? 'APPLIED' : 'UNKNOWN');
    }
    assert.equal((await lookup(old, {session: reopened.peer})).status, 404);
    assert.equal(buffer.count(), 0);
    const fresh = delivery(1, 'new', reopened.peer);
    if (outcome.actionState === 'unknown') {
      assert.equal(service.state().latestUnconfirmed, old.deliveryId);
      assert.equal((await send('POST', segments, {...fresh, deliveryId: old.deliveryId}, {session: reopened.peer}))
        .body.error.code, 'DELIVERY_UNCONFIRMED');
    }
    assert.equal((await send('POST', segments, fresh, {session: reopened.peer})).body.state, 'APPLIED');
  }
});

test('the current connection can look up earlier uncertain delivery IDs without receiving old session data', async () => {
  const {service, send, delivery, lookup} = fixture({insert: async () => ({actionState: 'unknown'})});
  const first = delivery(1);
  const second = delivery(2);
  for (const item of [first, second]) {
    assert.equal((await send('POST', segments, item)).body.state, 'UNKNOWN');
  }
  service.revoke();
  const {peer} = service.enable();
  assert.equal(service.state().latestUnconfirmed, second.deliveryId);
  for (const item of [first, second]) {
    const path = '/v1/voice-input/unconfirmed/' + item.deliveryId;
    assert.equal((await send('GET', path)).body.error.code, 'EPOCH_REVOKED');
    assert.equal((await lookup(item, {session: peer})).status, 404);
    assert.deepEqual(await send('GET', path, undefined, {session: peer}), {
      status: 200, body: {version: 1, deliveryId: item.deliveryId, state: 'UNKNOWN'},
    });
  }
});

test('a full buffer reports the rejection and clearing it does not replay the delivery', async () => {
  const {buffer, submitted, send, delivery, lookup} = fixture({buffer: createBuffer({maxRecords: 1}),
    insert: async () => ({actionState: 'not_started', code: 'TARGET_NOT_FOUND'})});
  assert.equal((await send('POST', segments, delivery(1, 'first'))).body.state, 'RECEIVED');
  const second = delivery(2, 'second');
  const full = await send('POST', segments, second);
  assert.equal(full.status, 507);
  assert.equal(full.body.error.code, 'BUFFER_FULL');
  assert.equal((await lookup(second)).body.state, 'CANCELLED');
  assert.equal(buffer.getText(), 'first');
  buffer.clear();
  assert.deepEqual(await send('POST', segments, second), full);
  assert.deepEqual(submitted, ['first', 'second']);
});
