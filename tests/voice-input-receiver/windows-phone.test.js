'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {runtime} = require('./tools/phone-fixture/runtime');

const wifi = {name: 'Wi-Fi', address: '192.168.13.10'};
const ethernet = {name: '以太网', address: '172.16.10.2'};
const offline = {enabled: false, paused: false, networkReady: false, devices: []};
const device = {name: '合成手机', epoch: '11111111-1111-4111-8111-111111111111'};

async function fixture({onWrite, initial, allowed = true, saved = true} = {}) {
  const calls = [];
  let networks = [wifi, ethernet], state = offline, job = null, failure = false;
  const pairing = {
    async interfaces() {return networks;},
    async status() {return state;},
    async enable(address) {
      calls.push(['enable', address]);
      if (failure) throw Error('unavailable');
      return state = {...offline, enabled: true, networkReady: true, codeState: 'OPEN', code: '012345', address: address + ':48448'};
    },
    async disable() {calls.push(['disable']); return state = offline;},
    async setAutoPairing(value) {
      calls.push(['auto', value]);
      return state = {...state, autoPairingUntilMs: value ? Date.now() + 120000 : 0};
    },
    async setPaused(paused) {
      calls.push(['pause', paused]);
      return state = {...state, paused, autoPairingUntilMs: 0};
    },
    async revoke(epoch) {
      calls.push(['revoke', epoch]);
      return state = {...state, devices: state.devices.filter(item => item.epoch !== epoch)};
    },
  };
  const draft = {async control(action, arg) {
    calls.push([action, arg]);
    if (action === 'take') {const next = job; job = null; return next;}
    if (action === 'allowed') return {allowed};
    if (action === 'complete') return {saved};
  }};
  const app = await runtime({pairing, draft, onWrite, initial});
  return {...app, calls, interfaces(values) {networks = values;}, failEnable() {failure = true;},
    async update(patch) {state = {...state, ...patch}; await app.tick();},
    async receive() {job = {id: 'synthetic-job', text: '合成文稿 🧪\n'}; await app.poll();},
    async start() {
      await app.click('back-to-pairing');
      app.state('phone-network').value = wifi.address;
      await app.click('phone-start');
    }};
}

test('Windows never binds on launch or open and filters duplicate, public, unassigned and stale choices', async () => {
  const f = await fixture();
  assert.deepEqual(f.shown, ['语音接收器']);
  assert.equal(f.state('back-to-pairing').text, '连接手机');
  f.interfaces([wifi, ethernet, {...wifi, name: 'VPN'}, ...['0.0.0.0', '127.0.0.1', '203.0.113.7', '172.32.0.1',
    '169.254.1.1', '10.0.0.999', '10.0.00.1', '10.0.0.1:80', '::1'].map(address => ({name: 'excluded', address}))]);
  await f.dispatch({id: 'voice-pairing.open'});
  assert.equal(f.shown.at(-1), '连接手机');
  assert.deepEqual(Array.from(f.state('phone-network').options, x => x.value), ['', ethernet.address]);
  await f.click('phone-start');
  assert.match(f.state('pair-notice').text, /选择/);
  f.state('phone-network').value = ethernet.address;
  f.interfaces([{...ethernet, name: 'Other adapter'}]);
  await f.click('phone-start');
  assert.match(f.state('pair-notice').text, /变更/);
  assert.equal(f.state('phone-network').value, '');
  f.interfaces([]);
  await f.click('phone-refresh');
  assert.equal(f.state('phone-start').disabled, true);
  assert.equal(f.state('pair-code').text, '');
  assert.ok(!f.calls.some(([op]) => op === 'enable'));
});

test('Windows presents the approved endpoint and new authorization, switches to the draft and revokes the selected epoch', async () => {
  const f = await fixture();
  await f.start();
  assert.equal(f.state('pair-code').text, '012345');
  assert.equal(f.state('pair-auto-switch').checked, false);
  assert.deepEqual(f.calls.filter(([op]) => op === 'enable'), [['enable', wifi.address]]);
  await f.click('pair-copy');
  assert.deepEqual(f.copied, ['https://' + wifi.address + ':48448']);
  await f.control('pair-auto-switch').change({checked: true});
  assert.equal(f.state('pair-auto-switch').checked, true);
  await f.update({lastPairing: device, devices: [device], code: '013456'});
  assert.equal(f.state('pair-toast-message').text, device.name);
  assert.equal(f.state('pair-code').text, '013456');
  assert.equal(f.state('phone-devices').visible, true);
  await f.click('phone-workflow');
  assert.equal(f.shown.at(-1), '语音接收器');
  assert.deepEqual(f.calls.at(-1), ['auto', false]);
  assert.equal(f.state('pair-code').text, '');
  await f.receive();
  assert.deepEqual(f.writes, ['原文\n合成文稿 🧪\n']);
  assert.match(f.state('test-status').text, /手机投递已写入/);
  assert.deepEqual(JSON.parse(f.calls.at(-1)[1]), {id: 'synthetic-job', state: 'APPLIED', start: 7});
  await f.click('back-to-pairing');
  await f.click('phone-pause');
  assert.equal(f.state('pair-address').text, '');
  assert.equal(f.state('phone-pause').text, '恢复手机接收');
  await f.click('phone-pause');
  assert.equal(f.state('pair-code').text, '013456');
  f.state('phone-device').value = 'unknown';
  await f.click('phone-revoke');
  assert.ok(!f.calls.some(([op]) => op === 'revoke'));
  f.state('phone-device').value = device.epoch;
  await f.click('phone-revoke');
  assert.deepEqual(f.calls.at(-1), ['revoke', device.epoch]);
  assert.equal(f.state('phone-devices').visible, false);
  await f.click('phone-stop');
  assert.equal(f.state('pair-address').text, '');
  assert.equal(f.state('phone-offline').visible, true);
  assert.equal(f.state('draft').value, f.writes[0]);
});

test('Windows clears stale credentials on loss, does not auto-bind and exposes a failed bind', async () => {
  const f = await fixture();
  await f.start();
  await f.update(offline);
  assert.equal(f.state('pair-code').text, '');
  assert.equal(f.state('pair-address').text, '');
  await f.tick();
  assert.equal(f.calls.filter(([op]) => op === 'enable').length, 1);
  f.state('phone-network').value = wifi.address;
  f.failEnable();
  await f.click('phone-start');
  assert.match(f.state('pair-notice').text, /开启失败/);
  await f.tick();
  assert.match(f.state('pair-notice').text, /开启失败/);
  assert.equal(f.state('pair-code').text, '');
});

test('Windows rejects an incomplete bridge and refuses writes without an explicit last-moment grant', async () => {
  const partial = await runtime({pairing: {enable: undefined}, draft: {control() {assert.fail('partial bridge');}}});
  await partial.dispatch({id: 'voice-pairing.open'});
  assert.match(partial.state('notice').text, /未能加载手机接收服务/);
  for (const allowed of [false, undefined, 1, 'true']) {
    const f = await fixture({allowed: allowed ?? null});
    await f.receive();
    assert.equal(f.writes.length, 0);
    assert.equal(JSON.parse(f.calls.at(-1)[1]).state, 'NOT_APPLIED');
  }
});

test('Windows does not replay or acknowledge an uncertain readback or an unsaved receipt', async () => {
  for (const options of [{onWrite() {}}, {saved: false}]) {
    const f = await fixture(options);
    await f.receive();
    assert.equal(f.calls.at(-1)[0], 'unbind');
    assert.equal(JSON.parse(f.calls.at(-2)[1]).state, options.onWrite ? 'UNKNOWN' : 'APPLIED');
    assert.match(f.state('delivery-status').text, /待核对/);
    assert.match(f.state('test-status').text, /核对正文，勿重发/);
    await f.receive();
    assert.equal(f.writes.length, 1);
    assert.equal(f.state('bind-draft').visible, true);
    await f.click('bind-draft');
    assert.doesNotMatch(f.state('test-status').text, /勿重发/);
  }
});

test('Windows retains the draft and explicit phone outcome after user hide, local self-test and second launch', async () => {
  const f = await fixture();
  await f.start();
  await f.control('pair-auto-switch').change({checked: true});
  await f.dispatch({id: 'voice-pairing.window-hidden'});
  assert.deepEqual(f.calls.at(-1), ['auto', false]);
  assert.equal(f.state('pair-code').text, '');
  await f.receive();
  await f.dispatch({id: 'opendesk.open', source: 'second-instance'});
  await f.click('run-test');
  assert.match(f.state('test-status').text, /手机投递已写入.*自测成功/);
  assert.ok(f.state('draft').value.startsWith('原文\n合成文稿 🧪\n'));
  assert.equal(f.calls.filter(([op]) => op === 'enable').length, 1);
});

test('Windows reports a full panel without truncation, write or successful acknowledgement', async () => {
  const f = await fixture({initial: 'x'.repeat(128 * 1024)});
  await f.receive();
  assert.equal(f.writes.length, 0);
  assert.equal(JSON.parse(f.calls.at(-1)[1]).state, 'NOT_APPLIED');
  assert.match(f.state('test-status').text, /已满.*未写入/);
});
