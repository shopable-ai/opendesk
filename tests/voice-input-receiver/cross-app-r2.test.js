'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {randomUUID}=require('node:crypto');
const core=require('../../apps/voice-input-receiver/core');
const createBuffer=require('../../apps/voice-input-receiver/voice-buffer');
const createService=require('../../apps/voice-input-receiver/service');
const operations=require('../../apps/voice-input-receiver/buffer-automation');
const clientAPI=require('../../apps/codex-prompt-shortcuts/voice-buffer-client');
const path='/v1/voice-input/segments';
function fixture(options){
  const buffer=createBuffer(options),receiver=createService(core,randomUUID,buffer);
  const {peer}=receiver.enable(),sessionId=randomUUID();
  let clip='',failCopy=false,allowed=true;
  const ops=operations({receiver,buffer,sessionId,writeText:s=>{if(failCopy)throw Error('COPY_FAILED');clip=s;}});
  const host={clientId:clientAPI.clientId,scopes:['metadata.read','content.read'],
    fence:fn=>{if(!allowed)throw Error('PERMISSION_DENIED');return fn();}};
  const invoke=(op,input={})=>ops.find(o=>o.name===op).handler(input,host);
  const status=()=>invoke('voiceBuffer.status');
  const copy=()=>{const {sessionId,revision}=status();return invoke('voiceBuffer.copy',{sessionId,revision});};
  const delivery=(sequence,payload='中文 🕊\r\n')=>({version:1,formatVersion:1,...peer,
    deliveryId:randomUUID(),segmentId:randomUUID(),sequence,kind:'segment',payload,payloadHash:core.sha256(payload)});
  const send=d=>receiver.route({body:{method:'POST',path,senderId:peer.senderId,pairingEpoch:peer.pairingEpoch,body:d}});
  return {buffer,receiver,host,status,copy,invoke,send,delivery,clip:()=>clip,setClip:s=>clip=s,
    fail:()=>failCopy=true,permit:v=>allowed=v};
}
const noStart=code=>({title:'test',async insert(){throw {actionState:'not_started',code};}});
test('authorized 100 segments, duplicate, counts and exact copy, no implicit copy',async()=>{
  const f=fixture(),chunks=[];
  for(let i=1;i<=100;i++){const d=f.delivery(i,'# '+i+' 中文 🕊\r\n');chunks.push(d.payload);
    const r=await f.send(d);assert.equal(r.status,202);assert.equal(r.body.state,'RECEIVED');
    if(i===1)assert.deepEqual((await f.send(d)).body,r.body);
  }
  assert.equal(f.status().count,100);assert.equal(f.clip(),'');
  assert.equal(f.copy().count,100);assert.equal(f.clip(),chunks.join(''));assert.equal(f.status().count,100);
  f.setClip('other');assert.equal(f.copy().count,100);assert.equal(f.clip(),chunks.join(''));
  f.fail();assert.throws(()=>f.copy());assert.equal(f.status().count,100);
});
test('known not-started gets receipt; applied, unknown, paused and other binding never mix',async()=>{
  const f=fixture();f.receiver.bind(noStart('ELEMENT_DISABLED'));
  const d=f.delivery(1);assert.equal((await f.send(d)).body.state,'RECEIVED');
  assert.equal((await f.send(d)).body.state,'RECEIVED');assert.equal(f.status().count,1);
  f.receiver.togglePause();assert.equal((await f.send(f.delivery(2))).body.error.code,'PAUSED');
  f.receiver.togglePause();f.receiver.bind(noStart('ELEMENT_DISABLED'));
  assert.equal((await f.send(f.delivery(2))).body.error.code,'SCOPE_MISMATCH');
  assert.equal(f.status().count,1);f.buffer.clear();
  f.receiver.bind({title:'ok',async insert(){}});assert.equal((await f.send(f.delivery(2))).body.state,'APPLIED');
  f.receiver.bind({title:'unknown',async insert(){throw Error('unknown');}});
  assert.equal((await f.send(f.delivery(3))).body.state,'UNKNOWN');assert.equal(f.status().count,0);
});
test('revoke or pause during not-started async result cannot restore old data',async()=>{
  for(const action of ['revoke','togglePause']){
    const f=fixture();let finish;
    f.receiver.bind({title:'x',async insert(){await new Promise(resolve=>finish=resolve);throw {actionState:'not_started',code:'ELEMENT_DISABLED'};}});
    const pending=f.send(f.delivery(1));f.receiver[action]();finish();
    assert.equal((await pending).body.error.code,'REQUEST_STOPPED');assert.equal(f.status().count,0);
  }
});
test('owner fence, stale revision, clear, revoke and capacity preserve prior content',async()=>{
  const f=fixture({maxRecords:1});await f.send(f.delivery(1));
  const old=f.status();assert.equal((await f.send(f.delivery(2))).body.error.code,'BUFFER_FULL');
  assert.throws(()=>f.invoke('voiceBuffer.copy',old));assert.equal(f.status().count,1);
  f.permit(false);assert.throws(()=>f.copy());f.permit(true);
  f.host.clientId='other';assert.throws(()=>f.status());f.host.clientId=clientAPI.clientId;
  f.host.scopes=['metadata.read'];assert.throws(()=>f.status(),{code:'PERMISSION_DENIED'});
  f.host.scopes.push('content.read');assert.equal(f.status().count,1);
  f.copy();f.buffer.clear();assert.equal(f.status().count,0);
  assert.throws(()=>f.invoke('voiceBuffer.copy',old));
  f.receiver.revoke();assert.equal(f.status().enabled,false);assert.equal(f.status().count,0);
});
test('client discovery, bounded single flight, restart, invalid revision and copy uncertainty',async()=>{
  let f=fixture(),online=false,authorized=true,discovery=0,calls=0;
  const client=clientAPI.create({canConnect:()=>authorized,discover:async()=>{discovery++;if(!online)throw Error('offline');return {};},
    call:async(_,op,input)=>{calls++;if(!online)throw Error('offline');return f.invoke(op,input);}});
  assert.equal(await client.refresh(),null);online=true;await f.send(f.delivery(1));
  const a=client.refresh(),b=client.refresh();assert.equal(a,b);assert.equal((await a).count,1);
  assert.equal(f.clip(),'');assert.equal((await client.copy()).ok,true);assert.equal(f.status().count,1);
  const old=client.current();await f.send(f.delivery(2));await client.refresh();
  assert.equal((await client.copy(old)).ok,false);assert.equal(client.current(),null);
  await client.refresh();online=false;assert.equal(await client.refresh(),null);
  f=fixture();online=true;assert.equal((await client.refresh()).count,0);
  authorized=false;assert.equal(await client.refresh(),null);assert.ok(discovery>=2&&calls>=4);
  client.stop();assert.equal(await client.refresh(),null);
});
test('badge 0,1,9,99,100,4096 and unique instance selection',()=>{
  for(const count of [0,1,9,99,100,4096]){
    const p=clientAPI.buttonPatch({enabled:true,count,warning:null});
    assert.equal(p.badge,String(count));assert.equal(p.disabled,count===0);
    assert.equal(p.label.includes('点击复制全部'),count>0);
  }
  assert.equal(clientAPI.buttonPatch(null).disabled,true);
  const i={packageId:'com.opendesk.voice-input-receiver',libraryPath:'/user/receiver',ref:'a'.repeat(32),
    generation:'a'.repeat(32),packagePath:'/apps/receiver',operations:[
      {name:'voiceBuffer.status',version:1,scopes:['metadata.read']},{name:'voiceBuffer.copy',version:1,scopes:['content.read']}]};
  assert.equal(clientAPI.selectReceiver([i],i.libraryPath).ref,i.ref);
  assert.throws(()=>clientAPI.selectReceiver([i,i],i.libraryPath));
  assert.throws(()=>clientAPI.selectReceiver([i],'/wrong'));
});

test('a toolbar binding invalidated during refresh cannot dispatch a copy',async()=>{
  const f=fixture();await f.send(f.delivery(1));
  let finish,copies=0,current=true;
  const client=clientAPI.create({canConnect:()=>true,discover:async()=>({}),call:async(_,op)=>{
    if(op==='voiceBuffer.copy'){copies++;return f.copy();}
    if(finish===null)await new Promise(resolve=>finish=resolve);
    return f.status();
  }});
  const snapshot=await client.refresh();
  finish=null;
  const refresh=client.refresh();
  const pending=client.copy(snapshot,()=>current);
  current=false;
  finish();
  await refresh;
  assert.deepEqual(await pending,{ok:false,code:'STALE_PROJECTION'});
  assert.equal(copies,0);assert.equal(f.clip(),'');assert.equal(client.current().count,1);
  assert.equal((await client.copy()).ok,true);assert.equal(copies,1);
});

test('native projection fences pending, mismatched and replaced button readbacks',async()=>{
  let state={enabled:true,count:1,revision:1},finish,valid=true,writes=0;
  const projection=clientAPI.createProjection({id:'voice',read:()=>state,valid:()=>valid,
    update:patch=>{writes++;return new Promise(resolve=>finish=()=>resolve({id:'voice',...patch,badge:patch.badge??''}));}});
  const pending=projection.update();await Promise.resolve();assert.equal(projection.current(),null);
  assert.equal(projection.update(),pending);finish();await pending;assert.equal(projection.current(),state);
  state={...state,revision:2,count:100};
  const newer=projection.update();await Promise.resolve();assert.equal(projection.current(),null);
  valid=false;finish();await newer;assert.equal(projection.current(),null);assert.equal(writes,2);
  projection.close();
  const wrong=clientAPI.createProjection({id:'voice',read:()=>state,valid:()=>true,
    update:async patch=>({id:'voice',...patch,badge:'1'})});
  await wrong.update();assert.equal(wrong.current(),null);
});
test('stopping during discovery cancels transport and never sends a status or copy',async()=>{
  let finish,calls=0,cancels=0;
  const c=clientAPI.create({canConnect:()=>true,discover:()=>new Promise(resolve=>finish=resolve),
    call:async()=>{calls++;return {};},cancel:()=>cancels++});
  const pending=c.refresh();c.stop();finish({});assert.equal(await pending,null);
  assert.equal(calls,0);assert.equal(cancels,1);assert.equal((await c.copy()).ok,false);
});
