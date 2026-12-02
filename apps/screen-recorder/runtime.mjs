import {makeRecorder} from './core.mjs';

export function createRuntimeRecorder() {
  let sequence=0;
  function executable() {
    const caps=Command.getCapabilities();
    if(!caps.enabled||!caps.supported)throw new Error('COMMAND_UNAVAILABLE: use an authorized local OpenDesk execution');
    const os=System.getPlatformInfo().os;
    const configured=System.getEnv('OD_SCREEN_RECORDER_OPENSCREEN','');
    if(configured && !(/^\/(?!\/)/.test(configured)||/^[A-Za-z]:[\\/]/.test(configured)))throw new Error('OPENSCREEN_PATH_MUST_BE_ABSOLUTE');
    const candidates=[];
    if(configured)candidates.push(configured);
    else if(os==='darwin')candidates.push('/Applications/Openscreen.app/Contents/MacOS/Openscreen');
    else if(os==='windows'){
      for(const [key,relative] of [['LOCALAPPDATA',['Programs','Openscreen','Openscreen.exe']],['ProgramFiles',['Openscreen','Openscreen.exe']]]){
        const base=System.getEnv(key,'');if(base)candidates.push(File.join(base,...relative));
      }
    }
    else throw new Error('PLATFORM_NOT_IN_R1_SCOPE');
    const found=candidates.find(p=>File.stat(p)?.type==='file');
    if(!found)throw new Error('OPENSCREEN_NOT_INSTALLED: install official desktop release or set OD_SCREEN_RECORDER_OPENSCREEN to its absolute executable path');
    return found;
  }
  return makeRecorder({
    executable,
    run:(exe,args,opts)=>Command.run(exe,args,opts),
    join:(...parts)=>File.join(...parts),
    stat:p=>File.stat(p),
    newDirectory:()=>{
      const dir=File.join(Execution.workdir,'.runtime','screen-recorder',Execution.id+'-'+Date.now()+'-'+(++sequence));
      if(File.stat(dir))throw new Error('OUTPUT_DIRECTORY_ALREADY_EXISTS');
      File.ensureDir(dir);
      return dir;
    }
  });
}
