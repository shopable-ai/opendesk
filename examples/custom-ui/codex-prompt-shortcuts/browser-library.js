// Domain adapter for the browser manager. It never selects or initializes a library.
(function(root){
  'use strict';
  const failure=code=>Object.assign(new Error(code),{code});
  const ok=fields=>({ok:true,...fields});
  const bad=code=>({ok:false,code});
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const keys=(x,expected)=>object(x)&&Object.keys(x).length===expected.length&&
    expected.every(k=>Object.prototype.hasOwnProperty.call(x,k));
  const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{8,64}$/.test(x);
  const revision=x=>Number.isSafeInteger(x)&&x>=0;
  const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
  const json=x=>JSON.stringify(x,null,2)+'\n';
  const copy=x=>JSON.parse(JSON.stringify(x));
  const bodyKey=x=>x.normalize('NFC').replace(/\r\n?/g,'\n').trim();
  const budget=4194304, previewBudget=262144, maxPrompts=80, maxReceipts=64, maxAdmissions=64, receiptBudget=65536;
  const actions={create:['body','label','name','enabled'],edit:['id','body','label','name','enabled'],
    enable:['id','enabled'],order:['ids'],delete:['id','confirmed'],import:['previewId']};
  const writes=new Set(['mutate','preview','draft','checkpoint','discard','reconcile']);
  const publicCodes=new Set(['INVALID_REQUEST','INVALID_LABEL','UNSUPPORTED_GRAPHEME','INVALID_BACKUP','CAPACITY',
    'NOT_FOUND','CONFLICT','PREVIEW_EXPIRED','OPERATION_MISMATCH','BUSY','LOCKED','UNKNOWN','STORAGE_BLOCKED',
    'SELECTION_CHANGED','DENIED','REVOKED','EXPIRED','AUTH_REQUIRED','FORBIDDEN','READ_ONLY','STALE_GRANT',
    'SLOT_REQUIRED','NOT_COMMITTED','OPERATION_RETIRED']);
  const report=e=>bad(publicCodes.has(e?.code)?e.code:'STORAGE_BLOCKED');
  const invalid=()=>{throw failure('INVALID_REQUEST');};

  // Same SHA-256 implementation as apps/opendesk/assistant/task-runtime.js.
  function sha256(text) {
    const input = new TextEncoder().encode(String(text));
    const bitLength = input.length * 8;
    const total = ((input.length + 9 + 63) >> 6) << 6;
    const data = new Uint8Array(total);
    data.set(input);
    data[input.length] = 0x80;
    const view = new DataView(data.buffer);
    const high = Math.floor(bitLength / 0x100000000);
    const low = bitLength >>> 0;
    view.setUint32(total - 8, high);
    view.setUint32(total - 4, low);
    const k = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
    const w = new Uint32Array(64);
    const rotr = (v,n) => (v >>> n) | (v << (32-n));
    for (let offset=0; offset<total; offset+=64) {
      for (let i=0;i<16;i++) w[i]=view.getUint32(offset+i*4);
      for (let i=16;i<64;i++) {
        const s0=(rotr(w[i-15],7)^rotr(w[i-15],18)^(w[i-15]>>>3))>>>0;
        const s1=(rotr(w[i-2],17)^rotr(w[i-2],19)^(w[i-2]>>>10))>>>0;
        w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;
      }
      let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
      for (let i=0;i<64;i++) {
        const s1=(rotr(e,6)^rotr(e,11)^rotr(e,25))>>>0;
        const ch=((e&f)^((~e)&g))>>>0;
        const t1=(h+s1+ch+k[i]+w[i])>>>0;
        const s0=(rotr(a,2)^rotr(a,13)^rotr(a,22))>>>0;
        const maj=((a&b)^(a&c)^(b&c))>>>0;
        const t2=(s0+maj)>>>0;
        h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
      }
      h0=(h0+a)>>>0;h1=(h1+b)>>>0;h2=(h2+c)>>>0;h3=(h3+d)>>>0;
      h4=(h4+e)>>>0;h5=(h5+f)>>>0;h6=(h6+g)>>>0;h7=(h7+h)>>>0;
    }
    return [h0,h1,h2,h3,h4,h5,h6,h7].map(v => v.toString(16).padStart(8,'0')).join('');
  }

  // storage extends the existing initialize() receipt with verified, validateLabel,
  // importBackup, exportBackup and acquire (the existing library.lock's acquire).
  // The caller holds sessionLease until browser/toolbar work is drained. validateSelection
  // must synchronously positively attest the fixed directory/fixture, before any I/O.
  // readCurrent is the host's verified document. retire synchronously disables old
  // buttons and may return its hide promise. prepareProjection stages the document
  // off screen and returns a callback to reveal it after disk and lock verification.
  // The auth coordinator exclusively binds/reuses slots and performs final HTTP handoff.
  // ctx.fence(fn) synchronously rechecks the grant. ctx.replace(fn) runs the
  // final library replacement under the write-only fence, with a synchronous fn.
  function create({file,libraryDir,storage,readCurrent,retire,prepareProjection,validateSelection,presentation,File=root.File}={}){
    if(typeof libraryDir!=='string'||!path.isAbsolute(libraryDir)||path.normalize(libraryDir)!==libraryDir||
        file!==File.join(libraryDir,'library.json')||storage?.dir!==libraryDir||storage.file!==file||
        storage.lockPath!==File.join(libraryDir,'library.lock')||!storage.sessionLease||
        [storage.acquire,storage.verified,storage.validateLabel,storage.importBackup,storage.exportBackup,
          readCurrent,retire,prepareProjection,validateSelection].some(fn=>typeof fn!=='function'))
      throw failure('STORAGE_CONTRACT');
    const recovery=File.join(libraryDir,'browser-recovery');
    const pendingFile=File.join(recovery,'pending.json');
    const historyFile=File.join(recovery,'receipts.json');
    const established=File.join(libraryDir,'browser-library-established.json');
    const establishedText=json({schemaVersion:1});
    const absentHash=sha256(''); // An empty file is invalid JSON; it cannot stand for absence.
    const previews=new Map(),observations=new Map();
    let base=null,busy=false,storageBlocked=false,projectionFailed=false,confirmedProjection=false;
    const publicationLeases=new Set();
    let projectionClosed=false,activeWork=null;
    const allowsProjection=()=>confirmedProjection&&!storageBlocked&&!projectionFailed;
    let virgin=storage.status==='unmaterialized';
    const {verified,validateLabel,importBackup,exportBackup}=storage;
    const emptyDocument=virgin?verified(copy(storage.data)):null;
    const draftFile=slot=>File.join(recovery,'slot-'+slot+'.json');
    const nextId=()=>crypto.randomUUID();
    const view=value=>({revision:value.revision,prompts:value.prompts.map(({id,body,name,label,enabled,order})=>
      ({id,body,name,label,enabled,order,basis:sha256(json([id,body,name,label,enabled]))}))});
    function check(){
      let selected;
      try{selected=validateSelection();}catch(_){throw failure('SELECTION_CHANGED');}
      if(selected!==true)throw failure('SELECTION_CHANGED');
    }
    function stat(target,type){
      check();
      const info=File.stat(target);
      if(info&&(info.type!==type||File.realPath(target)!==target))throw failure('STORAGE_BLOCKED');
      return info;
    }
    function read(target,optional=false,max=budget){
      if(!stat(target,'file')){
        if(optional)return null;
        throw failure('STORAGE_BLOCKED');
      }
      const handle=File.open(target,'r');
      try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(handle.readBytes(max));}
      finally{handle.close();}
    }
    function recoveryExists(){return !!stat(recovery,'directory');}
    function ensureRecovery(){
      if(!recoveryExists())File.ensureDir(recovery);
      if(!recoveryExists())throw failure('STORAGE_BLOCKED');
    }
    function record(target,max,versions=[1]){
      if(!recoveryExists())return null;
      const raw=read(target,true,max);
      if(raw===null)return null;
      const value=JSON.parse(raw);
      if(!object(value)||!versions.includes(value.schemaVersion))throw failure('STORAGE_BLOCKED');
      return value;
    }
    function writeNew(target,text){
      check();
      if(new TextEncoder().encode(text).byteLength>budget)throw failure('CAPACITY');
      File.writeNew(target,text);
      if(read(target)!==text)throw failure('STORAGE_BLOCKED');
    }
    function remove(target){
      if(stat(target,'file'))File.remove(target);
    }
    function stage(dir,text){
      const target=File.join(dir,'.browser-stage-'+nextId());
      // On a write/readback failure, a private unreferenced stage cannot be adopted.
      writeNew(target,text);
      return target;
    }
    function cleanStage(target){
      if(target)try{remove(target);}catch(_){} // Never delete the business file.
    }
    function disk(){
      const raw=read(file,true);
      if(raw===null){
        if(!virgin||stat(established,'file'))throw failure('STORAGE_BLOCKED');
        return {hash:absentHash,value:copy(emptyDocument)};
      }
      const value=verified(JSON.parse(raw.replace(/^\uFEFF/,'')));
      return {hash:sha256(raw),value};
    }
    // Under library.lock and after disk readback, before discarding the intent.
    function establish(){
      if(!stat(established,'file')){
        const temp=stage(libraryDir,establishedText);
        try{check();File.move(temp,established);}
        finally{cleanStage(temp);}
      }
      if(read(established,false,128)!==establishedText)throw failure('STORAGE_BLOCKED');
      virgin=false;
    }
    function sameDocument(a,b){return JSON.stringify(a)===JSON.stringify(b);}
    function matchCurrent(observed){
      const knownProjectionFailure=projectionFailed&&base?.hash===observed.hash;
      if((!knownProjectionFailure&&!sameDocument(verified(readCurrent()),observed.value))||
          (base&&observed.value.revision<=base.revision&&observed.hash!==base.hash))
        throw failure('CONFLICT');
      base={hash:observed.hash,revision:observed.value.revision};
      return observed;
    }
    function acquire(){
      check();
      // Check the canonical lock path even though storage owns the lock protocol.
      stat(storage.lockPath,'file');
      try{return storage.acquire();}
      catch(e){if(e?.code!=='LOCKED')storageBlocked=true;throw e;}
    }
    function closeLease(lease){
      try{lease.close();}
      catch(_){storageBlocked=true;throw failure('STORAGE_BLOCKED');}
    }
    function withLease(fn){
      const lease=acquire();
      try{return fn();}finally{closeLease(lease);}
    }
    async function withAsyncLease(fn,beforeRelease){
      const lease=acquire();
      try{return await fn();}
      finally{
        try{await beforeRelease();}
        catch(e){
          storageBlocked=true;
          lease.abandon();
          throw e;
        }
        closeLease(lease);
      }
    }
    async function checkpoint(ctx,name,code){
      if(ctx?.checkpoint&&!await ctx.checkpoint(name))throw failure(code);
    }
    async function replace(ctx,fn){
      let callbackError;
      const replaced=await ctx.replace(()=>{
        // The native bridge reports only a boolean. Retain the callback's
        // code locally and only expose it through the mutation's fixed allowlist.
        try{check();fn();}catch(e){callbackError=e;throw e;}
      });
      if(!replaced)throw callbackError||failure('DENIED');
    }
    function fence(ctx,fn){
      if(typeof ctx?.fence!=='function')throw failure('DENIED');
      let live=true,ran=false,value;
      try{
        ctx.fence(()=>{
          if(!live||ran)throw failure('DENIED');
          ran=true;check();value=fn();return value;
        });
        if(!ran)throw failure('DENIED');
        return value;
      }finally{live=false;}
    }
    function pending(){
      const value=record(pendingFile,8192);
      if(!value)return null;
      if(!keys(value,['schemaVersion','slot','operationId','requestHash','before','after','revision','at'])||
          (value.slot!==null&&!id(value.slot))||!id(value.operationId)||![value.requestHash,value.before,value.after].every(hex)||
          value.before===value.after||!revision(value.revision)||value.revision===0||!revision(value.at))
        throw failure('STORAGE_BLOCKED');
      return value;
    }
    function validReceipt(entry){
      if(!keys(entry,['slot','operationId','requestHash','at','baseRevision','result'])||(entry.slot!==null&&!id(entry.slot))||
          !id(entry.operationId)||!hex(entry.requestHash)||!revision(entry.at)||!revision(entry.baseRevision))return false;
      const r=entry.result;
      if(r?.ok===true)return keys(r,r.code===undefined?['ok','revision']:['ok','revision','code'])&&
        revision(r.revision)&&r.revision===entry.baseRevision+(r.code==='UNCHANGED'?0:1)&&
        (r.code===undefined||['UNCHANGED','SAVED_PROJECTION_FAILED','SAVED_STORAGE_BLOCKED'].includes(r.code));
      return r?.ok===false&&keys(r,['ok','code'])&&publicCodes.has(r.code);
    }
    function history(){
      const h=record(historyFile,receiptBudget,[1,2,3]);
      const blank={schemaVersion:3,sequence:0,key:null,admissions:[],entries:[]};
      if(!h)return blank;
      if(!Array.isArray(h.entries)||h.entries.length>maxReceipts||!h.entries.every(validReceipt)||
          new Set(h.entries.map(r=>r.operationId)).size!==h.entries.length)throw failure('STORAGE_BLOCKED');
      if(h.schemaVersion===1){
        if(!keys(h,['schemaVersion','floor','entries'])||(h.floor!==null&&!revision(h.floor)))
          throw failure('STORAGE_BLOCKED');
        // Old IDs remain readable while retained, but cannot acquire admission.
        return {...blank,entries:h.entries};
      }
      if(!revision(h.sequence)||(h.sequence===0?h.key!==null:!hex(h.key)))throw failure('STORAGE_BLOCKED');
      if(h.schemaVersion===2){
        if(!keys(h,['schemaVersion','sequence','key','slot','active','entries'])||
            (h.sequence===0?h.slot!==null||h.active!==false:!id(h.slot)||typeof h.active!=='boolean'))
          throw failure('STORAGE_BLOCKED');
        return {...blank,sequence:h.sequence,key:h.key,entries:h.entries,
          admissions:h.sequence?[{slot:h.slot,sequence:h.sequence,active:h.active}]:[]};
      }
      if(!keys(h,['schemaVersion','sequence','key','admissions','entries'])||!Array.isArray(h.admissions)||
          h.admissions.length>maxAdmissions||(h.admissions[h.admissions.length-1]?.sequence??0)!==h.sequence||
          !h.admissions.every((row,i)=>keys(row,['slot','sequence','active'])&&id(row.slot)&&
            revision(row.sequence)&&row.sequence>(h.admissions[i-1]?.sequence??0)&&typeof row.active==='boolean')||
          new Set(h.admissions.map(row=>row.slot)).size!==h.admissions.length)throw failure('STORAGE_BLOCKED');
      return h;
    }
    // The key scopes tickets to their original slots without keeping an issuance
    // list. The durable sequence, independent of CAS revision, fences replays.
    function ticket(h,slot,sequence=h.sequence){
      return 'g'+sequence+'_'+sha256(JSON.stringify([sequence,slot,h.key])).slice(0,32);
    }
    function issued(h,slot,operationId){
      const match=/^g([1-9][0-9]{0,15})_[a-f0-9]{32}$/.exec(operationId);
      const seq=match?Number(match[1]):0;
      return !!h.key&&revision(seq)&&seq>0&&seq<=h.sequence&&ticket(h,slot,seq)===operationId;
    }
    function liveAdmission(h,slot,operationId){
      return h.admissions.find(row=>row.active&&row.slot===slot&&operationId===ticket(h,slot,row.sequence));
    }
    function prepare(body,ctx,slot){
      if(!keys(body,['action']))invalid();
      return withLease(()=>{
        writable();
        const h=history();
        if(!revision(h.sequence+1))throw failure('CAPACITY');
        h.key??=sha256(nextId()+nextId());
        h.sequence++;
        h.admissions=h.admissions.filter(row=>row.slot!==slot);
        h.admissions.push({slot,sequence:h.sequence,active:true});
        // Evict the oldest recent slot at capacity, without permitting old
        // tickets to reenter. The high water mark and terminal records remain.
        if(h.admissions.length>maxAdmissions)h.admissions.shift();
        return fence(ctx,()=>{
          saveHistory(h);
          return ok({operationId:ticket(h,slot)});
        });
      });
    }
    function saveHistory(h){
      ensureRecovery();
      const text=json(h);
      if(new TextEncoder().encode(text).byteLength>receiptBudget)throw failure('STORAGE_BLOCKED');
      const temp=stage(recovery,text);
      try{check();File.move(temp,historyFile);}
      finally{cleanStage(temp);}
      if(read(historyFile,false,receiptBudget)!==text)throw failure('STORAGE_BLOCKED');
    }
    function summary(result){
      return result.ok?ok({revision:result.revision,...(result.code?{code:result.code}:{})}):bad(result.code);
    }
    function availability(result){
      // Readiness is live state. A receipt must still say what happened to
      // its own operation, even when a later recovery is required or succeeds.
      const status=storageBlocked?'storage_blocked':projectionFailed?'projection_failed':null;
      return status?{...result,availability:status}:result;
    }
    function receiptReply(entry){
      const {operationId,result}=entry;
      return result.ok?{ok:true,revision:result.revision,operationId,...(result.code==='UNCHANGED'?{code:result.code}:{})}:
        {ok:false,code:'NOT_COMMITTED',operationId,...(result.code==='NOT_COMMITTED'?{}:{reason:result.code})};
    }
    function migrateReceipts(currentRevision){
      if(!recoveryExists())return;
      check();
      const names=File.listDir(recovery).filter(name=>/^receipt-[a-f0-9]{64}[.]json$/.test(name));
      const h=history(),byId=new Map(h.entries.map(r=>[r.operationId,r]));
      if(!names.length)return;
      const migrated=[];
      for(const name of names){
        const entry=record(File.join(recovery,name));
        if(!keys(entry,['schemaVersion','slot','operationId','requestHash','at','result'])||!id(entry.operationId)||
            name!=='receipt-'+sha256(entry.operationId)+'.json'||!object(entry.result)||
            typeof entry.result.ok!=='boolean')throw failure('STORAGE_BLOCKED');
        const {slot,operationId,requestHash,at,result}=entry;
        const baseRevision=result.ok?result.revision-(result.code==='UNCHANGED'?0:1):currentRevision;
        const safe={slot,operationId,requestHash,at,baseRevision,result:summary(result)};
        if(!validReceipt(safe))throw failure('STORAGE_BLOCKED');
        const prior=byId.get(operationId);
        if(prior){
          if(prior.slot!==slot||prior.requestHash!==requestHash)throw failure('STORAGE_BLOCKED');
        }else migrated.push(safe);
      }
      // Timestamps only order this one-time import; they never govern admission.
      migrated.sort((a,b)=>a.at-b.at);
      h.entries=[...migrated,...h.entries].slice(-maxReceipts);
      saveHistory(h);
      for(const name of names)remove(File.join(recovery,name));
    }
    function terminal(intent,result){
      const {slot,operationId,requestHash,at}=intent;
      const h=history(),prior=h.entries.find(r=>r.operationId===operationId);
      if(prior){
        if(prior.slot!==slot||prior.requestHash!==requestHash)throw failure('STORAGE_BLOCKED');
        return prior;
      }
      const outcome=result.ok?ok({revision:result.revision,...(result.code==='UNCHANGED'?{code:result.code}:{})}):bad(result.code);
      const entry={slot,operationId,requestHash,at,baseRevision:intent.revision-1,result:outcome};
      if(!validReceipt(entry))throw failure('STORAGE_BLOCKED');
      h.entries.push(entry);
      if(h.entries.length>maxReceipts)h.entries.shift();
      saveHistory(h);
      return entry;
    }
    function assertWritable(){ // Caller already holds library.lock for native writes.
      if(busy)throw failure('BUSY');
      if(storageBlocked||projectionFailed)throw failure('STORAGE_BLOCKED');
      if(pending())throw failure('UNKNOWN');
      matchCurrent(disk());
    }
    function writable(){
      if(storageBlocked)throw failure('STORAGE_BLOCKED');
      if(pending())throw failure('UNKNOWN');
    }
    function draftFields(value,partial=false){
      const {body,label,name,enabled}=value;
      if(typeof body!=='string'||body.length>8192||(!partial&&!body.trim())||body.includes('\0')||
          typeof label!=='string'||label.length>16||label.includes('\0')||typeof name!=='string'||
          name.length>60||name.includes('\0')||typeof enabled!=='boolean')invalid();
      if(!partial&&label)validateLabel(label);
      return {body,label,name,enabled};
    }
    function readDraft(slot){
      const entry=record(draftFile(slot),131072,[1,2]);
      if(!entry)return {generation:0,updatedAt:null,draft:null};
      if(!keys(entry,['schemaVersion','slot','generation','updatedAt','draft'])||entry.slot!==slot||
          !revision(entry.generation)||!revision(entry.updatedAt)||(entry.generation===0&&entry.draft!==null))
        throw failure('STORAGE_BLOCKED');
      let d=entry.draft;
      if(d!==null){
        const fields=['revision','id','body','label','name','enabled'];
        if(!keys(d,entry.schemaVersion===2?[...fields,'basis']:fields)||!revision(d.revision)||
            (d.id!==null&&!id(d.id))||(entry.schemaVersion===2&&d.basis!==null&&
              (d.id===null||!hex(d.basis))))throw failure('STORAGE_BLOCKED');
        draftFields(d,true);
        if(entry.schemaVersion===1)d={...d,basis:null};
      }
      return {generation:entry.generation,updatedAt:entry.updatedAt,draft:d};
    }
    function changeDraft(op,body,ctx,slot){
      return withLease(()=>{
        writable();
        let draft=null;
        if(op==='checkpoint'){
          const fields=['revision','id','body','label','name','enabled'];
          const basis=body.basis??null;
          if((!keys(body,fields)&&!keys(body,[...fields,'basis']))||!revision(body.revision)||
              (body.id!==null&&!id(body.id))||(basis!==null&&(body.id===null||!hex(basis))))invalid();
          const observed=matchCurrent(disk());
          if(body.revision>observed.value.revision)throw failure('CONFLICT');
          if(body.id&&body.revision===observed.value.revision&&!observed.value.prompts.some(p=>p.id===body.id))
            throw failure('NOT_FOUND');
          draft={revision:body.revision,id:body.id,...draftFields(body,true),basis};
        }
        const generation=readDraft(slot).generation+1,updatedAt=Date.now();
        if(!revision(generation))throw failure('STORAGE_BLOCKED');
        const target=draftFile(slot),text=json({schemaVersion:2,slot,generation,updatedAt,draft});
        // No persistent draft artifacts at all until this grant crosses its fence.
        return fence(ctx,()=>{
          ensureRecovery();
          const temp=stage(recovery,text);
          try{File.move(temp,target);}
          finally{cleanStage(temp);}
          if(read(target)!==text)throw failure('STORAGE_BLOCKED');
          previews.delete(slot);
          return ok({generation,updatedAt,draft});
        });
      });
    }
    function preview(body,ctx,slot){
      if(!keys(body,['revision','text'])||!revision(body.revision)||typeof body.text!=='string'||
          body.text.length>previewBudget||new TextEncoder().encode(body.text).byteLength>previewBudget)invalid();
      const observed=matchCurrent(disk());
      if(body.revision!==observed.value.revision)throw failure('CONFLICT');
      let parsed;
      try{parsed=importBackup(JSON.parse(body.text.replace(/^\uFEFF/,'')));}
      catch(e){throw failure(e?.code==='UNSUPPORTED_GRAPHEME'?e.code:'INVALID_BACKUP');}
      const seen=new Set(observed.value.prompts.map(p=>bodyKey(p.body))), additions=[];
      const usedIds=new Set(observed.value.prompts.map(p=>p.id));
      for(const p of parsed.prompts){
        const key=bodyKey(p.body);
        if(seen.has(key))continue;
        seen.add(key);
        const newId=nextId();
        if(usedIds.has(newId))throw failure('STORAGE_BLOCKED');
        usedIds.add(newId);additions.push({...p,id:newId});
      }
      if(observed.value.prompts.length+additions.length>maxPrompts)throw failure('CAPACITY');
      const previewId=nextId(),generation=readDraft(slot).generation;
      return fence(ctx,()=>{
        const now=Date.now();
        for(const [key,saved] of previews)if(saved.expires<=now)previews.delete(key);
        if(!previews.has(slot)&&previews.size>=32)throw failure('BUSY');
        previews.set(slot,{previewId,revision:body.revision,hash:observed.hash,generation,additions,expires:now+300000});
        return ok({previewId,added:additions.length,duplicates:parsed.prompts.length-additions.length,
          downgraded:parsed.images.length});
      });
    }
    function proposal(body){
      if(!object(body)||typeof body.action!=='string'||!Object.prototype.hasOwnProperty.call(actions,body.action)||
          !keys(body,['operationId','revision','action',...actions[body.action]])||!id(body.operationId)||
          !revision(body.revision))invalid();
      const action=body.action;
      const fields=['create','edit'].includes(action)?draftFields(body):{};
      if(['edit','enable','delete'].includes(action)&&!id(body.id))invalid();
      if(action==='enable'&&typeof body.enabled!=='boolean')invalid();
      if(action==='delete'&&body.confirmed!==true)invalid();
      if(action==='order'&&(!Array.isArray(body.ids)||body.ids.length>maxPrompts||!body.ids.every(id)||
          new Set(body.ids).size!==body.ids.length))invalid();
      if(action==='import'&&!id(body.previewId))invalid();
      const canonical=[body.revision,action,...actions[action].map(k=>body[k])];
      return {action,fields,requestHash:sha256(JSON.stringify(canonical))};
    }
    function apply(next,body,action,fields,observed,slot){
      const list=next.prompts;
      const index=body.id===undefined?-1:list.findIndex(p=>p.id===body.id);
      if(['edit','enable','delete'].includes(action)&&index===-1)throw failure('NOT_FOUND');
      if(action==='create'){
        if(list.length>=maxPrompts)throw failure('CAPACITY');
        list.push({id:nextId(),...fields});
      }else if(action==='edit')Object.assign(list[index],fields);
      else if(action==='enable')list[index].enabled=body.enabled;
      else if(action==='order'){
        const byId=new Map(list.map(p=>[p.id,p]));
        if(body.ids.length!==list.length||body.ids.some(x=>!byId.has(x)))invalid();
        next.prompts=body.ids.map(x=>byId.get(x));
      }else if(action==='delete')list.splice(index,1);
      else if(action==='import'){
        const saved=previews.get(slot);
        if(!saved||saved.previewId!==body.previewId||saved.revision!==body.revision||saved.hash!==observed.hash||
            saved.generation!==readDraft(slot).generation||saved.expires<=Date.now())throw failure('PREVIEW_EXPIRED');
        list.push(...saved.additions);
      }
      return verified(next);
    }
    function disable(){
      confirmedProjection=false;
      // Turn a failed async hide into data for the projection path, not an
      // unhandled rejection while the synchronous replacement is in progress.
      try{return Promise.resolve(retire()).then(()=>true,()=>false);}
      catch(_){return Promise.resolve(false);}
    }
    function projectionUnavailable(){projectionFailed=true;return disable();}
    async function stageProjection(value,hidden,ctx){
      const canProject=await hidden;
      try{
        check();
        if(!canProject)throw failure('STORAGE_BLOCKED');
        await checkpoint(ctx,'projection','STORAGE_BLOCKED');
        const reveal=await prepareProjection(copy(value));
        if(typeof reveal!=='function')throw failure('STORAGE_BLOCKED');
        return reveal;
      }catch(_){
        projectionFailed=true;
        try{await disable();}catch(_){}
      }
      return null;
    }
    function checkProjection(hash,revision){
      const latest=disk();
      if(latest.hash!==hash||latest.value.revision!==revision)throw failure('UNKNOWN');
      check();
    }
    function verifyProjection(hash,revision,dispatch){
      let checking=false,entered=false;
      try{
        return withLease(()=>{
          checking=true;
          checkProjection(hash,revision);
          // Keep the shared writer lock through the synchronous input dispatch.
          entered=true;
          return dispatch();
        });
      }catch(e){
        // A contending writer has not proved the projection stale. Refuse this
        // click without interfering with its in-flight commit or projection.
        const contended=!checking&&e?.code==='LOCKED'&&!storageBlocked;
        if(storageBlocked||(!entered&&!contended))void projectionUnavailable();
        if(entered)throw e;
        throw failure(contended?'ACTION_LIBRARY_BUSY':'STALE_PROJECTION');
      }
    }
    function releasePublication(lease){
      if(publicationLeases.delete(lease))closeLease(lease);
    }
    function closeProjection(){
      projectionClosed=true;
      // The caller has observed the close of every owned native window.
      for(const lease of publicationLeases)releasePublication(lease);
    }
    async function publishProjection(hash,revision,publish,conceal){
      if(projectionClosed)throw failure('PROJECTION_UNVERIFIED');
      const lease=acquire();
      publicationLeases.add(lease);
      try{checkProjection(hash,revision);}
      catch(e){releasePublication(lease);throw e;}
      let timedOut=false,timer;
      const limit=new Promise((_,reject)=>{
        timer=setTimeout(()=>{timedOut=true;reject(failure('PROJECTION_TIMEOUT'));},2500);
      });
      const publication=(async()=>{
        try{
          await publish();
          if(timedOut)throw failure('PROJECTION_UNVERIFIED');
        }catch(e){
          // A missing or failed ack can leave a visible panel. Do not let a
          // writer overtake it. A timeout returns to the caller, retaining the
          // lease until ordered concealment or an acknowledged native close.
          if(!projectionClosed){
            try{await conceal();}
            catch(_){storageBlocked=true;throw e;}
          }
          releasePublication(lease);
          throw e;
        }
        releasePublication(lease);
      })();
      try{await Promise.race([publication,limit]);}
      finally{clearTimeout(timer);}
    }
    async function revealProjection(reveal,hash,revision){
      try{
        await reveal({dispatch:run=>verifyProjection(hash,revision,run),
          show:(publish,conceal)=>publishProjection(hash,revision,publish,conceal)});
        projectionFailed=false;
        confirmedProjection=true;
      }catch(e){
        const retirement=projectionUnavailable();
        if(e?.code!=='PROJECTION_TIMEOUT')await retirement;
      }
    }
    const projectionCode=()=>projectionFailed?'SAVED_PROJECTION_FAILED':undefined;
    function reportProjection(result){
      const code=projectionCode();
      return result.ok&&code?{...result,code}:result;
    }
    function finalize(intent,result){
      const finished=terminal(intent,result);
      remove(pendingFile);
      return finished;
    }
    async function mutate(body,ctx,slot,nativeChange){
      const native=slot===null;
      const {action,fields,requestHash}=native?{requestHash:sha256(body.operationId)}:proposal(body);
      let intent,intentVerified=false,entered=false,confirmed,hidden,temp;
      let result;
      try{
        result=await withAsyncLease(async()=>{
          const h=history(),prior=native?null:h.entries.find(r=>r.operationId===body.operationId);
          if(prior){
            if(prior.slot!==slot||prior.requestHash!==requestHash)throw failure('OPERATION_MISMATCH');
            return receiptReply(prior);
          }
          writable();
          if(!native){
            const admitted=liveAdmission(h,slot,body.operationId);
            if(!admitted)throw failure('OPERATION_RETIRED');
            // Consume before CAS or staging. A crash before the intent leaves
            // an unavailable outcome, but this ID can never enter again.
            admitted.active=false;
            fence(ctx,()=>saveHistory(h));
          }
          const observed=matchCurrent(disk());
          const currentRevision=observed.value.revision;
          let next;
          if(native){
            next=copy(observed.value);
            try{if(typeof nativeChange(next)?.then==='function')invalid();}
            catch(e){throw Object.assign(failure('NATIVE_CHANGE'),{cause:e});}
            next=verified(next);
          }else{
            const seen=observations.get(slot);
            if(body.revision!==currentRevision||
                (seen?.revision===body.revision&&seen.hash!==observed.hash))throw failure('CONFLICT');
            next=apply(copy(observed.value),body,action,fields,observed,slot);
          }
          const identity={schemaVersion:1,slot,operationId:body.operationId,requestHash,at:Date.now()};
          if(sameDocument(next,observed.value)){
            const reply=ok({...view(next),code:'UNCHANGED'});
            fence(ctx,()=>{if(!native)terminal({...identity,revision:currentRevision+1},reply);});
            if(action==='import')previews.delete(slot);
            return reply;
          }
          if(!revision(next.revision+1))throw failure('CAPACITY');
          next.revision++;
          const text=json(next);
          temp=stage(libraryDir,text);
          ensureRecovery();
          intent={...identity,before:observed.hash,after:sha256(text),revision:next.revision};
          writeNew(pendingFile,json(intent));
          intentVerified=true;
          try{
            if(ctx.checkpoint)await checkpoint(ctx,'intent-readback','NOT_COMMITTED');
            hidden=disable();
            if(!await hidden)throw failure('STORAGE_BLOCKED');
            const commit=()=>{
              // Compare the raw on-disk digest again after preparing the intent.
              if(disk().hash!==intent.before)throw failure('CONFLICT');
              entered=true;
              File.move(temp,file);
            };
            if(ctx.replace)await replace(ctx,commit);
            else fence(ctx,commit);
          }catch(e){
            if(entered)throw e;
            const reply=publicCodes.has(e?.code)?bad(e.code):bad('NOT_COMMITTED');
            finalize(intent,reply);
            return reply;
          }
          if(action==='import')previews.delete(slot);
          // Replacement is synchronous inside the grant fence. Finish hiding
          // the retired panel before readback, without releasing library.lock.
          await hidden;
          await checkpoint(ctx,'after-replace-before-readback','UNKNOWN');
          const readback=disk();
          if(readback.hash!==intent.after||readback.value.revision!==intent.revision)throw failure('UNKNOWN');
          confirmed=readback.value;
          establish();
          base={hash:readback.hash,revision:confirmed.revision};
          return null;
        },async()=>{if(confirmed)await checkpoint(ctx,'lock-release','STORAGE_BLOCKED');});
      }catch(e){
        if(confirmed){storageBlocked=true;if(!hidden)await disable();
          return delivery(ctx,ok({...view(confirmed),code:'SAVED_STORAGE_BLOCKED'}));}
        if(entered||intentVerified){if(!hidden)await disable();return delivery(ctx,bad('UNKNOWN'));}
        if(intent){storageBlocked=true;await disable();return delivery(ctx,bad('NOT_COMMITTED'));}
        if(storageBlocked||e?.code==='STORAGE_BLOCKED'){storageBlocked=true;await disable();}
        throw e;
      }finally{cleanStage(temp);}
      if(result!==null){
        if(hidden){
          const observed=readCurrent();
          const reveal=await stageProjection(observed,hidden,ctx);
          if(reveal&&intent)await revealProjection(reveal,intent.before,observed.revision);
        }
        return delivery(ctx,result);
      }
      const reveal=await stageProjection(confirmed,hidden,ctx);
      const response=ok(view(confirmed));
      try{
        result=withLease(()=>{
          const latest=disk();
          if(latest.hash!==intent.after||latest.value.revision!==intent.revision)throw failure('UNKNOWN');
          finalize(intent,response);
          return response;
        });
      }catch(e){
        storageBlocked=true;
        try{await disable();}catch(_){}
        return delivery(ctx,e?.code==='UNKNOWN'?bad('UNKNOWN'):
          ok({...view(confirmed),code:'SAVED_STORAGE_BLOCKED'}));
      }
      if(reveal)await revealProjection(reveal,intent.after,intent.revision);
      if(!native)observations.set(slot,base);
      return delivery(ctx,storageBlocked?{...result,code:'SAVED_STORAGE_BLOCKED'}:reportProjection(result));
    }
    // The Go HTTP service revalidates the grant at transport handoff. A second
    // try-lock here could turn a confirmed save into a misleading BUSY reply.
    function delivery(ctx,result){
      const reply=availability(result);
      return ctx.transportOwnsDelivery?reply:fence(ctx,()=>reply);
    }
    // The guard is a synchronous host predicate, evaluated before I/O and again
    // at the replacement fence. After replacement, disk readback determines the outcome.
    async function persistNative(change,guard){
      try{
        if(typeof change!=='function'||typeof guard!=='function')invalid();
        const ctx={transportOwnsDelivery:true,fence(fn){if(guard()!==true)throw failure('DENIED');return fn();}};
        return summary(await serial(()=>{
          fence(ctx,()=>undefined);
          return mutate({operationId:nextId()},ctx,null,change);
        }));
      }catch(e){if(e?.code==='NATIVE_CHANGE')throw e.cause;return report(e);}
    }
    function persistSettings(change,guard){
      return persistNative(next=>{const settings=change(next.settings);if(settings!==undefined)next.settings=settings;},guard);
    }
    async function settle(ctx,slot,operationId){
      // No path in reconciliation invokes a business replacement.
      let intent,observed,committed=false,hidden;
      try{
        const immediate=withLease(()=>{
          intent=pending();
          if(ctx&&(!intent||intent.slot!==slot||intent.operationId!==operationId)){
            const otherIntent=!!intent;
            intent=null;
            const h=history();
            const saved=h.entries.find(r=>r.operationId===operationId);
            if(saved)return saved.slot===slot?receiptReply(saved):bad('UNKNOWN');
            if(otherIntent||!issued(h,slot,operationId))return bad('UNKNOWN');
            // A lost request may still arrive. Retire a live ticket durably
            // before letting the page leave its unknown-outcome barrier.
            const admitted=liveAdmission(h,slot,operationId);
            if(admitted){
              admitted.active=false;
              fence(ctx,()=>saveHistory(h));
            }
            return {ok:false,code:'OUTCOME_UNAVAILABLE',operationId};
          }
          if(intent)hidden=ctx?fence(ctx,disable):disable();
          observed=disk();
          if(!ctx)migrateReceipts(observed.value.revision);
          if(!intent)return null;
          if(observed.hash===intent.after&&observed.value.revision===intent.revision){
            establish();
            committed=true;
          }
          else if(observed.hash!==intent.before||observed.value.revision!==intent.revision-1)
            throw failure('UNKNOWN');
          return null;
        });
        if(immediate!==null)return delivery(ctx,immediate);
        const previouslyObserved=base!==null;
        base={hash:observed.hash,revision:observed.value.revision};
        const needsProjection=intent||projectionFailed||storageBlocked||(previouslyObserved&&!confirmedProjection)||
          !sameDocument(verified(readCurrent()),observed.value);
        const reveal=needsProjection?await stageProjection(observed.value,hidden||disable(),ctx):null;
        const result=withLease(()=>{
          const latest=disk();
          if(latest.hash!==observed.hash||latest.value.revision!==observed.value.revision)throw failure('UNKNOWN');
          if(!intent)return ok({revision:observed.value.revision});
          const reply=committed?ok({revision:observed.value.revision}):bad('NOT_COMMITTED');
          const saved=finalize(intent,reply);
          return ctx?receiptReply(saved):reply;
        });
        storageBlocked=false;
        if(reveal)await revealProjection(reveal,observed.hash,observed.value.revision);
        else if(!needsProjection)confirmedProjection=true;
        const code=storageBlocked?'STORAGE_BLOCKED':projectionCode();
        return ctx?delivery(ctx,result):intent?
          ok({revision:observed.value.revision,resolution:committed?'committed':'not_committed',...(code?{code}:{})}):
          code?{...result,code}:result;
      }catch(e){
        if(!ctx||intent){
          try{await disable();}catch(_){}
          if(e?.code==='STORAGE_BLOCKED')storageBlocked=true;
        }
        if(intent&&['STORAGE_BLOCKED','CAPACITY'].includes(e?.code))return ctx?delivery(ctx,bad('UNKNOWN')):bad('UNKNOWN');
        throw e;
      }
    }
    async function serial(fn){
      if(busy)throw failure('BUSY');
      busy=true;
      activeWork=Promise.resolve().then(fn);
      try{return await activeWork;}finally{busy=false;activeWork=null;}
    }
    async function dispatch(op,body,ctx){
      try{
        if(!object(body))invalid();
        if(typeof ctx?.fence!=='function')throw failure('DENIED');
        const slot=ctx.slot;
        if(writes.has(op)){
          if(ctx.permission!==undefined&&ctx.permission!=='write')throw failure('READ_ONLY');
          if(!id(slot))throw failure('SLOT_REQUIRED');
        }
        if(!['mutate','preview','checkpoint','reconcile'].includes(op)&&!keys(body,[]))invalid();
        fence(ctx,()=>undefined);
        if(op==='presentation'||op==='refreshPresentation'){
          if(!presentation)throw failure('STORAGE_BLOCKED');
          const state=await (op==='presentation'?presentation.start():presentation.check());
          return delivery(ctx,ok(state));
        }
        if(op==='mutate')return await serial(()=>body.action==='prepare'?prepare(body,ctx,slot):mutate(body,ctx,slot));
        if(op==='reconcile'){
          if(!keys(body,['operationId'])||!id(body.operationId))invalid();
          return await serial(()=>settle(ctx,slot,body.operationId));
        }
        if(op==='checkpoint'||op==='discard')return await serial(()=>changeDraft(op,body,ctx,slot));
        if(busy)throw failure('BUSY');
        if(op==='draft'){
          const current=pending(),isPending=current?.slot===slot;
          const operationId=isPending?current.operationId:
            history().entries.slice().reverse().find(r=>r.slot===slot)?.operationId??null;
          return delivery(ctx,ok({...readDraft(slot),operationId,pending:isPending}));
        }
        if(op==='preview')return preview(body,ctx,slot);
        if(op==='snapshot'||op==='export'){
          if(pending())throw failure('UNKNOWN');
          const observed=disk();
          matchCurrent(observed);
          const response=op==='snapshot'?view(observed.value):{backup:exportBackup(observed.value)};
          return fence(ctx,()=>{
            if(op==='snapshot'&&id(slot))observations.set(slot,base);
            return op==='snapshot'?availability(ok(response)):ok(response);
          });
        }
        return bad('INVALID_REQUEST');
      }catch(e){return report(e);}
    }
    // Native metadata only. Active-slot exclusion belongs to the grant owner.
    function slots(){
      if(!recoveryExists())return [];
      const result=new Map();
      const add=(slot,at)=>{
        if(!slot)return;
        if(!result.has(slot))result.set(slot,{id:slot,name:'Draft '+slot.slice(0,8),updatedAt:at,generation:0,hasDraft:false});
        else result.get(slot).updatedAt=Math.max(result.get(slot).updatedAt??0,at??0);
      };
      const current=pending();
      if(current)add(current.slot,current.at);
      const h=history();
      for(const row of h.admissions)add(row.slot,null);
      for(const receipt of h.entries)add(receipt.slot,receipt.at);
      check();
      for(const name of File.listDir(recovery)){
        const saved=/^slot-([A-Za-z0-9_-]{8,64})\.json$/.exec(name);
        if(saved){
          const slot=saved[1],entry=readDraft(slot);add(slot,entry.updatedAt);
          Object.assign(result.get(slot),{generation:entry.generation,hasDraft:entry.draft!==null});
        }
      }
      return [...result.values()].map(item=>({...item,pending:current?.slot===item.id}));
    }
    function exitState(){
      try{
        const saved=slots();
        return {hasPending:!!pending(),checkpointCount:saved.filter(slot=>slot.hasDraft).length,
          hasActiveOperation:busy,storageBlocked:!allowsProjection()};
      }catch(_){return {hasPending:true,checkpointCount:null,hasActiveOperation:busy,storageBlocked:true};}
    }
    function nativeLocation(){check();return libraryDir;}
    return Object.freeze({dispatch,slots,exitState,assertWritable,drain:()=>activeWork?.then(()=>{},()=>{}),persistNative,persistSettings,allowsProjection,projectionUnavailable,closeProjection,nativeLocation,
      release:slot=>{previews.delete(slot);observations.delete(slot);},
      recover:async()=>{try{return await serial(()=>settle());}catch(e){return report(e);}}});
  }
  root.OpenDeskPromptBrowserLibrary=Object.freeze({create});
})(globalThis);
