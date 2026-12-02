export function validateOptions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('INVALID_INPUT');
  const allowed = ['confirmed','durationSeconds','displayIndex','microphone','systemAudio'];
  if (Object.keys(input).some(k => !allowed.includes(k))) throw new Error('UNKNOWN_INPUT_FIELD');
  if (input.confirmed !== true) throw new Error('EXPLICIT_RECORDING_CONSENT_REQUIRED');
  const {durationSeconds=10,displayIndex=0,microphone=false,systemAudio=false}=input;
  if (!Number.isInteger(durationSeconds)||durationSeconds<5||durationSeconds>60) throw new Error('DURATION_MUST_BE_5_TO_60_SECONDS');
  if (!Number.isInteger(displayIndex)||displayIndex<0||displayIndex>63) throw new Error('INVALID_DISPLAY_INDEX');
  if (typeof microphone!=='boolean'||typeof systemAudio!=='boolean') throw new Error('INVALID_AUDIO_OPTION');
  return {durationSeconds,displayIndex,microphone,systemAudio};
}

export function parseDone(stdout, command) {
  const events = String(stdout).split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s));
  const done = events.filter(e=>e && e.event==='done');
  if (events.some(e=>e && e.event==='error') || done.length!==1 || events[events.length-1]!==done[0] || done[0].success!==true) throw new Error('OPENSCREEN_'+command.toUpperCase()+'_NO_SUCCESS_RECEIPT');
  return done[0];
}

export function requireFile(stat, file) {
  const info=stat(file);
  if (!info || info.type!=='file' || !(info.size>0)) throw new Error('MISSING_OR_EMPTY_ARTIFACT: '+file);
  return info.size;
}

export function makeRecorder(deps) {
  let busy=false;
  let state={phase:'idle',output:null,error:null};
  const snapshot=()=>({...state});
  const update=(phase,extra={})=>{state={...state,phase,...extra};};
  async function run(command,args,timeout) {
    const result=await deps.run(deps.executable(),[command,...args,'--json'],{timeout,maxOutputBytes:4*1024*1024,emitOutput:false,hideWindow:true});
    if (result.exitCode!==0) throw new Error('OPENSCREEN_EXIT_'+result.exitCode);
    return parseDone(result.stdout,command);
  }
  async function sources() {
    const result=await run('sources',[],30000);
    if (!result.sources || !Array.isArray(result.sources.displays)) throw new Error('INVALID_SOURCES_RECEIPT');
    return result.sources.displays.map(d=>({index:d.index,name:String(d.name||'Display '+d.index)})).filter(d=>Number.isInteger(d.index)&&d.index>=0);
  }
  async function record(input) {
    if (busy) throw new Error('RECORDING_BUSY');
    const opts=validateOptions(input);
    busy=true;
    update('preparing',{output:null,error:null});
    try {
      const displays=await sources();
      if (!displays.some(d=>d.index===opts.displayIndex)) throw new Error('DISPLAY_NOT_AVAILABLE');
      const dir=deps.newDirectory();
      const project=deps.join(dir,'recording.openscreen'),output=deps.join(dir,'recording.mp4');
      if (deps.stat(project)||deps.stat(output)) throw new Error('OUTPUT_ALREADY_EXISTS');
      const args=['--display',String(opts.displayIndex),'--duration',String(opts.durationSeconds),'--project',project];
      if(opts.microphone)args.push('--mic');
      if(opts.systemAudio)args.push('--system-audio');
      update('capture_requested');
      const captured=await run('record',args,(opts.durationSeconds+90)*1000);
      requireFile(deps.stat,project);
      if(typeof captured.screenVideoPath!=='string'||!captured.screenVideoPath)throw new Error('MISSING_SOURCE_PATH');
      requireFile(deps.stat,captured.screenVideoPath);
      if(!(captured.durationMs>0))throw new Error('INVALID_CAPTURE_DURATION');
      update('exporting');
      await run('export',[project,'-o',output],300000);
      const bytes=requireFile(deps.stat,output);
      const receipt={engine:'openscreen',project,source:captured.screenVideoPath,output,bytes,durationMs:captured.durationMs,playbackVerified:false};
      update('exported',{output,receipt});
      return receipt;
    } catch(e) {
      update('failed',{error:String(e&&e.message||e)});
      throw e;
    } finally {busy=false;}
  }
  return {record,sources,snapshot,isBusy:()=>busy};
}
