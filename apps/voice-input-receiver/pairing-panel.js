'use strict';

const VOICE_RECEIVER_LAN_INTERFACE = 'en0';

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
  afterShow, setWaiting, notifyWaiting,
}) {
  const available = typeof api?.status === 'function' && typeof api.setAutoPairing === 'function';
  const patches = new Map();
  const interactiveControls = panel.controls().filter(({type}) => ['input', 'button'].includes(type));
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
  let requested = true;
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

  async function render(credentials) {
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
      notice = '';
      toast = null;
    }
    state = next;
    const pairing = next.lastPairing;
    const epoch = typeof pairing?.epoch === 'string' && pairing.epoch ? pairing.epoch : null;
    if (pairingEpoch !== undefined && epoch && epoch !== pairingEpoch && typeof pairing.name === 'string') {
      toast = {name: pairing.name || '手机', until: Date.now() + 3000};
    }
    if (pairingEpoch === undefined || epoch) pairingEpoch = epoch;
  }

  function syncWaiting(request) {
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
    if (visible && (!credentials || !requested)) {
      await panel.hide();
      visible = false;
    }
    if (!credentials || !requested) {
      await render(null);
      await syncWaiting();
      return;
    }
    const currentIntent = intent;
    await render(credentials);
    if ((visible && !reveal) || stopped || !requested || currentIntent !== intent) return;
    // Dispatch show from this fresh snapshot, before any other native operation.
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
      if (scheduled === queue && available && !stopped) timer = setTimeout(refresh, 500);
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
    if (!state || stopped || state.enabled || state.paused || Date.now() < retryLanStartAt) return;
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
    requested = true;
    const request = ++intent;
    if (binding) return syncWaiting(request);
    return run(() => request === intent && readStatus(true, request));
  }

  function cancelOpen(observedAtMs) {
    // Events from the window host and tray can reach JS in either order.
    if (!acceptIntent(observedAtMs)) return;
    requested = false;
    intent += 1;
    if (binding && typeof api?.clearAutoPairing !== 'function') return syncWaiting();
    return run(async () => {
      if (typeof api?.clearAutoPairing === 'function') acceptStatus(await api.clearAutoPairing());
      await present(false);
    });
  }

  function on(id, event, action) {
    if (!available) return;
    panel.control(id).on(event, async input => {
      if (stopped || acting) return;
      acting = true;
      try {
        await run(async () => {
          acceptStatus(await api.status());
          if (requested && visible && voiceReceiverCredentials(state)) await action(input);
          await present(false);
        });
      } finally {
        acting = false;
      }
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
