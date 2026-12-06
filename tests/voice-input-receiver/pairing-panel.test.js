'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const appPath = join(__dirname, '../../apps/voice-input-receiver');
const source = readFileSync(join(appPath, 'pairing-panel.js'), 'utf8');
const html = readFileSync(join(appPath, 'panel.html'), 'utf8');
const controlIds = new Set(Array.from(html.matchAll(/\bid="([\w-]+)"/g), match => match[1]));
const nowMs = 1_800_000_000_000;

function fixture(api, hooks = {}) {
  let retry;
  let now = nowMs;
  const context = {
    Date: {now: () => now},
    setTimeout(fn) { retry = fn; return fn; },
    clearTimeout() { retry = undefined; },
  };
  runInNewContext(source, context);
  const controls = new Map();
  const copied = [];
  const windows = [];
  const notices = [];
  const waiting = [];
  const controller = context.VoiceReceiverPairingPanel({controls: () => [], async show() {
    windows.push(['show', controls.get('pair-code').state.text, controls.get('pair-address').state.text]);
  }, async hide() { windows.push(['hide']); }, control(id) {
    assert.ok(controlIds.has(id), 'Missing panel control: ' + id);
    if (!controls.has(id)) {
      const state = {};
      controls.set(id, {
        state,
        async update(patch) { Object.assign(state, patch); },
        on(event, fn) { this[event] = fn; },
      });
    }
    return controls.get(id);
  }}, api, text => copied.push(text), {
    afterShow: async () => {},
    setWaiting: async value => waiting.push(value),
    notifyWaiting: async (...args) => notices.push(args),
    ...hooks,
  });
  return {
    controller, controls, copied, windows, notices, waiting,
    shown: id => controls.get(id).state,
    tick: (ms = 500) => { now += ms; return retry(); },
    hasTimer: () => Boolean(retry),
  };
}

const ready = {
  enabled: true, paused: false, networkReady: true, codeState: 'OPEN',
  code: '012345', address: '192.0.2.10:44321',
};

test('late open and close events preserve the latest observed intent', async () => {
  const {controller, windows, tick} = fixture(bridge({async status() { return ready; }}));
  await controller.refresh();
  await tick(500);
  await controller.requestOpen();
  await controller.cancelOpen(nowMs + 400);
  assert.deepEqual(windows.map(([action]) => action), ['show', 'show']);
  await controller.cancelOpen(nowMs + 600);
  await controller.requestOpen(nowMs + 550);
  assert.deepEqual(windows.map(([action]) => action), ['show', 'show', 'hide']);
  await controller.requestOpen(nowMs + 700);
  assert.deepEqual(windows.map(([action]) => action), ['show', 'show', 'hide', 'show']);
});

function bridge(methods) {
  return {interfaces: async () => [], ...methods,
    setAutoPairing: methods.setAutoPairing || (() => assert.fail('Unexpected auto pairing call'))};
}

test('shows a six-digit code and copyable HTTPS address, clears both on connection loss, and recovers', async () => {
  let status = ready;
  const {controller, controls, copied, shown, tick, windows} = fixture(bridge({async status() {
    if (!status) throw Error('offline');
    return status;
  }}));
  await controller.refresh();
  assert.equal(shown('pair-code').text, '012345');
  assert.equal(shown('pair-connection').visible, true);
  assert.equal(shown('pair-manual').visible, true);
  assert.equal(shown('pair-address').text, 'https://192.0.2.10:44321');
  await controls.get('pair-copy').click();
  assert.deepEqual(copied, ['https://192.0.2.10:44321']);

  status = {...ready, codeState: 'USED', code: '012345'};
  await tick();
  assert.equal(shown('pair-connection').visible, false);
  assert.equal(shown('pair-manual').visible, false);
  assert.deepEqual(windows, [['show', '012345', 'https://192.0.2.10:44321'], ['hide']]);

  for (const next of [{...ready, paused: true}, {...ready, networkReady: false}, null]) {
    status = next;
    await tick();
    assert.equal(shown('pair-code').text, '');
    assert.equal(shown('pair-address').text, '');
    assert.equal(shown('pair-connection').visible, false);
    assert.equal(shown('pair-manual').visible, false);
    assert.equal(shown('pair-auto').visible, false);
  }
  await controls.get('pair-copy').click();
  assert.equal(copied.length, 1);
  status = {...ready, address: '192.0.2.25:44321'};
  await tick();
  assert.equal(shown('pair-code').text, '012345');
  assert.equal(shown('pair-address').text, 'https://192.0.2.25:44321');
  controller.stop();
});

test('automatically starts pairing on en0 and shows the connection controls on first refresh', async () => {
  const calls = [];
  let status = {enabled: false, networkReady: false};
  const {controller, shown} = fixture(bridge({
    status: async () => status,
    interfaces: async () => [{address: '192.0.2.11', name: 'en1'}, {address: '192.0.2.10', name: 'en0'}],
    async enable(address) { calls.push(address); return status = ready; },
  }));
  await controller.refresh();
  assert.deepEqual(calls, ['192.0.2.10']);
  for (const id of ['pair-setup', 'pair-interface', 'pair-enable']) assert.equal(controlIds.has(id), false);
  assert.equal(shown('pair-code').text, '012345');
  assert.equal(shown('pair-auto').visible, true);
  assert.equal(shown('pair-address').text, 'https://192.0.2.10:44321');
  controller.stop();
});

test('waits for en0 and starts pairing once it becomes available', async () => {
  let enabled = false;
  const interfaces = [{address: '192.0.2.11', name: 'en1'}];
  const calls = [];
  const {controller, shown, tick} = fixture(bridge({
    status: async () => enabled ? ready : {enabled: false, networkReady: false},
    interfaces: async () => interfaces,
    async enable(address) { calls.push(address); enabled = true; return ready; },
  }));
  await controller.refresh();
  assert.equal(shown('pair-connection').visible, false);
  assert.deepEqual(calls, []);

  interfaces.push({address: '192.0.2.10', name: 'en0'});
  await tick();
  await tick();
  assert.deepEqual(calls, ['192.0.2.10']);
  assert.equal(shown('pair-connection').visible, true);
  controller.stop();
});

test('rebinds to the new en0 address when the old listener is no longer reachable', async () => {
  let status = ready;
  const calls = [];
  const interfaces = [{address: '192.0.2.11', name: 'en1'}];
  const {controller, shown, tick} = fixture(bridge({
    status: async () => status,
    interfaces: async () => interfaces,
    async enable(address) {
      calls.push(address);
      return status = {...ready, address: address + ':44322'};
    },
  }));
  await controller.refresh();
  status = {enabled: false, networkReady: false};
  await tick();
  assert.equal(shown('pair-auto').visible, false);
  assert.deepEqual(calls, []);

  interfaces.push({address: '192.0.2.12', name: 'en0'});
  await tick();
  assert.deepEqual(calls, ['192.0.2.12']);
  assert.equal(shown('pair-address').text, 'https://192.0.2.12:44322');
  assert.equal(shown('pair-auto-switch').checked, false);
  controller.stop();
});

test('uses the returned deadline on enable, refresh, expiration and explicit disable', async () => {
  let status = ready;
  const calls = [];
  const {controller, controls, shown, tick, hasTimer} = fixture(bridge({
    status: async () => status,
    async setAutoPairing(enabled) {
      calls.push(enabled);
      return status = {...ready, autoPairingUntilMs: enabled ? nowMs + 120_000 : 0};
    },
  }));
  await controller.refresh();
  assert.equal(shown('pair-auto-switch').checked, false);
  assert.equal(shown('pair-auto-timer').visible, false);
  await controls.get('pair-auto-switch').change({checked: true});
  assert.equal(shown('pair-auto-switch').checked, true);
  assert.equal(shown('pair-auto-timer').text, '02:00');
  await tick(44_230);
  await controller.refresh();
  assert.equal(shown('pair-auto-timer').text, '01:16');
  assert.deepEqual(calls, [true]);
  await tick(75_770);
  assert.equal(shown('pair-auto-switch').checked, false);
  assert.equal(shown('pair-auto-timer').visible, false);
  assert.equal(shown('pair-code').text, '012345');
  assert.deepEqual(calls, [true]);

  status = {...ready, autoPairingUntilMs: nowMs + 240_000};
  await controller.refresh();
  assert.equal(shown('pair-auto-switch').checked, true);
  await controls.get('pair-auto-switch').change({checked: false});
  assert.equal(shown('pair-auto-switch').checked, false);
  assert.deepEqual(calls, [true, false]);
  controller.stop();
  assert.equal(hasTimer(), false);
});

test('does not show an active countdown after the host rejects enabling or reports network loss', async () => {
  let status = ready;
  const {controller, controls, shown, tick} = fixture(bridge({
    status: async () => status,
    async setAutoPairing() { throw Error('not ready'); },
  }));
  await controller.refresh();
  const checkbox = controls.get('pair-auto-switch');
  checkbox.state.checked = true;
  await checkbox.change({checked: true});
  assert.equal(shown('pair-auto-switch').checked, false);
  assert.equal(shown('pair-auto-timer').visible, false);
  await tick();
  status = {...ready, autoPairingUntilMs: nowMs + 100_000};
  await tick();
  assert.equal(shown('pair-auto-switch').checked, true);
  status = {...status, networkReady: false};
  await tick();
  assert.equal(shown('pair-auto-switch').checked, false);
  assert.equal(shown('pair-auto-timer').visible, false);
  controller.stop();
});

test('shows a transient success only for a new saved pairing epoch, with the current host code', async () => {
  let status = {...ready, lastPairing: {epoch: 'previous', name: '旧手机'}};
  const {controller, shown, tick} = fixture(bridge({status: async () => status}));
  await controller.refresh();
  assert.equal(shown('pair-toast').visible, false);

  status = {...ready, code: '043210', lastPairing: {epoch: 'first', name: 'Pixel 5'}};
  await tick();
  assert.equal(shown('pair-toast').visible, true);
  assert.equal(shown('pair-toast-message').text, 'Pixel 5');
  assert.equal(shown('pair-code').text, '043210');
  await tick(2999);
  assert.equal(shown('pair-toast').visible, true);
  await tick(1);
  assert.equal(shown('pair-toast').visible, false);
  assert.equal(shown('pair-toast-message').text, '');
  await controller.refresh();
  assert.equal(shown('pair-toast').visible, false);

  status = {...ready, lastPairing: {epoch: 'second', name: 'Pixel 5'}};
  await tick();
  assert.equal(shown('pair-toast').visible, true);
  controller.stop();
});

test('cancels an explicit open while binding and never reveals a stale session', async () => {
  let status = {enabled: false, networkReady: false};
  let finish;
  let entered;
  const binding = new Promise(resolve => { entered = resolve; });
  const {controller, notices, windows, waiting, tick} = fixture(bridge({
    status: async () => status,
    interfaces: async () => [{name: 'en0', address: '192.0.2.10'}],
    enable: async () => {
      entered();
      await new Promise(resolve => { finish = resolve; });
      return status = ready;
    },
  }));
  const opened = controller.requestOpen();
  await binding;
  assert.deepEqual(notices, [[true, undefined]]);
  assert.deepEqual(waiting, [true]);
  const cancelled = controller.cancelOpen();
  finish();
  await Promise.all([opened, cancelled]);
  await tick();
  assert.deepEqual(windows, []);
  assert.deepEqual(waiting, [true, false]);
  await controller.requestOpen();
  assert.deepEqual(windows, [['show', '012345', 'https://192.0.2.10:44321']]);
  controller.stop();
});

test('revalidates rendered credentials before show and fails closed for incomplete addresses', async () => {
  let next = ready;
  let reads = 0;
  const {controller, windows, shown, tick} = fixture(bridge({
    async status() { return ++reads === 1 ? ready : next; },
  }));
  next = {...ready, address: '192.0.2.10'};
  await controller.refresh();
  assert.deepEqual(windows, []);
  assert.equal(shown('pair-code').text, '');
  assert.equal(shown('pair-address').text, '');
  next = {...ready, address: '192.0.2.10:44322', code: '004321'};
  await tick();
  assert.deepEqual(windows, [['show', '004321', 'https://192.0.2.10:44322']]);
  controller.stop();
});

test('refreshes credentials on rebind and uses the same scan deadline through dropout and code rotation', async () => {
  const deadline = nowMs + 120_000;
  let status = {...ready, autoPairingUntilMs: deadline};
  const {controller, windows, shown, tick} = fixture(bridge({status: async () => status}));
  await controller.refresh();
  assert.equal(shown('pair-auto-timer').text, '02:00');
  status = {enabled: false, networkReady: false};
  await tick(5000);
  assert.deepEqual(windows.at(-1), ['hide']);
  assert.equal(shown('pair-auto-timer').visible, false);
  status = {...ready, address: '192.0.2.11:44322', code: '006789', autoPairingUntilMs: deadline};
  await tick(5000);
  assert.deepEqual(windows.at(-1), ['show', '006789', 'https://192.0.2.11:44322']);
  assert.equal(shown('pair-auto-timer').text, '01:50');
  status = {...status, code: '000123', lastPairing: {epoch: 'new', name: '合成手机'}};
  await tick(1000);
  assert.equal(shown('pair-code').text, '000123');
  assert.equal(shown('pair-auto-timer').text, '01:49');
  assert.equal(windows.length, 3);
  controller.stop();
});

test('responds to an open request during the cold bind and cancels before the bind returns', async () => {
  let status = {enabled: false, networkReady: false};
  let entered;
  let finish;
  const binding = new Promise(resolve => { entered = resolve; });
  const {controller, notices, waiting, windows} = fixture(bridge({
    status: async () => status,
    interfaces: async () => [{name: 'en0', address: '192.0.2.10'}],
    enable: async () => {
      entered();
      await new Promise(resolve => { finish = resolve; });
      return status = ready;
    },
  }));
  const startup = controller.refresh();
  await binding;
  await controller.requestOpen();
  assert.deepEqual(notices, [[true, undefined]]);
  await controller.cancelOpen();
  assert.deepEqual(waiting, [true, false]);
  finish();
  await startup;
  assert.deepEqual(windows, []);
  controller.stop();
});
