// Only operate on the two exact, repository-owned processes started by run-live.ps1.
async function fixture(kind, prefix) {
  const pid = Number(System.getEnv('OPENDESK_WINDOW_' + kind + '_PID'));
  const title = System.getEnv('OPENDESK_WINDOW_' + kind + '_TITLE');
  if (!title || !title.startsWith(prefix) || !Number.isInteger(pid) || pid <= 0) throw Error('Bad fixture identity');
  const win = await window.getWindowByTitle(title);
  if (win.pid !== pid || win.title !== title || win.exeName !== 'window-fixture.exe') throw Error('Unexpected fixture');
  return { pid };
}
const slow = await fixture('HUNG', 'OpenDesk-Hung-Window-Fixture-');
const normal = await fixture('FIXTURE', 'OpenDesk-Window-Fixture-');
if (!App.getCapabilities().terminate.graceful) throw Error('Expected graceful Windows application exit');
let code;
try { await App.terminate(slow, { timeout: 1200 }); } catch (error) { code = error.code; }
if (code !== 'TIMEOUT' || !(await App.isRunning(slow))) throw Error('Slow fixture was not allowed to close gracefully: ' + code);
await App.terminate(normal, { force: false, timeout: 5000 });
if (await App.isRunning(normal)) throw Error('Normal fixture did not exit');
console.log('WINDOWS_APP_GRACEFUL_PASS');
