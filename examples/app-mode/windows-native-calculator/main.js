'use strict';

const startupTimeoutMs = 30_000;
const extensionId = 'com.example.go-basic';

function errorCode(error) {
  return error && typeof error.code === 'string' ? error.code : 'CALCULATION_FAILED';
}

async function startCalculator(isStarting) {
  const config = JSON.parse(File.read(File.join(Execution.scriptDir, 'demo-config.json')));
  const { packageId } = automation.app.getCapabilities();
  const report = (event, details) => {
    if (config.evidence) console.log('[native-calculator] ' + JSON.stringify({ event, packageId, ...details }));
  };

  const extension = NativeExtensions.list().find(item => item.id === extensionId && item.rootKind === 'app_private');
  if (!extension || typeof NativeExtensions.goBasic?.add !== 'function') {
    throw new Error('The app-private go-basic extension is required. Use a staged package and authorize its private extensions.');
  }
  const win = await ui.createTrustedWindow({
    id: 'main',
    title: '离线加法 · ' + packageId,
    position: { mode: 'absolute', bounds: { x: 120, y: 100, width: 520, height: 400 } },
    content: { file: 'calculator.html', sha256: config.pageSha256 },
  });
  if (!isStarting()) return;

  let ready = false;
  let busy = false;
  win.on('message', async ({ value }) => {
    if (!ready || busy || !value || value.action !== 'add' ||
        !Number.isSafeInteger(value.id) || value.id < 1 ||
        !Number.isFinite(value.a) || !Number.isFinite(value.b)) {
      report('ignored');
      return;
    }

    busy = true;
    const { id, a, b } = value;
    report('submitted', { id });
    let reply;
    try {
      const result = NativeExtensions.goBasic.add({ a, b });
      if (!result || !Number.isFinite(result.value)) throw new Error('go-basic returned an invalid result');
      reply = { type: 'result', id, value: result.value };
    } catch (error) {
      reply = { type: 'error', id, code: errorCode(error) };
    }

    try {
      await win.postMessage(reply);
      report('replySent', reply);
    } catch (error) {
      console.error('[native-calculator] Result delivery failed: ' + error);
    } finally {
      busy = false;
    }
  });

  const state = await win.show();
  if (!isStarting()) return;
  // The page enables its submit button only after receiving this message.
  ready = true;
  await win.postMessage({ type: 'ready' });
  if (config.evidence) {
    report('ready', {
      executable: System.getExecutablePath(),
      pid: System.getPlatformInfo().processId,
      scriptPath: Execution.scriptPath,
      pageSha256: config.pageSha256,
      hostPid: state.hostPid,
      windowId: state.nativeWindowId,
      bounds: state.bounds,
      extension,
    });
  }
}

let starting = true;
let startupTimer;
try {
  await Promise.race([
    startCalculator(() => starting),
    new Promise((_, reject) => {
      startupTimer = setTimeout(() => reject(new Error('The trusted window did not become ready in 30 seconds.')), startupTimeoutMs);
    }),
  ]);
} catch (error) {
  const message = '[native-calculator] Startup failed' + (error.code ? ' (' + error.code + ')' : '') +
    ': ' + error.message + ' Check the matching Windows x64 OpenDesk Runtime, UI host, and WebView2 Runtime.';
  console.error(message);
  throw new Error(message);
} finally {
  starting = false;
  clearTimeout(startupTimer);
}
