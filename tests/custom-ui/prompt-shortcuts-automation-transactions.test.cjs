'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');

const repo=path.resolve(__dirname,'../..');
const scripts=path.join(repo,'apps/codex-prompt-shortcuts');
const load=file=>fs.readFileSync(path.join(scripts,file),'utf8');
const tool=load('tool.js');
const validators=tool.slice(tool.indexOf('const own='),tool.indexOf('const clamp='));
const source=validators+'\nthis.contract={verified,empty,importBackup,exportBackup,validateLabel:value=>label(value,true)};\n'+
  load('browser-library.js');
const work=path.join(repo,'.runtime/tests/prompt-shortcuts-automation');
const err=code=>Object.assign(new Error('private '+code),{code});
const json=value=>JSON.stringify(value,null,2)+'\n';
const plain=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const row=(id,body='saved private text')=>({id,body,name:'Saved name',label:'AB',enabled:true});
const create=(fields={})=>({op:'create',name:'New',label:'N',body:'new requested text',enabled:true,...fields});
const A='existing_A',B='existing_B';
const full=['metadata','body','write'];
const pair=({previewId,requestId})=>({previewId,requestId});

async function fixture(t,prompts=[row(A),row(B,'other saved text')]){
  fs.mkdirSync(work,{recursive:true,mode:0o700});
  const dir=fs.mkdtempSync(path.join(work,'coordinator-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'library.json'),lockPath=path.join(dir,'library.lock');
  const journal=path.join(dir,'browser-recovery');
  const pending=path.join(journal,'pending.json'),receipts=path.join(journal,'automation-receipts.json');
  const hooks={},events=[];
  let locked=false,moves=0,generation=0,api,managerRevision,toolbarRevision;
  const File={join:path.join,realPath:fs.realpathSync,listDir:fs.readdirSync,remove:fs.unlinkSync,
    stat(target){try{const stat=fs.lstatSync(target);return {type:stat.isDirectory()?'directory':stat.isFile()?'file':'other'};}
      catch(error){if(error.code==='ENOENT')return null;throw error;}},
    ensureDir:target=>fs.mkdirSync(target,{mode:0o700}),
    writeNew(target,text){hooks.write?.(target,text);fs.writeFileSync(target,text,{flag:'wx',mode:0o600});hooks.wrote?.(target);},
    move(from,target){hooks.move?.(target);fs.renameSync(from,target);if(target===file)moves++;hooks.moved?.(target);},
    open(target){const fd=fs.openSync(target,'r');return {readBytes(max){
      const bytes=fs.readFileSync(fd);if(bytes.length>max||max>8*1024*1024)throw err('READ_LIMIT');return bytes;
    },close(){fs.closeSync(fd);}};},
  };
  const context=vm.createContext({path,File,TextEncoder,TextDecoder,URL,crypto:{randomUUID},
    setTimeout:(fn,ms)=>setTimeout(fn,hooks.timer?.(ms)??ms),clearTimeout});
  vm.runInContext(source,context);
  const {contract}=context;
  fs.writeFileSync(file,json(contract.verified({...contract.empty(),prompts})),{mode:0o600});
  const disk=()=>JSON.parse(fs.readFileSync(file,'utf8'));
  function boot(initial=disk()){
    generation++;
    let current=contract.verified(initial);
    managerRevision=toolbarRevision=current.revision;
    const storage={...contract,dir,file,lockPath,sessionLease:{},acquire(){
      if(locked)throw err('LOCKED');locked=true;
      return {close(){locked=false;},abandon(){locked=false;}};
    }};
    api=context.OpenDeskPromptBrowserLibrary.create({file,libraryDir:dir,storage,readCurrent:()=>current,
      validateSelection:()=>true,automationIdentity:{appId:'fixture.app',libraryId:'fixture.library'},
      retire(){events.push('retire');toolbarRevision=null;return hooks.retire?.();},
      async prepareProjection(next){
        assert.deepEqual(plain(next),disk());current=next;events.push('readback');await hooks.stage?.();
        return async guard=>{
          if(hooks.show)await guard.show(hooks.show,()=>{events.push('concealed');return hooks.conceal?.();});
          toolbarRevision=next.revision;
          await hooks.publishManager?.();
          managerRevision=next.revision;events.push('published');
        };
      },
      async acquireInputBarrier(details){events.push('acquire');return hooks.acquire?hooks.acquire(details):{revision:details.revision};},
      validateInputBarrier(token,details){assert.equal(locked,true);events.push('validate');return hooks.validate?.(token,details)??true;},
      async releaseInputBarrier(token){events.push('release');await hooks.release?.(token);},
      automationUI:()=>({manager:{appliedRevision:managerRevision},toolbar:{appliedRevision:toolbarRevision}}),
    });
  }
  const auth=(options={})=>({principal:'client-a',instanceId:'instance-'+generation,permissions:full,
    fence(fn){if(hooks.revoked)throw err('REVOKED');return fn();},
    replace(fn){if(hooks.revoked)throw err('REVOKED');fn();return true;},...options});
  const call=async(op,body={},ctx=auth())=>plain(await api.dispatch('prompts.'+op,body,ctx));
  boot();
  assert.equal((await api.recover()).ok,true);
  return {file,pending,receipts,journal,events,disk,hooks,auth,call,moves:()=>moves,
    get api(){return api;},async reboot(initial){boot(initial);return plain(await api.recover());},
    preview:(operations,expectedRevision=disk().revision,ctx)=>call('preview',{expectedRevision,operations},ctx),
    apply:(prepared,ctx)=>call('apply',pair(prepared),ctx),
    status:(prepared,ctx)=>call('status',{requestId:prepared.requestId},ctx),
  };
}

test('ordered patches, preview ACL, atomic revision, stable IDs, and no-op',async t=>{
  const f=await fixture(t), writer=f.auth({permissions:['write']});
  assert.equal((await f.call('list',{},writer)).code,'FORBIDDEN');
  assert.equal((await f.call('list',{includeBody:true},f.auth({permissions:['metadata']}))).code,'FORBIDDEN');
  const metadata=await f.call('list',{});
  assert.deepEqual([metadata.appId,metadata.libraryId,metadata.instanceId],['fixture.app','fixture.library','instance-1']);
  assert.equal(Object.hasOwn(metadata.prompts[0],'body'),false);
  assert.equal((await f.call('list',{includeBody:true})).prompts[0].body,'saved private text');
  const invalid=await f.preview([{op:'delete',id:B},{op:'move',id:A,beforeId:B}]);
  assert.equal(invalid.code,'NOT_FOUND');
  assert.equal((await f.preview([{op:'update',id:A,name:'valid',unknown:true}])).code,'INVALID_REQUEST');
  const p=await f.preview([create({beforeId:A}),{op:'update',id:A,name:'Updated'},
    {op:'setEnabled',id:A,enabled:false},{op:'move',id:B,beforeId:A}],0,writer);
  assert.equal(p.ok,true);
  assert.doesNotMatch(JSON.stringify(p),/saved private text|Saved name|other saved text/);
  assert.equal(f.disk().revision,0);
  assert.equal(f.moves(),0);
  const result=await f.apply(p,writer);
  assert.equal(result.savedRevision,1);
  assert.deepEqual(result.ui,{manager:{appliedRevision:1},toolbar:{appliedRevision:1}});
  assert.deepEqual(f.disk().prompts.map(r=>[r.id,r.name,r.enabled,r.order]),[
    [p.changes[0].id,'New',true,0],[B,'Saved name',true,1],[A,'Updated',false,2],
  ]);
  assert.equal(f.disk().prompts.find(p=>p.id===A).body,'saved private text');
  assert.equal(f.moves(),1);
  assert.deepEqual(await f.apply(p,writer),result);
  assert.equal((await f.apply({...p,previewId:randomUUID()},writer)).code,'OPERATION_MISMATCH');
  assert.deepEqual(await f.status(p,f.auth({principal:'client-b'})),{ok:false,code:'UNKNOWN',requestId:p.requestId});
  assert.equal((await f.preview([{op:'delete',id:A}],0)).revision,1);
  const noop=await f.preview([{op:'setEnabled',id:A,enabled:false}]);
  assert.equal((await f.apply(noop)).code,'UNCHANGED');
  assert.equal(f.moves(),1);
});

test('official backup import deduplicates in batch order and oversize content replies stay bounded',async t=>{
  const f=await fixture(t);
  const text=JSON.stringify({format:'opendesk.prompt-shortcuts',version:1,items:[
    {body:'saved private text'}, {body:'imported text',enabled:false}, {body:' new requested text '},
  ]});
  const p=await f.preview([create(),{op:'import',text}]);
  assert.deepEqual(p.changes[1],{op:'import',added:[p.changes[1].added[0]],duplicates:2,downgraded:0});
  assert.equal((await f.apply(p)).savedRevision,1);
  assert.deepEqual(f.disk().prompts.at(-1),{...row(p.changes[1].added[0],'imported text'),name:'',label:'',enabled:false,order:3});
  const large=await fixture(t,Array.from({length:80},(_,i)=>row('long_row_'+i,'模'.repeat(8192))));
  assert.equal((await large.call('list',{})).prompts.length,80);
  assert.equal((await large.call('list',{includeBody:true})).code,'CAPACITY');
});

test('competing previews, barrier conflicts, and native same-row baseline',async t=>{
  const f=await fixture(t);
  const snapshot=JSON.stringify(f.disk());
  const nativeBasis=f.api.nativeBasis(f.disk().prompts[0]);
  const a=await f.preview([{op:'update',id:A,body:'new A'}]);
  const b=await f.preview([{op:'delete',id:A}]);
  f.hooks.validate=(_token,details)=>{
    assert.deepEqual(plain(details),{affectedIds:[A],revision:0});throw err('DRAFT_CONFLICT');
  };
  assert.equal((await f.apply(a)).code,'DRAFT_CONFLICT');
  assert.equal((await f.status(a)).code,'DRAFT_CONFLICT');
  assert.equal(f.events.filter(event=>event==='release').length,1);
  assert.equal(JSON.stringify(f.disk()),snapshot);
  delete f.hooks.validate;
  const c=await f.preview([{op:'move',id:A,beforeId:null}]);
  assert.equal((await f.apply(c)).savedRevision,1);
  assert.equal((await f.apply(b)).code,'CONFLICT');
  assert.equal((await f.api.persistNative(next=>{next.prompts.find(r=>r.id===A).body='native';},()=>true,
    {id:A,basis:nativeBasis})).revision,2);
  assert.equal((await f.api.persistNative(()=>assert.fail('stale native writer'),()=>true,{id:A,basis:nativeBasis})).code,'DRAFT_CONFLICT');
  const d=await f.preview([{op:'delete',id:A}]);
  assert.equal((await f.apply(d)).savedRevision,3);
  assert.equal((await f.api.persistNative(()=>assert.fail('deleted row was recreated'),()=>true,
    {id:A,basis:nativeBasis})).code,'DRAFT_CONFLICT');
  assert.equal(f.moves(),3);
});

test('revocation before replacement does not save, and revocation after it denies disclosure',async t=>{
  const f=await fixture(t);
  const early=await f.preview([create()]);
  const blocked=await f.apply(early,f.auth({replace(){f.hooks.revoked=true;throw err('REVOKED');}}));
  assert.equal(blocked.code,'REVOKED');
  assert.equal(f.moves(),0);
  assert.equal(f.events.at(-1),'published');
  assert.ok(f.events.includes('release'));
  assert.equal((await f.status(early)).code,'REVOKED');
  f.hooks.revoked=false;
  assert.equal((await f.status(early)).code,'REVOKED');
  const late=await f.preview([create()]);
  const denied=await f.apply(late,f.auth({replace(fn){fn();f.hooks.revoked=true;return true;}}));
  assert.deepEqual(denied,{ok:false,code:'REVOKED'});
  assert.equal(f.moves(),1);
  assert.equal((await f.status(late)).code,'REVOKED');
  f.hooks.revoked=false;
  assert.equal((await f.status(late)).savedRevision,1);
  assert.equal((await f.apply(late)).savedRevision,1);
  assert.equal(f.moves(),1);
});

test('durable pending intent resolves before and after replacement without replay after reboot',async t=>{
  const f=await fixture(t);
  const before=await f.preview([{op:'delete',id:A}]);
  f.hooks.wrote=target=>{if(target===f.pending)throw err('CRASH_BEFORE_REPLACEMENT');};
  assert.equal((await f.apply(before)).ok,false);
  assert.equal(fs.existsSync(f.pending),true);
  delete f.hooks.wrote;
  assert.equal((await f.reboot()).resolution,'not_committed');
  assert.equal((await f.status(before)).code,'NOT_COMMITTED');
  assert.equal((await f.apply(before)).code,'OPERATION_RETIRED');
  assert.equal(f.moves(),0);
  const after=await f.preview([{op:'delete',id:A}]);
  f.hooks.moved=target=>{if(target===f.file)throw err('CRASH_AFTER_REPLACEMENT');};
  assert.equal((await f.apply(after)).code,'UNKNOWN');
  assert.equal(fs.existsSync(f.pending),true);
  delete f.hooks.moved;
  assert.equal((await f.reboot()).resolution,'committed');
  assert.equal((await f.status(after)).savedRevision,1);
  const undo=await f.call('undo',{requestId:after.requestId});
  assert.equal((await f.apply(undo)).savedRevision,2);
  assert.deepEqual(f.disk().prompts.map(p=>p.id),[A,B]);
  assert.equal(f.moves(),2);
  assert.equal((await f.call('undo',{requestId:after.requestId})).code,'CONFLICT');
});

test('third on-disk hash preserves bytes, receipt history, and intent without replay',async t=>{
  const f=await fixture(t);
  const p=await f.preview([create()]);
  const result=await f.apply(p,f.auth({checkpoint:name=>name!=='after-replace-before-readback'}));
  assert.equal(result.code,'UNKNOWN');
  const pending=fs.readFileSync(f.pending),receipts=fs.readFileSync(f.receipts),document=f.disk();
  const third=Buffer.from(json({...document,prompts:document.prompts.map(r=>({...r,name:'external'}))}));
  fs.writeFileSync(f.file,third);
  assert.equal((await f.reboot()).code,'UNKNOWN');
  assert.equal((await f.status(p)).code,'UNKNOWN');
  for(const [file,bytes] of [[f.file,third],[f.pending,pending],[f.receipts,receipts]])assert.deepEqual(fs.readFileSync(file),bytes);
  fs.writeFileSync(f.file,Buffer.from([0xff,0xfe]));
  assert.equal((await f.status(p)).code,'UNKNOWN');
  assert.deepEqual(fs.readFileSync(f.pending),pending);
  assert.deepEqual(fs.readFileSync(f.receipts),receipts);
  assert.equal(f.moves(),1);
});

test('barrier refusal and same-revision external bytes cannot overwrite the library',async t=>{
  const f=await fixture(t);
  const blocked=await f.preview([create()]);
  f.hooks.acquire=()=>null;
  assert.equal((await f.apply(blocked)).code,'BARRIER_UNAVAILABLE');
  assert.equal(f.events.includes('release'),false);
  assert.equal(f.moves(),0);
  delete f.hooks.acquire;
  const p=await f.preview([create()]);
  const external=json({...f.disk(),prompts:f.disk().prompts.map(r=>({...r,enabled:false}))});
  const result=await f.apply(p,f.auth({replace(fn){fs.writeFileSync(f.file,external);fn();return true;}}));
  assert.equal(result.code,'CONFLICT');
  assert.equal(f.moves(),0);
  assert.equal(fs.readFileSync(f.file,'utf8'),external);
  assert.equal((await f.status(p)).code,'CONFLICT');
  assert.ok(f.events.includes('release'));
});

test('terminal write failure settles after restart and reports projection independently',async t=>{
  const f=await fixture(t);
  const p=await f.preview([create()]);
  f.hooks.stage=()=>{throw err('BROKEN_PANEL');};
  const result=await f.apply(p);
  assert.equal(result.code,'SAVED_PROJECTION_FAILED');
  assert.equal(result.savedRevision,1);
  assert.equal(result.ui.manager.appliedRevision,0);
  assert.equal((await f.status(p)).savedRevision,1);
  delete f.hooks.stage;
  assert.equal((await f.reboot()).ok,true);
  const q=await f.preview([{op:'update',id:A,body:'latest'}]);
  f.hooks.move=target=>{if(target===f.receipts&&f.moves()===2)throw err('TERMINAL_WRITE_FAILED');};
  assert.equal((await f.apply(q)).code,'SAVED_STORAGE_BLOCKED');
  assert.ok(fs.existsSync(f.pending));
  delete f.hooks.move;
  assert.equal((await f.reboot()).resolution,'committed');
  assert.equal((await f.status(q)).savedRevision,2);
  assert.equal(f.moves(),2);
});

test('confirmed automation saves settle their receipt before staging the UI',async t=>{
  const f=await fixture(t);
  const prepared=await f.preview([{op:'update',id:A,body:'committed'}]);
  let atProjection;
  f.hooks.stage=()=>{
    const history=JSON.parse(fs.readFileSync(f.receipts,'utf8'));
    atProjection={pending:fs.existsSync(f.pending),outcome:history.entries.find(row=>
      row.requestId===prepared.requestId)?.result};
  };
  assert.equal((await f.apply(prepared)).savedRevision,1);
  assert.deepEqual(atProjection,{pending:false,outcome:{ok:true,revision:1}});
  assert.equal(f.moves(),1);
});

test('active status stays unknown at admission and on both sides of replacement',async t=>{
  const f=await fixture(t), entered=deferred(), resume=deferred();
  const before=deferred(), replace=deferred(), after=deferred(), readback=deferred();
  const prepared=await f.preview([create()]);
  f.hooks.acquire=async details=>{
    entered.resolve();
    await resume.promise;
    return {revision:details.revision};
  };
  const applying=f.apply(prepared,f.auth({async checkpoint(name){
    if(name==='intent-readback'){
      before.resolve();
      await replace.promise;
    }else if(name==='after-replace-before-readback'){
      after.resolve();
      await readback.promise;
    }
    return true;
  }}));
  const writer=f.auth({permissions:['write']});
  for(const [phase,release,revision,intentExists] of [
    [entered,resume,0,false],[before,replace,0,true],[after,readback,1,true],
  ]){
    await phase.promise;
    try{
      assert.equal(fs.existsSync(f.pending),intentExists);
      assert.equal(f.disk().revision,revision);
      const status=await f.status(prepared,writer);
      assert.equal(status.requestId,prepared.requestId);
      assert.equal(status.code,'UNKNOWN');
      assert.equal(Object.hasOwn(status,'savedRevision'),false);
    }finally{release.resolve();}
  }
  assert.equal((await applying).savedRevision,1);
  assert.equal((await f.status(prepared,writer)).savedRevision,1);
  assert.equal(f.moves(),1);
});

test('a silent retirement leaves the revision unchanged and releases the writer lease',async t=>{
  const f=await fixture(t), native=deferred();
  f.hooks.timer=()=>25;
  f.hooks.retire=()=>native.promise;
  const prepared=await f.preview([create()]);
  const result=await f.apply(prepared);
  assert.equal(result.ok,false);
  assert.equal((await f.status(prepared)).code,result.code);
  assert.equal(f.disk().revision,0);
  assert.equal(f.moves(),0);
  assert.equal((await f.preview([create()])).ok,true,'preview can acquire the released writer lease');
  delete f.hooks.retire;
  native.resolve();
  assert.equal((await f.api.recover()).revision,0);
  assert.equal(f.moves(),0);
});

test('a silent post-save stage leaves a queryable receipt and quarantines late native completion',async t=>{
  const f=await fixture(t), native=deferred(), entered=deferred();
  f.hooks.timer=()=>25;
  f.hooks.stage=()=>{entered.resolve();return native.promise;};
  const prepared=await f.preview([create()]);
  const pending=f.apply(prepared);
  await entered.promise;
  assert.equal((await f.status(prepared)).savedRevision,1);
  const result=await pending;
  assert.equal(result.code,'SAVED_PROJECTION_FAILED');
  assert.equal((await f.status(prepared)).availability,'projection_failed');
  assert.equal((await f.api.recover()).code,'SAVED_PROJECTION_FAILED');
  assert.equal(f.events.filter(event=>event==='readback').length,1,'do not stage over unresolved native work');
  delete f.hooks.stage;
  native.resolve();
  const recovered=await f.api.recover();
  assert.equal(recovered.code,undefined);
  assert.equal(recovered.revision,1);
  assert.equal(f.moves(),1);
});

test('a dropped show acknowledgment recovers through ordered concealment without another write',async t=>{
  const f=await fixture(t), never=deferred(), conceal=deferred(), concealing=deferred();
  f.hooks.timer=()=>25;
  f.hooks.show=()=>never.promise;
  f.hooks.conceal=()=>{concealing.resolve();return conceal.promise;};
  const prepared=await f.preview([create()]);
  const result=await f.apply(prepared);
  assert.equal(result.code,'SAVED_PROJECTION_FAILED');
  assert.equal((await f.status(prepared)).savedRevision,1);
  await concealing.promise;
  assert.equal(f.events.filter(event=>event==='concealed').length,1);
  assert.equal((await f.preview([create()])).code,'LOCKED');
  delete f.hooks.show;
  conceal.resolve();
  const recovered=await f.api.recover();
  assert.equal(recovered.code,undefined);
  assert.equal(recovered.revision,1);
  assert.equal(f.moves(),1);
  const next=await f.preview([{op:'update',id:A,body:'after recovered show'}]);
  assert.equal((await f.apply(next)).savedRevision,2);
  assert.equal(f.moves(),2);
});

test('toolbar success cannot hide manager publication failure and recovery only redraws',async t=>{
  const f=await fixture(t);
  f.hooks.publishManager=()=>{throw err('MANAGER_ACK_MISSING');};
  const prepared=await f.preview([create()]);
  const result=await f.apply(prepared);
  assert.equal(result.code,'SAVED_PROJECTION_FAILED');
  assert.equal(result.ui.manager.appliedRevision,0);
  assert.equal((await f.status(prepared)).availability,'projection_failed');
  delete f.hooks.publishManager;
  assert.equal((await f.api.recover()).revision,1);
  assert.equal((await f.status(prepared)).ui.manager.appliedRevision,1);
  assert.equal(f.moves(),1);
});

test('receipt eviction retires applied IDs and inverse eviction has its own result',async t=>{
  const f=await fixture(t);
  const first=await f.preview([{op:'update',id:A,body:'first'}]);
  assert.equal((await f.apply(first)).savedRevision,1);
  const newer=await f.preview([{op:'update',id:A,body:'second'}]);
  assert.equal((await f.apply(newer)).savedRevision,2);
  // No-op receipts exercise the receipt ring without evicting successful inverses.
  for(let i=0;i<64;i++){
    const noOp=await f.preview([{op:'update',id:A,body:'second'}]);
    assert.equal((await f.apply(noOp)).code,'UNCHANGED');
  }
  assert.equal((await f.status(first)).code,'OUTCOME_UNAVAILABLE');
  assert.equal((await f.apply(first)).code,'OPERATION_RETIRED');
  const undo=await f.call('undo',{requestId:newer.requestId});
  assert.equal(undo.ok,true);
  assert.equal((await f.apply(undo)).savedRevision,3);
  assert.equal(f.disk().prompts[0].body,'first');
  const h=JSON.parse(fs.readFileSync(f.receipts));
  const source=h.inverses.find(row=>row.requestId===undo.requestId);
  source.at=0;
  fs.writeFileSync(f.receipts,json(h));
  await f.reboot();
  assert.equal((await f.call('undo',{requestId:undo.requestId})).code,'UNDO_UNAVAILABLE');
  assert.equal((await f.status(undo)).savedRevision,3);
  assert.equal(f.moves(),3);
});
