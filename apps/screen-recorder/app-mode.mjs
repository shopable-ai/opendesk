import {createRuntimeRecorder} from './runtime.mjs';

export async function main() {
  const recorder=createRuntimeRecorder();
  const caps=automation.app.getCapabilities();
  if(!caps.enabled||!caps.available)throw new Error('APP_MODE_UNAVAILABLE');
  const panel=await ui.createWindow({
    id:'screenRecorder',title:'OpenDesk · Screen Recorder',
    position:{mode:'anchor',size:{width:520,height:410},horizontal:'center',vertical:'center',display:'primary'},
    content:{
      html:'<!doctype html><html><body><main><h1>录屏助手</h1><p class="intro">OpenScreen · 本地录制 · macOS / Windows</p><section><p id="status">未录制。先检查录屏源，再选择屏幕。</p><p id="sources">录屏源：尚未检查</p><label>屏幕编号 <input id="display" type="number" min="0" max="63" value="0"></label><label>时长（秒） <input id="duration" type="number" min="5" max="60" value="10"></label><label><input id="mic" type="checkbox"> 麦克风</label><label><input id="audio" type="checkbox"> 系统声音</label><p class="hint">点击录制即授权所选屏幕与音源。到时自动停止并导出 MP4；录制期间请保持应用打开。</p><div><button id="check">检查录屏源</button><button id="record">开始定时录制</button></div><p id="output">输出：尚无</p></section></main></body></html>',
      css:'html,body{margin:0;background:#f6f7fa;color:#19243a;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{padding:18px}h1{font-size:22px;margin:0 0 4px}.intro{color:#64748b;margin:0 0 12px}section{padding:14px;background:white;border:1px solid #dce1e8;border-radius:12px}p{margin:6px 0;overflow-wrap:anywhere}label{display:inline-block;margin:7px 12px 7px 0}input[type=number]{width:55px;padding:4px}button{padding:9px 14px;border:1px solid #dce1e8;background:white;border-radius:7px;margin-right:8px;font-weight:600}#record{background:#c12838;border-color:#c12838;color:white}.hint{color:#64748b;font-size:12px}#status{font-weight:650}#output{font-size:11px;color:#435169}'
    }
  });
  let operation=false, timer=null;
  const text=(id,value)=>panel.control(id).update({text:String(value)});
  const toggle=async(disabled)=>{for(const id of ['check','record','display','duration','mic','audio'])await panel.control(id).update({disabled});};
  const describe=()=>({idle:'未录制',preparing:'检查录屏源 / 准备中',capture_requested:'已请求录制（等待引擎完成）',exporting:'录制结束，正在导出 MP4',exported:'已导出文件；尚未播放验收',failed:'失败：'+recorder.snapshot().error})[recorder.snapshot().phase];
  const render=async()=>text('status',describe());
  async function exclusive(task){
    if(operation||recorder.isBusy())return;
    operation=true;
    try {await toggle(true);await task();}
    catch(e){await text('status','失败：'+String(e&&e.message||e));}
    finally {if(timer!==null){clearInterval(timer);timer=null;}operation=false;await toggle(false);}
  }
  panel.control('check').on('click',()=>exclusive(async()=>{
    await text('status','正在检查 OpenScreen…');
    const list=await recorder.sources();
    await text('sources',list.map(d=>d.index+' · '+d.name).join(' / ')||'无可用显示器');
    await text('status','检查完成；选择屏幕后再录制');
  }));
  panel.control('record').on('click',()=>exclusive(async()=>{
    const value=async id=>(await panel.control(id).getState()).value;
    const checked=async id=>(await panel.control(id).getState()).checked===true;
    const opts={confirmed:true,displayIndex:Number(await value('display')),durationSeconds:Number(await value('duration')),microphone:await checked('mic'),systemAudio:await checked('audio')};
    await text('output','输出：等待本次任务');
    const pending=recorder.record(opts);
    // Keep a rejection handler attached while status updates are in flight.
    pending.catch(()=>{});
    timer=setInterval(()=>{render().catch(e=>console.log(String(e)));},500);
    await render();
    const receipt=await pending;
    await render();
    await text('output',receipt.output+' · '+receipt.bytes+' bytes');
    console.log(JSON.stringify(receipt));
  }));
  if(caps.guardQuit===true)automation.app.onAction(async e=>{
    if(e.id!=='app.quit-requested')return;
    if(operation||recorder.isBusy()){await text('status','录制/导出进行中，请完成后再退出');return;}
    await automation.app.quit();
  },{guardQuit:true});
  await panel.show();
  const api=automation.app.automation;
  if(api?.available){
    // Read-only remote operations only in R1: no remote capture authorization shortcut.
    api.register({libraryPath:Execution.scriptDir,operations:[{
      name:'screenRecorder.status',version:1,scopes:['metadata.read'],
      inputSchema:{type:'object',additionalProperties:false},
      outputSchema:{type:'object',properties:{phase:{type:'string'},busy:{type:'boolean'}},required:['phase','busy'],additionalProperties:false},
      handler:()=>({phase:recorder.snapshot().phase,busy:operation||recorder.isBusy()})
    }]});
  }
  console.log('SCREEN_RECORDER_UI_READY');
}
