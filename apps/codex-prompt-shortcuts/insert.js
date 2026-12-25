// Evaluating this helper performs no IO. App qualification is recorded separately.
(function () {
'use strict';
// getTarget must return the caller's app-identity-verified, resolved WindowInfo.
// editorSelector must come from reviewed composer evidence, never guessed labels.
// Trusted local Runtime only (Accessibility is disabled over HTTP/MCP/Scheduler).
// This candidate needs readable AX textField value and live screen bounds. No
// measured non-AX route is available here; this is not a product-wide AX policy.
// textInputState is a native, explicit-only observation. It does not prove an
// idle IME. The legacy paste policy allows ordinary input; strict mode
// still requires an unavailable editor-directed compare-and-append transport.
const nonEmptyLines=text=>String(text).split(/\r?\n/).filter(Boolean);
const sameList=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
function antigravityStaticTexts(root){
  const lines=[],stack=[root],seen=new Set();
  while(stack.length){
    const node=stack.pop();
    if(!node||seen.has(node))continue;
    seen.add(node);
    if(node.nativeRole==='AXStaticText'){
      if(typeof node.value==='string'&&node.value.length>0)lines.push(node.value);
      continue;
    }
    if(Array.isArray(node.children))for(let i=node.children.length-1;i>=0;i--)stack.push(node.children[i]);
  }
  return lines;
}
function antigravityLineInserted(beforeLines,chunkText,afterLines){
  const ins=nonEmptyLines(chunkText);
  if(!ins.length)return sameList(beforeLines,afterLines);
  if(ins.length===1){
    for(let k=0;k<=beforeLines.length;k++){
      if(sameList([...beforeLines.slice(0,k),ins[0],...beforeLines.slice(k)],afterLines))return true;
      if(k<beforeLines.length&&beforeLines.length===afterLines.length){
        const cur=beforeLines[k],next=afterLines[k];
        if(typeof next==='string'&&next.length===cur.length+ins[0].length&&
            beforeLines.every((v,idx)=>idx===k||v===afterLines[idx])){
          for(let off=0;off<=cur.length;off++){
            if(cur.slice(0,off)+ins[0]+cur.slice(off)===next)return true;
          }
        }
      }
    }
    return false;
  }
  for(let k=0;k<=beforeLines.length;k++){
    if(sameList([...beforeLines.slice(0,k),...ins,...beforeLines.slice(k)],afterLines))return true;
    if(k<beforeLines.length&&afterLines.length===beforeLines.length+ins.length-1&&
        beforeLines.slice(0,k).every((v,idx)=>v===afterLines[idx])&&
        beforeLines.slice(k+1).every((v,idx)=>v===afterLines[k+ins.length+idx])&&
        ins.slice(1,-1).every((v,idx)=>v===afterLines[k+1+idx])){
      const first=afterLines[k],last=afterLines[k+ins.length-1],orig=beforeLines[k];
      if(first.endsWith(ins[0])&&last.startsWith(ins.at(-1))&&
          first.slice(0,first.length-ins[0].length)+last.slice(ins.at(-1).length)===orig)return true;
    }
  }
  return false;
}
const properties = ['role', 'nativeRole', 'name', 'identifier', 'enabled', 'focused', 'value', 'bounds'];
const windowKeys = ['id', 'pid', 'handle', 'title', 'exePath', 'x', 'y', 'width', 'height'];
const identityKeys = ['id','pid','handle','title','exePath'];
const rectKeys = ['x', 'y', 'width', 'height', 'coordinateSpace'];
const same = (a, b, keys) => !!a && !!b && keys.every(k => a[k] === b[k]);
const stop = code => { throw Object.assign(new Error(code), { code }); };
const rect = b => b && b.coordinateSpace === 'screen' &&
  ['x', 'y', 'width', 'height'].every(k => Number.isFinite(b[k])) && b.width > 0 && b.height > 0;
const calibrationKeys = ['id', 'pid', 'handle', 'title', 'exePath', 'width', 'height'];
const workBuddyBlank = '\ufeff\n今天帮你做些什么？@ 添加上下文，/调用技能与指令';
const workBuddyAXLength = text => text.replace(/\n/g,'').length;
const relativeBounds = (win, bounds) => ({ x: bounds.x - win.x, y: bounds.y - win.y,
  width: bounds.width, height: bounds.height });
const withinWindow = (win, b) => rect(b) && b.x >= win.x && b.y >= win.y &&
  b.x + b.width <= win.x + win.width && b.y + b.height <= win.y + win.height;
function validateTarget(target) {
  if (typeof target?.id !== 'string' || !target.id || target.id.endsWith(':unresolved') ||
      !Number.isInteger(target.pid) || target.pid <= 0 ||
      !Number.isInteger(target.handle) || target.handle <= 0 ||
      typeof target.title !== 'string' || !rect({ ...target, coordinateSpace: 'screen' }))
    stop('INVALID_TARGET');
}
async function guardTarget(getTarget, window, target, scope) {
  if(scope!==undefined){
    if(!scope||Object.keys(scope).length!==2||!Number.isInteger(scope.pid)||scope.pid<=0||
        scope.pid>2147483647||typeof scope.exePath!=='string'||!scope.exePath||
        target.pid!==scope.pid||target.exePath!==scope.exePath)stop('INVALID_TARGET');
    const fresh=await window.getAppWindow({pid:scope.pid,exePath:scope.exePath});
    if(!same(target,await getTarget(),windowKeys)||!same(target,fresh,windowKeys))stop('TARGET_CHANGED');
    if(fresh.isForeground!==true)stop('NOT_FOREGROUND');
    return;
  }
  if (!same(target, await getTarget(), windowKeys) ||
      !same(target, await window.current(target), windowKeys)) stop('TARGET_CHANGED');
  const active = await window.getActiveWindow();
  if (!same(target, active, windowKeys) || active.isForeground !== true) stop('NOT_FOREGROUND');
}
async function snapshotNodes(Accessibility, target, maxDepth=24, requested=properties) {
  const snapshot = await Accessibility.snapshot({ within: target, properties:requested,
    timeout: 3000, maxDepth, maxNodes: 2000 });
  if (snapshot.complete !== true || snapshot.truncated !== false || !snapshot.root)
    stop('SEARCH_INCOMPLETE');
  const nodes = [], stack = [snapshot.root], seen = new Set();
  while (stack.length) {
    const node = stack.pop();
    if (!node || seen.has(node) || seen.size >= 2000) stop('SEARCH_INCOMPLETE');
    seen.add(node); nodes.push(node);
    if (!Array.isArray(node.children)) stop('SEARCH_INCOMPLETE');
    stack.push(...node.children);
  }
  return nodes;
}
const matchesSelector = (node, selector) => Object.keys(selector).every(k => node[k] === selector[k]);
const nonTextFocus = new Set(['AXButton','AXCheckBox','AXRadioButton','AXPopUpButton','AXLink','AXMenuItem']);
const editPasteMenu = new Map([['编辑','粘贴'],['Edit','Paste']]);
// Codex 26.1218 can leave AXFocused true in a newly opened renderer even
// when the application has no keyboard recipient. Runtime 2.23 exposes the
// focused window but not its AXFocusedUIElement. Read only that PID; never
// pass a draft, clipboard content or executable path to the child process.
const codexFocusQuery=`function run(args){
  ObjC.import('ApplicationServices');
  ObjC.bindFunction('AXUIElementCreateApplication',['id',['int']]);
  ObjC.bindFunction('AXUIElementCopyAttributeValue',['int',['id','id','id*']]);
  ObjC.bindFunction('_AXUIElementGetWindow',['int',['id','unsigned int*']]);
  function get(element,key){
    const value=Ref();
    return element&&$.AXUIElementCopyAttributeValue(element,$(key),value)===0?value[0]:null;
  }
  const app=$.AXUIElementCreateApplication(Number(args[0])),win=get(app,'AXFocusedWindow'),id=Ref();
  if(!win||$._AXUIElementGetWindow(win,id)!==0||id[0]!==Number(args[1]))return 'window';
  const field=get(app,'AXFocusedUIElement'),owner=get(field,'AXWindow');
  if(!owner||!owner.isEqual(win)||ObjC.unwrap(get(field,'AXRole'))!=='AXTextArea'||
      ObjC.unwrap(get(field,'AXFocused'))!==true)return 'missing';
  const name=ObjC.unwrap(get(field,'AXTitle'))||ObjC.unwrap(get(field,'AXDescription'));
  return name===args[2]?'focused':'other';
}`;
async function checkCodexFocus(command,target,name){
  let status;
  try{
    const result=await command.run('/usr/bin/osascript',['-l','JavaScript','-e',codexFocusQuery,
      String(target.pid),String(target.handle),name],{timeout:1200,maxOutputBytes:1024,emitOutput:false});
    status=result.stdout.trim();
  }catch(_){stop('FOCUS_UNVERIFIED');}
  if(status==='window')stop('TARGET_CHANGED');
  if(status!=='focused')stop('FOCUS_UNVERIFIED');
}
const codexShowPastedText = new Set(['在文本框中显示','Show in text field']);
const codexRemovePastedText = new Set(['移除粘贴的文本附件','Remove pasted text attachment']);
async function codexPastedTextControls(Accessibility, target, depth) {
  const nodes = await snapshotNodes(Accessibility,target,depth,['role','nativeRole','name','enabled']);
  return nodes.filter(node=>node.role==='button'&&node.nativeRole==='AXButton'&&
    (codexShowPastedText.has(node.name)||codexRemovePastedText.has(node.name)));
}
/** Read-only user-pointer calibration; throws an Error with code on rejection.
 * Caller instructs the user to point at the composer before invoking this.
 * Returns Promise<{editorSelector, layout}>; no click, focus, clipboard or input.
 * Unnamed fields are rejected: a nonempty name/identifier and globally unique
 * selector within the resolved window are required by this bounded candidate.
 */
async function calibrateRuntimeEditor({ getTarget, scope, runtime = globalThis }) {
  const { window, Accessibility, mouse } = runtime;
  const target = { ...await getTarget() };
  validateTarget(target);
  const guard = () => guardTarget(getTarget, window, target, scope);
  await guard();
  const pointer = mouse.getPos();
  if (!pointer || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) stop('POINTER_UNREADABLE');
  const containsPointer = node => withinWindow(target, node.bounds) &&
    pointer.x >= node.bounds.x && pointer.y >= node.bounds.y &&
    pointer.x < node.bounds.x + node.bounds.width && pointer.y < node.bounds.y + node.bounds.height;
  const nodes = await snapshotNodes(Accessibility, target);
  const candidates = nodes.filter(n => n.role === 'textField' && n.enabled === true && containsPointer(n));
  if (candidates.length !== 1) stop(candidates.length ? 'AMBIGUOUS_FIELD' : 'MISSING_FIELD');
  const field = candidates[0], editorSelector = { role: 'textField' };
  for (const key of ['name', 'identifier'])
    if (typeof field[key] === 'string' && field[key].length) editorSelector[key] = field[key];
  if (Object.keys(editorSelector).length === 1) stop('EDITOR_EVIDENCE_REQUIRED');
  if (nodes.filter(n => matchesSelector(n, editorSelector)).length !== 1) stop('AMBIGUOUS_FIELD');
  await guard();
  const fresh = (await snapshotNodes(Accessibility, target)).filter(n => matchesSelector(n, editorSelector));
  if (fresh.length !== 1 || fresh[0].enabled !== true ||
      !same(fresh[0].bounds, field.bounds, rectKeys)) stop('FIELD_CHANGED');
  await guard();
  if (!same(pointer, mouse.getPos(), ['x', 'y'])) stop('POINTER_CHANGED');
  return { editorSelector, layout: {
    window: Object.fromEntries(calibrationKeys.filter(k => target[k] !== undefined).map(k => [k, target[k]])),
    editor: relativeBounds(target, field.bounds),
  } };
}

/** Discover from explicit app evidence or a reviewed candidate point. An
 * unnamed editor requires the profile's native-role policy and window-wide
 * uniqueness. The hint is never a click target.
 * No cached selector, PID, window size, or pointer position survives a click.
 */
async function discoverRuntimeEditor({getTarget, hint, editorSelector: configuredSelector, editorDiscovery, maxDepth=24, scope, runtime = globalThis}) {
  const {window, Accessibility} = runtime;
  const target = {...await getTarget()}; validateTarget(target);
  if (configuredSelector && (configuredSelector.role !== 'textField' ||
      !['name','identifier'].some(k => typeof configuredSelector[k] === 'string' && configuredSelector[k]) ||
      Object.keys(configuredSelector).some(k => !['role','name','identifier'].includes(k) ||
        typeof configuredSelector[k] !== 'string' || !configuredSelector[k]))) stop('EDITOR_EVIDENCE_REQUIRED');
  await guardTarget(getTarget, window, target, scope);
  if(editorDiscovery&&(configuredSelector||editorDiscovery.role!=='textField'||
      typeof editorDiscovery.nativeRole!=='string'||!editorDiscovery.nativeRole||
      !Number.isInteger(editorDiscovery.maxDepth)||editorDiscovery.maxDepth<1||editorDiscovery.maxDepth>64||
      Object.keys(editorDiscovery).some(k=>!['role','nativeRole','maxDepth'].includes(k))))stop('EDITOR_EVIDENCE_REQUIRED');
  if (!configuredSelector && !editorDiscovery && (!hint || !Number.isFinite(hint.x) || !Number.isFinite(hint.y) ||
      hint.x < 0 || hint.y < 0 || hint.x >= target.width || hint.y >= target.height))
    stop('EDITOR_EVIDENCE_REQUIRED');
  const point = hint && {x: target.x + hint.x, y: target.y + hint.y};
  const searchDepth=editorDiscovery?.maxDepth||maxDepth;
  if(!Number.isInteger(searchDepth)||searchDepth<1||searchDepth>64)stop('EDITOR_EVIDENCE_REQUIRED');
  const nodes = await snapshotNodes(Accessibility, target, searchDepth);
  const matches = nodes.filter(n => n.role === 'textField' && n.enabled !== false &&
    (editorDiscovery ? n.nativeRole===editorDiscovery.nativeRole : withinWindow(target, n.bounds) && (
      configuredSelector ? matchesSelector(n, configuredSelector) :
      point.x >= n.bounds.x && point.y >= n.bounds.y &&
      point.x < n.bounds.x + n.bounds.width && point.y < n.bounds.y + n.bounds.height)));
  if (matches.length !== 1) stop(matches.length ? 'AMBIGUOUS_FIELD' : 'MISSING_FIELD');
  const field = matches[0], editorSelector = {role: 'textField'};
  if(!withinWindow(target,field.bounds))stop('UNSAFE_BOUNDS');
  for (const k of ['name', 'identifier'])
    if (typeof field[k] === 'string' && field[k]) editorSelector[k] = field[k];
  if (Object.keys(editorSelector).length === 1 && !editorDiscovery) stop('EDITOR_EVIDENCE_REQUIRED');
  if (nodes.filter(n => matchesSelector(n, editorSelector)).length !== 1) stop('AMBIGUOUS_FIELD');
  await guardTarget(getTarget, window, target, scope);
  return {editorSelector,searchDepth,...(editorDiscovery?{nativeRole:editorDiscovery.nativeRole}:{}), layout: {
    window: Object.fromEntries(calibrationKeys.map(k => [k, target[k]])),
    editor: relativeBounds(target, field.bounds),
  }};
}

function inputState(p) {
  const state = p.textInputState, range = state?.selection;
  if (!state || state.unit !== 'utf16' || state.composition === 'unknown' ||
      !range || !Number.isSafeInteger(range.location) || !Number.isSafeInteger(range.length) ||
      range.location < 0 || range.length < 0 || range.location + range.length > p.value.length)
    stop(p.value ? 'EXISTING_DRAFT' : 'INPUT_STATE_UNVERIFIABLE');
  if (state.composition !== 'inactive') stop('IME_ACTIVE');
}

// Ordinary input is intentionally a small desktop operation. Discovery proves
// uniqueness once; read(ref) revalidates that exact native element. A focused
// caret receives literal text. The historical inputMode:'paste' selects this
// ordinary-input policy; inputMethod chooses the transport independently.
function createPasteInserter({getTarget, editorSelector, nativeRole, searchDepth=24, layout, expectedWindow, pinEditor, enableRendererAccessibility,
  window, Accessibility, scope, editorRef, editorModel='plain', inputMethod='type', pasteModifier, openCodeSoftBreak, codexEmptyLine, clipboard, verifyContext,
  focusEditor, recheckDraft, mouse, keyboard, UI, command, delay, onPhase}) {
  let busy=false,blocked=false,prepared=null,preparing=null,disposed=false,pendingReadback=null;
  let checkLatePaste=null,observedSplice=null;
  let blockedAfterTyping=false,pendingLiteral;
  const reconcileDirect=pinEditor&&recheckDraft&&(openCodeSoftBreak||codexEmptyLine)&&!focusEditor;
  const selector={...editorSelector};
  const emit=(phase,detail)=>{try{onPhase?.(phase,detail);}catch(_){}};
  // A pinned click uses the editor that was present when the toolbar opened.
  // A replacement may expose identical metadata under the same native window.
  const checkEditor=async ref=>{
    try{
      const {properties:p}=await Accessibility.read(ref,{properties:['role','nativeRole','name','identifier','enabled','focused'],timeout:1500});
      if(p?.enabled===true&&matchesSelector(p,selector)&&(!nativeRole||p.nativeRole===nativeRole))return;
    }catch(e){if(editorModel==='codex'||e.code==='PERMISSION_DENIED')throw e;}
    stop('SCENE_CHANGED');
  };
  const prepare=()=>{
    if(editorRef)return Promise.resolve();
    if(disposed||blocked||busy)return Promise.resolve();
    if(prepared)return Promise.resolve();
    if(preparing)return preparing;
    preparing=(async()=>{
      const target={...await getTarget()};validateTarget(target);
      if(expectedWindow&&!same(target,expectedWindow,windowKeys))
        stop(editorModel==='codex'&&same(target,expectedWindow,identityKeys)?'LAYOUT_CHANGED':'TARGET_CHANGED');
      if(target.isForeground!==true)stop('NOT_FOREGROUND');
      const ref=await Accessibility.find(selector,{within:target,timeout:3000,maxDepth:searchDepth,maxNodes:2000,
        ...(enableRendererAccessibility?{enableRendererAccessibility:true}:{})});
      if(!ref)stop('MISSING_FIELD');
      try{
        if(pinEditor)await checkEditor(ref);
        if(!disposed){prepared={ref,target};return;}
      }finally{if(prepared?.ref!==ref)await Accessibility.release(ref);}
    })().finally(()=>{preparing=null;});
    return preparing;
  };
  return {prepare,setOnPhase(callback){onPhase=callback;},async checkPendingPaste(){
    if(disposed||busy||!blocked||!prepared||!checkLatePaste)return false;
    const observed=await checkLatePaste();
    return !disposed&&observed&&{caretMatches:observed.caretMatches};
  },async dispose(){
    disposed=true;checkLatePaste=null;observedSplice=null;
    if(preparing)try{await preparing;}catch(_){}
    if(prepared){const {ref}=prepared;prepared=null;await Accessibility.release(ref);}
  },async insert(body,onNoInputFocus,dispatch=fn=>fn(),clipboardCurrent,directOnly=false,copyStaged){
    const result=(status,code,actionState='not_started')=>({status,code,actionState});
    const unconfirmed=code=>({...result('blocked',code,'unknown'),
      ...(blockedAfterTyping?{clipboardIndependent:true}:{})});
    if(blocked&&!pendingReadback)return unconfirmed('INPUT_BLOCKED');
    if(busy)return result('rejected','BUSY');
    if(!['type','paste','auto'].includes(inputMethod))return result('rejected','INVALID_INPUT_METHOD');
    if(!['plain','claude-code','opencode','codex','workbuddy','antigravity'].includes(editorModel))return result('rejected','INVALID_EDITOR_MODEL');
    const codex=editorModel==='codex';
    const workBuddy=editorModel==='workbuddy';
    const antigravity=editorModel==='antigravity';
    const draftBound=workBuddy||antigravity;
    if(codex&&(nativeRole!=='AXTextArea'||searchDepth!==64))return result('rejected','EDITOR_EVIDENCE_REQUIRED');
    if(typeof body!=='string'||!body.trim()||body.length>8192||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(body))return result('rejected','UNSAFE_BODY');
    // The contenteditable composer adds a placeholder line when a soft break
    // ends the draft. Do not begin a direct write we cannot preserve exactly.
    const requiresPaste=openCodeSoftBreak&&(/\r/.test(body)||body.endsWith('\n'));
    const containsTab=openCodeSoftBreak&&body.includes('\t');
    if(selector.role!=='textField'||Object.keys(selector).some(k=>!['role','name','identifier'].includes(k)||
        typeof selector[k]!=='string'||!selector[k])||
        !['name','identifier'].some(k=>selector[k])&&!(typeof nativeRole==='string'&&nativeRole)||
        !Number.isInteger(searchDepth)||searchDepth<1||searchDepth>64)return result('rejected','EDITOR_EVIDENCE_REQUIRED');
    busy=true;
    let ref,preparedTarget,attempted=false,typeDispatched=false,pasteDispatched=false,phase='preflight',outcome,staged;
    let menuPasteAcknowledged=false,observeSplice=null;
    const checkWindow=(expected,actual)=>{
      if(same(expected,actual,windowKeys))return;
      if(codex&&same(expected,actual,identityKeys))stop('LAYOUT_CHANGED');
      stop('TARGET_CHANGED');
    };
    try{
      emit('target-start');
      const target={...await getTarget()};validateTarget(target);
      emit('target',{pid:target.pid,windowHandle:target.handle,foreground:target.isForeground===true});
      if(expectedWindow)checkWindow(expectedWindow,target);
      if(layout&&!same(target,layout.window,calibrationKeys))stop('LAYOUT_CHANGED');
      if(scope&&(!same(scope,target,['pid','exePath'])||Object.keys(scope).length!==2))stop('INVALID_TARGET');
      const guard=async()=>{
        if(disposed)stop('STALE_TARGET');
        emit('guard-start');
        const fresh=scope?await window.getAppWindow(scope):await getTarget();
        checkWindow(target,fresh);
        if(fresh.isForeground!==true)stop('NOT_FOREGROUND');
        if(!scope){
          const active=await window.getActiveWindow();
          if(!same(target,active,windowKeys)||active.isForeground!==true)stop('NOT_FOREGROUND');
        }
        if(disposed)stop('STALE_TARGET');
        emit('guard-ready');
      };
      if(target.isForeground!==true)stop('NOT_FOREGROUND');
      if(disposed)stop('STALE_TARGET');
      if(preparing){emit('prepare-wait');await preparing;}
      if(disposed)stop('STALE_TARGET');
      if(editorRef){
        ref=editorRef;
      }else if(prepared){
        emit('prepared-editor');
        ({ref,target:preparedTarget}=prepared);prepared=null;
        if(!same(preparedTarget,target,windowKeys)){
          preparedTarget=null;
          stop('TARGET_CHANGED');
        }
      }else if(pinEditor)stop('SCENE_CHANGED');
      else{emit('find-start');ref=await Accessibility.find(selector,{within:target,timeout:3000,maxDepth:searchDepth,maxNodes:2000});}
      if(!ref)stop('MISSING_FIELD');emit('editor');
      let readCount=0;
      const read=async(initial=false,needsBounds=false,expectFreshValue=undefined)=>{
        if(disposed)stop('STALE_TARGET');
        const index=++readCount,startedAt=Date.now();emit('read-start',{index});
        const p=(await Accessibility.read(ref,{properties:[...properties.filter(k=>k!=='bounds'),
          ...(needsBounds||initial&&layout?.editor?['bounds']:[]),'textInputState'],timeout:1500})).properties;
        emit('read-ready',{index,durationMs:Date.now()-startedAt});
        if(disposed)stop('STALE_TARGET');
        if(!p||!matchesSelector(p,selector)||nativeRole&&p.nativeRole!==nativeRole)stop(pinEditor?'SCENE_CHANGED':'FIELD_CHANGED');
        if(codex&&!['随心输入','和 Codex 一起工作'].includes(p.name))stop('FIELD_CHANGED');
        if(initial&&!needsBounds&&p.focused!==true)return p;
        if(p.enabled!==true)stop('FIELD_UNAVAILABLE');
        if(typeof p.value!=='string')stop('VALUE_UNREADABLE');
        if((needsBounds||initial&&layout?.editor)&&!withinWindow(target,p.bounds))stop('UNSAFE_BOUNDS');
        if(initial&&layout?.editor&&!same(relativeBounds(target,p.bounds),layout.editor,['x','y','width','height']))stop('LAYOUT_CHANGED');
        if(antigravity&&p.focused===true&&typeof Accessibility?.snapshot==='function'){
          const r=p.textInputState?.selection;
          const rangeExceeds=r&&Number.isSafeInteger(r.location)&&Number.isSafeInteger(r.length)&&
            r.location>=0&&r.length>=0&&r.location+r.length>p.value.length;
          const needSnap=expectFreshValue!==undefined?p.value!==expectFreshValue:
            (rangeExceeds||p.value.length>0);
          if(needSnap){
            const snap=await Accessibility.snapshot({within:ref,properties:['role','nativeRole','value'],
              maxDepth:16,maxNodes:500,timeout:1500});
            if(snap?.complete===true&&snap?.truncated===false&&snap.root){
              const lines=antigravityStaticTexts(snap.root);
              const joined=lines.join('\n');
              const valueLines=nonEmptyLines(p.value);
              p._agLines=lines;
              if((sameList(valueLines,lines)||lines.length===0)&&(!r||r.location+r.length<=p.value.length)){
                p._agExact=true;
              }else if(lines.length>0&&(!r||r.location+r.length<=joined.length)){
                p.value=joined;
                p._agExact=true;
              }else if(lines.length>0){
                p._agJoined=joined;
                p._agExact=false;
              }
            }
          }
        }
        return p;
      };
      const web=['claude-code','opencode'].includes(editorModel);
      // Only the pinned macOS composer has qualified Shift+Insert and exact readback.
      const desktopOpenCode=Boolean(openCodeSoftBreak&&reconcileDirect);
      const codexMenuPaste=codexEmptyLine===true;
      const canPaste=typeof clipboard?.stageText==='function'&&
        (codexMenuPaste?typeof UI?.getMenuItems==='function'&&typeof UI?.tapMenuItem==='function':Boolean(pasteModifier));
      const canType=typeof keyboard?.type==='function';
      // A pending Codex menu paste reserves the clipboard (directOnly).
      // Otherwise require one paste for multiline OpenCode entries, even
      // when staging is unavailable: reject before typing a partial draft.
      const autoPaste=desktopOpenCode?
        !directOnly&&!requiresPaste&&!containsTab&&body.includes('\n'):
        !canType||editorModel==='opencode'||/[\r\n]/.test(body)||codexEmptyLine&&(body.length>20||body.includes('\t'));
      const paste=inputMethod==='paste'||inputMethod==='auto'&&autoPaste;
      const exactReadback=!web||Boolean(recheckDraft)&&(!paste||desktopOpenCode);
      const checkComposition=s=>{
        if(s?.composition==='active'||s?.markedRange?.length>0)stop('IME_ACTIVE');
      };
      const state=p=>{
        const s=p.textInputState,r=s?.selection;
        const allowCollapsedLines=antigravity&&p._agExact===false&&r?.length===0&&
          typeof p._agJoined==='string'&&r.location>=p._agJoined.length;
        if(s?.unit!=='utf16'||!r||!Number.isSafeInteger(r.location)||!Number.isSafeInteger(r.length)||
            r.location<0||r.length<0||!Number.isSafeInteger(r.location+r.length)||
            exactReadback&&!allowCollapsedLines&&r.location+r.length>p.value.length)stop('SELECTION_UNREADABLE');
        checkComposition(s);
        return r;
      };
      const requireCurrentClipboard=()=>{
        const current=clipboardCurrent?.();
        if(current===false)stop('CLIPBOARD_CHANGED');
        if(current===null||(draftBound||desktopOpenCode||codexMenuPaste)&&current!==true)stop('CLIPBOARD_UNVERIFIABLE');
      };
      const requireTransport=()=>{
        if(typeof delay!=='function'||(paste?directOnly||!canPaste:!canType)||
            desktopOpenCode&&(paste||body.includes('\n'))&&typeof keyboard?.up!=='function'||
            !(paste&&codexMenuPaste)&&typeof keyboard?.combination!=='function')
          stop('INPUT_UNAVAILABLE');
        if(requiresPaste&&!paste)stop('OPENCODE_LINE_ENDING_REQUIRES_PASTE');
        if(containsTab&&!paste)stop('OPENCODE_TAB_REQUIRES_PASTE');
      };
      let field=await read(true);
      emit('field-read',{focused:typeof field.focused==='boolean'?field.focused:null});
      if(observedSplice){
        // One recovery gesture may be a repeat of the unconfirmed click.
        // Normal, fully verified insertions still allow intentional repeats.
        const prior=observedSplice;
        if(body===prior.body&&field.value===prior.value&&field.name===prior.name){
          await guard();observedSplice=null;
          stop('LATE_TEXT_CONFIRMED');
        }
        observedSplice=null;
      }
      let openCodeTrailingMarker=false;
      if(blocked){
        // Reconcile the prior delivery on the same pinned editor before
        // honoring this new gesture. Never replay a previous chunk.
        await guard();
        if(field.focused!==true)stop('INPUT_BLOCKED');
        const prior=pendingReadback?.(field,state(field));
        if(!prior?.complete&&!(codex&&prior?.changedSplice))stop('INPUT_BLOCKED');
        openCodeTrailingMarker=prior.trailingEmptyLine;
        blocked=false;pendingReadback=null;blockedAfterTyping=false;
        // A repeated press may be an attempt to retrieve the missing text.
        // Settle the prior exact splice without appending it a second time.
        if(codex&&(pendingLiteral===body||!prior.complete)){
          const sameBody=pendingLiteral===body;pendingLiteral=undefined;
          stop(sameBody?'LATE_TEXT_CONFIRMED':'CARET_CHANGED');
        }
      }
      let contextVerified=false;
      if(field.focused===false&&focusEditor){
        checkComposition(field.textInputState);
        // Ordinary input can use an existing caret. Moving focus first
        // requires verified idle composition and a stable selection.
        if(recheckDraft&&field.textInputState?.composition!=='inactive')stop('IME_UNVERIFIABLE');
        requireTransport();
        if(typeof mouse?.clickPoint!=='function')stop('INPUT_UNAVAILABLE');
        emit('context-start');if(verifyContext)await verifyContext();emit('context-ready');
        contextVerified=true;
        const candidate=await read(true,true);
        if(candidate.focused!==false||candidate.value!==field.value)stop('FOCUS_CHANGED');
        // An empty editor can omit its range while unfocused. If the editor
        // reports a selection, require the same range after the focus click.
        const emptyOpenCode=editorModel==='opencode'&&['','\u200b','\n'].includes(candidate.value);
        const empty=emptyOpenCode||candidate.value===''||codex&&candidate.value===candidate.name+'\n';
        const before=candidate.textInputState;
        checkComposition(before);
        if(recheckDraft&&before?.composition!=='inactive')stop('IME_UNVERIFIABLE');
        const selection=empty&&!before?.selection?null:state(candidate);
        if(recheckDraft&&!same(state(field),selection,['location','length']))stop('CARET_CHANGED');
        const {x,y,width,height}=candidate.bounds;
        await guard();
        await dispatch(()=>{
          attempted=true;phase='focus';emit('focus-start');
          return mouse.clickPoint({x:x+width/2,y:y+height/2,coordinateSpace:'screen'});
        });
        for(let attempt=0;attempt<5;attempt++){
          field=await read();
          if(field.focused===true)break;
          await guard();
          if(attempt<4)await delay(25);
        }
        if(field.focused!==true)stop('FOCUS_UNVERIFIED');
        const sameBlank=emptyOpenCode&&['','\u200b','\n'].includes(field.value);
        if(field.value!==candidate.value&&!sameBlank)stop('DRAFT_CHANGED');
        if(selection&&!same(selection,state(field),['location','length']))stop('CARET_CHANGED');
        emit('focus-ready');
      }
      if(draftBound&&field.focused!==true)stop(field.focused===false?'NO_INPUT_FOCUS':'FOCUS_UNVERIFIED');
      if(field.focused===false){
        if(verifyContext)await verifyContext();
        await guard();
        const nonTextFocused=async()=>{
          const focus=(await snapshotNodes(Accessibility,target,searchDepth,['role','nativeRole','focused']))
            .filter(node=>node.focused===true&&node.role!=='window');
          return focus.length===1&&focus[0].role!=='textField'&&nonTextFocus.has(focus[0].nativeRole);
        };
        if(!await nonTextFocused())stop('FOCUS_UNVERIFIED');
        const fresh=await read(true);
        if(fresh.focused!==false)stop('FOCUS_CHANGED');
        await guard();
        if(!await nonTextFocused()||disposed)stop('FOCUS_CHANGED');
        await guard();
        // The caller's verified copy is synchronous. Keep this proof next to
        // the write, before releasing the reference or doing further UI work.
        onNoInputFocus?.();
        stop('NO_INPUT_FOCUS');
      }
      if(field.focused!==true)stop('FOCUS_UNVERIFIED');
      requireTransport();
      const range=state(field),raw=field.value;
      const workBuddyPlaceholder=workBuddy&&raw===workBuddyBlank;
      if(workBuddyPlaceholder&&(range.length!==0||range.location>1))stop('SELECTION_UNREADABLE');
      const workBuddyMultilineDraft=workBuddy&&!workBuddyPlaceholder&&raw.includes('\n');
      // WorkBuddy 5.12.3 counts pasted paragraph breaks in AXValue but omits
      // them from AXSelectedTextRange. Only the end of an existing multiline
      // draft has been measured. Interior ranges use the copy fallback.
      if(workBuddyMultilineDraft&&(range.length!==0||
          range.location!==workBuddyAXLength(raw)&&range.location!==raw.length))stop('SELECTION_UNREADABLE');
      const antigravityEmptyMarker=antigravity&&range.length===0&&range.location<=1&&(raw==='\u200b'||raw==='\n');
      if(!contextVerified&&!draftBound){emit('context-start');if(verifyContext)await verifyContext();emit('context-ready');}
      emit('caret-ready');
      const confirmCaret=async(value,selection,expectedLines=null)=>{
        const ready=await read(false,false,expectedLines?null:value),r=state(ready);
        if(ready.focused!==true)stop('FOCUS_CHANGED');
        if(expectedLines){
          if(!sameList(ready._agLines,expectedLines))stop('DRAFT_CHANGED');
        }else if(ready.value!==value)stop('DRAFT_CHANGED');
        if(!same(r,selection,['location','length']))stop('CARET_CHANGED');
      };
      let pasteMenuPath;
      if(paste&&codexMenuPaste){
        let observation;
        try{observation=await UI.getMenuItems({within:target,maxDepth:1,timeout:1500});}
        catch(error){
          emit('paste-menu-unavailable',{code:error?.code});
          stop('INPUT_UNAVAILABLE');
        }
        // Only the top-level titles are needed. The children can be
        // unmaterialized until tapMenuItem opens the selected menu.
        const edit=observation?.items?.filter(item=>
          item.nativeRole==='AXMenuBarItem'&&editPasteMenu.has(item.name));
        if(edit?.length!==1||edit[0].enabled!==true)stop('INPUT_UNAVAILABLE');
        pasteMenuPath=[edit[0].name,editPasteMenu.get(edit[0].name)];
      }
      // Codex can consume a large paste as an attachment while leaving the
      // draft and selection untouched. Establish that no such card predates
      // this paste before considering its native Show in text field action.
      let canShowPastedText=false;
      if(paste&&codexEmptyLine&&body.length>=5000){
        try{canShowPastedText=(await codexPastedTextControls(Accessibility,target,searchDepth)).length===0;}
        catch(_){/* Ordinary paste still has its own draft and target guards. */}
      }
      const showPastedText=async(value,selection)=>{
        const controls=await codexPastedTextControls(Accessibility,target,searchDepth);
        if(controls.length!==2||controls.some(node=>node.enabled!==true)||
            controls.filter(node=>codexRemovePastedText.has(node.name)).length!==1)return false;
        const show=controls.find(node=>codexShowPastedText.has(node.name));
        const action=await Accessibility.find({role:'button',name:show.name},
          {within:target,timeout:1500,maxDepth:searchDepth,maxNodes:2000});
        if(!action)return false;
        try{
          await guard();
          const {properties:p}=await Accessibility.read(action,{properties:['role','nativeRole','name','enabled'],timeout:1500});
          if(p?.role!=='button'||p.nativeRole!=='AXButton'||p.name!==show.name||p.enabled!==true)stop('ATTACHMENT_CHANGED');
          await confirmCaret(value,selection);
          const receipt=await dispatch(()=>{
            if(!staged.isCurrent())stop('CLIPBOARD_CHANGED');
            phase='show-pasted-text';emit(phase+'-start');
            return Accessibility.perform(action,{action:'invoke'},{timeout:1500});
          });
          if(receipt?.actionState!=='acknowledged')stop('ATTACHMENT_ACTION_UNVERIFIED');
          emit(phase+'-acknowledged',{actionState:receipt.actionState,requestId:receipt.requestId});phase='readback';
          return true;
        }finally{await Accessibility.release(action);}
      };
      const rawLines=antigravity&&field._agExact===false?field._agLines:null;
      if(paste){
        if(codexMenuPaste)await checkCodexFocus(command,target,field.name);
        await guard();
        await confirmCaret(raw,range,rawLines);
        if(!draftBound){
          await guard();
          if(recheckDraft)await confirmCaret(raw,range,rawLines);
        }
        await dispatch(()=>{
          requireCurrentClipboard();
          phase='paste-prepare';
          staged=clipboard.stageText(body);
        });
        if(!staged)stop('INPUT_UNAVAILABLE');
      }
      // macOS OpenCode drops Unicode LF, even as a standalone event. Its
      // composer handles Shift+Enter as a soft break; never send plain Enter.
      const chunks=!paste&&editorModel==='opencode'?body.split(/(\r\n|[\r\n])/).filter(Boolean):[body];
      const segmented=chunks.length>1;
      // OpenCode and Antigravity Chromium renderers can persist the draft before
      // publishing the updated AX tree; allow extra readback without re-pasting.
      const readbackAttempts=openCodeSoftBreak||antigravity?40:20;
      let actual,previous=raw,previousRange=range,previousExact=field._agExact!==false,previousLines=field._agLines||nonEmptyLines(raw),shownPastedText=false;
      for(const chunk of chunks){
        if(draftBound)await verifyContext();
        if(codexEmptyLine)await checkCodexFocus(command,target,field.name);
        await guard();
        await confirmCaret(previous,previousRange,previousExact?null:previousLines);
        if(!draftBound){
          // Each OpenCode chunk already has an exact AX check above. Keep
          // the last foreground check after that asynchronous caret read.
          await guard();
          if(recheckDraft&&(!desktopOpenCode||paste))await confirmCaret(previous,previousRange,previousExact?null:previousLines);
        }
        const lineBreak=segmented&&/^[\r\n]+$/.test(chunk);
        // Keep the raw AX value for guards, but exclude an empty line we
        // observed the composer projecting after this click's soft break.
        const beforeText=workBuddyPlaceholder?'':openCodeTrailingMarker?previous.slice(0,-1):previous;
        const start=workBuddyPlaceholder?0:workBuddyMultilineDraft?raw.length:previousRange.location;
        const expected=beforeText.slice(0,start)+chunk+beforeText.slice(start+previousRange.length);
        const expectedCaret=start+chunk.length;
        const workBuddyEndCaret=workBuddy&&expectedCaret===expected.length?workBuddyAXLength(expected):null;
        // Chromium can project an empty OpenCode composer as a newline or
        // zero-width character. Keep the regular splice for a literal marker.
        const openCodeEmptyMarker=openCodeSoftBreak&&(!paste||desktopOpenCode)&&previousRange.length===0&&
          (previous==='\n'&&previousRange.location===0||previous==='\u200b'&&previousRange.location<=1);
        // Both supported names of the pinned macOS Codex ProseMirror editor
        // can project an empty draft as one LF with a collapsed caret at zero.
        const codexEmptyMarker=codexEmptyLine&&
          previous==='\n'&&previousRange.location===0&&previousRange.length===0;
        const readback=(field,range)=>{
          const trailingEmptyLine=openCodeSoftBreak&&lineBreak&&expectedCaret===expected.length&&field.value===expected+'\n';
          const collapsedLinesMatch=antigravity&&field._agExact===false&&range.length===0&&
            Array.isArray(field._agLines)&&(previousExact?sameList(field._agLines,nonEmptyLines(expected)):
              antigravityLineInserted(previousLines,chunk,field._agLines));
          const matchingText=field.value===expected||trailingEmptyLine||collapsedLinesMatch;
          const markerReplaced=(openCodeEmptyMarker||codexEmptyMarker||antigravityEmptyMarker)&&field.value===chunk;
          // AX can merge adjacent empty paragraphs on a soft break.
          const changed=openCodeSoftBreak&&lineBreak?range.location===expectedCaret:field.value!==beforeText;
          const complete=range.length===0&&(exactReadback?
            matchingText&&(range.location===expectedCaret||range.location===workBuddyEndCaret)||
              markerReplaced&&range.location===chunk.length:changed);
          return {complete,matchingText:matchingText||markerReplaced,trailingEmptyLine,
            changedSplice:field.value!==raw&&(matchingText||markerReplaced)};
        };
        const send=()=>{
          if(staged&&(!staged.isCurrent()||(desktopOpenCode||codexMenuPaste)&&(clipboard.paste()!==body||!staged.isCurrent())))
            stop('CLIPBOARD_CHANGED');
          pendingReadback=reconcileDirect&&!paste?readback:null;
          pendingLiteral=pendingReadback?body:undefined;
          attempted=true;phase=paste?'paste':'type';emit(phase+'-start');
          if(paste){
            pasteDispatched=true;
            // The native menu delivers one paste without altering Command
            // key state. Reuse the exact foreground window as the menu scope.
            if(pasteMenuPath)return UI.tapMenuItem(pasteMenuPath,{within:target,timeout:2500});
            if(desktopOpenCode){
              // Chromium handles Shift+Insert without macOS flashing the Edit menu.
              try{return keyboard.combination('Shift','Insert');}
              finally{keyboard.up('Shift');}
            }
            return keyboard.combination(pasteModifier,'V');
          }
          typeDispatched=true;
          if(openCodeSoftBreak&&lineBreak){
            try{return keyboard.combination('Shift','Enter');}
            finally{
              if(desktopOpenCode){
                // A matching draft cannot prove that the modifier was released.
                try{keyboard.up('Shift');}catch(error){pendingReadback=null;throw error;}
              }
            }
          }
          return keyboard.type(chunk);
        };
        // Keyboard paste follows the foreground. Recheck after the last async AX read.
        if(paste&&desktopOpenCode)await guard();
        let receipt;
        try{receipt=await dispatch(send);}
        catch(error){
          if(pasteMenuPath&&pasteDispatched){
            emit('paste-menu-error',{code:error?.code,actionState:error?.actionState,
              failedLevel:error?.failedLevel,expansionOccurred:error?.expansionOccurred});
            if(error?.actionState==='not_started'){
              pasteDispatched=false;
              attempted=false;
            }
          }
          throw error;
        }
        if(pasteMenuPath&&receipt?.actionState!=='acknowledged')stop('PASTE_ACTION_UNVERIFIED');
        if(pasteMenuPath)menuPasteAcknowledged=true;
        if(codexEmptyLine&&body.length<5000&&expected!==raw&&(menuPasteAcknowledged||typeDispatched)){
          // Only observe the retained ref in its original window. Its owner may
          // now be in the background. Never find a lookalike or move focus.
          observeSplice=async()=>{
            const original=async()=>!disposed&&same(target,await window.current(target),identityKeys);
            if(!await original())return false;
            const late=await read();
            if(late.name!==field.name||!readback(late,state(late)).changedSplice)return false;
            const again=await read();
            if(again.name!==field.name||again.value!==late.value||!await original())return false;
            const caret=state(again);
            return {caretMatches:readback(again,caret).complete,value:again.value,name:again.name};
          };
          if(menuPasteAcknowledged)checkLatePaste=observeSplice;
        }
        emit(phase+'-dispatched',pasteMenuPath?{path:pasteMenuPath,actionState:receipt.actionState,
          requestId:receipt.requestId,completedLevels:receipt.completedLevels}:undefined);
        phase='readback';
        for(let i=0;i<readbackAttempts;i++){
          actual=await read(false,false,antigravity&&!previousExact?null:expected);
          if(actual.focused!==true)stop('FOCUS_UNVERIFIED');
          let r;
          try{r=state(actual);}
          catch(err){
            if(err?.code==='SELECTION_UNREADABLE'&&i<readbackAttempts-1){
              await delay(openCodeSoftBreak?50:25);
              continue;
            }
            throw err;
          }
          const {complete,matchingText,trailingEmptyLine}=readback(actual,r);
          if(complete){
            previousRange=r;
            previousExact=actual._agExact!==false;
            previousLines=actual._agLines||nonEmptyLines(actual.value);
            openCodeTrailingMarker=exactReadback&&trailingEmptyLine;
            break;
          }
          if(canShowPastedText&&!shownPastedText&&i%4===0&&actual.value===previous&&
              same(r,previousRange,['location','length'])){
            shownPastedText=await showPastedText(previous,previousRange);
            if(shownPastedText)i=-1;
          }
          if(i===readbackAttempts-1){
            if(codexEmptyLine)emit('readback-incomplete',{matchingText,unchanged:actual.value===raw,
              caretMatches:r.length===0&&r.location===expectedCaret});
            stop(exactReadback&&matchingText?'CARET_UNVERIFIED':'READBACK_MISMATCH');
          }
          await delay(openCodeSoftBreak?50:25);
        }
        previous=actual.value;
      }
      emit('value-observed');
      if(shownPastedText&&(await codexPastedTextControls(Accessibility,target,searchDepth)).length!==0)
        stop('ATTACHMENT_STILL_PRESENT');
      await guard();
      // The foreground read can outlast the matching AX sample. Recheck the
      // observed value and selection before issuing a receipt.
      if(recheckDraft)await confirmCaret(previous,previousRange,previousExact?null:previousLines);
      pendingReadback=null;pendingLiteral=undefined;
      // Legacy web projections may report a change without exposing exact text.
      const verified=exactReadback;emit(verified?'verified':'text-observed');
      outcome={status:'inserted',code:verified?'VERIFIED_TEXT':'TEXT_OBSERVED',actionState:'acknowledged',verified};
    }catch(error){
      const code=error?.code||'INSERT_FAILED';
      if(observeSplice&&phase==='readback'&&['CARET_UNVERIFIED','TIMEOUT','READBACK_MISMATCH','CARET_CHANGED','FOCUS_UNVERIFIED','FOCUS_CHANGED'].includes(code)){
        // A changed, exact draft proves consumption even if the original
        // caret is no longer observable. This is not VERIFIED_TEXT.
        let observed;
        try{observed=await observeSplice();}catch(_){/* keep the original receipt */}
        if(observed){
          observedSplice={body,value:observed.value,name:observed.name};
          pendingReadback=null;pendingLiteral=undefined;
          emit('text-observed',{caretMatches:observed.caretMatches});
          outcome={status:'inserted',code:'TEXT_OBSERVED',actionState:'acknowledged',verified:false};
        }
      }
      if(blocked)outcome={...unconfirmed(code),phase};
      else if(!outcome){
        // An AX observation (including a timed-out read) cannot have
        // delivered input. Only the guarded send enters that boundary.
        blocked=attempted||!codex&&error?.actionState==='unknown';
        outcome={...(blocked?unconfirmed(code):result('rejected',code)),phase};
        if(!blocked&&phase==='preflight'&&openCodeSoftBreak&&pinEditor&&code==='SCENE_CHANGED')
          outcome.refreshEditor=true;
        if((!blocked||codex&&typeDispatched)&&(codex||openCodeSoftBreak)&&pinEditor&&ref&&code==='STALE_TARGET'&&
            error.operation==='Accessibility.read'&&error.actionState==='not_started'){
          outcome.nativePhase=error.phase;
          // Reject a process identity change. A stale native element or its
          // coordinate calibration can be discovered on a fresh presentation.
          if(!blocked&&['preflight','paste-prepare'].includes(phase)&&(['read','geometry','reference'].includes(error.phase)||
              error.phase==='identity'&&error.message==='native accessibility element is stale'))outcome.refreshEditor=true;
        }
      }
    }finally{
      // Once a paste might still be consumed, restoring would change what
      // the target can read. Leave the live clipboard and any newer copy alone.
      if(staged&&!(pasteDispatched&&outcome?.actionState==='unknown')){
        // Before releasing an unconsumed stage, its exact version can be
        // promoted to an ordinary copy. Never copy over a restored snapshot.
        if(codex&&copyStaged&&!attempted&&!blocked&&outcome?.status==='rejected'){
          try{await copyStaged(outcome,()=>staged.isCurrent());}catch(_){/* restore below */}
        }
        try{
          const restored=staged.restore();
          if(!restored&&outcome?.status==='inserted'&&!outcome.verified&&!observedSplice){
            blocked=true;outcome={...result('blocked','CLIPBOARD_CHANGED','unknown'),phase:'readback'};
          }
        }catch(_){
          if(outcome?.verified||observedSplice)outcome.clipboardRestore='failed';
          else {
            blocked=blocked||attempted;
            outcome={...result(blocked?'blocked':'rejected','RESTORE_FAILED',blocked?'unknown':'not_started'),phase:'paste-restore'};
          }
        }
      }
      if(!blocked||disposed||!menuPasteAcknowledged||phase!=='readback'||
          ['TARGET_CHANGED','SCENE_CHANGED','FIELD_CHANGED','STALE_TARGET'].includes(outcome?.code))checkLatePaste=null;
      if(ref&&!editorRef){
        // A Codex window guard can miss a single foreground sample. Retain
        // the same editor for the next gesture, which must pass fresh guards.
        const retryableState=recheckDraft&&outcome?.status==='rejected'&&
          !['STALE_TARGET','SCENE_CHANGED'].includes(outcome.code)&&
          (outcome.code!=='TARGET_CHANGED'||codex&&reconcileDirect&&preparedTarget);
        if(pinEditor&&!disposed&&(blocked&&(pendingReadback||checkLatePaste)||!blocked&&
            (outcome?.status==='inserted'||outcome?.code==='NO_INPUT_FOCUS'||retryableState)))
          prepared={ref,target:preparedTarget};
        else try{await Accessibility.release(ref);}catch(_){
          if(outcome?.code!=='NO_INPUT_FOCUS'){
            blocked=blocked||attempted;
            outcome={...result(blocked?'blocked':'rejected','RELEASE_FAILED',blocked?'unknown':'not_started'),phase:'release'};
          }
        }
      }
      busy=false;
    }
    // Only a window-scoped menu action identifies an independent recipient.
    // Acknowledgement is not proof of consumption. Keep the stage protected.
    if(staged&&pasteDispatched&&outcome?.actionState==='unknown'&&pinEditor&&(openCodeSoftBreak||codexEmptyLine)){
      outcome.pendingStageCurrent=()=>staged.isCurrent();
      if(codexEmptyLine)outcome.releaseStage=()=>staged.restore();
    }
    if(outcome?.actionState==='unknown'&&menuPasteAcknowledged)outcome.menuPasteAcknowledged=true;
    if(outcome?.actionState==='unknown'&&typeDispatched){
      // Literal typing cannot consume the system clipboard, even if we
      // cannot reconcile the draft or release its accessibility reference.
      blockedAfterTyping=true;
      outcome.clipboardIndependent=true;
    }
    return outcome;
  }};
}

/** The default strict policy only preflights. The ordinary input policy uses
 * the current caret or selection, with opt-in focus for the desktop toolbar.
 * Neither policy invents provider composition state or an atomic transaction.
 * Any uncertain input latches this instance until the caller reconciles it.
 */
function createInserter({ getTarget, editorSelector, nativeRole, searchDepth=24, layout, expectedWindow, pinEditor, enableRendererAccessibility, window, Accessibility, scope,
  inputMode='strict', editorRef, editorModel='plain', inputMethod, pasteModifier, openCodeSoftBreak, codexEmptyLine, clipboard, verifyContext, focusEditor, recheckDraft, mouse, keyboard, UI, command, delay, onPhase }) {
  // Codex policy permits ordinary input only, never strict/atomic append.
  // Measurements: .runtime/tests/codex-desktop-session-20261029/measure-composer-01.
  if(editorModel==='codex'&&inputMode!=='paste')return {async prepare(){},async dispose(){},async insert(){
    return {status:'rejected',code:'CODEX_EDITOR_UNQUALIFIED',actionState:'not_started'};
  }};
  // Reuse the exact editor owned by the displayed WorkBuddy or Antigravity
  // button. The ordinary paste path uses the current caret and never changes focus.
  if((editorModel==='workbuddy'||editorModel==='antigravity')&&!(inputMode==='paste'&&inputMethod==='paste'&&pasteModifier==='Meta'&&
      editorRef&&expectedWindow&&scope&&pinEditor&&recheckDraft&&!focusEditor&&typeof verifyContext==='function'))
    return {async prepare(){},setOnPhase(){},async dispose(){},async insert(){
    return {status:'rejected',code:editorModel==='workbuddy'?'WORKBUDDY_DIRECT_UNAVAILABLE':'ANTIGRAVITY_DIRECT_UNAVAILABLE',actionState:'not_started'};
  }};
  if(inputMode==='paste')return createPasteInserter({getTarget,editorSelector,nativeRole,searchDepth,layout,expectedWindow,pinEditor,enableRendererAccessibility,
    window,Accessibility,scope,editorRef,editorModel,inputMethod,pasteModifier,openCodeSoftBreak,codexEmptyLine,clipboard,verifyContext,focusEditor,recheckDraft,mouse,keyboard,UI,command,delay,onPhase});
  const selector = {...editorSelector};
  const measured = layout && {window: {...layout.window}, editor: {...layout.editor}};
  const validSelector = selector.role === 'textField' &&
    Object.keys(selector).every(k => ['role', 'name', 'identifier'].includes(k)) &&
    (['name', 'identifier'].some(k => typeof selector[k] === 'string' && selector[k].length > 0)||
      Object.keys(selector).length===1&&typeof nativeRole==='string'&&nativeRole.length>0) &&
    Object.keys(selector).every(k => typeof selector[k] === 'string' && selector[k].length > 0);
  let busy = false, blocked = false;
  return {async insert(body) {
    const result = (status, code, actionState = 'not_started') => ({status, code, actionState});
    if (blocked) return result('blocked', 'INPUT_BLOCKED', 'unknown');
    if (busy) return result('rejected', 'BUSY');
    if (!['strict','paste'].includes(inputMode)) return result('rejected', 'INVALID_INPUT_MODE');
    if (!['plain','claude-code','opencode'].includes(editorModel)) return result('rejected', 'INVALID_EDITOR_MODEL');
    if (typeof body !== 'string' || !body.trim() || body.length > 8192 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(body))
      return result('rejected', 'UNSAFE_BODY');
    if (!validSelector||!Number.isInteger(searchDepth)||searchDepth<1||searchDepth>64)
      return result('rejected', 'EDITOR_EVIDENCE_REQUIRED');
    if (!measured || !rect({...measured.editor, coordinateSpace: 'screen'}) ||
        !Number.isFinite(measured.window.width) || measured.window.width <= 0 ||
        !Number.isFinite(measured.window.height) || measured.window.height <= 0)
      return result('rejected', 'CALIBRATION_REQUIRED');
    busy = true;
    let ref, outcome, attempted=false,phase='preflight';
    try {
      const target = {...await getTarget()}; validateTarget(target);
      if (!same(target, measured.window, calibrationKeys)) stop('LAYOUT_CHANGED');
      const guard = () => guardTarget(getTarget, window, target, scope);
      function checkField(p, afterPaste=false) {
        if (!p || !matchesSelector(p, selector)||nativeRole&&p.nativeRole!==nativeRole) stop('FIELD_CHANGED');
        // Some AXTextAreas omit AXEnabled. Native preparation independently
        // checks editability and refuses an explicit disabled/read-only field.
        if (p.enabled !== true && p.enabled !== null) stop('FIELD_UNAVAILABLE');
        if (typeof p.value !== 'string') stop('VALUE_UNREADABLE');
        if (!withinWindow(target, p.bounds)) stop('UNSAFE_BOUNDS');
        if (!afterPaste&&!same(relativeBounds(target, p.bounds), measured.editor, ['x', 'y', 'width', 'height']))
          stop('LAYOUT_CHANGED');
      }
      await guard();
      const matches = (await snapshotNodes(Accessibility, target, searchDepth)).filter(n => matchesSelector(n, selector));
      if (matches.length !== 1) stop(matches.length ? 'AMBIGUOUS_FIELD' : 'MISSING_FIELD');
      const observed = matches[0]; checkField(observed);
      ref = await Accessibility.find(selector, {within: target, timeout: 3000, maxDepth: searchDepth, maxNodes: 2000});
      if (!ref) stop('MISSING_FIELD');
      const read = async (afterPaste=false) => {
        const p = (await Accessibility.read(ref, {properties: [...properties, 'textInputState'], timeout: 3000})).properties;
        checkField(p,afterPaste); return p;
      };
      let field = await read();
      if (field.value !== observed.value) stop('DRAFT_CHANGED');
      await guard();
      inputState(field);
      // Future support must perform the draft/selection/IME preconditions and
      // suffix-only mutation in the target editor's own transaction. A final
      // AX read followed by a global key event cannot provide that contract.
      stop('DIRECTED_APPEND_UNAVAILABLE');
    } catch (error) {
      blocked = attempted||error?.actionState === 'unknown';
      outcome = result(blocked ? 'blocked' : 'rejected', error?.code || 'INSERT_FAILED',
        blocked ? 'unknown' : 'not_started');
      if(inputMode==='paste')outcome.phase=phase;
    } finally {
      if (ref) try {await Accessibility.release(ref);} catch (_) {
        blocked = true; outcome = result('blocked', 'RELEASE_FAILED', 'unknown');
        if(inputMode==='paste')outcome.phase='release';
      }
      busy = false;
    }
    return outcome;
  }};
}

// Explicit construction only; passes documented Runtime globals as dependencies.
function createRuntimeInserter({ getTarget, editorSelector, nativeRole, searchDepth, layout, expectedWindow, pinEditor, scope, inputMode, editorRef, editorModel, inputMethod, verifyContext, focusEditor, recheckDraft, onPhase, runtime = globalThis }) {
  const os=(editorModel==='opencode'||editorModel==='codex'||inputMethod&&inputMethod!=='type')&&runtime.System?.getPlatformInfo?.().os;
  const pasteModifier=os==='darwin'?'Meta':os==='windows'||os==='linux'?'Control':null;
  const openCodeSoftBreak=editorModel==='opencode'&&os==='darwin';
  const codexEmptyLine=editorModel==='codex'&&os==='darwin'&&pinEditor===true&&recheckDraft===true;
  return createInserter({ getTarget, editorSelector, nativeRole, searchDepth, layout, expectedWindow, pinEditor, window: runtime.window, scope,
    enableRendererAccessibility:pinEditor===true&&(openCodeSoftBreak||codexEmptyLine&&os==='darwin'),
    inputMode, editorRef, editorModel, inputMethod, pasteModifier, openCodeSoftBreak, codexEmptyLine,
    verifyContext, focusEditor, recheckDraft, onPhase, Accessibility: runtime.Accessibility, mouse:runtime.mouse,
    clipboard:runtime.clipboard,keyboard:runtime.keyboard,UI:runtime.UI,command:runtime.Command,delay:runtime.System?.delay?.bind(runtime.System) });
}

// Loaded lazily by the public .js entry with indirect eval(File.read(path)).
globalThis.OpenDeskPromptInsertion = { createInserter, createRuntimeInserter, calibrateRuntimeEditor, discoverRuntimeEditor };
})();
