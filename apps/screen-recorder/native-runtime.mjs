import {makeNativeRecorder} from './native-core.mjs';

export function createNativeRecorder(visible) {
  if(typeof visible!=='function')throw new Error('VISIBLE_INDICATOR_CALLBACK_REQUIRED');
  let sequence=0;
  function outputRoot() {
    const home=System.getEnv('HOME','');
    if(System.getPlatformInfo().os!=='darwin'||typeof home!=='string'||!home.startsWith('/'))throw new Error('NATIVE_MACOS_OUTPUT_ROOT_UNAVAILABLE');
    return File.join(home,'Movies','OpenDesk Screen Recorder');
  }
  async function checkPermission() {
    const report=await page.checkPermissions({capabilities:['screenCapture']});
    if(report?.ok!==true)throw new Error('SCREEN_RECORDING_PERMISSION_REQUIRED');
  }
  const recorder=makeNativeRecorder({
    capabilities:()=>Screen.getCaptureCapabilities(),
    displays:()=>Screen.getDisplays(),
    checkPermission,
    selectRegion:opts=>Screen.selectRegion(opts),
    start:opts=>Screen.startRecording(opts),
    visible,
    now:()=>Date.now(),
    stat:path=>File.stat(path),
    acquire:()=>{
      const root=outputRoot();
      File.ensureDir(root);
      const lock=File.open(File.join(root,'.capture.lock'),'a');
      try {if(!lock.tryLock())throw new Error('RECORDING_BUSY');return lock;}
      catch(e){lock.close();throw e;}
    },
    newOutput:()=>File.join(outputRoot(),'recording-'+Date.now()+'-'+String(Execution.id).replace(/[^A-Za-z0-9_-]/g,'_')+'-'+(++sequence)+'.mov')
  });
  return {...recorder,outputRoot,checkPermission};
}

export async function openLocalRecordingPath(path) {
  if(typeof path!=='string'||!path.startsWith('/')||!File.stat(path))throw new Error('OUTPUT_NOT_FOUND');
  const c=Command.getCapabilities();
  if(!c.enabled||!c.supported)throw new Error('OPEN_FILE_COMMAND_UNAVAILABLE');
  const r=await Command.run('/usr/bin/open',[path],{timeout:15000,emitOutput:false,maxOutputBytes:65536});
  if(r.exitCode!==0)throw new Error('OPEN_FILE_FAILED');
}
