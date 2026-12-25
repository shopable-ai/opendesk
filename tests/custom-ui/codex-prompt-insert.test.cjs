'use strict';
// Dependency simulations only; never launches or controls Codex/any desktop.
const nodeTest = require('node:test');
const test = (name, run) => nodeTest(name, { timeout: 3000 }, run);
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const helperPath = path.resolve(__dirname, '../../apps/codex-prompt-shortcuts/insert.js');
const source = fs.readFileSync(helperPath, 'utf8');
function loadHelper() {
  const context = vm.createContext({});
  vm.runInContext(source + '\n//# sourceURL=' + helperPath, context);
  return context.OpenDeskPromptInsertion;
}
const clone = x => structuredClone(x);
const fail = (code, extra) => Object.assign(new Error(code), { code, ...extra });

async function harness() {
  const { createRuntimeInserter, calibrateRuntimeEditor, discoverRuntimeEditor } = loadHelper();
  const target = { id: 'mac:42:71', pid: 42, handle: 71, title: 'Fixture',
    exePath: '/fixture/editor', x: 10, y: 20, width: 900, height: 600, isForeground: true };
  const selector = { role: 'textField', identifier: 'fixture-composer' };
  const field = { ...selector, name: 'Fixture editor', enabled: true, focused: false, value: '',
    bounds: { x: 40, y: 400, width: 700, height: 120, coordinateSpace: 'screen' }, children: [] };
  const ref = Object.freeze({ kind: 'AccessibilityElementRef', id: 'owned', role: 'textField' });
  const state = { target: clone(target), active: clone(target), field, complete: true,
    truncated: false, extra: [], missing: false, reads: 0, snapshots: 0, readOptions: [],
    clipboard: '', pointer: { x: 300, y: 450 },
    focusedControl: { role: 'button', nativeRole: 'AXButton', name: 'Fixture control',
      identifier: 'fixture-control', focused: true, children: [] } };
  const calls = [], hooks = {};
  const runtime = {
    window: {
      async current(win) { assert.deepEqual(clone(win), target); return clone(state.target); },
      async getActiveWindow() { return clone(state.active); },
    },
    Accessibility: {
      async snapshot(options) {
        assert.deepEqual(clone(options.within), target);
        assert.ok(options.properties.includes('focused'));
        state.snapshots++;
        await hooks.snapshot?.();
        const controls = field.focused === false && state.focusedControl ? [clone(state.focusedControl)] : [];
        return { complete: state.complete, truncated: state.truncated,
          root: { role: 'window', children: [...(state.missing ? [] : [clone(field)]), ...controls, ...clone(state.extra)] } };
      },
      async find(s, options) {
        assert.ok(Object.keys(s).every(key => s[key] === field[key])); assert.deepEqual(clone(options.within), target);
        if (hooks.find) return hooks.find();
        calls.push('find'); return ref;
      },
      async read(r, options) {
        assert.equal(r, ref); assert.ok(options.properties.includes('focused'));
        state.reads++; state.readOptions.push(clone(options));
        await hooks.read?.(options);
        return { ref, properties: clone(field) };
      },
      async release(r) { assert.equal(r, ref); calls.push('release'); await hooks.release?.(); return true; },
    },
    Geometry: { center(bounds) {
      assert.equal(bounds.coordinateSpace, 'screen');
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, coordinateSpace: 'screen' };
    } },
    mouse: { getPos() { return clone(state.pointer); }, async clickPoint(point) {
      calls.push(['focus', point]); field.focused = true;
    } },
    clipboard: {
      copy(body) { calls.push(['copy', body]); state.clipboard = body; hooks.copy?.(); },
      paste() { hooks.clipboardRead?.(); return state.clipboard; },
    },
    keyboard: { async combination(...keys) {
      assert.deepEqual(keys, ['Meta', 'v']);
      calls.push(['type', state.clipboard]);
      if (hooks.paste) return hooks.paste(state.clipboard);
      field.value += state.clipboard;
    } },
  };
  const layout = { window: { ...target }, editor: { x: 30, y: 380, width: 700, height: 120 } };
  const options = { getTarget: async () => clone(target), editorSelector: selector, layout, runtime };
  const inserter = createRuntimeInserter(options);
  return { inserter, state, calls, hooks, target, field, runtime, options, createRuntimeInserter, calibrateRuntimeEditor, discoverRuntimeEditor };
}
const pasted = h => h.calls.filter(c => Array.isArray(c) && c[0] === 'type');
const focused = h => h.calls.filter(c => Array.isArray(c) && c[0] === 'focus');
const mutations = h => h.calls.filter(c => c !== 'find' && c !== 'release');

for(const inputMode of ['strict'])
test('unqualified Codex model refuses '+inputMode+' before target access, ref preparation or input',async()=>{
  const h=await harness(),body='  合成正文 😀 e\u0301\n\t尾部  ';
  h.field.value='原稿保持不变';h.state.clipboard='原剪贴板';
  const inserter=h.createRuntimeInserter({...h.options,inputMode,editorModel:'codex',
    getTarget:async()=>assert.fail('unqualified model must not discover a target')});
  await inserter.prepare();
  for(let i=0;i<2;i++)assert.deepEqual(clone(await inserter.insert(body)),{
    status:'rejected',code:'CODEX_EDITOR_UNQUALIFIED',actionState:'not_started'});
  await inserter.dispose();
  assert.equal(h.field.value,'原稿保持不变');assert.equal(h.state.clipboard,'原剪贴板');
  assert.equal(h.state.snapshots,0);assert.equal(h.state.reads,0);
  assert.deepEqual(h.calls,[]);
});

async function pasteHarness(draft='') {
  const h=await harness();
  h.field.value=draft;h.field.focused=true;
  h.field.textInputState={unit:'utf16',selection:{location:draft.length,length:0},
    composition:'unknown',markedRange:null};
  h.runtime.System={delay:async()=>{await h.hooks.delay?.();}};
  h.runtime.keyboard.combination=async(...keys)=>{
    h.calls.push(['unexpected-keys',...keys]);
    assert.fail('unexpected key input: '+keys.join('+'));
  };
  h.runtime.keyboard.type=async text=>{
    h.calls.push(['type',text]);
    if(h.hooks.paste)return h.hooks.paste(text);
    const {location,length}=h.field.textInputState.selection;
    h.field.value=h.field.value.slice(0,location)+text+h.field.value.slice(location+length);
    h.field.textInputState.selection={location:location+text.length,length:0};
  };
  h.inserter=h.createRuntimeInserter({...h.options,inputMode:'paste'});
  return h;
}

test('WorkBuddy requires an editor-bound transport before any automated input',async()=>{
  const h=await pasteHarness('原稿 🙂 '),body='合成正文';
  const {pid,exePath}=h.target;
  const inserter=h.createRuntimeInserter({...h.options,layout:undefined,scope:{pid,exePath},
    inputMode:'paste',inputMethod:'type',editorModel:'workbuddy',pinEditor:true,recheckDraft:true,
    nativeRole:'AXTextArea',searchDepth:48});
  inserter.setOnPhase(()=>assert.fail('No WorkBuddy input should be dispatched'));
  for(const composition of ['unknown','inactive']){
    h.field.textInputState.composition=composition;
    await inserter.prepare();
    assert.deepEqual(clone(await inserter.insert(body,()=>assert.fail('Only the caller can copy'),
      ()=>assert.fail('No qualified WorkBuddy transport'))),{
      status:'rejected',code:'WORKBUDDY_DIRECT_UNAVAILABLE',actionState:'not_started'});
  }
  await inserter.dispose();
  assert.equal(h.field.value,'原稿 🙂 ');
  assert.deepEqual(h.calls,[]);
});

test('the pinned macOS OpenCode direct path can discover a late renderer composer', async () => {
  const h = await pasteHarness('draft ');
  h.field.nativeRole = 'AXTextArea';
  h.runtime.System.getPlatformInfo = () => ({ os: 'darwin' });
  const find = h.runtime.Accessibility.find;
  h.runtime.Accessibility.find = (selector, options) => {
    assert.equal(options.enableRendererAccessibility, true);
    return find(selector, options);
  };
  const inserter = h.createRuntimeInserter({ ...h.options, inputMode: 'paste', inputMethod: 'type',
    editorModel: 'opencode', nativeRole: 'AXTextArea', pinEditor: true, recheckDraft: true });
  await inserter.prepare();
  assert.equal((await inserter.insert('内容')).code, 'VERIFIED_TEXT');
  assert.equal(h.field.value, 'draft 内容');
  assert.deepEqual(mutations(h), [['type', '内容']]);
  await inserter.dispose();
});

async function transportHarness(inputMethod, editorModel='plain') {
  const h=editorModel==='opencode'?await opencodePasteHarness():await pasteHarness('draft ');
  h.state.clipboard='original';
  h.runtime.System.getPlatformInfo=()=>({os:'darwin'});
  const combine=h.runtime.keyboard.combination, type=h.runtime.keyboard.type;
  h.runtime.clipboard.stageText=text=>{
    h.hooks.stage?.();
    const original=h.state.clipboard;h.state.clipboard=text;h.calls.push('stage');
    return {isCurrent:()=>h.state.clipboard===text,restore:()=>{
      h.calls.push('restore');h.hooks.restore?.();
      if(h.state.clipboard!==text)return false;
      h.state.clipboard=original;return true;
    }};
  };
  h.runtime.keyboard.combination=async(...keys)=>{
    if(keys.join('+')!=='Meta+V')return combine(...keys);
    h.calls.push('paste');
    const consume=async()=>{await type(h.state.clipboard);h.calls.pop();};
    if(h.hooks.consume)return h.hooks.consume(consume);
    await consume();
  };
  h.inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod,editorModel});
  return h;
}

async function workBuddyPasteHarness() {
  const h=await transportHarness('paste');
  h.field.nativeRole='AXTextArea';
  const {pid,exePath}=h.target;
  const editorRef=await h.runtime.Accessibility.find(h.options.editorSelector,{within:h.target});
  h.calls.length=0;
  h.runtime.window.getAppWindow=async()=>clone(h.state.active);
  h.inserter=h.createRuntimeInserter({...h.options,layout:undefined,expectedWindow:h.target,
    scope:{pid,exePath},editorRef,editorModel:'workbuddy',nativeRole:'AXTextArea',
    inputMode:'paste',inputMethod:'paste',pinEditor:true,recheckDraft:true,
    verifyContext:async()=>{await h.hooks.context?.();}});
  return h;
}

for(const location of [0,1])test('WorkBuddy pastes once into the blank placeholder at '+location,async()=>{
  const h=await workBuddyPasteHarness(),body='第一行 😀\n第二行';
  h.field.value='\ufeff\n今天帮你做些什么？@ 添加上下文，/调用技能与指令';
  h.field.textInputState.selection={location,length:0};
  h.hooks.consume=async consume=>{
    h.field.value='';
    h.field.textInputState.selection={location:0,length:0};
    await consume();
  };
  assert.equal((await h.inserter.insert(body,undefined,undefined,()=>true)).code,'VERIFIED_TEXT');
  assert.equal(h.field.value,body);
  assert.deepEqual(h.field.textInputState.selection,{location:body.length,length:0});
  assert.deepEqual(h.calls,['stage','paste','restore']);
  assert.equal(h.state.clipboard,'original');
  await h.inserter.dispose();
  assert.deepEqual(h.calls,['stage','paste','restore'],'the toolbar owns the native editor reference');
});

test('WorkBuddy pastes over the selected UTF-16 range and keeps adjacent draft text',async()=>{
  const h=await workBuddyPasteHarness(),body='替换\n正文';
  h.field.value='前😀后';
  h.field.textInputState.selection={location:1,length:2};
  assert.equal((await h.inserter.insert(body,undefined,undefined,()=>true)).code,'VERIFIED_TEXT');
  assert.equal(h.field.value,'前'+body+'后');
  assert.deepEqual(h.field.textInputState.selection,{location:1+body.length,length:0});
  assert.deepEqual(h.calls,['stage','paste','restore']);
});

test('WorkBuddy verifies the native end caret after paragraph breaks and allows the next paste',async()=>{
  const h=await workBuddyPasteHarness(),body='甲😀\n乙\n丙';
  h.field.value='';
  h.field.textInputState.selection={location:0,length:0};
  h.hooks.consume=()=>{
    h.field.value+=h.state.clipboard;
    h.field.textInputState.selection={location:h.field.value.replace(/\n/g,'').length,length:0};
  };
  const insert=()=>h.inserter.insert(body,undefined,undefined,()=>true);
  assert.equal((await insert()).code,'VERIFIED_TEXT');
  assert.equal((await insert()).code,'VERIFIED_TEXT');
  assert.equal(h.field.value,body+body);
  assert.deepEqual(h.calls,['stage','paste','restore','stage','paste','restore']);
  assert.equal(h.state.clipboard,'original');
});

for(const [code,change,expectedCalls] of [
  ['NO_INPUT_FOCUS',h=>{h.field.focused=false;},[]],
  ['IME_ACTIVE',h=>{h.field.textInputState.markedRange={location:0,length:1};},[]],
  ['SELECTION_UNREADABLE',h=>{h.field.textInputState.selection=null;},[]],
  ['CLIPBOARD_CHANGED',()=>{},[]],
  ['SCENE_CHANGED',h=>{
    let remounted=false;
    h.hooks.stage=()=>{remounted=true;};
    h.hooks.context=()=>{if(remounted)throw fail('SCENE_CHANGED');};
  },['stage','restore']],
])test('WorkBuddy stops before pasting on '+code,async()=>{
  const h=await workBuddyPasteHarness();
  change(h);
  const result=await h.inserter.insert('新词条',undefined,undefined,()=>code!=='CLIPBOARD_CHANGED');
  assert.equal(result.code,code);
  assert.equal(result.actionState,'not_started');
  assert.deepEqual(h.calls,expectedCalls);
  assert.equal(h.state.clipboard,'original');
  assert.equal(h.field.value,'draft ');
});

test('WorkBuddy defers an interior multiline selection before staging clipboard text',async()=>{
  const h=await workBuddyPasteHarness();
  h.field.value='第一行\n第二行';
  h.field.textInputState.selection={location:1,length:2};
  const result=await h.inserter.insert('短语',undefined,undefined,()=>true);
  assert.equal(result.code,'SELECTION_UNREADABLE');
  assert.equal(result.actionState,'not_started');
  assert.deepEqual(h.calls,[]);
});

test('WorkBuddy leaves a potentially pending paste intact after an unknown dispatch',async()=>{
  const h=await workBuddyPasteHarness(),body='待消费正文';
  h.hooks.consume=()=>{throw fail('BACKEND_FAILED');};
  const result=await h.inserter.insert(body,undefined,undefined,()=>true);
  assert.equal(result.actionState,'unknown');
  assert.deepEqual(h.calls,['stage','paste']);
  assert.equal(h.state.clipboard,body);
});

async function antigravityPasteHarness(){
  const h=await transportHarness('paste'),{pid,exePath}=h.target;
  h.field.name='Message input';
  h.field.nativeRole='AXTextArea';
  h.field.identifier=null;
  h.options.editorSelector={role:'textField',name:'Message input'};
  const editorRef=await h.runtime.Accessibility.find(h.options.editorSelector,{within:h.target});
  const origSnap=h.runtime.Accessibility.snapshot.bind(h.runtime.Accessibility);
  const childLinesOf=value=>String(value).split(/\r?\n/).filter(Boolean).map(v=>({
    role:'staticText',nativeRole:'AXStaticText',name:'',value:v,children:[]}));
  h.state.editorChildren=null;
  h.runtime.Accessibility.snapshot=async options=>{
    if(options.within===editorRef){
      h.state.snapshots++;
      const children=h.state.editorChildren!==null?clone(h.state.editorChildren):
        [{role:'group',nativeRole:'AXGroup',name:'',value:'',children:childLinesOf(h.field.value)}];
      return {complete:h.state.complete,truncated:h.state.truncated,
        root:{role:'textField',nativeRole:'AXTextArea',name:'Message input',value:h.field.value,children}};
    }
    return origSnap(options);
  };
  h.setEditorChildren=lines=>{
    h.state.editorChildren=lines?[{role:'group',nativeRole:'AXGroup',name:'',value:'',
      children:lines.map(v=>({role:'staticText',nativeRole:'AXStaticText',name:'',value:v,children:[]}))}]:null;
  };
  h.calls.length=0;
  h.runtime.window.getAppWindow=async()=>clone(h.state.active);
  h.inserter=h.createRuntimeInserter({...h.options,layout:undefined,expectedWindow:h.target,
    scope:{pid,exePath},editorRef,editorModel:'antigravity',nativeRole:'AXTextArea',
    inputMode:'paste',inputMethod:'paste',pinEditor:true,recheckDraft:true,
    verifyContext:async()=>{await h.hooks.context?.();}});
  return h;
}

test('Antigravity requires an editor-bound transport before any automated input',async()=>{
  const h=await transportHarness('paste');
  const inserter=h.createRuntimeInserter({...h.options,editorModel:'antigravity',
    inputMode:'paste',inputMethod:'type',pinEditor:true,recheckDraft:true});
  assert.equal((await inserter.insert('你好',undefined,()=>assert.fail('No Antigravity input should dispatch'))).code,
    'ANTIGRAVITY_DIRECT_UNAVAILABLE');
});

for(const blank of ['','\u200b','\n'])test('Antigravity pastes once into blank Message input ('+JSON.stringify(blank)+')',async()=>{
  const h=await antigravityPasteHarness(),body='第一行 😀\n第二行';
  h.field.value=blank;
  h.field.textInputState.selection={location:blank.length,length:0};
  h.hooks.consume=async consume=>{
    h.field.value='';
    h.field.textInputState.selection={location:0,length:0};
    await consume();
  };
  assert.equal((await h.inserter.insert(body,undefined,undefined,()=>true)).code,'VERIFIED_TEXT');
  assert.equal(h.field.value,body);
  assert.deepEqual(h.field.textInputState.selection,{location:body.length,length:0});
  assert.deepEqual(h.calls,['stage','paste','restore']);
  assert.equal(h.state.clipboard,'original');
});

test('Antigravity pastes over multiline UTF-16 selection including emoji and stops on scene or focus change',async()=>{
  const h=await antigravityPasteHarness(),body='替换\n宇宙';
  h.field.value='hello 😀\nworld!';
  h.field.textInputState.selection={location:9,length:5};
  assert.equal((await h.inserter.insert(body,undefined,undefined,()=>true)).code,'VERIFIED_TEXT');
  assert.equal(h.field.value,'hello 😀\n'+body+'!');
  assert.deepEqual(h.field.textInputState.selection,{location:9+body.length,length:0});
  assert.deepEqual(h.calls,['stage','paste','restore']);
  h.field.focused=false;
  const blurred=await h.inserter.insert('再试',undefined,undefined,()=>true);
  assert.equal(blurred.code,'NO_INPUT_FOCUS');
  assert.equal(blurred.actionState,'not_started');
  assert.equal(h.calls.length,3);
});

test('Antigravity waits for unsettled Chromium AX selection during readback instead of stopping early',async()=>{
  const h=await antigravityPasteHarness(),body='下一条提示词。';
  h.field.value='第一条提示词。';
  h.field.textInputState.selection={location:7,length:0};
  let readbackReads=0;
  const realRead=h.hooks.read;
  h.hooks.consume=async consume=>{
    const snapshot=h.field.value;
    await consume();
    const settled=h.field.value;
    h.hooks.read=()=>{
      readbackReads++;
      if(readbackReads===1){
        h.field.value=snapshot;
        h.field.textInputState.selection={location:7+body.length,length:0};
      }else if(readbackReads===2){
        h.field.value=snapshot;
        h.field.textInputState.selection=null;
      }else{
        h.field.value=settled;
        h.field.textInputState.selection={location:7+body.length,length:0};
      }
      return realRead?.();
    };
  };
  const ok=await h.inserter.insert(body,undefined,undefined,()=>true);
  assert.equal(ok.code,'VERIFIED_TEXT');
  assert.equal(ok.actionState,'acknowledged');
  assert.equal(h.field.value,'第一条提示词。'+body);
  assert.deepEqual(h.calls,['stage','paste','restore']);
  assert.equal(h.state.clipboard,'original');

  const broken=await antigravityPasteHarness();
  broken.field.value='旧稿';
  broken.field.textInputState.selection={location:2,length:0};
  broken.hooks.consume=async ()=>{broken.field.textInputState.selection=null;};
  const blocked=await broken.inserter.insert('新词',undefined,undefined,()=>true);
  assert.equal(blocked.code,'SELECTION_UNREADABLE');
  assert.equal(blocked.actionState,'unknown');
  assert.deepEqual(broken.calls,['stage','paste']);
  assert.equal(broken.state.clipboard,'新词');
});

test('Antigravity verifies consecutive pastes via AXStaticText children when AXValue freezes (single-line, shrink, and multiline)',async()=>{
  // 1. Live single-line Chromium freeze (43389 pattern): AXValue freezes at Paste 1 across Paste 2 & Paste 3.
  const h=await antigravityPasteHarness();
  let logicalDraft='第一句。';
  h.field.value='第一句。';
  h.field.textInputState.selection={location:4,length:0};
  h.setEditorChildren(['第一句。']);
  h.hooks.consume=async ()=>{
    const {location,length}=h.field.textInputState.selection;
    logicalDraft=logicalDraft.slice(0,location)+h.state.clipboard+logicalDraft.slice(location+length);
    h.field.textInputState.selection={location:location+h.state.clipboard.length,length:0};
    // AXTextArea.value stays frozen at '第一句。' while child AXStaticText updates.
    h.setEditorChildren([logicalDraft]);
  };
  const paste2=await h.inserter.insert('第二句。',undefined,undefined,()=>true);
  assert.equal(paste2.code,'VERIFIED_TEXT');
  assert.equal(paste2.actionState,'acknowledged');
  assert.equal(logicalDraft,'第一句。第二句。');
  const paste3=await h.inserter.insert('第三句。',undefined,undefined,()=>true);
  assert.equal(paste3.code,'VERIFIED_TEXT');
  assert.equal(paste3.actionState,'acknowledged');
  assert.equal(logicalDraft,'第一句。第二句。第三句。');
  assert.equal(h.state.clipboard,'original');

  // 2. Selection-shrink stale AXValue caught cleanly before next click.
  const s=await antigravityPasteHarness();
  s.field.value='很长很长的旧草稿';
  s.setEditorChildren(['短']);
  s.field.textInputState.selection={location:1,length:0};
  s.hooks.consume=async()=>{
    s.setEditorChildren(['短追加']);
    s.field.textInputState.selection={location:3,length:0};
  };
  const shrink=await s.inserter.insert('追加',undefined,undefined,()=>true);
  assert.equal(shrink.code,'VERIFIED_TEXT');

  // 3. Multiline blank-line draft (\n\n) where AXValue freezes (43554 pattern): collapsed caret passes, selection rejects.
  const m=await antigravityPasteHarness();
  m.field.value='第一行\n\n第三行 😀';
  m.field.textInputState.selection={location:11,length:0};
  m.setEditorChildren(['第一行','第三行 😀']);
  m.hooks.consume=async()=>{
    const {location,length}=m.field.textInputState.selection;
    m.field.textInputState.selection={location:location+m.state.clipboard.length,length:0};
    m.setEditorChildren(['第一行','第三行 😀','第四行']);
  };
  assert.equal((await m.inserter.insert('\n第四行',undefined,undefined,()=>true)).code,'VERIFIED_TEXT');
  m.hooks.consume=async()=>{
    const {location,length}=m.field.textInputState.selection;
    m.field.textInputState.selection={location:location+m.state.clipboard.length,length:0};
    m.setEditorChildren(['第一行','第三行 😀','第四行末']);
  };
  assert.equal((await m.inserter.insert('末',undefined,undefined,()=>true)).code,'VERIFIED_TEXT');
  m.field.textInputState.selection={location:14,length:2};
  assert.equal((await m.inserter.insert('改',undefined,undefined,()=>true)).code,'SELECTION_UNREADABLE');
});

for(const current of [true,false,null])test('legacy paste stages only with a confirmed clipboard version '+current,async()=>{
  const h=await transportHarness('paste'),body='  文字\n第二行 😀  ';
  h.state.clipboard='clipboard sentinel';
  const result=await h.inserter.insert(body,undefined,undefined,()=>current);
  assert.equal(result.status,current===true?'inserted':'rejected');
  assert.equal(result.code,current===true?'VERIFIED_TEXT':current===false?'CLIPBOARD_CHANGED':'CLIPBOARD_UNVERIFIABLE');
  assert.equal(h.field.value,'draft '+(current===true?body:''));
  assert.equal(h.calls.includes('paste'),current===true);
  assert.equal(h.state.clipboard,'clipboard sentinel');
  assert.equal(h.calls.includes('stage'),current===true);
  assert.equal(h.calls.includes('restore'),current===true);
});

for(const [method, model, body, usesPaste] of [
  ['type','plain','文字\n第二行 😀',false], ['paste','plain','正文',true],
  ['auto','plain','single line',false], ['auto','plain','first\nsecond',true],
  ['auto','opencode','single line',true],
])test('transport '+method+' '+model+' '+JSON.stringify(body),async()=>{
  const h=await transportHarness(method,model);
  const result=await h.inserter.insert(body);
  assert.equal(result.status,'inserted');
  assert.equal(model==='opencode'?h.logical:h.field.value,(model==='plain'?'draft ':'')+body);
  assert.equal(h.state.clipboard,'original');
  assert.equal(h.calls.includes('stage'),usesPaste);assert.equal(h.calls.includes('paste'),usesPaste);
  assert.equal(h.calls.includes('restore'),usesPaste);assert.equal(pasted(h).length,usesPaste?0:1);
});

for(const method of ['type','paste','auto'])test('confirmed non-text focus never activates the composer or stages text: '+method,async()=>{
  const h=await transportHarness(method);
  h.field.focused=false;h.field.textInputState=null;
  h.state.pointer={x:20,y:40};
  const result=await h.inserter.insert('完整正文 😀\n第二行');
  assert.equal(result.status,'rejected');assert.equal(result.code,'NO_INPUT_FOCUS');
  assert.equal(result.actionState,'not_started');assert.equal(result.phase,'preflight');
  assert.equal(h.field.value,'draft ');assert.equal(h.state.clipboard,'original');
  assert.deepEqual(mutations(h),[]);
});

test('desktop toolbar focuses a blank OpenCode editor and subsequent clicks use its existing caret',async()=>{
  const h=await transportHarness('auto','opencode');
  h.field.focused=false;
  h.field.textInputState=null;
  const clickPoint=h.runtime.mouse.clickPoint;
  h.runtime.mouse.clickPoint=async point=>{
    await clickPoint(point);
    h.field.textInputState={unit:'utf16',selection:{location:0,length:0},composition:'unknown'};
  };
  const inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',
    inputMethod:'auto',editorModel:'opencode',focusEditor:true});
  for(const text of ['总结','润色',' 下一步 😀 e\u0301\n  结束  ']){
    const result=await inserter.insert(text);
    assert.equal(result.code,'TEXT_OBSERVED');
  }
  assert.equal(h.logical,'总结润色 下一步 😀 e\u0301\n  结束  ');
  assert.equal(focused(h).length,1);
  assert.equal(h.calls.filter(call=>call==='paste').length,3);
  assert.equal(h.state.clipboard,'original');
});

for(const scenario of ['ambiguous editor','window switch','changed selection','changed caret'])
test('desktop toolbar leaves the draft untouched after '+scenario,async()=>{
  const h=await transportHarness('paste');
  h.field.focused=false;
  h.field.textInputState.selection={location:0,length:scenario==='changed caret'?0:2};
  if(scenario==='ambiguous editor')h.hooks.find=()=>{throw fail('AMBIGUOUS_TARGET');};
  if(scenario==='window switch')h.hooks.read=()=>{h.state.active.pid=99;};
  const focusMovesRange=scenario==='changed selection'||scenario==='changed caret';
  if(focusMovesRange){
    const clickPoint=h.runtime.mouse.clickPoint;
    h.runtime.mouse.clickPoint=async point=>{
      await clickPoint(point);
      h.field.textInputState.selection={location:2,length:0};
    };
  }
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'paste',focusEditor:true});
  const result=await inserter.insert('BODY');
  assert.equal(result.code,{'ambiguous editor':'AMBIGUOUS_TARGET','window switch':'NOT_FOREGROUND',
    'changed selection':'CARET_CHANGED','changed caret':'CARET_CHANGED'}[scenario]);
  assert.equal(h.field.value,'draft ');
  assert.equal(h.state.clipboard,'original');
  assert.equal(h.calls.includes('paste'),false);
  assert.equal(h.calls.includes('stage'),false);
  assert.equal(focused(h).length,focusMovesRange?1:0);
});

for(const uncertain of ['other-editor','unknown','ambiguous','incomplete','regained','same-window-switch','switched'])
test('unfocused editor is not proof for copying: '+uncertain,async()=>{
  const h=await transportHarness('paste');h.field.focused=false;
  const otherEditor={role:'textField',nativeRole:'AXTextField',identifier:'other',focused:true,children:[]};
  if(uncertain==='other-editor'||uncertain==='ambiguous')h.state.extra.push(otherEditor);
  if(uncertain==='other-editor')h.state.focusedControl=null;
  if(uncertain==='unknown')h.state.focusedControl.focused=null;
  if(uncertain==='incomplete')h.state.complete=false;
  if(uncertain==='regained')h.hooks.snapshot=()=>{h.field.focused=true;};
  if(uncertain==='same-window-switch')h.hooks.read=()=>{
    if(h.state.snapshots>0){h.state.focusedControl=null;h.state.extra=[otherEditor];}
  };
  if(uncertain==='switched')h.hooks.snapshot=()=>{h.state.active.pid=99;};
  const result=await h.inserter.insert('body');
  assert.equal(result.status,'rejected');assert.notEqual(result.code,'NO_INPUT_FOCUS');
  if(uncertain==='same-window-switch')assert.equal(result.code,'FOCUS_CHANGED');
  assert.equal(h.state.clipboard,'original');assert.equal(h.field.value,'draft ');
  assert.deepEqual(mutations(h),[]);
});

for(const method of ['type','paste'])test('replaces only the focused UTF-16 selection: '+method,async()=>{
  const h=await transportHarness(method),body='中文\n😀';
  h.field.value='left😀 selected🚀 right';
  h.field.textInputState.selection={location:'left😀 '.length,length:'selected🚀'.length};
  const result=await h.inserter.insert(body);
  assert.equal(result.verified,true);assert.equal(h.field.value,'left😀 '+body+' right');
  assert.deepEqual(mutations(h),method==='paste'?['stage','paste','restore']:[['type',body]]);
  assert.equal(h.state.clipboard,'original');
});

test('paste remains staged until complete readback, including delayed partial values',async()=>{
  const h=await transportHarness('paste');let waits=0,consume;
  h.hooks.consume=fn=>{h.field.value='draft B';consume=fn;};
  h.hooks.delay=async()=>{
    assert.equal(h.state.clipboard,'BODY');
    if(++waits===3){h.field.value='draft ';await consume();}
  };
  assert.equal((await h.inserter.insert('BODY')).verified,true);
  assert.equal(h.field.value,'draft BODY');assert.equal(waits,3);assert.equal(h.state.clipboard,'original');
});

for(const method of ['auto','paste'])test(method+' stops when the clipboard cannot be saved without trying another transport',async()=>{
  const h=await transportHarness(method);h.hooks.stage=()=>{throw fail('UNSUPPORTED_FORMAT');};
  const result=await h.inserter.insert('BODY\nTAIL');
  assert.equal(result.code,'UNSUPPORTED_FORMAT');assert.equal(result.actionState,'not_started');
  assert.deepEqual(mutations(h),[]);assert.equal(h.state.clipboard,'original');
  assert.equal(h.field.value,'draft ');
});

for(const scenario of ['cancel','focus-after-staging','caret-after-staging','changed-before-dispatch','changed-after-dispatch','key-error','readback-timeout','partial-readback','unsettled-new-copy','restore-error'])
test('paste cleanup: '+scenario,async()=>{
  const h=await transportHarness('paste');
  if(scenario==='cancel')h.hooks.stage=()=>{void h.inserter.dispose();};
  if(scenario==='focus-after-staging')h.hooks.stage=()=>{h.field.focused=false;};
  if(scenario==='caret-after-staging')h.hooks.stage=()=>{h.field.textInputState.selection.location=0;};
  if(scenario==='changed-before-dispatch')h.hooks.read=()=>{if(h.calls.includes('stage'))h.state.clipboard='new copy';};
  if(scenario==='changed-after-dispatch')h.hooks.consume=async consume=>{await consume();h.state.clipboard='new copy';};
  if(scenario==='key-error')h.hooks.consume=()=>{throw fail('KEY_FAILED');};
  if(scenario==='readback-timeout')h.hooks.consume=()=>{};
  if(scenario==='partial-readback')h.hooks.consume=()=>{h.field.value='draft BO';};
  if(scenario==='unsettled-new-copy')h.hooks.consume=()=>{h.state.clipboard='new copy';};
  if(scenario==='restore-error')h.hooks.restore=()=>{throw fail('RESTORE_FAILED');};
  const result=await h.inserter.insert('BODY');
  const expected={cancel:'STALE_TARGET','focus-after-staging':'FOCUS_CHANGED','caret-after-staging':'CARET_CHANGED',
    'changed-before-dispatch':'CLIPBOARD_CHANGED','changed-after-dispatch':'VERIFIED_TEXT',
    'key-error':'KEY_FAILED','readback-timeout':'READBACK_MISMATCH','partial-readback':'READBACK_MISMATCH',
    'unsettled-new-copy':'READBACK_MISMATCH','restore-error':'VERIFIED_TEXT'};
  assert.equal(result.code,expected[scenario]);assert.equal(pasted(h).length,0);
  const prevented=['cancel','focus-after-staging','caret-after-staging','changed-before-dispatch'].includes(scenario);
  const unsettled=['key-error','readback-timeout','partial-readback','unsettled-new-copy'].includes(scenario);
  assert.deepEqual(mutations(h),prevented?['stage','restore']:unsettled?['stage','paste']:['stage','paste','restore']);
  if(prevented){assert.equal(result.actionState,'not_started');assert.equal(h.field.value,'draft ');}
  if(scenario==='restore-error')assert.equal(result.clipboardRestore,'failed');
  else assert.equal(h.state.clipboard,scenario.startsWith('changed-')||scenario==='unsettled-new-copy'?'new copy':unsettled?'BODY':'original');
  if(unsettled){
    assert.equal(result.actionState,'unknown');
    assert.equal(h.field.value,scenario==='partial-readback'?'draft BO':'draft ');
    const actions=mutations(h);
    assert.equal((await h.inserter.insert('NEXT')).code,'INPUT_BLOCKED');
    assert.deepEqual(mutations(h),actions);
  }
});

test('paste checks clipboard after the caller has entered its dispatch guard',async()=>{
  const h=await transportHarness('paste');
  const result=await h.inserter.insert('BODY',undefined,run=>{
    if(h.calls.includes('stage'))h.state.clipboard='new copy';
    return run();
  });
  assert.equal(result.code,'CLIPBOARD_CHANGED');
  assert.equal(result.actionState,'not_started');
  assert.equal(h.field.value,'draft ');
  assert.equal(h.state.clipboard,'new copy');
  assert.deepEqual(mutations(h),['stage','restore']);
});

test('desktop paste does not stage text after a caret change in the last window check',async()=>{
  const h=await transportHarness('paste');
  h.field.textInputState.composition='inactive';
  const active=h.runtime.window.getActiveWindow;
  h.runtime.window.getActiveWindow=async()=>{
    if(h.state.reads===2)h.field.textInputState.selection={location:0,length:2};
    return active();
  };
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'paste',recheckDraft:true});
  const result=await inserter.insert('BODY');
  assert.equal(result.code,'CARET_CHANGED');
  assert.equal(result.actionState,'not_started');
  assert.equal(h.field.value,'draft ');
  assert.deepEqual(mutations(h),[]);
  assert.equal(h.state.clipboard,'original');
});

for(const method of ['type','paste'])
test('desktop '+method+' rejects an exact readback invalidated during the final window check',async()=>{
  const h=await transportHarness(method);
  h.field.textInputState.composition='inactive';
  const active=h.runtime.window.getActiveWindow;
  h.runtime.window.getActiveWindow=async()=>{
    if(h.field.value==='draft BODY'){
      h.field.value='draft BODY and concurrent edit';
      h.field.textInputState.selection={location:h.field.value.length,length:0};
      h.state.clipboard='new copy';
    }
    return active();
  };
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:method,recheckDraft:true});
  const result=await inserter.insert('BODY');
  assert.equal(result.code,'DRAFT_CHANGED');
  assert.equal(result.actionState,'unknown');
  assert.equal(h.field.value,'draft BODY and concurrent edit');
  assert.equal(h.state.clipboard,'new copy');
  assert.deepEqual(mutations(h),method==='type'?[['type','BODY']]:['stage','paste']);
  assert.equal((await inserter.insert('BODY')).code,'INPUT_BLOCKED');
});

for(const [current,code] of [[false,'CLIPBOARD_CHANGED'],[null,'CLIPBOARD_UNVERIFIABLE']])
test('paste checks the click clipboard revision before staging: '+code,async()=>{
  const h=await transportHarness('paste');
  let revisionCurrent=true;
  const result=await h.inserter.insert('BODY',undefined,run=>{
    h.state.clipboard='new copy';revisionCurrent=current;
    return run();
  },()=>revisionCurrent);
  assert.equal(result.code,code);
  assert.equal(result.actionState,'not_started');
  assert.equal(h.field.value,'draft ');
  assert.equal(h.state.clipboard,'new copy');
  assert.deepEqual(mutations(h),[]);
});

test('paste awaits a deferred staging guard without switching to type',async()=>{
  const h=await transportHarness('paste');
  let entered,release,dispatches=0;
  const staging=new Promise(resolve=>{entered=resolve;});
  const stagingAllowed=new Promise(resolve=>{release=resolve;});
  const insertion=h.inserter.insert('BODY',undefined,async run=>{
    if(++dispatches===1){entered();await stagingAllowed;}
    return run();
  });
  await staging;
  await new Promise(setImmediate);
  const beforeStaging=mutations(h);
  release();
  const result=await insertion;
  assert.deepEqual(beforeStaging,[]);
  assert.equal(result.code,'VERIFIED_TEXT');
  assert.deepEqual(mutations(h),['stage','paste','restore']);
});

// Measured Codex model; this remains a dependency simulation, not native proof.
async function codexPasteHarness(draft='',name='随心输入') {
  const h=await pasteHarness(draft);h.logical=draft;
  h.runtime.Command={run:async()=>({stdout:'focused\n'})};
  h.field.name=name;h.field.nativeRole='AXTextArea';
  const project=()=>{h.field.value=h.logical||name+'\n';};project();
  h.runtime.keyboard.type=async text=>{
    const range=h.field.textInputState.selection;
    h.calls.push(['type',text]);
    if(h.hooks.paste)return h.hooks.paste(text);
    h.logical=h.logical.slice(0,range.location)+text+h.logical.slice(range.location+range.length);
    h.field.textInputState.selection={location:range.location+text.length,length:0};project();
  };
  h.inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',editorModel:'codex',
    nativeRole:'AXTextArea',searchDepth:64});
  return h;
}

for(const model of ['codex','claude-code','opencode'])
for(const state of ['active','marked range','unfocused unknown'])
test('desktop draft writing stops before input with '+state+': '+model,async()=>{
  const h=model==='codex'?await codexPasteHarness('draft'):await pasteHarness('draft');
  h.field.focused=state!=='unfocused unknown';
  if(state==='active')h.field.textInputState.composition='active';
  if(state==='marked range')h.field.textInputState.markedRange={location:0,length:1};
  h.inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',inputMethod:'type',
    editorModel:model,focusEditor:true,recheckDraft:true,
    ...(model==='codex'?{nativeRole:'AXTextArea',searchDepth:64}:{})});
  const result=await h.inserter.insert('正文',()=>assert.fail('IME uncertainty cannot authorize copy'));
  assert.equal(result.code,state==='unfocused unknown'?'IME_UNVERIFIABLE':'IME_ACTIVE');
  assert.equal(result.actionState,'not_started');
  assert.equal(h.field.focused,state!=='unfocused unknown');
  assert.equal(h.field.value,'draft');
  assert.deepEqual(mutations(h),[]);
});

for(const model of ['claude-code','opencode'])
test('desktop accepts the web draft projection with a focused UTF-16 selection: '+model,async()=>{
  const h=await transportHarness('auto',model),body='中文\n第二行 😀';
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'auto',editorModel:model,
    focusEditor:true,recheckDraft:true});
  for(const text of [body, '\n再追加']){
    const result=await inserter.insert(text);
    assert.equal(result.code,'TEXT_OBSERVED');
    assert.equal(result.actionState,'acknowledged');
    assert.equal(result.verified,false);
  }
  assert.equal(model==='opencode'?h.logical:h.field.value,(model==='opencode'?'':'draft ')+body+'\n再追加');
  assert.deepEqual(mutations(h),['stage','paste','restore','stage','paste','restore']);
});

for(const name of ['随心输入','和 Codex 一起工作'])
for(const draft of ['', '  原稿 😀 e\u0301\n\t尾部  ', '\n',name+'\n'])
test('Codex focused paste preserves exact text and unknown IME '+JSON.stringify({name,draft}),async()=>{
  const h=await codexPasteHarness(draft,name),body='  正文 😀 e\u0301\n\t  ';
  const result=await h.inserter.insert(body);
  assert.equal(result.code,draft?'VERIFIED_TEXT':'READBACK_MISMATCH');
  assert.equal(result.actionState,draft?'acknowledged':'unknown');
  assert.equal(h.logical,draft+body);assert.equal(h.field.value,draft+body);
  assert.equal(h.field.textInputState.composition,'unknown');
  assert.deepEqual(mutations(h),[['type',body]]);
  assert.equal(h.state.snapshots,0);assert.equal(h.state.reads,draft?3:22);
});

test('Codex consecutive middle-caret inserts do not move the caret or add separators',async()=>{
  const h=await codexPasteHarness('前😀e\u0301 尾  ');h.field.textInputState.selection.location=5;
  for(const body of ['BODY',' NEXT'])assert.equal((await h.inserter.insert(body)).verified,true);
  assert.equal(h.logical,'前😀e\u0301BODY NEXT 尾  ');
  assert.deepEqual(mutations(h),[['type','BODY'],['type',' NEXT']]);
});

for(const name of ['随心输入','和 Codex 一起工作'])
for(const literalLine of [false,true])
test('pinned macOS Codex verifies LF at zero against the exact text and UTF-16 caret '+JSON.stringify({name,literalLine}),async()=>{
  const h=await codexPasteHarness('\n',name);
  h.runtime.System.getPlatformInfo=()=>({os:'darwin'});
  h.state.clipboard='original';
  h.field.textInputState.selection={location:0,length:0};
  const find=h.runtime.Accessibility.find;
  h.runtime.Accessibility.find=(selector,options)=>{
    assert.equal(options.enableRendererAccessibility,true);
    return find(selector,options);
  };
  const inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',inputMethod:'type',
    editorModel:'codex',nativeRole:'AXTextArea',searchDepth:64,pinEditor:true,recheckDraft:true});
  await inserter.prepare();
  if(!literalLine)h.logical='';
  const bodies=['正文 😀','第二条','第三条'];
  let text='';
  for(const body of bodies){
    text+=body;
    assert.equal((await inserter.insert(body)).code,'VERIFIED_TEXT');
    assert.equal(h.field.value,text+(literalLine?'\n':''));
    assert.deepEqual(h.field.textInputState.selection,{location:text.length,length:0});
  }
  assert.deepEqual(mutations(h),bodies.map(body=>['type',body]));
  assert.equal(h.state.clipboard,'original');
  await inserter.dispose();
});

test('pinned macOS Codex observes a changed exact blank-draft splice separately from the caret',async()=>{
  const h=await codexPasteHarness('\n','和 Codex 一起工作');
  h.runtime.System.getPlatformInfo=()=>({os:'darwin'});
  h.field.textInputState.selection={location:0,length:0};
  const inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',inputMethod:'type',
    editorModel:'codex',nativeRole:'AXTextArea',searchDepth:64,pinEditor:true,recheckDraft:true});
  await inserter.prepare();
  const first='第一条 😀',next='下一条';
  h.hooks.paste=text=>{h.field.value=text;h.logical=text;};
  assert.deepEqual({...await inserter.insert(first)},{
    status:'inserted',code:'TEXT_OBSERVED',actionState:'acknowledged',verified:false,
  });
  assert.equal((await inserter.insert(first)).code,'LATE_TEXT_CONFIRMED');
  assert.deepEqual(mutations(h),[['type',first]]);
  h.field.textInputState.selection={location:first.length,length:0};
  delete h.hooks.paste;
  assert.equal((await inserter.insert(next)).code,'VERIFIED_TEXT');
  assert.equal(h.field.value,first+next);
  assert.deepEqual(h.field.textInputState.selection,{location:(first+next).length,length:0});
  assert.deepEqual(mutations(h),[['type',first],['type',next]]);
  await inserter.dispose();
});

test('pinned macOS Codex distinguishes observation timeout from a dispatched literal',async()=>{
  const h=await codexPasteHarness('草稿');
  h.runtime.System.getPlatformInfo=()=>({os:'darwin'});
  const inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',inputMethod:'type',
    editorModel:'codex',nativeRole:'AXTextArea',searchDepth:64,pinEditor:true,recheckDraft:true});
  await inserter.prepare();
  h.hooks.read=()=>{throw fail('TIMEOUT',{actionState:'unknown'});};
  assert.deepEqual({...await inserter.insert('A')},{status:'rejected',code:'TIMEOUT',actionState:'not_started',phase:'preflight'});
  assert.deepEqual(mutations(h),[]);
  h.hooks.read=()=>{if(h.field.value==='草稿A')throw fail('TIMEOUT',{actionState:'not_started'});};
  const result=await inserter.insert('A');
  assert.equal(result.phase,'readback');assert.equal(result.actionState,'unknown');assert.equal(result.clipboardIndependent,true);
  delete h.hooks.read;
  assert.equal((await inserter.insert('A')).code,'LATE_TEXT_CONFIRMED');
  assert.deepEqual(mutations(h),[['type','A']]);await inserter.dispose();
});
test('Codex literal placeholder text at caret zero is never stripped from the draft',async()=>{
  const h=await codexPasteHarness('随心输入\n');h.field.textInputState.selection.location=0;
  assert.equal((await h.inserter.insert('BODY')).verified,true);
  assert.equal(h.logical,'BODY随心输入\n');assert.equal(h.field.value,'BODY随心输入\n');
  assert.deepEqual(pasted(h),[['type','BODY']]);
});

test('Codex cannot verify an overwrite that resembles replacing an empty placeholder',async()=>{
  const h=await codexPasteHarness('随心输入\n');h.field.textInputState.selection.location=0;
  h.hooks.paste=text=>{h.field.value=text;h.field.textInputState.selection.location=text.length;};
  const result=await h.inserter.insert('BODY');
  assert.equal(result.code,'READBACK_MISMATCH');assert.equal(result.actionState,'unknown');
  assert.equal((await h.inserter.insert('BODY')).code,'INPUT_BLOCKED');
  assert.deepEqual(mutations(h),[['type','BODY']]);
});

for(const focus of [false,true])for(const draft of ['', '原稿 😀\n  ','随心输入\n'])
test('Codex preserves placeholder-shaped draft and edits only a focused selection '+JSON.stringify({focus,draft}),async()=>{
  const h=await codexPasteHarness(draft);h.field.focused=focus;
  const length=Math.min(draft.length,2);
  h.field.textInputState.selection={location:0,length};
  const result=await h.inserter.insert('BODY');
  assert.equal(result.code,focus?(draft?'VERIFIED_TEXT':'READBACK_MISMATCH'):'NO_INPUT_FOCUS');
  assert.equal(result.actionState,focus?(draft?'acknowledged':'unknown'):'not_started');
  assert.equal(h.logical,focus?'BODY'+draft.slice(length):draft);
  assert.deepEqual(mutations(h),focus?[['type','BODY']]:[]);
});

for(const change of ['name','native-role','active-ime','marked-range','selection','draft-before-input','caret-before-input','focus-before-input'])
test('Codex rejects '+change+' before dispatch without authorizing a copy',async()=>{
  const h=await codexPasteHarness('draft');
  if(change==='name')h.field.name='Search';
  if(change==='native-role')h.field.nativeRole='AXTextField';
  if(change==='active-ime')h.field.textInputState.composition='active';
  if(change==='marked-range')h.field.textInputState.markedRange={location:0,length:1};
  if(change==='selection')h.field.textInputState.selection.location=100;
  if(change==='draft-before-input')h.hooks.read=()=>{if(h.state.reads===2)h.field.value='other draft';};
  if(change==='caret-before-input')h.hooks.read=()=>{if(h.state.reads===2)h.field.textInputState.selection.location=0;};
  if(change==='focus-before-input')h.hooks.read=()=>{if(h.state.reads===2)h.field.focused=false;};
  const result=await h.inserter.insert('BODY');
  assert.equal(result.status,'rejected');assert.equal(result.actionState,'not_started');
  assert.notEqual(result.code,'NO_INPUT_FOCUS');assert.deepEqual(mutations(h),[]);
});

for(const value of ['BODY','draftBODY!','unchanged','throws'])
test('Codex unknown '+value+' preserves single dispatch and latches subsequent input',async()=>{
  const h=await codexPasteHarness('draft');
  h.hooks.paste=()=>{if(value==='throws')throw fail('TIMEOUT',{actionState:'unknown'});
    if(value!=='unchanged')h.field.value=value;};
  const result=await h.inserter.insert('BODY');
  assert.equal(result.status,'blocked');assert.equal(result.actionState,'unknown');
  const count=h.calls.length;assert.equal((await h.inserter.insert('BODY')).code,'INPUT_BLOCKED');
  assert.equal(h.calls.length,count);assert.equal(pasted(h).length,1);
});

test('Codex requires measured native role and depth 64 before target access',async()=>{
  const h=await codexPasteHarness();
  for(const options of [{nativeRole:'AXTextField',searchDepth:64},{nativeRole:'AXTextArea',searchDepth:32}]){
    const helper=h.createRuntimeInserter({...h.options,...options,inputMode:'paste',editorModel:'codex',
      getTarget:async()=>assert.fail('missing Codex evidence must reject')});
    assert.equal((await helper.insert('BODY')).code,'EDITOR_EVIDENCE_REQUIRED');
  }
  assert.deepEqual(h.calls,[]);
});

for(const scenario of ['converted','plain text','existing card','duplicate card','changed selection','unknown invoke'])
test('macOS Codex long paste handles '+scenario+' with one paste',async()=>{
  const h=await codexPasteHarness('前😀后'),body='开头\n'+'正文'.repeat(2600);
  const show={role:'button',nativeRole:'AXButton',name:'在文本框中显示',enabled:true,children:[]};
  const remove={...show,name:'移除粘贴的文本附件'};
  const card=[show,remove],action={id:'show-attachment'};
  const range=h.field.textInputState.selection={location:1,length:2};
  const ax=h.runtime.Accessibility;
  const {snapshot,find,read,release}=ax;
  ax.snapshot=options=>snapshot({...options,properties:[...options.properties,'focused']});
  ax.find=(selector,options)=>{
    if(selector.role!=='button')return find(selector,options);
    assert.deepEqual(clone(options.within),h.target);
    assert.equal(selector.name,show.name);
    return action;
  };
  ax.read=(ref,options)=>ref===action?{properties:show}:read(ref,options);
  ax.release=ref=>ref===action?true:release(ref);
  ax.perform=async(ref,command)=>{
    assert.equal(ref,action);
    assert.deepEqual(clone(command),{action:'invoke'});
    h.calls.push('show');
    if(scenario==='unknown invoke')return {actionState:'unknown'};
    await h.runtime.keyboard.type(body);
    h.state.extra=[];
    return {actionState:'acknowledged'};
  };
  if(scenario==='existing card')h.state.extra=card;
  h.runtime.System.getPlatformInfo=()=>({os:'darwin'});
  h.runtime.clipboard.stageText=text=>{
    assert.equal(text,body); h.calls.push('stage');
    h.state.clipboard=text;
    return {isCurrent:()=>true,restore:()=>{h.calls.push('restore');return true;}};
  };
  h.runtime.UI={getMenuItems:async options=>{
    assert.deepEqual(clone(options),{within:h.target,maxDepth:1,timeout:1500});
    return {items:[{nativeRole:'AXMenuBarItem',name:'Edit',enabled:true}],complete:false,reason:'unmaterialized'};
  },tapMenuItem:async(path,options)=>{
    assert.deepEqual(clone(options),{within:h.target,timeout:2500});
    assert.deepEqual(clone(path),['Edit','Paste']);h.calls.push('paste');
    if(scenario==='plain text')await h.runtime.keyboard.type(body);
    else h.state.extra=scenario==='duplicate card'||scenario==='existing card'?[...card,...card]:card;
    if(scenario==='changed selection')range.location=0;
    return {actionState:'acknowledged',completedLevels:2};
  }};
  const inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',inputMethod:'auto',
    editorModel:'codex',nativeRole:'AXTextArea',searchDepth:64,pinEditor:true,recheckDraft:true});
  await inserter.prepare();
  const outcome=await inserter.insert(body,undefined,undefined,()=>true);
  const succeeded=['converted','plain text'].includes(scenario);
  assert.equal(outcome.actionState,succeeded?'acknowledged':'unknown');
  assert.equal(h.calls.filter(x=>x==='paste').length,1);
  assert.equal(h.calls.filter(x=>x==='show').length,['converted','unknown invoke'].includes(scenario)?1:0);
  assert.equal(h.calls.filter(x=>x==='restore').length,succeeded?1:0);
  assert.equal(h.logical,succeeded?'前'+body+'后':'前😀后');
  assert.equal(pasted(h).length,succeeded?1:0);
  if(succeeded)assert.deepEqual(h.field.textInputState.selection,{location:1+body.length,length:0});
  else assert.equal((await inserter.insert(body)).code,'INPUT_BLOCKED');
  assert.equal(h.calls.filter(x=>x==='paste').length,1);
  await inserter.dispose();
});

test('Codex unnamed discovery and prepared reference retain depth 64 with no preflight input',async()=>{
  const h=await codexPasteHarness('existing draft');
  const snapshot=h.runtime.Accessibility.snapshot,find=h.runtime.Accessibility.find;
  h.runtime.Accessibility.snapshot=async options=>{assert.equal(options.maxDepth,64);return snapshot(options);};
  h.runtime.Accessibility.find=async(...args)=>{assert.equal(args[1].maxDepth,64);return find(...args);};
  const measured=await h.discoverRuntimeEditor({...h.options,editorSelector:undefined,
    editorDiscovery:{role:'textField',nativeRole:'AXTextArea',maxDepth:64}});
  assert.equal(measured.searchDepth,64);assert.equal(measured.nativeRole,'AXTextArea');
  await h.inserter.prepare();assert.deepEqual(h.calls,['find']);assert.equal(h.state.reads,0);
  assert.equal((await h.inserter.insert('BODY')).verified,true);
  assert.deepEqual(h.calls.filter(c=>c==='find'||c==='release'),['find','release']);
});

for(const draft of ['', '  草稿\r\n\t😀 e\u0301  ', '末尾\n\n', ' '.repeat(3)])
test('ordinary paste preserves exact draft and full body, draft length '+draft.length,async()=>{
  const h=await pasteHarness(draft),body='  正文 e\u0301 😀\n\t尾部  ';
  const expected=draft+body;
  const result=await h.inserter.insert(body);
  assert.deepEqual(clone(result),{status:'inserted',code:'VERIFIED_TEXT',actionState:'acknowledged',verified:true});
  assert.equal(h.field.value,expected);
  assert.deepEqual(pasted(h),[['type',body]]);
  assert.equal(focused(h).length,0);
  assert.equal(h.calls.at(-1),'release');
});

async function claudePasteHarness(draft='',options={}) {
  const editorModel=options.editorModel||'claude-code';
  const projection=options.projection||(text=>!text?'\n':text.replace(/\n\n/g,'\n')+(text.endsWith('\n')?'\n':''));
  const length=text=>editorModel==='claude-code'?Array.from(text).length:text.length;
  const h=await pasteHarness(projection(draft));h.logical=draft;h.copyCount=0;
  h.field.textInputState.selection={location:length(draft),length:0};
  const combine=async(...keys)=>{
    if(keys.join('+')==='Meta+a'){
      h.calls.push(['select-all-for-copy']);
      h.field.textInputState.selection={location:0,length:h.logical?length(h.logical):1};return;
    }
    if(keys.join('+')==='Meta+c'){
      h.copyCount++;h.calls.push(['read-copy']);
      if(h.hooks.copyText)h.hooks.copyText();else if(h.logical||editorModel!=='opencode')h.state.clipboard=h.logical;
      return;
    }
    h.calls.push(['unexpected-keys',...keys]);
    assert.fail('unexpected key input: '+keys.join('+'));
  };
  h.runtime.keyboard.combination=combine;
  h.runtime.keyboard.type=async text=>{
    h.calls.push(['type',text]);
    if(h.hooks.paste)return h.hooks.paste(text);
    const {location:offset,length:selected}=h.field.textInputState.selection;
    const toIndex=n=>editorModel==='claude-code'?Array.from(h.logical).slice(0,n).join('').length:n;
    h.logical=h.logical.slice(0,toIndex(offset))+text+h.logical.slice(toIndex(offset+selected));
    h.field.value=projection(h.logical);
    h.field.textInputState.selection={location:offset+length(text),length:0};
  };
  h.inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',editorModel});
  return h;
}
const opencodePasteHarness=(draft='',trailingAX=false)=>claudePasteHarness(draft,{editorModel:'opencode',
  projection:text=>!text?'\n':text+(trailingAX?'\n':'')});

test('OpenCode exact readback verifies three consecutive splices, a middle caret and a selection',async()=>{
  const initial='【初稿】';
  const A='【A】总结',B='  【B】中文 😀\n  第二行  ',C='【C】下一步';
  const h=await opencodePasteHarness(initial);
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'type',
    editorModel:'opencode',recheckDraft:true});
  h.runtime.clipboard.copy=()=>assert.fail('clipboard write');
  h.runtime.clipboard.paste=()=>assert.fail('clipboard read');
  const assertSplice=async (body,location,length,expected)=>{
    h.field.textInputState.selection={location,length};
    const receipt=await inserter.insert(body);
    assert.equal(receipt.code,'VERIFIED_TEXT');
    assert.equal(h.logical,expected);
    assert.equal(h.field.value,expected);
    assert.equal(h.field.focused,true);
    assert.deepEqual(h.field.textInputState.selection,{location:location+body.length,length:0});
  };
  const prefix=initial+A;
  await assertSplice(A,initial.length,0,prefix);
  await assertSplice(B,prefix.length,0,prefix+B);
  await assertSplice(C,(prefix+B).length,0,prefix+B+C);
  await assertSplice('中间',initial.length,0,initial+'中间'+A+B+C);
  await assertSplice('替换',(initial+'中间'+A).length,B.length,initial+'中间'+A+'替换'+C);
  assert.deepEqual(pasted(h),[A,...B.split(/(\n)/),C,'中间','替换'].map(text=>['type',text]));
});

test('desktop type never dispatches if the last foreground check sees a changed selection',async()=>{
  const h=await pasteHarness('prefix tail');
  const getActiveWindow=h.runtime.window.getActiveWindow;
  let checks=0;
  h.runtime.window.getActiveWindow=async()=>{
    if(++checks===2)h.field.textInputState.selection={location:0,length:6};
    return getActiveWindow();
  };
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'type',recheckDraft:true});
  const result=await inserter.insert('字面文本');
  assert.equal(result.code,'CARET_CHANGED');
  assert.equal(result.actionState,'not_started');
  assert.equal(h.field.value,'prefix tail');
  assert.deepEqual(h.field.textInputState.selection,{location:0,length:6});
  assert.deepEqual(mutations(h),[]);
});

test('desktop OpenCode never acknowledges a partial splice or dispatches input again',async()=>{
  const h=await opencodePasteHarness('前😀 尾');
  const body='完整 中文 😀';
  h.field.textInputState.selection={location:3,length:1};
  h.hooks.paste=()=>{
    h.field.value='前😀完 尾';
    h.field.textInputState.selection={location:4,length:0};
  };
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'type',
    editorModel:'opencode',recheckDraft:true});
  const first=await inserter.insert(body);
  assert.equal(first.code,'READBACK_MISMATCH');
  assert.equal(first.actionState,'unknown');
  assert.equal((await inserter.insert(body)).code,'INPUT_BLOCKED');
  assert.deepEqual(mutations(h),[['type',body]]);
  assert.equal(h.field.value,'前😀完 尾');
});

test('the OpenCode menu binding never discovers a replacement editor in the same window',async()=>{
  const h=await opencodePasteHarness();
  let searches=0;
  let swapped=false;
  const find=h.runtime.Accessibility.find,read=h.runtime.Accessibility.read;
  h.runtime.Accessibility.find=async(...args)=>{searches++;return find(...args);};
  h.runtime.Accessibility.read=async(...args)=>{
    const value=await read(...args);
    return swapped?{properties:{...value.properties,identifier:'replacement-composer'}}:value;
  };
  h.inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',editorModel:'opencode',pinEditor:true,expectedWindow:h.target});
  await h.inserter.prepare();
  swapped=true;
  const result=await h.inserter.insert('BODY');
  assert.equal(result.code,'SCENE_CHANGED');
  assert.equal(result.actionState,'not_started');
  assert.equal((await h.inserter.insert('BODY')).code,'SCENE_CHANGED');
  assert.equal(searches,1);
  assert.deepEqual(pasted(h),[]);
});

test('OpenCode rejects an invalidated editor reference before typing in a replacement draft',async()=>{
  const h=await opencodePasteHarness();
  const {Accessibility}=h.runtime;
  const find=Accessibility.find,read=Accessibility.read;
  let pinned,searches=0,invalidated=false;
  Accessibility.find=async(...args)=>{
    const ref=await find(...args);
    if(++searches===1)pinned=ref;
    return ref;
  };
  Accessibility.read=async(ref,...args)=>{
    if(invalidated&&ref===pinned)throw fail('STALE_TARGET',{actionState:'not_started'});
    return read(ref,...args);
  };
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',editorModel:'opencode',pinEditor:true,expectedWindow:h.target});
  await inserter.prepare();
  assert.ok(pinned);
  invalidated=true;
  const result=await inserter.insert('BODY');
  assert.equal(result.status,'rejected');assert.notEqual(result.code,'NO_INPUT_FOCUS');
  assert.equal(result.actionState,'not_started');
  assert.equal(searches,1);
  assert.deepEqual(mutations(h),[]);
});

test('the pinned OpenCode composer survives confirmed non-text focus until a fresh focused click',async()=>{
  const h=await opencodePasteHarness('draft');h.field.focused=false;
  h.inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',editorModel:'opencode',pinEditor:true,expectedWindow:h.target});
  await h.inserter.prepare();
  assert.equal((await h.inserter.insert('skip')).code,'NO_INPUT_FOCUS');
  assert.deepEqual(h.calls,['find']);assert.equal(h.logical,'draft');
  h.field.focused=true;
  assert.equal((await h.inserter.insert('BODY')).code,'TEXT_OBSERVED');
  assert.equal(h.logical,'draftBODY');assert.deepEqual(h.calls,['find',['type','BODY']]);
  await h.inserter.dispose();assert.equal(h.calls.at(-1),'release');
});

test('macOS OpenCode rejects a literal tab before typing any part of the entry',async()=>{
  const h=await transportHarness('type','opencode');
  const result=await h.inserter.insert('first\n\tsecond');
  assert.equal(result.code,'OPENCODE_TAB_REQUIRES_PASTE');
  assert.equal(result.actionState,'not_started');
  assert.equal(h.logical,'');
  assert.deepEqual(mutations(h),[]);
});

test('macOS OpenCode verifies a first insert that replaces the native empty placeholder',async()=>{
  const h=await transportHarness('type','opencode');
  h.field.value='\u200b';
  h.field.textInputState.selection={location:1,length:0};
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'type',
    editorModel:'opencode',recheckDraft:true});
  const body='请用三条要点总结以上内容。';
  h.hooks.paste=text=>{
    h.field.value=text;
    h.field.textInputState.selection={location:text.length,length:0};
  };
  assert.equal((await inserter.insert(body)).code,'VERIFIED_TEXT');
  assert.deepEqual(mutations(h),[['type',body]]);
});

for(const {initial,location} of [{initial:'\n',location:0},{initial:'\u200b',location:0}])
test('macOS OpenCode verifies a blank composer with leading AX marker '+JSON.stringify(initial),async()=>{
  const h=await transportHarness('type','opencode');
  const body='请用三条要点总结以上内容。';
  h.field.value=initial;
  h.field.textInputState.selection={location,length:0};
  h.hooks.paste=text=>{
    h.field.value=text;
    h.field.textInputState.selection={location:text.length,length:0};
  };
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'type',
    editorModel:'opencode',recheckDraft:true,pinEditor:true});
  await inserter.prepare();
  assert.equal((await inserter.insert(body)).code,'VERIFIED_TEXT');
  h.hooks.paste=text=>{
    h.field.value+=text;
    h.field.textInputState.selection.location=h.field.value.length;
  };
  assert.equal((await inserter.insert('下一条')).code,'VERIFIED_TEXT');
  assert.deepEqual(mutations(h),[['type',body],['type','下一条']]);
});

test('macOS OpenCode waits for its prior keyboard readback before typing a new prompt',async()=>{
  const h=await transportHarness('type','opencode');
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'type',
    editorModel:'opencode',recheckDraft:true,pinEditor:true});
  await inserter.prepare();
  const publish=text=>{
    h.field.value=text;
    h.field.textInputState.selection={location:text.length,length:0};
  };
  h.hooks.paste=()=>publish('第一');
  const first=await inserter.insert('第一条');
  assert.equal(first.code,'READBACK_MISMATCH');
  assert.equal(first.actionState,'unknown');
  assert.equal(first.clipboardIndependent,true);
  assert.equal((await inserter.insert('第二条')).code,'INPUT_BLOCKED');
  assert.deepEqual(mutations(h),[['type','第一条']]);
  publish('第一条');
  h.hooks.paste=text=>publish(h.field.value+text);
  assert.equal((await inserter.insert('第三条')).code,'VERIFIED_TEXT');
  assert.equal(h.field.value,'第一条第三条');
  assert.deepEqual(mutations(h),[['type','第一条'],['type','第三条']]);
});

test('pinned macOS OpenCode pastes the entire entry once and releases Shift',async()=>{
  const h=await transportHarness('auto','opencode');
  const keys=[],type=h.runtime.keyboard.type;
  h.runtime.keyboard.combination=(...chord)=>{keys.push(chord);return type(h.state.clipboard);};
  h.runtime.keyboard.up=key=>keys.push([key]);
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'auto',
    editorModel:'opencode',recheckDraft:true,pinEditor:true});
  await inserter.prepare();
  const body='第一行\n\n第二行 😀';
  assert.equal((await inserter.insert(body,undefined,undefined,()=>true)).code,'VERIFIED_TEXT');
  assert.equal(h.logical,body);
  assert.deepEqual(keys,[['Shift','Insert'],['Shift']]);
  assert.deepEqual(h.calls.filter(x=>x==='stage'||x==='restore'),['stage','restore']);
  assert.equal(h.state.clipboard,'original');
  await inserter.dispose();
});

test('pinned macOS OpenCode never starts line-by-line typing when staging is unavailable',async()=>{
  const h=await transportHarness('auto','opencode');
  delete h.runtime.clipboard.stageText;
  h.runtime.keyboard.up=()=>assert.fail('unexpected key release');
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'auto',
    editorModel:'opencode',recheckDraft:true,pinEditor:true});
  await inserter.prepare();
  const result=await inserter.insert('第一行\n第二行',undefined,undefined,()=>true);
  assert.equal(result.code,'INPUT_UNAVAILABLE');
  assert.equal(result.actionState,'not_started');
  assert.equal(h.logical,'');
  assert.equal(h.state.clipboard,'original');
  await inserter.dispose();
});

test('macOS OpenCode preserves internal line breaks with soft breaks instead of Unicode LF',async()=>{
  const h=await transportHarness('type','opencode');
  await h.runtime.keyboard.type('prefix suffix');
  h.calls.length=0;
  h.field.textInputState.selection.location=7;
  const type=h.runtime.keyboard.type,combine=h.runtime.keyboard.combination;
  h.runtime.keyboard.type=text=>{assert.doesNotMatch(text,/[\r\n]/);return type(text);};
  h.runtime.keyboard.combination=async(...keys)=>{
    if(keys.join('+')!=='Shift+Enter')return combine(...keys);
    h.calls.push('soft-break');await type('\n');
  };
  const body='第一行\n\n  e\u0301 🧪\n尾部  ';
  assert.equal((await h.inserter.insert(body)).code,'TEXT_OBSERVED');
  assert.equal(h.logical,'prefix '+body+'suffix');
  assert.equal(h.calls.filter(c=>c==='soft-break').length,3);
  assert.equal(h.state.clipboard,'original');
  assert.equal(h.copyCount,0);
});

test('macOS OpenCode stops after an unacknowledged soft break without typing the rest',async()=>{
  const h=await transportHarness('type','opencode');
  h.runtime.keyboard.combination=async(...keys)=>{assert.deepEqual(keys,['Shift','Enter']);};
  const r=await h.inserter.insert('first\nsecond');
  assert.equal(r.code,'READBACK_MISMATCH');assert.equal(r.actionState,'unknown');
  assert.deepEqual(pasted(h),[['type','first']]);
  assert.equal((await h.inserter.insert('first\nsecond')).code,'INPUT_BLOCKED');
});

test('macOS OpenCode verifies both lines across the trailing soft-break AX marker',async()=>{
  const h=await claudePasteHarness('',{editorModel:'opencode',projection:text=>
    text?(text.endsWith('\n')?text+'\n':text):'\u200b'});
  h.runtime.System.getPlatformInfo=()=>({os:'darwin'});
  h.field.textInputState.selection={location:1,length:0};
  const nativeType=h.runtime.keyboard.type;
  const type=h.runtime.keyboard.type=text=>{
    if(h.field.value==='\u200b')h.field.textInputState.selection={location:0,length:0};
    return nativeType(text);
  };
  h.runtime.keyboard.combination=(...keys)=>{
    assert.deepEqual(keys,['Shift','Enter']);return type('\n');
  };
  const inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',inputMethod:'type',
    editorModel:'opencode',recheckDraft:true});
  const body='  第一行 😀\n  第二行 🚀  ';
  assert.equal((await inserter.insert(body)).code,'VERIFIED_TEXT');
  assert.equal(h.logical,body);
  assert.deepEqual(h.field.textInputState.selection,{location:body.length,length:0});
  assert.deepEqual(mutations(h),[['type','  第一行 😀'],['type','\n'],['type','  第二行 🚀  ']]);
});

test('macOS OpenCode allows delayed AX publication after one keyboard dispatch',async()=>{
  const h=await transportHarness('type','opencode');
  const body='草稿 😀';let pending,polls=0;
  h.hooks.paste=text=>{pending=text;};
  h.hooks.delay=()=>{
    if(++polls!==24)return;
    h.field.value=pending;
    h.field.textInputState.selection={location:pending.length,length:0};
  };
  const result=await h.inserter.insert(body);
  assert.equal(result.code,'TEXT_OBSERVED');
  assert.equal(result.verified,false);
  assert.deepEqual(pasted(h),[['type',body]]);
  assert.equal(h.state.clipboard,'original');
});

for(const body of ['first\r\nsecond','trailing\n'])
test('macOS OpenCode refuses non-exact direct line endings before input '+JSON.stringify(body),async()=>{
  const h=await transportHarness('type','opencode');
  const r=await h.inserter.insert(body);
  assert.equal(r.code,'OPENCODE_LINE_ENDING_REQUIRES_PASTE');assert.equal(r.actionState,'not_started');
  assert.deepEqual(mutations(h),[]);assert.equal(h.state.clipboard,'original');assert.equal(h.logical,'');
});

test('OpenCode stops its multiline input when the target changes after a text event',async()=>{
  const h=await opencodePasteHarness('prefix');
  const type=h.runtime.keyboard.type;
  h.runtime.keyboard.type=async text=>{await type(text);h.target.title='replacement window';};
  const r=await h.inserter.insert('first\nsecond');
  assert.equal(r.code,'TARGET_CHANGED');assert.equal(r.actionState,'unknown');
  assert.equal(h.logical,'prefixfirst');
  assert.deepEqual(pasted(h),[['type','first']]);
  assert.equal((await h.inserter.insert('first\nsecond')).code,'INPUT_BLOCKED');
});

for(const editorModel of ['claude-code','opencode'])
for(const draft of ['', '\n', '  原稿 😀 e\u0301\n', '原稿😀', 'a\n\nb'])
test(editorModel+' direct paste preserves logical whitespace despite AX projection '+JSON.stringify(draft),async()=>{
  const h=await claudePasteHarness(draft,{editorModel}),body='  正文 e\u0301 😀\n\t末尾  \n';
  const result=await h.inserter.insert(body);
  assert.equal(result.code,'TEXT_OBSERVED');assert.equal(result.verified,false);
  assert.equal(result.actionState,'acknowledged');
  assert.equal(h.logical,draft+body);
  if(editorModel==='claude-code')assert.deepEqual(pasted(h),[['type',body]]);
  assert.equal(h.copyCount,0);
  assert.ok(mutations(h).every(c=>Array.isArray(c)&&c[0]==='type'));
  assert.equal(h.state.clipboard,'');
});

for(const editorModel of ['claude-code','opencode'])
test(editorModel+' consecutive direct pastes preserve the middle caret without other input',async()=>{
  const h=await claudePasteHarness('prefix suffix',{editorModel});
  h.field.textInputState.selection.location=7;
  for(const body of ['BODY',' NEXT']){
    assert.equal((await h.inserter.insert(body)).code,'TEXT_OBSERVED');
    assert.equal(h.state.clipboard,'');
  }
  assert.equal(h.logical,'prefix BODY NEXTsuffix');assert.equal(h.copyCount,0);
  assert.equal(h.field.textInputState.selection.location,16);
  assert.deepEqual(mutations(h),[['type','BODY'],['type',' NEXT']]);
});

for(const editorModel of ['claude-code','opencode'])
test(editorModel+' cannot acknowledge input from a mere selection collapse',async()=>{
  const h=await claudePasteHarness('keep selected tail',{editorModel});
  h.field.textInputState.selection={location:5,length:8};
  h.hooks.paste=()=>{h.field.textInputState.selection={location:13,length:0};};
  const result=await h.inserter.insert('BODY');
  assert.equal(result.code,'READBACK_MISMATCH');assert.equal(result.actionState,'unknown');
  assert.equal(h.logical,'keep selected tail');
  assert.equal((await h.inserter.insert('BODY')).code,'INPUT_BLOCKED');
  assert.deepEqual(mutations(h),[['type','BODY']]);
});

for(const actual of ['unchanged','partial'])
test('focused web input with uncertain dispatch preserves clipboard and never dispatches twice: '+actual,async()=>{
  const h=await claudePasteHarness('original');
  h.state.clipboard='user clipboard';
  h.hooks.paste=()=>{if(actual==='partial')h.field.value='partial';throw fail('TIMEOUT');};
  const result=await h.inserter.insert('BODY');
  assert.equal(result.status,'blocked');assert.equal(result.actionState,'unknown');
  assert.equal(h.state.clipboard,'user clipboard');assert.deepEqual(mutations(h),[['type','BODY']]);
  const count=h.calls.length;assert.equal((await h.inserter.insert('BODY')).code,'INPUT_BLOCKED');
  assert.equal(h.calls.length,count);assert.equal(h.copyCount,0);
});

for(const trailingAX of [false,true])for(const actual of ['', '\n','  原稿 😀 e\u0301\n','a\n\nb',' '])
test('OpenCode with confirmed non-text focus preserves the exact draft '+JSON.stringify({actual,trailingAX}),async()=>{
  const h=await opencodePasteHarness(actual,trailingAX),body='  正文 😀\n尾  ';
  h.field.focused=false;
  const result=await h.inserter.insert(body);
  assert.equal(result.code,'NO_INPUT_FOCUS');assert.equal(result.actionState,'not_started');
  assert.equal(h.logical,actual);assert.deepEqual(mutations(h),[]);
});

test('plain focused newline is preserved without adding a separator',async()=>{
  const h=await pasteHarness('\n');
  assert.equal((await h.inserter.insert('body')).verified,true);
  assert.equal(h.field.value,'\nbody');
});

for(const location of [0,4,9])
test('plain collapsed caret inserts body at exact UTF-16 offset '+location,async()=>{
  const draft='前😀e\u0301 尾  ',body=' \t正文 😀\n ';
  const h=await pasteHarness(draft);h.field.textInputState.selection.location=location;
  const result=await h.inserter.insert(body);
  assert.equal(result.verified,true);
  assert.equal(h.field.value,draft.slice(0,location)+body+draft.slice(location));
  assert.deepEqual(mutations(h),[['type',body]]);assert.equal(h.state.snapshots,0);
});

for(const value of ['prefixBODYsuffix!','BODY'])
test('plain readback requires exact whole value: '+value,async()=>{
  const h=await pasteHarness('prefixsuffix');h.field.textInputState.selection.location=6;
  h.hooks.paste=()=>{
    h.field.value=value;
    h.field.textInputState.selection={location:Math.min(10,value.length),length:0};
  };
  assert.equal((await h.inserter.insert('BODY')).code,'READBACK_MISMATCH');
  assert.equal((await h.inserter.insert('BODY')).code,'INPUT_BLOCKED');
  assert.equal(pasted(h).length,1);
});

for(const settle of [true,false])
test('exact draft readback waits for the UTF-16 caret to settle: '+settle,async()=>{
  const h=await pasteHarness('前😀后');
  h.field.textInputState.selection={location:1,length:2};
  h.hooks.paste=()=>{
    h.field.value='前文😀后';
    h.field.textInputState.selection={location:2,length:0};
  };
  let waits=0;
  h.hooks.delay=()=>{
    if(++waits===2&&settle)h.field.textInputState.selection.location=4;
  };
  const result=await h.inserter.insert('文😀');
  assert.deepEqual(mutations(h),[['type','文😀']]);
  assert.equal(result.code,settle?'VERIFIED_TEXT':'CARET_UNVERIFIED');
  assert.equal(result.actionState,settle?'acknowledged':'unknown');
  if(settle)assert.equal(waits,2);
  else assert.equal((await h.inserter.insert('又一条')).code,'INPUT_BLOCKED');
});

test('unknown editor model fails closed before desktop observations',async()=>{
  const h=await pasteHarness();
  h.inserter=h.createRuntimeInserter({...h.options,inputMode:'paste',editorModel:'guessed'});
  assert.equal((await h.inserter.insert('body')).code,'INVALID_EDITOR_MODEL');
  assert.equal(h.state.snapshots,0);
});

test('confirmed non-text focus leaves the unfocused composer selection alone',async()=>{
  const h=await transportHarness('paste');h.field.focused=false;
  const selection={location:0,length:5};h.field.textInputState.selection=clone(selection);
  const result=await h.inserter.insert('正文');
  assert.equal(result.code,'NO_INPUT_FOCUS');assert.equal(result.actionState,'not_started');
  assert.equal(h.field.focused,false);assert.deepEqual(mutations(h),[]);
  assert.equal(h.field.value,'draft ');assert.deepEqual(h.field.textInputState.selection,selection);
  assert.equal(h.state.clipboard,'original');
});

test('ordinary paste verifies async acceptance and permits editor height growth after paste',async()=>{
  const h=await pasteHarness();let pending;
  h.hooks.paste=async text=>{pending=text;h.field.bounds.height+=40;};
  h.hooks.delay=async()=>{
    h.field.value=pending;
    h.field.textInputState.selection.location=pending.length;
  };
  assert.equal((await h.inserter.insert('first\nsecond')).verified,true);
  assert.equal(h.field.value,'first\nsecond');assert.equal(pasted(h).length,1);
});

test('typing tolerates editor reflow after initial verification on the same focused reference',async()=>{
  const h=await pasteHarness('original');
  const verifyContext=async()=>{h.field.bounds.y-=20;h.field.bounds.height+=20;};
  const helper=h.createRuntimeInserter({...h.options,inputMode:'paste',verifyContext});
  assert.equal((await helper.insert('body')).verified,true);
  assert.equal(h.field.value,'originalbody');assert.deepEqual(mutations(h),[['type','body']]);
});

for(const reason of ['active-composition','marked-range','missing-selection','invalid-range','disabled'])
test('ordinary paste rejects '+reason+' before any input',async()=>{
  const h=await pasteHarness('draft'),s=h.field.textInputState;
  if(reason==='active-composition')s.composition='active';
  if(reason==='marked-range')s.markedRange={location:0,length:1};
  if(reason==='missing-selection')s.selection=null;
  if(reason==='invalid-range')s.selection.location=100;
  if(reason==='disabled')h.field.enabled=null;
  const result=await h.inserter.insert('body');
  assert.equal(result.status,'rejected');assert.equal(result.actionState,'not_started');
  assert.equal(pasted(h).length,0);assert.equal(focused(h).length,0);
  assert.equal(h.field.value,'draft');assert.equal(h.state.clipboard,'');
});

test('guarded paste refuses a concurrently edited draft before staging',async()=>{
  const h=await transportHarness('paste');
  h.hooks.read=()=>{if(h.state.reads===2)h.field.value='user changed draft';};
  const result=await h.inserter.insert('body');
  assert.equal(result.code,'DRAFT_CHANGED');assert.equal(result.actionState,'not_started');
  assert.deepEqual(mutations(h),[]);assert.equal(h.field.value,'user changed draft');
  assert.equal(h.state.clipboard,'original');
});

for(const model of ['plain','codex','claude-code','opencode'])
test('focused Unicode input never accesses clipboard: '+model,async()=>{
  const h=model==='codex'?await codexPasteHarness('draft'):
    model==='plain'?await pasteHarness('draft'):await claudePasteHarness('draft',{editorModel:model});
  h.state.clipboard='user clipboard';
  Object.assign(h.runtime.clipboard,{copy(){assert.fail('clipboard write');},paste(){assert.fail('clipboard probe');},
    stageText(){assert.fail('clipboard staging');}});
  const body='  中文 😀 e\u0301\n\t尾  ';
  const result=await h.inserter.insert(body);
  assert.equal(result.status,'inserted');assert.equal(result.verified,!['claude-code','opencode'].includes(model));
  assert.equal(h.logical??h.field.value,'draft'+body);
  assert.equal(h.state.clipboard,'user clipboard');
  assert.deepEqual(mutations(h),model==='opencode'?
    [['type','  中文 😀 e\u0301'],['type','\n'],['type','\t尾  ']]:[['type',body]]);
});

test('missing Unicode transport rejects without falling back to paste',async()=>{
  const h=await transportHarness('type');delete h.runtime.keyboard.type;
  assert.equal((await h.inserter.insert('body')).code,'INPUT_UNAVAILABLE');
  assert.deepEqual(mutations(h),[]);assert.equal(h.state.clipboard,'original');
});

test('ordinary paste rechecks foreground after its initial field read',async()=>{
  const h=await pasteHarness();
  h.hooks.read=()=>{h.state.active.pid=99;};
  const result=await h.inserter.insert('body');
  assert.equal(result.actionState,'not_started');assert.equal(result.code,'NOT_FOREGROUND');
  assert.equal(pasted(h).length,0);assert.equal(h.field.value,'');
});

for(const reason of ['input-throws','wrong-result','unchanged-result','lost-foreground','lost-editor-focus','release-fails','ime-appears'])
test('ordinary input latches unknown after '+reason+' and never retries',async()=>{
  const h=await pasteHarness('original');
  if(reason==='input-throws')h.hooks.paste=()=>{throw fail('BACKEND_FAILED');};
  if(reason==='wrong-result')h.hooks.paste=()=>{h.field.value='unexpected';};
  if(reason==='unchanged-result')h.hooks.paste=()=>{};
  if(reason==='lost-foreground')h.hooks.paste=text=>{h.field.value+=text;h.state.active.pid=99;};
  if(reason==='lost-editor-focus')h.hooks.paste=text=>{h.field.value+=text;h.field.focused=false;};
  if(reason==='release-fails')h.hooks.release=()=>{throw fail('STALE_TARGET');};
  if(reason==='ime-appears')h.hooks.paste=()=>{h.field.textInputState.composition='active';};
  const result=await h.inserter.insert('body');
  assert.equal(result.status,'blocked');assert.equal(result.actionState,'unknown');
  const count=h.calls.length;
  assert.equal((await h.inserter.insert('again')).code,'INPUT_BLOCKED');
  assert.equal(h.calls.length,count);assert.deepEqual(mutations(h),[['type','body']]);
});

test('ordinary input refuses overlapping clicks and permits a fresh click at the resulting caret',async()=>{
  const h=await pasteHarness();let complete,started;
  const ready=new Promise(resolve=>{started=resolve;});
  h.hooks.paste=async text=>{started();await new Promise(resolve=>{complete=resolve;});h.field.value+=text;h.field.textInputState.selection.location=h.field.value.length;};
  const pending=h.inserter.insert('first');await ready;
  assert.equal((await h.inserter.insert('second')).code,'BUSY');
  complete();assert.equal((await pending).verified,true);
  delete h.hooks.paste;
  assert.equal((await h.inserter.insert('third')).verified,true);
  assert.equal(h.field.value,'firstthird');assert.equal(pasted(h).length,2);
});

test('unconfigured helper remains strict; unsupported paste mode fails before observations',async()=>{
  const h=await pasteHarness();
  assert.equal((await h.createRuntimeInserter({...h.options}).insert('body')).code,'INPUT_STATE_UNVERIFIABLE');
  h.calls.length=0;
  const result=await h.createRuntimeInserter({...h.options,inputMode:'invented'}).insert('body');
  assert.equal(result.code,'INVALID_INPUT_MODE');assert.deepEqual(h.calls,[]);
});


// Empty AX value is not evidence of an empty text selection, end caret or idle IME.
for (const focused of [false, true]) for (const selected of [undefined, null, false, true]) {
  test(`empty draft refuses unverifiable input state: focused=${focused}, selected=${selected}`, async () => {
    const h = await harness(); h.field.focused = focused;
    if (selected !== undefined) h.field.selected = selected;
    h.state.clipboard = 'user clipboard';
    const result = await h.inserter.insert('  请审阅 e\u0301 😀 ${literal}\n\ttail  ');
    assert.deepEqual(clone(result), {
      status: 'rejected', code: 'INPUT_STATE_UNVERIFIABLE', actionState: 'not_started',
    });
    assert.equal(h.field.value, ''); assert.equal(h.field.focused, focused);
    assert.equal(h.state.clipboard, 'user clipboard');
    assert.deepEqual(h.calls, ['find', 'release']);
    assert.equal(h.state.reads, 1); assert.equal(h.state.snapshots, 1);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.calls, ['find', 'release']); // No scheduled retry/fallback.
  });
}

test('invented selection/composition evidence never enables insertion', async () => {
  const h = await harness();
  // Deliberately unsupported data, not a simulated Runtime capability.
  Object.assign(h.field, { selectionStart: 0, selectionEnd: 0, isComposing: false,
    selectedTextRange: { location: 0, length: 0 }, markedText: '' });
  const inserter = h.createRuntimeInserter({ ...h.options, inputStateVerified: true });
  assert.equal((await inserter.insert('body')).code, 'INPUT_STATE_UNVERIFIABLE');
  assert.deepEqual(h.calls, ['find', 'release']);
});

for (const draft of ['  D\r\n\t😀 e\u0301  ', 'D\n\n', 'D\u2028尾', 'x'.repeat(10000)]) {
  test(`preserve full existing draft of length ${draft.length} and clipboard`, async () => {
    const h = await harness(); h.field.value = draft; h.state.clipboard = 'original';
    assert.equal((await h.inserter.insert('new')).code, 'EXISTING_DRAFT');
    assert.equal(h.field.value, draft); assert.equal(h.state.clipboard, 'original');
    assert.deepEqual(h.calls, ['find', 'release']);
  });
}

test('value becomes nonempty between snapshot and original ref read: preserve it', async () => {
  const h = await harness(); h.hooks.read = () => { h.field.value = 'late user draft'; };
  assert.equal((await h.inserter.insert('new')).code, 'DRAFT_CHANGED');
  assert.equal(h.field.value, 'late user draft');
  assert.deepEqual(h.calls, ['find', 'release']);
});

test('release failure latches, with no clipboard/focus/paste fallback', async () => {
  const h = await harness(); h.hooks.release = () => { throw fail('BACKEND_FAILED'); };
  assert.deepEqual(clone(await h.inserter.insert('body')), {
    status: 'blocked', code: 'RELEASE_FAILED', actionState: 'unknown',
  });
  assert.equal((await h.inserter.insert('again')).code, 'INPUT_BLOCKED');
  assert.deepEqual(h.calls, ['find', 'release']);
});

test('concurrent insert is rejected rather than queued; no replay after completion', async () => {
  const h = await harness(); let resume;
  h.hooks.read = () => new Promise(resolve => { resume = resolve; });
  const first = h.inserter.insert('one');
  while (!resume) await new Promise(resolve => setImmediate(resolve));
  assert.equal((await h.inserter.insert('two')).code, 'BUSY');
  resume(); assert.equal((await first).code, 'INPUT_STATE_UNVERIFIABLE');
  assert.deepEqual(h.calls, ['find', 'release']);
});

test('unsafe body rejected before observations; literal Enter never sends a key', async () => {
  const h = await harness();
  for (const body of ['', ' ', 'a\0b', '\u001b', '\u000b', '\u000c', '\u007f', '\u0085', 'x'.repeat(8193), null])
    assert.equal((await h.inserter.insert(body)).code, 'UNSAFE_BODY');
  assert.deepEqual(h.calls, []); assert.equal(h.state.snapshots, 0);
  assert.equal((await h.inserter.insert('literal <Enter>')).code, 'INPUT_STATE_UNVERIFIABLE');
  assert.equal(pasted(h).length, 0); assert.equal(focused(h).length, 0);
});

for (const bounds of [
  { y: 320, height: 200 }, // Normal bottom-anchored composer growth upwards.
  { height: 200 }, // Downward expansion.
]) test(`changed editor layout ${JSON.stringify(bounds)} refuses without input`, async () => {
  const h = await harness(); Object.assign(h.field.bounds, bounds);
  assert.equal((await h.inserter.insert('first\nsecond')).code, 'LAYOUT_CHANGED');
  assert.deepEqual(h.calls, []);
});

for (const value of ['draft', ' ', '\n', null, undefined, 0, false]) {
  test(`reject existing/unreadable value ${JSON.stringify(value)} without focus or paste`, async () => {
    const h = await harness(); h.field.value = value;
    const result = await h.inserter.insert('new');
    assert.equal(result.status, 'rejected');
    assert.equal(result.code, typeof value === 'string' ? 'EXISTING_DRAFT' : 'VALUE_UNREADABLE');
    assert.equal(pasted(h).length, 0); assert.equal(focused(h).length, 0);
    assert.equal(h.field.value, value);
  });
}

for (const [name, change, code] of [
  ['missing', h => { h.state.missing = true; }, 'MISSING_FIELD'],
  ['ambiguous', h => { h.state.extra.push(clone(h.field)); }, 'AMBIGUOUS_FIELD'],
  ['incomplete', h => { h.state.complete = false; }, 'SEARCH_INCOMPLETE'],
  ['truncated', h => { h.state.truncated = true; }, 'SEARCH_INCOMPLETE'],
  ['disabled', h => { h.field.enabled = false; }, 'FIELD_UNAVAILABLE'],
  ['unknown enabled', h => { h.field.enabled = null; }, 'INPUT_STATE_UNVERIFIABLE'],
  ['no screen bounds', h => { h.field.bounds = null; }, 'UNSAFE_BOUNDS'],
  ['native bounds', h => { h.field.bounds.coordinateSpace = 'native'; }, 'UNSAFE_BOUNDS'],
  ['outside window', h => { h.field.bounds.x = -100; }, 'UNSAFE_BOUNDS'],
  ['wrong foreground', h => { h.state.active.id = 'other'; }, 'NOT_FOREGROUND'],
  ['unknown foreground', h => { delete h.state.active.isForeground; }, 'NOT_FOREGROUND'],
  ['changed window', h => { h.state.target.handle++; }, 'TARGET_CHANGED'],
]) test(name, async () => {
  const h = await harness(); change(h);
  assert.equal((await h.inserter.insert('new')).code, code);
  assert.equal(pasted(h).length, 0); assert.equal(focused(h).length, 0);
});

test('original ref stale after discovery: release and no re-find', async () => {
  const h = await harness(); h.hooks.read = () => { throw fail('STALE_TARGET'); };
  assert.equal((await h.inserter.insert('new')).code, 'STALE_TARGET');
  assert.deepEqual(h.calls, ['find', 'release']);
});

test('find rejects ambiguity rather than choosing first candidate', async () => {
  const h = await harness(); h.hooks.find = () => { throw fail('AMBIGUOUS_TARGET'); };
  assert.equal((await h.inserter.insert('body')).code, 'AMBIGUOUS_TARGET');
  assert.equal(pasted(h).length, 0); assert.equal(focused(h).length, 0);
});

test('unknown native action state latches even during preflight', async () => {
  const h = await harness(); h.hooks.find = () => { throw fail('STATE_UNKNOWN', { actionState: 'unknown' }); };
  assert.equal((await h.inserter.insert('body')).status, 'blocked');
  assert.equal((await h.inserter.insert('body')).code, 'INPUT_BLOCKED');
  assert.equal(pasted(h).length, 0);
});

test('caller changes selected target during operation: stop before focus', async () => {
  const h = await harness(); let changed = false;
  const inserter = h.createRuntimeInserter({ ...h.options, getTarget: async () => ({
    ...h.target, id: changed ? 'replacement' : h.target.id,
  }) });
  h.hooks.read = () => { changed = true; };
  assert.equal((await inserter.insert('body')).code, 'TARGET_CHANGED');
  assert.equal(focused(h).length, 0); assert.equal(pasted(h).length, 0);
  assert.equal(h.calls.at(-1), 'release');
});

test('no generic textField guess without composer evidence', async () => {
  const h = await harness();
  for (const editorSelector of [undefined, { role: 'textField' }, { role: 'button', name: 'Send' }]) {
    const inserter = h.createRuntimeInserter({ ...h.options, editorSelector });
    assert.equal((await inserter.insert('body')).code, 'EDITOR_EVIDENCE_REQUIRED');
  }
  assert.equal(h.state.snapshots, 0);
});

test('helper exposes only the four functions and evaluates without Runtime globals', () => {
  assert.deepEqual(Object.keys(loadHelper()).sort(),
    ['calibrateRuntimeEditor', 'createInserter', 'createRuntimeInserter', 'discoverRuntimeEditor']);
  assert.equal(fs.existsSync(helperPath.replace(/\.js$/, '.mjs')), false);
});

for (const key of ['x', 'y', 'width', 'height']) test(`editor ${key} differs from calibration: reject before clipboard/focus`, async () => {
  const h = await harness(); h.field.bounds[key]++;
  assert.equal((await h.inserter.insert('body')).code, 'LAYOUT_CHANGED');
  assert.deepEqual(h.calls, []);
});

for (const key of ['width', 'height']) test(`window ${key} differs from calibration: reject`, async () => {
  const h = await harness(); h.target[key]++; h.state.target[key]++; h.state.active[key]++;
  assert.equal((await h.inserter.insert('body')).code, 'LAYOUT_CHANGED');
  assert.equal(h.state.snapshots, 0); assert.deepEqual(h.calls, []);
});

test('missing calibration rejects without observations or input', async () => {
  const h = await harness(); const inserter = h.createRuntimeInserter({ ...h.options, layout: undefined });
  assert.equal((await inserter.insert('body')).code, 'CALIBRATION_REQUIRED');
  assert.equal(h.state.snapshots, 0); assert.deepEqual(h.calls, []);
});

test('whole-window translation preserves calibrated relative layout', async () => {
  const h = await harness();
  for (const win of [h.target, h.state.target, h.state.active]) { win.x += 30; win.y -= 10; }
  h.field.bounds.x += 30; h.field.bounds.y -= 10;
  assert.equal((await h.inserter.insert('body')).code, 'INPUT_STATE_UNVERIFIABLE');
});

test('calibration is read-only, uses pointer over unique enabled field, returns exact measured layout', async () => {
  const h = await harness(); h.field.value = 'existing draft is not changed by calibration';
  const calibration = await h.calibrateRuntimeEditor(h.options);
  assert.deepEqual(clone(calibration), {
    editorSelector: { role: 'textField', name: 'Fixture editor', identifier: 'fixture-composer' },
    layout: { window: { id: h.target.id, pid: 42, handle: 71, title: 'Fixture',
      exePath: '/fixture/editor', width: 900, height: 600 },
    editor: { x: 30, y: 380, width: 700, height: 120 } },
  });
  assert.deepEqual(h.calls, []); assert.equal(h.state.reads, 0);
  assert.equal(h.state.clipboard, ''); assert.equal(h.field.focused, false);
  assert.equal(h.field.value, 'existing draft is not changed by calibration');
  h.field.value = '';
  const inserter = h.createRuntimeInserter({ ...h.options, ...calibration });
  assert.equal((await inserter.insert('body\n\ttail')).code, 'INPUT_STATE_UNVERIFIABLE');
});

for (const [name, change, code] of [
  ['pointer outside field', h => { h.state.pointer = { x: 20, y: 30 }; }, 'MISSING_FIELD'],
  ['invalid pointer', h => { h.state.pointer.x = NaN; }, 'POINTER_UNREADABLE'],
  ['disabled field', h => { h.field.enabled = false; }, 'MISSING_FIELD'],
  ['overlapping fields', h => { h.state.extra.push({ ...clone(h.field), identifier: 'other' }); }, 'AMBIGUOUS_FIELD'],
  ['duplicate selector elsewhere', h => {
    const other = clone(h.field); other.bounds.y = 100; h.state.extra.push(other);
  }, 'AMBIGUOUS_FIELD'],
  ['unnamed editor', h => { h.field.name = ''; h.field.identifier = ''; }, 'EDITOR_EVIDENCE_REQUIRED'],
  ['incomplete snapshot', h => { h.state.complete = false; }, 'SEARCH_INCOMPLETE'],
  ['wrong foreground', h => { h.state.active.id = 'other'; }, 'NOT_FOREGROUND'],
]) test(`calibration rejects ${name} read-only`, async () => {
  const h = await harness(); change(h);
  await assert.rejects(h.calibrateRuntimeEditor(h.options), { code });
  assert.deepEqual(h.calls, []);
});

for (const [name, change, code] of [
  ['moved field', h => { h.field.bounds.x++; }, 'FIELD_CHANGED'],
  ['resized window', h => { h.state.target.width++; }, 'TARGET_CHANGED'],
  ['changed pointer', h => { h.state.pointer.x++; }, 'POINTER_CHANGED'],
  ['lost foreground', h => { h.state.active.isForeground = false; }, 'NOT_FOREGROUND'],
]) test(`calibration detects ${name} during observation`, async () => {
  const h = await harness(); h.hooks.snapshot = () => {
    if (h.state.snapshots === 2) change(h);
  };
  await assert.rejects(h.calibrateRuntimeEditor(h.options), { code });
  assert.deepEqual(h.calls, []);
});

// New native contract simulations; these do not qualify any real provider.
function nativeState(h, draft = '') {
  h.field.value = draft;
  h.field.textInputState = {unit: 'utf16', selection: {location: 1, length: 0}, composition: 'inactive'};
  h.field.textInputState.selection.location = draft.length;
  h.runtime.Accessibility.perform = async (ref, action) => {
    h.calls.push(['prepare', clone(action)]);
    assert.equal(action.action, 'prepareTextAppend');
    assert.equal(action.value, h.field.value);
    if (h.hooks.prepare) return h.hooks.prepare();
    h.field.textInputState.selection = {location: draft.length, length: 0};
    return {actionState: 'acknowledged'};
  };
}
test('idle IME evidence alone never enables the non-atomic global paste transport', async () => {
  const h = await harness(); nativeState(h, '  原稿\r\n\t😀 e\u0301  ');
  h.state.clipboard = 'user clipboard';
  const result = await h.inserter.insert('完整正文');
  assert.deepEqual(clone(result), {
    status:'rejected',code:'DIRECTED_APPEND_UNAVAILABLE',actionState:'not_started',
  });
  assert.deepEqual(h.calls,['find','release']);
  assert.equal(h.field.focused,false);
  assert.equal(h.field.value,'  原稿\r\n\t😀 e\u0301  ');
  assert.equal(h.state.clipboard,'user clipboard');
});
// These are refusal tests, not provider qualification or positive append tests.
for (const draft of ['', '  原稿\r\n\t😀 e\u0301  ', '\n\n', 'D\u2028尾'])
for (const focus of [false,true])
for (const selected of [false,true]) test(`directed transport required: length=${draft.length}, focus=${focus}, selection=${selected}`, async () => {
  const h = await harness(); nativeState(h, draft); h.field.focused=focus;
  h.state.clipboard='original clipboard';
  if(selected)h.field.textInputState.selection={location:0,length:draft.length};
  // None of these input channels can be a fallback, even with idle IME data.
  h.runtime.Accessibility.perform=async()=>assert.fail('must not prepare selection');
  h.runtime.mouse.clickPoint=async()=>assert.fail('must not focus via click');
  h.runtime.clipboard.copy=()=>assert.fail('helper must not write clipboard');
  h.runtime.keyboard.combination=async()=>assert.fail('must not send global input');
  const result = await h.inserter.insert('  完整正文\n\ttail  ');
  assert.equal(result.code,'DIRECTED_APPEND_UNAVAILABLE');
  assert.equal(result.actionState,'not_started');
  assert.equal(h.field.value,draft);assert.equal(h.field.focused,focus);
  assert.equal(h.state.clipboard,'original clipboard');
  assert.deepEqual(h.calls,['find','release']);
});
test('IME active or unknown rejects before any focus or paste', async () => {
  for (const composition of ['active', 'unknown']) {
    const h = await harness(); nativeState(h); h.field.textInputState.composition = composition;
    const result = await h.inserter.insert('body');
    assert.equal(result.status, 'rejected'); assert.equal(pasted(h).length, 0);
    assert.equal(focused(h).length, 0);
  }
});
test('new target/window or another explicit click cannot enable global paste', async () => {
  const h=await harness();nativeState(h,'  draft  ');
  assert.equal((await h.inserter.insert('first')).code,'DIRECTED_APPEND_UNAVAILABLE');
  for(const win of [h.target,h.state.target,h.state.active]){win.id='mac:42:72';win.handle=72;}
  const next=h.createRuntimeInserter({...h.options,layout:{...h.options.layout,window:{...h.target}}});
  assert.equal((await next.insert('second')).code,'DIRECTED_APPEND_UNAVAILABLE');
  assert.equal(pasted(h).length,0);assert.equal(focused(h).length,0);
  assert.equal(h.field.value,'  draft  ');
});
test('profile candidate point must intersect a unique actual named field', async () => {
  const h = await harness();
  const measured = await h.discoverRuntimeEditor({...h.options, editorSelector:undefined, hint:{x:300,y:430}});
  assert.equal(measured.editorSelector.identifier, 'fixture-composer');
  assert.deepEqual(h.calls, []);
  await assert.rejects(h.discoverRuntimeEditor({...h.options, editorSelector:undefined, hint:{x:10,y:10}}), {code:'MISSING_FIELD'});
  h.state.extra.push({...clone(h.field), identifier:'other'});
  await assert.rejects(h.discoverRuntimeEditor({...h.options, editorSelector:undefined, hint:{x:300,y:430}}), {code:'AMBIGUOUS_FIELD'});
});

test('scoped discovery, calibration and insertion never use global window reads',async()=>{
  const h=await harness(),scope={pid:h.target.pid,exePath:h.target.exePath};
  h.runtime.window.current=()=>assert.fail('global current');
  h.runtime.window.getActiveWindow=()=>assert.fail('global active');
  h.runtime.window.getAppWindow=async actual=>{
    assert.deepEqual(clone(actual),scope);return clone(h.state.target);
  };
  const options={...h.options,scope};
  await h.discoverRuntimeEditor(options);
  await h.calibrateRuntimeEditor(options);
  h.field.textInputState={unit:'utf16',composition:'inactive',selection:{location:0,length:0}};
  assert.equal((await h.createRuntimeInserter(options).insert('body')).code,'DIRECTED_APPEND_UNAVAILABLE');
  assert.deepEqual(h.calls,['find','release']);
  h.state.target=null;
  await assert.rejects(h.discoverRuntimeEditor(options),{code:'TARGET_CHANGED'});
});


test('explicit unnamed AXTextArea policy discovers at depth 24 without inventing a name',async()=>{
  const h=await harness();h.field.name='';h.field.identifier='';h.field.nativeRole='AXTextArea';
  const editorDiscovery={role:'textField',nativeRole:'AXTextArea',maxDepth:24};
  const measured=await h.discoverRuntimeEditor({...h.options,editorSelector:undefined,editorDiscovery});
  assert.deepEqual(clone(measured.editorSelector),{role:'textField'});
  assert.equal(measured.nativeRole,'AXTextArea');assert.equal(measured.searchDepth,24);
  const inserter=h.createRuntimeInserter({...h.options,...measured});
  assert.equal((await inserter.insert('完整正文')).code,'INPUT_STATE_UNVERIFIABLE');
  assert.deepEqual(h.calls,['find','release']);assert.equal(h.field.value,'');
  h.state.extra.push({...clone(h.field),nativeRole:'AXTextField'});
  await assert.rejects(h.discoverRuntimeEditor({...h.options,editorSelector:undefined,editorDiscovery}),{code:'AMBIGUOUS_FIELD'});
});
test('unnamed discovery refuses missing coordinate qualification and native-role changes',async()=>{
  const h=await harness();h.field.name='';h.field.identifier='';h.field.nativeRole='AXTextArea';
  const editorDiscovery={role:'textField',nativeRole:'AXTextArea',maxDepth:24};
  const options={...h.options,editorSelector:undefined,editorDiscovery};
  const bounds=h.field.bounds;h.field.bounds=null;
  await assert.rejects(h.discoverRuntimeEditor(options),{code:'UNSAFE_BOUNDS'});
  h.field.bounds=bounds;
  const measured=await h.discoverRuntimeEditor(options);
  h.hooks.read=()=>{h.field.nativeRole='AXTextField';};
  const result=await h.createRuntimeInserter({...h.options,...measured}).insert('正文');
  assert.equal(result.code,'FIELD_CHANGED');assert.deepEqual(h.calls,['find','release']);
});


test('deep named editor keeps depth 64 through discovery and pre-input rejection',async()=>{
  const h=await harness();h.field.name='Prompt';h.field.identifier='';
  let tree=clone(h.field);
  for(let i=0;i<43;i++)tree={role:'group',children:[tree]};
  const originalFind=h.runtime.Accessibility.find;
  h.runtime.Accessibility.snapshot=async options=>{
    assert.equal(options.maxDepth,64);return {complete:true,truncated:false,root:{role:'window',children:[tree]}};
  };
  h.runtime.Accessibility.find=async (selector,options)=>{
    assert.equal(options.maxDepth,64);return originalFind(selector,options);
  };
  const options={...h.options,editorSelector:{role:'textField',name:'Prompt'},maxDepth:64};
  const measured=await h.discoverRuntimeEditor(options);
  assert.equal(measured.searchDepth,64);
  const result=await h.createRuntimeInserter({...options,...measured}).insert('完整正文');
  assert.equal(result.actionState,'not_started');assert.equal(result.code,'INPUT_STATE_UNVERIFIABLE');
  assert.deepEqual(h.calls,['find','release']);assert.equal(h.field.value,'');
  await assert.rejects(h.discoverRuntimeEditor({...options,maxDepth:65}),{code:'EDITOR_EVIDENCE_REQUIRED'});
});

// One context qualification per operation; guards still protect the selected target.
test('context rejection prevents input and allows an explicit later retry',async()=>{
  const h=await pasteHarness('original');let checks=0;
  const verifyContext=async()=>{if(++checks===1)throw fail('SCENE_CHANGED');};
  const helper=h.createRuntimeInserter({...h.options,inputMode:'paste',verifyContext});
  const result=await helper.insert('body');
  assert.equal(result.code,'SCENE_CHANGED');assert.equal(result.actionState,'not_started');
  assert.equal(pasted(h).length,0);assert.equal(h.field.value,'original');
  assert.equal((await helper.insert('body')).verified,true);assert.equal(checks,2);
});

test('focused common path qualifies context once, reads without bounds and avoids pre-input scans',async()=>{
  const h=await pasteHarness('original');let checks=0;
  const verifyContext=async()=>{checks++;};
  const helper=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste',verifyContext});
  h.hooks.paste=text=>{
    assert.equal(checks,1);assert.equal(h.state.reads,2);assert.equal(h.state.snapshots,0);
    h.field.value+=text;
    h.field.textInputState.selection.location=h.field.value.length;
  };
  assert.equal((await helper.insert('body')).verified,true);assert.equal(checks,1);
  assert.ok(h.state.readOptions.every(o=>!o.properties.includes('bounds')));
});

test('a changed editor identity after context qualification prevents input',async()=>{
  const h=await pasteHarness('original');
  const verifyContext=async()=>{h.field.identifier='replacement-composer';};
  const result=await h.createRuntimeInserter({...h.options,inputMode:'paste',verifyContext}).insert('body');
  assert.equal(result.code,'FIELD_CHANGED');assert.equal(result.actionState,'not_started');
  assert.deepEqual(mutations(h),[]);assert.equal(h.field.value,'original');
});

for(const changed of ['selected-target','foreground','field-identity'])
test('target/ref guard refuses '+changed+' before paste',async()=>{
  const h=await pasteHarness('original');let replacement=false;
  const helper=h.createRuntimeInserter({...h.options,inputMode:'paste',getTarget:async()=>({
    ...h.target,...(replacement?{handle:999,id:'replacement'}:{})
  })});
  h.hooks.read=()=>{
    if(changed==='selected-target')replacement=true;
    if(changed==='foreground')h.state.active.isForeground=false;
    if(changed==='field-identity')h.field.identifier='another';
  };
  const r=await helper.insert('body');
  assert.equal(r.status,'rejected');assert.equal(r.actionState,'not_started');
  assert.equal(pasted(h).length,0);assert.equal(h.calls.at(-1),'release');
});

function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}

test('prepare is read-only, coalesces find and consumes cached managed ref once',async()=>{
  const h=await pasteHarness('draft'),entered=deferred(),finish=deferred();
  const find=h.runtime.Accessibility.find;
  h.runtime.Accessibility.find=async(...args)=>{entered.resolve();await finish.promise;return find(...args);};
  h.state.clipboard='user clipboard';
  const first=h.inserter.prepare();await entered.promise;
  const second=h.inserter.prepare();finish.resolve();await Promise.all([first,second]);
  await h.inserter.prepare();
  assert.deepEqual(h.calls,['find']);assert.equal(h.state.reads,0);assert.equal(h.state.snapshots,0);
  assert.equal(h.state.clipboard,'user clipboard');assert.equal(h.field.value,'draft');
  assert.equal((await h.inserter.insert('one')).verified,true);
  assert.deepEqual(h.calls.filter(c=>c==='find'||c==='release'),['find','release']);
  assert.equal((await h.inserter.insert('two')).verified,true);
  assert.deepEqual(pasted(h),[['type','one'],['type','two']]);assert.equal(h.field.value,'draftonetwo');
  assert.deepEqual(h.calls.filter(c=>c==='find'||c==='release'),['find','release','find','release']);
});

test('dispose releases unused prepared ref exactly once and prevents later input',async()=>{
  const h=await pasteHarness('draft');await h.inserter.prepare();
  await h.inserter.dispose();await h.inserter.dispose();
  assert.deepEqual(h.calls,['find','release']);
  const result=await h.inserter.insert('body');
  assert.notEqual(result.status,'inserted');assert.equal(result.actionState,'not_started');
  await h.inserter.prepare();assert.deepEqual(h.calls,['find','release']);
  assert.equal(pasted(h).length,0);assert.equal(h.field.value,'draft');
});

test('dispose during preparation releases the late ref and prevents input',async()=>{
  const h=await pasteHarness(),entered=deferred(),finish=deferred();
  const find=h.runtime.Accessibility.find;
  h.runtime.Accessibility.find=async(...args)=>{entered.resolve();await finish.promise;return find(...args);};
  const preparing=h.inserter.prepare();await entered.promise;
  const disposing=h.inserter.dispose();finish.resolve();await Promise.all([preparing,disposing]);
  assert.deepEqual(h.calls,['find','release']);
  assert.notEqual((await h.inserter.insert('body')).status,'inserted');
  assert.deepEqual(h.calls,['find','release']);assert.equal(pasted(h).length,0);
});

test('busy preparation does not allocate an unused second ref',async()=>{
  const h=await pasteHarness(),entered=deferred(),finish=deferred();
  h.hooks.read=async()=>{if(h.state.reads===1){entered.resolve();await finish.promise;}};
  const pending=h.inserter.insert('first');await entered.promise;
  try{
    await h.inserter.prepare();
    assert.equal((await h.inserter.insert('second')).code,'BUSY');
    assert.equal(h.calls.filter(c=>c==='find').length,1);
  }finally{finish.resolve();await pending;}
  assert.deepEqual(pasted(h),[['type','first']]);
  await h.inserter.dispose();assert.equal(h.calls.filter(c=>c==='release').length,1);
});

for(const point of ['find','context','field-read'])
test('dispose while insert awaits '+point+' prevents subsequent input',async()=>{
  const h=await pasteHarness('draft'),entered=deferred(),finish=deferred();
  const wait=async()=>{entered.resolve();await finish.promise;};
  let verifyContext;
  if(point==='context')verifyContext=wait;
  if(point==='field-read')h.hooks.read=wait;
  if(point==='find'){
    const find=h.runtime.Accessibility.find;
    h.runtime.Accessibility.find=async(...args)=>{await wait();return find(...args);};
  }
  const helper=h.createRuntimeInserter({...h.options,inputMode:'paste',verifyContext});
  const pending=helper.insert('body');await entered.promise;
  await helper.dispose();finish.resolve();const result=await pending;
  assert.notEqual(result.status,'inserted');assert.equal(result.actionState,'not_started');
  assert.equal(pasted(h).length,0);assert.equal(focused(h).length,0);
  assert.equal(h.field.value,'draft');assert.equal(h.state.clipboard,'');
  assert.equal(h.calls.filter(c=>c==='release').length,1);
});

for(const body of ['', ' ', 'a\0b', '\u001b', 'x'.repeat(8193), null])
test('paste rejects unsafe body without observation '+JSON.stringify(body?.length),async()=>{
  const h=await pasteHarness('draft');
  assert.equal((await h.inserter.insert(body)).code,'UNSAFE_BODY');
  assert.equal(h.state.reads,0);assert.equal(h.state.snapshots,0);assert.deepEqual(h.calls,[]);
});

for(const editorModel of ['codex','claude-code','opencode'])
test(editorModel+' replaces only the focused selection and preserves both sides',async()=>{
  const prefix='keep😀 ',selected='选中🚀',suffix=' tail',draft=prefix+selected+suffix,body='中文 😀';
  const h=editorModel==='codex'?await codexPasteHarness(draft):await claudePasteHarness(draft,{editorModel});
  const length=text=>editorModel==='claude-code'?Array.from(text).length:text.length;
  h.field.textInputState.selection={location:length(prefix),length:length(selected)};
  const result=await h.inserter.insert(body);
  assert.equal(result.code,editorModel==='codex'?'VERIFIED_TEXT':'TEXT_OBSERVED');
  assert.equal(h.logical,prefix+body+suffix);
  assert.deepEqual(h.field.textInputState.selection,{location:length(prefix+body),length:0});
  assert.deepEqual(mutations(h),[['type',body]]);
});

test('prepare failure releases no unowned ref and permits a fresh preparation',async()=>{
  const h=await pasteHarness('draft');
  h.hooks.find=()=>{throw fail('STALE_TARGET');};
  await assert.rejects(h.inserter.prepare(),{code:'STALE_TARGET'});
  assert.deepEqual(h.calls,[]);assert.equal(h.state.reads,0);
  delete h.hooks.find;await h.inserter.prepare();
  assert.deepEqual(h.calls,['find']);
  assert.equal((await h.inserter.insert('body')).verified,true);
  assert.deepEqual(h.calls.filter(c=>c==='find'||c==='release'),['find','release']);
  assert.equal(h.field.value,'draftbody');
});

test('prepared ref cannot authorize a replacement target and is released',async()=>{
  const h=await pasteHarness('draft');
  h.inserter=h.createRuntimeInserter({...h.options,layout:undefined,inputMode:'paste'});
  await h.inserter.prepare();
  for(const win of [h.target,h.state.target,h.state.active]){win.id='mac:42:72';win.handle=72;}
  const result=await h.inserter.insert('body');
  assert.equal(result.code,'TARGET_CHANGED');assert.equal(result.actionState,'not_started');
  assert.deepEqual(h.calls,['find','release']);assert.equal(h.state.reads,0);
  assert.equal(pasted(h).length,0);assert.equal(h.field.value,'draft');
});

for(const point of ['no-focus snapshot','focused selection recheck'])
test('dispose during '+point+' prevents input and a copy receipt',async()=>{
  const h=await transportHarness('paste');
  if(point==='no-focus snapshot'){
    h.field.focused=false;h.hooks.snapshot=()=>h.inserter.dispose();
  }else{
    h.field.textInputState.selection={location:0,length:2};
    h.hooks.read=()=>h.state.reads>1?h.inserter.dispose():undefined;
  }
  const result=await h.inserter.insert('body');
  assert.equal(result.status,'rejected');assert.equal(result.actionState,'not_started');
  assert.notEqual(result.code,'NO_INPUT_FOCUS');assert.deepEqual(mutations(h),[]);
  assert.equal(h.field.value,'draft ');assert.equal(h.state.clipboard,'original');
  assert.equal(h.calls.filter(c=>c==='release').length,1);
  const calls=h.calls.length;
  assert.equal((await h.inserter.insert('again')).code,'STALE_TARGET');assert.equal(h.calls.length,calls);
});
