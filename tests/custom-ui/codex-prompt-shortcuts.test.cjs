'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createHash, webcrypto } = require('node:crypto');

// VM memory simulations only: no OpenDesk process, desktop, clipboard or OS writes.
// Run the production module, expanding only its returned session for test access.
const toolPath = path.resolve(__dirname, '../../apps/codex-prompt-shortcuts/tool.js');
const toolSource = fs.readFileSync(toolPath, 'utf8');
const sessionReturn = 'return {run:main,allowAppQuit,reveal,requestQuit,mainWindowReady};';
assert.equal(toolSource.split(sessionReturn).length, 2, 'expected one session return');
const clone = value => JSON.parse(JSON.stringify(value));
const error = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });
const prompt = { id: 'ps_12345678', body: '你好', label: '你好', name: '测试', enabled: true, order: 0 };
const library = () => ({ schemaVersion: 1, revision: 0, prompts: [clone(prompt)],
  settings: { appBundleId: '', offsetX: 0, offsetY: 0 } });
const codex = () => ({ id: 'mac:101:501', pid: 101, handle: 501, title: 'Codex',
  exePath:'/fixture/Codex',x: 100, y: 100, width: 1000, height: 800, isForeground: true });

async function harness(initial = library(), follow = true, mode, shared, executionEnvironment = {}, sessionOptions = {}, automationHost) {
  const root = '/virtual/.runtime/examples/custom-ui/codex-prompt-shortcuts';
  const file = root + '/library.json', lock = root + '/library.lock';
  const demo = JSON.parse(fs.readFileSync(path.join(path.dirname(toolPath), 'message-demo.json'), 'utf8'));
  if (shared?.enableDemoAd) demo.enabled = true;
  const files = shared?.files || new Map([[file, JSON.stringify(initial)], ['/virtual/scripts/message-demo.json', JSON.stringify(demo)],
    ['/virtual/scripts/targets.js', fs.readFileSync(path.join(path.dirname(toolPath), 'targets.js'), 'utf8')],
    ['/virtual/scripts/lock.js', fs.readFileSync(path.join(path.dirname(toolPath), 'lock.js'), 'utf8')],
    ['/virtual/scripts/recovery.js', fs.readFileSync(path.join(path.dirname(toolPath), 'recovery.js'), 'utf8')]]);
  const leases = shared?.leases || new Set();
  const calls = { reads: [], writes: [], creates: [], removes: [], copies: [],
    logs: [], toasts: [], notices: [], inserts: [], inserterOptions: [], discovers: [], confirms: [], appGets: [], current: [], gets: [], moves: [], hides: [] };
  const hooks = {};
  if (sessionOptions.external) {
    for (const name of ['manager-window.js', 'presentation.js']) {
      files.set('/virtual/scripts/' + name, fs.readFileSync(path.join(path.dirname(toolPath), name), 'utf8'));
    }
  }
  if(sessionOptions.appMode&&!shared?.omitCoordinator)files.set('/virtual/scripts/browser-library.js',
    fs.readFileSync(path.join(path.dirname(toolPath),'browser-library.js'),'utf8'));
  const directories=shared?.directories||new Set([root]);
  const panels = [];
  const toolbarIds = new Set();
  const timers = new Map(),timerDelays=new Map(),watchers=new Map();
  const events = new Map();
  let timerId = 0;
  const env = { active: codex(), applications: [{ bundleId: 'com.openai.codex' }],
    group: { identity:{kind:'bundleId',value:'com.openai.codex'},pids: [101], instances: [{ pid: 101 }] }, answers: [] };
  function on(listeners, type, fn) {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
    return { unsubscribe() { listeners.set(type, listeners.get(type).filter(f => f !== fn)); } };
  }
  async function emit(listeners, type, payload) {
    for (const fn of listeners.get(type) || []) await fn(payload);
  }
  function makePanel(spec) {
    const listeners = new Map(), controls = new Map();
    const state = { id: spec.id, hostPid: 900, nativeWindowId: 700 + panels.length,
      visible: false, onScreen: false, status: 'hidden',
      bounds: clone(spec.position.bounds || { x: 0, y: 0, ...spec.position.size }) };
    const panel = { spec, state,
      on: (type, fn) => on(listeners, type, fn),
      emitMessage: value => emit(listeners, 'message', { windowId: spec.id, value }),
      getState: async () => { await hooks.beforePanelState?.(panel); return clone(state); },
      show: async () => { if(hooks.beforeShow)await hooks.beforeShow(panel);
        Object.assign(state, { visible: true, onScreen: true, status: 'visible' });
        if (hooks.show) await hooks.show(panel); return clone(state); },
      hide: async () => { calls.hides.push(spec.id);
        return Object.assign(state, { visible: false, onScreen: false, status: 'hidden' }); },
      setPosition: async (x, y) => { calls.moves.push({ id: spec.id, x, y });
        if (hooks.move) await hooks.move(panel, x, y);
        else Object.assign(state.bounds, { x, y });
        return clone(state); },
      close: async () => {
        Object.assign(state, { visible: false, onScreen: false, status: 'closed' });
        await emit(listeners, 'close', { type: 'close', windowId: spec.id, reason: 'native' });
      },
      waitUntilClosed: async () => {if(hooks.waitUntilClosed)await hooks.waitUntilClosed(panel);},
      control(id) {
        // Reject misspelled/nonexistent controls instead of manufacturing a passing fake.
        assert.ok(spec.content.html.includes('id="' + id + '"'), 'unknown control ' + id);
        if (!controls.has(id)) {
          const handlers = new Map();
          const value = { value: '', checked: id === 'enabled', disabled: false };
          controls.set(id, { state: value,
            update: async patch => Object.assign(value, clone(patch)),
            getState: async () => clone(value),
            on: (type, fn) => on(handlers, type, fn),
            async emit(type, payload = {}) {
              if ('value' in payload) value.value = payload.value;
              if ('checked' in payload) value.checked = payload.checked;
              await emit(handlers, type, { type, windowId: spec.id, targetId: id, ...payload });
            } });
        }
        return controls.get(id);
      } };
    panels.push(panel);
    return panel;
  }
  function NativeToolbar(options) {
    if (options.id && toolbarIds.has(options.id)) throw error('DUPLICATE_ID');
    if (options.id) toolbarIds.add(options.id);
    const panel = makePanel({ id: options.id ?? 'nativeBar' + panels.length, kind: 'floating', native: true,
      options: clone(options), position: { bounds: { x: options.position.x, y: options.position.y,
        width: 60, height: 88 } } }); // Simulated native geometry, not a Runtime claim.
    const buttons = new Map();
    const items = [];
    const updateHeight = () => { panel.state.bounds.height=40+48*buttons.size+8*(items.length-buttons.size); };
    const checkStructure = () => {
      for(const [index,item] of items.entries()) if(item.separator)
        assert.ok(items[index-1]&&!items[index-1].separator&&items[index+1]&&!items[index+1].separator,
          'separator must be between buttons');
      assert.ok(buttons.size<=82,'native vertical button capacity');
    };
    const {show,close,setPosition}=panel;
    const nativeWindowId=panel.state.nativeWindowId;
    let shown=false;
    let anchor=options.position.mode==='anchor'?options.position:null;
    const applyPlacement=placement=>{
      const {width,height}=panel.state.bounds;
      const margin=placement.margin??0;
      const x={left:margin,center:(1920-width)/2,right:1920-width-margin};
      const y={top:margin,center:(1080-height)/2,bottom:1080-height-margin};
      Object.assign(panel.state.bounds,{x:x[placement.horizontal],y:y[placement.vertical]});
    };
    panel.state.nativeWindowId=null;
    panel.show=async()=>{
      checkStructure();
      if(!shown&&anchor)applyPlacement(anchor);
      shown=true;
      panel.state.nativeWindowId=nativeWindowId;
      return show();
    };
    panel.setPosition=async(x,y)=>{anchor=null;return setPosition(x,y);};
    panel.close=async()=>{
      // The Runtime unregisters a fixed ID on native close events only.
      if(shown)toolbarIds.delete(options.id);
      return close();
    };
    panel.buttons = buttons;
    panel.items = items;
    panel.addButton = (id, label, icon, callback) => {
      assert.equal(shown,false,'native structure is immutable after show');
      assert.ok(buttons.size < 82, 'native vertical capacity');
      assert.ok(!items.some(item=>item.id===id));
      buttons.set(id, { label, icon: clone(icon), callback, disabled: false });
      items.push({id});
      updateHeight();
    };
    panel.removeButton = id => {
      assert.equal(shown,false,'native structure is immutable after show');
      assert.ok(buttons.delete(id));
      const index=items.findIndex(item=>item.id===id);
      const start=items[index-1]?.separator?index-1:index;
      const end=items[index+1]?.separator?index+2:index+1;
      items.splice(start,end-start);
      updateHeight();
    };
    if(automationHost){
      let nextButton=0;
      panel.replaceButtons=async entries=>{
        assert.equal(shown,true);
        await hooks.replaceButtons?.(panel,entries);
        const ids=[];
        buttons.clear();
        items.length=0;
        for(const entry of entries){
          if(entry.separator===true){
            assert.deepEqual(Object.keys(entry),['separator']);
            items.push({separator:true});
            continue;
          }
          const {label,icon,callback}=entry,id='replacement-'+(++nextButton);
          ids.push(id);
          items.push({id});
          buttons.set(id,{label,icon:clone(icon),callback,disabled:false,active:false});
        }
        checkStructure();
        updateHeight();
        return ids;
      };
    }
    panel.addSeparator = id => {
      assert.equal(shown,false,'native structure is immutable after show');
      assert.ok(!items.some(item=>item.id===id),'unique separator id');
      assert.ok(items.length&&!items.at(-1).separator,'separator must follow content');
      items.push({id,separator:true});
      updateHeight();
    };
    panel.setPlacement = async placement => {
      await hooks.setPlacement?.(panel,placement);
      anchor=clone(placement);
      panel.placement=anchor;
      if(!shown)return clone(anchor);
      applyPlacement(anchor);
      return panel.getState();
    };
    panel.updateButton = async (id, patch) => {
      assert.ok(buttons.has(id));
      if ('label' in patch) assert.ok(Array.from(patch.label).length > 0 &&
        Array.from(patch.label).length <= 60, 'native label must contain 1–60 Unicode characters');
      if (hooks.updateButton) await hooks.updateButton(panel, id, patch);
      Object.assign(buttons.get(id), clone(patch));
      return panel.getButtonState(id);
    };
    panel.getButtonState = async id => ({ id, revision: 1, label: buttons.get(id).label,
      disabled: buttons.get(id).disabled, active: buttons.get(id).active, badge: buttons.get(id).badge??'', icon: clone(buttons.get(id).icon) });
    panel.click = async id => {
      const button = buttons.get(id); assert.ok(button);
      if (!button.disabled) await button.callback();
    };
    panel.onError = callback => { panel.errorHandler = callback; };
    return panel;
  }
  const context = {
    File: {
      cwd: () => '/virtual', join: (...parts) => path.posix.join(...parts), ensureDir:target=>directories.add(target),
      exists: target => files.has(target),
      stat:target=>files.has(target)?{type:'file'}:directories.has(target)?{type:'directory'}:null,
      realPath:target=>target,
      move(source,target){
        if(!files.has(source))throw error('FILE_NOT_FOUND');
        hooks.beforeMove?.(source,target);
        files.set(target,files.get(source));files.delete(source);
      },
      listDir: target => Array.from(files.keys()).filter(p=>path.posix.dirname(p)===target).map(p=>path.posix.basename(p)),
      async readJSON(target, options = {}) {
        calls.reads.push(target);
        if (hooks.readJSON) return clone(await hooks.readJSON(target, options));
        if (!files.has(target)) {
          if ('defaultValue' in options) return clone(options.defaultValue);
          throw error('FILE_NOT_FOUND');
        }
        return JSON.parse(files.get(target));
      },
      async writeJSON(target, value, options) {
        calls.writes.push({ target, value: clone(value), options: clone(options) });
        if (hooks.writeJSON) return hooks.writeJSON(target, clone(value));
        files.set(target, JSON.stringify(value));
      },
      writeNew(target, text) {
        calls.creates.push({ target, text });
        if (hooks.writeNew) return hooks.writeNew(target, text);
        if (files.has(target)) throw error('ALREADY_EXISTS');
        files.set(target, text);
      },
      open(target, mode) {
        if (!files.has(target)) {
          if (mode === 'r') throw error('FILE_NOT_FOUND');
          files.set(target, '');
        }
        let closed = false, owned = false;
        const check = () => { if (closed) throw error('HANDLE_CLOSED'); };
        return {
          tryLock() { check(); if (owned) return true;
            if (leases.has(target)) return false;
            leases.add(target); owned = true; return true; },
          read(max) { check(); if (hooks.lockRead) return hooks.lockRead(target);
            const value = files.get(target);
            if (Buffer.byteLength(value) > max) throw error('READ_LIMIT');
            return value; },
          readBytes(max) { check();return new TextEncoder().encode(this.read(max)).buffer; },
          truncate(size) { check(); files.set(target, Buffer.from(files.get(target)).subarray(0, size).toString()); },
          write(value) { check(); if (hooks.lockWrite) hooks.lockWrite(target, value);
            files.set(target, files.get(target) + value); },
          sync() { check(); if (hooks.lockSync) hooks.lockSync(target); },
          close() { if (closed) return; closed = true;
            if (owned) leases.delete(target);
            if (hooks.lockClose) hooks.lockClose(target); }
        };
      },
      read(target) {
        if (hooks.read) return hooks.read(target);
        if (!files.has(target)) throw error('FILE_NOT_FOUND');
        return files.get(target);
      },
      remove(target) {
        calls.removes.push(target);
        if (hooks.remove) return hooks.remove(target);
        files.delete(target);
      }
    },
    ui: { createWindow: async spec => {
      if(hooks.createWindow)await hooks.createWindow(spec);
      return makePanel(spec);
    },
      getCapabilities: () => ({ enabled: true, available: true,
        window: { trustedWindow: sessionOptions.external === true } }),
      createTrustedWindow: async spec => {
        if (hooks.createTrustedWindow) await hooks.createTrustedWindow(spec);
        const panel=makePanel(spec);
        return Object.assign(panel, { postMessage: async value => hooks.trustedMessage?.(panel, clone(value)) });
      },
      toast: async value => {
        if(hooks.toast)await hooks.toast(value);
        calls.toasts.push(clone(value));
        const handle={options:clone(value),closed:false,updates:[],
          update:async patch=>{
            if(hooks.noticeUpdate)await hooks.noticeUpdate(handle,patch);
            if(handle.closed)return {applied:false,reason:'closed',state:{status:'closed'}};
            Object.assign(handle.options,clone(patch));handle.updates.push(clone(patch));
            calls.toasts.push(clone(handle.options));return {applied:true,state:{status:'visible'}};
          },close:async()=>{handle.closed=true;return {status:'closed'};}};
        calls.notices.push(handle);return handle;
      },
      closeAll: async () => { for (const panel of panels.slice()) await panel.close(); } },
    FloatingWindow: NativeToolbar,
    path: path.posix,
    Execution: {scriptDir:'/virtual/scripts',env:{OPENDESK_CODEX_SHORTCUTS_MODE:mode,...executionEnvironment}},
    // Persistent path selection and real migration are tested in storage.test;
    // keep these manager/interaction tests on their existing in-memory library.
    OpenDeskPromptStorage:{initialize:async ({verified,empty,...options})=>{
      calls.storageOptions=options;
      return {dir:root,file,lockPath:lock,status:'loaded',lockRecovery:[],
        sessionLease:{close(){calls.sessionReleased=true;}},
        data:verified(await context.File.readJSON(file,{defaultValue:empty()}))};
    }},
    OpenDeskPromptInsertion: {
      discoverRuntimeEditor: async options => { calls.discovers.push(clone(options));
        if(hooks.discover)return hooks.discover(options);
        return {editorSelector:{role:'textField',identifier:'fixture-composer'},layout:{window:clone(env.active)}}; },
      calibrateRuntimeEditor: async () => { env.calibrated=true;if(hooks.calibrate)return hooks.calibrate();
        return {editorSelector:{role:'textField',identifier:'fixture-composer'},layout:{window:clone(env.active)}}; },
      createRuntimeInserter: options => { (calls.liveInserterOptions??=[]).push(options);
        calls.inserterOptions.push(clone(options));hooks.inserterOptions?.(options);return {
        prepare:async()=>{if(options.pinEditor)await hooks.preparePinned?.(options);},
        dispose:async()=>{if(options.pinEditor)await hooks.disposePinned?.(options);},setOnPhase(){},insert: async (body,onNoInputFocus,dispatch) => {
        calls.inserts.push(body); return hooks.insert ? hooks.insert(onNoInputFocus,dispatch) : env.calibrated?{status:'inserted',verified:true,actionState:'acknowledged'}:
          {status:'rejected',code:'INPUT_STATE_UNVERIFIABLE',actionState:'not_started'};
      }};}
    },
    Accessibility:{find:async(selector,options)=>{
      assert.equal(['/fixture/WorkBuddy','/fixture/Antigravity'].includes(options.within.exePath),true);
      assert.equal(selector.role,'textField');
      const ref={window:clone(options.within),generation:env.workBuddyDraftGeneration};
      (calls.workBuddyRefs??=new Set()).add(ref);
      return ref;
    },read:async(ref,options)=>{
      await hooks.workBuddyRefRead?.(ref,options);
      if(!calls.workBuddyRefs.has(ref)||ref.generation!==env.workBuddyDraftGeneration)
        throw Object.assign(new Error('stale WorkBuddy editor'),{code:'STALE_TARGET'});
      const within=env.active?.id===ref.window.id?env.active:ref.window;
      const root=hooks.composer({within,properties:[...options.properties,'selected']}).root;
      const findTextArea=node=>!node?null:node.nativeRole==='AXTextArea'?node:
        (node.children||[]).map(findTextArea).find(Boolean)||null;
      return {properties:clone(findTextArea(root))};
    },release:async ref=>{
      assert.equal(calls.workBuddyRefs.delete(ref),true);
      return true;
    },snapshot:async options=>{
      if(options.properties.includes('value'))
        assert.equal(['/fixture/WorkBuddy','/fixture/Antigravity'].includes(options.within.exePath),true);
      if(hooks.composer)return hooks.composer(options);
      return {complete:true,truncated:false,root:{role:'window',children:[{
        role:'textField',identifier:'fixture-composer',enabled:true,children:[],
        bounds:{x:env.active.x+100,y:env.active.y+env.active.height-130,width:600,height:100,coordinateSpace:'screen'}}]}};
    }},
    System: { getPlatformInfo:()=>({processId:901,os:hooks.windowPlatform}),delay: async ms => { if (hooks.delay) await hooks.delay(ms); } },
    App: { list: () => clone(env.applications),isRunning:target=>hooks.running?.(clone(target))??true, get: target => {
      calls.appGets.push(clone(target));
      if(hooks.appGet)return hooks.appGet(target);
      if(!env.applications.some(a=>a.bundleId===target.bundleId))return null;
      return env.group && clone(env.group);
    } },
    window: {
      getCapabilities: () => ({ platform: hooks.windowPlatform }),
      get activate() { return hooks.activate; },
      getActiveWindow: async () => {if(hooks.forbidGlobal)assert.fail('global active');
        return hooks.active?hooks.active():clone(env.active);},
      watchAppWindow: (scope,callback)=>{
        if(hooks.watch)return hooks.watch(scope,callback);
        watchers.set(scope.pid,callback);
        return {capabilities:{backend:'test-native'},unsubscribe(){watchers.delete(scope.pid);}};
      },
      getAppWindow: async scope => {if(hooks.scoped)return hooks.scoped(clone(scope));
        assert.deepEqual(clone(scope),{pid:101,exePath:'/fixture/Codex'});return clone(env.active);},
      get: async target => { calls.gets.push(clone(target));
        return hooks.get ? hooks.get(target) : clone(env.active); },
      current: async target => { if(hooks.forbidGlobal)assert.fail('global current');calls.current.push(clone(target));
        return hooks.current ? hooks.current(target) : clone(target); }
    },
    Events: { on: (type, fn) => on(events, type, fn) },
    Screen: { getDisplays: () => hooks.displays ? clone(hooks.displays()) : [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }] },
    Dialog: { confirm: async options => {
      calls.confirms.push(clone(options));
      return env.answers.length ? env.answers.shift() : false;
    } },
    clipboard: { copy: text => { hooks.copy?.(text);calls.copies.push(text); env.clipboard=text; },
      read: ({formats}) => {
        assert.equal(formats.length,0,'insertion preflight reads clipboard metadata only');
        return {changeCount:(env.clipboardRevision??0)+calls.copies.length};
      },
      paste: () => hooks.clipboardRead ? hooks.clipboardRead() : env.clipboard },
    console: { log: value => calls.logs.push(String(value)), error: value => calls.logs.push(String(value)) },
    Date:class extends Date {static now(){return env.now??Date.now();}},
    setTimeout: (fn,ms) => { const id = ++timerId; timers.set(id, fn);timerDelays.set(id,ms); return id; },
    clearTimeout: id => {timers.delete(id);timerDelays.delete(id);}, URL, TextEncoder, TextDecoder, crypto: webcrypto
  };
  if(automationHost)context.automation={app:{automation:automationHost}};
  const instrumented = toolSource.replace(sessionReturn, (follow===null?'':`following=${follow};`) + `return {
    run:main, allowAppQuit, reveal, requestQuit, mainWindowReady,
    empty, verified, importBackup, frame, html, managerHTML, demoOptions, notice,
    persist, reconcile, rebuild, openManager, copy, codexWindow:targetWindow, initializeRecovery, checkpointRecovery,
    closeRecovery:()=>recovery?.close(), main: keepAlive => main(keepAlive===true), sync, setFollowing,
    drag: event => drag(event,barId),
    allowDrag: () => {expectedPosition=null;},
    exportBackup: typeof exportBackup === 'function' ? exportBackup : undefined,
    state: () => ({data, baseline, writing, editDirty, editId, draft, resolution, following,pendingWrite,
      composerSample,composerPending:!!composerPending,codeScene,sceneVersion,sceneVerifiedVersion,sceneVerifiedAt}),
    manager: () => manager, bar: () => bar,
    invalidateFollowTarget: () => invalidateFollowTarget('controlled-test-switch')
  };`);
  if(sessionOptions.menuCommand)context.Command={run:(command,args,options)=>hooks.command(command,clone(args),clone(options))};
  if(sessionOptions.voiceTransport){
    files.set('/virtual/scripts/voice-buffer-client.js',fs.readFileSync(path.join(path.dirname(toolPath),'voice-buffer-client.js'),'utf8'));
    files.set(root+'/.voice-buffer-credential.json','synthetic fixture only');
    context.System.getEnv=()=>'/virtual/home';
    context.System.getExecutablePath=()=>'/virtual/opendesk';
    context.AbortController=AbortController;
    context.Command={getCapabilities:()=>({enabled:true,supported:true}),
      run:(command,args,options)=>sessionOptions.voiceTransport(command,Array.from(args),options)};
  }
  let api, appAction;
  const linkedMac=sessionOptions.linkedMac;
  if(linkedMac||sessionOptions.linkedWindows){
    if(linkedMac)env.active=linkedMac.active;
    if(sessionOptions.linkedWindows){
      context.ui.getCapabilities=()=>({enabled:true,available:true,platform:'windows',window:{trustedWindow:!!calls.probed}});
      context.ui.probeCapabilities=async()=>{calls.probed=true;return context.ui.getCapabilities();};
    }
    context.System.getPlatformInfo=()=>({processId:901,os:linkedMac?'darwin':'windows'});
    context.System.getEnv=key=>linkedMac?'/virtual/home':key==='APPDATA'?'/virtual/roaming':undefined;
    context.Accessibility.getCapabilities=()=>({hostAuthorization:{enabled:true},implementation:{available:true},
      permission:{granted:linkedMac?.permitted}});
    context.setInterval=context.setTimeout;
    context.clearInterval=context.clearTimeout;
    context.automation={app:{
      ...(sessionOptions.linkedWindows?{quit(){calls.quits=(calls.quits||0)+1;}}:{}),
      getCapabilities:()=>({packageId:'com.opendesk.prompt-shortcuts.dev',closeBehavior:'quit',guardQuit:true,mainWindowId:'promptToolbar'}),
      onAction(handler,{guardQuit}){assert.equal(guardQuit,true);appAction=handler;},
    }};
    files.set('/virtual/scripts/tool.js',instrumented);
    for(const name of ['app-settings.js','browser-library.js'])
      files.set('/virtual/scripts/'+name,fs.readFileSync(path.join(path.dirname(toolPath),name),'utf8'));
    const entry=fs.readFileSync(path.join(path.dirname(toolPath),'app-mode.js'),'utf8');
    api=await vm.runInNewContext('(async()=>{'+entry+'\nreturn running;})()',context,{filename:'app-mode.js',timeout:2000});
  }else{
    vm.runInNewContext(instrumented, context, {filename: toolPath, timeout: 2000});
    api=await context.OpenDeskPromptShortcuts.createSession({scriptDir:context.Execution.scriptDir,...sessionOptions});
  }
  return { api, appAction, calls, hooks, env, executionEnv:context.Execution.env, panels, files, file, lock, leases, directories, timers, timerDelays,events,watchers,
    useRealInsertion(){
      // Keep the macOS application-focus query separate from the existing
      // LaunchServices and voice fixtures. All other dependencies stay live.
      const runtime=Object.create(context);
      runtime.Command={run:async(command,args,options)=>{
        (calls.focusChecks??=[]).push([command,clone(args),clone(options)]);
        return {stdout:(await hooks.applicationFocus?.()??'focused')+'\n'};
      }};
      vm.runInNewContext(fs.readFileSync(path.join(path.dirname(toolPath),'insert.js'),'utf8'),runtime);
      context.OpenDeskPromptInsertion=runtime.OpenDeskPromptInsertion;
    },
    installCodexEditor(draft='',composition='unknown'){
      // Native dependencies are simulated; tool.js and insert.js perform the work.
      this.useRealInsertion();
      const field={role:'textField',nativeRole:'AXTextArea',name:'随心输入',identifier:'unqualified-composer',
        enabled:true,focused:true,value:draft||'随心输入\n',
        bounds:{x:400,y:700,width:600,height:100,coordinateSpace:'screen'},
        textInputState:{unit:'utf16',composition,markedRange:null,
          selection:{location:draft.length,length:0}}};
      env.editorText=draft;
      const refs=new Set();
      context.Accessibility.find=async(selector,options)=>{
        (calls.editorFinds??=[]).push({selector:clone(selector),options:clone(options)});
        const ref={kind:'AccessibilityElementRef',id:'codex-composer-'+calls.editorFinds.length};
        refs.add(ref);return ref;
      };
      context.Accessibility.read=async(r,options)=>{
        assert.ok(refs.has(r));(calls.editorReads??=[]).push(clone(options));
        await hooks.editorRead?.(field,r);return {properties:clone(field)};
      };
      context.Accessibility.release=async r=>{assert.equal(refs.delete(r),true);calls.editorReleases=(calls.editorReleases||0)+1;return true;};
      const edit=async text=>{
        if(hooks.editorPaste)return hooks.editorPaste(field);
        const {location,length}=field.value==='\u200b'&&!env.editorText?
          {location:0,length:0}:field.textInputState.selection;
        env.editorText=env.editorText.slice(0,location)+text+env.editorText.slice(location+length);
        field.value=env.editorText;field.textInputState.selection={location:location+text.length,length:0};
      };
      context.clipboard.stageText=text=>{
        if(hooks.noSnapshot)throw error('CLIPBOARD_SNAPSHOT_FAILED');
        (calls.editorStages??=[]).push(text);
        const previous=env.clipboard;
        env.clipboard=text;env.clipboardRevision=(env.clipboardRevision??0)+1;
        const stageRevision=env.clipboardRevision+calls.copies.length;
        const isCurrent=()=>env.clipboard===text&&env.clipboardRevision+calls.copies.length===stageRevision;
        return {isCurrent,restore:()=>{
          calls.stageReleases=(calls.stageReleases||0)+1;
          if(hooks.restoreError)throw error('RESTORE_FAILED');
          if(!isCurrent())return false;
          env.clipboard=previous;env.clipboardRevision++;return true;
        }};
      };
      context.UI={getMenuItems:async options=>{
        calls.editorMenuReads=(calls.editorMenuReads??0)+1;
        assert.deepEqual(clone(options),{within:env.active,maxDepth:1,timeout:1500});
        return hooks.editorMenu?.()??{items:[{name:'编辑',nativeRole:'AXMenuBarItem',enabled:true}]};
      },tapMenuItem:async(path,options)=>{
        assert.deepEqual(clone(options),{within:env.active,timeout:2500});
        (calls.editorMenus??=[]).push(clone(path));
        await edit(env.clipboard);
        return {actionState:'acknowledged',completedLevels:2};
      }};
      context.keyboard={up:key=>{
        (calls.editorKeyUps??=[]).push(key);
        if(hooks.upError)throw error('KEY_UP_FAILED');
      },combination:(...keys)=>{
        (calls.editorKeys??=[]).push(keys);
        if(env.active.model==='opencode'){
          assert.deepEqual(keys,['Shift','Insert']);
          if(hooks.keyError)throw error('KEY_DISPATCH_FAILED');
          return edit(env.clipboard);
        }
        assert.fail('Unexpected Codex keyboard shortcut');
      },type:async text=>{
        (calls.editorTypes??=[]).push(text);
        await edit(text);
      }};
      if(hooks.noMenuAPI)delete context.UI;
      if(hooks.noKeyUp)delete context.keyboard.up;
      context.mouse={clickPoint:async point=>{(calls.editorFocus??=[]).push(clone(point));field.focused=true;}};
      return field;
    },
    installEditors(windows){
      // Real main/targets/insert, isolated native dependencies per exact window.
      this.useRealInsertion();
      const editors=new Map(),refs=new Map();
      for(const win of windows){
        const model=win.model,body='原稿 '+win.id+' 😀 ';
        editors.set(win.id,{model,body,field:{role:'textField',nativeRole:'AXTextArea',
          name:model==='codex'?'随心输入':model==='claude-code'?'Prompt':'',enabled:true,focused:true,
          value:body,bounds:{x:win.x+320,y:win.y+win.height-90,width:win.width-360,height:60,coordinateSpace:'screen'},
          textInputState:{unit:'utf16',composition:'unknown',markedRange:null,selection:{location:body.length,length:0}}}});
      }
      context.Accessibility.find=async(selector,options)=>{
        const id=options.within.id,editor=editors.get(id);assert.ok(editor);
        assert.equal(options.within.id,env.active.id);
        for(const k of Object.keys(selector))assert.equal(editor.field[k],selector[k]);
        const ref={kind:'AccessibilityElementRef',id:id+':'+refs.size};refs.set(ref,{id,released:false});
        (calls.multiFinds??=[]).push({id,depth:options.maxDepth});return ref;
      };
      context.Accessibility.read=async ref=>{
        const saved=refs.get(ref);assert.ok(saved&&!saved.released);
        if(saved.id!==hooks.retainedWindow)assert.equal(saved.id,env.active?.id);
        const {field}=editors.get(saved.id);
        await hooks.editorRead?.(field,ref);
        return {properties:clone(field)};
      };
      context.Accessibility.release=async ref=>{
        const saved=refs.get(ref);assert.ok(saved&&!saved.released);saved.released=true;return true;
      };
      context.keyboard={up:key=>assert.equal(key,'Shift'),combination:async(...keys)=>{
        assert.equal(hooks.allowSoftBreak,true);assert.deepEqual(keys,['Shift','Enter']);
        await context.keyboard.type('\n');
      },type:async text=>{
        const editor=editors.get(env.active.id),range=editor.field.textInputState.selection;
        assert.equal(range.length,0);
        (calls.multiPastes??=[]).push(env.active.id);
        editor.body=editor.body.slice(0,range.location)+text+editor.body.slice(range.location);
        editor.field.value=editor.body;
        editor.field.textInputState.selection={location:range.location+text.length,length:0};
      }};
      return {editors,refs};
    },
    installWatcher(){context.window.watchAppWindow=(scope,callback)=>{
      if(hooks.watch)return hooks.watch(scope,callback);
      watchers.set(scope.pid,callback);
      return {capabilities:{backend:'test-native'},unsubscribe(){watchers.delete(scope.pid);}};
    };},
    disk: () => JSON.parse(files.get(file)),
    setDisk: value => files.set(file, JSON.stringify(value)),
    panel: () => panels.findLast(p => p.spec.kind === 'normal' && p.state.status !== 'closed') };
}
const model = harness();
// Generic calibration/lifecycle tests use an explicitly synthetic editor.
// Their fake success receipts are not evidence of Codex input qualification.
function genericEditorFixture(h){
  const bundleId='org.opendesk.tests.editor',config='/virtual/generic-editor.json';
  h.env.applications=[{bundleId}];h.env.group={identity:{kind:'bundleId',value:bundleId},
    pids:[101],instances:[{pid:101}]};
  h.files.set(config,JSON.stringify({schemaVersion:1,profiles:[{
    id:'fixture-editor',name:'Synthetic editor',app:{bundleId},inputMode:'strict',
    layout:{sidebarWidth:300,gap:16,top:16,bottom:16,right:16},
    editorSelector:{role:'textField',identifier:'fixture-composer'},
  }]}));h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
}
async function editorHarness(...args){const h=await harness(...args);genericEditorFixture(h);return h;}
const change = next => { next.prompts[0].body = '已修改'; };
async function blocked(h) {
  const writes = h.calls.writes.length, creates = h.calls.creates.length;
  let invoked = false;
  for (let i = 0; i < 2; i++) {
    await assert.rejects(h.api.persist(() => { invoked = true; }), { code: 'RECONCILE_REQUIRED' });
  }
  assert.equal(invoked, false, 'blocked writes must not execute the mutation');
  assert.equal(h.calls.writes.length, writes);
  assert.equal(h.calls.creates.length, creates, 'gate must precede acquiring a new lock');
  assert.equal(h.api.state().writing, false);
}
async function input(panel, key, value) {
  await panel.control(key).emit(key === 'enabled' ? 'change' : 'input',
    key === 'enabled' ? { checked: value } : { value });
}
async function fillDraft(panel) {
  const draft = { body: '尚未保存\n完整正文', label: '草稿', name: '待保存名称', enabled: false,
    bundleId: 'com.example.codex', backup: '/virtual/backup.json' };
  for (const [key, value] of Object.entries(draft)) await input(panel, key, value);
  return draft;
}
async function assertDraft(h, panel, expected) {
  for (const [key, value] of Object.entries(expected)) {
    const state = await panel.control(key).getState();
    assert.equal(key === 'enabled' ? state.checked : state.value, value, key);
  }
  assert.deepEqual(clone(h.api.state().draft), expected);
  assert.equal(h.api.state().editDirty, true);
}

test('empty schema accepted', async () => {
  const { api } = await model;
  assert.equal(api.verified(api.empty()).revision, 0);
});
test('invalid schemas, duplicate IDs and blank bodies rejected', async () => {
  const { api } = await model;
  for (const value of [{ ...library(), schemaVersion: 99 },
    { ...library(), prompts: [prompt, prompt] },
    { ...library(), prompts: [{ ...prompt, body: ' ' }] }]) assert.throws(() => api.verified(value));
});
test('browser v1 text imported with fresh local identity', async () => {
  const { api } = await model;
  const result = api.importBackup({ format: 'opendesk.prompt-shortcuts', version: 1, items: [{ body: '你好' }] });
  assert.equal(result.prompts.length, 1);
  assert.equal(result.prompts[0].body, '你好');
  assert.equal(result.images.length, 0);
});
test('browser v2 image downgraded with explicit notice metadata', async () => {
  const { api } = await model;
  const result = api.importBackup({ format: 'opendesk.prompt-shortcuts', version: 2,
    items: [{ body: '你好', appearance: 'image', imageUrl: 'https://example.com/image.png' }] });
  assert.equal(result.prompts.length, 1);
  assert.deepEqual(Array.from(result.images), [1]);
});
test('browser duplicate order and unknown format rejected', async () => {
  const { api } = await model;
  assert.throws(() => api.importBackup({ format: 'opendesk.prompt-shortcuts', version: 1,
    items: [{ body: 'a', order: 0 }, { body: 'b', order: 0 }] }));
  assert.throws(() => api.importBackup({ format: 'different', version: 2, items: [{ body: 'abc' }] }));
});
test('negative display coordinates retained and clipped', async () => {
  const { api } = await model;
  const result = api.frame({ x: -1600, y: -100, width: 1100, height: 900 }, 200,
    { offsetX: 0, offsetY: 0 }, [{ x: -1920, y: -120, width: 1920, height: 1080 }]);
  assert.ok(result.x < 0);
  assert.ok(result.y >= -112);
});
test('cross-screen placement selects the content screen even when the sidebar dominates the other screen', async () => {
  const {api}=await model;
  const displays=[{x:-1000,y:0,width:1000,height:1000},{bounds:{x:0,y:0,width:1000,height:1000}}];
  for(const screens of [displays,displays.slice().reverse()]){
    const p=api.frame({x:-300,y:100,width:500,height:700},280,
      {offsetX:0,offsetY:0},screens);
    assert.deepEqual(clone(p),{x:16,y:310});
  }
});
test('cross-screen placement ignores a larger intersection that cannot contain toolbar height', async () => {
  const {api}=await model;
  const profile={contentArea:()=>({x:0,y:0,width:1000,height:500})};
  const p=api.frame({x:-800,y:-100,width:1000,height:500},280,
    {offsetX:-10000,offsetY:-10000},[
      {x:-1000,y:-100,width:1000,height:220},
      {x:0,y:-300,width:1000,height:1000}
    ],profile);
  assert.deepEqual(clone(p),{x:8,y:-100});
});
test('cross-screen narrow fragments cannot be combined to hold a toolbar', async () => {
  const {api}=await model;
  const profile={contentArea:()=>({x:0,y:0,width:100,height:500})};
  assert.throws(()=>api.frame({x:-50,y:-100,width:100,height:500},280,
    {offsetX:0,offsetY:0},[{x:-1000,y:-300,width:1000,height:1000},
      {x:0,y:-300,width:1000,height:1000}],profile),{code:'TARGET_TOO_SMALL'});
});
test('HTML tooltip escaped', async () => {
  assert.equal((await model).api.html('<b title="x">'), '&lt;b title=&quot;x&quot;&gt;');
});
test('manager HTML uses Custom UI v1 supported elements', async () => {
  const contract = fs.readFileSync(path.resolve(__dirname, '../../pkg/customui/validate.go'), 'utf8');
  const table = contract.match(/var allowedElements = map\[string\]bool\{([\s\S]*?)\n\}/);
  assert.ok(table, 'native allowedElements contract located');
  const allowed = new Set(Array.from(table[1].matchAll(/"([a-z]+)":\s*true/g), m => m[1]));
  assert.ok(allowed.size > 10, 'contract parsed');
  const { api } = await model;
  for (const markup of [api.managerHTML]) {
    const tags = Array.from(markup.matchAll(/<\/?([a-z][a-z0-9]*)\b/gi), m => m[1].toLowerCase());
    assert.ok(tags.length > 0);
    for (const tag of tags) assert.ok(allowed.has(tag), 'unsupported Custom UI v1 element: ' + tag);
  }
});

test('successful persist commits once, reads back, releases own lock and allows next save', async () => {
  const h = await harness();
  await h.api.persist(change);
  assert.equal(h.disk().revision, 1);
  assert.equal(h.api.state().data.prompts[0].body, '已修改');
  assert.deepEqual(JSON.parse(h.api.state().baseline), h.disk());
  assert.equal(h.calls.reads.filter(p => p === h.file).length, 3);
  assert.equal(h.calls.writes.length, 1);
  assert.deepEqual(h.calls.removes, []);
  assert.match(h.files.get(h.lock), /"state":"released"/);
  await h.api.persist(next => { next.settings.offsetX = 8; });
  assert.equal(h.disk().revision, 2);
});
test('write rejection committed:true becomes UNCERTAIN and blocks repeat mutations', async () => {
  const h = await harness();
  h.hooks.writeJSON = async (target, value) => {
    h.files.set(target, JSON.stringify(value));
    throw error('CANCELED', { committed: true });
  };
  await assert.rejects(h.api.persist(change), { code: 'UNCERTAIN' });
  assert.equal(h.disk().revision, 1, 'fault occurs after the simulated commit');
  assert.equal(h.api.state().data.revision, 0);
  assert.equal(h.api.state().resolution.kind, 'UNCERTAIN');
  assert.deepEqual(clone(h.api.state().resolution.expected), h.disk());
  await blocked(h);
});
for (const mode of ['mismatch', 'read failure', 'invalid readback']) {
  test('post-commit ' + mode + ' blocks blind retry', async () => {
    const h = await harness();
    h.hooks.writeJSON = async (target, value) => {
      h.files.set(target, JSON.stringify(value));
      h.hooks.readJSON = async () => {
        if (mode === 'read failure') throw error('IO_FAILED');
        return mode === 'invalid readback' ? { broken: true } : library();
      };
    };
    await assert.rejects(h.api.persist(change), { code: 'UNCERTAIN' });
    assert.equal(h.api.state().data.revision, 0);
    assert.equal(h.api.state().resolution.kind, 'UNCERTAIN');
    await blocked(h);
  });
}
test('STALE keeps previous baseline/data and repeated saves remain blocked', async () => {
  const h = await harness();
  const before = clone(h.api.state().data), baseline = h.api.state().baseline;
  const foreign = library(); foreign.revision = 1; foreign.prompts[0].body = '另一实例'; h.setDisk(foreign);
  await assert.rejects(h.api.persist(change), { code: 'STALE' });
  assert.deepEqual(clone(h.api.state().data), before);
  assert.equal(h.api.state().baseline, baseline);
  assert.equal(h.calls.writes.length, 0);
  await blocked(h);
  await h.api.reconcile();
  assert.equal(h.api.state().data.prompts[0].body, '另一实例');
  await h.api.persist(change);
  assert.equal(h.disk().revision, 2);
});
test('existing exclusive lock is preserved and mutation is never invoked', async () => {
  const h = await harness(); h.files.set(h.lock, 'other-owner');
  let invoked = false;
  await assert.rejects(h.api.persist(() => { invoked = true; }), { code: 'LEGACY_LOCK' });
  assert.equal(invoked, false);
  assert.equal(h.calls.writes.length, 0);
  assert.deepEqual(h.calls.removes, []);
  assert.equal(h.files.get(h.lock), 'other-owner');
  assert.equal(h.api.state().writing, false);
});
test('concurrent persist gets BUSY without acquiring another lock', async () => {
  const h = await harness();
  let release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  h.hooks.writeJSON = async (target, value) => {
    entered(); await new Promise(resolve => { release = resolve; });
    h.files.set(target, JSON.stringify(value));
  };
  const pending = h.api.persist(change);
  await ready;
  try {
    await assert.rejects(h.api.persist(change), { code: 'BUSY' });
    await assert.rejects(h.api.reconcile(), { code: 'BUSY' });
    assert.equal(h.calls.creates.length, 1);
  } finally { release(); await pending; }
});
for (const fault of ['release write failure', 'owner read failure', 'changed owner']) {
  test('lock release ' + fault + ' blocks writes and preserves recovery evidence', async () => {
    const h = await harness();
    h.hooks.writeJSON = async (target, value) => {
      h.files.set(target, JSON.stringify(value));
      if (fault === 'release write failure') h.hooks.lockWrite = (path, text) => {
        if (text.includes('"state":"released"')) throw error('PERMISSION_DENIED');
      };
      if (fault === 'owner read failure') h.hooks.lockRead = () => { throw error('IO_FAILED'); };
      if (fault === 'changed owner') h.files.set(h.lock, 'new-owner');
    };
    await assert.rejects(h.api.persist(change), { code: 'LOCK_CLEANUP' });
    assert.equal(h.api.state().resolution.kind, 'LOCK_CLEANUP');
    assert.equal(h.disk().revision, 1);
    assert.equal(h.files.has(h.lock), true);
    assert.equal(h.leases.size, 0, 'even receipt failure closes the OS handle');
    assert.deepEqual(h.calls.removes, []);
    if (fault === 'changed owner') assert.equal(h.files.get(h.lock), 'new-owner');
    await blocked(h);
    await assert.rejects(h.api.reconcile(), { code: fault === 'changed owner' ? 'LEGACY_LOCK' :
      fault === 'owner read failure' ? 'IO_FAILED' : 'LOCK_CLEANUP' });
    assert.equal(h.api.state().resolution.kind, 'LOCK_CLEANUP');
    if (fault !== 'changed owner') {
      delete h.hooks.lockRead; delete h.hooks.lockWrite;
      await h.api.reconcile();
      assert.equal(h.api.state().resolution, null);
      assert.equal(h.disk().revision, 1, 'recovery reads committed data, never replays it');
    }
  });
}
test('precommit failure releases own lock and permits a deliberate later save', async () => {
  const h = await harness();
  h.hooks.writeJSON = async () => { throw error('IO_FAILED', { committed: false }); };
  await assert.rejects(h.api.persist(change), { code: 'IO_FAILED' });
  assert.equal(h.api.state().resolution, null);
  assert.match(h.files.get(h.lock), /"state":"released"/);
  assert.equal(h.disk().revision, 0);
  delete h.hooks.writeJSON;
  await h.api.persist(change);
  assert.equal(h.disk().revision, 1);
});
for (const accepted of ['expected', 'original']) {
  test('reconcile explicitly reads ' + accepted + ' version before unblocking UNCERTAIN', async () => {
    const h = await harness();
    h.hooks.writeJSON = async (target, value) => {
      h.files.set(target, JSON.stringify(value));
      throw error('CANCELED', { committed: true });
    };
    await assert.rejects(h.api.persist(change), { code: 'UNCERTAIN' });
    await blocked(h);
    // Another writer may restore the original version after an uncertain commit.
    if (accepted === 'original') h.setDisk(library());
    delete h.hooks.writeJSON;
    const reads = h.calls.reads.length;
    await h.api.reconcile();
    assert.equal(h.calls.reads.length, reads + 1);
    assert.equal(h.api.state().resolution, null);
    assert.deepEqual(JSON.parse(h.api.state().baseline), h.disk());
    await h.api.persist(change);
    assert.equal(h.disk().revision, accepted === 'expected' ? 2 : 1);
  });
}
test('reconcile rejects a third-party version and preserves draft while gate remains closed', async () => {
  const h = await harness(); await h.api.openManager();
  const draft = await fillDraft(h.panel());
  h.hooks.writeJSON = async () => { throw error('CANCELED', { committed: true }); };
  await assert.rejects(h.api.persist(change), { code: 'UNCERTAIN' });
  const foreign = library(); foreign.revision = 7; h.setDisk(foreign);
  h.env.answers.push(true);
  await assert.rejects(h.api.reconcile(), { code: 'UNCERTAIN' });
  await assertDraft(h, h.panel(), draft);
  await blocked(h);
});
test('cancelled reconciliation preserves draft and performs no disk read', async () => {
  const h = await harness(); await h.api.openManager();
  const draft = await fillDraft(h.panel());
  const foreign = library(); foreign.revision = 1; h.setDisk(foreign);
  await assert.rejects(h.api.persist(change), { code: 'STALE' });
  const reads = h.calls.reads.length;
  h.env.answers.push(false); await h.api.reconcile();
  assert.equal(h.calls.reads.length, reads);
  await assertDraft(h, h.panel(), draft);
  await blocked(h);
});
test('failed reconciliation read keeps existing resolution and draft', async () => {
  const h = await harness(); await h.api.openManager();
  const draft = await fillDraft(h.panel());
  const foreign = library(); foreign.revision = 1; h.setDisk(foreign);
  await assert.rejects(h.api.persist(change), { code: 'STALE' });
  h.env.answers.push(true); h.hooks.readJSON = async () => { throw error('IO_FAILED'); };
  await assert.rejects(h.api.reconcile(), { code: 'IO_FAILED' });
  await assertDraft(h, h.panel(), draft);
  await blocked(h);
});
test('native manager close reopens and restores every draft field without writing', async () => {
  const h = await harness(); await h.api.openManager();
  const old = h.panel(), draft = await fillDraft(old);
  await old.close();
  assert.notEqual(h.panel(), old);
  assert.equal(h.api.manager(), h.panel());
  await assertDraft(h, h.panel(), draft);
  assert.equal(h.calls.writes.length, 0);
  assert.equal(h.calls.confirms.length, 0);
  assert.equal(h.api.state().data.prompts[0].body, prompt.body);
});
test('app settings save and position reset retain unsaved prompt draft and backup path', async () => {
  const h = await harness(); await h.api.openManager();
  const panel = h.panel(), draft = await fillDraft(panel);
  await panel.control('appSave').emit('click');
  assert.equal(h.disk().settings.appBundleId, draft.bundleId);
  assert.equal(h.disk().prompts[0].body, prompt.body);
  assert.equal(h.calls.writes.length, 1);
  await assertDraft(h, panel, draft);
  await panel.control('reset').emit('click');
  assert.equal(h.calls.writes.length, 2);
  await assertDraft(h, panel, draft);
});
test('cancelled explicit close keeps manager and draft; confirmed close can discard', async () => {
  const h = await harness(); await h.api.openManager();
  const panel = h.panel(), draft = await fillDraft(panel);
  h.env.answers.push(false); await panel.control('close').emit('click');
  assert.equal(h.panel(), panel); await assertDraft(h, panel, draft);
  h.env.answers.push(true); await panel.control('close').emit('click');
  assert.equal(h.api.manager(), null);
  assert.equal(h.api.state().editDirty, false);
  assert.equal(h.calls.writes.length, 0);
});
test('import previews a valid backup before asking to discard an unsaved draft', async () => {
  const h = await harness(); await h.api.openManager();
  const panel = h.panel(), draft = await fillDraft(panel), reads = h.calls.reads.length;
  h.files.set(draft.backup, h.api.exportBackup(h.disk()));
  h.env.answers.push(true, false); await panel.control('import').emit('click');
  assert.deepEqual(h.calls.reads.slice(reads), [draft.backup]);
  assert.deepEqual(h.calls.confirms.map(dialog => dialog.title), ['导入预览', '未保存修改']);
  assert.equal(h.calls.writes.length, 0);
  await assertDraft(h, panel, draft);
});
test('failed new-item save retains stable ID and cannot duplicate after uncertain commit', async () => {
  const h = await harness(); await h.api.openManager();
  const panel = h.panel(); await panel.control('new').emit('click'); await fillDraft(panel);
  h.hooks.writeJSON = async (target, value) => {
    h.files.set(target, JSON.stringify(value)); throw error('CANCELED', { committed: true });
  };
  await panel.control('save').emit('click');
  const id = h.api.state().editId;
  assert.ok(id); assert.equal(h.disk().prompts.length, 2);
  assert.equal(h.disk().prompts[1].id, id);
  await panel.control('save').emit('click');
  assert.equal(h.calls.writes.length, 1);
  assert.equal(h.api.state().editId, id);
  h.env.answers.push(true); delete h.hooks.writeJSON; await h.api.reconcile();
  await panel.control('save').emit('click');
  assert.equal(h.disk().prompts.length, 2);
  assert.equal(h.disk().prompts[1].id, id);
});
test('edits arriving during pending save remain dirty and survive native close', async () => {
  const h = await harness(); await h.api.openManager();
  const panel = h.panel(); await input(panel, 'body', '保存快照');
  let release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  h.hooks.writeJSON = async (target, value) => {
    entered(); await new Promise(resolve => { release = resolve; });
    h.files.set(target, JSON.stringify(value));
  };
  const pending = panel.control('save').emit('click'); await ready;
  await input(panel, 'body', '保存期间继续编辑');
  release(); await pending;
  assert.equal(h.disk().prompts.at(-1).body, '保存快照');
  assert.equal((await panel.control('body').getState()).value, '保存期间继续编辑');
  assert.equal(h.api.state().editDirty, true);
  await panel.close();
  assert.equal((await h.panel().control('body').getState()).value, '保存期间继续编辑');
});

async function hostReady(realInsertion=false) {
  const h = await harness();if(realInsertion)h.installCodexEditor();await h.api.rebuild();
  const bar = h.api.bar();
  h.env.active = { ...codex(), id: 'host:toolbar', pid: bar.state.hostPid,
    handle: bar.state.nativeWindowId };
  h.hooks.current = target => ({ ...clone(target), isForeground: false });
  return h;
}
test('toolbar focus never activates a remembered target or pastes when it is not foreground', async () => {
  const h=await hostReady(true);
  h.hooks.scoped=()=>({...codex(),isForeground:false});await h.api.bar().click('p0');
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,[]);
  const receipt=JSON.parse(h.calls.logs.find(s=>s.startsWith('CODEX_SHORTCUT_INSERT=')).split('=')[1]);
  assert.equal(receipt.code,'NOT_FOREGROUND');assert.equal(receipt.actionState,'not_started');
});
test('toolbar shows every enabled prompt without a paging button or unused slots', async () => {
  const h = await harness(); await h.api.rebuild();
  const bar = h.api.bar();
  assert.equal(bar.spec.native, true);
  assert.equal(bar.spec.options.orientation, 'vertical');
  assert.equal(bar.spec.options.draggable, true);
  assert.equal(bar.spec.options.theme, 'dark');
  assert.equal(bar.buttons.size, 2);
  assert.equal(bar.spec.options.toolbar,undefined);
  assert.deepEqual(bar.buttons.get('settings').icon, {path:'/virtual/scripts/assets/opendesk-logo.png',renderingMode:'original'});
  assert.equal([...bar.buttons.keys()][0], 'settings');
  assert.match(bar.buttons.get('settings').label, /管理提示词/);
  assert.deepEqual(bar.buttons.get('p0').icon, {text:'你好'});
  assert.equal(bar.buttons.has('p1'),false);
  assert.equal(bar.buttons.has('next'),false);
  for (const button of bar.buttons.values()) {
    assert.ok(button.icon.text || button.icon.path, 'every action has visible content');
    assert.ok(button.badge == null, 'text never uses a red badge');
    if (button !== bar.buttons.get('settings')) assert.equal(button.icon.path, undefined);
  }
  assert.equal(bar.spec.content, undefined, 'native bar has no handwritten HTML');
});
test('all enabled prompts are registered without pagination or a scroll viewport', async () => {
  const doc = library();
  doc.prompts = Array.from({ length: 80 }, (_, i) => ({ ...prompt, id: 'ps_item_' + i,
    body: '正文' + i, label: '项' + i, order: i }));
  const h = await harness(doc,true,'copy'); await h.api.rebuild(); const bar = h.api.bar();
  assert.equal(bar.buttons.size,81);
  assert.equal(bar.buttons.has('next'),false);
  assert.equal(bar.state.bounds.height,3928);
  await bar.click('p0');
  await bar.click('p3');await bar.click('p79');
  assert.deepEqual(h.calls.copies,['正文0','正文3','正文79']);
  assert.match(bar.buttons.get('p79').label,/正文79/);
  assert.equal(h.panels.length, 1);
});
test('empty library shows one disabled placeholder with management guidance', async () => {
  const doc=library();doc.prompts=[];
  const h=await harness(doc);await h.api.rebuild();
  assert.equal(h.api.bar().buttons.size,2);
  assert.equal(h.api.bar().buttons.get('p0').disabled,true);
  assert.equal(h.api.bar().buttons.get('p0').label,'暂无启用的提示词，请在管理器中添加或导入');
});
test('native save updates existing buttons and retains toolbar identity', async () => {
  const h = await harness(library(),true,'copy'); await h.api.rebuild(); const bar = h.api.bar();
  await h.api.persist(next => { next.prompts[0].body = '新正文'; next.prompts[0].label = '新词'; });
  assert.equal(h.api.bar(), bar);
  assert.deepEqual(bar.buttons.get('p0').icon, {text:'新词'});
  await bar.click('p0'); assert.deepEqual(h.calls.copies, ['新正文']);
  assert.equal(h.panels.length, 1);
});
test('adding or disabling prompts rebuilds the native list and invalidates old callbacks',async()=>{
  const h=await harness(library(),true,'copy');await h.api.rebuild();const previous=h.api.bar();
  await h.api.persist(next=>{next.prompts.push({...prompt,id:'ps_added_01',body:'新增正文',label:'新增',order:1});});
  const expanded=h.api.bar();
  assert.notEqual(expanded,previous);assert.equal(previous.state.status,'closed');
  assert.deepEqual([...expanded.buttons.keys()],['settings','p0','p1']);
  assert.equal(expanded.state.bounds.height,184);
  assert.equal(h.panels.filter(p=>!p.spec.native).length,0,'replacement must not open the manager');
  await previous.buttons.get('p0').callback();assert.deepEqual(h.calls.copies,[]);
  await expanded.click('p1');assert.deepEqual(h.calls.copies,['新增正文']);
  await h.api.persist(next=>{next.prompts[0].enabled=false;});
  const compact=h.api.bar();assert.equal(compact.buttons.size,2);
  assert.equal(compact.buttons.get('p0').icon.text,'新增');
  assert.equal(expanded.state.status,'closed');
});
test('eight prompts increase toolbar height without scrolling or changing it on target resize',async()=>{
  const doc=library();doc.prompts=Array.from({length:8},(_,i)=>({...prompt,id:'ps_size_'+i,order:i}));
  const h=await harness(doc);await h.api.rebuild();const bar=h.api.bar();
  assert.equal(bar.buttons.size,9);assert.equal(bar.state.bounds.height,472);
  assert.equal(bar.state.visible,true);assert.equal(bar.spec.options.toolbar,undefined);
  h.env.active.height=400;await h.api.sync();
  assert.equal(h.api.bar(),bar);assert.equal(bar.state.visible,false);
  assert.equal(bar.state.bounds.height,472,'a short target cannot truncate the list');
  h.env.active.height=800;await h.api.sync();
  assert.equal(h.api.bar(),bar);assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.height,472);
});
test('native tooltips stay within 60 Unicode characters while copying the entire long body', async () => {
  const doc=library(); doc.prompts[0].body='🚀完整正文'.repeat(800);
  doc.prompts[0].name='长'.repeat(60);
  const h=await harness(doc,true,'copy'); await h.api.rebuild();
  assert.equal(Array.from(h.api.bar().buttons.get('p0').label).length,60);
  assert.match(h.api.bar().buttons.get('p0').label,/点击复制全文/);
  await h.api.bar().click('p0'); assert.deepEqual(h.calls.copies,[doc.prompts[0].body]);
});
test('prompt callbacks are suppressed during a partial native button refresh', async () => {
  const h = await harness(); await h.api.rebuild();
  h.hooks.updateButton = async panel => { await panel.click('p0'); };
  await h.api.rebuild(); assert.deepEqual(h.calls.copies, []);
});
test('failed partial native refresh stays hidden and blocked until a complete refresh succeeds', async () => {
  const h = await harness(); await h.api.rebuild(); const bar = h.api.bar();
  h.hooks.updateButton = async (panel, id) => { if (id === 'p0') throw error('UI_DRIVER_FAILURE'); };
  await assert.rejects(h.api.rebuild(), { code: 'UI_DRIVER_FAILURE' });
  await h.api.sync(); await bar.click('p0');
  assert.equal(bar.state.visible, false);
  assert.deepEqual(h.calls.copies, []);
  delete h.hooks.updateButton; await h.api.rebuild(); await bar.click('p0');
  assert.equal(bar.state.visible, true);
  assert.deepEqual(h.calls.inserts, [prompt.body]);
  assert.deepEqual(h.calls.copies, []);
});
test('an older pending sync cannot reveal a toolbar after partial refresh failure', async () => {
  const h=await harness(); await h.api.rebuild(); h.env.active.x+=100;
  let release,started; const ready=new Promise(resolve=>{started=resolve;});
  h.hooks.move=async (panel,x,y)=>{started(); await new Promise(resolve=>{release=resolve;});
    Object.assign(panel.state.bounds,{x,y});};
  const pending=h.api.sync(); await ready;
  h.hooks.updateButton=async()=>{throw error('UI_DRIVER_FAILURE');};
  await assert.rejects(h.api.rebuild(),{code:'UI_DRIVER_FAILURE'});
  release(); await pending;
  assert.equal(h.api.bar().state.visible,false);
});
test('explicit copy-only startup opens manager then exposes the real bar without desktop observation', async () => {
  const h = await harness(library(), null, 'copy'); h.env.applications = [];
  await h.api.main();
  assert.equal(h.api.bar().state.visible, false);
  assert.equal(h.panel().state.visible, true);
  assert.equal(h.calls.appGets.length, 0);
  assert.equal(h.calls.current.length, 0);
  assert.equal(h.events.size, 0);
  await h.panel().control('close').emit('click');
  assert.equal(h.api.bar().state.visible, true);
  await h.api.bar().click('p0');
  assert.deepEqual(h.calls.copies, [prompt.body]);
  assert.equal(h.api.bar().buttons.get('p0').icon.text, prompt.label);
});
test('clipboard mismatch never reports success and a disabled item never copies', async () => {
  const h = await harness(library(), false); await h.api.rebuild();
  h.hooks.clipboardRead = () => 'different';
  await assert.rejects(h.api.copy(prompt.id), {code:'CLIPBOARD_CHANGED'});
  assert.ok(!h.calls.logs.some(s => s.startsWith('CODEX_SHORTCUT_COPIED=')));
  assert.notEqual(h.api.bar().buttons.get('p0').icon.text, '已复制');
  await h.api.persist(next=>{next.prompts[0].enabled=false;});
  await h.api.bar().click('p0');
  assert.equal(h.calls.copies.length, 1);
});
test('copy feedback never mutates button labels or schedules a reset in the full list', async () => {
  const doc = library(); doc.prompts = Array.from({length:4}, (_,i) => ({...prompt,id:'ps_more_'+i,body:'正文'+i,label:'项'+i}));
  const h = await harness(doc, false, 'copy'); await h.api.rebuild();
  const original=clone(h.api.bar().buttons.get('p0').icon);
  h.hooks.updateButton=async()=>{throw error('COPY_MUST_NOT_UPDATE_BUTTON');};
  await h.api.bar().click('p0');
  assert.deepEqual(h.api.bar().buttons.get('p0').icon, original);
  assert.equal(h.timers.size,0);
  delete h.hooks.updateButton;
  assert.equal(h.api.bar().buttons.get('p3').icon.text, '项3');
  await h.api.bar().click('p3'); assert.equal(h.calls.copies.at(-1), '正文3');
});
test('verified copying survives notification failure; manager copy ignores target focus and status', async()=>{
  const h=await harness();await h.api.rebuild();await h.api.openManager();
  h.env.active={id:'other',pid:999,handle:888};
  h.hooks.toast=async()=>{throw error('UI_FEEDBACK_FAILED');};
  const status=clone(h.panel().control('status').state);
  await h.panel().control('copySelected').emit('click');
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.ok(h.calls.logs.some(s=>s.startsWith('CODEX_SHORTCUT_COPIED=')));
  assert.ok(!h.calls.toasts.some(t=>t.message.includes('操作未完成')));
  assert.deepEqual(h.panel().control('status').state,status);
  await input(h.panel(),'body','未保存正文');
  await h.panel().control('copySelected').emit('click');
  assert.equal(h.calls.copies.length,1);
});
test('copy feedback and the explicitly enabled demo ad reuse separate native messages',async()=>{
  const h=await harness(library(),false,'copy',{enableDemoAd:true});await h.api.rebuild();
  for(let i=0;i<12;i++)await h.api.bar().click('p0');
  assert.equal(h.calls.notices.length,2);
  const [feedback,ad]=h.calls.notices;
  assert.equal(feedback.options.message,'已复制，可直接粘贴');
  assert.equal(feedback.options.caption,'');
  assert.equal(feedback.options.level,'success');
  assert.equal(feedback.options.timeoutMs,2600);
  assert.equal(feedback.options.image,undefined);
  assert.match(ad.options.message,/^广告演示 · /);
  assert.equal(ad.options.image.path,'assets/opendesk-logo.png');
  assert.equal(ad.options.timeoutMs,5000);
  assert.equal(ad.options.timeoutProgress,true);
  assert.deepEqual(feedback.options.position,{mode:'anchor',horizontal:'right',vertical:'top',margin:24,display:'active'});
  assert.deepEqual(ad.options.position,{mode:'anchor',horizontal:'right',vertical:'bottom',margin:24,display:'active'});
  assert.equal(feedback.updates.length,11);assert.equal(ad.updates.length,11);
  feedback.closed=true;ad.closed=true;
  await h.api.bar().click('p0');
  assert.equal(h.calls.notices.length,4);
  assert.equal(h.calls.notices.filter(n=>!n.closed).length,2);
});
test('notification replacement is coalesced while native update is pending',async()=>{
  const h=await harness(library(),false,'copy');await h.api.rebuild();await h.api.bar().click('p0');
  let release,started;const ready=new Promise(resolve=>{started=resolve;});
  h.hooks.noticeUpdate=async()=>{started();await new Promise(resolve=>{release=resolve;});delete h.hooks.noticeUpdate;};
  const first=h.api.notice('feedback',{message:'first',timeoutMs:2600});await ready;
  const pending=Array.from({length:30},(_,i)=>h.api.notice('feedback',{message:'latest-'+i,timeoutMs:2600}));
  release();await Promise.all([first,...pending]);
  assert.equal(h.calls.notices.length,1);
  assert.equal(h.calls.notices[0].options.message,'latest-29');
  assert.equal(h.calls.notices[0].updates.length,2);
});
test('slow native feedback never discards a later prompt click',async()=>{
  const doc=library();doc.prompts.push({...prompt,id:'ps_second_1',name:'第二条',body:'第二条完整正文',order:1});
  const h=await harness(doc,false,'copy');await h.api.rebuild();
  let release,started;const ready=new Promise(resolve=>{started=resolve;});
  h.hooks.toast=async()=>{started();await new Promise(resolve=>{release=resolve;});delete h.hooks.toast;};
  const first=h.api.bar().click('p0');await ready;
  const second=h.api.bar().click('p1');
  assert.deepEqual(h.calls.copies,[prompt.body,doc.prompts[1].body]);
  release();await Promise.all([first,second]);
  assert.equal(h.calls.notices[0].updates.length,1);
  assert.equal(h.calls.notices[0].options.message,'已复制，可直接粘贴');
  assert.equal(h.calls.notices.length,1);
  assert.equal(h.calls.notices[0].options.position.vertical,'top');
});
test('a notification submitted during drain completion is never stranded',async()=>{
  const h=await harness(library(),false);await h.api.rebuild();await h.api.bar().click('p0');
  let later;
  h.hooks.noticeUpdate=async()=>{
    delete h.hooks.noticeUpdate;
    later=Promise.resolve().then(()=>{}).then(()=>{}).then(()=>{}).then(()=>
      h.api.notice('feedback',{message:'latest',timeoutMs:2600}));
  };
  await h.api.notice('feedback',{message:'first',timeoutMs:2600});await later;
  assert.equal(h.calls.notices[0].options.message,'latest');
});
test('quit closes both native message channels and creates no feedback timers',async()=>{
  const h=await harness(library(),false,'copy',{enableDemoAd:true});await h.api.rebuild();await h.api.bar().click('p0');
  assert.equal(h.calls.notices.length,2);
  await h.api.openManager();await h.panel().control('quit').emit('click');
  assert.ok(h.calls.notices.every(n=>n.closed));assert.equal(h.timers.size,0);
});
test('quit during native message creation closes the late result and suppresses the ad',async()=>{
  const h=await harness(library(),false,undefined,{enableDemoAd:true});await h.api.rebuild();await h.api.openManager();
  let release,started;const ready=new Promise(resolve=>{started=resolve;});
  h.hooks.toast=async()=>{started();await new Promise(resolve=>{release=resolve;});};
  const copying=h.panel().control('copySelected').emit('click');await ready;
  const quitting=h.panel().control('quit').emit('click');release();
  await Promise.all([copying,quitting]);
  assert.equal(h.calls.notices.length,1);assert.ok(h.calls.notices[0].closed);
  assert.equal(h.calls.copies[0],prompt.body);
});
test('ad demo configuration is bounded, local, explicitly demo and optionally disabled',async()=>{
  const h=await harness();const config={schemaVersion:1,enabled:true,title:'标题',text:'说明',image:'assets/local.jpg'};
  assert.match(h.api.demoOptions(config).message,/广告演示/);
  assert.equal(h.api.demoOptions({...config,enabled:false}),null);
  for(const patch of [{image:'https://example.com/ad.png'},{image:'assets/../secret.png'},
      {image:'assets/file.svg'},{title:''},{text:'x'.repeat(241)},{title:'bad\0title'},{enabled:'true'}])
    assert.throws(()=>h.api.demoOptions({...config,...patch}),{code:'INVALID_AD_DEMO'});
});
test('copy mode cancels calibration even when the measurement is pending',async()=>{
  const h=await editorHarness(library(),false);await h.api.rebuild();await h.api.openManager();
  let release,started;const ready=new Promise(resolve=>{started=resolve;});
  h.hooks.calibrate=async()=>{started();return new Promise(resolve=>{release=resolve;});};
  const manager=h.panel(),pending=manager.control('calibrate').emit('click');await ready;
  await manager.control('copyMode').emit('click');release({});await pending;
  await manager.control('close').emit('click');await h.api.bar().click('p0');
  assert.deepEqual(h.calls.inserts,[]);assert.deepEqual(h.calls.copies,[prompt.body]);
});
for(const follow of [false,true])test('pending sync cannot reveal toolbar over newly opened management: '+follow,async()=>{
  const h=await harness(library(),follow);await h.api.rebuild();const bar=h.api.bar();
  bar.state.visible=false;
  let release,started;const ready=new Promise(resolve=>{started=resolve;});
  const get=bar.getState;let once=true;
  bar.getState=async()=>{if(once){once=false;started();await new Promise(resolve=>{release=resolve;});}return get();};
  const pending=h.api.sync();await ready;await h.api.openManager();release();await pending;
  assert.equal(h.panel().state.visible,true);assert.equal(bar.state.visible,false);
});
test('real keepalive waits for asynchronous recovery management before exiting',async()=>{
  const h=await harness(library(),false);await h.api.rebuild();const bar=h.api.bar();
  let releaseBar,releaseManager,barStarted,managerStarted;
  const barReady=new Promise(resolve=>{barStarted=resolve;});
  const managerReady=new Promise(resolve=>{managerStarted=resolve;});
  h.hooks.waitUntilClosed=async panel=>new Promise(resolve=>{
    if(panel===bar){releaseBar=resolve;barStarted();}else{releaseManager=resolve;managerStarted();}
  });
  let createRelease,createStarted;const creating=new Promise(resolve=>{createStarted=resolve;});
  h.hooks.createWindow=async()=>{createStarted();await new Promise(resolve=>{createRelease=resolve;});};
  let finished=false;const running=h.api.main(true).then(()=>{finished=true;});await barReady;
  releaseBar();const closing=bar.close();await creating;
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  createRelease();await closing;await managerReady;assert.equal(finished,false);
  await h.panel().close();releaseManager();await running;assert.equal(finished,true);
});
test('explicit calibration hides own manager, records candidate target, and copy mode restores ordinary copying', async () => {
  const h = await editorHarness(library(), false); await h.api.rebuild(); await h.api.openManager();
  const manager=h.panel(), bar=h.api.bar();
  assert.equal(manager.state.visible,true); assert.equal(bar.state.visible,false);
  await manager.control('calibrate').emit('click');
  assert.equal(manager.state.visible,false); assert.equal(bar.state.visible,true);
  await bar.click('p0');
  assert.deepEqual(h.calls.inserts,[prompt.body]); assert.deepEqual(h.calls.copies,[]);
  await bar.click('settings');
  assert.match(manager.control('deliveryMode').state.text,/点击检查输入条件/);
  assert.equal(bar.state.visible,false);
  await manager.control('copyMode').emit('click');
  await manager.control('close').emit('click');
  assert.equal(bar.state.visible,true); await bar.click('p0');
  assert.deepEqual(h.calls.copies,[prompt.body]);
});
test('failed calibration restores manager; uncertain insertion preserves clipboard and never retries input', async () => {
  const h=await editorHarness(library(),false); await h.api.rebuild(); await h.api.openManager();
  const manager=h.panel(); h.hooks.calibrate=()=>{throw error('MISSING_FIELD');};
  await manager.control('calibrate').emit('click');
  assert.equal(manager.state.visible,true); assert.equal(h.api.bar().state.visible,false);
  delete h.hooks.calibrate; await manager.control('calibrate').emit('click');
  h.hooks.insert=()=>({status:'blocked',code:'READBACK_MISMATCH',actionState:'unknown'});
  await h.api.bar().click('p0'); await h.api.bar().click('p0');
  assert.equal(h.calls.inserts.length,1); assert.deepEqual(h.calls.copies,[]);
  assert.ok(h.calls.toasts.some(t=>/结果未确认.*先检查草稿.*保留剪贴板.*不自动重试/.test(t.message)));
  await h.api.bar().click('settings');
  assert.equal(manager.control('calibrate').state.disabled,true);
  await manager.control('copyMode').emit('click');
  await manager.control('copySelected').emit('click');
  assert.deepEqual(h.calls.copies,[prompt.body]);
});
test('show waits for native frame settling and revalidates foreground afterward', async () => {
  const h = await harness();
  h.hooks.show = async panel => { if (panel.spec.native) panel.state.bounds.y += 3; };
  h.hooks.delay = async ms => {
    assert.ok(ms>0&&ms<=50,'foreground and geometry must be rechecked promptly');
    if (h.api.bar().state.bounds.y % 1 === 0 && !h.hooks.settled) {
      h.api.bar().state.bounds.y -= 3; h.hooks.settled = true;
    }
  };
  await h.api.rebuild(); assert.equal(h.api.bar().state.visible, true);
  h.api.bar().state.visible = false;
  h.hooks.delay = async () => { h.env.active = { ...codex(), pid: 999 }; };
  await h.api.sync(); assert.equal(h.api.bar().state.visible, false);
});
test('stable native show leaves most of the 500ms follow budget for actual observations',async()=>{
  const h=await harness();let wait=0,samples=0;
  h.hooks.delay=async ms=>{wait+=ms;samples++;};
  await h.api.rebuild();
  assert.equal(h.api.bar().state.visible,true);
  assert.ok(samples>=2,'immediate read plus two spaced reads retain successive matching frames');
  assert.ok(wait<=64,'stable show leaves the follow budget for native observations');
});
test('follow consumes earlier events only after final readbacks, and reruns for events during those readbacks',async()=>{
  const baseline=await harness();await baseline.api.rebuild();
  const count=baseline.calls.current.length;
  for(const late of [false,true]){
    const h=await harness();let reads=0;
    h.hooks.current=target=>{
      if(++reads===(late?count:1))void h.api.sync();
      return clone(target);
    };
    await h.api.rebuild();
    assert.equal(h.api.bar().state.visible,true);
    if(late)assert.ok(h.calls.current.length>count,'event during final readback must trigger fresh verification');
    else assert.equal(h.calls.current.length,count,'covered earlier event must not replay a whole synchronization');
  }
});
test('returning from a hidden inset frame accepts the verified final-height center',async()=>{
  const h=await harness();await h.api.rebuild();const panel=h.api.bar(),final=clone(panel.state.bounds);
  Object.assign(panel.state,{visible:false,onScreen:false,status:'hidden'});
  Object.assign(panel.state.bounds,{height:final.height-6,y:final.y+3});
  h.hooks.show=async p=>{if(p===panel)Object.assign(p.state.bounds,final);};
  await h.api.sync();
  assert.equal(panel.state.visible,true,'a verified full-height center must not fail against the hidden animation height');
  assert.deepEqual(panel.state.bounds,final);
  assert.equal(h.calls.logs.some(s=>s.includes('POSITION_UNCONFIRMED')),false);
});
const composerTree=(win,y,height)=>({complete:true,truncated:false,root:{role:'window',children:[{
  role:'textField',identifier:'fixture-composer',enabled:true,children:[],
  bounds:{x:win.x+100,y:win.y+y,width:600,height,coordinateSpace:'screen'}}]}});
async function armComposer(h){
  genericEditorFixture(h);
  await h.api.rebuild();await h.api.openManager();await h.panel().control('calibrate').emit('click');
  await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
}
async function pollComposer(h){
  const callbacks=Array.from(h.timers.values());h.timers.clear();
  for(const callback of callbacks)callback();
  await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
}
test('calibrated composer grows without a window event and toolbar stays above its measured bounds',async()=>{
  const h=await harness();let y=680;
  h.hooks.composer=async()=>composerTree(h.env.active,y,100);
  await armComposer(h);const bar=h.api.bar(),first=clone(bar.state.bounds);
  assert.equal(bar.state.visible,true);assert.ok(h.api.state().composerSample);
  y=440;await pollComposer(h);
  assert.equal(bar.state.visible,true);assert.ok(bar.state.bounds.y<first.y);
  assert.ok(bar.state.bounds.y+bar.state.bounds.height<=h.env.active.y+y-12);
  assert.equal(h.calls.writes.length,0,'layout observations never persist or touch the library');
});
test('stale or incomplete composer hides; late observation cannot revive the toolbar behind manager',async()=>{
  const h=await harness();await armComposer(h);const bar=h.api.bar();
  let release,entered;const ready=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async()=>{entered();await pending;return composerTree(h.env.active,670,100);};
  const callback=Array.from(h.timers.values())[0];h.timers.clear();callback();await ready;
  h.api.state().composerSample.time-=401;
  await h.api.sync();assert.equal(bar.state.visible,false,'must not wait for a slow AX request');
  await h.api.openManager();release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,false);assert.equal(h.api.state().composerSample,null);
  delete h.hooks.composer;await h.panel().control('close').emit('click');
  // Closing starts a background single-flight sync; wait for its native-read
  // microtasks and the fresh composer observation instead of racing its entry.
  for(let i=0;i<3&&!bar.state.visible;i++){
    await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
  }
  assert.equal(bar.state.visible,true,JSON.stringify({state:h.api.state(),logs:h.calls.logs}));
  h.hooks.composer=async()=>({complete:false,truncated:true,root:{children:[]}});
  await pollComposer(h);assert.equal(bar.state.visible,false);
});
test('composer measurement is scoped to the calibrated window; new handle requires fresh calibration',async()=>{
  const h=await harness();await armComposer(h);
  h.env.active={...h.env.active,id:'mac:101:502',handle:502};
  await pollComposer(h);assert.equal(h.api.bar().state.visible,false);
  assert.equal(h.api.state().composerSample,null);assert.equal(h.calls.writes.length,0);
});
test('native target animation changing its final frame resynchronizes without another external event', async()=>{
  const h=await harness();let moved=false;
  h.hooks.delay=async()=>{if(!moved){moved=true;h.env.active.x++;h.env.active.width+=2;}};
  await h.api.rebuild();
  assert.equal(h.api.bar().state.visible,true);
  const expected=h.api.frame(h.env.active,h.api.bar().state.bounds.height,h.api.state().data.settings,
    [{bounds:{x:0,y:0,width:1920,height:1080}}]);
  assert.ok(Math.abs(h.api.bar().state.bounds.x-expected.x)<=1);
});
for(const change of ['geometry','window'])test('changed target '+change+' during show hides and requalifies before showing again',async()=>{
  const h=await harness();let shows=0,moved=false;
  h.hooks.show=async panel=>{if(panel.spec.native)shows++;};
  h.hooks.delay=async()=>{if(!moved){moved=true;
    h.env.active={...h.env.active,x:330,width:920,
      ...(change==='window'?{id:'mac:101:502',handle:502}:{})};}};
  await h.api.rebuild();
  assert.equal(h.api.bar().state.visible,true);
  assert.equal(shows,2,'known obsolete geometry must hide before the replacement is qualified');
  const b=h.api.bar().state.bounds,expected=h.api.frame(h.env.active,b.height,h.api.state().data.settings,
    [{bounds:{x:0,y:0,width:1920,height:1080}}]);
  assert.equal(b.x,expected.x);assert.equal(b.y,expected.y);
  assert.equal((await h.api.codexWindow()).handle,h.env.active.handle);
});
test('native toolbar close releases the terminal handle and exposes the existing manager', async () => {
  const h = await harness(); await h.api.rebuild(); const old = h.api.bar();
  await old.close(); await h.api.sync();
  assert.equal(h.api.bar(), null);
  assert.ok(h.panel());
  await h.api.persist(change);
  assert.ok(h.api.bar()); assert.notEqual(h.api.bar(), old);
  assert.equal(h.api.bar().state.visible, false);
  await h.panel().control('close').emit('click');
  assert.equal(h.api.bar().state.visible, true);
});
test('native close during a pending refresh cancels stale updates and permits recovery', async () => {
  for (const rejected of [false,true]) {
    const h=await harness(library(),true,'copy');await h.api.rebuild();const old=h.api.bar();
    let updates=0;
    h.hooks.updateButton=async panel=>{
      updates++;await panel.close();
      if(rejected)throw error('UI_WINDOW_CLOSED');
    };
    await h.api.rebuild();
    assert.equal(updates,1,'closed toolbar must not receive the next update');
    assert.equal(h.api.bar(),null);assert.ok(h.panel());
    delete h.hooks.updateButton;await h.api.rebuild();
    assert.notEqual(h.api.bar(),old);
    await h.api.bar().click('p0');assert.deepEqual(h.calls.copies,[prompt.body]);
  }
});
test('closing during failed-refresh cleanup cancels stale hide failures', async () => {
  const h=await harness();await h.api.rebuild();const old=h.api.bar();
  h.hooks.updateButton=async()=>{throw error('ORIGINAL_UPDATE_FAILURE');};
  old.hide=async()=>{await old.close();throw error('UI_WINDOW_CLOSED');};
  await h.api.rebuild();assert.equal(h.api.bar(),null);assert.ok(h.panel());
});
test('failed-refresh cleanup preserves the original error on a live window', async () => {
  const h=await harness();await h.api.rebuild();const old=h.api.bar();
  h.hooks.updateButton=async()=>{throw error('ORIGINAL_UPDATE_FAILURE');};
  old.hide=async()=>{throw error('HIDE_FAILURE');};
  await assert.rejects(h.api.rebuild(),{code:'ORIGINAL_UPDATE_FAILURE'});
  assert.ok(h.calls.logs.some(line=>line.includes('HIDE_FAILURE')));
});
test('closing the clean recovery manager after native toolbar close releases event subscriptions', async () => {
  const h=await harness(); await h.api.main();
  await h.api.bar().close(); await h.panel().close();
  assert.ok(Array.from(h.events.values()).every(handlers=>handlers.length===0));
  assert.equal(h.api.manager(),null); assert.equal(h.api.bar(),null);
});
test('settings creation concurrent with native toolbar close shares one manager', async () => {
  const h=await harness(); await h.api.rebuild(); const bar=h.api.bar();
  let release,started;const ready=new Promise(resolve=>{started=resolve;});
  h.hooks.createWindow=async spec=>{
    if(spec.kind==='normal'){started();await new Promise(resolve=>{release=resolve;});}
  };
  const settings=bar.click('settings');await ready;
  const closed=bar.close();release();await Promise.all([settings,closed]);
  const managers=h.panels.filter(p=>p.spec.kind==='normal');
  assert.equal(managers.length,1);assert.equal(managers[0],h.api.manager());
  assert.equal(managers[0].state.visible,true);
});
test('manager creation failure releases its pending state so the existing entry can retry', async () => {
  const h=await harness();h.hooks.createWindow=async()=>{throw error('UI_DRIVER_FAILURE');};
  await assert.rejects(h.api.openManager(),{code:'UI_DRIVER_FAILURE'});
  delete h.hooks.createWindow;await h.api.openManager();
  assert.equal(h.panels.length,1);assert.ok(h.api.manager());
});
test('native close during first manager show defers recovery until creation settles', async () => {
  const h=await harness();let once=true,expected;
  h.hooks.show=async panel=>{
    if(panel.spec.kind==='normal'&&once){
      once=false;expected=await fillDraft(panel);await panel.close();
    }
  };
  await h.api.openManager();
  assert.equal(h.panels.length,2);
  assert.equal(h.api.manager().state.visible,true);
  await assertDraft(h,h.api.manager(),expected);
  assert.equal(h.calls.writes.length,0);
});
test('reset cancels queued and already-started drag persistence', async () => {
  for(const started of [false,true]){
    const h=await harness(); await h.api.rebuild();h.api.allowDrag();
    const b=h.api.bar().state.bounds;
    Object.assign(b,{x:b.x+100,y:b.y+20});
    await h.api.drag({bounds:clone(b)});
    assert.equal(h.timers.size,1);
    const callback=Array.from(h.timers.values())[0];
    let release;
    if(started){
      let ready; const began=new Promise(resolve=>{ready=resolve;});
      h.hooks.current=async target=>{ready();await new Promise(resolve=>{release=resolve;});return clone(target);};
      callback(); await began;
      // Reset's follow synchronization must be independent of the blocked drag.
      delete h.hooks.current;
    }
    await h.api.openManager();await h.panel().control('reset').emit('click');
    if(started)release();else callback();
    for(let i=0;i<20;i++)await Promise.resolve();
    assert.equal(h.disk().settings.offsetX,0);
    assert.equal(h.disk().settings.offsetY,0);
    assert.equal(h.calls.writes.length,1,'discarded drag must not save over reset');
  }
});
test('reset also cancels a drag whose first native readback is still in flight', async () => {
  const h=await harness();await h.api.rebuild();h.api.allowDrag();
  const bar=h.api.bar(),b=bar.state.bounds;
  Object.assign(b,{x:b.x+100,y:b.y+20});
  const stale=clone(bar.state),get=bar.getState;
  let release,entered;const ready=new Promise(resolve=>{entered=resolve;});
  bar.getState=async()=>{bar.getState=get;entered();
    await new Promise(resolve=>{release=resolve;});return stale;};
  const pending=h.api.drag({bounds:clone(b)});await ready;
  await h.api.openManager();await h.panel().control('reset').emit('click');
  release();await pending;
  assert.equal(h.timers.size,0,'canceled native readback must not schedule a new drag');
  assert.equal(h.disk().settings.offsetX,0);assert.equal(h.disk().settings.offsetY,0);
  assert.equal(h.calls.writes.length,1);
});
test('latest drag owns persistence even when an older native readback finishes first', async () => {
  const h=await harness();await h.api.rebuild();h.api.allowDrag();
  const bar=h.api.bar(),base=clone(bar.state.bounds),get=bar.getState;
  const pending=[];
  bar.getState=()=>new Promise(resolve=>pending.push({resolve,state:clone(bar.state)}));
  Object.assign(bar.state.bounds,{x:base.x+40,y:base.y+10});
  const old=h.api.drag({bounds:clone(bar.state.bounds)});
  Object.assign(bar.state.bounds,{x:base.x+90,y:base.y+30});
  const latest=h.api.drag({bounds:clone(bar.state.bounds)});
  assert.equal(pending.length,2);
  pending[0].resolve(pending[0].state);await old;
  pending[1].resolve(pending[1].state);await latest;bar.getState=get;
  assert.equal(h.timers.size,1);
  Array.from(h.timers.values())[0]();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.disk().settings.offsetX,90);assert.equal(h.disk().settings.offsetY,30);
});
test('drag persistence in flight holds its position while focus hiding remains independent', async () => {
  const h=await harness();await h.api.rebuild();h.api.allowDrag();
  const bar=h.api.bar(),b=bar.state.bounds;
  Object.assign(b,{x:b.x+90,y:b.y+30});const dragged=clone(b);
  await h.api.drag({bounds:clone(b)});
  let release,entered;const ready=new Promise(resolve=>{entered=resolve;});
  h.hooks.current=async target=>{entered();await new Promise(resolve=>{release=resolve;});return clone(target);};
  Array.from(h.timers.values())[0]();await ready;delete h.hooks.current;
  await h.api.sync();assert.deepEqual(bar.state.bounds,dragged,'follow must not snap back before the save');
  h.env.active={...codex(),id:'other',pid:999,handle:888};await h.api.sync();
  assert.equal(bar.state.visible,false);
  release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.writes.length,0,'loss of focus invalidates the pending save');
});
test('reset invalidates a drag after its recovery checkpoint but before the file commit', async () => {
  const h=await harness();await h.api.initializeRecovery();await h.api.rebuild();h.api.allowDrag();
  const bar=h.api.bar(),b=bar.state.bounds;Object.assign(b,{x:b.x+80,y:b.y+20});
  await h.api.drag({bounds:clone(b)});
  let release,entered;const ready=new Promise(resolve=>{entered=resolve;});
  h.hooks.writeJSON=async(target,value)=>{
    if(target.includes('draft-recovery/')&&value.pending){entered();await new Promise(resolve=>{release=resolve;});}
    h.files.set(target,JSON.stringify(value));
  };
  Array.from(h.timers.values())[0]();await ready;
  const opening=h.api.openManager();release();await opening;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.disk().settings.offsetX,0);assert.equal(h.disk().settings.offsetY,0);
  assert.equal(h.calls.writes.filter(c=>c.target===h.file).length,0,'canceled intent must not commit');
});
test('position driver failure hides a previously visible toolbar and does not retry identical geometry', async () => {
  const h = await harness(); await h.api.rebuild();
  h.env.active.x += 120;
  h.hooks.move = async () => { throw error('UI_DRIVER_FAILURE'); };
  await h.api.sync();
  assert.equal(h.api.bar().state.visible, false);
  assert.ok(h.calls.logs.some(s => s.includes('UI_DRIVER_FAILURE')));
  const moves = h.calls.moves.length;
  await h.api.sync();
  assert.equal(h.calls.moves.length, moves, 'unchanged failed request must not loop');
  delete h.hooks.move; h.env.active.x += 30;
  await h.api.sync();
  assert.equal(h.api.bar().state.visible, true, 'changed target geometry can recover');
});
test('pending toolbar drag never delays unrelated foreground hiding or saves stale offsets', async () => {
  const h=await harness();await h.api.rebuild();h.api.allowDrag();
  const b=h.api.bar().state.bounds;
  Object.assign(b,{x:b.x+80,y:b.y+20});
  await h.api.drag({bounds:clone(b)});
  const queued=Array.from(h.timers.values())[0];assert.ok(queued);
  h.env.active={...codex(),id:'other',pid:999,handle:888};
  await h.api.sync();
  assert.equal(h.api.bar().state.visible,false);
  queued();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.writes.length,0);
});
test('target geometry change cancels pending drag and immediately follows the current frame', async () => {
  const h=await harness();await h.api.rebuild();h.api.allowDrag();
  const b=h.api.bar().state.bounds;
  Object.assign(b,{x:b.x+80,y:b.y+20});await h.api.drag({bounds:clone(b)});
  const queued=Array.from(h.timers.values())[0];
  h.env.active.x+=160;h.env.active.height-=60;
  await h.api.sync();
  const expected=h.api.frame(h.env.active,b.height,h.api.state().data.settings,
    [{bounds:{x:0,y:0,width:1920,height:1080}}]);
  assert.equal(b.x,expected.x);assert.equal(b.y,expected.y);
  queued();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.writes.length,0);
});
test('opening manager cancels pending drag before its delayed callback can persist', async () => {
  const h=await harness();await h.api.rebuild();h.api.allowDrag();
  const b=h.api.bar().state.bounds;
  Object.assign(b,{x:b.x+80,y:b.y+20});await h.api.drag({bounds:clone(b)});
  const queued=Array.from(h.timers.values())[0];
  await h.api.openManager();await h.api.sync();
  queued();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.api.bar().state.visible,false);assert.equal(h.calls.writes.length,0);
});
test('genuine native drag immediately after programmatic follow is accepted; stale move is rejected', async () => {
  const h=await harness();await h.api.rebuild();
  const b=h.api.bar().state.bounds,old=clone(b);
  Object.assign(b,{x:b.x+90,y:b.y+25});
  await h.api.drag({bounds:old});assert.equal(h.timers.size,0);
  await h.api.drag({bounds:clone(b)});assert.equal(h.timers.size,1);
  Array.from(h.timers.values())[0]();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.disk().settings.offsetX,90);assert.equal(h.disk().settings.offsetY,25);
});
test('incorrect native bounds readback hides toolbar instead of trusting successful receipt', async () => {
  const h = await harness();
  h.hooks.move = async panel => { panel.state.bounds.x = -999; };
  await h.api.rebuild();
  assert.equal(h.api.bar().state.visible, false);
  assert.ok(h.calls.logs.some(s => s.includes('POSITION_UNCONFIRMED')));
});
test('bounds drift caused by show is rejected before the toolbar can be used', async () => {
  const h = await harness();
  h.hooks.show = async panel => { if (panel.spec.kind === 'floating') panel.state.bounds.x += 12; };
  await h.api.rebuild();
  assert.equal(h.api.bar().state.visible, false);
  assert.ok(h.calls.logs.some(s => s.includes('POSITION_UNCONFIRMED')));
});
test('switching away during a pending move does not reveal toolbar in the unrelated app', async () => {
  const h = await harness();
  h.hooks.move = async (panel, x, y) => {
    Object.assign(panel.state.bounds, { x, y });
    h.env.active = { ...codex(), pid: 999, handle: 888, id: 'other' };
  };
  await h.api.rebuild();
  assert.equal(h.api.bar().state.visible, false);
});
test('target resolution accepts exact visible toolbar Host PID/nativeWindowId', async () => {
  const h = await hostReady(); assert.ok(await h.api.codexWindow());
  assert.equal(h.calls.current.at(-1).handle, 501);
});
for (const variant of ['other Host window', 'wrong PID', 'missing handle', 'hidden', 'offscreen', 'manager']) {
  test('target resolution rejects ' + variant + ' even when a previous Codex window was cached', async () => {
    const h = await hostReady(), state = h.api.bar().state;
    if (variant === 'other Host window') h.env.active.handle++;
    if (variant === 'wrong PID') h.env.active.pid++;
    if (variant === 'missing handle') delete h.env.active.handle;
    if (variant === 'hidden') state.visible = false;
    if (variant === 'offscreen') state.onScreen = false;
    if (variant === 'manager') {
      await h.api.openManager();
      h.env.active.handle = h.panel().state.nativeWindowId;
    }
    assert.equal(await h.api.codexWindow(),null);
  });
}
for (const variant of ['pid', 'handle', 'id', 'membership']) {
  test('target resolution rejects cached Codex identity change: ' + variant, async () => {
    const h = await hostReady();
    h.hooks.current = target => {
      if (variant === 'membership') {h.env.group = { pids: [] };h.env.now=Date.now()+401;}
      return { ...clone(target), ...(variant === 'pid' ? { pid: 202 } : {}),
        ...(variant === 'handle' ? { handle: 502 } : {}),
        ...(variant === 'id' ? { id: 'replacement' } : {}) };
    };
    assert.equal(await h.api.codexWindow(),null);
  });
}
test('active Codex target resolution revalidates identity and foreground', async () => {
  const h = await harness(); assert.ok(await h.api.codexWindow());
  assert.deepEqual(h.calls.current, [codex()]);
  assert.deepEqual(h.calls.appGets, [
    {bundleId:'com.openai.codex'},{bundleId:'com.anthropic.claudefordesktop'},{bundleId:'ai.opencode.desktop'},
    {bundleId:'com.tencent.workbuddy.mac'},{bundleId:'com.google.antigravity'}]);
});
test('positive app sample expires and never spans an executable path or PID change',async()=>{
  const h=await harness();h.env.now=1000;
  const codexQueries=()=>h.calls.appGets.filter(app=>app.bundleId==='com.openai.codex').length;
  assert.ok(await h.api.codexWindow());assert.equal(codexQueries(),1);
  h.env.now=1399;assert.ok(await h.api.codexWindow());assert.equal(codexQueries(),1);
  h.env.now=1400;assert.ok(await h.api.codexWindow());assert.equal(codexQueries(),2);
  h.env.active.exePath='/fixture/replaced';h.env.applications=[];
  assert.equal(await h.api.codexWindow(),null);
  assert.equal(codexQueries(),3);
  h.env.applications=[{bundleId:'com.openai.codex'}];h.env.active={...codex(),pid:102,id:'new',handle:502};
  h.env.group.pids=[102];h.env.group.instances=[{pid:102}];
  assert.ok(await h.api.codexWindow());assert.equal(codexQueries(),4);
});
test('lifecycle notification invalidates positive app sample before the next target read',async()=>{
  const h=await harness();h.env.now=1000;await h.api.setFollowing(true);
  assert.ok(await h.api.codexWindow());const count=h.calls.appGets.length;
  h.env.applications=[];
  await h.events.get('app.terminated')[0]({type:'app.terminated'});
  assert.equal(await h.api.codexWindow(),null);assert.ok(h.calls.appGets.length>count);
});
test('focus notification before native foreground settles hides first then recovers without another event',async()=>{
  const h=await harness();await h.api.rebuild();
  h.env.active=null;await h.api.sync();assert.equal(h.api.bar().state.visible,false);
  assert.equal(h.timers.size,1);
  h.env.active=codex();
  const [id,retry]=h.timers.entries().next().value;h.timers.delete(id);await retry();
  assert.equal(h.api.bar().state.visible,true);assert.equal(h.timers.size,0);
});
test('absent foreground retry is bounded and disabled follow cancels pending observation',async()=>{
  const h=await harness();await h.api.rebuild();h.env.active=null;await h.api.sync();
  let attempts=0;
  while(h.timers.size&&attempts<4){
    const [id,retry]=h.timers.entries().next().value;h.timers.delete(id);await retry();attempts++;
  }
  assert.equal(attempts,2);assert.equal(h.timers.size,0);assert.equal(h.api.bar().state.visible,false);
  await h.api.sync();assert.equal(h.timers.size,1);
  await h.api.setFollowing(false);assert.equal(h.timers.size,0);
});
test('application backend errors reach the caller and hide the toolbar with the original diagnostic',async()=>{
  const h=await harness();h.env.now=1000;await h.api.rebuild();
  const cause=error('PERMISSION_DENIED',{message:'owned identity snapshot denied'});
  h.hooks.appGet=()=>{throw cause;};h.env.now=1400;
  await assert.rejects(h.api.codexWindow(),actual=>actual===cause);
  await h.api.sync();assert.equal(h.api.bar().state.visible,false);
  assert.equal(h.timers.size,0,'permission/backend errors do not schedule observation retries');
  assert.ok(h.calls.logs.some(s=>s.includes('PERMISSION_DENIED')&&s.includes(cause.message)));
});
test('hidden move settles before an overlapping identity failure hides the toolbar',async()=>{
  const h=await harness();h.env.now=1000;await h.api.rebuild();
  const panel=h.api.bar();Object.assign(panel.state,{visible:false,onScreen:false});h.env.active.x+=30;
  let release,entered;const started=new Promise(resolve=>{entered=resolve;});
  const hold=new Promise(resolve=>{release=resolve;});
  h.hooks.move=async(p,x,y)=>{entered();await hold;Object.assign(p.state.bounds,{x,y});};
  const cause=error('BACKEND_FAILED',{message:'identity refresh unavailable'});
  h.hooks.appGet=()=>{throw cause;};
  const hides=h.calls.hides.length,running=h.api.sync();await started;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.hides.length,hides,'do not race hide against an unfinished native move');
  release();await running;
  assert.equal(panel.state.visible,false);
  assert.ok(h.calls.logs.some(s=>s.includes(cause.message)));
});
test('overlapping move and identity failures retain both diagnostics',async()=>{
  const h=await harness();h.env.now=1000;await h.api.rebuild();
  Object.assign(h.api.bar().state,{visible:false,onScreen:false});h.env.active.x+=30;
  h.hooks.move=async()=>{throw error('POSITION_FAILED');};
  h.hooks.appGet=()=>{throw error('PERMISSION_DENIED');};
  await h.api.sync();assert.equal(h.api.bar().state.visible,false);
  for(const code of ['POSITION_FAILED','PERMISSION_DENIED'])
    assert.ok(h.calls.logs.some(s=>s.includes(code)),code);
});
for (const variant of ['pid', 'handle', 'id', 'foreground', 'membership']) {
  test('active Codex second observation rejects changed ' + variant, async () => {
    const h = await harness();
    h.hooks.current = target => {
      if (variant === 'membership') {h.env.group = { pids: [] };h.env.now=Date.now()+401;}
      return { ...clone(target), ...(variant === 'pid' ? { pid: 202 } : {}),
        ...(variant === 'handle' ? { handle: 502 } : {}),
        ...(variant === 'id' ? { id: 'replacement' } : {}),
        ...(variant === 'foreground' ? { isForeground: false } : {}) };
    };
    assert.equal(await h.api.codexWindow(),null);
    assert.equal(h.calls.current.length, 1);
  });
}
test('missing bundle cannot resolve a target; clipboard still works and disabled prompts cannot copy', async () => {
  const h = await harness(); h.env.applications = [];
  assert.equal(await h.api.codexWindow(),null);
  await h.api.copy(prompt.id);assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.equal(h.calls.appGets.length, 5);
  const disabled = library(); disabled.prompts[0].enabled = false;
  const d = await harness(disabled); await d.api.copy(prompt.id); await d.api.copy('unknown');
  assert.deepEqual(d.calls.copies, []); assert.equal(d.calls.current.length, 0);
});
test('failed native observation cannot resolve a target or silently fall back', async () => {
  const h = await harness(); h.hooks.current = async () => { throw error('STALE_TARGET'); };
  await assert.rejects(h.api.codexWindow(), { code: 'STALE_TARGET' });
  assert.deepEqual(h.calls.copies, []); assert.equal(h.calls.gets.length, 0);
});

// Optional external oracle: opt in explicitly. Normal repo tests never require a
// sibling checkout or treat its absence as a failure. Run independently with:
// OPENDESK_BROWSER_MODEL=/absolute/path/to/trusted/model.js node --test --test-name-pattern='optional Browser oracle' tests/custom-ui/codex-prompt-shortcuts.test.cjs
const oraclePath = process.env.OPENDESK_BROWSER_MODEL;
const backup = (item = { body: '你好' }, version = 2, extra = {}) => ({
  format: 'opendesk.prompt-shortcuts', version, items: [item], ...extra
});
// Self-contained fixtures for the formal Browser backup contract. These do not
// import a sibling checkout; the optional oracle below checks this same matrix.
const backupFixtures = [
  { name: 'minimal v1', value: backup({ body: '原文\n保留' }, 1), valid: true },
  { name: 'manual two graphemes', value: backup({ body: '正文', label: 'e\u0301👩‍💻',
    name: '手动名称', shape: 'round', enabled: false, labelAuto: false, nameAuto: false }), valid: true },
  { name: 'auto flags', value: backup({ body: '你好正文', label: '旧值', name: '旧名称',
    labelAuto: true, nameAuto: true }), valid: true },
  { name: 'image downgrade', value: backup({ body: '图片正文', appearance: 'image',
    imageUrl: 'https://example.com/image.png' }, 2, { imageSize: 'compact' }), valid: true },
  { name: 'unknown item field', value: backup({ body: '正文', arbitrary: true }) },
  { name: 'local asset field is not portable', value: backup({ body: '正文', imageAssetId: 'psa_' + 'a'.repeat(32) }) },
  { name: 'v1 appearance field', value: backup({ body: '正文', appearance: 'text' }, 1) },
  { name: 'v1 image size', value: backup({ body: '正文' }, 1, { imageSize: 'large' }) },
  { name: 'invalid v2 image size', value: backup({ body: '正文' }, 2, { imageSize: 'huge' }) },
  { name: 'wrong boolean enabled', value: backup({ body: '正文', enabled: 'false' }) },
  { name: 'wrong boolean labelAuto', value: backup({ body: '正文', labelAuto: 1 }) },
  { name: 'wrong boolean nameAuto', value: backup({ body: '正文', nameAuto: 'true' }) },
  { name: 'invalid shape', value: backup({ body: '正文', shape: 'triangle' }) },
  { name: 'invalid appearance', value: backup({ body: '正文', appearance: 'video' }) },
  { name: 'oversize manual label', value: backup({ body: '正文', label: '三个字' }) },
  { name: 'invalid ignored auto label', value: backup({ body: '正文', label: '三个字', labelAuto: true }) },
  { name: 'invisible label', value: backup({ body: '正文', label: '\u200b' }) },
  { name: 'invisible body', value: backup({ body: '\u200b\u200d' }) },
  { name: 'NUL body', value: backup({ body: '正文\0' }) },
  { name: 'oversize name', value: backup({ body: '正文', name: '名'.repeat(61) }) },
  { name: 'non-string label', value: backup({ body: '正文', label: 3 }) },
  { name: 'fractional order', value: backup({ body: '正文', order: 0.5 }) },
  { name: 'negative order', value: backup({ body: '正文', order: -1 }) },
  { name: 'duplicate order', value: { ...backup(), items: [{ body: 'a', order: 1 }, { body: 'b', order: 1 }] } },
  { name: 'empty items', value: { ...backup(), items: [] } },
  { name: 'too many items', value: { ...backup(), items: Array.from({ length: 81 }, () => ({ body: '正文' })) } },
  { name: 'missing image URL', value: backup({ body: '正文', appearance: 'image' }) },
  { name: 'insecure image URL', value: backup({ body: '正文', appearance: 'image', imageUrl: 'http://example.com/a.png' }) },
  { name: 'credentialed image URL', value: backup({ body: '正文', appearance: 'image', imageUrl: 'https://user:pass@example.com/a.png' }) },
  { name: 'SVG image URL', value: backup({ body: '正文', appearance: 'image', imageUrl: 'https://example.com/a.SVG?raw=1' }) },
  { name: 'non-string image URL', value: backup({ body: '正文', appearance: 'image', imageUrl: 42 }) }
];
for (const fixture of backupFixtures) {
  test('strict backup fixture: ' + fixture.name, async () => {
    const { api } = await model;
    const before = clone(fixture.value);
    if (fixture.valid) {
      const result = api.importBackup(clone(fixture.value));
      assert.equal(result.prompts[0].body, fixture.value.items[0].body);
      assert.equal(result.prompts[0].enabled, fixture.value.items[0].enabled !== false);
    } else assert.throws(() => api.importBackup(clone(fixture.value)));
    assert.deepEqual(fixture.value, before);
  });
}
test('import sorts without truncating text, ignores imported IDs and honors auto flags', async () => {
  const { api } = await model;
  const result = api.importBackup({ ...backup(), items: [
    { id: prompt.id, body: '后面\n  原样', order: 9, label: '标签', enabled: false },
    { id: prompt.id, body: '前面', order: 1, label: '旧值', labelAuto: true, name: '旧名称', nameAuto: true }
  ] });
  assert.deepEqual(Array.from(result.prompts, p => p.body), ['前面', '后面\n  原样']);
  assert.equal(result.prompts[0].label, ''); assert.equal(result.prompts[0].name, '');
  assert.equal(result.prompts[1].label, '标签'); assert.equal(result.prompts[1].enabled, false);
  assert.equal(new Set(result.prompts.map(p => p.id)).size, 2);
  for (const p of result.prompts) assert.notEqual(p.id, prompt.id);
});
test('oversize import and export reject rather than creating truncated backups', async () => {
  const { api } = await model;
  assert.throws(() => api.importBackup(backup({ body: 'a'.repeat(8193) })));
  const huge = library();
  huge.prompts = Array.from({ length: 40 }, (_, i) => ({ ...prompt,
    id: 'ps_large_' + i, body: '字'.repeat(8192), order: i }));
  assert.throws(() => api.importBackup({ ...backup(), items: huge.prompts.map(p => ({ body: p.body })) }));
  assert.throws(() => api.exportBackup(huge));
  assert.throws(() => api.exportBackup(api.empty()));
});
test('export blocks an unknown commit instead of exporting the old snapshot', async () => {
  const h = await harness(); await h.api.openManager();
  h.hooks.writeJSON = async (file, value) => {
    h.files.set(file, JSON.stringify(value)); throw error('IO_ERROR', { committed: true });
  };
  await assert.rejects(h.api.persist(change), { code: 'UNCERTAIN' });
  const before = h.calls.creates.length;
  await h.panel().control('export').emit('click');
  assert.equal(h.calls.creates.length, before);
  assert.ok(h.calls.logs.some(line => line.includes('RECONCILE_REQUIRED')));
});
test('export refreshes disk and blocks a stale baseline', async () => {
  const h = await harness(); await h.api.openManager();
  const external = h.disk(); external.revision++; external.prompts[0].body = '外部更新';
  h.setDisk(external);
  await h.panel().control('export').emit('click');
  assert.equal(h.calls.creates.length, 0);
  assert.equal(h.api.state().resolution.kind, 'STALE');
  assert.ok(h.calls.logs.some(line => line.includes('STALE')));
});
test('export writes a verified current snapshot without modifying the library', async () => {
  const h = await harness(); await h.api.openManager();
  await h.panel().control('export').emit('click');
  assert.equal(h.calls.creates.length, 1);
  const exported = JSON.parse(h.calls.creates[0].text);
  assert.equal(exported.items[0].body, prompt.body);
  assert.equal(h.calls.writes.length, 0);
  assert.ok(h.calls.reads.filter(file => file === h.file).length >= 2);
});
test('export preserves auto flags, body, names, enabled and logical order', async () => {
  const { api } = await model;
  const doc = library();
  doc.prompts.push({ ...prompt, id: 'ps_abcdefgh', body: '👩‍💻e\u0301末尾', label: '', name: '', enabled: false });
  const parsed = JSON.parse(api.exportBackup(doc));
  assert.equal(parsed.version, 2); assert.equal(parsed.format, 'opendesk.prompt-shortcuts');
  assert.equal(parsed.items[0].name, prompt.name);
  assert.equal(parsed.items[0].labelAuto, false); assert.equal(parsed.items[0].nameAuto, false);
  assert.equal(parsed.items[1].body, doc.prompts[1].body);
  assert.equal(parsed.items[1].labelAuto, true); assert.equal(parsed.items[1].nameAuto, true);
  assert.equal(parsed.items[1].label, '👩‍💻e\u0301'); assert.equal(parsed.items[1].enabled, false);
  assert.deepEqual(parsed.items.map(p => p.order), [0, 1]);
});
test('optional Browser oracle accepts local exported text backup', { skip: !oraclePath }, async () => {
  const browserContext = { URL, TextEncoder, crypto: webcrypto };
  vm.runInNewContext(fs.readFileSync(oraclePath, 'utf8'), browserContext, { filename: oraclePath, timeout: 2000 });
  const browser = browserContext.OpenDeskPromptShortcutsModel;
  assert.equal(typeof browser.backupParse, 'function');
  const { api } = await harness(); assert.equal(typeof api.exportBackup, 'function');
  const parsed = browser.backupParse(api.exportBackup(library()));
  assert.equal(parsed.length, 1); assert.equal(parsed[0].body, prompt.body);
});
test('optional Browser oracle validates the standalone strict fixture matrix', { skip: !oraclePath }, async () => {
  const browserContext = { URL, TextEncoder, crypto: webcrypto };
  vm.runInNewContext(fs.readFileSync(oraclePath, 'utf8'), browserContext, { filename: oraclePath, timeout: 2000 });
  const parse = browserContext.OpenDeskPromptShortcutsModel.backupParse;
  for (const fixture of backupFixtures) {
    const run = () => parse(JSON.stringify(fixture.value));
    if (fixture.valid) assert.ok(run().length > 0, fixture.name);
    else assert.throws(run, undefined, fixture.name);
  }
});

test('default startup follows, registers lifecycle events, and hides on unrelated foreground', async () => {
  const h=await harness(library(),null);await h.api.main();
  assert.equal(h.api.state().following,true);assert.equal(h.events.size,8);
  assert.equal(h.api.bar().state.visible,true);
  assert.ok(h.calls.logs.includes('CODEX_SHORTCUT_MODE=FOLLOW'));
  h.env.active={id:'other',pid:999,handle:888};await h.api.sync();
  assert.equal(h.api.bar().state.visible,false);
});
test('desktop App Mode leaves the clipboard alone on a stale click and after the next window is bound', async () => {
  let permitted=true;
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>permitted,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.installCodexEditor('prefix ');
  await h.api.main(false);
  const bar=h.api.bar();
  assert.equal(bar.spec.id,'promptToolbar');
  assert.equal(bar.spec.options.tooltipPosition,'left');
  assert.equal(bar.buttons.get('p0').label,prompt.name+' · 填写草稿');
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x,416);
  assert.ok(h.calls.logs.includes('CODEX_SHORTCUT_MODE=APP_TOOLBAR_FOLLOW'));
  assert.ok(h.events.size>0);
  h.env.clipboard='synthetic sentinel';
  const next={...codex(),id:'mac:101:502',handle:502,x:225};
  h.env.active=next;
  await bar.click('p0');
  assert.equal(h.env.clipboard,'synthetic sentinel');
  assert.deepEqual(h.calls.editorTypes??[],[]);
  await h.api.sync(false,null,true);
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.bounds.x,541);
  await bar.click('p0');
  assert.equal(h.env.editorText,'prefix '+prompt.body);
  assert.deepEqual(h.calls.editorTypes,[prompt.body]);
  assert.deepEqual(h.calls.copies,[]);
  h.env.active={id:'other',pid:999,handle:888};
  await h.api.sync();
  assert.equal(bar.state.visible,true);
  assert.equal(bar.placement.horizontal,'right');
  h.env.active=next;permitted=false;
  await h.api.sync(false,null,true);
  assert.equal(bar.state.visible,true);
  await h.api.closeRecovery();
});
for(const [scenario,code,canResume] of [
  ['non-text focus','NO_INPUT_FOCUS',true],
  ['unverified focus','FOCUS_UNVERIFIED',true],
  ['focus changes during preflight','FOCUS_CHANGED',true],
  ['clipboard write fails','NO_INPUT_FOCUS',false],
  ['newer clipboard revision','FOCUS_UNVERIFIED',false],
  ['window changes during preflight','TARGET_CHANGED',false],
])test('desktop App Mode settles an unfocused Codex first click: '+scenario, async t => {
  const doc=library(),draft='原草稿 😀 ',sentinel='original clipboard';
  const first='  完整正文 🚀 e\u0301\n第二行  ',second=' 后续词条';
  doc.prompts[0].body=first;
  doc.prompts.push({...prompt,id:'ps_second',name:'第二条',body:second,order:1});
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  t.after(()=>h.api.closeRecovery());
  const field=h.installCodexEditor(draft,'inactive');
  h.hooks.windowPlatform='darwin';
  field.focused=false;h.env.clipboard=sentinel;
  await h.api.main(false);
  const bar=h.api.bar();
  let snapshots=0;
  if(scenario==='clipboard write fails')h.hooks.copy=()=>{throw error('CLIPBOARD_FAILED');};
  h.hooks.composer=()=>{
    snapshots++;
    if(scenario==='newer clipboard revision')h.env.clipboardRevision=1;
    if(scenario==='window changes during preflight')h.env.active={...codex(),id:'other',handle:302};
    const nonText=scenario==='non-text focus'||scenario==='clipboard write fails'||scenario==='focus changes during preflight'&&snapshots===1||
      scenario==='window changes during preflight';
    return {complete:true,truncated:false,root:{role:'window',children:nonText?
      [{role:'button',nativeRole:'AXButton',focused:true,children:[]}]:[]}};
  };
  await bar.click('p0');
  assert.equal(h.env.editorText,draft);
  assert.equal(h.env.clipboard,canResume?first:sentinel);
  assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.deepEqual(h.calls.editorFocus??[],[]);
  assert.deepEqual(h.calls.copies,canResume?[first]:[]);
  assert.ok(h.calls.logs.some(log=>log.startsWith('CODEX_SHORTCUT_INSERT=')&&log.includes(code)&&log.includes('not_started')));
  assert.deepEqual(h.calls.toasts.map(toast=>toast.message),canResume?['已复制，可手动粘贴']:[]);
  if(canResume){
    const toastCount=h.calls.toasts.length;
    field.focused=true;
    await bar.click('p0');
    await bar.click('p1');
    assert.equal(h.env.editorText,draft+first+second);
    assert.equal(field.textInputState.selection.location,(draft+first+second).length);
    assert.deepEqual(h.calls.editorTypes,[second]);
    assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
    assert.deepEqual(h.calls.editorKeys??[],[]);
    assert.equal(h.calls.toasts.length,toastCount);
    assert.deepEqual(h.calls.copies,[first]);
  }
});
test('desktop App Mode preserves a newer clipboard after an unconfirmed paste',async()=>{
  const doc=library();
  doc.prompts[0].body='第一行\n第二行';
  const second={...prompt,id:'ps_second',name:'Second',label:'二',body:'  全文 🚀\n第二行  ',order:1};
  doc.prompts.push(second);
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.hooks.windowPlatform='darwin';
  h.installCodexEditor('draft ','inactive');
  await h.api.main(false);
  const bar=h.api.bar();
  h.hooks.editorPaste=()=>{throw error('NATIVE_TIMEOUT');};
  await bar.click('p0');
  assert.ok(h.calls.logs.some(log=>log.includes('NATIVE_TIMEOUT')&&log.includes('unknown')));
  assert.deepEqual(h.calls.toasts.map(t=>t.message),['已复制，可手动粘贴']);
  h.env.clipboard='user copied after the unknown input';
  h.env.clipboardRevision++;
  const toastCount=h.calls.toasts.length;
  await bar.click('p1');
  assert.equal(h.calls.toasts.length,toastCount+1);assert.match(h.calls.toasts.at(-1).caption,/选取本次全文/);
  await h.api.copy(second.id);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboard,'user copied after the unknown input');
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
  assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.ok(h.calls.logs.some(log=>log.includes('INPUT_BLOCKED')));
  assert.match(h.calls.toasts.at(-1)?.message,/未复制/);
  assert.equal(h.calls.toasts.some(t=>t.message.includes('填写结果未确认')),false);
  await h.api.closeRecovery();
});
test('desktop App Mode copies while direct input awaits readback, then resumes filling after reconciliation',async()=>{
  const doc=library(),second={...prompt,id:'ps_second',body:'第二个词条',order:1};
  doc.prompts.push(second);
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  await h.api.main(false);
  h.env.clipboard='user clipboard';
  const block=code=>({status:'blocked',code,actionState:'unknown',clipboardIndependent:true});
  h.hooks.insert=()=>block('READBACK_MISMATCH');
  await h.api.bar().click('p0');
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.equal(h.calls.toasts.at(-1)?.message,'已复制，可手动粘贴');
  h.hooks.insert=()=>block('INPUT_BLOCKED');
  await h.api.bar().click('p1');
  assert.deepEqual(h.calls.copies,[prompt.body,second.body]);
  assert.equal(h.env.clipboard,second.body);
  const toasts=h.calls.toasts.length;
  h.hooks.insert=()=>({status:'inserted',code:'VERIFIED_TEXT',verified:true,actionState:'acknowledged'});
  await h.api.bar().click('p0');
  assert.deepEqual(h.calls.inserts,[prompt.body,second.body,prompt.body]);
  assert.deepEqual(h.calls.copies,[prompt.body,second.body]);
  assert.equal(h.calls.toasts.length,toasts);
  await h.api.closeRecovery();
});
for(const scenario of ['copied','write failed','readback failed','newer clipboard'])
test('unconfirmed literal input reports the actual clipboard outcome: '+scenario,async t=>{
  const doc=library(),body='  原文 🚀  ',draft='原稿',original='之前复制的文字';
  doc.prompts[0].body=body;
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  t.after(()=>h.api.closeRecovery());
  h.hooks.windowPlatform='darwin';
  const field=h.installCodexEditor(draft,'inactive');
  h.env.clipboard=original;
  h.hooks.editorPaste=()=>{
    if(scenario==='newer clipboard'){
      h.env.clipboard='用户新复制的文字';h.env.clipboardRevision=1;
    }
  };
  if(scenario==='write failed')h.hooks.copy=()=>{throw error('CLIPBOARD_FAILED');};
  if(scenario==='readback failed')h.hooks.clipboardRead=()=>original;
  await h.api.main(false);
  await h.api.bar().click('p0');
  assert.equal(field.value,draft);
  assert.deepEqual(h.calls.editorTypes,[body]);
  assert.deepEqual(h.calls.editorMenus??[],[]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.equal(h.env.clipboard,scenario==='write failed'?original:
    scenario==='newer clipboard'?'用户新复制的文字':body);
  assert.deepEqual(h.calls.toasts.map(toast=>toast.message),scenario==='copied'?['已复制，可手动粘贴']:[]);
  if(scenario!=='copied')assert.ok(h.calls.logs.some(l=>/COPY_SKIPPED|CODEX_SHORTCUT_ERROR/.test(l)));
});
for(const newerClipboard of [false,true]){
  test('desktop App Mode copies a rejected literal tab only if the clipboard is unchanged, newer='+newerClipboard,async()=>{
    const doc=library();doc.prompts[0].body='  第一行 🚀\n\t第二行  ';
    const h=await harness(doc,null,undefined,undefined,{},{external:true,
      appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
    h.env.clipboard='original';
    h.hooks.insert=()=>{
      if(newerClipboard)h.env.clipboardRevision=1;
      return {status:'rejected',code:'OPENCODE_TAB_REQUIRES_PASTE',actionState:'not_started',phase:'preflight'};
    };
    await h.api.main(false);
    await h.api.bar().click('p0');
    assert.deepEqual(h.calls.inserts,[doc.prompts[0].body]);
    assert.deepEqual(h.calls.copies,newerClipboard?[]:[doc.prompts[0].body]);
    assert.equal(h.env.clipboard,newerClipboard?'original':doc.prompts[0].body);
    assert.equal(h.calls.toasts.some(t=>t.message==='已复制，可手动粘贴'),!newerClipboard);
    await h.api.closeRecovery();
  });
}
test('desktop App Mode direct input is independent of clipboard text readback',async()=>{
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.installCodexEditor('draft ','inactive');
  await h.api.main(false);
  h.hooks.clipboardRead=()=>assert.fail('direct input read back clipboard text');
  h.hooks.copy=()=>assert.fail('direct input wrote the clipboard');
  await h.api.bar().click('p0');
  assert.equal(h.env.editorText,'draft '+prompt.body);
  assert.deepEqual(h.calls.editorTypes,[prompt.body]);
  assert.deepEqual(h.calls.copies,[]);
  await h.api.closeRecovery();
});
test('desktop App Mode presents the next Codex window while its editor binding is pending', async () => {
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.installCodexEditor('prefix ','inactive');
  await h.api.main(false);
  const bar=h.api.bar();
  let bindingStarted,finishBinding;
  const started=new Promise(resolve=>bindingStarted=resolve);
  const pending=new Promise(resolve=>finishBinding=resolve);
  h.hooks.editorRead=async(_field,ref)=>{
    if(ref.id==='codex-composer-2'){bindingStarted();await pending;}
  };
  h.env.active={...codex(),id:'mac:101:502',handle:502,x:225};
  const sync=h.api.sync(false,null,true);
  await started;
  let visible,position;
  let click;
  try{
    await new Promise(setImmediate);
    ({visible,bounds:{x:position}}=bar.state);
    click=bar.click('p0');
    await new Promise(setImmediate);
    assert.deepEqual(h.calls.editorTypes??[],[]);
  }finally{
    finishBinding();await sync;
  }
  assert.equal(visible,true);
  assert.equal(position,541);
  await click;
  assert.deepEqual(h.calls.editorTypes,[prompt.body]);
  await h.api.closeRecovery();
});
for(const code of ['MISSING_FIELD','AMBIGUOUS_TARGET'])
for(const newerClipboard of [false,true])
test('Codex copies only with an unchanged clipboard after '+code+', newer='+newerClipboard,async()=>{
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.env.clipboard='original';
  let prepares=0;
  h.hooks.preparePinned=()=>{
    if(++prepares>1&&newerClipboard)h.env.clipboardRevision=1;
    throw error(code);
  };
  await h.api.main(false);
  await h.api.bar().click('p0');
  assert.ok(prepares>1);
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,newerClipboard?[]:[prompt.body]);
  assert.equal(h.env.clipboard,newerClipboard?'original':prompt.body);
  assert.equal(h.calls.toasts.some(t=>t.message==='已复制，可手动粘贴'),!newerClipboard);
  await h.api.closeRecovery();
});
test('desktop Codex pastes long or multiline text once and verifies the existing draft and clipboard',async t=>{
  const doc=library(),first='第一行 😀\n第二行 e\u0301',second='长词条 😀 '.repeat(800);
  doc.prompts[0].body=first;
  doc.prompts.push({...prompt,id:'ps_12345679',name:'长文',body:second,order:1});
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  t.after(()=>h.api.closeRecovery());
  h.hooks.windowPlatform='darwin';
  const field=h.installCodexEditor();
  field.value='\n';
  h.env.clipboard='clipboard sentinel';
  await h.api.main(false);
  const bar=h.api.bar();
  const toastCount=h.calls.toasts.length;
  await bar.click('p0');
  assert.equal(field.value,first);
  assert.deepEqual(field.textInputState.selection,{location:first.length,length:0});
  field.textInputState.selection={location:4,length:2}; // Replace only the emoji.
  await bar.click('p1');
  const expected=first.slice(0,4)+second+first.slice(6);
  assert.equal(field.value,expected);
  assert.deepEqual(field.textInputState.selection,{location:4+second.length,length:0});
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴'],['编辑','粘贴']]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboard,'clipboard sentinel');
  assert.equal(h.calls.toasts.length,toastCount);
});

async function codexRecoveryFixture(t,menuCommand=false){
  const doc=library(),first='第一行 😀\n\n第二行',second='后续';
  doc.prompts[0].body=first;
  doc.prompts.push({...prompt,id:'ps_next_prompt',body:second,order:1});
  let actions;
  const h=await harness(doc,null,undefined,undefined,{},{external:true,menuCommand,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',
      attach(_panel,handlers){actions=handlers;}}});
  t.after(()=>h.api.closeRecovery());
  h.hooks.windowPlatform='darwin';
  if(menuCommand){
    h.hooks.forbidGlobal=true;
    h.hooks.command=async(command,args)=>{
      assert.equal(command,'/usr/bin/lsappinfo');
      return {stdout:args[0]==='front'?'ASN:0x0-0x123:\n':
        '"pid"=101\n"CFBundleIdentifier"="com.openai.codex"\n"CFBundleExecutablePath"="/fixture/Codex"\n'};
    };
  }
  const field=h.installCodexEditor();field.value='\n';
  h.env.clipboard='sentinel';
  await h.api.main(false);
  return {h,field,first,second,bar:h.api.bar(),actions:()=>actions};
}
test('Codex recovery uses fresh bundle and exact window without global scans on fill or copy',async t=>{
  const {h,field,first,second,bar}=await codexRecoveryFixture(t,true);
  await bar.click('p1');
  assert.equal(field.value,second);
  h.env.now+=1000;
  h.hooks.applicationFocus=()=> 'missing';
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[first]);
  h.hooks.applicationFocus=()=>{
    h.env.active={...h.env.active,id:'mac:101:502',handle:502};return 'missing';
  };
  await bar.click('p1');
  assert.deepEqual(h.calls.copies,[first],'the copy still requires the same foreground window');
  assert.deepEqual(h.calls.editorTypes,[second]);
  assert.deepEqual(h.calls.appGets,[]);
});
test('Codex recovery reproduces five installed failures interleaved with successful gestures',async t=>{
  const {h,field,first,second,bar}=await codexRecoveryFixture(t,true);
  const draft='已有草稿 😀 ';
  field.value=h.env.editorText=draft;field.textInputState.selection.location=draft.length;
  const receipts=()=>h.calls.logs.filter(l=>l.startsWith('CODEX_SHORTCUT_INSERT=')).map(l=>JSON.parse(l.split('=')[1]));
  const choose=async index=>{
    const buttons=Array.from(bar.buttons.values()).filter(b=>b.label.endsWith(' · 填写草稿'));
    await buttons[index].callback();
  };
  const failClick=async(index,code,phase)=>{
    const before=field.value,caret=clone(field.textInputState.selection),count=h.calls.copies.length;
    const fail=()=>{
      delete h.hooks.scoped;delete h.hooks.editorRead;
      throw error(code,code==='STALE_TARGET'?{phase:'read',operation:'Accessibility.read',actionState:'not_started'}:{});
    };
    if(phase==='window')h.hooks.scoped=fail;
    else if(code==='TIMEOUT')h.hooks.editorRead=()=>{delete h.hooks.editorRead;h.hooks.scoped=fail;};
    else h.hooks.editorRead=fail;
    await choose(index);
    const r=receipts().at(-1);
    assert.equal(r.code,code);assert.equal(r.phase,phase);assert.equal(r.actionState,'not_started');
    if(code==='STALE_TARGET')assert.equal(r.nativePhase,'read');
    assert.equal(field.value,before);assert.deepEqual(field.textInputState.selection,caret);
    assert.equal(h.calls.copies.length,count+1);assert.equal(h.env.clipboard,index?second:first);
    assert.equal(h.calls.toasts.length,count+1);assert.equal(h.calls.toasts.at(-1).message,'已复制，可手动粘贴');
    await h.api.sync(false,null,true);
  };
  await failClick(0,'STALE_TARGET','preflight');
  await choose(0);assert.equal(field.value,draft+first);
  await failClick(0,'INVALID_TARGET','window');
  await failClick(0,'STALE_TARGET','preflight');
  await failClick(1,'TIMEOUT','window');
  await failClick(0,'TIMEOUT','preflight');
  await choose(1);await choose(0);
  assert.equal(field.value,draft+first+second+first);
  assert.equal(h.calls.editorMenus.length,2);assert.deepEqual(h.calls.editorTypes,[second]);
  assert.deepEqual(h.calls.copies,[first,first,first,second,first]);
  assert.deepEqual(h.calls.appGets,[]);assert.equal(h.calls.toasts.length,5);
});
for(const change of ['window','title','button','new owner','same text new owner','unreadable','layout','retry read'])
test('Codex recovery verifies click snapshot after a failed read: '+change,async t=>{
  const {h,field,first,bar}=await codexRecoveryFixture(t,true);
  h.hooks.editorRead=()=>{
    delete h.hooks.editorRead;
    if(change==='window')h.env.active={...codex(),id:'mac:101:503',handle:503};
    if(change==='title')h.env.active.title='new conversation';
    if(change==='button')h.api.invalidateFollowTarget();
    if(change.endsWith('new owner')){h.env.clipboardRevision=1;h.env.clipboard=change==='new owner'?'user':first;}
    if(change==='unreadable')h.hooks.clipboardRead=()=>first.slice(1);
    if(change==='layout')h.env.active.width-=5;
    if(change==='retry read')h.hooks.scoped=()=>{delete h.hooks.scoped;throw error('TIMEOUT');};
    throw error('STALE_TARGET',{operation:'Accessibility.read',actionState:'not_started',phase:'read'});
  };
  await bar.click('p0');
  const ok=['layout','retry read'].includes(change);
  assert.deepEqual(h.calls.copies,ok||change==='unreadable'?[first]:[]);
  assert.deepEqual(h.calls.toasts.map(t=>t.message),ok?['已复制，可手动粘贴']:[]);
  assert.equal(field.value,'\n');assert.deepEqual(h.calls.editorMenus??[],[]);
  assert.equal(h.env.clipboard,change==='new owner'?'user':ok||change==='unreadable'||change==='same text new owner'?first:'sentinel');
});
for(const paste of [true,false])test('Codex recovery already delivered text survives read timeout without duplicate input: paste='+paste,async t=>{
  const {h,field,first,second,bar}=await codexRecoveryFixture(t);
  const body=paste?first:second,id=paste?'p0':'p1',draft='原稿 '+body+' ';
  field.value=h.env.editorText=draft;field.textInputState.selection.location=draft.length;
  h.hooks.editorRead=()=>{
    if(field.value!==draft){delete h.hooks.editorRead;throw error('TIMEOUT');}
  };
  await bar.click(id);
  assert.equal(field.value,draft+body);assert.equal(h.env.clipboard,'sentinel');
  assert.ok(h.calls.logs.some(l=>l.includes('TEXT_OBSERVED')));
  assert.deepEqual(h.calls.toasts,[]);
  await bar.click(id);
  assert.equal(field.value,draft+body);assert.equal(h.env.clipboard,'sentinel');
  assert.deepEqual(h.calls.copies,[]);assert.deepEqual(h.calls.toasts,[]);
  assert.equal(h.calls.editorMenus?.length??0,Number(paste));assert.equal(h.calls.stageReleases??0,Number(paste));
  assert.deepEqual(h.calls.editorTypes??[],paste?[]:[second]);
});
test('Codex recovery refuses a false promise on a truncated stage or superseding copy',async t=>{
  const {h,first,bar}=await codexRecoveryFixture(t);
  h.hooks.editorPaste=()=>{h.hooks.clipboardRead=()=>first.slice(1);};
  await bar.click('p0');await bar.click('p0');
  assert.deepEqual(h.calls.toasts.map(t=>t.level),['info','info']);assert.deepEqual(h.calls.copies,[]);
  h.hooks.clipboardRead=()=>{h.env.clipboardRevision++;return first;};
  await bar.click('p0');assert.equal(h.calls.toasts.at(-1).level,'info');
  assert.equal(h.calls.editorMenus.length,1);
});
for(const focus of ['missing','other','error','window','lost after staging'])
test('Codex recovery checks application focus independently: '+focus,async t=>{
  const {h,field,first,second,bar}=await codexRecoveryFixture(t);
  h.hooks.applicationFocus=()=>{
    if(focus==='error')throw error('TIMEOUT');
    if(focus==='lost after staging')return h.calls.editorStages?'missing':'focused';
    return focus;
  };
  await bar.click('p0');
  const [command,args,options]=h.calls.focusChecks[0];
  assert.equal(command,'/usr/bin/osascript');assert.equal(options.emitOutput,false);
  assert.deepEqual(args.slice(4),['101','501','随心输入']);assert.ok(!args.join(' ').includes(first));
  assert.equal(field.value,'\n');assert.deepEqual(h.calls.editorMenus??[],[]);
  const staged=focus==='lost after staging',canCopy=focus!=='window';
  assert.deepEqual(h.calls.editorStages??[],staged?[first]:[]);
  assert.equal(h.calls.stageReleases??0,Number(staged));
  assert.equal(h.env.clipboard,canCopy?first:'sentinel');
  if(canCopy){
    await bar.click('p1');
    assert.deepEqual(h.calls.copies,[first,second]);assert.equal(h.env.clipboard,second);
    assert.ok(h.calls.toasts.every(t=>t.message==='已复制，可手动粘贴'));
  }
  assert.deepEqual(h.calls.editorTypes??[],[]);
  delete h.hooks.applicationFocus;
  await bar.click('p0');
  assert.equal(field.value,first);assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
});
for(const scenario of ['original','newer','same text newer','restore failed'])
test('Codex recovery settles a delayed exact paste once: '+scenario,async t=>{
  const {h,field,first,second,bar}=await codexRecoveryFixture(t);
  h.hooks.editorPaste=()=>{};
  await bar.click('p0');
  if(scenario.includes('newer')){
    h.env.clipboard=scenario==='newer'?'user copy':first;
    h.env.clipboardRevision++;
  }
  for(const id of ['p0','p1','p1','p0'])await bar.click(id);
  assert.equal(h.calls.toasts.length,5);
  assert.equal(h.calls.toasts.filter(t=>t.level==='success').length,scenario==='newer'?1:3);
  assert.ok(h.calls.toasts.every(t=>t.level==='success'?t.message==='已复制，可手动粘贴':t.caption.includes('选取本次全文')));
  assert.deepEqual(h.calls.editorStages,[first]);assert.deepEqual(h.calls.copies,[]);
  field.value=first.slice(1);
  await bar.click('p1'); // Partial content cannot settle.
  assert.equal(h.calls.stageReleases,undefined);
  field.value=first;h.env.editorText=first;
  field.textInputState.selection.location=first.length;
  h.hooks.restoreError=scenario==='restore failed';
  await bar.click('p1');
  assert.equal(h.calls.stageReleases,1);
  assert.equal(h.env.clipboard,scenario.includes('newer')?(scenario==='newer'?'user copy':first):second);
  assert.deepEqual(h.calls.copies,scenario.includes('newer')?[]:[second]);
  assert.ok(h.calls.logs.some(l=>l.includes('PASTE_SETTLED')&&l.includes(h.hooks.restoreError?'failed':'superseded')));
  assert.deepEqual(h.calls.editorTypes??[],[]);assert.equal(h.calls.editorMenus.length,1);
  delete h.hooks.editorPaste;delete h.hooks.restoreError;
  await h.api.sync(false,null,true);
  await bar.click('p1');
  assert.equal(field.value,first+second);assert.deepEqual(h.calls.editorTypes,[second]);
  await bar.click('p0');
  assert.equal(field.value,first+second+first);assert.equal(h.calls.stageReleases,2);
});
for(const delivery of ['delayed','missing','stale','unknown'])
test('Codex recovery same-process four clicks retrieve each full body: '+delivery,async t=>{
  const doc=library(),first='  总结 😀\n\n完整正文  ',second=' 润色 🔎 ';
  doc.prompts[0].body=first;
  doc.prompts.push({...prompt,id:'ps_next_prompt',body:second,order:1});
  let actions;
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',
      attach(_panel,handlers){actions=handlers;}}});
  t.after(()=>h.api.closeRecovery());
  const original={...codex(),model:'codex'},other={...original,id:'mac:101:502',handle:502};
  h.env.active=original;h.env.clipboard='sentinel';h.hooks.windowPlatform='darwin';
  h.installCodexEditor();const {editors,refs}=h.installEditors([original,other]);
  const a=editors.get(original.id).field,b=editors.get(other.id).field,initial=a.value;
  b.value=initial+first;b.textInputState.selection={location:b.value.length,length:0};
  h.hooks.editorPaste=()=>{if(delivery==='unknown')throw error('TIMEOUT',{actionState:'unknown'});};
  await h.api.main(false);await h.api.bar().click('p0');
  assert.equal(a.value,initial);assert.equal(h.env.clipboard,first);
  assert.ok(h.calls.logs.some(l=>l.includes(delivery==='unknown'?'TIMEOUT':'READBACK_MISMATCH')));
  h.hooks.retainedWindow=original.id;h.env.active=other;
  h.hooks.current=win=>{assert.equal(win.id,original.id);return {...original,isForeground:false};};
  if(delivery==='stale')h.hooks.editorRead=()=>{throw error('STALE_TARGET');};
  a.focused=false;
  await h.api.sync(false,null,true);
  const saved=clone(b),version=()=>h.env.clipboardRevision+h.calls.copies.length;
  for(const [i,id] of ['p1','p0','p1','p0'].entries()){
    if(i===3&&delivery==='delayed'){
      a.value=initial+first;a.textInputState.selection={location:1,length:0};
    }
    const prior=clone(a),n=h.calls.toasts.length;
    await h.api.bar().click(id);
    assert.deepEqual(a,prior);assert.deepEqual(b,saved);
    assert.equal(h.calls.toasts.length,n+1);
    assert.equal(h.env.clipboard,first);
    assert.equal(version(),1+Number(delivery==='delayed'&&i===3));
    assert.equal(h.calls.toasts.at(-1).message,id==='p0'?'已复制，可手动粘贴':'未复制，剪贴板正用于上次粘贴');
  }
  assert.equal(h.calls.stageReleases??0,Number(delivery==='delayed'));
  assert.equal([...refs.values()][0].released,delivery==='delayed'||delivery==='unknown');
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);assert.deepEqual(h.calls.multiPastes??[],[]);
  assert.deepEqual(h.calls.editorKeys??[],[]);assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.ok(h.calls.logs.every(l=>!l.includes(second)));
  if(delivery!=='delayed'){
    await h.api.bar().click('p1');await h.api.openManager();
    assert.equal(actions.pendingPromptText(),second);
    assert.equal(version(),1);assert.equal(h.env.clipboard,first);
  }
});
test('Codex recovery never settles from identical content in a different window',async t=>{
  const {h,field,first,bar}=await codexRecoveryFixture(t);
  h.hooks.editorPaste=()=>{};
  await bar.click('p0');
  const old=bar.buttons.get('p1');
  h.env.active={...h.env.active,id:'mac:101:502',handle:502};
  // The retained ref belongs to A, not to the similarly named active window B.
  h.hooks.current=()=>({...codex(),title:'different conversation'});
  field.value=first;field.textInputState.selection.location=first.length;
  await h.api.sync(false,null,true);
  const reads=h.calls.editorReads.length;
  // Same-profile windows may reuse the mounted button. Only an actually
  // revoked callback should be ignored; a fresh press must warn every time.
  if(old!==bar.buttons.get('p1'))await old.callback();
  await bar.click('p1');
  assert.equal(h.calls.editorReads.length,reads);
  assert.equal(h.calls.stageReleases,undefined);
  assert.equal(h.calls.editorMenus.length,1);assert.deepEqual(h.calls.copies,[]);
  assert.deepEqual(h.calls.toasts.map(t=>t.message),['已复制，可手动粘贴','未复制，剪贴板正用于上次粘贴']);
});
for(const change of ['none','newer','same text newer','click window changed','original title changed'])
test('Codex recovery cross-window settlement checks both windows and version: '+change,async t=>{
  const {h,field,first,second,bar}=await codexRecoveryFixture(t);
  h.hooks.editorPaste=()=>{};await bar.click('p0');
  h.env.active={...codex(),id:'mac:101:502',handle:502};await h.api.sync(false,null,true);
  field.value=first;field.focused=false;field.textInputState.selection={location:2,length:1};
  h.hooks.editorRead=()=>{
    delete h.hooks.editorRead;
    if(change.endsWith('newer')){h.env.clipboardRevision++;h.env.clipboard=change==='newer'?'user':first;}
    if(change==='click window changed')h.env.active=codex();
    if(change==='original title changed')h.hooks.current=()=>({...codex(),title:'new scene'});
  };
  await bar.click('p1');
  assert.equal(h.env.clipboard,change==='none'?second:change==='newer'?'user':first);
  assert.deepEqual(h.calls.copies,change==='none'?[second]:[]);
  assert.equal(h.calls.stageReleases??0,Number(!change.endsWith('changed')));
  assert.equal(field.value,first);assert.equal(h.calls.editorMenus.length,1);
  assert.deepEqual(h.calls.editorTypes??[],[]);
});
for(const newer of [false,true])
test('Codex recovery same-window late text with moved selection never invites a second paste: newer='+newer,async t=>{
  const {h,field,first,bar}=await codexRecoveryFixture(t);
  const prefix='原稿 😀 ',suffix=' 结尾';
  field.value=h.env.editorText=prefix+'选中'+suffix;
  field.textInputState.selection={location:prefix.length,length:2};
  h.hooks.editorPaste=()=>{};
  await bar.click('p0');
  assert.equal(h.env.clipboard,first);assert.equal(h.calls.toasts.length,1);
  if(newer){h.env.clipboard='新内容';h.env.clipboardRevision++;}
  field.value=h.env.editorText=prefix+first+suffix;
  field.textInputState.selection={location:0,length:2};
  const saved=clone(field);
  await bar.click('p0');
  assert.deepEqual(field,saved);assert.equal(h.calls.toasts.length,1);
  assert.equal(h.env.clipboard,newer?'新内容':first);
  assert.deepEqual(h.calls.copies,newer?[]:[first]);
  assert.equal(h.calls.stageReleases,1);assert.equal(h.calls.editorReleases,1);
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.ok(h.calls.logs.some(l=>l.includes('PASTE_SETTLED')&&l.includes('late-text')));
  assert.ok(h.calls.logs.every(l=>!l.includes('VERIFIED_TEXT')&&!l.includes(prefix)));
});
for(const change of ['value','selection','composition'])
test('Codex recovery refuses inconsistent second read of the original editor: '+change,async t=>{
  const {h,field,first,second,bar,actions}=await codexRecoveryFixture(t);
  h.hooks.editorPaste=()=>{};await bar.click('p0');
  field.value=first;field.textInputState.selection.location=first.length;
  let reads=0;
  h.hooks.editorRead=()=>{
    if(++reads!==2)return;
    if(change==='value')field.value+='!';
    if(change==='selection')field.textInputState.selection.location=first.length+1;
    if(change==='composition')field.textInputState.composition='active';
  };
  await bar.click('p1');
  assert.equal(reads,2);assert.equal(h.calls.stageReleases,undefined);
  assert.deepEqual(h.calls.copies,[]);assert.equal(h.env.clipboard,first);
  assert.equal(h.calls.toasts.at(-1).level,'info');
  await h.api.openManager();assert.equal(actions().pendingPromptText(),second);
  assert.equal(actions().canCheckCodexPaste(),true);
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);assert.deepEqual(h.calls.editorTypes??[],[]);
});
test('Codex recovery settings recheck reads the original editor without exiting Codex',async t=>{
  const {h,field,first,bar,actions}=await codexRecoveryFixture(t);
  h.hooks.editorPaste=()=>{};await bar.click('p0');await h.api.openManager();
  assert.match(await actions().checkCodexPaste(),/保护已保留/);
  field.focused=false;field.value=first;field.textInputState.selection.location=1;
  assert.match(await actions().checkCodexPaste(),/已解除暂停/);
  assert.equal(actions().canCheckCodexPaste(),false);assert.equal(h.calls.stageReleases,1);
  assert.equal(h.env.clipboard,first);assert.equal(h.calls.editorMenus.length,1);
});
test('Codex recovery full pending text is selectable in settings without replacing manager edits',()=>{
  const {nodes,document,receive}=managerPageFixture();
  receive({type:'controls',appMode:true,inputSeq:0,controls:{}});
  document.getElementById('appSettings').dataset={};
  const body='  <示例> 😀\n\n'+'长'.repeat(8000)+'\t ';
  const state={type:'automation',open:true,status:'插入已暂停',state:'insertion-blocked',detail:'请核对原稿'};
  document.getElementById('body').value='未保存';
  receive({...state,promptText:body});
  assert.equal(nodes.get('pendingPrompt').hidden,false);
  assert.equal(nodes.get('pendingPromptText').textContent,body);
  receive({...state,open:false});assert.equal(nodes.get('pendingPrompt').hidden,true);
  assert.equal(nodes.get('pendingPromptText').textContent,'');assert.equal(nodes.get('body').value,'未保存');
});
test('Codex recovery keeps an unknown menu protected until the original process exits',async t=>{
  const {h,field,first,bar,actions}=await codexRecoveryFixture(t);
  h.hooks.editorPaste=()=>{throw error('TIMEOUT',{actionState:'unknown'});};
  await bar.click('p0');
  field.value=first;field.textInputState.selection.location=first.length;
  await bar.click('p1');assert.equal(h.calls.stageReleases,undefined);
  await h.api.openManager();
  assert.equal(actions().canCheckCodexPaste(),true);
  assert.match(await actions().checkCodexPaste(),/保护已保留/);
  h.hooks.running=()=>{throw error('BACKEND_FAILED');};
  assert.match(await actions().checkCodexPaste(),/未能确认/);
  assert.equal(h.calls.stageReleases,undefined);
  h.hooks.running=target=>{assert.deepEqual(target,{pid:101});return false;};
  assert.match(await actions().checkCodexPaste(),/已解除暂停/);
  assert.equal(actions().canCheckCodexPaste(),false);
  await actions().checkCodexPaste();assert.equal(h.calls.stageReleases,1);
  assert.equal(h.env.clipboard,first);assert.equal(h.calls.editorMenus.length,1);
  assert.deepEqual(h.calls.editorTypes??[],[]);
});
test('desktop Codex leaves an unconfirmed paste in flight and dispatches no further input',async t=>{
  const doc=library(),body='第一行\n第二行';
  doc.prompts[0].body=body;
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  t.after(()=>h.api.closeRecovery());
  h.hooks.windowPlatform='darwin';
  h.installCodexEditor('已存在的草稿');
  h.env.clipboard='clipboard sentinel';
  h.hooks.editorPaste=()=>{};
  await h.api.main(false);
  await h.api.bar().click('p0');
  await h.api.bar().click('p0');
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.editorText,'已存在的草稿');
  assert.equal(h.env.clipboard,body);
  assert.ok(h.calls.logs.some(log=>log.includes('READBACK_MISMATCH')&&log.includes('unknown')));
  assert.equal(h.calls.toasts.some(t=>t.message==='已填写草稿'),false);
  assert.deepEqual(h.calls.toasts.map(t=>t.message),Array(2).fill('已复制，可手动粘贴'));
  assert.equal(h.calls.toasts.some(t=>t.message.includes('填写结果未确认')),false);
});

for(const scenario of ['menu unavailable','clipboard changed','not_started','unknown'])
test('desktop Codex settles a native menu failure: '+scenario,async t=>{
  const doc=library(),body='第一行\n第二行',draft='原稿',original='先前复制的内容';
  doc.prompts[0].body=body;
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  t.after(()=>h.api.closeRecovery());
  h.hooks.windowPlatform='darwin';
  h.installCodexEditor(draft);
  h.env.clipboard=original;
  if(scenario==='menu unavailable')h.hooks.editorMenu=()=>({items:[]});
  if(scenario==='clipboard changed')h.hooks.editorMenu=()=>{
    h.env.clipboard='并发复制';h.env.clipboardRevision=(h.env.clipboardRevision??0)+1;
  };
  if(scenario==='not_started'||scenario==='unknown')h.hooks.editorPaste=()=>{
    throw Object.assign(new Error('Native menu failed'),{code:'TIMEOUT',actionState:scenario,
      failedLevel:1,expansionOccurred:true});
  };
  await h.api.main(false);
  const bar=h.api.bar();
  await bar.click('p0');
  const invoked=scenario==='not_started'||scenario==='unknown';
  assert.deepEqual(h.calls.editorMenus??[],invoked?[['编辑','粘贴']]:[]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.equal(h.env.editorText,draft);
  const copied=scenario==='menu unavailable'||scenario==='not_started';
  assert.deepEqual(h.calls.copies,copied?[body]:[]);
  assert.equal(h.env.clipboard,copied||scenario==='unknown'?body:scenario==='clipboard changed'?'并发复制':original);
  assert.equal(h.calls.toasts.some(toast=>toast.message==='已填写草稿'),false);
  assert.equal(h.calls.toasts.some(toast=>toast.message==='已复制，可手动粘贴'),copied||scenario==='unknown');
  if(invoked)assert.ok(h.calls.logs.some(log=>log.includes('paste-menu-error')&&log.includes(scenario)));
  if(scenario==='unknown'){
    delete h.hooks.editorPaste;
    await bar.click('p0');
    assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
    assert.equal(h.env.editorText,draft);
    assert.equal(h.env.clipboard,body);
  }
});

test('desktop App Mode recovers from a transient Codex window miss on a new click in the same window',async()=>{
  const doc=library();
  doc.prompts.push({...prompt,id:'ps_12345679',name:'第二条',body:' 后续\n第二行',order:1});
  const first=doc.prompts[0].body,second=doc.prompts[1].body;
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  const field=h.installCodexEditor('草稿 😀','inactive');
  h.env.clipboard='synthetic sentinel';
  h.hooks.windowPlatform='darwin';
  let missNextWindowRead=false;
  h.hooks.scoped=()=>{
    if(missNextWindowRead){missNextWindowRead=false;return null;}
    return clone(h.env.active);
  };
  await h.api.main(false);
  const bar=h.api.bar();
  await bar.click('p0');
  const firstDraft='草稿 😀'+first;
  assert.equal(field.value,firstDraft);

  h.hooks.editorRead=()=>{missNextWindowRead=true;delete h.hooks.editorRead;};
  await bar.click('p1');
  assert.ok(h.calls.logs.some(log=>log.startsWith('CODEX_SHORTCUT_INSERT=')&&
    log.includes('TARGET_CHANGED')&&log.includes('not_started')));
  assert.equal(field.value,firstDraft);
  assert.deepEqual(h.calls.editorTypes,[first]);

  await bar.click('p1');
  const finalDraft=firstDraft+second;
  assert.equal(field.value,finalDraft);
  assert.deepEqual(field.textInputState.selection,{location:finalDraft.length,length:0});
  assert.equal(field.focused,true);
  assert.equal(h.calls.editorFinds.length,1);
  assert.deepEqual(h.calls.editorTypes,[first]);
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboard,'synthetic sentinel');
  await h.api.closeRecovery();
});
async function desktopCodexAndOpenCode(doc,automationHost){
  const h=await harness(doc,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}},automationHost);
  const cx={...codex(),model:'codex',exePath:'/Applications/ChatGPT.app/Contents/MacOS/ChatGPT'};
  const oc={...codex(),id:'mac:102:502',pid:102,handle:502,x:225,model:'opencode',
    exePath:'/Applications/OpenCode.app/Contents/MacOS/OpenCode'};
  h.env.active=cx;
  h.env.clipboard='synthetic sentinel';
  h.hooks.windowPlatform='darwin';
  h.hooks.appGet=({bundleId})=>{
    const win={'com.openai.codex':cx,'ai.opencode.desktop':oc}[bundleId];
    return win?{identity:{kind:'bundleId',value:bundleId},pids:[win.pid],instances:[{pid:win.pid}]}:null;
  };
  let missNextWindowRead=false;
  h.hooks.scoped=({pid})=>{
    if(missNextWindowRead){missNextWindowRead=false;return null;}
    return pid===h.env.active.pid?clone(h.env.active):null;
  };
  return {h,cx,oc,missNextRead:()=>{missNextWindowRead=true;}};
}

async function desktopOpenCode(body,draft,{second,noMenuAPI,noKeyUp}={}){
  const doc=library();doc.prompts[0].body=body;
  if(second)doc.prompts.push({...prompt,id:'ps_12345679',body:second,order:1});
  const {h,oc}=await desktopCodexAndOpenCode(doc,{});
  h.env.active=oc;
  Object.assign(h.hooks,{noMenuAPI,noKeyUp});
  const field=h.installCodexEditor(draft);
  field.name='提示词';
  if(!draft){field.value='\u200b';field.textInputState.selection={location:1,length:0};}
  await h.api.main(false);
  return {h,field,bar:h.api.bar()};
}

for(const [draft,location,length] of [['',0,0],['前😀尾',3,0],['前😀尾',1,2]])
test('desktop OpenCode inserts a whole multiline entry with one dispatch '+JSON.stringify({draft,location,length}),async t=>{
  const body='第一行 😀\n\n三\n\n五\n\n七\n\n九\n十\n最后一行';
  const {h,field,bar}=await desktopOpenCode(body,draft);
  t.after(()=>h.api.closeRecovery());
  if(draft)field.textInputState.selection={location,length};
  const expected=draft.slice(0,location)+body+draft.slice(location+length);
  await bar.click('p0');
  assert.equal(field.value,expected);
  assert.deepEqual(field.textInputState.selection,{location:location+body.length,length:0});
  assert.equal(field.focused,true);
  assert.deepEqual(h.calls.editorStages,[body]);
  assert.deepEqual(h.calls.editorKeyUps,['Shift']);
  assert.equal(h.calls.logs.filter(s=>s.startsWith('PROMPT_SHORTCUT_INPUT_TIMING=')&&s.includes('-dispatched"')).length,1);
  assert.ok(h.calls.logs.some(s=>s.includes('VERIFIED_TEXT')));
  assert.equal(h.calls.editorMenuReads??0,0);
  assert.deepEqual(h.calls.editorMenus??[],[]);
  assert.deepEqual(h.calls.editorKeys,[['Shift','Insert']]);
  assert.deepEqual(h.calls.editorTypes??[],[]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboard,'synthetic sentinel');
});

test('desktop OpenCode chooses by content after reordering and never opens Edit',async t=>{
  const single='短句',multi='第一段\n\n末段 😀';
  const {h,field,bar}=await desktopOpenCode(single,'',{second:multi,noMenuAPI:true});
  t.after(()=>h.api.closeRecovery());
  for(const id of ['p1','p0','p1','p0'])await bar.click(id);
  const expected=(multi+single).repeat(2);
  assert.equal(field.value,expected);
  assert.deepEqual(field.textInputState.selection,{location:expected.length,length:0});
  assert.equal(h.calls.editorMenuReads??0,0);
  assert.deepEqual(h.calls.editorMenus??[],[]);
  assert.deepEqual(h.calls.editorKeys,[['Shift','Insert'],['Shift','Insert']]);
  assert.deepEqual(h.calls.editorKeyUps,['Shift','Shift']);
  assert.deepEqual(h.calls.editorTypes,[single,single]);
  assert.equal(h.env.clipboard,'synthetic sentinel');
  assert.equal(h.env.clipboardRevision,4);
});

test('desktop OpenCode only copies if Shift cannot be released',async t=>{
  const body='第一段\n末段';
  const {h,field,bar}=await desktopOpenCode(body,'原稿',{noKeyUp:true});
  t.after(()=>h.api.closeRecovery());
  await bar.click('p0');
  assert.equal(field.value,'原稿');
  assert.equal(h.env.clipboard,body);
  assert.equal(h.env.clipboardRevision,undefined,'must not stage before checking key-up support');
  assert.deepEqual(h.calls.copies,[body]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.equal(h.calls.editorMenuReads??0,0);
});

test('desktop OpenCode checks the foreground after the last asynchronous caret read before plain text paste',async t=>{
  const body='第一段\n末段';
  const {h,field,bar}=await desktopOpenCode(body,'原稿');
  t.after(()=>h.api.closeRecovery());
  let stagedReads=0;
  h.hooks.editorRead=()=>{
    if(h.env.clipboard===body&&++stagedReads===2)h.env.active={...h.env.active,isForeground:false};
  };
  await bar.click('p0');
  assert.equal(stagedReads,2);
  assert.equal(field.value,'原稿');
  assert.equal(h.env.clipboard,'synthetic sentinel');
  assert.deepEqual(h.calls.editorKeyUps??[],[]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.deepEqual(h.calls.editorMenus??[],[]);
  assert.deepEqual(h.calls.copies,[]);
});

for(const problem of ['partial','caret','empty','unacknowledged','keyError','upError'])
test('desktop OpenCode keeps the stage and blocks another write on '+problem,async t=>{
  const body='正文\n\n第二段';
  const {h,field,bar}=await desktopOpenCode(body,'前');
  t.after(()=>h.api.closeRecovery());
  h.hooks.keyError=problem==='keyError';
  h.hooks.upError=problem==='upError';
  h.hooks.editorPaste=()=>{
    if(problem==='unacknowledged')throw error('TIMEOUT',{actionState:'unknown'});
    if(problem==='empty')return;
    field.value='前'+(problem==='partial'?body.slice(0,2):body);
    field.textInputState.selection={location:field.value.length-(problem==='caret'?1:0),length:0};
  };
  await bar.click('p0');
  assert.ok(h.calls.logs.some(s=>s.includes('"status":"blocked"')&&s.includes('"actionState":"unknown"')));
  assert.equal(h.env.clipboard,body);
  assert.equal(await h.api.allowAppQuit(),false);
  assert.equal(h.calls.toasts.some(t=>t.message==='已复制，可手动粘贴'),false);
  h.env.clipboard='new copy';h.env.clipboardRevision++;
  await bar.click('p0');await h.api.copy(prompt.id);
  assert.equal(h.env.clipboard,'new copy');
  assert.deepEqual(h.calls.editorKeys,[['Shift','Insert']]);
  assert.deepEqual(h.calls.editorKeyUps,['Shift']);
  assert.deepEqual(h.calls.editorMenus??[],[]);
  assert.deepEqual(h.calls.copies,[]);assert.deepEqual(h.calls.editorTypes??[],[]);
});

for(const change of ['before','staged','focus','selection','composition','draft','after','same-text'])
test('desktop OpenCode respects clipboard and editor changes at '+change,async t=>{
  const body='一行\n二行';
  const {h,field,bar}=await desktopOpenCode(body,'稿');
  t.after(()=>h.api.closeRecovery());
  const consumed=change==='after'||change==='same-text';
  const newer=change==='same-text'?body:'new copy';
  const update=()=>{h.env.clipboard=newer;h.env.clipboardRevision=(h.env.clipboardRevision??0)+1;};
  let revision;
  h.hooks.editorRead=()=>{
    if(change==='before')update();
    else if(h.env.clipboard!==body)return;
    else if(consumed&&field.value==='稿')return;
    else if(change==='focus')field.focused=false;
    else if(change==='selection')field.textInputState.selection={location:0,length:1};
    else if(change==='composition')field.textInputState.composition='active';
    else if(change==='draft')field.value='其他草稿';
    else update();
    revision=h.env.clipboardRevision;delete h.hooks.editorRead;
  };
  await bar.click('p0');
  assert.deepEqual(h.calls.editorMenus??[],[]);
  assert.deepEqual(h.calls.editorKeys??[],consumed?[['Shift','Insert']]:[]);
  assert.equal(field.value,consumed?'稿'+body:change==='draft'?'其他草稿':'稿');
  if(['focus','selection','composition','draft'].includes(change))assert.equal(h.env.clipboard,'synthetic sentinel');
  else{assert.equal(h.env.clipboard,newer);assert.equal(h.env.clipboardRevision,revision);}
  assert.deepEqual(h.calls.copies,[]);assert.deepEqual(h.calls.editorTypes??[],[]);
});

test('desktop OpenCode aborts if a safe clipboard snapshot cannot be acquired',async t=>{
  const {h,field,bar}=await desktopOpenCode('一行\n二行','稿');
  t.after(()=>h.api.closeRecovery());
  h.hooks.noSnapshot=true;
  await bar.click('p0');
  assert.equal(field.value,'稿');assert.equal(h.env.clipboard,'synthetic sentinel');
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.deepEqual(h.calls.editorMenus??[],[]);assert.deepEqual(h.calls.copies,[]);
  assert.deepEqual(h.calls.editorTypes??[],[]);
});

test('desktop OpenCode retires an invalid presentation before a new gesture in the same window',async t=>{
  const {h,field,bar}=await desktopOpenCode('单行','原稿');
  t.after(()=>h.api.closeRecovery());
  const original=bar.buttons.get('p0');
  h.hooks.editorRead=(_,ref)=>{
    if(ref.id==='codex-composer-1')throw Object.assign(error('STALE_TARGET'),{
      operation:'Accessibility.read',phase:'read',actionState:'not_started',
    });
  };
  await original.callback();
  await h.api.sync(false,null,true);
  assert.equal(field.value,'原稿');
  const renewed=Array.from(bar.buttons.values()).find(button=>button.label.endsWith(' · 填写草稿'));
  assert.ok(renewed);assert.notEqual(renewed,original);
  await original.callback();assert.equal(field.value,'原稿');
  await renewed.callback();assert.equal(field.value,'原稿单行');
  assert.deepEqual(h.calls.editorTypes,['单行']);assert.deepEqual(h.calls.copies,[]);
});

test('desktop pending Codex paste permits only fresh direct OpenCode input and protects the clipboard',async t=>{
  const doc=library(),first=doc.prompts[0].body,body='第一行\n第二行';
  doc.prompts.push({...prompt,id:'ps_12345679',body,order:1},
    {...prompt,id:'ps_12345680',body:'需复制\t正文',order:2});
  const {h,cx,oc}=await desktopCodexAndOpenCode(doc);
  t.after(()=>h.api.closeRecovery());
  // Use the native menu fixture but deliberately withhold the paste readback.
  h.installCodexEditor();
  h.hooks.editorPaste=()=>{};
  const {editors}=h.installEditors([cx,oc]);
  const cxBase=editors.get(cx.id).body,ocDraft=editors.get(oc.id),ocBase=ocDraft.body;
  await h.api.main(false);
  const bar=h.api.bar();
  await bar.click('p1');
  assert.ok(h.calls.logs.some(s=>s.includes('READBACK_MISMATCH')));
  assert.equal(h.env.clipboard,body);
  h.env.active=oc;
  await bar.click('p0'); // Old presentation cannot type in the new app.
  assert.equal(ocDraft.body,ocBase);
  await h.api.sync(false,null,true);
  await bar.click('p0');
  assert.equal(ocDraft.body,ocBase+first);
  assert.equal(h.env.clipboard,body);
  h.env.clipboard='newer copy';h.env.clipboardRevision++;
  await bar.click('p2'); // Tab normally triggers a clipboard fallback.
  await bar.click('p0');
  assert.equal(ocDraft.body,ocBase+first+first);
  h.hooks.allowSoftBreak=true;
  await bar.click('p1');
  assert.equal(ocDraft.body,ocBase+first+first+body);
  assert.deepEqual(ocDraft.field.textInputState.selection,{location:ocDraft.body.length,length:0});
  h.env.active=cx;
  await h.api.sync(false,null,true);
  await bar.click('p1');
  await bar.click('p0');
  await h.api.copy(prompt.id);
  assert.equal(editors.get(cx.id).body,cxBase);
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
  assert.deepEqual(h.calls.multiPastes,[oc.id,oc.id,oc.id,oc.id,oc.id]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboard,'newer copy');
});

test('desktop unknown menu dispatch does not authorize input after switching processes',async t=>{
  const doc=library();
  const body='第一行\n第二行';
  doc.prompts.push({...prompt,id:'ps_12345679',body,order:1});
  const {h,cx,oc}=await desktopCodexAndOpenCode(doc);
  t.after(()=>h.api.closeRecovery());
  h.installCodexEditor();
  h.hooks.editorPaste=()=>{throw error('TIMEOUT',{actionState:'unknown'});};
  h.installEditors([cx,oc]);
  await h.api.main(false);
  await h.api.bar().click('p1');
  h.env.active=oc;
  await h.api.sync(false,null,true);
  await h.api.bar().click('p0');
  assert.deepEqual(h.calls.editorMenus,[['编辑','粘贴']]);
  assert.deepEqual(h.calls.multiPastes??[],[]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboard,body);
  assert.ok(h.calls.logs.some(s=>s.includes(prompt.id)&&s.includes('INPUT_BLOCKED')));
});

test('desktop App Mode retires the retained Codex editor when switching to OpenCode and back',async()=>{
  const doc=library();
  const first=doc.prompts[0].body,second=' 下一步 😀';
  doc.prompts.push({...prompt,id:'ps_12345679',name:'第二条',body:second,order:1});
  const {h,cx,oc,missNextRead}=await desktopCodexAndOpenCode(doc);
  const {editors,refs}=h.installEditors([cx,oc]);
  const cxEditor=editors.get(cx.id),ocEditor=editors.get(oc.id);
  const cxBase=cxEditor.body,ocBase=ocEditor.body;

  await h.api.main(false);
  const bar=h.api.bar();
  await bar.click('p0');
  h.hooks.editorRead=()=>{missNextRead();delete h.hooks.editorRead;};
  await bar.click('p1');
  assert.equal(cxEditor.body,cxBase+first);
  assert.equal(ocEditor.body,ocBase);
  assert.deepEqual(h.calls.multiPastes,[cx.id]);
  const failed=h.calls.logs.filter(log=>log.startsWith('CODEX_SHORTCUT_INSERT=')).at(-1);
  assert.match(failed,/"code":"TARGET_CHANGED".*"actionState":"not_started"/);
  const retained=Array.from(refs.values()).find(ref=>ref.id===cx.id);
  assert.equal(retained?.released,false);

  h.env.active=oc;
  await bar.click('p1');
  assert.deepEqual(h.calls.multiPastes,[cx.id]);
  await h.api.sync(false,null,true);
  assert.equal(retained.released,true);
  await bar.click('p0');
  assert.equal(cxEditor.body,cxBase+first);
  assert.equal(ocEditor.body,ocBase+first);

  h.env.active=cx;
  await h.api.sync(false,null,true);
  await bar.click('p1');
  assert.equal(cxEditor.body,cxBase+first+second);
  assert.equal(ocEditor.body,ocBase+first);
  for(const {body,field} of [cxEditor,ocEditor]){
    assert.equal(field.focused,true);
    assert.deepEqual(field.textInputState.selection,{location:body.length,length:0});
  }
  assert.deepEqual(h.calls.multiPastes,[cx.id,oc.id,cx.id]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboard,'synthetic sentinel');
  await h.api.closeRecovery();
});
test('desktop App Mode does not rediscover a recycled process after its presentation ref goes stale',async()=>{
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  const field=h.installCodexEditor('draft ','inactive');
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>clone(h.env.active);
  let replaced=false;
  h.hooks.editorRead=(_field,ref)=>{
    if(replaced&&ref.id==='codex-composer-1')throw Object.assign(new Error('recycled process'),{code:'STALE_TARGET'});
  };
  await h.api.main(false);
  const bar=h.api.bar();
  await bar.click('p0');
  assert.equal(field.value,'draft '+prompt.body);
  // Native notification has not arrived. PID, window ID, exe and bounds all match.
  replaced=true;
  const before=field.value;
  await bar.click('p0');
  await bar.click('p0');
  assert.equal(field.value,before);
  assert.equal(h.calls.editorFinds.length,1);
  assert.deepEqual(h.calls.editorTypes,[prompt.body]);
  assert.deepEqual(h.calls.copies,[]);
  assert.ok(h.calls.logs.some(log=>log.includes('STALE_TARGET')&&log.includes('not_started')));
  await h.api.closeRecovery();
});
test('desktop Codex renews the toolbar after a stale native editor read',async t=>{
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}},{});
  t.after(()=>h.api.closeRecovery());
  const field=h.installCodexEditor('draft ','inactive');
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>clone(h.env.active);
  h.env.clipboard='sentinel';
  await h.api.main(false);
  const bar=h.api.bar();
  const original=bar.buttons.get('p0');
  await original.callback();
  const before=field.value;
  h.hooks.editorRead=(_field,ref)=>{
    if(ref.id==='codex-composer-1')throw Object.assign(error('STALE_TARGET'),{
      operation:'Accessibility.read',phase:'geometry',actionState:'not_started',
    });
  };
  await original.callback();
  await h.api.sync(false,null,true);
  assert.equal(field.value,before);
  assert.deepEqual(h.calls.toasts.map(t=>t.message),['已复制，可手动粘贴']);
  const renewed=Array.from(bar.buttons.values()).find(button=>button.label.endsWith(' · 填写草稿'));
  assert.ok(renewed);
  assert.notEqual(renewed,original);
  await original.callback();
  assert.equal(field.value,before,'a callback from the revoked presentation cannot write');
  assert.equal(h.calls.toasts.length,1);
  await renewed.callback();
  assert.equal(field.value,before+prompt.body);
  assert.equal(field.focused,true);
  assert.deepEqual(field.textInputState.selection,{location:field.value.length,length:0});
  assert.deepEqual(h.calls.editorTypes,[prompt.body,prompt.body]);
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.equal(h.env.clipboard,prompt.body);
});
test('desktop App Mode starts detached, copies, then follows eligible windows with the same toolbar', async () => {
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.env.active={id:'other',pid:999,handle:888};
  await h.api.run(false);
  await h.api.mainWindowReady;
  const bar=h.api.bar();
  assert.equal(bar.state.visible,true);
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.deepEqual(h.calls.editorTypes??[],[]);
  h.env.active=codex();
  await h.api.sync(false,null,true);
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x,416);
  await h.api.closeRecovery();
});
test('linked Windows startup uses roaming app data without HOME and copies one enabled button',async t=>{
  const h=await harness(library(),null,undefined,undefined,{},{external:true,linkedWindows:true});
  t.after(()=>h.api.closeRecovery());
  const bar=h.api.bar();
  assert.equal(bar.spec.id,'promptToolbar');
  assert.equal(bar.state.visible,true);
  assert.equal(h.api.state().following,false);
  assert.equal(h.calls.storageOptions.userDataDir,'/virtual/roaming/OpenDesk/codex-prompt-shortcuts');
  assert.equal(h.calls.probed,true);
  await h.appAction({id:'opendesk.open',source:'second-instance'});
  assert.equal(h.api.bar(),bar);
  await bar.click('p0');
  assert.equal(h.calls.storageOptions.initial().prompts.length,3);
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.deepEqual(h.calls.inserts,[]);
});
async function windowsToolbar(t,initial=library()){
  const h=await harness(initial,null,undefined,undefined,{},{external:true,linkedWindows:true});
  t.after(()=>h.api.closeRecovery());
  h.hooks.forbidGlobal=true;
  h.reopen=()=>h.appAction({id:'opendesk.open',source:'second-instance'});
  return h;
}

test('linked Windows reopens on the first launch after copying advances the native busy revision',async t=>{
  const h=await windowsToolbar(t),bar=h.api.bar();
  const read=bar.getButtonState;
  await bar.click('p0');
  // The real floatingWindow increments revision on both sides of a callback.
  bar.getButtonState=async id=>id==='p0'?{...await read(id),revision:3,busy:false}:read(id);
  await bar.click('toolbar-hide');
  assert.equal(bar.state.visible,false);
  await h.reopen();
  assert.equal(bar.state.visible,true);
  await bar.click('p0');
  assert.equal(h.calls.copies.length,2);
});
test('linked Windows refuses a different label despite a newer callback revision',async t=>{
  const h=await windowsToolbar(t),bar=h.api.bar();
  const read=bar.getButtonState;
  await bar.click('toolbar-hide');
  bar.getButtonState=async id=>({...await read(id),revision:3,busy:false,label:'changed'});
  await h.reopen();
  assert.equal(bar.state.visible,false);
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[]);
});
test('linked Windows hides without quitting and revalidates a toolbar already shown by App Shell',async t=>{
  const initial=library();
  initial.prompts[0].body='合成 😀\n第二行\n';
  const h=await windowsToolbar(t,initial),bar=h.api.bar();
  assert.deepEqual(bar.items.map(item=>item.id),['settings','toolbar-hide','p0']);
  assert.match(bar.buttons.get('toolbar-hide').label,/托盘/);
  assert.equal(bar.spec.options.tooltipPosition,undefined);
  assert.match(bar.buttons.get('p0').label,/复制全文/);
  assert.doesNotMatch(bar.buttons.get('p0').label,/合成/);
  await bar.click('toolbar-hide');
  await h.api.sync();
  assert.equal(bar.state.visible,false);
  await bar.click('p0');await bar.click('settings');
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.panel(),undefined);
  await bar.show(); // Native requestOpenMainWindow can complete before onAction.
  await h.reopen();await h.reopen();
  assert.equal(h.api.bar(),bar);
  assert.equal(h.panels.length,1);
  await bar.click('p0');
  assert.equal(h.env.clipboard,initial.prompts[0].body);
  assert.equal(h.calls.toasts.at(-1).position.target,'promptToolbar');
  assert.match(h.calls.toasts.at(-1).caption,/Ctrl\+V/);
  h.hooks.clipboardRead=()=>'';
  await bar.click('p0');
  assert.equal(h.calls.notices.at(-1).options.level,'error');
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.discovers,[]);
  await bar.click('toolbar-hide');
  await h.reopen();
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.quits,undefined);
  await h.appAction({id:'app.quit-requested',source:'window-close'});
  assert.equal(h.calls.quits,1);
});

test('linked Windows manager replaces the topmost toolbar, preserves edits and restores click ownership',async t=>{
  const h=await windowsToolbar(t),bar=h.api.bar();
  await bar.click('settings');
  assert.equal(bar.state.visible,false);
  const manager=h.panel();
  assert.equal(manager.state.visible,true);
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.projection)await panel.emitMessage({...message.projection,type:'projectionAck'});
  };
  await manager.emitMessage({type:'ready',protocol:1});
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[]);
  await manager.emitMessage({type:'action',id:'close'});
  assert.equal(manager.state.visible,false);
  assert.equal(bar.state.visible,true);
  await bar.click('p0');
  await bar.click('settings');
  await manager.emitMessage({type:'input',id:'body',value:'保留合成草稿',seq:1});
  await bar.show();await h.reopen();
  assert.equal(manager.state.visible,false);
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[prompt.body,prompt.body]);
  await bar.click('settings');
  assert.equal(h.panel(),manager);
  assert.equal(h.api.state().draft.body,'保留合成草稿');
  await manager.close();
  assert.equal(bar.state.visible,true);
  await bar.click('settings');
  assert.equal(h.api.state().draft.body,'保留合成草稿');
  assert.equal(h.api.state().editDirty,true);
});

test('linked Windows restores the clickable bar if the trusted manager cannot open',async t=>{
  const h=await windowsToolbar(t),bar=h.api.bar();
  h.hooks.createTrustedWindow=()=>{throw error('UI_BUSY');};
  await bar.click('settings');
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.toasts.at(-1).level,'error');
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[prompt.body]);
});

test('linked Windows sizes the manager in logical units and leaves room for the taskbar',async t=>{
  const h=await windowsToolbar(t);
  h.hooks.displays=()=>[{x:0,y:0,width:2240,height:1400,pixelWidth:3360,pixelHeight:2100,scale:1.5}];
  await h.api.bar().click('settings');
  assert.deepEqual(clone(h.panel().spec.position.size),{width:820,height:660});
  await h.panel().close();
  h.hooks.displays=()=>[{x:0,y:0,width:800,height:600}];
  await h.api.bar().click('settings');
  assert.ok(h.panel().spec.position.size.width<800);
  assert.ok(h.panel().spec.position.size.height<=540);
});

test('linked Windows saved changes stay behind the manager and only enabled rows copy on return',async t=>{
  const initial=library(),first=initial.prompts[0];
  initial.prompts.push({...first,id:'ps_second_001',name:'第二条',body:'合成原文',order:1});
  const h=await windowsToolbar(t,initial),old=h.api.bar();
  const page=await openAppModeManagerPage(h);
  const click=async id=>{
    await page.flush();
    page.nodes.get(id).fire('click',{detail:0});
    await page.flush();
  };
  const toggle=page.nodes.get('enabled');
  toggle.checked=false;toggle.fire('change');
  await click('save');
  assert.equal(h.disk().prompts[0].enabled,false);
  assert.equal(h.api.bar().state.visible,false);
  await click('row1');
  const body=page.nodes.get('body');
  body.value='验证更新\n第二行 😀\n';body.fire('input');
  await click('save');
  assert.equal(h.disk().prompts[1].body,body.value);
  await click('copySelected');
  assert.equal(h.env.clipboard,body.value);
  await click('close');
  const current=h.api.bar();
  assert.equal(current.state.visible,true);
  assert.deepEqual(current.items.map(item=>item.id),['settings','toolbar-hide','p0']);
  await old.click('p0');await current.click('p0');
  assert.deepEqual(h.calls.copies,[body.value,body.value]);
});

test('linked Windows settings describe manual copy and preview quoted Explorer paths without writing',async t=>{
  const h=await windowsToolbar(t),page=await openAppModeManagerPage(h);
  const {manager,nodes,document}=page;
  document.getElementById('appSettings').dataset={};
  await manager.emitMessage({type:'action',id:'settingsOpen'});
  assert.equal(nodes.get('automationStatus').textContent,'手动复制');
  assert.match(nodes.get('automationDetail').textContent,/Ctrl\+V/);
  assert.doesNotMatch(nodes.get('automationDetail').textContent,/恢复自动跟随/);
  assert.match(nodes.get('backupHint').textContent,/资源管理器/);
  assert.equal(nodes.get('automationActions').hidden,true);
  const path='D:\\合成 目录\\备份.json';
  h.files.set(path,JSON.stringify({format:'opendesk.prompt-shortcuts',version:2,items:[{body:'临时文本'}]}));
  await manager.emitMessage({type:'input',id:'backup',value:'"'+path+'"',seq:1});
  await manager.emitMessage({type:'action',id:'import'});
  assert.equal(h.calls.confirms.at(-1)?.title,'导入预览');
  assert.deepEqual(h.disk(),library());
  await manager.emitMessage({type:'action',id:'settingsClose'});
  assert.equal(manager.state.visible,true);
  assert.equal(h.api.bar().state.visible,false);
});

test('linked Windows pages a full manual library and retires stale page callbacks',async t=>{
  const initial=dockPagingLibrary(),h=await windowsToolbar(t,initial);
  const first=h.api.bar();
  assert.equal(first.buttons.has('toolbar-next'),true);
  const stale=first.buttons.get('p0').callback;
  let count=0;
  for(let page=0;page<80;page++){
    const bar=h.api.bar();
    assert.equal(bar.state.visible,true);
    assert.ok(bar.state.bounds.height<=1080);
    assert.equal(h.panels.filter(p=>p.state.visible).length,1);
    for(const [id] of dockPromptButtons(bar)){
      await bar.click(id);
      assert.equal(h.env.clipboard,initial.prompts[count++].body);
    }
    if(bar.buttons.get('toolbar-next').disabled)break;
    await bar.click('toolbar-next');
  }
  assert.equal(count,80);
  await stale();
  assert.equal(h.calls.copies.length,80);
  await h.api.bar().click('toolbar-prev');
  assert.equal(h.api.bar().buttons.get('toolbar-next').disabled,false);
  await h.api.bar().click('toolbar-hide');
  await h.api.persist(next=>{next.prompts[0].name='更新后的名称';});
  assert.equal(h.api.bar().state.visible,false);
  await h.reopen();
  assert.equal(h.api.bar().buttons.has('toolbar-prev'),true);
  h.hooks.displays=()=>[{height:600,width:900}];
  await h.reopen();
  assert.ok(h.api.bar().state.bounds.height<=600);
  await h.api.bar().click('p0');
  assert.equal(h.calls.copies.length,81);
});

test('linked macOS product menu cold launch and second-instance open show only the current target toolbar', async t => {
  const h=await harness(library(),null,undefined,undefined,{},{external:true,linkedMac:{active:codex(),permitted:true}});
  t.after(()=>h.api.closeRecovery());
  const bar=h.api.bar(), manager=h.panels.find(panel=>panel.spec.id==='promptToolbar');
  const visible=()=>h.panels.filter(panel=>panel.state.onScreen).map(panel=>panel.spec.id);
  const menuOpen=()=>h.appAction({id:'opendesk.open',source:'second-instance'});
  const frame=clone(bar.state.bounds), nativeId=bar.state.nativeWindowId;
  const assertToolbar=()=>{
    assert.deepEqual(visible(),[bar.spec.id]);
    assert.equal(bar.state.nativeWindowId,nativeId);
    assert.equal(bar.spec.options.orientation,'vertical');
    assert.equal(bar.buttons.get('p0').disabled,false);
  };
  assertToolbar();
  assert.equal(manager.state.visible,false);
  await menuOpen();
  assertToolbar();
  assert.deepEqual(bar.state.bounds,frame);

  await bar.click('settings');
  assert.deepEqual(visible(),[manager.spec.id]);
  await manager.emitMessage({type:'ready',protocol:1});
  await manager.emitMessage({type:'input',id:'body',value:'未保存的合成草稿',seq:1});
  await h.appAction({id:'app.quit-requested',source:'window-close'});
  assertToolbar();
  await menuOpen();
  assertToolbar();
  assert.equal(h.api.state().draft.body,'未保存的合成草稿');

  const oldButton=bar.buttons.get('p0');
  h.env.active={id:'finder',pid:998,handle:890};
  await menuOpen();
  assert.deepEqual(visible(),[]);
  await oldButton.callback();
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,[]);

  h.env.active={...codex(),id:'mac:101:502',handle:502,x:560,width:390};
  await menuOpen();
  assert.deepEqual(visible(),[]);
  h.env.active.width=1000;
  await menuOpen();
  assertToolbar();
  assert.equal(bar.state.bounds.x,frame.x+460);
});
test('linked macOS menu leaves both windows hidden when permission is unavailable', async t => {
  const h=await harness(library(),null,undefined,undefined,{},{external:true,linkedMac:{active:codex(),permitted:false}});
  t.after(()=>h.api.closeRecovery());
  assert.equal(h.panels.some(panel=>panel.state.visible),false);
  await h.appAction({id:'opendesk.open',source:'second-instance'});
  assert.equal(h.panels.some(panel=>panel.state.visible),false);
});
test('linked macOS App Mode keeps other apps clear and restores the original anchor on every return', async t => {
  let permitted=true;
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,foregroundOnly:true,readPermission:()=>permitted,
      libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',attach(){}}});
  t.after(()=>h.api.closeRecovery());
  h.env.active={id:'finder',pid:998,handle:890};
  await h.api.run(false);
  await h.api.mainWindowReady;
  const bar=h.api.bar(),manager=h.panels.find(panel=>panel.spec.id==='promptToolbar');
  assert.equal(bar.spec.id,'promptShortcutBar');
  assert.equal(manager.spec.kind,'normal');
  assert.equal(manager.state.visible,false);
  assert.equal(bar.state.nativeWindowId,null,'cold start must avoid even a brief toolbar show');

  const focusChanged=h.events.get('window.focused')[0];
  h.env.active=codex();
  await focusChanged();
  await h.api.sync(false,null,true);
  const frame=clone(bar.state.bounds),nativeId=bar.state.nativeWindowId;
  assert.equal(bar.state.onScreen,true);
  assert.equal(frame.x,416);
  for(let i=0;i<10;i++){
    const previous=Array.from(bar.buttons.values())[1];
    h.env.active={id:['finder','calculator','editor'][i%3],pid:998+i,handle:890+i};
    await focusChanged();
    await h.api.sync(false,null,true);
    assert.equal(bar.state.visible,false);
    assert.equal(bar.state.onScreen,false);
    assert.equal(manager.state.visible,false);
    assert.equal(bar.placement,undefined,'unrelated apps never get a detached toolbar');
    await previous.callback();
    h.env.active=codex();
    await focusChanged();
    await h.api.sync(false,null,true);
    assert.equal(bar.state.onScreen,true);
    assert.equal(bar.state.nativeWindowId,nativeId);
    assert.deepEqual(bar.state.bounds,frame);
  }
  h.hooks.active=()=>{throw error('BACKEND_FAILED');};
  await h.api.sync(false,null,true);
  assert.equal(bar.state.onScreen,false);
  delete h.hooks.active;
  await h.api.sync(false,null,true);
  permitted=false;
  await h.api.sync(false,null,true);
  assert.equal(bar.state.onScreen,false);
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,[]);
});

async function dockFixture(t,initial=library(),permitted=true,managed=false,configure){
  let actions;
  const h=await harness(initial,null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,foregroundOnly:true,dockEntry:true,initialAutomatic:managed,voiceBuffer:managed,readPermission:()=>permitted,
      libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',attach(_panel,value){actions=value;}}},managed?{}:undefined);
  t.after(()=>h.api.closeRecovery());
  h.env.active={id:'editor',pid:998,handle:890};
  configure?.(h);
  await h.api.run(false);
  await h.api.mainWindowReady;
  return {h,actions};
}
test('installed Dock helper starts automatic, actual Dock reopens copy, menu reopens automatic',async t=>{
  const {h}=await dockFixture(t,library(),true,true);
  const bar=h.api.bar();
  assert.equal(bar.state.onScreen,false);
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(h.api.state().following,true);
  await h.api.reveal('dock-reopen');
  const nativeId=bar.state.nativeWindowId;
  assert.equal(bar.state.onScreen,true);
  assert.equal(h.api.state().following,false);
  await bar.click([...bar.buttons.keys()][2]);
  assert.equal(h.env.clipboard,prompt.body);
  assert.deepEqual(h.calls.inserts,[]);
  await h.api.reveal('second-instance');
  assert.equal(h.api.state().following,true);
  assert.equal(bar.state.onScreen,false);
  assert.equal(h.api.manager().state.visible,false);
  h.env.active=codex();await h.api.reveal('second-instance');
  assert.equal(bar.state.onScreen,true);
  assert.equal(bar.state.nativeWindowId,nativeId);
  assert.equal(h.api.manager().state.visible,false);
  await h.api.reveal('dock-reopen');await h.api.reveal('dock-reopen');
  assert.equal(bar.state.nativeWindowId,nativeId);
  assert.equal(h.api.state().following,false);
});
test('Dock cold start copies exact multiline text without permission and stays manual across apps',async t=>{
  const initial=library();initial.prompts[0].body='合成全文\n第二行 😀\n';
  const {h}=await dockFixture(t,initial,false);
  const bar=h.api.bar(),nativeId=bar.state.nativeWindowId;
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(bar.state.onScreen,true);
  assert.equal(h.api.state().following,false);
  await bar.click('p0');
  assert.equal(h.env.clipboard,initial.prompts[0].body);
  assert.deepEqual(h.calls.inserts,[]);
  for(const win of [codex(),null,{id:'calculator',pid:997,handle:891}]){
    h.env.active=win;await h.api.sync(false,null,true);
    assert.equal(bar.state.onScreen,true);
    assert.equal(bar.state.nativeWindowId,nativeId);
    assert.equal(h.api.state().following,false);
  }
});
test('hide persists through sync and stale clicks; repeated Dock opens restore the same toolbar and draft',async t=>{
  const {h}=await dockFixture(t);
  const bar=h.api.bar(),nativeId=bar.state.nativeWindowId;
  const oldClick=bar.buttons.get('p0').callback;
  await bar.click('toolbar-hide');
  await h.api.sync(false,null,true);
  await oldClick();
  assert.equal(bar.state.onScreen,false);
  assert.deepEqual(h.calls.copies,[]);
  await h.api.reveal('finder-reopen');await h.api.reveal('finder-reopen');
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.nativeWindowId,nativeId);
  assert.equal(bar.state.onScreen,true);
  // The OpenDesk / second-instance route keeps its manager behavior.
  await h.api.reveal('second-instance');
  const manager=h.api.manager();
  assert.equal(manager.state.visible,true);
  const native=h.panels.find(panel=>panel.spec.id==='promptToolbar');
  await native.emitMessage({type:'ready',protocol:1});
  await native.emitMessage({type:'input',id:'body',value:'未保存的合成草稿',seq:1});
  await h.api.reveal('finder-reopen');
  assert.equal(manager.state.visible,false);
  assert.equal(bar.state.onScreen,true);
  assert.equal(h.api.state().editDirty,true);
  assert.equal(h.api.state().draft.body,'未保存的合成草稿');
  assert.equal(h.panels.filter(panel=>panel.spec.kind==='floating').length,1);
});
test('restore automatic follow revalidates foreground, inserts as before, and withdraws on minimization',async t=>{
  const {h,actions}=await dockFixture(t);
  const bar=h.api.bar();
  await actions.resumeAutomatic();
  assert.equal(h.api.state().following,true);
  assert.equal(bar.state.onScreen,false,'ordinary foreground stays clear');
  h.env.active=codex();h.installCodexEditor('');
  await h.api.sync(false,null,true);
  assert.equal(bar.state.onScreen,true);
  await bar.click('p0');
  assert.deepEqual(h.calls.editorTypes,[prompt.body]);
  h.env.active=null;await h.api.sync(false,null,true);
  assert.equal(bar.state.onScreen,false);
  h.env.active=codex();await h.api.sync(false,null,true);
  assert.equal(bar.state.onScreen,true);
  await h.api.reveal('finder-reopen');
  await bar.click('p0');
  assert.equal(h.api.state().following,false);
  assert.deepEqual(h.calls.editorTypes,[prompt.body],'Dock mode never inserts even in a qualified editor');
  assert.equal(h.env.clipboard,prompt.body);
});
function dockPagingLibrary(){
  const initial=library();
  initial.prompts=Array.from({length:80},(_,i)=>({...prompt,id:'ps_dock_'+String(i).padStart(4,'0'),
    name:'词条'+String(i+1).padStart(2,'0'),label:String(i+1),
    body:'第'+(i+1)+'条中文 😀\n第二行\n\n尾行\n',order:i}));
  return initial;
}
const dockPagerLabels=['上一页提示词','下一页提示词'];
function dockButtonId(bar,label){
  const matches=[...bar.buttons].filter(([,button])=>button.label===label);
  assert.equal(matches.length,1,'expected unique toolbar label '+label);
  return matches[0][0];
}
function dockPromptButtons(bar){
  return [...bar.buttons].slice(4);
}
// Opt-in contract: historical non-Dock fixtures intentionally permit tall bars.
// This models a native placement rejection, not a native UI acceptance result.
function dockPlacementContract(h,displays){
  h.hooks.displays=()=>displays;
  h.calls.placements=[];
  h.hooks.setPlacement=async(panel,placement)=>{
    const display=displays.find(d=>d.isPrimary)||displays[0],bounds=display.bounds||display;
    const margin=placement.margin??0,frame=clone(panel.state.bounds);
    const invalid=frame.width+2*margin>bounds.width||frame.height+2*margin>bounds.height;
    h.calls.placements.push({frame,placement:clone(placement),invalid});
    if(invalid)throw error('INVALID_SPEC',{message:'toolbar cannot fit display work area'});
  };
}
for(const height of [480,900,1080,5000]){
  test('Dock manual pages fit '+height+'pt display without INVALID_SPEC',async t=>{
    const initial=dockPagingLibrary();
    const displays=[{id:'primary',isPrimary:true,bounds:{x:0,y:0,width:1920,height}},
      {id:'secondary',bounds:{x:1920,y:0,width:1920,height:height+400}}];
    const {h}=await dockFixture(t,initial,true,true,h=>dockPlacementContract(h,displays));
    await h.api.reveal('dock-reopen');
    const bar=h.api.bar(),capacity=Math.max(1,Math.min(76,Math.floor((height-240)/48)-4));
    assert.equal(bar.state.onScreen,true);
    assert.equal(bar.buttons.size,capacity+4,'logo, hide, two pagers and a screen-sized prompt page');
    assert.ok(h.calls.placements.length>0,'manual reveal must exercise placement');
    assert.equal(h.calls.placements.some(p=>p.invalid),false,'no asynchronous INVALID_SPEC placement rejection');
    for(const [index,label] of dockPagerLabels.entries()){
      const button=bar.buttons.get(dockButtonId(bar,label));
      assert.equal(button.icon.text,index===0?'上页':'下页');
    }
    for(let page=1;page<Math.ceil(80/capacity);page++){
      await bar.click(dockButtonId(bar,'下一页提示词'));
      assert.equal(bar.state.onScreen,true);
      assert.ok(bar.state.bounds.height+32<=height,'every page fits the display');
    }
    assert.equal(h.calls.placements.some(p=>p.invalid),false);
  });
}
test('Dock manual capacity uses the smaller secondary display rather than the primary display',async t=>{
  const {h}=await dockFixture(t,dockPagingLibrary(),true,true,h=>dockPlacementContract(h,[
    {isPrimary:true,bounds:{x:0,y:0,width:1920,height:1480}},
    {bounds:{x:-1920,y:0,width:1920,height:1080}}
  ]));
  await h.api.reveal('dock-reopen');
  assert.equal(h.api.bar().buttons.size,17,'the 1080pt secondary display limits the page to 13 prompts');
  assert.equal(h.api.bar().state.onScreen,true);
});
for(const mounted of [false,true]){
test('Dock manual paging '+(mounted?'replaces a mounted bar':'converts a cold unmounted automatic bar')+' and reaches every saved prompt on the same bar',async t=>{
  const initial=dockPagingLibrary();
  const {h}=await dockFixture(t,initial,true,true,mounted?h=>{
    h.hooks.displays=()=>[{bounds:{x:0,y:0,width:1920,height:5000}}];
    h.env.active={...codex(),height:5000};
  }:undefined);
  assert.equal(h.api.bar().state.onScreen,mounted);
  assert.equal(h.api.bar().state.nativeWindowId!==null,mounted);
  h.hooks.displays=()=>[{bounds:{x:0,y:0,width:1920,height:1080}}];
  h.env.active={id:'editor',pid:998,handle:890};
  const bar=h.api.bar(),libraryBytes=h.files.get(h.file),previousId=bar.state.nativeWindowId;
  await h.api.reveal('dock-reopen');
  const nativeId=bar.state.nativeWindowId;
  assert.ok(nativeId!==null);
  if(mounted)assert.equal(nativeId,previousId);
  assert.deepEqual([...bar.buttons.values()].slice(0,4).map(b=>b.label),
    ['OpenDesk · 管理提示词与导入','隐藏快捷栏 · 点 Dock 图标再次显示',...dockPagerLabels]);
  const seen=[];
  // Re-resolve by label after every replacement; native IDs are not stable.
  const pageCount=Math.ceil(80/13);
  for(let page=0;page<pageCount;page++){
    for(const [id,button] of dockPromptButtons(bar)){
      const expected=initial.prompts[seen.length];
      assert.ok(expected,'no duplicate or extra page entry');
      assert.equal(button.label,expected.name+' · 复制全文');
      await bar.click(id);
      assert.equal(h.env.clipboard,expected.body,'page callback copies its original complete body');
      seen.push(expected.id);
    }
    assert.equal(h.api.bar(),bar);
    assert.equal(bar.state.nativeWindowId,nativeId);
    assert.equal(bar.buttons.get(dockButtonId(bar,'上一页提示词')).disabled,page===0);
    assert.equal(bar.buttons.get(dockButtonId(bar,'下一页提示词')).disabled,page===pageCount-1);
    if(page+1<pageCount)await bar.click(dockButtonId(bar,'下一页提示词'));
  }
  assert.deepEqual(seen,initial.prompts.map(p=>p.id));
  assert.equal(h.env.clipboard,initial.prompts[79].body);
  const lastPage=[...bar.buttons.keys()];
  await bar.click(dockButtonId(bar,'下一页提示词'));
  assert.deepEqual([...bar.buttons.keys()],lastPage,'last page cannot move past the end');
  assert.equal(h.calls.copies.length,80);
  assert.deepEqual(h.calls.inserts,[]);
  assert.equal(h.files.get(h.file),libraryBytes,'paging must not rewrite the saved 80-entry library');
  assert.deepEqual(clone(h.api.state().data.prompts),initial.prompts);
  for(let page=pageCount-1;page>0;page--)await bar.click(dockButtonId(bar,'上一页提示词'));
  const [firstId]=dockPromptButtons(bar)[0];
  await bar.click(firstId);
  assert.equal(h.env.clipboard,initial.prompts[0].body);
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.buttons.get(dockButtonId(bar,'上一页提示词')).disabled,true);
  const firstPage=[...bar.buttons.keys()];
  await bar.click(dockButtonId(bar,'上一页提示词'));
  assert.deepEqual([...bar.buttons.keys()],firstPage,'first page cannot move before the beginning');
});
}
test('Dock manual toolbar hides after displays shrink instead of requesting an invalid placement',async t=>{
  let height=1080;
  const displays=()=>[{isPrimary:true,bounds:{x:0,y:0,width:1920,height}}];
  const {h}=await dockFixture(t,dockPagingLibrary(),true,true,h=>{
    dockPlacementContract(h,displays());h.hooks.displays=displays;
  });
  await h.api.reveal('dock-reopen');
  const bar=h.api.bar();
  assert.equal(bar.state.onScreen,true);
  const placementCount=h.calls.placements.length;
  height=600;
  await h.api.sync(false,null,true);
  assert.equal(bar.state.onScreen,false);
  assert.equal(h.calls.placements.length,placementCount,'oversized stale geometry must not reach setPlacement');
  assert.equal(h.calls.placements.some(p=>p.invalid),false);
});
test('Dock reopen repaginates the same hidden manual toolbar after the display shrinks',async t=>{
  const initial=dockPagingLibrary();
  const displays=[{isPrimary:true,bounds:{x:0,y:0,width:1920,height:1080}}];
  const {h}=await dockFixture(t,initial,true,true,h=>dockPlacementContract(h,displays));
  await h.api.reveal('dock-reopen');
  const bar=h.api.bar(),nativeId=bar.state.nativeWindowId,libraryBytes=h.files.get(h.file);
  assert.equal(bar.state.onScreen,true);
  assert.equal(bar.buttons.size,17,'1080pt manual page has 13 prompts and four utilities');
  assert.equal(dockPromptButtons(bar).length,13);
  const placementCount=h.calls.placements.length;
  displays[0].bounds.height=600;
  await h.api.sync(false,null,true);
  assert.equal(bar.state.onScreen,false,'sync hides the stale oversized projection');
  assert.equal(bar.buttons.size,17,'sync does not silently rebuild the page');
  assert.equal(h.calls.placements.length,placementCount,'guard rejects oversized geometry before placement');

  await h.api.reveal('dock-reopen');
  assert.equal(h.api.bar(),bar,'same-mode Dock reopen must reuse the toolbar instance');
  assert.equal(bar.state.nativeWindowId,nativeId);
  assert.equal(bar.state.onScreen,true);
  assert.equal(bar.buttons.size,7,'600pt manual page has three prompts and four utilities');
  assert.equal(dockPromptButtons(bar).length,3);
  assert.deepEqual([...bar.buttons.values()].slice(0,4).map(button=>button.label),
    ['OpenDesk · 管理提示词与导入','隐藏快捷栏 · 点 Dock 图标再次显示',...dockPagerLabels]);
  assert.ok(bar.state.bounds.height+200<=600,'rebuilt native geometry satisfies the display guard');
  assert.ok(h.calls.placements.length>placementCount,'the smaller column reaches placement');
  assert.equal(h.calls.placements.some(placement=>placement.invalid),false);
  await bar.click(dockPromptButtons(bar)[2][0]);
  assert.equal(h.env.clipboard,initial.prompts[2].body,'third prompt copies its complete multiline body');
  await bar.click(dockButtonId(bar,'下一页提示词'));
  await bar.click(dockPromptButtons(bar)[0][0]);
  assert.deepEqual(h.calls.copies,[initial.prompts[2].body,initial.prompts[3].body],
    'replacement callbacks use the new three-prompt page offset');
  assert.deepEqual(h.calls.inserts,[]);
  assert.equal(h.files.get(h.file),libraryBytes);
  assert.deepEqual(clone(h.api.state().data.prompts),initial.prompts);
});
test('non-Dock eighty-prompt toolbar stays hidden on a screen too short for its full column',async t=>{
  const h=await harness(dockPagingLibrary(),false,'copy',undefined,{}, {external:true,
    appMode:{desktopFollow:true,voiceBuffer:true,readPermission:()=>false,
      libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}},{});
  t.after(()=>h.api.closeRecovery());
  dockPlacementContract(h,[{bounds:{x:0,y:0,width:1920,height:1080}}]);
  await h.api.main(false);
  const bar=h.api.bar();
  assert.equal(bar.buttons.size,82);
  assert.equal(bar.state.onScreen,false);
  assert.deepEqual(h.calls.placements,[],'oversized non-Dock column must not reach native placement');
  await bar.click('p79');
  assert.deepEqual(h.calls.copies,[],'a hidden projection cannot authorize a copy');
  assert.equal(h.api.state().data.prompts.length,80);
});
test('managed automatic toolbar retains eighty prompts and voice after returning from manual paging',async t=>{
  const {h}=await dockFixture(t,dockPagingLibrary(),true,true);
  const bar=h.api.bar();
  assert.equal(bar.buttons.size,82);
  assert.equal(bar.buttons.has('toolbar-hide'),false);
  assert.equal([...bar.buttons.values()].some(b=>dockPagerLabels.includes(b.label)),false);
  await h.api.reveal('dock-reopen');
  assert.equal(bar.buttons.size,17);
  await bar.click(dockButtonId(bar,'下一页提示词'));
  await h.api.reveal('second-instance');
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.buttons.size,82);
  assert.equal([...bar.buttons.values()].some(b=>dockPagerLabels.includes(b.label)),false);
  assert.equal(h.api.state().following,true);
});
test('Dock reveal waits for an opening manager and then restores the manual toolbar',async t=>{
  const {h}=await dockFixture(t);
  h.hooks.activate=async()=>{};
  let enter,release;
  const entered=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.active=async()=>{enter();await held;return codex();};
  const opening=h.api.openManager();await entered;
  const reveal=h.api.reveal('finder-reopen');
  await Promise.resolve();release();
  await Promise.all([opening,reveal]);
  assert.equal(h.api.manager().state.visible,false);
  assert.equal(h.api.bar().state.onScreen,true);
  assert.equal(h.api.state().following,false);
});
test('Dock reveal waits for input settlement and preserves its pending manual intent',async t=>{
  const {h,actions}=await dockFixture(t);
  h.env.active=codex();const field=h.installCodexEditor('原草稿','inactive');
  await actions.resumeAutomatic();await h.api.sync(false,null,true);
  let enter,release;
  const entered=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.editorRead=async()=>{enter();await held;};
  const inserting=h.api.bar().click('p0');await entered;
  h.env.active={id:'editor',pid:998,handle:890};
  const reveal=h.api.reveal('finder-reopen');
  await Promise.resolve();release();
  await Promise.all([inserting,reveal]);
  assert.equal(h.api.state().following,false);
  assert.equal(h.api.bar().state.onScreen,true);
  assert.equal(field.value,'原草稿','a pending input never targets the newly foreground app');
  await h.api.bar().click('p0');
  assert.equal(h.env.clipboard,prompt.body);
  assert.equal(field.value,'原草稿');
});

test('closing the desktop manager reactivates its original native window or follows the new front window if it closed', async () => {
  let managerActions;
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',
      attach(_panel,actions){managerActions=actions;}}});
  const original=codex(),other={...codex(),id:'mac:101:502',handle:502,x:225};
  const activations=[];
  h.hooks.activate=async target=>{
    activations.push(clone(target));
    h.env.active={...target,isForeground:true};
  };
  await h.api.main(false);
  await h.api.openManager();
  h.env.active=other;
  h.hooks.current=target=>({...target,isForeground:h.env.active.handle===target.handle});
  await managerActions.hide();
  assert.deepEqual(activations.map(win=>win.handle),[original.handle]);
  assert.equal(h.api.bar().state.bounds.x,416);

  await h.api.openManager();
  h.env.active=other;
  h.hooks.current=target=>{
    if(target.handle===original.handle)throw error('STALE_TARGET');
    return clone(target);
  };
  await managerActions.hide();
  assert.deepEqual(activations.map(win=>win.handle),[original.handle]);
  assert.equal(h.api.bar().state.bounds.x,541);
  await h.api.closeRecovery();
});

test('desktop App Mode keeps the active editor readback across an unconfirmed foreground timeout', async () => {
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.installCodexEditor('prefix','inactive');
  await h.api.main(false);
  const bar=h.api.bar(),target=clone(h.env.active);
  const tick=ms=>{
    const [id,fn]=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===ms);
    h.timers.delete(id);return fn();
  };
  let enterInput,completeInput,enterObservation,completeObservation;
  const inputStarted=new Promise(resolve=>enterInput=resolve),inputReady=new Promise(resolve=>completeInput=resolve);
  const observing=new Promise(resolve=>enterObservation=resolve),observed=new Promise(resolve=>completeObservation=resolve);
  h.hooks.editorRead=async()=>{if(h.calls.editorTypes?.length===1){enterInput();await inputReady;}};
  const click=bar.click('p0');
  await inputStarted;
  h.hooks.active=async()=>{enterObservation();await observed;return target;};
  const observation=tick(250);
  await observing;
  await tick(400);
  delete h.hooks.active;
  completeInput();await click;
  completeObservation();await observation;
  delete h.hooks.editorRead;
  await h.api.sync(false,null,true);
  await bar.click('p0');
  assert.deepEqual(h.calls.editorTypes,[prompt.body,prompt.body],h.calls.logs.filter(log=>log.startsWith('CODEX_SHORTCUT_INSERT=')));
  assert.equal(h.calls.logs.filter(log=>log.includes('VERIFIED_TEXT')).length,2);
  assert.equal(h.calls.logs.some(log=>log.includes('STALE_TARGET')||log.includes('INPUT_BLOCKED')),false);
  await h.api.closeRecovery();
});
test('unknown startup mode fails closed before observing desktop or writing the library', async () => {
  await assert.rejects(harness(library(),null,'typo'),{code:'INVALID_MODE'});
});
test('external launch opens the trusted manager with an existing library and no target', async () => {
  const h = await harness(library(), null, undefined, undefined, {}, { external: true });
  h.env.active = null;
  await h.api.main(false);
  const manager = h.panels.find(panel => panel.spec.id === 'codexManager1');
  assert.equal(manager?.state.visible, true);
  assert.equal(manager.spec.content.file, 'assets/manager.html');
  const asset = fs.readFileSync(path.join(path.dirname(toolPath), manager.spec.content.file));
  assert.equal(manager.spec.content.sha256, createHash('sha256').update(asset).digest('hex'));
  assert.equal(manager.spec.content.basePath, undefined);
  assert.equal(h.calls.storageOptions.migrateLegacy, false);
  assert.deepEqual(h.calls.copies, []);
  assert.deepEqual(h.calls.inserts, []);
  assert.deepEqual(h.disk(), library());
  await h.api.closeRecovery();
});

test('external launch reports rejected trusted content without opening a fallback', async () => {
  const h = await harness(library(), null, undefined, undefined, {}, { external: true });
  h.hooks.createTrustedWindow = () => { throw error('INVALID_SPEC'); };
  await assert.rejects(h.api.main(false), { code: 'INVALID_SPEC' });
  assert.equal(h.api.manager(), null);
  await h.api.closeRecovery();
});

async function automationUIFixture(t,shared,additionalPrompts=[]){
  const initial=library();
  const second={...prompt,id:'ps_second',name:'Second',label:'二',body:'Second body',order:1};
  initial.prompts.push(second,...additionalPrompts);
  const identity={packageId:'com.opendesk.prompt-shortcuts.dev',packageVersion:'0.test',
    packageFingerprint:'a'.repeat(64),generation:shared?'instance_456':'instance_123',libraryPath:'/isolated-app-data'};
  let operations, clock=0,permission=false,managerActions;
  const host={available:true,monotonicMs:()=>++clock,register({libraryPath,operations:registered}){
    assert.equal(libraryPath,'/virtual/.runtime/examples/custom-ui/codex-prompt-shortcuts');
    operations=new Map(registered.map(operation=>[operation.name,operation]));return {identity};
  }};
  const h=await harness(initial,false,'copy',shared,{}, {external:true,appMode:{
    desktopFollow:true,readPermission:()=>permission,libraryDirectory:identity.libraryPath,mainId:'promptToolbar',
    attach(_panel,actions){managerActions=actions;},
  }},host);
  t.after(()=>h.api.closeRecovery());
  await h.api.main(false);
  assert.deepEqual([...operations.keys()],['prompts.list','prompts.preview','prompts.apply','prompts.status','prompts.undo']);
  const wire=async(name,input,scopes=['metadata.read','content.read','config.write'])=>{
    const operation=operations.get('prompts.'+name);
    assert.ok(operation.scopes.every(scope=>scopes.includes(scope)));
    return clone(await operation.handler(input,{
      identity,clientId:'client',grantId:'grant',scopes,
      fence:fn=>fn(),
      commit(fn){h.hooks.commitFence?.();return fn();},
    }));
  };
  const preview=async(operations)=>{
    const reply=await wire('preview',{expectedRevision:h.disk().revision,operations});
    assert.equal(reply.ok,true,JSON.stringify(reply));
    return {requestId:reply.requestId,previewId:reply.previewId};
  };
  return {h,wire,preview,second,allowFollow:()=>{permission=true;},hideManager:()=>managerActions.hide()};
}

test('App Mode stops before storage initialization if the package coordinator is missing',async()=>{
  const shared={omitCoordinator:true,files:new Map(),directories:new Set(),leases:new Set()};
  for(const name of ['lock.js','recovery.js','manager-window.js','presentation.js'])shared.files.set('/virtual/scripts/'+name,
    fs.readFileSync(path.join(path.dirname(toolPath),name),'utf8'));
  const before=[...shared.files];
  await assert.rejects(harness(library(),false,'copy',shared,{}, {external:true,appMode:{
    libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',
  }}),{code:'PACKAGE_DEPENDENCY'});
  assert.deepEqual([...shared.files],before);
  assert.equal(shared.directories.size,0);
  assert.equal(shared.leases.size,0);
});

test('App Mode copies a verified export path and appends a backup without discarding a draft',async t=>{
  const {h}=await automationUIFixture(t);
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.projection)await panel.emitMessage({...message.projection,type:'projectionAck'});
  };
  await h.api.openManager();
  const panel=h.panels.at(-1);
  await panel.emitMessage({type:'ready',protocol:1});
  const action=id=>panel.emitMessage({type:'action',id});
  await panel.emitMessage({type:'input',id:'body',value:'未保存草稿',seq:1});
  await action('export');
  const exported=h.calls.creates.find(record=>record.target.includes('/opendesk-prompt-shortcuts-'));
  assert.ok(exported);
  assert.deepEqual(h.calls.copies,[]);
  await action('copyExportPath');
  assert.deepEqual(h.calls.copies,[exported.target]);

  const backup=library();
  backup.prompts[0].body='备份词条';
  const path='/virtual/import.JSON';
  h.files.set(path,h.api.exportBackup(backup));
  await panel.emitMessage({type:'input',id:'backup',value:path,seq:2});
  h.env.answers.push(true);
  await action('import');
  assert.deepEqual(h.calls.confirms.map(dialog=>dialog.title),['导入预览']);
  assert.equal(h.disk().prompts.at(-1).body,'备份词条');
  assert.equal(h.api.state().draft.body,'未保存草稿');
  assert.equal(h.api.state().editDirty,true);
});

test('Script App startup publishes write-only receipt status while a third disk hash blocks writes',async t=>{
  const first=await automationUIFixture(t);
  const {h,second}=first;
  const proposal=await first.preview([{op:'update',id:second.id,body:'expected update'}]);
  h.hooks.beforeMove=(_source,target)=>{
    if(target!==h.file)return;
    const third=h.disk();
    third.revision++;
    third.prompts[1].body='unrelated update';
    h.setDisk(third);
    throw error('IO_FAILED');
  };
  assert.equal((await first.wire('apply',proposal,['config.write'])).code,'UNKNOWN');
  const durable=()=>[h.file,...[...h.files.keys()].filter(file=>file.includes('/browser-recovery/'))]
    .map(file=>[file,h.files.get(file)]);
  const before=durable();
  assert.ok(before.some(([file])=>file.endsWith('/pending.json')));
  await h.api.closeRecovery();
  const restarted=await automationUIFixture(t,h);
  assert.ok(restarted.h.calls.logs.includes('PROMPT_SHORTCUTS_RECOVERY=UNKNOWN'));
  assert.equal((await restarted.wire('status',{requestId:proposal.requestId},['config.write'])).code,'UNKNOWN');
  assert.equal((await restarted.wire('preview',{expectedRevision:1,operations:[
    {op:'update',id:second.id,body:'blocked replacement'},
  ]},['config.write'])).code,'UNKNOWN');
  assert.deepEqual(durable(),before);
});

test('coordinated equal-count toolbar publication invalidates delayed clicks and requires complete receipts',async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  const oldToolbar=h.api.bar(),queued=oldToolbar.buttons.get('p0').callback;
  const proposal=await preview([{op:'move',id:second.id,beforeId:prompt.id}]);
  h.hooks.updateButton=()=>{throw error('REDUNDANT_REPLACEMENT_UPDATE');};
  const result=await wire('apply',proposal);
  delete h.hooks.updateButton;
  assert.equal(result.savedRevision,1);
  assert.equal(result.ui.toolbar.state,'visible');
  assert.equal(result.ui.toolbar.appliedRevision,1);
  assert.ok(result.ui.toolbar.latencyMs>0);
  const reordered=h.api.bar();
  assert.equal(reordered,oldToolbar);
  assert.equal(result.ui.toolbar.windowId,oldToolbar.state.nativeWindowId);
  assert.equal(reordered.buttons.has('p0'),false);
  const firstPromptId=toolbar=>[...toolbar.buttons.keys()][1];
  await queued();assert.deepEqual(h.calls.copies,[]);
  const staleAfterReorder=reordered.buttons.get(firstPromptId(reordered)).callback;
  await reordered.click(firstPromptId(reordered));assert.deepEqual(h.calls.copies,[second.body]);

  const updated=await preview([{op:'update',id:second.id,body:'repaired'}]);
  h.hooks.replaceButtons=()=>{throw error('UI_FAILED');};
  const incomplete=await wire('apply',updated);
  assert.equal(incomplete.savedRevision,2);
  assert.equal(incomplete.ui.toolbar.state,'failed');
  assert.equal(incomplete.ui.toolbar.appliedRevision,null);
  await staleAfterReorder();assert.deepEqual(h.calls.copies,[second.body]);
  delete h.hooks.replaceButtons;
  await h.api.reconcile();
  const repaired=await wire('status',{requestId:updated.requestId});
  assert.equal(repaired.ui.toolbar.appliedRevision,2);
  assert.equal(h.disk().revision,2);
  await h.api.bar().click(firstPromptId(h.api.bar()));assert.deepEqual(h.calls.copies,[second.body,'repaired']);
});

test('hidden toolbar prepares the saved revision and confirms it on first show',async t=>{
  const {h,wire,preview,second,allowFollow}=await automationUIFixture(t);
  allowFollow();
  h.env.active={...codex(),width:40};
  await h.api.setFollowing(true);
  const proposal=await preview([{op:'update',id:second.id,body:'first visible version'}]);
  const hidden=await wire('apply',proposal);
  assert.equal(hidden.ui.toolbar.state,'hidden_ready');
  assert.equal(hidden.ui.toolbar.appliedRevision,1);
  assert.equal(h.api.bar().state.visible,false);
  await [...h.api.bar().buttons.values()][2].callback();
  assert.deepEqual(h.calls.copies,[]);
  await h.api.setFollowing(false);
  const shown=await wire('status',{requestId:proposal.requestId});
  assert.equal(shown.ui.toolbar.state,'visible');
  assert.equal(shown.ui.toolbar.appliedRevision,1);
  assert.equal(shown.ui.toolbar.latencyMs,null);
  await h.api.bar().click([...h.api.bar().buttons.keys()][2]);
  assert.deepEqual(h.calls.copies,['first visible version']);
});

test('visible manager can apply successive hidden toolbar revisions before the first re-show',async t=>{
  const {h,wire,preview,second,allowFollow,hideManager}=await automationUIFixture(t);
  const original=h.api.bar();
  assert.equal(original.state.visible,true);
  Object.assign(original.state.bounds,{x:0,y:0});
  allowFollow();
  await h.api.setFollowing(true);
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.projection)await panel.emitMessage({...message.projection,type:'projectionAck'});
    if(message.type==='draftBarrier')await panel.emitMessage({type:'draftBarrierAck',token:message.token,seq:0,ok:true});
  };
  await h.api.openManager();
  const manager=h.panels.at(-1);
  await manager.emitMessage({type:'ready',protocol:1});
  let staged,proposal;
  const shown=[];
  h.hooks.show=panel=>{if(panel.buttons)shown.push(panel);};
  const changes=[
    [{op:'update',id:second.id,body:'first hidden revision'}],
    [{op:'update',id:second.id,enabled:false}],
    [{op:'update',id:second.id,enabled:true,body:'latest hidden revision'}],
  ];
  for(const [index,operations] of changes.entries()){
    proposal=await preview(operations);
    const result=await wire('apply',proposal);
    assert.equal(result.ui.toolbar.state,'hidden_ready',JSON.stringify(result));
    assert.equal(result.ui.toolbar.appliedRevision,index+1);
    assert.equal(result.ui.manager.state,'visible');
    assert.equal(result.ui.manager.appliedRevision,index+1);
    assert.equal(result.ui.manager.nativeWindowId,manager.state.nativeWindowId);
    staged??=h.api.bar();
    assert.equal(h.api.bar(),staged);
    assert.equal(staged.state.nativeWindowId,original.state.nativeWindowId);
    assert.equal(staged.buttons.size,index===1?2:3);
  }
  assert.equal(staged,original);
  const secondId=[...staged.buttons.keys()][2];
  await staged.buttons.get(secondId).callback();
  assert.deepEqual(h.calls.copies,[]);
  assert.deepEqual(shown,[]);
  await hideManager();
  await h.api.sync(false,null,true);
  const result=await wire('status',{requestId:proposal.requestId});
  assert.deepEqual(shown,[staged]);
  assert.equal(result.ui.toolbar.state,'visible');
  assert.equal(result.ui.toolbar.appliedRevision,3);
  assert.equal(result.ui.toolbar.windowId,staged.state.nativeWindowId);
  assert.equal(result.ui.toolbar.latencyMs,null);
  assert.match(staged.buttons.get(secondId).label,/Second/);
  await h.api.setFollowing(false);
  await staged.click([...staged.buttons.keys()][2]);
  assert.deepEqual(h.calls.copies,['latest hidden revision']);
});

test('manager applies a new list while retaining the form baseline, draft and action generation', async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  let projection,sequence=0,accept=true;
  const messages=[];
  h.hooks.trustedMessage=async(panel,message)=>{
    messages.push(message);
    if(message.projection){
      projection=message.projection;
      if(message.editor){
        await panel.emitMessage({type:'input',id:'body',value:'late native input',seq:++sequence});
        await panel.emitMessage({...projection,type:'projectionAck',editor:'preserved',inputSeq:sequence});
      }else await panel.emitMessage({...projection,type:'projectionAck'});
    }
    if(message.type==='draftBarrier')await panel.emitMessage({type:'draftBarrierAck',token:message.token,seq:sequence,ok:accept});
  };
  await h.api.openManager();
  const native=h.panels.at(-1);
  await native.emitMessage({type:'ready',protocol:1});
  const generation=()=>projection.generation;
  const original=generation();
  const input=async(id,value)=>native.emitMessage({type:'input',id,value,seq:++sequence});
  await input('backup','/virtual/backup.json');
  await input('body','local draft');
  const conflict=await preview([{op:'delete',id:prompt.id}]);
  assert.equal((await wire('apply',conflict)).code,'DRAFT_CONFLICT');
  assert.equal(h.disk().revision,0);
  const reordered=await preview([{op:'move',id:second.id,beforeId:prompt.id}]);
  const result=await wire('apply',reordered);
  assert.equal(result.savedRevision,1);
  assert.equal(result.ui.manager.appliedRevision,1);
  assert.ok(result.ui.manager.latencyMs>0);
  const redraw=messages.filter(message=>message.projection).at(-1);
  assert.match(redraw.controls.row0.text,/Second/);
  for(const key of ['body','label','name','enabled','backup'])assert.equal(Object.hasOwn(redraw.controls,key),false,key);
  await native.emitMessage({type:'action',id:'row0',generation:original});
  assert.equal(h.api.state().editId,prompt.id);
  assert.equal(h.api.state().draft.body,'local draft');
  assert.equal(h.api.state().draft.backup,'/virtual/backup.json');
  await native.emitMessage({type:'action',id:'save',generation:generation()});
  assert.deepEqual(h.disk().prompts.map(row=>row.body),[second.body,'local draft']);

  const remote=await preview([{op:'update',id:prompt.id,body:'remote change'}]);
  assert.equal((await wire('apply',remote)).savedRevision,3);
  await native.emitMessage({type:'action',id:'save',generation:generation()});
  assert.equal(h.disk().prompts[1].body,'remote change');
  assert.equal(h.api.state().draft.body,'late native input');
  assert.match(messages.filter(message=>message.controls?.status).at(-1).controls.status.text,/草稿仍保留/);

  accept=false;
  const denied=await preview([{op:'update',id:second.id,body:'must not save'}]);
  assert.equal((await wire('apply',denied)).code,'BARRIER_UNAVAILABLE');
  assert.equal(h.disk().revision,3);
  assert.equal(messages.at(-1).type,'releaseDraftBarrier');

  accept=true;
  const raced=await preview([{op:'update',id:second.id,body:'lost race'}]);
  let inputAtFence;
  h.hooks.commitFence=()=>{inputAtFence=input('body','typed at replacement fence');};
  assert.equal((await wire('apply',raced)).code,'BARRIER_UNAVAILABLE');
  await inputAtFence;
  assert.equal(h.disk().revision,3);
  assert.equal(h.api.state().draft.body,'typed at replacement fence');
});

function managerPageFixture(beforePost=()=>{}){
  const html=fs.readFileSync(path.join(path.dirname(toolPath),'assets','manager.html'),'utf8');
  const nodes=new Map(),posts=[],tasks=[];
  const document={addEventListener(){},body:{classList:{add(){}}},getElementById(id){
    if(!nodes.has(id)){
      const callbacks=new Map(),attributes=new Map();
      nodes.set(id,{id,disabled:false,hidden:false,value:'',checked:false,textContent:'',
        setAttribute:(key,value)=>attributes.set(key,value),removeAttribute:key=>attributes.delete(key),
        getAttribute:key=>attributes.get(key),querySelector:()=>({}),
        addEventListener:(type,callback)=>callbacks.set(type,callback),fire:(type,event={})=>callbacks.get(type)?.(event),
        setSelectionRange(start,end,direction){
          this.selectionStart=Math.min(start,this.value.length);this.selectionEnd=Math.min(end,this.value.length);
          this.selectionDirection=direction;
        },
        focus(){document.activeElement=this;}});
    }
    return nodes.get(id);
  }};
  let receive;
  vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document,
    window:{OpenDeskApp:{postMessage(value){beforePost(value);posts.push(clone(value));},onMessage:callback=>{receive=callback;}}},
    setInterval(){return 1;},clearInterval(){},setTimeout(callback){
      const task=()=>{if(!task.cancelled)callback();};
      tasks.push(task);
      return task;
    },clearTimeout(task){if(task)task.cancelled=true;}});
  assert.deepEqual(posts.shift(),{type:'ready',protocol:1});
  return {document,nodes,posts,tasks,receive};
}

test('manager footer closes only a clean view and restores a visible focus target after editing',()=>{
  const {document,nodes,posts,tasks,receive}=managerPageFixture();
  const [body,close,discard,save]=['body','close','discard','save'].map(id=>nodes.get(id));
  const projection={windowId:'manager',generation:1,revision:0};
  const controls=(inputSeq,dirty,initial={})=>receive({type:'controls',inputSeq,
    controls:{dirty:{text:dirty?'有未保存修改':''},...initial}});
  const click=button=>button.fire('click',{detail:0});
  const footer=()=>[close,discard,save].filter(button=>!button.hidden).map(button=>button.id);
  receive({type:'controls',appMode:true,inputSeq:0,projection,controls:{dirty:{text:''},body:{value:'saved'}}});
  assert.deepEqual(posts.splice(0),[{...projection,type:'projectionAck'}]);
  assert.deepEqual(footer(),['close']);
  assert.equal(close.disabled,false);
  click(close);
  assert.deepEqual(posts.splice(0),[{type:'action',id:'close'}]);

  close.focus();
  body.fire('compositionstart');
  body.value='合成草稿';
  click(close);
  assert.deepEqual(posts,[]);
  body.fire('compositionend');
  tasks.shift()();
  assert.deepEqual(posts.splice(0),[{type:'input',id:'body',value:'合成草稿',seq:1}]);
  controls(0,false);
  assert.deepEqual(footer(),['discard','save']);
  assert.equal(document.activeElement,discard);
  click(discard);
  assert.deepEqual(posts.splice(0),[{type:'action',id:'discard',generation:1}]);
  controls(1,false,{body:{value:'saved'},status:{text:'已放弃编辑'}});
  assert.deepEqual(footer(),['close']);
  assert.equal(document.activeElement,close);

  body.value='尚未发送的正文';
  click(close);
  assert.deepEqual(posts,[{type:'input',id:'body',value:body.value,seq:2}]);
  assert.deepEqual(footer(),['discard','save']);
  assert.equal(nodes.get('status').textContent,'');
});

test('manager bridge respects Go JSON escaping and keeps surrogate pairs intact across control parts',async ()=>{
  const context={};
  vm.runInNewContext(fs.readFileSync(path.join(path.dirname(toolPath),'manager-window.js'),'utf8'),context);
  const listeners=new Map(),messages=[],errors=[];
  const bridge=context.OpenDeskPromptManagerWindow.attach({
    on:(type,callback)=>listeners.set(type,callback),
    async postMessage(message){
      // Goja exports each string independently, then Go's json.Marshal escapes these characters.
      const wire=JSON.stringify(message,(_key,value)=>typeof value==='string'?value.toWellFormed():value)
        .replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
      assert.ok(Buffer.byteLength(wire)<=64*1024);
      messages.push(JSON.parse(wire));
    },
  },'manager',error=>errors.push(error));
  await listeners.get('message')({windowId:'manager',value:{type:'ready',protocol:1}});

  const row='<>&'.repeat(1700);
  const rows={row0:{text:row},row1:{text:row},row2:{text:row}};
  const prefix=JSON.stringify({type:'controls',inputSeq:0,controls:{body:{value:''}}}).split('"value":"')[0]+'"value":"';
  const body='中'.repeat(8191-prefix.length)+'😀末尾';
  for(const controls of [rows,{body:{value:body},...rows}]){
    messages.length=0;
    for(const [id,patch] of Object.entries(controls))bridge.control(id).update(patch);
    await new Promise(setImmediate);

    assert.deepEqual(errors,[]);
    assert.ok(messages.length>1);
    for(const [index,message] of messages.entries()){
      assert.equal(message.type,'controlsPart');
      assert.equal(message.index,index);
      assert.equal(message.last,index===messages.length-1);
    }
    const joined=JSON.parse(messages.map(part=>part.text).join(''));
    assert.deepEqual(joined,{type:'controls',inputSeq:0,controls});
  }
});

async function openAppModeManagerPage(h){
  const {document,nodes,posts,tasks,receive}=managerPageFixture();
  const barrierAcks=[],releasedTokens=[];
  let captureAck,projection;
  const flush=async panel=>{while(posts.length)await panel.emitMessage(posts.shift());};
  h.hooks.trustedMessage=async(panel,message)=>{
    assert.ok(Buffer.byteLength(JSON.stringify(message))<=64*1024);
    if(message.projection)projection=message.projection;
    if(message.type==='releaseDraftBarrier')releasedTokens.push(message.token);
    receive(message);
    if(message.type==='draftBarrier'){
      barrierAcks.push(posts.at(-1));
      if(captureAck){const resolve=captureAck;captureAck=null;resolve(posts.pop());}
    }
    await flush(panel);
  };
  await h.api.openManager();
  const manager=h.panel();
  await manager.emitMessage({type:'ready',protocol:1});
  return {manager,document,nodes,posts,tasks,barrierAcks,releasedTokens,projection:()=>projection,
    flush:()=>flush(manager),holdNextBarrierAck:()=>new Promise(resolve=>{captureAck=resolve;})};
}

test('manager saves a blank name, projects the first nonempty body line, and corrects empty-body errors',async t=>{
  const {h,second}=await automationUIFixture(t);
  const page=await openAppModeManagerPage(h);
  const {document,nodes}=page;
  const click=async id=>{nodes.get(id).fire('click',{detail:0});await page.flush();};
  const change=(id,value)=>{const field=nodes.get(id);field.value=value;field.fire('input');};
  const value=id=>nodes.get(id).textContent;
  assert.equal(value('row1Title'),second.name);
  assert.equal(nodes.get('row1').getAttribute('aria-label'),second.label+'：'+second.name);
  assert.equal(nodes.get('row1').getAttribute('title'),undefined);

  nodes.get('new').focus();
  await click('new');
  assert.equal(document.activeElement,nodes.get('body'));
  change('name','  ');
  change('body',' \n\t ');
  await click('save');
  assert.equal(h.disk().revision,0);
  assert.equal(value('status'),'请输入提示词正文。');
  assert.equal(nodes.get('status').getAttribute('data-validation'),'body');
  assert.equal(nodes.get('body').getAttribute('aria-invalid'),'true');
  assert.equal(document.activeElement,nodes.get('body'));

  change('body','  ');
  assert.equal(nodes.get('body').getAttribute('aria-invalid'),'true');
  page.tasks.shift()();
  assert.equal(value('status'),'');
  assert.equal(nodes.get('body').getAttribute('aria-invalid'),'true');
  const body=' \n\t\n  整理待办：标明负责人\n保留后续行';
  change('body',body);
  assert.equal(nodes.get('status').getAttribute('data-validation'),undefined);
  assert.equal(nodes.get('body').getAttribute('aria-invalid'),undefined);
  await page.flush();
  await click('save');
  assert.equal(h.disk().revision,1,value('status'));
  assert.deepEqual(h.disk().prompts.at(-1),{
    id:h.disk().prompts.at(-1).id,name:'',label:'',body,enabled:true,order:2,
  });
  assert.equal(value('row2Title'),'整理待办：标明负责人');
  assert.equal(value('row2Shortcut'),'整理');
  assert.equal(value('selection'),value('row2Title'));
  assert.equal(nodes.get('row2').getAttribute('aria-label'),'整理：整理待办：标明负责人');

  await click('row1');
  change('name','');
  await page.flush();
  await click('save');
  assert.equal(h.disk().prompts[1].name,'');
  assert.equal(value('row1Title'),second.body);
  assert.equal(value('row1Shortcut'),second.label);
  assert.equal(nodes.get('row1').getAttribute('aria-label'),second.label+'：'+second.body);
});

test('manager projects full first lines together within the trusted message limit',async t=>{
  const extras=Array.from({length:4},(_,index)=>({
    ...prompt,id:'ps_long_row_'+index,name:index===0?' \t ':'',label:'整理',enabled:index!==1,
    body:'核对'+('条'.repeat(8183))+String(index)+'，结尾\n后文',
  }));
  const {h}=await automationUIFixture(t,undefined,extras);
  const page=await openAppModeManagerPage(h);
  await new Promise(setImmediate);
  for(const [index,prompt] of extras.entries()){
    const id='row'+(index+2), row=page.nodes.get(id);
    const firstLine=prompt.body.split('\n')[0];
    assert.equal(page.nodes.get(id+'Title').textContent,firstLine);
    assert.equal(row.getAttribute('data-inactive'),String(!prompt.enabled));
    assert.equal(row.getAttribute('aria-label'),'整理：'+firstLine+(prompt.enabled?'':'，已停用'));
  }
  page.nodes.get('row3').fire('click',{detail:0});
  await page.flush();
  await new Promise(setImmediate);
  assert.equal(page.nodes.get('body').value,extras[1].body);
  assert.equal(page.nodes.get('row3').getAttribute('aria-pressed'),'true');
});

test('manager flags a long label without a toast until save and preserves the draft during correction',async t=>{
  const {h}=await automationUIFixture(t);
  const page=await openAppModeManagerPage(h);
  const {document,nodes}=page;
  const click=async id=>{nodes.get(id).fire('click',{detail:0});await page.flush();};
  const change=async (id,value)=>{
    const field=nodes.get(id);
    field.value=value;
    field.fire('input');
    await page.flush();
  };
  const label=nodes.get('label'), status=nodes.get('status');
  await click('new');
  await change('body','保留整段正文');
  await change('label','ABCD');
  assert.equal(status.textContent,'');
  assert.equal(label.getAttribute('aria-invalid'),'true');
  await click('save');
  assert.match(status.textContent,/1–2 个可见字素.*清空后自动生成/);
  assert.equal(status.getAttribute('data-validation'),'label');
  assert.equal(document.activeElement,label);
  assert.equal(h.disk().revision,0);
  assert.equal(h.api.state().draft.label,'ABCD');
  assert.equal(h.api.state().draft.body,'保留整段正文');
  await change('label','ABC');
  assert.equal(page.tasks.length,1);
  assert.equal(label.getAttribute('aria-invalid'),'true');
  const corrected='é👩‍💻';
  await change('label',corrected);
  assert.equal(status.textContent,'');
  assert.equal(status.getAttribute('data-validation'),undefined);
  assert.equal(label.getAttribute('aria-invalid'),undefined);
  await click('save');
  assert.equal(h.disk().revision,1);
  page.tasks.shift()();
  assert.match(status.textContent,/已保存并从文件读回/);
  assert.equal(h.disk().prompts.at(-1).label,corrected);
  assert.equal(h.disk().prompts.at(-1).body,'保留整段正文');
});

async function automationDraftBarrierFixture(t){
  const {h,wire,preview,second}=await automationUIFixture(t);
  const page=await openAppModeManagerPage(h);
  const body=page.nodes.get('body');
  const draft='unsaved local draft';
  body.value=draft;
  body.fire('input');
  await page.flush();
  assert.equal(h.api.state().editDirty,true);
  const recoveryFile=h.calls.writes.at(-1).target;
  assert.match(recoveryFile,/\/draft-recovery\/draft-.*\.json$/);
  const recoveryBytes=h.files.get(recoveryFile),libraryBytes=h.files.get(h.file),revision=h.disk().revision;
  assert.equal(JSON.parse(recoveryBytes).draft.body,draft);
  let replacements=0;
  h.hooks.beforeMove=(_source,target)=>{if(target===h.file)replacements++;};
  const propose=()=>preview([{op:'update',id:second.id,body:'external edit'}]);
  return {h,wire,page,propose,recoveryFile,draft,assertBlocked(result){
    assert.equal(result.ok,false);
    assert.equal(result.code,'BARRIER_UNAVAILABLE');
    assert.equal(replacements,0);
    assert.equal(h.files.get(h.file),libraryBytes);
    assert.equal(h.disk().revision,revision);
    assert.equal(h.leases.has(h.lock),false);
    assert.equal(h.files.get(recoveryFile),recoveryBytes);
    assert.equal(h.api.state().editDirty,true);
    assert.equal(h.api.state().editId,prompt.id);
    assert.equal(h.api.state().draft.body,draft);
  }};
}

async function saveFollowingBarrierFault(h,page,revision){
  const body=page.nodes.get('body');
  const updated=body.value+' after recovery';
  body.value=updated;
  body.fire('input');
  await page.flush();
  assert.equal(h.api.state().draft.body,updated);
  page.nodes.get('save').fire('click',{detail:0});
  await page.flush();
  assert.equal(h.disk().revision,revision);
  assert.equal(h.disk().prompts.find(row=>row.id===prompt.id).body,updated);
  assert.equal(h.api.state().editDirty,false);
}

test('U04 missing draftBarrierAck times out before replacement and releases the manager',async t=>{
  const {h,wire,page,propose,draft,assertBlocked}=await automationDraftBarrierFixture(t);
  const proposal=await propose();
  const existingTimers=new Set(h.timers.keys());
  const held=page.holdNextBarrierAck();
  const applying=wire('apply',proposal);
  const ack=await held;
  assert.deepEqual(ack,{type:'draftBarrierAck',token:1,seq:1,ok:true});
  const timers=[...h.timers].filter(([id])=>!existingTimers.has(id)&&h.timerDelays.get(id)===1000);
  assert.equal(timers.length,1);
  timers[0][1]();
  assertBlocked(await applying);
  assert.deepEqual(page.releasedTokens,[ack.token]);
  assert.equal(page.nodes.get('body').value,draft);
  await saveFollowingBarrierFault(h,page,1);
});

test('U04 manager close during a pending draft barrier preserves the draft on reopen',async t=>{
  const {h,wire,page,propose,draft,assertBlocked}=await automationDraftBarrierFixture(t);
  const proposal=await propose();
  const held=page.holdNextBarrierAck();
  const applying=wire('apply',proposal);
  const ack=await held;
  assert.deepEqual(ack,{type:'draftBarrierAck',token:1,seq:1,ok:true});
  await page.manager.close();
  assertBlocked(await applying);
  assert.equal(h.api.manager(),null);
  assert.deepEqual(page.releasedTokens,[]);

  const reopened=await openAppModeManagerPage(h);
  assert.notEqual(reopened.manager.state.nativeWindowId,page.manager.state.nativeWindowId);
  assert.equal(reopened.nodes.get('body').value,draft);
  const result=await wire('apply',await propose());
  assert.equal(result.savedRevision,1);
  assert.equal(result.ui.manager.nativeWindowId,reopened.manager.state.nativeWindowId);
  assert.deepEqual(reopened.barrierAcks,[{type:'draftBarrierAck',token:1,seq:0,ok:true}]);
  assert.deepEqual(reopened.releasedTokens,[1]);
  assert.equal(reopened.nodes.get('body').value,draft);
  await saveFollowingBarrierFault(h,reopened,2);
});

test('U04 draft checkpoint write failure after a valid barrier ACK prevents replacement',async t=>{
  const {h,wire,page,propose,recoveryFile,draft,assertBlocked}=await automationDraftBarrierFixture(t);
  const proposal=await propose();
  const rejected=[];
  h.hooks.writeJSON=(target,value)=>{
    if(target===recoveryFile){
      rejected.push({body:value.draft.body,ack:page.barrierAcks.at(-1)});
      throw error('IO_FAILED');
    }
    h.files.set(target,JSON.stringify(value));
  };
  const held=page.holdNextBarrierAck();
  const applying=wire('apply',proposal);
  const ack=await held;
  assert.deepEqual(ack,{type:'draftBarrierAck',token:1,seq:1,ok:true});
  assert.deepEqual(rejected,[]);
  await page.manager.emitMessage(ack);
  assertBlocked(await applying);
  assert.deepEqual(rejected,[{body:draft,ack}]);
  assert.deepEqual(page.releasedTokens,[ack.token]);
  assert.equal(page.nodes.get('body').value,draft);
  delete h.hooks.writeJSON;
  await saveFollowingBarrierFault(h,page,1);
});

test('manager refreshes a clean selection from the committed revision and preserves input from its old form',async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  const {document,nodes,posts,receive}=managerPageFixture();
  let projection,beforeEditor;
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.projection)projection=message.projection;
    if(message.editor)beforeEditor?.();
    receive(message);
    while(posts.length)await panel.emitMessage(posts.shift());
  };
  await h.api.openManager();
  const manager=h.panels.at(-1);
  await manager.emitMessage({type:'ready',protocol:1});
  const body=nodes.get('body'),backup=nodes.get('backup');
  const input=(field,value)=>{field.value=value;field.fire('input');};
  body.focus();body.setSelectionRange(1,2,'backward');
  const batch=await preview([{op:'update',id:prompt.id,name:'Renamed',body:'New saved body',label:'新',enabled:false},
    {op:'move',id:second.id,beforeId:prompt.id}]);
  assert.equal(h.disk().revision,0);
  assert.equal(body.value,prompt.body);
  assert.equal(nodes.get('up').disabled,true);
  assert.equal(nodes.get('down').disabled,false);
  beforeEditor=()=>input(backup,'/virtual/backup.json');
  const result=await wire('apply',batch);
  assert.equal(result.savedRevision,1);
  assert.equal(result.ui.manager.nativeWindowId,manager.state.nativeWindowId);
  assert.equal(nodes.get('row0Title').textContent,second.name);
  assert.equal(nodes.get('row1Title').textContent,'Renamed');
  assert.equal(nodes.get('row1').getAttribute('aria-pressed'),'true');
  assert.equal(nodes.get('row1').getAttribute('data-inactive'),'true');
  assert.equal(nodes.get('up').disabled,false);
  assert.equal(nodes.get('down').disabled,true);
  assert.equal(nodes.get('selection').textContent,'Renamed');
  assert.equal(nodes.get('name').value,'Renamed');
  assert.equal(nodes.get('label').value,'新');
  assert.equal(nodes.get('enabled').checked,false);
  assert.equal(nodes.get('copySelected').disabled,true);
  assert.equal(backup.value,'/virtual/backup.json');
  assert.equal(h.api.state().draft.backup,backup.value);
  assert.equal(document.activeElement,body);
  assert.deepEqual([body.value,body.selectionStart,body.selectionEnd,body.selectionDirection],['New saved body',1,2,'backward']);

  const deletion=await preview([{op:'delete',id:prompt.id}]);
  beforeEditor=()=>{
    assert.equal(h.disk().revision,2,'input arrives after replacement');
    input(body,'local draft typed during publication');
  };
  assert.equal((await wire('apply',deletion)).savedRevision,2);
  assert.equal(document.activeElement,body);
  assert.equal(h.api.state().editId,prompt.id);
  assert.equal(h.api.state().draft.name,'Renamed');
  assert.equal(body.value,h.api.state().draft.body);
  await manager.emitMessage({type:'action',id:'save',generation:projection.generation});
  assert.equal(h.disk().revision,2);
  assert.deepEqual(h.disk().prompts.map(p=>p.id),[second.id]);
  assert.match(nodes.get('status').textContent,/草稿仍保留/);

  beforeEditor=null;
  h.env.answers.push(true);
  await manager.emitMessage({type:'action',id:'row0',generation:projection.generation});
  assert.equal(h.api.state().editId,second.id);
  const cleanDeletion=await preview([{op:'delete',id:second.id}]);
  assert.equal((await wire('apply',cleanDeletion)).savedRevision,3);
  assert.equal(h.api.state().editId,null);
  assert.equal(nodes.get('selection').textContent,'新建提示词');
  assert.equal(body.value,'');
  assert.equal(nodes.get('enabled').checked,true);
});

test('manager waits for composition to settle before adopting a clean editor update',()=>{
  for(const value of ['original','local composition']){
    const {document,nodes,posts,tasks,receive}=managerPageFixture();
    const first={windowId:'manager',generation:1,revision:0};
    receive({type:'controls',appMode:true,inputSeq:0,projection:first,controls:{body:{value:'original'}}});
    posts.shift();
    const body=nodes.get('body');
    body.focus();body.setSelectionRange(1,2,'forward');
    body.fire('compositionstart');
    body.value='marked';
    const projection={...first,generation:2,revision:1};
    receive({type:'controls',appMode:true,inputSeq:0,projection,controls:{row0:{text:'Updated'}},
      editor:{inputSeq:0,controls:{body:{value:'fresh value'}}}});
    assert.deepEqual(posts.splice(0),[]);
    assert.equal(body.value,'marked');
    body.fire('compositionend');body.value=value;body.fire('input');tasks.shift()();
    const canceled=value==='original';
    assert.deepEqual(posts,[
      ...canceled?[]:[{type:'input',id:'body',value,seq:1}],
      {...projection,type:'projectionAck',editor:canceled?'applied':'preserved',inputSeq:canceled?0:1},
    ]);
    assert.equal(body.value,canceled?'fresh value':value);
    assert.equal(document.activeElement,body);
    assert.deepEqual([body.selectionStart,body.selectionEnd,body.selectionDirection],[1,2,'forward']);
  }
});

test('manager retries an editor receipt before sending input for the new form',()=>{
  let rejectReceipt=true;
  const {nodes,posts,receive}=managerPageFixture(message=>{
    if(message.editor&&rejectReceipt)throw new Error('bridge temporarily unavailable');
  });
  const first={windowId:'manager',generation:1,revision:0};
  receive({type:'controls',appMode:true,inputSeq:0,projection:first,controls:{body:{value:'original'}}});
  posts.shift();
  const second={...first,generation:2,revision:1};
  const replacement={type:'controls',appMode:true,inputSeq:0,projection:second,controls:{},
    editor:{inputSeq:0,controls:{body:{value:'replacement'}}}};
  receive(replacement);
  const body=nodes.get('body');
  assert.equal(body.value,'replacement');
  body.value='draft using the replacement';
  body.fire('input');
  assert.deepEqual(posts,[]);
  rejectReceipt=false;
  body.fire('input');
  const receipt={...second,type:'projectionAck',editor:'applied',inputSeq:0};
  assert.deepEqual(posts.splice(0),[receipt,{type:'input',id:'body',value:body.value,seq:1}]);
  receive(replacement);
  assert.deepEqual(posts,[receipt]);
  assert.equal(body.value,'draft using the replacement');
});

test('manager page acknowledges the input cut after final IME input without changing focus or selection',()=>{
  const {document,nodes,posts,tasks,receive}=managerPageFixture();
  const first={windowId:'manager',generation:1,revision:0};
  receive({type:'controls',appMode:true,inputSeq:0,projection:first,controls:{body:{value:'original'}}});
  assert.deepEqual(posts.shift(),{...first,type:'projectionAck'});
  const body=nodes.get('body');
  body.focus();body.selectionStart=2;body.selectionEnd=3;
  body.fire('compositionstart');body.value='正在输入';body.fire('input');
  receive({type:'draftBarrier',token:1});
  assert.deepEqual(posts.shift(),{type:'draftBarrierAck',token:1,seq:0,ok:false});
  body.fire('compositionend');body.value='输入完成';body.fire('input');
  receive({type:'draftBarrier',token:2});
  assert.deepEqual(posts.shift(),{type:'draftBarrierAck',token:2,seq:0,ok:false});
  tasks.shift()();
  assert.deepEqual(posts.shift(),{type:'input',id:'body',value:'输入完成',seq:1});
  receive({type:'draftBarrier',token:3});
  assert.deepEqual(posts.shift(),{type:'draftBarrierAck',token:3,seq:1,ok:true});
  body.fire('compositionstart');
  assert.deepEqual(posts.shift(),{type:'draftBarrierInvalidated',token:3});
  const second={...first,generation:2,revision:1};
  receive({type:'controls',appMode:true,inputSeq:1,projection:second,controls:{row0:{text:'New row'}}});
  assert.deepEqual(posts.shift(),{...second,type:'projectionAck'});
  receive({type:'controls',appMode:true,inputSeq:1,projection:first,controls:{row0:{text:'Stale row'}}});
  assert.equal(nodes.get('row0Title').textContent,'New row');
  assert.equal(document.activeElement,body);
  assert.deepEqual([body.value,body.selectionStart,body.selectionEnd],['输入完成',2,3]);
});

test('U01 projects atomic batch rows and whole-library counts across pages without counting drafts',async t=>{
  const extra=Array.from({length:5},(_,index)=>({...prompt,id:'ps_counts_'+index,
    name:'Count '+index,order:index+2}));
  const {h,wire,preview,second}=await automationUIFixture(t,undefined,extra);
  const {nodes,posts,receive}=managerPageFixture();
  const publications=[];
  h.hooks.trustedMessage=async(panel,message)=>{
    receive(message);
    if(message.projection)publications.push(message);
    while(posts.length)await panel.emitMessage(posts.shift());
  };
  await h.api.openManager();
  const native=h.panels.at(-1);
  await native.emitMessage({type:'ready',protocol:1});
  const counts=nodes.get('libraryCounts');
  const names=()=>Array.from({length:6},(_,i)=>nodes.get('row'+i)).filter(row=>!row.hidden).map(row=>nodes.get(row.id+'Title').textContent);
  const current=()=>publications.at(-1).projection;
  const enabled=nodes.get('enabled');
  enabled.checked=false;
  enabled.fire('change');
  while(posts.length)await native.emitMessage(posts.shift());
  assert.equal(h.api.state().editDirty,true);
  assert.equal(counts.textContent,'7条 · 7启用');
  const before=await wire('list',{});
  const beforeRows=names();
  const beforeProjection=current();
  const batch=await preview([
    {op:'update',id:second.id,name:'Renamed'},
    {op:'move',id:second.id,beforeId:prompt.id},
    {op:'setEnabled',id:extra.at(-1).id,enabled:false},
    {op:'create',name:'Off-page addition',label:'新增',body:'Synthetic entry',enabled:false},
  ]);
  assert.deepEqual(await wire('list',{}),before);
  assert.deepEqual(names(),beforeRows);
  assert.equal(current(),beforeProjection);
  assert.equal(counts.textContent,'7条 · 7启用');
  let libraryReplacements=0;
  h.hooks.beforeMove=(_source,target)=>{if(target===h.file)libraryReplacements++;};
  const result=await wire('apply',batch);
  const after=await wire('list',{});
  assert.equal(result.ok,true);
  assert.equal(after.revision,before.revision+1);
  assert.equal(libraryReplacements,1);
  assert.equal(result.ui.manager.appliedRevision,after.revision);
  assert.equal(result.ui.manager.nativeWindowId,native.state.nativeWindowId);
  assert.equal(current().windowId,beforeProjection.windowId);
  assert.equal(current().revision,after.revision);
  assert.equal(current().generation,result.ui.manager.generation);
  assert.equal(publications.at(-1).controls.libraryCounts.text,'8条 · 6启用');
  assert.equal(counts.textContent,'8条 · 6启用');
  assert.equal(counts.hidden,false);
  assert.deepEqual(names(),['Renamed',prompt.name,...extra.slice(0,4).map(row=>row.name)]);
  assert.deepEqual(names(),after.prompts.slice(0,6).map(row=>row.name));
  assert.equal(nodes.get('row1').getAttribute('aria-pressed'),'true');
  assert.equal(enabled.checked,false);
  assert.equal(h.api.state().editDirty,true);
  assert.equal(after.prompts.find(row=>row.id===prompt.id).enabled,true);
  h.env.answers.push(true);
  await native.emitMessage({type:'action',id:'next',generation:current().generation});
  assert.deepEqual(names(),[extra.at(-1).name,'Off-page addition']);
  assert.deepEqual(names(),after.prompts.slice(6).map(row=>row.name));
  assert.equal(counts.textContent,'8条 · 6启用');
  assert.equal(libraryReplacements,1);
});

test('manager rejects a row activation spanning deletion of its last page',async t=>{
  const extra=Array.from({length:5},(_,index)=>({...prompt,id:'ps_boundary_'+index,
    name:'Boundary '+index,order:index+2}));
  const {h,wire,preview}=await automationUIFixture(t,undefined,extra);
  const {nodes,posts,receive}=managerPageFixture();
  let projection;
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.projection)projection=message.projection;
    receive(message);
    while(posts.length)await panel.emitMessage(posts.shift());
  };
  await h.api.openManager();
  const manager=h.panels.at(-1);
  await manager.emitMessage({type:'ready',protocol:1});
  await manager.emitMessage({type:'action',id:'next',generation:projection.generation});
  const row=nodes.get('row0');
  assert.equal(nodes.get('row0Title').textContent,'Boundary 4');
  const pointerDown=()=>row.fire('pointerdown',{isPrimary:true,button:0});
  const pointerClick=()=>row.fire('click',{detail:1});
  pointerDown();
  row.fire('keydown',{key:' '});
  const proposal=await preview([{op:'delete',id:extra.at(-1).id}]);
  const result=await wire('apply',proposal);
  assert.equal(result.savedRevision,1);
  assert.equal(result.ui.manager.appliedRevision,1);
  assert.equal(nodes.get('row0Title').textContent,prompt.name);
  assert.equal(nodes.get('prev').disabled,true);
  row.fire('click',{detail:0});
  pointerClick();
  assert.deepEqual(posts,[]);
  assert.equal(h.api.state().editId,null);
  pointerDown();pointerClick();
  assert.deepEqual(posts,[{type:'action',id:'row0',generation:projection.generation}]);
  await manager.emitMessage(posts.shift());
  assert.equal(h.api.state().editId,prompt.id);
});

test('U02 manager rejects stale DOM activations across a same-count reorder',async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  const page=await openAppModeManagerPage(h);
  const row=page.nodes.get('row0'),counts=page.nodes.get('libraryCounts');
  assert.equal(page.nodes.get('row0Title').textContent,prompt.name);
  assert.equal(counts.textContent,'2条 · 2启用');
  assert.equal(h.api.state().editId,prompt.id);
  const before=page.projection();
  const pointerDown=()=>row.fire('pointerdown',{isPrimary:true,button:0});
  const pointerClick=()=>row.fire('click',{detail:1});
  pointerDown();
  row.fire('keydown',{key:' '});
  const result=await wire('apply',await preview([{op:'move',id:second.id,beforeId:prompt.id}]));
  assert.equal(result.ui.manager.appliedRevision,1);
  assert.equal(page.projection().windowId,before.windowId);
  assert.notEqual(page.projection().generation,before.generation);
  assert.equal(page.nodes.get('row0Title').textContent,second.name);
  assert.equal(counts.textContent,'2条 · 2启用');
  row.fire('click',{detail:0});
  pointerClick();
  assert.deepEqual(page.posts,[]);
  assert.equal(h.api.state().editId,prompt.id);

  pointerDown();pointerClick();
  assert.deepEqual(page.posts,[{type:'action',id:'row0',generation:page.projection().generation}]);
  await page.flush();
  assert.equal(h.api.state().editId,second.id);
});

test('missing or mismatched manager ACK leaves a confirmed save visible only in the toolbar receipt',async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  let projection,enableAck=true,noticeProjection,remainingRecoveryAcks=null;
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.type==='draftBarrier')return panel.emitMessage({type:'draftBarrierAck',token:message.token,seq:0,ok:true});
    if(!message.projection)return;
    projection=message.projection;
    if(remainingRecoveryAcks!==null&&remainingRecoveryAcks--<=0)return;
    await panel.emitMessage({...projection,type:'projectionAck',windowId:enableAck?projection.windowId:'another-window'});
    noticeProjection?.();
  };
  await h.api.openManager();
  const native=h.panels.at(-1);
  await native.emitMessage({type:'ready',protocol:1});
  const proposal=await preview([{op:'update',id:second.id,name:'new title'}]);
  enableAck=false;
  const published=new Promise(resolve=>{noticeProjection=resolve;});
  const apply=wire('apply',proposal);
  await published;
  const timer=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===1000);
  assert.ok(timer);
  timer[1]();
  const result=await apply;
  assert.equal(result.savedRevision,1);
  assert.equal(result.code,'SAVED_PROJECTION_FAILED');
  assert.equal(result.ui.toolbar.appliedRevision,1);
  assert.deepEqual(result.ui.manager,{state:'failed',appliedRevision:null});
  await native.emitMessage({...projection,type:'projectionAck'});
  const failed=await wire('status',{requestId:proposal.requestId});
  assert.equal(failed.ui.manager.appliedRevision,null);
  assert.equal(failed.availability,'projection_failed');
  enableAck=true;
  remainingRecoveryAcks=1;
  await h.api.reconcile();
  assert.equal(remainingRecoveryAcks,0,'recovery must publish the confirmed revision only once');
  const repaired=await wire('status',{requestId:proposal.requestId});
  assert.equal(repaired.availability,undefined);
  assert.equal(repaired.ui.manager.appliedRevision,1);
  assert.equal(repaired.ui.manager.nativeWindowId,native.state.nativeWindowId);
  assert.equal(h.disk().revision,1);
});

test('expired queued manager revision keeps rows, counts and selection together until explicit recovery',async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  const {nodes,posts,receive}=managerPageFixture();
  const messages=[];
  let notifyOldStarted,releaseOld,holdNext=false;
  const oldStarted=new Promise(resolve=>{notifyOldStarted=resolve;});
  t.after(()=>releaseOld?.());
  h.hooks.trustedMessage=async(panel,message)=>{
    messages.push(message);
    if(message.projection&&holdNext){
      holdNext=false;
      await new Promise(resolve=>{releaseOld=resolve;notifyOldStarted(message.projection);});
    }
    receive(message);
    while(posts.length)await panel.emitMessage(posts.shift());
  };
  await h.api.openManager();
  const native=h.panels.at(-1),manager=h.api.manager();
  await native.emitMessage({type:'ready',protocol:1});
  const list=()=>({counts:nodes.get('libraryCounts').textContent,
    rows:['row0','row1','row2'].map(id=>{
      const row=nodes.get(id);
      return row.hidden?null:[nodes.get(id+'Title').textContent,row.getAttribute('aria-pressed')];
    }),selection:nodes.get('selection').textContent});
  const initial=list();
  assert.deepEqual(initial,{counts:'2条 · 2启用',rows:[[prompt.name,'true'],[second.name,'false'],null],
    selection:prompt.name});
  const proposal=await preview([
    {op:'move',id:second.id,beforeId:prompt.id},
    {op:'update',id:prompt.id,name:'Renamed selection'},
    {op:'create',name:'New disabled row',label:'新',body:'Synthetic entry',enabled:false},
  ]);
  let libraryReplacements=0;
  h.hooks.beforeMove=(_source,target)=>{if(target===h.file)libraryReplacements++;};
  holdNext=true;
  await h.api.openManager();
  const oldProjection=await oldStarted;
  assert.equal(oldProjection.revision,0);
  const applying=wire('apply',proposal);
  await new Promise(setImmediate);
  assert.equal(h.disk().revision,1);
  const queuedTimer=[...h.timers].filter(([id])=>h.timerDelays.get(id)===1000);
  assert.equal(queuedTimer.length,1);
  queuedTimer[0][1]();
  const failed=await applying;
  assert.equal(failed.code,'SAVED_PROJECTION_FAILED');
  assert.equal(failed.ui.toolbar.appliedRevision,1);
  assert.deepEqual(failed.ui.manager,{state:'failed',appliedRevision:null});
  assert.deepEqual(list(),initial);

  manager.control('status').update({text:'Independent status'});
  releaseOld();
  await new Promise(setImmediate);
  assert.deepEqual(list(),initial,'completing the old send must not apply expired rows with the old count');
  assert.equal(nodes.get('status').textContent,'Independent status');
  assert.equal(messages.filter(message=>message.projection?.revision===1).length,0);
  await native.emitMessage({type:'ready',protocol:1});
  await new Promise(setImmediate);
  assert.deepEqual(list(),initial,'a readiness retry must also leave the expired list queued');
  await native.emitMessage({type:'action',id:'row1',generation:oldProjection.generation});
  assert.equal(h.api.state().editId,prompt.id,'the late ACK must not reactivate the old generation');
  assert.equal((await wire('status',{requestId:proposal.requestId})).ui.manager.appliedRevision,null);

  await h.api.reconcile();
  const savedPublications=messages.filter(message=>message.projection?.revision===1);
  assert.equal(savedPublications.length,1);
  const [recovery]=savedPublications;
  assert.equal(recovery.projection.generation,oldProjection.generation+2);
  assert.equal(recovery.projection.windowId,oldProjection.windowId);
  assert.deepEqual(list(),{counts:'3条 · 2启用',rows:[[second.name,'false'],['Renamed selection','true'],
    ['New disabled row','false']],selection:'Renamed selection'});
  const repaired=await wire('status',{requestId:proposal.requestId});
  assert.equal(repaired.ui.manager.appliedRevision,1);
  assert.equal(repaired.ui.manager.generation,recovery.projection.generation);
  assert.equal(repaired.ui.manager.nativeWindowId,native.state.nativeWindowId);
  assert.equal(h.disk().revision,1);
  assert.equal(libraryReplacements,1);
});

test('queued manager recovery survives rejection of an undelivered old frame without rewriting the library',async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  const {nodes,posts,receive}=managerPageFixture();
  const publications=[];
  let oldSendStarted,rejectOld,holdNext=false;
  const oldSend=new Promise(resolve=>{oldSendStarted=resolve;});
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.projection){
      publications.push(message);
      if(holdNext){
        holdNext=false;
        return new Promise((_resolve,reject)=>{rejectOld=reject;oldSendStarted();});
      }
    }
    receive(message);
    while(posts.length)await panel.emitMessage(posts.shift());
  };
  await h.api.openManager();
  const native=h.panels.at(-1);
  await native.emitMessage({type:'ready',protocol:1});
  const manager=h.api.manager();
  const publish=manager.publishProjection;
  let recoveryQueued;
  const queued=new Promise(resolve=>{recoveryQueued=resolve;});
  let attempts=0;
  manager.publishProjection=(...args)=>{
    const attempt=args[0]===1?++attempts:0;
    if(attempt===1)manager.control('backup').update({value:'/virtual/one-off.json'});
    const result=publish(...args);
    if(attempt===2)recoveryQueued();
    return result;
  };
  let libraryReplacements=0;
  h.hooks.beforeMove=(_source,target)=>{if(target===h.file)libraryReplacements++;};
  const proposal=await preview([{op:'update',id:second.id,name:'Recovered title'}]);
  holdNext=true;
  const applying=wire('apply',proposal);
  await oldSend;
  const oldTimer=[...h.timers].find(([id])=>h.timerDelays.get(id)===1000);
  assert.ok(oldTimer);
  oldTimer[1]();
  const failed=await applying;
  assert.equal(failed.code,'SAVED_PROJECTION_FAILED');
  assert.equal(failed.ui.toolbar.appliedRevision,1);
  assert.equal(nodes.get('row1Title').textContent,second.name);
  assert.equal(libraryReplacements,1);
  const recovering=h.api.reconcile();
  await queued;
  await new Promise(setImmediate);
  const first=publications.at(-1);
  assert.equal(first.projection.revision,1);
  assert.equal(first.controls.backup.value,'/virtual/one-off.json');
  assert.notEqual(nodes.get('backup').value,first.controls.backup.value);
  assert.equal(publications.filter(({projection})=>projection.revision===1).length,1);
  rejectOld(error('CANCELED'));
  await new Promise(setImmediate);
  const saved=publications.filter(({projection})=>projection.revision===1);
  assert.equal(saved.length,2,'the queued generation is sent once, with no replay of the old frame');
  assert.equal(saved[1].projection.generation,first.projection.generation+1);
  assert.equal(saved[1].projection.windowId,first.projection.windowId);
  assert.equal(nodes.get('backup').value,'/virtual/one-off.json');
  assert.equal(nodes.get('row1Title').textContent,'Recovered title');
  await recovering;
  const repaired=await wire('status',{requestId:proposal.requestId});
  assert.equal(repaired.ui.manager.appliedRevision,1);
  assert.equal(repaired.ui.manager.generation,saved[1].projection.generation);
  assert.equal(repaired.ui.manager.nativeWindowId,native.state.nativeWindowId);
  assert.equal(h.api.manager(),manager);
  assert.equal(h.disk().revision,1);
  assert.equal(libraryReplacements,1);
  assert.equal(attempts,2);
});

test('manager refresh retains the same window after a delivered controls message loses its native reply',async t=>{
  const {h,wire,preview,second}=await automationUIFixture(t);
  let loseNativeReply=false,expireNativeReply,pendingManagerReadback;
  const publications=[];
  h.hooks.beforePanelState=panel=>{
    if(panel===pendingManagerReadback){
      pendingManagerReadback=null;
      throw Object.assign(new Error('native state readback timed out'),{code:'CANCELED'});
    }
  };
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.type==='draftBarrier')return panel.emitMessage({type:'draftBarrierAck',token:message.token,seq:0,ok:true});
    if(!message.projection)return;
    const projection=message.projection;
    publications.push(projection);
    if(loseNativeReply){
      loseNativeReply=false;
      pendingManagerReadback=panel;
      return new Promise((_resolve,reject)=>{
        expireNativeReply=()=>reject(Object.assign(new Error('native reply timed out'),{code:'CANCELED'}));
        void panel.emitMessage({...projection,type:'projectionAck'});
      });
    }
    await panel.emitMessage({...projection,type:'projectionAck'});
  };
  await h.api.openManager();
  const native=h.panels.at(-1);
  await native.emitMessage({type:'ready',protocol:1});
  const proposal=await preview([{op:'update',id:second.id,name:'new title'}]);
  loseNativeReply=true;
  const result=await wire('apply',proposal);
  assert.equal(result.code,'SAVED_PROJECTION_FAILED');
  assert.equal(result.ui.toolbar.appliedRevision,1);
  assert.equal(typeof expireNativeReply,'function');
  expireNativeReply();
  await h.api.reconcile();
  const repaired=await wire('status',{requestId:proposal.requestId});
  assert.equal(repaired.ui.manager.appliedRevision,1);
  assert.equal(repaired.ui.manager.nativeWindowId,native.state.nativeWindowId);
  assert.equal(publications.filter(({revision})=>revision===1).length,2,'apply and refresh each publish once');
  assert.equal(h.disk().revision,1);
});

test('installed toolbar opens before its manager and preserves the latest draft on quit', async () => {
  let appSettings;
  const intervals = new Map();
  const settingsContext = {
    setInterval(fn) { const id=Symbol();intervals.set(id,fn);return id; },
    clearInterval(id) { intervals.delete(id); }, console,
  };
  vm.runInNewContext(fs.readFileSync(path.join(path.dirname(toolPath),'app-settings.js'),'utf8'),settingsContext);
  const observed=[];
  let permissionReads=0,settingsOpens=0,exits=0;
  appSettings=settingsContext.OpenDeskPromptAppSettings.create({identity:'isolation fixture',
    verifyPermission(){permissionReads++;return true;},
    openSettings(){settingsOpens++;return {opened:['accessibility']};},
    async quit(){exits++;},
  });
  const h=await harness(library(),null,undefined,undefined,{},{external:true,
    appMode:{...appSettings,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  h.hooks.forbidGlobal=true;
  let sequence=0,acceptSnapshot=true;
  h.hooks.trustedMessage=async(panel,message)=>{
    observed.push(message);
    if(message.projection)await panel.emitMessage({...message.projection,type:'projectionAck'});
    if(message.type==='freezeDraft'){
      if(acceptSnapshot){
        await panel.emitMessage({type:'input',id:'body',value:'最后一笔合成草稿',seq:++sequence});
      }
      await panel.emitMessage({type:'quitSnapshot',token:message.token,seq:sequence,ok:acceptSnapshot});
    }
  };
  await h.api.main(false);
  const bar=h.panels[0];
  assert.equal(bar.spec.id,'promptToolbar');
  assert.equal(bar.spec.options.orientation,'vertical');
  assert.equal(bar.state.visible,true);
  assert.equal(h.panels.length,1);
  assert.equal(h.calls.storageOptions.userDataDir,'/isolated-app-data');
  assert.equal(h.events.size,0);
  assert.equal(permissionReads,0);
  assert.deepEqual(h.calls.discovers,[]);
  assert.deepEqual(h.calls.copies,[]);
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.equal(h.panels.length,1);
  await bar.hide();
  await h.api.reveal();
  assert.equal(bar.state.visible,true);
  assert.equal(h.panels.length,1);
  await bar.click('settings');
  const native=h.panels[1];
  assert.equal(native.spec.kind,'normal');
  assert.equal(native.state.visible,true);
  await native.emitMessage({type:'ready',protocol:1});
  const click=id=>native.emitMessage({type:'action',id,...(id==='copySelected'?
    {generation:observed.filter(message=>message.projection).at(-1).projection.generation}:{})});
  const status=()=>observed.filter(x=>x.type==='automation').at(-1);
  await click('settingsOpen');
  assert.equal(status().state,'unavailable');
  assert.equal(status().status,'暂不可用');
  assert.deepEqual(status().visible,[]);
  assert.equal(permissionReads,0);
  await click('automationSettings');
  await click('automationCheck');
  await [...intervals.values()][0]();
  assert.equal(settingsOpens,0);
  assert.equal(permissionReads,0);
  await click('copySelected');
  assert.deepEqual(h.calls.copies,[prompt.body,prompt.body]);
  assert.deepEqual(h.calls.inserts,[]);
  await click('close');
  assert.equal(native.state.visible,false);
  await h.api.reveal();
  assert.equal(h.panels.length,2);
  assert.equal(native.state.visible,false);
  await bar.click('settings');
  assert.equal(native.state.visible,true);
  acceptSnapshot=false;
  await h.api.requestQuit();
  assert.equal(exits,0);
  assert.equal(observed.at(-1).type,'quitState');
  assert.equal(observed.at(-1).failed,true);
  await click('quitCancel');
  assert.equal(observed.at(-1).failed,false);
  acceptSnapshot=true;
  await h.api.requestQuit();
  assert.equal(exits,1);
  const recovered=h.calls.writes.filter(x=>x.target.includes('/draft-recovery/')).at(-1);
  assert.equal(recovered.value.draft.body,'最后一笔合成草稿');
  assert.equal(recovered.value.dirty,true);
  assert.deepEqual(h.disk(),library());
  await h.api.closeRecovery();
});

test('desktop settings follow authorization by default and expose only recovery actions',async()=>{
  const handlers=new Map(),messages=[],transitions=[];
  let poll,closeWindow,permission=false,following=false,insertionBlocked=false,settingsOpens=0;
  let checkPaste=false,checks=0;
  const context={console,setInterval(fn){poll=fn;return 1;},clearInterval(){poll=null;}};
  vm.runInNewContext(fs.readFileSync(path.join(path.dirname(toolPath),'app-settings.js'),'utf8'),context);
  const settings=context.OpenDeskPromptAppSettings.create({identity:'isolation fixture',
    verifyPermission(){return permission;},
    openSettings(){settingsOpens++;return {opened:['accessibility']};},
  });
  settings.attach({
    control:id=>({on:(_type,fn)=>handlers.set(id,fn)}),
    on:(_type,fn)=>{closeWindow=fn;},
    getState:()=>({visible:true}),
    postMessage:message=>messages.push(JSON.parse(JSON.stringify(message))),
  },{
    following:()=>following,
    insertionBlocked:()=>insertionBlocked,
    canCheckCodexPaste:()=>checkPaste,
    pendingPromptText:()=>checkPaste?'  原文\n😀  ':'',
    async checkCodexPaste(){checks++;if(checks===1)return '原稿尚未核实';insertionBlocked=checkPaste=false;return '已解除暂停';},
    setFollowing(value){transitions.push(value);following=value;},
  });
  const click=id=>handlers.get(id)();
  const status=()=>messages.at(-1);
  const check=(open,state,visible)=>assert.deepEqual([status().open,status().state,status().visible],[open,state,visible]);
  const permissionActions=['automationSettings','automationCheck'];
  for(const id of ['automationEnable','automationCancel','automationDisable','targetCodex','targetClaude','targetOpenCode'])
    assert.equal(handlers.has(id),false);
  await click('settingsOpen');
  check(true,'denied',permissionActions);
  assert.equal(status().status,'待授权');
  assert.match(status().detail,/isolation fixture/);
  assert.match(status().detail,/「重新检查」/);
  await click('settingsOpen');
  check(true,'denied',permissionActions);
  assert.equal(settingsOpens,0);
  await click('automationSettings');
  assert.equal(settingsOpens,1);
  await click('settingsClose');
  check(false,'denied',permissionActions);
  await click('automationSettings');
  assert.equal(settingsOpens,1);
  await settings.cancelPending();

  permission=true;
  await poll();
  assert.deepEqual(transitions,[true]);
  await click('settingsOpen');
  check(true,'enabled',[]);
  assert.equal(status().status,'已启用');
  assert.match(status().detail,/受支持的应用窗口.*已聚焦的草稿.*复制正文/);
  insertionBlocked=true;
  await poll();
  check(true,'insertion-blocked',[]);
  assert.equal(status().status,'插入已暂停');
  assert.match(status().detail,/已暂停填写和快捷复制.*管理器选取正文/);
  checkPaste=true;await poll();
  check(true,'insertion-blocked',['automationCheck']);
  assert.match(status().detail,/核对原稿/);assert.doesNotMatch(status().detail,/退出 Codex/);
  assert.equal(checks,0,'automatic refresh never clears a pending paste');
  await click('automationCheck');
  assert.match(status().detail,/原稿尚未核实/);assert.equal(status().promptText,'  原文\n😀  ');
  await click('automationCheck');
  check(true,'enabled',[]);assert.match(status().detail,/已解除暂停/);
  await click('automationCheck');assert.equal(checks,2);
  await poll();
  await click('settingsClose');
  check(false,'enabled',[]);
  assert.deepEqual(transitions,[true]);

  permission=false;
  await poll();
  assert.deepEqual(transitions,[true,false]);
  await click('settingsOpen');
  check(true,'revoked',permissionActions);
  assert.equal(status().status,'权限已撤销');
  assert.match(status().detail,/权限已撤销/);
  permission=true;
  await click('automationCheck');
  check(true,'enabled',[]);
  permission=null;
  await poll();
  check(true,'unverified',permissionActions);
  assert.equal(status().status,'无法检查');
  await click('automationSettings');
  assert.equal(settingsOpens,2);
  assert.deepEqual(transitions,[true,false,true,false]);
  closeWindow();
  assert.equal(poll,null);
});

test('settings polling preserves manual and hidden Dock mode until explicit automatic restore',async()=>{
  const handlers=new Map(),transitions=[];
  let poll,automatic=false,following=false,permission=true;
  const context={console,setInterval(fn){poll=fn;return 1;},clearInterval(){}};
  vm.runInNewContext(fs.readFileSync(path.join(path.dirname(toolPath),'app-settings.js'),'utf8'),context);
  const settings=context.OpenDeskPromptAppSettings.create({identity:'fixture',verifyPermission:()=>permission});
  settings.attach({control:id=>({on:(_type,fn)=>handlers.set(id,fn)}),on(){},
    getState:()=>({visible:false}),postMessage(){}},{following:()=>following,automatic:()=>automatic,
    setFollowing(value){following=value;transitions.push(value);},
    resumeAutomatic(){automatic=true;}});
  await poll();permission=false;await poll();permission=true;await poll();
  assert.deepEqual(transitions,[],'permission polling must not opt out of explicit Dock mode');
  await handlers.get('toolbarAuto')();await poll();
  assert.deepEqual(transitions,[true]);
});

test('manual toolbar restore uses the buffered manager controls and keeps the draft intact',()=>{
  const {nodes,receive}=managerPageFixture();
  receive({type:'controls',appMode:true,inputSeq:0,controls:{toolbarAuto:{hidden:false},body:{value:'合成草稿'}}});
  assert.equal(nodes.get('toolbarAuto').hidden,false);
  assert.equal(nodes.get('body').value,'合成草稿');
  receive({type:'controls',appMode:true,inputSeq:0,controls:{toolbarAuto:{hidden:true}}});
  assert.equal(nodes.get('toolbarAuto').hidden,true);
  assert.equal(nodes.get('body').value,'合成草稿');
});

test('menu shows the same toolbar without a target, then follows and can be revealed again', async () => {
  const initial=library();
  initial.prompts[0].body='第一行\n第二行';
  const h=await harness(initial,null,undefined,undefined,{
    OPENDESK_APP_DATA_DIR:'/virtual/app-data'}, {hostManaged:true});
  h.env.active=null;
  await h.api.main();
  const bar=h.api.bar();
  assert.equal(bar.spec.options.orientation,'vertical');
  assert.equal(bar.state.visible,true);
  assert.deepEqual(bar.placement,{horizontal:'right',vertical:'center',margin:24,display:'active'});
  assert.equal(h.api.manager(),null);
  assert.ok(h.events.size>0);
  assert.deepEqual(h.calls.copies,[]);assert.deepEqual(h.calls.inserts,[]);
  assert.equal(h.calls.reads.some(name=>name.endsWith('/message-demo.json')),false);
  assert.equal(h.calls.storageOptions.userDataDir,'/virtual/app-data/codex-prompt-shortcuts');
  assert.equal(h.calls.storageOptions.migrateLegacy,false);
  assert.equal(h.calls.storageOptions.holdSession,true);
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,['第一行\n第二行']);
  assert.deepEqual(h.calls.inserts,[]);
  h.env.active=codex();await h.api.sync();
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x,416);
  h.env.active=null;await h.api.sync();assert.equal(bar.state.visible,false);
  await h.api.reveal();await h.api.reveal();
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.visible,true);
  assert.equal(h.panels.filter(panel=>panel.spec.native).length,1);
  h.env.active=codex();await h.api.sync();assert.equal(bar.state.visible,true);
  assert.deepEqual(h.disk(),initial);
});

test('the status-menu toolbar follows both apps and repins only the verified OpenCode presentation',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const cod=codex();
  const first={...cod,id:'mac:103:501',pid:103,title:'OpenCode',exePath:'/Applications/OpenCode.app/Contents/MacOS/OpenCode'};
  h.env.active=first;
  h.hooks.appGet=({bundleId})=>{
    const pid={'ai.opencode.desktop':first.pid,'com.openai.codex':cod.pid}[bundleId];
    return pid?{identity:{kind:'bundleId',value:bundleId},pids:[pid],instances:[{pid}]}:null;
  };
  const prepared=[],disposed=[];
  h.hooks.preparePinned=options=>prepared.push(options.expectedWindow.id);
  h.hooks.disposePinned=options=>disposed.push(options.expectedWindow.id);
  await h.api.main();
  const bar=h.api.bar();
  assert.equal(bar.state.visible,true);
  assert.deepEqual(prepared,[first.id]);
  h.env.active=cod;
  await h.api.sync();
  assert.equal(bar.state.visible,true);
  assert.deepEqual(disposed,[first.id]);
  const second={...first,id:'mac:103:502',handle:502,x:first.x+50};
  h.env.active=second;await h.api.sync();
  assert.equal(bar.state.visible,true);
  assert.deepEqual(prepared,[first.id,second.id]);
  h.env.active=first;await h.api.sync();
  assert.equal(bar.state.visible,true);
  assert.deepEqual(disposed,[first.id,second.id]);
  assert.deepEqual(prepared,[first.id,second.id,first.id]);
  h.env.active=null;await h.api.sync();
  assert.equal(bar.state.visible,false);
  await bar.click('p0');
  assert.deepEqual(h.calls.inserts,[]);
  h.env.active=first;await h.api.sync();
  assert.equal(bar.state.visible,true);
  assert.deepEqual(prepared,[first.id,second.id,first.id,first.id]);
  h.env.active={...first,title:'Replacement scene'};await h.api.sync();
  assert.equal(bar.state.visible,false);
  assert.deepEqual(prepared,[first.id,second.id,first.id,first.id]);
});

test('the macOS status-menu toolbar follows the AX focused window rather than a frontmost same-app surface',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex(),second={...first,id:'mac:101:503',handle:503,x:260};
  const popup={...first,id:'mac:101:502',handle:502,x:470,width:330,height:270};
  let focused=first;
  h.hooks.windowPlatform='darwin';
  h.hooks.active=()=>popup;
  h.hooks.scoped=scope=>{
    assert.deepEqual(scope,{pid:first.pid,exePath:first.exePath});
    return focused;
  };
  await h.api.main();
  const bar=h.api.bar();
  assert.equal(bar.state.visible,true);
  const x=bar.state.bounds.x;
  assert.equal(x,first.x+316);
  focused=second;
  h.hooks.move=(panel,x,y)=>{
    assert.equal(panel.state.visible,false,'hide the old frame before placing it at a verified replacement');
    Object.assign(panel.state.bounds,{x,y});
  };
  const hint=h.watchers.get(first.pid)({reasons:['focused-window-changed'],active:true});
  assert.equal(bar.state.visible,true,'a bare focus hint cannot distinguish a repeat click from a switch');
  await hint;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x-x,second.x-first.x);
  focused=null;await h.api.sync();
  assert.equal(bar.state.visible,false);
});

test('the macOS status-menu toolbar stays visible when the same target window is clicked again',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const target=codex();
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>target;
  await h.api.main();
  const bar=h.api.bar(),before=clone(bar.state),hides=h.calls.hides.length;
  let shows=0;h.hooks.show=()=>{shows++;};
  h.watchers.get(target.pid)({reasons:['focused-window-changed','main-window-changed'],active:true});
  assert.equal(bar.state.visible,true,'do not hide while confirming the same window');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(bar.state,before);
  assert.equal(h.calls.hides.length,hides);
  assert.equal(shows,0);
});

test('the macOS Codex toolbar refreshes for a new conversation in the same window',async t=>{
  let editor;
  const h=await followTransitionFixture(false,library(),codex(),fixture=>{
    fixture.hooks.windowPlatform='darwin';fixture.hooks.scoped=()=>clone(fixture.env.active);
    editor=fixture.installCodexEditor('first ','inactive');
  });
  t.after(()=>h.api.closeRecovery());
  const bar=h.api.bar(),oldButton=Array.from(bar.buttons.values())[1],hides=h.calls.hides.length;
  h.env.active={...h.env.active,title:'Other conversation'};
  h.env.editorText=editor.value='second ';
  editor.textInputState.selection={location:editor.value.length,length:0};
  const [id,tick]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===250);
  h.timers.delete(id);await tick();
  assert.ok(h.calls.hides.length>hides);
  await new Promise(resolve=>setImmediate(resolve));
  const newButton=Array.from(bar.buttons.values()).find(button=>button.label.endsWith(' · 填写草稿'));
  assert.ok(newButton);
  assert.notEqual(newButton,oldButton);
  await oldButton.callback();
  assert.equal(editor.value,'second ');
  assert.deepEqual(h.calls.copies,[]);
  await newButton.callback();
  assert.equal(editor.value,'second '+prompt.body);
  assert.deepEqual(h.calls.editorTypes,[prompt.body]);
});

test('macOS external follow also selects AX focus over a layer in the target app',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {external:true});
  const focused=codex(),layer={...focused,id:'mac:101:502',handle:502,x:470};
  h.hooks.windowPlatform='darwin';h.hooks.active=()=>layer;h.hooks.scoped=()=>focused;
  assert.equal((await h.api.codexWindow(false)).id,focused.id);
});

test('the macOS prompt button keeps the pinned target when the toolbar leads the window list',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const target={...codex(),title:'OpenCode',exePath:'/Applications/OpenCode.app/Contents/MacOS/OpenCode'};
  h.env.active=target;
  h.env.applications=[{bundleId:'ai.opencode.desktop'}];
  h.env.group={identity:{kind:'bundleId',value:'ai.opencode.desktop'},pids:[target.pid,900,901]};
  h.hooks.windowPlatform='darwin';
  let exact=target,reads=0;
  h.hooks.scoped=scope=>{
    assert.deepEqual(scope,{pid:target.pid,exePath:target.exePath});
    reads++;return exact;
  };
  await h.api.main();
  const bar=h.api.bar(),before=clone(bar.state),hides=h.calls.hides.length;
  let shows=0;h.hooks.show=()=>{shows++;};
  h.env.active={...target,id:'mac:900:700',pid:bar.state.hostPid,handle:bar.state.nativeWindowId};
  h.hooks.current=()=>assert.fail('a WindowServer layer or cached window cannot prove AX focus');
  h.hooks.insert=()=>({status:'inserted',verified:true,actionState:'acknowledged'});
  const readBefore=reads;
  h.watchers.get(target.pid)({reasons:['focused-window-changed'],active:true});
  await bar.click('p0');
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(reads>readBefore);
  assert.deepEqual(h.calls.inserts,[prompt.body]);
  assert.deepEqual(bar.state,before);
  assert.equal(h.calls.hides.length,hides);
  assert.equal(shows,0);

  exact={...target,isForeground:false};
  await bar.click('p0');
  assert.deepEqual(h.calls.inserts,[prompt.body],'do not write when the external target loses focus');

  exact=target;h.env.active=target;await h.api.sync();
  for(const own of [{pid:bar.state.hostPid,handle:701},{pid:901,handle:702}]){
    const beforeRead=reads;
    h.env.active={...target,...own,id:'mac:'+own.pid+':'+own.handle};
    await h.api.sync();
    assert.equal(reads,beforeRead,'other windows of OpenDesk must not borrow the external target');
    assert.equal(bar.state.visible,false);
    h.env.active=target;await h.api.sync();assert.equal(bar.state.visible,true);
  }
});

for(const reasons of [['focused-ui-element-changed'],['layout-changed'],null])
test('the macOS status-menu toolbar rechecks Claude scenes in the same window: '+(reasons||'guard'),async()=>{
  const h=await macMenuClaudeHarness(),bar=h.api.bar(),win=h.env.active;
  const trigger=async()=>{
    if(reasons)h.watchers.get(win.pid)({reasons,active:true});
    else{
      h.env.now+=1001;
      const [id,tick]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===250);
      h.timers.delete(id);await tick();
    }
    await new Promise(resolve=>setImmediate(resolve));
  };
  const hides=h.calls.hides.length;let shows=0;h.hooks.show=()=>{shows++;};
  await trigger();
  assert.equal(bar.state.visible,true);assert.equal(h.calls.hides.length,hides);assert.equal(shows,0);
  h.hooks.composer=()=>claudeCodeTree(win,false);
  await trigger();assert.equal(bar.state.visible,false,'same-window Cowork must hide the Code toolbar');
  h.hooks.composer=()=>claudeCodeTree(win,true);
  await trigger();assert.equal(bar.state.visible,true,'return to Code restores the toolbar');
});

test('the macOS status-menu toolbar hides a stale frame while confirming a resize, then resumes following',async()=>{
  const h=await macMenuClaudeHarness(),bar=h.api.bar(),before=clone(bar.state);
  const hides=h.calls.hides.length,notify=h.watchers.get(h.env.active.pid);
  h.env.active={...h.env.active,x:h.env.active.x+24,y:h.env.active.y+16};
  notify({reasons:['window-moved'],active:true});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.hides.length,hides,'a pure translation stays visible');
  assert.equal(bar.state.bounds.x,before.bounds.x+24);
  let enter,release;
  const started=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async()=>{enter();await held;return claudeCodeTree(h.env.active);};
  h.env.active={...h.env.active,height:h.env.active.height+80};
  notify({reasons:['window-resized'],active:true});await started;
  try{assert.equal(bar.state.visible,false,'confirmed geometry must revoke the old frame before a slow scene read');}
  finally{release();}
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.nativeWindowId,before.nativeWindowId);
  assert.ok(bar.state.bounds.y>before.bounds.y+16);
});

test('macOS menu identifies bundle targets without globally scanning windows or apps',async()=>{
  const data=library();data.settings.appBundleId='com.openai.codex';
  const h=await harness(data,null,undefined,undefined,{}, {hostManaged:true,menuCommand:true});
  const first=codex();let bundle='com.openai.codex',exact=first;
  h.hooks.windowPlatform='darwin';h.hooks.forbidGlobal=true;
  h.hooks.command=async(command,args,options)=>{
    assert.equal(command,'/usr/bin/lsappinfo');assert.equal(options.emitOutput,false);
    if(args[0]==='front')return {stdout:'ASN:0x0-0x123:\n'};
    assert.deepEqual(args,['info','-only','pid','-only','bundleID','-only','executablePath','ASN:0x0-0x123:']);
    return {stdout:'"pid"=101\n"CFBundleIdentifier"="'+bundle+'"\n"CFBundleExecutablePath"="/fixture/Codex"\n'};
  };
  h.hooks.scoped=({pid,exePath})=>{
    assert.deepEqual({pid,exePath},{pid:first.pid,exePath:first.exePath});return exact;
  };
  await h.api.main();const bar=h.api.bar();
  assert.equal(bar.state.visible,true);
  bundle='ai.opencode.desktop';await h.api.sync();
  assert.equal(bar.state.visible,false,'the configured bundle is the only target');
  bundle='com.openai.codex';exact={...first,exePath:'/fixture/Other'};
  await h.api.sync();assert.equal(bar.state.visible,false,'a LaunchServices hint cannot replace exact window verification');
  exact=first;await h.api.sync();assert.equal(bar.state.visible,true);
  assert.deepEqual(h.calls.appGets,[],'automatic presentation must not block on App.get');
});

test('default macOS follow ignores delayed and coalesced deactivation while Codex remains foreground',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>clone(first);
  await h.api.main();
  const bar=h.api.bar(),before=clone(bar.state),hides=h.calls.hides.length,notify=h.watchers.get(first.pid);
  let shows=0;h.hooks.show=()=>{shows++;};
  for(let i=0;i<12;i++){
    h.env.active={...first,pid:bar.state.hostPid,handle:bar.state.nativeWindowId};
    const reasons=i%2?['app-deactivated','app-activated']:['app-deactivated'];
    notify({reasons,active:i%2!==0});
    await new Promise(setImmediate);
    assert.deepEqual(bar.state,before);
  }
  assert.equal(h.calls.hides.length,hides);
  assert.equal(shows,0);
});

test('default macOS follow discards an earlier focus read when a fresh read confirms deactivation',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';
  h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar(),notify=h.watchers.get(first.pid);
  let startRead,releaseRead,inFlight;
  const reading=new Promise(resolve=>{startRead=resolve;});
  h.hooks.scoped=()=>new Promise(resolve=>{releaseRead=resolve;startRead();});
  function deliver(reasons,active){
    // Runtime holds the subscription slot until the callback Promise settles.
    if(inFlight)return false;
    const result=notify({reasons,active});
    if(result?.then)inFlight=Promise.resolve(result).finally(()=>{inFlight=null;});
    return true;
  }
  assert.equal(deliver(['app-activated'],true),true);
  await reading;
  try{
    assert.equal(bar.state.visible,true);
    h.env.active=null;
    assert.equal(deliver(['app-deactivated'],false),true,'native delivery does not wait for an AX read');
    assert.equal(bar.state.visible,true,'a deactivation hint alone does not prove current focus');
  }finally{
    h.hooks.scoped=()=>null;
    releaseRead(first);
    await inFlight;
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,false,'the late previous window cannot show the toolbar again');
});

test('default macOS follow disregards the deadline of a superseded focus read',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>clone(first);
  await h.api.main();
  const bar=h.api.bar(),hides=h.calls.hides.length,notify=h.watchers.get(first.pid);
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.scoped=async()=>{enter();await held;return clone(first);};
  notify({reasons:['focused-window-changed'],active:true});await ready;
  notify({reasons:['app-deactivated','app-activated'],active:true});
  h.hooks.scoped=()=>clone(first);
  const [id,expire]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===1000);
  h.timers.delete(id);await expire();
  await new Promise(setImmediate);
  release();await new Promise(setImmediate);
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.hides.length,hides,'a stale deadline must leave the stable frame alone');
});

test('default macOS follow ignores an owned tooltip layer without treating it as an input target',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();let exact=first;
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>exact;
  await h.api.main();
  const bar=h.api.bar(),before=clone(bar.state),hides=h.calls.hides.length;
  h.env.active={...first,pid:bar.state.hostPid,handle:bar.state.nativeWindowId+1};
  await h.api.sync();
  assert.deepEqual(bar.state,before);
  assert.equal(h.calls.hides.length,hides);
  await bar.click('p0');
  assert.deepEqual(h.calls.inserts,[]);
  exact=null;
  await h.api.sync();
  assert.equal(bar.state.visible,false,'an owned surface cannot keep an unverified target visible');
});

test('default macOS follow rechecks the first frame without selecting an owned tooltip',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>clone(first);
  h.hooks.show=panel=>{
    if(panel.buttons)h.env.active={...first,pid:panel.state.hostPid,handle:panel.state.nativeWindowId+1};
  };
  await h.api.main();
  assert.equal(h.api.bar().state.visible,true);
  assert.ok(h.calls.logs.some(line=>line.includes('PROMPT_SHORTCUT_FOLLOW=')), 'first frame must have a follow receipt');
});

test('default macOS bundle guard bypasses broad events and expires two consecutive timeouts',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true,menuCommand:true});
  const first=codex();let commands=0;
  h.hooks.windowPlatform='darwin';h.hooks.forbidGlobal=true;h.hooks.scoped=()=>first;
  h.hooks.command=async(_command,args)=>{
    commands++;
    return {stdout:args[0]==='front'?'ASN:0x0-0x123:\n':
      '"pid"=101\n"CFBundleIdentifier"="com.openai.codex"\n"CFBundleExecutablePath"="/fixture/Codex"\n'};
  };
  await h.api.main();
  const bar=h.api.bar(),initialCommands=commands,releases=[];
  assert.deepEqual([...h.events.keys()],['display.changed']);
  h.hooks.scoped=()=>new Promise(resolve=>releases.push(resolve));
  const tick=delay=>{
    const [id,fn]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===delay);
    h.timers.delete(id);return fn();
  };
  try{
    for(let miss=1;miss<=2;miss++){
      const pending=tick(250);
      await new Promise(setImmediate);
      assert.equal(releases.length,miss);
      await tick(1000);await pending;
      assert.equal(bar.state.visible,miss===1);
    }
    assert.equal(commands,initialCommands,'steady guard uses the exact external PID and path');
  }finally{for(const release of releases)release(first);}
  await new Promise(setImmediate);
  assert.equal(bar.state.visible,false,'late timed-out results never restore the toolbar');
});

for(const stage of [2,3])test('default macOS follow keeps a settled frame after a single display timeout at read '+stage,async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true,menuCommand:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';
  h.hooks.command=async(_command,args)=>({stdout:args[0]==='front'?'ASN:0x0-0x123:\n':
    '"pid"=101\n"CFBundleIdentifier"="com.openai.codex"\n"CFBundleExecutablePath"="/fixture/Codex"\n'});
  h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar(),hides=h.calls.hides.length;
  let reads=0;
  h.hooks.scoped=()=>{if(++reads===stage)throw error('TIMEOUT');return first;};
  await h.api.sync();
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.hides.length,hides);
});

test('default macOS follow does not count saturated slots as another read timeout',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true,menuCommand:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';
  h.hooks.command=async(_command,args)=>({stdout:args[0]==='front'?'ASN:0x0-0x123:\n':
    '"pid"=101\n"CFBundleIdentifier"="com.openai.codex"\n"CFBundleExecutablePath"="/fixture/Codex"\n'});
  h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar(),notify=h.watchers.get(first.pid),releases=[];
  h.hooks.scoped=()=>new Promise(resolve=>releases.push(resolve));
  const tick=delay=>{
    const [id,fn]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===delay);
    h.timers.delete(id);return fn();
  };
  try{
    const earlier=tick(250);await new Promise(setImmediate);
    notify({reasons:['app-deactivated','app-activated'],active:true});
    await tick(1000);await new Promise(setImmediate);
    assert.equal(releases.length,2);
    await tick(1000);await earlier;
    await tick(250);
    assert.equal(releases.length,2,'both real reads are still running');
    assert.equal(bar.state.visible,true,'only one current read timed out');
  }finally{
    h.hooks.scoped=()=>first;
    for(const release of releases)release(first);
  }
  await new Promise(setImmediate);
  assert.equal(bar.state.visible,true);
});

for(const reason of ['app-activated','focused-window-changed'])
test('default macOS follow disregards pre-hint null after '+reason,async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar(),notify=h.watchers.get(first.pid),hides=h.calls.hides.length;
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;});
  h.hooks.scoped=()=>new Promise(resolve=>{release=resolve;enter();});
  const [id,tick]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===250);
  h.timers.delete(id);
  const read=tick();await ready;
  notify({reasons:[reason],active:true});
  h.hooks.scoped=()=>first;release(null);
  await read;await new Promise(setImmediate);
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.hides.length,hides);
});

test('default macOS follow counts only guard timeouts without intervening exact display confirmation',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true,menuCommand:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';
  h.hooks.command=async(_command,args)=>({stdout:args[0]==='front'?'ASN:0x0-0x123:\n':
    '"pid"=101\n"CFBundleIdentifier"="com.openai.codex"\n"CFBundleExecutablePath"="/fixture/Codex"\n'});
  h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar(),hides=h.calls.hides.length;
  const tick=async()=>{
    const [id,guard]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===250);
    h.timers.delete(id);await guard();
  };
  h.hooks.scoped=()=>{throw error('TIMEOUT');};
  await tick();
  assert.equal(bar.state.visible,true);
  h.hooks.scoped=()=>first;
  await h.api.sync();
  h.hooks.scoped=()=>{throw error('TIMEOUT');};
  await tick();
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.hides.length,hides);
  await tick();
  assert.equal(bar.state.visible,false);
});

test('default macOS follow reobserves loss from a query predating exact display confirmation',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar(),hides=h.calls.hides.length;
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;});
  h.hooks.active=()=>new Promise(resolve=>{release=resolve;enter();});
  const event=h.events.get('display.changed')[0]();
  await ready;
  delete h.hooks.active;
  await h.api.sync();
  release(null);await event;await new Promise(setImmediate);
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.hides.length,hides);
  h.env.active=null;
  await h.events.get('display.changed')[0]();
  assert.equal(bar.state.visible,false,'a current observation still withdraws the frame');
});

test('default macOS follow keeps the new window when an older same-process window is destroyed',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex(),second={...first,id:'darwin:101:native:333',handle:333,x:first.x+80};
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar(),notify=h.watchers.get(first.pid);
  h.hooks.scoped=()=>second;h.env.active=second;
  notify({reasons:['focused-window-changed'],active:true});
  await new Promise(setImmediate);
  assert.equal(bar.state.visible,true);
  assert.ok(h.calls.logs.some(line=>line.includes('PROMPT_SHORTCUT_FOLLOW=')&&line.includes('"handle":333')));
  const hides=h.calls.hides.length;
  notify({reasons:['window-destroyed','focused-window-changed'],active:true});
  await new Promise(setImmediate);
  assert.equal(bar.state.visible,true);
  assert.equal(h.calls.hides.length,hides);
  h.hooks.scoped=()=>null;
  notify({reasons:['window-destroyed'],active:true});
  await new Promise(setImmediate);
  assert.equal(bar.state.visible,false,'freshly confirmed loss withdraws the frame');
});

test('default macOS guard restores the same target after an absent display readback',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true,menuCommand:true});
  const first=codex();
  h.hooks.windowPlatform='darwin';
  h.hooks.command=async(_command,args)=>({stdout:args[0]==='front'?'ASN:0x0-0x123:\n':
    '"pid"=101\n"CFBundleIdentifier"="com.openai.codex"\n"CFBundleExecutablePath"="/fixture/Codex"\n'});
  h.hooks.scoped=()=>first;
  await h.api.main();
  const bar=h.api.bar();
  let reads=0;
  h.hooks.scoped=()=>{
    if(++reads===3)return null;
    return first;
  };
  await h.api.sync();
  assert.equal(bar.state.visible,false);
  const tick=async delay=>{
    const [id,fn]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===delay);
    h.timers.delete(id);await fn();
  };
  // Let short retries see no window. Recovery must work from the guard alone.
  h.hooks.scoped=()=>null;
  await tick(40);await tick(40);
  h.hooks.scoped=()=>first;
  await tick(250);
  await new Promise(setImmediate);
  assert.equal(bar.state.visible,true,'a fresh same-window guard can restore a withdrawn frame');
});

for(const reason of ['window-destroyed','target-invalidated','app-terminated-changed'])
test('native '+reason+' revokes a pending click even when all window fields are reused',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {external:true,
    appMode:{desktopFollow:true,readPermission:()=>true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}});
  const first=codex();
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>clone(first);
  await h.api.main(false);
  const bar=h.api.bar(),notify=h.watchers.get(first.pid);
  assert.equal(bar.state.visible,true);
  assert.equal(typeof notify,'function');
  let enter,release;
  const entered=new Promise(resolve=>{enter=resolve;});
  const held=new Promise(resolve=>{release=resolve;});
  h.hooks.scoped=async()=>{enter();await held;return clone(first);};
  const click=bar.click('p0');
  await entered;
  notify({reasons:[reason],active:true,sequence:2});
  const hidden=!bar.state.visible;
  h.hooks.scoped=()=>clone(first);release();
  await click;
  await new Promise(setImmediate);
  assert.equal(hidden,reason!=='window-destroyed','only a confirmed process loss hides before a fresh window read');
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,[]);
  await h.api.sync(false,null,true);
  assert.equal(bar.state.visible,true,'fresh qualification can present a new window');
  if(reason!=='window-destroyed'){
    const freshNotify=h.watchers.get(first.pid);
    assert.equal(typeof freshNotify,'function');
    assert.notEqual(freshNotify,notify);
    notify({reasons:[reason],active:false,sequence:3});
    assert.equal(bar.state.visible,true,'a retired subscription cannot hide the new presentation');
  }
  await h.api.closeRecovery();
});

test('a native macOS menu move follows the window without waiting for the polling guard',async()=>{
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  const first=codex();let focused=first;
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>focused;
  await h.api.main();const bar=h.api.bar(),before=bar.state.bounds.x;
  const hides=h.calls.hides.length;
  focused={...first,x:first.x+31};h.env.active=focused;
  h.watchers.get(first.pid)({reasons:['window-moved'],active:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x-before,31);
  assert.equal(h.calls.hides.length,hides,'translation must not flash the toolbar');
});

test('menu mode with an empty library opens the editor only from the toolbar icon and exits cleanly', async () => {
  const h=await harness({...library(),prompts:[]},null,undefined,undefined,{}, {hostManaged:true});
  let waiting;
  const ready=new Promise(resolve=>{waiting=resolve;});
  h.hooks.waitUntilClosed=panel=>new Promise(resolve=>{
    panel.on('close',resolve);waiting();
  });
  const run=h.api.main(true);
  await Promise.race([ready,run]);
  const bar=h.api.bar();
  assert.equal(h.api.manager(),null);
  assert.equal(bar.state.visible,true);
  assert.match(h.calls.toasts[0].message,/暂无启用/);
  await bar.click('settings');
  const manager=h.api.manager();
  assert.equal(manager.state.visible,true);assert.equal(bar.state.visible,false);
  await manager.control('quit').emit('click');
  await run;
  assert.equal(h.calls.sessionReleased,true);
  assert.ok([...h.events.values()].every(listeners=>listeners.length===0));
  assert.ok(h.panels.every(panel=>panel.state.status==='closed'));
});

test('product Quit keeps live edits on cancel and closes only tool windows on discard', async () => {
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  let signal;
  const ready=new Promise(resolve=>{signal=resolve;});
  h.hooks.waitUntilClosed=panel=>new Promise(resolve=>{panel.on('close',resolve);signal();});
  const run=h.api.run();
  await Promise.race([ready,run]);
  await h.api.bar().click('settings');
  const editor=h.api.manager(), draft=await fillDraft(editor);
  h.env.answers.push(false);
  assert.equal(await h.api.allowAppQuit(),false);
  await assertDraft(h,editor,draft);
  assert.ok([...h.events.values()].some(listeners=>listeners.length>0));
  assert.equal(h.calls.sessionReleased,undefined);
  h.env.answers.push(true);
  assert.equal(await h.api.allowAppQuit(),true);
  await run;
  assert.equal(h.calls.sessionReleased,true);
  assert.ok([...h.events.values()].every(listeners=>listeners.length===0));
  assert.deepEqual(h.disk(),library());
});

test('Quit offers to discard a recovered draft without opening the editor', async () => {
  const previous=await harness(library(),false,'copy');
  await previous.api.initializeRecovery();
  await previous.api.openManager();
  const body='上次未保存的草稿\n第二行';
  await input(previous.panel(),'body',body);
  previous.leases.clear(); // Simulate the kernel releasing locks after a crash.
  const h=await harness(library(),null,undefined,previous,{}, {hostManaged:true});
  let signal;
  const ready=new Promise(resolve=>{signal=resolve;});
  h.hooks.waitUntilClosed=panel=>new Promise(resolve=>{panel.on('close',resolve);signal();});
  const run=h.api.run();
  await Promise.race([ready,run]);
  assert.equal(h.api.state().draft.body,body);
  h.env.answers.push(false);
  assert.equal(await h.api.allowAppQuit(),false);
  assert.equal(h.api.state().draft.body,body);
  assert.equal(h.api.manager(),null);
  assert.equal(h.api.bar().state.visible,true);
  h.env.answers.push(true);
  assert.equal(await h.api.allowAppQuit(),true);
  await run;
  assert.equal(h.api.manager(),null);
  assert.equal(h.calls.confirms.length,2);
  assert.equal(h.calls.sessionReleased,true);
  const reopened=await harness(library(),null,undefined,h,{}, {hostManaged:true});
  await reopened.api.initializeRecovery();
  assert.equal(reopened.api.state().draft,null);
  assert.equal(reopened.api.state().resolution,null);
  assert.deepEqual(reopened.disk(),library());
  await reopened.api.closeRecovery();
});
test('relative default uses sidebar 300 plus gap 16, recenters on resize and clamps offsets', async () => {
  const {api}=await model, win={x:100,y:100,width:900,height:700};
  const offset={offsetX:0,offsetY:0},displays=[{x:0,y:0,width:1920,height:1080}];
  assert.deepEqual(clone(api.frame(win,280,offset,displays)),{x:416,y:310});
  assert.deepEqual(clone(api.frame({...win,height:800},280,offset,displays)),{x:416,y:360});
  for(const n of [-10000,10000]){
    const p=api.frame(win,280,{offsetX:n,offsetY:n},displays);
    assert.ok(p.x>=416&&p.x+60<=984);assert.ok(p.y>=116&&p.y+280<=784);
  }
  assert.throws(()=>api.frame({...win,height:300},280,offset,displays),{code:'TARGET_TOO_SMALL'});
  assert.throws(()=>api.frame({...win,width:390},280,offset,displays),{code:'TARGET_TOO_SMALL'});
  assert.throws(()=>api.frame(win,280,{offsetX:0,offsetY:0},[]),{code:'DISPLAY_UNAVAILABLE'});
});
test('explicit target file replaces defaults and validates before any desktop subscription',async()=>{
  const h=await harness(library(),null);
  const file='/virtual/target-config.json';
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=file;
  h.files.set(file,JSON.stringify({schemaVersion:1,profiles:[{id:'own',name:'Verified own fixture',
    app:{bundleId:'com.example.own'},layout:{sidebarWidth:80,gap:12,top:10,bottom:10,right:10}}]}));
  h.env.applications=[{bundleId:'com.example.own'}];
  h.env.group.identity={kind:'bundleId',value:'com.example.own'};
  await h.api.main(false);
  assert.deepEqual(h.calls.appGets[0],{bundleId:'com.example.own'});
  assert.equal(h.calls.appGets.some(a=>a.bundleId==='com.openai.codex'),false);
  assert.equal(h.api.bar().state.bounds.x,192);
  const invalid=await harness(library(),null);
  invalid.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=file;
  invalid.files.set(file,'{"schemaVersion":1,"profiles":[]}');
  await assert.rejects(invalid.api.main(false),{code:'INVALID_TARGET_CONFIG'});
  assert.equal(invalid.events.size,0);assert.equal(invalid.calls.appGets.length,0);
});
test('configured app membership never admits unrelated windows in the toolbar host',async()=>{
  const h=await hostReady();
  h.env.group.pids.push(900);h.env.group.instances.push({pid:900});
  h.env.active.handle++;
  assert.equal(await h.api.codexWindow(),null);
  h.env.active.handle--;
  assert.ok(await h.api.codexWindow());
});
const noFocusReceipt={status:'rejected',code:'NO_INPUT_FOCUS',actionState:'not_started',phase:'preflight'};
function confirmedNoFocus(copy){copy();return noFocusReceipt;}
for(const code of ['EXISTING_DRAFT','SELECTION_UNREADABLE','TARGET_CHANGED','LAYOUT_CHANGED','VALUE_UNREADABLE',
    'FOCUS_CHANGED','FOCUS_UNVERIFIED','UNSUPPORTED_FORMAT','RESTORE_FAILED','NO_INPUT_FOCUS']){
  test('an unproven no-focus callback or insertion refusal never copies: '+code,async()=>{
    const doc=library();doc.prompts[0].body='长草稿提示 🚀\n中文 e\u0301 '+ '正文'.repeat(200);
    const h=await editorHarness(doc,false);await h.api.rebuild();await h.api.openManager();
    await h.panel().control('calibrate').emit('click');
    h.hooks.insert=()=>({status:'rejected',code,actionState:'not_started'});
    await h.api.bar().click('p0');
    assert.deepEqual(h.calls.copies,[]);assert.equal(h.calls.inserts.length,1);
    assert.ok(h.calls.toasts.every(t=>t.level!=='success'));
  });
}
for(const scenario of ['stable','window switch','new clipboard content','paste preparation'])
test('missing editor clipboard fallback protects newer state: '+scenario,async()=>{
  const doc=library();doc.prompts[0].body='  正文 🚀 e\u0301\n\t结尾  ';
  const h=await editorHarness(doc,false);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  h.env.clipboard='previous';
  h.hooks.insert=()=>{
    if(scenario==='window switch')h.env.active={...h.env.active,id:'other',handle:302};
    if(scenario==='new clipboard content'){
      h.env.clipboard='newer';h.env.clipboardRevision=1;
    }
    return {status:'rejected',code:'MISSING_FIELD',actionState:'not_started',
      phase:scenario==='paste preparation'?'paste-prepare':'preflight'};
  };
  await h.api.bar().click('p0');
  assert.equal(h.calls.inserts.length,1);
  const copied=scenario==='stable';
  assert.deepEqual(h.calls.copies,copied?[doc.prompts[0].body]:[]);
  assert.equal(h.env.clipboard,copied?doc.prompts[0].body:scenario==='new clipboard content'?'newer':'previous');
  assert.equal(h.calls.toasts.some(t=>t.level==='success'&&t.message==='已复制，可直接粘贴'&&t.caption===''),copied);
});
test('thrown input helper latches unknown, preserves clipboard and warns',async()=>{
  const h=await editorHarness(library(),false);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  h.hooks.insert=()=>{throw error('NATIVE_TIMEOUT');};
  await h.api.bar().click('p0');await h.api.bar().click('p0');
  assert.equal(h.calls.inserts.length,1);assert.deepEqual(h.calls.copies,[]);
  assert.ok(h.calls.toasts.some(t=>/结果未确认.*先检查草稿/.test(t.message)));
});
test('observed direct paste stays silent and records unverified text without blocking the next click',async()=>{
  const h=await editorHarness(library(),false);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  h.calls.toasts.length=0;
  h.hooks.insert=()=>({status:'inserted',code:'TEXT_OBSERVED',verified:false,actionState:'acknowledged'});
  await h.api.bar().click('p0');await h.api.bar().click('p0');
  assert.equal(h.calls.inserts.length,2);assert.deepEqual(h.calls.copies,[]);
  assert.deepEqual(h.calls.toasts,[]);
  const receipts=h.calls.logs.filter(line=>line.startsWith('CODEX_SHORTCUT_INSERT='))
    .map(line=>JSON.parse(line.slice('CODEX_SHORTCUT_INSERT='.length)));
  assert.deepEqual(receipts.map(({code,verified})=>({code,verified})),
    Array(2).fill({code:'TEXT_OBSERVED',verified:false}));
});
for(const receipt of [
  {status:'inserted',code:'TEXT_OBSERVED',verified:false,actionState:'unknown'},
  {status:'inserted',code:'TEXT_OBSERVED',actionState:'acknowledged'},
  {status:'inserted',verified:true,actionState:'unknown'},
  {status:'inserted',verified:true},
  {status:'inserted',verified:true,actionState:'not_started'},
  {status:'inserted',verified:false,actionState:'acknowledged'},
  {status:'rejected',code:'FAILED',actionState:'acknowledged'},
  {status:'rejected',code:'FAILED'},
  {status:'rejected',code:'FAILED',verified:true,actionState:'not_started'},
  {status:'rejected',code:'FAILED',verified:1,actionState:'not_started'},
  {status:'rejected',code:'FAILED',verified:'true',actionState:'not_started'},
])test('inconsistent insertion receipt latches and never reports input success '+JSON.stringify(receipt),async()=>{
  const h=await editorHarness(library(),false);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  h.hooks.insert=()=>receipt;
  await h.api.bar().click('p0');await h.api.bar().click('p0');
  assert.equal(h.calls.inserts.length,1);
  assert.deepEqual(h.calls.copies,[]);
  assert.ok(!h.calls.toasts.some(t=>t.message.includes('已写入并读回')));
  assert.ok(h.calls.toasts.some(t=>/结果未确认.*先检查草稿/.test(t.message)));
  await h.api.bar().click('settings');
  assert.equal(h.panel().control('calibrate').state.disabled,true);
});
test('failed fallback clipboard readback never reports copied or confirmed input',async()=>{
  const h=await editorHarness(library(),false);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  h.hooks.insert=confirmedNoFocus;
  h.hooks.clipboardRead=()=> 'someone changed clipboard';
  await h.api.bar().click('p0');
  assert.ok(!h.calls.logs.some(s=>s.startsWith('CODEX_SHORTCUT_COPIED=')));
  assert.ok(h.calls.toasts.some(t=>t.level==='error'&&/未确认复制成功/.test(t.message)));
});
test('invalid manual label stays an unsaved draft instead of persisting an unexportable item',async()=>{
  const h=await harness();await h.api.openManager();
  await input(h.panel(),'label','三个字');await h.panel().control('save').emit('click');
  assert.equal(h.calls.writes.length,0);assert.equal(h.api.state().editDirty,true);
  assert.equal(h.panel().control('label').state.value,'三个字');
});

test('save pending field reads cannot write A content into B after selection changes', async () => {
  const doc=library();
  doc.prompts.push({...prompt,id:'ps_second_1',body:'B original',name:'B',order:1});
  const h=await harness(doc,false);await h.api.openManager();
  const panel=h.panel();await input(panel,'body','A edited');
  let entered,release;
  const ready=new Promise(resolve=>{entered=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const control=panel.control('body'),getState=control.getState;
  control.getState=async()=>{const snapshot=await getState();entered();await gate;return snapshot;};
  const saving=panel.control('save').emit('click');await ready;
  try{h.env.answers.push(true);await panel.control('row1').emit('click');}
  finally{release();await saving;}
  assert.equal(h.calls.writes.length,0);
  assert.equal(h.disk().prompts[0].body,doc.prompts[0].body);
  assert.equal(h.disk().prompts[1].body,'B original');
  assert.equal(h.api.state().editId,'ps_second_1');
  assert.ok(h.calls.logs.some(value=>value.includes('EDIT_CHANGED')));
});

test('delete pending persistence preserves edits made during the operation', async () => {
  const h=await harness(library(),false);await h.api.openManager();
  const panel=h.panel();let entered,release;
  const ready=new Promise(resolve=>{entered=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  h.hooks.writeJSON=async(target,value)=>{entered();await gate;h.files.set(target,JSON.stringify(value));};
  h.env.answers.push(true);
  const deleting=panel.control('delete').emit('click');await ready;
  try{await input(panel,'body','NEW UNSAVED DURING DELETE');}
  finally{release();await deleting;}
  assert.equal(h.calls.writes.length,1);assert.equal(h.disk().prompts.length,0);
  assert.equal(panel.control('body').state.value,'NEW UNSAVED DURING DELETE');
  assert.equal(h.api.state().draft.body,'NEW UNSAVED DURING DELETE');
  assert.equal(h.api.state().editDirty,true);
});

// Recovery is based on a kernel lease, never elapsed time or a PID guess.
test('inactive v1 receipt is backed up exactly before a deliberate save', async () => {
  const h = await harness();
  await h.api.persist(change);
  const interrupted = h.files.get(h.lock).split('\n').slice(0, 2).join('\n') + '\n';
  h.files.set(h.lock, interrupted);
  await h.api.persist(next => { next.settings.offsetX = 9; });
  const backups = [...h.files.entries()].filter(([key]) => key.includes('/lock-recovery/'));
  assert.equal(backups.length, 1);
  assert.equal(backups[0][1], interrupted);
  assert.equal(h.disk().revision, 2);
  assert.deepEqual(h.calls.removes, []);
});
test('active kernel lease blocks stale-looking receipt takeover without writes', async () => {
  const h = await harness();
  await h.api.persist(change);
  const receipt = h.files.get(h.lock);
  h.leases.add(h.lock);
  const writes = h.calls.writes.length;
  await assert.rejects(h.api.persist(change), { code: 'LOCKED' });
  assert.equal(h.calls.writes.length, writes);
  assert.equal(h.files.get(h.lock), receipt);
  assert.equal([...h.files.keys()].some(key => key.includes('/lock-recovery/')), false);
});

test('clean successful save reports saved without inventing concurrent edits', async () => {
  const h=await harness(library(),false);await h.api.openManager();
  const panel=h.panel();await input(panel,'name','已保存名称');
  await panel.control('save').emit('click');
  assert.equal(h.api.state().editDirty,false);
  assert.equal(panel.control('status').state.text,'已保存并从文件读回');
  assert.equal(h.env.answers.length,0);
});

// Recovery simulations share the same filesystem/lock set between executions.
// Clearing that lock set models OS release after a crash; it is not live proof.
test('draft recovery restores exact unsaved Unicode and gates save until disk reconciliation', async () => {
  const a=await harness(library(),false,'copy');
  await a.api.initializeRecovery();await a.api.openManager();
  const body=' \r\n未发送 👩🏽‍💻 e\u0301\n\n ';
  await input(a.panel(),'body',body);
  a.leases.clear();
  const b=await harness(library(),false,'copy',a);
  await b.api.initializeRecovery();await b.api.openManager();
  assert.equal(b.api.state().draft.body,body);
  assert.equal(b.api.state().resolution.kind,'RECOVERED');
  await b.panel().control('save').emit('click');
  assert.equal(b.calls.writes.filter(x=>x.target===b.file).length,0);
  await b.api.reconcile();
  assert.equal(b.api.state().draft.body,body);
  assert.equal(b.api.state().editDirty,true);
  assert.equal(b.api.state().editId,prompt.id);
  await b.panel().control('save').emit('click');
  assert.equal(b.disk().revision,1);assert.equal(b.disk().prompts[0].body,body);
  await b.api.closeRecovery();
});

test('draft recovery never adopts an active editor journal and isolates two sessions', async () => {
  const a=await harness(library(),false,'copy');
  await a.api.initializeRecovery();await a.api.openManager();await input(a.panel(),'body','活跃 A');
  const b=await harness(library(),false,'copy',a);
  await b.api.initializeRecovery();await b.api.openManager();
  assert.equal(b.api.state().resolution,null);assert.equal(b.api.state().editDirty,false);
  await input(b.panel(),'body','独立 B');
  const journals=Array.from(a.files.entries()).filter(([p])=>/draft-[a-z0-9-]+\.json$/.test(p));
  assert.equal(journals.length,2);
  assert.deepEqual(journals.map(([,s])=>JSON.parse(s).draft.body).sort(),['活跃 A','独立 B'].sort());
  await a.api.closeRecovery();await b.api.closeRecovery();
});

test('draft recovery preserves a concurrent library revision by recovering as a new item', async () => {
  const a=await harness(library(),false,'copy');
  await a.api.initializeRecovery();await a.api.openManager();await input(a.panel(),'body','恢复 A 草稿');
  await a.api.closeRecovery();
  const other=library();other.revision=1;other.prompts[0].body='其他实例保存';a.setDisk(other);
  const b=await harness(other,false,'copy',a);
  await b.api.initializeRecovery();await b.api.openManager();await b.api.reconcile();
  assert.equal(b.api.state().editId,null);assert.equal(b.api.state().draft.body,'恢复 A 草稿');
  await b.panel().control('save').emit('click');
  assert.equal(b.disk().revision,2);
  assert.deepEqual(b.disk().prompts.map(p=>p.body),['其他实例保存','恢复 A 草稿']);
  await b.api.closeRecovery();
});

test('draft recovery reconciles a post-commit crash without replaying the save', async () => {
  const a=await harness(library(),false,'copy');
  await a.api.initializeRecovery();await a.api.openManager();await input(a.panel(),'body','提交可能已发生');
  a.hooks.writeJSON=async(target,value)=>{
    a.files.set(target,JSON.stringify(value));
    if(target===a.file)throw error('CANCELED',{committed:true});
  };
  await a.panel().control('save').emit('click');
  assert.equal(a.disk().revision,1);assert.equal(a.api.state().resolution.kind,'UNCERTAIN');
  await a.api.closeRecovery();
  const b=await harness(a.disk(),false,'copy',a);
  await b.api.initializeRecovery();await b.api.openManager();
  assert.ok(b.api.state().pendingWrite);
  await b.api.reconcile();
  assert.equal(b.api.state().editDirty,false);assert.equal(b.disk().revision,1);
  assert.equal(b.calls.writes.filter(x=>x.target===b.file).length,0);
  await b.api.closeRecovery();
});

test('draft recovery explicit discard is durable and does not resurrect discarded edits', async () => {
  const a=await harness(library(),false,'copy');
  await a.api.initializeRecovery();await a.api.openManager();await input(a.panel(),'body','明确放弃');
  a.env.answers.push(true);await a.panel().control('discard').emit('click');await a.api.closeRecovery();
  const b=await harness(library(),false,'copy',a);await b.api.initializeRecovery();
  assert.equal(b.api.state().resolution,null);assert.equal(b.api.state().editDirty,false);
  assert.equal(b.calls.writes.filter(x=>x.target===b.file).length,0);
  await b.api.closeRecovery();
});

test('draft recovery failure blocks business commit while keeping the editor draft', async () => {
  const a=await harness(library(),false,'copy');await a.api.initializeRecovery();await a.api.openManager();
  a.hooks.writeJSON=async(target,value)=>{
    if(target!==a.file)throw error('IO_FAILED');
    a.files.set(target,JSON.stringify(value));
  };
  await input(a.panel(),'body','恢复文件写失败');await a.panel().control('save').emit('click');
  assert.equal(a.disk().revision,0);assert.equal(a.api.state().draft.body,'恢复文件写失败');
  assert.equal(a.api.state().editDirty,true);
  assert.equal(a.calls.writes.filter(x=>x.target===a.file).length,0);
  await a.api.closeRecovery();
});

test('draft recovery serializes edits and waits for the latest checkpoint before release', async () => {
  const a=await harness(library(),false,'copy');await a.api.initializeRecovery();await a.api.openManager();
  let release,entered;
  const ready=new Promise(resolve=>entered=resolve),hold=new Promise(resolve=>release=resolve);
  let first=true;
  a.hooks.writeJSON=async(target,value)=>{
    if(first){first=false;entered();await hold;}
    a.files.set(target,JSON.stringify(value));
  };
  const older=input(a.panel(),'body','较早草稿');await ready;
  const newer=input(a.panel(),'body','最后草稿 🚀');const closing=a.api.closeRecovery();
  release();await Promise.all([older,newer,closing]);
  assert.equal(a.leases.size,0);
  const b=await harness(library(),false,'copy',a);await b.api.initializeRecovery();
  assert.equal(b.api.state().draft.body,'最后草稿 🚀');await b.api.closeRecovery();
});

test('draft recovery preserves invalid records instead of overwriting them', async () => {
  const a=await harness(library(),false,'copy');
  const bad='/virtual/.runtime/examples/custom-ui/codex-prompt-shortcuts/draft-recovery/draft-invalid.json';
  a.files.set(bad,'{"schemaVersion":1,"library":"wrong","dirty":true}');
  const original=a.files.get(bad);await a.api.initializeRecovery();
  assert.equal(a.files.get(bad),original);assert.equal(a.api.state().resolution,null);
  assert.ok(a.calls.logs.some(x=>x.includes('INVALID_RECOVERY')));await a.api.closeRecovery();
});

test('draft recovery retains its original baseline across two crashes before reconciliation', async () => {
  const a=await harness(library(),false,'copy');await a.api.initializeRecovery();await a.api.openManager();
  await input(a.panel(),'body','两次崩溃前草稿');await a.api.closeRecovery();
  const other=library();other.revision=1;other.prompts[0].body='并行已保存';a.setDisk(other);
  const b=await harness(other,false,'copy',a);await b.api.initializeRecovery();await b.api.openManager();
  await b.api.closeRecovery();
  const c=await harness(other,false,'copy',a);await c.api.initializeRecovery();await c.api.openManager();
  await c.api.reconcile();assert.equal(c.api.state().editId,null);
  await c.panel().control('save').emit('click');
  assert.deepEqual(c.disk().prompts.map(p=>p.body),['并行已保存','两次崩溃前草稿']);
  await c.api.closeRecovery();
});

test('draft recovery archives an uncommitted import intent and reports no replay accurately', async () => {
  const a=await harness(library(),false,'copy');await a.api.initializeRecovery();await a.api.openManager();
  a.hooks.writeJSON=async(target,value)=>{
    if(target===a.file)throw error('IO_FAILED');a.files.set(target,JSON.stringify(value));
  };
  await assert.rejects(a.api.persist(next=>next.prompts.push({...prompt,id:'ps_imported',body:'未落盘的导入正文'})));
  await a.api.closeRecovery();
  const b=await harness(library(),false,'copy',a);await b.api.initializeRecovery();await b.api.openManager();
  await b.api.reconcile();assert.equal(b.disk().revision,0);
  const archives=Array.from(b.files.entries()).filter(([p])=>p.includes('/history/intent-'));
  assert.equal(archives.length,1);
  assert.equal(JSON.parse(archives[0][1]).pending.prompts[1].body,'未落盘的导入正文');
  assert.match(b.panel().control('status').state.text,/上次提交未写入/);
  assert.equal(b.calls.writes.filter(x=>x.target===b.file).length,0);await b.api.closeRecovery();
});

test('draft recovery preserves pending evidence and stays blocked on a third-party commit', async () => {
  const a=await harness(library(),false,'copy');await a.api.initializeRecovery();await a.api.openManager();
  a.hooks.writeJSON=async(target,value)=>{
    if(target===a.file)throw error('IO_FAILED');a.files.set(target,JSON.stringify(value));
  };
  await assert.rejects(a.api.persist(change));await a.api.closeRecovery();
  const other=library();other.revision=2;other.prompts[0].body='第三版本';a.setDisk(other);
  const b=await harness(other,false,'copy',a);await b.api.initializeRecovery();await b.api.openManager();
  await assert.rejects(b.api.reconcile(),{code:'UNCERTAIN'});
  assert.ok(b.api.state().pendingWrite);assert.equal(b.api.state().resolution.kind,'RECOVERED');
  await assert.rejects(b.api.persist(change),{code:'RECONCILE_REQUIRED'});
  assert.equal(b.disk().prompts[0].body,'第三版本');await b.api.closeRecovery();
});

test('draft recovery cancels closing when queued native input arrives during its checkpoint', async () => {
  const a=await harness(library(),false,'copy');await a.api.initializeRecovery();await a.api.openManager();
  await input(a.panel(),'body','关闭前草稿');a.env.answers.push(true);
  let release,entered;const ready=new Promise(r=>entered=r),hold=new Promise(r=>release=r);
  let first=true;a.hooks.writeJSON=async(target,value)=>{
    if(first){first=false;entered();await hold;}a.files.set(target,JSON.stringify(value));
  };
  const panel=a.panel(),closing=panel.control('close').emit('click');await ready;
  assert.equal(panel.control('body').state.disabled,true);
  const newer=input(panel,'body','关闭等待期间新输入');release();await Promise.all([closing,newer]);
  assert.equal(a.panel(),panel);assert.equal(a.api.state().draft.body,'关闭等待期间新输入');
  assert.equal(a.api.state().editDirty,true);assert.equal(panel.control('body').state.disabled,false);
  await a.api.closeRecovery();
  const b=await harness(library(),false,'copy',a);await b.api.initializeRecovery();
  assert.equal(b.api.state().draft.body,'关闭等待期间新输入');await b.api.closeRecovery();
});

test('draft recovery close failure keeps editing usable and retains the undiscarded draft', async () => {
  const a=await harness(library(),false,'copy');await a.api.initializeRecovery();await a.api.openManager();
  await input(a.panel(),'body','不能丢失');a.env.answers.push(true);
  a.hooks.writeJSON=async()=>{throw error('IO_FAILED');};
  await a.panel().control('close').emit('click');
  assert.equal(a.api.state().editDirty,true);assert.equal(a.api.state().draft.body,'不能丢失');
  assert.equal(a.panel().control('body').state.disabled,false);
  delete a.hooks.writeJSON;await input(a.panel(),'body','失败后仍能编辑');
  assert.equal(a.api.state().draft.body,'失败后仍能编辑');
  await a.api.closeRecovery();
});


test('scoped follow polls only the selected process and cleans up on disable/quit',async()=>{
  const h=await harness(library(),false);
  const config='/virtual/scope.json';
  h.files.set(config,JSON.stringify({schemaVersion:1,scope:{pid:101,exePath:'/fixture/Codex',profile:'opencode'}}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
  await h.api.setFollowing(true);await h.api.rebuild();
  assert.ok(await h.api.codexWindow());assert.equal(h.events.size,0);
  assert.equal(h.calls.appGets.length,0);assert.ok(h.timers.size>0);
  let polls=0;h.hooks.scoped=()=>{polls++;return null;};
  const [timer,callback]=h.timers.entries().next().value;h.timers.delete(timer);
  await callback();assert.ok(polls>0);assert.ok(h.timers.size>0);
  assert.equal(await h.api.codexWindow(),null);
  h.hooks.scoped=()=>({...codex(),pid:202});
  await assert.rejects(h.api.codexWindow(),{code:'VERIFICATION_FAILED'});
  h.hooks.scoped=()=>{throw error('PERMISSION_DENIED');};
  await assert.rejects(h.api.codexWindow(),{code:'PERMISSION_DENIED'});
  delete h.hooks.scoped;
  await h.api.setFollowing(false);assert.equal(h.timers.size,0);
  await h.api.setFollowing(true);await h.api.openManager();
  await h.panel().control('quit').emit('click');assert.equal(h.timers.size,0);
});


for(const override of ['', 'com.openai.codex'])
test('real main and insertion helper wire Codex direct input, override '+override,async()=>{
  const doc=library();doc.settings.appBundleId=override;
  doc.prompts[0].body='  合成正文 😀 e\u0301\n\t尾部  ';
  const h=await harness(doc,false,undefined,undefined,{OPENDESK_SHORTCUTS_INPUT_METHOD:'type'});h.installCodexEditor('prefix suffix');
  h.hooks.composer=()=>assert.fail('focused Codex must not rediscover through a relative hint');
  await h.api.setFollowing(true);await h.api.rebuild();const bar=h.api.bar();
  assert.equal(bar.buttons.size,2);assert.equal(bar.state.visible,true);
  // Focused insertion stays at the original middle caret on both clicks.
  h.hooks.editorRead=field=>{if(!h.calls.editorTypes?.length)field.textInputState.selection.location=7;};
  for(let i=0;i<2;i++)await bar.buttons.get('p0').callback();
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.calls.discovers.length,0);assert.equal(h.calls.inserterOptions.length,0);
  assert.equal(h.env.editorText,'prefix '+doc.prompts[0].body.repeat(2)+'suffix');
  assert.deepEqual(h.calls.editorTypes,[doc.prompts[0].body,doc.prompts[0].body]);
  assert.deepEqual(h.calls.editorKeys??[],[]);
  assert.equal(h.calls.toasts.length,0);
  assert.ok(h.calls.editorFinds.every(c=>c.options.maxDepth===64));
  assert.equal(h.calls.logs.filter(s=>s.startsWith('CODEX_SHORTCUT_INSERT=')&&s.includes('VERIFIED_TEXT')).length,2);
  assert.equal(bar.buttons.get('p0').icon.text,prompt.label);assert.deepEqual(h.disk(),doc);
});

for(const scenario of ['stable','same-window focus change','window switch'])
test('real toolbar callback copies full prompt only with stable non-text focus: '+scenario,async()=>{
  const doc=library(),draft='原草稿 😀 不可修改';
  doc.prompts[0].body='  合成正文 🚀 e\u0301\n\t结尾  ';
  const h=await harness(doc,false),field=h.installCodexEditor(draft);
  field.focused=false;
  h.env.clipboard='previous';
  let snapshots=0;
  h.hooks.composer=()=>{
    snapshots++;
    if(scenario==='window switch')h.env.active={...h.env.active,id:'other',handle:302};
    const textFocused=scenario==='same-window focus change'&&snapshots===2;
    return {complete:true,truncated:false,root:{role:'window',children:[{role:'button',nativeRole:'AXButton',focused:!textFocused,children:[]},
      {role:'textField',nativeRole:'AXTextField',focused:textFocused,children:[]}]}};
  };
  await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar();assert.equal(bar.state.visible,true);
  await bar.buttons.get('p0').callback();
  const shouldCopy=scenario==='stable';
  assert.deepEqual(h.calls.copies,shouldCopy?[doc.prompts[0].body]:[]);
  assert.equal(h.env.clipboard,shouldCopy?doc.prompts[0].body:'previous');
  assert.equal(h.env.editorText,draft);
  assert.equal(h.calls.editorFocus,undefined);
  assert.equal(h.calls.editorKeys,undefined);
  assert.equal(h.calls.editorTypes,undefined);
  assert.equal(h.calls.toasts.some(t=>t.level==='success'&&t.message==='已复制，可直接粘贴'&&t.caption===''),shouldCopy);
});

for(const inputMode of ['strict','paste'])for(const identity of ['bundle','system-path','user-path','profile-id'])
test('real main selects Codex '+inputMode+' through '+identity+' without using plain semantics',async()=>{
  const doc=library();doc.prompts[0].body='  原样复制 😀 e\u0301\n\t  ';
  const draft='已有草稿 😀';
  const h=await harness(doc,false,undefined,undefined,{OPENDESK_SHORTCUTS_INPUT_METHOD:'type'}),config='/virtual/codex-candidate.json';h.installCodexEditor(draft);
  const exePath=identity==='user-path'?'/Users/shopme/Applications/ChatGPT.app/Contents/MacOS/ChatGPT':
    identity==='profile-id'?'/fixture/Codex':'/Applications/ChatGPT.app/Contents/MacOS/ChatGPT';
  h.env.active={...codex(),exePath};
  const id=identity==='profile-id'?'codex':'renamed-candidate';
  h.files.set(config,JSON.stringify({schemaVersion:1,scope:{pid:101,exePath,profile:id},profiles:[{
    id,name:'Candidate',app:identity==='bundle'?{bundleId:'com.openai.codex'}:{path:exePath},
    layout:{sidebarWidth:300,gap:16,top:16,bottom:16,right:16},inputMode,
    editorSelector:{role:'textField',identifier:'unqualified-composer'},
  }]}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
  h.hooks.scoped=()=>clone(h.env.active);
  h.hooks.composer=()=>assert.fail('a selector does not qualify Codex text or selection semantics');
  await h.api.setFollowing(true);await h.api.rebuild();const bar=h.api.bar();
  assert.equal(bar.state.visible,true);assert.equal(bar.buttons.size,2);
  for(let i=0;i<2;i++)await bar.buttons.get('p0').callback();
  assert.deepEqual(h.calls.copies,inputMode==='strict'?[doc.prompts[0].body,doc.prompts[0].body]:[]);
  assert.equal(h.calls.toasts.filter(t=>t.level==='success'&&t.message==='已复制，可直接粘贴').length,inputMode==='strict'?2:0);
  assert.equal(h.calls.logs.some(s=>s.includes('"status":"inserted"')),inputMode==='paste');
  assert.equal(h.env.editorText,draft+(inputMode==='paste'?doc.prompts[0].body.repeat(2):''));
  assert.equal(!!h.calls.editorFinds?.length,inputMode==='paste');
  assert.deepEqual(h.disk(),doc);
  await h.api.openManager();const manager=h.panel();
  if(inputMode==='strict'){
    assert.match(manager.control('deliveryMode').state.text,/Codex 严格输入不可用/);
    h.hooks.delay=async ms=>assert.notEqual(ms,4000,'strict Codex refuses before hiding or scheduling calibration');
    await manager.control('calibrate').emit('click');
    assert.equal(manager.state.visible,true);assert.equal(h.api.state().composerSample,null);
    assert.ok(h.calls.toasts.some(t=>t.level==='error'&&t.message?.includes('Codex 输入区尚未资格化')));
  }else assert.match(manager.control('deliveryMode').state.text,/有焦点的目标框.*无输入焦点时复制/);
});

test('real main latches uncertain Codex paste globally and never copies over pending input',async()=>{
  const h=await harness(library(),false);h.installCodexEditor('draft');
  h.hooks.editorPaste=field=>{field.value='partial';throw error('TIMEOUT',{actionState:'unknown'});};
  await h.api.setFollowing(true);await h.api.rebuild();const bar=h.api.bar();
  await bar.click('p0');const keys=h.calls.editorTypes.length,copies=h.calls.copies.length;
  await bar.click('p0');
  assert.equal(keys,1);assert.equal(h.calls.editorTypes.length,keys);assert.equal(h.calls.copies.length,copies);
  assert.equal(h.env.clipboard,undefined);
  assert.ok(h.calls.logs.some(s=>s.startsWith('CODEX_SHORTCUT_INSERT=')&&s.includes('INPUT_BLOCKED')));
  await h.api.openManager();assert.match(h.panel().control('deliveryMode').state.text,/写入已停止/);
});

test('calibration rechecks the model after its delay and refuses a switch to Codex',async()=>{
  const h=await harness(library(),false),config='/virtual/calibration-switch.json';
  const original=clone(h.env.active),next={...codex(),pid:202,handle:502,id:'mac:202:502',
    exePath:'/Applications/ChatGPT.app/Contents/MacOS/ChatGPT'};
  h.files.set(config,JSON.stringify({schemaVersion:1,scopes:[
    {pid:101,exePath:original.exePath,profile:'fixture-editor'},
    {pid:202,exePath:next.exePath,profile:'codex'},
  ],profiles:[{id:'fixture-editor',name:'Synthetic editor',app:{path:original.exePath},
    layout:{sidebarWidth:300,gap:16,top:16,bottom:16,right:16}},
    {id:'codex',name:'Strict Codex',app:{path:next.exePath},inputMode:'strict',
      layout:{sidebarWidth:300,gap:16,top:16,bottom:16,right:16}}]}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
  h.hooks.scoped=scope=>scope.pid===h.env.active.pid?clone(h.env.active):null;
  await h.api.setFollowing(true);await h.api.rebuild();await h.api.openManager();
  h.hooks.calibrate=()=>assert.fail('a switch to Codex must stop before pointer calibration');
  h.hooks.discover=()=>assert.fail('a switch to Codex must stop before discovery');
  h.hooks.delay=async ms=>{if(ms===4000)h.env.active=clone(next);};
  await h.panel().control('calibrate').emit('click');
  assert.equal(h.panel().state.visible,true);assert.equal(h.api.state().composerSample,null);
  assert.equal(h.env.calibrated,undefined);assert.equal(h.calls.inserterOptions.length,0);
  assert.ok(h.calls.toasts.some(t=>t.level==='error'&&t.message?.includes('目标已切换至尚未资格化的 Codex')));
});

test('Codex desktop scoped follow shows the prompt list in its content area without editor qualification',async()=>{
  const h=await harness(library(),false),config='/virtual/codex-scope.json';
  h.env.active={...codex(),title:'ChatGPT',exePath:'/Applications/ChatGPT.app/Contents/MacOS/ChatGPT'};
  h.files.set(config,JSON.stringify({schemaVersion:1,scope:{pid:101,
    exePath:h.env.active.exePath,profile:'codex'}}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
  h.hooks.composer=()=>assert.fail('Showing Codex buttons must not require editor access');
  h.hooks.scoped=scope=>{
    assert.deepEqual(scope,{pid:101,exePath:'/Applications/ChatGPT.app/Contents/MacOS/ChatGPT'});
    return h.env.active?clone(h.env.active):null;
  };
  h.installWatcher();await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar(),anchor=win=>({x:win.x+316,
    y:Math.round(win.y+16+(win.height-32-bar.state.bounds.height)/2)});
  const assertPlacement=()=>{
    assert.equal(bar.state.visible,true);assert.equal(bar.state.onScreen,true);
    const expected=anchor(h.env.active);
    assert.equal(bar.state.bounds.x,expected.x);assert.equal(bar.state.bounds.y,expected.y);
  };
  assert.equal(bar.buttons.size,2);assertPlacement();
  assert.equal(h.watchers.has(101),true);
  assert.equal(h.calls.inserterOptions.length,1);assert.equal(h.calls.discovers.length,0);
  assert.equal(h.calls.inserterOptions[0].editorModel,'codex');
  assert.equal(h.calls.inserterOptions[0].searchDepth,64);
  h.env.active={...h.env.active,x:180,y:140,width:1100,height:850};await h.api.sync();assertPlacement();
  const saved=clone(h.env.active);h.env.active=null;await h.api.sync();assert.equal(bar.state.visible,false);
  h.env.active={...saved,id:'mac:101:502',handle:502,title:'New conversation'};
  await h.api.sync();assertPlacement();
  await h.api.openManager();assert.equal(bar.state.visible,false);
  await h.panel().control('close').emit('click');assertPlacement();
  h.env.active={...h.env.active,width:350};await h.api.sync();assert.equal(bar.state.visible,false);
  h.env.active=saved;await h.api.sync();assertPlacement();
  assert.equal(h.calls.appGets.length,0);assert.equal(h.events.size,0);
  assert.deepEqual(h.disk(),library());
  await h.api.setFollowing(false);assert.equal(h.watchers.size,0);assert.equal(h.timers.size,0);
});

test('explicit scopes isolate saved offsets and resetting one application preserves the other',async()=>{
  const doc=library();doc.settings.offsetX=99;doc.settings.offsetY=88;
  const h=await harness(doc,false),config='/virtual/two-scopes.json';
  const alpha=codex(),beta={...codex(),id:'darwin:202:native:303',pid:202,handle:303,exePath:'/fixture/Beta'};
  h.files.set(config,JSON.stringify({schemaVersion:1,scopes:[
    {pid:101,exePath:'/fixture/Codex',profile:'opencode'},
    {pid:202,exePath:'/fixture/Beta',profile:'beta'}],profiles:[{
      id:'beta',name:'Beta',app:{path:'/fixture/Beta'},layout:{sidebarWidth:0,gap:16,top:16,bottom:16,right:16}}]}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
  const observed=[];h.hooks.scoped=scope=>{observed.push(scope.pid);
    return scope.pid===h.env.active?.pid?clone(h.env.active):null;};
  await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar(),initial=clone(bar.state.bounds);
  assert.equal(initial.x,alpha.x+16,'legacy offset must not leak into OpenCode');
  async function move(dx,dy){
    h.api.allowDrag();bar.state.bounds.x+=dx;bar.state.bounds.y+=dy;
    await h.api.drag({bounds:clone(bar.state.bounds)});
    Array.from(h.timers.values()).at(-1)();await new Promise(resolve=>setImmediate(resolve));
  }
  await move(45,20);const alphaPosition=clone(bar.state.bounds);
  h.env.active=beta;await h.api.sync();assert.equal(bar.state.bounds.x,beta.x+16);
  await move(20,5);await h.api.openManager();await h.panel().control('reset').emit('click');
  await h.panel().control('close').emit('click');assert.equal(bar.state.bounds.x,beta.x+16);
  h.env.active=alpha;await h.api.sync();assert.deepEqual(bar.state.bounds,alphaPosition);
  assert.equal(h.disk().settings.offsetX,99);assert.equal(h.disk().settings.offsetY,88);
  const positions=h.disk().settings.positions;
  assert.deepEqual(positions[JSON.stringify(['opencode','path','/fixture/Codex'])],{offsetX:45,offsetY:20});
  assert.deepEqual(positions[JSON.stringify(['beta','path','/fixture/Beta'])],{offsetX:0,offsetY:0});
  assert.ok(observed.every(pid=>pid===101||pid===202));assert.equal(h.calls.appGets.length,0);assert.equal(h.events.size,0);
  const restarted=await harness(h.disk(),false);
  restarted.files.set(config,h.files.get(config));restarted.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  restarted.hooks.scoped=scope=>scope.pid===101?clone(alpha):null;
  await restarted.api.setFollowing(true);await restarted.api.rebuild();
  assert.deepEqual(restarted.api.bar().state.bounds,alphaPosition);
});

test('application switches during a scoped scan hide the toolbar and never query unconfigured apps',async()=>{
  const h=await harness(library(),false),config='/virtual/race-scopes.json';
  h.files.set(config,JSON.stringify({schemaVersion:1,scopes:[
    {pid:101,exePath:'/fixture/Codex',profile:'opencode'},
    {pid:202,exePath:'/fixture/Other',profile:'other'}],profiles:[{
      id:'other',name:'Other',app:{path:'/fixture/Other'},layout:{sidebarWidth:0,gap:16,top:16,bottom:16,right:16}}]}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;h.hooks.forbidGlobal=true;
  h.hooks.appGet=()=>assert.fail('global App.get');
  let count=0;h.hooks.scoped=scope=>{count++;
    if(scope.pid===101)return clone(codex());
    return {...codex(),id:'darwin:202:native:303',pid:202,handle:303,exePath:'/fixture/Other'};
  };
  await h.api.setFollowing(true);await h.api.rebuild();
  assert.equal(h.api.bar().state.visible,false);assert.ok(count>=2);
  assert.ok(h.calls.logs.some(s=>s.includes('TARGET_CHANGED')));
});

for(const replacement of ['application','window'])
test('calibrated composer expires when switching '+replacement+' instead of hiding the next target',async()=>{
  const h=await harness(library(),false),config='/virtual/calibrated-switch.json';
  const first={...codex(),exePath:'/fixture/OpenCode'},next={...codex(),
    id:'mac:202:502',pid:replacement==='application'?202:101,handle:502,
    exePath:replacement==='application'?'/fixture/Codex':'/fixture/OpenCode'};
  h.env.active=first;
  h.files.set(config,JSON.stringify({schemaVersion:1,scopes:[
    {pid:101,exePath:first.exePath,profile:'opencode'},
    ...(replacement==='application'?[{pid:202,exePath:next.exePath,profile:'codex'}]:[]),
  ]}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;
  h.hooks.scoped=scope=>scope.pid===h.env.active?.pid?clone(h.env.active):null;
  h.hooks.composer=()=>composerTree(h.env.active,650,100);
  await h.api.setFollowing(true);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  await h.panel().control('close').emit('click');
  await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
  assert.ok(h.api.state().composerSample,'initial calibration is active');
  h.env.active=next;await h.api.sync();
  assert.equal(h.api.bar().state.visible,true,'new window must not inherit the old composer tracker');
  assert.equal(h.api.state().composerSample,null);
  assert.equal(h.calls.liveInserterOptions.at(-1).expectedWindow.id,next.id);
});

for(const scoped of [false,true])for(const replacement of ['application','window','title'])
test('a stale OpenCode toolbar click rejects a changed '+replacement+' (scoped '+scoped+')',async()=>{
  const h=await harness(library(),false),config='/virtual/click-switch.json';
  const first={...codex(),exePath:'/Applications/OpenCode.app/Contents/MacOS/OpenCode'};
  const next={...first,id:replacement==='title'?first.id:'mac:202:502',
    handle:replacement==='title'?first.handle:502,title:'Changed conversation',
    pid:replacement==='application'?202:101,
    exePath:replacement==='application'?'/Applications/ChatGPT.app/Contents/MacOS/ChatGPT':first.exePath};
  h.env.active=first;
  if(scoped){
    h.files.set(config,JSON.stringify({schemaVersion:1,scopes:[
      {pid:101,exePath:first.exePath,profile:'opencode'},
      ...(replacement==='application'?[{pid:202,exePath:next.exePath,profile:'codex'}]:[]),
    ]}));
    h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
    h.hooks.forbidGlobal=true;
  }else h.hooks.appGet=({bundleId})=>{
    const pid=bundleId==='ai.opencode.desktop'?101:bundleId==='com.openai.codex'&&replacement==='application'?202:0;
    return pid?{identity:{kind:'bundleId',value:bundleId},pids:[pid],instances:[{pid}]}:null;
  };
  h.hooks.scoped=scope=>scope.pid===h.env.active?.pid?clone(h.env.active):null;
  await h.api.setFollowing(true);await h.api.rebuild();
  assert.equal(h.api.bar().state.visible,true);
  h.env.active=next;
  await h.api.bar().click('p0');
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,[]);
  assert.ok(h.calls.logs.some(s=>s.includes('"code":"TARGET_CHANGED"')&&s.includes('"actionState":"not_started"')));
  await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
  h.hooks.insert=()=>{
    const options=h.calls.liveInserterOptions.at(-1);
    assert.equal(options.expectedWindow.id,next.id);
    assert.equal(options.expectedWindow.title,next.title);
    assert.equal(options.editorModel,replacement==='application'?'codex':'opencode');
    return {status:'inserted',verified:true,actionState:'acknowledged'};
  };
  await h.api.bar().click('p0');
  assert.ok(h.calls.logs.some(s=>s.startsWith('CODEX_SHORTCUT_INSERT=')&&s.includes('"status":"inserted"')));
  assert.deepEqual(h.calls.copies,[]);
});

for(const scoped of [false,true])
test('three simultaneous apps and two windows each route real insertion independently, scoped '+scoped,async()=>{
  const h=await harness(library(),false,undefined,undefined,{OPENDESK_SHORTCUTS_INPUT_METHOD:'type'}),apps=[
    {model:'codex',bundleId:'com.openai.codex',path:'/Applications/ChatGPT.app/Contents/MacOS/ChatGPT'},
    {model:'claude-code',bundleId:'com.anthropic.claudefordesktop',path:'/Applications/Claude.app/Contents/MacOS/Claude'},
    {model:'opencode',bundleId:'ai.opencode.desktop',path:'/Applications/OpenCode.app/Contents/MacOS/OpenCode'},
  ];
  const windows=apps.flatMap((app,index)=>[0,1].map(n=>({...codex(),
    id:'mac:'+index+':'+n,pid:101+index,handle:501+index*2+n,exePath:app.path,
    title:'Same title',x:100+index*100,model:app.model})));
  const original=new Map(windows.map(win=>[win.id,'原稿 '+win.id+' 😀 ']));
  const {editors,refs}=h.installEditors(windows);
  h.env.active=windows[0];
  h.hooks.scoped=scope=>scope.pid===h.env.active?.pid?clone(h.env.active):null;
  h.hooks.composer=options=>{
    assert.equal(options.within.id,h.env.active.id);
    assert.equal(h.env.active.model,'claude-code');return claudeCodeTree(h.env.active);
  };
  if(scoped){
    const config='/virtual/three-apps.json';
    h.files.set(config,JSON.stringify({schemaVersion:1,scopes:apps.map((app,i)=>({
      pid:101+i,exePath:app.path,profile:app.model}))}));
    h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;h.hooks.forbidGlobal=true;
    h.hooks.appGet=()=>assert.fail('scoped mode cannot query other apps');
  }else h.hooks.appGet=app=>{
    const index=apps.findIndex(item=>item.bundleId===app.bundleId);
    return index<0?null:{identity:{kind:'bundleId',value:app.bundleId},pids:[101+index],instances:[{pid:101+index}]};
  };
  await h.api.setFollowing(true);await h.api.rebuild();const bar=h.api.bar();
  const counts=new Map();
  // Route through each window only after the toolbar has confirmed its position.
  for(const win of [...windows,windows[0],windows[2],windows[4]]){
    h.env.active=win;
    await h.api.sync();
    await bar.click('p0');await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
    counts.set(win.id,(counts.get(win.id)||0)+1);
    assert.equal(bar.state.visible,true);
    for(const candidate of windows)
      assert.equal(editors.get(candidate.id).body,original.get(candidate.id)+prompt.body.repeat(counts.get(candidate.id)||0));
    assert.ok(h.calls.multiFinds.filter(c=>c.id===win.id).every(c=>c.depth===(win.model==='opencode'?24:64)));
  }
  assert.deepEqual(h.calls.multiPastes,[...windows,windows[0],windows[2],windows[4]].map(win=>win.id));
  const pastes=h.calls.multiPastes.length;
  h.env.active={...windows[0],id:'unrelated',pid:999,handle:999,exePath:'/fixture/Other'};
  await bar.click('p0');
  assert.equal(h.calls.multiPastes.length,pastes,'unconfigured foreground must never receive input');
  assert.ok(h.calls.logs.some(s=>s.includes('NO_CURRENT_TARGET')));
  assert.deepEqual(h.disk(),library());assert.equal(h.api.bar(),bar);
  await h.api.setFollowing(false);await new Promise(resolve=>setImmediate(resolve));
  assert.ok(Array.from(refs.values()).every(ref=>ref.released),'all window-bound refs released');
});

test('foreground reselection errors preserve the clipboard and do not latch later paste input',async()=>{
  const h=await harness(library(),false,undefined,undefined,{OPENDESK_SHORTCUTS_INPUT_METHOD:'paste'}),config='/virtual/reselection-error.json';
  h.files.set(config,JSON.stringify({schemaVersion:1,scope:{pid:101,exePath:codex().exePath,profile:'codex'}}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  await h.api.setFollowing(true);await h.api.rebuild();
  h.hooks.scoped=()=>{throw error('TIMEOUT');};await h.api.bar().click('p0');
  assert.deepEqual(h.calls.inserts,[]);assert.deepEqual(h.calls.copies,[]);
  assert.ok(h.calls.logs.some(s=>s.includes('"code":"TIMEOUT","actionState":"not_started"')));
  delete h.hooks.scoped;
  h.hooks.insert=()=>({status:'inserted',verified:true,actionState:'acknowledged'});
  await h.api.bar().click('p0');assert.equal(h.calls.inserts.length,1);
  assert.equal(h.calls.liveInserterOptions.at(-1).inputMethod,'paste');
});

test('automatic app qualification completing after follow is disabled cannot revive a cached target',async()=>{
  const h=await harness(library(),false);
  h.env.active={...codex(),exePath:'/Applications/Claude.app/Contents/MacOS/Claude'};
  h.env.applications=[{bundleId:'com.anthropic.claudefordesktop'}];
  h.env.group={identity:{kind:'bundleId',value:'com.anthropic.claudefordesktop'},pids:[101],instances:[{pid:101}]};
  const win=clone(h.env.active);let enter,release;
  const ready=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);
  h.hooks.composer=async()=>{enter();await held;return claudeCodeTree(win);};
  const pending=h.api.codexWindow();await ready;
  await h.api.setFollowing(false);release();
  assert.equal(await pending,null);assert.equal(h.api.state().codeScene,null);
  assert.equal(h.api.state().following,false);
});

test('follow startup waits for first native toolbar without showing over an unavailable target',async()=>{
  const h=await harness(library(),true);h.env.active=null;
  await h.api.rebuild();const bar=h.api.bar();delete bar.state.nativeWindowId;
  let delayed=0,waited=0,release;
  const waiting=new Promise(resolve=>{release=resolve;});
  h.hooks.delay=async ms=>{
    assert.equal(ms,250);assert.equal(bar.state.visible,false);delayed++;
    bar.state.nativeWindowId=999;
  };
  h.hooks.waitUntilClosed=async panel=>{
    assert.equal(panel,bar);assert.equal(bar.state.nativeWindowId,999);waited++;release();
    await panel.click('settings');await h.panel().control('quit').emit('click');
  };
  const running=h.api.main(true);await waiting;await running;
  assert.equal(delayed,1);assert.equal(waited,1);
});


function claudeCodeTree(win, code=true, session='Session - Claude Code') {
  const bounds=(x,y,width,height)=>({x,y,width,height,coordinateSpace:'screen'});
  const node=(role,name,extra={},children=[])=>({role,name,...extra,children});
  return {complete:true,truncated:false,root:node('window','Claude',{},[
    node('group',session,{nativeRole:'AXWebArea'},[
      node('unknown',code?'Claude Code':'Claude',{nativeRole:'AXHeading'}),
      node('group','Primary pane',{bounds:bounds(win.x+288,win.y,win.width-288,win.height)},[
        node('checkbox','Terminal',{enabled:true}),node('checkbox','Files',{enabled:true}),
        node('textField','Prompt',{nativeRole:'AXTextArea',enabled:true,
          bounds:bounds(win.x+320,win.y+win.height-90,win.width-360,60)})])])])};
}
async function claudeHarness() {
  const h=await harness(library(),false),config='/virtual/claude-scope.json';
  h.env.active={...codex(),title:'Claude',exePath:'/Applications/Claude.app/Contents/MacOS/Claude'};
  h.files.set(config,JSON.stringify({schemaVersion:1,scope:{pid:101,
    exePath:h.env.active.exePath,profile:'claude-code'}}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
  h.hooks.scoped=scope=>scope.pid===h.env.active?.pid?clone(h.env.active):null;
  h.hooks.composer=options=>{assert.equal(options.maxDepth,64);return claudeCodeTree(h.env.active);};
  await h.api.setFollowing(true);await h.api.rebuild();
  return h;
}
async function macMenuClaudeHarness(){
  const h=await harness(library(),null,undefined,undefined,{}, {hostManaged:true});
  h.env.active={...codex(),title:'Claude',exePath:'/Applications/Claude.app/Contents/MacOS/Claude'};
  h.env.applications=[{bundleId:'com.anthropic.claudefordesktop'}];
  h.env.group={identity:{kind:'bundleId',value:'com.anthropic.claudefordesktop'},pids:[h.env.active.pid]};
  h.hooks.windowPlatform='darwin';h.hooks.scoped=()=>clone(h.env.active);
  h.hooks.composer=()=>claudeCodeTree(h.env.active);
  await h.api.main();
  assert.equal(h.api.bar().state.visible,true);
  return h;
}
test('Claude Code scene controls visibility and uses the measured pane above the composer',async()=>{
  const h=await claudeHarness(),bar=h.api.bar(),win=h.env.active;
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x,win.x+304);
  assert.ok(bar.state.bounds.y+bar.state.bounds.height<=win.y+win.height-102);
  h.hooks.composer=()=>claudeCodeTree(win,false);await h.api.sync();
  assert.equal(bar.state.visible,false,'Cowork/Chat must not reuse the Code editor');
  h.hooks.composer=()=>({...claudeCodeTree(win),complete:false,truncated:true});await h.api.sync();
  assert.equal(bar.state.visible,false,'incomplete native trees must remain hidden');
  h.hooks.composer=()=>claudeCodeTree(win,true,'Replacement - Claude Code');await h.api.sync();
  assert.equal(bar.state.visible,true);
  h.env.active=null;await h.api.sync();assert.equal(bar.state.visible,false);
  assert.equal(h.calls.appGets.length,0);assert.equal(h.calls.current.length,0);assert.equal(h.events.size,0);
});
test('Claude paste bypasses redundant discovery and keeps a fresh scene gate',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();
  await bar.buttons.get('p0').callback();await bar.buttons.get('p0').callback();
  assert.equal(h.calls.discovers.length,0);
  assert.ok(h.calls.inserterOptions.every(x=>x.searchDepth===64&&x.editorSelector.name==='Prompt'));
  assert.ok(h.calls.inserterOptions.every(x=>x.inputMode==='paste'));
  assert.ok(h.calls.inserterOptions.every(x=>x.editorModel==='claude-code'));
  const inserted=h.calls.inserts.length;
  const options=h.calls.liveInserterOptions.at(-1);
  h.hooks.insert=async()=>{
    h.hooks.composer=()=>claudeCodeTree(h.env.active,false);
    await options.verifyContext();
    assert.fail('changed Code scene must reject');
  };
  await bar.buttons.get('p0').callback();
  assert.equal(h.calls.inserts.length,inserted+1);
  assert.ok(h.calls.logs.some(s=>s.includes('SCENE_CHANGED')));
});

test('configured strict policy is forwarded without accidentally enabling paste',async()=>{
  const h=await harness(library(),false),config='/virtual/strict-target.json';
  h.files.set(config,JSON.stringify({schemaVersion:1,profiles:[{
    id:'strict-target',name:'Strict',app:{bundleId:'com.openai.codex'},
    layout:{sidebarWidth:300,gap:16,top:16,bottom:16,right:16},inputMode:'strict',
    editorSelector:{role:'textField',identifier:'fixture-composer'},
  }]}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  await h.api.setFollowing(true);await h.api.rebuild();
  await h.api.bar().buttons.get('p0').callback();
  assert.equal(h.calls.inserterOptions.length,1);
  assert.equal(h.calls.inserterOptions[0].inputMode,'strict');
});
test('Claude read-only check uses its qualified deep selector instead of pointer calibration',async()=>{
  const h=await claudeHarness();
  h.hooks.calibrate=()=>assert.fail('Claude must not use shallow pointer calibration');
  await h.api.openManager();await h.panel().control('calibrate').emit('click');
  assert.equal(h.calls.discovers.length,1);
  assert.equal(h.calls.discovers[0].maxDepth,64);
  assert.equal(h.calls.discovers[0].editorSelector.name,'Prompt');
  assert.equal(h.api.bar().state.visible,true);
  assert.ok(h.calls.toasts.some(t=>t.message?.includes('目标框有焦点时才会写入')||t.text?.includes('目标框有焦点时才会写入')));
});


test('custom Claude descriptors use the scene-measured Prompt selector',async()=>{
  for(const editorSelector of [undefined,{role:'textField',name:'Other field'}]){
    const h=await harness(library(),false),config='/virtual/custom-claude.json';
    h.env.active={...codex(),exePath:'/Applications/Claude.app/Contents/MacOS/Claude'};
    h.files.set(config,JSON.stringify({schemaVersion:1,
      scope:{pid:101,exePath:h.env.active.exePath,profile:'desktop'},profiles:[{
        id:'desktop',name:'Claude',app:{path:'/Applications/Claude.app'},
        layout:{sidebarWidth:0,gap:16,top:16,bottom:16,right:16},editorSelector}]}));
    h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
    h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
    h.hooks.scoped=()=>clone(h.env.active);h.hooks.composer=()=>claudeCodeTree(h.env.active);
    await h.api.setFollowing(true);await h.api.rebuild();await h.api.bar().buttons.get('p0').callback();
    assert.equal(h.calls.discovers.length,1);assert.equal(h.calls.discovers[0].editorSelector.name,'Prompt');
  }
});


test('Claude toolbar recovers at the same position after a transient scene read fails',async()=>{
  const h=await claudeHarness(),bar=h.api.bar(),position=clone(bar.state.bounds);let reads=0;
  h.hooks.composer=()=>{if(++reads===1)throw error('STALE_TARGET');return claudeCodeTree(h.env.active);};
  await h.api.sync();assert.equal(bar.state.visible,false);
  h.hooks.composer=()=>claudeCodeTree(h.env.active);await h.api.sync();
  assert.equal(bar.state.visible,true);assert.deepEqual(bar.state.bounds,position);
});
test('scoped poll coalesces while a deep scene observation is running',async()=>{
  const h=await claudeHarness();let entered,release,reads=0,measurements=0;
  const ready=new Promise(resolve=>{entered=resolve;});
  const held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async options=>{reads++;if(options.properties.includes('bounds'))measurements++;
    entered();await held;return claudeCodeTree(h.env.active);};
  const pending=h.api.sync();await ready;
  assert.equal(h.timers.size,1);
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);
  await callback();release();await pending;
  assert.equal(reads,2,'measurement plus final complete structure check; guard queues neither');
  assert.equal(measurements,1,'only one complete geometry measurement per sync');
  assert.equal(h.api.bar().state.visible,true);
});

test('an unchanged scoped guard skips deep scene reads and native visibility mutations',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();let reads=0;
  h.hooks.composer=()=>{reads++;return claudeCodeTree(h.env.active);};
  const hides=h.calls.hides.length,moves=h.calls.moves.length;
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,0,'unchanged guard must not rescan the complete scene');
  assert.equal(h.calls.hides.length,hides);assert.equal(h.calls.moves.length,moves);
  assert.equal(bar.state.visible,true);
});

test('an unchanged absent target keeps only its guard instead of restarting hidden-toolbar retries',async()=>{
  const h=await claudeHarness();h.env.active=null;
  await h.api.sync();
  // Exhaust the existing bounded focus-transition retries before measuring the
  // steady absent state; the 250ms foreground guard must remain alive.
  for(let i=0;i<2;i++){
    const [id,callback]=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===40);
    h.timers.delete(id);await callback();
  }
  assert.equal(h.timers.size,1);let reads=0;
  h.hooks.scoped=()=>{reads++;return null;};
  for(let i=0;i<4;i++){
    const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.timers.size,1,'an absent target must not restart the two short retries');
  }
  assert.equal(reads,4);assert.equal(h.api.bar().state.visible,false);
  h.env.active={...codex(),exePath:'/Applications/Claude.app/Contents/MacOS/Claude'};
  h.hooks.scoped=()=>clone(h.env.active);
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.api.bar().state.visible,true,'returning target must still receive fresh qualification');
});

test('a visible qualified window translation moves without hiding or repeating scene qualification',async()=>{
  const h=await claudeHarness(),bar=h.api.bar(),before=clone(bar.state.bounds);let reads=0;
  h.hooks.composer=()=>{reads++;return claudeCodeTree(h.env.active);};
  const hides=h.calls.hides.length;h.env.active.x+=40;h.env.active.y+=20;
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,0);assert.equal(h.calls.hides.length,hides);
  assert.equal(bar.state.bounds.x,before.x+40);assert.equal(bar.state.bounds.y,before.y+20);
  assert.equal(bar.state.visible,true);
});

test('a scoped guard recovers a missing visible toolbar with fresh scene evidence',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();let reads=0;
  bar.state.visible=false;bar.state.onScreen=false;
  h.hooks.composer=()=>{reads++;return claudeCodeTree(h.env.active);};
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(reads>=2);assert.equal(bar.state.visible,true);
});

test('recovery consumes its scoped guard sample once and retains both presentation rechecks',async()=>{
  const h=await harness(library(),false),config='/virtual/guard-sample.json';
  h.files.set(config,JSON.stringify({schemaVersion:1,scope:{pid:101,exePath:'/fixture/Codex',profile:'opencode'}}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar();bar.state.visible=false;bar.state.onScreen=false;let reads=0;
  h.hooks.scoped=()=>{reads++;return clone(h.env.active);};
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,3,'one guard observation plus pre/post presentation exact reads');
  assert.equal(bar.state.visible,true);
});

test('native activation hints wake immediately and unchanged activation does not rescan or hide',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  assert.equal(h.watchers.size,1);let reads=0;
  h.hooks.composer=()=>{reads++;return claudeCodeTree(h.env.active);};
  const hides=h.calls.hides.length;
  for(let i=0;i<5;i++)h.watchers.get(101)({reasons:['app-active-changed'],active:true});
  assert.equal(h.timers.size,1);const [id,callback]=h.timers.entries().next().value;
  assert.equal(h.timerDelays.get(id),0);h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,0);assert.equal(h.calls.hides.length,hides);
  await h.api.setFollowing(false);assert.equal(h.watchers.size,0);assert.equal(h.timers.size,0);
});

test('capability and repeated activation hints do not add another scan behind an in-flight guard',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.scoped=async()=>{enter();await held;return clone(h.env.active);};
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);
  const pending=callback();await ready;
  h.watchers.get(101)({reasons:['capabilities-changed'],active:true});
  h.watchers.get(101)({reasons:['app-active-changed','capabilities-changed'],active:true});
  release();await pending;
  assert.equal(h.timers.size,1);
  const next=h.timers.keys().next().value;
  assert.equal(h.timerDelays.get(next),250,'fresh in-flight observation already covers these hints');
  assert.equal(h.api.bar().state.visible,true);
});

test('a mixed capability/deactivation hint still invalidates and wakes an in-flight guard',async()=>{
  const h=await claudeHarness();h.installWatcher();
  await h.api.setFollowing(true);
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  const stale=clone(h.env.active);
  h.hooks.scoped=async()=>{enter();await held;return stale;};
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);
  const pending=callback();await ready;h.env.active=null;
  h.watchers.get(101)({reasons:['capabilities-changed','app-deactivated'],active:false});
  assert.equal(h.api.bar().state.visible,false);
  release();await pending;
  const next=h.timers.keys().next().value;
  assert.equal(h.timerDelays.get(next),0,'deactivation must retain the immediate follow-up query');
  assert.equal(h.api.bar().state.visible,false,'late pre-deactivation observation must not show');
});

test('native deactivation invalidates a blocked scene immediately and drops the late result',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar(),old=clone(h.env.active);let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async()=>{enter();await held;return claudeCodeTree(old);};
  const pending=h.api.sync();await ready;h.env.active=null;
  h.watchers.get(101)({reasons:['app-active-changed'],active:false});
  assert.equal(bar.state.visible,false,'KVO hint must hide before AX completion');
  release();await pending;assert.equal(bar.state.visible,false);
});

test('coalesced native focus changes revalidate the same window without flashing',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const hides=h.calls.hides.length;let reads=0,shows=0;
  h.hooks.composer=()=>{reads++;return claudeCodeTree(h.env.active);};
  h.hooks.show=()=>{shows++;};
  h.watchers.get(101)({reasons:['app-active-changed','focused-window-changed'],active:true});
  assert.equal(h.api.bar().state.visible,true,'a focus hint does not prove the window changed');
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(reads>=2,'focus changes still require complete fresh scene checks');
  assert.equal(h.calls.hides.length,hides);assert.equal(shows,0);
  assert.equal(h.api.bar().state.visible,true);
});

test('focus and layout hints during a prompt click keep the bar visible and defer deep reads',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar(),hides=h.calls.hides.length;let enter,release,reads=0,shows=0;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=()=>{reads++;return claudeCodeTree(h.env.active);};
  h.hooks.show=()=>{shows++;};
  h.hooks.insert=async()=>{enter();await held;return {status:'inserted',verified:true,actionState:'acknowledged'};};
  const pending=bar.click('p0');await ready;
  for(const reason of ['focused-ui-element-changed','layout-changed','focused-window-changed']){
    h.watchers.get(101)({reasons:[reason],active:true});
    assert.equal(bar.state.visible,true,'the nonactivating bar must stay visible during input');
    const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  }
  assert.equal(reads,0,'input owns editor reads while the foreground guard remains active');
  release();await pending;await new Promise(resolve=>setImmediate(resolve));
  assert.ok(reads>=2);assert.equal(h.calls.hides.length,hides);assert.equal(shows,0);
  assert.equal(bar.state.visible,true);
});

test('a focus hint hides an actual replacement before its slow scene read',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar();let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.env.active={...h.env.active,id:'mac:101:502',handle:502};
  h.hooks.composer=async()=>{enter();await held;return claudeCodeTree(h.env.active);};
  h.watchers.get(101)({reasons:['focused-window-changed'],active:true});
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();await ready;
  assert.equal(bar.state.visible,false,'fresh native identity replacement must hide before qualification');
  release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,true);
});

test('default focus observation hides the old toolbar while an earlier scene read is held',async()=>{
  const h=await harness(library(),false),bundleId='com.anthropic.claudefordesktop';
  h.env.active={...codex(),title:'Claude',exePath:'/Applications/Claude.app/Contents/MacOS/Claude'};
  h.env.applications=[{bundleId}];
  h.env.group={identity:{kind:'bundleId',value:bundleId},pids:[101],instances:[{pid:101}]};
  h.hooks.scoped=scope=>scope.pid===h.env.active?.pid&&scope.exePath===h.env.active.exePath?clone(h.env.active):null;
  h.hooks.composer=()=>claudeCodeTree(h.env.active);
  await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar(),old=clone(h.env.active);
  assert.equal(bar.state.visible,true);
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async()=>{enter();await held;return claudeCodeTree(old);};
  const pending=h.api.sync();await ready;
  h.env.active={...codex(),pid:303,handle:903,id:'mac:303:903',exePath:'/fixture/Unrelated'};
  await h.events.get('window.focused')[0]({data:{window:old}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,false,'authoritative focus change must not wait for scene qualification');
  release();await pending;
  assert.equal(bar.state.visible,false,'late scene cannot restore the old toolbar');
});

test('a burst of native move hints retains the first pending frame deadline',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const notify=h.watchers.get(101);
  notify({reasons:['window-moved'],active:true,sequence:1});
  const next=h.timers.keys().next().value;
  assert.equal(h.timerDelays.get(next),16);
  for(let sequence=2;sequence<=12;sequence++)notify({reasons:['window-moved'],active:true,sequence});
  assert.deepEqual(Array.from(h.timers.keys()),[next],'ongoing drag must not postpone the frame indefinitely');
});

test('superseded native hints cannot hide a newer verified toolbar',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const notify=h.watchers.get(101),bar=h.api.bar(),hides=h.calls.hides.length;
  notify({reasons:['app-activated'],active:true,sequence:10});
  notify({reasons:['app-deactivated'],active:false,sequence:9});
  notify({reasons:['app-deactivated'],active:false,sequence:10});
  assert.equal(bar.state.visible,true);assert.equal(h.calls.hides.length,hides);
});

test('an expired explicit process scope does not bind a recycled PID at the same executable',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar();
  h.watchers.get(101)({reasons:['target-invalidated'],active:false,sequence:1});
  h.env.active={...h.env.active,id:'mac:101:608',handle:608};
  await h.api.sync();
  assert.equal(bar.state.visible,false);
  await h.api.setFollowing(true);
  assert.equal(bar.state.visible,true,'explicit scope reload permits a fresh observation');
});

test('a native show that settles after a default focus loss cannot restore the old toolbar',async()=>{
  const h=await harness();await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar();
  bar.state.visible=bar.state.onScreen=false;
  let entered,release;
  const ready=new Promise(resolve=>{entered=resolve;}),held=new Promise(resolve=>{release=resolve;});
  const nativeShow=bar.show;
  bar.show=async()=>{entered();await held;return nativeShow();};
  const pending=h.api.sync();await ready;
  h.env.active=null;
  await h.events.get('window.focused')[0]({});
  assert.equal(bar.state.visible,false);
  release();await pending;
  assert.equal(bar.state.visible,false,'visibility must be reconciled after the older command settles');
});

test('a layout hint rejects a changed Code page and does not reuse a held scene result',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar(),old=clone(h.env.active);let enter,release,first=true;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async()=>{if(first){first=false;enter();await held;return claudeCodeTree(old);}
    return claudeCodeTree(h.env.active,false);};
  const pending=h.api.sync();await ready;
  h.watchers.get(101)({reasons:['layout-changed'],active:true});
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  release();await pending;
  assert.equal(bar.state.visible,false,'a late valid tree cannot restore the now-invalid page');
});

test('a merged deactivate/reactivate hint still hides immediately during a prompt click',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar();let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.insert=async()=>{enter();await held;return {status:'blocked',code:'TARGET_CHANGED',actionState:'unknown'};};
  const pending=bar.click('p0');await ready;h.env.active=null;
  h.watchers.get(101)({reasons:['app-deactivated','app-activated','focused-ui-element-changed'],active:true});
  assert.equal(bar.state.visible,false,'merged loss must not be mistaken for a harmless focus hint');
  release();await pending;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,false);assert.equal(h.calls.inserts.length,1);
});

test('a soft hint during native show never performs expired hide cleanup or restarts show',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar();bar.state.visible=false;bar.state.onScreen=false;
  const hides=h.calls.hides.length;let shows=0;
  h.hooks.show=()=>{shows++;h.watchers.get(101)({reasons:['focused-ui-element-changed'],active:true});};
  await h.api.sync();
  assert.equal(shows,1);assert.equal(h.calls.hides.length,hides);
  assert.equal(bar.state.visible,true);
  assert.equal(h.api.state().sceneVersion,h.api.state().sceneVerifiedVersion);
});

test('input fences a held scene candidate and preserves the confirmed scene until input finishes',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const bar=h.api.bar(),signature=h.api.state().codeScene.signature,hides=h.calls.hides.length;
  let enter,release,inputEnter,inputRelease,first=true;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  const inputReady=new Promise(resolve=>{inputEnter=resolve;}),inputHeld=new Promise(resolve=>{inputRelease=resolve;});
  h.hooks.composer=async()=>{if(first){first=false;enter();await held;
    return claudeCodeTree(h.env.active,true,'Stale candidate - Claude Code');}
    return claudeCodeTree(h.env.active);};
  const pending=h.api.sync();await ready;
  assert.equal(h.api.state().codeScene.signature,signature,'qualification is a local candidate');
  h.hooks.insert=async()=>{inputEnter();await inputHeld;return {status:'inserted',verified:true,actionState:'acknowledged'};};
  const insertion=bar.click('p0');await inputReady;
  release();await pending;
  assert.equal(h.api.state().codeScene.signature,signature,'an older candidate cannot replace the input binding');
  assert.equal(bar.state.visible,true);assert.equal(h.calls.hides.length,hides);
  assert.notEqual(h.api.state().sceneVersion,h.api.state().sceneVerifiedVersion,'input deferral does not acknowledge a scene');
  inputRelease();await insertion;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.api.state().sceneVersion,h.api.state().sceneVerifiedVersion);
  assert.equal(h.api.state().codeScene.signature,signature);
});

test('soft hints during a held guard preserve dirty work until the latest full qualification completes',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const verifiedAt=h.api.state().sceneVerifiedAt;h.env.now=verifiedAt+50;
  let enter,release,reads=0,first=true;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.scoped=async()=>{if(first){first=false;enter();await held;}return clone(h.env.active);};
  h.hooks.composer=()=>{reads++;return claudeCodeTree(h.env.active);};
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);const guard=callback();await ready;
  for(let i=0;i<8;i++)h.watchers.get(101)({reasons:['focused-ui-element-changed','layout-changed'],active:true});
  assert.equal(h.api.state().sceneVerifiedAt,verifiedAt);
  assert.notEqual(h.api.state().sceneVersion,h.api.state().sceneVerifiedVersion);
  release();await guard;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,2,'one current complete qualification covers the coalesced hints');
  assert.equal(h.api.state().sceneVersion,h.api.state().sceneVerifiedVersion);
  assert.equal(h.api.state().sceneVerifiedAt,h.env.now);
  h.env.now+=1001;const [next,tick]=h.timers.entries().next().value;h.timers.delete(next);await tick();
  await new Promise(resolve=>setImmediate(resolve));assert.equal(reads,4,'the no-notification periodic scene guard still runs');
});

test('a late scene error cannot clear a newer detached visibility owner',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async()=>{enter();await held;throw error('TIMEOUT');};
  const pending=h.api.sync();await ready;await h.api.setFollowing(false);
  const hides=h.calls.hides.length;release();await pending;
  assert.equal(bar.state.visible,true);assert.equal(h.calls.hides.length,hides);
});

test('a late native show completion cannot hide a newer detached visibility owner',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();bar.state.visible=false;bar.state.onScreen=false;
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.show=async()=>{enter();await held;};
  const pending=h.api.sync();await ready;await h.api.setFollowing(false);
  const hides=h.calls.hides.length;release();await pending;
  assert.equal(bar.state.visible,true);assert.equal(h.calls.hides.length,hides);
});

test('manager cannot become visible ahead of an outstanding toolbar show',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();bar.state.visible=false;bar.state.onScreen=false;
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.beforeShow=async panel=>{if(panel===bar){enter();await held;}};
  h.hooks.show=panel=>{if(panel!==bar)assert.equal(bar.state.visible,false,'manager presentation must follow the last toolbar hide');};
  const placement=h.api.sync();await ready;
  const manager=h.api.openManager();await new Promise(resolve=>setImmediate(resolve));
  const managerWonEarly=h.api.manager()?.state.visible===true;
  release();await Promise.all([placement,manager]);
  assert.equal(managerWonEarly,false);
  assert.equal(h.api.manager().state.visible,true);assert.equal(bar.state.visible,false);
});

for(const scoped of [false,true])test((scoped?'scoped':'default')+' identity observation bypasses a held translation',async()=>{
  const h=scoped?await claudeHarness():await harness(library(),false);
  if(!scoped){await h.api.setFollowing(true);await h.api.rebuild();}
  const bar=h.api.bar();assert.equal(bar.state.visible,true);
  let enter,release,first=true;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.move=async(panel,x,y)=>{if(first){first=false;enter();await held;}
    Object.assign(panel.state.bounds,{x,y});};
  const guard=()=>{const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);return callback();};
  const event=type=>Promise.all(h.events.get(type).map(handler=>handler({})));
  h.env.active.x+=40;
  const movement=scoped?guard():event('window.moved');await ready;
  h.env.active={...h.env.active,id:'mac:101:502',handle:502,x:h.env.active.x+150};
  const switched=scoped?guard():event('window.focused');
  await new Promise(resolve=>setImmediate(resolve));
  const hiddenBeforeOldMoveReturns=!bar.state.visible;
  release();await Promise.all([movement,switched]);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(hiddenBeforeOldMoveReturns,true,'the old frame stays hidden while the stale native mutation settles');
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x,h.env.active.x+(scoped?304:316));
});

test('default guard hides a followed toolbar when polling Events emits no focus-loss hint',async()=>{
  const h=await harness(library(),false);await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar();assert.equal(bar.state.visible,true);
  const timer=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===250);
  assert.ok(timer,'a bounded independent guard must exist');
  h.env.active=null;
  h.timers.delete(timer[0]);await timer[1]();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,false);
});

test('default follow recovers from an absent target without waiting for an Events hint',async()=>{
  const h=await harness(library(),false),target=clone(h.env.active);
  h.env.active=null;
  await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar();assert.equal(bar.state.visible,false);
  h.env.active=target;
  const [id,fn]=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===250);
  h.timers.delete(id);await fn();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,true,'an independent guard must find a new target even while hidden');
});

for(const scoped of [false,true])test((scoped?'scoped':'default')+' stalled foreground read expires the bound frame',async()=>{
  const h=scoped?await claudeHarness():await harness(library(),false);
  if(!scoped){await h.api.setFollowing(true);await h.api.rebuild();}
  const bar=h.api.bar(),tick=ms=>{
    const [id,fn]=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===ms);
    h.timers.delete(id);return fn();
  };
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  const old=clone(h.env.active);
  h.hooks[scoped?'scoped':'active']=async()=>{enter();await held;return old;};
  const read=tick(250);await ready;
  await tick(scoped?600:400);
  assert.equal(bar.state.visible,false);
  release();await read;
  assert.equal(bar.state.visible,false,'an expired snapshot cannot reattach the frame');
});

for(const scoped of [false,true])test((scoped?'scoped':'default')+' foreground timeout admits a fresh observation before the old read returns',async()=>{
  const h=scoped?await claudeHarness():await harness(library(),false);
  if(!scoped){await h.api.setFollowing(true);await h.api.rebuild();}
  const tick=ms=>{
    const entry=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===ms);
    if(!entry)return;
    const [id,fn]=entry;h.timers.delete(id);return fn();
  };
  const bar=h.api.bar(),old=clone(h.env.active);
  let enter,release,first=true;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks[scoped?'scoped':'active']=async()=>{
    if(first){first=false;enter();await held;return old;}
    return clone(h.env.active);
  };
  const read=tick(250);await ready;
  await tick(scoped?600:400);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,false);
  h.env.active={...old,id:'mac:101:502',handle:502,x:old.x+180};
  await tick(250);await new Promise(resolve=>setImmediate(resolve));
  const visibleBeforeRelease=bar.state.visible;
  const xBeforeRelease=bar.state.bounds.x;
  release();await read;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(visibleBeforeRelease,true,'a still-running old read must not block recovery');
  assert.equal(xBeforeRelease,h.env.active.x+(scoped?304:316));
  assert.equal(bar.state.bounds.x,xBeforeRelease,'late completion cannot restore the old window');
});

test('foreground watchdog does not build a queue of native reads during an extended stall',async()=>{
  const h=await harness(library(),false);
  await h.api.setFollowing(true);await h.api.rebuild();
  const tick=ms=>{
    const entry=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===ms);
    if(!entry)return;
    const [id,fn]=entry;h.timers.delete(id);return fn();
  };
  const bar=h.api.bar(),old=clone(h.env.active),releases=[];
  h.hooks.active=()=>new Promise(resolve=>releases.push(resolve));
  const held=[];
  for(let i=0;i<4;i++){
    held.push(tick(250));
    await tick(400);await new Promise(resolve=>setImmediate(resolve));
  }
  assert.equal(releases.length,2,'bound uncancellable native reads across watchdog timeouts');
  assert.equal(bar.state.visible,false);
  h.env.active={...old,id:'mac:101:502',handle:502,x:old.x+180};
  delete h.hooks.active;
  releases[0](old);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.bounds.x,h.env.active.x+316);
  assert.equal(bar.state.visible,true);
  releases[1](old);await Promise.all(held);
});

test('an aging Code scene does not block the first pure translation',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();
  const before=clone(bar.state.bounds),hides=h.calls.hides.length;
  h.env.now=h.api.state().sceneVerifiedAt+1001;h.env.active.x+=40;
  let enter,release;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  h.hooks.composer=async()=>{enter();await held;return claudeCodeTree(h.env.active);};
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();await ready;
  assert.equal(bar.state.visible,true);assert.equal(bar.state.bounds.x,before.x+40);
  assert.equal(h.calls.hides.length,hides);
  release();await new Promise(resolve=>setImmediate(resolve));
});

test('a stalled scoped host state read does not stop foreground loss checks',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();
  const tick=()=>{
    const entry=Array.from(h.timers).find(([id])=>h.timerDelays.get(id)===250);
    if(!entry)return;
    h.timers.delete(entry[0]);return entry[1]();
  };
  const getState=bar.getState;
  let enter,release,first=true;
  const ready=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
  bar.getState=async()=>{if(first){first=false;enter();await held;}return getState();};
  const stalled=tick();await ready;
  h.env.active=null;
  await tick();await new Promise(resolve=>setImmediate(resolve));
  const hiddenBeforeRelease=!bar.state.visible;
  release();await stalled;
  assert.equal(hiddenBeforeRelease,true,'the foreground guard must keep running while host state is pending');
});

test('repeated foreground invalidations share a held toolbar hide',async()=>{
  const h=await harness(library(),false);await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar(),original=clone(h.env.active),hide=bar.hide;
  let release,requests=0;
  const held=new Promise(resolve=>{release=resolve;});
  bar.hide=async()=>{requests++;if(requests===1)await held;return hide();};
  const handler=h.events.get('window.focused')[0];
  for(let i=0;i<8;i++){
    const handle=710+i%2;
    h.env.active={...original,id:'mac:101:'+handle,handle,x:original.x+40*(i+1)};
    await handler({});
  }
  const queuedWhileHeld=requests;
  release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(queuedWhileHeld,1,'a slow host must not receive a hide for each obsolete owner');
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x,h.env.active.x+316);
});

test('a stale show completing during a held hide needs a second hide before reusing the toolbar',async()=>{
  const h=await harness(library(),false);await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar(),hide=bar.hide,getState=bar.getState;
  await hide();
  let enterShow,releaseShow,releaseHide,requests=0;
  const showing=new Promise(resolve=>{enterShow=resolve;}),showHeld=new Promise(resolve=>{releaseShow=resolve;});
  const hideHeld=new Promise(resolve=>{releaseHide=resolve;});
  h.hooks.beforeShow=async()=>{enterShow();await showHeld;};
  bar.hide=async()=>{requests++;const state=await hide();if(requests===1)await hideHeld;return state;};
  const placement=h.api.sync();await showing;
  h.env.active=null;await h.events.get('window.focused')[0]({});
  releaseShow();await new Promise(resolve=>setImmediate(resolve));
  const submittedWhileHeld=requests;
  const visibleReadbacks=[];
  bar.getState=async()=>{const state=await getState();visibleReadbacks.push(state.visible);return state;};
  releaseHide();await placement;
  assert.equal(submittedWhileHeld,1,'serialize the follow-up hide behind the outstanding host request');
  assert.equal(requests,2);
  assert.equal(bar.state.visible,false);
  assert.equal(visibleReadbacks.includes(true),false,'placement must wait for the hide that revokes the late show');
});

for(const scoped of [false,true])test(
  (scoped?'scoped':'default')+' invalidation retries one transient hide failure without another focus change',async()=>{
  const h=scoped?await claudeHarness():await harness(library(),false);
  if(!scoped){await h.api.setFollowing(true);await h.api.rebuild();}
  const bar=h.api.bar(),hide=bar.hide;
  let requests=0;
  bar.hide=async()=>{if(++requests===1)throw error('BACKEND_FAILED');return hide();};
  h.env.active=null;
  if(scoped){
    const [id,tick]=Array.from(h.timers).find(([key])=>h.timerDelays.get(key)===250);
    h.timers.delete(id);await tick();
  }else await h.events.get('window.focused')[0]({});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,2);
  assert.equal(bar.state.visible,false);
  assert.ok(h.calls.logs.some(l=>l.includes('BACKEND_FAILED')),'retain the transient error');
});

test('opening the manager shares the outstanding follow hide',async()=>{
  const h=await harness(library(),false);await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar(),hide=bar.hide;
  let release,requests=0;
  const held=new Promise(resolve=>{release=resolve;});
  bar.hide=async()=>{if(++requests===1)await held;return hide();};
  h.env.active=null;await h.events.get('window.focused')[0]({});
  const opened=h.api.openManager();
  await new Promise(resolve=>setImmediate(resolve));
  const managerBeforeHide=h.api.manager(),submittedWhileHeld=requests;
  release();await opened;
  assert.equal(managerBeforeHide,null);
  assert.equal(submittedWhileHeld,1);
  assert.equal(requests,1);
  assert.equal(bar.state.visible,false);
  assert.equal(h.api.manager().state.visible,true);
});

test('persistent hide rejection stops placement and a later manager click can retry',async()=>{
  const h=await harness(library(),false);await h.api.setFollowing(true);await h.api.rebuild();
  const bar=h.api.bar(),initial=clone(bar.state.bounds),hide=bar.hide,old=h.env.active;
  let requests=0,backendUnavailable=true;
  bar.hide=async()=>{requests++;if(backendUnavailable)throw error('BACKEND_FAILED');return hide();};
  const front=h.events.get('window.focused')[0];
  h.env.active=null;await front({});await new Promise(resolve=>setImmediate(resolve));
  h.env.active={...old,id:'mac:101:509',handle:509,x:old.x+100};
  await front({});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,2,'guard and placement cannot spin on a rejecting host');
  assert.deepEqual(bar.state.bounds,initial,'a received hide error cannot authorize a new frame');
  backendUnavailable=false;
  await h.api.openManager();
  assert.equal(requests,3);
  assert.equal(bar.state.visible,false);
  assert.equal(h.api.manager().state.visible,true);
});

for(const menu of [false,true])test(
  (menu?'menu reveal':'direct sync')+' does not fall back to a visible frame after terminal hide rejection',async()=>{
  const h=menu?await harness(library(),null,undefined,undefined,{}, {hostManaged:true}):await harness(library(),false);
  if(menu)await h.api.main();
  else{await h.api.setFollowing(true);await h.api.rebuild();}
  const bar=h.api.bar();
  let hides=0,placements=0;
  bar.hide=async()=>{hides++;throw error('BACKEND_FAILED');};
  bar.setPlacement=async()=>{placements++;};
  assert.equal(bar.state.visible,true);
  h.env.active=null;
  if(menu)await h.api.reveal();else await h.api.sync();
  assert.equal(hides,2,'do not bypass the bounded hide sequence');
  assert.equal(placements,0,'a failed hide must preclude detached placement');
});

test('another configured process focus hint does not dirty or hide the current owner',async()=>{
  const h=await claudeHarness(),config=h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG;
  const value=JSON.parse(h.files.get(config));value.scopes=[value.scope,
    {pid:202,exePath:'/fixture/OpenCode',profile:'opencode'}];delete value.scope;
  h.files.set(config,JSON.stringify(value));h.installWatcher();await h.api.setFollowing(true);
  const hides=h.calls.hides.length,version=h.api.state().sceneVersion;
  h.watchers.get(202)({reasons:['focused-window-changed','layout-changed'],active:true});
  assert.equal(h.api.state().sceneVersion,version);assert.equal(h.calls.hides.length,hides);
  assert.equal(h.api.bar().state.visible,true);
});

test('a scope without a native lifetime watch fails closed and native close never recreates the toolbar',async()=>{
  const h=await claudeHarness();h.installWatcher();h.hooks.watch=()=>{throw error('NOT_SUPPORTED');};
  await h.api.setFollowing(true);assert.equal(h.api.bar().state.visible,false);
  let scopedReads=0;
  h.hooks.scoped=()=>{scopedReads++;return clone(h.env.active);};
  h.env.active={...h.env.active,id:'mac:101:608',handle:608};
  const [degraded,tick]=h.timers.entries().next().value;h.timers.delete(degraded);await tick();
  assert.equal(scopedReads,0,'bare PID and executable do not establish a process lifetime');
  assert.equal(h.api.bar().state.visible,false);
  assert.ok(h.timers.size);delete h.hooks.watch;
  await h.api.setFollowing(true);const bar=h.api.bar();await bar.close();
  const count=h.panels.length;h.watchers.get(101)({reasons:['app-active-changed'],active:true});
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.api.bar(),null);assert.equal(h.panels.length,count);
});

test('explicit scope reload releases old subscriptions and late callbacks cannot affect the replacement',async()=>{
  const h=await claudeHarness();h.installWatcher();await h.api.setFollowing(true);
  const old=h.watchers.get(101),config=h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG;
  const next=JSON.parse(h.files.get(config));next.scope.pid=202;h.files.set(config,JSON.stringify(next));
  h.env.active={...h.env.active,pid:202,id:'mac:202:602',handle:602};
  await h.api.setFollowing(true);
  assert.equal(h.watchers.has(101),false);assert.equal(h.watchers.has(202),true);
  assert.equal(h.api.bar().state.visible,true);
  old({reasons:['app-deactivated'],active:false});assert.equal(h.api.bar().state.visible,true);
  h.files.set(config,'{}');await assert.rejects(h.api.setFollowing(true),{code:'INVALID_TARGET_CONFIG'});
  assert.equal(h.watchers.size,0);assert.equal(h.timers.size,0);assert.equal(h.api.bar().state.visible,false);
});

test('a scene switch during show is rejected by the final complete structure check',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();
  bar.state.visible=false;bar.state.onScreen=false;
  h.hooks.show=()=>{h.hooks.composer=()=>claudeCodeTree(h.env.active,false);};
  await h.api.sync();assert.equal(bar.state.visible,false);
  delete h.hooks.show;h.hooks.composer=()=>claudeCodeTree(h.env.active);
  await h.api.sync();assert.equal(bar.state.visible,true);
});

test('scoped foreground guard hides during a held scene read and discards its late result',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();let entered,release;
  const ready=new Promise(resolve=>{entered=resolve;});
  const held=new Promise(resolve=>{release=resolve;});
  const old=clone(h.env.active);
  h.hooks.composer=async()=>{entered();await held;return claudeCodeTree(old);};
  const pending=h.api.sync();await ready;
  h.env.active=null;
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  assert.equal(bar.state.visible,false,'light guard must not wait for the deep read');
  release();await pending;
  assert.equal(bar.state.visible,false,'late Code result cannot show an obsolete toolbar');
});

test('scoped geometry replacement places the new frame before an obsolete AX read returns',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();let entered,release,first=true;
  const ready=new Promise(resolve=>{entered=resolve;});
  const held=new Promise(resolve=>{release=resolve;});
  const old=clone(h.env.active),moves=h.calls.moves.length;
  h.hooks.composer=async()=>{if(first){first=false;entered();await held;return claudeCodeTree(old);}
    return claudeCodeTree(h.env.active);};
  const pending=h.api.sync();await ready;h.env.active.x+=40;
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);await callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,true,'a revoked read must not block a newly qualified frame');
  assert.equal(bar.state.bounds.x,h.env.active.x+304);
  release();await pending;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bar.state.visible,true);assert.equal(bar.state.bounds.x,h.env.active.x+304);
  assert.ok(h.calls.moves.slice(moves).every(m=>m.x===h.env.active.x+304));
});

test('drag final readback rejects movement that never produced a current move receipt',async()=>{
  const h=await harness();await h.api.rebuild();h.api.allowDrag();
  const bar=h.api.bar();bar.state.bounds.x+=40;
  await h.api.drag({bounds:clone(bar.state.bounds)});
  const callback=Array.from(h.timers.values())[0];
  bar.state.bounds.x+=30;callback();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.writes.length,0,'do not save the obsolete first frame');
});

test('a stale foreground guard failure cannot hide a newly detached toolbar',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();let entered,release;
  const ready=new Promise(resolve=>{entered=resolve;});
  h.hooks.scoped=async()=>{entered();await new Promise(resolve=>{release=resolve;});throw error('TIMEOUT');};
  const [id,callback]=h.timers.entries().next().value;h.timers.delete(id);
  const pending=callback();await ready;await h.api.setFollowing(false);
  assert.equal(bar.state.visible,true);release();await pending;
  assert.equal(bar.state.visible,true,'old subscription cannot mutate the new mode');
});

test('partially offscreen target preserves a user drag from the clipped edge',async()=>{
  const h=await harness();h.env.active.x=-400;await h.api.rebuild();h.api.allowDrag();
  const bar=h.api.bar();assert.equal(bar.state.bounds.x,8);
  bar.state.bounds.x=48;
  await h.api.drag({bounds:clone(bar.state.bounds)});
  Array.from(h.timers.values()).at(-1)();await new Promise(resolve=>setImmediate(resolve));
  await h.api.sync();assert.equal(bar.state.bounds.x,48,'saved offset must use the unclipped anchor');
  await h.api.sync();assert.equal(bar.state.bounds.x,48);
});

async function settlePositionDrag(h,x,y){
  Object.assign(h.api.bar().state.bounds,{x,y});
  await h.api.drag({bounds:clone(h.api.bar().state.bounds)});
  const timer=Array.from(h.timers.keys()).find(id=>h.timerDelays.get(id)===160);
  assert.ok(timer,'a genuine changed native position must schedule persistence');
  const callback=h.timers.get(timer);h.timers.delete(timer);h.timerDelays.delete(timer);
  callback();await new Promise(resolve=>setImmediate(resolve));
  await h.api.sync();
}

test('consecutive drags can return to the original programmatic position without snapping back',async()=>{
  const doc=library();doc.settings.offsetX=35;doc.settings.offsetY=-20;
  const h=await harness(doc);await h.api.rebuild();
  const initial=clone(h.api.bar().state.bounds);
  await settlePositionDrag(h,initial.x+70,initial.y+25);
  assert.equal(h.disk().settings.offsetX,105);assert.equal(h.disk().settings.offsetY,5);
  await settlePositionDrag(h,initial.x,initial.y);
  assert.equal(h.disk().settings.offsetX,35);assert.equal(h.disk().settings.offsetY,-20);
  assert.deepEqual(h.api.bar().state.bounds,initial);
});

test('a drag returning to its programmatic start before debounce supersedes the earlier frame',async()=>{
  const h=await harness();await h.api.rebuild();const bar=h.api.bar(),initial=clone(bar.state.bounds);
  Object.assign(bar.state.bounds,{x:initial.x+70,y:initial.y+25});
  await h.api.drag({bounds:clone(bar.state.bounds)});
  const old=Array.from(h.timers.values())[0];
  await settlePositionDrag(h,initial.x,initial.y);
  old();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.disk().settings.offsetX,0);assert.equal(h.disk().settings.offsetY,0);
  assert.equal(h.disk().revision,1,'only the final frame owns the save');
  assert.deepEqual(bar.state.bounds,initial);
});

test('a delayed programmatic move receipt cannot cancel a verified user drag',async()=>{
  const h=await harness();await h.api.rebuild();const bar=h.api.bar(),initial=clone(bar.state.bounds);
  Object.assign(bar.state.bounds,{x:initial.x+70,y:initial.y+25});
  await h.api.drag({bounds:clone(bar.state.bounds)});
  await h.api.drag({bounds:initial});
  const timer=Array.from(h.timers.keys()).find(id=>h.timerDelays.get(id)===160);
  assert.ok(timer,'stale native readback must leave the valid debounce intact');
  const callback=h.timers.get(timer);h.timers.delete(timer);h.timerDelays.delete(timer);
  callback();await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
  assert.equal(h.disk().settings.offsetX,70);assert.equal(h.disk().settings.offsetY,25);
});

test('only verified readbacks supersede earlier reads regardless of completion order',async()=>{
  for(const scenario of ['latest-first','stale-latest']){
    const h=await harness();await h.api.rebuild();const bar=h.api.bar(),initial=clone(bar.state.bounds),get=bar.getState;
    const pending=[];bar.getState=()=>new Promise(resolve=>pending.push({resolve,state:clone(bar.state)}));
    Object.assign(bar.state.bounds,{x:initial.x+40,y:initial.y+10});
    const old=h.api.drag({bounds:clone(bar.state.bounds)});
    if(scenario==='latest-first'){
      Object.assign(bar.state.bounds,{x:initial.x+90,y:initial.y+30});
      const latest=h.api.drag({bounds:clone(bar.state.bounds)});
      pending[1].resolve(pending[1].state);await latest;
      pending[0].resolve(pending[0].state);await old;
    }else{
      const stale=h.api.drag({bounds:{...initial,x:initial.x+10}});
      pending[1].resolve(pending[1].state);await stale;
      pending[0].resolve(pending[0].state);await old;
    }
    bar.getState=get;
    const timer=Array.from(h.timers.keys()).find(id=>h.timerDelays.get(id)===160);
    assert.ok(timer);const callback=h.timers.get(timer);h.timers.delete(timer);h.timerDelays.delete(timer);
    callback();await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
    assert.equal(h.disk().settings.offsetX,scenario==='latest-first'?90:40);
    assert.equal(h.disk().settings.offsetY,scenario==='latest-first'?30:10);
    assert.equal(h.disk().revision,1);
  }
});

test('returning to an accepted drag while another read is pending fences that late read',async()=>{
  const h=await harness();await h.api.rebuild();const bar=h.api.bar(),initial=clone(bar.state.bounds),get=bar.getState;
  const final={...initial,x:initial.x+40,y:initial.y+10};
  Object.assign(bar.state.bounds,final);await h.api.drag({bounds:clone(final)});
  Object.assign(bar.state.bounds,{x:initial.x+90,y:initial.y+30});
  const stale=clone(bar.state);let release;
  bar.getState=async()=>{bar.getState=get;await new Promise(resolve=>{release=resolve;});return stale;};
  const pending=h.api.drag({bounds:clone(bar.state.bounds)});
  Object.assign(bar.state.bounds,final);await h.api.drag({bounds:clone(final)});
  release();await pending;
  const timer=Array.from(h.timers.keys()).find(id=>h.timerDelays.get(id)===160);
  assert.ok(timer);const callback=h.timers.get(timer);h.timers.delete(timer);h.timerDelays.delete(timer);
  callback();await new Promise(resolve=>setImmediate(resolve));await h.api.sync();
  assert.equal(h.disk().settings.offsetX,40);assert.equal(h.disk().settings.offsetY,10);
  assert.deepEqual(bar.state.bounds,final);assert.equal(h.disk().revision,1);
});

test('saved offsets survive translation resize height changes hidden roundtrips and process restart',async()=>{
  const h=await harness();await h.api.rebuild();const initial=clone(h.api.bar().state.bounds);
  await settlePositionDrag(h,initial.x+75,initial.y-30);
  const saved=h.disk().settings;
  const assertPlacement=()=>{
    const b=h.api.bar().state.bounds;
    assert.deepEqual({x:b.x,y:b.y},clone(h.api.frame(h.env.active,b.height,saved,
      [{x:0,y:0,width:1920,height:1080}])));
    assert.deepEqual(h.disk().settings,saved);
  };
  h.env.active.x+=90;h.env.active.y+=20;await h.api.sync();assertPlacement();
  h.env.active.height+=100;await h.api.sync();assertPlacement();
  await h.api.persist(next=>{for(let i=1;i<8;i++)next.prompts.push({...prompt,id:'ps_1234567'+i,order:i});});
  assert.equal(h.api.bar().state.bounds.height,472);assertPlacement();
  const beforeHide=h.calls.writes.length;
  await h.api.openManager();await h.panel().control('close').emit('click');assertPlacement();
  const win=clone(h.env.active);h.env.active={...win,pid:999};await h.api.sync();
  assert.equal(h.api.bar().state.visible,false);
  h.env.active={...win,id:'mac:101:777',handle:777};await h.api.sync();assertPlacement();
  assert.equal(h.calls.writes.length,beforeHide,'automatic placement must not write offsets');
  const restarted=await harness(h.disk());
  restarted.env.active={...h.env.active,id:'mac:202:888',pid:202,handle:888,title:'renamed'};
  restarted.env.group.pids=[202];restarted.env.group.instances=[{pid:202}];
  await restarted.api.rebuild();assert.deepEqual(restarted.api.bar().state.bounds,h.api.bar().state.bounds);
});

test('clipping and insufficient space preserve offsets until another genuine drag',async()=>{
  const doc=library();doc.settings.offsetX=110;doc.settings.offsetY=25;
  const h=await harness(doc);await h.api.rebuild();const initial=clone(h.api.bar().state.bounds),win=clone(h.env.active);
  h.env.active.x=-600;await h.api.sync();assert.equal(h.api.bar().state.bounds.x,8);
  h.env.active.width=350;await h.api.sync();assert.equal(h.api.bar().state.visible,false);
  h.env.active=clone(win);await h.api.sync();assert.deepEqual(h.api.bar().state.bounds,initial);
  assert.equal(h.calls.writes.length,0);assert.deepEqual(h.disk(),doc);
  h.env.active.x=-400;await h.api.sync();assert.equal(h.api.bar().state.bounds.x,26);
  await settlePositionDrag(h,48,h.api.bar().state.bounds.y);
  assert.equal(h.disk().settings.offsetX,132);
  h.env.active=win;await h.api.sync();assert.equal(h.api.bar().state.bounds.x,548);
});

test('detached toolbar dragging leaves all application offsets unchanged',async()=>{
  const doc=library();doc.settings.offsetX=65;doc.settings.offsetY=-15;
  const h=await harness(doc);await h.api.rebuild();await h.api.setFollowing(false);
  const bar=h.api.bar(),x=bar.state.bounds.x+80,y=bar.state.bounds.y+20;
  Object.assign(bar.state.bounds,{x,y});await h.api.drag({bounds:clone(bar.state.bounds)});await h.api.sync();
  assert.equal(h.calls.writes.length,0);assert.deepEqual(h.disk(),doc);
  assert.equal(bar.state.bounds.x,x);assert.equal(bar.state.bounds.y,y);
  await h.api.setFollowing(true);assert.equal(bar.state.bounds.x,481);
});

test('a changed recheck hides the old toolbar before a replacement observation can complete',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();let reads=0,entered,release;
  const ready=new Promise(resolve=>{entered=resolve;}),old=clone(h.env.active);
  h.hooks.scoped=async()=>{
    if(++reads===3){h.env.active.x+=40;return clone(h.env.active);}
    if(reads===4){entered();await new Promise(resolve=>{release=resolve;});}
    return clone(h.env.active);
  };
  const pending=h.api.sync();await ready;
  assert.equal(bar.state.visible,false,'old geometry must be hidden before a slow replacement read');
  release();await pending;assert.equal(bar.state.bounds.x,old.x+40+304);
});


test('scoped OpenCode path adapter receives its empty-paragraph model',async()=>{
  const h=await harness(library(),false),config='/virtual/opencode-scope.json';
  h.env.active={...codex(),title:'OpenCode',exePath:'/Applications/OpenCode.app/Contents/MacOS/OpenCode'};
  h.files.set(config,JSON.stringify({schemaVersion:1,scope:{pid:101,exePath:h.env.active.exePath,profile:'opencode'}}));
  h.executionEnv.OPENDESK_SHORTCUTS_TARGET_CONFIG=config;
  h.hooks.forbidGlobal=true;h.hooks.appGet=()=>assert.fail('global App.get');
  h.hooks.scoped=()=>clone(h.env.active);
  await h.api.setFollowing(true);await h.api.rebuild();await h.api.bar().buttons.get('p0').callback();
  assert.equal(h.calls.inserterOptions.at(-1).editorModel,'opencode');
  assert.equal(h.calls.inserterOptions.at(-1).inputMode,'paste');
});
test('Claude insertion window guards avoid scene scans while explicit context gate stays fresh',async()=>{
  const h=await claudeHarness();let scans=0;const options=h.calls.liveInserterOptions.at(-1);
  h.hooks.composer=()=>{scans++;return claudeCodeTree(h.env.active);};
  await h.api.bar().buttons.get('p0').callback();
  const count=scans;
  await options.getTarget();await options.getTarget();
  assert.equal(scans,count);
  await options.verifyContext();assert.equal(scans,count+1);
  h.hooks.composer=()=>claudeCodeTree(h.env.active,false);
  await assert.rejects(options.verifyContext(),{code:'SCENE_CHANGED'});
});

test('confirmed clicks share one busy gate and resume without notification or clipboard writes',async()=>{
  const h=await claudeHarness(),bar=h.api.bar();
  let entered,release;const started=new Promise(resolve=>{entered=resolve;});
  h.hooks.insert=async()=>{entered();await new Promise(resolve=>{release=resolve;});
    return {status:'inserted',verified:true,actionState:'acknowledged'};};
  h.hooks.toast=async()=>assert.fail('confirmed input must be silent');
  const first=bar.buttons.get('p0').callback();await started;
  await bar.buttons.get('p0').callback();
  assert.equal(h.calls.inserts.length,1);assert.equal(h.calls.inserterOptions.length,1);
  release();await first;
  h.hooks.insert=async()=>({status:'inserted',verified:true,actionState:'acknowledged'});
  await bar.buttons.get('p0').callback();
  assert.equal(h.calls.inserts.length,2);assert.equal(h.calls.discovers.length,0);
  assert.deepEqual(h.calls.copies,[]);assert.deepEqual(h.calls.toasts,[]);
});

for(const result of [
  {status:'rejected',code:'MISSING_FIELD',actionState:'not_started'},
  noFocusReceipt,
  {status:'inserted',code:'TEXT_OBSERVED',verified:false,actionState:'acknowledged'},
  {status:'blocked',code:'READBACK_MISMATCH',actionState:'unknown'},
])test('notification failure cannot copy again or repeat input '+result.code,async()=>{
  const h=await editorHarness(library(),false);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  h.calls.toasts.length=0;
  h.hooks.insert=result===noFocusReceipt?confirmedNoFocus:()=>result;h.hooks.toast=async()=>{throw error('NOTIFY_FAILED');};
  h.hooks.noticeUpdate=async()=>{throw error('NOTIFY_FAILED');};
  await h.api.bar().click('p0');
  assert.equal(h.calls.inserts.length,1);
  assert.deepEqual(h.calls.copies,result.actionState==='not_started'?[prompt.body]:[]);
  assert.equal(h.calls.toasts.length,0);
});

test('fallback copy exception never claims copied and a later click remains usable',async()=>{
  const h=await editorHarness(library(),false);await h.api.rebuild();await h.api.openManager();
  await h.panel().control('calibrate').emit('click');
  h.hooks.insert=confirmedNoFocus;
  h.hooks.copy=()=>{throw error('CLIPBOARD_FAILED');};
  await h.api.bar().click('p0');
  assert.equal(h.calls.toasts.some(t=>t.level==='success'),false);
  assert.ok(h.calls.toasts.some(t=>t.level==='error'&&t.message.includes('全文复制未确认')));
  delete h.hooks.copy;await h.api.bar().click('p0');
  assert.equal(h.calls.inserts.length,2);assert.equal(h.env.clipboard,prompt.body);
  const toast=h.calls.toasts.find(t=>t.level==='success'&&t.message==='已复制，可直接粘贴');
  assert.deepEqual(toast.position,{mode:'anchor',horizontal:'right',vertical:'top',margin:24,display:'active'});
});

async function followTransitionFixture(voiceBuffer = false, initial = library(), active = codex(), setup = () => {}) {
  const appMode = {
    desktopFollow: true,
    voiceBuffer,
    readPermission: () => true,
    libraryDirectory: '/isolated-app-data',
    mainId: 'promptToolbar',
    attach() {},
  };
  const h = await harness(initial, null, undefined, undefined, {}, { external: true, appMode }, {});
  h.env.active = active;
  setup(h);
  await h.api.main(false);
  await h.api.mainWindowReady;
  return h;
}

test('menu follow remembers the last native drag for standalone copy and reloads it', async t => {
  const h = await followTransitionFixture();
  t.after(() => h.api.closeRecovery());
  const bar = h.api.bar(), start = clone(bar.state.bounds);
  await settlePositionDrag(h, start.x + 60, start.y + 30);
  const drag = { x: start.x + 60, y: start.y + 30 };
  assert.deepEqual(h.disk().settings.standalonePosition, drag);
  const old = Array.from(bar.buttons.values())[1];
  const unsupported = { id: 'other', pid: 999, handle: 888 };
  h.env.active = unsupported;
  await h.api.sync(false, null, true);
  assert.equal(h.api.bar(), bar);
  assert.equal(bar.state.visible, true);
  const detached = Array.from(bar.buttons.values())[1];
  assert.match(detached.label, /复制全文/);
  await old.callback();
  assert.deepEqual(h.calls.copies, []);

  const moved = { x: 90, y: 110 };
  const settings = h.disk().settings;
  await settlePositionDrag(h, moved.x, moved.y);
  assert.deepEqual(h.disk().settings, { ...settings, standalonePosition: moved });
  const restarted = await followTransitionFixture(false, h.disk(), unsupported);
  t.after(() => restarted.api.closeRecovery());
  const current = restarted.api.bar();
  assert.deepEqual({ x: current.state.bounds.x, y: current.state.bounds.y }, moved);
  h.env.active = codex();
  await h.api.sync(false, null, true);
  await detached.callback();
  assert.deepEqual(h.calls.copies, []);
  assert.equal(bar.state.bounds.x, drag.x);
  assert.equal(bar.state.bounds.y, drag.y);
  assert.deepEqual(h.disk().settings.standalonePosition, moved);
});

test('menu follow: same-window recheck and saving a drag keep the toolbar and its button usable', async t => {
  const h = await followTransitionFixture();
  t.after(() => h.api.closeRecovery());
  const bar = h.api.bar();
  const [id, button] = Array.from(bar.buttons.entries())[1];
  const before = clone(bar.state.bounds);
  const revision = h.disk().revision;
  const hides = h.calls.hides.length;

  await h.api.reveal();
  await h.api.sync(false, null, true);
  await settlePositionDrag(h, before.x + 62, before.y + 22);

  assert.equal(h.api.bar(), bar);
  assert.equal(bar.state.visible, true);
  assert.equal(bar.state.bounds.x, before.x + 62);
  assert.equal(bar.state.bounds.y, before.y + 22);
  assert.equal(h.calls.hides.length, hides);
  assert.equal(h.disk().revision, revision + 1);
  assert.equal(bar.buttons.get(id), button);
  await bar.click(id);
  assert.ok(h.calls.logs.some(line => line.startsWith('PROMPT_SHORTCUT_INPUT_TIMING=') && line.includes('"phase":"click"')));

  await h.api.persist(next => { next.prompts[0].body = '新正文'; });
  assert.equal(h.disk().prompts[0].body, '新正文');
  assert.ok(h.calls.hides.length > hides, 'edited content must retire the old toolbar projection');
  const logCount = h.calls.logs.length;
  await button.callback();
  assert.equal(h.calls.logs.length, logCount);
});

test('menu follow: a position save with mismatched readback withdraws the old buttons', async t => {
  const h = await followTransitionFixture();
  t.after(() => h.api.closeRecovery());
  const bar = h.api.bar();
  const { x, y } = bar.state.bounds;
  const oldButton = Array.from(bar.buttons.values())[1];
  h.hooks.beforeMove = (from, to) => {
    if (to !== h.file) return;
    const staged = JSON.parse(h.files.get(from));
    staged.prompts[0].body = '读回不匹配';
    h.files.set(from, JSON.stringify(staged));
  };
  await settlePositionDrag(h, x + 48, y + 20);

  assert.equal(h.disk().prompts[0].body, '读回不匹配');
  assert.equal(bar.state.visible, false);
  const logCount = h.calls.logs.length;
  await oldButton.callback();
  assert.equal(h.calls.logs.length, logCount);
  assert.deepEqual(h.calls.copies, []);
});

test('menu follow: only current buttons act after switching windows, detaching and reattaching', async t => {
  const h = await followTransitionFixture();
  t.after(() => h.api.closeRecovery());
  const bar = h.api.bar();
  const button = () => Array.from(bar.buttons.values())[1];
  const clicks = () => h.calls.logs.filter(line => line.startsWith('PROMPT_SHORTCUT_INPUT_TIMING=') &&
    line.includes('"phase":"click"')).length;
  const first = button();
  assert.match(first.label, /填写草稿/);

  h.env.active = { ...codex(), id: 'mac:101:502', handle: 502, x: 310 };
  await h.api.sync(false, null, true);
  assert.equal(h.api.bar(), bar);
  assert.equal(bar.state.visible, true);
  assert.equal(bar.state.bounds.x, 626);
  await first.callback();
  assert.equal(clicks(), 0);
  const second = button();
  await second.callback();
  assert.equal(clicks(), 1);

  h.env.active = { id: 'other', pid: 999, handle: 888 };
  await h.api.sync(false, null, true);
  const detached = button();
  assert.match(detached.label, /复制全文/);
  assert.equal(bar.placement.horizontal, 'right');
  const copiesBeforeDetached = h.calls.copies.length;
  await second.callback();
  assert.equal(h.calls.copies.length, copiesBeforeDetached);
  await detached.callback();
  assert.deepEqual(h.calls.copies.slice(copiesBeforeDetached), [prompt.body]);

  h.env.active = codex();
  await h.api.sync(false, null, true);
  await detached.callback();
  assert.equal(clicks(), 1);
  assert.equal(h.calls.copies.length, copiesBeforeDetached + 1);
  assert.match(button().label, /填写草稿/);
});

function workBuddyLayoutTree(nativeSubrole='AXStandardWindow',{newTask=true,assistant=false,value='原稿',duplicate=false,loading=false,x=100,y=100}={}){
  const node=(nativeRole,name='',properties={},children=[])=>({nativeRole,name,children,...properties});
  const bounds=(x,y,width,height)=>({x,y,width,height,coordinateSpace:'screen'});
  const editor=node('AXTextArea','',{role:'textField',enabled:true,value,bounds:bounds(x+500,y+340,340,45)});
  const send=node('AXButton','发送',{bounds:bounds(x+802,y+400,25,25)});
  const tabs=node('AXTabGroup','Agents tabs',{},[
    node('AXRadioButton','新建任务',{selected:newTask&&!assistant}),
    node('AXRadioButton','助理 BETA',{selected:assistant}),
    node('AXRadioButton','隔离任务',{selected:!newTask&&!assistant}),
  ]);
  const doc=node('AXWebArea','',{},loading?[]:[tabs,...(assistant?[]:[node('AXHeading','WorkBuddy, 我帮你')]),
    node('AXGroup','',{},[editor,send,...(duplicate?[clone(editor)]:[])])]);
  return {complete:true,truncated:false,root:{role:'window',nativeSubrole,children:[doc]}};
}

test('WorkBuddy binds prompt buttons to the selected New Task or Assistant draft',async t=>{
  const win={...codex(),pid:202,handle:601,id:'mac:202:601',exePath:'/fixture/WorkBuddy',title:'WorkBuddy'};
  const doc=library();
  const prompt=doc.prompts[0];
  prompt.body=['  原文 🚀','第二行  '].join(String.fromCharCode(10));
  let loading=true,assistant=false,duplicate=false;
  const h=await followTransitionFixture(false,doc,win,h=>{
    h.hooks.appGet=app=>app.bundleId==='com.tencent.workbuddy.mac'?
      {identity:{kind:'bundleId',value:app.bundleId},pids:[win.pid]}:null;
    h.hooks.composer=options=>workBuddyLayoutTree('AXStandardWindow',{...options.within,loading,assistant,duplicate});
  });
  t.after(async()=>{await h.api.setFollowing(false);await h.api.closeRecovery();});
  const bar=h.api.bar();
  const button=()=>Array.from(bar.buttons.values())[1];
  assert.equal(bar.state.visible,true);
  const hides=h.calls.hides.length;
  let shows=0;
  h.hooks.show=panel=>{if(panel===bar)shows++;};
  const startupButton=button();
  assert.equal(startupButton.disabled,false);
  assert.match(startupButton.label,/复制全文/);
  await startupButton.callback();
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.equal(h.env.clipboard,prompt.body);
  assert.ok(h.calls.toasts.some(toast=>toast.message==='已复制，可手动粘贴'));

  loading=false;
  await h.api.sync(false,null,true);
  assert.equal(bar.state.visible,true);
  const readyButton=button();
  assert.notEqual(readyButton,startupButton);
  assert.equal(readyButton.disabled,false);
  assert.match(readyButton.label,/填写草稿/);
  await startupButton.callback();

  h.hooks.insert=(_onNoInputFocus,dispatch)=>dispatch(()=>({status:'inserted',verified:true,actionState:'acknowledged'}));
  await readyButton.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body],'a newly published button can dispatch against its bound editor');
  assert.ok(h.calls.logs.some(log=>log.includes('"status":"inserted"')));

  assistant=true;
  h.hooks.replaceButtons=async panel=>{
    assert.equal(panel,bar);
    assert.equal(panel.state.visible,true);
    await readyButton.callback();
    assert.deepEqual(h.calls.inserts,[prompt.body]);
  };
  await h.api.sync(false,null,true);
  delete h.hooks.replaceButtons;
  const assistantButton=button();
  assert.notEqual(assistantButton,readyButton);
  assert.equal(assistantButton.disabled,false);
  await readyButton.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body]);
  await assistantButton.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body,prompt.body]);

  duplicate=true;
  await h.api.sync(false,null,true);
  const ambiguousButton=button();
  assert.equal(ambiguousButton.disabled,false);
  assert.match(ambiguousButton.label,/复制全文/);
  await assistantButton.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body,prompt.body]);
  assert.deepEqual(h.calls.copies,[prompt.body]);
  await ambiguousButton.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body,prompt.body]);
  assert.deepEqual(h.calls.copies,[prompt.body,prompt.body]);
  assert.equal(h.calls.hides.length,hides);
  assert.equal(shows,0);
  h.env.active={...win,id:'mac:202:602',handle:602};
  await ambiguousButton.callback();
  assert.deepEqual(h.calls.copies,[prompt.body,prompt.body],'the visible old button cannot copy into a new window context');
});

test('WorkBuddy follows, remembers its own drag and copies after a preflight rejection', async t => {
  const doc=library();
  doc.settings.standalonePosition={x:120,y:180};
  const h=await followTransitionFixture(false,doc);
  t.after(()=>h.api.closeRecovery());
  const bar=h.api.bar(), button=()=>Array.from(bar.buttons.values())[1];
  const original=button(), codexFrame=clone(bar.state.bounds);
  const workBuddy={...codex(),pid:202,handle:601,id:'mac:202:601',exePath:'/fixture/WorkBuddy',title:'WorkBuddy'};
  h.hooks.appGet=app=>app.bundleId==='com.tencent.workbuddy.mac'?
    {identity:{kind:'bundleId',value:app.bundleId},pids:[workBuddy.pid]}:
    app.bundleId==='com.openai.codex'?h.env.group:null;
  h.hooks.composer=options=>{
    assert.equal(options.within.id,workBuddy.id);
    assert.ok(options.properties.includes('selected'));
    return workBuddyLayoutTree('AXStandardWindow',options.within);
  };
  h.hooks.insert=()=>({status:'rejected',code:'NO_INPUT_FOCUS',actionState:'not_started'});
  h.env.active=workBuddy;
  await h.api.sync(false,null,true);
  assert.equal(bar.state.bounds.x,workBuddy.x+292);
  const workBuddyButton=button();
  assert.match(workBuddyButton.label,/填写草稿/);
  await original.callback();
  assert.deepEqual(h.calls.copies,[]);
  await workBuddyButton.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body],h.calls.logs.slice(-15).join(String.fromCharCode(10)));
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.ok(h.calls.toasts.some(toast=>toast.message==='已复制，可手动粘贴'));

  const base=clone(bar.state.bounds);
  await settlePositionDrag(h,base.x+40,base.y+30);
  const key=JSON.stringify(['workbuddy','bundleId','com.tencent.workbuddy.mac']);
  assert.deepEqual(h.disk().settings.positions[key],{offsetX:40,offsetY:30});
  assert.deepEqual(h.disk().settings.standalonePosition,doc.settings.standalonePosition);
  h.env.active=codex();
  await h.api.sync(false,null,true);
  assert.deepEqual(bar.state.bounds,codexFrame);
  await workBuddyButton.callback();
  assert.deepEqual(h.calls.copies,[prompt.body]);
  h.env.active={...workBuddy,x:workBuddy.x+125};
  await h.api.sync(false,null,true);
  assert.equal(bar.state.bounds.x,base.x+40+125);
  assert.equal(bar.state.bounds.y,base.y+30);
  h.env.active=codex();
  await button().callback(); // The foreground can change before the follow observer runs.
  assert.deepEqual(h.calls.copies,[prompt.body]);
});

test('WorkBuddy copies only while the original New Task draft and clipboard revision are current',async t=>{
  const workBuddy={...codex(),pid:202,handle:601,id:'mac:202:601',exePath:'/fixture/WorkBuddy',title:'WorkBuddy'};
  const bundleId='com.tencent.workbuddy.mac';
  const doc=library(),body=['  原文 🚀','第二行  '].join(String.fromCharCode(10));
  doc.prompts[0].body=body;
  let draft={};
  const h=await followTransitionFixture(false,doc,workBuddy,h=>{
    h.hooks.windowPlatform='darwin';
    h.hooks.scoped=()=>clone(h.env.active);
    h.hooks.appGet=app=>app.bundleId===bundleId?{identity:{kind:'bundleId',value:bundleId},pids:[202]}:null;
    h.hooks.composer=()=>workBuddyLayoutTree('AXStandardWindow',draft);
    h.hooks.insert=()=>({status:'rejected',code:'WORKBUDDY_DIRECT_UNAVAILABLE',actionState:'not_started'});
  });
  t.after(async()=>{await h.api.setFollowing(false);await h.api.closeRecovery();});
  const button=()=>Array.from(h.api.bar().buttons.values())[1];
  const onRead=async change=>{
    let entered,release;
    const started=new Promise(resolve=>{entered=resolve;});
    const paused=new Promise(resolve=>{release=resolve;});
    h.hooks.scoped=async()=>{
      h.hooks.scoped=()=>clone(h.env.active);
      entered();await paused;
      return clone(workBuddy);
    };
    const clicked=button().callback();
    await started;
    change();release();
    await clicked;
  };
  await onRead(()=>{h.env.clipboardRevision=1;h.env.clipboard='用户的新内容';});
  assert.equal(h.env.clipboard,'用户的新内容');
  assert.deepEqual(h.calls.copies,[]);
  await onRead(()=>{h.env.clipboardRevision++;});
  assert.equal(h.env.clipboard,'用户的新内容','an unchanged string can have a new owner');
  assert.deepEqual(h.calls.copies,[]);
  h.hooks.insert=()=>{
    draft={newTask:false};
    return {status:'rejected',code:'WORKBUDDY_DIRECT_UNAVAILABLE',actionState:'not_started'};
  };
  await button().callback();
  assert.deepEqual(h.calls.copies,[],'changing tasks in the same native window retires the copy');
  draft={duplicate:true};
  await button().callback();
  assert.deepEqual(h.calls.copies,[],'ambiguous editor cannot authorize copying');
  draft={};
  h.hooks.insert=()=>({status:'rejected',code:'WORKBUDDY_DIRECT_UNAVAILABLE',actionState:'not_started'});
  await onRead(()=>{h.env.active={...workBuddy,handle:602,id:'mac:202:602'};});
  assert.deepEqual(h.calls.copies,[],'a stale first read cannot authorize copying before a focus event');
  h.env.active=workBuddy;
  await onRead(()=>h.watchers.get(202)({reasons:['focused-window-changed'],active:true}));
  assert.deepEqual(h.calls.copies,[]);
  await h.api.sync(false,null,true);
  await onRead(()=>h.watchers.get(202)({reasons:['focused-ui-element-changed'],active:true}));
  assert.deepEqual(h.calls.copies,[],'a same-window focus transition retires a click even with indistinguishable AX scene fields');
  await h.api.sync(false,null,true);
  await onRead(()=>h.watchers.get(202)({reasons:['subscribed','app-active-changed','app-activated'],active:true}));
  assert.deepEqual(h.calls.copies,[body]);
  assert.equal(h.env.clipboard,body);
  assert.ok(h.calls.logs.some(log=>log.includes('WORKBUDDY_DIRECT_UNAVAILABLE')&&log.includes('not_started')));
  assert.ok(h.calls.toasts.some(toast=>toast.message==='已复制，可手动粘贴'));

  h.calls.toasts.length=0;
  h.hooks.noticeUpdate=handle=>{
    h.env.clipboardRevision++;
    handle.closed=true;
  };
  await button().callback();
  assert.deepEqual(h.calls.copies,[body,body]);
  assert.deepEqual(h.calls.toasts,[]);

  h.env.active={...workBuddy,handle:602,id:'mac:202:602'};
  h.hooks.composer=()=>workBuddyLayoutTree('AXDialog');
  const previous=button();
  await h.api.sync(false,null,true);
  await previous.callback();
  assert.deepEqual(h.calls.copies,[body,body]);
});

test('WorkBuddy retires old native clicks after an indistinguishable editor remount',async t=>{
  const win={...codex(),pid:202,handle:601,id:'mac:202:601',exePath:'/fixture/WorkBuddy',title:'WorkBuddy'};
  const h=await followTransitionFixture(false,library(),win,h=>{
    h.env.workBuddyDraftGeneration=1;
    h.hooks.appGet=app=>app.bundleId==='com.tencent.workbuddy.mac'?
      {identity:{kind:'bundleId',value:app.bundleId},pids:[win.pid]}:null;
    h.hooks.composer=options=>workBuddyLayoutTree('AXStandardWindow',options.within);
    h.hooks.insert=()=>({status:'rejected',code:'WORKBUDDY_DIRECT_UNAVAILABLE',actionState:'not_started'});
  });
  t.after(async()=>{await h.api.setFollowing(false);await h.api.closeRecovery();});
  const button=()=>Array.from(h.api.bar().buttons.values())[1];
  const first=button(),revision=h.env.clipboardRevision;
  h.env.workBuddyDraftGeneration++;
  await first.callback();
  assert.deepEqual(h.calls.inserts,[]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboardRevision,revision);
  assert.ok(h.calls.logs.some(log=>log.includes('STALE_TARGET')&&log.includes('not_started')));
  await h.api.sync(false,null,true);
  assert.notEqual(button(),first);
  await first.callback();
  assert.deepEqual(h.calls.inserts,[]);

  const second=button();
  h.hooks.insert=()=>{
    h.env.workBuddyDraftGeneration++;
    return {status:'rejected',code:'WORKBUDDY_DIRECT_UNAVAILABLE',actionState:'not_started'};
  };
  await second.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body]);
  assert.deepEqual(h.calls.copies,[]);
  assert.equal(h.env.clipboardRevision,revision);
  await h.api.sync(false,null,true);
  assert.notEqual(button(),second);
  h.hooks.insert=()=>({status:'rejected',code:'WORKBUDDY_DIRECT_UNAVAILABLE',actionState:'not_started'});
  await second.callback();
  assert.deepEqual(h.calls.inserts,[prompt.body]);
  await button().callback();
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.deepEqual([...h.calls.workBuddyRefs].map(ref=>ref.generation),[3]);
  await h.api.setFollowing(false);
  assert.equal(h.calls.workBuddyRefs.size,0);
});

test('WorkBuddy reads a legacy manual position then persists and restores the canonical position',async t=>{
  const win={...codex(),pid:202,handle:601,id:'mac:202:601',exePath:'/fixture/WorkBuddy'};
  const bundleId='com.tencent.workbuddy.mac';
  const legacy=JSON.stringify(['configured','bundleId',bundleId]);
  const canonical=JSON.stringify(['workbuddy','bundleId',bundleId]);
  const doc=library();
  doc.settings.appBundleId=bundleId;
  doc.settings.positions={[legacy]:{offsetX:38,offsetY:-13}};
  doc.settings.standalonePosition={x:70,y:95};
  const setup=h=>{
    h.hooks.appGet=app=>app.bundleId===bundleId?{identity:{kind:'bundleId',value:bundleId},pids:[win.pid]}:null;
    h.hooks.composer=()=>workBuddyLayoutTree();
  };
  const h=await followTransitionFixture(false,doc,win,setup);
  t.after(()=>h.api.closeRecovery());
  const prior=clone(h.api.bar().state.bounds);
  assert.equal(prior.x,win.x+292+38);
  await settlePositionDrag(h,prior.x+12,prior.y+24);
  const saved=h.disk();
  assert.deepEqual(saved.settings.positions[canonical],{offsetX:50,offsetY:11});
  assert.deepEqual(saved.settings.positions[legacy],doc.settings.positions[legacy]);
  assert.deepEqual(saved.settings.standalonePosition,doc.settings.standalonePosition);

  for(const appBundleId of ['',bundleId]){
    saved.settings.appBundleId=appBundleId;
    const restarted=await followTransitionFixture(false,saved,win,setup);
    t.after(()=>restarted.api.closeRecovery());
    assert.equal(restarted.api.bar().state.bounds.x,prior.x+12);
    assert.equal(restarted.api.bar().state.bounds.y,prior.y+24);
  }
});

test('R2 grouped menu follow: a target change during native replacement keeps the final toolbar usable', async t => {
  const h = await followTransitionFixture(true);
  t.after(() => h.api.closeRecovery());
  const bar = h.api.bar();
  assertVoiceGroup(bar,['你好']);
  const first = Array.from(bar.buttons.values())[1];
  let release;
  let markReplacing;
  const replacing = new Promise(resolve => { markReplacing = resolve; });
  h.hooks.replaceButtons = async () => {
    delete h.hooks.replaceButtons;
    markReplacing();
    await new Promise(resolve => { release = resolve; });
  };

  h.env.active = { id: 'other', pid: 999, handle: 888 };
  const interrupted = h.api.sync(false, null, true);
  await replacing;
  h.env.active = { ...codex(), id: 'mac:101:502', handle: 502, x: 310 };
  h.api.invalidateFollowTarget();
  const settled = h.api.sync(false, null, true);
  release();
  await Promise.all([interrupted, settled]);

  assert.equal(h.api.bar(), bar);
  assert.equal(bar.state.visible, true);
  assert.equal(bar.state.bounds.x, 626);
  assertVoiceGroup(bar,['你好']);
  const logCount = h.calls.logs.length;
  await first.callback();
  assert.equal(h.calls.logs.length, logCount);
  const current = Array.from(bar.buttons.values())[1];
  assert.match(current.label, /填写草稿/);
  await current.callback();
  assert.ok(h.calls.logs.slice(logCount).some(line => line.startsWith('PROMPT_SHORTCUT_INPUT_TIMING=') &&
    line.includes('"phase":"click"')));
});

function assertVoiceGroup(bar,promptIcons){
  const ids=[...bar.buttons.keys()];
  assert.equal(ids.length,promptIcons.length+2);
  assert.deepEqual(bar.items.map(item=>item.separator?'separator':item.id),[...ids.slice(0,-1),'separator',ids.at(-1)]);
  assert.match(bar.buttons.get(ids[0]).label,/管理提示词/);
  assert.deepEqual(ids.slice(1,-1).map(id=>bar.buttons.get(id).icon.text),promptIcons);
  assert.equal(bar.buttons.get(ids.at(-1)).icon,'mic.fill');
  return {settingsId:ids[0],promptIds:ids.slice(1,-1),voiceId:ids.at(-1)};
}

function acknowledgeManagerProjections(h){
  h.hooks.trustedMessage=async(panel,message)=>{
    if(message.projection)await panel.emitMessage({...message.projection,type:'projectionAck',
      ...(message.editor?{editor:'applied',inputSeq:message.inputSeq}:{})});
    if(message.type==='draftBarrier')await panel.emitMessage({type:'draftBarrierAck',token:message.token,seq:0,ok:true});
    if(message.type==='quitSnapshot')await panel.emitMessage({type:'quitSnapshot',token:message.token,seq:0,ok:true});
  };
}

test('R2 native App Mode projects one independent voice action without consuming prompt slots',async t=>{
  let state={sessionId:'11111111-1111-4111-8111-111111111111',revision:1,count:0,enabled:true,warning:null};
  const ref='a'.repeat(32),requests=[];
  const instance={packageId:'com.opendesk.voice-input-receiver',generation:ref,ref,
    libraryPath:'/virtual/home/Library/Application Support/com.opendesk.voice-input-receiver',
    packagePath:'/virtual/receiver',operations:[
      {name:'voiceBuffer.status',version:1,scopes:['metadata.read']},
      {name:'voiceBuffer.copy',version:1,scopes:['content.read']}]};
  const transport=async(executable,args,options)=>{
    assert.equal(executable,'/virtual/opendesk');
    assert.equal(options.timeout,2000);assert.equal(options.emitOutput,false);
    requests.push(args);
    const op=args[4];
    if(args[2]==='call'){
      assert.equal(args[3],ref);
      assert.ok(args.includes('/virtual/receiver'));
      assert.ok(args.some(x=>x.endsWith('/.voice-buffer-credential.json')));
    }
    const result=args[2]==='list'?[instance]:op==='voiceBuffer.status'?state:
      {sessionId:state.sessionId,revision:state.revision,count:state.count};
    if(op==='voiceBuffer.copy')assert.deepEqual(JSON.parse(options.input),
      {sessionId:state.sessionId,revision:state.revision});
    return {exitCode:0,stdout:JSON.stringify({ok:true,result}),stderr:''};
  };
  let managerActions;
  const h=await harness(library(),false,'copy',undefined,{}, {external:true,voiceTransport:transport,
    appMode:{desktopFollow:true,voiceBuffer:true,readPermission:()=>false,
      libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',attach(_panel,actions){managerActions=actions;}}},{});
  t.after(()=>h.api.closeRecovery());
  await h.api.main(false);
  const bar=h.api.bar();
  assert.deepEqual(bar.items,[{id:'settings'},{id:'p0'},{id:'voice-divider',separator:true},{id:'voice-buffer'}]);
  const initialWindow=bar.state.nativeWindowId;
  const firstVoice=bar.buttons.get('voice-buffer');
  const firstPrompt=bar.buttons.get('p0');
  let replacements=0;
  h.hooks.replaceButtons=()=>{replacements++;};
  const runTick=async delay=>{
    const timer=[...h.timers].find(([id])=>h.timerDelays.get(id)===delay);
    assert.ok(timer,'expected voice poll '+delay);
    h.timers.delete(timer[0]);timer[1]();
    await new Promise(resolve=>setImmediate(resolve));
  };
  await runTick(0);
  assert.equal(bar.buttons.get('voice-buffer').badge,'0');
  assert.equal(bar.buttons.get('voice-buffer').disabled,true);
  await bar.click('voice-buffer');
  assert.equal(requests.filter(a=>a[4]==='voiceBuffer.copy').length,0);
  for(const count of [1,9,99,100]){
    state={...state,count,revision:state.revision+1};
    await runTick(2000);
    assert.equal(bar.buttons.get('voice-buffer').badge,String(count));
    assert.equal(bar.buttons.get('voice-buffer').disabled,false);
  }
  assert.equal(replacements,0,'polling must update the existing button only');
  assert.equal(bar.buttons.get('voice-buffer'),firstVoice);
  await bar.click('voice-buffer');
  assert.equal(requests.filter(a=>a[4]==='voiceBuffer.copy').length,1);
  assert.equal(bar.buttons.get('voice-buffer').badge,'100');
  assert.deepEqual(h.calls.copies,[]);
  assert.deepEqual(h.calls.inserts,[]);
  await bar.click('p0');
  assert.deepEqual(h.calls.copies,[prompt.body]);

  acknowledgeManagerProjections(h);
  await bar.click('settings');
  assert.equal(bar.state.visible,false);
  assert.equal(h.api.manager().state.visible,true);
  await h.panels.at(-1).emitMessage({type:'ready',protocol:1});
  const second={...prompt,id:'ps_voice_order',label:'二',body:'Second body',order:0};
  await h.api.persist(next=>{next.prompts=[second,{...prompt,order:1}];});
  assert.equal(replacements,1);
  assert.equal(bar.state.visible,false);
  assertVoiceGroup(bar,['二','你好']);
  await h.api.persist(next=>{next.prompts.reverse().forEach((row,order)=>{row.order=order;});});
  const reordered=assertVoiceGroup(bar,['你好','二']);
  await bar.buttons.get(reordered.voiceId).callback();
  assert.equal(requests.filter(a=>a[4]==='voiceBuffer.copy').length,1);
  await h.api.persist(next=>{next.prompts[0].enabled=false;});
  assertVoiceGroup(bar,['二']);
  await h.api.persist(next=>{next.prompts=[];});
  const empty=assertVoiceGroup(bar,['空']);
  assert.equal(bar.buttons.get(empty.promptIds[0]).disabled,true);
  await managerActions.hide();
  assert.equal(bar.state.visible,true);
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.nativeWindowId,initialWindow);
  const visible=assertVoiceGroup(bar,['空']);
  await firstVoice.callback();
  await firstPrompt.callback();
  assert.equal(requests.filter(a=>a[4]==='voiceBuffer.copy').length,1);
  assert.deepEqual(h.calls.copies,[prompt.body]);
  assert.equal(bar.buttons.get(visible.voiceId).badge,'100');
  await bar.click(visible.voiceId);
  assert.equal(requests.filter(a=>a[4]==='voiceBuffer.copy').length,2);
  assert.equal(bar.buttons.get(visible.voiceId).badge,'100');
  assert.equal(await h.api.allowAppQuit(),true);
  assert.equal([...h.timers.keys()].some(id=>[2000,4000].includes(h.timerDelays.get(id))),false);
});

test('R2 edits before first show keep the same declaration and move its voice group to the end',async t=>{
  let managerActions;
  const initial=library();
  initial.prompts=[];
  const h=await harness(initial,false,'copy',undefined,{}, {external:true,
    appMode:{desktopFollow:true,voiceBuffer:true,readPermission:()=>false,
      libraryDirectory:'/isolated-app-data',mainId:'promptToolbar',attach(_panel,actions){managerActions=actions;}}},{});
  t.after(()=>h.api.closeRecovery());
  acknowledgeManagerProjections(h);
  await h.api.openManager();
  await h.panels.at(-1).emitMessage({type:'ready',protocol:1});
  await h.api.main(false);
  const bar=h.api.bar();
  assert.equal(bar.state.nativeWindowId,null);
  const empty=assertVoiceGroup(bar,['空']);
  assert.equal(bar.buttons.get(empty.promptIds[0]).disabled,true);
  h.hooks.replaceButtons=()=>assert.fail('must not replace native items before the first show');
  const second={...prompt,id:'ps_voice_pre_show',label:'二',order:1};
  await h.api.persist(next=>{next.prompts=[prompt,second];});
  assertVoiceGroup(bar,['你好','二']);
  await h.api.persist(next=>{next.prompts=[second];});
  const single=assertVoiceGroup(bar,['二']);
  assert.equal(bar.state.nativeWindowId,null);
  h.hooks.beforeShow=panel=>{
    if(panel!==bar)return;
    assert.deepEqual(assertVoiceGroup(panel,['二']),single);
    assert.equal(panel.buttons.get(single.voiceId).disabled,true);
    assert.equal(h.api.manager().state.visible,false);
  };
  await managerActions.hide();
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.visible,true);
  assert.ok(bar.state.nativeWindowId);
  assert.deepEqual(assertVoiceGroup(bar,['二']),single);
  await bar.click(single.promptIds[0]);
  assert.deepEqual(h.calls.copies,[second.body]);
  await h.api.allowAppQuit();
});

test('R2 Windows App Mode retains its pure-button toolbar and uses the supported rebuild path',async t=>{
  const h=await harness(library(),false,'copy',undefined,{}, {external:true,
    appMode:{desktopFollow:false,voiceBuffer:true,libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}},{});
  t.after(()=>h.api.closeRecovery());
  h.hooks.replaceButtons=()=>assert.fail('native replacements are macOS only');
  await h.api.main(false);
  assert.deepEqual(h.api.bar().items,[{id:'settings'},{id:'p0'}]);
  await h.api.persist(next=>{next.prompts.push({...prompt,id:'ps_windows_second',order:1});});
  assert.deepEqual(h.api.bar().items,[{id:'settings'},{id:'p0'},{id:'p1'}]);
  await h.api.allowAppQuit();
});
test('R2 full enabled prompt library preserves all eighty actions plus the two utility buttons',async t=>{
  const doc=library();
  doc.prompts=Array.from({length:80},(_,i)=>({...prompt,id:'ps_voice_full_'+i,name:'提示词 '+i,label:String(i+1),body:'正文'+i,order:i}));
  const h=await harness(doc,false,'copy',undefined,{}, {external:true,
    appMode:{desktopFollow:true,voiceBuffer:true,readPermission:()=>false,
      libraryDirectory:'/isolated-app-data',mainId:'promptToolbar'}},{});
  t.after(()=>h.api.closeRecovery());
  // Non-Dock mode retains all 80 actions; test copying only on a display
  // that can actually contain this full native column.
  h.hooks.displays=()=>[{bounds:{x:0,y:0,width:1920,height:5000}}];
  await h.api.main(false);
  const bar=h.api.bar();
  assert.equal(bar.buttons.size,82);
  assert.deepEqual(bar.items.slice(-3),[{id:'p79'},{id:'voice-divider',separator:true},{id:'voice-buffer'}]);
  assert.equal(h.api.state().data.prompts.length,80);
  await h.api.persist(next=>{next.prompts[79].label='尾';});
  const replacement=assertVoiceGroup(bar,[...Array.from({length:79},(_,i)=>String(i+1)),'尾']);
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.items.length,83);
  assert.equal(bar.state.onScreen,true,'the copy action requires a visible projection');
  await bar.click(replacement.promptIds[79]);
  assert.deepEqual(h.calls.copies,['正文79']);
  await h.api.allowAppQuit();
});

function antigravityLayoutTree(nativeSubrole='AXStandardWindow',{title='Antigravity',sidebar=true,composer=true,value='',duplicate=false,x=149,y=103}={}){
  const node=(nativeRole,name='',properties={},children=[])=>({nativeRole,name,children,...properties});
  const bounds=(x,y,width,height)=>({x,y,width,height,coordinateSpace:'screen'});
  const sidebarNode=node('AXGroup','Sidebar',{nativeSubrole:'AXLandmarkNavigation',bounds:bounds(x,y,256,900)});
  const editor=node('AXTextArea','Message input',{role:'textField',enabled:true,value,bounds:bounds(x+446,y+775,758,64)});
  const voice=node('AXButton','Record voice memo',{bounds:bounds(x+1140,y+841,28,28)});
  const send=node('AXButton',value?'Send message':'Start Voice mode',{bounds:bounds(x+1174,y+841,28,28)});
  const composerCard=composer?[node('AXGroup','',{},[editor,voice,send,...(duplicate?[clone(editor)]:[])])]:[];
  const doc=node('AXWebArea',title,{},[...(sidebar?[sidebarNode]:[]),...composerCard]);
  return {complete:true,truncated:false,root:{role:'window',nativeSubrole,children:[doc]}};
}

test('Antigravity compact placement clears new-conversation suggestions and restores the saved position on resize',async t=>{
  const bundleId='com.google.antigravity';
  const win={...codex(),pid:303,handle:701,id:'mac:303:701',exePath:'/fixture/Antigravity',title:'Antigravity',
    x:0,y:33,width:865,height:665};
  const doc=library();
  doc.prompts=Array.from({length:3},(_,i)=>({...prompt,id:prompt.id+i,order:i}));
  const h=await followTransitionFixture(true,doc,win,h=>{
    h.hooks.appGet=app=>app.bundleId===bundleId?{identity:{kind:'bundleId',value:bundleId},pids:[win.pid]}:null;
    h.hooks.composer=()=>{
      const {x,y,width,height}=h.env.active;
      const node=(nativeRole,name,left,top,w,h,properties={})=>({nativeRole,name,children:[],
        bounds:{x:x+left,y:y+top,width:w,height:h,coordinateSpace:'screen'},...properties});
      const sidebar=node('AXGroup','Sidebar',0,0,256,height,{nativeSubrole:'AXLandmarkNavigation'});
      const editor=node('AXTextArea','Message input',280,height-110,width-310,50,{role:'textField',enabled:true});
      const voice=node('AXButton','Record voice memo',width-90,height-55,25,25);
      const send=node('AXButton','Start Voice mode',width-62,height-55,25,25);
      const suggestion=node('AXButton','Build me a web app',280,height-276,360,32);
      const dismiss=node('AXButton','Dismiss suggestion',641,height-276,26,32);
      return {complete:true,truncated:false,root:{nativeSubrole:'AXStandardWindow',children:[
        {nativeRole:'AXWebArea',children:[sidebar,suggestion,dismiss,{nativeRole:'AXGroup',children:[editor,voice,send]}]},
      ]}};
    };
  });
  t.after(async()=>{await h.api.setFollowing(false);await h.api.closeRecovery();});
  const bar=h.api.bar();
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.height,288);
  assert.equal(bar.state.bounds.x,272);
  assert.equal(bar.state.bounds.y+bar.state.bounds.height,win.y+665-276-16);

  h.env.active={...win,height:900};
  await h.api.sync(false,null,true);
  const anchor={...bar.state.bounds};
  await settlePositionDrag(h,anchor.x+8,anchor.y+20);
  const key=JSON.stringify(['antigravity','bundleId',bundleId]);
  const relative={offsetX:8,offsetY:20};
  assert.deepEqual(h.disk().settings.positions[key],relative);

  h.env.active={...win,x:65,id:'mac:303:702',handle:702};
  await h.api.sync(false,null,true);
  assert.equal(bar.state.bounds.x,65+272+relative.offsetX);
  assert.equal(bar.state.bounds.y+bar.state.bounds.height,win.y+665-276-16);

  h.env.active={...win,height:900};
  await h.api.sync(false,null,true);
  assert.equal(bar.state.bounds.x,anchor.x+8);
  assert.equal(bar.state.bounds.y,anchor.y+20);
  assert.deepEqual(h.disk().settings.positions[key],relative);
  assert.deepEqual(h.calls.inserts,[]);
});

test('Antigravity binds composer draft, rebinds across conversation/Plugins transitions, isolates drag position, and falls back to copy',async t=>{
  const win={...codex(),pid:303,handle:701,id:'mac:303:701',exePath:'/fixture/Antigravity',title:'Antigravity',x:149,y:103,width:1400,height:900};
  const bundleId='com.google.antigravity';
  const doc=library();
  const item=doc.prompts[0];
  let title='Antigravity',sidebar=true,composer=true,value='';
  const h=await followTransitionFixture(false,doc,win,h=>{
    h.env.workBuddyDraftGeneration=1;
    h.hooks.appGet=app=>app.bundleId===bundleId?{identity:{kind:'bundleId',value:bundleId},pids:[win.pid]}:null;
    h.hooks.composer=()=>antigravityLayoutTree('AXStandardWindow',{...h.env.active,title,sidebar,composer,value});
    h.hooks.insert=(_cb,dispatch)=>dispatch(()=>({status:'inserted',verified:true,actionState:'acknowledged'}));
  });
  t.after(async()=>{await h.api.setFollowing(false);await h.api.closeRecovery();});
  const bar=h.api.bar();
  const buttonEntry=()=>Array.from(bar.buttons.entries())[1];
  const button=()=>buttonEntry()[1];
  assert.equal(bar.state.visible,true);
  assert.equal(bar.state.bounds.x,149+272);
  assert.ok(button().label.includes('填写草稿'));

  // Clicking inserts via Antigravity paste path without disturbing clipboard fallback.
  await button().callback();
  assert.deepEqual(h.calls.inserts,[item.body]);
  assert.equal(h.calls.inserterOptions.at(-1).editorModel,'antigravity');
  assert.equal(h.calls.inserterOptions.at(-1).inputMethod,'paste');

  // Drag position saves under Antigravity canonical key and collapses sidebar cleanly.
  const prior=clone(bar.state.bounds);
  await settlePositionDrag(h,prior.x+15,prior.y+20);
  const canonical=JSON.stringify(['antigravity','bundleId',bundleId]);
  assert.deepEqual(h.disk().settings.positions[canonical],{offsetX:15,offsetY:20});

  sidebar=false;
  await h.api.sync(false,null,true);
  assert.equal(bar.state.bounds.x,149+16+15);

  // Conversation title change rebinds without hiding the bar; old button callback is retired.
  const [oldButtonId,oldButton]=buttonEntry();
  const hidesBeforeSwitch=h.calls.hides.length;
  title='Chat B - opendesk - Antigravity';
  h.env.active.title=title;
  h.env.workBuddyDraftGeneration++;
  await h.api.sync(false,null,true);
  assert.equal(h.calls.hides.length,hidesBeforeSwitch);
  assert.notEqual(buttonEntry()[0],oldButtonId);
  await oldButton.callback();
  assert.equal(h.calls.inserts.length,1);

  // Navigating to Plugins drops Message input -> button enters safe copy mode.
  composer=false;
  await h.api.sync(false,null,true);
  assert.ok(button().label.includes('复制全文'));
  await button().callback();
  assert.deepEqual(h.calls.copies,[item.body]);

  // Returning from Plugins to a chat view seamlessly rebinds back to draft mode and inserts.
  composer=true;
  await h.api.sync(false,null,true);
  assert.ok(button().label.includes('填写草稿'));
  await button().callback();
  assert.deepEqual(h.calls.inserts,[item.body,item.body]);
});
