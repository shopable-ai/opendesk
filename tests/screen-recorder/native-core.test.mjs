import test from 'node:test';
import {makeNativeRecorder} from '../../apps/screen-recorder/native-core.mjs';

function fixture(options={}) {
  const stats=new Map(), calls=[];
  let now=1000, stopCount=0, leaseCount=0, releaseCount=0;
  const display={id:options.fallback?'primary':'d-1',hardwareId:options.fallback?'unknown:primary':'hardware-1',index:1,x:-200,y:0,width:800,height:600,pixelWidth:1600,pixelHeight:1200,isPrimary:true};
  const target={type:'display',displayIndex:1,displayId:'d-1'};
  const deps={
    capabilities:()=>({selector:{supported:options.unsupported!==true},windowAvailable:options.windowAvailable===true,
      recording:{supported:options.unsupported!==true,targets:{display:true,region:true,window:options.windowAvailable===true}}}),
    displays:()=>[display],
    checkPermission:async()=>{calls.push('permission');if(options.denied)throw new Error('PERMISSION_DENIED');},
    acquire:()=>{calls.push('acquire');if(options.locked)throw new Error('RECORDING_BUSY');leaseCount++;return{close(){releaseCount++;}};},
    visible:async()=>options.windowAvailable ? {visible: true, nativeWindowId: 8} : options.hidden!==true,
    stat:p=>stats.get(p)||null,
    newOutput:()=>'/safe/recording.mov',
    selectRegion:async()=>{calls.push('select');if(options.cancel)throw Object.assign(new Error('CANCELED'),{code:'CANCELED'});return{displayId:'d-1',displayIndex:1,x:-100,y:20,width:400,height:300};},
    selectWindow:async indicator=>{check(indicator===8);return options.windowSelection;},
    start:async o=>{calls.push('start');if(options.startGate)await options.startGate; if(options.startFailure)throw new Error('NATIVE_START_FAILED');
      return {output:options.badHandleOutput?'/other.mov':o.output,stop:options.syncStopFailure?()=>{throw new Error('SYNC_STOP_FAILURE');}:async()=>{stopCount++;calls.push('stop');if(options.stopGate)await options.stopGate;if(options.stopFailure)throw new Error('TIMEOUT');const path=options.badHandleOutput?'/other.mov':o.output;stats.set(path,{type:'file',size:options.badSize?999:1000});return {id:'native-1',output:path,container:'video/quicktime',codec:'H.264',fps:30,durationMs:1000,sizeBytes:1000,pixelWidth:800,pixelHeight:600,target:options.badReceiptTarget?{...o.target,displayId:'wrong'}:o.target,finalized:!options.invalidReceipt};}};},
    now:()=>now
  };
  const recorder=makeNativeRecorder(deps);
  return {recorder,target,calls,stats,advance:ms=>{now+=ms;},counts:()=>({stopCount,leaseCount,releaseCount})};
}

function check(condition,message='assertion failed'){if(!condition)throw new Error(message);}

async function rejects(fn,code){let e;try{await fn();}catch(err){e=err;}check(e&&String(e.message).includes(code),'expected '+code+', got '+String(e));}

test("explicit consent and no unknown/audio fields", async()=>{const f=fixture();await rejects(()=>f.recorder.start({target:f.target}),'CONSENT');await rejects(()=>f.recorder.start({confirmed:true,target:f.target,microphone:true}),'UNKNOWN');check(f.calls.length===0);});

test("capability unsupported is fail closed", async()=>{const f=fixture({unsupported:true});await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'UNSUPPORTED');check(f.calls.length===0);});

test("permission denied before capture and lease", async()=>{const f=fixture({denied:true});await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'PERMISSION_DENIED');check(f.calls.join()==='permission');});

test("missing visible indicator releases lease without capture", async()=>{const f=fixture({hidden:true});await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'VISIBLE');check(!f.calls.includes('start'));check(f.counts().releaseCount===1);});

test("stale display id and region outside display rejected", async()=>{const f=fixture();await rejects(()=>f.recorder.start({confirmed:true,target:{...f.target,displayId:'missing'}}),'TARGET_UNAVAILABLE');await rejects(()=>f.recorder.start({confirmed:true,target:{...f.target,type:'region',x:-300,y:0,width:100,height:100}}),'OUTSIDE');check(f.counts().leaseCount===0);});

test("native region selection cancels without capture", async()=>{const f=fixture({cancel:true});await rejects(()=>f.recorder.selectRegion(),'CANCELED');check(f.recorder.status().phase==='canceled');check(!f.calls.includes('start'));});

test('window selection and finalization preserve native window identity', async () => {
  const selected = {windowId: 42, windowOwnerPid: 123};
  const f = fixture({windowAvailable: true, windowSelection: selected});
  const target = await f.recorder.selectWindow();
  check(target.type === 'window' && target.windowId === 42 && target.windowOwnerPid === 123);
  await rejects(() => f.recorder.start({confirmed: true, target: {...target, windowOwnerPid: 0}}), 'WINDOW_IDENTITY_REQUIRED');
  await f.recorder.start({confirmed: true, target});
  const receipt = await f.recorder.stop();
  check(receipt.finalized && receipt.target.windowId === 42 && receipt.target.windowOwnerPid === 123);
});

test("selected region plus manual stop yields verified metadata only", async()=>{const f=fixture();const target=await f.recorder.selectRegion();check(target.x===-100&&target.type==='region');await f.recorder.start({confirmed:true,target});f.advance(420);check(f.recorder.status().elapsedMs===420);const r=await f.recorder.stop();check(r.finalized&&r.playbackVerified===false&&r.sizeBytes===1000);check(f.recorder.status().phase==='saved');check(f.recorder.result().output===r.output);});

test("display start rejects another start; duplicate stop shares one finalization", async()=>{const f=fixture();await f.recorder.start({confirmed:true,target:f.target});await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'BUSY');const [a,b]=await Promise.all([f.recorder.stop(),f.recorder.stop()]);check(a.output===b.output);await f.recorder.stop();check(f.counts().stopCount===1&&f.counts().releaseCount===1);});

test("cross-process lease conflict never starts", async()=>{const f=fixture({locked:true});await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'BUSY');check(!f.calls.includes('start'));});

test("quit during pending start waits for normal stop", async()=>{let release;const gate=new Promise(r=>release=r);const f=fixture({startGate:gate});const p=f.recorder.start({confirmed:true,target:f.target});const q=f.recorder.shutdown();release();await p;const result=await q;check(result.finalized&&f.counts().stopCount===1);});

test("native startup failure releases acquired lease", async()=>{const f=fixture({startFailure:true});await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'START_FAILED');check(f.counts().releaseCount===1&&f.recorder.status().phase==='failed');});

test("invalid finalization and mismatched file cannot become result", async()=>{for(const opt of [{invalidReceipt:true},{badSize:true}]){const f=fixture(opt);await f.recorder.start({confirmed:true,target:f.target});await rejects(()=>f.recorder.stop(),opt.badSize?'OUTPUT_NOT_CONFIRMED':'INVALID_FINALIZATION');check(f.recorder.result()===null&&f.counts().releaseCount===1);}});

test("uncertain native stop quarantines lease and rejects restart", async()=>{const f=fixture({stopFailure:true});await f.recorder.start({confirmed:true,target:f.target});await rejects(()=>f.recorder.stop(),'TIMEOUT');check(f.recorder.status().blocked&&f.recorder.result()===null&&f.counts().releaseCount===0);await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'REQUIRES_TEARDOWN');});

test("receipt snapshots cannot modify internal state", async()=>{const f=fixture();await f.recorder.start({confirmed:true,target:f.target});const r=await f.recorder.stop();r.target.displayId='wrong';check(f.recorder.result().target.displayId==='d-1');});

test("synchronous capability failure does not leave stale start promise", async()=>{const opts={unsupported:true},f=fixture(opts);await rejects(()=>f.recorder.start({confirmed:true,target:f.target}),'UNSUPPORTED');await rejects(()=>f.recorder.stop(),'NO_ACTIVE_RECORDING');check(await f.recorder.shutdown()===null);opts.unsupported=false;await f.recorder.start({confirmed:true,target:f.target});check((await f.recorder.stop()).finalized);});

test("synchronous stop failure quarantines session and is not replayed", async()=>{const f=fixture({syncStopFailure:true});await f.recorder.start({confirmed:true,target:f.target});await rejects(()=>f.recorder.stop(),'SYNC_STOP_FAILURE');check(f.recorder.status().blocked&&f.recorder.status().busy);await rejects(()=>f.recorder.stop(),'REQUIRES_TEARDOWN');check(f.counts().releaseCount===0);});

test("native handle cannot redirect expected artifact", async()=>{const f=fixture({badHandleOutput:true});await f.recorder.start({confirmed:true,target:f.target});await rejects(()=>f.recorder.stop(),'INVALID_FINALIZATION');check(f.recorder.result()===null&&f.counts().releaseCount===1);});

test("native receipt cannot misidentify captured target", async()=>{const f=fixture({badReceiptTarget:true});await f.recorder.start({confirmed:true,target:f.target});await rejects(()=>f.recorder.stop(),'RECORDING_TARGET_MISMATCH');check(f.recorder.result()===null&&f.counts().releaseCount===1);});

test("native display index must be one-based", async()=>{const f=fixture();await rejects(()=>f.recorder.start({confirmed:true,target:{...f.target,displayIndex:0}}),'DISPLAY_IDENTITY_REQUIRED');check(f.calls.length===0);});

test("synthetic primary display cannot authorize recording", async()=>{const f=fixture({fallback:true});await rejects(()=>f.recorder.start({confirmed:true,target:{...f.target,displayId:'primary'}}),'TARGET_UNAVAILABLE');check(!f.calls.includes('start'));});
