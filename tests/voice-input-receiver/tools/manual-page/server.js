'use strict';

const {createHash, randomBytes, randomUUID, timingSafeEqual} = require('node:crypto');
const {closeSync, fstatSync, openSync, readFileSync} = require('node:fs');
const {Agent, createServer, request} = require('node:http');
const {networkInterfaces} = require('node:os');
const {join} = require('node:path');
const {parseArgs} = require('node:util');

const loopback = '127.0.0.1';
const segments = '/v1/voice-input/segments';
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const peerFields = ['senderId', 'targetDeviceId', 'pairingEpoch'];
const rejected = new Map([
  ['AUTHENTICATION_FAILED', 401], ['WEBHOOK_NOT_FOUND', 404], ['EPOCH_REVOKED', 403],
  ['TARGET_MISMATCH', 403], ['PAUSED', 503], ['BUSY', 429], ['BUFFER_FULL', 507],
  ['EDITOR_NOT_READY', 409], ['TARGET_UNAVAILABLE', 409], ['STALE_SEQUENCE', 409],
  ['ID_CONFLICT', 409], ['SESSION_FULL', 507], ['INVALID_REQUEST', 400],
  ['HASH_MISMATCH', 400], ['PAYLOAD_TOO_LARGE', 413], ['REQUEST_STOPPED', 503],
  ['REQUEST_BODY_TOO_LARGE', 413], ['REQUEST_EXPIRED_NOT_STARTED', 504],
]);

function matchesSecret(value, secret) {
  return typeof value === 'string' && value.length === secret.length &&
    timingSafeEqual(Buffer.from(value, 'utf16le'), Buffer.from(secret, 'utf16le'));
}

function readConfiguration(path) {
  const fd = openSync(path, 'r');
  let config;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) || stat.size > 4096) throw Error();
    config = JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
  const endpoint = new URL(config.url);
  const authorization = config.headers?.Authorization;
  if (config.transport !== 'loopback-webhook' || endpoint.protocol !== 'http:' ||
      endpoint.hostname !== loopback || !endpoint.port || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || !/^\/v1\/webhook\/[\w-]+$/.test(endpoint.pathname) ||
      typeof authorization !== 'string' || !/^Bearer [\w-]+$/.test(authorization) ||
      !peerFields.every(key => typeof config.peer?.[key] === 'string' && idPattern.test(config.peer[key])) ||
      !Number.isSafeInteger(config.nextSequence) || config.nextSequence < 1) throw Error();
  const peer = Object.fromEntries(peerFields.map(key => [key, config.peer[key]]));
  return {endpoint, authorization, peer, nextSequence: config.nextSequence};
}

function reply(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function jsonInput(req) {
  if (req.headers['content-type'] !== 'application/json') return null;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    bytes += chunk.length;
    if (bytes > 400000) {
      req.resume();
      return null;
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function startBridge(config, hosts, port) {
  const accessCode = randomBytes(12).toString('hex');
  const cookieName = 'voice_manual_' + randomBytes(6).toString('hex');
  const localAgent = new Agent({keepAlive: true});
  const files = {
    '/': [readFileSync(join(__dirname, 'index.html')), 'text/html; charset=utf-8'],
    '/page.js': [readFileSync(join(__dirname, 'page.js')), 'text/javascript; charset=utf-8'],
  };
  let nextSequence = config.nextSequence;
  const recent = new Map();
  let latest = null;
  let busy = false;

  function receiver(method, path, body) {
    const envelope = {method, path, senderId: config.peer.senderId, pairingEpoch: config.peer.pairingEpoch};
    if (body) envelope.body = body;
    const wire = JSON.stringify(envelope);
    const length = Buffer.byteLength(wire);
    if (length > 262144) return Promise.resolve({status: 413, body: {error: {code: 'REQUEST_BODY_TOO_LARGE'}}});
    return new Promise(resolve => {
      const unavailable = () => resolve({status: null, body: null});
      // A dedicated local agent keeps this request independent of proxy environment settings.
      const req = request(config.endpoint, {
        method: 'POST', agent: localAgent, signal: AbortSignal.timeout(12000),
        headers: {'Authorization': config.authorization, 'Content-Type': 'application/json', 'Content-Length': length},
      }, async response => {
        try {
          let bytes = 0;
          const chunks = [];
          for await (const chunk of response) {
            bytes += chunk.length;
            if (bytes > 4096) return unavailable();
            chunks.push(chunk);
          }
          resolve({status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8'))});
        } catch {
          unavailable();
        }
      });
      req.once('error', unavailable);
      req.end(wire);
    });
  }

  function result(attempt, response, query = false) {
    const {status, body} = response;
    const sameDelivery = body?.version === 1 && typeof body.receiptId === 'string' && idPattern.test(body.receiptId) &&
      [...peerFields, 'deliveryId', 'segmentId', 'sequence', 'payloadHash', 'bindingId']
        .every(key => body[key] === attempt.delivery[key]);
    if (sameDelivery) {
      const base = {http: status, receiptId: body.receiptId};
      if ((status === 200 || (!query && status === 202)) && body.revision === 2 &&
          body.state === 'APPLIED' && body.applyStatus === 'PROVED') return {...base, state: 'applied'};
      if ((status === 200 || (!query && status === 202)) && body.revision === 1 &&
          body.state === 'RECEIVED' && body.applyStatus === 'NOT_REQUESTED') {
        return {...base, state: 'cached', code: body.cacheReason};
      }
      if (status === (query ? 200 : 503) && body.revision === 2 &&
          body.state === 'UNKNOWN' && body.applyStatus === 'UNCONFIRMED') {
        return {...base, state: 'unknown', code: 'UNCONFIRMED'};
      }
    }
    const code = body?.error?.code;
    if (rejected.has(code) && rejected.get(code) === status) return {state: 'rejected', http: status, code};
    return {state: 'unknown', http: status, code: 'RESULT_UNKNOWN'};
  }

  function view(check, attempt = latest) {
    const delivery = attempt && {
      id: attempt.delivery.deliveryId, sequence: attempt.delivery.sequence, ...attempt.result,
    };
    return {delivery, busy, check, latestId: latest?.delivery.deliveryId ?? null,
      blocked: busy || latest?.result.state === 'unknown'};
  }

  async function operate(path, body) {
    if (path === '/api/status') {
      const health = await receiver('GET', '/v1/health');
      const authenticated = health.status === 200 && health.body?.version === 1 &&
        peerFields.every(key => health.body[key] === config.peer[key]) && typeof health.body.applyReady === 'boolean';
      return [200, {...view(), ready: authenticated ? (health.body.receiveReady ?? health.body.applyReady) : null,
        bindingId: authenticated && idPattern.test(health.body.bindingId) ? health.body.bindingId : null}];
    }
    if (busy) return [409, {error: 'BUSY', ...view()}];
    if (path === '/api/send') {
      const payload = body.text;
      if (typeof body.id !== 'string' || !idPattern.test(body.id) || typeof payload !== 'string' ||
          !payload || !payload.isWellFormed() || payload.includes('\0') || Buffer.byteLength(payload) > 65536 ||
          (body.bindingId != null && (typeof body.bindingId !== 'string' || !idPattern.test(body.bindingId)))) {
        return [400, {error: 'INVALID_TEXT', ...view()}];
      }
      const hash = createHash('sha256').update(payload).digest('hex');
      const previous = recent.get(body.id);
      if (previous) return previous.delivery.payloadHash === hash && previous.delivery.bindingId === (body.bindingId ?? undefined)
        ? [200, view(undefined, previous)] : [409, {error: 'ID_CONFLICT', ...view()}];
      if (body.previousId !== (latest?.delivery.deliveryId ?? null)) return [409, {error: 'CHANGED', ...view()}];
      if (latest?.result.state === 'unknown') return [409, {error: 'UNRESOLVED', ...view()}];
      const delivery = {
        version: 1, deliveryId: body.id, segmentId: randomUUID(), ...config.peer, sequence: nextSequence++,
        ...(body.bindingId ? {bindingId: body.bindingId} : {}),
        kind: 'segment', formatVersion: 1, payload, payloadHash: hash,
      };
      if (latest) delete latest.delivery.payload;
      latest = {delivery, result: {state: 'pending'}};
      recent.set(delivery.deliveryId, latest);
      if (recent.size > 128) recent.delete(recent.keys().next().value);
      busy = true;
      try {
        latest.result = result(latest, await receiver('POST', segments, delivery));
      } finally {
        busy = false;
      }
      return [200, view()];
    }
    const attempt = recent.get(body.id);
    if (!attempt) return [409, {error: 'NO_DELIVERY', ...view()}];
    if (path === '/api/retry' && (attempt !== latest || !['applied', 'cached'].includes(attempt.result.state))) {
      return [409, {error: 'UNRESOLVED', ...view()}];
    }
    let check;
    busy = true;
    try {
      const query = await receiver('GET', segments + '/' + attempt.delivery.deliveryId);
      const found = result(attempt, query, true);
      check = query.status === 404 && query.body?.error?.code === 'NOT_FOUND' ? 'missing' : 'unavailable';
      if (found.receiptId) {
        attempt.result = found;
        check = 'found';
        if (path === '/api/retry' && ['applied', 'cached'].includes(found.state)) {
          const replay = result(attempt, await receiver('POST', segments, attempt.delivery));
          check = replay.http === 200 && replay.receiptId === found.receiptId && replay.state === found.state
            ? 'duplicate' : 'unavailable';
        }
      }
    } finally {
      busy = false;
    }
    return [200, view(check, attempt)];
  }

  const apiPaths = new Set(['/api/unlock', '/api/status', '/api/send', '/api/lookup', '/api/retry']);
  const servers = hosts.map(host => {
    const authority = host + ':' + port;
    const session = randomBytes(24).toString('hex');
    return createServer({headersTimeout: 5000, requestTimeout: 15000}, async (req, res) => {
      if (req.headers.host !== authority) return reply(res, 403, {error: 'HOST_DENIED'});
      if (req.method === 'GET' && Object.hasOwn(files, req.url)) return reply(res, 200, ...files[req.url]);
      if (req.method !== 'POST' || !apiPaths.has(req.url)) return reply(res, 404, {error: 'NOT_FOUND'});
      const site = req.headers['sec-fetch-site'];
      if (req.headers.origin !== 'http://' + authority || (site && site !== 'same-origin')) {
        return reply(res, 403, {error: 'ORIGIN_DENIED'});
      }
      const unlocking = req.url === '/api/unlock';
      if (!unlocking && !req.headers.cookie?.split(/;\s*/).some(cookie => matchesSecret(cookie, cookieName + '=' + session))) {
        return reply(res, 401, {error: 'LOCKED'});
      }
      try {
        const body = await jsonInput(req);
        if (!body) return reply(res, 400, {error: 'INVALID_JSON'});
        if (unlocking) {
          if (!matchesSecret(body.code, accessCode)) return reply(res, 401, {error: 'BAD_CODE'});
          res.setHeader('Set-Cookie', cookieName + '=' + session + '; HttpOnly; SameSite=Strict; Path=/');
          return reply(res, 200, {unlocked: true});
        }
        reply(res, ...await operate(req.url, body));
      } catch {
        if (!res.destroyed && !res.headersSent) reply(res, 500, {error: 'UNAVAILABLE'});
      }
    });
  });
  return Promise.all(servers.map((server, i) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, hosts[i], resolve);
  }))).then(() => {
    hosts.forEach(host => console.log('浏览器地址 http://' + host + ':' + port + '/'));
    console.log('本轮网页访问码 ' + accessCode);
    console.log('按 Ctrl+C 停止手测页。');
  }).catch(() => {
    console.error('启动失败，请检查所选地址和端口。');
    process.exit(1);
  });
}

try {
  const {values} = parseArgs({options: {
    config: {type: 'string'}, lan: {type: 'string'}, port: {type: 'string', default: '8765'},
  }});
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || String(port) !== values.port) throw Error();
  const hosts = [loopback];
  if (values.lan !== undefined) {
    const lan = values.lan;
    const privateIp = /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.)/;
    const assigned = Object.values(networkInterfaces()).flat()
      .some(entry => entry.family === 'IPv4' && !entry.internal && entry.address === lan);
    if (!privateIp.test(lan) || !assigned) throw Error();
    hosts.push(lan);
  }
  startBridge(readConfiguration(values.config), hosts, port);
} catch {
  console.error('请提供 mode 600 的本机接收器配置。--port 须为 1024–65535，--lan 须为本机已分配的私有 IPv4。');
  process.exitCode = 1;
}
