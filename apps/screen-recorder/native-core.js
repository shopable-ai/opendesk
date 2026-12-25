const MAX_AUTO_STOP_SECONDS = 86400;

function recordingPath(path) {
  return typeof path === 'string' && !path.includes('\0') && (path.startsWith('/') ||
    (/^[A-Za-z]:\\/.test(path) && path.slice(3).split('\\').every(part => part && part !== '.' && part !== '..' && !/[\/:]/.test(part))));
}

function validateAutoStopSeconds(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_AUTO_STOP_SECONDS) throw new Error('INVALID_AUTO_STOP_SECONDS');
  return value;
}

const NATIVE_FORMAT={extension:'.mov',container:'video/quicktime',engine:'opendesk-native'};
const AUDIO_MODES = Object.freeze(['none', 'system', 'microphone', 'mixed']);
const REGION_DISPLAY_FIELDS = ['index', 'x', 'y', 'width', 'height', 'pixelWidth', 'pixelHeight', 'scale'];
const MIN_REGION_SIZE = 24;

function normalizeTarget(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error('INVALID_TARGET');
  const type=target.type;
  if (type === 'window') {
    const {windowId, windowOwnerPid} = target;
    if (Object.keys(target).some(key => !['type', 'windowId', 'windowOwnerPid'].includes(key))) throw new Error('UNKNOWN_TARGET_FIELD');
    if (!Number.isInteger(windowId) || windowId < 1 || windowId > 0xffffffff ||
        !Number.isInteger(windowOwnerPid) || windowOwnerPid < 1 || windowOwnerPid > 0x7fffffff) {
      throw new Error('WINDOW_IDENTITY_REQUIRED');
    }
    return {type, windowId, windowOwnerPid};
  }
  if (type!=='display' && type!=='region') throw new Error('UNSUPPORTED_TARGET');
  const keys=type==='display'?['type','displayIndex','displayId']:['type','displayIndex','displayId','x','y','width','height'];
  if (Object.keys(target).some(k=>!keys.includes(k))) throw new Error('UNKNOWN_TARGET_FIELD');
  if (!Number.isInteger(target.displayIndex)||target.displayIndex<1||typeof target.displayId!=='string'||!target.displayId) throw new Error('DISPLAY_IDENTITY_REQUIRED');
  const result={type,displayIndex:target.displayIndex,displayId:target.displayId};
  if (type==='region') {
    for (const key of ['x','y','width','height']) {
      if (!Number.isSafeInteger(target[key])) throw new Error('INVALID_REGION');
      result[key]=target[key];
    }
    if(result.width<MIN_REGION_SIZE||result.height<MIN_REGION_SIZE)throw new Error('INVALID_REGION_SIZE');
  }
  return result;
}

function validateSpotlight(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['mode', 'radius', 'opacity', 'x', 'y'].includes(key))) {
    throw new Error('INVALID_SPOTLIGHT');
  }
  const {mode, radius, opacity, x, y} = value;
  if (!['follow', 'fixed'].includes(mode) || !Number.isInteger(radius) || radius < 8 || radius > 45 ||
      !Number.isInteger(opacity) || opacity < 10 || opacity > 90 ||
      ![x, y].every(point => Number.isFinite(point) && point >= 0 && point <= 1)) {
    throw new Error('INVALID_SPOTLIGHT');
  }
  return {mode, radius, opacity, x, y};
}

function validateKeyDisplay(value) {
  const {position, size, style} = value || {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
      !['topLeft', 'topRight', 'bottomLeft', 'bottomRight'].includes(position) ||
      !Number.isInteger(size) || size < 12 || size > 30 || !['dark', 'light'].includes(style)) {
    throw new Error('INVALID_KEY_DISPLAY');
  }
  return {position, size, style};
}

function validateCameraPiP(value) {
  if (value === undefined) return undefined;
  const {deviceId, position, widthPercent, shape} = value || {};
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['deviceId', 'position', 'widthPercent', 'shape'].includes(key)) ||
      typeof deviceId !== 'string' || deviceId.length < 1 || deviceId.length > 256 || deviceId.includes('\0') ||
      !['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(position) ||
      (Object.prototype.hasOwnProperty.call(value, 'shape') && !['rectangle', 'circle'].includes(shape)) ||
      !Number.isInteger(widthPercent) || widthPercent < 15 || widthPercent > 45) throw new Error('CAMERA_PIP_INVALID');
  return {deviceId, position, widthPercent, ...(shape === undefined ? {} : {shape})};
}

function validateStart(input) {
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('INVALID_INPUT');
  if(Object.keys(input).some(k=>!['confirmed','target','showCursor','autoStopSeconds','audioMode','microphoneGain','microphoneId','fps','maxHeight','filePrefix','excludedWindows','overlayWindowIds','spotlight','keyDisplay','cameraPiP','watermark','drawingMarks'].includes(k)))throw new Error('UNKNOWN_INPUT_FIELD');
  if(input.confirmed!==true)throw new Error('EXPLICIT_RECORDING_CONSENT_REQUIRED');
  if(input.showCursor!==undefined&&typeof input.showCursor!=='boolean')throw new Error('INVALID_CURSOR_OPTION');
  const {audioMode = 'none', microphoneGain = 1, microphoneId = '', fps = 30, maxHeight = 1080, filePrefix = 'recording'} = input;
  if (!AUDIO_MODES.includes(audioMode) || !Number.isFinite(microphoneGain) || microphoneGain < 0 || microphoneGain > 2 ||
      typeof microphoneId !== 'string' || microphoneId.length > 256) {
    throw new Error('INVALID_AUDIO_OPTION');
  }
  if (![24, 30, 60].includes(fps) || ![720, 1080, 2160].includes(maxHeight)) throw new Error('INVALID_VIDEO_OPTION');
  if (typeof filePrefix !== 'string' || !/^[A-Za-z0-9_\u3400-\u9fff-]{1,40}$/.test(filePrefix)) throw new Error('INVALID_FILE_PREFIX');
  const {excludedWindows = [], overlayWindowIds = [], drawingMarks} = input;
  if (drawingMarks !== undefined && (!Array.isArray(drawingMarks) || !drawingMarks.length || drawingMarks.length > 24)) {
    throw new Error('DRAWING_INVALID');
  }
  if (!Array.isArray(excludedWindows) || excludedWindows.length > 40 || !Array.isArray(overlayWindowIds) ||
      overlayWindowIds.length > 16 || overlayWindowIds.some(id => !Number.isInteger(id) || id < 1 || id > 0xffffffff)) {
    throw new Error('INVALID_EXCLUDED_WINDOWS');
  }
  const {watermark} = input;
  if (watermark !== undefined && (!watermark || typeof watermark !== 'object' || Array.isArray(watermark))) {
    throw new Error('INVALID_WATERMARK_OPTION');
  }
  const exclusions = excludedWindows.map(item => normalizeTarget({...item, type: 'window'}));
  return {target:normalizeTarget(input.target),showCursor:input.showCursor!==false, audioMode, microphoneGain, microphoneId, fps, maxHeight, filePrefix,
    ...(watermark ? {watermark} : {}),
    ...(input.cameraPiP !== undefined ? {cameraPiP: validateCameraPiP(input.cameraPiP)} : {}),
    excludedWindows: exclusions, overlayWindowIds: overlayWindowIds.slice(), drawingMarks,
    ...(input.spotlight === undefined ? {} : {spotlight: validateSpotlight(input.spotlight)}),
    ...(input.keyDisplay === undefined ? {} : {keyDisplay: validateKeyDisplay(input.keyDisplay)}),
    autoStopSeconds:validateAutoStopSeconds(input.autoStopSeconds === undefined ? 0 : input.autoStopSeconds)};
}

function makeNativeRecorder(deps) {
  let phase='idle', error=null, receipt=null, target=null, started=0, handle=null, lease=null;
  let starting=null, stopping=null, blocked=false, expectedOutput=null, expectedFormat=NATIVE_FORMAT;
  let transport = null, elapsed = 0, maximumMs = 0, expectedFps = 30;
  let autoStopTimer = null;
  let retainedRecording = null;
  const regionSelections = new WeakMap();
  const regionDisplays = new Map();
  function clearAutoStop() {
    if (autoStopTimer === null) return;
    deps.clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }
  function finishAutomatically(activeHandle, timerError = null, stopReason) {
    if (handle !== activeHandle || (phase !== 'recording' && !(stopReason && phase === 'paused'))) return;
    // Manual stop, auto-stop and guarded quit all converge on the same finalizer.
    return stop().then(
      result => deps.onAutoStop?.({result, error: timerError}),
      error => deps.onAutoStop?.({result: null, error}),
    );
  }
  function elapsedMs() {
    return elapsed + (phase === 'recording' ? Math.max(0, deps.now() - started) : 0);
  }
  function scheduleAutoStop(activeHandle) {
    if (!maximumMs || phase !== 'recording') return;
    try {
      autoStopTimer = deps.setTimeout(() => finishAutomatically(activeHandle), Math.max(0, maximumMs - elapsedMs()));
    } catch (error) {
      // If the limit cannot be armed, leave the normal finalizer in charge.
      void finishAutomatically(activeHandle, error);
    }
  }
  const busy=()=>['selecting','starting','recording','paused','stopping'].includes(phase);
  const fail=e=>{phase=e?.code==='CANCELED'||e?.message==='CANCELED'?'canceled':'failed';error=String(e?.code||e?.message||e);};
  const copy=v=>v===null?null:JSON.parse(JSON.stringify(v));
  const caps=()=>deps.capabilities();
  function displays() {
    const current = deps.displays();
    for (const [id, geometry] of regionDisplays) {
      const display = current.find(item => item.id === id);
      if (!display || display.hardwareId === 'unknown:primary' ||
          REGION_DISPLAY_FIELDS.some(field => display[field] !== geometry[field])) {
        regionDisplays.delete(id);
      }
    }
    return current;
  }
  const status=()=>({phase,busy:busy()||blocked,blocked,error,target:copy(target),elapsedMs:busy()?elapsedMs():receipt?.durationMs||0});
  const result=()=>copy(receipt);
  function retainPartial(candidate) {
    if (recordingPath(candidate?.path) &&
        candidate.path.endsWith(expectedFormat.extension) && candidate.path !== expectedOutput &&
        Number.isSafeInteger(candidate.sizeBytes) && candidate.sizeBytes > 0) {
      retainedRecording = {path: candidate.path, sizeBytes: candidate.sizeBytes};
    }
  }
  function recovery() {
    if (!retainedRecording) return null;
    const file = deps.stat(retainedRecording.path);
    if (file?.type !== 'file' || file.size !== retainedRecording.sizeBytes) retainedRecording = null;
    return copy(retainedRecording);
  }
  const checkIdle=()=>{if(blocked)throw new Error('SESSION_REQUIRES_TEARDOWN');if(busy())throw new Error('RECORDING_BUSY');};
  function checkCapability(kind) {
    const c=caps();
    if(c?.[kind]?.supported!==true)throw new Error(kind==='selector'?'REGION_SELECTION_UNSUPPORTED':'NATIVE_RECORDING_UNSUPPORTED');
    return c;
  }
  function checkTarget(t, selection) {
    const d=displays().find(x=>x.id===t.displayId&&x.index===t.displayIndex);
    if(!d||d.id==='primary'||d.hardwareId==='unknown:primary')throw new Error('TARGET_UNAVAILABLE');
    if (selection && regionDisplays.get(t.displayId) !== selection) throw new Error('TARGET_UNAVAILABLE');
    if(t.type==='region'&&(t.x<d.x||t.y<d.y||t.x+t.width>d.x+d.width||t.y+t.height>d.y+d.height))throw new Error('REGION_OUTSIDE_DISPLAY');
    return d;
  }
  function release() {
    if(!lease)return;
    try {lease.close();lease=null;} catch(e){blocked=true;throw e;}
  }
  function regionForWindow(bounds) {
    const {x, y, width, height} = bounds || {};
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      throw new Error('WINDOW_REGION_UNAVAILABLE');
    }
    let region, largestArea = 0;
    for (const display of displays()) {
      if (display.id === 'primary' || display.hardwareId === 'unknown:primary') continue;
      const left = Math.max(Math.floor(x), display.x);
      const top = Math.max(Math.floor(y), display.y);
      const right = Math.min(Math.ceil(x + width), display.x + display.width);
      const bottom = Math.min(Math.ceil(y + height), display.y + display.height);
      const clippedWidth = right - left, clippedHeight = bottom - top;
      if (clippedWidth < MIN_REGION_SIZE || clippedHeight < MIN_REGION_SIZE) continue;
      const area = clippedWidth * clippedHeight;
      if (area > largestArea) {
        largestArea = area;
        region = {displayId: display.id, x: left, y: top, width: clippedWidth, height: clippedHeight};
      }
    }
    if (!region) throw new Error('WINDOW_REGION_UNAVAILABLE');
    return region;
  }
  async function selectRegion({windowBounds} = {}) {
    checkIdle();
    phase='selecting';error=null;
    try {
      checkCapability('selector');
      await deps.checkPermission();
      const r=await deps.selectRegion({dimOutside:true,movable:true,resizable:true,minWidth:MIN_REGION_SIZE,minHeight:MIN_REGION_SIZE,
        ...(windowBounds === undefined ? {} : {initialRegion: regionForWindow(windowBounds)})});
      const selected=normalizeTarget({type:'region',displayId:r.displayId,displayIndex:r.displayIndex,x:r.x,y:r.y,width:r.width,height:r.height});
      const display = checkTarget(selected);
      if (!regionDisplays.has(display.id)) {
        const geometry = Object.fromEntries(REGION_DISPLAY_FIELDS.map(field => [field, display[field]]));
        regionDisplays.set(display.id, geometry);
      }
      // Keep provenance on the original selection so a fresh selection of the same
      // rectangle cannot revive the old one. Structured targets keep their wire shape.
      regionSelections.set(selected, regionDisplays.get(display.id));
      phase=receipt?'saved':'idle';
      return selected;
    } catch(e){fail(e);throw e;}
  }
  async function selectWindow(signal, prepare, {includeBounds = false} = {}) {
    checkIdle();
    phase = 'selecting';
    error = null;
    try {
      if (caps().windowAvailable !== true) throw new Error('WINDOW_SELECTION_UNSUPPORTED');
      await deps.checkPermission();
      const indicator = await deps.visible();
      if (indicator?.visible !== true) throw new Error('VISIBLE_RECORDING_INDICATOR_REQUIRED');
      await prepare?.();
      const picked = await deps.selectWindow(indicator.nativeWindowId, signal);
      if (picked === null) throw new Error('CANCELED');
      const target = normalizeTarget({type: 'window', windowId: picked?.windowId, windowOwnerPid: picked?.windowOwnerPid});
      phase = receipt ? 'saved' : 'idle';
      return {target, label: typeof picked.label === 'string' ? picked.label : '',
        ...(typeof picked.title === 'string' && picked.title ? {title: picked.title} : {}),
        ...(includeBounds ? {bounds: picked.bounds ?? null} : {})};
    } catch (e) { fail(e); throw e; }
  }
  function start(input) {
    checkIdle();
    const opts=validateStart(input);
    if (opts.autoStopSeconds > 0 && (!deps.setTimeout || !deps.clearTimeout)) throw new Error('AUTO_STOP_UNAVAILABLE');
    const selection = regionSelections.get(input.target);
    if (!selection) receipt = null;
    phase='starting';error=null;target=opts.target;started=0;expectedOutput=null;
    elapsed = 0;
    maximumMs = opts.autoStopSeconds * 1000;
    starting=Promise.resolve().then(async()=>{
      try{
        const c=checkCapability('recording');
        if(c.recording.targets?.[target.type]!==true)throw new Error('UNSUPPORTED_TARGET');
        if (opts.cameraPiP && c.engine !== 'openscreen' && !(c.engine === 'windows-mf' && c.recording.cameraPiP === true)) {
          throw new Error('CAMERA_PIP_REQUIRES_MP4');
        }
        if (opts.watermark && (c.engine !== 'openscreen' || c.recording.watermark !== true || c.recording.format?.extension !== '.mp4')) {
          throw new Error('OPENSCREEN_WATERMARK_HELPER_UNAVAILABLE');
        }
        if (opts.watermark && opts.cameraPiP && c.recording.cameraWatermark !== true) {
          throw new Error('OPENSCREEN_CAMERA_WATERMARK_HELPER_UNAVAILABLE');
        }
        if (opts.drawingMarks && (c.engine !== 'openscreen' || !c.recording.drawing || target.type === 'window')) {
          throw new Error('DRAWING_SOURCE_UNSUPPORTED');
        }
        const requiresDisplayGeometry = c.engine === 'openscreen' && target.type === 'region';
        if (requiresDisplayGeometry && !selection) throw new Error('TARGET_UNAVAILABLE');
        if (opts.spotlight && (c.recording.spotlight !== true || target.type === 'window')) {
          throw new Error('SPOTLIGHT_SOURCE_UNSUPPORTED');
        }
        if (opts.keyDisplay && (c.engine !== 'openscreen' || c.recording.keyDisplay !== true || target.type === 'window')) {
          throw new Error('KEY_DISPLAY_SOURCE_UNSUPPORTED');
        }
        if (opts.audioMode !== 'none' && !c.recording.audioModes?.includes(opts.audioMode)) throw new Error('AUDIO_MODE_UNSUPPORTED');
        if ((opts.fps !== 30 || opts.maxHeight !== 1080) && !c.recording.videoOptions) throw new Error('VIDEO_OPTIONS_UNSUPPORTED');
        await deps.checkPermission();
        if (target.type !== 'window') checkTarget(target, selection);
        lease=deps.acquire();
        expectedFormat=c.recording.format || NATIVE_FORMAT;
        expectedFps = opts.fps;
        const output=deps.newOutput(expectedFormat.extension, opts.filePrefix);
        if(!recordingPath(output)||!output.endsWith(expectedFormat.extension)||deps.stat(output))throw new Error('INVALID_OR_EXISTING_OUTPUT');
        expectedOutput=output;
        const indicator=await deps.visible();
        if(indicator!==true&&indicator?.visible!==true)throw new Error('VISIBLE_RECORDING_INDICATOR_REQUIRED');
        const indicatorWindowId=Number.isInteger(indicator?.nativeWindowId)?indicator.nativeWindowId:null;
        if (selection) {
          checkTarget(target, selection);
          receipt = null;
        }
        handle=await deps.start({target:copy(target),fps:expectedFps,output,showCursor:opts.showCursor,indicatorWindowId,
          ...(requiresDisplayGeometry ? {displayGeometry: copy(selection)} : {}),
          ...(c.recording.audioModes ? {audioMode: opts.audioMode, microphoneGain: opts.microphoneGain, microphoneId: opts.microphoneId} : {}),
          ...(c.recording.videoOptions ? {maxHeight: opts.maxHeight} : {}),
          ...(opts.excludedWindows.length ? {excludedWindows: opts.excludedWindows} : {}),
          ...(opts.spotlight ? {spotlight: opts.spotlight} : {}),
          ...(opts.keyDisplay ? {keyDisplay: opts.keyDisplay} : {}),
          ...(opts.watermark ? {watermark: opts.watermark} : {}),
          ...(opts.cameraPiP ? {cameraPiP: opts.cameraPiP} : {}),
          ...(opts.overlayWindowIds.length ? {overlayWindowIds: opts.overlayWindowIds} : {}),
          ...(opts.drawingMarks ? {drawingMarks: opts.drawingMarks} : {})});
        if(!handle||typeof handle.stop!=='function'){blocked=true;throw new Error('INVALID_NATIVE_HANDLE');}
        started=deps.now();phase='recording';
        const activeHandle=handle;
        if(activeHandle.completion) void activeHandle.completion.then(err=>{
          if(handle!==activeHandle||(phase!=='recording'&&phase!=='paused'))return;
          if (target.type === 'window' && err?.stopReason === 'window-closed') {
            return finishAutomatically(activeHandle, null, err.stopReason);
          }
          clearAutoStop();
          handle=null;
          retainPartial(err?.recovery);
          fail(err||new Error('RECORDER_EXITED_WITHOUT_STOP'));
          try{release();}catch(e){fail(e);}
        });
        scheduleAutoStop(activeHandle);
        return status();
      }catch(e){
        fail(e);
        if(!handle&&!blocked)release();
        throw e;
      }finally{starting=null;}
    });
    return starting;
  }
  function setPaused(paused) {
    const action = paused ? 'pause' : 'resume';
    const from = paused ? 'recording' : 'paused';
    if (phase !== from || transport) return Promise.reject(new Error('INVALID_RECORDING_TRANSPORT_STATE'));
    const activeHandle = handle;
    if (typeof activeHandle?.[action] !== 'function') return Promise.reject(new Error('PAUSE_UNSUPPORTED'));
    transport = Promise.resolve().then(() => activeHandle[action]()).then(() => {
      if (phase !== from || handle !== activeHandle) return;
      if (paused) {
        elapsed = elapsedMs();
        clearAutoStop();
        phase = 'paused';
      } else {
        started = deps.now();
        phase = 'recording';
        scheduleAutoStop(activeHandle);
      }
    }).finally(() => { transport = null; });
    return transport;
  }

  function stop() {
    if(stopping)return stopping;
    if(phase === 'starting' && starting)return starting.then(()=>stop());
    if(blocked)return Promise.reject(new Error('SESSION_REQUIRES_TEARDOWN'));
    if(!handle){
      if(receipt)return Promise.resolve(result());
      return Promise.reject(new Error('NO_ACTIVE_RECORDING'));
    }
    elapsed = elapsedMs();
    phase='stopping';
    clearAutoStop();
    stopping=Promise.resolve().then(async()=>{
      let nativeStopped=false;
      try {
        if (transport) await transport.catch(() => {});
        const expected=expectedOutput;
        const r=await handle.stop();
        nativeStopped=true;handle=null;
        if(!r||r.finalized!==true||r.output!==expected||typeof r.id!=='string'||!r.id||r.container!==expectedFormat.container||r.codec!=='H.264'||r.fps!==expectedFps||
          !Number.isFinite(r.durationMs)||r.durationMs<=0||!Number.isSafeInteger(r.sizeBytes)||r.sizeBytes<=0||
          !Number.isSafeInteger(r.pixelWidth)||r.pixelWidth<=0||!Number.isSafeInteger(r.pixelHeight)||r.pixelHeight<=0)
          throw new Error('INVALID_FINALIZATION_RECEIPT');
        const reported = normalizeTarget(r.target?.type === 'window'
          ? {type: 'window', windowId: r.target.windowId, windowOwnerPid: r.target.windowOwnerPid}
          : {type:r.target?.type,displayIndex:r.target?.displayIndex,displayId:r.target?.displayId,...(r.target?.type==='region'?{x:r.target.x,y:r.target.y,width:r.target.width,height:r.target.height}:{})});
        if(Object.keys(target).some(key=>reported[key]!==target[key]))throw new Error('RECORDING_TARGET_MISMATCH');
        const actual=deps.stat(expected);
        if(actual?.type!=='file'||actual.size!==r.sizeBytes)throw new Error('OUTPUT_NOT_CONFIRMED');
        release();
        receipt={...copy(r),engine:expectedFormat.engine,playbackVerified:false};
        phase='saved';return result();
      }catch(e){
        fail(e);
        if (e?.captureEnded === true) {
          nativeStopped = true;
          handle = null;
          retainPartial(e.recovery);
        }
        // An uncertain stop must not release the cross-execution lease or permit a new capture.
        if(!nativeStopped)blocked=true;
        else if(!blocked)release();
        throw e;
      }finally{stopping=null;}
    });
    return stopping;
  }
  async function shutdown() {
    if(starting)try{await starting;}catch(e){if(blocked)throw e;}
    if(stopping)return stopping;
    if(handle||blocked)return stop();
    return result();
  }
  return {capabilities:caps,displays,selectRegion,selectWindow,start,status,stop,result,recovery,shutdown,
    pause: () => setPaused(true), resume: () => setPaused(false)};
}

module.exports = {recordingPath, makeNativeRecorder, normalizeTarget, validateStart, validateSpotlight, validateKeyDisplay, validateCameraPiP, AUDIO_MODES};
