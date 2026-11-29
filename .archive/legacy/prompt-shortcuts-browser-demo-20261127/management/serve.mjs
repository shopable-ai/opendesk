import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

process.umask(0o077);
const here = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));
const asset = (name) => fs.readFileSync(path.join(here, 'v13', name), 'utf8');
const domainSource = asset('tool.js');
const startSchema = domainSource.indexOf('const own=');
const endSchema = domainSource.indexOf('const clamp=');
if (startSchema < 0 || endSchema <= startSchema) throw new Error('Unrecognized v13 validators');
const schema = domainSource.slice(startSchema, endSchema);
const source = asset('manager.js');
const entryPoint = "  onClick('check', hello);";
const pageOpen = '    void hello();';
if (source.split(entryPoint).length !== 2 || source.split(pageOpen).length !== 2) throw new Error('Unrecognized v13 entry');
const bootstrap = "  async function openFixture() {\n" +
  "    if (state.busy || state.grant) return;\n" +
  "    await work('opening', async (epoch) => {\n" +
  "      const reply = await api('hello', {}, '');\n" +
  "      const capabilities = negotiatedCapabilities(reply);\n" +
  "      if (!capabilities || epoch !== state.epoch) { notify('unavailable', true); return; }\n" +
  "      let slot = sessionStorage.getItem('synthetic-slot');\n" +
  "      if (!slot) { slot = crypto.randomUUID(); sessionStorage.setItem('synthetic-slot', slot); }\n" +
  "      state.hello = { canApply: false, capabilities };\n" +
  "      state.grant = slot; state.permission = 'write'; state.displayLabel = slot.slice(0, 6).toUpperCase();\n" +
  "      const loaded = await loadSnapshot();\n" +
  "      if (epoch !== state.epoch) return;\n" +
  "      await loadDraft();\n" +
  "      if (epoch !== state.epoch) return;\n" +
  "      if (state.pending) notify('unknown', true); else if (loaded && !readinessNotice()) notify('ready');\n" +
  "      if (loaded) $('heading').focus();\n" +
  "      scheduleStatus(); void updatePresentation(false);\n" +
  "    });\n" +
  "  }\n  onClick('check', openFixture);";
const managerJs = source.replace(entryPoint, bootstrap).replace(pageOpen, '    void openFixture();');
const build = createHash('sha256').update(managerJs).digest('hex');
const managerHtml = asset('manager.html').replace('data-build=""', 'data-build="' + build + '"')
  .replace('<main>', '<main><p class="notice">合成库演示 · Synthetic library demo</p>')
  .replace('id="apply"', 'id="apply" hidden').replace('id="lock"', 'id="lock" hidden')
  .replace('data-t="applyHelp"', 'hidden data-t="applyHelp"');
const managerCss = asset('manager.css');
const routes = new Map([['/manager', ['text/html', managerHtml]], ['/manager.js', ['text/javascript', managerJs]],
  ['/manager.css', ['text/css', managerCss]]]);

// A fresh fixture per service. No path argument, environment lookup, or migration.
const run = fs.mkdtempSync(path.join(here, 'run.'));
const root = path.join(run, 'library');
const display = path.join(run, 'display');
fs.mkdirSync(root); fs.mkdirSync(display);
const target = path.join(root, 'library.json');
const displaySource = path.join(display, 'presentation.json');
const ident = (name) => { const s = fs.lstatSync(name); return s.isDirectory() && fs.realpathSync(name) === name ? s.dev + ':' + s.ino : null; };
const runId = ident(run), libId = ident(root), displayId = ident(display);
function selected() { try { return !!(runId && libId && displayId && ident(run) === runId && ident(root) === libId && ident(display) === displayId); } catch { return false; } }
const failure = (code) => Object.assign(new Error(code), { code });
const locks = new Set();
function scoped(name, missingOK = false) {
  if (typeof name !== 'string' || path.resolve(name) !== name || !(name === root || name.startsWith(root + '/') || name === display || name.startsWith(display + '/')) || !selected()) throw failure('SELECTION_CHANGED');
  let p = name;
  let result;
  while (p !== run) {
    try {
      const s = fs.lstatSync(p);
      if (!(s.isDirectory() || s.isFile() && s.nlink === 1) || (p !== name && !s.isDirectory())) throw failure('SELECTION_CHANGED');
      if (p === name) result = s;
    } catch (e) { if (!missingOK || e.code !== 'ENOENT') throw e; }
    p = path.dirname(p);
  }
  return result;
}
const writeNew = (name, content) => {
  scoped(name, true);
  const fd = fs.openSync(name, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
};
function readBytes(fd, max) {
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > max) throw failure('FILE_TOO_LARGE');
  const out = Buffer.alloc(stat.size);
  let offset = 0;
  while (offset < out.length) {
    const count = fs.readSync(fd, out, offset, out.length - offset, offset);
    if (!count) throw failure('READ_CHANGED');
    offset += count;
  }
  if (fs.fstatSync(fd).size !== stat.size) throw failure('READ_CHANGED');
  return Uint8Array.from(out).buffer;
}
const decode = (data) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
const File = {
  join: path.join, exists: (name) => !!scoped(name, true),
  realPath: (name) => { scoped(name); return fs.realpathSync(name); },
  stat(name) { const stat = scoped(name, true); return stat ? { type: stat.isFile() ? 'file' : 'directory' } : null; },
  ensureDir(name) { scoped(name, true); fs.mkdirSync(name, { recursive: true, mode: 0o700 }); scoped(name); },
  listDir(name) { scoped(name); return fs.readdirSync(name); },
  remove(name) { scoped(name); fs.unlinkSync(name); },
  move(from, to) { scoped(from); scoped(to, true); fs.renameSync(from, to); },
  writeNew,
  open(name, mode) {
    if (mode !== 'r' && mode !== 'a') throw failure('FILE_MODE');
    scoped(name, mode === 'a');
    const flag = mode === 'r' ? fs.constants.O_RDONLY : fs.constants.O_APPEND | fs.constants.O_WRONLY | fs.constants.O_CREAT;
    const fd = fs.openSync(name, flag | fs.constants.O_NOFOLLOW, 0o600);
    let owns = false, closed = false;
    return {
      tryLock() { if (locks.has(name)) return false; locks.add(name); owns = true; return true; },
      readBytes: (max) => readBytes(fd, max), read: (max) => decode(readBytes(fd, max)),
      write: (text) => fs.writeSync(fd, text), truncate: (length) => fs.ftruncateSync(fd, length), sync: () => fs.fsyncSync(fd),
      close() { if (closed) return; closed = true; try { fs.closeSync(fd); } finally { if (owns) locks.delete(name); } },
    };
  },
  readJSON(name, { maxBytes }) {
    if (!scoped(name, true)) throw failure('FILE_NOT_FOUND');
    const handle = File.open(name, 'r');
    try { const data = handle.read(maxBytes); try { return JSON.parse(data); } catch { throw failure('JSON_PARSE_FAILED'); } }
    finally { handle.close(); }
  },
  writeJSON(name, value, { maxBytes }) {
    const content = JSON.stringify(value);
    if (Buffer.byteLength(content) > maxBytes) throw failure('FILE_TOO_LARGE');
    const temp = name + '.' + randomUUID() + '.tmp';
    writeNew(temp, content);
    try { File.move(temp, name); } finally { if (File.exists(temp)) File.remove(temp); }
  },
};
const context = vm.createContext({ File, path, URL, ArrayBuffer, TextEncoder, TextDecoder,
  crypto: { randomUUID }, setTimeout, clearTimeout });
vm.runInContext([asset('lock.js'), asset('storage.js'), schema,
  'this.contract={verified,empty,importBackup,exportBackup,validateLabel:value=>label(value,true)};',
  asset('browser-library.js'), asset('browser-presentation.js')].join('\n'), context, { filename: 'v13-domain.js' });
const contract = context.contract;
writeNew(target, JSON.stringify({ ...contract.empty(), prompts: [
  { id: 'ps_synth0001', body: '合成正文：列出三个重点。', name: '合成甲', label: '甲', enabled: true, order: 0 },
  { id: 'ps_synth0002', body: '合成正文：补充背景。', name: '合成乙', label: '乙', enabled: true, order: 1 },
] }, null, 2) + '\n');
writeNew(displaySource, JSON.stringify({ schema: 1, version: 1, notice: { title: '展示配置 v1', text: '仅影响演示页面。' },
  locales: { 'zh-CN': { heading: '合成提示词管理' }, 'en-US': { heading: 'Synthetic Prompt Manager' } } }, null, 2) + '\n');
const storage = await context.OpenDeskPromptStorage.initialize({ ...contract, userDataDir: root, migrateLegacy: false, holdSession: true });
const lock = context.OpenDeskPromptStorageLock.create({ file: target, lockPath: storage.lockPath, backupDir: path.join(root, 'lock-recovery') });
let current = storage.data, origin, library;
const transportOps = ['hello', 'apply', 'redeem', 'cancelPairing', 'status', 'end'];
const businessOps = ['snapshot', 'export', 'mutate', 'preview', 'draft', 'checkpoint', 'discard', 'reconcile', 'presentation', 'refreshPresentation'];
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const uuid = /^Bearer ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
async function bodyOf(req, max) {
  const length = Number(req.headers['content-length']);
  if (!Number.isInteger(length) || length < 2 || length > max) throw failure('INVALID_REQUEST');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try { return JSON.parse(decode(Buffer.concat(chunks))); } catch { throw failure('INVALID_REQUEST'); }
}
const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
  const send = (status, type, body) => res.writeHead(status, { 'content-type': type + '; charset=utf-8',
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin', 'content-security-policy': csp }).end(body);
  const json = (status, value) => send(status, 'application/json', JSON.stringify(value));
  const bad = (status, code) => json(status, { ok: false, code });
  if (!library) return bad(503, 'STARTING');
  if (req.headers.host !== new URL(origin).host) return bad(403, 'FORBIDDEN');
  if (req.method === 'GET' && routes.has(req.url)) return send(200, ...routes.get(req.url));
  const op = req.url.startsWith('/api/') ? req.url.slice(5) : '';
  if (!['hello', 'status', 'end', ...businessOps].includes(op)) return bad(404, 'NOT_FOUND');
  if (req.method !== 'POST') return bad(405, 'METHOD');
  if (req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin') return bad(403, 'FORBIDDEN');
  if (req.headers['content-type'] !== 'application/json') return bad(415, 'INVALID_REQUEST');
  if (req.headers['x-opendesk-protocol'] !== '1' || req.headers['x-opendesk-editor'] !== build) return bad(409, 'EDITOR_BUILD_MISMATCH');
  const slot = uuid.exec(req.headers.authorization)?.[1]; // Demo tab ID only. There is no native grant or product endpoint.
  if (op !== 'hello' && !slot) return bad(401, 'UNAUTHORIZED');
  try {
    const body = await bodyOf(req, op === 'preview' ? 1600000 : 65536);
    if (op === 'hello') return json(200, { ok: true, protocol: 1, build, canApply: false, capabilities: [...transportOps, ...businessOps] });
    if (op === 'status' || op === 'end') return json(200, { ok: true, permission: 'write' });
    const fence = (fn) => { if (!selected()) throw failure('SELECTION_CHANGED'); return fn(); };
    const result = await library.dispatch(op, body, { slot, permission: 'write', fence, replace: async (fn) => { fence(fn); return true; } });
    console.log(JSON.stringify({ event: op, action: body?.action, ok: result.ok, code: result.code, revision: result.revision }));
    return json(result.ok ? 200 : result.code === 'CONFLICT' ? 409 : 400, result);
  } catch (e) { return bad(400, e.code === 'INVALID_REQUEST' ? e.code : 'STORAGE_BLOCKED'); }
});
server.listen(0, '127.0.0.1', async () => {
  try {
    origin = 'http://127.0.0.1:' + server.address().port;
    const presentation = context.OpenDeskPromptBrowserPresentation.create({ source: origin + '/presentation.json',
      cachePath: path.join(display, 'cache'), dirname: path.dirname,
      request({ maxBytes }) {
        const file = File.open(displaySource, 'r');
        try { return { status: 200, data: file.readBytes(maxBytes) }; }
        finally { file.close(); }
      } });
    const api = context.OpenDeskPromptBrowserLibrary.create({ file: target, libraryDir: root, presentation,
      storage: { ...storage, ...contract, acquire: lock.acquire }, readCurrent: () => current, validateSelection: selected,
      retire() {}, async prepareProjection(value) { current = value; return (guard) => guard.show(async () => {}, async () => {}); },
    });
    const recovered = await api.recover();
    if (!recovered.ok) throw new Error('Fixture recovery: ' + recovered.code);
    library = api;
    console.log(JSON.stringify({ event: 'listening', url: origin + '/manager', pid: process.pid,
      run, target, displaySource, mode: 'synthetic-only', build }));
  } catch (error) { console.error(error); process.exitCode = 1; server.close(); }
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
server.once('close', () => storage.sessionLease.close());
