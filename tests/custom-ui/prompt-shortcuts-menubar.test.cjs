'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {harness, library, codex, clone, dockPagingLibrary, dockButtonId,
  dockPromptButtons} = require('./fixtures/prompt-shortcuts-vm.cjs');

// Runs production app-mode/tool/settings with simulated native dependencies.
// Does not launch OpenDesk or access the real desktop, clipboard, or TCC.
const editor = () => ({id:'ordinary-editor', pid:998, handle:890,
  selection:{location:2,length:3}, draft:'保留 😀 草稿', isForeground:true});
const deferred = () => {
  let resolve;
  const promise = new Promise(r => {resolve=r;});
  return {promise, resolve};
};
const turn = () => new Promise(resolve => setImmediate(resolve));
async function fixture(t, {initial=library(), permitted=true, active=editor(), dockReopen=true,voiceTransport,beforeShow}={}) {
  const exits=[];
  const exited=deferred();
  const h=await harness(initial,null,undefined,undefined,{}, {external:true,voiceTransport,
    linkedMac:{active, permitted, dockReopen, beforeShow, onQuit:()=>{exits.push('quit');exited.resolve();}}}, {});
  t.after(()=>h.api.closeRecovery());
  h.action=id=>h.appAction({id,source:'tray-menu'});
  h.show=()=>h.action('prompt-shortcuts.show');
  h.auto=()=>h.action('prompt-shortcuts.auto');
  h.exits=exits;
  h.exited=exited.promise;
  return h;
}
async function readyManager(h, draft) {
  const native=h.panels.find(panel=>panel.spec.id==='promptToolbar');
  const messages=[];
  let seq=0;
  h.hooks.trustedMessage=async(panel,message)=>{
    messages.push(clone(message));
    if(message.projection)await panel.emitMessage({...message.projection,type:'projectionAck'});
    if(message.type==='freezeDraft')await panel.emitMessage({type:'quitSnapshot',token:message.token,seq,ok:true});
  };
  await native.emitMessage({type:'ready',protocol:1});
  if(draft!==undefined){
    await h.api.openManager();
    await native.emitMessage({type:'input',id:'body',value:draft,seq:++seq});
  }
  await turn();
  return {native,messages};
}

async function voiceFixture(t){
  const state={sessionId:'11111111-1111-4111-8111-111111111111',revision:1,count:2,enabled:true,warning:null};
  const ref='b'.repeat(32),requests=[];
  const instance={packageId:'com.opendesk.voice-input-receiver',generation:ref,ref,
    libraryPath:'/virtual/home/Library/Application Support/com.opendesk.voice-input-receiver',
    packagePath:'/virtual/receiver',operations:[
      {name:'voiceBuffer.status',version:1,scopes:['metadata.read']},
      {name:'voiceBuffer.copy',version:1,scopes:['content.read']}]};
  const gates={status:null,copy:null};
  const transport=async(_executable,args,options)=>{
    const op=args[4];
    requests.push(op||'list');
    if(gates.status&&op==='voiceBuffer.status'){
      gates.status.entered.resolve();await gates.status.release.promise;
    }
    if(gates.copy&&op==='voiceBuffer.copy'){
      gates.copy.entered.resolve();await gates.copy.release.promise;
    }
    const result=args[2]==='list'?[instance]:op==='voiceBuffer.status'?state:
      {sessionId:state.sessionId,revision:state.revision,count:state.count};
    if(op==='voiceBuffer.copy')assert.deepEqual(JSON.parse(options.input),
      {sessionId:state.sessionId,revision:state.revision});
    return {exitCode:0,stdout:JSON.stringify({ok:true,result}),stderr:''};
  };
  const h=await fixture(t,{active:codex(),voiceTransport:transport});
  function poll(delay){
    const entry=[...h.timers].find(([id])=>h.timerDelays.get(id)===delay);
    assert.ok(entry,'expected voice poll '+delay);
    h.timers.delete(entry[0]);h.timerDelays.delete(entry[0]);entry[1]();
  }
  poll(0);await turn();
  assert.equal(h.api.bar().buttons.get('voice-buffer').disabled,false);
  const gate=op=>{
    const value={entered:deferred(),release:deferred()};
    gates[op]=value;t.after(()=>value.release.resolve());return value;
  };
  return {h,requests,poll,gate};
}

for(const action of ['prompt-shortcuts.show','app.quit-requested']){
  test('voice refresh completion cannot dispatch a new copy after '+action, {timeout:5000}, async t=>{
    const {h,requests,poll,gate}=await voiceFixture(t);
    if(action==='app.quit-requested')await readyManager(h);
    const status=gate('status');
    poll(2000);await status.entered.promise;
    const copying=h.api.bar().click('voice-buffer');
    await turn();
    assert.equal(requests.filter(op=>op==='voiceBuffer.copy').length,0);
    const intent=h.action(action);
    await turn();
    status.release.resolve();
    await Promise.all([copying,intent]);
    assert.equal(requests.filter(op=>op==='voiceBuffer.copy').length,0,
      'the refresh await must be followed by a menu/quit dispatch fence');
  });

  test('already dispatched voice copy settles once before '+action, {timeout:5000}, async t=>{
    const {h,requests,gate}=await voiceFixture(t);
    const {messages}=action==='app.quit-requested'?await readyManager(h):{messages:[]};
    const copy=gate('copy');
    const copying=h.api.bar().click('voice-buffer');
    await copy.entered.promise;
    let finished=false;
    const intent=h.action(action).then(()=>{finished=true;});
    await turn();
    assert.equal(finished,false,'accepted menu intent must wait for dispatched copy settlement');
    assert.equal(messages.some(message=>message.type==='freezeDraft'),false);
    assert.equal(h.exits.length,0);
    copy.release.resolve();
    await Promise.all([copying,intent]);
    assert.equal(requests.filter(op=>op==='voiceBuffer.copy').length,1);
    if(action==='prompt-shortcuts.show'){
      assert.equal(h.api.state().following,false);
      assert.equal(h.api.bar().state.onScreen,true);
    }else assert.deepEqual(h.exits,['quit']);
  });
}

for(const dockReopen of [true,false])for(const supported of [true,false]){
  const host=dockReopen?'Dock-capable':'legacy';
  test('ordinary OpenDesk menu cold start and second-instance open over '+(supported?'Codex':'Finder')+' on '+host+' host', async t=>{
    const finder={id:'finder',pid:998,handle:890,isForeground:true};
    const shown=[];
    const h=await fixture(t,{active:supported?codex():finder,dockReopen,
      beforeShow:panel=>shown.push(panel.spec.id)});
    const bar=h.api.bar();
    let nativeId=null;
    const open=()=>h.appAction({id:'opendesk.open',source:'second-instance'});
    function check(visible){
      assert.ok(shown.every(id=>visible&&id==='promptShortcutBar'), 'unexpected show requests: '+shown.join(', '));
      shown.length=0;
      assert.equal(h.api.manager().state.visible,false);
      assert.equal(h.api.state().following,true);
      assert.equal(h.panels.filter(panel=>panel.spec.kind==='floating').length,1);
      assert.equal(h.api.bar(),bar);
      if(visible)nativeId??=bar.state.nativeWindowId;
      assert.equal(bar.state.nativeWindowId,nativeId);
      assert.deepEqual(h.panels.filter(panel=>panel.state.onScreen).map(panel=>panel.spec.id),
        visible?['promptShortcutBar']:[]);
      if(visible){
        assert.ok(nativeId);
        assert.equal(bar.spec.options.orientation,'vertical');
        assert.equal(bar.buttons.get('p0').disabled,false);
        assert.match(bar.buttons.get('p0').label,/填写草稿/);
      }
    }
    check(supported);
    await open();
    check(supported);
    // Change foreground without a timer tick so a no-op reopen cannot pass.
    h.env.active=supported?finder:codex();
    await open();
    check(!supported);
  });
}

test('menu Show reveals a copy bar over an ordinary editor without opening the manager', async t=>{
  const h=await fixture(t);
  const foreground=clone(h.env.active);
  h.env.clipboard='clipboard sentinel';
  h.hooks.activate=()=>assert.fail('Show must preserve the actual foreground');
  await h.show();
  assert.equal(h.api.bar().state.onScreen,true);
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(h.api.state().following,false);
  assert.deepEqual(h.env.active,foreground);
  assert.equal(h.env.clipboard,'clipboard sentinel');
  assert.deepEqual(h.calls.inserts,[]);
});

test('a menu-recalled prompt copies its complete Unicode body with trailing newline', async t=>{
  const initial=library();
  initial.prompts[0].body='中文 👩‍💻\n\n第二段 😀\n';
  const h=await fixture(t,{initial});
  const foreground=clone(h.env.active);
  await h.show();
  const entry=[...h.api.bar().buttons].find(([,button])=>button.label.includes('复制全文'));
  assert.ok(entry,'manual prompt must advertise complete copying');
  await h.api.bar().click(entry[0]);
  assert.equal(h.env.clipboard,initial.prompts[0].body);
  assert.deepEqual(h.calls.copies,[initial.prompts[0].body]);
  assert.deepEqual(h.env.active,foreground);
  assert.deepEqual(h.calls.inserts,[]);
});

test('alternating menu Show and Dock reopen reuses one native toolbar', async t=>{
  const h=await fixture(t);
  await h.show();
  const bar=h.api.bar(), nativeId=bar.state.nativeWindowId;
  for(let i=0;i<8;i++) {
    await Promise.all([h.show(),h.appAction({id:'opendesk.open',source:'dock-reopen'})]);
    assert.equal(h.api.bar(),bar);
    assert.equal(bar.state.nativeWindowId,nativeId);
  }
  assert.equal(h.panels.filter(panel=>panel.spec.kind==='floating').length,1);
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(h.api.state().following,false);
});

test('menu Show restores the hidden manual page and valid dragged position', async t=>{
  const initial=dockPagingLibrary();
  const h=await fixture(t,{initial});
  await h.show();
  const bar=h.api.bar();
  await bar.click(dockButtonId(bar,'下一页提示词'));
  const firstLabel=dockPromptButtons(bar)[0][1].label;
  // A genuine native move event is represented by the existing fixture seam.
  const position={x:410,y:170};
  Object.assign(bar.state.bounds,position);
  await h.api.drag({bounds:clone(bar.state.bounds)});
  const hide=[...bar.buttons].find(([,button])=>button.label.startsWith('隐藏快捷栏'));
  assert.ok(hide);
  await bar.click(hide[0]);
  assert.equal(bar.state.onScreen,false);
  await h.show();
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.onScreen,true);
  assert.equal(dockPromptButtons(bar)[0][1].label,firstLabel);
  assert.deepEqual({x:bar.state.bounds.x,y:bar.state.bounds.y},position);
});

test('menu Auto withdraws the manual bar over an ordinary app and is idempotent', async t=>{
  const h=await fixture(t);
  await h.show();
  const bar=h.api.bar();
  assert.equal(bar.state.onScreen,true);
  await h.auto();
  await h.auto();
  assert.equal(h.api.state().following,true);
  assert.equal(bar.state.onScreen,false);
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(h.api.bar(),bar);
});

test('menu Auto reattaches to the current supported window and inserts exactly once', async t=>{
  const h=await fixture(t);
  await h.show();
  assert.equal(h.api.bar().state.onScreen,true);
  h.env.active=codex();
  const field=h.installCodexEditor('原稿','inactive');
  await h.auto();
  await h.api.sync(false,null,true);
  const bar=h.api.bar();
  assert.equal(bar.state.onScreen,true);
  const entry=[...bar.buttons].find(([,button])=>button.label.includes('填写草稿'));
  assert.ok(entry);
  await bar.click(entry[0]);
  assert.equal(field.value,'原稿'+library().prompts[0].body);
  assert.deepEqual(h.calls.editorTypes,[library().prompts[0].body]);
  assert.equal(h.calls.editorKeys,undefined,'no send shortcut is permitted');
});

test('menu Show remains available without Accessibility permission', async t=>{
  const h=await fixture(t,{permitted:false});
  await h.show();
  assert.equal(h.api.bar().state.onScreen,true);
  const entry=[...h.api.bar().buttons].find(([,button])=>button.label.includes('复制全文'));
  assert.ok(entry);
  await h.api.bar().click(entry[0]);
  assert.deepEqual(h.calls.copies,[library().prompts[0].body]);
  assert.deepEqual(h.calls.inserts,[]);
});

test('menu Show during manager opening keeps the newly current foreground and unsaved draft', {timeout:5000}, async t=>{
  const h=await fixture(t,{active:codex()});
  h.hooks.activate=async()=>{};
  await h.api.openManager();
  const native=h.panels.find(panel=>panel.spec.id==='promptToolbar');
  await native.emitMessage({type:'ready',protocol:1});
  await native.emitMessage({type:'input',id:'body',value:'管理器未保存 😀\n',seq:1});
  await h.appAction({id:'app.quit-requested',source:'window-close'});
  const entered=deferred(),held=deferred();
  t.after(()=>held.resolve());
  h.hooks.active=async()=>{entered.resolve();await held.promise;return clone(h.env.active);};
  const opening=h.api.openManager();
  await entered.promise;
  h.env.active=editor();
  h.hooks.activate=()=>assert.fail('Show must not reactivate the remembered AI window');
  const showing=h.show();
  held.resolve();
  await Promise.all([opening,showing]);
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(h.api.bar().state.onScreen,true);
  assert.equal(h.env.active.id,'ordinary-editor');
  assert.equal(h.api.state().draft.body,'管理器未保存 😀\n');
  assert.equal(h.api.state().editDirty,true);
});

test('menu Show consumes host revocation of an already dispatched manager show without activating it', {timeout:5000}, async t=>{
  const h=await fixture(t,{active:codex()});
  const native=h.panels.find(panel=>panel.spec.id==='promptToolbar');
  const dispatched=deferred(),execute=deferred(),activations=[],receipts=[];
  const showIntent={scope:'fixture-session/'+native.spec.id,generation:1};
  let revokedGeneration=0;
  t.after(()=>execute.resolve());
  // beforeShow is inside the native double's show(), after the production
  // manager wrapper has dispatched its IPC, rather than a foreground read.
  h.hooks.beforeShow=async panel=>{
    if(panel!==native)return;
    dispatched.resolve();
    await execute.promise;
    // Model the agreed private native protocol: receiver-thread revocation
    // happens before JS ingress; the main thread checks at actual commit.
    // Real host/session/Execution scoping and lock independence require the
    // implementation owner's Go/native tests; this VM proves JS consumption.
    if(showIntent.generation<=revokedGeneration){
      receipts.push('revoked-before-commit');return false;
    }
    activations.push(panel.spec.id);
    h.env.active={id:panel.spec.id,pid:panel.state.hostPid,handle:panel.state.nativeWindowId,isForeground:true};
  };
  const opening=h.api.openManager();
  await dispatched.promise;
  h.env.active=editor();
  const foreground=clone(h.env.active);
  // The real Runtime must accept revokeShow before dispatching this action.
  // Native transport is a double here, just as the window/clipboard APIs are.
  revokedGeneration=showIntent.generation;
  receipts.push('revoke-ack');
  const showing=h.show();
  await turn();
  assert.deepEqual(activations,[],'native show is still held after IPC dispatch');
  execute.resolve();
  await Promise.all([opening,showing]);
  assert.deepEqual(receipts,['revoke-ack','revoked-before-commit']);
  assert.deepEqual(activations,[],'a superseded native show must not activate even transiently');
  assert.deepEqual(h.env.active,foreground);
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(h.api.bar().state.onScreen,true);
});

test('menu Show waits for dispatched input to settle without replaying it', {timeout:5000}, async t=>{
  const h=await fixture(t,{active:codex()});
  await h.appAction({id:'opendesk.open',source:'dock-reopen'});
  h.installCodexEditor('原稿','inactive');
  await h.appAction({id:'opendesk.open',source:'second-instance'});
  await h.api.sync(false,null,true);
  const entered=deferred(),held=deferred();
  t.after(()=>held.resolve());
  let dispatches=0,completed=false;
  h.hooks.editorPaste=async()=>{dispatches++;entered.resolve();await held.promise;
    throw Object.assign(new Error('unknown input result'),{code:'INPUT_STATE_UNVERIFIABLE',actionState:'unknown'});};
  const entry=[...h.api.bar().buttons].find(([,button])=>button.label.includes('填写草稿'));
  assert.ok(entry);
  const insertion=h.api.bar().click(entry[0]);
  await entered.promise;
  h.env.active=editor();
  const showing=h.show().then(()=>{completed=true;});
  await turn();
  assert.equal(completed,false,'manual visibility must wait for settlement');
  held.resolve();
  await Promise.all([insertion,showing]);
  assert.equal(dispatches,1,'an unknown result must never replay');
  assert.equal(h.api.state().following,false);
  assert.equal(h.api.bar().state.onScreen,true);
});

test('menu Quit waits for dispatched input before freezing the draft and blocks Show meanwhile', {timeout:5000}, async t=>{
  const h=await fixture(t,{active:codex()});
  await h.appAction({id:'opendesk.open',source:'dock-reopen'});
  h.installCodexEditor('原稿','inactive');
  await h.appAction({id:'opendesk.open',source:'second-instance'});
  const {messages}=await readyManager(h);
  const entered=deferred(),held=deferred();
  t.after(()=>held.resolve());
  let dispatched=0,settled=false;
  h.hooks.editorPaste=async()=>{dispatched++;entered.resolve();await held.promise;settled=true;
    throw Object.assign(new Error('unknown input result'),{code:'INPUT_STATE_UNVERIFIABLE',actionState:'unknown'});};
  const entry=[...h.api.bar().buttons].find(([,button])=>button.label.includes('填写草稿'));
  assert.ok(entry);
  const insertion=h.api.bar().click(entry[0]);
  await entered.promise;
  const quitting=h.action('app.quit-requested');
  h.env.active=editor();
  await h.show();
  await turn();
  assert.equal(settled,false);
  assert.equal(h.exits.length,0);
  assert.equal(messages.some(message=>message.type==='freezeDraft'),false);
  assert.equal(h.api.state().following,true,'Show cannot supersede pending Quit');
  held.resolve();
  await Promise.all([insertion,quitting]);
  assert.equal(settled,true);
  assert.equal(dispatched,1);
  assert.equal(messages.filter(message=>message.type==='freezeDraft').length,1);
  assert.deepEqual(h.exits,['quit']);
});

test('failed quit checkpoint preserves the draft and supports explicit cancel then Show', {timeout:5000}, async t=>{
  const h=await fixture(t);
  await h.show();
  const {native,messages}=await readyManager(h,'失败后保留的草稿 😀\n');
  h.hooks.writeJSON=async(target,value)=>{
    if(target.includes('/draft-recovery/'))throw new Error('synthetic checkpoint failure');
    h.files.set(target,JSON.stringify(value));
  };
  await h.action('app.quit-requested');
  assert.deepEqual(h.exits,[]);
  assert.equal(messages.filter(message=>message.type==='quitState').at(-1).failed,true);
  assert.equal(h.api.manager().state.visible,true);
  assert.equal(h.api.state().draft.body,'失败后保留的草稿 😀\n');
  assert.equal(h.api.state().editDirty,true);
  await native.emitMessage({type:'action',id:'quitCancel'});
  assert.equal(messages.filter(message=>message.type==='quitState').at(-1).failed,false);
  delete h.hooks.writeJSON;
  await h.show();
  assert.equal(h.api.bar().state.onScreen,true);
  assert.equal(h.api.state().draft.body,'失败后保留的草稿 😀\n');
});

test('explicit quit retry checkpoints the same unsaved draft after storage recovers', {timeout:5000}, async t=>{
  const h=await fixture(t);
  await h.show();
  const draft='重试仅保存这一份 😀\n';
  const {native}=await readyManager(h,draft);
  h.hooks.writeJSON=async()=>{throw new Error('synthetic checkpoint failure');};
  await h.action('app.quit-requested');
  assert.deepEqual(h.exits,[]);
  delete h.hooks.writeJSON;
  await native.emitMessage({type:'action',id:'quitRetry'});
  await h.exited;
  assert.deepEqual(h.exits,['quit']);
  const checkpoint=h.calls.writes.filter(write=>write.target.includes('/draft-recovery/')).at(-1);
  assert.equal(checkpoint.value.draft.body,draft);
  assert.equal(checkpoint.value.dirty,true);
  assert.deepEqual(h.disk(),library(),'Quit does not commit the editor draft into the saved library');
});

test('OpenDesk hot open retains automatic semantics after menu Show', async t=>{
  const h=await fixture(t);
  await h.show();
  assert.equal(h.api.bar().state.onScreen,true);
  await h.appAction({id:'opendesk.open',source:'second-instance'});
  assert.equal(h.api.state().following,true);
  assert.equal(h.api.bar().state.onScreen,false);
  assert.equal(h.api.manager().state.visible,false);
});

test('legacy host without Dock capability keeps its automatic open contract', async t=>{
  const h=await fixture(t,{dockReopen:false,active:codex()});
  const bar=h.api.bar();
  assert.equal(bar.state.onScreen,true);
  await h.appAction({id:'opendesk.open',source:'second-instance'});
  assert.equal(h.api.bar(),bar);
  assert.equal(h.api.state().following,true);
  assert.equal(h.api.manager().state.visible,false);
});
