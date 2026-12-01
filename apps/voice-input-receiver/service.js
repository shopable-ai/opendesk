'use strict';
function createService(C,db,randomUUID,clock=()=>Date.now()){
  let peer,doc,tail=Promise.resolve(),queued=0,enabled=false,paused=true,consentUntil=0,fault=false,closing=false;
  const MAX_RECORDS=10000,MAX_BYTES=64*1024*1024;
  const createBuffer=typeof module==='object'&&module.exports?require('./voice-buffer.js'):globalThis.VoiceReceiverBuffer;
  const buffer=createBuffer();
  // The single current recovery destination is the controlled document,
  // whether or not its local apply lease is active.
  function cacheUnapplied(d,bytes){
    const scope=C.canonical([d.senderId,d.targetDeviceId,d.pairingEpoch,doc.documentId,doc.documentGeneration]);
    buffer.append(d.deliveryId,d.payload,bytes,scope);
  }
  const ok=(status,body)=>({status,body});
  const fail=C.fail;
  const json=JSON.stringify;
  const statement=(sql,params)=>({sql,params});
  async function commit(statements){
    try{const result=await db.batch(statements,{timeoutMs:5000});if(result.results.some(r=>r.changes!==1))throw Error('unexpected row count');}
    catch(e){fault=true;enabled=false;paused=true;consentUntil=0;throw Object.assign(new Error('STORE_UNCONFIRMED'),{status:503,code:'STORE_UNCONFIRMED'});}
  }
  async function serial(fn,force=false){
    if(closing&&!force)fail(503,'NOT_READY');
    if(queued>=32&&!force)fail(429,'RATE_LIMIT');
    queued++;
    const task=tail.then(fn);tail=task.catch(()=>{});
    try{return await task;}finally{queued--;}
  }
  function consent(){return enabled&&!paused&&!fault&&!closing&&clock()<consentUntil;}
  async function initialize(){
    // The app's single-instance owner and this serial queue are the only writer.
    // A read-only independent process may inspect the SQLite editor and receipts.
    await db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    await db.exec('CREATE TABLE IF NOT EXISTS editor (id INTEGER PRIMARY KEY CHECK(id=1), document_id TEXT NOT NULL, generation TEXT NOT NULL, revision INTEGER NOT NULL, content TEXT NOT NULL)');
    await db.exec('CREATE TABLE IF NOT EXISTS deliveries (sender TEXT NOT NULL, epoch TEXT NOT NULL, delivery_id TEXT NOT NULL, sequence INTEGER NOT NULL, bytes INTEGER NOT NULL, request TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(sender,epoch,delivery_id), UNIQUE(sender,epoch,sequence))');
    await db.exec('CREATE TABLE IF NOT EXISTS operations (sender TEXT NOT NULL, epoch TEXT NOT NULL, operation_id TEXT NOT NULL, request TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(sender,epoch,operation_id))');
    const [m]=await db.query("SELECT value FROM meta WHERE key='peer'");
    const [d]=await db.query('SELECT * FROM editor WHERE id=1');
    if(Boolean(m)!==Boolean(d))throw Error('inconsistent store; repair required');
    if(!m){
      peer={senderId:randomUUID(),targetDeviceId:randomUUID(),pairingEpoch:randomUUID()};
      doc={documentId:randomUUID(),documentGeneration:randomUUID(),revision:0,content:''};
      await commit([statement("INSERT INTO meta(key,value) VALUES('peer',?)",[json(peer)]),statement('INSERT INTO editor VALUES(1,?,?,?,?)',[doc.documentId,doc.documentGeneration,0,''])]);
    }else{
      peer=JSON.parse(m.value);
      doc={documentId:d.document_id,documentGeneration:d.generation,revision:d.revision,content:d.content};
      if(!C.id(peer.senderId)||!C.id(peer.targetDeviceId)||!C.id(peer.pairingEpoch)||!C.id(doc.documentId)||!C.id(doc.documentGeneration)||!Number.isSafeInteger(doc.revision)||doc.revision<0||C.utf8(doc.content).length>1048576)throw Error('invalid persisted state');
    }
    // No auto-apply of historical receipts or consent after a restart.
  }
  const lane=()=>[peer.senderId,peer.pairingEpoch];
  async function lastSequence(){const [r]=await db.query('SELECT COALESCE(MAX(sequence),0) AS n FROM deliveries WHERE sender=? AND epoch=?',lane());return r.n;}
  async function loadDelivery(id){const [r]=await db.query('SELECT request,receipt FROM deliveries WHERE sender=? AND epoch=? AND delivery_id=?',[...lane(),id]);return r||null;}
  async function loadOperation(id){const [r]=await db.query('SELECT request,result FROM operations WHERE sender=? AND epoch=? AND operation_id=?',[...lane(),id]);return r||null;}
  function writeDoc(next){return statement('UPDATE editor SET revision=?,content=? WHERE id=1',[next.revision,next.content]);}
  function writeReceipt(r){return statement('UPDATE deliveries SET receipt=? WHERE sender=? AND epoch=? AND delivery_id=?',[json(r),...lane(),r.deliveryId]);}
  async function deliver(d,signal){
    if(!enabled||paused||fault)fail(503,'NOT_READY');
    const v=C.delivery(d,peer),old=await loadDelivery(d.deliveryId);
    if(old){C.accept(d,old.request,0);return ok(200,JSON.parse(old.receipt));}
    const [same]=await db.query('SELECT delivery_id FROM deliveries WHERE sender=? AND epoch=? AND sequence=?',[...lane(),d.sequence]);
    if(same)fail(409,'SEQUENCE_CONFLICT');
    C.accept(d,null,await lastSequence());
    const [quota]=await db.query('SELECT COUNT(*) AS n,COALESCE(SUM(bytes),0) AS total FROM deliveries');
    if(quota.n>=MAX_RECORDS||quota.total+v.bytes>MAX_BYTES)fail(507,'STORE_FULL');
    if(signal&&signal.aborted)fail(503,'REQUEST_CANCELLED_NOT_STARTED');
    let r=C.receipt(d,randomUUID());
    await commit([statement('INSERT INTO deliveries VALUES(?,?,?,?,?,?,?)',[...lane(),d.deliveryId,d.sequence,v.bytes,v.canonical,json(r)])]);
    // The receipt above is durable before any apply decision. In this T1 adapter
    // the document and final receipt share ONE SQLite transaction, no OS input.
    if(consent()&&!(signal&&signal.aborted)){
      let plan;
      try{plan=C.append(doc,r,d);}catch(e){
        if(e.code!=='DOCUMENT_FULL')throw e;
        r=C.changed(r,'NOT_APPLIED','REJECTED',{errorCode:e.code});await commit([writeReceipt(r)]);
        cacheUnapplied(d,v.bytes);return ok(202,r);
      }
      await commit([writeDoc(plan.doc),writeReceipt(plan.receipt)]);doc=plan.doc;r=plan.receipt;
    }
    // Fresh, durably accepted, definitely not applied. Duplicate requests
    // return above, and failed/uncertain commits throw above.
    if(r.state==='RECEIVED')cacheUnapplied(d,v.bytes);
    return ok(202,r);
  }
  async function undo(id,u,signal){
    if(fault||!enabled)fail(503,'NOT_READY');
    if(!u||!C.id(u.operationId)||u.deliveryId!==id)fail(400,'INVALID_REQUEST');
    const prior=await loadOperation(u.operationId);
    if(prior){if(prior.request!==C.canonical(u))fail(409,'ID_CONFLICT');return ok(200,JSON.parse(prior.result));}
    const row=await loadDelivery(id);if(!row)fail(404,'NOT_FOUND');
    const [q]=await db.query('SELECT COUNT(*) AS n FROM operations');if(q.n>=MAX_RECORDS)fail(507,'STORE_FULL');
    const plan=C.undo(u,JSON.parse(row.receipt),doc,JSON.parse(row.request),consent());
    if(signal&&signal.aborted)fail(503,'REQUEST_CANCELLED_NOT_STARTED');
    const result={version:1,operationId:u.operationId,deliveryId:id,state:plan.receipt.state,revision:plan.receipt.revision,receipt:plan.receipt};
    const steps=[writeReceipt(plan.receipt),statement('INSERT INTO operations VALUES(?,?,?,?,?)',[...lane(),u.operationId,C.canonical(u),json(result)])];
    if(plan.doc)steps.unshift(writeDoc(plan.doc));
    await commit(steps);if(plan.doc)doc=plan.doc;
    if(plan.receipt.state==='CANCELLED'||plan.receipt.state==='UNDONE')buffer.remove(id);
    return ok(200,result);
  }
  function errorResponse(e,requestId){const status=Number.isInteger(e.status)?e.status:503;const code=e.status?e.code:'NOT_READY';return ok(status,{version:1,error:{code,retryable:status===429||status===503,requestId,message:code}});}
  async function route(request){
    try{return await serial(async()=>{
      const q=request.body;C.keys(q,['method','path','senderId','pairingEpoch'],['body']);
      if(!enabled||q.senderId!==peer.senderId||q.pairingEpoch!==peer.pairingEpoch)fail(403,'EPOCH_REVOKED');
      if(typeof q.path!=='string'||q.path.length>150)fail(400,'INVALID_REQUEST');
      if(q.method==='GET'&&Object.prototype.hasOwnProperty.call(q,'body'))fail(400,'INVALID_REQUEST');
      if(q.method==='GET'&&q.path==='/v1/health')return ok(200,{version:1,deviceId:peer.targetDeviceId,senderId:peer.senderId,pairingEpoch:peer.pairingEpoch,receiveReady:enabled&&!paused&&!fault,applyReady:consent(),capabilities:['receive','copy',...(consent()?['controlled-editor']:[])]});
      if(q.method==='POST'&&q.path==='/v1/voice-input/segments')return deliver(q.body,request.signal);
      const m=/^\/v1\/voice-input\/(segments|operations)\/([0-9a-f-]{36})(\/undo)?$/.exec(q.path);
      if(!m||!C.id(m[2]))fail(404,'NOT_FOUND');
      if(q.method==='POST'&&m[1]==='segments'&&m[3]==='/undo')return undo(m[2],q.body,request.signal);
      if(q.method==='GET'&&!m[3]){
        const row=m[1]==='segments'?await loadDelivery(m[2]):await loadOperation(m[2]);
        if(!row)fail(404,'NOT_FOUND');return ok(200,JSON.parse(row.receipt||row.result));
      }
      fail(404,'NOT_FOUND');
    });}catch(e){return errorResponse(e,request.requestId||randomUUID());}
  }
  const getState=()=>({enabled,paused,fault,applyReady:consent(),peer:{...peer},doc:{...doc},voiceBuffer:buffer.summary(),lanEnabled:false});
  async function localEnable(){return serial(()=>{if(fault)fail(503,'NOT_READY');enabled=true;paused=false;consentUntil=0;});}
  async function localPause(){consentUntil=0;paused=true;return serial(()=>{consentUntil=0;paused=true;});}
  async function localBind(){return serial(()=>{if(!enabled||paused||fault)fail(503,'NOT_READY');consentUntil=clock()+30*60*1000;});}
  async function localRevoke(){enabled=false;paused=true;consentUntil=0;return serial(async()=>{enabled=false;paused=true;consentUntil=0;if(fault)fail(503,'NOT_READY');const next={...peer,pairingEpoch:randomUUID()};await commit([statement("UPDATE meta SET value=? WHERE key='peer'",[json(next)])]);peer=next;buffer.clear();});}
  async function localEdit(content,expectedRevision){return serial(async()=>{if(fault||!paused||expectedRevision!==doc.revision)fail(409,'ANCHOR_CONFLICT');if(C.utf8(content).length>1048576)fail(413,'PAYLOAD_TOO_LARGE');const next={...doc,content,revision:doc.revision+1};await commit([writeDoc(next)]);doc=next;});}
  async function configuration(){return serial(async()=>{if(!enabled||fault)fail(503,'NOT_READY');return {peer:{...peer},nextSequence:(await lastSequence())+1};});}
  async function localCopyBuffer(writeText){
    return serial(()=>{
      // An unconfirmed store transaction could have cancelled an entry.
      // Fail closed instead of copying potentially stale recovery text.
      if(fault||closing)fail(503,'NOT_READY');
      if(!buffer.count())fail(409,'VOICE_BUFFER_EMPTY');
      try{return buffer.copy(writeText);}catch(e){fail(503,'VOICE_BUFFER_COPY_FAILED');}
    });
  }
  async function localClearBuffer(){return serial(()=>buffer.clear());}
  async function shutdown(){closing=true;enabled=false;paused=true;consentUntil=0;return serial(()=>{buffer.clear();return db.close();},true);}
  return {initialize,route,getState,localEnable,localPause,localBind,localRevoke,localEdit,configuration,localCopyBuffer,localClearBuffer,shutdown};
}
if(typeof module==='object'&&module.exports)module.exports=createService;else globalThis.VoiceReceiverService=createService;
