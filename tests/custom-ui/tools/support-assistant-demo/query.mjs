import {appendFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const question = 'APP里都有哪些类型的壁纸可以选？';
const lateQuestion = '动态壁纸和静态壁纸在哪里查看？';
const original = '【合成来源】APP 内提供动态、视差、视频循环和静态高清壁纸。具体以 APP 页面为准。';
const answerHash = createHash('sha256').update(JSON.stringify(original)).digest('hex');
const samples = new Map([
  [question, '您可以在 APP 内查看动态、视差、视频循环和静态高清壁纸。'],
  [lateQuestion, '【第二位客户的合成建议】请在 APP 内查看动态壁纸和静态高清壁纸。'],
]);

const [evidence, mode] = process.argv.slice(2);
if (!evidence || !['manual', 'replay'].includes(mode)) throw Error('Expected evidence directory and demo mode.');
const audit = (file, row) =>
  appendFileSync(join(evidence, file), JSON.stringify({at: new Date().toISOString(), ...row})+'\n');
const releaseFile = join(evidence, 'release-late');
const released = requestId => existsSync(releaseFile) && readFileSync(releaseFile, 'utf8').trim() === requestId;

const server = createServer(async (req, res) => {
  audit('ingress.jsonl', {method: req.method, path: req.url});
  if (req.method !== 'POST' || req.url !== '/api/query') return res.writeHead(404).end();
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    const payload = JSON.parse(Buffer.concat(chunks));
    const {request_id: requestId, product_slug: project, query, delivery_mode: delivery, channel} = payload;
    if (project !== 'synthetic-support' || !samples.has(query) || delivery !== 'draft' ||
        channel !== 'generic' || !/^ai-[0-9]+-[0-9]+$/.test(requestId)) return res.writeHead(400).end();
    audit('query-accepted.jsonl', {requestId, payload, answerHash});
    if (query === lateQuestion) {
      if (mode === 'manual') {
        await delay(8000);
      } else {
        const deadline = performance.now()+18000;
        while (!res.destroyed && !released(requestId) && performance.now() < deadline) await delay(50);
        if (res.destroyed) return;
        if (!released(requestId)) return res.writeHead(504).end();
      }
    }
    if (res.destroyed) return;
    res.on('finish', () => audit('query-responses.jsonl', {requestId, status: 200, providerCalls: 0}));
    res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({code: 0, message: 'synthetic fixture only', data: {
      request_id: requestId, product_slug: project, delivery_mode_applied: 'draft',
      delivery_status: 'draft_only', direct_reply_allowed: false,
      selected_answer_strategy: 'rag_raw', model_provider: 'none', model_call_counts: {total_provider_requests: 0},
      review_answer: samples.get(query), coverage: {status: 'full', locked_hits: [{
        status: 'hit', knowledge_id: 'synthetic-types', answer_hash: answerHash,
        source_original: original, source_question: 'APP 壁纸的可选类型',
      }]},
    }}));
  } catch {
    if (!res.destroyed) res.writeHead(400).end();
  }
});
server.listen(0, '127.0.0.1', () => writeFileSync(join(evidence, 'synthetic-ready.json'),
  JSON.stringify({pid: process.pid, port: server.address().port, host: '127.0.0.1', provider: 'none', question, lateQuestion})));
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
});
