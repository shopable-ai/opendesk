import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const plans = { cold: 2000, return: 500 };
const slots = 30;
const receiptName = (kind, n) => `${kind}-${String(n).padStart(2, '0')}.json`;
const [directory, ...extra] = process.argv.slice(2);
if (!directory || extra.length) {
  console.error('Usage: node summarize-latency.mjs RUN_LATENCY_DIRECTORY');
  process.exit(2);
}

const expected = new Set(Object.keys(plans).flatMap(kind =>
  Array.from({ length: slots }, (_, i) => receiptName(kind, i + 1))));
const actual = new Set(readdirSync(directory));
const extraReceipts = [...actual].filter(name => /^(cold|return)-.*.json$/.test(name) && !expected.has(name)).sort();
const number = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const durations = {};
for (const [kind, thresholdMs] of Object.entries(plans)) {
  const results = [];
  for (let n = 1; n <= slots; n++) {
    const file = receiptName(kind, n);
    if (!actual.has(file)) {
      results.push({ file, status: 'missing' });
      continue;
    }
    try {
      const row = JSON.parse(readFileSync(join(directory, file), 'utf8'));
      if (row.kind === kind && row.status === 'failed' && typeof row.reason === 'string' && row.reason.trim()) {
        results.push({ file, status: 'failed', reason: row.reason });
      } else if (row.kind === kind && row.status === 'ready' && row.phase === 'verified'
        && row.toolbar?.control === 'management-button-enabled-pressable-hit'
        && Number.isInteger(row.toolbar.windowID) && row.toolbar.windowID > 0
        && [row.startedUptimeSeconds, row.readyUptimeSeconds, row.elapsedMs].every(number)
        && Math.abs((row.readyUptimeSeconds - row.startedUptimeSeconds) * 1000 - row.elapsedMs) < 0.01) {
        results.push({ file, status: 'ready', elapsedMs: row.elapsedMs });
      } else {
        results.push({ file, status: 'invalid', reason: 'invalid receipt' });
      }
    } catch (error) {
      results.push({ file, status: 'invalid', reason: String(error) });
    }
  }
  const complete = results.every(row => row.status === 'failed' || row.status === 'ready');
  const ordered = results.map(row => row.elapsedMs ?? Infinity).sort((a, b) => a - b);
  const p95 = complete ? ordered[Math.ceil(0.95 * slots) - 1] : null;
  durations[kind] = {
    thresholdMs, planned: slots, ready: results.filter(row => row.status === 'ready').length,
    failed: results.filter(row => row.status === 'failed').length, complete,
    p95Ms: Number.isFinite(p95) ? p95 : null, p95Unbounded: p95 === Infinity,
    thresholdMet: complete ? p95 <= thresholdMs : null, results,
  };
}
console.log(JSON.stringify({ method: 'nearest-rank; failed samples have infinite latency', extraReceipts, durations }, null, 2));
if (extraReceipts.length || Object.values(durations).some(row => row.thresholdMet !== true)) process.exitCode = 1;
