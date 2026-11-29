'use strict';

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const {promisify} = require('node:util');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '../..');
const modulePath = path.join(repo, 'examples/custom-ui/codex-prompt-shortcuts/presentation.js');
const api = require(modulePath);
const exampleSource = 'http://127.0.0.1:53212/presentation.json';
const notice = {title: '联调："第二版"', text: '一行\n二行 👋 <b>纯文本</b>'};
const body = (version, display = null) => JSON.stringify({schema: 1, version, notice: display});
const reply = (text, status = 200) => ({status, data: new TextEncoder().encode(text).buffer});

function cacheFixture() {
  const records = new Map(), locked = new Set(), writes = [];
  const hooks = {};
  const file = {
    ensureDir() {},
    open(target, mode) {
      assert.equal(mode, 'a');
      let held = false;
      return {
        tryLock() {
          if (locked.has(target)) return false;
          locked.add(target);
          return held = true;
        },
        close() { if (held) locked.delete(target); },
      };
    },
    async readJSON(target) {
      if (!records.has(target)) throw Object.assign(new Error('missing'), {code: 'FILE_NOT_FOUND'});
      return structuredClone(records.get(target));
    },
    async writeJSON(target, record, options) {
      assert.ok(locked.has(target + '.lock'));
      assert.equal(options.createDirs, false);
      if (hooks.write) return hooks.write(target, record);
      writes.push(target);
      records.set(target, structuredClone(record));
    },
  };
  const options = {file, dirname: path.dirname, cachePath: '/synthetic/manager-presentation.json', source: exampleSource};
  return {options, records, writes, hooks, locked};
}

test('Goja-style global reads only the explicit environment key; no unsafe fallback transport', async () => {
  let calls = 0;
  const fixture = cacheFixture();
  const vmContext = vm.createContext({Execution: {env: {[api.sourceEnv]: exampleSource}},
    http: {request() { calls++; }}, File: fixture.options.file, path});
  vm.runInContext(await fs.readFile(modulePath, 'utf8'), vmContext);
  const globalAPI = vmContext.OpenDeskPromptPresentation;
  const configured = globalAPI.create({cachePath: fixture.options.cachePath});
  assert.equal(configured.current().source, exampleSource);
  assert.equal((await configured.start()).status, 'bundled');
  assert.equal((await configured.check()).status, 'transport-unavailable');
  assert.equal(calls, 0);

  const disabled = globalAPI.create({source: '', cachePath: fixture.options.cachePath});
  assert.strictEqual(await disabled.check(), globalAPI.defaults);
  assert.deepEqual(api.defaults, {version: 0, source: null, status: 'bundled', notice: null});
});

test('rejects all noncanonical sources before accessing the cache or transport', async () => {
  for (const source of [exampleSource + '?x=1', exampleSource + '#', exampleSource + '\n',
    'http://localhost:53212/presentation.json', 'http://127.0.0.2:53212/presentation.json',
    'http://127.1:53212/presentation.json', 'http://[::1]:53212/presentation.json',
    'http://user@127.0.0.1:53212/presentation.json', 'https://127.0.0.1:53212/presentation.json',
    'http://127.0.0.1/presentation.json', 'http://127.0.0.1:00080/presentation.json',
    'http://127.0.0.1:65536/presentation.json', 'http://127.0.0.1:0/presentation.json',
    'http://127.0.0.1:53212/%70resentation.json', 'http://127.0.0.1:53212/a/../presentation.json']) {
    let invoked = false;
    const fail = () => { invoked = true; };
    const instance = api.create({source, cachePath: '/unused', file: {readJSON: fail}, request: fail});
    assert.deepEqual(await instance.check(), {...api.defaults, status: 'invalid-source'}, source);
    assert.equal(invoked, false, source);
  }
});

test('corrupt, invalid or conflicting data cannot replace the last good revision', async () => {
  const f = cacheFixture();
  let result = reply(body(2, notice));
  const p = api.create({...f.options, request: async () => result});
  assert.equal((await p.check()).status, 'updated');
  assert.equal((await p.check()).status, 'unchanged');
  result = reply(body(2, notice) + '\n');
  assert.equal((await p.check()).status, 'version-conflict');
  result = reply(body(1));
  assert.equal((await p.check()).status, 'downgrade');

  const invalid = [reply('not JSON'), reply(body(3).replace('"schema":1', '"schema":2')),
    reply(body(3).replace('"version":3', '"version":2,"version":3')),
    reply(body(3).replace('"version":3', '"version":9007199254740993')),
    reply(body(1.5)), reply(body(0)), reply(body(3, {title: 'x', text: 'y', href: 'http://example.test'})),
    reply(body(3, {title: 'x', text: 2})), reply(body(3).replace('"notice":null', '"asset":"editor.html","notice":null')),
    reply(body(3) + ' '.repeat(8192)), reply(body(3), 404),
    {...reply(body(3)), data: Uint8Array.of(0xff).buffer}];
  for (result of invalid) {
    assert.deepEqual(await p.check(), {version: 2, source: exampleSource, status: 'invalid-response', notice});
  }
  assert.equal(f.writes.length, 1);
  const [cache] = f.writes;
  const saved = f.records.get(cache);
  f.records.set(cache, {...saved, version: 7});
  assert.equal((await api.create(f.options).start()).status, 'cache-error');
  f.records.set(cache, {...saved, source: 'http://127.0.0.1:53213/presentation.json'});
  assert.equal((await api.create(f.options).start()).version, 0);
});

test('validates persistence before applying and compares with a concurrent writer under a lock', async () => {
  const f = cacheFixture();
  let text = body(2, notice);
  const create = source => api.create({...f.options, source, request: () => reply(text)});
  const first = create(exampleSource), stale = create(exampleSource);
  await stale.start();
  await first.check();

  text = body(1);
  assert.deepEqual(await stale.check(), {version: 2, source: exampleSource, status: 'downgrade', notice});
  const other = create('http://127.0.0.1:53213/presentation.json');
  assert.equal((await other.start()).version, 0);
  assert.equal((await other.check()).version, 1);
  assert.equal((await create(exampleSource).start()).version, 2);
  assert.equal(f.records.size, 2);

  const [cache] = f.writes;
  text = body(3);
  f.locked.add(cache + '.lock');
  assert.equal((await first.check()).status, 'cache-error');
  assert.ok(f.locked.delete(cache + '.lock'));
  f.hooks.write = () => { throw new Error('disk full'); };
  assert.equal((await first.check()).version, 2);
  assert.equal(first.current().status, 'cache-error');
  f.hooks.write = () => {}; // Acknowledged write with divergent read-back.
  assert.equal((await first.check()).version, 2);
  assert.equal(first.current().status, 'cache-error');
  assert.equal(f.records.get(cache).version, 2);
  delete f.hooks.write;
  assert.equal((await first.check()).version, 3);
  assert.equal((await create(exampleSource).start()).version, 3);
  assert.equal(f.locked.size, 0);
});

async function listen(t, handle) {
  const server = http.createServer(handle);
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port;
}

// Test adapter. Never uses a local proxy or follows a redirect.
async function boundedRequest({url, timeout, maxBytes}) {
  const response = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(timeout)});
  const buffer = new Uint8Array(maxBytes);
  let size = 0;
  for await (const chunk of response.body) {
    if (chunk.length > maxBytes - size) throw new Error('response too large');
    buffer.set(chunk, size);
    size += chunk.length;
  }
  return {status: response.status, data: buffer.buffer.slice(0, size)};
}

test('loopback v1 → v2 with an injected transport, deduplication and failure recovery', async t => {
  const f = cacheFixture();
  let calls = 0, redirected = 0, mode = 'v1';
  const source = await listen(t, (req, res) => {
    if (req.url === '/redirect-target') { redirected++; return res.end(body(99)); }
    assert.equal(req.url, '/presentation.json');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    calls++;
    if (mode === 'timeout') return;
    if (mode === 'offline') return req.socket.destroy();
    if (mode === 'redirect') return res.writeHead(302, {Location: '/redirect-target'}).end();
    if (mode === 'large') return res.end(' '.repeat(8193));
    res.end(mode === 'v1' ? body(1) : body(2, notice));
  }) + '/presentation.json';
  const options = {...f.options, source, request: boundedRequest};
  const p = api.create(options);
  assert.deepEqual(await p.start(), {...api.defaults, source});
  assert.equal(calls, 0);
  const initial = p.check();
  assert.strictEqual(p.check(), initial);
  assert.equal((await initial).version, 1);
  assert.equal(calls, 1);
  mode = 'v2';
  assert.deepEqual(await p.check(), {version: 2, source, status: 'updated', notice});
  assert.strictEqual(await p.start(), p.current());
  assert.equal(calls, 2);
  for (const failure of ['redirect', 'large', 'timeout', 'offline']) {
    mode = failure;
    const status = failure === 'redirect' ? 'invalid-response' : 'request-failed';
    assert.deepEqual(await p.check(), {version: 2, source, status, notice}, failure);
  }
  assert.equal(redirected, 0);
  const restart = api.create(options);
  assert.deepEqual(await restart.start(), {version: 2, source, status: 'cached', notice});
  mode = 'v2';
  assert.equal((await restart.check()).status, 'unchanged');
  assert.equal(f.writes.length, 2);
});

async function verifyNative({modulePath, cachePath, probeURL}) {
  (0, eval)(File.read(modulePath));
  const options = {cachePath};
  const api = globalThis.OpenDeskPromptPresentation;
  const withoutTransport = await api.create(options).check();
  let counter = 0;
  const manager = api.create({...options, async request({url, timeout, maxBytes}) {
    // A unique destination under this test's privately created directory.
    const destination = cachePath + '-download-' + ++counter;
    try {
      const receipt = await http.download(url, {path: destination, timeout, maxBytes});
      const data = File.readBytes(destination);
      if (!receipt.committed || data.byteLength !== receipt.bytesWritten || data.byteLength > maxBytes) {
        throw new Error('download read-back mismatch');
      }
      return {status: receipt.status, data};
    } finally {
      if (File.exists(destination)) File.remove(destination);
    }
  }});
  const states = [await manager.start()];
  for (let i = 0; i < 4; i++) states.push(await manager.check());
  states.push(await api.create(options).start());
  const probe = await http.request({url: probeURL, timeout: 1000, responseType: 'text'});
  console.log('PRESENTATION_NATIVE ' + JSON.stringify({withoutTransport, states,
    probeStatus: probe.status, probeBytes: probe.data.length}));
}

test('optional native Goja smoke: download redirect policy, size limit and atomic cache round-trip',
  {skip: !process.env.OPENDESK_PRESENTATION_TEST_BIN}, async t => {
    let foreignHits = 0, checks = 0, sameOriginHits = 0;
    const foreign = await listen(t, (req, res) => { foreignHits++; res.end(body(99)); });
    const origin = await listen(t, (req, res) => {
      if (req.url === '/native-probe') return res.writeHead(302, {Location: '/oversized'}).end();
      if (req.url === '/oversized') return res.end(' '.repeat(8193));
      if (req.url === '/second-version') { sameOriginHits++; return res.end(body(2, notice)); }
      assert.equal(req.url, '/presentation.json');
      switch (++checks) {
        case 1: return res.end(body(1));
        case 2: return res.writeHead(302, {Location: '/second-version'}).end();
        case 3: return res.writeHead(302, {Location: foreign + '/foreign'}).end();
        default: return res.end(' '.repeat(8193));
      }
    });
    const source = origin + '/presentation.json';
    const parent = path.join(repo, '.runtime/tests/prompt-manager-presentation');
    await fs.mkdir(parent, {recursive: true});
    const run = await fs.mkdtemp(path.join(parent, 'goja-'));
    const script = path.join(run, 'verify.js');
    const options = {modulePath, cachePath: path.join(run, 'cache'), probeURL: origin + '/native-probe'};
    await fs.writeFile(script, 'await (' + verifyNative.toString() + ')(' + JSON.stringify(options) + ');\n');
    const result = await promisify(execFile)(path.resolve(repo, process.env.OPENDESK_PRESENTATION_TEST_BIN),
      ['-script', script, '-console-mode', 'script'],
      {cwd: repo, timeout: 15000, env: {...process.env, [api.sourceEnv]: source}});
    await fs.writeFile(path.join(run, 'native.log'), result.stdout + result.stderr);
    const marker = 'PRESENTATION_NATIVE ';
    const line = result.stdout.split('\n').find(row => row.includes(marker));
    assert.ok(line, result.stdout + result.stderr);
    const evidence = JSON.parse(line.slice(line.indexOf(marker) + marker.length));
    assert.deepEqual(evidence.withoutTransport, {...api.defaults, source, status: 'transport-unavailable'});
    assert.deepEqual(evidence.states, [
      {...api.defaults, source},
      {version: 1, source, status: 'updated', notice: null},
      {version: 2, source, status: 'updated', notice},
      {version: 2, source, status: 'request-failed', notice},
      {version: 2, source, status: 'request-failed', notice},
      {version: 2, source, status: 'cached', notice},
    ]);
    assert.equal(sameOriginHits, 1);
    assert.equal(foreignHits, 0);
    assert.equal(evidence.probeStatus, 200, 'buffered http.request follows redirects');
    assert.equal(evidence.probeBytes, 8193, 'buffered http.request cannot apply the smaller module cap');
    assert.equal((await fs.readdir(run)).some(name => name.includes('-download-')), false);
  });
