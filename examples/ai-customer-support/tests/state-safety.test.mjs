import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

// Bundle only into memory: these tests never regenerate the preview or open a host.
const bundle=await build({entryPoints:[new URL('../src/state.tsx',import.meta.url).pathname],
  bundle:true,write:false,platform:'node',format:'esm',logLevel:'silent'});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const binding={generation:1,pid:321,windowId:456,customerId:'t1',messageId:'customer-1'};
const observation=(revision=1,b=binding,changes={})=>({type:'support.observation',revision,binding:b,
  conversation:{name:'测试客户',messages:[{id:b.messageId,who:'customer',text:'请问能开发票吗？'}],draft:'',...changes},observing:true});
const act=(s,type,extra={})=>app.reducer(s,{type,...extra});
const deliver=(s,message)=>act(s,'NATIVE_MESSAGE',{message});
const initial=()=>deliver(app.createInitialState(true),observation());
const query=s=>act(s,'NATIVE_AI_QUERY',{request:{type:'support.aiQuery',requestId:'ai-1',binding:s.binding}});
const fill=(s,replyKey=app.nativeReplyActionKey(s),text='待核实回复')=>act(s,'NATIVE_FILL',{replyKey,request:{type:'support.fillDraft',requestId:'fill-1',binding:s.binding,
  text,expectedDraft:app.currentThread(s).draft}});
const result={type:'support.aiResult',requestId:'ai-1',binding,projectId:'demo',knowledgeBackend:'query_api',
  modelProvider:'none',retrievalStatus:'unverified',status:'ready',evidencePack:{projectId:'demo',coverage:'unknown',items:[]},
  candidates:[{id:'answer',name:'待审核',symbol:'?',text:'旧 AI 建议',evidenceIds:[]}],requiresHumanReview:true,errorCode:null};
const receipt={type:'support.receipt',requestId:'fill-1',binding,status:'verified',draft:'待核实回复',reason:'readback'};

test('desktop knowledge starts empty and cannot import local data as project knowledge',()=>{
  const local=app.createInitialState(false);
  const entries=local.knowledge.slice(0,1);
  assert.equal(entries.length,1);
  for(const native of [app.createInitialState(true),deliver(initial(),{...observation(2),queryAvailable:true})]){
    assert.deepEqual(native.knowledge,[]);
    assert.equal(act(native,'IMPORT_KNOWLEDGE',{entries,epoch:native.knowledgeImportEpoch}),native);
  }
  assert.equal(act(local,'IMPORT_KNOWLEDGE',{entries,epoch:local.knowledgeImportEpoch}).knowledge.length,local.knowledge.length+1);
});

test('existing draft and unknown write lock gate both presentation and native dispatch',()=>{
  for(const draft of ['已有不同稿',' ']){
    const occupied=deliver(initial(),observation(2,binding,{draft}));
    assert.equal(app.canFillNativeDraft(occupied,'待核实回复'),false);
    assert.equal(fill(occupied),occupied);
  }
  const pending=fill(initial());
  const stopped=deliver(pending,{...observation(2),observing:false,observationPaused:true,draftWriteLocked:true});
  assert.equal(stopped.pendingFill,null);
  assert.equal(stopped.paused,true,'Host-triggered pause exposes the observation-resume control');
  const unknown=deliver(stopped,{...receipt,status:'unknown',draft:undefined});
  const rebound=deliver(unknown,{...observation(3,{...binding,generation:3,customerId:'t2',messageId:'fresh'}),draftWriteLocked:false});
  assert.equal(rebound.nativeObserving,true);
  assert.equal(rebound.nativeDraftWriteLocked,true);
  assert.equal(app.canFillNativeDraft(rebound,'待核实回复'),false);
  assert.equal(fill(rebound),rebound);
});

test('an eligible first query awaits explicit fallback choice before and during dispatch',()=>{
  const next=deliver(app.createInitialState(true),{...observation(),queryAvailable:true,queryEligible:true});
  assert.equal(app.nativeFallbackNeedsChoice(next),true);
  assert.equal(fill(next),next);
  const pending=query(next);
  assert.equal(app.nativeFallbackNeedsChoice(pending),true);
  assert.equal(fill(pending),pending);
  const human=act(pending,'REPLY_CHOICE',{key:app.latestKey(pending),id:'human'});
  assert.equal(app.nativeFallbackNeedsChoice(human),false);
  assert.ok(fill(human).pendingFill);
});

test('a Query-capable native session exposes no automatic reply commands or consent',()=>{
  const s=deliver(initial(),{...observation(2),queryAvailable:true});
  assert.equal(act(s,'AUTO_REQUEST'),s);
  const withOldConsent={...s,consentPending:true,consented:true,
    automation:{type:'support.automationStatus',binding,mode:'paused',reason:'',requests:0,queued:0,lastOutcome:null}};
  assert.equal(act(withOldConsent,'AUTO_CONFIRM'),withOldConsent);
  assert.equal(act(withOldConsent,'AUTOMATION_RESUME'),withOldConsent);
  for(const type of ['AUTO_CONFIRM','AUTOMATION_PAUSE','AUTOMATION_RESUME','AUTO_DISABLE','TAKEOVER'])
    assert.equal(app.automationRequest(withOldConsent,{type}),null);
  assert.equal(deliver(s,{...withOldConsent.automation,mode:'locked'}),s);
  assert.equal(query(s).ai.status,'loading');
});

test('automatic knowledge requires Host eligibility and accepts a fresh binding without a user click',()=>{
  const automatic=s=>act(s,'NATIVE_AI_QUERY',{automatic:true,request:{type:'support.aiQuery',requestId:'auto-1',binding:s.binding}});
  const s=deliver(initial(),{...observation(2),queryAvailable:true,queryEligible:false});
  assert.equal(automatic(s),s,'initial pending backlog is display-only');
  const next=deliver(s,{...observation(3,{...binding,generation:2,messageId:'customer-2'}),queryAvailable:true,queryEligible:true});
  const pending=automatic(next);
  assert.equal(pending.ai.status,'loading');
  assert.equal(pending.ai.automatic,true);
  const switched=deliver(pending,{...observation(4,{...binding,generation:3,customerId:'t2'}),queryAvailable:true,queryEligible:false});
  const returned=deliver(switched,{...observation(5,{...binding,generation:4,messageId:'customer-2'}),queryAvailable:true,queryEligible:false});
  assert.equal(automatic(switched),switched);
  assert.equal(automatic(returned),returned,'returning to the existing round must not run it again');
});

test('a missing Query terminal expires only the current ticket and ignores its late result',()=>{
  const start=(s,requestId,automatic=false)=>act(s,'NATIVE_AI_QUERY',{
    automatic,startedAt:100,request:{type:'support.aiQuery',requestId,binding:s.binding}});
  const time=(s,requestId,phase)=>act(s,'NATIVE_AI_WAIT',{requestId,phase});
  const s=deliver(initial(),{...observation(2),queryAvailable:true,queryEligible:true});
  const pending=start(s,'ai-1',true);
  assert.equal(time(pending,'old','timed-out'),pending);
  const slow=time(pending,'ai-1','slow');
  assert.equal(slow.ai.status,'loading');
  assert.equal(slow.ai.slow,true);
  const pausedInFlight=act(slow,'SETTING',{key:'paused',value:true});
  const resumedInFlight=deliver(pausedInFlight,{...observation(3,{...binding,generation:2}),queryAvailable:true,queryEligible:true});
  assert.equal(app.nativeQueryUnconfirmed(resumedInFlight),true);
  assert.equal(app.canRecheckKnowledge(resumedInFlight),false);
  assert.equal(start(resumedInFlight,'after-pause'),resumedInFlight);
  const expired=time(slow,'ai-1','timed-out');
  assert.equal(expired.ai.status,'timed-out');
  assert.equal(deliver(expired,result),expired);
  assert.equal(start(expired,'duplicate',true),expired);
  assert.equal(app.canRecheckKnowledge(expired),false);
  assert.equal(start(expired,'manual-duplicate'),expired);
  assert.equal(act(slow,'NATIVE_MESSAGE',{message:result,receivedAt:62100}).ai.status,'timed-out');
  assert.equal(act(slow,'NATIVE_MESSAGE',{message:result,receivedAt:62099}).ai.status,'ready');
  const paused=act(expired,'SETTING',{key:'paused',value:true});
  const resumed=deliver(paused,{...observation(3,{...binding,generation:2}),queryAvailable:true,queryEligible:true});
  assert.equal(resumed.ai,null);
  assert.equal(app.nativeQueryUnconfirmed(resumed),true);
  assert.equal(app.canRecheckKnowledge(resumed),false);
  assert.equal(start(resumed,'after-resume'),resumed);
  const unreadable=deliver(slow,{...observation(3,{...binding,generation:2}),queryAvailable:true,observing:false});
  const reobserved=deliver(unreadable,{...observation(4,{...binding,generation:3}),queryAvailable:true,queryEligible:false});
  assert.equal(app.nativeQueryUnconfirmed(reobserved),true);
  assert.equal(start(reobserved,'after-gap'),reobserved);
  const moved=deliver(resumed,{...observation(4,{...binding,generation:3,customerId:'t2'}),queryAvailable:true});
  const returned=deliver(moved,{...observation(5,{...binding,generation:4}),queryAvailable:true,queryEligible:true});
  assert.equal(app.nativeQueryUnconfirmed(returned),true);
  assert.equal(start(returned,'after-switch',true),returned);
  const next=deliver(returned,{...observation(6,{...binding,generation:5,messageId:'customer-2'}),queryAvailable:true,queryEligible:true});
  assert.equal(start(next,'new-turn',true).ai.status,'loading');
  const notDispatched=deliver(slow,{...result,status:'error',retrievalStatus:'unavailable',candidates:[],errorCode:'QUERY_NOT_DISPATCHED'});
  assert.equal(app.nativeQueryUnconfirmed(notDispatched),false);
  assert.equal(app.canRecheckKnowledge(notDispatched),true);
  assert.equal(app.canRecheckKnowledge({...notDispatched,nativeQueryEligible:false}),false);
  const retried=start(notDispatched,'retry');
  assert.equal(retried.ai.previousRequestId,'ai-1');
  assert.equal(time(retried,'ai-1','timed-out'),retried);
  assert.equal(deliver(retried,result),retried);
  assert.equal(deliver(retried,{...result,requestId:'retry'}).ai.status,'ready');
  const exhausted=deliver(retried,{...notDispatched.ai.result,requestId:'retry',errorCode:'QUERY_RECOVERY_EXHAUSTED'});
  assert.equal(app.canRecheckKnowledge(exhausted),false);
});

test('reported unknown Query delivery locks the pending turn through reobservation and still allows manual work',()=>{
  const start=(s,requestId,automatic=false)=>act(s,'NATIVE_AI_QUERY',{
    automatic,request:{type:'support.aiQuery',requestId,binding:s.binding}});
  const anchor={id:'answered',who:'agent',text:'前一轮已答复'};
  const latest=observation().conversation.messages[0];
  const observed=(revision,b,answer=anchor)=>({...observation(revision,b,{messages:[answer,latest]}),
    queryAvailable:true,queryEligible:true});
  const pending=start(deliver(app.createInitialState(true),observed(1,binding)),'ai-1',true);
  for(const errorCode of ['QUERY_TIMEOUT','QUERY_OUTCOME_UNKNOWN']){
    const terminal={...result,status:'error',retrievalStatus:'unavailable',candidates:[],errorCode};
    assert.equal(deliver(pending,{...terminal,requestId:'old'}),pending);
    const unknown=deliver(pending,terminal);
    assert.equal(unknown.ai.status,'timed-out');
    assert.equal(unknown.ai.result.errorCode,errorCode);
    assert.equal(deliver(unknown,result),unknown);
    const stopped=deliver(unknown,{...observed(2,{...binding,generation:2}),observing:false});
    const reobserved=deliver(stopped,observed(3,{...binding,generation:3},{...anchor,text:'历史答复已更正'}));
    assert.equal(reobserved.ai,null);
    for(const s of [unknown,reobserved,deliver(reobserved,{...observed(4,reobserved.binding),queryAvailable:false})]){
      assert.equal(app.nativeQueryUnconfirmed(s),true);
      assert.equal(app.canRecheckKnowledge(s),false);
      assert.equal(start(s,'manual'),s);
      assert.equal(start(s,'automatic',true),s);
    }
    const human=act(reobserved,'REPLY_CHOICE',{key:app.latestKey(reobserved),id:'human'});
    assert.equal(app.canCopyNativeReply(human,human.binding,app.nativeReplyActionKey(human)),true);
    assert.ok(fill(human).pendingFill);
    const next=deliver(reobserved,{...observation(4,{...binding,generation:4,messageId:'customer-2'}),
      queryAvailable:true,queryEligible:true});
    assert.equal(app.nativeQueryUnconfirmed(next),false);
    assert.equal(start(next,'next-turn',true).ai.status,'loading');
  }
});

test('blocked recheck retires edited knowledge permanently and requires a valid current choice',()=>{
  const start=(s,requestId,automatic=false)=>act(s,'NATIVE_AI_QUERY',{
    request:{type:'support.aiQuery',requestId,binding},automatic});
  const available=deliver(app.createInitialState(true),{...observation(),queryAvailable:true,queryEligible:true});
  let s=deliver(start(available,'ai-1',true),result);
  const choice={key:app.latestKey(s),id:'answer'};
  s=act(s,'REPLY_CHOICE',choice);
  const oldKey=app.activeReplyKey(s),oldText='保留的人工修订';
  s=act(s,'REPLY_TEXT',{key:oldKey,text:oldText});
  s=start(s,'ai-conflict');
  const fillCurrent=(s,replyKey=app.activeReplyKey(s),text=app.activeReplyText(s))=>
    act(s,'NATIVE_FILL',{replyKey,request:{type:'support.fillDraft',requestId:'fill-current',binding,text,expectedDraft:''}});
  assert.equal(fillCurrent(s),s);
  for(const retrievalStatus of ['conflict','partial','unverified']){
    const blocked=deliver(s,{...result,requestId:'ai-conflict',retrievalStatus,status:'blocked',candidates:[],
      errorCode:'EVIDENCE_UNVERIFIED'});
    assert.equal(blocked.nativeReplyVersions[0].retired,true);
    assert.equal(blocked.nativeReplyVersions[0].text,result.candidates[0].text);
    assert.equal(app.activeReplyText(blocked),oldText);
    assert.equal(fillCurrent(blocked),blocked);
    assert.equal(app.canCopyNativeReply(blocked,binding,oldKey),false);
    assert.equal(act(blocked,'REPLY_CHOICE',{...choice,reviewId:'ai-conflict'}),blocked);
    assert.equal(act(blocked,'REPLY_EDIT',{key:oldKey}),blocked);
    assert.equal(act(blocked,'REPLY_TEXT',{key:oldKey,text:'迟到编辑'}),blocked);
  }
  s=deliver(s,{...result,requestId:'ai-conflict',retrievalStatus:'conflict',status:'blocked',
    candidates:[],errorCode:'EVIDENCE_CONFLICT',evidencePack:{...result.evidencePack,coverage:'conflict'}});
  assert.equal(act(s,'REPLY_CHOICE',choice),s,'a click prepared before the conflict cannot re-adopt the draft');
  const human=act(s,'REPLY_CHOICE',{...choice,id:'human',reviewId:'ai-conflict'});
  assert.ok(fillCurrent(human).pendingFill);
  assert.equal(app.canCopyNativeReply(human,binding,app.activeReplyKey(human)),true);
  assert.equal(fillCurrent(human,oldKey,oldText),human);
  assert.equal(app.canCopyNativeReply(human,binding,oldKey),false);
  assert.equal(app.canRecheckKnowledge(s),true);
  const next=deliver(start(s,'ai-recovered'),{...result,requestId:'ai-recovered'});
  assert.equal(next.nativeReplyVersions[0].retired,true);
  const restored=next.nativeReplyVersions[1];
  assert.equal(restored.retired,false);
  assert.equal(fillCurrent(next),next);
  assert.equal(act(next,'REPLY_CHOICE',{...choice,reviewId:'ai-conflict'}),next);
  const chosen=act(next,'REPLY_CHOICE',{...choice,id:restored.id,reviewId:'ai-conflict'});
  assert.ok(fillCurrent(chosen).pendingFill);
  assert.equal(app.canCopyNativeReply(chosen,binding,app.activeReplyKey(chosen)),true);
});

test('same-key earlier incoming changes retire selected knowledge, while repeated observations and draft changes do not',()=>{
  const latest=observation().conversation.messages[0];
  const earlier={id:'customer-0',who:'customer',text:'之前问的是退款'};
  const observe=(revision,first,draft='')=>observation(revision,binding,{messages:[first,latest],draft});
  let s=deliver(app.createInitialState(true),observe(1,earlier));
  s=deliver(query(s),result);
  const turnKey=app.latestKey(s);
  s=act(s,'REPLY_CHOICE',{key:turnKey,id:'answer'});
  const key=app.activeReplyKey(s);
  s=act(s,'REPLY_TEXT',{key,text:'保留的修订'});
  for(const observation of [observe(1,earlier),observe(2,earlier),observe(3,earlier,'人工输入'),observe(4,earlier)]){
    s=deliver(s,observation);
    assert.equal(s.nativeReplyVersions[0].retired,false);
    assert.equal(app.canCopyNativeReply(s,binding,key),true);
  }
  assert.ok(fill(s).pendingFill);
  for(const invalidated of [
    deliver(s,{...observe(5,earlier),observing:false}),
    act(s,'SETTING',{key:'permission',value:false}),
    act(s,'NATIVE_FAILURE')
  ]){
    const recovered=deliver(invalidated,observe(6,earlier));
    assert.equal(recovered.nativeReplyVersions[0].retired,true);
    assert.equal(app.activeReplyText(recovered),'保留的修订');
    assert.equal(fill(recovered),recovered);
    assert.equal(app.canCopyNativeReply(recovered,binding,key),false);
  }
  const updated=deliver(s,observe(5,{...earlier,text:'之前问的是换货'}));
  assert.equal(app.latestKey(updated),turnKey);
  assert.equal(updated.nativeReplyVersions[0].retired,true);
  assert.equal(app.activeReplyText(updated),'保留的修订');
  assert.equal(updated.ai,null);
  assert.equal(fill(updated),updated);
  assert.equal(app.canCopyNativeReply(updated,binding,key),false);
  assert.equal(act(updated,'REPLY_CHOICE',{key:turnKey,id:'answer'}),updated);
  const reverted=deliver(updated,observe(6,earlier));
  assert.equal(reverted.nativeReplyVersions[0].retired,true);
  const human=act(reverted,'REPLY_CHOICE',{key:turnKey,id:'human'});
  assert.ok(fill(human).pendingFill);
});

test('edited manual draft requires a fresh selection only when the pending messages change',()=>{
  const history={id:'previous-customer',who:'customer',text:'历史问题'};
  const anchor={id:'previous-agent',who:'agent',text:'历史答复'};
  const earlier={id:'customer-0',who:'customer',text:'之前问的是退款'};
  const latest=observation().conversation.messages[0];
  const messages=[history,anchor,earlier,latest];
  let s=deliver(app.createInitialState(true),observation(1,binding,{messages}));
  const choose={key:app.latestKey(s),id:'human'};
  s=act(s,'REPLY_CHOICE',choose);
  const editorKey=app.activeReplyKey(s),oldKey=app.nativeReplyActionKey(s),text='请先核对退款申请。';
  s=act(s,'REPLY_TEXT',{key:editorKey,text});
  const resumedBinding={...binding,generation:2};
  for(const m of [
    observation(1,binding,{messages}),
    observation(2,binding,{messages}),
    observation(3,binding,{messages,draft:'客服正在输入'}),
    observation(4,binding,{messages:[{...history,text:'修订历史问题'},{...anchor,text:'修订历史答复'},earlier,latest]}),
    observation(5,resumedBinding,{messages})
  ]){
    s=deliver(s,m);
    assert.equal(app.nativeFallbackNeedsChoice(s),false);
    assert.equal(app.nativeReplyActionKey(s),oldKey);
    assert.equal(app.canCopyNativeReply(s,s.binding,oldKey),true);
  }
  assert.ok(fill(s,oldKey,text).pendingFill);
  s=act(s,'REPLY_EDIT',{key:editorKey});
  const updated=deliver(s,observation(6,resumedBinding,{messages:[history,anchor,{...earlier,text:'之前问的是换货'},latest]}));
  const freshKey=app.nativeReplyActionKey(updated);
  assert.notEqual(freshKey,oldKey);
  assert.equal(app.activeReplyKey(updated),editorKey);
  assert.equal(app.activeReplyText(updated),text);
  assert.equal(updated.editing,null);
  assert.equal(app.nativeFallbackNeedsChoice(updated),true);
  assert.equal(app.canCopyNativeReply(updated,resumedBinding,freshKey),false);
  assert.equal(fill(updated,freshKey,text),updated);
  assert.equal(act(updated,'REPLY_TEXT',{key:editorKey,text:'旧编辑事件'}),updated);
  assert.equal(act(updated,'REPLY_CHOICE',{...choose,replyKey:oldKey}),updated);
  const reviewed=act(updated,'REPLY_CHOICE',{...choose,replyKey:freshKey});
  assert.equal(app.nativeFallbackNeedsChoice(reviewed),false);
  assert.equal(app.activeReplyText(reviewed),text);
  assert.equal(app.canCopyNativeReply(reviewed,resumedBinding,oldKey),false);
  assert.equal(fill(reviewed,oldKey,text),reviewed);
  assert.equal(act(reviewed,'REPLY_TEXT',{key:editorKey,replyKey:oldKey,text:'旧编辑事件'}),reviewed);
  assert.equal(act(reviewed,'REPLY_EDIT',{key:editorKey,replyKey:freshKey}).editing,editorKey);
  assert.equal(app.canCopyNativeReply(reviewed,resumedBinding,freshKey),true);
  assert.ok(fill(reviewed,freshKey,text).pendingFill);
  const corrected=deliver(reviewed,observation(7,resumedBinding,{messages:[history,anchor,earlier,{...latest,text:'更正最后一条问题'}]}));
  assert.equal(app.activeReplyText(corrected),text);
  assert.equal(app.nativeFallbackNeedsChoice(corrected),true);
  assert.equal(act(corrected,'REPLY_TEXT',{key:editorKey,replyKey:freshKey,text}),corrected);
  assert.equal(app.canCopyNativeReply(corrected,resumedBinding,freshKey),false);
  assert.equal(fill(corrected,freshKey,text),corrected);
  const additional={id:'customer-more',who:'customer',text:'另外我想补充订单已经签收。'};
  const newBinding={...resumedBinding,generation:3,messageId:additional.id};
  const appended=deliver(corrected,observation(8,newBinding,{messages:[history,anchor,earlier,latest,additional]}));
  const appendedKey=app.nativeReplyActionKey(appended);
  assert.notEqual(app.activeReplyKey(appended),editorKey);
  assert.equal(app.activeReplyText(appended),text);
  assert.equal(app.nativeFallbackNeedsChoice(appended),true);
  assert.equal(app.canCopyNativeReply(appended,newBinding,appendedKey),false);
  assert.equal(act(appended,'REPLY_TEXT',{key:editorKey,replyKey:freshKey,text:'旧输入'}),appended);
  const reselected=act(appended,'REPLY_CHOICE',{key:app.latestKey(appended),id:'human',replyKey:appendedKey});
  assert.equal(app.activeReplyText(reselected),text);
  assert.ok(fill(reselected,appendedKey,text).pendingFill);
  const afterReply={...newBinding,generation:4,messageId:'next-turn'};
  const newTurn=deliver(reselected,observation(9,afterReply,{messages:[
    history,anchor,earlier,latest,additional,{id:'accepted',who:'agent',text:'先前已处理。'},
    {id:'next-turn',who:'customer',text:'新轮问题'}
  ]}));
  assert.notEqual(app.activeReplyText(newTurn),text);
  assert.equal(newTurn.nativeHumanReplyReview,null);
});

test('same-ID text changes revoke in-flight AI and fill authority without clearing the host draft',()=>{
  let s=fill(query(initial()));
  s=deliver(s,observation(2,binding,{messages:[{id:binding.messageId,who:'customer',text:'更正后的问题'}],draft:'人工草稿'}));
  assert.equal(s.ai,null);assert.equal(s.pendingFill,null);
  assert.equal(deliver(s,result),s);assert.equal(deliver(s,receipt),s);
  assert.equal(app.currentThread(s).draft,'人工草稿');
});

test('human draft changes invalidate a pending fill; late receipts cannot replace the newer snapshot',()=>{
  const pending=fill(initial());
  const edited=deliver(pending,observation(2,binding,{draft:'刚输入的人工草稿'}));
  assert.equal(edited.pendingFill,null);
  assert.equal(deliver(edited,receipt),edited);
  assert.equal(app.currentThread(edited).draft,'刚输入的人工草稿');
});

test('expected fill readback arriving as an observation still accepts the matching receipt exactly once',()=>{
  const pending=fill(initial());
  for(const draft of ['',receipt.draft]){
    const observed=deliver(pending,observation(2,binding,{draft}));
    assert.equal(observed.pendingFill,pending.pendingFill);
    const verified=deliver(observed,receipt);
    assert.equal(verified.pendingFill,null);assert.equal(app.currentThread(verified).draft,receipt.draft);
    assert.equal(deliver(verified,receipt),verified);assert.equal(fill(verified),verified);
  }
});

test('an agent response is not a new customer trigger and revokes old AI/fill work',()=>{
  let s=fill(query(initial()));
  const messages=[...app.currentThread(s).messages,{id:'own-1',who:'agent',text:'已由人工回复'}];
  s=deliver(s,observation(2,binding,{messages,draft:'下一条人工草稿'}));
  assert.equal(s.ai,null);assert.equal(s.pendingFill,null);
  assert.equal(deliver(s,result),s);assert.equal(deliver(s,receipt),s);
  assert.equal(query(s),s);assert.equal(fill(s),s);
  const fresh=deliver(s,observation(3,{...binding,messageId:'customer-2'},{messages:[...messages,
    {id:'customer-2',who:'customer',text:'请问能开发票吗？'}],draft:''}));
  assert.equal(query(fresh).ai.status,'loading','same text with a different ID is a new customer message');
});

test('session and message switches reject old results while preserving each host draft',()=>{
  for(const b of [{...binding,generation:2,customerId:'t2'}, {...binding,messageId:'customer-2'}]){
    const pending=fill(query(initial()));
    const next=deliver(pending,observation(2,b,{draft:'当前会话草稿'}));
    assert.equal(next.ai,null);assert.equal(next.pendingFill,null);
    assert.equal(deliver(next,result),next);assert.equal(deliver(next,receipt),next);
    assert.equal(app.currentThread(next).draft,'当前会话草稿');
    assert.equal(query(next).ai.status,'loading');
  }
});

test('pause, revocation, human edits and bridge failure cancel AI without destroying human text',()=>{
  for(const stop of [
    s=>act(s,'SETTING',{key:'paused',value:true}),
    s=>act(s,'SETTING',{key:'permission',value:false}),
    s=>act(s,'REPLY_EDIT',{key:app.activeReplyKey(s)}),
    s=>act(s,'REPLY_TEXT',{key:app.activeReplyKey(s),text:'等待期间的人工稿'}),
    s=>act(s,'NATIVE_FAILURE')]){
    let s=initial();s=act(s,'REPLY_TEXT',{key:app.activeReplyKey(s),text:'查询前人工稿'});
    s=stop(query(s));assert.equal(s.ai,null);assert.equal(deliver(s,result),s);
    assert.match(app.activeReplyText(s),/人工稿/);
  }
});

test('takeover and return never replay old messages, and restart restores no queued native work',()=>{
  let s=act(act(app.createInitialState(),'AUTO_REQUEST'),'AUTO_CONFIRM');
  s=act(s,'TAKEOVER');s=act(s,'RECEIVE',{id:'t1',text:'请问能开发票吗？'});
  const messages=app.currentThread(s).messages;
  s=act(s,'TAKEOVER');assert.equal(app.currentThread(s).messages,messages);
  assert.deepEqual(app.currentThread(s).sent,[]);
  s=act(s,'RECEIVE',{id:'t1',text:'请问能开发票吗？'});
  assert.equal(app.currentThread(s).sent.length,1,'only the new message can be submitted');
  const restarted=app.createInitialState(true);
  assert.equal(restarted.ai,null);assert.equal(restarted.pendingFill,null);
  assert.equal(restarted.auto,false);assert.equal(restarted.consented,false);
  assert.equal(deliver(restarted,result),restarted);assert.equal(deliver(restarted,receipt),restarted);
});
