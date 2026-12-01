'use strict';
// Real SQLite test of the production service module, using a test-only
// adapter for the documented SQLite promise contract. Not an OpenDesk API test.
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const C=require('../../apps/voice-input-receiver/core.js');
const create=require('../../apps/voice-input-receiver/service.js');
function adapter(filename){
  const db=new DatabaseSync(filename);
  let batches=0;
  const a={
    failAt:null,
    async exec(sql,p=[]){return {changes:Number(db.prepare(sql).run(...p).changes)};},
    async query(sql,p=[]){return db.prepare(sql).all(...p);},
    async batch(steps){
      batches++;
      if(a.failAt===batches)throw Error('injected pre-commit failure');
      db.exec('BEGIN IMMEDIATE');
      try{
        const results=steps.map(({sql,params=[]})=>({changes:Number(db.prepare(sql).run(...params).changes)}));
        db.exec('COMMIT');return {results};
      }catch(e){db.exec('ROLLBACK');throw e;}
    },
    get batches(){return batches;},
    async close(){db.close();}
  };return a;
}
function docAt(file){
  const db=new DatabaseSync(file,{readOnly:true});
  try{const r=db.prepare('SELECT content,revision FROM editor WHERE id=1').get();return {content:r.content,revision:r.revision};}
  finally{db.close();}
}
function setup(t){
  const parent=path.resolve('.runtime/tests/voice-input-receiver');fs.mkdirSync(parent,{recursive:true});
  const root=fs.mkdtempSync(path.join(parent,'sqlite-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return path.join(root,'receiver.sqlite');
}
function sender(service,peer){
  const segment='/v1/voice-input/segments';
  return {
    request:(method,path,body,override={})=>service.route({requestId:randomUUID(),body:{method,path,senderId:peer.senderId,pairingEpoch:peer.pairingEpoch,...(body===undefined?{}:{body}),...override}}),
    segment,
    make:(sequence,payload,kind='segment')=>({version:1,deliveryId:randomUUID(),segmentId:randomUUID(),...peer,sequence,kind,formatVersion:1,payload,payloadHash:C.sha256(payload)}),
    undo:(d,r)=>({version:1,operationId:randomUUID(),deliveryId:d.deliveryId,targetDeviceId:d.targetDeviceId,pairingEpoch:d.pairingEpoch,expectedReceiptRevision:r.revision,payloadHash:r.payloadHash,...(r.appliedAnchor?{appliedAnchor:r.appliedAnchor}:{})})
  };
}
test('SQLite controlled editor / durable idempotency / conditional undo / restart',async t=>{
  const file=setup(t);
  let db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();
  let peer=s.getState().peer,x=sender(s,peer);
  await s.localEnable();await s.localBind();
  const a=x.make(1,'你好🕊\r\n'),b=x.make(2,'你好🕊\r\n'),c=x.make(3,'# Heading\n','draft');
  const ra=await x.request('POST',x.segment,a);assert.equal(ra.status,202);assert.equal(ra.body.state,'APPLIED');
  assert.deepEqual(docAt(file),{content:a.payload,revision:1});
  const rb=await x.request('POST',x.segment,b);assert.equal(rb.status,202);
  const rc=await x.request('POST',x.segment,c);assert.equal(rc.status,202);
  assert.deepEqual(docAt(file),{content:a.payload+b.payload+c.payload,revision:3});
  assert.deepEqual(await x.request('POST',x.segment,a),{status:200,body:ra.body});
  assert.equal((await x.request('POST',x.segment,{...a,payload:'conflict',payloadHash:C.sha256('conflict')})).status,409);
  assert.equal((await x.request('POST',x.segment,x.make(2,'sequence conflict'))).status,409);
  assert.equal((await x.request('POST',x.segment,x.make(4,'unauthorized'),{pairingEpoch:randomUUID()})).status,403);
  assert.equal((await x.request('POST','/v1/execute',{text:'invalid'})).status,404);
  assert.equal((await x.request('POST',x.segment+'/'+a.deliveryId+'/undo',x.undo(a,ra.body))).status,409);
  const u=x.undo(c,rc.body),undone=await x.request('POST',x.segment+'/'+c.deliveryId+'/undo',u);
  assert.equal(undone.body.receipt.state,'UNDONE');
  assert.deepEqual(await x.request('POST',x.segment+'/'+c.deliveryId+'/undo',u),undone);
  assert.deepEqual(docAt(file),{content:a.payload+b.payload,revision:4});
  await s.localPause();
  assert.equal((await x.request('POST',x.segment,x.make(4,'paused'))).status,503);
  await s.localEnable();
  const held=x.make(4,'held'),rh=await x.request('POST',x.segment,held);
  assert.equal(rh.body.state,'RECEIVED');
  assert.deepEqual(docAt(file),{content:a.payload+b.payload,revision:4});
  await s.shutdown();
  db=adapter(file);s=create(C,db,randomUUID);await s.initialize();await s.localEnable();await s.localBind();x=sender(s,peer);
  assert.deepEqual(await x.request('POST',x.segment,held),{status:200,body:rh.body});
  assert.deepEqual(docAt(file),{content:a.payload+b.payload,revision:4});
  assert.equal((await x.request('POST',x.segment+'/'+held.deliveryId+'/undo',x.undo(held,rh.body))).body.receipt.state,'CANCELLED');
  await s.localRevoke();assert.equal((await x.request('GET','/v1/health')).status,403);
  await s.localEnable();assert.notEqual(s.getState().peer.pairingEpoch,peer.pairingEpoch);
  await s.shutdown();
});
test('commit failure after durable acceptance never replays editor effect',async t=>{
  const file=setup(t);let db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();await s.localEnable();await s.localBind();
  const peer=s.getState().peer,x=sender(s,peer),d=x.make(1,'must not auto-replay');
  db.failAt=db.batches+2;
  assert.equal((await x.request('POST',x.segment,d)).status,503);
  assert.equal(s.getState().fault,true);assert.equal(s.getState().voiceBuffer.count,0);assert.deepEqual(docAt(file),{content:'',revision:0});
  await s.shutdown();db=adapter(file);s=create(C,db,randomUUID);await s.initialize();await s.localEnable();await s.localBind();
  const y=sender(s,peer),r=await y.request('POST',y.segment,d);
  assert.equal(r.status,200);assert.equal(r.body.state,'RECEIVED');assert.equal(s.getState().voiceBuffer.count,0);assert.deepEqual(docAt(file),{content:'',revision:0});
  await s.shutdown();
});
test('local edit invalidates previous undo anchor',async t=>{
  const file=setup(t),db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();await s.localEnable();await s.localBind();
  const x=sender(s,s.getState().peer),d=x.make(1,'original'),r=await x.request('POST',x.segment,d);
  await s.localPause();await s.localEdit('user changed',1);await s.localEnable();await s.localBind();
  assert.equal((await x.request('POST',x.segment+'/'+d.deliveryId+'/undo',x.undo(d,r.body))).status,409);
  assert.deepEqual(docAt(file),{content:'user changed',revision:2});
  await s.shutdown();
});
test('voice buffer: 100 held deliveries, dedupe, cancellation, copy, clear and restart',async t=>{
  const file=setup(t);let db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();await s.localEnable();
  const peer=s.getState().peer,x=sender(s,peer),deliveries=[],receipts=[];
  for(let i=0;i<100;i++){
    const d=x.make(i+1,i+' 中文 English 🕊\r\n# Heading\n'),r=await x.request('POST',x.segment,d);
    assert.equal(r.status,202);assert.equal(r.body.state,'RECEIVED');
    deliveries.push(d);receipts.push(r.body);
  }
  assert.equal(s.getState().voiceBuffer.count,100);assert.deepEqual(docAt(file),{content:'',revision:0});
  assert.deepEqual(await x.request('POST',x.segment,deliveries[0]),{status:200,body:receipts[0]});
  assert.equal(s.getState().voiceBuffer.count,100);
  const d=deliveries[10],u=x.undo(d,receipts[10]);
  const undone=await x.request('POST',x.segment+'/'+d.deliveryId+'/undo',u);
  assert.equal(undone.body.receipt.state,'CANCELLED');
  assert.deepEqual(await x.request('POST',x.segment+'/'+d.deliveryId+'/undo',u),undone);
  const expected=deliveries.filter((_,i)=>i!==10).map(x=>x.payload).join('');
  let clipboard='unrelated';const write=text=>{clipboard=text;};
  assert.equal(clipboard,'unrelated');
  assert.equal(await s.localCopyBuffer(write),99);assert.equal(clipboard,expected);
  clipboard='new clipboard';
  await assert.rejects(s.localCopyBuffer(()=>{throw Error('clipboard denied');}),{code:'VOICE_BUFFER_COPY_FAILED'});
  assert.equal(s.getState().voiceBuffer.count,99);assert.equal(clipboard,'new clipboard');
  assert.equal(await s.localCopyBuffer(write),99);assert.equal(clipboard,expected);
  assert.equal(await s.localClearBuffer(),99);
  assert.deepEqual(await x.request('POST',x.segment,deliveries[0]),{status:200,body:receipts[0]});
  await assert.rejects(s.localCopyBuffer(write),{code:'VOICE_BUFFER_EMPTY'});
  const fresh=x.make(101,'fresh held'),rf=await x.request('POST',x.segment,fresh);
  assert.equal(s.getState().voiceBuffer.count,1);await s.shutdown();
  db=adapter(file);s=create(C,db,randomUUID);await s.initialize();await s.localEnable();
  assert.equal(s.getState().voiceBuffer.count,0);
  const y=sender(s,peer);
  assert.deepEqual(await y.request('POST',y.segment,fresh),{status:200,body:rf.body});
  assert.equal(s.getState().voiceBuffer.count,0);await s.shutdown();
});
test('voice buffer: applied is excluded, expired lease held, revoke isolates epoch',async t=>{
  const file=setup(t),db=adapter(file);let now=1000;
  const s=create(C,db,randomUUID,()=>now);
  await s.initialize();await s.localEnable();await s.localBind();
  const peer=s.getState().peer,x=sender(s,peer);
  const applied=x.make(1,'applied'),r=await x.request('POST',x.segment,applied);
  assert.equal(r.body.state,'APPLIED');assert.equal(s.getState().voiceBuffer.count,0);
  now+=30*60*1000;
  const held=x.make(2,'lease expired'),rh=await x.request('POST',x.segment,held);
  assert.equal(rh.body.state,'RECEIVED');assert.equal(s.getState().voiceBuffer.count,1);
  await s.localPause();
  assert.equal((await x.request('POST',x.segment,x.make(3,'paused'))).status,503);
  assert.equal(s.getState().voiceBuffer.count,1);
  await s.localRevoke();assert.equal(s.getState().voiceBuffer.count,0);
  await s.localEnable();assert.equal((await x.request('GET','/v1/health')).status,403);
  const nextPeer=s.getState().peer,y=sender(s,nextPeer);
  assert.notEqual(nextPeer.pairingEpoch,peer.pairingEpoch);
  assert.equal((await y.request('POST',y.segment,y.make(1,'new epoch'))).body.state,'RECEIVED');
  let copied;await s.localCopyBuffer(text=>{copied=text;});assert.equal(copied,'new epoch');
  assert.deepEqual(docAt(file),{content:'applied',revision:1});await s.shutdown();
});
test('voice buffer: definite document rejection cached after committed receipt',async t=>{
  const file=setup(t),db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();await s.localEdit('x'.repeat(1048576),0);await s.localEnable();await s.localBind();
  const x=sender(s,s.getState().peer),d=x.make(1,'# not inserted\n'),r=await x.request('POST',x.segment,d);
  assert.equal(r.body.state,'NOT_APPLIED');assert.equal(r.body.applyStatus,'REJECTED');
  assert.equal(r.body.errorCode,'DOCUMENT_FULL');assert.equal(s.getState().voiceBuffer.count,1);
  let copied;await s.localCopyBuffer(text=>{copied=text;});assert.equal(copied,d.payload);
  assert.equal(docAt(file).content.length,1048576);
  assert.deepEqual(await x.request('POST',x.segment,d),{status:200,body:r.body});
  assert.equal(s.getState().voiceBuffer.count,1);await s.shutdown();
});
test('voice buffer: overflow preserves old text and durable receipt',async t=>{
  const file=setup(t),db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();await s.localEnable();
  const x=sender(s,s.getState().peer),chunks=[];
  for(let i=0;i<16;i++){
    const payload=String.fromCharCode(65+i).repeat(65536);chunks.push(payload);
    assert.equal((await x.request('POST',x.segment,x.make(i+1,payload))).body.state,'RECEIVED');
  }
  const overflow=x.make(17,'overflow'),r=await x.request('POST',x.segment,overflow);
  assert.equal(r.status,202);assert.equal(r.body.state,'RECEIVED');
  assert.deepEqual(s.getState().voiceBuffer,{count:16,bytes:1048576,warning:'BUFFER_FULL'});
  assert.deepEqual(await x.request('GET',x.segment+'/'+overflow.deliveryId),{status:200,body:r.body});
  let copied;await s.localCopyBuffer(text=>{copied=text;});assert.equal(copied,chunks.join(''));
  assert.equal(await s.localClearBuffer(),16);assert.equal(s.getState().voiceBuffer.warning,null);
  assert.deepEqual(await x.request('POST',x.segment,overflow),{status:200,body:r.body});
  assert.equal(s.getState().voiceBuffer.count,0);await s.shutdown();
});
test('voice buffer: unconfirmed cancellation blocks copying potentially stale text',async t=>{
  const file=setup(t),db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();await s.localEnable();
  const x=sender(s,s.getState().peer),d=x.make(1,'held'),r=await x.request('POST',x.segment,d);
  db.failAt=db.batches+1;
  assert.equal((await x.request('POST',x.segment+'/'+d.deliveryId+'/undo',x.undo(d,r.body))).status,503);
  assert.equal(s.getState().fault,true);
  let calls=0;await assert.rejects(s.localCopyBuffer(()=>{calls++;}),{code:'NOT_READY'});
  assert.equal(calls,0);await s.shutdown();
});
test('voice buffer: concurrent delivery, cancellation, copy and revoke serialize',async t=>{
  const file=setup(t),db=adapter(file),s=create(C,db,randomUUID);
  await s.initialize();await s.localEnable();
  const x=sender(s,s.getState().peer),a=x.make(1,'old'),b=x.make(2,'new');
  const ra=await x.request('POST',x.segment,a);
  const cancel=x.request('POST',x.segment+'/'+a.deliveryId+'/undo',x.undo(a,ra.body));
  const receive=x.request('POST',x.segment,b),duplicate=x.request('POST',x.segment,b);
  let copied;const copy=s.localCopyBuffer(text=>{copied=text;});
  const [u,r,replay,n]=await Promise.all([cancel,receive,duplicate,copy]);
  assert.equal(u.body.receipt.state,'CANCELLED');assert.equal(r.status,202);
  assert.deepEqual(replay,{status:200,body:r.body});assert.equal(n,1);assert.equal(copied,'new');
  const revoke=s.localRevoke(),after=s.localCopyBuffer(()=>{throw Error('must not copy revoked epoch');});
  const [revoked,rejected]=await Promise.allSettled([revoke,after]);
  assert.equal(revoked.status,'fulfilled');assert.equal(rejected.status,'rejected');
  assert.equal(rejected.reason.code,'VOICE_BUFFER_EMPTY');assert.equal(s.getState().voiceBuffer.count,0);
  await s.shutdown();
});
