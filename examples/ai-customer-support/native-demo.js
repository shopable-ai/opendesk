// Repository root: ./examples/ai-customer-support/scripts/run-desktop.sh
// This is the native adapter demo; preview/index.html is its only React UI.
(0,eval)(File.read(File.join(Execution.scriptDir,'desktop/native-adapter.js')));
(0,eval)(File.read(File.join(Execution.scriptDir,'desktop/query-api-adapter.js')));
(0,eval)(File.read(File.join(Execution.scriptDir,'desktop/business-files.js')));
(0,eval)(File.read(File.join(Execution.scriptDir,'desktop/business-validator.generated.js')));
(0,eval)(File.read(File.join(Execution.scriptDir,'desktop/controlled-reply.js')));
(0,eval)(File.read(File.join(Execution.scriptDir,'desktop/fixture-automation.js')));
const businessFiles=OpenDeskSupportBusinessFiles.createTransport(File);
const config=await File.readJSON(System.getEnv('OPENDESK_SUPPORT_LAUNCH'));
const evidence=config.evidence;
File.ensureDir(evidence);
const target={pid:config.pid,exePath:config.exePath};
if(!Number.isInteger(target.pid)||target.pid<=0||target.exePath!==File.join(File.cwd(),'.runtime/apps/OpenDeskSupportChat.app/Contents/MacOS/support-chat'))throw Error('Only the explicitly launched test chat is allowed');
const adapter=OpenDeskSupportNative.create(target);
const queryConfig=OpenDeskSupportQueryAPI.config(config.queryApi);
const panel=await ui.createTrustedWindow({id:'supportReactR23',kind:'floating',title:'OpenDesk · AI 客服助手 R2.3',
  position:{mode:'absolute',bounds:{x:740,y:100,width:380,height:720}},
  content:{file:'preview/index.html',basePath:Execution.scriptDir,sha256:config.previewSha256}});
let bound=null,closed=false,revoked=false,paused=false,follow=true,ready=false,visible=false;
let authorizationGeneration=0,queryBridgeId=null,queryBridgeEpoch=0,observationGap=false;
let queue=Promise.resolve(),timer=null,dirty=false,latestRender=null;
let queueDepth=0,observationPending=null;
let lastError='',lastBounds='',lastPublished=0;
const requestIds=new Set();
let draftWriteLocked=false,sealDraftInFlight=null,controlledDraftId=0;
const controlledSendAvailable=config.verifyControlled===true&&!config.queryApi;
const controlledEnabled=()=>controlledSendAvailable&&!draftWriteLocked;
const contextOf=c=>JSON.stringify(c.messages);
const pendingTurn=c=>c.messages.at(-1)?.who==='customer';
const aiRequestIds=new Set();
const aiInflight=new Map();
const aiTurns=new Map();
const log=(type,data)=>{
  const record={at:new Date().toISOString(),type,...data};
  File.append(File.join(evidence,'events.jsonl'),JSON.stringify(record)+'\n');
  console.log('SUPPORT_R23 '+JSON.stringify(record));
};
function sameWindow(w){return !!bound&&w.pid===bound.pid&&w.handle===bound.handle&&w.exePath===bound.exePath;}
async function publish(observation){
  if(!observation||!ready||closed)return;
  const envelope={...observation,queryAvailable:queryConfig!==null,controlledSendAvailable,draftWriteLocked,observationPaused:paused&&!revoked,
    sendResultUnknown:automation.status().mode==='locked',controlSeq:automation.controlSeq()};
  await panel.postMessage(envelope);lastPublished=observation.revision;
  log('observation',{observation:envelope});
}
async function invalidate(reason,hide){
  automation.pause();
  const current=adapter.current;
  if(current?.observing||current?.reason!==reason)await publish(adapter.invalidate(reason));
  if(hide&&visible){await panel.hide();visible=false;log('hidden',{reason,state:await panel.getState()});}
}
async function exactSnapshot(w){
  const snapshot=await Accessibility.snapshot({within:w,maxDepth:20,maxNodes:500,
    properties:['role','name','identifier','value','enabled','actions','bounds']});
  if(snapshot.root?.identifier!=='opendesk-support-test-chat')throw Error('Unexpected test application window root');
  return snapshot;
}
async function freshTarget(){
  const w=await window.getAppWindow(target);
  if(!w)return null;
  if(bound&&!sameWindow(w))throw Error('Original test window was replaced; explicit relaunch required');
  if(w.title!=='OpenDesk R2.3 Test Chat')throw Error('Unexpected target title');
  const readback=await window.current(w);
  if(readback.handle!==w.handle||readback.pid!==target.pid||readback.exePath!==target.exePath)throw Error('Independent window identity readback failed');
  if(!bound){bound=w;log('bound',{target,window:w,independent:readback});}
  return readback;
}
async function observe(reason){
  if(closed)return;
  const authorization=authorizationGeneration;
  if(revoked||paused){
    // Keep checking only the already-bound window's lifecycle, without reading
    // its chat tree or restoring observation/write authority after revocation.
    if(bound){
      let live=null;
      try{live=await window.current(bound);}catch(error){log('lifecycle-unavailable',{error:String(error)});}
      if(!live||!live.isForeground){
        if(visible){await panel.hide();visible=false;log('hidden',{reason:'bound-window-unavailable',state:await panel.getState()});}
      }else if(paused&&!revoked&&ready&&!visible){await panel.show();visible=true;}
    }
    return;
  }
  const w=await freshTarget();
  if(closed||revoked||paused||authorization!==authorizationGeneration)return;
  if(!w){await invalidate('测试聊天不在前台或已最小化',true);return;}
  if(!w.isForeground){await invalidate('测试聊天失去焦点',true);return;}
  const snapshot=await exactSnapshot(w);
  if(closed||revoked||paused||authorization!==authorizationGeneration)return;
  // Recheck foreground and the same window after the tree traversal.
  const after=await window.getAppWindow(target);
  if(closed||revoked||paused||authorization!==authorizationGeneration)return;
  if(revoked){await publish(adapter.current);return;}
  if(paused){await invalidate('已暂停观察',false);return;}
  if(!after||!sameWindow(after)||!after.isForeground){await invalidate('观察期间身份或前台已变化',true);return;}
  if(observationGap){adapter.invalidate('重新建立观察基线');observationGap=false;}
  const result=adapter.accept(after,snapshot);
  if(result.changed){await File.writeJSON(File.join(evidence,'ax-latest.json'),snapshot);log('extracted',{reason,events:result.events,source:snapshot.requestId});}
  if(closed||revoked||paused||authorization!==authorizationGeneration)return;
  if(ready&&(result.changed||lastPublished!==result.observation.revision))await publish(result.observation);
  automation.ingest(result.observation.conversation,result.observation.binding);
  await automation.report();
  if(!ready)return;
  if(follow){
    const anchor={x:after.x,y:after.y,width:after.width,height:after.height};
    const key=JSON.stringify(anchor);
    if(lastBounds!==key){
      await panel.setSize(380,Math.max(520,Math.min(760,after.height)));
      await panel.setRelativeTo(anchor,{preferredSides:['right','left'],align:'start',gap:8});
      if(ready&&!visible){await panel.show();visible=true;log('shown',{state:await panel.getState()});}
      const actual=await panel.getState();
      const independent=await window.current({id:'darwin:'+actual.hostPid+':native:'+actual.nativeWindowId,
        pid:actual.hostPid,handle:actual.nativeWindowId,title:'OpenDesk · AI 客服助手 R2.3',
        x:actual.bounds.x,y:actual.bounds.y,width:actual.bounds.width,height:actual.bounds.height});
      log('follow-readback',{reason,anchor,assistant:actual,independent});
      if(independent.width!==380||Math.abs(independent.x-actual.bounds.x)>1||Math.abs(independent.y-actual.bounds.y)>1)throw Error('Assistant native bounds disagree');
      lastBounds=key;
    }
  }
  if(ready&&!visible){await panel.show();visible=true;log('shown',{state:await panel.getState()});}
  lastError='';
}
async function postCopyResult(request,status){
  if(!closed)await panel.postMessage({type:'support.copyResult',requestId:request.requestId,binding:request.binding,status});
}
async function scopedFixtureAction({w,snapshot,actual,op,actionId,text,check,beforeCommit,allowReadBack}){
  const {draftReceiver,draftState,fixtureDraftState}=OpenDeskSupportNative;
  const expected=fixtureDraftState(snapshot);
  const belongs=proof=>proof?.active===true&&proof.pid===w.pid&&proof.windowId===w.handle&&
    proof.customerId===actual.customerId&&proof.epoch===expected?.epoch&&proof.epoch===adapter.draftEpoch;
  if(!belongs(expected))return 'refused';
  const ref=await Accessibility.find({role:'textField',identifier:draftReceiver},{within:w,maxDepth:20,maxNodes:500});
  if(!ref)return 'refused';
  try{
    check();
    const {properties}=await Accessibility.read(ref,{properties:['role','identifier','value','actions','enabled']});
    check();
    if(properties.role!=='textField'||properties.identifier!==draftReceiver||properties.enabled===false||
      !properties.actions?.includes('setValue')||!belongs(draftState(properties.value)))return 'refused';
    const value=JSON.stringify({op,actionId,pid:w.pid,windowId:w.handle,epoch:expected.epoch,
      customerId:actual.customerId,messages:actual.messages,text});
    beforeCommit();
    const action=await Accessibility.perform(ref,{action:'setValue',value});
    if(!['acknowledged','not_needed'].includes(action.actionState)||!allowReadBack())return 'unknown';
    const read=await Accessibility.read(ref,{properties:['value']});
    if(!allowReadBack())return 'unknown';
    const ack=draftState(read.properties.value)?.actionReceipt;
    return ack?.actionId===actionId&&ack.operation===op&&['applied','refused','failed'].includes(ack.status)?ack.status:'unknown';
  }finally{try{await Accessibility.release(ref);}catch{/* Never replay an already submitted action. */}}
}
async function copyCurrentReply(request,authorization,deadline){
  const authorized=()=>!closed&&!revoked&&!paused&&!observationGap&&Date.now()<=deadline&&
    authorization===authorizationGeneration&&adapter.matches(request.binding);
  const foreground=w=>w?.isForeground&&sameWindow(w)&&w.handle===request.binding.windowId;
  if(!authorized())return postCopyResult(request,'refused');
  const expected=contextOf(adapter.current.conversation);
  const continuousEpoch=adapter.draftEpoch;
  const matches=snapshot=>{
    if(snapshot?.complete!==true||snapshot.truncated!==false||continuousEpoch===undefined||
      OpenDeskSupportNative.fixtureDraftState(snapshot)?.epoch!==continuousEpoch||adapter.draftEpoch!==continuousEpoch)return false;
    const actual=OpenDeskSupportNative.parse(snapshot);
    return actual.customerId===request.binding.customerId&&pendingTurn(actual)&&
      actual.messages.at(-1)?.id===request.binding.messageId&&contextOf(actual)===expected;
  };
  let submitted=false,status;
  try{
    const first=await freshTarget();
    if(!authorized()||!foreground(first))return postCopyResult(request,'refused');
    const initial=await exactSnapshot(first);
    if(!authorized()||!matches(initial))return postCopyResult(request,'refused');
    const now=await window.getAppWindow(target);
    if(!authorized()||!foreground(now))return postCopyResult(request,'refused');
    const final=await exactSnapshot(now);
    if(!authorized()||!matches(final))return postCopyResult(request,'refused');
    const verified=await window.getAppWindow(target);
    if(!authorized()||!foreground(verified)||adapter.draftEpoch!==continuousEpoch)return postCopyResult(request,'refused');
    status=await scopedFixtureAction({w:verified,snapshot:final,actual:OpenDeskSupportNative.parse(final),op:'copy',
      actionId:request.requestId,text:request.text,check:()=>{if(!authorized())throw Error('Copy authority invalidated');},
      beforeCommit:()=>{submitted=true;},allowReadBack:authorized});
  }catch(error){status=submitted&&error.actionState!=='not_started'?'unknown':'refused';}
  return postCopyResult(request,status==='applied'?'copied':status);
}
async function receipt(request,status,reason,draft){
  const payload={type:'support.receipt',requestId:request.requestId,binding:request.binding,status,reason,...(draft===undefined?{}:{draft})};
  if(!closed)await panel.postMessage(payload);
  log('draft-receipt',{receipt:payload});
}
async function stopDraftWrites(){
  draftWriteLocked=true;
  if(!closed&&!revoked){
    paused=true;observationGap=true;authorizationGeneration++;
    try{await invalidate('草稿结果待确认，已停止填入；不自动重试',false);}
    catch{log('draft-invalidation-failure',{});}
  }
}
async function writeFixtureDraft(w,snapshot,actual,fillId,text,check){
  const {draftReceiver,draftState,fixtureDraftState}=OpenDeskSupportNative;
  const epoch=fixtureDraftState(snapshot)?.epoch;
  if(draftWriteLocked||epoch===undefined||epoch!==adapter.draftEpoch||
    actual.draft!==''||!pendingTurn(actual))throw Error('Current window cannot prove conditional draft write');
  const ref=await Accessibility.find({role:'textField',identifier:draftReceiver},{within:w,maxDepth:20,maxNodes:500});
  if(!ref)throw Error('Unique conditional draft receiver unavailable');
  let attempted=false,terminal=false,seal=null;
  try{
    check();
    const {properties}=await Accessibility.read(ref,{properties:['role','identifier','value','actions','enabled']});
    check();
    if(properties.role!=='textField'||properties.identifier!==draftReceiver||properties.enabled===false||
      !properties.actions?.includes('setValue')||draftState(properties.value)?.epoch!==epoch)
      throw Error('Conditional draft receiver changed or unavailable');
    const front=await window.getAppWindow(target);
    check();
    if(!front?.isForeground||!sameWindow(front))throw Error('Final foreground precondition changed');
    const finalSnapshot=await exactSnapshot(front);
    check();
    const final=OpenDeskSupportNative.parse(finalSnapshot);
    const context=contextOf(actual);
    if(final.customerId!==actual.customerId||contextOf(final)!==context||final.draft!==''||
      fixtureDraftState(finalSnapshot)?.epoch!==epoch)throw Error('Final draft precondition changed');
    const send=command=>Accessibility.perform(ref,{action:'setValue',value:JSON.stringify(command)});
    const sealOnce=()=>{
      // This control carries only the action ID, uses the already scoped ref,
      // and never restores read or Compose write authority.
      if(!seal)seal=Promise.resolve().then(()=>send({op:'seal',fillId})).catch(()=>{});
      return seal;
    };
    sealDraftInFlight=sealOnce;
    attempted=true;
    const action=await send({op:'apply',fillId,pid:w.pid,windowId:w.handle,epoch,
      customerId:actual.customerId,messages:actual.messages,text});
    check();
    log('draft-action',{fillId,actionState:action.actionState});
    if(action.actionState!=='acknowledged')throw Error('Conditional draft action state unknown');

    const after=await freshTarget();
    check();
    if(!after?.isForeground||!sameWindow(after))throw Error('Target lost after draft action');
    const readbackSnapshot=await exactSnapshot(after);
    check();
    const verifiedFront=await window.getAppWindow(target);
    check();
    if(!verifiedFront?.isForeground||!sameWindow(verifiedFront))throw Error('Target lost during draft readback');
    const state=fixtureDraftState(readbackSnapshot), outcome=state?.receipt;
    if(outcome?.fillId!==fillId||!['applied','refused','sealed'].includes(outcome.status))
      throw Error('Matching fixture draft terminal missing');
    terminal=true;
    if(outcome.status!=='applied')return {status:'refused'};
    const readback=OpenDeskSupportNative.parse(readbackSnapshot);
    if(state.epoch!==epoch||readback.customerId!==actual.customerId||
      contextOf(readback)!==context||readback.draft!==text)throw Error('Independent draft readback mismatch');
    return {status:'verified',after:verifiedFront,readbackSnapshot,draft:readback.draft};
  }catch(error){
    if(!attempted)throw error;
    draftWriteLocked=true;
    if(!terminal)void sealDraftInFlight?.();
    return {status:'unknown'};
  }finally{
    const pendingSeal=seal;
    sealDraftInFlight=null;
    if(pendingSeal)await pendingSeal;
    try{await Accessibility.release(ref);}catch{/* Never replay a write after cleanup failure. */}
  }
}
async function fill(request,authorization=authorizationGeneration){
  let applied=false;
  const check=()=>{
    if(closed||revoked||paused||observationGap||authorization!==authorizationGeneration||!adapter.matches(request.binding))
      throw Error('Draft authority invalidated');
  };
  try{
    check();
    if(draftWriteLocked)throw Error('Previous draft result must be confirmed in the original chat');
    if(requestIds.has(request.requestId))throw Error('Duplicate request; no repeated action');
    const text=adapter.validateFill(request);
    if(!pendingTurn(adapter.current.conversation))throw Error('Customer turn already answered');
    if(requestIds.size>=500)throw Error('Request budget exhausted; relaunch explicitly');
    requestIds.add(request.requestId);
    const w=await freshTarget();
    check();
    if(!w?.isForeground||!sameWindow(w))throw Error('Test chat must remain the verified foreground window');
    const snapshot=await exactSnapshot(w);
    check();
    const actual=OpenDeskSupportNative.parse(snapshot);
    if(actual.customerId!==request.binding.customerId||contextOf(actual)!==contextOf(adapter.current.conversation))
      throw Error('Conversation or message changed before input');
    const result=await writeFixtureDraft(w,snapshot,actual,'direct-'+request.requestId,text,check);
    if(result.status==='unknown'){
      await stopDraftWrites();
      return receipt(request,'unknown','草稿结果待确认，请在原聊天核对');
    }
    if(result.status==='refused'){
      return receipt(request,'refused','聊天窗口、待答消息或草稿已变化，未填入');
    }
    applied=true;
    check();
    await File.writeJSON(File.join(evidence,'draft-readback-'+request.requestId+'.json'),result.readbackSnapshot);
    check();
    const accepted=adapter.accept(result.after,result.readbackSnapshot);
    await publish(accepted.observation);
    check();
    return receipt(request,'verified','原生 Accessibility 新快照回读一致 · 未发送',result.draft);
  }catch(error){
    if(applied)await stopDraftWrites();
    await receipt(request,applied?'unknown':'refused',applied?'草稿结果待确认，请在原聊天核对':String(error));
  }
}
// AI requests read the verified native conversation. HTTP waits outside the AX owner
// queue, so observation, permission revocation and manual draft controls keep working.
async function askAI(request){
  if(!request||request.type!=='support.aiQuery'||
    typeof request.automatic!=='boolean'||
    typeof request.requestId!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(request.requestId)||
    aiRequestIds.has(request.requestId)||aiRequestIds.size>=200)return;
  const ctx={requestId:request.requestId,binding:{...request.binding}};
  // Busy is terminal too. Never admit an ID we cannot retain for this launch.
  aiRequestIds.add(ctx.requestId);
  const automatic=request.automatic;
  const turnKey=JSON.stringify([ctx.binding.pid,ctx.binding.windowId,ctx.binding.customerId,ctx.binding.messageId]);
  const authorization=authorizationGeneration,bridgeEpoch=queryBridgeEpoch;
  const ticket={requestId:ctx.requestId,generation:ctx.binding.generation,authorization,bridgeEpoch,cancelled:false,recheck:false,dispatched:false};
  const authorized=()=>!ticket.cancelled&&!closed&&!revoked&&!paused&&!observationGap&&
    authorization===authorizationGeneration&&bridgeEpoch===queryBridgeEpoch&&adapter.matches(ctx.binding);
  const foreground=w=>authorized()&&w?.isForeground&&sameWindow(w)&&
    w.pid===ctx.binding.pid&&w.handle===ctx.binding.windowId;
  let terminalStarted=false,deliveryError=null,recoveringUndispatched=false;
  const publishResult=async result=>{
    if(terminalStarted||!authorized())return;
    terminalStarted=true;
    await panel.postMessage(result);
    if(aiTurns.get(turnKey)===ticket&&authorized()&&!deliveryError&&
      !['CONTEXT_LIMIT','QUERY_RECOVERY_EXHAUSTED'].includes(result.errorCode))ticket.recheck=true;
    log('ai-result',{requestId:ctx.requestId,status:result.status,
      code:result.errorCode,projectId:result.projectId,
      retrievalStatus:result.retrievalStatus,candidates:result.candidates.length});
  };
  const fail=code=>{
    const recoveryExhausted=recoveringUndispatched&&!ticket.dispatched&&code!=='CONTEXT_LIMIT';
    return publishResult(OpenDeskSupportQueryAPI.failed(queryConfig,ctx,
      deliveryError??(recoveryExhausted?'QUERY_RECOVERY_EXHAUSTED':code)));
  };
  const logHostFailure=()=>{
    try{log('ai-failure',{requestId:ctx.requestId,code:'QUERY_HOST_UNAVAILABLE'});}
    catch{/* Logging must not prevent a terminal message. */}
  };
  const failIfForeground=async code=>{
    if(terminalStarted||!authorized())return;
    let w;
    try{w=await window.getAppWindow(target);}
    catch{logHostFailure();return;}
    if(foreground(w))await fail(code);
  };
  const hostUnavailable=async()=>{
    logHostFailure();
    try{await failIfForeground('QUERY_HOST_UNAVAILABLE');}
    catch{/* A failed bridge delivery leaves the UI timeout in charge. */}
  };
  const onQueue=work=>enqueue(async()=>{
    // Keep request-local failures out of the observation queue's invalidation path.
    try{await work();}
    catch{if(!snapshotFailed)await hostUnavailable();}
  });
  const sameConversation=(observed,context)=>observed.customerId===ctx.binding.customerId&&
    (observed.messages.filter(m=>m.who==='customer').at(-1)?.id||'none')===ctx.binding.messageId&&
    contextOf(observed)===context;
  const matchesActiveEpoch=(snapshot,observed,w)=>{
    const state=OpenDeskSupportNative.fixtureDraftState(snapshot);
    return state?.active===true&&state.epoch===expectedEpoch&&state.pid===w.pid&&state.windowId===w.handle&&
      state.customerId===observed.customerId&&adapter.draftEpoch===expectedEpoch;
  };
  const witnessed=(snapshot,observed,w)=>automatic?adapter.matchesAutomatic(ctx.binding,snapshot,observed,w):
    matchesActiveEpoch(snapshot,observed,w);
  let snapshotFailed=false,expectedEpoch=null;
  const readConversation=async w=>{
    try{
      const snapshot=await exactSnapshot(w);
      if(!authorized())return null;
      return {snapshot,observed:OpenDeskSupportNative.parse(snapshot)};
    }catch{
      snapshotFailed=true;
      return null;
    }
  };
  const quarantine=async()=>{
    if(!authorized())return;
    observationGap=true;
    const recoveryGeneration=++authorizationGeneration;
    try{await invalidate('聊天快照无法确认，重新建立观察基线',false);}
    catch{logHostFailure();}
    void enqueue(async()=>{
      if(!closed&&!revoked&&!paused&&authorizationGeneration===recoveryGeneration&&observationGap)
        await observe('query-snapshot-recovery');
    }).catch(logHostFailure);
  };
  const recoverSnapshotFailure=async()=>{
    logHostFailure();
    if(!authorized())return;
    try{
      await enqueue(async()=>{
        if(!authorized())return;
        let proved=false;
        try{
          const w=await freshTarget();
          if(foreground(w)){
            const snapshot=await exactSnapshot(w);
            if(!authorized())return;
            const observed=OpenDeskSupportNative.parse(snapshot);
            proved=sameConversation(observed,ctx.context)&&foreground(await window.getAppWindow(target))&&
              matchesActiveEpoch(snapshot,observed,w)&&witnessed(snapshot,observed,w);
          }
        }catch{/* An unreadable recovery snapshot establishes no authority. */}
        if(proved){
          try{await fail('QUERY_HOST_UNAVAILABLE');}
          catch{logHostFailure();}
        }else await quarantine();
      });
    }catch{await quarantine();}
  };
  try{
    if(!authorized())return;
    ctx.context=contextOf(adapter.current.conversation);
    expectedEpoch=adapter.draftEpoch;
    if(!queryConfig){await failIfForeground('QUERY_NOT_DISPATCHED');return;}
    if(automatic&&!adapter.current.queryEligible){await failIfForeground('QUERY_INELIGIBLE');return;}
    const prior=aiTurns.get(turnKey);
    const recheckAllowed=prior?.recheck&&prior.requestId===request.previousRequestId&&prior.context===ctx.context&&
      prior.generation===ctx.binding.generation&&prior.authorization===authorization&&prior.bridgeEpoch===bridgeEpoch;
    if(automatic?prior:!recheckAllowed){
      await failIfForeground(automatic?'QUERY_ALREADY_ATTEMPTED':'QUERY_RECHECK_UNAVAILABLE');return;
    }
    if(!automatic&&!adapter.current.queryEligible){await failIfForeground('QUERY_RECHECK_UNAVAILABLE');return;}
    recoveringUndispatched=!automatic&&!prior.dispatched;
    // Claim before yielding. A second bridge click with a new request ID
    // cannot reuse the same terminal, and a retired in-flight turn stays held.
    ticket.context=ctx.context;
    aiTurns.set(turnKey,ticket);
    if(aiInflight.size>=3){await failIfForeground('QUERY_BUSY');return;}
    aiInflight.set(ctx.requestId,ticket);
    await onQueue(async()=>{
      if(!authorized())return;
      const w=await freshTarget();
      if(!foreground(w))return;
      const read=await readConversation(w);
      if(!read||!authorized())return;
      const {snapshot,observed}=read;
      if(!sameConversation(observed,ctx.context)||!foreground(await window.getAppWindow(target)))return;
      if(!pendingTurn(observed)||!witnessed(snapshot,observed,w)){await fail('QUERY_NOT_DISPATCHED');return;}
      // Merge only the bounded, unanswered customer turn; IDs stay native IDs.
      const lastAgent=observed.messages.map(m=>m.who).lastIndexOf('agent');
      const turn=observed.messages.slice(lastAgent+1);
      if(turn.length>8||turn.reduce((n,m)=>n+m.text.length,0)>3800){
        await fail('CONTEXT_LIMIT');return;
      }
      ctx.question=turn.map(m=>m.text).join('\n');
    });
    if(!ctx.question||!authorized())return;
    // The owner queue and AX traversal can both yield. Recheck the exact
    // foreground window after the last traversal, immediately before dispatch.
    const front=await window.getAppWindow(target);
    if(!foreground(front))return;
    const read=await readConversation(front);
    if(!read||!authorized())return;
    const {snapshot,observed:dispatch}=read;
    if(!sameConversation(dispatch,ctx.context))return;
    if(!foreground(await window.getAppWindow(target)))return;
    if(!witnessed(snapshot,dispatch,front)){await fail('QUERY_NOT_DISPATCHED');return;}
    const payload=OpenDeskSupportQueryAPI.request(queryConfig,ctx);
    log('ai-request',{requestId:ctx.requestId,binding:ctx.binding,projectId:queryConfig.projectId,answerStrategy:payload.answer_strategy});
    let response;
    ticket.dispatched=true;
    deliveryError='QUERY_OUTCOME_UNKNOWN';
    try{
      response=await http.post(queryConfig.url,payload,{timeout:30000,
        responseType:'json',headers:{'Content-Type':'application/json'}});
      const status=response?.status;
      const envelope=response?.data,dto=envelope?.data;
      const projectId=queryConfig.projectId;
      // A gateway status alone cannot establish whether Query received the POST.
      if(status===408||status===504)deliveryError='QUERY_TIMEOUT';
      else if(status===200&&envelope?.code===0&&typeof envelope.message==='string'&&
        dto?.request_id===ctx.requestId&&dto.product_slug===projectId&&
        (dto.requested_product_slug===undefined||dto.requested_product_slug===projectId)&&
        (dto.actual_product_slug===undefined||dto.actual_product_slug===projectId))deliveryError=null;
    }catch(error){
      const timedOut=error?.code==='TIMEOUT'||
        (typeof error?.message==='string'&&error.message.startsWith('HTTP request timed out'));
      if(timedOut)deliveryError='QUERY_TIMEOUT';
    }
    const discard=()=>log('ai-stale',{requestId:ctx.requestId});
    if(response){
      const dto=response.data?.data;
      const count=dto?.model_call_counts?.total_provider_requests;
      log('ai-response',{requestId:ctx.requestId,httpStatus:Number.isInteger(response.status)?response.status:null,
        projectId:dto?.product_slug===queryConfig.projectId?queryConfig.projectId:null,
        strategy:['rag_raw','rag_rewrite','context_http','context_codex_cli'].includes(dto?.selected_answer_strategy)?dto.selected_answer_strategy:null,
        provider:['openai-compatible','http','openai','openai_compatible','codex_cli'].includes(dto?.model_provider)?dto.model_provider:null,
        modelCallCounts:{total_provider_requests:Number.isSafeInteger(count)&&count>=0?count:null},
        rewriteStatus:['completed','failed_closed','not_required'].includes(dto?.rewrite_status)?dto.rewrite_status:null});
    }
    if(!authorized())return discard();
    const result=deliveryError?OpenDeskSupportQueryAPI.failed(queryConfig,ctx,deliveryError):
      OpenDeskSupportQueryAPI.convert(queryConfig,ctx,response);
    // No model output is applied to the UI before an independent fresh AX read
    // confirms that the same project/session/message is still in focus.
    await onQueue(async()=>{
      if(!authorized())return discard();
      const w=await freshTarget();
      if(!foreground(w))return discard();
      const read=await readConversation(w);
      if(!read||!authorized())return discard();
      const {snapshot,observed}=read;
      if(!sameConversation(observed,ctx.context)||!witnessed(snapshot,observed,w)||
        !foreground(await window.getAppWindow(target)))return discard();
      if(!witnessed(snapshot,observed,w))return discard();
      await publishResult(result);
    });
  }catch{if(!snapshotFailed)await hostUnavailable();}
  finally{
    try{if(snapshotFailed)await recoverSnapshotFailure();}
    finally{aiInflight.delete(ctx.requestId);}
  }
}
function enqueue(work){
  if(queueDepth>=16){automation?.pause();return Promise.reject(Error('Native operation queue limit; no retry'));}
  queueDepth++;
  queue=queue.then(()=>closed?undefined:work()).catch(async error=>{
  const message=String(error);
  if(lastError!==message){lastError=message;log('failure',{message});}
  await invalidate(message,true);
}).finally(()=>{queueDepth--;});return queue;}
function scheduleObservation(reason){
  dirty=true;
  if(observationPending)return observationPending;
  observationPending=enqueue(async()=>{dirty=false;await observe(reason);}).finally(()=>{observationPending=null;});
  return observationPending;
}
async function controlledState(){
  const authorization=authorizationGeneration;
  const check=()=>{if(!controlledEnabled()||closed||revoked||paused||observationGap||authorization!==authorizationGeneration)throw Error('Fixture authority unavailable');};
  check();const w=await freshTarget();check();
  if(!w||!w.isForeground)throw Error('Fixture not foreground');
  const snapshot=await exactSnapshot(w);check();
  const after=await window.getAppWindow(target);check();
  if(!after||!after.isForeground||!sameWindow(after))throw Error('Fixture target changed');
  const result=adapter.accept(after,snapshot);await publish(result.observation);check();
  return {w,snapshot,conversation:OpenDeskSupportNative.parse(snapshot),binding:result.observation.binding,check};
}
let monotonicNow=Date.now();
const automation=OpenDeskSupportFixtureAutomation.create({target,adapter,
  domain:OpenDeskSupportBusinessDomain,
  clock:{now:()=>{monotonicNow=Math.max(monotonicNow,Date.now());return monotonicNow;},setTimeout,clearTimeout},
  authorized:()=>controlledEnabled()&&!closed&&!paused&&!revoked&&!observationGap&&adapter.current?.observing===true,
  read:()=>enqueue(controlledState),
  publish:message=>closed?undefined:panel.postMessage(message),log,
  action:request=>enqueue(async()=>{
    const {kind,text,scope,before,guard,beginDelivery,requestId}=request;
    const matches=state=>{
      state.check();guard();
      if(String(state.w.handle)!==scope.window||state.conversation.customerId!==scope.customer||
        state.conversation.draft!==before.draft||
        JSON.stringify(state.conversation.messages.map(m=>({id:m.id,role:m.who,text:m.text})))!==
        JSON.stringify(before.messages.map(m=>({id:m.id,role:m.role,text:m.text}))))throw Error('Final controlled context or draft changed');
    };
    const first=await controlledState();matches(first);
    if(kind==='draft'){
      const result=await writeFixtureDraft(first.w,first.snapshot,first.conversation,
        'controlled-'+(++controlledDraftId),text,()=>matches(first));
      if(result.status==='unknown')await stopDraftWrites();
      if(result.status!=='verified')throw Error('Controlled conditional draft was not verified');
      return {status:'draft-verified'};
    }
    if(kind!=='send')throw Error('Unknown controlled action');
      const receiptBefore=OpenDeskSupportNative.nodes(first.snapshot).find(n=>n.identifier==='support.fixture.send-result')?.value||'';
      const action=await scopedFixtureAction({w:first.w,snapshot:first.snapshot,actual:first.conversation,op:'send',
        actionId:'send-'+requestId,text,check:()=>matches(first),beforeCommit:beginDelivery,
        // Stopping auto-send does not revoke independent readback of this already submitted action.
        allowReadBack:()=>{try{first.check();return true;}catch{return false;}}});
      log('controlled-native-action',{kind,scope,action});
      if(action==='refused'||action==='failed')return {status:'failed'};
      if(action!=='applied')return {status:'unknown'};
      const after=await controlledState();after.check();
      if(after.conversation.customerId!==scope.customer)throw Error('Session changed after controlled action');
      const receiptAfter=OpenDeskSupportNative.nodes(after.snapshot).find(n=>n.identifier==='support.fixture.send-result')?.value||'';
      const parsed=/^action=(\d+) session=(t[123]) result=(sent|failed|unknown) reason=/.exec(receiptAfter);
      const old=/^action=(\d+)/.exec(receiptBefore);
      if(!parsed||parsed[2]!==scope.customer||Number(parsed[1])!==(old?Number(old[1]):0)+1||parsed[3]==='unknown')return {status:'unknown'};
      if(parsed[3]==='failed')return {status:'failed'};
      const sent=after.conversation.messages.filter(m=>m.who==='agent'&&m.text===text&&
        !before.messages.some(old=>old.id===m.id));
      return sent.length===1?{status:'sent',messageId:sent[0].id}:{status:'unknown'};
  })});
const off=panel.on('message',event=>{
  let message=event.value;
  if(typeof message==='string'){try{message=JSON.parse(message);}catch{return;}}
  if(!message||typeof message.type!=='string')return;
  if(message.type==='support.wechat.connect')return;
  if(message.type==='support.businessFile'){
    if(!closed)void Promise.resolve(businessFiles.handle(message)).then(result=>panel.postMessage(result)).catch(()=>log('business-file-failure',{code:'FILE_UNAVAILABLE'}));
    return;
  }
  if(message.type==='support.aiCancel'){
    if(typeof message.requestId==='string'){
      // A Query cancellation changes only its ticket. An already-sent HTTP
      // request may finish, but cannot authorize a follow-up read or result.
      const ticket=aiInflight.get(message.requestId);
      if(ticket)ticket.cancelled=true;
    }else if(message.requestId===undefined&&controlledEnabled()&&!closed&&!revoked&&!paused&&
      !observationGap&&adapter.current?.observing===true){
      authorizationGeneration++;
      void sealDraftInFlight?.();
      automation.takeover();
    }
  }else if(message.type==='support.settings'){
    // Invalidate immediately on the owner loop, including while an AX promise
    // is pending. Only resuming the same still-authorized instance is allowed.
    if(message.permission===false){authorizationGeneration++;revoked=true;void sealDraftInFlight?.();automation.revoke();adapter.revoke();}
    if(typeof message.paused==='boolean'){
      if(paused!==message.paused)authorizationGeneration++;
      paused=message.paused;
      if(paused){observationGap=true;void sealDraftInFlight?.();automation.pause();}
    }
    if(typeof message.follow==='boolean')follow=message.follow;
    enqueue(async()=>{if(revoked)await publish(adapter.current);else if(paused)await invalidate('已暂停观察',false);else await observe('explicit-resume');await automation.report();});
  }else if(message.type==='support.ready'){
    if(typeof message.bridgeId!=='string'||!/^[a-f0-9]{32}$/.test(message.bridgeId))return;
    if(ready&&queryBridgeId!==message.bridgeId){
      // An in-flight observation or draft belongs to the previous WebView.
      queryBridgeEpoch++;authorizationGeneration++;observationGap=true;
      void sealDraftInFlight?.();
      automation.revoke();
    }
    queryBridgeId=message.bridgeId;
    ready=true;enqueue(()=>observe('react-ready'));
  }else if(message.type==='support.rendered'){
    latestRender=message;log('react-rendered',{render:message});
    File.writeJSON(File.join(evidence,'react-rendered.json'),message);
  }else if(message.type==='support.copyReply'){
    if(!message.binding||typeof message.requestId!=='string'||message.requestId.length>40||
      !/^copy-[0-9]+-[0-9]+$/.test(message.requestId)||typeof message.text!=='string'||
      !message.text.trim()||message.text.length>12000)return;
    const authorization=authorizationGeneration,deadline=Date.now()+3500;
    let started=false;
    void enqueue(()=>{started=true;return copyCurrentReply(message,authorization,deadline);}).catch(()=>{
      if(!started)return postCopyResult(message,'refused');
    }).catch(()=>log('copy-receipt-failure',{}));
  }else if(message.type==='support.fillDraft'){
    automation.takeover();
    const authorization=authorizationGeneration;
    let started=false;
    void enqueue(()=>{started=true;return fill(message,authorization);}).catch(()=>{
      if(!started)return receipt(message,'refused','草稿队列不可用，未填入');
    }).catch(()=>log('draft-receipt-failure',{requestId:message.requestId}));
  }
  else if(message.type==='support.automation'){
    if(!controlledSendAvailable){log('controlled-command-refused',{code:config.queryApi?'QUERY_DRAFT_ONLY':'CONTROLLED_DISABLED'});return;}
    void automation.handle(message).catch(error=>log('controlled-command-failed',{error:String(error)}));
  }
  else if(message.type==='support.aiQuery')void askAI(message).catch(()=>log('ai-failure',{code:'AI_HOST_FAILURE'}));
  else log('rejected-message',{messageType:message.type});
});
const offClose=panel.on('close',()=>{authorizationGeneration++;void sealDraftInFlight?.();automation.revoke();closed=true;revoked=true;adapter.revoke();});
const subscription=window.watchAppWindow(target,hint=>{
  log('window-hint',{hint});dirty=true;
  if(hint.active===false||hint.reasons.includes('app-deactivated')){
    authorizationGeneration++;
    observationGap=true;
    void sealDraftInFlight?.();
  }
  if(hint.reasons.some(r=>['target-invalidated','window-destroyed','app-terminated-changed'].includes(r))){
    // The hint alone never grants a new window identity.
    authorizationGeneration++;
    observationGap=true;
    void sealDraftInFlight?.();
    return enqueue(()=>invalidate('目标窗口或进程已失效',true));
  }else return scheduleObservation('hint:'+hint.reason);
});
function tick(){timer=setTimeout(async()=>{try{await scheduleObservation(dirty?'hint-fallback':'1000ms-revalidation');await automation.report();}finally{if(!closed)tick();}},1000);}
try{
  // Creating the UI host can move focus away from the launcher's own chat.
  // Resolve and activate the existing exact window; never launch a replacement.
  const initial=await window.get({pid:target.pid,title:'OpenDesk R2.3 Test Chat'});
  if(initial.pid!==target.pid||initial.exePath!==target.exePath)throw Error('Owned test chat process changed during startup');
  await window.activate(initial);
  log('startup',{execution:Execution.id,config,capabilities:Accessibility.getCapabilities(),watch:subscription.capabilities});
  await enqueue(()=>observe('startup'));tick();
  if(config.verify||config.verifyAI||config.verifyControlled){
    const verify=(0,eval)(File.read(File.join(File.cwd(),config.verifyControlled?'tests/custom-ui/ai-customer-support-controlled-native.js':config.verifyAI?'tests/custom-ui/ai-customer-support-r30b-native.js':'tests/custom-ui/ai-customer-support-r23-native.js')));
    await verify({panel,target,evidence,adapter,observe:()=>enqueue(()=>observe('test-revalidate')),
      idle:()=>queue,getRender:()=>latestRender,getBound:()=>bound,getAutomation:()=>automation.status(),log});
    await panel.close();
  }else await panel.waitUntilClosed();
}finally{
  automation.revoke();closed=true;if(timer)clearTimeout(timer);subscription.unsubscribe();off();offClose();
  await queue;await panel.close();
  log('cleanup',{window:await panel.getState()});
}
