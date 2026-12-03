const sources = new Set(['none', 'system', 'microphone']);
const preference = { source: 'system', name: '默认预设' };

const main = await ui.createTrustedWindow({
  id: 'demoConsole',
  title: '录屏窗口 Demo',
  kind: 'normal',
  position: { mode: 'anchor', size: { width: 490, height: 150 }, horizontal: 'center', vertical: 'center', display: 'primary' },
  content: { file: 'console.html', sha256: '77878efdb2b755127ddfbf9c2eaa48c10366e499ac45b246dceadbcb78fd5a57' },
});

let panel = null;
let settingsSequence = 0;
let watchVisibility = null;
let pending = Promise.resolve();

function log(type, fields = {}) {
  console.log('RECORDER_WINDOW_DEMO ' + JSON.stringify({ type, ...fields }));
}

function enqueue(action) {
  pending = pending.then(action).catch(error => log('error', { message: String(error) }));
}

function releaseSettings() {
  const handle = panel;
  panel = null;
  if (watchVisibility !== null) clearTimeout(watchVisibility);
  watchVisibility = null;
  return handle;
}

async function finishSettings(reason, close = true) {
  const handle = releaseSettings();
  if (!handle) return;
  if (close) await handle.close();
  log('settingsClosed', { reason, preference });
  if (reason !== 'mainHidden') await main.postMessage({ type: 'restoreFocus' });
}

function watchMainVisibility(handle) {
  watchVisibility = setTimeout(() => enqueue(async () => {
    if (panel !== handle) return;
    let state;
    try {
      state = await main.getState();
    } catch (error) {
      if (!String(error).includes('UI_CANCELED')) throw error;
      releaseSettings(); // App Shell is already tearing down its windows.
      return;
    }
    if (!state.onScreen) await finishSettings('mainHidden');
    else watchMainVisibility(handle);
  }), 300);
}

async function openSettings() {
  if (panel) {
    await panel.show();
    return;
  }
  const mainState = await main.getState();
  if (!mainState.onScreen) return;
  const handle = await ui.createTrustedWindow({
    // Window IDs remain reserved for the execution after a handle closes.
    id: 'demoSettings' + ++settingsSequence,
    title: '声音设置 Demo',
    kind: 'normal',
    position: { mode: 'absolute', bounds: { x: mainState.bounds.x, y: mainState.bounds.y, width: 408, height: 264 } },
    content: { file: 'settings.html', sha256: '29e9b97bc5cef34e1c82e63824ac75c60769972d9b255133595fe74fac6345d1' },
  });
  panel = handle;

  handle.on('close', () => enqueue(async () => {
    if (panel === handle) await finishSettings('windowClose', false);
  }));
  handle.on('message', ({ value }) => enqueue(async () => {
    if (panel !== handle || !value) return;
    switch (value.type) {
      case 'apply': {
        const name = typeof value.name === 'string' ? value.name.trim() : '';
        if (!name || name.length > 40 || !sources.has(value.source)) return;
        Object.assign(preference, { name, source: value.source });
        await main.postMessage({ type: 'preference', preference });
        await finishSettings('apply');
        break;
      }
      case 'cancel':
      case 'escape':
        await finishSettings(value.type);
        break;
    }
  }));

  try {
    await handle.setRelativeTo(mainState.bounds, { preferredSides: ['below', 'above', 'left', 'right'], align: 'center', gap: 10 });
    const state = await handle.show();
    await handle.postMessage({ type: 'initialize', preference });
    log('settingsOpened', { hostPid: state.hostPid, windowId: state.nativeWindowId, bounds: state.bounds });
  } catch (error) {
    releaseSettings();
    await handle.close();
    throw error;
  }

  // The public Custom UI events have no main-window miniaturize notification.
  // Only observe visibility while the independently owned settings window is open.
  watchMainVisibility(handle);
}

main.on('message', ({ value }) => enqueue(async () => {
  if (!value) return;
  switch (value.type) {
    case 'demoSoundMenuResult':
      log('menuResult', { action: value.action, reason: value.reason });
      if (value.action === 'settings') {
        await openSettings();
      } else if (sources.has(value.action) && preference.source !== value.action) {
        preference.source = value.action;
        await main.postMessage({ type: 'preference', preference });
        log('sourceChanged', { source: preference.source });
      }
      break;
    case 'demoSoundMenu':
      log('error', { message: '请按 README 使用 Demo 原生菜单宿主启动。' });
      break;
    case 'hide':
      await finishSettings('mainHidden');
      await main.hide();
      log('mainHidden');
      break;
  }
}));

const state = await main.show();
log('loaded', {
  packageId: automation.app.getCapabilities().packageId,
  scriptPath: Execution.scriptPath,
  hostPid: state.hostPid,
  windowId: state.nativeWindowId,
  bounds: state.bounds,
});
