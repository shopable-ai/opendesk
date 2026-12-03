'use strict';

globalThis.VoiceReceiverPairingPanel = function VoiceReceiverPairingPanel(panel, api) {
  const available = typeof api?.status === 'function';
  const patches = new Map();
  let state = null;
  let interfaces = null;
  let selectedInterface = '';
  let selectedDevice = '';
  let confirmation = null;
  let notice = '';
  let legacy = false;
  let timer = null;
  let pending = null;
  let acting = false;
  let stopped = false;

  function update(id, patch) {
    if (stopped) return;
    const previous = patches.get(id);
    if (previous && Object.keys(patch).every(key => previous[key] === patch[key])) return;
    return panel.control(id).update(patch).then(() => {
      patches.set(id, patch);
      return true;
    });
  }

  async function updateOptions(id, placeholder, items) {
    const options = [{value: '', label: placeholder}, ...items];
    const key = JSON.stringify(options);
    if (patches.get(id + ':options') === key) return;
    const select = panel.control(id);
    const {value} = await select.getState();
    if (stopped) return;
    await select.update({options});
    if (stopped) return;
    await select.update({value: items.some(item => item.value === value) ? value : ''});
    patches.set(id + ':options', key);
    return true;
  }

  const interactiveControls = panel.controls().filter(({type}) => ['input', 'select', 'button'].includes(type));
  function syncAccessibility() {
    // The macOS host refreshes each native AX peer when its control is read.
    // A collapsed container changes the visibility and positions of its children.
    return Promise.all(interactiveControls.map(({id}) => panel.control(id).getState()));
  }
  panel.on('resize', () => { if (!stopped) return syncAccessibility(); });

  function currentDevice(candidate) {
    return state?.devices.find(device => device.senderId === candidate.senderId && device.epoch === candidate.epoch);
  }

  function deviceLabel(device) {
    return (device.name || '未命名手机') + ' · ' + device.senderId;
  }

  async function render() {
    const enabled = !!state?.enabled;
    const paused = !!state?.paused;
    const networkReady = !!state?.networkReady;
    const value = state?.code;
    const code = enabled && networkReady && !paused && state.codeState === 'OPEN' &&
      typeof value === 'string' && /^[0-9]{6}$/.test(value) ? value : '';
    const devices = state?.devices || [];
    const chosenDevice = devices.find(device => device.senderId === selectedDevice);
    if (confirmation && !currentDevice(confirmation)) {
      confirmation = null;
      notice = '该手机的授权已变更。请重新选择。';
    }

    let status = '';
    if (!available || legacy) status = '手机配对需要 OpenDesk 2.9.1 或更新版本。';
    else if (!state) status = '暂无法读取连接状态，正在自动重试。';
    else if (!enabled && !interfaces?.length) status = '未找到局域网。请让 Mac 接入可信网络，正在自动检查。';
    else if (!enabled) status = '局域网配对尚未启用。';
    else if (paused) status = '手机连接已暂停。可在「管理手机连接」中恢复。';
    else if (!networkReady) status = '局域网已断开。请恢复原网络，或在管理中停用后重新选择网络。';
    else if (!code) status = '当前暂无配对码。请在「管理手机连接」中更换配对码。';

    const changes = await Promise.all([
      update('pair-status', {text: status}),
      update('pair-setup', {visible: !!state && !enabled && !!interfaces?.length}),
      update('pair-interface', {disabled: enabled || !interfaces?.length}),
      update('pair-enable', {disabled: enabled || !interfaces?.some(item => item.address === selectedInterface)}),
      update('pair-connection', {visible: !!code}),
      update('pair-address', {value: code && state.address ? 'https://' + state.address : ''}),
      update('pair-code', {value: code}),
      update('pair-management', {visible: enabled}),
      update('pair-computer', {text: enabled && state.name ? '电脑 · ' + state.name : ''}),
      update('pair-generate', {disabled: !enabled || paused || !networkReady}),
      update('pair-pause', {text: paused ? '恢复手机连接' : '暂停手机连接', disabled: !enabled}),
      update('pair-disable', {disabled: !enabled}),
      update('pair-device-group', {visible: enabled}),
      update('pair-device-picker', {visible: devices.length > 0}),
      update('pair-device-status', {text: devices.length ? '已授权 ' + devices.length + ' 部手机' : '尚无授权手机。'}),
      update('pair-device', {disabled: !devices.length || !!confirmation}),
      update('pair-revoke', {disabled: !chosenDevice || !!confirmation}),
      update('pair-selected-device', {text: chosenDevice && !confirmation ? deviceLabel(chosenDevice) +
        (chosenDevice.lastContact ? ' · 最近连接 ' + chosenDevice.lastContact : '') : ''}),
      update('pair-confirmation', {visible: !!confirmation}),
      update('pair-revoke-detail', {text: confirmation ? '撤销「' + deviceLabel(confirmation) + '」？该手机将需要重新配对。' : ''}),
      update('pair-notice', {text: notice}),
      updateOptions('pair-interface', '选择接口', (interfaces || []).map(({address, name}) =>
        ({value: address, label: name ? name + ' · ' + address : address}))),
      updateOptions('pair-device', '选择手机', devices.map(device => ({value: device.senderId,
        label: (device.name || '未命名手机') + ' · ' + device.senderId.slice(-8)}))),
    ]);
    if (changes.some(Boolean) && !stopped) await syncAccessibility();
  }

  const disclosures = [
    ['pair-address', '手动连接时查看地址', '收起手机连接地址'],
    ['pair-management', '管理手机连接', '收起手机连接管理'],
    ['target', '绑定接收文稿', '收起文稿绑定'],
    ['tools', '测试与缓存', '收起测试与缓存'],
  ].map(([id, closedLabel, openLabel]) => {
    let open = false;
    async function show(visible) {
      open = visible;
      await Promise.all([
        update(id + '-toggle', {text: open ? openLabel : closedLabel, active: open}),
        update(id + '-body', {visible: open}),
      ]);
    }
    panel.control(id + '-toggle').on('click', async () => {
      await show(!open);
      if (!stopped) await syncAccessibility();
    });
    return show;
  });

  function stopTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function run(operation, failure) {
    if (pending || stopped) return pending;
    stopTimer();
    pending = Promise.resolve().then(() => {
      if (!stopped) return operation();
    }).catch(() => {
      state = null;
      confirmation = null;
      notice = failure;
    }).then(() => {
      if (!stopped) return render();
    }).catch(() => {
      // A closed or unavailable window can reject control updates.
    }).finally(() => {
      pending = null;
      if (available && !legacy && !stopped) timer = setTimeout(refresh, 2000);
    });
    return pending;
  }

  async function readStatus() {
    const next = await api.status();
    if (stopped) return;
    legacy = typeof next.networkReady !== 'boolean';
    if (legacy) return;
    if (state?.enabled && !next.enabled) notice = '局域网监听已停止。请选择可信网络重新启用。';
    if (next.enabled && !next.networkReady) notice = '';
    state = next;
    if (!state.enabled) interfaces = await api.interfaces();
  }

  function refresh() {
    return run(available ? readStatus : () => {}, '');
  }

  function click(id, action, failure = '配对操作未确认。正在重新检查连接状态。') {
    panel.control(id).on('click', async () => {
      if (stopped || acting) return;
      acting = true;
      try {
        await pending;
        await run(action, failure);
      } finally {
        acting = false;
      }
    });
  }

  if (available) {
    panel.control('pair-interface').on('change', async event => {
      if (stopped || !state || state.enabled) return;
      selectedInterface = event.value;
      notice = '';
      await pending;
      return run(() => {}, '');
    });
    panel.control('pair-device').on('change', async event => {
      if (stopped || !state?.enabled || confirmation) return;
      selectedDevice = event.value;
      await pending;
      return run(() => {}, '');
    });
    click('pair-enable', async () => {
      if (!state || state.enabled) return;
      const value = selectedInterface;
      if (!interfaces?.some(item => item.address === value)) {
        notice = '请先选择可信的私有局域网接口。';
        return;
      }
      state = await api.enable(value);
      if (stopped) return;
      await panel.control('pair-interface').update({value: ''});
      interfaces = null;
      selectedInterface = '';
      notice = '';
    });
    click('pair-generate', async () => {
      if (state?.enabled && !state.paused) { state = await api.generate(); notice = '已更换配对码。已授权手机可以继续连接。'; }
    });
    click('pair-pause', async () => {
      if (state?.enabled) { state = await api.setPaused(!state.paused); notice = ''; }
    });
    click('pair-disable', async () => {
      if (!state?.enabled) return;
      state = await api.disable();
      confirmation = null;
      selectedDevice = '';
      notice = '';
      if (!stopped && !state.enabled) interfaces = await api.interfaces();
    });
    click('pair-revoke', async () => {
      confirmation = state?.devices.find(device => device.senderId === selectedDevice) || null;
      notice = confirmation ? '' : '请先选择要撤权的手机。';
    });
    click('pair-cancel-revoke', () => { confirmation = null; });
    click('pair-confirm-revoke', async () => {
      if (!confirmation) return;
      const device = currentDevice(confirmation);
      confirmation = null;
      if (!device) { notice = '该手机的授权已变更。请重新选择。'; return; }
      state = await api.revoke(device.epoch);
      if (!currentDevice(device)) selectedDevice = '';
      notice = currentDevice(device) ? '撤权未确认。设备列表将自动更新。' : '已撤销所选手机的授权。';
    });
  }

  return {
    refresh,
    async resetDisclosures() {
      await Promise.all(disclosures.map(show => show(false)));
      if (!stopped) await syncAccessibility();
    },
    stop() { stopped = true; stopTimer(); },
  };
};
