import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const graceMs = 5000;
const reportBudgetMs = 500;
const psOptions = {encoding:'utf8', env:{...process.env, LC_ALL:'C'}, stdio:['ignore','pipe','ignore'], timeout:250};

function processState(child, launcherPid, timeout = psOptions.timeout) {
  try {
    process.kill(child.pid, 0);
  } catch (error) {
    return error.code === 'ESRCH' ? 'exited' : 'identity-unconfirmed';
  }
  try {
    const output = execFileSync('/bin/ps', ['-p', String(child.pid), '-o', 'ppid=', '-o', 'lstart=', '-o', 'stat='],
      {...psOptions, timeout}).trim();
    const fields = /^(\d+)\s+(\S.*\S)\s+(\S+)$/.exec(output);
    if (!fields || Number(fields[1]) !== launcherPid || fields[2] !== child.started) return 'identity-unconfirmed';
    return fields[3].startsWith('Z') ? 'exited' : 'owned-running';
  } catch {
    try { process.kill(child.pid, 0); }
    catch (probe) { if (probe.code === 'ESRCH') return 'exited'; }
    return 'identity-unconfirmed';
  }
}

async function awaitExit(children, launcherPid, deadline) {
  for (;;) {
    for (const child of children) {
      const budget = Math.floor(deadline - performance.now());
      if (budget <= 0) return;
      child.state = processState(child, launcherPid, Math.min(psOptions.timeout, budget));
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0 || children.every(child => child.state !== 'owned-running')) return;
    await delay(Math.min(100, remaining));
  }
}

function portState(port, deadline) {
  if (!port) return null;
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) return {port, state:'unconfirmed'};
  const timeout = Math.min(1500, Math.floor(deadline - performance.now()));
  if (timeout <= 0) return {port:Number(port), state:'unconfirmed'};
  try {
    const output = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'p'],
      {...psOptions, stdio:['ignore','pipe','pipe'], timeout});
    const pids = [...output.matchAll(/^p(\d+)$/gm)].map(match => Number(match[1]));
    return pids.length ? {port:Number(port), state:'listening', pids} : {port:Number(port), state:'unconfirmed'};
  } catch (error) {
    return {port:Number(port), state:error.status === 1 && !error.stdout && !error.stderr ? 'released' : 'unconfirmed'};
  }
}

export async function cleanupDesktop({evidence, exitCode, launcherPid, port, children}) {
  const start = performance.now();
  await awaitExit(children, launcherPid, start + graceMs);
  for (const child of children) {
    if (processState(child, launcherPid) !== 'owned-running') continue;
    try {
      process.kill(child.pid, 'SIGTERM');
      child.termSent = true;
    } catch (error) {
      if (error.code !== 'ESRCH') child.signalError = error.code;
    }
  }
  await awaitExit(children, launcherPid, start + graceMs * 2 - reportBudgetMs);
  const queryPort = portState(port, start + graceMs * 2 - reportBudgetMs / 2);
  const allOwnedChildrenExited = children.every(child => child.state === 'exited');
  const cleanupFailed = !allOwnedChildrenExited || (queryPort !== null && queryPort.state !== 'released');
  const report = {exitCode:exitCode || Number(cleanupFailed), elapsedMs:Math.round(performance.now()-start),
    children:children.map(child => ({...child, running:child.state !== 'exited'})), allOwnedChildrenExited, queryPort};
  writeFileSync(join(evidence, 'launcher-cleanup.json'), JSON.stringify(report, null, 2)+'\n');
  if (cleanupFailed) process.stderr.write(`Desktop cleanup incomplete. Check ${join(evidence, 'launcher-cleanup.json')}\n`);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [evidence, status, launcherPid, port, ...identities] = process.argv.slice(2);
  const children = ['runtime', 'fixture', 'query'].flatMap((role, index) => {
    const [pid, started] = identities.slice(index * 2, index * 2 + 2);
    return pid ? [{role, pid:Number(pid), started:started.trim(), termSent:false}] : [];
  });
  const result = await cleanupDesktop({evidence, exitCode:Number(status), launcherPid:Number(launcherPid), port, children});
  process.exitCode = result.exitCode;
}
