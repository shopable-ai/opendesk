'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {createHash, randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {mkdir, mkdtemp, rm, writeFile} = require('node:fs/promises');
const {createServer, request: httpRequest} = require('node:http');
const {resolve} = require('node:path');
const test = require('node:test');
const core = require('../../apps/voice-input-receiver/core');

const host = '127.0.0.1';
const runtime = resolve(__dirname, '../../.runtime/tests/voice-input-receiver');
const bridgeScript = resolve(__dirname, 'tools/manual-page/server.js');
const webhook = '/v1/webhook/manual-test';
const segments = '/v1/voice-input/segments';

async function listen(server) {
  const listening = once(server, 'listening');
  server.listen(0, host);
  await listening;
  return server.address().port;
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

async function waitForAccessCode(child, stopped) {
  let output = '';
  let timer;
  try {
    return await Promise.race([
      new Promise((resolve, reject) => {
        child.stdout.setEncoding('utf8').on('data', chunk => {
          output += chunk;
          const match = /本轮网页访问码 ([a-f0-9]{24})\r?\n/.exec(output);
          if (match) resolve(match[1]);
        });
        timer = setTimeout(() => reject(Error('Bridge did not announce readiness')), 5000);
      }),
      stopped.then(([code, signal]) => { throw Error('Bridge exited before readiness (' + (signal || code) + ')'); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function fixture(t) {
  const peer = {senderId: randomUUID(), targetDeviceId: randomUUID(), pairingEpoch: randomUUID()};
  const receipts = new Map();
  const inserted = [];
  const cached = [];
  const calls = [];
  let state = 'ready';
  let lastSequence = 0;
  let dropResponse = false;
  const authorization = 'Bearer ' + randomUUID();

  function route(envelope) {
    core.keys(envelope, ['method', 'path', 'senderId', 'pairingEpoch'], ['body']);
    const {method, path, body} = envelope;
    if (envelope.senderId !== peer.senderId || envelope.pairingEpoch !== peer.pairingEpoch) {
      core.fail(403, 'EPOCH_REVOKED');
    }
    if (method === 'GET' && !('body' in envelope)) {
      if (path === '/v1/health') return [200, {version: 1, ...peer, applyReady: state === 'ready'}];
      if (path.startsWith(segments + '/')) {
        const found = receipts.get(path.slice(segments.length + 1));
        if (found) return [200, found.receipt];
      }
    }
    if (method !== 'POST' || path !== segments) core.fail(404, 'NOT_FOUND');
    const {canonical} = core.delivery(body, peer);
    const prior = receipts.get(body.deliveryId);
    if (!core.accept(body, prior?.canonical, lastSequence)) return [200, prior.receipt];
    if (state === 'paused') core.fail(503, 'PAUSED');
    let receipt = core.receipt(body, randomUUID());
    if (state === 'ready') {
      inserted.push(body.payload);
      receipt = core.changed(receipt, 'APPLIED', 'PROVED');
    } else {
      cached.push(body.payload);
    }
    receipts.set(body.deliveryId, {canonical, receipt});
    lastSequence = body.sequence;
    return [202, receipt];
  }

  const upstream = createServer(async (req, res) => {
    const reply = (status, body) => res.writeHead(status, {'Content-Type': 'application/json'}).end(JSON.stringify(body));
    if (req.method !== 'POST' || req.url !== webhook || req.headers.authorization !== authorization ||
        req.headers['content-type'] !== 'application/json') {
      calls.push({invalidRequest: true});
      reply(401, {error: {code: 'AUTHENTICATION_FAILED'}});
      return;
    }
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks);
      const envelope = JSON.parse(raw);
      calls.push({raw, envelope});
      const [status, body] = route(envelope);
      if (dropResponse && status === 202) {
        dropResponse = false;
        res.destroy();
        return;
      }
      reply(status, body);
    } catch (error) {
      reply(error.status || 400, {error: {code: error.code || 'INVALID_REQUEST'}});
    }
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  await mkdir(runtime, {recursive: true});
  const work = await mkdtemp(runtime + '/manual-page-test.');
  t.after(() => rm(work, {recursive: true, force: true}));
  const config = resolve(work, 'connection.json');
  await writeFile(config, JSON.stringify({
    peer, nextSequence: 1, transport: 'loopback-webhook', url: 'http://' + host + ':' + upstreamPort + webhook,
    headers: {Authorization: authorization},
  }), {mode: 0o600});

  const reservation = createServer();
  const port = await listen(reservation);
  await close(reservation);
  const origin = 'http://' + host + ':' + port;
  const child = spawn(process.execPath, [bridgeScript, '--config', config, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const stopped = once(child, 'close');
  t.after(async () => {
    child.kill();
    await stopped.catch(() => {});
  });
  const code = await waitForAccessCode(child, stopped);

  async function request(path, body, headers = {}) {
    const response = await new Promise((resolve, reject) => {
      const req = httpRequest(origin + '/api/' + path, {
        method: 'POST', signal: AbortSignal.timeout(8000),
        headers: {Origin: origin, 'Content-Type': 'application/json', ...headers},
      }, resolve);
      req.on('error', reject);
      req.end(JSON.stringify(body));
    });
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    return {
      status: response.statusCode, body: JSON.parse(Buffer.concat(chunks)),
      cookie: response.headers['set-cookie']?.[0] ?? null,
    };
  }

  async function unlock() {
    const response = await request('unlock', {code});
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {unlocked: true});
    assert.ok(response.cookie?.includes('; HttpOnly; SameSite=Strict; Path=/'));
    const cookie = response.cookie.split(';', 1)[0];
    return (path, body = {}, headers = {}) => request(path, body, {Cookie: cookie, ...headers});
  }

  return {
    cached, calls, inserted, receipts, request, unlock,
    dropNextResponse: () => { dropResponse = true; },
    setState: next => { state = next; },
  };
}

test('bridge requires the configured host, a valid session and same-origin API requests', async t => {
  const {calls, request, unlock} = await fixture(t);
  const delivery = {id: randomUUID(), previousId: null, text: '禁止投递'};
  for (const [path, body, headers, status, error] of [
    ['unlock', {code: 'incorrect'}, {}, 401, 'BAD_CODE'],
    ['send', delivery, {}, 401, 'LOCKED'],
    ['send', delivery, {Cookie: 'unrelated=invalid'}, 401, 'LOCKED'],
  ]) {
    assert.deepEqual(await request(path, body, headers), {status, body: {error}, cookie: null});
  }

  const api = await unlock();
  for (const [headers, error] of [
    [{Host: 'example.invalid'}, 'HOST_DENIED'],
    [{Origin: 'http://example.invalid'}, 'ORIGIN_DENIED'],
    [{Origin: ''}, 'ORIGIN_DENIED'],
    [{'Sec-Fetch-Site': 'cross-site'}, 'ORIGIN_DENIED'],
  ]) {
    assert.deepEqual(await api('send', delivery, headers), {
      status: 403, body: {error}, cookie: null,
    });
  }
  assert.deepEqual(calls, []);
  const health = await api('status');
  assert.equal(health.status, 200);
  assert.equal(health.body.ready, true);
  assert.equal(health.body.delivery, null);
  assert.deepEqual(calls.map(({envelope}) => [envelope.method, envelope.path]), [['GET', '/v1/health']]);
});

test('bridge sends consecutive deliveries and exact retry does not write twice', async t => {
  const {calls, inserted, unlock} = await fixture(t);
  const api = await unlock();
  const bindingId = randomUUID();
  const first = {id: randomUUID(), bindingId, previousId: null, text: '你好, bridge 🧪\n**Markdown**'};
  const second = {id: randomUUID(), bindingId, previousId: first.id, text: '第二段'};
  for (const [index, input] of [first, second].entries()) {
    const sent = await api('send', input);
    assert.equal(sent.status, 200);
    const {receiptId} = sent.body.delivery;
    assert.ok(receiptId);
    assert.deepEqual(sent.body.delivery, {
      id: input.id, sequence: index + 1, state: 'applied', http: 202, receiptId,
    });
    const {method, path, body} = calls[index].envelope;
    assert.equal(method, 'POST');
    assert.equal(path, segments);
    assert.equal(body.deliveryId, input.id);
    assert.equal(body.bindingId, bindingId);
    assert.equal(body.sequence, index + 1);
    assert.equal(body.payload, input.text);
    assert.equal(body.payloadHash, createHash('sha256').update(input.text, 'utf8').digest('hex'));
  }

  const repeatedClick = await api('send', second);
  assert.equal(repeatedClick.body.delivery.id, second.id);
  assert.equal(calls.length, 2);
  const changedBinding = await api('send', {...second, bindingId: randomUUID()});
  assert.equal(changedBinding.status, 409);
  assert.equal(changedBinding.body.error, 'ID_CONFLICT');
  assert.equal(calls.length, 2);

  const retry = await api('retry', {id: second.id});
  assert.equal(retry.status, 200);
  assert.equal(retry.body.check, 'duplicate');
  assert.deepEqual(retry.body.delivery, {...repeatedClick.body.delivery, http: 200});
  assert.equal(calls.length, 4);
  assert.equal(calls[2].envelope.method, 'GET');
  assert.equal(calls[2].envelope.path, segments + '/' + second.id);
  assert.deepEqual(calls[3].raw, calls[1].raw);
  assert.deepEqual(inserted, [first.text, second.text]);
});

test('lost upstream response blocks new sends and retries until lookup finds the receipt', async t => {
  const {calls, dropNextResponse, inserted, receipts, unlock} = await fixture(t);
  const api = await unlock();
  const first = {id: randomUUID(), previousId: null, text: '回执丢失'};
  const next = {id: randomUUID(), previousId: first.id, text: '查到回执后发送'};
  dropNextResponse();
  const lost = await api('send', first);
  assert.equal(lost.status, 200);
  assert.deepEqual(lost.body.delivery, {
    id: first.id, sequence: 1, state: 'unknown', http: null, code: 'RESULT_UNKNOWN',
  });
  assert.deepEqual(inserted, [first.text]);

  for (const [path, body] of [['send', next], ['retry', {id: first.id}]]) {
    const blocked = await api(path, body);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error, 'UNRESOLVED');
    assert.deepEqual(blocked.body.delivery, lost.body.delivery);
  }
  assert.equal(calls.length, 1);

  const lookup = await api('lookup', {id: first.id});
  assert.equal(lookup.status, 200);
  assert.equal(lookup.body.check, 'found');
  const {receiptId, state, applyStatus} = receipts.get(first.id).receipt;
  assert.equal(state, 'APPLIED');
  assert.equal(applyStatus, 'PROVED');
  assert.deepEqual(lookup.body.delivery, {id: first.id, sequence: 1, state: 'applied', http: 200, receiptId});
  assert.equal(calls[1].envelope.method, 'GET');
  assert.equal(calls[1].envelope.path, segments + '/' + first.id);
  const sent = await api('send', next);
  assert.equal(sent.body.delivery.state, 'applied');
  assert.equal(sent.body.delivery.sequence, 2);
  assert.deepEqual(inserted, [first.text, next.text]);
});

test('paused and unbound receivers distinguish rejection from caching', async t => {
  const {cached, inserted, setState, unlock} = await fixture(t);
  const api = await unlock();
  setState('paused');
  assert.equal((await api('status')).body.ready, false);
  const first = {id: randomUUID(), previousId: null, text: '暂停时拒绝'};
  const paused = await api('send', first);
  assert.equal(paused.status, 200);
  assert.deepEqual(paused.body.delivery, {
    id: first.id, sequence: 1, state: 'rejected', http: 503, code: 'PAUSED',
  });
  assert.deepEqual(cached, []);

  setState('unbound');
  const second = {id: randomUUID(), previousId: first.id, text: '未绑定时缓存'};
  const sent = await api('send', second);
  assert.equal(sent.status, 200);
  const {receiptId} = sent.body.delivery;
  assert.ok(receiptId);
  assert.deepEqual(sent.body.delivery, {
    id: second.id, sequence: 2, state: 'cached', http: 202, receiptId,
  });
  const lookup = await api('lookup', {id: second.id});
  assert.equal(lookup.body.check, 'found');
  assert.deepEqual(lookup.body.delivery, {...sent.body.delivery, http: 200});
  assert.deepEqual(cached, [second.text]);
  assert.deepEqual(inserted, []);
});
