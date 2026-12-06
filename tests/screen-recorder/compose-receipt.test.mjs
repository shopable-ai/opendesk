import assert from 'node:assert/strict';
import test from 'node:test';
import engine from '../../apps/screen-recorder/openscreen-runtime.js';

const cameraPiP = {deviceId: 'fixture', position: 'bottom-right', widthPercent: 28};
const circle = {...cameraPiP, shape: 'circle'};
const watermark = {kind: 'image', position: 'bottomRight', size: 24, opacity: 100, bytes: new Uint8Array([1])};
const spotlight = {mode: 'follow', radius: 23, opacity: 60, x: 0.5, y: 0.5};
const drawingMarks = [{kind: 'text', color: '#ffffff', width: 2, points: [[2000, 4000]], text: '屏幕重点'}];
const composedOptions = {cameraPiP, watermark, spotlight, drawingMarks, overlayWindowIds: [18, 12]};

for (const scenario of [
  {name: 'camera receipt absent', options: {cameraPiP}, receipts: {}, error: /CAMERA_PIP_NOT_CONFIRMED/},
  {name: 'shape receipt absent', options: {cameraPiP: circle}, receipts: {cameraPiPVersion: 1}, error: /CAMERA_SHAPE_NOT_CONFIRMED/},
  {name: 'wrong shape in receipt', options: {cameraPiP: circle}, receipts: {cameraPiPVersion: 1, cameraShape: 'rectangle'}, error: /CAMERA_SHAPE_NOT_CONFIRMED/},
  {name: 'circle receipt accepted', options: {cameraPiP: circle}, receipts: {cameraPiPVersion: 1, cameraShape: 'circle'}},
  {name: 'watermark receipt absent', options: {watermark}, receipts: {}, error: /OPENSCREEN_WATERMARK_NOT_CONFIRMED/},
  {name: 'combined capability absent', noCapability: true, receipts: {}, error: /OPENSCREEN_CAMERA_WATERMARK_HELPER_UNAVAILABLE/},
  {name: 'combined receipt wrong version', receipts: {cameraPiPVersion: 1, watermarkVersion: 1, cameraWatermarkVersion: 2}, error: /OPENSCREEN_CAMERA_WATERMARK_NOT_CONFIRMED/},
  {name: 'combined receipts accepted', receipts: {cameraPiPVersion: 1, watermarkVersion: 1, cameraWatermarkVersion: 1}},
  {name: 'drawing stdin preserves Spotlight and guarded camera-watermark publication', options: composedOptions,
    receipts: {cameraPiPVersion: 1, watermarkVersion: 1, cameraWatermarkVersion: 1}},
  {name: 'drawing stdin still requires a combined camera-watermark receipt', options: composedOptions,
    receipts: {cameraPiPVersion: 1, watermarkVersion: 1}, error: /OPENSCREEN_CAMERA_WATERMARK_NOT_CONFIRMED/},
]) {
  test(scenario.name, async () => {
    const session = '/tmp/fixture', capture = session + '/capture.mp4', output = '/movies/fixture.mp4';
    const calls = [], files = new Map();
    const recording = Promise.withResolvers();
    const options = scenario.options ?? {cameraPiP, watermark};
    const withSize = {type: 'file', size: 100};
    const backend = engine.makeOpenScreenBackend({
      directory: '/bin', now: () => 0, delay: async () => {},
      stat: path => path.startsWith('/bin/') ? {type: 'file'} : files.get(path),
      stageWatermark(path) { files.set(path, {type: 'file'}); },
      removeWatermark(path) { assert.equal(files.delete(path), true); },
      async run(_program, [verb, , , json], commandOptions) {
        calls.push(verb);
        const response = value => ({stdout: JSON.stringify(value)});
        switch (verb) {
          case 'audio-features': return response({drawingVersion: 1, spotlightVersion: 1});
          case 'region-capability': return response({watermarkVersion: 1, cameraWatermarkVersion: scenario.noCapability ? 0 : 1});
          case 'create-session': return response({directory: session});
          case 'preflight-publish': return response({});
          case 'record': {
            assert.equal(json === '-', Boolean(options.drawingMarks));
            const request = JSON.parse(json === '-' ? commandOptions.input : json);
            assert.equal(request.webcam.enabled, Boolean(options.cameraPiP));
            assert.equal(request.webcam.shape, options.cameraPiP?.shape);
            assert.equal(Boolean(request.watermark), Boolean(options.watermark));
            assert.equal(request.watermark?.bytes, undefined);
            if (options.drawingMarks) {
              const {bytes, ...watermarkOptions} = watermark;
              assert.deepEqual(request.drawingMarks, drawingMarks);
              assert.deepEqual(request.spotlight, spotlight);
              assert.deepEqual(request.webcam, {enabled: true, width: 640, height: 480, fps: 30, ...cameraPiP});
              assert.deepEqual(request.watermark, watermarkOptions);
              assert.deepEqual(request.excludedWindowIds, [12, 18]);
            }
            return recording.promise;
          }
          case 'status': return response({phase: 'recording'});
          case 'stop':
            files.set(capture, withSize);
            recording.resolve(response({output: capture, sizeBytes: withSize.size, ...scenario.receipts}));
            return response({});
          case 'cleanup': files.delete(capture); return response({});
          case 'publish': files.set(output, withSize); files.delete(capture); return response({});
          default: assert.fail(verb);
        }
      },
    });
    await backend.discover();
    const start = backend.start({target: {type: 'display', displayId: '1'}, indicatorWindowId: 12, fps: 30, output, ...options});
    if (scenario.noCapability) {
      await assert.rejects(start, scenario.error);
      assert.equal(calls.includes('create-session'), false);
      return;
    }
    const handle = await start;
    assert.equal(files.has(session + '/watermark-source'), false);
    if (scenario.error) {
      await assert.rejects(handle.stop(), scenario.error);
      assert.equal(calls.includes('cleanup'), true);
      assert.equal(calls.includes('publish'), false);
      assert.equal(files.size, 0);
    } else {
      assert.equal((await handle.stop()).output, output);
      assert.deepEqual([...files.keys()], [output]);
    }
  });
}
