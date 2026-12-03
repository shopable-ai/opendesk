'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const source = readFileSync(join(__dirname, '../../apps/voice-input-receiver/pairing-panel.js'), 'utf8');

function fixture(api) {
  let retry;
  const context = {
    setTimeout(fn) { retry = fn; return fn; },
    clearTimeout() { retry = undefined; },
  };
  runInNewContext(source, context);
  const controls = new Map();
  const controller = context.VoiceReceiverPairingPanel({controls: () => [], on() {}, control(id) {
    if (!controls.has(id)) {
      const state = {};
      const control = {
        state,
        async update(patch) { Object.assign(state, patch); },
        async getState() { return state; },
        on(event, fn) { this[event] = fn; },
      };
      controls.set(id, control);
    }
    return controls.get(id);
  }}, api);
  return {controller, controls, tick: () => retry()};
}

const ready = {
  enabled: true, paused: false, networkReady: true, codeState: 'OPEN',
  code: '012345', address: '192.0.2.10:44321', devices: [],
};

test('hides code and address on pause or loss and restores leading zero after polling', async () => {
  let status = ready;
  const {controller, controls, tick} = fixture({async status() {
    if (!status) throw new Error('offline');
    return status;
  }});
  const shown = id => controls.get(id).state;
  await controller.refresh();
  assert.equal(shown('pair-code').value, ready.code);
  assert.equal(shown('pair-connection').visible, true);

  for (const next of [{...ready, paused: true}, {...ready, networkReady: false}, null]) {
    status = next;
    await tick();
    assert.equal(shown('pair-code').value, '');
    assert.equal(shown('pair-address').value, '');
    assert.equal(shown('pair-connection').visible, false);
  }
  status = ready;
  await tick();
  assert.equal(shown('pair-code').value, ready.code);
  assert.equal(shown('pair-connection').visible, true);
  controller.stop();
});

test('disclosures keep the first screen focused when the window is reopened', async () => {
  const {controller, controls} = fixture({async status() { return ready; }});
  await controller.refresh();
  for (const id of ['pair-address', 'pair-management', 'target', 'tools']) {
    await controls.get(id + '-toggle').click();
    assert.equal(controls.get(id + '-body').state.visible, true);
  }
  await controller.resetDisclosures();
  for (const id of ['pair-address', 'pair-management', 'target', 'tools']) {
    assert.equal(controls.get(id + '-body').state.visible, false);
    assert.equal(controls.get(id + '-toggle').state.active, false);
  }
  assert.equal(controls.get('pair-code').state.value, ready.code);
  controller.stop();
});
