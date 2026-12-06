import assert from 'node:assert/strict';
import test from 'node:test';
import backend from '../../apps/screen-recorder/openscreen-runtime.js';

test('does not advertise OpenScreen when its staged helper cannot start', async () => {
  const recorder = backend.makeOpenScreenBackend({
    directory: '/app/bin/macos',
    stat: () => ({type: 'file'}),
    run: async (_program, [action]) => {
      if (action === 'audio-features') return {stdout: '{"system":true}'};
      assert.equal(action, 'region-capability');
      throw new Error('Helper cannot run on this system');
    },
  });
  await assert.rejects(recorder.discover(), /Helper cannot run/);
  const capability = recorder.recordingCapabilities();
  assert.equal(capability.supported, false);
  assert.equal(capability.targets.region, false);
  assert.equal(capability.audioModes, undefined);
});

for (const scenario of ['display', 'window', 'region', 'spotlight display', 'spotlight region', 'collision', 'lost stop reply', 'lost publish reply']) {
  test('OpenScreen stop and publication: ' + scenario, async () => {
    const directory = '/app/bin/macos';
    const session = '/private/tmp/opendesk-openscreen-r1';
    const capture = session + '/capture.mp4';
    const output = '/movies/recording-r1.mp4';
    const calls = [];
    let finishRecord;
    let staged = false;
    let published = false;
    const window = scenario === 'window';
    const region = scenario.endsWith('region');
    const spotlight = scenario.startsWith('spotlight') ? {mode: 'fixed', radius: 25, opacity: 70, x: 0.2, y: 0.9} : undefined;
    const bounds = {x: -540, y: 112, width: 48, height: 32};
    const displayGeometry = {x: -1920, y: 0, width: 1920, height: 1080, pixelWidth: 3840, pixelHeight: 2160, scale: 2};
    const target = window ? {type: 'window', windowId: 22, windowOwnerPid: 33}
      : region ? {type: 'region', displayId: '1', ...bounds} : {type: 'display', displayId: '1'};
    const timeout = () => Object.assign(new Error('Command timed out'), {code: 'TIMEOUT'});
    const recorder = backend.makeOpenScreenBackend({
      directory,
      stat: path => path.startsWith(directory) || (path === capture && staged) || (path === output && published)
        ? {type: 'file', size: 1000} : null,
      delay: async () => {},
      now: () => 0,
      run: async (_program, [action, ...args]) => {
        calls.push(action);
        switch (action) {
          case 'audio-features': return {stdout: '{"system":true,"microphone":true,"spotlightVersion":1}'};
          case 'region-capability':
            assert.deepEqual(args, [directory + '/openscreen-screencapturekit-helper']);
            return {stdout: '{"guardedRegionVersion":1}'};
          case 'create-session': return {stdout: JSON.stringify({directory: session})};
          case 'preflight-publish':
            assert.deepEqual(args, [session, output]);
            return {};
          case 'record': {
            const request = JSON.parse(args[2]);
            assert.equal(request.outputs.screenPath, capture);
            assert.deepEqual(request.excludedWindowIds, window ? [] : [101]);
            assert.deepEqual(request.source, window ? {...target, sourceId: 'window:22:0'}
              : {type: target.type, sourceId: 'screen:1:0', displayId: 1, ...(region ? {bounds, displayGeometry} : {})});
            assert.equal(request.hideDesktopIcons, false);
            assert.deepEqual(request.spotlight, spotlight);
            assert.equal(request.audio.system.enabled || request.audio.microphone.enabled || request.webcam.enabled, false);
            return new Promise(resolve => { finishRecord = resolve; });
          }
          case 'status': return {stdout: '{"phase":"recording"}'};
          case 'stop':
            staged = true;
            finishRecord({stdout: JSON.stringify({output: capture, sizeBytes: 1000,
              ...(region ? {confirmedRegion: {displayId: 1, ...bounds, displayGeometry}} : {})})});
            if (scenario === 'lost stop reply') throw timeout();
            return {};
          case 'publish':
            assert.deepEqual(args, [session, output]);
            if (published) return {};
            assert.equal(staged, true);
            if (scenario === 'collision') throw new Error('Destination already exists');
            staged = false;
            published = true;
            if (scenario === 'lost publish reply') throw timeout();
            return {};
          case 'cleanup':
            assert.equal(staged, false);
            return {};
          default: throw new Error('Unexpected command ' + action);
        }
      },
    });
    if (region || spotlight) {
      await recorder.discover();
      assert.equal(recorder.recordingCapabilities().targets.region, true);
      assert.equal(recorder.recordingCapabilities().spotlight, true);
    }
    const handle = await recorder.start({target, fps: 30,
      output, showCursor: false, indicatorWindowId: 101, spotlight, ...(region ? {displayGeometry} : {})});
    if (scenario === 'collision') {
      await assert.rejects(handle.stop(), error => {
        assert.equal(error.captureEnded, true);
        assert.deepEqual(error.recovery, {path: capture, sizeBytes: 1000});
        return true;
      });
      assert.equal(staged, true);
    } else {
      const receipt = await handle.stop();
      assert.equal(receipt.output, output);
      assert.deepEqual(receipt.target, target);
      if (region) assert.deepEqual(receipt.confirmedRegion, {displayId: 1, ...bounds, displayGeometry});
    }
    await handle.completion;
    assert.deepEqual(calls, [...(region || spotlight ? ['audio-features', 'region-capability'] : []),
      'create-session', 'preflight-publish', 'record', 'status', 'stop', 'publish',
      ...(scenario === 'lost publish reply' ? ['publish'] : []),
      ...(scenario === 'collision' ? [] : ['cleanup'])]);
  });
}

test('Spotlight cannot fall through to an older bridge or a window capture', async () => {
  const spotlight = {mode: 'follow', radius: 23, opacity: 65, x: 0.5, y: 0.5};
  for (const version of [undefined, 1]) {
    const recorder = backend.makeOpenScreenBackend({directory: '/app/bin/macos', stat: () => ({type: 'file'}),
      run: async (_path, [verb]) => {
        if (verb === 'audio-features') return {stdout: JSON.stringify({spotlightVersion: version})};
        if (verb === 'region-capability') return {stdout: '{}'};
        assert.fail('Unsupported spotlight reached session setup: ' + verb);
      }});
    await recorder.discover();
    const target = version ? {type: 'window', windowId: 31, windowOwnerPid: 32} : {type: 'display', displayId: '1'};
    await assert.rejects(recorder.start({target, spotlight, indicatorWindowId: 101}), /SPOTLIGHT_SOURCE_UNSUPPORTED/);
  }
});

test('display recording requires a native indicator ID before launching the helper', async () => {
  const recorder = backend.makeOpenScreenBackend({
    directory: '/app/bin/macos',
    stat: () => ({type: 'file'}),
    run: () => assert.fail('No OpenScreen command should run without a target for indicator exclusion'),
  });
  await assert.rejects(recorder.start({target: {type: 'display', displayId: '1'}, indicatorWindowId: null}),
    /VISIBLE_RECORDING_INDICATOR_REQUIRED/);
});

for (const successful of [true, false]) {
  test('OpenScreen target closure ' + (successful ? 'publishes the completed file' : 'reports failure without publishing'), async () => {
    const recording = Promise.withResolvers();
    const session = '/tmp/window-closed';
    const capture = session + '/capture.mp4';
    const output = '/movies/window.mp4';
    const target = {type: 'window', windowId: 42, windowOwnerPid: 123};
    const calls = [];
    let closed = false;
    let published = false;
    const recorder = backend.makeOpenScreenBackend({
      directory: '/bin/macos', now: () => 0,
      stat: path => (path.startsWith('/bin/macos/') || (path === capture && closed && successful) ||
        (path === output && published)) ? {type: 'file', size: 1000} : null,
      async run(_path, [action]) {
        calls.push(action);
        switch (action) {
          case 'create-session': return {stdout: JSON.stringify({directory: session})};
          case 'preflight-publish': case 'cleanup': return {};
          case 'record': return recording.promise;
          case 'status': return {stdout: JSON.stringify(closed ? {phase: 'failed', stopReason: 'window-closed'} : {phase: 'recording'})};
          case 'publish': published = true; return {};
          default: assert.fail('Unexpected command: ' + action);
        }
      },
    });
    const handle = await recorder.start({target, output, fps: 30});
    closed = true;
    if (successful) recording.resolve({stdout: JSON.stringify({output: capture, sizeBytes: 1000, stopReason: 'window-closed'})});
    else recording.reject(new Error('Writer failed'));
    assert.deepEqual(await handle.completion, {stopReason: 'window-closed'});
    if (successful) {
      const result = await handle.stop();
      assert.equal(result.stopReason, 'window-closed');
      assert.equal(result.output, output);
      assert.deepEqual(result.target, target);
    } else {
      await assert.rejects(handle.stop(), {message: 'Writer failed', stopReason: 'window-closed', captureEnded: true});
    }
    assert.deepEqual(calls.slice(4), [successful ? 'publish' : 'status', 'cleanup']);
  });
}

test('region recording rejects invalid geometry before launching the helper', async () => {
  const recorder = backend.makeOpenScreenBackend({
    directory: '/app/bin/macos',
    stat: () => ({type: 'file'}),
    run: async (_program, [action]) => {
      if (action === 'audio-features') return {stdout: '{}'};
      if (action === 'region-capability') return {stdout: '{"guardedRegionVersion":1}'};
      assert.fail('No recording command should run for invalid region geometry');
    },
  });
  await recorder.discover();
  await assert.rejects(recorder.start({target: {type: 'region', displayId: '1', x: 10, y: 10,
    width: 23, height: 24}, indicatorWindowId: 101}), /OPENSCREEN_REGION_INVALID/);
});

test('an unavailable destination is rejected before capture and discards its private session', async () => {
  const calls = [];
  const recorder = backend.makeOpenScreenBackend({
    directory: '/app/bin/macos',
    stat: () => ({type: 'file'}),
    run: async (_path, [action]) => {
      calls.push(action);
      if (action === 'create-session') return {stdout: '{"directory":"/tmp/staged"}'};
      if (action === 'preflight-publish') throw new Error('destination must be on the same volume');
      assert.equal(action, 'cleanup');
    },
  });
  await assert.rejects(recorder.start({target: {type: 'display', displayId: '1'}, output: '/mnt/other/capture.mp4',
    indicatorWindowId: 101}), {code: 'RECORDING_OUTPUT_FOLDER_UNAVAILABLE'});
  assert.deepEqual(calls, ['create-session', 'preflight-publish', 'cleanup']);
});
