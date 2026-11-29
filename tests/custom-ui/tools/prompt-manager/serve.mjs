import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.argv[2] ?? '0');
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('用法：node serve.mjs [端口，0 为自动] [fixture 状态文件]');
const state = resolve(process.argv[3] ?? '.runtime/tests/prompt-manager/fixture-mode');
await mkdir(dirname(state), { recursive: true });
const relative = path => fileURLToPath(new URL(path, import.meta.url));
const manager = relative('../../../../examples/custom-ui/codex-prompt-shortcuts/assets/manager.html');
const fixtures = new Map(await Promise.all(['v1', 'v2'].map(async key => [key,
  await readFile(relative('../../fixtures/prompt-manager/' + key + '.json'))])));
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }).end(); return; }
    const target = new URL(req.url, 'http://127.0.0.1');
    if (target.pathname === '/manager.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp }).end(await readFile(manager));
      return;
    }
    if (req.url !== '/presentation.json') { res.writeHead(404).end(); return; }
    let mode = 'v1';
    try { mode = (await readFile(state, 'utf8')).trim(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    console.log(JSON.stringify({ path: req.url, mode, at: new Date().toISOString() }));
    if (mode === 'timeout') {
      const timer = setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end(fixtures.get('v2')), 4000);
      res.once('close', () => clearTimeout(timer));
      return;
    }
    if (mode === 'redirect') {
      res.writeHead(302, { Location: 'http://localhost:' + server.address().port + '/presentation.json' }).end();
      return;
    }
    const broken = {
      invalid: '{"schema":1,"version":"three","notice":null}',
      untrusted: '{"schema":1,"version":3,"notice":null,"html":"/manager.html","sha256":"untrusted"}',
      conflict: '{"schema":1,"version":2,"notice":null}',
      malformed: '{"schema":1,',
      oversized: ' '.repeat(8193),
    };
    if (fixtures.has(mode) || Object.hasOwn(broken, mode)) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(fixtures.get(mode) ?? broken[mode]);
    } else res.writeHead(503).end();
  } catch (error) {
    console.error('fixture error:', error.code || error.name);
    res.destroy();
  }
});
server.listen(port, '127.0.0.1', () => {
  const origin = 'http://127.0.0.1:' + server.address().port;
  console.log(JSON.stringify({ origin, state, preview: origin + '/manager.html', source: origin + '/presentation.json' }));
});
