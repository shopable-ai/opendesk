'use strict';

// The UI uses Runtime logical coordinates. GDI and the native picker use
// per-monitor physical pixels. Keep the exact crop returned by the picker.
function monitorFor(display, monitors) {
  const monitor = monitors.find(item => item.id === display?.id);
  if (!monitor || monitor.width !== display.pixelWidth || monitor.height !== display.pixelHeight) {
    throw new Error('TARGET_UNAVAILABLE');
  }
  return monitor;
}
function captureRect(target, displays, monitors) {
  const d = displays.find(item => item.id === target.displayId);
  const m = monitorFor(d, monitors);
  if (target.type === 'display') return [m.x, m.y, m.width, m.height];
  const x = v => m.x + Math.round((v - d.x) * m.width / d.width);
  const y = v => m.y + Math.round((v - d.y) * m.height / d.height);
  const left = x(target.x), top = y(target.y);
  const right = x(target.x + target.width), bottom = y(target.y + target.height);
  if (left < m.x || right > m.x + m.width || top < m.y || bottom > m.y + m.height) throw new Error('REGION_OUTSIDE_DISPLAY');
  return [left, top, right-left, bottom-top];
}

function makeWindowsBackend({fs, executable, enabled, run, delay, displays}) {
  let available = false, screenshot = false, monitors = [], crop;
  let audioModes = ['none'], cameraPiP = false;
  async function invoke(args, options = {}) {
    let r;
    try {
      r = await run(executable, args, {hideWindow:true, emitOutput:false, maxOutputBytes:1048576, ...options});
    } catch (error) {
      // Command.run rejects nonzero exits but still carries the bridge JSON.
      if (error.code !== 'EXIT_NONZERO') throw error;
      r = error;
    }
    let value;
    try { value = JSON.parse(r.stdout); } catch { throw new Error('WINDOWS_ENGINE_FAILED'); }
    if (r.exitCode !== 0 || value.error) {
      throw Object.assign(new Error(value.error || 'WINDOWS_ENGINE_FAILED'), {recovery:value.recovery});
    }
    return value;
  }
  async function discover() {
    available = screenshot = false;
    audioModes = ['none'];
    cameraPiP = false;
    if (!enabled) return;
    const probe = await invoke(['probe'], {timeout:8000});
    monitors = probe.monitors || [];
    available = probe.ok === true;
    screenshot = available && probe.screenshot === true;
    cameraPiP = available && probe.cameraPiP === true;
    if (available && Array.isArray(probe.audioModes)) {
      for (const mode of ['system','microphone','mixed']) if (probe.audioModes.includes(mode)) audioModes.push(mode);
    }
  }
  function recordingCapabilities() {
    return {supported:available, screenshot, targets:{display:available && !!monitors.length, region:available && !!monitors.length, window:available},
      format:{extension:'.mp4', container:'video/mp4', engine:'windows-mf'}, audioModes:[...audioModes], cameraPiP, pause:true, videoOptions:true};
  }
  async function devices(command, signal) {
    const result = await invoke([command], {timeout:8000,signal});
    if (!Array.isArray(result) || result.some(d => typeof d?.id !== 'string' || !d.id || d.id.length > 256 ||
        d.id.includes('\0') || typeof d.label !== 'string')) throw new Error('WINDOWS_ENGINE_FAILED');
    return result;
  }
  async function cameraPiPStatus({signal} = {}) {
    if (!cameraPiP) throw new Error('CAMERA_PIP_HELPER_UNAVAILABLE');
    // Enumeration never opens a stream. Windows checks access when capture starts.
    return {authorization:'on-start', devices:await devices('cameras',signal), cameraShapes:['rectangle','circle']};
  }
  function logicalBounds(rect) {
    const m = monitors.find(item => rect.x >= item.x && rect.y >= item.y &&
      rect.x + rect.width <= item.x + item.width && rect.y + rect.height <= item.y + item.height);
    const d = displays().find(item => item.id === m?.id);
    monitorFor(d,monitors);
    const x = v => d.x + Math.round((v - m.x) * d.width / m.width);
    const y = v => d.y + Math.round((v - m.y) * d.height / m.height);
    return {displayIndex:d.index, displayId:d.id, x:x(rect.x), y:y(rect.y),
      width:x(rect.x+rect.width)-x(rect.x),height:y(rect.y+rect.height)-y(rect.y)};
  }
  async function pickWindow(indicator, signal) {
    const picked = await invoke(['pick'], {signal});
    if (picked.bounds) {
      try { picked.bounds = logicalBounds(picked.bounds); } catch { picked.bounds = null; }
    }
    return {...picked,label:picked.title || '窗口 ' + picked.windowId};
  }
  async function selectRegion({initialRegion, screenshot: forShot = false}) {
    const rect = await invoke(['region', ...(initialRegion ? captureRect(initialRegion, displays(), monitors).map(String) : [])]);
    const selected = logicalBounds(rect);
    if (!forShot) crop = {selected,rect};
    return selected;
  }
  async function captureScreenshot(target, output) {
    if (!screenshot) throw new Error('NATIVE_SCREENSHOT_UNSUPPORTED');
    let source;
    if (target.type === 'window') source = ['window',target.windowId,target.windowOwnerPid];
    else {
      if (!['display','region'].includes(target.type)) throw new Error('INVALID_SCREENSHOT_TARGET');
      await discover();
      if (!screenshot) throw new Error('NATIVE_SCREENSHOT_UNSUPPORTED');
      source = ['rect',...captureRect(target, displays(), monitors)];
    }
    const receipt = await invoke(['screenshot',output,...source].map(String), {timeout:15000});
    return {...receipt, backend:'windows-wic', mimeType:'image/png',
      source:target.type === 'display' ? 'screen' : target.type === 'region' ? 'clip' : 'window'};
  }
  async function start({output, target, fps, maxHeight, showCursor, audioMode = 'none', microphoneId = '', microphoneGain = 1, cameraPiP: camera}) {
    if (!available) throw new Error('NATIVE_RECORDING_UNSUPPORTED');
    let source;
    if (target.type === 'window') source = ['window',target.windowId,target.windowOwnerPid];
    else {
      await discover();
      let rect = captureRect(target, displays(), monitors);
      if (target.type === 'region') {
        if (!crop || Object.keys(crop.selected).some(k => target[k] !== crop.selected[k]) ||
            logicalBounds(crop.rect).displayId !== target.displayId) throw new Error('TARGET_UNAVAILABLE');
        rect = [crop.rect.x,crop.rect.y,crop.rect.width,crop.rect.height];
      }
      source = ['rect',...rect];
    }
    if (!audioModes.includes(audioMode)) throw new Error('AUDIO_MODE_UNSUPPORTED');
    if (audioMode !== 'none') {
      const mic = audioMode !== 'system';
      if (mic && (typeof microphoneId !== 'string' || microphoneId.includes('\0') || microphoneId.length > 256 ||
          !Number.isFinite(microphoneGain) || microphoneGain < 0 || microphoneGain > 2)) throw new Error('INVALID_SOUND_SETTINGS');
      source.push('audio',audioMode,mic && microphoneId || 'default',mic ? microphoneGain : 1);
    }
    if (camera) {
      if (!cameraPiP) throw new Error('CAMERA_PIP_HELPER_UNAVAILABLE');
      source.push('camera',camera.deviceId,camera.shape ?? 'rectangle',camera.position,camera.widthPercent);
    }
    // Each output is unique. Never accept stale control files or acknowledge a
    // pause from a timer alone. The execution owns the command until it exits.
    const ready = output+'.ready', pause = output+'.pause', paused = output+'.paused', stop = output+'.stop';
    const controls = [ready,pause,paused,stop];
    if (controls.some(p => fs.stat(p))) throw new Error('INVALID_OR_EXISTING_OUTPUT');
    const abort = new AbortController();
    let ended = false, failure, result;
    const completion = invoke(['record',output,fps,maxHeight,showCursor ? 1 : 0,...source].map(String), {signal:abort.signal})
      .then(value => { result = value; }, error => { failure = error; }).then(() => {
        ended = true;
        for (const p of controls) { try { if (fs.stat(p)) fs.remove(p); } catch { /* already removed */ } }
        return failure || {stopReason:result.stopReason};
      });
    async function waitFor(predicate, timeout) {
      const until = Date.now() + timeout;
      while (!ended && !predicate()) {
        if (Date.now() > until) throw new Error('WINDOWS_ENGINE_TIMEOUT');
        await delay(40);
      }
      if (failure) throw failure;
    }
    try {
      await waitFor(() => fs.stat(ready),15000);
      if (ended) throw new Error('TARGET_UNAVAILABLE');
    } catch (error) {
      abort.abort(); await completion; throw error;
    }
    async function setPaused(requested) {
      if (ended) throw failure || new Error('TARGET_UNAVAILABLE');
      // A timeout leaves the request pending. Retry the acknowledgement without
      // creating a second marker or removing one that is already gone.
      if (requested !== !!fs.stat(pause)) {
        if (requested) fs.writeNew(pause,'');
        else fs.remove(pause);
      }
      await waitFor(() => !!fs.stat(paused) === requested,5000);
      // Process teardown removes both markers. It is not a resume acknowledgement.
      if (ended) throw new Error('TARGET_UNAVAILABLE');
    }
    return {completion,
      pause:() => setPaused(true),
      resume:() => setPaused(false),
      async stop() {
        try {
          if (!ended) fs.writeNew(stop,'');
          await waitFor(() => false,30000);
          return {...result, id:output, target, container:'video/mp4'};
        } catch (error) {
          if (!ended) { abort.abort(); await completion; }
          throw Object.assign(error,{captureEnded:true});
        }
      }};
  }
  return {discover, recordingCapabilities, start, pickWindow, selectRegion, captureScreenshot,
    microphones:async () => audioModes.includes('microphone') ? devices('microphones') : [], cameraPiPStatus,
    windows:async () => (await invoke(['windows'],{timeout:5000})).map(item =>
      ({...item,label:item.title || '窗口 ' + item.windowId})),
    async durationMs(path) {
      if (!enabled) throw new Error('WINDOWS_ENGINE_UNAVAILABLE');
      const {durationMs} = await invoke(['duration',path],{timeout:5000});
      if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error('INVALID_VIDEO_DURATION');
      return durationMs;
    },
    open:(path,reveal) => invoke([reveal ? 'reveal' : 'open',path],{timeout:15000})};
}
module.exports = {makeWindowsBackend,captureRect};
