const MAX_AUTO_STOP_SECONDS = 86400;

function validateAutoStopSeconds(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_AUTO_STOP_SECONDS) throw new Error('INVALID_AUTO_STOP_SECONDS');
  return value;
}

const NATIVE_FORMAT={extension:'.mov',container:'video/quicktime',engine:'opendesk-native'};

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
    if(result.width<24||result.height<24)throw new Error('INVALID_REGION_SIZE');
  }
  return result;
}

function validateStart(input) {
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('INVALID_INPUT');
  if(Object.keys(input).some(k=>!['confirmed','target','showCursor','autoStopSeconds'].includes(k)))throw new Error('UNKNOWN_INPUT_FIELD');
  if(input.confirmed!==true)throw new Error('EXPLICIT_RECORDING_CONSENT_REQUIRED');
  if(input.showCursor!==undefined&&typeof input.showCursor!=='boolean')throw new Error('INVALID_CURSOR_OPTION');
  return {target:normalizeTarget(input.target),showCursor:input.showCursor!==false,
    autoStopSeconds:validateAutoStopSeconds(input.autoStopSeconds === undefined ? 0 : input.autoStopSeconds)};
}

function makeNativeRecorder(deps) {
  let phase='idle', error=null, receipt=null, target=null, started=0, handle=null, lease=null;
  let starting=null, stopping=null, blocked=false, expectedOutput=null, expectedFormat=NATIVE_FORMAT;
  let autoStopTimer = null;
  function clearAutoStop() {
    if (autoStopTimer === null) return;
    deps.clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }
  function finishAutomatically(activeHandle, timerError = null) {
    if (handle !== activeHandle || phase !== 'recording') return;
    // Manual stop, auto-stop and guarded quit all converge on the same finalizer.
    return stop().then(
      result => deps.onAutoStop?.({result, error: timerError}),
      error => deps.onAutoStop?.({result: null, error}),
    );
  }
  const busy=()=>['selecting','starting','recording','stopping'].includes(phase);
  const fail=e=>{phase=e?.code==='CANCELED'||e?.message==='CANCELED'?'canceled':'failed';error=String(e?.code||e?.message||e);};
  const copy=v=>v===null?null:JSON.parse(JSON.stringify(v));
  const caps=()=>deps.capabilities();
  const displays=()=>deps.displays();
  const status=()=>({phase,busy:busy()||blocked,blocked,error,target:copy(target),elapsedMs:phase==='recording'||phase==='stopping'?Math.max(0,deps.now()-started):receipt?.durationMs||0});
  const result=()=>copy(receipt);
  const checkIdle=()=>{if(blocked)throw new Error('SESSION_REQUIRES_TEARDOWN');if(busy())throw new Error('RECORDING_BUSY');};
  function checkCapability(kind) {
    const c=caps();
    if(c?.[kind]?.supported!==true)throw new Error(kind==='selector'?'REGION_SELECTION_UNSUPPORTED':'NATIVE_RECORDING_UNSUPPORTED');
    return c;
  }
  function checkTarget(t) {
    const d=displays().find(x=>x.id===t.displayId&&x.index===t.displayIndex);
    if(!d||d.id==='primary'||d.hardwareId==='unknown:primary')throw new Error('TARGET_UNAVAILABLE');
    if(t.type==='region'&&(t.x<d.x||t.y<d.y||t.x+t.width>d.x+d.width||t.y+t.height>d.y+d.height))throw new Error('REGION_OUTSIDE_DISPLAY');
  }
  function release() {
    if(!lease)return;
    try {lease.close();lease=null;} catch(e){blocked=true;throw e;}
  }
  async function selectRegion() {
    checkIdle();
    phase='selecting';error=null;
    try {
      checkCapability('selector');
      await deps.checkPermission();
      const r=await deps.selectRegion({dimOutside:true,movable:true,resizable:true,minWidth:24,minHeight:24});
      const selected=normalizeTarget({type:'region',displayId:r.displayId,displayIndex:r.displayIndex,x:r.x,y:r.y,width:r.width,height:r.height});
      checkTarget(selected);
      phase=receipt?'saved':'idle';
      return selected;
    } catch(e){fail(e);throw e;}
  }
  async function selectWindow(signal) {
    checkIdle();
    phase = 'selecting';
    error = null;
    try {
      if (caps().windowAvailable !== true) throw new Error('WINDOW_SELECTION_UNSUPPORTED');
      await deps.checkPermission();
      const indicator = await deps.visible();
      if (indicator?.visible !== true) throw new Error('VISIBLE_RECORDING_INDICATOR_REQUIRED');
      const picked = await deps.selectWindow(indicator.nativeWindowId, signal);
      if (picked === null) throw new Error('CANCELED');
      const selected = normalizeTarget({type: 'window', windowId: picked?.windowId, windowOwnerPid: picked?.windowOwnerPid});
      phase = receipt ? 'saved' : 'idle';
      return selected;
    } catch (e) { fail(e); throw e; }
  }
  function start(input) {
    checkIdle();
    const opts=validateStart(input);
    if (opts.autoStopSeconds > 0 && (!deps.setTimeout || !deps.clearTimeout)) throw new Error('AUTO_STOP_UNAVAILABLE');
    phase='starting';error=null;receipt=null;target=opts.target;started=0;expectedOutput=null;
    starting=Promise.resolve().then(async()=>{
      try{
        const c=checkCapability('recording');
        if(c.recording.targets?.[target.type]!==true)throw new Error('UNSUPPORTED_TARGET');
        await deps.checkPermission();
        if (target.type !== 'window') checkTarget(target);
        lease=deps.acquire();
        expectedFormat=c.recording.format || NATIVE_FORMAT;
        const output=deps.newOutput(expectedFormat.extension);
        if(typeof output!=='string'||!output.startsWith('/')||!output.endsWith(expectedFormat.extension)||deps.stat(output))throw new Error('INVALID_OR_EXISTING_OUTPUT');
        expectedOutput=output;
        const indicator=await deps.visible();
        if(indicator!==true&&indicator?.visible!==true)throw new Error('VISIBLE_RECORDING_INDICATOR_REQUIRED');
        const indicatorWindowId=Number.isInteger(indicator?.nativeWindowId)?indicator.nativeWindowId:null;
        handle=await deps.start({target:copy(target),fps:30,output,showCursor:opts.showCursor,indicatorWindowId});
        if(!handle||typeof handle.stop!=='function'){blocked=true;throw new Error('INVALID_NATIVE_HANDLE');}
        started=deps.now();phase='recording';
        const activeHandle=handle;
        if(activeHandle.completion) void activeHandle.completion.then(err=>{
          if(handle!==activeHandle||phase!=='recording')return;
          clearAutoStop();
          handle=null;
          fail(err||new Error('RECORDER_EXITED_WITHOUT_STOP'));
          try{release();}catch(e){fail(e);}
        });
        if (opts.autoStopSeconds > 0) {
          // Use the host elapsed-time timer, not Date.now() or toolbar repaint polling.
          // A capture startup delay is never deducted from the requested duration.
          try {
            autoStopTimer = deps.setTimeout(() => finishAutomatically(activeHandle), opts.autoStopSeconds * 1000);
          } catch (e) {
            // Do not leave a capture running if its requested safety limit could not be armed.
            void finishAutomatically(activeHandle, e);
          }
        }
        return status();
      }catch(e){
        fail(e);
        if(!handle&&!blocked)release();
        throw e;
      }finally{starting=null;}
    });
    return starting;
  }
  function stop() {
    if(stopping)return stopping;
    if(phase === 'starting' && starting)return starting.then(()=>stop());
    if(blocked)return Promise.reject(new Error('SESSION_REQUIRES_TEARDOWN'));
    if(!handle){
      if(receipt)return Promise.resolve(result());
      return Promise.reject(new Error('NO_ACTIVE_RECORDING'));
    }
    phase='stopping';
    clearAutoStop();
    stopping=Promise.resolve().then(async()=>{
      let nativeStopped=false;
      try {
        const expected=expectedOutput;
        const r=await handle.stop();
        nativeStopped=true;handle=null;
        if(!r||r.finalized!==true||r.output!==expected||typeof r.id!=='string'||!r.id||r.container!==expectedFormat.container||r.codec!=='H.264'||r.fps!==30||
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
        if(e?.captureEnded===true){nativeStopped=true;handle=null;}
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
  return {capabilities:caps,displays,selectRegion,selectWindow,start,status,stop,result,shutdown};
}

module.exports = {makeNativeRecorder, normalizeTarget, validateStart};
