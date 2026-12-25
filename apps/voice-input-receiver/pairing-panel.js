'use strict';

const VOICE_RECEIVER_LAN_INTERFACE = 'en0';

function voiceReceiverPrivateIPv4(address) {
  if (typeof address !== 'string') return false;
  const parts = address.split('.');
  if (parts.length !== 4 || parts.some(part => !/^(0|[1-9][0-9]{0,2})$/.test(part) || +part > 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function voiceReceiverCredentials(state) {
  if (!state?.enabled || !state.networkReady || state.paused || state.codeState !== 'OPEN' ||
      typeof state.code !== 'string' || !/^[0-9]{6}$/.test(state.code) || typeof state.address !== 'string') {
    return null;
  }
  // The native App Shell supplies a private IPv4 listener with an explicit port.
  const match = /^([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3}):([1-9][0-9]{0,4})$/.exec(state.address);
  if (!match || match.slice(1, 5).some(octet => +octet > 255) || +match[5] > 65535) return null;
  return {code: state.code, address: 'https://' + state.address};
}

globalThis.VoiceReceiverPairingPanel = function VoiceReceiverPairingPanel(panel, api, copyText, {
  afterShow, setWaiting, notifyWaiting, windows = false,
}) {
  const available = typeof api?.status === 'function' && typeof api.setAutoPairing === 'function';
  const patches = new Map();
  const interactiveControls = panel.controls().filter(({type}) => ['input', 'button', 'select'].includes(type));
  let state = null;
  let lanStartFailed = false;
  let retryLanStartAt = 0;
  let pairingEpoch;
  let toast = null;
  let notice = '';
  let timer = null;
  let queue = Promise.resolve();
  let feedbackQueue = Promise.resolve();
  let acting = false;
  let binding = false;
  let stopped = false;
  let requested = !windows;
  let networks = null;
  let listedDevices = '';
  let visible = false;
  let waiting = false;
  let intent = 0;
  let lastIntentAt = 0;

  function update(id, patch) {
    const previous = patches.get(id);
    if (previous && Object.keys(patch).every(key => previous[key] === patch[key])) return;
    return panel.control(id).update(patch).then(() => {
      patches.set(id, patch);
      return true;
    });
  }

  function syncAccessibility() {
    // The macOS host refreshes its AX peers when controls are read.
    return Promise.all(interactiveControls.map(({id}) => panel.control(id).getState()));
  }

  async function interfaces() {
    const entries = (await api.interfaces()).filter(({address, name}) =>
      voiceReceiverPrivateIPv4(address) && typeof name === 'string' && name.trim());
    return entries.filter(item => entries.filter(other => other.address === item.address).length === 1);
  }

  async function refreshNetworks() {
    networks = [];
    const options = [{value: '', label: '选择可信网络'}];
    try {
      networks = await interfaces();
      for (const {name, address} of networks) options.push({value: address, label: name + ' · ' + address});
    } catch (_) {
      notice = '无法读取网络列表。请连接可信局域网后刷新。';
    }
    const select = panel.control('phone-network');
    await select.update({options});
    await select.update({value: ''});
  }

  async function renderWindows(credentials) {
    const enabled = !!state?.enabled;
    if (enabled) networks = null;
    else if (state && !networks) await refreshNetworks();
    const devices = enabled && Array.isArray(state.devices) ? state.devices : [];
    const options = [{value: '', label: '已配对手机 (' + devices.length + ')'},
      ...devices.map(({epoch, name}) => ({value: epoch, label: name + ' · ' + epoch.slice(-6)}))];
    const signature = JSON.stringify(options);
    if (listedDevices !== signature) {
      const select = panel.control('phone-device');
      await select.update({options});
      await select.update({value: ''});
      listedDevices = signature;
    }
    const status = !state ? '暂时无法读取接收状态，正在重试。' : !enabled ? (networks?.length
      ? '请只在手机和电脑共用的可信网络上开启接收。'
      : '没有可用的局域网地址。连接 Wi-Fi 或以太网后点「刷新」。')
      : state.paused ? '手机接收已暂停，已配对的设备会保留。'
      : credentials ? '在手机上手动添加下方地址，核对电脑并输入配对码。'
      : '配对暂未就绪。请关闭手机连接后重新开启。';
    await Promise.all([
      update('phone-settings', {visible: true}),
      update('phone-status', {text: status}),
      update('phone-offline', {visible: !!state && !enabled}),
      update('phone-online', {visible: enabled}),
      update('phone-devices', {visible: devices.length > 0}),
      update('phone-pause', {text: state?.paused ? '恢复手机接收' : '暂停手机接收'}),
      update('phone-start', {disabled: !networks?.length}),
    ]);
  }

  async function render(credentials) {
    if (windows && requested) await renderWindows(credentials);
    const now = Date.now();
    const deadline = state?.autoPairingUntilMs;
    const remaining = credentials && Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
    const countdown = remaining ? [Math.floor(remaining / 60), remaining % 60]
      .map(value => String(value).padStart(2, '0')).join(':') : '';
    const pairedName = credentials && toast && now < toast.until ? toast.name : '';
    const changed = await Promise.all([
      update('pair-connection', {visible: !!credentials}),
      update('pair-code', {text: credentials?.code || ''}),
      update('pair-auto', {visible: !!credentials}),
      update('pair-auto-switch', {checked: remaining > 0, disabled: !credentials}),
      update('pair-manual', {visible: !!credentials}),
      update('pair-address', {text: credentials?.address || ''}),
      update('pair-notice', {text: notice}),
      update('pair-auto-timer', {text: countdown, visible: remaining > 0}),
      update('pair-toast', {visible: !!pairedName}),
      update('pair-toast-message', {text: pairedName}),
    ]);
    if (changed.some(Boolean) && !stopped) await syncAccessibility();
  }

  function acceptStatus(next) {
    if (typeof next?.networkReady !== 'boolean') throw Error('PAIRING_STATUS_UNAVAILABLE');
    if (!voiceReceiverCredentials(next)) {
      if (!windows || state?.enabled !== next.enabled || state?.paused !== next.paused) notice = '';
      toast = null;
    }
    if (windows && next.enabled && next.networkReady && !next.paused &&
        !voiceReceiverPrivateIPv4(next.address?.split(':')[0])) throw Error('INVALID_LAN_ADDRESS');
    state = next;
    const pairing = next.lastPairing;
    const epoch = typeof pairing?.epoch === 'string' && pairing.epoch ? pairing.epoch : null;
    if (pairingEpoch !== undefined && epoch && epoch !== pairingEpoch && typeof pairing.name === 'string') {
      toast = {name: pairing.name || '手机', until: Date.now() + 3000};
    }
    if (pairingEpoch === undefined || epoch) pairingEpoch = epoch;
  }

  function syncWaiting(request) {
    if (windows) return Promise.resolve();
    feedbackQueue = feedbackQueue.then(async () => {
      if (stopped) return;
      const unavailable = !voiceReceiverCredentials(state);
      const next = available && requested && unavailable;
      if (waiting !== next) {
        await setWaiting(next);
        waiting = next;
      }
      if (!stopped && request === intent && requested && !voiceReceiverCredentials(state)) {
        await notifyWaiting(available, state?.paused);
      }
    }).catch(() => {});
    return feedbackQueue;
  }

  async function present(reveal) {
    if (stopped) return;
    const credentials = voiceReceiverCredentials(state);
    if (visible && ((!credentials && !windows) || !requested)) {
      await panel.hide();
      visible = false;
    }
    if ((!credentials && !windows) || !requested) {
      await render(null);
      await syncWaiting();
      return;
    }
    const currentIntent = intent;
    await render(credentials);
    if ((visible && !reveal) || stopped || !requested || currentIntent !== intent) return;
    // Dispatch show from this fresh snapshot, before any other native operation.
    if (credentials) {
      acceptStatus(await api.status());
      const current = voiceReceiverCredentials(state);
      if (!current || current.address !== credentials.address || current.code !== credentials.code) {
        if (visible) {
          await panel.hide();
          visible = false;
        }
        await render(null);
        await syncWaiting();
        return;
      }
    }
    if (!stopped && requested && currentIntent === intent) {
      await panel.show();
      visible = true;
      if (!stopped && requested && currentIntent === intent) await afterShow();
    }
    await syncWaiting();
  }

  function stopTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function run(operation) {
    stopTimer();
    const task = queue.then(async () => {
      if (!stopped) await operation();
    }).catch(async () => {
      state = null;
      notice = '';
      toast = null;
      if (!stopped) await present(false);
    });
    queue = task.catch(() => {}).finally(() => {
      if (scheduled === queue && available && !stopped && (!windows || requested)) timer = setTimeout(refresh, 500);
    });
    const scheduled = queue;
    return queue;
  }

  async function readStatus(reveal, request) {
    if (available) {
      try {
        acceptStatus(await api.status());
      } catch (_) {
        state = null;
        notice = '';
        toast = null;
      }
    }
    await present(reveal);
    if (request !== undefined) await syncWaiting(request);
    if (windows || !state || stopped || state.enabled || state.paused || Date.now() < retryLanStartAt) return;
    const fixedInterface = (await api.interfaces()).find(({name}) => name === VOICE_RECEIVER_LAN_INTERFACE);
    if (stopped || !fixedInterface) return;
    binding = true;
    try {
      acceptStatus(await api.enable(fixedInterface.address));
      lanStartFailed = false;
    } catch (_) {
      if (!lanStartFailed) console.log('VOICE_PAIRING_LAN_START_FAILED');
      lanStartFailed = true;
      retryLanStartAt = Date.now() + 5000;
      return;
    } finally {
      binding = false;
    }
    await present(false);
  }

  function refresh() {
    return run(() => readStatus(false));
  }

  function acceptIntent(observedAtMs) {
    const timestamp = Number.isFinite(observedAtMs) ? observedAtMs : Date.now();
    if (timestamp < lastIntentAt) return false;
    lastIntentAt = timestamp;
    return true;
  }

  function requestOpen(observedAtMs) {
    if (!acceptIntent(observedAtMs)) return;
    if (!requested) networks = null;
    requested = true;
    const request = ++intent;
    if (binding) return syncWaiting(request);
    return run(() => request === intent && readStatus(true, request));
  }

  function cancelOpen(observedAtMs) {
    // Events from the window host and tray can reach JS in either order.
    if (!acceptIntent(observedAtMs)) return;
    requested = false;
    if (windows) notice = '';
    intent += 1;
    if (binding && typeof api?.clearAutoPairing !== 'function') return syncWaiting();
    return run(async () => {
      if (windows) acceptStatus(await api.setAutoPairing(false));
      else if (typeof api?.clearAutoPairing === 'function') acceptStatus(await api.clearAutoPairing());
      await present(false);
    });
  }

  function on(id, event, action, management = false) {
    if (!available) return;
    panel.control(id).on(event, async input => {
      if (stopped || acting) return;
      acting = true;
      try {
        await run(async () => {
          acceptStatus(await api.status());
          if (requested && visible && (management || voiceReceiverCredentials(state))) await action(input);
          await present(false);
        });
      } finally {
        acting = false;
      }
    });
  }

  if (windows) {
    function manage(id, action) {
      on('phone-' + id, 'click', async () => {
        notice = '';
        try { await action(); }
        catch (_) {
          acceptStatus(await api.status());
          notice = id === 'start' ? '开启失败。请核对网络、配套版本与 48448 端口后重试。'
            : '操作未确认。请核对手机连接状态后重试。';
        }
      }, true);
    }
    manage('refresh', () => !state.enabled && refreshNetworks());
    manage('start', async () => {
      if (state.enabled) return;
      const {value} = await panel.control('phone-network').getState();
      const choice = networks?.find(item => item.address === value);
      if (!choice) { notice = '请先选择与手机共用的可信网络。'; return; }
      const current = await interfaces();
      if (!current.some(item => item.name === choice.name && item.address === choice.address)) {
        await refreshNetworks();
        notice = '网络已变更，请重新选择。';
        return;
      }
      // A dropped listener can still own the previous scan deadline. Never
      // carry consent for automatic pairing across a new network selection.
      await api.setAutoPairing(false);
      if (!requested || stopped) return;
      acceptStatus(await api.enable(choice.address));
    });
    manage('stop', async () => {
      if (state.enabled) acceptStatus(await api.disable());
    });
    manage('pause', async () => {
      if (state.enabled) acceptStatus(await api.setPaused(!state.paused));
    });
    manage('revoke', async () => {
      const {value} = await panel.control('phone-device').getState();
      if (!state.enabled || !state.devices.some(device => device.epoch === value)) {
        notice = '请先选择已配对的手机。';
        return;
      }
      acceptStatus(await api.revoke(value));
      if (!state.devices.some(device => device.epoch === value)) notice = '已撤销这台手机的授权。';
    });
  }

  on('pair-auto-switch', 'change', async event => {
    // The checkbox changes locally before the host responds. Reapply host state even when it is unchanged.
    patches.delete('pair-auto-switch');
    if (typeof event.checked !== 'boolean') return;
    notice = '';
    await panel.control('pair-auto-switch').update({disabled: true});
    if (!stopped && requested) acceptStatus(await api.setAutoPairing(event.checked));
  });
  on('pair-copy', 'click', async () => {
    try {
      await copyText(voiceReceiverCredentials(state).address);
      notice = '已复制手动连接地址。';
    } catch (_) {
      notice = '无法复制地址，请手动输入。';
    }
  });

  return {refresh, requestOpen, cancelOpen, syncAccessibility, stop() { stopped = true; stopTimer(); }};
};
