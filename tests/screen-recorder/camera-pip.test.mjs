import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import core from '../../apps/screen-recorder/native-core.js';
import cameraPanel from '../../apps/screen-recorder/native-camera-panel.js';

const settings = {enabled: false, deviceId: '', shape: 'circle', position: 'bottom-right', widthPercent: 24};
const pip = {deviceId: 'fixture-camera', shape: 'circle', position: 'top-left', widthPercent: 45};
const target = {type: 'display', displayId: '1', displayIndex: 1};

test('Camera PiP options are explicit, bounded and omitted from old requests', () => {
  const base = {confirmed: true, target};
  assert.equal('cameraPiP' in core.validateStart(base), false);
  assert.deepEqual(core.validateStart({...base, cameraPiP: pip}).cameraPiP, pip);
  const {shape, ...legacy} = pip;
  assert.deepEqual(core.validateStart({...base, cameraPiP: legacy}).cameraPiP, legacy);
  assert.equal(core.validateStart({...base, cameraPiP: {...pip, shape: 'rectangle'}}).cameraPiP.shape, 'rectangle');
  for (const cameraPiP of [null, {...pip, deviceId: ''}, {...pip, position: 'center'},
    {...pip, widthPercent: 46}, {...pip, widthPercent: 15.5}, {...pip, enabled: true}, {...pip, shape: 'oval'}, {...pip, shape: null}]) {
    assert.throws(() => core.validateStart({...base, cameraPiP}), /CAMERA_PIP_INVALID/);
  }
});

test('Camera panel probes without requesting, requires an enumerated device, and commits only on Apply', async t => {
  const handlers = {};
  const notices = [], probes = [], applied = [];
  const mockWindow = {
    on(name, fn) { handlers[name] = fn; },
    async show() {},
    async postMessage(state) { notices.push(state); },
    async close() { handlers.close(); },
  };
  const originalUI = globalThis.ui;
  globalThis.ui = {createTrustedWindow: async ({content}) => {
    const file = new URL('../../apps/screen-recorder/' + content.file, import.meta.url);
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), content.sha256);
    return mockWindow;
  }};
  t.after(() => { globalThis.ui = originalUI; });
  let authorization = 'not-determined';
  let cameraShapes = ['circle', 'rectangle'];
  let closed = 0;
  const options = {
    settings, supported: true,
    async cameraPiPStatus({requestAccess, signal}) {
      assert.equal(signal.aborted, false);
      probes.push(requestAccess);
      if (requestAccess) authorization = 'authorized';
      return {authorization, cameraShapes, devices: [{id: pip.deviceId, label: 'Fixture'}]};
    },
    onApply(value) { applied.push(value); return true; },
    onClose() { closed++; },
  };
  await cameraPanel.openCameraPanel(options);
  assert.deepEqual(probes, [false]);
  assert.match(notices.at(-1).reason, /授权/);
  const send = (action, value) => handlers.message({value: {action, value}});
  await send('apply', {enabled: true, ...pip});
  assert.equal(applied.length, 0);
  await send('request');
  assert.equal(probes.at(-1), true);
  assert.equal(notices.at(-1).authorization, 'authorized');
  await send('apply', {enabled: true, ...pip, deviceId: 'gone'});
  assert.match(notices.at(-1).reason, /不可用/);
  assert.equal(applied.length, 0);
  cameraShapes = ['rectangle'];
  await send('apply', {enabled: true, ...pip});
  assert.match(notices.at(-1).reason, /镜头形状/);
  assert.equal(applied.length, 0);
  cameraShapes = ['circle', 'rectangle'];
  await send('close');
  assert.equal(closed, 1);
  assert.equal(applied.length, 0);
  await cameraPanel.openCameraPanel(options);
  await send('apply', {enabled: true, ...pip});
  assert.equal(closed, 2);
  assert.deepEqual(applied, [{enabled: true, ...pip}]);
  await cameraPanel.openCameraPanel({...options, supported: false});
  assert.match(notices.at(-1).reason, /MP4/);
  await send('close');
});
