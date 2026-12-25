'use strict';

const app = automation.app;
const caps = app.getCapabilities();
if (!caps.available || caps.packageId !== 'com.opendesk.timereview.dev') {
  throw new Error('请从 OpenDesk 小应用启动 TimeReview。');
}
const packageDir = Execution.scriptDir;
(0, eval)(File.read(File.join(packageDir, 'tray.js')));
const tray = TimeReviewTray.create(app);
const windows = System.getPlatformInfo().os === 'windows';
const configuredRoot = System.getEnv('OPENDESK_APP_DATA_DIR');
const home = System.getEnv('HOME') || (windows && System.getEnv('USERPROFILE'));
const dataRoot = configuredRoot || (home && File.join(home, '.opendesk', 'apps', caps.packageId));
if (windows) {
  // Local, opt-in observations only. Never start the account service on Windows.
  (0, eval)(File.read(File.join(packageDir, 'assets', 'windows-activity.js')));
  (0, eval)(File.read(File.join(packageDir, 'assets', 'windows.js')));
  await TimeReviewWindows({app, caps, dataRoot, tray});
  return;
}
let profile, binary;
const controller = new AbortController();
const options = {emitOutput: false, maxOutputBytes: 8192, timeout: 10000};
let state = {};
let closing = false;
let owner, pollTimer, exited = false;
let operations = Promise.resolve();
let startupActionPending = false;

async function command(action) {
  const result = await Command.run(binary, ['ctl', '--profile', profile, action], options);
  return JSON.parse(result.stdout);
}

async function render(snapshot) {
  if (closing) return;
  state = snapshot;
  await tray.render(snapshot);
}

async function displayFailure() {
  if (closing) return;
  await tray.render({...state, messageKey: !owner || exited ? 'runtime.unavailable' : 'common.error'});
}

function enqueue(work) {
  operations = operations.then(async () => { if (!closing) await work(); }).catch(displayFailure);
  return operations;
}

function schedulePoll() {
  if (closing || exited) return;
  pollTimer = setTimeout(async () => {
    await enqueue(async () => render(await command('state')));
    schedulePoll();
  }, state.loginPending || state.restoring ? 1000 : 4000);
}

async function showStartupDialog(show) {
  await enqueue(async () => command('autostartRememberFocus'));
  if (closing) return;
  try {
    return await show();
  } finally {
    await enqueue(async () => command('autostartRestoreFocus'));
  }
}

async function startupAction(action) {
  if (startupActionPending) return;
  startupActionPending = true;
  try {
    let guideLocale;
    await enqueue(async () => {
      if (!owner || exited) return;
      const snapshot = await command(action === 'autostart' ? 'autostart' : 'state');
      await render(snapshot);
      if (action === 'autostart' ? snapshot.startAtLogin.state === 'approval' : tray.needsApproval(snapshot)) {
        guideLocale = snapshot.locale;
      }
    });
    if (!guideLocale || closing) return;
    const guide = tray.approvalDialog(guideLocale);
    // The dialog may stay open while the helper and read-only polls keep running.
    if (!await showStartupDialog(() => Dialog.confirm(guide.confirm)) || closing) return;
    let settingsFailed = false;
    await enqueue(async () => {
      if (exited) return;
      const current = await command('state');
      if (closing) return;
      if (!tray.needsApproval(current)) {
        await render(current);
        return;
      }
      const snapshot = await command('autostartSettings');
      await render(snapshot);
      settingsFailed = snapshot.startAtLoginSettingsFailed;
    });
    if (settingsFailed && !closing) await showStartupDialog(() => Dialog.alert(guide.settingsFailed));
  } catch (error) {
    if (!closing) {
      console.warn('TimeReview could not show login item guidance:', error.message);
      await tray.render({...state, messageKey: 'autostart.guideUnavailable'});
    }
  } finally {
    startupActionPending = false;
  }
}

async function start() {
  if (!dataRoot || !path.isAbsolute(dataRoot)) throw new Error('Missing TimeReview profile path');
  // Local App ZIPs may lose execute bits. Install the package's own helper at a
  // stable, private path shared by the service and each control invocation.
  File.ensureDir(dataRoot);
  profile = File.join(File.realPath(dataRoot), 'timereview');
  await Command.run('/usr/bin/install', ['-d', '-m', '0700', profile, File.join(profile, 'bin')], options);
  binary = File.join(profile, 'bin', 'timereview-helper');
  await Command.run('/usr/bin/install', ['-C', '-m', '0700', File.join(packageDir, 'bin', 'timereview-helper'), binary], options);
  if (closing) return;
  owner = Command.run(binary, ['serve', '--profile', profile, '--runtime', System.getExecutablePath(), '--package', packageDir],
    {...options, timeout: 0, signal: controller.signal}).catch(() => {}).then(async () => {
    exited = true;
    if (!closing) await displayFailure();
  });
  // Only the read-only readiness probe is retried. Login and menu actions are
  // submitted once to the owner that holds the profile lease.
  const deadline = Date.now() + 15000;
  let snapshot;
  while (!closing && !exited && Date.now() < deadline) {
    try { snapshot = await command('state'); break; }
    catch (_) { await new Promise(resolve => setTimeout(resolve, 150)); }
  }
  if (closing) return;
  if (!snapshot || exited) throw new Error('TimeReview service unavailable');
  await render(snapshot);
  schedulePoll();
}

async function quit() {
  if (closing) return;
  closing = true;
  clearTimeout(pollTimer);
  try {
    await operations;
    if (owner && !exited) {
      try { await command('quit'); } catch (_) { controller.abort(); }
      await owner;
    }
  } finally {
    await app.quit();
  }
}

app.onAction(event => {
  if (event.id === 'app.quit-requested' || event.id === 'timereview.quit') return quit();
  if (event.id === 'opendesk.open' || closing) return;
  if (event.id === 'timereview.autostart') return startupAction('autostart');
  if (event.id === 'timereview.autostart.approval') return startupAction('approval');
  // Resolve pause/resume against the state left by the preceding click.
  return enqueue(async () => {
    const action = tray.action(event.id, state);
    if (action && !exited && owner) await render(await command(action));
  });
}, {guardQuit: true});
await enqueue(start);
