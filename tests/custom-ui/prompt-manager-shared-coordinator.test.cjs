'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');

const repo=path.resolve(__dirname,'../..');
const scripts=path.join(repo,'examples/custom-ui/codex-prompt-shortcuts');
const load=name=>fs.readFileSync(path.join(scripts,name),'utf8');
const tool=load('tool.js');
// Use the product's validators and backup codec without starting the tool.
const schema=tool.slice(tool.indexOf('const own='),tool.indexOf('const clamp='));
const source=[load('lock.js'),load('storage.js'),schema,
  'this.contract={verified,empty,importBackup,exportBackup,validateLabel:value=>label(value,true)};',
  load('browser-library.js')].join('\n');
const parent=path.join(repo,'.runtime/tests/prompt-manager-browser-domain');
fs.mkdirSync(parent,{recursive:true,mode:0o700});
const clone=x=>JSON.parse(JSON.stringify(x));
const failure=code=>Object.assign(new Error('private fixture failure: '+code),{code});
const A='session_a';
function fields(body='  多行\r\n尾部 e\u0301 👩🏽‍💻   '){return {body,label:'原样',name:'sample',enabled:true};}
function create(revision=0,operationId='operation_a',body){return {operationId,revision,action:'create',...fields(body)};}
const allowed=(slot=A,permission='write')=>({slot,permission,fence:fn=>fn()});
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};

async function fixture(t){
  const dir=fs.mkdtempSync(path.join(parent,'node-'));
  let live;
  t.after(()=>{
    try{live?.storage.sessionLease.close();}
    finally{fs.rmSync(dir,{recursive:true,force:true});}
  });
  const target=path.join(dir,'library.json'),journal=path.join(dir,'browser-recovery'),pending=path.join(journal,'pending.json');
  const hooks={},io=[],events=[],reveals=[],locks=new Set();
  const File={join:path.join,exists:fs.existsSync,realPath:fs.realpathSync,
    stat(p){io.push(['stat',p]);try{const s=fs.lstatSync(p);return {type:s.isFile()?'file':s.isDirectory()?'directory':'other'};}
      catch(e){if(e.code==='ENOENT')return null;throw e;}},
    ensureDir(p){fs.mkdirSync(p,{recursive:true,mode:0o700});},
    listDir:fs.readdirSync,remove:fs.unlinkSync,
    writeNew(p,text){io.push(['new',p]);hooks.beforeWrite?.(p,text);fs.writeFileSync(p,text,{mode:0o600,flag:'wx'});},
    move(p,to){io.push(['move',to]);hooks.beforeMove?.(p,to);fs.renameSync(p,to);hooks.afterMove?.(p,to);},
    open(p,mode){
      io.push(['open',p]);hooks.beforeOpen?.(p,mode);
      const fd=fs.openSync(p,mode);
      let owned=false,closed=false;
      return {
        tryLock(){if(locks.has(p))return false;locks.add(p);owned=true;return true;},
        readBytes(max){const bytes=fs.readFileSync(fd);if(bytes.length>max)throw failure('READ_LIMIT');
          return new Uint8Array(bytes).buffer;},
        read(max){return new TextDecoder().decode(this.readBytes(max));},
        write:v=>fs.writeSync(fd,v),truncate:n=>fs.ftruncateSync(fd,n),sync:()=>fs.fsyncSync(fd),
        close(){if(closed)return;closed=true;if(owned)locks.delete(p);fs.closeSync(fd);hooks.close?.(p,owned);},
      };
    },
  };
  const context=vm.createContext({File,path,TextEncoder,TextDecoder,URL,crypto:{randomUUID},setTimeout,clearTimeout});
  vm.runInContext(source,context);
  const contract=context.contract;
  async function boot(){
    const storage=await context.OpenDeskPromptStorage.initialize({...contract,userDataDir:dir,migrateLegacy:false,
      holdSession:true,coordinated:true});
    const lock=context.OpenDeskPromptStorageLock.create({file:storage.file,lockPath:storage.lockPath,
      backupDir:path.join(dir,'lock-recovery')});
    let data=storage.data;
    const api=context.OpenDeskPromptBrowserLibrary.create({file:storage.file,libraryDir:dir,
      storage:{...storage,...contract,acquire:lock.acquire},readCurrent:()=>data,validateSelection:()=>true,
      retire(){events.push(['retire']);return hooks.retire?.();},
      async prepareProjection(value){events.push(['publish',value.revision]);
        assert.deepEqual(clone(value),JSON.parse(fs.readFileSync(target,'utf8')),'independent disk before staging');
        data=value;await hooks.publish?.(value);
        return async guard=>{
          await hooks.beforeReveal?.(value);
          await guard.show(async()=>{
            assert.equal(locks.has(storage.lockPath),true,'keep writer lease through visibility acknowledgment');
            assert.deepEqual(clone(value),JSON.parse(fs.readFileSync(target,'utf8')),'independent disk before reveal');
            reveals.push(clone(value));
          },async()=>{});
          assert.equal(locks.has(storage.lockPath),false,'release after visibility acknowledgment');
        };
      },
    });
    live={api,storage,lock};
    return api;
  }
  await boot();
  const wire=async(op,body={},ctx=allowed())=>clone(await live.api.dispatch(op,body,ctx));
  const f={target,pending,hooks,events,reveals,wire,
    prepare:()=>wire('mutate',{action:'prepare'}),
    saveNative:async(change,guard=()=>true)=>clone(await live.api.persistNative(change,guard)),
    get api(){return live.api;},get lock(){return live.lock;},
    disk:()=>JSON.parse(fs.readFileSync(target,'utf8')),
    moves:()=>io.filter(([op,p])=>op==='move'&&p===target).length,
    async restart(){live.storage.sessionLease.close();await boot();return clone(await live.api.recover());},
  };
  assert.equal((await live.api.recover()).ok,true);
  return f;
}

test('native manager and drag share browser revision CAS; stale tabs cannot replace',async t=>{
  const f=await fixture(t);
  const proposal=create(0,(await f.prepare()).operationId);
  assert.equal((await f.saveNative(next=>{next.prompts.push({id:'native_prompt',...fields('native body')});})).revision,1);
  assert.equal((await f.wire('mutate',proposal)).code,'CONFLICT');
  assert.equal((await f.api.persistSettings(settings=>{settings.offsetX=25;},()=>true)).revision,2);
  assert.equal((await f.wire('snapshot')).prompts[0].body,'native body');
  assert.equal(f.disk().settings.offsetX,25);
  assert.deepEqual(f.reveals.map(item=>item.revision),[1,2]);
  assert.equal(f.moves(),2);
});

test('visible projection retires before replacement; neither editor can overtake the hide',async t=>{
  const f=await fixture(t),hiding=defer(),hidden=defer();
  f.hooks.retire=()=>{hiding.resolve();return hidden.promise;};
  const proposal=create(0,(await f.prepare()).operationId);
  const saving=f.wire('mutate',proposal);
  await hiding.promise;
  assert.equal(f.disk().revision,0);
  assert.throws(()=>f.lock.acquire(),{code:'LOCKED'});
  assert.equal((await f.saveNative(()=>assert.fail('native edit must wait'))).code,'BUSY');
  hidden.resolve();
  assert.equal((await saving).revision,1);
  assert.equal(f.moves(),1);
  assert.deepEqual(f.events,[['retire'],['publish',1]]);
});

test('a late external replacement rejects the proposal and keeps the old toolbar retired',async t=>{
  const f=await fixture(t);
  const proposal=create(0,(await f.prepare()).operationId);
  const outcome=await f.wire('mutate',proposal,{...allowed(),replace(commit){
    fs.writeFileSync(f.target,JSON.stringify({...f.disk(),revision:1}));
    try{commit();return true;}catch(_){return false;}
  }});
  assert.equal(outcome.code,'CONFLICT');
  assert.equal(outcome.availability,'projection_failed');
  assert.equal(f.api.allowsProjection(),false);
  assert.equal(f.moves(),0);
  assert.equal(f.reveals.length,0);
});

test('native unknown commit blocks browser writes and settles by the original operation without replay',async t=>{
  const f=await fixture(t);
  f.hooks.afterMove=(_source,target)=>{if(target===f.target)throw failure('readback unavailable');};
  assert.equal((await f.saveNative(next=>{next.settings.offsetY=19;})).code,'UNKNOWN');
  const pending=JSON.parse(fs.readFileSync(f.pending,'utf8'));
  assert.equal(pending.slot,null);
  assert.equal(f.disk().revision,1);
  assert.equal((await f.prepare()).code,'UNKNOWN');
  delete f.hooks.afterMove;
  assert.deepEqual(await f.restart(),{ok:true,revision:1,resolution:'committed'});
  assert.equal(f.moves(),1);
  assert.equal(f.disk().settings.offsetY,19);
  const receipts=JSON.parse(fs.readFileSync(path.join(path.dirname(f.pending),'receipts.json'),'utf8'));
  assert.equal(receipts.entries.at(-1).operationId,pending.operationId);
});

test('Finder only opens the owning control panel for a pending request or grant; end drains before listener close',async()=>{
  const context=vm.createContext({});
  vm.runInContext(load('browser-host.js'),context);
  const observed=[],work=defer();
  let ready=false;
  const state={active:true,roundOpen:true,pending:false,roundId:'round',grants:[],address:'http://127.0.0.1:10000/manager',libraryLabel:'fixture'};
  const host=context.OpenDeskPromptBrowserHost.create({
    bridge:{ready:()=>ready,state:()=>JSON.stringify(state),end:()=>observed.push('end'),
      finishEnd:()=>observed.push('finish'),close:()=>assert.fail('unexpected forced close')},
    library:{nativeLocation:()=>'/synthetic',exitState:()=>({})},language:()=> 'en-US',
    panel:{choose:async()=>{observed.push('panel');return 0;},cancel:()=>{},show:()=>{}},
    failed:()=>assert.fail('unexpected control failure'),
  });
  assert.equal(host.reopen(),false);
  ready=true;
  assert.equal(host.reopen(),false);
  state.pending=true;
  assert.equal(host.reopen(),true);
  assert.deepEqual(observed,['panel']);
  const claimed=host.track(()=>work.promise);
  await Promise.resolve();
  const ending=host.end();
  await Promise.resolve();
  assert.deepEqual(observed,['panel','end']);
  assert.equal(host.reopen(),false);
  work.resolve();
  await Promise.all([claimed,ending]);
  assert.deepEqual(observed,['panel','end','finish']);
});

test('signed App Mode consumes pinned source and the fixed library even while the host is still starting',async()=>{
  const loaded=[],events=[];
  const source={
    'tool.js':'globalThis.OpenDeskPromptShortcuts={createSession(options){accept(options);return session;}};',
    'app-settings.js':'globalThis.OpenDeskPromptAppSettings={create(){return {cancelPending(){events.push("cancel");}};}};',
  };
  const bridge={source(name){loaded.push(name);return source[name];},
    libraryPath:()=>'/synthetic',allowLibrary:dir=>dir==='/synthetic',
    ready(){assert.fail('startup must not check browser readiness');}};
  let action;
  const context=vm.createContext({__opendeskPromptManager:bridge,path,events,
    session:{run:async()=>events.push('boot'),reveal:async()=>events.push('reveal')},
    automation:{app:{getCapabilities:()=>({packageId:'com.opendesk.prompt-shortcuts.dev',closeBehavior:'hide',guardQuit:true}),
      onAction(fn){action=fn;}}},Execution:{scriptDir:'/package'},
    System:{getPlatformInfo:()=>({os:'darwin'}),getEnv(){assert.fail('signed mode must use the native-selected path');}},
    File:{join:path.join,read(){assert.fail('signed mode must not read mutable script source');}},
    accept(options){
      assert.equal(options.browserBridge,bridge);
      assert.equal(options.appMode.libraryDirectory,'/synthetic');
      assert.equal(options.appMode.desktopFollow,true);
    },
  });
  await vm.runInContext('(async()=>{'+load('app-mode.js')+'})()',context);
  assert.deepEqual(loaded,['tool.js','app-settings.js']);
  await action({id:'opendesk.open'});
  assert.deepEqual(events,['boot','cancel','reveal']);
  delete source['app-settings.js'];
  await assert.rejects(vm.runInContext('(async()=>{'+load('app-mode.js')+'})()',context),/app-settings.js/);
});
