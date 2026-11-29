const {execFileSync, spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdirSync, mkdtempSync, readFileSync} = require('node:fs');
const {createServer} = require('node:net');
const {join, resolve} = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const output = resolve(__dirname, '../../.runtime/tests/ai-customer-support');

function evidenceDirectory() {
  mkdirSync(output, {recursive:true});
  return mkdtempSync(join(output, 'launcher-cleanup.'));
}

test('desktop cleanup records an unresponsive owned child within its deadline', {skip:process.platform !== 'darwin'}, async () => {
  const evidence = evidenceDirectory();
  const spawnFixture = () => {
    const child = spawn(process.execPath, ['-e', `
      process.on('SIGTERM', () => process.stdout.write('term\\n'));
      setTimeout(() => process.exit(0), 12000);
      process.stdout.write('ready\\n');
    `], {stdio:['ignore','pipe','inherit']});
    const exit = once(child, 'exit');
    const ready = once(child.stdout, 'data');
    const messages = [];
    child.stdout.on('data', chunk => messages.push(chunk.toString()));
    return {child, exit, ready, messages};
  };
  const owned = spawnFixture();
  const other = spawnFixture();
  try {
    await Promise.all([owned.ready, other.ready]);
    const started = execFileSync('/bin/ps', ['-p', String(owned.child.pid), '-o', 'lstart='],
      {encoding:'utf8', env:{...process.env, LC_ALL:'C'}}).trim();
    const program = resolve(__dirname, '../../examples/ai-customer-support/scripts/desktop-cleanup.mjs');
    const startedAt = performance.now();
    const launcher = spawn(process.execPath, [program, evidence, '0', String(process.pid), '',
      String(owned.child.pid), started, String(other.child.pid), 'fabricated stale identity', '', ''],
      {stdio:['ignore','ignore','pipe']});
    launcher.stderr.resume();
    const [code] = await once(launcher, 'exit');
    const report = JSON.parse(readFileSync(join(evidence, 'launcher-cleanup.json'), 'utf8'));
    assert.equal(code, 1);
    assert.equal(report.exitCode, 1);
    assert.equal(report.allOwnedChildrenExited, false);
    assert.ok(report.elapsedMs >= 9400 && report.elapsedMs < 10000, `elapsed ${report.elapsedMs}`);
    assert.ok(performance.now() - startedAt < 10000, 'observed process exit within 10 seconds');
    assert.deepEqual(report.children.map(({pid,state,termSent}) => ({pid,state,termSent})), [
      {pid:owned.child.pid, state:'owned-running', termSent:true},
      {pid:other.child.pid, state:'identity-unconfirmed', termSent:false},
    ]);
    assert.equal(owned.child.exitCode, null);
    assert.equal(other.child.exitCode, null);
    assert.equal(owned.messages.join(''), 'ready\nterm\n');
    assert.equal(other.messages.join(''), 'ready\n');
  } finally {
    const outcomes = await Promise.all([owned.exit, other.exit]);
    assert.deepEqual(outcomes, [[0,null],[0,null]]);
  }
});

test('desktop cleanup reports an owned Query port until the listener exits', {skip:process.platform !== 'darwin'}, async () => {
  const {cleanupDesktop} = await import('../../examples/ai-customer-support/scripts/desktop-cleanup.mjs');
  const listener = createServer();
  const listening = once(listener, 'listening');
  listener.listen(0, '127.0.0.1');
  await listening;
  const port = listener.address().port;
  const cleanup = () => cleanupDesktop({evidence:evidenceDirectory(), exitCode:0, launcherPid:process.pid, port:String(port), children:[]});
  try {
    const active = await cleanup();
    assert.equal(active.exitCode, 1);
    assert.deepEqual(active.queryPort, {port, state:'listening', pids:[process.pid]});
  } finally {
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  }
  const finished = await cleanup();
  assert.equal(finished.exitCode, 0);
  assert.deepEqual(finished.queryPort, {port, state:'released'});
});
