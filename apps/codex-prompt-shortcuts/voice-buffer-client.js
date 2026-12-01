// Native App Automation client for the standalone macOS toolbar only.
(function(root){
'use strict';
const packageId='com.opendesk.voice-input-receiver';
const clientId='prompt-shortcuts-voice-buffer';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const session=s=>typeof s==='string'&&/^[0-9a-f-]{36}$/.test(s);
const validState=s=>s&&session(s.sessionId)&&integer(s.revision)&&integer(s.count)&&s.count<=4096&&
  typeof s.enabled==='boolean'&&(s.warning===null||['SCOPE_MISMATCH','BUFFER_FULL'].includes(s.warning))&&
  (s.enabled||s.count===0);
function selectReceiver(instances,libraryPath){
  if(!Array.isArray(instances))throw Error('INVALID_DISCOVERY');
  const matches=instances.filter(i=>i?.packageId===packageId&&i.libraryPath===libraryPath&&
    typeof i.ref==='string'&&/^[0-9a-f]{32}$/.test(i.ref)&&i.generation===i.ref&&
    typeof i.packagePath==='string'&&i.packagePath.startsWith('/')&&
    ['voiceBuffer.status','voiceBuffer.copy'].every((name,index)=>i.operations?.some(o=>
      o.name===name&&o.version===1&&Array.isArray(o.scopes)&&o.scopes.length===1&&
      o.scopes[0]===['metadata.read','content.read'][index])));
  if(matches.length!==1)throw Error('RECEIVER_UNAVAILABLE');
  return {ref:matches[0].ref,packagePath:matches[0].packagePath};
}
function buttonPatch(state){
  const count=state?.enabled?state.count:0;
  return {label:state?.enabled?'语音缓存 '+count+' 段'+(count?' · 点击复制全部':'')+
    (state.warning?' · 缓存受限，请在接收器处理':''):'语音缓存 · 接收器未连接或未授权',
    disabled:!count,badge:state?.enabled?String(count):null,active:false};
}
function create({discover,call,canConnect,cancel=()=>{}}){
  let target=null,state=null,inFlight=null,copying=false,stopped=false;
  const invalidate=()=>{target=null;state=null;};
  function refresh(){
    if(stopped||copying)return Promise.resolve(state);
    if(inFlight)return inFlight;
    inFlight=(async()=>{
      try{
        if(!canConnect())throw Error('NOT_AUTHORIZED');
        if(!target)target=await discover();
        if(stopped)throw Error('STOPPED');
        const next=await call(target,'voiceBuffer.status',{});
        if(stopped||!validState(next))throw Error('INVALID_STATUS');
        if(state&&state.sessionId===next.sessionId&&
          (next.revision<state.revision||(next.revision===state.revision&&
            (next.count!==state.count||next.warning!==state.warning))))throw Error('STALE_STATUS');
        if(state&&state.sessionId!==next.sessionId)throw Error('SESSION_CHANGED');
        state=Object.freeze({...next});return state;
      }catch(_){invalidate();return null;}
    })().finally(()=>{inFlight=null;});
    return inFlight;
  }
  async function copy(expected=state,canDispatch=()=>true){
    if(stopped||copying||!expected?.enabled||!expected.count)return {ok:false,code:'BUFFER_UNAVAILABLE'};
    copying=true;
    try{
      if(inFlight)await inFlight;
      if(stopped||!target||!state||!canConnect()||expected.sessionId!==state.sessionId||
          expected.revision!==state.revision||expected.count!==state.count||!state.enabled)
        throw Error('STALE_BUFFER');
      if(!canDispatch())return {ok:false,code:'STALE_PROJECTION'};
      const result=await call(target,'voiceBuffer.copy',{sessionId:expected.sessionId,revision:expected.revision});
      if(stopped||!result||result.sessionId!==expected.sessionId||result.revision!==expected.revision||
        result.count!==expected.count)throw Error('COPY_UNCONFIRMED');
      return {ok:true,count:result.count};
    }catch(_){invalidate();return {ok:false,code:'COPY_UNCONFIRMED'};}
    finally{copying=false;}
  }
  return {refresh,copy,current:()=>state,stop(){stopped=true;invalidate();cancel();}};
}
function fromRuntime({home,credentialFile,executable,command,file}){
  if(typeof home!=='string'||!home.startsWith('/')||typeof executable!=='string'||!executable.startsWith('/'))
    throw Error('RUNTIME_UNAVAILABLE');
  const libraryPath=home+'/Library/Application Support/'+packageId;
  const canConnect=()=>file.exists(credentialFile)&&command.getCapabilities().enabled&&command.getCapabilities().supported;
  let controller=null;
  async function cli(args,input){
    const active=new AbortController();controller=active;
    try{
      const result=await command.run(executable,['app','automation',...args,'--json'],
        {timeout:2000,maxOutputBytes:262144,emitOutput:false,hideWindow:true,signal:active.signal,
          ...(input===undefined?{}:{input:JSON.stringify(input)})});
      if(result.exitCode!==0)throw Error('CALL_FAILED');
      const envelope=JSON.parse(result.stdout);
      if(envelope.ok!==true)throw Error('CALL_FAILED');
      return envelope.result;
    }finally{if(controller===active)controller=null;}
  }
  return create({canConnect,cancel:()=>controller?.abort(),discover:async()=>selectReceiver(await cli(['list']),libraryPath),
    call:(target,op,input)=>cli(['call',target.ref,op,'--package',target.packagePath,
      '--credential-file',credentialFile,'--input','-'],input)});
}
// Only a native-confirmed projection is actionable. A stale or failed update
// never authorizes a click, and a replacement/close invalidates old callbacks.
function createProjection({id,read,update,valid}){
  let snapshot=null,key=null,pending=null,closed=false;
  function project(){
    if(closed||!valid())return Promise.resolve();
    if(pending)return pending;
    const state=read(),patch=buttonPatch(state),next=JSON.stringify(patch);
    if(next===key){snapshot=state;return Promise.resolve();}
    snapshot=null;
    pending=Promise.resolve().then(()=>update(patch)).then(receipt=>{
      if(closed||!valid())return;
      if(receipt?.id===id&&receipt.label===patch.label&&receipt.disabled===patch.disabled&&
        receipt.active===patch.active&&receipt.badge===(patch.badge??'')){
        key=next;snapshot=state;
      }else{key=null;snapshot=null;}
    }).catch(()=>{key=null;snapshot=null;}).finally(()=>{pending=null;});
    return pending;
  }
  return {update:project,current:()=>!closed&&valid()&&!pending?snapshot:null,
    close(){closed=true;snapshot=null;key=null;}};
}
const api={create,selectReceiver,buttonPatch,fromRuntime,createProjection,clientId};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.OpenDeskVoiceBufferClient=api;
})(globalThis);
