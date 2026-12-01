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
  assert.equal(s.getState().fault,true);assert.deepEqual(docAt(file),{content:'',revision:0});
  await s.shutdown();db=adapter(file);s=create(C,db,randomUUID);await s.initialize();await s.localEnable();await s.localBind();
  const y=sender(s,peer),r=await y.request('POST',y.segment,d);
  assert.equal(r.status,200);assert.equal(r.body.state,'RECEIVED');assert.deepEqual(docAt(file),{content:'',revision:0});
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
