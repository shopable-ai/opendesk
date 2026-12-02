import {createNativeRecorder} from './native-runtime.mjs';
import {normalizeTarget} from './native-core.mjs';

// A local, user-visible, bounded script entry. No remote capture scope is invented.
export async function main(){
  const input=Execution.input;
  const interactive=input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===0;
  if(!interactive&&(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['confirmed','target','durationSeconds','showCursor','engine'].includes(k))||input.confirmed!==true||!input.target))throw new Error('EXPLICIT_TARGET_AND_CONSENT_REQUIRED');
  const duration=interactive?10:input.durationSeconds;
  if(!Number.isInteger(duration)||duration<1||duration>1800)throw new Error('DURATION_MUST_BE_1_TO_1800_SECONDS');
  if(!interactive&&input.showCursor!==undefined&&typeof input.showCursor!=='boolean')throw new Error('INVALID_CURSOR_OPTION');
  const c=ui.getCapabilities();
  if(!c.enabled||!c.available)throw new Error('VISIBLE_UI_REQUIRED: use an authorized local -ui execution');
  let toolbar=null,closed=false,stopRequested=false,timer=null,ticker=null,resolveStop;
  const done=new Promise(resolve=>{resolveStop=()=>{stopRequested=true;resolve();};});
  const engine=interactive||input.target.type==='region'?'opendesk-native':'openscreen';
  const recorder=createNativeRecorder(()=>toolbar&&!closed&&!stopRequested?toolbar.getState():false,{engine:input.engine||engine});
  const target=interactive?await recorder.selectRegion():normalizeTarget(input.target);
  const scope=target.type==='region'?'区域 '+target.width+'×'+target.height+' @ '+target.x+','+target.y:'全屏';
  const label=target.type==='window'?'窗口 #'+target.windowId:scope+' · 显示器 '+target.displayIndex;
  const approved=await Dialog.confirm({title:'授权本次录屏',message:label+' · 最长 '+duration+' 秒 · 无音频。请先确保画面不含隐私内容。',confirmText:'开始录制',cancelText:'取消'});
  if(!approved)throw new Error('CANCELED');
  toolbar=new FloatingWindow({id:'screenRecorderScript',title:'Screen Recorder · 本地脚本',position:{mode:'anchor',horizontal:'center',vertical:'bottom',margin:24},toolbar:{maxColumns:3,maxRows:1}});
  toolbar.addButton('stop','停止录屏','stop.fill',()=>resolveStop());
  toolbar.addLabel('status','正在准备录制…',{width:180});
  toolbar.on('close',()=>{closed=true;resolveStop();});
  try{
    await toolbar.show();
    if(stopRequested||closed)throw new Error('CANCELED');
    await recorder.start({confirmed:true,target,showCursor:interactive||input.showCursor!==false});
    if(!closed)await toolbar.updateLabel('status',{text:'● 正在录制 · 无音频',tone:'warning'});
    timer=setTimeout(()=>resolveStop(),duration*1000);
    let ticking=false;
    ticker=setInterval(async()=>{if(closed||ticking)return;ticking=true;try{await toolbar.updateLabel('status',{text:'● 录制 '+Math.floor(recorder.status().elapsedMs/1000)+' 秒',tone:'warning'});}catch(e){resolveStop();}finally{ticking=false;}},500);
    await done;
    const r=await recorder.stop();
    console.log('SCREEN_RECORDER_RESULT='+JSON.stringify(r));
    return r;
  }finally{
    if(timer!==null)clearTimeout(timer);
    if(ticker!==null)clearInterval(ticker);
    try{await recorder.shutdown();}finally{if(toolbar&&!closed)await toolbar.close();}
  }
}
