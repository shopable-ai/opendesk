import assert from 'node:assert/strict';
import test from 'node:test';
import backend from '../../apps/screen-recorder/openscreen-runtime.js';

for (const scenario of ['display', 'window', 'collision', 'lost stop reply', 'lost publish reply']) {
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
    const target = window ? {type: 'window', windowId: 22, windowOwnerPid: 33} : {type: 'display', displayId: '1'};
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
          case 'create-session': return {stdout: JSON.stringify({directory: session})};
          case 'record': {
            const request = JSON.parse(args[2]);
            assert.equal(request.outputs.screenPath, capture);
            assert.deepEqual(request.excludedWindowIds, window ? [] : [101]);
            assert.deepEqual(request.source, window ? {...target, sourceId: 'window:22:0'}
              : {type: 'display', sourceId: 'screen:1:0', displayId: 1});
            assert.equal(request.hideDesktopIcons, false);
            assert.equal(request.audio.system.enabled || request.audio.microphone.enabled || request.webcam.enabled, false);
            return new Promise(resolve => { finishRecord = resolve; });
          }
          case 'status': return {stdout: '{"phase":"recording"}'};
          case 'stop':
            staged = true;
            finishRecord({stdout: JSON.stringify({output: capture, sizeBytes: 1000})});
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
    const handle = await recorder.start({target, fps: 30,
      output, showCursor: false, indicatorWindowId: 101});
    if (scenario === 'collision') {
      await assert.rejects(handle.stop(), error => error.captureEnded === true && error.message.includes(session));
      assert.equal(staged, true);
    } else {
      const receipt = await handle.stop();
      assert.equal(receipt.output, output);
      assert.deepEqual(receipt.target, target);
    }
    await handle.completion;
    assert.deepEqual(calls, ['create-session', 'record', 'status', 'stop', 'publish',
      ...(scenario === 'lost publish reply' ? ['publish'] : []),
      ...(scenario === 'collision' ? [] : ['cleanup'])]);
  });
}
