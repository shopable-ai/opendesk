// Host-only VM regressions: no model, network or desktop calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(root, 'examples/ai-customer-support', name), 'utf8');
const host = read('native-demo.js');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {resolve = yes; reject = no;});
  return {promise, resolve, reject};
};
const receiver='support.fixture.draft-command-v1';
function snapshot(customer, message, epoch, arrivals, receipt = null) {
  const ids = [].concat(message).map(n => `${customer}-m${n}`);
  for(const id of ids)if(!arrivals.has(id))arrivals.set(id,epoch);
  const state={version:1,epoch,active:true,pid:42,windowId:80,customerId:customer,receipt,
    arrivals:ids.map(messageId=>({messageId,epoch:arrivals.get(messageId)}))};
  return {complete: true, truncated: false, backend: 'mock', requestId: 'mock-only', root: {children: [
    {identifier: 'support.session', value: `${customer} · ${customer === 't1' ? '林女士' : '陈先生'}`},
    {identifier: `support.draft.${customer}`, value: ''},
    ...ids.map(id => ({identifier: `support.message.${id}.customer`, value: `客户 · ${id}\n退款进度？`})),
    {identifier:receiver,value:JSON.stringify(state)},
  ]}};
}
function harness(withQuery = true, verifyControlled = false, qualifyFirst = true) {
  const calls = [], results = [], events = new Map();
  const target = {pid: 42, exePath: '/mock/support-chat'};
  const win = {...target, handle: 80, isForeground: true};
  const arrivals = new Map();
  let live = win, epoch = 0, currentCustomer='t1', tree = snapshot('t1',1,epoch,arrivals), snapshots = 0;
  const witnessNode=()=>tree.root.children.find(n=>n.identifier===receiver);
  const proof=()=>JSON.parse(witnessNode().value);
  const h = {calls, results, win, readHook: null, windowHook: null, freshHook: null, httpHook: null,
    findHook:null,valueHook:null,writeHook:null,valueReads:0,actions:[],observations:[],automationCommands:[]};
  const original='请人工核实退款进度。';
  const answerHash=createHash('sha256').update(JSON.stringify(original)).digest('hex');
  const ctx = vm.createContext({TextEncoder,target,evidence:'/mock/evidence', log() {},
    automation:{ingest(){},report:async()=>{},pause(){},revoke(){},takeover(){},
      handle:async message=>h.automationCommands.push(message.action)},
    panel: {on: (name, handler) => {events.set(name, handler); return () => {};},
      postMessage: async result => results.push(result)},
    freshTarget: async () => h.freshHook ? h.freshHook() : live,
    sameWindow: w => w.pid === win.pid && w.exePath === win.exePath && w.handle === win.handle,
    window: {getAppWindow: async () => h.windowHook ? h.windowHook() : live},
    exactSnapshot: async () => {
      const captured = structuredClone(tree);
      snapshots++;
      if (h.readHook) await h.readHook(snapshots,captured);
      return captured;
    },
    http: {post: async (url, payload, options) => {
      calls.push({url, payload, options});
      if(h.httpHook)await h.httpHook();
      if(h.httpResponse)return h.httpResponse;
      return {status: 200, data: {code: 0, message: 'ok', data: {
        request_id: payload.request_id, product_slug: payload.product_slug,
        delivery_mode_applied: 'draft', delivery_status: 'draft_only', direct_reply_allowed: false,
        selected_answer_strategy: 'context_http', review_answer: '请人工核实退款进度。',
        coverage_status: 'full', coverage: {status: 'full', locked_hits: [
          {knowledge_id: 'synthetic-faq', answer_hash: answerHash, status:'hit', source_original:original}]},
        model_call_counts: {total_provider_requests: 1}, model_provider: 'openai-compatible',
      }}};
    }},
    Accessibility:{
      find:async selector=>{
        assert.equal(selector.identifier,receiver);
        if(h.findHook)await h.findHook();
        return {id:receiver};
      },
      read:async()=>{
        h.valueReads++;if(h.valueHook)await h.valueHook();
        return {properties:{role:'textField',identifier:receiver,actions:['setValue'],value:witnessNode().value}};
      },
      perform:async(ref,action)=>{
        const command=JSON.parse(action.value);
        h.actions.push(command);
        assert.equal(ref.id,receiver);
        if(command.op==='apply'){
          const n=tree.root.children.find(n=>n.identifier==='support.draft.'+currentCustomer);
          const canApply=command.epoch===epoch&&command.customerId===currentCustomer&&n.value==='';
          if(canApply)n.value=command.text;
          h.proof(state=>{state.receipt={fillId:command.fillId,status:canApply?'applied':'refused'};});
        }
        return {actionState:'acknowledged'};
      },
      release:async()=>{},
    },
    File:{join:(...parts)=>parts.join('/'),writeJSON:async()=>{if(h.writeHook)await h.writeHook();}},
    publish: async value => h.observations.push(value), observe: async () => {},
  });
  vm.runInContext(read('desktop/native-adapter.js'), ctx);
  vm.runInContext(read('desktop/query-api-adapter.js'), ctx);
  ctx.adapter = ctx.OpenDeskSupportNative.create(target);
  if(qualifyFirst)ctx.adapter.accept(win,snapshot('t1',[],epoch,arrivals));
  ctx.adapter.accept(win, tree);
  const queryApi=withQuery?{port:12345,projectId:'support',modelProvider:'http'}:undefined;
  ctx.config={queryApi,verifyControlled};
  ctx.queryConfig = ctx.OpenDeskSupportQueryAPI.config(queryApi);
  ctx.invalidate = async reason => ctx.adapter.invalidate(reason);
  vm.runInContext(host.slice(host.indexOf('let bound='), host.indexOf('\nconst log=')), ctx);
  vm.runInContext(host.slice(host.indexOf('async function observe('),host.indexOf('async function receipt(')),ctx);
  ctx.realObserve=ctx.observe;ctx.observe=async()=>{};
  vm.runInContext(host.slice(host.indexOf('async function receipt('), host.indexOf('// AI requests read')),ctx);
  vm.runInContext(host.slice(host.indexOf('async function askAI('), host.indexOf('\nfunction scheduleObservation(')), ctx);
  vm.runInContext(host.slice(host.indexOf("const off=panel.on('message'"),host.indexOf('\nconst subscription=')),ctx);
  h.ctx = ctx;
  h.request = {type: 'support.aiQuery', requestId: 'query-1', binding: {...ctx.adapter.current.binding},automatic:true};
  h.ask = (request = h.request) => ctx.askAI(request);
  h.emit = value => events.get('message')({value});
  h.automation = action => events.get('message')({value:{type:'support.automation',action,binding:h.request.binding}});
  h.settings = value => events.get('message')({value: {type: 'support.settings', ...value}});
  h.cancel = (requestId=h.request.requestId) => events.get('message')({value:{type:'support.aiCancel',requestId}});
  h.takeover = () => events.get('message')({value:{type:'support.aiCancel'}});
  h.fill = () => events.get('message')({value:{type:'support.fillDraft',requestId:'fill-1',binding:h.request.binding,text:'人工审核稿',expectedDraft:''}});
  h.observe = () => ctx.realObserve('test');
  h.draft = text => {tree.root.children.find(n=>n.identifier==='support.draft.t1').value=text;};
  h.snapshotCount = () => snapshots;
  h.close = () => events.get('close')();
  h.set = code => vm.runInContext(code, ctx);
  h.live = value => {live = value;};
  h.currentWindow = () => live;
  h.proof = alter => {const state=proof();alter(state);witnessNode().value=JSON.stringify(state);};
  h.gap = () => {epoch++;h.proof(state=>{state.epoch=epoch;});};
  h.witness = (id,value) => arrivals.set(id,value);
  h.change = (customer, message = 1, accept = true) => {
    if(customer!==currentCustomer){epoch++;currentCustomer=customer;}
    tree = snapshot(customer,message,epoch,arrivals);
    if (accept) ctx.adapter.accept(win, tree);
  };
  h.idle = () => vm.runInContext('queue', ctx);
  return h;
}

test('Query mode rejects controlled simulator commands at the Host bridge', () => {
  const h = harness(true,true);
  h.automation('enable');
  h.automation('resume');
  assert.deepEqual(h.automationCommands, []);
});

test('ordinary offline mode also rejects controlled simulator commands', () => {
  const h = harness(false);
  h.automation('enable');
  h.automation('resume');
  assert.deepEqual(h.automationCommands, []);
});

test('the independently enabled offline fixture accepts controlled simulator commands', () => {
  const h = harness(false,true);
  h.automation('enable');
  h.automation('resume');
  assert.deepEqual(h.automationCommands, ['enable','resume']);
});

test('initial and switched backlog cannot start an automatic request; an appended customer message can', async () => {
  const h = harness(true,false,false);
  const ask = id => h.ask({...h.request,requestId:id,binding:h.ctx.adapter.current.binding,automatic:true});
  await ask('startup-backlog');
  h.change('t2');
  await ask('switch-backlog');
  h.change('t1');
  await ask('return-backlog');
  assert.equal(h.calls.length,0);
  h.change('t1',[1,2]);
  await ask('new-message');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].payload.query,'退款进度？\n退款进度？');
});

test('a bridge query without a declared source cannot post customer text',async()=>{
  const h=harness();
  const {automatic,...undeclared}=h.request;
  h.emit(undeclared);
  await h.idle();
  assert.equal(h.calls.length,0);
  assert.equal(h.snapshotCount(),0);
  assert.equal(h.set('aiRequestIds.size'),0);
});

test('automatic dispatch is once per binding even with a new bridge request ID', async () => {
  const h = harness();
  h.change('t1',[1,2]);
  const request={...h.request,binding:h.ctx.adapter.current.binding,automatic:true};
  await h.ask(request);
  await h.ask({...request,requestId:'duplicate-with-new-id'});
  assert.equal(h.calls.length,1);
  assert.equal(h.results.at(-1).errorCode,'QUERY_ALREADY_ATTEMPTED');
  await h.ask({...request,requestId:'intentional-recheck',automatic:false,previousRequestId:request.requestId});
  assert.equal(h.calls.length,2);
});

test('a completed terminal authorizes only one recheck even with different request IDs', async()=>{
  const h=harness(), entered=deferred(), release=deferred();
  await h.ask();
  h.httpHook=async()=>{entered.resolve();await release.promise;};
  const recheck={...h.request,automatic:false,previousRequestId:h.request.requestId};
  const first=h.ask({...recheck,requestId:'chosen-recheck'});
  await entered.promise;
  await h.ask({...recheck,requestId:'second-click'});
  assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
  release.resolve();await first;
  await h.ask({...recheck,requestId:'old-terminal'});
  assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
  assert.equal(h.calls.length,2);
  await h.ask({...recheck,requestId:'fresh-recheck',previousRequestId:'chosen-recheck'});
  assert.equal(h.calls.length,3);
});

test('pausing an in-flight turn cannot mint a recheck after resume or a late HTTP result',async()=>{
  const h=harness(),entered=deferred(),release=deferred();
  h.httpHook=async()=>{entered.resolve();await release.promise;};
  const work=h.ask();await entered.promise;
  h.settings({paused:true});await h.idle();
  h.settings({paused:false});await h.idle();await h.observe();
  const recheck={...h.request,automatic:false,binding:h.ctx.adapter.current.binding,previousRequestId:h.request.requestId};
  await h.ask({...recheck,requestId:'before-late-result'});
  release.resolve();await work;
  await h.ask({...recheck,requestId:'after-late-result'});
  assert.equal(h.calls.length,1);
  assert.deepEqual(h.results.map(result=>result.errorCode),['QUERY_RECHECK_UNAVAILABLE','QUERY_RECHECK_UNAVAILABLE']);
});

for(const boundary of ['pause/resume','bridge reload','unobserved active epoch change']){
  test(`a completed terminal cannot authorize recheck across ${boundary}`,async()=>{
    const h=harness();await h.ask();
    if(boundary==='pause/resume'){
      h.settings({paused:true});await h.idle();h.settings({paused:false});await h.idle();
    }else if(boundary==='bridge reload'){
      h.set('follow=false;visible=true');
      h.emit({type:'support.ready',bridgeId:'a'.repeat(32)});await h.idle();
      h.emit({type:'support.ready',bridgeId:'a'.repeat(32)});await h.idle();
      assert.equal(h.set('queryBridgeEpoch'),0,'same handshake retry is not a reload');
      h.emit({type:'support.ready',bridgeId:'b'.repeat(32)});await h.idle();
    }else h.gap();
    await h.observe();
    await h.ask({...h.request,requestId:'obsolete-terminal',binding:h.ctx.adapter.current.binding,
      automatic:false,previousRequestId:h.request.requestId});
    assert.equal(h.calls.length,1);
    assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
  });
}

test('an in-flight observation from before a bridge reload cannot establish its baseline',async()=>{
  const h=harness(), captured=deferred(), release=deferred();
  h.set('follow=false;visible=true');
  h.emit({type:'support.ready',bridgeId:'a'.repeat(32)});await h.idle();
  h.readHook=async()=>{captured.resolve();await release.promise;};
  const old=h.observe();await captured.promise;
  h.emit({type:'support.ready',bridgeId:'b'.repeat(32)});
  h.change('t1',[1,2],false);
  release.resolve();await old;await h.idle();
  assert.equal(h.observations.length,0);
  assert.equal(h.set('observationGap'),true);
  h.readHook=null;
  await h.observe();
  assert.equal(h.ctx.adapter.current.queryEligible,false);
  h.change('t1',[1,2,3],false);
  await h.observe();
  assert.equal(h.ctx.adapter.current.queryEligible,true);
});

test('an explicit recheck requires the same active fixture epoch through dispatch',async()=>{
  const h=harness();await h.ask();
  const before=h.snapshotCount();
  h.readHook=async count=>{if(count===before+1)h.gap();};
  await h.ask({...h.request,requestId:'continuity-lost',automatic:false,previousRequestId:h.request.requestId});
  assert.equal(h.calls.length,1);
  assert.equal(h.results.at(-1).errorCode,'QUERY_NOT_DISPATCHED');
});

test('a gap invalidates eligibility and a new snapshot only establishes a baseline', async () => {
  const h = harness();
  h.change('t1',[1,2]);
  h.ctx.adapter.invalidate('失焦');
  h.change('t1',[1,2,3]);
  await h.ask({...h.request,binding:h.ctx.adapter.current.binding,automatic:true});
  assert.equal(h.calls.length,0);
});

const askCurrent = (h, requestId, automatic = true) =>
  h.ask({...h.request, requestId, automatic, binding:h.ctx.adapter.current.binding});

for (const gap of ['focus away and back', 'contact away and back']) {
  test(`unobserved ${gap}: returned backlog is a baseline and the next witnessed arrival dispatches`, async () => {
    const h = harness();
    if (gap.startsWith('focus')) {
      h.gap();
      h.witness('t1-m2',null);
    } else {
      h.change('t2',1,false);
    }
    // No window hint or adapter observation can see the intermediate state.
    h.change('t1',[1,2,3],false);
    await h.observe();
    assert.equal(h.ctx.adapter.current.queryEligible,false);
    await askCurrent(h,'returned-backlog');
    assert.equal(h.calls.length,0);
    h.change('t1',[1,2,3,4],false);
    await h.observe();
    assert.equal(h.ctx.adapter.current.queryEligible,true);
    await askCurrent(h,'witnessed-new-arrival');
    assert.equal(h.calls.length,1);
    assert.equal(h.results.at(-1).status,'ready');
  });
}

for (const [label, alter] of [
  ['missing witness set', state=>{delete state.arrivals;}],
  ['missing event', state=>{state.arrivals.pop();}],
  ['duplicate event', state=>{state.arrivals[1]=state.arrivals[0];}],
  ['unqualified event', state=>{delete state.arrivals[1].epoch;}],
  ['foreign scene', state=>{state.windowId++;}],
  ['inactive fixture', state=>{state.active=false;}],
]) {
  test(`${label} blocks automatic dispatch and a recheck without a confirmed terminal`, async () => {
    const h = harness();
    h.change('t1',[1,2],false);
    h.proof(alter);
    await h.observe();
    assert.equal(h.ctx.adapter.current.queryEligible,false);
    await askCurrent(h,'unproved-auto');
    assert.equal(h.calls.length,0);
    await askCurrent(h,'manual-recheck',false);
    assert.equal(h.calls.length,0);
    assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
  });
}

test('one unqualified arrival in a witnessed batch prevents automatic dispatch for that batch', async () => {
  const h = harness();
  h.witness('t1-m2',null);
  h.change('t1',[1,2,3],false);
  await h.observe();
  assert.equal(h.ctx.adapter.current.queryEligible,false);
  await askCurrent(h,'mixed-arrivals');
  assert.equal(h.calls.length,0);
  h.change('t1',[1,2,3,4],false);
  await h.observe();
  await askCurrent(h,'next-arrival');
  assert.equal(h.calls.length,1);
});

test('new continuity epoch after preflight blocks the automatic dispatch snapshot', async () => {
  const h = harness(), entered = deferred(), release = deferred();
  h.change('t1',[1,2]);
  let lookups = 0;
  h.windowHook = async () => {
    if (++lookups === 2) {entered.resolve();await release.promise;}
    return h.win;
  };
  const work=askCurrent(h,'dispatch-aba');
  await entered.promise;
  h.gap();
  release.resolve();
  await work;
  assert.equal(h.snapshotCount(),2);
  assert.equal(h.calls.length,0);
  assert.equal(h.results.at(-1).errorCode,'QUERY_NOT_DISPATCHED');
});

for (const [label, change] of [
  ['new epoch', h=>h.gap()],
  ['missing original arrival', h=>h.proof(state=>{state.arrivals.pop();})],
]) {
  test(`automatic result snapshot refuses ${label} despite matching adapter and conversation`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    h.change('t1',[1,2]);
    const oldBinding = h.ctx.adapter.current.binding;
    h.httpHook = async () => {entered.resolve();await release.promise;};
    const work=askCurrent(h,'response-proof');
    await entered.promise;
    change(h);
    release.resolve();
    await work;
    assert.equal(h.ctx.adapter.matches(oldBinding),true);
    assert.equal(h.snapshotCount(),3);
    assert.equal(h.calls.length,1);
    assert.equal(h.results.length,0);
  });
}

test('a quick pause and resume still breaks continuity before the next observed message', async () => {
  const h = harness();
  h.settings({paused:true});
  h.settings({paused:false});
  h.change('t1',[1,2],false);
  await h.idle();
  await h.observe();
  assert.equal(h.ctx.adapter.current.observing,true);
  assert.equal(h.ctx.adapter.current.queryEligible,false);
  await h.ask({...h.request,binding:h.ctx.adapter.current.binding,automatic:true});
  assert.equal(h.calls.length,0);
});

for(const stage of ['queued','fresh','find','read'])test(`fill ${stage}: cancellation starts no further protected operation`,async()=>{
 const h=harness(false,true),entered=deferred(),release=deferred();
 if(stage==='queued'){h.ctx.blocked=release.promise;h.set('queue=blocked');}
 if(stage==='fresh')h.freshHook=async()=>{entered.resolve();await release.promise;return h.win;};
 if(stage==='find')h.findHook=async()=>{entered.resolve();await release.promise;};
 if(stage==='read')h.valueHook=async()=>{entered.resolve();await release.promise;};
 h.fill();if(stage!=='queued')await entered.promise;
 const count=h.snapshotCount();h.takeover();release.resolve();await h.idle();
 assert.equal(h.snapshotCount(),count);assert.equal(h.actions.length,0);
});

test('manual chat draft entered during the last window lookup is preserved',async()=>{
 const h=harness();h.windowHook=async()=>{h.draft('人工刚输入的草稿');return h.win;};
 h.fill();await h.idle();assert.equal(h.actions.length,0);
});
for(const front of [null,{isForeground:false},{handle:81}])test(`fill rejects invalid final foreground before another protected read: ${JSON.stringify(front)}`,async()=>{
 const h=harness();h.windowHook=async()=>front&&({...h.win,...front});
 h.fill();await h.idle();
 assert.equal(h.snapshotCount(),1);assert.equal(h.valueReads,1);assert.equal(h.actions.length,0);
});
test('fill refuses an initially background window without reading its tree',async()=>{
 const h=harness();h.live({...h.win,isForeground:false});h.fill();await h.idle();
 assert.equal(h.snapshotCount(),0);assert.equal(h.valueReads,0);assert.equal(h.actions.length,0);
});
for(const reason of ['manual edit','paused'])test(`fill write pending: ${reason} cannot publish observing or verified`,async()=>{
 const h=harness(false,true),entered=deferred(),release=deferred();
 h.writeHook=async()=>{entered.resolve();await release.promise;};
 h.fill();await entered.promise;
 if(reason==='manual edit')h.takeover();else h.settings({paused:true});
 release.resolve();await h.idle();
 assert.equal(h.observations.filter(x=>x.observing).length,0);
 assert.equal(h.results.filter(x=>x.status==='verified').length,0);
 assert.equal(h.actions.length,1,'the completed action must never be replayed');
});
for(const stage of ['window','write'])test(`observe ${stage}: invalidation prevents publishing old observing authority`,async()=>{
 const h=harness(),entered=deferred(),release=deferred();
 h.set('follow=false;ready=true;visible=true');h.change('t1',2,false);
 const hook=async()=>{entered.resolve();await release.promise;return h.win;};
 if(stage==='window')h.windowHook=hook;else h.writeHook=hook;
 const work=h.observe();await entered.promise;
 h.set('authorizationGeneration++');h.ctx.adapter.revoke();release.resolve();await work;
 assert.equal(h.observations.filter(x=>x.observing).length,0);
});
const changes = {
  'manual edit': h => h.cancel(),
  closed: h => h.close(),
  revoked: h => h.settings({permission: false}),
  paused: h => h.settings({paused: true}),
  'pause-resume before queued invalidation': h => {h.settings({paused: true}); h.settings({paused: false});},
  'binding invalidated': h => h.ctx.adapter.invalidate('mock disconnect'),
  'customer changed': h => h.change('t2'),
  'new message': h => h.change('t1', 2),
  'foreground lost': h => h.live({...h.win, isForeground: false}),
  'window replaced': h => h.live({...h.win, handle: 81}),
  'process replaced': h => h.live({...h.win, pid: 43}),
  'executable replaced': h => h.live({...h.win, exePath: '/mock/other'}),
  disconnected: h => h.live(null),
};

function assertQueryError(h, code) {
  assert.equal(h.results.length, 1);
  const result = h.results[0];
  assert.equal(result.type, 'support.aiResult');
  assert.equal(result.status, 'error');
  assert.equal(result.errorCode, code);
  assert.equal(result.requestId, h.request.requestId);
  assert.deepEqual({...result.binding}, h.request.binding);
  assert.equal(result.candidates.length, 0);
  assert.equal(h.set('aiInflight.size'), 0);
  assert.equal(h.ctx.adapter.matches(h.request.binding), true);
}

test('a busy request ID stays retired after the HTTP slots are released', async () => {
  const h=harness(), release=deferred(), inflight=[];
  for(const [index,requestId] of ['first','second','third'].entries()){
    h.change('t1',Array.from({length:index+1},(_,i)=>i+1));
    const entered=deferred();
    h.httpHook=async()=>{entered.resolve();await release.promise;};
    inflight.push(h.ask({...h.request,requestId,binding:h.ctx.adapter.current.binding}));
    await entered.promise;
  }
  h.change('t1',[1,2,3,4]);
  const busy={...h.request,binding:h.ctx.adapter.current.binding};
  await h.ask(busy);
  await h.ask(busy);
  assert.equal(h.results.length,1);
  assert.equal(h.results[0].requestId,h.request.requestId);
  assert.equal(h.results[0].errorCode,'QUERY_BUSY');
  assert.equal(h.set('aiRequestIds.size'),4);
  release.resolve();
  await Promise.all(inflight);
  const snapshots=h.snapshotCount();
  await h.ask(busy);
  assert.equal(h.calls.length,3);
  assert.equal(h.snapshotCount(),snapshots);
  assert.equal(h.results.filter(x=>x.requestId===h.request.requestId).length,1);
  await h.ask({...busy,requestId:'new-explicit-request',automatic:false,previousRequestId:busy.requestId});
  assert.equal(h.calls.length,4);
});

test('a full retirement ledger never evicts an ID or accepts an unrecorded request', async () => {
  const h=harness();
  h.set('for(let i=0;i<199;i++)aiRequestIds.add("prior-"+i)');
  await h.ask();
  assert.equal(h.set('aiRequestIds.size'),200);
  const snapshots=h.snapshotCount();
  await h.ask({...h.request,requestId:'over-budget'});
  await h.ask({...h.request,requestId:'prior-0'});
  await h.ask();
  assert.equal(h.set('aiRequestIds.size'),200);
  assert.equal(h.snapshotCount(),snapshots);
  assert.equal(h.calls.length,1);
  assert.equal(h.results.length,1);
});

for (const [shape, error] of [
  ['structured error code', Object.assign(Error('mock deadline'), {code: 'TIMEOUT'})],
  ['buffered HTTP error message', Error('HTTP request timed out: context deadline exceeded')],
]) {
  test(`HTTP deadline with ${shape} sends one bound timeout terminal without retry`, async () => {
    const h = harness();
    h.httpHook = () => Promise.reject(error);
    await h.ask();
    await h.ask();
    assertQueryError(h, 'QUERY_TIMEOUT');
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].options.timeout, 30000);
    await h.ask({...h.request,automatic:false,requestId:'timeout-recheck',previousRequestId:h.request.requestId});
    assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
    assert.equal(h.calls.length,1);
  });
}

for(const status of [408,504]){
  test(`HTTP ${status} leaves Query delivery unconfirmed and forbids recheck`,async()=>{
    const h=harness();
    h.httpResponse={status,data:{}};
    await h.ask();
    assertQueryError(h,'QUERY_TIMEOUT');
    await h.ask({...h.request,automatic:false,requestId:'gateway-recheck',previousRequestId:h.request.requestId});
    assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
    assert.equal(h.calls.length,1);
  });
}

for (const [label, response] of [
  ['HTTP 502 with an empty body', {status:502,data:''}],
  ['HTTP 503 with an empty body', {status:503,data:''}],
  ['HTTP 404 without a Query receipt', {status:404,data:{message:'Not found'}}],
  ['HTTP 200 without a Query receipt', {status:200,data:{}}],
  ['HTTP 200 with another request ID', {status:200,data:{code:0,message:'ok',data:{
    request_id:'different-query',product_slug:'support',
  }}}],
  ['HTTP 200 routed to another project', {status:200,data:{code:0,message:'ok',data:{
    request_id:'query-1',product_slug:'support',actual_product_slug:'other-project',
  }}}],
]) {
  test(`${label} leaves Query delivery unconfirmed and forbids recheck`, async () => {
    const h = harness();
    h.httpResponse = response;
    await h.ask();
    await h.ask();
    assertQueryError(h, 'QUERY_OUTCOME_UNKNOWN');
    await h.ask({...h.request,requestId:'duplicate-automatic'});
    assert.equal(h.results.at(-1).errorCode, 'QUERY_ALREADY_ATTEMPTED');
    await h.ask({...h.request,automatic:false,requestId:'uncertain-recheck',previousRequestId:h.request.requestId});
    assert.equal(h.results.at(-1).errorCode, 'QUERY_RECHECK_UNAVAILABLE');
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.actions, []);
  });
}

test('a completed Query response with a provider mismatch still permits an explicit recheck', async () => {
  const h = harness();
  h.httpResponse = {status:200,data:{code:0,message:'ok',data:{
    request_id:h.request.requestId,product_slug:'support',delivery_mode_applied:'draft',
    delivery_status:'draft_only',direct_reply_allowed:false,selected_answer_strategy:'context_codex_cli',
  }}};
  await h.ask();
  assertQueryError(h, 'PROVIDER_MISMATCH');
  assert.equal(h.calls.length, 1);
  h.httpResponse = null;
  await h.ask({...h.request,automatic:false,requestId:'completed-recheck',previousRequestId:h.request.requestId});
  assert.equal(h.results.at(-1).status, 'ready');
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.actions, []);
});

for (const [status, code] of [[503,'QUERY_OUTCOME_UNKNOWN'], [504,'QUERY_TIMEOUT']]) {
  test(`an AX readback failure cannot turn HTTP ${status} into a recoverable query`, async () => {
    const h = harness();
    h.httpResponse = {status,data:''};
    h.readHook = count => {if(count===3)throw Error('mock readback unavailable');};
    await h.ask();
    assertQueryError(h, code);
    assert.equal(h.snapshotCount(), 4);
    await h.ask({...h.request,automatic:false,requestId:'after-ax-recovery',previousRequestId:h.request.requestId});
    assert.equal(h.results.at(-1).errorCode, 'QUERY_RECHECK_UNAVAILABLE');
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.actions, []);
  });
}

for (const [phase, read] of [['preflight', 1], ['dispatch', 2], ['result', 3]]) {
  test(`bound ${phase} AX exception sends one Host terminal after independent proof and no retry`, async () => {
    const h = harness();
    h.readHook = count => {if (count === read) throw Error('mock AX unavailable');};
    await h.ask();
    await h.ask();
    assertQueryError(h, 'QUERY_HOST_UNAVAILABLE');
    assert.equal(h.calls.length, read === 3 ? 1 : 0);
    assert.equal(h.snapshotCount(), read+1);
  });
}

test('a malformed snapshot followed by independent exact proof sends only the Host error', async () => {
  const h=harness();
  h.readHook=(count,snapshot)=>{if(count===1)snapshot.complete=false;};
  await h.ask();
  assertQueryError(h,'QUERY_HOST_UNAVAILABLE');
  assert.equal(h.snapshotCount(),2);
  assert.equal(h.calls.length,0);
});

test('an independently verified pre-dispatch Host failure still permits an explicit recheck', async () => {
  const h = harness();
  h.readHook = count => {if(count===1)throw Error('mock pre-dispatch AX failure');};
  await h.ask();
  assertQueryError(h, 'QUERY_HOST_UNAVAILABLE');
  assert.equal(h.calls.length, 0);
  await h.ask({...h.request,requestId:'duplicate-automatic'});
  assert.equal(h.results.at(-1).errorCode, 'QUERY_ALREADY_ATTEMPTED');
  assert.equal(h.calls.length, 0);
  await h.ask({...h.request,automatic:false,requestId:'verified-recheck',previousRequestId:h.request.requestId});
  assert.equal(h.results.at(-1).status, 'ready');
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.actions, []);
});

test('a second confirmed non-dispatch exhausts the recovery for the same unanswered turn', async () => {
  const h=harness();
  h.readHook=count=>{if(count===1||count===3)throw Error('mock pre-dispatch AX failure');};
  await h.ask();
  assertQueryError(h,'QUERY_HOST_UNAVAILABLE');
  await h.ask({...h.request,automatic:false,requestId:'one-recovery',previousRequestId:h.request.requestId});
  assert.equal(h.results.at(-1).errorCode,'QUERY_RECOVERY_EXHAUSTED');
  h.readHook=null;
  await h.ask({...h.request,automatic:false,requestId:'second-recovery',previousRequestId:'one-recovery'});
  assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
  assert.equal(h.calls.length,0);
  assert.deepEqual(h.actions,[]);
});

for(const [reason,change] of [
  ['an unobserved contact switch',h=>h.change('t2',1,false)],
  ['an unobserved newer message',h=>h.change('t1',[1,2,3],false)],
  ['a new active epoch',h=>h.gap()],
  ['an inactive fixture',h=>h.proof(state=>{state.active=false;})],
  ['a missing arrival witness',h=>h.proof(state=>{state.arrivals.pop();})],
  ['an unreadable recovery snapshot',()=>{}],
]){
  test(`post-HTTP AX failure with ${reason} quarantines the old result and re-establishes a baseline`,async()=>{
    const h=harness();
    h.change('t1',[1,2]);
    const request={...h.request,automatic:true,binding:h.ctx.adapter.current.binding};
    assert.equal(h.ctx.adapter.current.queryEligible,true);
    h.ctx.observe=h.ctx.realObserve;
    h.readHook=(count,captured)=>{
      if(count===3){change(h);throw Error('mock result snapshot failure');}
      if(count===4&&reason==='an unreadable recovery snapshot')captured.truncated=true;
    };
    await h.ask(request);
    await h.idle();
    assert.equal(h.calls.length,1);
    assert.equal(h.snapshotCount(),5);
    assert.equal(h.results.length,0);
    assert.equal(h.ctx.adapter.matches(request.binding),false);
    assert.equal(h.ctx.adapter.current.observing,true);
    assert.equal(h.ctx.adapter.current.queryEligible,false);
    await h.ask(request);
    await askCurrent(h,'automatic-on-quarantined-baseline');
    assert.equal(h.calls.length,1);
    assert.equal(h.results.length,1);
    assert.equal(h.results[0].errorCode,'QUERY_INELIGIBLE');
  });
}

for(const reason of ['scoped cancellation','revocation']){
  test(`${reason} during AX recovery prevents any further proof or old terminal`,async()=>{
    const h=harness(),entered=deferred(),release=deferred();
    let lookups=0;
    h.windowHook=()=>{lookups++;return h.win;};
    h.readHook=async count=>{
      if(count===1)throw Error('first snapshot failed');
      entered.resolve();await release.promise;
    };
    const work=h.ask();
    await entered.promise;
    if(reason==='revocation')h.settings({permission:false});else h.cancel();
    release.resolve();
    await work;
    await h.idle();
    assert.equal(h.snapshotCount(),2);
    assert.equal(lookups,0);
    assert.equal(h.calls.length,0);
    assert.equal(h.results.length,0);
  });
}

test('a stale-result logging error cannot bypass required recovery proof',async()=>{
  const h=harness();
  h.ctx.log=type=>{if(type==='ai-stale')throw Error('mock diagnostic failure');};
  h.readHook=count=>{
    if(count===3){h.change('t2',1,false);throw Error('mock result snapshot failure');}
  };
  await h.ask();
  await h.idle();
  assert.equal(h.calls.length,1);
  assert.equal(h.snapshotCount(),4);
  assert.equal(h.results.length,0);
  assert.equal(h.ctx.adapter.current.observing,false);
});

for (const phase of ['preflight', 'result']) {
  test(`bound ${phase} queue rejection sends one Host terminal without bypassing the AX queue`, async () => {
    const h = harness();
    if (phase === 'preflight') h.set('queueDepth=16');
    else h.httpHook = () => h.set('queueDepth=16');
    await h.ask();
    await h.ask();
    assertQueryError(h, 'QUERY_HOST_UNAVAILABLE');
    assert.equal(h.calls.length, phase === 'preflight' ? 0 : 1);
    assert.equal(h.snapshotCount(), phase === 'preflight' ? 0 : 2);
  });
}

for (const [reason, change] of Object.entries(changes)) {
  test(`preflight AX rejection after ${reason} sends no terminal and starts no new AX read`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    let checks = 0;
    h.windowHook = () => {checks++; return h.currentWindow();};
    h.readHook = async () => {entered.resolve(); await release.promise; throw Error('mock AX unavailable');};
    const work = h.ask();
    await entered.promise;
    change(h);
    release.resolve();
    await work;
    assert.equal(h.calls.length, 0);
    assert.equal(h.results.length, 0);
    assert.equal(h.snapshotCount(), 1);
    if (['manual edit','closed','revoked','paused','pause-resume before queued invalidation',
      'binding invalidated','customer changed','new message'].includes(reason)) assert.equal(checks, 0);
  });
}

test('queue rejection terminal rechecks the adapter binding after the foreground lookup', async () => {
  const h = harness(), entered = deferred(), release = deferred();
  h.set('queueDepth=16');
  h.windowHook = async () => {entered.resolve(); await release.promise; return h.win;};
  const work = h.ask();
  await entered.promise;
  h.change('t2');
  release.resolve();
  await work;
  assert.equal(h.results.length, 0);
  assert.equal(h.snapshotCount(), 0);
  assert.equal(h.calls.length, 0);
});

test('late HTTP completion after revocation skips result queue work even when the queue is full', async () => {
  const h = harness(), entered = deferred(), release = deferred();
  let queueTouches = 0, lookups = 0;
  h.httpHook = async () => {entered.resolve(); await release.promise;};
  const work = h.ask();
  await entered.promise;
  h.settings({permission: false});
  h.set('queueDepth=16');
  h.ctx.automation.pause = () => {queueTouches++;};
  h.windowHook = () => {lookups++; return h.win;};
  release.resolve();
  await work;
  assert.equal(h.results.length, 0);
  assert.equal(h.snapshotCount(), 2);
  assert.equal(queueTouches, 0);
  assert.equal(lookups, 0);
});

test('a failed terminal delivery is not retried or sent back through the observation queue', async () => {
  const h = harness();
  let deliveries = 0;
  h.ctx.panel.postMessage = async () => {deliveries++; throw Error('mock bridge unavailable');};
  h.readHook = count => {if(count===1)throw Error('mock AX unavailable');};
  await h.ask();
  await h.ask();
  assert.equal(deliveries, 1);
  assert.equal(h.snapshotCount(), 2);
  assert.equal(h.calls.length, 0);
  assert.equal(h.ctx.adapter.matches(h.request.binding), true);
  assert.equal(h.set('aiInflight.size'), 0);
});

for (const reason of ['no query configuration', 'automatic request ineligible', 'no pending customer turn']) {
  test(`bound ${reason} sends one non-dispatch terminal`, async () => {
    const h = harness(reason !== 'no query configuration',false,reason !== 'automatic request ineligible');
    if (reason === 'no pending customer turn') {
      h.change('t1', []);
      h.request.binding = {...h.ctx.adapter.current.binding};
    }
    await h.ask();
    await h.ask();
    assertQueryError(h, reason==='no query configuration'?'QUERY_NOT_DISPATCHED':'QUERY_INELIGIBLE');
    assert.equal(h.calls.length, 0);
    assert.equal(h.snapshotCount(), 0);
    if(reason==='automatic request ineligible'){
      await h.ask({...h.request,automatic:false,requestId:'ineligible-recheck',previousRequestId:h.request.requestId});
      assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
      assert.equal(h.calls.length,0);
    }
  });
}

test('an observation gap blocks even a new request until a fresh baseline exists', async () => {
  const h = harness(false);
  h.set('authorizationGeneration++;observationGap=true');
  await h.ask();
  assert.equal(h.ctx.adapter.matches(h.request.binding), true);
  assert.equal(h.results.length, 0);
  assert.equal(h.snapshotCount(), 0);
  assert.equal(h.calls.length, 0);
});

for (const phase of ['preflight', 'dispatch']) {
  test(`${phase}: an AX-confirmed session change suppresses the terminal before observation catches up`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    if (phase === 'preflight') h.change('t2', 1, false);
    else {
      let lookups = 0;
      h.windowHook = async () => {
        if (++lookups === 2) {entered.resolve(); await release.promise;}
        return h.win;
      };
    }
    const work = h.ask();
    if (phase === 'dispatch') {
      await entered.promise;
      h.change('t2', 1, false);
      release.resolve();
    }
    await work;
    assert.equal(h.calls.length, 0);
    assert.equal(h.results.length, 0);
    assert.equal(h.snapshotCount(), phase === 'preflight' ? 1 : 2);
  });
}

for (const [name, change] of Object.entries(changes)) {
  test(`AX pending: ${name} prevents customer text dispatch`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    h.readHook = async n => {if (n === 1) {entered.resolve(); await release.promise;}};
    const work = h.ask();
    await entered.promise;
    change(h);
    release.resolve();
    await work;
    assert.equal(h.calls.length, 0, 'customer text must not reach HTTP');
    assert.equal(h.results.length, 0);
  });
  test(`HTTP pending: ${name} prevents stale result publication`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    h.httpHook = async () => {entered.resolve(); await release.promise;};
    const work = h.ask();
    await entered.promise;
    change(h);
    release.resolve();
    await work;
    assert.equal(h.calls.length, 1);
    assert.equal(h.results.length, 0);
    assert.equal(h.set('aiInflight.size'), 0);
  });
}
for (const flag of ['closed', 'revoked', 'paused']) {
  test(`result AX pending: ${flag} is rechecked after asynchronous reads`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    h.readHook = async n => {if (n === 3) {entered.resolve(); await release.promise;}};
    const work = h.ask();
    await entered.promise;
    // Exercise the flag check independently of adapter generation invalidation.
    h.set(`${flag}=true`);
    release.resolve();
    await work;
    assert.equal(h.calls.length, 1);
    assert.equal(h.results.length, 0);
  });
}
for (const [name, change] of Object.entries(changes)) {
  test(`dispatch window lookup pending: ${name} prevents HTTP`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    let lookups = 0;
    h.windowHook = async () => {
      if (++lookups === 2) {entered.resolve(); await release.promise;}
      return h.currentWindow();
    };
    const work = h.ask();
    await entered.promise;
    change(h);
    // Window changes are returned by the pending independent lookup.
    h.windowHook = null;
    release.resolve();
    await work;
    assert.equal(h.calls.length, 0);
    assert.equal(h.results.length, 0);
  });
}
for (const reason of ['foreground lost', 'window replaced', 'process replaced', 'executable replaced', 'disconnected']) {
  test(`final dispatch AX pending: ${reason} prevents HTTP before observation catches up`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    h.readHook = async count => {if (count === 2) {entered.resolve(); await release.promise;}};
    const work = h.ask();
    await entered.promise;
    changes[reason](h);
    release.resolve();
    await work;
    assert.equal(h.calls.length, 0);
    assert.equal(h.results.length, 0);
  });
}
for (const [customer, message] of [['t2', 1], ['t1', 2]]) {
  test(`HTTP pending: fresh AX detects ${customer}/${message} before adapter observation catches up`, async () => {
    const h = harness(), entered = deferred(), release = deferred();
    h.httpHook = async () => {entered.resolve(); await release.promise;};
    const work = h.ask();
    await entered.promise;
    h.change(customer, message, false);
    release.resolve();
    await work;
    assert.equal(h.calls.length, 1);
    assert.equal(h.results.length, 0);
  });
}
test('permission changes during the final window lookup prevent dispatch', async () => {
  const h = harness();
  h.windowHook = async () => {h.settings({paused: true}); h.settings({paused: false}); return h.win;};
  await h.ask();
  assert.equal(h.calls.length, 0);
});
test('duplicate requests during and after HTTP cannot dispatch twice', async () => {
  const h = harness(), entered = deferred(), release = deferred();
  h.httpHook = async () => {entered.resolve(); await release.promise;};
  const work = h.ask();
  await entered.promise;
  await h.ask();
  release.resolve();
  await work;
  await h.ask();
  assert.equal(h.calls.length, 1);
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].requestId, h.request.requestId);
  assert.equal(h.results[0].status, 'ready');
  assert.equal(h.calls[0].payload.query, '退款进度？');
  assert.equal(h.set('aiInflight.size'), 0);
});
test('HTTP disconnect leaves Query delivery unconfirmed and forbids recheck', async () => {
  const h = harness();
  h.httpHook = async () => {throw Error('mock connection closed');};
  await h.ask();
  assert.equal(h.calls.length, 1);
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].errorCode, 'QUERY_OUTCOME_UNKNOWN');
  assert.equal(h.set('aiInflight.size'), 0);
  await h.ask({...h.request,automatic:false,requestId:'disconnect-recheck',previousRequestId:h.request.requestId});
  assert.equal(h.results.at(-1).errorCode,'QUERY_RECHECK_UNAVAILABLE');
  assert.equal(h.calls.length,1);
});

test('manual cancel after HTTP starts no further protected AX read and cannot revive', async () => {
 const h=harness(),entered=deferred(),release=deferred();
 h.httpHook=async()=>{entered.resolve();await release.promise;};
 const work=h.ask();await entered.promise;const count=h.snapshotCount();
 h.cancel();release.resolve();await work;
 assert.equal(h.snapshotCount(),count);assert.equal(h.results.length,0);
 await h.ask();assert.equal(h.calls.length,1);
});

test('scoped Query cancel leaves another ticket and the draft seal alone', async()=>{
  const h=harness(),firstEntered=deferred(),secondEntered=deferred(),release=deferred();
  let seals=0;
  h.ctx.seal=()=>{seals++;};
  h.set('sealDraftInFlight=seal');
  h.httpHook=async()=>{(h.calls.length===1?firstEntered:secondEntered).resolve();await release.promise;};
  const first=h.ask();await firstEntered.promise;
  h.change('t1',[1,2]);
  const second=h.ask({...h.request,requestId:'keep-current',binding:h.ctx.adapter.current.binding});
  await secondEntered.promise;
  h.takeover();
  h.cancel('unknown-id');
  h.cancel();
  assert.equal(h.set('aiInflight.get("query-1").cancelled'),true);
  assert.equal(h.set('aiInflight.get("keep-current").cancelled'),false);
  release.resolve();
  await Promise.all([first,second]);
  assert.equal(h.calls.length,2);
  assert.equal(h.snapshotCount(),5);
  assert.equal(seals,0);
  assert.equal(h.set('authorizationGeneration'),0);
  assert.deepEqual(h.results.map(result=>[result.requestId,result.status]),[['keep-current','ready']]);
});

test('manual cancel before queued AI work prevents the first protected read', async () => {
 const h=harness(),release=deferred();
 h.ctx.blocked=release.promise;h.set('queue=blocked');
 const work=h.ask();h.cancel();release.resolve();await work;
 assert.equal(h.snapshotCount(),0);assert.equal(h.calls.length,0);
});
for(const phase of [1,2])for(const reason of ['manual edit','revoked','paused','pause-resume before queued invalidation']){
 test(`fresh target lookup ${phase}: ${reason} prevents the next protected read`,async()=>{
  const h=harness(),entered=deferred(),release=deferred();let lookups=0;
  h.freshHook=async()=>{if(++lookups===phase){entered.resolve();await release.promise;}return h.currentWindow();};
  const work=h.ask();await entered.promise;const count=h.snapshotCount();
  changes[reason](h);release.resolve();await work;
  assert.equal(h.snapshotCount(),count);assert.equal(h.calls.length,phase-1);assert.equal(h.results.length,0);
 });
}
