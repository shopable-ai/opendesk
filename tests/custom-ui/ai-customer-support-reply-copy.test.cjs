// Synthetic snapshots and clipboard. Do not write to the user's clipboard in tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {createContext, runInContext} = require('node:vm');

const root = resolve(__dirname, '../../examples/ai-customer-support');
const host = readFileSync(resolve(root, 'native-demo.js'), 'utf8');
const nativeAdapter = readFileSync(resolve(root, 'desktop/native-adapter.js'), 'utf8');
const source = host.slice(host.indexOf('async function postCopyResult('), host.indexOf('async function receipt('));

function harness({atRead=()=>{},atWindow=()=>{},atCommit=()=>{},writeFails=false,dropAck=false}={}) {
  const win = {pid:42,handle:18,isForeground:true};
  const draftEpoch=17;
  const binding={generation:3,pid:42,windowId:18,customerId:'t1',messageId:'t1-m1'};
  const conversation={customerId:'t1',messages:[{id:'t1-m1',who:'customer',text:'测试问题？'}]};
  const active={...conversation};
  const copies=[], receipts=[];
  let reads=0, windows=0, liveEpoch=draftEpoch, actionReceipt;
  const draftReceiver='support.fixture.draft-command-v1';
  const proof=(epoch=liveEpoch,isActive=win.isForeground)=>JSON.stringify({version:1,epoch,active:isActive,
    pid:win.pid,windowId:win.handle,customerId:active.customerId,actionReceipt:dropAck?undefined:actionReceipt,
    arrivals:active.messages.filter(m=>m.who==='customer').map(m=>({messageId:m.id,epoch:draftEpoch}))});
  const ctx=createContext({
    closed:false, revoked:false, paused:false, observationGap:false, authorizationGeneration:7,
    target:{pid:42}, adapter:{draftEpoch,matches:b=>b===binding,current:{conversation}},
    contextOf:c=>JSON.stringify(c.messages), pendingTurn:c=>c.messages.at(-1).who==='customer',
    sameWindow:w=>w.pid===win.pid&&w.handle===win.handle,
    freshTarget:async()=>({...win}),
    exactSnapshot:async()=>{
      // Capture AX's foreground witness before the hook changes live state.
      const wasForeground=win.isForeground;
      const {epoch=draftEpoch,...fault}=atRead({active,read:++reads,ctx,win})??{};
      const value=proof(epoch,wasForeground);
      const root={identifier:'opendesk-support-test-chat',children:[
        {role:'textField',identifier:draftReceiver,value}]};
      return {complete:true,truncated:false,root,conversation:{...active},...fault};
    },
    window:{getAppWindow:async()=>atWindow({active,ctx,read:++windows})??({...win})},
    Accessibility:{find:async()=>({id:'test-ref'}),release:async()=>{},
      read:async()=>({properties:{role:'textField',identifier:draftReceiver,enabled:true,actions:['setValue'],value:proof()}}),
      perform:async(_ref,{action,value})=>{
        assert.equal(action,'setValue');
        const m=JSON.parse(value);
        atCommit({active,win,advanceEpoch:()=>++liveEpoch});
        const hits=m.op==='copy'&&m.pid===win.pid&&m.windowId===win.handle&&m.epoch===liveEpoch&&
          m.customerId===active.customerId&&win.isForeground&&JSON.stringify(m.messages)===JSON.stringify(active.messages);
        const status=!hits?'refused':writeFails?'failed':'applied';
        if(status==='applied')copies.push(m.text);
        actionReceipt={actionId:m.actionId,operation:m.op,status};
        return {actionState:'acknowledged'};
      }},
    panel:{postMessage:async result=>receipts.push(result)},
  });
  runInContext(nativeAdapter,ctx);
  ctx.OpenDeskSupportNative.parse=s=>s.conversation;
  runInContext(source,ctx);
  const request={type:'support.copyReply',requestId:'copy-123-1',binding,text:'隔离测试交接摘要'};
  return {copy:(deadline=Date.now()+1000)=>ctx.copyCurrentReply(request,7,deadline),copies,receipts,request};
}

test('copies just the explicitly requested text when both fresh reads match the pending turn',async()=>{
  const h=harness();
  await h.copy();
  assert.deepEqual(h.copies,[h.request.text]);
  assert.equal(h.receipts[0].status,'copied');
  assert.equal(h.receipts[0].requestId,h.request.requestId);
  assert.equal('text' in h.receipts[0],false,'receipt does not leak clipboard contents');
});

for(const stage of [1,2])test('stale React/Host observation cannot copy after switching customer at read '+stage,async()=>{
  const h=harness({atRead({active,read}){if(read===stage)active.customerId='t2';}});
  await h.copy();
  assert.deepEqual(h.copies,[]);
  assert.equal(h.receipts[0].status,'refused');
});

for(const stage of [1,2])test('same customer and turn cannot copy after AX continuity changes at read '+stage,async()=>{
  // The operator switched away and back without a Host observation in between.
  const h=harness({atRead({read,ctx}){if(read>=stage)return {epoch:ctx.adapter.draftEpoch+2};}});
  await h.copy();
  assert.deepEqual(h.copies,[]);
  assert.deepEqual(h.receipts.map(r=>r.status),['refused']);
});

test('losing foreground during the final snapshot refuses copy before the window hint arrives',async()=>{
  // Leave the adapter, observationGap and authorizationGeneration untouched.
  const h=harness({atRead({read,win}){if(read===2)win.isForeground=false;}});
  await h.copy();
  assert.deepEqual(h.copies,[]);
  assert.deepEqual(h.receipts.map(r=>r.status),['refused']);
});

test('no clipboard change on same-window switch during final foreground query',async()=>{
  const h=harness({atWindow({active,read}){if(read===2)active.customerId='t2';}});
  await h.copy();assert.deepEqual(h.copies,[]);assert.equal(h.receipts[0].status,'refused');
});

for(const [name,atCommit] of [
  ['switched customer',({active})=>{active.customerId='t2';}],
  ['same-customer continuity gap',({advanceEpoch})=>{advanceEpoch();}],
  ['new pending turn',({active})=>{active.messages=[...active.messages,{id:'t1-m2',who:'customer',text:'new'}];}]
])test('target rejects at the pasteboard commit boundary: '+name,async()=>{
  const h=harness({atCommit});await h.copy();
  assert.deepEqual(h.copies,[]);assert.equal(h.receipts[0].status,'refused');
});

test('ambiguous copy acknowledgement does not claim failure or resubmit',async()=>{
  const h=harness({dropAck:true});await h.copy();
  assert.equal(h.copies.length,1);assert.equal(h.receipts[0].status,'unknown');
});

test('a new message or a new human reply during preflight invalidates the old payload',async()=>{
  for(const who of ['customer','agent']){
    const h=harness({atWindow({active}){active.messages=[...active.messages,{id:'t1-m2',who,text:'测试更新'}];}});
    await h.copy();
    assert.deepEqual(h.copies,[]);
    assert.equal(h.receipts[0].status,'refused');
  }
});

test('blocked when expired, unfocused, incomplete, or revoked during readback',async()=>{
  for(const [options,time] of [
    [{},0],
    [{atWindow:()=>({isForeground:false})}],
    [{atRead:()=>({complete:false})}],
    [{atRead:({ctx,read})=>{if(read===2)ctx.revoked=true;}}],
  ]){
    const h=harness(options);
    await h.copy(time);
    assert.deepEqual(h.copies,[]);
    assert.equal(h.receipts[0].status,'refused');
  }
});

test('does not report success when the native clipboard write fails',async()=>{
  const h=harness({writeFails:true});
  await h.copy();
  assert.deepEqual(h.copies,[]);
  assert.equal(h.receipts[0].status,'failed');
});
