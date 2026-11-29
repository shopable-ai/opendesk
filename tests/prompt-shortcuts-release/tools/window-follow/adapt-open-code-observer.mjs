import { readFileSync } from 'node:fs';

const clock = 'macos-system-uptime-seconds';
const identifier = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(s);
const positive = n => Number.isSafeInteger(n) && n > 0;
const processID = p => positive(p?.pid) && p.pid > 1 && positive(p.birthUs);
const windowID = w => processID(w) && positive(w.id) && w.id <= 0xffffffff;
const interval = r => Number.isFinite(r?.t0) && r.t0 > 0 && Number.isFinite(r.t1) && r.t1 >= r.t0;
const key = (trial, r) => JSON.stringify([trial, r.t0, r.t1]);
const geometry = w => Array.isArray(w?.frame) && w.frame.length === 4 && w.frame.every(Number.isFinite) &&
  w.frame[2] > 0 && w.frame[3] > 0 && positive(w?.id) && w.id <= 0xffffffff;
const pickProcess = p => ({ pid: p.pid, birthUs: p.birthUs });
const pickWindow = w => ({ ...pickProcess(w), id: w.id });
const need = (condition, message) => { if (!condition) throw new Error(message); };
function json(text, where) {
  try { return JSON.parse(text); } catch { throw new Error('Invalid JSON in ' + where); }
}

function adapt(raw, verified) {
  need(identifier(verified?.bootId) && verified.clock === clock && Array.isArray(verified.rows), 'Invalid identity receipt');
  const pinned = new Map();
  for (const r of verified.rows) {
    need(identifier(r?.trial) && interval(r) && processID(r.front) && windowID(r.toolbarIdentity) && processID(r.observedTarget),
      'Invalid observer identity row');
    const id = key(r.trial, r);
    need(!pinned.has(id), 'Duplicate observer identity interval');
    pinned.set(id, r);
  }
  const rows = raw.split(/\r?\n/).filter(line => line.trim()).map((line, i) => {
    const context = 'Swift trace row ' + (i + 1);
    const r = json(line, context);
    need(identifier(r?.label) && interval(r) && positive(r.frontPID) &&
      [r.cgReadable, r.frontStable, r.focusedAXStable].every(x => typeof x === 'boolean') &&
      (r.target === null || geometry(r.target) && r.frontStable && r.focusedAXStable && r.cgReadable) &&
      (r.toolbar === null || geometry(r.toolbar) && r.cgReadable), 'Invalid ' + context);
    const id = key(r.label, r);
    const match = pinned.get(id);
    need(match && match.front.pid === r.frontPID && (!r.toolbar || r.toolbar.id === match.toolbarIdentity.id) &&
      (!r.target || match.observedTarget.pid === r.frontPID && match.observedTarget.birthUs === match.front.birthUs),
      'Missing or mismatched independently verified identity for ' + context);
    pinned.delete(id);
    const front = pickProcess(match.front);
    const toolbarIdentity = pickWindow(match.toolbarIdentity);
    return { trial: r.label, t0: r.t0, t1: r.t1, front, frontStable: r.frontStable, focusedAXStable: r.focusedAXStable,
      cgReadable: r.cgReadable, toolbarIdentity,
      toolbar: r.toolbar === null ? null : { ...toolbarIdentity, frame: r.toolbar.frame },
      target: r.target === null ? null : { ...front, id: r.target.id, frame: r.target.frame } };
  });
  need(rows.length && !pinned.size, 'No trace rows or unused identity rows');
  return { kind: 'independent-windowserver', bootId: verified.bootId, clock, rows };
}

try {
  need(process.argv.length === 4, 'Usage: node adapt-open-code-observer.mjs TRACE.ndjson VERIFIED-IDENTITY.json');
  const result = adapt(readFileSync(process.argv[2], 'utf8'), json(readFileSync(process.argv[3], 'utf8'), 'identity receipt'));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
