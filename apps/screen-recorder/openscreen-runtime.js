const FORMAT = {extension: '.mp4', container: 'video/mp4', engine: 'openscreen'};
const COMMAND_OPTIONS = {timeout: 5000, emitOutput: false, maxOutputBytes: 65536};

function bridgeError(error) {
  const detail = String(error?.stderr || '').trim();
  return new Error(detail || String(error?.code || error?.message || error));
}

function validatedWatermark(input) {
  const {kind, position, size, opacity, text, bytes} = input;
  if (!['text', 'image'].includes(kind) || !['topLeft', 'topRight', 'bottomLeft', 'bottomRight'].includes(position) ||
      !Number.isInteger(size) || size < 12 || size > 48 || !Number.isInteger(opacity) || opacity < 10 || opacity > 100 ||
      (kind === 'text' && (typeof text !== 'string' || !text.trim() || text.length > 50 || /[\u0000\n\r\v\f\u0085\u2028\u2029]/.test(text))) ||
      (kind === 'image' && (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > 2 * 1024 * 1024))) {
    throw new Error('INVALID_WATERMARK_OPTION');
  }
  return {kind, position, size, opacity, ...(kind === 'text' ? {text} : {})};
}

function makeOpenScreenBackend({directory, stat, run, delay, now, stageWatermark, removeWatermark}) {
  const bridge = directory + '/openscreen-session';
  const helper = directory + '/openscreen-screencapturekit-helper';
  const command = (args, opts = COMMAND_OPTIONS) => run(bridge, args, opts);
  const staged = () => stat(bridge)?.type === 'file' && stat(helper)?.type === 'file';
  let features = null;
  let probeFailed = false;
  let guardedRegion = false, guardedWatermark = false, guardedCameraWatermark = false;
  async function discover() {
    if (!staged()) return;
    features = null;
    guardedRegion = guardedWatermark = guardedCameraWatermark = false;
    try {
      const audioFeatures = JSON.parse((await command(['audio-features'])).stdout);
      const capabilities = JSON.parse((await command(['region-capability', helper])).stdout);
      guardedRegion = capabilities.guardedRegionVersion === 1;
      guardedWatermark = capabilities.watermarkVersion === 1;
      guardedCameraWatermark = capabilities.cameraWatermarkVersion === 1;
      features = audioFeatures;
      probeFailed = false;
    } catch (error) {
      probeFailed = true;
      throw error;
    }
  }
  function recordingCapabilities() {
    const supported = staged() && !probeFailed;
    return {
      supported,
      reason: supported ? '' : probeFailed ? '当前宿主无法运行 OpenScreen Helper' : 'OpenScreen Helper 未构建',
      targets: {display: true, region: guardedRegion, window: true},
      format: FORMAT, watermark: supported && guardedWatermark,
      cameraWatermark: supported && guardedWatermark && guardedCameraWatermark,
      ...(features ? {
        pause: true,
        ...(features.spotlightVersion === 1 ? {spotlight: true} : {}),
        ...(features.keyDisplayVersion === 1 ? {keyDisplay: true} : {}),
        ...(features.drawingVersion === 1 ? {drawing: true} : {}),
        ...(typeof features.windowAccessibility === 'boolean' ? {windowAccessibility: features.windowAccessibility} : {}),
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

  async function start({target, fps, output, showCursor, indicatorWindowId, displayGeometry, audioMode = 'none',
    microphoneGain = 1, microphoneId = '', maxHeight = 1080, excludedWindows = [], overlayWindowIds = [], spotlight, keyDisplay, cameraPiP, watermark, drawingMarks}) {
    if (!staged()) throw new Error('OPENSCREEN_HELPER_NOT_STAGED');
    if (watermark && (!guardedWatermark || !output.endsWith('.mp4'))) throw new Error('OPENSCREEN_WATERMARK_HELPER_UNAVAILABLE');
    if (watermark && cameraPiP && !guardedCameraWatermark) throw new Error('OPENSCREEN_CAMERA_WATERMARK_HELPER_UNAVAILABLE');
    const stamp = watermark ? validatedWatermark(watermark) : null;
    if (stamp?.kind === 'image' && (!stageWatermark || !removeWatermark)) throw new Error('WATERMARK_STAGING_UNAVAILABLE');
    if (drawingMarks && (features?.drawingVersion !== 1 || !['display', 'region'].includes(target.type))) {
      throw new Error('DRAWING_SOURCE_UNSUPPORTED');
    }
    let source;
    if (target.type === 'window') {
      const {windowId, windowOwnerPid} = target;
      source = {type: 'window', sourceId: 'window:' + windowId + ':0', windowId, windowOwnerPid};
    } else {
      const displayId = Number(target.displayId);
      if (!['display', 'region'].includes(target.type) || !Number.isInteger(displayId) || displayId < 1 ||
          displayId > 0xffffffff || String(displayId) !== target.displayId) {
        throw new Error('OPENSCREEN_DISPLAY_ID_REQUIRED');
      }
      source = {type: target.type, sourceId: 'screen:' + displayId + ':0', displayId};
      if (target.type === 'region') {
        if (!guardedRegion) throw new Error('OPENSCREEN_REGION_HELPER_UNAVAILABLE');
        const {x, y, width, height} = target;
        if (![x, y, width, height].every(Number.isSafeInteger) || width < 24 || height < 24) {
          throw new Error('OPENSCREEN_REGION_INVALID');
        }
        source.bounds = {x, y, width, height};
        const {x: displayX, y: displayY, width: displayWidth, height: displayHeight,
          pixelWidth, pixelHeight, scale} = displayGeometry || {};
        if (![displayX, displayY, displayWidth, displayHeight, pixelWidth, pixelHeight].every(Number.isSafeInteger) ||
            displayWidth <= 0 || displayHeight <= 0 || pixelWidth <= 0 || pixelHeight <= 0 ||
            !Number.isFinite(scale) || scale <= 0) throw new Error('REGION_DISPLAY_CHANGED');
        source.displayGeometry = {x: displayX, y: displayY, width: displayWidth, height: displayHeight,
          pixelWidth, pixelHeight, scale};
      }
    }
    if (spotlight && (features?.spotlightVersion !== 1 || source.type === 'window')) {
      throw new Error('SPOTLIGHT_SOURCE_UNSUPPORTED');
    }
    if (keyDisplay && (features?.keyDisplayVersion !== 1 || source.type === 'window')) {
      throw new Error('KEY_DISPLAY_SOURCE_UNSUPPORTED');
    }
    let excludedIds = [];
    if (source.type !== 'window') {
      if (!Number.isInteger(indicatorWindowId) || indicatorWindowId < 1 || indicatorWindowId > 0xffffffff) {
        throw new Error('VISIBLE_RECORDING_INDICATOR_REQUIRED');
      }
      const current = excludedWindows.length ? await windows() : [];
      excludedIds = excludedWindows.filter(item => current.some(candidate => candidate.windowId === item.windowId &&
        candidate.windowOwnerPid === item.windowOwnerPid)).map(item => item.windowId);
      if (excludedIds.length !== excludedWindows.length) throw new Error('EXCLUDED_WINDOW_UNAVAILABLE');
      excludedIds.push(indicatorWindowId, ...overlayWindowIds);
    }
    const created = JSON.parse((await command(['create-session'])).stdout);
    const session = created.directory;
    if (typeof session !== 'string' || !session.startsWith('/')) throw new Error('INVALID_OPENSCREEN_SESSION');
    const cleanup = () => command(['cleanup', session]).catch(error => {
      console.log('OPENSCREEN_SESSION_CLEANUP=' + bridgeError(error).message);
    });
    try {
      await command(['preflight-publish', session, output]);
    } catch (error) {
      await cleanup();
      throw Object.assign(new Error(bridgeError(error).message), {code: 'RECORDING_OUTPUT_FOLDER_UNAVAILABLE'});
    }
    const sidecar = stamp?.kind === 'image' ? session + '/watermark-source' : null;
    if (sidecar) {
      try { await stageWatermark(sidecar, watermark.bytes); }
      catch (error) {
        await cleanup();
        throw Object.assign(new Error('无法暂存水印图片，请重新选择图片或关闭水印。'), {code: 'RECORDING_WATERMARK_STAGING'});
      }
    }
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
      webcam: {enabled: Boolean(cameraPiP), width: 640, height: 480, fps: 30, ...cameraPiP},
      cursor: {mode: 'system'},
      outputs: {screenPath: capture},
      excludedWindowIds: Array.from(new Set(excludedIds)),
      ...(drawingMarks ? {drawingMarks} : {}),
      hideDesktopIcons: false,
      ...(spotlight ? {spotlight} : {}),
      ...(keyDisplay ? {keyDisplay} : {}),
      ...(stamp ? {watermark: stamp} : {}),
    };
    const abort = new AbortController();
    let settled;
    const started = state => state.phase === 'recording' || state.stopReason === 'window-closed';
    const status = async () => JSON.parse((await command(['status', session])).stdout);
    const json = JSON.stringify(request);
    const completion = command(['record', session, helper, drawingMarks ? '-' : json], {
      ...COMMAND_OPTIONS, timeout: 0, signal: abort.signal, ...(drawingMarks ? {input: json} : {}),
    }).then(
      value => {
        let result;
        try { result = JSON.parse(value.stdout); }
        catch (error) { return (settled = {error: bridgeError(error)}); }
        const stopReason = source.type === 'window' && result?.stopReason === 'window-closed' ? result.stopReason : undefined;
        return (settled = {result, stopReason});
      },
      async error => {
        const failure = bridgeError(error);
        const state = source.type === 'window' ? await status().catch(() => null) : null;
        const stopReason = state?.stopReason === 'window-closed' ? state.stopReason : undefined;
        return (settled = {error: failure, stopReason});
      }
    );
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
        const state = await status();
        if (started(state)) break;
        if (state.phase === 'failed' || state.phase === 'stopped') throw new Error(state.error || 'OPENSCREEN_START_FAILED');
        await delay(120);
      }
      if (settled && !settled.stopReason) throw settled.error || new Error('OPENSCREEN_EXITED_BEFORE_START');
      if (now() >= startDeadline) throw new Error('OPENSCREEN_START_TIMEOUT');
      // The confirmed first frame proves the Helper loaded the image. Remove it
      // now so even a retained MP4 or unknown stop cannot retain image bytes.
      if (sidecar) await removeWatermark(sidecar);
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
        const state = await status();
        if (state.phase === phase) return;
        if (state.stopReason === 'window-closed' || state.phase === 'failed' || state.phase === 'stopped') {
          throw Object.assign(new Error(state.error || 'OPENSCREEN_TRANSPORT_ENDED'), {stopReason: state.stopReason});
        }
        await delay(100);
      }
      throw settled?.error || new Error('OPENSCREEN_TRANSPORT_TIMEOUT');
    }
    return {
      pause: () => changeTransport('pause', 'paused'),
      resume: () => changeTransport('resume', 'recording'),
      completion: completion.then(async outcome => {
        if (outcome.stopReason) return {stopReason: outcome.stopReason};
        if (!stopping && outcome.error) await cleanup();
        return outcome.error;
      }),
      async stop() {
        stopping = true;
        let stopError;
        if (!settled) {
          try { await command(['stop', session]); } catch (error) { stopError = bridgeError(error); }
        }
        const outcome = await waitForExit(55000);
        if (!outcome) {
          abort.abort();
          await completion;
          throw new Error(stopError ? 'OPENSCREEN_STOP_TIMEOUT: ' + stopError.message : 'OPENSCREEN_STOP_TIMEOUT');
        }
        if (outcome.error) {
          await cleanup();
          throw Object.assign(outcome.error, {captureEnded: true, stopReason: outcome.stopReason});
        }
        let validatedSize = 0;
        try {
          const result = outcome.result;
          const missingReceipt = [
            [cameraPiP, result?.cameraPiPVersion, 'CAMERA_PIP_NOT_CONFIRMED'],
            [stamp, result?.watermarkVersion, 'OPENSCREEN_WATERMARK_NOT_CONFIRMED'],
            [cameraPiP && stamp, result?.cameraWatermarkVersion, 'OPENSCREEN_CAMERA_WATERMARK_NOT_CONFIRMED'],
          ].find(([requested, version]) => requested && version !== 1);
          if (missingReceipt) {
            await cleanup();
            throw new Error(missingReceipt[2]);
          }
          if (cameraPiP?.shape !== undefined && result?.cameraShape !== cameraPiP.shape) {
            await cleanup();
            throw new Error('CAMERA_SHAPE_NOT_CONFIRMED');
          }
          const stagedFile = stat(capture);
          if (result.output !== capture || (audioMode !== 'none' && result.audioTracks !== 1) ||
              stagedFile?.type !== 'file' || stagedFile.size !== result.sizeBytes ||
              !Number.isSafeInteger(result.sizeBytes) || result.sizeBytes <= 0) {
            throw new Error('OPENSCREEN_STAGED_OUTPUT_NOT_CONFIRMED');
          }
          if (source.type === 'region') {
            const {displayId, bounds} = source;
            const expected = {displayId, ...bounds};
            if (!Object.entries(expected).every(([key, value]) => result.confirmedRegion?.[key] === value) ||
                !Object.entries(source.displayGeometry).every(([key, value]) =>
                  result.confirmedRegion?.displayGeometry?.[key] === value)) {
              await cleanup();
              throw new Error('OPENSCREEN_REGION_NOT_CONFIRMED');
            }
          }
          validatedSize = result.sizeBytes;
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
          return {...result, stopReason: outcome.stopReason, output, id: session.split('/').pop(), target, fps, codec: 'H.264',
            container: FORMAT.container, finalized: true};
        } catch (error) {
          const retained = validatedSize && stat(capture);
          const recovery = retained?.type === 'file' && retained.size === validatedSize
            ? {path: capture, sizeBytes: validatedSize} : undefined;
          throw Object.assign(new Error(bridgeError(error).message + ' [OpenScreen session: ' + session + ']'),
            {captureEnded: true, recovery, stopReason: outcome.stopReason});
        }
      },
    };
  }
  const windows = async () => JSON.parse((await command(['list-windows'])).stdout);
  async function keyDisplayStatus() {
    if (!staged() || features?.keyDisplayVersion !== 1) return 'unsupported';
    try {
      const {status} = JSON.parse((await command(['key-display-status'])).stdout);
      return ['ready', 'permission-required', 'secure-input'].includes(status) ? status : 'unknown';
    } catch { return 'unknown'; }
  }

  async function cameraPiPStatus({requestAccess = false, signal} = {}) {
    if (!staged()) throw new Error('CAMERA_PIP_HELPER_UNAVAILABLE');
    try {
      const verb = requestAccess ? 'request-camera-access' : 'camera-status';
      const {stdout} = await command([verb, helper], {...COMMAND_OPTIONS, timeout: requestAccess ? 95000 : 5000, signal});
      const status = JSON.parse(stdout);
      if (status?.cameraPiPVersion !== 1 || !['authorized', 'not-determined', 'denied', 'restricted'].includes(status.authorization) ||
          !Array.isArray(status.devices) || status.devices.some(device => typeof device?.id !== 'string' ||
            !device.id || typeof device.label !== 'string') ||
          (status.cameraShapes !== undefined && (!Array.isArray(status.cameraShapes) || !status.cameraShapes.length ||
            status.cameraShapes.some(shape => !['rectangle', 'circle'].includes(shape)) ||
            new Set(status.cameraShapes).size !== status.cameraShapes.length))) throw new Error('CAMERA_PIP_HELPER_UNAVAILABLE');
      return status;
    } catch (error) { throw bridgeError(error); }
  }
  return {recordingCapabilities, pickWindow, start, discover, windows, cameraPiPStatus, keyDisplayStatus,
    microphones: async () => JSON.parse((await command(['microphones'])).stdout)};
}

module.exports = {makeOpenScreenBackend};
