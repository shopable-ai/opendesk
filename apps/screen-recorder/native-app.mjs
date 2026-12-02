import {createNativeRecorder,openLocalRecordingPath} from './native-runtime.mjs';

const html='<main><div class="tools"><button id="display" title="切换全屏显示器">▣ 全屏</button><button id="region" title="选择并调整录制区域">⌗ 区域</button><span class="divider"></span><button id="record" title="开始或停止录制">● 开始</button><span id="clock">00:00</span><span class="divider"></span><button id="cursor" title="是否录制鼠标指针">↖</button><button id="settings" title="权限检查">⚙</button><button id="video" title="打开成片">▶</button><button id="folder" title="打开保存目录">▰</button></div><div id="status">正在检查录屏能力…</div></main>';
const css='html,body{margin:0;background:#242a35;color:#eef1f5;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{padding:7px 9px}.tools{display:flex;align-items:center;gap:7px;white-space:nowrap}button{height:40px;min-width:37px;padding:0 9px;border:1px solid #515a6b;border-radius:8px;background:#353e4b;color:#f0f3f7;font:600 13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer}button:disabled{opacity:.42;cursor:default}#record{background:#b83b49;border-color:#d35d69;min-width:80px}#clock{width:49px;text-align:center;font-variant-numeric:tabular-nums;font-weight:600}.divider{height:30px;width:1px;background:#55606e;flex:none}#status{height:18px;line-height:18px;margin-top:5px;padding-left:2px;color:#c7cfd9;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}';
function formatTime(ms){const s=Math.max(0,Math.floor(ms/1000));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');}
function message(e){return String(e?.code||e?.message||e);}
function describe(t){return !t?'未选择':t.type==='display'?'显示器 '+t.displayIndex:'区域 '+t.width+'×'+t.height;}
export async function main(){
  const shell=automation.app.getCapabilities();
  if(!shell.enabled||!shell.available)throw new Error('APP_MODE_UNAVAILABLE');
  const panel=await ui.createWindow({
    id:'screenRecorder',title:'Screen Recorder · 录屏',alwaysOnTop:true,theme:'dark',
    position:{mode:'anchor',size:{width:574,height:84},horizontal:'center',vertical:'bottom',margin:24,display:'primary'},
    content:{html,css}
  });
  const recorder=createNativeRecorder(async()=>!closed&&(await panel.getState()).visible===true);
  let selected=null,showCursor=true,notice='',permissionOK=false,available=false,selector=false;
  let closed=false,quitting=false,operation=null,ticking=false,timer=null;
  const text=(id,value)=>panel.control(id).update({text:String(value)});
  const patch=(id,change)=>panel.control(id).update(change);
  const pickDisplay=(advance=false)=>{
    const all=recorder.displays().filter(d=>d.id!=='primary'&&d.hardwareId!=='unknown:primary');
    if(!all.length){selected=null;return;}
    const i=all.findIndex(d=>d.id===selected?.displayId);
    const d=advance&&i>=0?all[(i+1)%all.length]:all.find(d=>d.isPrimary)||all[0];
    selected={type:'display',displayIndex:d.index,displayId:d.id};
  };
  async function refreshPermissions(){
    const c=recorder.capabilities();
    available=c.recording?.supported===true&&shell.guardQuit===true;
    selector=c.selector?.supported===true;
    permissionOK=false;
    if(!available){notice=shell.guardQuit!==true?'宿主缺少退出守卫；禁止开始录制':'当前系统尚不支持原生录屏';return;}
    try{await recorder.checkPermission();permissionOK=true;notice='';}
    catch(e){notice='需要屏幕录制权限 · 点击 ⚙ 检查';}
  }
  async function render(){
    if(closed)return;
    const s=recorder.status(), canEdit=!operation&&!s.busy&&!s.blocked&&!quitting;
    await patch('display',{text:selected?.type==='display'?'▣ 全屏 '+selected.displayIndex:'▣ 全屏',disabled:!canEdit||!available});
    await patch('region',{text:selected?.type==='region'?'⌗ 已选区':'⌗ 区域',disabled:!canEdit||!available||!selector||!permissionOK});
    await patch('record',{text:s.phase==='recording'?'■ 停止':s.phase==='stopping'?'保存中…':s.phase==='starting'?'启动中…':'● 开始',disabled:!!operation||quitting||s.blocked||(!available)||(!permissionOK)||(s.phase!=='recording'&&(s.busy||!selected))});
    await text('clock',formatTime(s.elapsedMs));
    await patch('cursor',{text:showCursor?'↖ 开':'↖ 关',disabled:!canEdit||!available});
    await patch('settings',{disabled:!canEdit});
    await patch('video',{disabled:!canEdit||!recorder.result()});
    await patch('folder',{disabled:!canEdit||!recorder.result()});
    const lines={idle:'',selecting:'选择区域：拖动、移动、调整，确认后返回',starting:'正在准备原生录制…',recording:'● 正在录制 · '+describe(s.target)+' · 无音频',stopping:'正在停止并保存…',saved:'已保存 MOV · '+(recorder.result()?.sizeBytes||0)+' bytes · 待播放核验',failed:'失败：'+s.error,canceled:'已取消选区'};
    await text('status',notice||lines[s.phase]||describe(selected)+' · H.264/MOV · 无音频');
  }
  function run(task){
    if(operation||closed||quitting)return;
    notice='';
    const promise=Promise.resolve().then(async()=>{
      try{await render();if(!closed&&!quitting)await task();}
      catch(e){notice=message(e);console.log('SCREEN_RECORDER_ACTION_ERROR='+notice);}
    });
    operation=promise;
    return promise.finally(async()=>{if(operation===promise)operation=null;if(!closed&&!quitting)await render();});
  }
  panel.control('display').on('click',()=>run(async()=>{pickDisplay(selected?.type==='display');}));
  panel.control('region').on('click',()=>run(async()=>{selected=await recorder.selectRegion();}));
  panel.control('cursor').on('click',()=>run(async()=>{showCursor=!showCursor;}));
  panel.control('settings').on('click',()=>run(async()=>{
    if(!available){await refreshPermissions();return;}
    await page.requestPermissions({capabilities:['screenCapture'],openSettings:true});
    await refreshPermissions();
  }));
  panel.control('record').on('click',()=>run(async()=>{
    if(recorder.status().phase==='recording'){
      await text('status','正在停止并保存…');
      const result=await recorder.stop();
      console.log('SCREEN_RECORDER_RESULT='+JSON.stringify(result));
    }else{
      if(!available||!permissionOK||!selected)throw new Error('RECORDING_NOT_READY');
      await text('status','正在准备录制 · '+describe(selected));
      if(closed||quitting)return;
      await recorder.start({confirmed:true,target:selected,showCursor});
    }
  }));
  panel.control('video').on('click',()=>run(async()=>{
    const r=recorder.result();if(!r)throw new Error('NO_RESULT');await openLocalRecordingPath(r.output);
  }));
  panel.control('folder').on('click',()=>run(async()=>{
    if(!recorder.result())throw new Error('NO_RESULT');await openLocalRecordingPath(recorder.outputRoot());
  }));
  panel.on('close',()=>{closed=true;if(timer!==null)clearInterval(timer);});
  if(shell.guardQuit===true)automation.app.onAction(async e=>{
    if(e.id!=='app.quit-requested'||quitting)return;
    quitting=true;
    try{if(operation)await operation;await recorder.shutdown();}
    catch(err){console.log('SCREEN_RECORDER_QUIT_FINALIZE_FAILED='+message(err));}
    finally{if(timer!==null)clearInterval(timer);await automation.app.quit();}
  },{guardQuit:true});
  try{await refreshPermissions();if(available)pickDisplay();}catch(e){notice=message(e);}
  await render();
  await panel.show();
  timer=setInterval(async()=>{
    if(closed||ticking||operation||recorder.status().phase!=='recording')return;
    ticking=true;try{await text('clock',formatTime(recorder.status().elapsedMs));}catch(e){console.log(message(e));}finally{ticking=false;}
  },500);
  const api=automation.app.automation;
  if(api?.available){
    try{await api.register({libraryPath:Execution.scriptDir,operations:[
      {name:'screenRecorder.status',version:1,scopes:['metadata.read'],inputSchema:{type:'object',additionalProperties:false},outputSchema:{type:'object',properties:{phase:{type:'string'},busy:{type:'boolean'},blocked:{type:'boolean'},elapsedMs:{type:'number'}},required:['phase','busy','blocked','elapsedMs'],additionalProperties:false},handler:()=>{const s=recorder.status();return{phase:s.phase,busy:s.busy,blocked:s.blocked,elapsedMs:s.elapsedMs};}},
      {name:'screenRecorder.result',version:1,scopes:['content.read'],inputSchema:{type:'object',additionalProperties:false},outputSchema:{type:'object',properties:{available:{type:'boolean'},output:{type:'string'},sizeBytes:{type:'number'},durationMs:{type:'number'},playbackVerified:{type:'boolean'}},required:['available','output','sizeBytes','durationMs','playbackVerified'],additionalProperties:false},handler:()=>{const r=recorder.result();return{available:!!r,output:r?.output||'',sizeBytes:r?.sizeBytes||0,durationMs:r?.durationMs||0,playbackVerified:false};}}
    ]});}catch(e){console.log('SCREEN_RECORDER_AUTOMATION_UNAVAILABLE='+message(e));}
  }
  console.log('SCREEN_RECORDER_NATIVE_UI_READY');
}
