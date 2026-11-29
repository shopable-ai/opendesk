const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');

const root = resolve(__dirname, '../..');

async function waitFor(read, label) {
  const deadline = performance.now()+5000;
  while (performance.now() < deadline) {
    const value = read();
    if (value) return value;
    await delay(25);
  }
  assert.fail('Timed out: '+label);
}

test('synthetic demo responses satisfy the shipped adapter and release only the held request', {timeout: 12000}, async t => {
  const base = join(root, '.runtime/tests/ai-customer-support');
  mkdirSync(base, {recursive: true});
  const run = mkdtempSync(join(base, 'synthetic-demo-http-test.'));
  const fixture = spawn(process.execPath, [join(__dirname, 'tools/support-assistant-demo/query.mjs'), run, 'replay'],
    {stdio: ['ignore', 'ignore', 'inherit']});
  const exited = once(fixture, 'exit');
  t.after(async () => {
    fixture.kill('SIGTERM');
    assert.deepEqual(await exited, [0, null]);
  });
  const path = name => join(run, name);
  const ready = await waitFor(() => existsSync(path('synthetic-ready.json')) &&
    JSON.parse(readFileSync(path('synthetic-ready.json'), 'utf8')), 'loopback listening');
  assert.equal(ready.host, '127.0.0.1');
  assert.equal(ready.provider, 'none');
  const context = {TextEncoder};
  runInNewContext(readFileSync(join(root, 'examples/ai-customer-support/desktop/query-api-adapter.js'), 'utf8'), context);
  const adapter = context.OpenDeskSupportQueryAPI;
  const config = adapter.config({port: ready.port, projectId: 'synthetic-support', modelProvider: 'auto'});
  const call = async (ctx, project) => {
    const payload = adapter.request(config, ctx);
    if (project) payload.product_slug = project;
    const response = await fetch(config.url, {method: 'POST', body: JSON.stringify(payload), signal: AbortSignal.timeout(6000)});
    return {status: response.status, data: response.ok ? await response.json() : null};
  };
  const first = {requestId: 'ai-1-1', question: ready.question};
  const firstHTTP = await call(first);
  const candidate = adapter.convert(config, first, firstHTTP);
  assert.equal(candidate.status, 'ready');
  assert.equal(candidate.candidates.length, 1);
  assert.equal(candidate.evidencePack.coverage, 'full');
  assert.match(candidate.evidencePack.items[0].source.text, /以 APP 页面为准/);
  assert.equal(firstHTTP.data.data.model_call_counts.total_provider_requests, 0);
  assert.equal((await call(first, 'different-project')).status, 400);
  assert.equal((await call({...first, question: 'unlisted test input'})).status, 400);

  writeFileSync(path('release-late'), first.requestId);
  const second = {requestId: 'ai-1-2', question: ready.lateQuestion};
  const held = call(second);
  // The second request is accepted but cannot respond using the first ID.
  await waitFor(() => readFileSync(path('query-accepted.jsonl'), 'utf8').includes(second.requestId), 'second ingress');
  assert(!readFileSync(path('query-responses.jsonl'), 'utf8').includes(second.requestId));
  writeFileSync(path('release-late'), second.requestId);
  const late = adapter.convert(config, second, await held);
  assert.equal(late.status, 'ready');
  assert.equal(late.requestId, second.requestId);
});
