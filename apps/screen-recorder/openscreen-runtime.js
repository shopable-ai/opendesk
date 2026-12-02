const FORMAT = {extension: '.mp4', container: 'video/mp4', engine: 'openscreen'};
const COMMAND_OPTIONS = {timeout: 5000, emitOutput: false, maxOutputBytes: 65536};

function bridgeError(error) {
  const detail = String(error?.stderr || '').trim();
  return new Error(detail || String(error?.code || error?.message || error));
}

function makeOpenScreenBackend({directory, stat, run, delay, now}) {
  const bridge = directory + '/openscreen-session';
  const helper = directory + '/openscreen-screencapturekit-helper';
  const command = (args, opts = COMMAND_OPTIONS) => run(bridge, args, opts);
  const staged = () => stat(bridge)?.type === 'file' && stat(helper)?.type === 'file';
  let features = null;
  async function discover() {
    if (staged()) features = JSON.parse((await command(['audio-features'])).stdout);
  }
  function recordingCapabilities() {
    const supported = staged();
    return {
      supported,
      reason: supported ? '' : 'OpenScreen Helper 未构建',
      targets: {display: true, region: false, window: true},
      format: FORMAT,
      ...(features ? {
        pause: true,
        videoOptions: true,
        audioModes: ['none', ...(features.system ? ['system'] : []), ...(features.microphone ? ['microphone'] : []),
          ...(features.system && features.microphone ? ['mixed'] : [])],
      } : {}),
    };
  }

  async function pickWindow(indicatorWindowId, signal) {
    if (!staged()) throw new Error('OPENSCREEN_HELPER_NOT_STAGED');
    if (!Number.isInteger(indicatorWindowId) || indicatorWindowId < 1 || indicatorWindowId > 0xffffffff) {
      throw new Error('VISIBLE_RECORDING_INDICATOR_REQUIRED');
    }
    try {
      const response = await command(['pick-window', String(indicatorWindowId)], {...COMMAND_OPTIONS, timeout: 0, signal});
      return JSON.parse(response.stdout);
    } catch (error) {
      if (error?.code === 'CANCELED') throw error;
      throw bridgeError(error);
    }
  }

  async function start({target, fps, output, showCursor, indicatorWindowId, audioMode = 'none',
    microphoneGain = 1, microphoneId = '', maxHeight = 1080, excludedWindows = [], overlayWindowIds = []}) {
    if (!staged()) throw new Error('OPENSCREEN_HELPER_NOT_STAGED');
    let source;
    if (target.type === 'window') {
      const {windowId, windowOwnerPid} = target;
      source = {type: 'window', sourceId: 'window:' + windowId + ':0', windowId, windowOwnerPid};
    } else {
      const displayId = Number(target.displayId);
      if (target.type !== 'display' || !Number.isInteger(displayId) || displayId < 1 ||
          displayId > 0xffffffff || String(displayId) !== target.displayId) {
        throw new Error('OPENSCREEN_DISPLAY_ID_REQUIRED');
      }
      source = {type: 'display', sourceId: 'screen:' + displayId + ':0', displayId};
    }
    let excludedIds = [];
    if (source.type === 'display') {
      const current = excludedWindows.length ? await windows() : [];
      excludedIds = excludedWindows.filter(item => current.some(candidate => candidate.windowId === item.windowId &&
        candidate.windowOwnerPid === item.windowOwnerPid)).map(item => item.windowId);
      if (excludedIds.length !== excludedWindows.length) throw new Error('EXCLUDED_WINDOW_UNAVAILABLE');
      for (const id of [indicatorWindowId, ...overlayWindowIds]) {
        if (Number.isInteger(id) && id > 0) excludedIds.push(id);
      }
    }
    const created = JSON.parse((await command(['create-session'])).stdout);
    const session = created.directory;
    if (typeof session !== 'string' || !session.startsWith('/')) throw new Error('INVALID_OPENSCREEN_SESSION');
    const capture = session + '/capture.mp4';
    const request = {
      schemaVersion: 1,
      source,
      video: {fps, width: Math.round(maxHeight * 16 / 9), height: maxHeight, hideSystemCursor: !showCursor},
      audio: {
        system: {enabled: audioMode === 'system' || audioMode === 'mixed'},
        microphone: {enabled: audioMode === 'microphone' || audioMode === 'mixed', gain: microphoneGain,
          ...(microphoneId ? {deviceId: microphoneId} : {})},
      },
      webcam: {enabled: false, width: 640, height: 480, fps: 30},
      cursor: {mode: 'system'},
      outputs: {screenPath: capture},
      excludedWindowIds: Array.from(new Set(excludedIds)),
      hideDesktopIcons: false,
    };
    const abort = new AbortController();
    let settled;
    const completion = command(['record', session, helper, JSON.stringify(request)], {
      ...COMMAND_OPTIONS, timeout: 0, signal: abort.signal,
    }).then(
      value => { settled = {value}; return settled; },
      error => { settled = {error: bridgeError(error)}; return settled; }
    );
    const cleanup = () => command(['cleanup', session]).catch(error => {
      console.log('OPENSCREEN_SESSION_CLEANUP=' + bridgeError(error).message);
    });

    async function waitForExit(ms) {
      if (settled) return settled;
      let timer;
      try {
        const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); });
        return await Promise.race([completion, timeout]);
      } finally {
        clearTimeout(timer);
      }
    }

    try {
      const startDeadline = now() + 35000;
      while (!settled && now() < startDeadline) {
        const state = JSON.parse((await command(['status', session])).stdout);
        if (state.phase === 'recording' && !settled) break;
        if (state.phase === 'failed' || state.phase === 'stopped') throw new Error(state.error || 'OPENSCREEN_START_FAILED');
        await delay(120);
      }
      if (settled) throw settled.error || new Error('OPENSCREEN_EXITED_BEFORE_START');
      if (now() >= startDeadline) throw new Error('OPENSCREEN_START_TIMEOUT');
    } catch (error) {
      if (!settled) {
        try { await command(['stop', session]); } catch (_) {}
        if (!await waitForExit(5000)) { abort.abort(); await completion; }
      }
      await cleanup();
      throw bridgeError(error);
    }

    let stopping = false;
    async function changeTransport(verb, phase) {
      try { await command([verb, session]); } catch (error) { throw bridgeError(error); }
      const deadline = now() + 5500;
      while (!settled && now() < deadline) {
        const state = JSON.parse((await command(['status', session])).stdout);
        if (state.phase === phase) return;
        if (state.phase === 'failed' || state.phase === 'stopped') throw new Error(state.error || 'OPENSCREEN_TRANSPORT_ENDED');
        await delay(100);
      }
      throw settled?.error || new Error('OPENSCREEN_TRANSPORT_TIMEOUT');
    }
    return {
      pause: () => changeTransport('pause', 'paused'),
      resume: () => changeTransport('resume', 'recording'),
      completion: completion.then(async outcome => {
        if (!stopping && outcome.error) await cleanup();
        return outcome.error;
      }),
      async stop() {
        stopping = true;
        let stopError;
        try { await command(['stop', session]); } catch (error) { stopError = bridgeError(error); }
        const outcome = await waitForExit(55000);
        if (!outcome) {
          abort.abort();
          await completion;
          throw new Error(stopError ? 'OPENSCREEN_STOP_TIMEOUT: ' + stopError.message : 'OPENSCREEN_STOP_TIMEOUT');
        }
        if (outcome.error) {
          await cleanup();
          throw Object.assign(outcome.error, {captureEnded: true});
        }
        try {
          const result = JSON.parse(outcome.value.stdout);
          const stagedFile = stat(capture);
          if (result.output !== capture || (audioMode !== 'none' && result.audioTracks !== 1) ||
              stagedFile?.type !== 'file' || stagedFile.size !== result.sizeBytes ||
              !Number.isSafeInteger(result.sizeBytes) || result.sizeBytes <= 0) {
            throw new Error('OPENSCREEN_STAGED_OUTPUT_NOT_CONFIRMED');
          }
          const publish = ['publish', session, output];
          try { await command(publish); }
          catch (error) {
            if (error?.code !== 'TIMEOUT' && (stat(capture) || !stat(output))) throw error;
            await command(publish);
          }
          const published = stat(output);
          if (published?.type !== 'file' || published.size !== result.sizeBytes) {
            throw new Error('OPENSCREEN_PUBLISHED_OUTPUT_NOT_CONFIRMED');
          }
          await cleanup();
          return {...result, output, id: session.split('/').pop(), target, fps, codec: 'H.264',
            container: FORMAT.container, finalized: true};
        } catch (error) {
          throw Object.assign(new Error(bridgeError(error).message + ' [OpenScreen session: ' + session + ']'),
            {captureEnded: true});
        }
      },
    };
  }
  const windows = async () => JSON.parse((await command(['list-windows'])).stdout);
  return {recordingCapabilities, pickWindow, start, discover, windows,
    microphones: async () => JSON.parse((await command(['microphones'])).stdout)};
}

module.exports = {makeOpenScreenBackend};
