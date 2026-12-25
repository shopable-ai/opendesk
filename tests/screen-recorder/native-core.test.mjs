import test from 'node:test';
import {makeNativeRecorder} from '../../apps/screen-recorder/native-core.mjs';

function fixture(options={}) {
  const stats=new Map(), calls=[], timers=new Map(), autoEvents=[];
  let now=1000, timerId=0, stopCount=0, leaseCount=0, releaseCount=0;
  const display={id:options.fallback?'primary':'d-1',hardwareId:options.fallback?'unknown:primary':'hardware-1',index:1,x:-200,y:0,width:800,height:600,pixelWidth:1600,pixelHeight:1200,scale:2,isPrimary:true};
  const target={type:'display',displayIndex:1,displayId:'d-1'};
  const deps={
    capabilities:()=>({selector:{supported:options.unsupported!==true},windowAvailable:options.windowAvailable===true,
      recording:{supported:options.unsupported!==true,targets:{display:true,region:true,window:options.windowAvailable===true}}}),
    displays:()=>[display, ...(options.displays || [])],
    checkPermission:async()=>{calls.push('permission');if(options.denied)throw new Error('PERMISSION_DENIED');},
    acquire:()=>{calls.push('acquire');if(options.locked)throw new Error('RECORDING_BUSY');leaseCount++;return{close(){releaseCount++;}};},
    visible:async()=>{
      options.onVisible?.(display);
      return options.windowAvailable ? {visible: true, nativeWindowId: 8} : options.hidden!==true;
    },
    stat:p=>stats.get(p)||null,
    newOutput:()=>'/safe/recording-'+leaseCount+'.mov',
    selectRegion:async opts=>{calls.push('select');options.onSelectRegion?.(opts);if(options.cancel)throw Object.assign(new Error('CANCELED'),{code:'CANCELED'});return{displayId:'d-1',displayIndex:1,x:-100,y:20,width:400,height:300};},
    selectWindow:async indicator=>{check(indicator===8);return options.windowSelection;},
    start:async o=>{calls.push('start');if(options.startGate)await options.startGate; if(options.startFailure)throw new Error('NATIVE_START_FAILED');
      return {...(options.transport ? {pause: async () => calls.push('engine-pause'), resume: async () => calls.push('engine-resume')} : {}),completion:options.completion,output:options.badHandleOutput?'/other.mov':o.output,stop:options.syncStopFailure?()=>{throw new Error('SYNC_STOP_FAILURE');}:async()=>{stopCount++;calls.push('stop');if(options.stopGate)await options.stopGate;if(options.stopFailure)throw new Error('TIMEOUT');const path=options.badHandleOutput?'/other.mov':o.output;stats.set(path,{type:'file',size:options.badSize?999:1000});return {id:'native-1',output:path,container:'video/quicktime',codec:'H.264',fps:30,durationMs:1000,sizeBytes:1000,pixelWidth:800,pixelHeight:600,target:options.badReceiptTarget?{...o.target,displayId:'wrong'}:o.target,finalized:!options.invalidReceipt};}};},
    setTimeout:options.noTimer?undefined:(callback, ms)=>{if(options.timerFailure)throw new Error('TIMER_UNAVAILABLE');const id=++timerId;timers.set(id,{callback,ms});return id;},
    clearTimeout:id=>timers.delete(id),
    onAutoStop:event=>autoEvents.push(event),
    now:()=>now
  };
  const recorder=makeNativeRecorder(deps);
  return {recorder,target,display,calls,stats,timers,autoEvents, fireTimer:()=>{const [id, t]=timers.entries().next().value;timers.delete(id);return t.callback();},advance:ms=>{now+=ms;},counts:()=>({stopCount,leaseCount,releaseCount})};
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
  const selected = {windowId: 42, windowOwnerPid: 123, label: 'Fixture'};
  const f = fixture({windowAvailable: true, windowSelection: selected});
  const {target, label} = await f.recorder.selectWindow();
  check(label === selected.label);
  check(target.type === 'window' && target.windowId === 42 && target.windowOwnerPid === 123);
  await rejects(() => f.recorder.start({confirmed: true, target: {...target, windowOwnerPid: 0}}), 'WINDOW_IDENTITY_REQUIRED');
  await f.recorder.start({confirmed: true, target});
  const receipt = await f.recorder.stop();
  check(receipt.finalized && receipt.target.windowId === 42 && receipt.target.windowOwnerPid === 123);
});

test("selected region plus manual stop yields verified metadata only", async()=>{const f=fixture();const target=await f.recorder.selectRegion();check(target.x===-100&&target.type==='region');await f.recorder.start({confirmed:true,target});f.advance(420);check(f.recorder.status().elapsedMs===420);const r=await f.recorder.stop();check(r.finalized&&r.playbackVerified===false&&r.sizeBytes===1000);check(f.recorder.status().phase==='saved');check(f.recorder.result().output===r.output);});

test('window selection seeds the largest visible display and returns the edited region', async () => {
  const bounds = {x: -120, y: 20, width: 990, height: 250};
  let pickerOptions;
  const f = fixture({windowAvailable: true, windowSelection: {windowId: 12, windowOwnerPid: 3, bounds},
    displays: [{id: 'd-2', index: 2, x: 600, y: 0, width: 800, height: 600}],
    onSelectRegion: options => { pickerOptions = options; }});
  const picked = await f.recorder.selectWindow(undefined, undefined, {includeBounds: true});
  check(picked.bounds === bounds);
  check(JSON.stringify(picked.target) === JSON.stringify({type: 'window', windowId: 12, windowOwnerPid: 3}));
  const edited = await f.recorder.selectRegion({windowBounds: picked.bounds});
  check(JSON.stringify(pickerOptions.initialRegion) === JSON.stringify({displayId: 'd-1', x: -120, y: 20, width: 720, height: 250}));
  check(pickerOptions.movable && pickerOptions.resizable && edited.x === -100 && edited.width === 400);
  await rejects(() => f.recorder.selectRegion({windowBounds: null}), 'WINDOW_REGION_UNAVAILABLE');
  await rejects(() => f.recorder.selectRegion({windowBounds: {x: 1400, y: 0, width: 100, height: 100}}), 'WINDOW_REGION_UNAVAILABLE');
  check(f.calls.filter(call => call === 'select').length === 1);
});

test('each display geometry change rejects the selected region before acquiring a lease', async () => {
  const changes = {x: -180, y: 10, width: 780, height: 560, pixelWidth: 1560, pixelHeight: 1120, scale: 1};
  for (const [field, value] of Object.entries(changes)) {
    const f = fixture();
    const target = await f.recorder.selectRegion();
    f.display[field] = value;
    await rejects(() => f.recorder.start({confirmed: true, target}), 'TARGET_UNAVAILABLE');
    check(f.counts().leaseCount === 0 && !f.calls.includes('start'), field);
  }
});

test('observed geometry changes invalidate old selection through restoration and identical reselection', async () => {
  const f = fixture();
  const old = await f.recorder.selectRegion();
  f.display.x = -180;
  f.recorder.displays();
  f.display.x = -200;
  await rejects(() => f.recorder.start({confirmed: true, target: old}), 'TARGET_UNAVAILABLE');
  const current = await f.recorder.selectRegion();
  check(JSON.stringify(current) === JSON.stringify(old));
  await rejects(() => f.recorder.start({confirmed: true, target: old}), 'TARGET_UNAVAILABLE');
  await f.recorder.start({confirmed: true, target: current});
  check((await f.recorder.stop()).finalized);
});

test('structured region coordinates remain usable on the current display', async () => {
  const f = fixture();
  const selected = await f.recorder.selectRegion();
  const target = JSON.parse(JSON.stringify(selected));
  f.display.x = -180;
  await rejects(() => f.recorder.start({confirmed: true, target: selected}), 'TARGET_UNAVAILABLE');
  await f.recorder.start({confirmed: true, target});
  check((await f.recorder.stop()).finalized);
});

test('geometry changes while preparing the indicator still prevent capture', async () => {
  const f = fixture({onVisible: display => { display.y = 10; }});
  const target = await f.recorder.selectRegion();
  await rejects(() => f.recorder.start({confirmed: true, target}), 'TARGET_UNAVAILABLE');
  check(f.counts().leaseCount === 1 && f.counts().releaseCount === 1 && !f.calls.includes('start'));
});

test('canceling a reselection keeps the last saved result and committed region', async () => {
  const options = {};
  const f = fixture(options);
  const target = await f.recorder.selectRegion();
  await f.recorder.start({confirmed: true, target});
  const saved = await f.recorder.stop();
  const committed = await f.recorder.selectRegion();
  check(f.recorder.status().phase === 'saved');
  options.cancel = true;
  await rejects(() => f.recorder.selectRegion(), 'CANCELED');
  check(f.recorder.status().phase === 'canceled' && f.recorder.result().output === saved.output);
  await f.recorder.start({confirmed: true, target: committed});
  const latest = await f.recorder.stop();
  f.display.scale = 1;
  await rejects(() => f.recorder.start({confirmed: true, target: committed}), 'TARGET_UNAVAILABLE');
  check(latest.output !== saved.output && f.recorder.result().output === latest.output);
});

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

test('auto-stop validates duration and timer availability before capture side effects', async () => {
  const f = fixture({noTimer: true});
  for (const value of [-1, 1.5, 86401, '10', null, Infinity]) {
    await rejects(() => f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:value}), 'INVALID_AUTO_STOP_SECONDS');
  }
  await rejects(() => f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:10}), 'AUTO_STOP_UNAVAILABLE');
  check(f.calls.length === 0);
  await f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:0});
  check(f.timers.size === 0);
  await f.recorder.stop();
});

test('auto-stop arms only after backend startup and does not read the wall clock to trigger', async () => {
  let release;
  const startGate = new Promise(resolve => { release = resolve; });
  const f = fixture({startGate});
  const start = f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:10});
  f.advance(60_000);
  check(f.timers.size === 0 && f.recorder.status().phase === 'starting');
  release();
  await start;
  check(f.timers.values().next().value.ms === 10_000);
  f.advance(-3_600_000);
  await f.fireTimer();
  check(f.recorder.status().phase === 'saved' && f.recorder.result().finalized);
  check(f.counts().stopCount === 1 && f.counts().releaseCount === 1 && f.autoEvents[0].error === null);
});

test('auto-stop, simultaneous manual stop, and quit await one finalization', async () => {
  let release;
  const stopGate = new Promise(resolve => { release = resolve; });
  const f = fixture({stopGate});
  await f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:1});
  const autoStop = f.fireTimer();
  const quit = f.recorder.shutdown();
  const manualStop = f.recorder.stop();
  check(f.recorder.status().phase === 'stopping');
  release();
  await Promise.all([autoStop, manualStop, quit]);
  check(f.counts().stopCount === 1 && f.counts().releaseCount === 1 && f.autoEvents.length === 1);
});

test('manual stop and unexpected engine exit disarm auto-stop and ignore stale queued callbacks', async () => {
  for (const unexpected of [false, true]) {
    let exit;
    const completion = new Promise(resolve => { exit = resolve; });
    const f = fixture({completion});
    await f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:1});
    const stale = f.timers.values().next().value.callback;
    if (unexpected) {
      exit(new Error('CAPTURE_CRASH'));
      await completion;
      check(f.recorder.status().phase === 'failed');
      check(f.recorder.result() === null);
    } else {
      await f.recorder.stop();
      check(f.recorder.status().phase === 'saved');
    }
    await stale();
    check(f.timers.size === 0 && f.autoEvents.length === 0);
    check(f.counts().stopCount === (unexpected ? 0 : 1));
  }
});

test('window closure while paused converges with parallel stop and shutdown', async () => {
  const completion = Promise.withResolvers();
  const stopGate = Promise.withResolvers();
  const f = fixture({transport: true, windowAvailable: true, completion: completion.promise, stopGate: stopGate.promise});
  const target = {type: 'window', windowId: 42, windowOwnerPid: 123};
  await f.recorder.start({confirmed: true, target, autoStopSeconds: 3});
  await f.recorder.pause();
  completion.resolve({stopReason: 'window-closed'});
  await completion.promise;
  check(f.recorder.status().phase === 'stopping');
  const manual = f.recorder.stop();
  const quit = f.recorder.shutdown();
  stopGate.resolve();
  await Promise.all([manual, quit]);
  check(f.recorder.result().target.windowId === 42);
  check(f.counts().stopCount === 1 && f.counts().releaseCount === 1 && f.autoEvents.length === 1);
});

test('auto-stop reports actual stop failures and does not issue a success receipt', async () => {
  const f = fixture({stopFailure:true});
  await f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:1});
  await f.fireTimer();
  check(f.recorder.status().blocked && f.recorder.result() === null);
  check(f.autoEvents.length === 1 && f.autoEvents[0].error.message === 'TIMEOUT' && f.autoEvents[0].result === null);
});

test('failure to arm a requested timer immediately falls back to normal stop', async () => {
  const f = fixture({timerFailure:true});
  await f.recorder.start({confirmed:true,target:f.target,autoStopSeconds:1});
  await f.recorder.shutdown();
  await Promise.resolve();
  check(f.timers.size === 0 && f.counts().stopCount === 1 && f.recorder.result().finalized);
  check(f.autoEvents.length === 1 && f.autoEvents[0].result.finalized && f.autoEvents[0].error.message === 'TIMER_UNAVAILABLE');
});


test('pause awaits the engine and counts only active recording toward auto-stop', async () => {
  const f = fixture({transport: true});
  await f.recorder.start({confirmed: true, target: f.target, autoStopSeconds: 10});
  f.advance(3000);
  await f.recorder.pause();
  check(f.calls.at(-1) === 'engine-pause');
  check(f.recorder.status().phase === 'paused' && f.timers.size === 0);
  f.advance(12000);
  check(f.recorder.status().elapsedMs === 3000);
  await f.recorder.resume();
  check(f.calls.at(-1) === 'engine-resume' && [...f.timers.values()][0].ms === 7000);
  f.advance(7000);
  await f.fireTimer();
  check(f.counts().stopCount === 1 && f.autoEvents[0].result.finalized);
});

test('paused recordings finalize through the ordinary quit path', async () => {
  const f = fixture({transport: true});
  await f.recorder.start({confirmed: true, target: f.target});
  await f.recorder.pause();
  const [a, b] = await Promise.all([f.recorder.shutdown(), f.recorder.stop()]);
  check(a.output === b.output && f.counts().stopCount === 1 && f.counts().releaseCount === 1);
});

test('unexpected exit exposes the validated partial video, never a saved receipt', async () => {
  const completion = Promise.withResolvers();
  const f = fixture({completion:completion.promise});
  await f.recorder.start({confirmed:true, target:f.target});
  const recovery = {path:'/safe/partial.mov',sizeBytes:1240};
  f.stats.set(recovery.path, {type:'file',size:1240});
  completion.resolve(Object.assign(new Error('WINDOW_MINIMIZED'), {recovery}));
  await completion.promise;
  check(f.recorder.status().phase === 'failed' && !f.recorder.result());
  check(f.recorder.recovery()?.path === recovery.path);
  f.stats.delete(recovery.path);
  check(!f.recorder.recovery());
});
