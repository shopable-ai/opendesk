import { createServer } from 'node:http';
import { constants, lstatSync, openSync, closeSync, readFileSync, writeFileSync, fsyncSync, renameSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

process.umask(0o077);
const fixture = new URL('./fixture.json', import.meta.url);
const template = readFileSync(new URL('./manager.html', import.meta.url), 'utf8');
const limit = 32768;
function validBody(body) {
  return typeof body === 'string' && body.trim() && body.length <= 4096 && !body.includes('\r') && !body.includes('\0') && body.isWellFormed();
}
function readFixture() {
  const stat = lstatSync(fixture);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('Invalid fixture file');
  const fd = openSync(fixture, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const data = JSON.parse(readFileSync(fd, 'utf8'));
    if (data.id !== 'demo-prompt' || data.title !== '合成提示词' || !validBody(data.body)) throw new Error('Invalid synthetic fixture');
    return data;
  } finally { closeSync(fd); }
}
function saveFixture(body) {
  const previous = readFixture();
  const tmp = new URL('./fixture.' + randomBytes(12).toString('hex') + '.tmp', import.meta.url);
  const fd = openSync(tmp, 'wx', 0o600);
  let renamed = false;
  try {
    try {
      writeFileSync(fd, JSON.stringify({ ...previous, body }, null, 2) + '\n');
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(tmp, fixture);
    renamed = true;
  } finally { if (!renamed) unlinkSync(tmp); }
  const saved = readFixture();
  if (saved.body !== body) throw new Error('Readback mismatch');
  return saved;
}

readFixture();
let host, origin;
const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
  const send = (code, value, type = 'application/json; charset=utf-8', headers = {}) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', ...headers });
    res.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
  };
  if (req.headers.host !== host) return send(403, { error: 'Wrong host' });
  if (req.url !== '/manager') return send(404, { error: 'Not found' });
  try {
    if (req.method === 'GET') {
      const nonce = randomBytes(18).toString('base64');
      const html = template.replaceAll('__NONCE__', nonce).replace('__BODY__', () => readFixture().body.replaceAll('&', '&amp;').replaceAll('<', '&lt;'));
      return send(200, html, 'text/html; charset=utf-8', {
        'content-security-policy': "default-src 'none'; img-src data:; connect-src 'self'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
      });
    }
    if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
    if (req.headers.origin !== origin) return send(403, { error: 'Wrong origin' });
    if (req.headers['content-type'] !== 'application/json') return send(415, { error: 'JSON required' });
    const size = Number(req.headers['content-length']);
    if (!Number.isInteger(size) || size < 1 || size > limit) return send(413, { error: 'Invalid request size' });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let edit;
    try { edit = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
    catch { return send(400, { error: 'Invalid JSON' }); }
    if (!edit || Object.keys(edit).length !== 1 || !validBody(edit.body)) return send(422, { error: 'Invalid body' });
    const saved = saveFixture(edit.body);
    send(200, { body: saved.body });
    console.log(JSON.stringify({ event: 'saved-and-read-back', bytes: Buffer.byteLength(saved.body) }));
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent && !res.destroyed) send(500, { error: 'Fixture update could not be confirmed' });
  }
});
server.listen(0, '127.0.0.1', () => {
  host = '127.0.0.1:' + server.address().port;
  origin = 'http://' + host;
  console.log(JSON.stringify({ event: 'listening', url: origin + '/manager', pid: process.pid }));
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
