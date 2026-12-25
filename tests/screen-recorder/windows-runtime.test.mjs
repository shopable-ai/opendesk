import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import runtime from '../../apps/screen-recorder/native-runtime.js';
import windows from '../../apps/screen-recorder/windows-runtime.js';

const output = 'D:\\Videos\\a.mp4';
const target = {type:'window', windowId:47, windowOwnerPid:82};
const display = {index:1, id:'DISPLAY1', x:0, y:0, width:2240, height:1400, pixelWidth:3360, pixelHeight:2100};
const monitor = {id:display.id, x:0, y:0, width:3360, height:2100};
function fixture({fail = false, denied = false, probe = {}, devices = []} = {}) {
  let finish;
  const files = new Set(), calls = [];
  const fs = {stat: p => files.has(p) ? {type:'file'} : null,
    writeNew(p) { assert.ok(!files.has(p)); files.add(p); }, remove(p) {files.delete(p);} };
  const engine = windows.makeWindowsBackend({fs, executable:'recorder.exe', displays: () => [display],
    enabled:!denied, delay:async () => {
      if (files.has(output+'.pause')) files.add(output+'.paused'); else files.delete(output+'.paused');
      if (files.has(output+'.stop')) finish();
    }, run:async (file,args,opts) => {
      calls.push(args); assert.equal(opts.hideWindow,true);
      if (args[0] === 'probe') return {exitCode:0,stdout:JSON.stringify({ok:true,monitors:[monitor],...probe})};
      if (['cameras','microphones'].includes(args[0])) return {exitCode:0,stdout:JSON.stringify(devices)};
      assert.equal(args[0],'record');
      if (fail) return {exitCode:1,stdout:'{"error":"TARGET_UNAVAILABLE"}'};
      files.add(output+'.ready');
      return new Promise(resolve => {finish = () => resolve({exitCode:0,stdout:JSON.stringify({finalized:true,output,codec:'H.264',fps:30,stopReason:'manual',durationMs:1000,sizeBytes:1048,pixelWidth:640,pixelHeight:360})});});
    }});
  return {engine, files, calls};
}
const options = {output, target, fps:30, maxHeight:1080, showCursor:false};
const cameraPiP = {deviceId:'mf-'+'a'.repeat(64),shape:'circle',position:'top-left',widthPercent:25};
test('Windows legacy engine rejects unsupported input without starting any streams',async () => {
  const {engine,calls} = fixture(); await engine.discover();
  await assert.rejects(engine.start({...options,audioMode:'system'}),/AUDIO_MODE_UNSUPPORTED/);
  await assert.rejects(engine.start({...options,cameraPiP}),/CAMERA_PIP_HELPER_UNAVAILABLE/);
  assert.deepEqual(await engine.microphones(),[]);
  assert.deepEqual(calls,[['probe']]);
});
test('Windows recording keeps devices off by default and passes each explicit input separately',async () => {
  const probe = {audioModes:['none','system','microphone','mixed','unknown'],cameraPiP:true};
  const devices = [{id:cameraPiP.deviceId,label:'测试设备'}];
  const {engine,calls} = fixture({probe,devices}); await engine.discover();
  const baseline = ['record',output,'30','1080','0','window','47','82'];
  await (await engine.start(options)).stop();
  assert.deepEqual(calls,[['probe'],baseline]);
  assert.deepEqual(engine.recordingCapabilities().audioModes,['none','system','microphone','mixed']);
  assert.deepEqual((await engine.cameraPiPStatus()).devices,devices);
  assert.deepEqual(await engine.microphones(),devices);
  assert.deepEqual(calls.slice(-2),[['cameras'],['microphones']]);
  for (const [settings,expected] of [
    [{audioMode:'system',microphoneId:'unused'},['audio','system','default','1']],
    [{audioMode:'microphone',microphoneGain:0},['audio','microphone','default','0']],
    [{audioMode:'mixed',microphoneId:'chosen',microphoneGain:1.4,cameraPiP},
      ['audio','mixed','chosen','1.4','camera',cameraPiP.deviceId,'circle','top-left','25']],
    [{cameraPiP},['camera',cameraPiP.deviceId,'circle','top-left','25']],
  ]) {
    await (await engine.start({...options,...settings})).stop();
    assert.deepEqual(calls.at(-1),[...baseline,...expected]);
  }
  probe.ok = false; await engine.discover();
  assert.deepEqual(engine.recordingCapabilities().audioModes,['none']);
  assert.equal(engine.recordingCapabilities().cameraPiP,false);
});
test('Windows grants capture only after a working probe, never falls back to a desktop capture',async () => {
  const {engine,calls} = fixture({fail:true});
  assert.equal(engine.recordingCapabilities().supported,false);
  await engine.discover();
  assert.equal(engine.recordingCapabilities().supported,true);
  await assert.rejects(engine.start(options), /TARGET_UNAVAILABLE/);
  assert.deepEqual(calls.at(-1),['record',output,'30','1080','0','window','47','82']);
  const denied = fixture({denied:true});
  await denied.engine.discover();
  assert.equal(denied.engine.recordingCapabilities().supported,false);
  assert.equal(denied.calls.length,0);
});
test('pause and resume wait for acknowledgement, finalization binds the target and cleans controls',async () => {
  const {engine,files} = fixture(); await engine.discover();
  const handle = await engine.start(options);
  await handle.pause(); assert.ok(files.has(output+'.paused'));
  await handle.resume(); assert.ok(!files.has(output+'.paused'));
  const receipt = await handle.stop();
  assert.deepEqual(receipt.target,target); assert.equal(receipt.output,output); assert.equal(files.size,0);
});
test('DPI conversion checks monitor identity, bounds and resolution before capture', () => {
  const region = {...display, type:'region',displayId:display.id,x:12,y:12,width:600,height:400};
  assert.deepEqual(windows.captureRect(region,[display],[monitor]),[18,18,900,600]);
  for (const invalid of [{...monitor,width:3000},{...monitor,id:'other'}]) {
    assert.throws(() => windows.captureRect(region,[display],[invalid]),/TARGET_UNAVAILABLE/);
  }
});
test('Windows settings round trip local drive folders and reject relative and network paths',async () => {
  let saved;
  const store = runtime.createRecordingProfileStore({platform:'windows',home:'C:\\Users\\User', fs:{join:path.win32.join,
    stat:()=>null,realPath:p=>p,readJSON:async()=>saved,writeJSON:async(p,v)=>{assert.match(p,/AppData\\Local\\com.opendesk.screen-recorder\\settings.json$/);saved=v;}}});
  const profile = {...store.defaults(),...runtime.PROFILE_OPTIONS,version:2,folder:'D:\\项目 视频'};
  await store.save(profile); assert.deepEqual(await store.load(),profile);
  for (const folder of ['x','D:relative','\\\\host\\share','C:\\foo\\..\\bar']) await assert.rejects(store.save({...profile,folder}),/INVALID_RECORDING_PROFILE/);
});

test('Windows recorder keeps the default lease in Videos even with a custom output folder', () => {
  const globals = {
    System:{getPlatformInfo:()=>({os:'windows'}),getEnv:key=>key === 'USERPROFILE' ? 'C:\\Users\\Owner' : ''},
    Command:{getCapabilities:()=>({enabled:true,supported:true})},
    File:{join:path.win32.join,realPath:p=>p,stat:()=>({type:'directory'})},Execution:{scriptDir:'D:\\app-mode'},
  };
  Object.assign(globalThis,globals);
  try {
    const recorder = runtime.createNativeRecorder(()=>true);
    assert.equal(recorder.outputRoot(), 'C:\\Users\\Owner\\Videos\\OpenDesk Screen Recorder');
    recorder.setOutputFolder('D:\\Video'); assert.equal(recorder.outputRoot(), 'D:\\Video');
  } finally { for (const key of Object.keys(globals)) delete globalThis[key]; }
});

test('Command.run rejects with bounded stdout on cancel and capture failure', async () => {
  const engine = windows.makeWindowsBackend({executable:'recorder.exe', enabled:true,
    run:async () => {throw Object.assign(new Error('non-zero'), {code:'EXIT_NONZERO',exitCode:1,stdout:'{"error":"CANCELED"}'});}});
  await assert.rejects(engine.pickWindow(), /^Error: CANCELED$/);
});

test('PNG capture requires the bridge capability and never redirects a failed HWND to the desktop', async () => {
  const calls = [];
  let enabled = false;
  const engine = windows.makeWindowsBackend({enabled:true, executable:'recorder.exe', displays:() => [display],
    run:async (_, args) => {
      calls.push(args);
      if (args[0] === 'probe') return {exitCode:0,stdout:JSON.stringify({ok:true,screenshot:enabled,monitors:[monitor]})};
      if (args[2] === 'window') return {exitCode:1,stdout:'{"error":"WINDOW_UNAVAILABLE"}'};
      return {exitCode:0,stdout:JSON.stringify({path:args[1],width:900,height:600,sizeBytes:1234})};
    }});
  const png = output.replace('.mp4','.png');
  await engine.discover();
  await assert.rejects(engine.captureScreenshot(target,png), /NATIVE_SCREENSHOT_UNSUPPORTED/);
  enabled = true;
  await engine.discover();
  assert.equal(engine.recordingCapabilities().screenshot,true);
  await assert.rejects(engine.captureScreenshot(target,png), /WINDOW_UNAVAILABLE/);
  assert.deepEqual(calls,[['probe'],['probe'],['screenshot',png,'window','47','82']]);
  const shot = await engine.captureScreenshot({type:'region',displayId:display.id,x:12,y:12,width:600,height:400},png);
  assert.deepEqual(calls.at(-1),['screenshot',png,'rect','18','18','900','600']);
  assert.deepEqual(shot,{path:png,width:900,height:600,sizeBytes:1234,source:'clip',backend:'windows-wic',mimeType:'image/png'});
  await assert.rejects(engine.captureScreenshot({type:'activeWindow'},png),/INVALID_SCREENSHOT_TARGET/);
});

test('Windows transport can retry a delayed pause or resume without replaying the request', async () => {
  const {engine, files} = fixture();
  await engine.discover();
  const handle = await engine.start(options);
  // The prior request timed out in the caller. The engine can acknowledge later.
  files.add(output + '.pause');
  await handle.pause();
  assert.ok(files.has(output + '.paused'));
  files.delete(output + '.pause');
  await handle.resume();
  assert.ok(!files.has(output + '.paused'));
  await handle.stop();
  assert.equal(files.size, 0);
});

test('a closed Windows capture never acknowledges pause or resume or leaves a new marker', async () => {
  const {engine, files} = fixture();
  await engine.discover();
  const handle = await engine.start(options);
  await handle.stop();
  await assert.rejects(handle.pause(), /TARGET_UNAVAILABLE/);
  await assert.rejects(handle.resume(), /TARGET_UNAVAILABLE/);
  assert.equal(files.size, 0);
});

test('Windows duration reads one local file without discovery or playback', async () => {
  let durationMs = 7434;
  const calls = [];
  const backend = windows.makeWindowsBackend({enabled:true, executable:'recorder.exe', run:async (_,args,opts) => {
    calls.push(args); assert.ok(opts.hideWindow && opts.timeout <= 5000);
    return {exitCode:0,stdout:JSON.stringify({durationMs})};
  }});
  assert.equal(await backend.durationMs(output),7434);
  assert.deepEqual(calls,[['duration',output]]);
  for (durationMs of [0,-1,5.7,'7434',null]) await assert.rejects(backend.durationMs(output),/INVALID_VIDEO_DURATION/);
});
