// Shared by the external package and repository CLI. Loading it does not start the tool.
(function installPromptShortcuts(global) {
'use strict';
let nextSessionId=0;
const copyableInputRejections=new Set([
  'MISSING_FIELD','FIELD_UNAVAILABLE','EDITOR_EVIDENCE_REQUIRED','CODEX_EDITOR_UNQUALIFIED',
  'CALIBRATION_REQUIRED','DIRECTED_APPEND_UNAVAILABLE','INPUT_UNAVAILABLE',
  'OPENCODE_LINE_ENDING_REQUIRES_PASTE','OPENCODE_TAB_REQUIRES_PASTE',
]);
const desktopCopyableRejections=new Set([
  ...copyableInputRejections,
  'EDITOR_BINDING_UNAVAILABLE','AMBIGUOUS_TARGET','NO_INPUT_FOCUS','FOCUS_UNVERIFIED','FOCUS_CHANGED',
  'IME_ACTIVE','IME_UNVERIFIABLE','SELECTION_UNREADABLE','VALUE_UNREADABLE','BACKEND_FAILED',
  'WORKBUDDY_DIRECT_UNAVAILABLE','SEARCH_INCOMPLETE','CARET_CHANGED','LAYOUT_CHANGED',
]);
// A positive observation of a change cancels this gesture. A failed
// observation can still be followed by a read-only, exact window check.
function codexCopyCandidate(result){
  if(['TARGET_CHANGED','SCENE_CHANGED','DRAFT_CHANGED','FIELD_CHANGED','NOT_FOREGROUND',
      'NO_CURRENT_TARGET','PERMISSION_DENIED','STALE_PROJECTION','CLIPBOARD_CHANGED',
      'TEMPORARY_BUSY','BUSY','UNSAFE_BODY'].includes(result.code))return false;
  return result.code!=='STALE_TARGET'||result.refreshEditor===true||
    result.clipboardIndependent===true&&['read','geometry','reference'].includes(result.nativePhase);
}
async function createSession({scriptDir,external=false,hostManaged=false,appMode=null,browserBridge=null,readPinnedSource=null,translate=(_key,fallback)=>fallback}={}){
if(external){
  let caps=ui.getCapabilities();
  if(caps.platform==='windows'&&caps.enabled&&caps.available&&!caps.window?.trustedWindow&&typeof ui.probeCapabilities==='function')
    caps=await ui.probeCapabilities();
  if(!caps.enabled||!caps.available||!caps.window?.trustedWindow||typeof ui.createTrustedWindow!=='function')
    throw Object.assign(new Error('请使用支持可信 UI 窗口的 OpenDesk Runtime 启动提示词快捷栏。'),
      {code:'UNSUPPORTED_PROMPT_SHORTCUTS_RUNTIME'});
}
const managerPrefix=hostManaged?'promptShortcuts'+(++nextSessionId)+'Manager':'codexManager';
const own=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const dup=x=>JSON.parse(JSON.stringify(x));
const failure=(code,message)=>Object.assign(new Error(message),{code});
const clean=s=>String(s||'').trim();
// Match the formal Browser duplicate key while preserving the stored body bytes.
const bodyKey=s=>s.normalize('NFC').replace(/\r\n?/g,'\n').trim();
const html=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function label(s,strict=false){
  const text=strict===true?String(s):clean(s);
  let parts,visible;
  if(typeof Intl!=='undefined'&&typeof Intl.Segmenter==='function'){
    parts=Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text),p=>p.segment);
    visible=p=>/[\p{L}\p{N}\p{M}\p{P}\p{S}]/u.test(p);
  }else{
    // Bundled Lodash is NOT a full UAX #29 segmenter (and native astral regexes
    // can lose emoji). Only use its verified BMP base + combining-mark subset.
    const base='[!-~\\u00c0-\\u024f\\u3041-\\u3096\\u30a1-\\u30fa\\u3400-\\u9fff]';
    const supported=new RegExp('^(?:'+base+'[\\u0300-\\u036f]*|\\s)*$');
    visible=p=>new RegExp('^'+base+'[\\u0300-\\u036f]*$').test(p);
    if(typeof _!=='undefined'&&typeof _.toArray==='function'&&supported.test(text)){
      parts=_.toArray(text);
      if(parts.join('')!==text||parts.some(p=>!visible(p)&&!/^\s+$/.test(p)))parts=null;
    }
    if(!parts){
      if(strict===true||(strict==='body'&&!new RegExp(base).test(text)))
        throw failure('UNSUPPORTED_GRAPHEME','当前 Runtime 无法可靠核验此 Unicode 字素');
      return '提示';
    }
  }
  if(strict===true){
    if(parts.length<1||parts.length>2||!parts.every(visible))
      throw failure('INVALID_LABEL','短标签必须为 1–2 个可见字素');
    return text;
  }
  const result=parts.filter(visible).slice(0,2).join('');
  if(!result&&strict)throw failure('INVALID_BACKUP','提示词正文无可见字符');
  return result||'提示';
}
function shortLabelFeedback(value,focus=false){
  const trimmed=clean(value);
  let error='';
  try{if(trimmed)label(trimmed,true);}catch(e){
    if(e.code!=='INVALID_LABEL'&&e.code!=='UNSUPPORTED_GRAPHEME')throw e;
    error=e.code==='INVALID_LABEL'?'请将快捷栏标签改为 1–2 个可见字素，或清空后自动生成。':
      '无法核验此快捷栏标签，请换用常见字符，或清空后自动生成。';
  }
  return {value,error,focus};
}
const managerFirstLine=body=>body.trim().split(/[\r\n\u2028\u2029]/,1)[0].trim();
function managerName(row){
  const name=clean(row.name);
  if(name)return name;
  const characters=[...managerFirstLine(row.body)];
  return characters.length>120?characters.slice(0,120).join('')+'…':characters.join('');
}
const toolbarLabel=row=>label(row.label||row.body);
const managerPreview=row=>({text:clean(row.label||row.body)?'按钮预览：'+toolbarLabel(row):''});
const empty=()=>({schemaVersion:1,revision:0,prompts:[],settings:{appBundleId:'',offsetX:0,offsetY:0}});
const desktopStarterLibrary=()=>({...empty(),prompts:[
  ['summary','总结','请用三条要点总结以上内容。'],
  ['polish','润色','请润色这段文字，保留原意，让表达更清楚。'],
  ['next_steps','下一步','请列出接下来最值得做的三件事，并按优先级排序。'],
].map(([key,name,body],order)=>({id:'ps_example_'+key,name,label:label(name),body,enabled:true,order}))});
const uid=()=> 'ps_'+Date.now().toString(36)+Math.random().toString(36).slice(2,12);
function verified(x){
  if(!own(x)||x.schemaVersion!==1||!Number.isSafeInteger(x.revision)||x.revision<0||
     !Array.isArray(x.prompts)||x.prompts.length>80||!own(x.settings))
    throw failure('INVALID_LIBRARY','提示词库结构无效');
  const s=x.settings,seen=new Set();
  if(typeof s.appBundleId!=='string'||s.appBundleId.length>200||
     (s.appBundleId&&!/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/.test(s.appBundleId))||
     !Number.isInteger(s.offsetX)||!Number.isInteger(s.offsetY)||
     Math.abs(s.offsetX)>10000||Math.abs(s.offsetY)>10000)
    throw failure('INVALID_SETTINGS','窗口设置无效');
  const prompts=x.prompts.map((p,i)=>{
    if(!own(p)||typeof p.id!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(p.id)||
       seen.has(p.id)||typeof p.body!=='string'||!p.body.trim()||
       p.body.length>8192||p.body.includes('\0')||
       typeof p.name!=='string'||p.name.length>60||
       typeof p.label!=='string'||p.label.length>16||typeof p.enabled!=='boolean')
      throw failure('INVALID_ITEM','提示词第'+(i+1)+'条无效');
    seen.add(p.id);
    return {id:p.id,body:p.body,name:p.name,label:p.label,enabled:p.enabled,order:i};
  });
  let positions;
  const standalonePosition=s.standalonePosition;
  if(standalonePosition!==undefined&&(!own(standalonePosition)||
      !Number.isFinite(standalonePosition.x)||!Number.isFinite(standalonePosition.y)))
    throw failure('INVALID_SETTINGS','独立栏位置无效');
  if(s.positions!==undefined){
    if(!own(s.positions)||Object.keys(s.positions).length>64)
      throw failure('INVALID_SETTINGS','应用位置设置无效');
    positions={};
    for(const [key,value] of Object.entries(s.positions)){
      let identity;try{identity=JSON.parse(key);}catch(_){throw failure('INVALID_SETTINGS','应用位置身份无效');}
      if(!Array.isArray(identity)||identity.length!==3||identity.some(v=>typeof v!=='string'||!v||v.length>4096)||
          !['path','bundleId'].includes(identity[1])||!own(value)||
          Object.keys(value).length!==2||!Number.isInteger(value.offsetX)||!Number.isInteger(value.offsetY)||
          Math.abs(value.offsetX)>10000||Math.abs(value.offsetY)>10000)
        throw failure('INVALID_SETTINGS','应用位置设置无效');
      positions[key]={offsetX:value.offsetX,offsetY:value.offsetY};
    }
  }
  return {schemaVersion:1,revision:x.revision,prompts,
    settings:{appBundleId:s.appBundleId,offsetX:s.offsetX,offsetY:s.offsetY,...(positions?{positions}:{}),
      ...(standalonePosition?{standalonePosition:{x:standalonePosition.x,y:standalonePosition.y}}:{})}};
}
function importBackup(value){
  if(!own(value)||value.format!=='opendesk.prompt-shortcuts'||
     ![1,2].includes(value.version)||!Array.isArray(value.items)||
     !value.items.length||value.items.length>80)
    throw failure('INVALID_BACKUP','仅支持浏览器提示词正式 v1/v2 备份');
  if(new TextEncoder().encode(JSON.stringify(value)).length>262144)
    throw failure('INVALID_BACKUP','备份超过 256 KiB');
  if((value.version===1&&Object.prototype.hasOwnProperty.call(value,'imageSize'))||
     (value.version===2&&value.imageSize!==undefined&&
      !['compact','standard','large'].includes(value.imageSize)))
    throw failure('INVALID_BACKUP','备份图片尺寸无效');
  const fields=['id','body','label','name','labelAuto','nameAuto','shape','enabled','order'];
  if(value.version===2)fields.push('appearance','imageUrl');
  const orderSet=new Set(),images=[];
  const prompts=value.items.map((p,i)=>{
    if(!own(p)||Object.keys(p).some(key=>!fields.includes(key))||
       typeof p.body!=='string'||!p.body.trim()||p.body.length>8192||p.body.includes('\0')||
       (p.label!==undefined&&typeof p.label!=='string')||
       (p.name!==undefined&&(typeof p.name!=='string'||p.name.length>60))||
       ['enabled','labelAuto','nameAuto'].some(key=>p[key]!==undefined&&typeof p[key]!=='boolean')||
       (p.shape!==undefined&&!['square','round'].includes(p.shape))||
       (p.appearance!==undefined&&!['text','image'].includes(p.appearance))||
       (p.imageUrl!==undefined&&typeof p.imageUrl!=='string'))
      throw failure('INVALID_BACKUP','备份第'+(i+1)+'条无效');
    if(clean(p.label))label(clean(p.label),true); // Validate even an ignored auto value.
    label(p.body,'body');
    const order=p.order===undefined?i:p.order;
    if(!Number.isSafeInteger(order)||order<0||orderSet.has(order))
      throw failure('INVALID_BACKUP','备份排序无效/重复');
    orderSet.add(order);
    if(p.imageUrl!==undefined&&p.imageUrl!==''){
      if(p.imageUrl.length>512||/[\u0000-\u001f\u007f]/.test(p.imageUrl))
        throw failure('INVALID_BACKUP','图片 URL 无效');
      let url;try{url=new URL(p.imageUrl.trim());}catch(e){
        throw failure('INVALID_BACKUP','图片 URL 无效');
      }
      if(url.protocol!=='https:'||!url.hostname||url.origin==='null'||
         url.username||url.password||/\.svg$/i.test(url.pathname))
        throw failure('INVALID_BACKUP','图片仅支持无账号密码的 HTTPS 非 SVG URL');
    }
    if(p.appearance==='image'){
      if(!clean(p.imageUrl))throw failure('INVALID_BACKUP','图片按钮缺少 HTTPS 图片 URL');
      images.push(i+1); // Caller must disclose every image-to-text downgrade.
    }
    const short=p.labelAuto===true?'':clean(p.label);
    if(short.length>16)throw failure('INVALID_BACKUP','标签超过本地存储上限，未裁切');
    return {id:uid(),body:p.body,label:short,
      name:p.nameAuto===true?'':clean(p.name),enabled:p.enabled!==false,order};
  });
  return {prompts:prompts.sort((a,b)=>a.order-b.order),images};
}
function exportBackup(doc){
  const saved=verified(doc);
  if(!saved.prompts.length)throw failure('INVALID_BACKUP','空备份不能用于浏览器导入');
  const items=saved.prompts.map((p,order)=>{
    const fallback=label(p.body,'body');
    const short=p.label?label(p.label,true):fallback;
    if(p.name&&!p.name.trim())throw failure('INVALID_BACKUP','显示名称不能仅含空白');
    return {id:p.id,body:p.body,label:short,name:p.name||fallback,
      labelAuto:!p.label,nameAuto:!p.name,shape:'square',enabled:p.enabled,order,
      appearance:'text',imageUrl:''};
  });
  const json=JSON.stringify({format:'opendesk.prompt-shortcuts',version:2,
    imageSize:'large',items},null,2)+'\n';
  if(new TextEncoder().encode(json).length>262144)
    throw failure('INVALID_BACKUP','导出超过 256 KiB，未生成不完整备份');
  return json;
}
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
function frame(win,h,offset,displays,profile=originalTarget?.profile||targets().getProfile('codex'),composer=null,clip=true,avoid=null){
  let relative=profile?.contentArea(win);
  if(!relative||!['x','y','width','height'].every(k=>Number.isFinite(relative[k]))||
      relative.x<0||relative.y<0||relative.width<=0||relative.height<=0||
      relative.x+relative.width>win.width||relative.y+relative.height>win.height)
    throw failure('TARGET_AREA_UNAVAILABLE','目标内容区域无法核验，已隐藏快捷栏');
  if(composer){
    if(composer.source!=='accessibility'||composer.composerMeasured!==true||
        !['x','y','width','height'].every(k=>Number.isFinite(composer[k]))||
        composer.x<0||composer.y<0||composer.width<=0||composer.height<=0||
        composer.x+composer.width>win.width||composer.y+composer.height>win.height)
      throw failure('COMPOSER_UNAVAILABLE','输入区边界无法核验，已隐藏快捷栏');
    // A measured composer may reduce the configured placement area. The
    // default sidebar and margins remain layout rules, not AX measurements.
    const bottom=relative.y+relative.height;
    relative={...relative,height:Math.min(bottom,composer.y-12)-relative.y};
  }
  const area={...relative,x:win.x+relative.x,y:win.y+relative.y};
  if(area.width<60||area.height<h)throw failure('TARGET_TOO_SMALL','窗口太小，无法安全避让输入区');
  const x=area.x+offset.offsetX;
  const anchorY=Number.isFinite(relative.anchorY)?win.y+relative.anchorY:area.y+area.height/2;
  const y=anchorY-h/2+offset.offsetY;
  const regions=avoid?[
    {left:area.x,top:area.y,right:win.x+avoid.left,bottom:area.y+area.height},
    {left:win.x+avoid.right,top:area.y,right:area.x+area.width,bottom:area.y+area.height},
    {left:area.x,top:area.y,right:area.x+area.width,bottom:win.y+avoid.top},
    {left:area.x,top:win.y+avoid.bottom,right:area.x+area.width,bottom:area.y+area.height},
  ]:[{left:area.x,top:area.y,right:area.x+area.width,bottom:area.y+area.height}];
  let best=null,score=-1,hasDisplay=false;
  for(const d of displays){
    const b=d.bounds||d;
    if(!b||![b.x,b.y,b.width,b.height].every(Number.isFinite)||b.width<=0||b.height<=0)continue;
    hasDisplay=true;
    // Select from the actual usable content, not the sidebar or other parts
    // of the target window. Each candidate must hold the whole toolbar.
    for(const region of regions){
      const left=Math.max(area.x,region.left,b.x+8),top=Math.max(area.y,region.top,b.y+8);
      const right=Math.min(area.x+area.width,region.right,b.x+b.width-8);
      const bottom=Math.min(area.y+area.height,region.bottom,b.y+b.height-8);
      if(right-left<60||bottom-top<h)continue;
      const candidate={x:Math.round(clamp(x,left,right-60)),y:Math.round(clamp(y,top,bottom-h))};
      const rank=avoid?-Math.hypot(candidate.x-x,candidate.y-y):(right-left)*(bottom-top);
      if(!best||rank>score){score=rank;best=candidate;}
    }
  }
  if(!hasDisplay)throw failure('DISPLAY_UNAVAILABLE','显示器边界不可用，已隐藏快捷栏');
  if(!best)throw failure('TARGET_TOO_SMALL','可见内容区域不足，已隐藏快捷栏');
  if(!clip)return {x,y}; // Offset persistence uses the same pre-clamp anchor.
  return best;
}
const managerCSS=':root{color-scheme:dark}*{box-sizing:border-box}'+
  'html,body{margin:0;height:100%;overflow:auto;background:#202226;color:#eceef2;font:400 13px -apple-system,sans-serif}'+
  'main{padding:14px 16px;display:grid;gap:10px}header,.footer{display:flex;justify-content:space-between;align-items:center;gap:12px}'+
  '#heading{font-size:18px;margin:0}.muted{color:#a4a8b2;font-size:12px;line-height:1.5}'+
  '.workspace{display:grid;grid-template-columns:180px minmax(0,1fr);gap:14px}'+
  '.sidebar{display:flex;flex-direction:column;padding:8px;border:1px solid #34373e;border-radius:9px;background:#25272c;min-width:0}'+
  '.card{padding:10px 0 0;border-top:1px solid #383b42;min-width:0}'+
  '#listRows{display:grid;align-content:start;gap:4px;margin-bottom:12px;flex:1}'+
  '#listRows button{min-height:30px;text-align:left;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-color:transparent;background:transparent}'+
  '#listRows button:hover{background:#34373e}#listRows button:disabled{display:none}'+
  '#listRows button[aria-pressed="true"]{background:#363044;border-left:3px solid #a392ff;padding-left:7px}'+
  '#listRows button:first-child:disabled{display:block;color:#a4a8b2;opacity:1;cursor:default}'+
  '.editor{display:grid;align-content:start;gap:8px;min-width:0}label{display:block;font-weight:500;margin-bottom:4px}'+
  'input,textarea{width:100%;padding:7px 9px;border-radius:6px;border:1px solid #45484f;background:#292c31;color:inherit;font:inherit}'+
  'textarea{height:132px;line-height:1.5;resize:vertical}'+
  '#metaFields,.advanced{display:grid;grid-template-columns:1fr 1fr;gap:12px}'+
  '.check{display:flex;align-items:center;gap:8px}.check label{margin:0}#enabled{width:16px;height:16px;margin:0}'+
  '.actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}button{padding:6px 9px;border:1px solid #45484f;border-radius:6px;'+
  'background:#303339;color:inherit;font:inherit;cursor:pointer}button:disabled{opacity:.35}button:hover{background:#3a3e46}'+
  'input:focus,textarea:focus,button:focus-visible{outline:2px solid #a392ff;outline-offset:1px}'+
  '#save{background:#7760d9;color:#fff;border-color:#917be8}#delete{color:#e7a0a7}.card .actions{margin-top:8px}'+
  '.advanced label{color:#b7bbc5;font-size:12px;font-weight:400}.advanced button,.footer button{font-size:12px;font-weight:400;color:#c4c8d0}.advanced button{background:#292c31}'+
  '.sidebar .actions{gap:4px}.sidebar .actions button{padding:6px 7px}.sidebar .actions+.actions{margin-top:6px}'+
  '.footer{padding-top:4px;align-items:center;flex-wrap:wrap}#status{flex:1;min-width:120px;overflow-wrap:anywhere}'+
  '#quit{background:transparent;border-color:transparent;color:#a4a8b2}'+
  '@media(max-width:680px){.workspace{grid-template-columns:160px minmax(0,1fr)}.advanced{grid-template-columns:1fr}}';
const managerHTML='<!doctype html><html><head><meta charset="utf-8"></head><body><main>'+
  '<header><strong id="heading">OpenDesk 提示词</strong></header>'+
  '<span class="muted">提示词快捷栏 · 输入到有焦点的目标框，不发送</span>'+
  '<div class="actions"><button id="calibrate">检查写入条件</button><button id="copyMode">仅复制</button>'+
  '<span id="deliveryMode" class="muted">点击检查输入条件</span></div>'+
  '<div class="workspace"><section class="sidebar"><div id="listRows">'+
  Array.from({length:6},(_,i)=>'<button id="row'+i+'">—</button>').join('')+'</div>'+
  '<div class="actions"><button id="prev">上一页</button><button id="next">下一页</button></div>'+
  '<div class="actions"><button id="new">＋ 新建</button><button id="up">上移</button><button id="down">下移</button></div></section>'+
  '<section class="editor"><section><label for="body">提示词正文（必填）</label><textarea id="body" aria-label="提示词正文" required></textarea></section>'+
  '<div id="metaFields"><section><label for="label">短标签（留空自动）</label><input id="label" aria-label="短标签" type="text"></section>'+
  '<section><label for="name">显示名称（选填）</label><input id="name" aria-label="显示名称" placeholder="留空显示正文首行" type="text"></section></div>'+
  '<section class="check"><input id="enabled" aria-label="启用提示词" type="checkbox" checked><label for="enabled">启用提示词</label>'+
  '<span id="preview" class="muted"></span></section>'+
  '<div class="actions"><button id="save">保存</button><button id="delete">删除</button><button id="discard">放弃修改</button>'+
  '<button id="copySelected">复制所选正文</button></div></section></div>'+
  '<div class="advanced"><section class="card"><label for="bundleId">目标应用标识（可留空）</label>'+
  '<input id="bundleId" aria-label="目标应用 Bundle ID" type="text" placeholder="由目标配置指定时无需填写">'+
  '<div class="actions"><button id="appSave">保存标识</button><button id="reset">重置位置</button><button id="follow">开启窗口跟随</button></div></section>'+
  '<section class="card"><label for="backup">浏览器 JSON 备份绝对路径</label>'+
  '<input id="backup" aria-label="浏览器 JSON 备份路径" type="text" placeholder="/Users/.../prompts.json">'+
  '<div class="actions"><button id="import">预览并追加导入</button><button id="export">导出 JSON</button></div></section></div>'+
  '<div class="footer"><span id="status" class="muted">准备就绪</span><button id="reconcile">核对词库版本</button>'+
  '<div class="actions"><button id="close">关闭管理</button><button id="quit">退出</button></div></div></main></body></html>';
const desktopFollow=appMode?.desktopFollow===true;
const windowsManual=appMode?.windowsManual===true;
const foregroundOnly=desktopFollow&&appMode.foregroundOnly===true;
const dockEntry=foregroundOnly&&appMode.dockEntry===true;
const linkedForeground=foregroundOnly&&!browserBridge&&(!dockEntry||appMode.initialAutomatic===true);
// Explicit Dock opens own visibility until the user restores automatic follow.
let toolbarMode=windowsManual||dockEntry&&appMode.initialAutomatic!==true?'manual':'auto';
let toolbarModeChange=Promise.resolve(),pendingToolbarModes=0,quitPending=false,quitReviewPending=false;
const startupMode=appMode?(desktopFollow?'follow':'copy'):Execution.env?.OPENDESK_CODEX_SHORTCUTS_MODE||'follow';
if(!['follow','copy'].includes(startupMode))throw failure('INVALID_MODE','模式必须为 follow 或 copy');
const inputMethod=Execution.env?.OPENDESK_SHORTCUTS_INPUT_METHOD??'auto';
if(!['auto','type','paste'].includes(inputMethod))throw failure('INVALID_INPUT_METHOD','输入方式必须为 auto、type 或 paste');
const loadedModules=new Set();
function loadModule(name,key){
  if(browserBridge?loadedModules.has(name):global[key])return;
  const filename=File.join(scriptDir,name);
  (0,eval)(browserBridge?readPinnedSource(name):File.read(filename)+'\n//# sourceURL='+filename);
  loadedModules.add(name);
}
loadModule('lock.js','OpenDeskPromptStorageLock');
loadModule('storage.js','OpenDeskPromptStorage');
// An explicit separate library never scans or migrates the user's default one.
const appDataDirectory=hostManaged?Execution.env?.OPENDESK_APP_DATA_DIR?.trim():undefined;
if(appDataDirectory&&!path.isAbsolute(appDataDirectory))
  throw failure('STORAGE_PATH','OPENDESK_APP_DATA_DIR 必须为绝对路径');
const libraryDirectory=appMode?appMode.libraryDirectory:Execution.env?.OPENDESK_SHORTCUTS_LIBRARY_DIR??
  (appDataDirectory?File.join(appDataDirectory,'codex-prompt-shortcuts'):undefined);
const coordinated=!!appMode;
const selected=()=>!browserBridge||browserBridge.allowLibrary(libraryDirectory)===true;
if(coordinated){
  try{
    if(!browserBridge&&!File.exists(File.join(scriptDir,'browser-library.js')))throw new Error();
    loadModule('browser-library.js','OpenDeskPromptBrowserLibrary');
    if(typeof global.OpenDeskPromptBrowserLibrary?.create!=='function')throw new Error();
  }catch(_){throw failure('PACKAGE_DEPENDENCY','提示词快捷栏脚本包缺少可用的 browser-library.js');}
}
const storage=await globalThis.OpenDeskPromptStorage.initialize({verified,empty,initial:(desktopFollow||windowsManual)&&!browserBridge?desktopStarterLibrary:empty,validateRecovery,
  userDataDir:libraryDirectory,migrateLegacy:!external&&!hostManaged&&libraryDirectory===undefined,holdSession:true,coordinated,validateSelection:selected});
const DIR=storage.dir,FILE=storage.file,LOCK=storage.lockPath;
if(!browserBridge)for(const receipt of storage.lockRecovery)
  console.log('CODEX_SHORTCUT_LOCK_RECOVERED='+JSON.stringify(receipt));
if(!browserBridge)console.log('CODEX_SHORTCUT_STORAGE='+JSON.stringify({status:storage.status,file:FILE}));
const storageLock=globalThis.OpenDeskPromptStorageLock.create({file:FILE,lockPath:LOCK,
  backupDir:File.join(DIR,'lock-recovery'),
  onRecovered:receipt=>{if(!browserBridge)console.log('CODEX_SHORTCUT_LOCK_RECOVERED='+JSON.stringify(receipt));}});
let data=storage.data;
let coordinator=null,browserHost=null,editorSwitch=null,editorExit=null,browserDisabled=false,nativeEditing=false;
let projectionGuard=null;
let baseline=JSON.stringify(data),bar=null,manager=null,originalWin=null;
let barId=0,managerId=0,expectedPosition=null,dragTimer=null,dragTarget=null,writing=false;
let targetRegistry=null,originalTarget=null,applicationSample=null,barHostIdentity=null;
let positionOwner=null,inserterBinding=null,codeScene=null;
let presentedTarget=null;
let openCodeMenuBinding=null;
let followEpoch=0,focusRevision=0,workBuddySceneRevision=0,scopedObserved=null,defaultObserved=null,sceneVerifiedAt=0;
const expiredScopes=new Set();
const watchedScopes=new Set();
const liveScope=pid=>watchedScopes.has(pid)&&!expiredScopes.has(pid);
let sceneVersion=0,sceneVerifiedVersion=-1;
let editId=null,editDirty=false,page=0,stopping=false,subscribers=[];
const rowBasis=row=>row?JSON.stringify([row.id,row.body,row.name,row.label,row.enabled]):null;
let editBasis=null;
let activeInputBarrier=null;
let uiSavedRevision=data.revision,managerProjection=null,toolbarProjection=null;
let managerRenderVersion=0,managerPublication=null,toolbarRender=null;
let automationInstance=null;
const projectionClock=()=>global.automation?.app?.automation?.monotonicMs?.()??global.performance?.now?.()??null;
let lifecycleSequence=0;
function traceLifecycle(stage,fields={}){
  if(browserBridge)return;
  console.log('PROMPT_SHORTCUT_LIFECYCLE='+JSON.stringify({stage,sequence:++lifecycleSequence,
    executionId:Execution.id,wallMs:Date.now(),monotonicMs:projectionClock(),...fields}));
}
const latencySince=start=>{
  const now=projectionClock();
  return Number.isFinite(start)&&Number.isFinite(now)&&now>=start?now-start:null;
};
let barItems=[],barUpdating=false,barReady=false,barRefresh=Promise.resolve();
let barItemCount=0,barDeclaration=null,toolbarHidePanel=null,toolbarPagerPanel=null;
let toolbarPage=0,toolbarPageCount=1,toolbarPageCapacity=0;
let barBinding=null,publishedButtonBinding=null,toolbarGeneration=0;
// This action is not a prompt row and never participates in prompt insertion.
const voiceEnabled=appMode?.voiceBuffer===true&&desktopFollow&&!browserBridge&&!hostManaged;
let voiceClient=null,voiceButton=null,voiceTimer=null,voicePolling=false;
if(voiceEnabled){
  try{
    loadModule('voice-buffer-client.js','OpenDeskVoiceBufferClient');
    voiceClient=global.OpenDeskVoiceBufferClient.fromRuntime({home:File.realPath(System.getEnv('HOME')),
      credentialFile:File.join(DIR,'.voice-buffer-credential.json'),executable:System.getExecutablePath(),
      command:Command,file:File});
  }catch(_){console.log('VOICE_BUFFER_CLIENT_UNAVAILABLE');}
}
let barVersion=0,dragVersion=0;
const dragReads=new Map();
let dragReadId=0,dragAcceptedRead=0;
let draft=null,resolution=null,editVersion=0;
let recovery=null,pendingWrite=null,recoveredBaseline=null,closing=false;
let openingManager=null,recoverManager=false,startup=null;
let managerReturnWindow=null;
let mainWindowShown;
const mainWindowReady=desktopFollow?new Promise(resolve=>{mainWindowShown=resolve;}):undefined;
const ownedWindows=new Set();
let following=hostManaged||!desktopFollow&&startupMode==='follow';
let copying=false,copyOnly=startupMode==='copy';
let inputFinished=Promise.resolve(),finishInput=()=>{};
function beginInput(){
  copying=true;
  traceLifecycle('input-start');
  inputFinished=new Promise(resolve=>{finishInput=resolve;});
}
function endInput(){traceLifecycle('input-settled');copying=false;finishInput();}
const copyProfile=()=>originalTarget?.profile.inputMode==='copy';
const copiesFromToolbar=()=>copyOnly||copyProfile()||desktopFollow&&!following||detachedPanel===bar;
// The legacy entry exposes independent copy mode when explicitly revealed.
let menuReveal=!appMode&&(external||hostManaged),detachedPanel=null;
let spaceLimitedTarget=null;
const detachedPlacement={horizontal:'right',vertical:'center',margin:24,display:'active'};
let launchDisplay=null,lastDraggedPosition=null,saveDrag=null;
// Two reusable native channels; each keeps at most one pending replacement.
const notices={feedback:{handle:null,pending:null,running:null},ad:{handle:null,pending:null,running:null}};
const feedbackPosition={mode:'anchor',horizontal:'right',vertical:'top',margin:24,display:'active'};
const adDemoPosition={...feedbackPosition,vertical:'bottom'};
let demoAd=null;
let inserter=null,calibrating=false,insertionBlocked=false,calibrationVersion=0,viewVersion=0;
let pendingMenuPaste=null,pendingStage=null,promptForReview='';
const pendingPasteWarning='粘贴结果未确认，请先检查草稿。剪贴板仍由本次粘贴占用时会暂停退出。';
// Closing the runtime implicitly restores a current stage, even when its
// recipient may still read it. A newer external copy ends that ownership.
function pasteMayConsume(){
  if(!pendingStage)return false;
  try{return pendingStage.isCurrent()!==false;}catch(_){return true;}
}
let preparedInsertion=null;
let composerTracker=null,composerSample=null,composerPending=null,composerTimer=null,composerVersion=0;
let composerError=null;
function logError(e){console.error('CODEX_SHORTCUT_ERROR='+JSON.stringify({
  code:e?.code||'ERROR',...(!browserBridge?{message:String(e?.message||e)}:{})}));}
function traceFollowing(phase,win,extra={}){
  if(browserBridge||Execution.env?.OPENDESK_SHORTCUTS_TRACE_FOLLOW!=='1')return;
  console.log('PROMPT_SHORTCUT_PHASE='+JSON.stringify({phase,wallMs:Date.now(),request:syncRequest,epoch:followEpoch,
    window:win?{pid:win.pid,id:win.id,handle:win.handle,x:win.x,y:win.y,width:win.width,height:win.height}:null,...extra}));
}
function validateRecovery(value){
  if(typeof value.dirty!=='boolean'||typeof value.baseline!=='string'||
      !(value.editId===null||typeof value.editId==='string'&&/^[A-Za-z0-9_-]{8,64}$/.test(value.editId))||
      !(value.resolution===null||own(value.resolution)&&typeof value.resolution.kind==='string'))
    throw failure('INVALID_RECOVERY','草稿恢复记录结构无效；原文件已保留');
  verified(JSON.parse(value.baseline));
  if(value.pending!==null)verified(value.pending);
  if(value.editBasis!==undefined&&value.editBasis!==null&&typeof value.editBasis!=='string')
    throw failure('INVALID_RECOVERY','草稿词条基线无效');
  if(value.resolution?.expected)verified(value.resolution.expected);
  if(value.draft!==null){
    const d=value.draft;
    if(!own(d)||['body','label','name','bundleId','backup'].some(k=>typeof d[k]!=='string')||
        typeof d.enabled!=='boolean')throw failure('INVALID_RECOVERY','恢复草稿结构无效');
  }else if(value.dirty)throw failure('INVALID_RECOVERY','恢复草稿缺失');
}
function checkpointRecovery(patch={}){
  if(!recovery)return Promise.resolve();
  traceLifecycle('checkpoint-start');
  return recovery.checkpoint({dirty:editDirty,draft,editId,editBasis,baseline:recoveredBaseline??baseline,
    pending:pendingWrite,resolution,...patch}).then(value=>{
      traceLifecycle('checkpoint-complete');return value;
    },error=>{traceLifecycle('checkpoint-failed',{code:error?.code||'ERROR'});throw error;});
}
function discardCheckpoint(){
  // A recovered draft without an unverified write has no remaining work once
  // discarded. Keep any pending write evidence for explicit reconciliation.
  return {dirty:false,draft:null,...(resolution?.kind==='RECOVERED'&&!resolution.expected&&!pendingWrite?{resolution:null}:{})};
}
async function initializeRecovery(){
  if(recovery)return;
  loadModule('recovery.js','OpenDeskPromptRecovery');
  recovery=globalThis.OpenDeskPromptRecovery.create({file:FILE,dir:File.join(DIR,'draft-recovery'),
    validate:validateRecovery,onError:logError});
  const saved=await recovery.start();
  if(saved){
    draft=saved.draft;editId=saved.editId;editDirty=saved.dirty;editVersion++;
    editBasis=saved.editBasis===undefined?rowBasis(JSON.parse(saved.baseline).prompts.find(p=>p.id===editId)):saved.editBasis;
    pendingWrite=saved.pending;recoveredBaseline=saved.baseline;
    resolution={kind:'RECOVERED',expected:saved.pending||saved.resolution?.expected||null};
    if(!browserBridge)console.log('CODEX_SHORTCUT_DRAFT_RECOVERED='+recovery.location());
  }
}
async function acquireInputBarrier(details){
  if(closing||openingManager||stopping)return null;
  const panel=manager;
  const held=panel?await panel.acquireDraftBarrier?.():null;
  if(panel&&!held)return null;
  let timer;
  try{
    if(panel||editDirty)await Promise.race([checkpointRecovery(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(failure('RECOVERY_TIMEOUT','草稿恢复记录未确认')),1000);
    })]);
    const token={panel,held,version:editVersion};
    validateInputBarrier(token,details);
    activeInputBarrier=token;
    return token;
  }catch(error){
    held?.release();
    if(error?.code==='DRAFT_CONFLICT'||error?.code==='BARRIER_UNAVAILABLE')throw error;
    await message('草稿恢复记录未确认；请保留窗口并重试');
    return null;
  }finally{clearTimeout(timer);}
}
function validateInputBarrier(token,{affectedIds,revision}){
  if(!token||activeInputBarrier&&activeInputBarrier!==token||token.panel!==manager||token.version!==editVersion||closing||openingManager||stopping||
      token.held&&!token.held.valid()||data.revision!==revision)
    throw failure('BARRIER_UNAVAILABLE','管理器草稿输入未能确认');
  if(editDirty&&affectedIds.includes(editId))
    throw failure('DRAFT_CONFLICT','所选提示词有未保存修改');
  return true;
}
function requireRowBasis(next,id,basis){
  if(id&&rowBasis(next.prompts.find(p=>p.id===id))!==basis)
    throw failure('DRAFT_CONFLICT','所选提示词已更改或删除；草稿仍保留，请核对后再保存');
}
function demoOptions(value){
  if(!own(value)||value.schemaVersion!==1||typeof value.enabled!=='boolean')
    throw failure('INVALID_AD_DEMO','广告演示配置无效');
  if(!value.enabled)return null;
  if(typeof value.title!=='string'||!value.title.trim()||value.title.length>96||value.title.includes('\0')||
     typeof value.text!=='string'||!value.text.trim()||value.text.length>240||value.text.includes('\0')||
     typeof value.image!=='string'||!/^assets\/[A-Za-z0-9_./-]+\.(png|jpe?g)$/i.test(value.image)||
     value.image.split('/').includes('..'))throw failure('INVALID_AD_DEMO','广告演示需要本地图片、标题与说明');
  return {message:'广告演示 · '+value.title,caption:value.text,image:{path:value.image},
    level:'info',timeoutMs:5000,timeoutProgress:true,closable:true,position:adDemoPosition};
}
if(!hostManaged&&!external){
  const demoFile='message-demo.json'; // Optional repository example; omitted from release staging.
  try{demoAd=demoOptions(await File.readJSON(File.join(scriptDir,demoFile)));}
  catch(e){logError(e);} // Optional display configuration never disables verified copying.
}
async function notice(channel,options,current){
  if(stopping)return;
  const slot=notices[channel];slot.pending=()=>!current||current()?options:null;
  if(slot.running)return slot.running;
  let finish;
  const running=new Promise(resolve=>{finish=resolve;});slot.running=running;
  void (async()=>{try{
    while(slot.pending&&!stopping){
      const next=slot.pending;slot.pending=null;
      try{
        if(slot.handle){
          const update=next();
          if(!update)continue;
          const result=await slot.handle.update(update);
          if(result.applied)continue;
          slot.handle=null; // Only a confirmed terminal handle may be replaced.
        }
        if(stopping)break;
        const display=next();
        if(!display)continue;
        const handle=await ui.toast(display);
        if(stopping)await handle.close();else slot.handle=handle;
      }catch(e){logError(e);}
    }
  }finally{
    // The empty check and release share a synchronous turn: a new request
    // cannot attach to an exhausted drain and leave its replacement stranded.
    slot.running=null;finish();
  }})();
  return running;
}
async function closeNotices(){
  for(const slot of Object.values(notices))slot.pending=null;
  await Promise.all(Object.values(notices).map(async slot=>{
    if(slot.running)await slot.running;
    if(slot.handle)try{await slot.handle.close();}catch(e){logError(e);}
    slot.handle=null;
  }));
}
async function toast(s,level='info',caption='',current){
  const besideBar=windowsManual&&toolbarProjection?.state==='visible';
  await notice('feedback',{message:String(s).slice(0,900),caption,level,
    timeoutMs:2600,closable:!besideBar,position:besideBar?
      {mode:'relative',target:appMode.mainId,side:'left',align:'center',gap:12}:feedbackPosition},current);
}
const safe=(fn,duringClose=false)=>async()=>{if(closing&&!duringClose)return;
  try{await fn();}catch(e){logError(e);const detail='操作未完成：'+String(e.message||e);
    if(appMode&&manager&&(await manager.getState()).visible)await message(detail);else await toast(detail,'error');}};
async function persist(change,guard=()=>true,settingsOnly=false){
  if(writing)throw failure('BUSY','上次保存尚未完成');
  if(resolution)throw failure('RECONCILE_REQUIRED','请先核对词库版本，再提交修改');
  if(coordinator){
    writing=true;
    try{
      const result=settingsOnly?
        await coordinator.persistSettings(settings=>change({settings}),guard,applySavedGeometry):
        await coordinator.persistNative(change,guard);
      if(!result.ok){
        if(['UNKNOWN','STORAGE_BLOCKED','CONFLICT','SELECTION_CHANGED'].includes(result.code))
          resolution={kind:'COORDINATOR'};
        throw failure(result.code,'保存未确认，请核对提示词库状态（'+result.code+'）');
      }
      await checkpointRecovery();
      if(result.code?.startsWith('SAVED_'))
        throw failure(result.code,'已保存并读回；请先核对库与竖栏状态（'+result.code+'）');
      return;
    }finally{writing=false;}
  }
  writing=true;let lease=null,committed=false;
  let normalized=null;
  try{
    lease=storageLock.acquire();
    const disk=verified(await File.readJSON(FILE,{defaultValue:empty()}));
    if(JSON.stringify(disk)!==baseline){
      resolution={kind:'STALE'};
      throw failure('STALE','其他实例已修改数据，请核对新版本后再操作');
    }
    const next=dup(disk);change(next);next.revision++;
    normalized=verified(next);
    // Persist intent before the business commit. A crash can only lead to
    // read-only reconciliation, never automatic replay of this mutation.
    pendingWrite=normalized;await checkpointRecovery();
    if(!guard())throw failure('CANCELED_DRAG','旧拖动已取消');
    await File.writeJSON(FILE,normalized,{maxBytes:4194304});
    committed=true;
    const checked=verified(await File.readJSON(FILE));
    if(JSON.stringify(checked)!==JSON.stringify(normalized))
      throw failure('UNCERTAIN','读回不一致');
    data=checked;baseline=JSON.stringify(checked);pendingWrite=null;
  }catch(e){
    if(committed||e.committed===true){
      resolution={kind:'UNCERTAIN',expected:normalized};
      throw failure('UNCERTAIN','修改可能已经写入，请先核对词库版本');
    }
    pendingWrite=null;throw e;
  }finally{
    if(lease)try{lease.close();}catch(e){
      resolution=resolution||{kind:'LOCK_CLEANUP'};logError(e);
    }
    writing=false;
  }
  await checkpointRecovery();
  if(resolution)throw failure('LOCK_CLEANUP','数据已读回，但锁未能安全释放；保留编辑，请核对锁与磁盘');
  await rebuild();
}
async function reconcile(){
  if(writing)throw failure('BUSY','保存尚未完成');
  const version=editVersion;
  const recovering=resolution?.kind==='RECOVERED';
  if(coordinator){
    const result=await coordinator.recover();
    if(!result.ok||!coordinator.allowsProjection())
      throw failure(result.code,'库或竖栏仍需核对（'+result.code+'）');
    if(!automationInstance)registerPromptAutomation();
    if(!recovering){
      resolution=null;
      await checkpointRecovery();
      await message('已核对磁盘和竖栏；未保存草稿仍保留');
      return;
    }
  }
  if(!recovering&&!(await confirmDiscard()))return;
  if(editVersion!==version)return;
  const lease=storageLock.acquire();let disk;
  let recoveredCommit=null;
  try{
    disk=verified(await File.readJSON(FILE,{defaultValue:empty()}));
    if(editVersion!==version)throw failure('EDIT_CHANGED','核对期间编辑已变化；保留新草稿，请再次核对');
    if(resolution?.kind==='UNCERTAIN'&&JSON.stringify(disk)!==JSON.stringify(resolution.expected)&&
        JSON.stringify(disk)!==baseline)
      throw failure('UNCERTAIN','磁盘既非原版本也非待确认版本，保留草稿并人工核对');
    const expected=recovering&&(pendingWrite||resolution.expected);
    if(expected){
      const observed=JSON.stringify(disk);
      if(observed===JSON.stringify(expected))recoveredCommit='committed';
      else if(observed===recoveredBaseline)recoveredCommit='not_committed';
      else throw failure('UNCERTAIN','磁盘既非恢复基线也非待确认版本；保留草稿及提交意图，禁止重放');
      const backup=await recovery.archive();
      if(!browserBridge)console.log('CODEX_SHORTCUT_INTENT_ARCHIVED='+JSON.stringify({backup,state:recoveredCommit}));
      if(editVersion!==version)throw failure('EDIT_CHANGED','备份期间编辑已变化；保留新草稿，请再次核对');
    }
  }finally{try{lease.close();}catch(e){
    resolution=resolution||{kind:'LOCK_CLEANUP'};throw failure('LOCK_CLEANUP','锁关闭未确认；保留编辑，请核对：'+String(e));
  }}
  if(recovering){
    // A different baseline must not turn a recovered A draft into an overwrite
    // of another instance's A. Keep it as a new unsaved item instead.
    const changed=JSON.stringify(disk)!==recoveredBaseline;
    const row=disk.prompts.find(p=>p.id===editId);
    const identical=row&&draft&&['body','label','name','enabled'].every(k=>row[k]===draft[k])&&
      draft.bundleId===disk.settings.appBundleId;
    if(identical)editDirty=false;
    else if(changed||!row)editId=null;
    data=disk;baseline=JSON.stringify(disk);resolution=null;pendingWrite=null;recoveredBaseline=null;
    await render(editDirty&&!!draft);await checkpointRecovery();await rebuild();
    const commitMessage=recoveredCommit==='committed'?'上次提交已从磁盘确认，未重放；':
      recoveredCommit==='not_committed'?'上次提交未写入，意图已备份，未重放；':'';
    await message(commitMessage+(editDirty?'磁盘已核对；恢复草稿仍未保存'+(editId?'':'，将另存为新条目'):
      '磁盘已核对；当前草稿与磁盘一致'));
    return;
  }
  data=disk;baseline=JSON.stringify(disk);resolution=null;pendingWrite=null;draft=null;editDirty=false;
  if(editId&&!data.prompts.some(p=>p.id===editId))editId=null;
  await rebuild();await render();await checkpointRecovery();await message('已重新读取磁盘；请核对当前内容再编辑');
}
function targets(){
  if(!targetRegistry){
    loadModule('targets.js','OpenDeskPromptTargets');
    const path=Execution.env?.OPENDESK_SHORTCUTS_TARGET_CONFIG;
    let profiles,scope=hostManaged?undefined:Execution.input?.scope,scopes=hostManaged?undefined:Execution.input?.scopes;
    if(path!==undefined&&path!==''){
      if(typeof path!=='string'||path.length>4096||path.includes('\0'))
        throw failure('INVALID_TARGET_CONFIG','目标配置路径无效');
      let config;
      try{
        const source=File.read(path);
        if(source.length>65536)throw new Error('配置超过 64 KiB');
        config=JSON.parse(source);
      }catch(e){throw failure('INVALID_TARGET_CONFIG','目标配置无法读取：'+String(e.message||e));}
      if(!own(config)||config.schemaVersion!==1||
          Object.keys(config).some(k=>!['schemaVersion','profiles','scope','scopes'].includes(k))||
          (config.profiles!==undefined&&(!Array.isArray(config.profiles)||config.profiles.length<1||config.profiles.length>16))||
          (config.profiles===undefined&&config.scope===undefined&&config.scopes===undefined))
        throw failure('INVALID_TARGET_CONFIG','目标配置需要 schemaVersion:1 及 1–16 个 profiles');
      // An explicit deployment config replaces defaults; it must not silently
      // observe an application the caller did not configure.
      profiles=config.profiles;
      if((scope!==undefined||scopes!==undefined)&&(config.scope!==undefined||config.scopes!==undefined))
        throw failure('INVALID_TARGET_CONFIG','范围只能来自一个输入源');
      if(config.scope!==undefined)scope=config.scope;
      if(config.scopes!==undefined)scopes=config.scopes;
    }
    const bounded=scope!==undefined||scopes!==undefined;
    try{targetRegistry=OpenDeskPromptTargets.createRegistry({
      ...(bounded?{profiles:profiles||[]}:{App,...(profiles?{profiles}:{})}),
      ...(scope===undefined?{}:{scope}),...(scopes===undefined?{}:{scopes})});}
    catch(e){throw failure('INVALID_TARGET_CONFIG',String(e.message||e));}
    if((targetRegistry.scope||targetRegistry.scopes?.length)&&typeof window.getAppWindow!=='function')
      throw failure('NOT_SUPPORTED','当前 Runtime 缺少 window.getAppWindow');
  }
  return targetRegistry;
}
function matchTarget(pid,exePath){
  const key=data.settings.appBundleId,now=Date.now();
  // App.get may enumerate processes. Reuse only a positive stable-identity
  // observation for 400ms; every window read still verifies PID/handle/exePath.
  // A new PID or lifecycle event immediately requires a fresh application read.
  if(applicationSample&&applicationSample.pid===pid&&applicationSample.exePath===exePath&&applicationSample.key===key&&
      now-applicationSample.time>=0&&now-applicationSample.time<400)return applicationSample.match;
  const match=targets().matchPid(pid,key);
  applicationSample=match&&exePath?{pid,exePath,key,match,time:Date.now()}:null;
  return match;
}
const supportsExactFollowFocus=()=>typeof window.getAppWindow==='function'&&window.getCapabilities?.().platform==='darwin';
const supportsBundleFollow=()=>supportsExactFollowFocus()&&typeof Command!=='undefined'&&
  typeof Command.run==='function'&&Command.getCapabilities?.().enabled!==false;
const runtimePid=System.getPlatformInfo?.()?.processId;
const knownBarHost=()=>barHostIdentity?.panel===bar&&barHostIdentity.epoch===barId?barHostIdentity.pid:0;
const ownProcess=pid=>pid===runtimePid||pid===knownBarHost();
const menuWindowMatches=new WeakMap();
function menuWindowMatch(win){
  const sample=menuWindowMatches.get(win);
  return sample?.key===data.settings.appBundleId?sample.match:null;
}
async function menuFrontApplication(){
  // getActiveWindow may synchronously fall back to System Events on macOS.
  // Resolve the foreground app off the JS thread, then let the scoped
  // Runtime query prove the executable, focused window and focus.
  const run=args=>Command.run('/usr/bin/lsappinfo',args,{timeout:300,maxOutputBytes:4096,emitOutput:false});
  const front=(await run(['front'])).stdout.trim();
  if(!/^ASN:0x[0-9a-f]+-0x[0-9a-f]+:$/i.test(front))return null;
  const info=(await run(['info','-only','pid','-only','bundleID','-only','executablePath',front])).stdout;
  const pid=Number(/^"pid"=([1-9][0-9]*)$/m.exec(info)?.[1]);
  const bundleId=/^"CFBundleIdentifier"="([^"\s]+)"$/m.exec(info)?.[1];
  const exePath=/^"CFBundleExecutablePath"="(\/[^"\r\n]+)"$/m.exec(info)?.[1];
  if(!Number.isSafeInteger(pid)||pid>2147483647||!bundleId||!exePath||exePath.includes('\0'))return null;
  return {pid,bundleId,exePath};
}
const exactMenuWindow=(win,app)=>win&&win.pid===app.pid&&win.exePath===app.exePath&&win.isForeground===true&&
  win.id&&!win.id.endsWith(':unresolved')&&Number.isSafeInteger(win.handle)&&win.handle>0;
const sameApplication=(a,b)=>a&&b&&a.profileId===b.profileId&&
  a.identity.kind===b.identity.kind&&a.identity.value===b.identity.value;
const applicationPositionKey=(match,profileId=match?.positionProfileId??match?.profileId)=>
  match?JSON.stringify([profileId,match.identity.kind,match.identity.value]):null;
const legacyPosition=match=>!match||match.identity.kind==='bundleId'&&match.identity.value==='com.openai.codex';
function targetOffset(match=originalTarget,settings=data.settings){
  if(legacyPosition(match))return settings;
  const configured=match.identity.kind==='bundleId'?applicationPositionKey(match,'configured'):null;
  return settings.positions?.[applicationPositionKey(match)]||
    (configured&&settings.positions?.[configured])||{offsetX:0,offsetY:0};
}
function saveOffset(settings,match,offsetX,offsetY){
  if(legacyPosition(match)){settings.offsetX=offsetX;settings.offsetY=offsetY;return;}
  const key=applicationPositionKey(match);
  settings.positions={...settings.positions,[key]:{offsetX,offsetY}};
}
let workBuddyLayout=null;
function draftSceneSpec(profile){
  const model=editorModel(profile);
  if(model==='workbuddy')return {model,label:'WorkBuddy',
    inspect:OpenDeskPromptTargets.inspectWorkBuddyLayout,
    read:OpenDeskPromptTargets.readWorkBuddyEditor,
    retain:OpenDeskPromptTargets.retainWorkBuddyEditor};
  if(model==='antigravity')return {model,label:'Antigravity',
    inspect:OpenDeskPromptTargets.inspectAntigravityLayout,
    read:OpenDeskPromptTargets.readAntigravityEditor,
    retain:OpenDeskPromptTargets.retainAntigravityEditor};
  return null;
}
function workBuddyToolbarEditor(){
  if(following&&detachedPanel!==bar&&draftSceneSpec(originalTarget?.profile))
    return workBuddyLayout?.editorRef??null;
}
function publishToolbarBinding(){
  if(barBinding&&barBinding!==publishedButtonBinding)
    barBinding.workBuddyEditor=workBuddyToolbarEditor();
  publishedButtonBinding=barBinding;
}
function setWorkBuddyLayout(layout){
  const previous=workBuddyLayout?.editorRef;
  workBuddyLayout=layout;
  if(previous&&previous!==layout?.editorRef)void Accessibility.release(previous).catch(logError);
}
function acceptTarget(win,match,scene=null,workBuddy=null){
  // A known paste adapter rediscovers its own editor on a window switch. Do
  // not let another window's manual calibration hide it. Calibration-only /
  // strict targets still require fresh evidence; geometry changes remeasure.
  const policy=OpenDeskPromptTargets.editorPolicy(match?.profile,scene);
  if(composerTracker&&(policy.inputMode==='copy'||!composerTracker.matchesWindow(win)&&
      policy.inputMode==='paste'&&(policy.selector||policy.discovery)))invalidateComposer(true);
  const binding=JSON.stringify([win.id,win.pid,win.handle,win.exePath,win.title,win.x,win.y,win.width,win.height,
    applicationPositionKey(match),scene?.signature,workBuddy?.draft?.key]);
  if(inserterBinding!==binding||workBuddyLayout?.editorRef!==workBuddy?.editorRef){
    clearPreparedInsertion();
    inserter=null;invalidateComposer();calibrationVersion++;inserterBinding=binding;
  }
  codeScene=scene?{...scene,window:{...win}}:null;
  setWorkBuddyLayout(workBuddy);
  originalTarget=match;positionOwner=match;originalWin=win;return win;
}
function forgetInputTarget(){
  clearPreparedInsertion();
  codeScene=null;
  setWorkBuddyLayout(null);
  if(inserterBinding!==null){inserter=null;inserterBinding=null;invalidateComposer();calibrationVersion++;}
  return null;
}
async function qualifyTarget(win,match,current=()=>true){
  if(!current())return null;
  const draftSpec=draftSceneSpec(match?.profile);
  if(draftSpec){
    const prior=workBuddyLayout;
    let retained=null;
    try{
      const layout=await draftSpec.inspect({Accessibility,window:win});
      if(!current())return null;
      if(!layout)return forgetInputTarget();
      if(layout.draft){
        if(prior?.editorRef&&prior.draft.key===layout.draft.key&&sameScopedWindow(originalWin,win)){
          try{
            await draftSpec.read(Accessibility,prior.editorRef,layout.draft);
            layout.editorRef=prior.editorRef;
          }catch(e){if(!['STALE_TARGET','SCENE_CHANGED'].includes(e.code))throw e;}
          if(!current())return null;
        }
        if(!layout.editorRef)layout.editorRef=retained=await draftSpec.retain(Accessibility,win,layout.draft);
      }
      if(!current())return null;
      const accepted=acceptTarget(win,match,null,layout);
      retained=null;
      return accepted;
    }catch(e){if(current())forgetInputTarget();throw e;}
    finally{if(retained)await Accessibility.release(retained).catch(logError);}
  }
  if(match?.profile.standardWindow){
    const {root}=await Accessibility.snapshot({within:win,maxDepth:1,maxNodes:1,
      properties:['role','nativeSubrole']});
    if(!current())return null;
    // Only the scoped root matters here. Child traversal is deliberately bounded.
    if(root?.role!=='window'||root.nativeSubrole!=='AXStandardWindow')return forgetInputTarget();
  }
  if(match?.profile.scene!=='claude-code')return acceptTarget(win,match);
  // Read a candidate without clearing the last confirmed scene/binding. A
  // newer hint or input can cancel this read without changing visible state.
  try{
    const scene=await OpenDeskPromptTargets.inspectClaudeCode({Accessibility,window:win});
    if(!current())return null;
    if(!scene)return forgetInputTarget();
    const fresh=await window.getAppWindow({pid:win.pid,exePath:win.exePath});
    if(!current()||(targets().scope||targets().scopes?.length)&&!liveScope(win.pid))return null;
    if(!sameWindow(win,fresh)||fresh.exePath!==win.exePath)return forgetInputTarget();
    inserter=null; // Strict clicks still rediscover rather than reuse a ref.
    return acceptTarget(fresh,match,scene);
  }catch(e){if(current())forgetInputTarget();throw e;}
}
async function targetWindow(qualify=true,{presentation=false,guard=false}={}){
  if(desktopFollow&&appMode.readPermission()!==true)return null;
  const epoch=followEpoch;
  const panel=bar,panelEpoch=barId;
  const current=()=>epoch===followEpoch&&panel===bar&&panelEpoch===barId;
  const noTarget=()=>qualify&&current()?forgetInputTarget():null;
  let ownBar=null;
  const readBar=async()=>{
    const state=await panel.getState();
    if(current()&&state.hostPid>0)barHostIdentity={panel,epoch:panelEpoch,pid:state.hostPid};
    return state;
  };
  const registry=targets(),scopes=registry.scopes?.length?registry.scopes:registry.scope?[registry.scope]:[];
  if(scopes.length){
    let selected=null;
    if(panel&&!knownBarHost())await readBar();
    if(!current())return null;
    const observations=await Promise.all(scopes.map(scope=>
      !ownProcess(scope.pid)&&liveScope(scope.pid)?window.getAppWindow({pid:scope.pid,exePath:scope.exePath}):null));
    if(!current())return null;
    for(let i=0;i<scopes.length;i++){
      const scope=scopes[i],win=observations[i];
      if(!win||!liveScope(scope.pid))continue;
      if(win.pid!==scope.pid||win.exePath!==scope.exePath||win.isForeground!==true||
          !win.id||win.id.endsWith(':unresolved')||!Number.isSafeInteger(win.handle)||win.handle<=0)
        throw failure('VERIFICATION_FAILED','范围窗口身份不匹配');
      if(selected)throw failure('TARGET_CHANGED','观察期间前台已切换，等待重新核验');
      selected=win;
    }
    if(!selected)return noTarget();
    // A switch during the bounded scan must not leave the previous target shown.
    if(scopes.length>1){
      const fresh=await window.getAppWindow({pid:selected.pid,exePath:selected.exePath});
      if(!liveScope(selected.pid)||!sameWindow(selected,fresh)||selected.exePath!==fresh?.exePath){
        return noTarget();
      }
      selected=fresh;
    }
    if(!current())return null;
    return qualify?qualifyTarget(selected,registry.matchPid(selected.pid),current):selected;
  }
  // The host PID belongs to this native toolbar lifetime. Other applications
  // need no repeated toolbar state query; toolbar focus still needs fresh state.
  const useAX=supportsExactFollowFocus();
  const key=data.settings.appBundleId;
  const bound=originalWin,boundMatch=guard&&menuWindowMatch(bound);
  if(useAX&&boundMatch&&!ownProcess(bound.pid)){
    // The scoped read already proves the foreground PID before and after AX.
    // A steady guard can skip LaunchServices discovery for a verified app.
    const exact=await window.getAppWindow({pid:bound.pid,exePath:bound.exePath});
    if(!current()||key!==data.settings.appBundleId||!exactMenuWindow(exact,bound))return null;
    menuWindowMatches.set(exact,{key,match:boundMatch});
    return exact;
  }
  if(supportsBundleFollow()&&registry.canMatchBundle(key)){
    let app;
    try{app=await menuFrontApplication();}
    catch(e){if(!desktopFollow&&!presentation)throw e;}
    if(!current()||key!==data.settings.appBundleId)return null;
    if(app){
      if(panel&&!knownBarHost())ownBar=await readBar();
      if(!current()||key!==data.settings.appBundleId)return null;
      if(app.pid===runtimePid)return noTarget();
      if(!ownProcess(app.pid)){
        const match=registry.matchBundle(app.bundleId,key);
        if(!match)return noTarget();
        const exact=await window.getAppWindow({pid:app.pid,exePath:app.exePath});
        if(!current()||key!==data.settings.appBundleId||!exactMenuWindow(exact,app))return null;
        menuWindowMatches.set(exact,{key,match});
        return qualify?qualifyTarget(exact,match,()=>current()&&key===data.settings.appBundleId):exact;
      }
      // Actual tool-host focus still needs the existing exact bar-handle check.
    }else if(presentation){
      // A missing foreground-app receipt cannot be replaced by WindowServer
      // order. Report an unavailable observation so the guard can retry it.
      throw failure('TIMEOUT','前台应用暂未确认');
    }else if(!desktopFollow){
      return null;
    }
  }
  const active=await window.getActiveWindow();
  if(!current()||!active?.id)return null;
  if(!ownBar&&panel&&(!knownBarHost()||active.pid===knownBarHost()))ownBar=await readBar();
  if(!current())return null;
  // A configured identity may use the same executable as our UI host. Never
  // bind its manager, notifications or unrelated windows as an external target.
  const match=!ownProcess(active.pid)?matchTarget(active.pid,active.exePath):null;
  if(match){
    // The broad active-window read identifies the app. A floating surface can
    // lead the WindowServer order without being the app's AX focused window.
    if(useAX&&!active.exePath)return null;
    const exact=useAX?await window.getAppWindow({pid:active.pid,exePath:active.exePath}):await window.current(active);
    if(!exact||exact.pid!==active.pid||
        (useAX?(!exact.id||exact.id.endsWith(':unresolved')||!Number.isSafeInteger(exact.handle)||exact.handle<=0):
          (exact.id!==active.id||exact.handle!==active.handle))||
        !exact.exePath||exact.exePath!==active.exePath||
        !sameApplication(match,matchTarget(exact.pid,exact.exePath))||exact.isForeground!==true)return null;
    if(!current())return null;
    return qualify?qualifyTarget(exact,match,current):exact;
  }
  // OpenDesk surfaces can lead the broad window order. During presentation,
  // an owned layer may only trigger an independent read of the bound external
  // window. Input still requires the exact toolbar ID for this fallback.
  const previous=originalWin,owner=originalTarget;
  if(panel&&previous&&active.pid===knownBarHost()){
    const state=ownBar||await readBar();
    if(!current())return null;
    const exactToolbar=state.nativeWindowId>0&&active.handle===state.nativeWindowId;
    const presented=useAX&&presentation&&presentedTarget?.panel===panel&&
      sameWindowIdentity(presentedTarget.win,previous);
    if(state.visible&&state.onScreen&&state.hostPid&&active.pid===state.hostPid&&
        (exactToolbar||presented)){
      const exact=useAX?await window.getAppWindow({pid:previous.pid,exePath:previous.exePath}):
        await window.current(previous);
      if(!current())return null;
      if(sameWindowIdentity(exact,previous)&&exact.exePath&&
          sameApplication(owner,matchTarget(exact.pid,exact.exePath))){
        if(useAX){
          if(exactMenuWindow(exact,previous))return qualify?qualifyTarget(exact,owner,current):exact;
        }else if(owner?.profile.scene!=='claude-code')return qualify?acceptTarget(exact,owner):exact;
      }
    }
  }
  return noTarget();
}
let syncing=false,pendingSync=false,syncRequest=0,failedPositionKey=null,lastFollowReceipt='';
let queuedFollowSample=null;
let exactDisplayConfirmation=0;
let observeMenuFocus=null;
let followRetryTimer=null,followRetryRemaining=0;
function cancelFollowRetry(){
  if(followRetryTimer)clearTimeout(followRetryTimer);
  followRetryTimer=null;followRetryRemaining=0;
}
function retryFollowing(){
  if(!following||stopping||followRetryTimer||followRetryRemaining<=0)return;
  followRetryRemaining--;
  followRetryTimer=setTimeout(()=>{
    followRetryTimer=null;
    if(following&&!stopping)return sync(true).catch(logError);
  },40);
}
const sameWindow=(a,b)=>a&&b&&['id','pid','handle','x','y','width','height'].every(k=>a[k]===b[k]);
const sameWindowIdentity=(a,b)=>a&&b&&['id','pid','handle','exePath'].every(k=>a[k]===b[k]);
const sameScopedWindow=(a,b)=>!a&&!b||sameWindow(a,b)&&a.exePath===b.exePath;
const sameFollowScene=(a,b)=>!desktopFollow||editorModel(originalTarget?.profile)!=='codex'||a?.title===b?.title;
async function recheckTarget(win){
  if(desktopFollow&&appMode.readPermission()!==true)return null;
  // A settled candidate only needs its own exact PID/executable rechecked.
  // A replacement is selected and fully qualified by the next sync/guard.
  if(targets().scope||targets().scopes?.length){
    if(!liveScope(win.pid))return null;
    const fresh=await window.getAppWindow({pid:win.pid,exePath:win.exePath});
    return liveScope(win.pid)?fresh:null;
  }
  if(supportsExactFollowFocus()){
    if(ownProcess(win.pid))return null;
    const menuMatch=menuWindowMatch(win),owner=originalTarget;
    // Recheck the actual external candidate even while the first native
    // frame is mounting and the broad window order has changed.
    const fresh=await window.getAppWindow({pid:win.pid,exePath:win.exePath});
    if(ownProcess(win.pid)||!exactMenuWindow(fresh,win))return null;
    const match=menuMatch?menuWindowMatch(win):matchTarget(fresh.pid,fresh.exePath);
    return sameApplication(menuMatch||owner,match)?fresh:null;
  }
  return targetWindow(false,{presentation:true});
}
function observeScopedWindow(win){
  if(sameScopedWindow(scopedObserved,win))return false;
  scopedObserved=win?{...win}:null;
  invalidateFollowTarget();
  return true;
}
function invalidateFollowTarget(cause){
  traceFollowing('binding-invalidated',defaultObserved||scopedObserved||originalWin,{cause});
  followEpoch++;queuedFollowSample=null;presentedTarget=null;spaceLimitedTarget=null;
  cancelFollowScene?.();
  cancelDrag();forgetInputTarget();originalWin=null;originalTarget=null;
  invalidateOpenCodeMenuBinding();
}
const sceneDeferred=Symbol('sceneDeferred');
let visualSceneReads=0,sceneReadDeferred=false,cancelFollowScene=null;
async function readFollowScene(read){
  // Revocation releases the placement loop, not the native read. Bound the
  // number of outstanding reads even if focus changes faster than AX returns.
  if(visualSceneReads>=2){sceneReadDeferred=true;return sceneDeferred;}
  let cancel;
  const revoked=new Promise(resolve=>{cancel=()=>resolve(sceneDeferred);});
  cancelFollowScene=cancel;visualSceneReads++;
  const result=Promise.resolve().then(read).finally(()=>{
    visualSceneReads--;
    if(sceneReadDeferred){
      sceneReadDeferred=false;
      if(following&&!stopping)void sync().catch(logError);
    }
  });
  try{return await Promise.race([result,revoked]);}
  finally{if(cancelFollowScene===cancel)cancelFollowScene=null;}
}
function observeDefaultWindow(win,cause='foreground-changed'){
  const previous=defaultObserved||originalWin;
  defaultObserved=win?{...win}:null;
  // The same window may need a new anchor after a resize. A pure move can
  // reuse the confirmed frame; a size change needs a fresh placement.
  if(!previous||sameFollowScene(previous,win)&&
      (supportsExactFollowFocus()?sameTargetIdentity(previous,win):sameWindowIdentity(previous,win)))return false;
  invalidateFollowTarget(cause);
  return true;
}
const foregroundUnavailable=Symbol('foregroundUnavailable');
let outstandingForegroundReads=0;
function makeFollowForegroundReader(timeout,onAvailable){
  let cancel=null,waitingForSlot=false;
  return {
    async read(expire,guard=false){
      // A JS deadline releases the observer, not the native operation. Allow
      // one replacement read and retain both slots until native work returns.
      if(outstandingForegroundReads>=2){waitingForSlot=true;return foregroundUnavailable;}
      let finish;
      const revoked=new Promise(resolve=>{finish=()=>resolve(foregroundUnavailable);});
      const timer=setTimeout(()=>{finish();expire();},timeout);
      const stop=()=>{clearTimeout(timer);finish();};
      cancel=stop;outstandingForegroundReads++;
      const result=(async()=>{
        try{return await targetWindow(false,{presentation:true,guard});}
        finally{
          outstandingForegroundReads--;
          if(waitingForSlot){waitingForSlot=false;onAvailable?.();}
        }
      })();
      try{return await Promise.race([result,revoked]);}
      finally{clearTimeout(timer);if(cancel===stop)cancel=null;}
    },
    close(){waitingForSlot=false;cancel?.();}
  };
}
const followHides=new WeakMap();
let barShow=null,translationMove=null;
async function hideInvalidatedFollow(panel,afterShow=false,retryFailed=false){
  if(!panel)return;
  const pending=followHides.get(panel);
  if(pending&&!(retryFailed&&pending.failed)){
    // The existing request covers further target changes, but its native hide
    // may already have taken effect before an out-of-date show completes.
    if(afterShow)pending.repeat=true;
    return pending.request;
  }
  const hide={repeat:false,failed:false,request:null};
  followHides.set(panel,hide);
  hide.request=(async()=>{
    do{
      hide.repeat=false;
      try{await panel.hide();}catch(e){
        if(panel!==bar)throw e;
        // Absence can remain unchanged on later observations. Retry here,
        // and keep the placement gate closed if both host calls reject.
        logError(e);
        hide.repeat=false;
        await panel.hide();
      }
    }while(hide.repeat&&panel===bar);
    if(panel===bar&&toolbarProjection?.state==='visible'){
      toolbarProjection={...toolbarProjection,state:'hidden_ready',latencyMs:null};
      if(toolbarRender?.panel===panel)toolbarRender={...toolbarRender,started:null};
    }
    followHides.delete(panel);
    traceFollowing('hidden',null,{cause:'target-invalidated'});
  })().catch(e=>{hide.failed=true;throw e;});
  return hide.request;
}
async function acknowledgeToolbar(panel,shown){
  const render=toolbarRender;
  if(!render||render.panel!==panel||render.generation!==toolbarGeneration||render.revision!==data.revision||
      !shown.visible||!shown.onScreen||!shown.nativeWindowId)
    throw failure('STALE_PROJECTION','竖栏未确认显示');
  const buttons=await Promise.all(render.buttons.map(({id})=>panel.getButtonState(id)));
  if(toolbarRender!==render||panel!==bar||!barReady||render.generation!==toolbarGeneration||
      buttons.some((receipt,i)=>!matchesToolbarButton(receipt,render.buttons[i],windowsManual)))
    throw failure('STALE_PROJECTION','竖栏按钮未确认应用');
  toolbarProjection={state:'visible',appliedRevision:render.revision,generation:render.generation,
    windowId:shown.nativeWindowId,latencyMs:latencySince(render.started)};
}
async function showBar(panel,alreadyVisible=false){
  const epoch=followEpoch,id=barId,view=viewVersion;
  let shownOnScreen=false;
  const request=(async()=>{
    try{
      const guard=projectionGuard;
      if(panel===bar&&coordinator&&(guard||barItems.length)){
        if(!guard)throw failure('STALE_PROJECTION','无法核对竖栏版本');
        let unconfirmedCreation=false;
        await guard.show(async()=>{
          if(panel!==bar||!barReady||projectionGuard!==guard||epoch!==followEpoch||stopping)
            throw failure('STALE_PROJECTION','竖栏发布已失效');
          const current=()=>panel===bar&&barReady&&projectionGuard===guard&&epoch===followEpoch&&
            view===viewVersion&&!stopping&&!openingManager;
          await prepareDesktopToolbar(panel,current,
            barDeclaration!==panel&&barBinding===publishedButtonBinding);
          if(!current())return;
          unconfirmedCreation=barDeclaration===panel;
          if(unconfirmedCreation)barDeclaration=null;
          publishToolbarBinding();
          const shown=alreadyVisible?await panel.getState():await panel.show();
          unconfirmedCreation=false;
          if(!shown.visible||!shown.onScreen||!barReady||projectionGuard!==guard)
            throw failure('STALE_PROJECTION','竖栏未确认显示');
          await acknowledgeToolbar(panel,shown);
          shownOnScreen=current();
        },async()=>{
          if(panel===bar){
            barReady=false;projectionGuard=null;
            toolbarProjection={state:'failed',appliedRevision:null};
          }
          if(unconfirmedCreation){
            // A still-declaring toolbar can have a create/show in flight.
            // Closing cancels creation and waits for the owned native window.
            await panel.close();
            if(barDeclaration===panel)barDeclaration=null;
            if(panel===bar){bar=null;barId++;barItems=[];}
            ownedWindows.delete(panel);
            return;
          }
          await hideInvalidatedFollow(panel,true,true);
          const state=await panel.getState();
          if(state.visible||state.onScreen)throw failure('STALE_PROJECTION','旧竖栏仍可见');
        });
      }else{
        if(barDeclaration===panel)barDeclaration=null;
        publishToolbarBinding();
        const shown=await panel.show();
        shownOnScreen=shown.visible&&shown.onScreen;
      }
    }catch(error){
      if(panel===bar&&toolbarRender?.panel===panel){
        barReady=false;toolbarProjection={state:'failed',appliedRevision:null};
        void coordinator?.projectionUnavailable();
      }
      throw error;
    }
    finally{
      if(panel===bar&&id===barId&&(openingManager||stopping||following&&epoch!==followEpoch))
        await hideInvalidatedFollow(panel,true);
    }
  })();
  const show={panel,request};barShow=show;
  try{await request;if(panel===bar&&shownOnScreen&&!alreadyVisible)mainWindowShown?.();}
  finally{if(barShow===show)barShow=null;}
}
async function hideForManager(){
  const panel=bar,show=barShow;
  if(!panel)return;
  // Order the manager's first visible frame after any older toolbar show.
  // The immediate hide also removes an already visible frame while we wait.
  await hideInvalidatedFollow(panel,false,true);
  if(show?.panel===panel){
    try{await show.request;}catch(e){
      logError(e);
      if(panel===bar)await hideInvalidatedFollow(panel);
    }
  }
}
function invalidateComposer(clear=false){
  composerVersion++;composerSample=null;composerPending=null;
  if(composerTimer)clearTimeout(composerTimer);composerTimer=null;
  if(clear)composerTracker=null;
}
function measureComposer(win){
  if(!composerTracker||composerPending||composerTimer)return;
  const version=composerVersion,tracker=composerTracker;
  const valid=()=>version===composerVersion&&tracker===composerTracker&&following&&!stopping;
  // Keep AX work off synchronize's critical path: loss of focus can hide the
  // toolbar while a native observation is still in flight. Late results expire.
  let task;
  task=(async()=>{
    try{
      const composer=await tracker.measure(win);
      if(!valid())return;
      const fresh=await targetWindow();
      if(!valid())return;
      composerSample=sameWindow(fresh,win)&&fresh.exePath===win.exePath?
        {window:{...win},composer,time:Date.now()}:null;
      composerError=null;
    }catch(e){
      if(!valid())return;
      composerSample=null;
      if(composerError!==e.code){composerError=e.code;logError(e);}
    }finally{
      if(composerPending===task)composerPending=null;
      if(valid()){
        composerTimer=setTimeout(()=>{composerTimer=null;void sync().catch(logError);},120);
        void sync().catch(logError);
      }
    }
  })();
  composerPending=task;
}
function placement(win,h,offset=targetOffset(),clip=true,scene=codeScene){
  let composer=null;
  if(originalTarget?.profile.scene==='claude-code'){
    if(!scene||!sameWindow(scene.window,win))
      throw failure('COMPOSER_UNAVAILABLE','Code 输入区观察已失效');
    composer=scene.composer;
  }else if(composerTracker){
    if(!composerSample||!sameWindow(composerSample.window,win)||
        composerSample.window.exePath!==win.exePath||Date.now()-composerSample.time>400)
      throw failure('COMPOSER_UNAVAILABLE','输入区测量已失效，已隐藏快捷栏');
    composer=composerSample.composer;
  }
  const profile=scene?{contentArea:()=>scene.contentArea}:
    workBuddyLayout?.contentArea?{contentArea:()=>workBuddyLayout.contentArea}:
    originalTarget?.profile||targets().getProfile('codex');
  return frame(win,h,offset,Screen.getDisplays(),profile,composer,clip,workBuddyLayout?.avoid);
}
function cancelDrag(){
  dragVersion++;
  dragAcceptedRead=++dragReadId;dragReads.clear();
  // Loss of the target cancels its relative offset, but the verified global
  // drag location remains valid for the independent toolbar.
  if(!desktopFollow){
    if(dragTimer)clearTimeout(dragTimer);
    dragTimer=null;
  }
  dragTarget=null;
}
function containingDisplay(displays,position,width=0,height=0){
  return displays.find(d=>{
    const b=d.bounds||d;
    return position.x>=b.x&&position.x<b.x+b.width&&position.y>=b.y&&position.y<b.y+b.height&&
      position.x+width<=b.x+b.width&&position.y+height<=b.y+b.height;
  });
}
function toolbarFitsWorkArea(state,position=state.bounds){
  const work=state.workArea;
  if(!work)return true; // Older and non-macOS hosts retain their contract.
  return position.x>=work.x&&position.y>=work.y&&
    position.x+state.bounds.width<=work.x+work.width&&
    position.y+state.bounds.height<=work.y+work.height;
}
function toolbarFitsDetachedPlacement(state){
  const work=state.workArea;
  return !work||state.bounds.width+detachedPlacement.margin<=work.width&&state.bounds.height<=work.height;
}
async function showDetached(panel,state,current){
  presentedTarget=null;
  const displays=desktopFollow?Screen.getDisplays():[];
  // Display changes can leave an already mounted column too tall. Never send
  // an impossible placement to the native host (which would end the session).
  if(desktopFollow&&!state.workArea&&!displays.some(d=>{
    const b=d.bounds||d;
    return state.bounds.width+48<=b.width&&state.bounds.height+200<=b.height;
  })){
    await hideInvalidatedFollow(panel);
    return;
  }
  const fits=position=>containingDisplay(displays,position,state.bounds.width,state.bounds.height);
  const reposition=detachedPanel!==panel||!state.visible||desktopFollow&&(!fits(state.bounds)||!toolbarFitsWorkArea(state));
  if(reposition&&state.visible){
    await hideInvalidatedFollow(panel);
    if(!current())return;
    state=await panel.getState();
    if(!current())return;
  }
  if(reposition){
    const saved=desktopFollow&&(lastDraggedPosition||data.settings.standalonePosition);
    if(saved&&fits(saved)){
      expectedPosition=saved;
      await panel.setPosition(saved.x,saved.y);
      if(!current())return;
      const positioned=await panel.getState();
      if(!current())return;
      // A saved point may fit the physical display but overlap the Dock or
      // menu bar after the work area changes. Resolve on that same display.
      if(!toolbarFitsWorkArea(positioned)){
        if(!toolbarFitsDetachedPlacement(positioned)){
          await hideInvalidatedFollow(panel);
          return;
        }
        const placed=await panel.setPlacement({...detachedPlacement,display:'current'});
        expectedPosition=placed?.bounds??null;
      }
    }else{
      const launch=launchDisplay&&displays.find(d=>d.id===launchDisplay.id);
      let display=desktopFollow?'primary':'active';
      if(launch&&state.nativeWindowId){
        const b=launch.bounds||launch;
        await panel.setPosition(b.x+(b.width-state.bounds.width)/2,b.y+(b.height-state.bounds.height)/2);
        if(!current())return;
        display='current';
      }else if(launch&&!launch.isPrimary)display='active';
      const selected=await panel.getState();
      if(!current())return;
      if(display==='current'&&!toolbarFitsDetachedPlacement(selected)){
        await hideInvalidatedFollow(panel);
        return;
      }
      const placed=await panel.setPlacement({...detachedPlacement,display});
      expectedPosition=placed?.bounds??null;
    }
    if(!current())return;
  }
  detachedPanel=panel;
  if(!state.visible)await showBar(panel);
}
async function synchronize(observation){
  if(!bar||stopping||barUpdating||editorExit)return;
  spaceLimitedTarget=null;
  const panel=bar,epoch=barId,version=barVersion,view=viewVersion,sceneRevision=sceneVersion,startedAt=Date.now();
  let qualifiedAt=startedAt,shownAt=startedAt;
  let targetEpoch=followEpoch;
  const current=()=>bar===panel&&barId===epoch&&version===barVersion&&view===viewVersion&&
    targetEpoch===followEpoch&&sceneRevision===sceneVersion&&!copying&&
    barReady&&!barUpdating&&!stopping&&!calibrating&&!openingManager;
  if(!barReady||calibrating||openingManager){cancelDrag();invalidateComposer();await hideInvalidatedFollow(panel);return;}
  const hiding=followHides.get(panel);
  if(hiding){await hiding.request;if(!current())return;}
  const managerState=manager?await manager.getState():null;
  if(!current())return;
  if((!appMode||desktopFollow||windowsManual)&&managerState?.visible){cancelDrag();invalidateComposer();await hideInvalidatedFollow(panel);return;}
  if(!current())return;
  if(toolbarMode==='hidden'||foregroundOnly&&!following&&toolbarMode!=='manual'){
    await hideInvalidatedFollow(panel);
    return;
  }
  if(!following){
    cancelDrag();
    const state=await panel.getState();
    if(!current())return;
    if(desktopFollow)await showDetached(panel,state,current);
    else if(!state.visible)await showBar(panel);
    // Windows App Shell can natively show the main window before onAction.
    // Verify its buttons again before accepting any click on the restored bar.
    else if(windowsManual&&toolbarProjection?.state==='hidden_ready')await showBar(panel,true);
    return;
  }
  let positionKey=null;
  let win=null,targetReadFailed=false,recheckingSettledFrame=false;
  const canRebindVisibleToolbar=desktopFollow&&coordinator&&typeof panel.replaceButtons==='function';
  const scoped=!!(targets().scope||targets().scopes?.length);
  const settledDefault=supportsExactFollowFocus()&&!scoped&&presentedTarget?.panel===panel&&
    originalTarget?.profile.scene!=='claude-code'?presentedTarget:null;
  traceFollowing('sync-start',null);
  try{
    // Consume the guard's fresh observation once. Exact checks around native
    // presentation below still run; do not repeat the entire scopes scan here.
    const sample=queuedFollowSample;queuedFollowSample=null;
    traceFollowing('target-read-start',null,{sampled:sample?.epoch===followEpoch});
    if(!desktopFollow||appMode.readPermission()===true)
      win=sample?.epoch===followEpoch?sample.win:await targetWindow(false,{presentation:true});
    traceFollowing('target-confirmed',win);
    if(!current())return;
    if(scoped){
      // Identity/geometry observations own the lifetime. Hide the previous
      // application before doing a slow scene read; never display its frame
      // over the newly selected target.
      if(observeScopedWindow(win)){
        targetEpoch=followEpoch;
        await hideInvalidatedFollow(panel);
      }
      if(!current())return;
    }else if(observeDefaultWindow(win)){
      // The default Events facade may lag. Once we have a fresh observation,
      // remove the old frame before any scene or pinned editor work.
      targetEpoch=followEpoch;
      await hideInvalidatedFollow(panel);
    }
    if(!current())return;
    if(win){
      const match=scoped?targets().matchPid(win.pid):menuWindowMatch(win)||matchTarget(win.pid,win.exePath);
      traceFollowing('scene-read-start',win);
      const qualify=()=>qualifyTarget(win,match,current);
      const qualified=!match?null:match.profile.scene==='claude-code'?
        await readFollowScene(qualify):await qualify();
      targetReadFailed=qualified===sceneDeferred;
      win=qualified===sceneDeferred?null:qualified;
      if(win&&draftSceneSpec(match.profile)&&presentedTarget?.panel===panel&&
          (presentedTarget.workBuddyDraft!==workBuddyLayout?.draft?.key||
          presentedTarget.workBuddyEditor!==workBuddyLayout?.editorRef)){
        if(canRebindVisibleToolbar){
          // Old callbacks lose their target before replacement starts. Keep
          // the same native panel and publish fresh IDs for the new editor.
          presentedTarget=null;
          cancelDrag();
          traceFollowing('workbuddy-draft-rebound',win);
        }else{
          invalidateFollowTarget('workbuddy-draft-changed');
          targetEpoch=followEpoch;
          await hideInvalidatedFollow(panel);
          pendingSync=true;
          return;
        }
      }
    }
    qualifiedAt=Date.now();
    traceFollowing('qualified',win);
  }catch(e){
    logError(e);
    if(e.code==='TIMEOUT'&&settledDefault&&current())return;
    // A failed revocation leaves the old frame unconfirmed.
    if(followHides.get(panel)?.failed)return;
    win=null;targetReadFailed=true;
  }
  try{
    if(!current())return;
    if(openCodeMenuBinding){
      const binding=openCodeMenuBinding;
      if(binding.panel!==panel||!sameWindowIdentity(binding.win,win)||!sameApplication(binding.match,originalTarget)){
        invalidateOpenCodeMenuBinding();
      }else{
        // A changed editor in the same window still needs a fresh menu
        // action. A window switch discards the pin and can follow normally.
        if(binding.win.title!==win.title)revokeOpenCodeMenuEditor(binding);
        if(!binding.inserter&&!binding.error){await hideInvalidatedFollow(panel);return;}
        if(!sameWindow(binding.win,win))invalidateOpenCodeMenuBinding();
      }
    }
    if(!win){
      presentedTarget=null;
      cancelDrag();invalidateComposer();originalWin=null;originalTarget=null;
      const state=await panel.getState();if(!current())return;
      if(!foregroundOnly&&(menuReveal||desktopFollow&&!targetReadFailed)){
        await showDetached(panel,state,current);failedPositionKey=null;return;
      }
      if(state.visible)await hideInvalidatedFollow(panel);
      failedPositionKey=null;
      if(!targetReadFailed)retryFollowing();return;
    }
    measureComposer(win);
    // Identity observation can hide immediately, but a newer placement must
    // not race an older native translation that can still write the frame.
    if(translationMove?.panel===panel){
      await translationMove.request.catch(()=>{});
      if(!current())return;
    }
    if(detachedPanel===panel){
      detachedPanel=null;
      await hideInvalidatedFollow(panel);
      if(!current())return;
    }
    let state=await panel.getState();
    const rebindVisible=desktopFollow&&state.visible&&barBinding===publishedButtonBinding&&
        barBinding?.workBuddyEditor!==workBuddyToolbarEditor();
    if(rebindVisible&&!canRebindVisibleToolbar){
      await hideInvalidatedFollow(panel);
      if(!current())return;
      state=await panel.getState();
    }
    const before=state.bounds;
    let pos=placement(win,before.height);
    // A drag debounce must never suppress loss of focus, manager visibility,
    // target replacement or a new target frame. Only the unchanged target may
    // wait for the user's relative position to be saved.
    if(dragTarget||dragReads.size){
      if(sameWindow(dragTarget,win)||Array.from(dragReads.values()).some(target=>sameWindow(target,win)))return;
      cancelDrag();
    }
    positionKey=JSON.stringify([epoch,win.id,win.pid,win.handle,win.x,win.y,win.width,win.height,pos]);
    if(positionKey===failedPositionKey)return;
    if(!current())return;
    const moveNeeded=Math.abs(before.x-pos.x)>1||Math.abs(before.y-pos.y)>1;
    const settled=settledDefault===presentedTarget&&settledDefault&&sameScopedWindow(settledDefault.win,win);
    if(moveNeeded){
      if(!desktopFollow&&dragTimer){clearTimeout(dragTimer);dragTimer=null;}
      expectedPosition=pos;
      traceFollowing('position-requested',win);
      const moving=panel.setPosition(pos.x,pos.y);
      let identityError=null;
      try{
        if(!state.visible&&!menuWindowMatch(win)&&!observation.hiddenMoveRefreshed){
          // Refresh application membership while the native host finishes its
          // hidden-window move/animation. Keep the 400ms cache bound and still
          // re-read the exact foreground window after the move has completed.
          applicationSample=null;
          observation.hiddenMoveRefreshed=true;
          if(!sameApplication(originalTarget,matchTarget(win.pid,win.exePath)))
            throw failure('TARGET_CHANGED','目标应用身份已变化，已隐藏快捷栏');
        }
      }catch(e){identityError=e;}
      // Never leave a native mutation running when hiding after a read error.
      try{await moving;}catch(e){if(!identityError)throw e;logError(e);}
      traceFollowing('positioned',win);
      if(identityError)throw identityError;
    }
    if(!current())return;
    traceFollowing('recheck-before-show',win);
    recheckingSettledFrame=settled&&state.visible&&state.onScreen&&!moveNeeded;
    const fresh=await recheckTarget(win);
    recheckingSettledFrame=false;
    if(!current())return;
    if(!sameScopedWindow(fresh,win)||!sameFollowScene(fresh,win)){
      invalidateFollowTarget('changed-before-show');
      await hideInvalidatedFollow(panel);
      if(fresh)pendingSync=true;
      else retryFollowing();
      return;
    }
    let settledState=null,settledRequest=null;
    if(hostManaged&&!openCodeMenuBinding&&!copyProfile()&&editorModel(originalTarget?.profile)==='opencode'){
      const binding={panel,win:{...win},match:originalTarget,inserter:pasteInserterFor(win,originalTarget.profile,undefined,true)};
      openCodeMenuBinding=binding;
      try{await binding.inserter.prepare();}
      catch(e){
        if(binding===openCodeMenuBinding)revokeOpenCodeMenuEditor(binding,e);
      }
      if(!current()||binding!==openCodeMenuBinding)return;
    }
    if(desktopFollow)warmInsertion(win,originalTarget?.profile);
    if(!state.visible){
      traceFollowing('show-requested',win);
      await showBar(panel);
      traceFollowing('shown',win);
      shownAt=Date.now();
      if(!current())return;
      // WindowServer can expose an inset frame during the native show animation.
      // Require successive matching readbacks. Sample immediately, then at
      // 16ms intervals rather than
      // spending 300ms in deliberate waits even when the native frame is ready.
      // At most 39 samples; native observations add their own execution time.
      let stable=0,previous=null;
      for(let attempt=0;attempt<39&&stable<2;attempt++){
        if(attempt)await System.delay(16);
        if(!current())return;
        const shown=await panel.getState();
        if(!current())return;
        const same=previous&&['x','y','width','height'].every(k=>Math.abs(shown.bounds[k]-previous[k])<=1);
        // A hidden WindowServer animation frame can be shorter than the final
        // toolbar. Accept its final-height center only after matching native
        // frames already prove that exact position; arbitrary drift still fails.
        if(same&&shown.bounds.height!==before.height){
          const centered=placement(win,shown.bounds.height);
          if(Math.abs(shown.bounds.x-centered.x)<=1&&Math.abs(shown.bounds.y-centered.y)<=1){
            pos=centered;expectedPosition=pos;
          }
        }
        stable=shown.visible&&shown.onScreen&&same&&Math.abs(shown.bounds.x-pos.x)<=1&&
          Math.abs(shown.bounds.y-pos.y)<=1?stable+1:0;
        previous=shown.bounds;
      }
      if(stable<2)throw failure('POSITION_UNCONFIRMED','原生窗口显示位置未稳定，已隐藏');
      if(!current())return;
      // The final exact target read below validates the settled geometry too;
      // avoid another identity read immediately before the same final check.
      const sampleRequest=syncRequest,settled=await panel.getState();
      if(!current())return;
      const centered=placement(win,settled.bounds.height);
      if(Math.abs(centered.x-pos.x)>1||Math.abs(centered.y-pos.y)>1){
        pos=centered;expectedPosition=pos;
        await panel.setPosition(pos.x,pos.y);
        if(!current())return;
      }else{settledState=settled;settledRequest=sampleRequest;}
    }else if(rebindVisible){
      await showBar(panel,true);
      if(!current())return;
    }
    const observedRequest=settledState?settledRequest:syncRequest;
    const actual=settledState||await panel.getState();
    if(!current())return;
    if(originalTarget?.profile.scene==='claude-code'){
      const scene=await readFollowScene(()=>current()?
        OpenDeskPromptTargets.inspectClaudeCode({Accessibility,window:win,measure:false}):null);
      if(!current())return;
      if(scene===sceneDeferred)throw failure('SEARCH_INCOMPLETE','上一轮窗口检查尚未结束，已隐藏快捷栏');
      if(!scene||scene.sceneKey!==codeScene?.sceneKey){
        forgetInputTarget();await hideInvalidatedFollow(panel);pendingSync=true;return;
      }
      traceFollowing('scene-confirmed',win);
    }
    traceFollowing('recheck-after-show',win);
    recheckingSettledFrame=settled&&state.visible&&actual.visible&&actual.onScreen&&!moveNeeded&&
      Math.abs(actual.bounds.x-pos.x)<=1&&Math.abs(actual.bounds.y-pos.y)<=1;
    const confirmed=await recheckTarget(win);
    recheckingSettledFrame=false;
    if(!current())return;
    if(!sameScopedWindow(confirmed,win)||!sameFollowScene(confirmed,win)){
      invalidateFollowTarget('changed-after-show');
      await hideInvalidatedFollow(panel);
      if(confirmed)pendingSync=true;
      else retryFollowing();
      return;
    }
    if(!scoped&&supportsExactFollowFocus())exactDisplayConfirmation++;
    const currentPos=placement(win,actual.bounds.height);
    if(Math.abs(currentPos.x-pos.x)>1||Math.abs(currentPos.y-pos.y)>1){pendingSync=true;return;}
    if(!actual.visible||!actual.onScreen||Math.abs(actual.bounds.x-pos.x)>1||Math.abs(actual.bounds.y-pos.y)>1)
      throw failure('POSITION_UNCONFIRMED','快捷栏实际位置未核实，已隐藏');
    const receipt=JSON.stringify({profile:originalTarget.profileId,target:{pid:win.pid,id:win.id,handle:win.handle,
      exePath:win.exePath,x:win.x,y:win.y,width:win.width,height:win.height},
      bar:{hostPid:actual.hostPid,nativeWindowId:actual.nativeWindowId,bounds:{x:actual.bounds.x,y:actual.bounds.y,width:actual.bounds.width,height:actual.bounds.height},visible:actual.visible,onScreen:actual.onScreen}});
    if(receipt!==lastFollowReceipt){
      lastFollowReceipt=receipt;console.log('PROMPT_SHORTCUT_FOLLOW='+receipt);
      console.log('PROMPT_SHORTCUT_TIMING='+JSON.stringify({profile:originalTarget.profileId,startedAt,
        qualifiedMs:qualifiedAt-startedAt,shownMs:shownAt>qualifiedAt?shownAt-startedAt:null,
        confirmedMs:Date.now()-startedAt}));
    }
    failedPositionKey=null;
    sceneVerifiedAt=Date.now();
    sceneVerifiedVersion=sceneRevision;
    menuReveal=false;detachedPanel=null;
    presentedTarget={panel,win:{...win},match:originalTarget,insertion:preparedInsertion,inputEpoch:followEpoch,
      workBuddyDraft:workBuddyLayout?.draft?.key,workBuddyEditor:workBuddyLayout?.editorRef,workBuddySceneRevision};
    traceFollowing('stable',win);
    observeMenuFocus?.(win);
    if(!desktopFollow)warmInsertion(win,originalTarget?.profile);
    cancelFollowRetry();
    // Final native and target readbacks cover requests already queued before
    // this observation. A request arriving during it still gets another pass.
    if(observedRequest===syncRequest)pendingSync=false;
  }catch(e){
    if(!current())return;
    // A read timeout supplies no evidence against an untouched, confirmed
    // frame. The independent foreground guard owns withdrawal on read loss.
    if(e.code==='TIMEOUT'&&recheckingSettledFrame){logError(e);return;}
    presentedTarget=null;
    cancelDrag();
    // A fresh read can recover from a moving window or a bounded native read
    // failure. Do not permanently latch those observations as bad geometry.
    failedPositionKey=['STALE_TARGET','SEARCH_INCOMPLETE','TIMEOUT','COMPOSER_UNAVAILABLE'].includes(e.code)?
      null:positionKey;
    if(e.code!=='COMPOSER_UNAVAILABLE')logError(e);
    if(followHides.get(panel)?.failed)return;
    try{await hideInvalidatedFollow(panel);}catch(hideError){logError(hideError);return;}
    if(desktopFollow&&win&&e.code==='TARGET_TOO_SMALL'&&current())
      spaceLimitedTarget={panel,epoch:targetEpoch};
    if(menuReveal&&current()){
      const hidden=await panel.getState();
      if(current())await showDetached(panel,hidden,current);
    }
  }
}
let syncWork=null;
async function sync(retry=false,sample=null,join=false){
  if(sample?.epoch===followEpoch)queuedFollowSample=sample;
  if(!retry){cancelFollowRetry();followRetryRemaining=2;}
  syncRequest++;
  // Foreground guards keep running, but full scene/placement scans must not
  // queue behind the button's exact editor reads while input is in flight.
  if(copying){pendingSync=true;return;}
  if(syncing){pendingSync=true;return join?syncWork:undefined;}
  syncing=true;
  const observation={hiddenMoveRefreshed:false};
  syncWork=(async()=>{
    do{pendingSync=false;await synchronize(observation);}while(pendingSync&&!stopping&&!copying);
  })();
  try{await syncWork;}finally{syncing=false;syncWork=null;}
}
async function drag(event,epoch){
  const standalone=desktopFollow&&detachedPanel===bar;
  if(!standalone&&(!following||detachedPanel===bar||!originalWin))return;
  if(epoch!==barId||!event?.bounds||stopping)return;
  const b=event.bounds;
  if(!Number.isFinite(b.x)||!Number.isFinite(b.y))return;
  // Ignore programmatic and stale event frames, not every user drag during a
  // blanket time window after following. Read this exact native toolbar back.
  if(!dragReads.size&&expectedPosition&&Math.abs(b.x-expectedPosition.x)<2&&
      Math.abs(b.y-expectedPosition.y)<2)return;
  const panel=bar,target=originalWin,owner=originalTarget;
  if(!panel)return;
  const savesStandalone=desktopFollow&&(standalone||owner?.profile.shareStandaloneDrag===true);
  const bindingEpoch=followEpoch;
  const samePlacement=()=>epoch===barId&&panel===bar&&bindingEpoch===followEpoch&&!stopping&&
    !openingManager&&!calibrating&&(standalone?detachedPanel===panel:
      following&&detachedPanel!==panel&&sameWindow(originalWin,target));
  // Hold follow while reading, but only a verified frame may supersede a
  // pending save. A delayed programmatic receipt must not cancel a user drag.
  const read=++dragReadId;dragReads.set(read,target);
  try{
  const native=await panel.getState();
  if(!dragReads.has(read)||read<=dragAcceptedRead||!samePlacement()||!native.visible||!native.onScreen||
      Math.abs(native.bounds.x-b.x)>1||Math.abs(native.bounds.y-b.y)>1)return;
  dragAcceptedRead=read;
  traceFollowing('toolbar-drag-observed',target,{bounds:{x:b.x,y:b.y}});
  const version=++dragVersion;dragTarget=target;
  if(dragTimer)clearTimeout(dragTimer);dragTimer=null;
  // This verified user frame supersedes the previous programmatic position.
  // Otherwise dragging back there (even before debounce) is ignored forever.
  expectedPosition={x:b.x,y:b.y};
  const position={x:b.x,y:b.y};
  if(savesStandalone)lastDraggedPosition=position;
  const save=async()=>{
    if(saveDrag!==save)return;
    saveDrag=null;
    if(dragTimer)clearTimeout(dragTimer);
    dragTimer=null;
    const relativeCurrent=()=>!standalone&&version===dragVersion&&epoch===barId&&following&&!stopping&&
      !openingManager&&!calibrating&&sameWindow(originalWin,target)&&sameApplication(originalTarget,owner);
    const globalCurrent=()=>savesStandalone&&lastDraggedPosition===position&&!stopping;
    try{
      let base=null;
      if(relativeCurrent()){
        const win=await targetWindow();
        if(relativeCurrent()&&sameWindow(win,target)){
          const state=await bar.getState();
          if(relativeCurrent()&&Math.abs(state.bounds.x-b.x)<=1&&Math.abs(state.bounds.y-b.y)<=1)
            base=placement(win,state.bounds.height,{...data.settings,offsetX:0,offsetY:0},false);
        }
      }
      let includesRelative=false;
      const current=()=>includesRelative?relativeCurrent():globalCurrent()||base!==null&&relativeCurrent();
      if(!current())return;
      const saveGlobal=next=>{if(globalCurrent())next.settings.standalonePosition=position;};
      try{
        await persist(next=>{
          includesRelative=base!==null&&relativeCurrent();
          if(includesRelative)saveOffset(next.settings,owner,Math.round(b.x-base.x),Math.round(b.y-base.y));
          saveGlobal(next);
        },current,true);
      }catch(error){
        if(!includesRelative||!globalCurrent()||relativeCurrent()||!['CANCELED_DRAG','DENIED'].includes(error.code))throw error;
        await persist(saveGlobal,globalCurrent,true);
      }
    }finally{if(version===dragVersion)dragTarget=null;await sync();}
  };
  saveDrag=save;
  dragTimer=setTimeout(()=>{void safe(save)();},160);
  }finally{dragReads.delete(read);}
}
function copyVerified(item,reason='',expectedRevision){
  if(expectedRevision!==undefined&&clipboardRevision()!==expectedRevision)
    throw failure('CLIPBOARD_CHANGED','剪贴板已有新版本');
  clipboard.copy(item.body);
  const revision=expectedRevision===undefined?undefined:clipboardRevision();
  if(clipboard.paste()!==item.body||expectedRevision!==undefined&&
      (revision!==expectedRevision+1||clipboardRevision()!==revision))
    throw failure('CLIPBOARD_CHANGED','剪贴板复制或读回失败；未确认复制成功');
  if(!browserBridge)console.log('CODEX_SHORTCUT_COPIED='+JSON.stringify({id:item.id,length:item.body.length,verified:true,reason,revision}));
  return revision;
}
const copiedForPaste=current=>toast(translate('promptShortcuts.copiedForPaste',
  desktopFollow?'已复制，可手动粘贴':'已复制，可直接粘贴'),'success','',current);
const clipboardCopyUnavailable=()=>toast('未能复制到剪贴板。可在管理器查看词条全文。','warning');
function clipboardRevision(){
  try{
    const revision=clipboard.read?.({formats:[]})?.changeCount;
    return Number.isSafeInteger(revision)&&revision>=0?revision:null;
  }catch(e){logError(e);return null;}
}
function verifiedClipboard(item){
  const revision=clipboardRevision();
  try{
    if(revision!==null&&clipboard.paste()===item.body&&clipboardRevision()===revision)return revision;
  }catch(e){logError(e);}
  return null;
}
async function showUncopiedPrompt(item,protectedPaste=false){
  promptForReview=item.body;
  if(protectedPaste)console.log('PROMPT_SHORTCUT_COPY_SKIPPED=PASTE_PENDING');
  await toast(protectedPaste?'未复制，剪贴板正用于上次粘贴':'未复制，已保留当前剪贴板','info',
    '点击栏顶图标，在「设置」中选取本次全文'+(protectedPaste?'或重新检查原稿。':'。'));
}
async function clipboardFeedbackWhileBlocked(item){
  if(pendingStage?.model==='opencode'){
    await toast(pendingPasteWarning,'warning');return true;
  }
  // A paste may still consume the staged text. Reuse the complete text
  // already on the clipboard without writing or restoring it again.
  const revision=verifiedClipboard(item);
  if(revision!==null){
    // Do not touch the board while the old recipient may still consume it.
    // Settlement must preserve a copy we promised, even on a later gesture.
    if(pendingStage?.model==='codex'&&item.body===pendingStage.item.body)pendingStage.keepRevision=revision;
    console.log('CODEX_SHORTCUT_COPIED='+JSON.stringify({id:item.id,length:item.body.length,verified:true,reason:'EXISTING_TEXT',revision}));
    await copiedForPaste(()=>clipboardRevision()===revision);
    return true;
  }
  if(pendingStage?.model==='codex'){
    await showUncopiedPrompt(item,true);
    return true;
  }
  await clipboardCopyUnavailable();
}
async function copy(id,dispatch=fn=>fn(),fromToolbar=false){
  const item=data.prompts.find(p=>p.id===id&&p.enabled);
  if(!item||writing||copying||pendingToolbarModes||quitPending)return;
  if(desktopFollow&&insertionBlocked){
    await clipboardFeedbackWhileBlocked(item);
    return;
  }
  const initial=desktopFollow?clipboardRevision():undefined;
  if(initial===null){await clipboardCopyUnavailable();return;}
  let revision;
  beginInput();
  try{
    dispatch(()=>{revision=copyVerified(item,'',initial);});
  }finally{endInput();}
  // Slow feedback never holds the clipboard lock or discards the next click.
  if(appMode&&manager&&(await manager.getState()).visible)await message('已复制完整正文 · '+item.body.length+' 字');
  if(windowsManual&&fromToolbar)await toast('已复制「'+(item.name||toolbarLabel(item))+'」','success','在输入框按 Ctrl+V 粘贴');
  else if(fromToolbar||desktopFollow)await copiedForPaste(revision===undefined?undefined:()=>clipboardRevision()===revision);
  else await toast('已复制 · '+(item.name||item.label||label(item.body)), 'success',
    '完整正文 · '+item.body.length+' 字');
  if(!appMode&&demoAd)await notice('ad',demoAd);
}
function insertionAPI(){
  loadModule('insert.js','OpenDeskPromptInsertion');
  return globalThis.OpenDeskPromptInsertion;
}
function insertionScope(){
  const registry=targets();
  return registry.scope||registry.scopes?.length?
    {scope:{pid:originalWin?.pid,exePath:originalWin?.exePath}}:{};
}
function editorModel(profile){
  targets();return OpenDeskPromptTargets.editorPolicy(profile).model;
}
function insertionContext(win,profile){
  const sceneKey=codeScene?.sceneKey;
  return {getTarget:()=>targetWindow(false),recheckDraft:desktopFollow,
    ...(profile?.scene==='claude-code'?{verifyContext:async()=>{
      const scene=await OpenDeskPromptTargets.inspectClaudeCode({Accessibility,window:win,measure:false});
      if(!scene||scene.sceneKey!==sceneKey)throw failure('SCENE_CHANGED','Claude Code 工作区已变化');
    }}:{})};
}
function clearPreparedInsertion(){
  const previous=preparedInsertion;preparedInsertion=null;
  // The retained reference is only for comparing the pending splice. A
  // manager/manual round trip must not throw away that recovery path.
  if(previous&&previous===pendingStage?.entry)return;
  if(previous?.inserter.dispose)void previous.inserter.dispose().catch(logError);
}
function revokeOpenCodeMenuEditor(binding,error=null){
  const previous=binding.inserter;
  binding.inserter=null;binding.error=error;
  if(previous)void previous.dispose().catch(logError);
}
function invalidateOpenCodeMenuBinding(){
  const binding=openCodeMenuBinding;
  if(!binding)return;
  openCodeMenuBinding=null;
  traceFollowing('opencode-binding-released',binding.win);
  revokeOpenCodeMenuEditor(binding);
}
function pasteBinding(win,profile){
  // acceptTarget invalidates the prepared ref only when a new binding passes
  // qualification. The helper also performs its own fresh scene gate.
  return JSON.stringify([win.id,win.pid,win.handle,win.exePath,win.title,win.x,win.y,win.width,win.height,
    applicationPositionKey(originalTarget),profile.id,codeScene?.signature,workBuddyLayout?.draft?.key]);
}
function pasteInserterFor(win,profile,onPhase,pinEditor=false,workBuddyInput){
  const policy=OpenDeskPromptTargets.editorPolicy(profile,codeScene);
  if(!policy.selector&&!policy.discovery)
    throw Object.assign(failure('EDITOR_EVIDENCE_REQUIRED','此应用尚未确认输入区'),{actionState:'not_started'});
  const scope={pid:win.pid,exePath:win.exePath};
  return insertionAPI().createRuntimeInserter({...insertionContext(win,profile),
    getTarget:()=>window.getAppWindow(scope),scope,expectedWindow:{...win},pinEditor,
    editorSelector:policy.selector||{role:'textField'},nativeRole:policy.nativeRole,
    searchDepth:policy.maxDepth,inputMode:'paste',
    inputMethod:workBuddyInput?'paste':desktopFollow?(['codex','opencode'].includes(policy.model)?'auto':'type'):inputMethod,
    editorModel:policy.model,onPhase,...workBuddyInput});
}
function inputBlockedFor(win,profile){
  if(!insertionBlocked)return false;
  // The pending menu paste belongs to another process. A new gesture in
  // another editor may only type. Do not stage, restore or copy text.
  return !(pendingMenuPaste&&win?.pid&&win.exePath&&win.pid!==pendingMenuPaste.pid&&
    win.exePath!==pendingMenuPaste.exePath&&profile?.inputMode==='paste'&&
    ['opencode','claude-code'].includes(editorModel(profile)));
}
// Settlement owns the input lock. Even a superseded stage must be closed
// exactly once to free the Runtime's single temporary clipboard slot.
function settleCodexPaste(stage,reason,replacement=stage.item){
  let restored;
  // Runtime 2.23 also restores a current lease on close. Once consumption
  // is resolved, publish the identical text as a normal copy first. The
  // old restore then only releases its slot; a newer owner always wins.
  if(stage.keepRevision!==undefined){
    try{
      if(stage.isCurrent()){
        if(verifiedClipboard(stage.item)!==stage.keepRevision)return null;
        copyVerified(replacement,'KEEP_CONFIRMED_COPY',stage.keepRevision);
      }
    }catch(e){logError(e);return null;}
  }
  try{restored=stage.release()?'restored':'superseded';}
  catch(e){restored='failed';logError(e);}
  pendingStage=null;pendingMenuPaste=null;insertionBlocked=false;
  if(preparedInsertion===stage.entry)clearPreparedInsertion();
  else if(stage.entry?.inserter.dispose)void stage.entry.inserter.dispose().catch(logError);
  pendingSync=true;
  console.log('PROMPT_SHORTCUT_PASTE_SETTLED='+JSON.stringify({reason,clipboard:restored}));
  return restored==='failed'?'已解除暂停，剪贴板恢复失败，请检查。':'已解除暂停。请重新点选词条。';
}
function canCheckCodexPaste(){
  return pendingStage?.model==='codex'&&!!pendingStage.pid&&typeof pendingStage.release==='function';
}
async function checkCodexPaste(){
  if(!canCheckCodexPaste()||copying||writing||stopping||quitPending||closing||pendingToolbarModes)return '当前无法核对，请稍后再试。';
  const stage=pendingStage;
  beginInput();
  try{
    // The manager has focus. Only the retained ref can prove a late delivery.
    const exited=App.isRunning({pid:stage.pid})===false;
    if(!exited){
      const observed=pendingMenuPaste&&appMode.readPermission()===true&&await stage.entry?.inserter.checkPendingPaste();
      if(!observed||stage!==pendingStage||appMode.readPermission()!==true||stopping||quitPending)
        return '原稿尚未核实，保护已保留。';
    }
    return settleCodexPaste(stage,exited?'recipient-exited':'settings-readback')||'剪贴板仍在保护中，请稍后重新检查。';
  }catch(e){logError(e);return '未能确认上次粘贴已结束，保护已保留。';}
  finally{endInput();if(pendingSync)void sync().catch(logError);}
}
async function reconcileCodexPaste(item,revision,dispatch){
  const stage=pendingStage,target=presentedTarget,epoch=followEpoch,focus=focusRevision,view=viewVersion;
  if(!canCheckCodexPaste()||!target?.match?.profile||editorModel(target.match.profile)!=='codex')return;
  const valid=()=>stage===pendingStage&&target===presentedTarget&&view===viewVersion&&
    target.panel===bar&&target.inputEpoch===epoch&&epoch===followEpoch&&focus===focusRevision&&
    !closing&&!stopping&&!openingManager&&!pendingToolbarModes&&!quitPending&&appMode.readPermission()===true;
  if(!valid())return {cancelled:true};
  beginInput();
  try{
    // Observe A by its own retained reference; independently authorize this
    // gesture against B. Never send input to either window during settlement.
    let observed;
    try{if(pendingMenuPaste)observed=await stage.entry?.inserter.checkPendingPaste();}
    catch(e){logError(e);}
    if(!valid())return {cancelled:true};
    const fresh=await recheckTarget(target.win);
    if(!valid()||!fresh?.isForeground||!sameWindowIdentity(target.win,fresh)||target.win.title!==fresh.title)
      return {cancelled:true};
    if(!observed)return;
    return dispatch(()=>{
      if(!valid())return {cancelled:true};
      const sameDraft=sameWindowIdentity(stage.win,fresh)&&stage.win.title===fresh.title&&item.body===stage.item.body;
      const owned=stage.isCurrent()&&revision!==null&&verifiedClipboard(stage.item)===revision;
      if(owned)stage.keepRevision=revision;
      if(!settleCodexPaste(stage,observed.caretMatches?'late-readback':'late-text',owned?item:stage.item))return;
      return {sameDraft,revision:owned&&verifiedClipboard(item)===revision+1?revision+1:null};
    });
  }catch(e){logError(e);return {cancelled:true};}
  finally{endInput();if(pendingSync)void sync().catch(logError);}
}
function warmInsertion(win,profile){
  if(copying||stopping||inputBlockedFor(win,profile)||profile?.inputMode!=='paste'||hostManaged&&editorModel(profile)==='opencode')return;
  if(desktopFollow&&draftSceneSpec(profile))return;
  const key=pasteBinding(win,profile);
  if(preparedInsertion?.key!==key){
    clearPreparedInsertion();preparedInsertion={key,inserter:pasteInserterFor(win,profile,undefined,desktopFollow)};
  }
  const entry=preparedInsertion;
  if(desktopFollow){
    entry.preparation??=entry.inserter.prepare().then(()=>{entry.ready=true;},e=>{
      if(entry===preparedInsertion)logError(e);
    });
    return;
  }
  if(entry.inserter.prepare)void entry.inserter.prepare().catch(e=>{
    if(preparedInsertion===entry)clearPreparedInsertion();logError(e);
  });
}
async function currentInserter(onPhase,workBuddyInput){
  // A click belongs to the window where this toolbar was last presented.
  // A fresh foreground read may reject that binding, never replace it.
  const epoch=followEpoch,valid=()=>epoch===followEpoch&&!stopping;
  const presented=presentedTarget;
  const expected=following?presented?.win:originalWin;
  const owner=following?presented?.match:originalTarget;
  const matchesIdentity=(win,match)=>sameWindowIdentity(expected,win)&&
    expected.title===win.title&&sameApplication(owner,match);
  const matches=(win,match)=>matchesIdentity(win,match)&&sameWindow(expected,win);
  try{
    if(following&&(!presented||presented.panel!==bar||presented.inputEpoch!==epoch))
      throw failure('NO_CURRENT_TARGET','快捷栏尚未确认目标窗口');
    const current=await targetWindow(false,{presentation:desktopFollow&&editorModel(owner?.profile)==='codex'});
    if(!valid())throw failure('TARGET_CHANGED','窗口跟随状态已变化');
    if(!current)throw failure('NO_CURRENT_TARGET','当前前台没有已确认的目标窗口');
    if(current.isForeground!==true)throw failure('NOT_FOREGROUND','目标窗口已失焦；未激活或输入');
    // targetWindow(false) just matched the foreground bundle and verified
    // its PID and executable against the native window. Enumerating every
    // installed profile again via App.get can block a click for seconds.
    const menuMatch=desktopFollow&&editorModel(owner?.profile)==='codex'&&menuWindowMatch(current);
    const match=menuMatch||matchTarget(current.pid,current.exePath);
    if(!matchesIdentity(current,match)||!matchesIdentity(originalWin,originalTarget)){
      pendingSync=true;
      throw failure('TARGET_CHANGED','快捷栏绑定的窗口或会话已变化；未写入');
    }
    if(!matches(current,match)||!matches(originalWin,originalTarget)){
      pendingSync=true;
      throw failure('LAYOUT_CHANGED','目标窗口的位置或大小已变化；未写入');
    }
    // The presentation stores a copy. Preserve the verified association on
    // that copy so recheckTarget still reads the exact foreground window
    // before a fallback copy without a second global process enumeration.
    if(menuMatch)menuWindowMatches.set(expected,menuWindowMatches.get(current));
    if(desktopFollow&&inputMethod==='paste'&&!workBuddyInput&&editorModel(owner?.profile)!=='codex')
      throw failure('PASTE_UNAVAILABLE','无法确认粘贴的目标及剪贴板结算');
  }catch(e){
    // This phase is entirely read-only; a failed observation must not latch
    // the unknown-input stop intended for a dispatched keyboard operation.
    throw Object.assign(failure(e?.code||'TARGET_UNAVAILABLE',String(e?.message||e)),{actionState:'not_started',phase:'window'});
  }
  // The visible toolbar already has an app-qualified window/scene. Input
  // revalidates that exact window and finds its unique live editor once. Do
  // not repeat qualification, discovery snapshots and find on every click.
  const selectedProfile=originalTarget?.profile;
  if(workBuddyInput&&selectedProfile?.inputMode==='paste'){
    if(!workBuddyInput.editorRef)
      throw Object.assign(failure('EDITOR_BINDING_UNAVAILABLE','快捷栏未绑定可核验的输入区'),{actionState:'not_started'});
    return pasteInserterFor(expected,selectedProfile,onPhase,true,workBuddyInput);
  }
  if(openCodeMenuBinding){
    const binding=openCodeMenuBinding;
    if(binding.error)throw Object.assign(binding.error,{actionState:'not_started'});
    if(!binding.inserter||binding.panel!==bar||!matches(binding.win,binding.match))
      throw Object.assign(failure('SCENE_CHANGED','OpenCode 草稿已变化；请从状态菜单重新打开'),{actionState:'not_started'});
    binding.inserter.setOnPhase(onPhase);return binding.inserter;
  }
  if(desktopFollow){
    const entry=presented?.insertion;
    const model=editorModel(selectedProfile);
    if(entry&&entry===preparedInsertion&&!entry.ready&&['opencode','codex'].includes(model)){
      // A Chromium renderer may publish its composer after the first show.
      // Join preparation or recheck a complete miss before dispatch.
      try{await entry.inserter.prepare();entry.ready=true;}
      catch(e){throw Object.assign(e,{actionState:'not_started',phase:'prepare'});}
      if(!valid())throw Object.assign(failure('TARGET_CHANGED','快捷栏绑定已变化'),{actionState:'not_started'});
    }
    if(!entry?.ready||entry!==preparedInsertion)
      throw Object.assign(failure('EDITOR_BINDING_UNAVAILABLE','快捷栏未绑定可核验的输入区'),{actionState:'not_started'});
    entry.inserter.setOnPhase(onPhase);return entry.inserter;
  }
  if(selectedProfile?.inputMode==='paste'&&originalWin){
    if(preparedInsertion?.key===pasteBinding(originalWin,selectedProfile)){
      preparedInsertion.inserter.setOnPhase?.(onPhase);return preparedInsertion.inserter;
    }
    return pasteInserterFor(originalWin,selectedProfile,onPhase);
  }
  const win=await targetWindow(false);
  if(!win)throw Object.assign(failure('NO_CURRENT_TARGET','当前前台不是已确认的目标或本实例快捷栏'),{actionState:'not_started'});
  // Observation never activates a remembered window. Each click rediscovers
  // its editor; a profile must explicitly select the ordinary input policy.
  if(win.isForeground!==true)throw Object.assign(failure('NOT_FOREGROUND','目标窗口已失焦；未激活或输入'),{actionState:'not_started'});
  if(!matches(win,matchTarget(win.pid,win.exePath)))
    throw Object.assign(failure('TARGET_CHANGED','快捷栏绑定的窗口或会话已变化；未写入'),{actionState:'not_started'});
  if(inserter&&originalTarget?.profile.scene!=='claude-code'&&originalTarget?.profile.inputMode!=='paste')return inserter;
  const profile=originalTarget?.profile,api=insertionAPI();
  if(editorModel(profile)==='codex')return api.createRuntimeInserter({
    inputMode:profile?.inputMode||'strict',editorModel:'codex'});
  const isClaude=profile?.scene==='claude-code';
  const editorSelector=isClaude?codeScene?.editorSelector:profile?.editorSelector;
  const editorDiscovery=isClaude?null:profile?.editorDiscovery;
  if(!editorSelector&&!editorDiscovery)
    throw Object.assign(failure('EDITOR_EVIDENCE_REQUIRED','此应用尚未配置经核验的输入区'),{actionState:'not_started'});
  let measured;
  try{measured=await api.discoverRuntimeEditor({getTarget:targetWindow,...insertionScope(),
    ...(isClaude?{maxDepth:64}:{}),
    ...(editorSelector?{editorSelector}:{editorDiscovery})});}
  catch(e){e.actionState=e.actionState||'not_started';throw e;}
  return api.createRuntimeInserter({...insertionContext(win,profile),...insertionScope(),...measured,
    inputMode:profile?.inputMode||'strict',inputMethod,editorModel:editorModel(profile)});
}
async function insertPrompt(id,dispatch=fn=>fn()){
  const selected=data.prompts.find(p=>p.id===id&&p.enabled);
  if(!selected||writing||copying||pendingToolbarModes||quitPending)return;
  const item={id,body:selected.body},initialClipboardRevision=clipboardRevision();
  promptForReview='';
  if(desktopFollow&&inputBlockedFor(presentedTarget?.win,presentedTarget?.match?.profile)){
    const settled=await reconcileCodexPaste(item,initialClipboardRevision,dispatch);
    if(settled){
      if(settled.cancelled||settled.sameDraft)return;
      if(settled.revision!=null)await copiedForPaste(()=>clipboardRevision()===settled.revision);
      else {
        const current=verifiedClipboard(item);
        if(current!==null&&current===initialClipboardRevision)await copiedForPaste(()=>clipboardRevision()===current);
        else await showUncopiedPrompt(item);
      }
      return;
    }
    console.log('CODEX_SHORTCUT_INSERT='+JSON.stringify({id,status:'blocked',code:'INPUT_BLOCKED',actionState:'unknown'}));
    await clipboardFeedbackWhileBlocked(item);return;
  }
  beginInput();
  const clickEpoch=followEpoch,clickView=viewVersion,clickPanel=bar,clickWindow=presentedTarget?.win||originalWin;
  const clickTarget=presentedTarget,clickFocus=focusRevision;
  const model=desktopFollow&&editorModel(clickTarget?.match?.profile);
  const draftSpec=desktopFollow?draftSceneSpec(clickTarget?.match?.profile):null;
  const workBuddy=Boolean(draftSpec),codex=model==='codex';
  sceneVersion++; // Fence any background scene read already in flight.
  if(syncing)pendingSync=true;
  const startedAt=Date.now();
  const inputPhase=(phase,detail)=>{
    traceLifecycle('input-'+phase);
    console.log('PROMPT_SHORTCUT_INPUT_TIMING='+JSON.stringify({id,phase,...(detail?{detail}:{}),
      startedAt,at:Date.now(),elapsedMs:Date.now()-startedAt}));
  };
  const dispatchCurrent=fn=>dispatch(()=>{
    if(clickEpoch!==followEpoch||clickView!==viewVersion||clickPanel!==bar||stopping||openingManager||pendingToolbarModes||quitPending||
        desktopFollow&&appMode.readPermission()!==true||(workBuddy||codex||model==='opencode')&&!desktopCopyCurrent())
      throw failure('TARGET_CHANGED','快捷栏绑定或授权已变化');
    return fn();
  });
  inputPhase('click');
  const clipboardCurrent=()=>{
    if(initialClipboardRevision===null)return null;
    const revision=clipboardRevision();
    return revision===null?null:revision===initialClipboardRevision;
  };
  let result;
  let staleMenu=false,copied=false,copyError,copyAttempted=false,clipboardChanged=false,copyRevision,workBuddyDraft;
  const matchesClickWindow=win=>(desktopFollow?sameWindowIdentity(clickWindow,win):sameWindow(clickWindow,win))&&
    win.exePath===clickWindow.exePath&&win.title===clickWindow.title;
  const desktopCopyCurrent=()=>clickTarget&&clickTarget===presentedTarget&&clickTarget.panel===bar&&
    clickEpoch===followEpoch&&clickTarget.inputEpoch===clickEpoch&&clickFocus===focusRevision&&sameApplication(clickTarget.match,originalTarget)&&
    data.prompts.some(p=>p.enabled&&p.id===id&&p.body===item.body)&&
    (!workBuddy||clickTarget.workBuddySceneRevision===workBuddySceneRevision&&
      clickTarget.workBuddyEditor===workBuddyLayout?.editorRef);
  const readOriginalWorkBuddyDraft=async()=>{
    const ref=clickTarget.workBuddyEditor;
    if(!ref||!desktopCopyCurrent())throw failure('SCENE_CHANGED',`${draftSpec.label} 草稿绑定已失效`);
    const draft=(await draftSpec.inspect({Accessibility,window:clickWindow,readDraft:true}))?.draft;
    if(!draft||draft.key!==clickTarget.workBuddyDraft)
      throw failure('SCENE_CHANGED',`${draftSpec.label} 草稿已变化`);
    await draftSpec.read(Accessibility,ref,draft,true);
    if(!desktopCopyCurrent())throw failure('SCENE_CHANGED',`${draftSpec.label} 草稿绑定已失效`);
    return draft;
  };
  const copyForPaste=(reason,stageCurrent)=>{
    if(copyAttempted||!matchesClickWindow(originalWin))
      throw failure('TARGET_CHANGED','快捷栏绑定的窗口已变化；未复制');
    copyAttempted=true;
    try{dispatchCurrent(()=>{
      if(desktopFollow&&!desktopCopyCurrent())return;
      let expected=initialClipboardRevision;
      if(stageCurrent){
        if(expected===null||!stageCurrent()||verifiedClipboard(item)!==expected+1||!stageCurrent())return;
        expected++;
      }else{
        const current=clipboardCurrent();
        if(current!==true){clipboardChanged=current===false;return;}
      }
      copyRevision=copyVerified(item,reason,desktopFollow?expected:undefined);copied=true;
    });}
    catch(e){copyError=failure(e?.code||'COPY_FAILED','全文复制未确认：'+String(e?.message||e));}
  };
  const tryCopy=async(receipt,stageCurrent)=>{
    if(insertionBlocked||copyAttempted||codex&&!codexCopyCandidate(receipt))return;
    try{
      if(desktopFollow&&!desktopCopyCurrent())return;
      let fresh;
      if(codex&&supportsExactFollowFocus()&&!targets().scope&&!targets().scopes?.length){
        // The gesture already owns the app identity. Read only that PID and
        // executable, even if the first foreground discovery timed out.
        const scope={pid:clickWindow.pid,exePath:clickWindow.exePath};
        try{fresh=await window.getAppWindow(scope);}
        catch(e){
          if(e?.code!=='TIMEOUT'||!desktopCopyCurrent())throw e;
          fresh=await window.getAppWindow(scope);
        }
        if(!exactMenuWindow(fresh,scope)||ownProcess(scope.pid))return;
      }else fresh=desktopFollow&&clickTarget?await recheckTarget(clickWindow):await targetWindow(false);
      if(fresh?.isForeground!==true||!matchesClickWindow(fresh))return;
      if(workBuddy&&clickTarget.workBuddyEditor){
        const latest=await readOriginalWorkBuddyDraft(),rechecked=await recheckTarget(clickWindow);
        if(rechecked?.isForeground!==true||!matchesClickWindow(rechecked)||
            latest.value!==workBuddyDraft?.value&&(workBuddyDraft||receipt.code!=='LAYOUT_CHANGED'))return;
      }
      copyForPaste(receipt.code,stageCurrent);
    }catch(e){if(workBuddy)pendingSync=true;logError(e);}
  };
  try{
    // A thrown helper result has no reliable action receipt. Never retry input.
    if(!desktopFollow&&insertionBlocked)result={status:'blocked',code:'INPUT_BLOCKED',actionState:'unknown'};
    else try{
      inputPhase('window-start');
      const input=await currentInserter(inputPhase,workBuddy?{
        editorRef:clickTarget.workBuddyEditor,
        verifyContext:async()=>{
          if((await readOriginalWorkBuddyDraft()).value!==workBuddyDraft.value)
            throw failure('DRAFT_CHANGED',`${draftSpec.label} 草稿正文已变化`);
        },
      }:undefined);
      if(workBuddy){
        try{workBuddyDraft=await readOriginalWorkBuddyDraft();}
        catch(error){pendingSync=true;throw Object.assign(error,{actionState:'not_started'});}
      }
      result=await input.insert(item.body,desktopFollow?undefined:()=>copyForPaste('NO_INPUT_FOCUS'),
        dispatchCurrent,!desktopFollow||workBuddy||codex||model==='opencode'?clipboardCurrent:undefined,
        insertionBlocked,codex?tryCopy:undefined);
    }
    catch(e){result={status:e?.actionState==='not_started'?'rejected':'blocked',
      code:e?.code||'INSERT_FAILED',actionState:e?.actionState||'unknown',phase:e?.phase};}
    // A readback never overrides an unknown or contradictory action receipt.
    const confirmed=result?.status==='inserted'&&result.verified===true&&result.actionState==='acknowledged';
    const observed=result?.status==='inserted'&&result.code==='TEXT_OBSERVED'&&
      result.verified===false&&result.actionState==='acknowledged';
    const unverified=result&&(result.verified===undefined||result.verified===false);
    const untouched=result?.status==='rejected'&&unverified&&result.actionState==='not_started';
    const uncertain=result?.status==='blocked'&&unverified&&result.actionState==='unknown';
    if(!confirmed&&!observed&&!untouched&&!uncertain)
      result={status:'blocked',code:'INVALID_RECEIPT',actionState:'unknown'};
    const directUnknown=desktopFollow&&uncertain&&result.clipboardIndependent===true;
    console.log('CODEX_SHORTCUT_INSERT='+JSON.stringify({id,status:result.status,code:result.code,verified:result.verified,
      actionState:result.actionState,phase:result.phase,clipboardRestore:result.clipboardRestore,
      clipboardIndependent:result.clipboardIndependent,nativePhase:result.nativePhase}));
    if(confirmed||observed){
      // Feedback failure cannot change the acknowledged input fact.
    }else if(result.status!=='rejected'&&!directUnknown){
      // An ambiguous dispatch without a known recipient still stops all input.
      insertionBlocked=true;
      if(result.pendingStageCurrent)pendingStage={model,item,isCurrent:result.pendingStageCurrent,
        ...(codex?{pid:clickWindow?.pid,win:clickWindow,entry:clickTarget?.insertion,release:result.releaseStage}:{})};
      pendingMenuPaste=codex&&uncertain&&result.menuPasteAcknowledged===true&&clickWindow?.pid&&clickWindow.exePath?
        {pid:clickWindow.pid,exePath:clickWindow.exePath}:null;
    }else if(openCodeMenuBinding&&['SCENE_CHANGED','STALE_TARGET','TARGET_CHANGED','NO_CURRENT_TARGET','NOT_FOREGROUND'].includes(result.code)){
      staleMenu=true;
      revokeOpenCodeMenuEditor(openCodeMenuBinding);
      if(bar)await bar.hide();
    // A partially typed OpenCode prompt can already contain several lines.
    // Keep the clipboard intact and reconcile only on a fresh gesture.
    }else if(result.code==='LATE_TEXT_CONFIRMED'&&codex){
      // The requested text is already in this draft. Do not invite another paste.
      return;
    }else if(directUnknown&&model!=='opencode'||untouched&&[undefined,'window','prepare','preflight'].includes(result.phase)&&
        (codex||(desktopFollow?desktopCopyableRejections:copyableInputRejections).has(result.code))){
      await tryCopy(result);
    }
    // Keep the validated gesture alive through copy verification. Only
    // the next gesture may use a newly discovered editor.
    if((codex||model==='opencode'&&!openCodeMenuBinding)&&untouched&&result.refreshEditor===true&&desktopCopyCurrent()){
      invalidateFollowTarget(model+'-editor-invalidated');
      pendingSync=true;
      await hideInvalidatedFollow(clickPanel).catch(logError);
    }
  }finally{
    endInput();
    if(pendingSync)void sync().catch(logError);
    else if(!desktopFollow&&originalWin)warmInsertion(originalWin,originalTarget?.profile);
  }
  if(copyError){
    if(!desktopFollow)throw copyError;
    logError(copyError);
    if(codex&&desktopCopyCurrent())promptForReview=item.body;
    return;
  }
  if(result.status==='inserted'&&result.verified===true){
    if(result.clipboardRestore==='failed')await toast('正文已输入，但剪贴板恢复失败；请检查剪贴板。','warning');
    inputPhase('verified');return;
  }
  if(result.status==='inserted'&&result.code==='TEXT_OBSERVED'&&result.verified===false&&result.actionState==='acknowledged'){
    // The draft shows the change. The receipt still records that exact text was not verified.
    if(result.clipboardRestore==='failed')await toast('正文已在草稿中，剪贴板恢复失败。','warning');
    return;
  }
  if(copied){
    await copiedForPaste(copyRevision===undefined?undefined:()=>clipboardRevision()===copyRevision);
    if(demoAd)await notice('ad',demoAd);
    return;
  }
  if(desktopFollow){
    if(insertionBlocked)await clipboardFeedbackWhileBlocked(item);
    else if(codex){
      if(desktopCopyCurrent()&&codexCopyCandidate(result))promptForReview=item.body;
      console.log('PROMPT_SHORTCUT_COPY_SKIPPED='+(clipboardChanged?'CLIPBOARD_CHANGED':result.code));
    }
    return;
  }
  if(staleMenu){await toast('OpenCode 目标已失效；请从状态菜单重新打开快捷栏。','warning');return;}
  if(clipboardChanged||result.code==='CLIPBOARD_CHANGED'&&result.actionState==='not_started'){
    await toast('剪贴板已有新内容，可在管理器中复制提示词。');return;
  }
  const caption=hostManaged&&result.status==='rejected'&&result.code==='PERMISSION_DENIED'?
    '请在 OpenDesk 菜单的「系统权限」中检查辅助功能，授权后回到原窗口再试。':'';
  await toast(result.code==='RESTORE_FAILED'?'剪贴板恢复失败；请检查剪贴板和草稿。':
    insertionBlocked?'结果未确认，先检查草稿；保留剪贴板，不自动重试。':
    result.code==='IME_UNVERIFIABLE'?'请先聚焦目标输入框并结束正在进行的输入法组合。':
    '未写入（'+result.code+'）。可在管理器中手动复制正文。','warning',caption);
}
async function calibrateInsertion(){
  if(calibrating||insertionBlocked)throw failure('INPUT_BLOCKED','写入已停止；请检查现有草稿并使用仅复制');
  if(copyProfile())throw failure('EDITOR_EVIDENCE_REQUIRED','此应用的快捷栏仅复制正文');
  if(editorModel(originalTarget?.profile)==='codex'&&originalTarget?.profile.inputMode!=='paste')
    throw failure('CODEX_EDITOR_UNQUALIFIED','Codex 输入区尚未资格化；可使用「仅复制」');
  const version=++calibrationVersion;viewVersion++;
  calibrating=true;inserter=null;invalidateComposer(true);
  try{
    // Match the script-local helper pattern already used by Flow Runner.
    loadModule('insert.js','OpenDeskPromptInsertion');
    if(manager)await manager.hide();
    if(bar)await bar.hide();
    await toast(originalTarget?.profile.scene==='claude-code'?
      '请切回 Claude Code 页面。4 秒后只读检查，不会输入。':
      '请切回目标应用，将鼠标停在输入框内。4 秒后只读校准，不会输入。');
    await System.delay(4000);
    if(stopping||version!==calibrationVersion)return;
    const api=globalThis.OpenDeskPromptInsertion;
    const win=await targetWindow();
    if(!win)throw failure('NO_CURRENT_TARGET','当前前台没有已确认的目标输入区');
    if(copyProfile())throw failure('EDITOR_EVIDENCE_REQUIRED','此应用的快捷栏仅复制正文');
    if(editorModel(originalTarget?.profile)==='codex'&&originalTarget?.profile.inputMode!=='paste')
      throw failure('CODEX_EDITOR_UNQUALIFIED','目标已切换至尚未资格化的 Codex；未校准输入区');
    const isClaude=originalTarget?.profile.scene==='claude-code',isCodex=editorModel(originalTarget?.profile)==='codex';
    const isDraftScene=Boolean(draftSceneSpec(originalTarget?.profile));
    const measured=isClaude||isCodex||isDraftScene?
      await api.discoverRuntimeEditor({getTarget:targetWindow,...insertionScope(),
        ...(isClaude?{editorSelector:codeScene.editorSelector,maxDepth:64}:{editorDiscovery:originalTarget.profile.editorDiscovery})}):
      await api.calibrateRuntimeEditor({getTarget:targetWindow,...insertionScope()});
    if(stopping||version!==calibrationVersion)return;
    // Code qualification measures its composer on every observation; the
    // generic shallow tracker cannot reach this application's native editor.
    targets();composerTracker=isClaude||isCodex||isDraftScene?null:OpenDeskPromptTargets.createComposerTracker({Accessibility,...measured});
    inserter=api.createRuntimeInserter({...insertionContext(win,originalTarget?.profile),...insertionScope(),...measured,
      inputMode:originalTarget?.profile.inputMode||'strict',inputMethod,editorModel:editorModel(originalTarget?.profile)});copyOnly=false;
    await rebuild();
    await toast(originalTarget?.profile.inputMode==='paste'?
      '已记录输入区。目标框有焦点时才会写入，不会发送。':
      '已记录输入区。严格追加能力不可用；可使用「仅复制」。','warning');
  }catch(e){
    if(manager&&!stopping)await manager.show();
    throw e;
  }finally{calibrating=false;await sync();}
}
function matchesToolbarButton(receipt,expected,reopeningWindowsBar=false){
  // floatingWindow increments the native revision when a click enters and
  // leaves busy state. The binding, content and library generation must still
  // match. Keep exact revisions for staging and reject stale or busy buttons.
  const settledClick=reopeningWindowsBar&&receipt?.busy===false&&!receipt.error&&
    receipt.revision>expected.revision;
  return receipt?.id===expected.id&&receipt.label===expected.label&&receipt.disabled===expected.disabled&&
    receipt.active===false&&receipt.icon?.text===expected.icon.text&&Number.isSafeInteger(receipt.revision)&&
    (expected.revision===undefined||receipt.revision===expected.revision||settledClick);
}
async function activateToolbarItem(item,current,binding){
  if(!acceptsToolbarClick(current)||!barReady||!item||toolbarMode==='hidden')return;
  if(desktopFollow&&(openingManager||followHides.has(bar)||following&&!presentedTarget&&detachedPanel!==bar))return;
  const workBuddyEditor=workBuddyToolbarEditor();
  if(desktopFollow&&(binding.workBuddyEditor!==workBuddyEditor||
      workBuddyEditor!==undefined&&(presentedTarget?.workBuddyEditor??null)!==workBuddyEditor))return;
  const guard=projectionGuard;
  if(coordinator&&(!guard||!coordinator.allowsProjection()||toolbarProjection?.state!=='visible'))return;
  const dispatch=fn=>{
    if(!current()||!barReady||barUpdating||!data.prompts.some(p=>p.enabled&&p.id===item.id&&p.body===item.body))
      throw failure('STALE_PROJECTION','词条已变化');
    if(!guard)return fn();
    return guard.dispatch(()=>{
      if(!current()||!barReady||projectionGuard!==guard||toolbarProjection?.state!=='visible')
        throw failure('STALE_PROJECTION','竖栏发布已失效');
      return fn();
    });
  };
  if(copyProfile()&&following&&detachedPanel!==bar){
    const target=presentedTarget,revision=focusRevision;
    const valid=()=>current()&&barReady&&!barUpdating&&!stopping&&!openingManager&&
      revision===focusRevision&&target===presentedTarget&&target?.panel===bar&&
      target.match?.profile.inputMode==='copy'&&target.inputEpoch===followEpoch;
    if(!valid())return;
    const clipboardAtClick=clipboardRevision();
    if(clipboardAtClick===null)throw failure('CLIPBOARD_UNVERIFIED','暂时无法核验剪贴板版本');
    const matchesForeground=win=>valid()&&win?.isForeground===true&&sameWindowIdentity(target.win,win);
    if(!matchesForeground(await recheckTarget(target.win)))return;
    // AX focus notifications can arrive after a same-process window switch.
    if(!matchesForeground(await recheckTarget(target.win)))return;
    await copy(item.id,fn=>{
      const checked=()=>{
        if(!valid())throw failure('TARGET_CHANGED','快捷栏绑定的窗口已变化');
        if(clipboardRevision()!==clipboardAtClick)
          throw failure('CLIPBOARD_CHANGED','剪贴板已变化，请重新点击以复制提示词');
        return fn();
      };
      return dispatch?dispatch(checked):checked();
    },true);
  }else if(copiesFromToolbar())await copy(item.id,dispatch,true);
  else await insertPrompt(item.id,dispatch);
}
function voiceAction(valid){
  return {label:'语音缓存',icon:'mic.fill',callback:safe(async()=>{
    const button=voiceButton,guard=projectionGuard;
    const visible=()=>valid()&&!stopping&&!pendingToolbarModes&&!quitPending&&!barUpdating&&barReady&&toolbarProjection?.state==='visible'&&
      !openingManager&&button&&voiceButton===button&&button.panel===bar&&!followHides.has(bar)&&
      (!following||presentedTarget||detachedPanel===bar)&&(!coordinator||(guard&&projectionGuard===guard&&coordinator.allowsProjection()));
    if(!voiceClient||!visible())return;
    if(copying||writing||activeInputBarrier||insertionBlocked){await toast('当前输入尚未结束，请先核对草稿。','warning');return;}
    const expected=button.projection?.current();
    if(!expected?.enabled||!expected.count)return;
    beginInput();
    try{
      const result=await voiceClient.copy(expected,()=>visible()&&!pendingToolbarModes&&!quitPending&&!writing&&!activeInputBarrier&&!insertionBlocked);
      if(result.code!=='STALE_PROJECTION')
        await toast(result.ok?'已复制 '+result.count+' 段语音缓存，可手动粘贴':'语音缓存复制未确认，请重新点击。',result.ok?'info':'warning');
    }finally{endInput();await updateVoiceButton();await sync();}
  })};
}
async function updateVoiceButton(){
  const entry=voiceButton;
  if(!entry||stopping||entry.panel!==bar)return;
  if(entry.projection)await entry.projection.update();
}
async function attachVoiceButton(panel,id){
  if(!voiceEnabled)return;
  voiceButton?.projection?.close();
  const entry={panel,id,projection:null};
  voiceButton=entry;
  if(!global.OpenDeskVoiceBufferClient){
    await panel.updateButton(id,{label:'语音缓存 · 未连接',disabled:true,badge:null,active:false});
    return;
  }
  entry.projection=global.OpenDeskVoiceBufferClient.createProjection({
    id,read:()=>voiceClient?.current()??null,
    update:patch=>panel.updateButton(id,patch),
    valid:()=>!stopping&&bar===panel&&voiceButton===entry});
  await updateVoiceButton();
}
function startVoicePolling(){
  if(!voiceClient||stopping||voicePolling)return;
  voicePolling=true;
  const tick=async()=>{
    voiceTimer=null;
    if(stopping||!voicePolling)return;
    try{await voiceClient.refresh();if(voicePolling&&!barUpdating)await updateVoiceButton();}
    finally{if(!stopping&&voicePolling)voiceTimer=setTimeout(()=>{void tick().catch(logError);},voiceClient.current()?.enabled?2000:4000);}
  };
  voiceTimer=setTimeout(()=>{void tick().catch(logError);},0);
}
function stopVoicePolling(){
  voicePolling=false;
  if(voiceTimer!==null)clearTimeout(voiceTimer);
  voiceTimer=null;voiceClient?.stop();voiceButton?.projection?.close();voiceButton=null;
}
function acceptsToolbarClick(valid){
  return valid()&&!barUpdating&&(!windowsManual||toolbarMode==='manual'&&!pendingToolbarModes&&!quitPending&&
    !openingManager&&!followHides.has(bar)&&toolbarProjection?.state!=='hidden_ready');
}
function toolbarLogo(valid){
  return {label:'OpenDesk · 管理提示词与导入',
    icon:{path:File.join(scriptDir,'assets','opendesk-logo.png'),renderingMode:'original'},
    callback:safe(async()=>{if(acceptsToolbarClick(valid))await openFromLogo();})};
}
// The native toolbar permits 82 buttons: 80 prompts and two utility slots.
// In managed mode the second slot is voice in automatic mode, hide in manual.
const toolbarHasHide=()=>windowsManual||dockEntry&&(!voiceEnabled||toolbarMode!=='auto');
const toolbarHasVoice=()=>voiceEnabled&&(!dockEntry||toolbarMode==='auto');
const toolbarHasPages=()=>(windowsManual||toolbarMode==='manual')&&toolbarPageCount>1;
function toolbarPages(valid){
  return [-1,1].map(direction=>({label:direction<0?'上一页提示词':'下一页提示词',
    icon:{text:direction<0?'上页':'下页'},callback:safe(async()=>{
      if(!acceptsToolbarClick(valid)||copying||!toolbarHasPages())return;
      const next=clamp(toolbarPage+direction,0,toolbarPageCount-1);
      if(next===toolbarPage)return;
      toolbarPage=next;
      if(windowsManual)await setToolbarMode('manual',true);
      else await rebuild();
    })}));
}
async function updateToolbarPages(panel,ids){
  await panel.updateButton(ids[0],{disabled:toolbarPage===0});
  await panel.updateButton(ids[1],{disabled:toolbarPage===toolbarPageCount-1});
  toolbarPagerPanel=panel;
}
function manualToolbarCapacity(){
  // Reserve native chrome, the Dock/menu bar and placement margins. Use the
  // smallest display so restoring the independent position cannot overflow.
  const heights=Screen.getDisplays().map(d=>(d.bounds||d).height).filter(h=>Number.isFinite(h)&&h>0);
  const height=heights.length?Math.min(...heights):600;
  return clamp(Math.floor((height-240)/48)-4,1,76);
}
function toolbarItems(items){
  if(!windowsManual&&(!dockEntry||toolbarMode==='auto')){
    toolbarPage=0;toolbarPageCount=1;toolbarPageCapacity=0;
    return items;
  }
  const capacity=toolbarPageCapacity=manualToolbarCapacity();
  toolbarPageCount=Math.max(1,Math.ceil(items.length/capacity));
  toolbarPage=clamp(toolbarPage,0,toolbarPageCount-1);
  return items.slice(toolbarPage*capacity,(toolbarPage+1)*capacity);
}
function toolbarHide(valid){
  return {label:windowsManual?'隐藏快捷栏 · 从 OpenDesk 托盘菜单再次打开':'隐藏快捷栏 · 点 Dock 图标再次显示',icon:{text:'隐藏'},
    callback:safe(async()=>{if(acceptsToolbarClick(valid))await setToolbarMode('hidden');})};
}
async function replaceToolbarButtons(panel,prompts,valid,current){
  const pages=toolbarHasPages();
  const entries=[toolbarLogo(valid),...(toolbarHasHide()?[toolbarHide(valid)]:[]),
    ...(pages?toolbarPages(valid):[]),...prompts];
  if(toolbarHasVoice())entries.push({separator:true},voiceAction(valid));
  const ids=await panel.replaceButtons(entries);
  if(!current())return null;
  if(!Array.isArray(ids)||ids.length!==prompts.length+(toolbarHasVoice()?2:1)+(toolbarHasHide()?1:0)+(pages?2:0))
    throw failure('STALE_PROJECTION','竖栏按钮替换未确认');
  if(toolbarHasVoice())await attachVoiceButton(panel,ids[ids.length-1]);
  if(!toolbarHasVoice()&&voiceButton?.panel===panel){voiceButton.projection?.close();voiceButton=null;}
  toolbarHidePanel=toolbarHasHide()?panel:null;
  const utilityOffset=toolbarHasHide()?2:1;
  if(pages)await updateToolbarPages(panel,ids.slice(utilityOffset,utilityOffset+2));
  else toolbarPagerPanel=null;
  const offset=utilityOffset+(pages?2:0);
  return current()?ids.slice(offset,offset+prompts.length):null;
}
function desktopToolbarTooltip(item,copy){
  const name=Array.from(item.name||toolbarLabel(item)).slice(0,12).join('');
  return name+(copy?' · 复制全文':' · 填写草稿');
}
async function prepareDesktopToolbar(panel,current,rotate){
  const render=toolbarRender;
  if(!desktopFollow||render?.panel!==panel)return;
  const sameRender=()=>panel===bar&&render===toolbarRender;
  const workBuddyEditor=workBuddyToolbarEditor();
  const copy=copiesFromToolbar()||workBuddyEditor===null;
  let buttons=render.buttons.map((button,i)=>barItems[i]?
    {...button,label:desktopToolbarTooltip(barItems[i],copy)}:button);
  if(rotate&&typeof panel.replaceButtons==='function'){
    // Native IDs change atomically, even if observation is superseded while
    // the host responds. Keep that mapping and fence the old target callback.
    barBinding=null;
    const binding={workBuddyEditor};
    const valid=()=>current()&&barBinding===binding;
    const replacements=buttons.map(({label,icon},i)=>({label,icon,
      callback:safe(()=>activateToolbarItem(barItems[i],valid,binding))}));
    const ids=await replaceToolbarButtons(panel,replacements,valid,sameRender);
    if(!ids||!sameRender())return;
    buttons=buttons.map((button,i)=>({...button,id:ids[i],revision:undefined}));
    for(const button of buttons){
      if(!button.disabled)continue;
      const receipt=await panel.updateButton(button.id,{disabled:true});
      if(!sameRender())return;
      button.revision=receipt?.revision;
    }
    toolbarRender={...render,buttons};
    barBinding=binding;
    // A superseded render may have reached native code. A later presentation
    // must replace these buttons with ones owned by its own editor binding.
    publishedButtonBinding=binding;
    return;
  }
  if(buttons.every((button,i)=>button.label===render.buttons[i].label&&button.disabled===render.buttons[i].disabled))return;
  for(const [i,button] of buttons.entries()){
    if(button.label===render.buttons[i].label&&button.disabled===render.buttons[i].disabled)continue;
    const receipt=await panel.updateButton(button.id,{label:button.label,disabled:button.disabled});
    if(!sameRender())return;
    button.revision=receipt?.revision;
  }
  toolbarRender={...render,buttons};
}
async function refreshBar(staging=false,started=null){
  if(stopping)return;
  barUpdating=true;barReady=false;barVersion++;
  let panel=null,epoch=0;
  const current=()=>!stopping&&bar===panel&&barId===epoch;
  try{
    const items=toolbarItems((!coordinator||staging||coordinator.allowsProjection())?data.prompts.filter(p=>p.enabled):[]);
    const count=Math.max(1,items.length);
    const mounted=bar&&bar!==barDeclaration;
    const replace=desktopFollow&&coordinator&&mounted&&typeof bar.replaceButtons==='function';
    // Closing an unshown declaration leaves its fixed Runtime ID reserved.
    // Keep it mutable until first show and stage each hidden revision in place.
    if(mounted&&!replace&&(barItemCount!==count||staging)){
      const previous=bar;
      bar=null;barId++;barReady=false;barItems=[];
      cancelDrag();barHostIdentity=null;expectedPosition=null;
      try{await previous.close();ownedWindows.delete(previous);}
      catch(error){bar=previous;throw error;}
    }
    if(!bar){
      const epoch=++barId;
      // Same native toolbar as examples/custom-ui/quick-replies; its host owns
      // geometry, drag handling and rendering. Height grows with the prompt list.
      bar=new FloatingWindow({title:'OpenDesk · 提示词快捷栏',orientation:'vertical',theme:'dark',
        ...(appMode?{id:foregroundOnly?'promptShortcutBar':appMode.mainId}:{}),alwaysOnTop:true,draggable:true,
        ...(desktopFollow?{tooltipPosition:'left'}:{}),
        position:appMode&&!foregroundOnly&&!following?{mode:'anchor',...detachedPlacement}:{mode:'absolute',x:520,y:240}});
      const ownedBar=bar;
      barDeclaration=ownedBar;
      if(hostManaged)ownedWindows.add(ownedBar);
      barItemCount=0;
      barBinding={};
      const initialBinding=barBinding;
      bar.onError(logError);
      const settings=toolbarLogo(()=>epoch===barId&&barBinding===initialBinding);
      bar.addButton('settings',settings.label,settings.icon,settings.callback);
      if(toolbarHasHide()){
        toolbarHidePanel=bar;
        const hide=toolbarHide(()=>epoch===barId&&barBinding===initialBinding);
        bar.addButton('toolbar-hide',hide.label,hide.icon,hide.callback);
      }
      if(toolbarHasPages()){
        const pages=toolbarPages(()=>epoch===barId&&barBinding===initialBinding);
        for(const [i,entry] of pages.entries())bar.addButton(i?'toolbar-next':'toolbar-prev',entry.label,entry.icon,entry.callback);
        await updateToolbarPages(bar,['toolbar-prev','toolbar-next']);
      }
      bar.on('move',e=>{void drag(e,epoch).catch(logError);});
      bar.on('close',safe(async()=>{
        ownedWindows.delete(ownedBar);
        if(barDeclaration===ownedBar)barDeclaration=null;
        if(voiceButton?.panel===ownedBar){
          voiceButton.projection?.close();voiceButton=null;
        }
        if(stopping||epoch!==barId)return;
        bar=null;barId++;barReady=false;barItems=[];
        if(appMode)return;
        if(hostManaged){if(!manager&&!openingManager)stopping=true;return;}
        // A native close must not leave Events trying to reuse a terminal handle.
        // Keep the existing manager as the recovery/explicit-exit entry.
        await openManager();await message('快捷栏已关闭；保存可恢复，或点击退出');
      }));
    }
    panel=bar;epoch=barId;
    const buttons=[];
    for(let i=0;i<count;i++){
      const p=items[i],short=p?toolbarLabel(p):null;
      const face=(desktopFollow||windowsManual)&&p?.id==='ps_example_next_steps'&&p.name==='下一步'&&p.label==='下一'?p.name:short;
      const copy=copiesFromToolbar();
      let tooltip='暂无启用的提示词，请在管理器中添加或导入';
      if(p&&(desktopFollow||windowsManual)){
        tooltip=desktopToolbarTooltip(p,copy);
      }else if(p){
        const name=Array.from(p.name||short).slice(0,24).join('');
        tooltip=Array.from(name+(copy?' · 点击复制全文 · ':' · 输入到目标框，不发送 · ')+p.body).slice(0,60).join('');
      }
      buttons.push({disabled:!p,active:false,error:null,
        label:tooltip,
        icon:{text:p&&Array.from(face).length<=4?face:(p?String(i+1):'空')},badge:null});
    }
    let ids;
    if(replace){
      await hideForManager();
      if(!current())return;
      const binding={};
      const valid=()=>current()&&barBinding===binding;
      const replacements=buttons.map(({label,icon},i)=>({label,icon,
        callback:safe(()=>activateToolbarItem(items[i],valid,binding))}));
      ids=await replaceToolbarButtons(panel,replacements,valid,current);
      if(!ids||!current())return;
      barBinding=binding;
      barItemCount=count;
    }else{
      // An automatic column may still be an unmounted declaration when the
      // first Dock click changes its utilities. Rebuild that mutable sequence
      // in place, retaining its fixed ID and keeping navigation above prompts.
      if(panel===barDeclaration){
        if(voiceButton?.panel===panel){
          voiceButton.projection?.close();panel.removeButton('voice-buffer');voiceButton=null;
        }
        while(barItemCount>0){panel.removeButton('p'+(--barItemCount));}
        if(toolbarHidePanel===panel){panel.removeButton('toolbar-hide');toolbarHidePanel=null;}
        if(toolbarPagerPanel===panel){
          panel.removeButton('toolbar-prev');panel.removeButton('toolbar-next');toolbarPagerPanel=null;
        }
      }
      if(voiceButton?.panel===panel&&(!toolbarHasVoice()||barItemCount!==count)){
        // Removing the last button also removes its adjacent separator.
        voiceButton.projection?.close();
        panel.removeButton('voice-buffer');
        voiceButton=null;
      }
      while(barItemCount>count){
        panel.removeButton('p'+(barItemCount-1));
        barItemCount--;
      }
      const binding=barBinding;
      const valid=()=>current()&&barBinding===binding;
      if(toolbarHidePanel===panel&&!toolbarHasHide()){
        await panel.removeButton('toolbar-hide');toolbarHidePanel=null;
      }
      if(toolbarHasHide()&&toolbarHidePanel!==panel){
        const hide=toolbarHide(valid);panel.addButton('toolbar-hide',hide.label,hide.icon,hide.callback);toolbarHidePanel=panel;
      }
      if(toolbarPagerPanel===panel&&!toolbarHasPages()){
        await panel.removeButton('toolbar-prev');await panel.removeButton('toolbar-next');toolbarPagerPanel=null;
      }
      if(toolbarHasPages()){
        if(toolbarPagerPanel!==panel){
          for(const [i,entry] of toolbarPages(valid).entries())panel.addButton(i?'toolbar-next':'toolbar-prev',entry.label,entry.icon,entry.callback);
        }
        await updateToolbarPages(panel,['toolbar-prev','toolbar-next']);
      }
      for(let i=barItemCount;i<count;i++){
        panel.addButton('p'+i,'暂无提示词',{text:'空'},safe(()=>activateToolbarItem(barItems[i],valid,binding)));
        barItemCount++;
      }
      if(toolbarHasVoice()&&voiceButton?.panel!==panel){
        const voice=voiceAction(valid);
        panel.addSeparator('voice-divider');
        panel.addButton('voice-buffer',voice.label,voice.icon,voice.callback);
        await attachVoiceButton(panel,'voice-buffer');
        if(!current())return;
      }
      ids=buttons.map((_,i)=>'p'+i);
    }
    for(const [i,patch] of buttons.entries()){
      const id=ids[i];
      if(replace&&!patch.disabled){
        // Replacement already installs these defaults and fresh IDs. The
        // visible projection still checks each button against native state.
        buttons[i]={id,...patch};
        continue;
      }
      const receipt=await panel.updateButton(id,patch);
      if(!current())return;
      if(staging&&!matchesToolbarButton(receipt,{id,...patch}))throw failure('STALE_PROJECTION','竖栏按钮更新未确认');
      buttons[i]={id,...patch,revision:receipt?.revision};
    }
    barItems=items;failedPositionKey=null;
    if(staging){
      const state=await panel.getState();
      if(state.visible||state.onScreen||!current())throw failure('STALE_PROJECTION','新竖栏未能离屏准备');
      const revision=data.revision;
      const generation=++toolbarGeneration;
      toolbarRender={panel,revision,generation,buttons,started};
      return async guard=>{
        if(!current())throw failure('STALE_PROJECTION','竖栏已更换');
        projectionGuard=guard;barReady=true;
        if(dragTarget||dragReads.size)cancelDrag();
        await sync(false,null,true);
        if(!current()||!barReady||projectionGuard!==guard)throw failure('STALE_PROJECTION','竖栏发布未确认');
        const state=await panel.getState();
        if(!current()||state.visible!==state.onScreen)throw failure('STALE_PROJECTION','竖栏当前状态未确认');
        if(!state.visible){
          toolbarProjection={state:'hidden_ready',appliedRevision:revision,generation,
            windowId:state.nativeWindowId||null,latencyMs:null};
          if(toolbarRender?.panel===panel)toolbarRender={...toolbarRender,started:null};
        }
        else if(toolbarProjection?.generation!==generation)throw failure('STALE_PROJECTION','竖栏没有匹配显示回执');
      };
    }
    if(toolbarRender?.panel===panel)toolbarRender={...toolbarRender,buttons};
    barReady=true;
  }catch(e){
    if(panel&&!current())return; // Native close invalidates an in-flight refresh.
    if(panel){
      try{await panel.hide();}catch(hideError){
        if(!current())return;
        logError(hideError); // Keep the original update error as the failure.
      }
      if(!current())return;
    }
    throw e;
  }finally{barUpdating=false;}
  await sync();
}
function rebuild(staging=false,started=null){
  const next=barRefresh.then(()=>refreshBar(staging,started));
  barRefresh=next.catch(()=>{});
  return next;
}
async function confirmDiscard(){
  if(writing)throw failure('BUSY','保存尚未完成，请稍候');
  const version=editVersion,id=editId;
  const accepted=!editDirty || await Dialog.confirm({title:translate('promptShortcuts.unsavedTitle','未保存修改'),
    message:translate('promptShortcuts.discardMessage','放弃本次未保存的编辑？'),
    confirmText:translate('promptShortcuts.discard','放弃'),
    cancelText:translate('promptShortcuts.keepEditing','继续编辑'),defaultAction:'cancel'});
  return accepted&&version===editVersion&&id===editId;
}
async function closeToolWindows(){
  stopVoicePolling();
  invalidateOpenCodeMenuBinding();
  if(!hostManaged){if(bar)await bar.close();await ui.closeAll();return;}
  const results=await Promise.allSettled([...ownedWindows].map(async panel=>{
    await panel.close();ownedWindows.delete(panel);
  }));
  const failed=results.find(result=>result.status==='rejected');
  if(failed)throw failed.reason;
}
async function closeEditor(panel,quit=false){
  if(closing)return;closing=true;
  let previous=null,completed=false;
  const controls=['body','label','name','enabled','bundleId','backup','save','close','quit'];
  try{
    if(!(await confirmDiscard()))return;
    const version=editVersion,id=editId;
    await Promise.all(controls.map(key=>panel.control(key).update({disabled:true})));
    if(manager!==panel||editVersion!==version||editId!==id)return;
    // Keep the in-memory draft until the clean checkpoint is confirmed. Native
    // input already in flight still advances editVersion and cancels closing.
    const discarded=discardCheckpoint();
    await checkpointRecovery(discarded);
    if(manager!==panel||editVersion!==version||editId!==id){await checkpointRecovery();return;}
    previous={draft,editDirty,resolution};editDirty=false;draft=null;
    if(discarded.resolution===null)resolution=null;
    if(quit){
      stopping=true;invalidateComposer(true);for(const s of subscribers)s.unsubscribe();subscribers=[];
      if(dragTimer)clearTimeout(dragTimer);
      await closeNotices();await closeToolWindows();
    }else await panel.close();
    completed=true;
  }finally{
    try{if(!completed){
      if(previous&&draft===null){draft=previous.draft;editDirty=previous.editDirty;resolution=previous.resolution;}
      if(manager===panel){
        await Promise.all(controls.map(key=>panel.control(key).update({disabled:false})));
        await checkpointRecovery();
      }
    }}finally{closing=false;}
  }
  return completed;
}
async function message(s){if(manager)await manager.control('status').update({text:String(s).slice(0,250)});}
const sameTargetIdentity=(a,b)=>a&&b&&['id','pid','handle','exePath','width','height'].every(k=>a[k]===b[k]);
let translating=false,nextTranslation=null;
function queueFollowTranslation(win,epoch,active){
  if(openCodeMenuBinding||syncing||copying||!bar||!barReady||barUpdating||openingManager||calibrating||composerTracker||
      !originalTarget||!sameTargetIdentity(originalWin,win)||
      draftSceneSpec(originalTarget?.profile)&&originalWin.title!==win.title||!translating&&sameWindow(originalWin,win))return false;
  nextTranslation={win,epoch,active};
  if(translating)return true;
  translating=true;
  void (async()=>{
    try{
      while(nextTranslation){
        const sample=nextTranslation;nextTranslation=null;
        const valid=()=>sample.active()&&sample.epoch===followEpoch;
        if(!valid())continue;
        let translated=false;
        try{translated=await translateFollowing(sample.win,valid);}catch(e){logError(e);}
        if(!valid()||nextTranslation||syncing)continue;
        // Translation uses the last measured relative layout. Refresh an
        // aging Code scene separately from the first movement of the frame.
        if(!translated||originalTarget?.profile.scene==='claude-code'&&Date.now()-sceneVerifiedAt>=1000)
          void sync(false,sample).catch(logError);
      }
    }finally{translating=false;}
  })().catch(logError);
  return true;
}
async function translateFollowing(win,valid){
  // Reuse only relative layout of an already visible, qualified scene
  // during a pure translation. Activation, resize, missing/closed toolbar and
  // scene invalidation always take the full qualification path.
  if(openCodeMenuBinding||syncing||copying||!bar||!barReady||barUpdating||openingManager||calibrating||composerTracker||
      !originalTarget||!sameTargetIdentity(originalWin,win)||
      draftSceneSpec(originalTarget?.profile)&&originalWin.title!==win.title)return false;
  const panel=bar,epoch=barId,version=barVersion,view=viewVersion,targetEpoch=followEpoch,sceneRevision=sceneVersion,match=originalTarget;
  const current=()=>valid()&&panel===bar&&epoch===barId&&version===barVersion&&view===viewVersion&&
    targetEpoch===followEpoch&&sceneRevision===sceneVersion&&!syncing&&!copying&&!stopping&&!openingManager&&!calibrating;
  const state=await panel.getState();if(!current()||!state.visible||!state.onScreen)return false;
  if(manager&&(await manager.getState()).visible)return false;
  if(!current())return false;
  const scene=codeScene?{...codeScene,window:{...win}}:null;
  const pos=placement(win,state.bounds.height,targetOffset(match),true,scene);
  cancelDrag();expectedPosition=pos;
  const move={panel,request:panel.setPosition(pos.x,pos.y)};
  translationMove=move;
  try{await move.request;}finally{if(translationMove===move)translationMove=null;}
  if(!current())return false;
  const fresh=await recheckTarget(win);if(!current())return false;
  if(!sameTargetIdentity(fresh,win))return false;
  const actual=await panel.getState();if(!current())return false;
  if(!actual.visible||!actual.onScreen||Math.abs(actual.bounds.x-pos.x)>1||Math.abs(actual.bounds.y-pos.y)>1)return false;
  // Geometry may continue changing while the exact read runs. This frame was
  // never hidden/re-shown; the next merged guard consumes the newer position.
  if(targets().scope||targets().scopes?.length)scopedObserved={...win};
  else defaultObserved={...win};
  acceptTarget(win,match,scene,workBuddyLayout);
  if(desktopFollow)warmInsertion(win,match.profile);
  presentedTarget={panel,win:{...win},match,insertion:preparedInsertion,inputEpoch:followEpoch,
    workBuddyDraft:workBuddyLayout?.draft?.key,workBuddyEditor:workBuddyLayout?.editorRef,workBuddySceneRevision};
  traceFollowing('translated',win);
  return true;
}
async function setFollowing(value){
  invalidateOpenCodeMenuBinding();
  followEpoch++;scopedObserved=null;defaultObserved=null;queuedFollowSample=null;nextTranslation=null;
  expiredScopes.clear();watchedScopes.clear();
  cancelFollowScene?.();forgetInputTarget();
  presentedTarget=null;
  sceneVersion++;
  cancelDrag();cancelFollowRetry();invalidateComposer();applicationSample=null;
  for(const s of subscribers)s.unsubscribe();subscribers=[];
  following=false;
  if(value===true){
    // Re-enabling is the explicit exact-scope reload boundary after a target
    // restart/configuration update; never silently follow a recycled PID.
    targetRegistry=null;
    try{targets();}catch(e){if(bar)await bar.hide();throw e;}
    following=true;
  }
  if(following&&(targets().scope||targets().scopes?.length)){
    let timer=null,due=Infinity,closed=false,reading=false,wakeDelay=Infinity,motionUntil=0;
    let checkingHostState=false;
    const foreground=makeFollowForegroundReader(600);
    const sceneDirty=()=>sceneVersion!==sceneVerifiedVersion;
    const current=epoch=>!closed&&!stopping&&following&&epoch===followEpoch;
    const loseTarget=()=>{
      scopedObserved=null;invalidateFollowTarget();
      void hideInvalidatedFollow(bar).catch(logError);
    };
    async function checkHostState(panel,win,epoch){
      checkingHostState=true;
      try{
        const state=await panel.getState();
        if(current(epoch)&&panel===bar&&!syncing&&!state.visible)
          void sync(false,{win,epoch}).catch(logError);
      }catch(e){
        if(current(epoch)&&panel===bar){loseTarget();logError(e);}
      }finally{checkingHostState=false;}
    }
    const poll=(delay=250)=>{
      if(closed||stopping||!following)return;
      if(reading){wakeDelay=Math.min(wakeDelay,delay);return;}
      const nextDue=Date.now()+delay;
      if(due<=nextDue)return;
      if(timer!==null)clearTimeout(timer);
      due=nextDue;
      timer=setTimeout(async()=>{
      timer=null;due=Infinity;
      if(closed||stopping||!following)return;
      reading=true;
      // Keep the foreground/geometry guard running while a full scene read is
      // pending. It does no tree inspection or input qualification. A changed
      // lifetime invalidates late reads before hiding, moving or saving.
      const observedEpoch=followEpoch;
      try{
        const win=await foreground.read(()=>{
          if(current(observedEpoch)&&scopedObserved)loseTarget();
        });
        if(win===foregroundUnavailable)return;
        traceFollowing('guard-confirmed',win);
        if(!current(observedEpoch))return;
        if(!sceneDirty()&&queueFollowTranslation(win,observedEpoch,()=>!closed&&following)){
          motionUntil=Date.now()+250;return;
        }
        if(!current(observedEpoch))return;
        const changed=observeScopedWindow(win);
        const acceptedEpoch=followEpoch;
        if(changed){
          // Placement waits for the pending hide. Keep scheduling foreground
          // reads even if the host delays its hide or getState response.
          void hideInvalidatedFollow(bar).catch(logError);
          void sync(false,{win,epoch:acceptedEpoch}).catch(logError);
          return;
        }
        if(syncing||!win)return;
        // Periodic scene review covers an in-window Code -> Cowork transition
        // even without a corresponding app notification.
        const profile=targets().matchPid(win.pid)?.profile;
        const sceneDue=(profile?.scene==='claude-code'||Boolean(draftSceneSpec(profile)))&&Date.now()-sceneVerifiedAt>=1000;
        if(sceneDue||sceneDirty())void sync(false,{win,epoch:acceptedEpoch}).catch(logError);
        else if(bar&&!checkingHostState)void checkHostState(bar,win,acceptedEpoch);
      }catch(e){
        if(current(observedEpoch)){loseTarget();logError(e);}
      }
      finally{
        reading=false;
        const delay=Math.min(wakeDelay,Date.now()<motionUntil?33:250);wakeDelay=Infinity;
        if(!closed&&!stopping&&following)poll(delay);
      }
    },delay);};
    subscribers.push({unsubscribe(){
      closed=true;
      if(timer!==null)clearTimeout(timer);timer=null;
      foreground.close();
    }});
    const scopes=targets().scopes?.length?targets().scopes:[targets().scope];
    for(const scope of scopes){
      try{
        // The native subscription pins the process birth identity even if
        // individual AX notifications are unsupported. A bare scoped read
        // validates PID and path, but cannot distinguish a recycled process.
        if(typeof window.watchAppWindow!=='function')throw failure('NOT_SUPPORTED','窗口跟随缺少进程生命周期监听');
        let lastSequence=0;
        const subscription=window.watchAppWindow({pid:scope.pid,exePath:scope.exePath},event=>{
          if(closed||stopping||!following||ownProcess(scope.pid))return;
          if(Number.isSafeInteger(event.sequence)){
            if(event.sequence<=lastSequence)return;
            lastSequence=event.sequence;
          }
          const reasons=event.reasons||[event.reason];
          if(reasons.includes('target-invalidated')||reasons.includes('app-terminated-changed'))
            expiredScopes.add(scope.pid);
          traceFollowing('native-hint',{pid:scope.pid},{reasons,active:event.active,
            nativeMonotonicMs:event.monotonicMs,sequence:event.sequence});
          const activation=reasons.includes('app-active-changed')||reasons.includes('app-activated');
          const initial=reasons.every(r=>['subscribed','capabilities-changed'].includes(r));
          const owner=originalWin?.pid||scopedObserved?.pid;
          // A floating nonactivating bar can sit above the still-foreground
          // target. Focus/layout notifications from clicking either surface do
          // not prove loss of that target; never turn them into hide/show.
          const repeatedActivation=event.active===true&&owner===scope.pid&&
            reasons.every(r=>r==='app-active-changed'||r==='app-activated'||r==='capabilities-changed');
          const translation=reasons.every(r=>r==='window-moved');
          // Registration status and duplicate activity do not invalidate the
          // target. A fresh query already running covers them; queuing another
          // scan here would delay the scene/presentation checks behind it.
          if((initial||repeatedActivation)&&reading)return;
          if(!initial&&!repeatedActivation&&!translation){
            if(owner===scope.pid||activation&&event.active===true){
              // Preserve a coalesced loss even if the last active hint is true.
              // Fresh window identity/geometry reads handle soft focus/resize
              // changes before scene qualification. Each hint fences old reads,
              // including Code trees that finish after an in-window page change.
              const lost=event.active===false||reasons.some(r=>['app-deactivated',
                'target-invalidated','app-terminated-changed','window-destroyed'].includes(r))||
                activation&&event.active===true&&owner!==scope.pid;
              if(lost||activation||reasons.some(r=>r==='focused-window-changed'||r==='main-window-changed'))
                focusRevision++;
              if(draftSceneSpec(originalTarget?.profile)&&reasons.includes('focused-ui-element-changed'))
                workBuddySceneRevision++;
              sceneVersion++;cancelFollowScene?.();cancelDrag();
              if(lost){
                scopedObserved=null;invalidateFollowTarget();
                void hideInvalidatedFollow(bar).catch(logError);
              }
              if(syncing)pendingSync=true;
            }
          }
          poll(reasons.every(r=>r==='window-moved'||r==='window-resized')?16:0);
        });
        subscribers.push(typeof subscription==='function'?{unsubscribe:subscription}:subscription);
        watchedScopes.add(scope.pid);
        console.log('PROMPT_SHORTCUT_WATCH='+JSON.stringify({pid:scope.pid,capabilities:subscription.capabilities}));
      }catch(e){
        console.log('PROMPT_SHORTCUT_WATCH='+JSON.stringify({pid:scope.pid,backend:'disabled',code:e.code||'BACKEND_FAILED'}));
      }
    }
    poll();
  }else if(following){
    let closed=false,reading=false,queued=false,translationOnly=true,guardOnly=true;
    let guardTimer=null,watched=null,lastScenePollAt=-Infinity;
    let missedForeground=null;
    // macOS exact reads include two native foreground round trips and can
    // briefly queue behind placement or editor reads. Retain a hard deadline
    // while allowing that path to settle without hiding a verified frame.
    const foreground=makeFollowForegroundReader(supportsExactFollowFocus()?1000:400,
      ()=>{void observeEvent('guard').catch(logError);});
    const active=()=>!closed&&!stopping&&following;
    function expireForeground(epoch,revision,displayConfirmation,type){
      if(!active()||epoch!==followEpoch||revision!==focusRevision||displayConfirmation!==exactDisplayConfirmation)return;
      traceFollowing('foreground-observation-timeout',defaultObserved,{type});
      // A deadline or backend timeout doesn't identify a different window.
      // Exact bundle monitoring gets one replacement read. A second miss
      // withdraws the frame. Confirmed loss bypasses this allowance.
      if(supportsBundleFollow()&&(missedForeground?.epoch!==epoch||missedForeground.displayConfirmation!==displayConfirmation)){
        missedForeground={epoch,displayConfirmation};return;
      }
      // Input has independent window and editor checks. The background
      // deadline alone must not dispose its live readback reference.
      if(desktopFollow&&copying){pendingSync=true;return;}
      if(observeDefaultWindow(null,'foreground-timeout'))
        void hideInvalidatedFollow(bar).catch(logError);
    }
    if(supportsExactFollowFocus()&&typeof window.watchAppWindow==='function')observeMenuFocus=win=>{
      if(!active()||(watched?.pid===win.pid&&watched.exePath===win.exePath))return;
      watched?.subscription?.unsubscribe();
      const entry={pid:win.pid,exePath:win.exePath,claude:originalTarget?.profile.scene==='claude-code',
        workBuddy:Boolean(draftSceneSpec(originalTarget?.profile)),subscription:null};
      watched=entry;
      try{
        entry.subscription=window.watchAppWindow({pid:entry.pid,exePath:entry.exePath},hint=>{
          if(!active()||watched!==entry)return;
          const reasons=hint.reasons||[hint.reason];
          // The first active sample follows the already-confirmed foreground
          // check. Preserve any coalesced transition or loss in that sample.
          if(entry.workBuddy&&hint.active===true&&reasons.includes('subscribed')&&
              reasons.every(r=>['subscribed','capabilities-changed','app-active-changed','app-activated'].includes(r)))return;
          const terminated=reasons.includes('app-terminated-changed')||reasons.includes('target-invalidated');
          const destroyed=reasons.includes('window-destroyed');
          const lost=terminated||destroyed;
          const deactivated=reasons.includes('app-deactivated')||
            hint.active===false&&reasons.includes('app-active-changed');
          const focus=reasons.some(r=>r==='focused-window-changed'||r==='main-window-changed');
          const editorFocus=reasons.includes('focused-ui-element-changed');
          const scene=(entry.claude||entry.workBuddy)&&(editorFocus||reasons.includes('layout-changed'));
          if(entry.workBuddy&&editorFocus)workBuddySceneRevision++;
          const moved=reasons.includes('window-moved'),resized=reasons.includes('window-resized');
          const activation=reasons.some(r=>r==='app-active-changed'||r==='app-activated');
          if(!lost&&!deactivated&&!focus&&!scene&&!activation&&!moved&&!resized)return;
          traceFollowing('menu-native-hint',{pid:entry.pid},{reasons});
          const focusChanged=lost||deactivated||focus||activation;
          if(focusChanged){focusRevision++;queuedFollowSample=null;}
          if(terminated){
            watched=null;applicationSample=null;
            entry.subscription?.unsubscribe();
          }
          if((focusChanged||scene)&&(defaultObserved||originalWin)?.pid===entry.pid){
            if(terminated){
              defaultObserved=null;
              invalidateFollowTarget('native-process-invalidated');
              void hideInvalidatedFollow(bar).catch(logError);
            }else{
              // These hints can arrive after reactivation or a same-process
              // window switch. Re-read AX before changing the visible frame.
              if(destroyed){
                // The backend supplies no destroyed-window ID. Revoke clicks
                // now and let the fresh read decide whether to withdraw the bar.
                followEpoch++;cancelDrag();forgetInputTarget();invalidateOpenCodeMenuBinding();
              }
              sceneVersion++;cancelFollowScene?.();
            }
          }
          // Keep the native callback slot free for another loss hint while
          // the foreground read is pending. observeEvent merges those reads.
          const type=focusChanged||scene?'native-focus':resized?'window.resized':'window.moved';
          void observeEvent(type).catch(logError);
        });
      }catch(e){logError(e);}
    };
    const armGuard=()=>{
      if(!active()||guardTimer!==null)return;
      guardTimer=setTimeout(async()=>{
        guardTimer=null;
        if(!active())return;
        // Events only emits a focused key when one exists. Recheck while
        // hidden as well so a missing or delayed key cannot strand the bar.
        armGuard();
        await observeEvent('guard');
      },250);
    };
    async function observeEvent(type){
      if(!active())return;
      traceFollowing('events-hint',null,{type});
      if(type==='app.launched'||type==='app.terminated'||type==='window.closed')applicationSample=null;
      translationOnly=translationOnly&&(type==='window.moved'||type==='guard');
      guardOnly=guardOnly&&type==='guard';
      queued=true;
      if(reading)return;
      reading=true;
      try{
        while(queued&&active()){
          const translate=translationOnly,onlyGuard=guardOnly,epoch=followEpoch,revision=focusRevision;
          const displayConfirmation=exactDisplayConfirmation;
          translationOnly=true;guardOnly=true;queued=false;
          let win;
          try{win=await foreground.read(()=>expireForeground(epoch,revision,displayConfirmation,type),onlyGuard);}
          catch(e){
            logError(e);
            if(supportsBundleFollow()&&e.code==='TIMEOUT'){expireForeground(epoch,revision,displayConfirmation,type);continue;}
            win=null;
          }
          if(win===foregroundUnavailable)continue;
          traceFollowing('guard-confirmed',win);
          if(!active()||epoch!==followEpoch||revision!==focusRevision)continue;
          if(displayConfirmation!==exactDisplayConfirmation){
            // An observation started before a newer exact display check
            // cannot invalidate that frame. Re-observe a conflicting result.
            if(!sameScopedWindow(win,defaultObserved||originalWin)||!sameFollowScene(win,defaultObserved||originalWin)){
              queued=true;
              translationOnly=translationOnly&&translate;
              guardOnly=guardOnly&&onlyGuard;
            }
            continue;
          }
          missedForeground=null;
          const previous=defaultObserved||originalWin;
          const changed=observeDefaultWindow(win);
          if(changed)void hideInvalidatedFollow(bar).catch(logError);
          const acceptedEpoch=followEpoch;
          const current=()=>active()&&acceptedEpoch===followEpoch;
          if(!current())continue;
          const titleDirty=Boolean(draftSceneSpec(originalTarget?.profile))&&previous?.title!==win?.title;
          const dirty=(watched?.claude||watched?.workBuddy)&&watched.pid===win?.pid&&(sceneVersion!==sceneVerifiedVersion||titleDirty);
          if(translate&&!dirty&&queueFollowTranslation(win,acceptedEpoch,active))continue;
          if(onlyGuard&&!changed&&!dirty&&syncing)continue;
          if(onlyGuard&&!changed&&!dirty&&(!win||presentedTarget?.inputEpoch===acceptedEpoch&&sameScopedWindow(win,previous))){
            // Some in-window page changes produce no AX notification. Bound
            // the fallback even when the last scene read found no Code page.
            if(!win||!supportsExactFollowFocus()||syncing||copying)continue;
            const now=Date.now();
            if(now-Math.max(sceneVerifiedAt,lastScenePollAt)<1000)continue;
            const match=menuWindowMatch(win)||matchTarget(win.pid,win.exePath);
            if(match?.profile.scene!=='claude-code'&&!draftSceneSpec(match?.profile))continue;
            lastScenePollAt=now;
          }
          if(current())void sync(false,{win,epoch:acceptedEpoch}).catch(logError);
        }
      }finally{reading=false;}
    }
    subscribers.push({unsubscribe(){
      closed=true;
      if(guardTimer!==null)clearTimeout(guardTimer);
      foreground.close();
      watched?.subscription?.unsubscribe();observeMenuFocus=null;
    }});
    // The bundle route uses the per-app watcher and independent exact guard.
    // Subscribing to global window events would enumerate every window via
    // System Events, including our own surfaces, on every backend poll.
    const types=['display.changed'];
    if(!supportsBundleFollow()||!targets().canMatchBundle(data.settings.appBundleId))
      types.push('window.focused','window.moved','window.resized','window.closed','window.created','app.launched','app.terminated');
    for(const type of types)
      subscribers.push(Events.on(type,()=>observeEvent(type).catch(logError)));
    armGuard();
  }
  else originalWin=null;
  await sync();
  if(manager&&!appMode){
    await manager.control('follow').update({text:following?'关闭窗口跟随':'开启窗口跟随'});
    await message(following?'已开启跟随；切回配置的目标应用后显示快捷栏':'独立复制模式；拖动顶部可移动快捷栏');
  }
}
async function setDesktopFollowing(enabled){
  if(toolbarMode!=='auto')return;
  if(enabled===following)return;
  await setFollowing(enabled);
  if(!coordinator||coordinator.allowsProjection())await rebuild();
}
function setToolbarMode(mode,pageChanged=false){
  if(!(dockEntry||windowsManual)||stopping||closing||quitPending)return Promise.resolve();
  // Fence new input immediately; let any already dispatched gesture settle.
  pendingToolbarModes++;
  managerReturnWindow=null;
  const next=toolbarModeChange.then(async()=>{
    if(stopping||closing||quitPending||editorExit||editorSwitch)return;
    // Keep the Dock intent pending until earlier UI/input work has settled.
    // Revoking a live insertion here would discard its readback protection.
    while(openingManager||copying){
      if(openingManager)await openingManager;
      if(copying)await inputFinished;
    }
    if(stopping||closing||quitPending||editorExit||editorSwitch)return;
    if(windowsManual){
      viewVersion++;
      if(mode==='hidden'){
        toolbarMode=mode;
        try{await hideForManager();}catch(error){toolbarMode='manual';throw error;}
        return;
      }
      toolbarMode='manual';
      if(manager&&(await manager.getState()).visible)await hideManager(manager,false);
      // Windows cannot replace a mounted button list in place. Republish only
      // when its page changed, retaining the original HWND on ordinary reopen.
      if(pageChanged||!bar||toolbarPageCapacity!==manualToolbarCapacity())await coordinator.projectionUnavailable();
      if(!coordinator.allowsProjection()){
        await coordinator.recover();
        if(!coordinator.allowsProjection())throw failure('STALE_PROJECTION','快捷栏未能刷新，请从 OpenDesk 托盘菜单再次打开。');
      }
      await sync(false,null,true);
      return;
    }
    if(mode==='manual'&&toolbarMode===mode&&bar&&!(manager&&(await manager.getState()).visible)){
      if(toolbarPageCapacity!==manualToolbarCapacity())await rebuild();
      await sync(false,null,true);
      return;
    }
    if(mode==='auto'&&toolbarMode===mode&&!(manager&&(await manager.getState()).visible)){
      await setDesktopFollowing(appMode.readPermission()===true);
      await sync(false,null,true);
      return;
    }
    toolbarMode=mode;
    traceLifecycle('mode-changed',{mode});
    viewVersion++;
    // Invalidate target reads and input callbacks before hiding or detaching.
    await setFollowing(false);
    await hideForManager();
    if(mode==='auto')await setFollowing(appMode.readPermission()===true);
    if(manager)await hideManager(manager,false);
    if(!coordinator||coordinator.allowsProjection())await rebuild();
    await sync(false,null,true);
  }).finally(()=>{pendingToolbarModes--;});
  toolbarModeChange=next.catch(()=>{});
  return next;
}
async function render(preserveDraft=false,projectionStart=null,refreshCleanEditor=false){
  if(!manager)return;
  const panel=manager,revision=data.revision;
  if(dockEntry)await panel.control('toolbarAuto').update({hidden:toolbarMode==='auto'});
  // Record switches invalidate any field reads already in flight. Clear dirty
  // synchronously so input arriving during native updates remains unsaved.
  if(!preserveDraft){
    editVersion++;editDirty=false;
    if(editId&&!data.prompts.some(p=>p.id===editId))editId=null;
  }
  const version=editVersion;
  const items=data.prompts;page=clamp(page,0,Math.max(0,Math.ceil(items.length/6)-1));
  const updates=[];
  for(let i=0;i<6;i++){
    const p=items[page*6+i];
    const name=p?(clean(p.name)||managerFirstLine(p.body)):'';
    const shortcut=p?toolbarLabel(p):'';
    updates.push(manager.control('row'+i).update({
      text:manager.setPresentation?name:p?(p.enabled?'':'○ ')+shortcut+' · '+[...name].slice(0,22).join(''):'还没有提示词',
      ...(manager.setPresentation?{shortcut,inactive:p?.enabled===false}:{}),
      active:!!p&&p.id===editId,disabled:!p}));
  }
  updates.push(manager.control('prev').update({disabled:page===0}));
  updates.push(manager.control('next').update({disabled:(page+1)*6>=items.length}));
  if(manager.setPresentation){
    const selectedIndex=items.findIndex(p=>p.id===editId);
    updates.push(manager.control('up').update({disabled:selectedIndex<=0}));
    updates.push(manager.control('down').update({disabled:selectedIndex<0||selectedIndex===items.length-1}));
  }
  updates.push(manager.control('copySelected').update({disabled:!items.some(p=>p.id===editId&&p.enabled)}));
  updates.push(manager.control('follow').update({text:following?'关闭窗口跟随':'开启窗口跟随'}));
  updates.push(manager.control('calibrate').update({disabled:insertionBlocked}));
  updates.push(manager.control('deliveryMode').update({text:insertionBlocked?
    (desktopFollow?'插入已暂停 · 请先核对草稿':'写入已停止 · 请核对草稿'):
    !copyOnly?(editorModel(originalTarget?.profile)==='codex'&&originalTarget?.profile.inputMode!=='paste'?'Codex 严格输入不可用 · 请使用「仅复制」':
      originalTarget?.profile.inputMode==='paste'?
      (desktopFollow?'复制全文 · 自动填写已确认的输入框':'输入到有焦点的目标框 · 无输入焦点时复制'):'点击检查输入条件'):'当前：复制模式'}));
  const chosen=items.find(p=>p.id===editId);
  const refreshBasis=rowBasis(chosen);
  const refreshEditor=refreshCleanEditor&&panel.publishProjection&&!editDirty&&editId&&draft&&editBasis!==refreshBasis;
  const promptFields={body:chosen?.body||'',label:chosen?.label||'',name:chosen?.name||'',enabled:chosen?chosen.enabled:true};
  const selection=row=>row?(managerName(row)||'编辑提示词'):'新建提示词';
  if(manager.setPresentation){
    updates.push(manager.control('selection').update({text:selection(preserveDraft&&editId?draft:chosen)}));
    updates.push(manager.control('dirty').update({text:editDirty?'有未保存修改':''}));
  }
  if(!preserveDraft||!draft){
    editBasis=refreshBasis;
    draft={...promptFields,bundleId:data.settings.appBundleId,backup:draft?.backup||''};
    for(const [key,value] of Object.entries(draft).filter(([key])=>key!=='enabled'&&key!=='backup'))
      updates.push(manager.control(key).update({value}));
    updates.push(manager.control('enabled').update({checked:draft.enabled}));
    if(panel.setPresentation)updates.push(panel.control('label').update({validation:shortLabelFeedback(draft.label)}));
  }
  updates.push(manager.control('preview').update(managerPreview(draft)));
  if(appMode&&panel.publishProjection){
    const enabledCount=items.filter(item=>item.enabled).length;
    const libraryCounts=items.length+'条 · '+enabledCount+'启用';
    const generation=++managerRenderVersion;
    const stillCurrent=()=>manager===panel&&managerRenderVersion===generation&&data.revision===revision;
    // Old DOM values still own any input that reaches the page before it adopts this form.
    const editor=refreshEditor?{
      controls:{body:{value:promptFields.body},label:{value:promptFields.label,validation:shortLabelFeedback(promptFields.label)},name:{value:promptFields.name},
        enabled:{checked:promptFields.enabled},selection:{text:selection(chosen)},preview:managerPreview(promptFields)},
      adopt(){
        if(!stillCurrent()||editVersion!==version||editDirty)return false;
        editId=chosen?.id||null;
        editBasis=refreshBasis;
        Object.assign(draft,promptFields);
        editVersion++;
        return true;
      },
    }:null;
    managerProjection={state:'pending',appliedRevision:null};
    managerPublication=panel.publishProjection(revision,editor,libraryCounts).then(async ack=>{
      if(!stillCurrent())return;
      if(!ack){managerProjection={state:'failed',appliedRevision:null};return;}
      const latencyMs=latencySince(projectionStart);
      try{
        const windowState=await panel.getState();
        if(stillCurrent())managerProjection=windowState.visible!==windowState.onScreen?{state:'failed',appliedRevision:null}:
          {...ack,state:windowState.visible?'visible':'hidden_ready',nativeWindowId:windowState.nativeWindowId||null,
            appliedRevision:revision,latencyMs};
      }catch(_){if(stillCurrent())managerProjection={state:'failed',appliedRevision:null};}
    });
  }
  await Promise.all(updates);
  if(editVersion!==version&&editDirty)await render(true);
  await checkpointRecovery();
}
let managerPresentation;
function showPresentation(panel,state,status){
  if(manager!==panel)return;
  const statuses={bundled:state.source?'正在使用随包配置':'使用随包配置 · 未配置更新源',cached:'已加载本地缓存',
    updated:'新配置已应用',unchanged:'已是当前版本',downgrade:'收到旧版本，已保留当前配置',
    'version-conflict':'同一版本的内容不一致，已保留当前配置',
    'invalid-source':'更新地址无效，使用随包配置',
    'invalid-response':'响应不合格，已保留当前配置',
    'request-failed':'连接失败、超时或响应被拒绝，已保留当前配置',
    'cache-error':'不能确认配置缓存，已保留当前配置',
    'transport-unavailable':'当前宿主无法联网检查，已保留当前配置'};
  panel.setPresentation({version:state.version,source:state.source||'随包',
    status:status||statuses[state.status]||statuses.bundled,notice:state.notice});
}
async function refreshPresentation(panel,trigger){
  const current=await managerPresentation.start();
  showPresentation(panel,current,current.source?'正在检查展示配置…':undefined);
  if(manager!==panel)return;
  const checked=await managerPresentation.check();
  showPresentation(panel,checked);
  console.log('CODEX_SHORTCUT_PRESENTATION='+JSON.stringify({trigger,version:checked.version,status:checked.status}));
}
async function makeManagerWindow(spec){
  if(ui.getCapabilities().window?.trustedWindow&&typeof ui.createTrustedWindow==='function'){
    try{
      const modules=[['manager-window.js','OpenDeskPromptManagerWindow']];
      if(!appMode)modules.push(['presentation.js','OpenDeskPromptPresentation']);
      for(const [name,key] of modules){
        loadModule(name,key);
      }
      const {SHA256,attach}=global.OpenDeskPromptManagerWindow;
      const content={file:'assets/manager.html',sha256:SHA256};
      if(hostManaged)content.basePath='tools/prompt-shortcuts';
      if(!appMode)managerPresentation??=global.OpenDeskPromptPresentation.create({
        cachePath:File.join(DIR,'manager-presentation'),
        async request({url,timeout,maxBytes}){
          // Native bounded download. Redirects can stay on the configured
          // listener, but cannot cross origins.
          const file=File.join(DIR,'.manager-download-'+uid());
          let committed=false;
          try{
            const result=await http.download(url,{path:file,timeout,maxBytes,allowCrossOriginRedirects:false});
            committed=result.committed;
            const handle=File.open(file,'r');
            try{return {status:result.status,data:handle.readBytes(maxBytes)};}finally{handle.close();}
          }finally{
            if(committed)File.remove(file);
          }
        },
      });
      const native=await ui.createTrustedWindow({...spec,content});
      if(!browserBridge)console.log('CODEX_SHORTCUT_MANAGER_ASSET='+JSON.stringify({path:File.join(scriptDir,content.file),sha256:SHA256}));
      return attach(native,spec.id,logError,!!appMode);
    }catch(error){
      if(external)throw error;
      console.warn('CODEX_SHORTCUT_MANAGER_FALLBACK=trusted asset unavailable');logError(error);
    }
  }
  if(external)throw failure('UNSUPPORTED_PROMPT_SHORTCUTS_RUNTIME','当前 Runtime 已无法创建可信提示词管理窗口。');
  return ui.createWindow({...spec,theme:'dark',keyEvents:true,content:{html:managerHTML,css:managerCSS}});
}
async function openFromLogo(){
  if(editorSwitch||editorExit)return;
  if(dockEntry&&toolbarMode!=='auto')return openManager();
  if(!browserHost||nativeEditing)return openManager();
  if(browserDisabled||browserBridge.ready()!==true||pendingWrite||resolution?.expected)return switchToNative();
  return browserHost.logo();
}
async function switchToNative(){
  if(editorExit)return;
  if(editorSwitch)return editorSwitch;
  browserDisabled=true;
  editorSwitch=(async()=>{
    await browserHost?.end();
    await coordinator.drain();
    const result=await coordinator.recover();
    const status=coordinator.exitState();
    if(!result.ok||status.hasPending||status.hasActiveOperation||status.storageBlocked)
      throw failure(result.code||'RECONCILE_REQUIRED','网页已停止，但提示词库仍需核对；请再次点栏顶图标检查');
    await openManager();
    nativeEditing=true;
  })().finally(()=>{editorSwitch=null;});
  return editorSwitch;
}
async function openManager(){
  if(stopping||(hostManaged&&closing))return;
  cancelDrag();invalidateComposer();
  viewVersion++;
  if(openingManager)return openingManager;
  const pending=Promise.resolve().then(async()=>{
    if(desktopFollow&&typeof window.activate==='function'&&!(manager&&(await manager.getState()).visible)){
      managerReturnWindow=null;
      if(appMode.readPermission()===true){
        try{
          const focused=await window.getActiveWindow();
          if(focused?.isForeground===true&&focused.exePath&&focused.id&&!focused.id.endsWith(':unresolved')&&
              Number.isSafeInteger(focused.handle)&&focused.handle>0&&!ownProcess(focused.pid))
            managerReturnWindow=focused;
        }catch(error){logError(error);}
      }
    }
    if(!appMode||desktopFollow||windowsManual)await hideForManager();
    if(stopping)return;
    if(manager){const panel=manager;await render(true);if(manager===panel)await showManager(panel);}
    else await createManager();
  });
  openingManager=pending;
  try{await pending;}finally{
    openingManager=null;
    if(windowsManual&&!pendingToolbarModes&&!(manager&&(await manager.getState()).visible))await resumeAfterManager();
    if(recoverManager){
      recoverManager=false;
      if(!manager&&editDirty&&!stopping){
        await openManager();await message('原生窗口已关闭；未保存编辑已恢复，请保存或明确放弃');
      }
    }
  }
}
async function resumeAfterManager(){
  const target=managerReturnWindow,version=viewVersion;
  managerReturnWindow=null;
  if(stopping||closing||openingManager)return;
  if(target&&appMode.readPermission()===true){
    try{
      const current=await window.current(target);
      if(version===viewVersion&&!stopping&&!closing&&!openingManager&&sameWindowIdentity(current,target))
        await window.activate(current);
    }catch(error){if(error?.code!=='STALE_TARGET')logError(error);}
  }
  if(version===viewVersion&&!stopping&&!closing&&!openingManager)await sync(false,null,true);
}
async function showManager(panel){
  // A pending menu/Dock intent owns visibility even if manager creation was
  // already awaiting native resources. Do not steal the user's new foreground.
  if(pendingToolbarModes)return;
  let state;
  try{state=await panel.show();}
  catch(error){
    // The managed Runtime revoked this specific native Show before commit.
    // Unknown/transport failures retain their normal error path and never retry.
    if(dockEntry&&error?.code==='UI_CANCELED'){traceLifecycle('manager-show-revoked');return;}
    throw error;
  }
  if(manager===panel&&state.visible&&state.onScreen&&managerProjection?.state==='hidden_ready')
    managerProjection={...managerProjection,state:'visible',nativeWindowId:state.nativeWindowId||null};
}
async function hideManager(panel,restoreForeground=true){
  if(!restoreForeground)managerReturnWindow=null;
  await panel.hide();
  if(manager===panel&&managerProjection?.state==='visible')
    managerProjection={...managerProjection,state:'hidden_ready',latencyMs:null};
  if((desktopFollow||windowsManual)&&restoreForeground)await resumeAfterManager();
}
async function createManager(show=true){
  const size={width:820,height:660};
  if(windowsManual){
    // The host maps logical units to native pixels. Keep the centered window
    // within the display holding the clicked bar, with room for the taskbar.
    const displays=Screen.getDisplays();
    const bounds=bar&&(await bar.getState()).bounds;
    const display=(bounds&&containingDisplay(displays,bounds))||displays.find(d=>d.isPrimary)||displays[0];
    const screen=display?.bounds||display;
    if(screen?.width>0)size.width=clamp(screen.width-32,320,size.width);
    if(screen?.height>0)size.height=clamp(screen.height-80,320,size.height);
  }
  const panel=await makeManagerWindow({id:foregroundOnly?appMode.mainId:managerPrefix+(++managerId),kind:'normal',
    title:'OpenDesk · 提示词管理',
    position:{mode:'anchor',size,horizontal:'center',vertical:'center',display:'active'}});
  if(hostManaged)ownedWindows.add(panel);
  manager=panel;page=0;
  if(foregroundOnly)mainWindowShown();
  // A new window needs the current draft even when later list refreshes are field-free.
  if(draft){
    for(const [key,value] of Object.entries(draft))
      await panel.control(key).update(key==='enabled'?{checked:value}:{value});
    if(panel.setPresentation)await panel.control('label').update({validation:shortLabelFeedback(draft.label)});
  }
  if(!editId&&!editDirty)editId=data.prompts[0]?.id||null;
  panel.control('copySelected').on('click',safe(async()=>{
    if(editDirty){await message('编辑尚未保存，请先保存或放弃修改后复制');return;}
    if(editId){requireRowBasis(data,editId,editBasis);await copy(editId);}
  }));
  if(appMode){
    // Observe the settings owner's acknowledged retry/cancel presentation;
    // each manager control has one handler, so do not replace its cancel action.
    const post=panel.postMessage.bind(panel);
    panel.postMessage=async message=>{
      const result=await post(message);
      if(message?.type==='quitState'){
        quitReviewPending=message.failed===true;
        quitPending=quitReviewPending;
        traceLifecycle(quitReviewPending?'quit-review':'quit-cancelled');
      }
      return result;
    };
  }
  if(appMode)appMode.attach(panel,{requestQuit,hide:()=>quitPending?Promise.resolve():hideManager(panel),
    ...(dockEntry?{automatic:()=>toolbarMode==='auto',resumeAutomatic:()=>setToolbarMode('auto')}:{}),
    ...(desktopFollow?{following:()=>following,setFollowing:setDesktopFollowing,insertionBlocked:()=>insertionBlocked,
      canCheckCodexPaste,checkCodexPaste,pendingPromptText:()=>promptForReview}:{}),
    checkpoint:async (discard,quit)=>{
      if(pasteMayConsume())throw failure('PASTE_PENDING',pendingPasteWarning);
      if(writing||closing)throw failure('BUSY','正在保存，请稍候再退出');
      closing=true;
      let cleared=false;
      try{
        const version=editVersion;
        await checkpointRecovery(discard?discardCheckpoint():{});
        cleared=discard;
        if(editVersion!==version)throw failure('EDIT_CHANGED','草稿仍在变化，请重试退出');
        await quit();
        stopping=true;
      }catch(error){
        if(cleared)await checkpointRecovery();
        throw error;
      }finally{closing=false;}
    }});
  else {
  panel.control('calibrate').on('click',safe(calibrateInsertion));
  panel.control('copyMode').on('click',safe(async()=>{
    calibrationVersion++;inserter=null;copyOnly=true;await rebuild();await render(true);await message('已切回仅复制；不会输入或发送');
  }));
  panel.control('follow').on('click',safe(async()=>{
    await setFollowing(!following);
  }));
  }
  panel.on('close',safe(async()=>{
    ownedWindows.delete(panel);
    if(manager!==panel)return;manager=null;viewVersion++;managerProjection=null;managerRenderVersion++;
    if(appMode){if(desktopFollow||windowsManual)await resumeAfterManager();return;}
    if(editDirty&&!stopping&&!hostManaged){
      // Closing during first show must not await that same creation promise.
      if(openingManager){recoverManager=true;return;}
      await openManager();await message('原生窗口已关闭；未保存编辑已恢复，请保存或明确放弃');
    }else if(!bar&&!stopping){
      stopping=true;invalidateComposer(true);for(const s of subscribers)s.unsubscribe();subscribers=[];
      await closeToolWindows();
    }else if(!stopping)await sync();
  },true));
  for(let i=0;i<6;i++){
    const index=i;
    panel.control('row'+i).on('click',safe(async()=>{
      const selectedPage=page,revision=data.revision,generation=managerRenderVersion;
      const record=data.prompts[selectedPage*6+index];
      if(!record)return;
      if(!(await confirmDiscard()))return;
      if(manager!==panel||data.revision!==revision||page!==selectedPage||managerRenderVersion!==generation)return;
      editId=record.id;await render();
    }));
  }
  panel.control('new').on('click',safe(async()=>{
    if(await confirmDiscard()){editId=null;await render();}
  }));
  for(const [name,step] of [['prev',-1],['next',1]]){
    panel.control(name).on('click',safe(async()=>{
      if(!(await confirmDiscard()))return;
      page+=step;editId=null;await render();
    }));
  }
  for(const key of ['body','label','name','enabled','bundleId','backup']){
    panel.control(key).on(key==='enabled'?'change':'input',async event=>{
      if(!draft)return;
      draft[key]=key==='enabled'?event.checked===true:String(event.value||'');
      if(key!=='backup'){
        editDirty=true;editVersion++;
        if(panel.setPresentation)void panel.control('dirty').update({text:'有未保存修改'});
      }
      if(key==='label'&&panel.setPresentation)void panel.control('label').update({validation:shortLabelFeedback(draft.label)});
      void message('编辑尚未保存');
      if(key==='body'||key==='label')void panel.control('preview').update(managerPreview(draft));
      try{await checkpointRecovery();}catch(e){logError(e);await message('草稿恢复记录未确认；请保留窗口并重试保存');}
    });
  }
  panel.control('discard').on('click',safe(async()=>{
    if(await confirmDiscard()){await render();await message('已放弃编辑');}
  }));
  panel.control('save').on('click',safe(async()=>{
    const version=editVersion,selectedId=editId,selectedBasis=editBasis;
    const [b,l,n,e]=await Promise.all(['body','label','name','enabled']
      .map(key=>panel.control(key).getState()));
    if(editVersion!==version||editId!==selectedId)
      throw failure('EDIT_CHANGED','读取期间记录或草稿已变化；未保存，请核对当前编辑');
    const body=String(b.value||''),shortName=clean(l.value),name=clean(n.value),enabled=e.checked===true;
    if(!body.trim()||body.length>8192||body.includes('\0')||shortName.length>16||name.length>60)
      throw failure('INPUT','正文必填，最长8192字；标签/名称长度受限');
    if(panel.setPresentation){
      const validation=shortLabelFeedback(String(l.value||''),true);
      if(validation.error){await panel.control('label').update({validation});return;}
    }else if(shortName)label(shortName,true);
    const id=selectedId||uid();editId=id; // keep identity stable after a failed/unknown save
    await persist(next=>{
      requireRowBasis(next,selectedId,selectedBasis);
      const row={id,body,label:shortName,name,enabled};
      const i=next.prompts.findIndex(p=>p.id===id);
      if(i>=0)next.prompts[i]=row;
      else{if(next.prompts.length>=80)throw failure('FULL','最多80条');next.prompts.push(row);}
    });
    editBasis=rowBasis(data.prompts.find(p=>p.id===id));
    await render(editVersion!==version);await message('已保存并从文件读回'+
      (editDirty?'；保存期间的新编辑仍未保存':''));
  }));
  panel.control('delete').on('click',safe(async()=>{
    if(!editId)return;
    const id=editId,version=editVersion,basis=editBasis;
    const record=data.prompts.find(prompt=>prompt.id===id);
    const name=record&&managerName(record);
    const detail=(name?'删除「'+name+'」？':'删除所选提示词？')+(editDirty?'这条提示词的未保存修改也会丢弃。':'');
    if(!(await Dialog.confirm({title:'确认删除',message:detail,
      confirmText:'删除',cancelText:'取消',defaultAction:'cancel'})))return;
    if(editVersion!==version||editId!==id)
      throw failure('EDIT_CHANGED','确认期间记录或草稿已变化；未删除');
    await persist(next=>{requireRowBasis(next,id,basis);next.prompts=next.prompts.filter(p=>p.id!==id);});
    const changed=editVersion!==version;
    if(!changed)editId=null;
    await render(changed);await message('已删除'+(changed?'；操作期间的新编辑仍保留':''));
  }));
  for(const [name,step] of [['up',-1],['down',1]]){
    panel.control(name).on('click',safe(async()=>{
      const id=editId,version=editVersion;
      if(!id||!(await confirmDiscard())||editVersion!==version||editId!==id)return;
      await persist(next=>{
        const i=next.prompts.findIndex(p=>p.id===id),j=i+step;
        if(i>=0&&j>=0&&j<next.prompts.length)
          [next.prompts[i],next.prompts[j]]=[next.prompts[j],next.prompts[i]];
      });
      await render(editVersion!==version);await message('排序已保存');
    }));
  }
  panel.control('appSave').on('click',safe(async()=>{
    const id=clean((await panel.control('bundleId').getState()).value);
    cancelDrag();invalidateComposer(true);
    await persist(next=>{next.settings.appBundleId=id;});
    await render(true);await message('应用标识已保存；提示词编辑仍保留');
  }));
  panel.control('reset').on('click',safe(async()=>{
    cancelDrag();
    const owner=originalTarget||positionOwner;
    await persist(next=>{saveOffset(next.settings,owner,0,0);});
    await sync();await message('已重置左侧位置');
  }));
  panel.control('import').on('click',safe(async()=>{
    const version=editVersion;
    const input=clean((await panel.control('backup').getState()).value);
    // Explorer's Copy as path encloses the complete drive path in quotes.
    const path=windowsManual?input.replace(/^"([A-Za-z]:[\\/][^"]+)"$/,'$1'):input;
    if(!/[.]json$/i.test(path)||
      (!path.startsWith('/')&&!/^[A-Za-z]:[\\/]/.test(path)))
      throw failure('PATH','需要本机 .json 文件绝对路径');
    const parsed=importBackup(await File.readJSON(path,{maxBytes:262144}));
    if(editVersion!==version)throw failure('EDIT_CHANGED','读取期间编辑已变化；未导入，保留新草稿');
    const exists=new Set(data.prompts.map(p=>bodyKey(p.body)));
    const n=parsed.prompts.filter(p=>{const key=bodyKey(p.body);
      if(exists.has(key))return false;exists.add(key);return true;}).length;
    const msg='备份'+parsed.prompts.length+'条，预计追加'+n+'条；重复正文跳过。'+
      (parsed.images.length?'\n第'+parsed.images.join('、')+
       '条是图片按钮：只保留文字正文，不能迁移图片资源。':'')+
      '\n确认后才写入，不覆盖现有提示词。';
    if(!(await Dialog.confirm({title:'导入预览',message:msg,
      confirmText:'确认追加',cancelText:'取消',defaultAction:'cancel'})))return;
    if(editVersion!==version)throw failure('EDIT_CHANGED','确认期间编辑已变化；未导入，保留新草稿');
    if(!appMode&&(!(await confirmDiscard())||editVersion!==version))return;
    await persist(next=>{
      const keys=new Set(next.prompts.map(p=>bodyKey(p.body)));
      for(const p of parsed.prompts){
        if(keys.has(bodyKey(p.body)))continue;
        if(next.prompts.length>=80)throw failure('FULL','追加超过80条，未保存');
        next.prompts.push(p);keys.add(bodyKey(p.body));
      }
    });
    const preserveDraft=editVersion!==version||!!(appMode&&editDirty);
    await render(preserveDraft);await message(preserveDraft?'导入完成，未保存的草稿已保留。':'导入完成，已核对写入结果。');
  }));
  let lastExportPath='';
  panel.control('export').on('click',safe(async()=>{
    if(writing||resolution||coordinator?.exitState().hasPending)
      throw failure('RECONCILE_REQUIRED','保存或核对尚未完成，不能导出旧快照');
    const disk=verified(await File.readJSON(FILE,{defaultValue:empty()}));
    if(writing||resolution)throw failure('RECONCILE_REQUIRED','保存或核对尚未完成，不能导出旧快照');
    if(JSON.stringify(disk)!==baseline){
      resolution={kind:'STALE'};
      throw failure('STALE','其他实例已修改数据，请在「高级」中核对词库版本后再导出');
    }
    const result=exportBackup(disk);
    const path=File.join(DIR,'opendesk-prompt-shortcuts-'+Date.now()+'.json');
    File.writeNew(path,result); // never overwrite backups
    if(!browserBridge)console.log('CODEX_SHORTCUT_EXPORT='+path);
    lastExportPath=path;
    if(appMode)await panel.control('copyExportPath').update({disabled:false});
    await message('已导出备份至 '+path);
  }));
  if(appMode)panel.control('copyExportPath').on('click',safe(async()=>{
    if(!lastExportPath||copying||insertionBlocked)return;
    clipboard.copy(lastExportPath);
    if(clipboard.paste()!==lastExportPath)throw failure('COPY_FAILED','未能复制备份路径，请重试');
    await message('已复制备份文件路径');
  }));
  if(!appMode)panel.control('close').on('click',safe(()=>closeEditor(panel)));
  panel.control('reconcile').on('click',safe(reconcile));
  if(!appMode)panel.control('quit').on('click',safe(()=>closeEditor(panel,true)));
  if(!appMode&&panel.setPresentation){
    panel.control('checkUpdates').on('click',safe(()=>refreshPresentation(panel,'button')));
    showPresentation(panel,managerPresentation.current());
  }
  await render(editDirty&&!!draft);
  if(show)await showManager(panel);
  if(!appMode&&panel.setPresentation)void safe(()=>refreshPresentation(panel,'open'))();
  if(resolution?.kind==='RECOVERED')await message('已恢复退出前的草稿或待核对提交。请打开「设置 → 高级」，核对词库版本。');
  else if(editDirty)await message('未保存的编辑已保留');
}
async function prepareDisplay(){
    const caps=ui.getCapabilities();
    if(!caps.enabled||!caps.available)
      throw failure('NO_UI','请使用 -ui 启动；'+(caps.reason||'UI 不可用'));
    if(!browserBridge)console.log('CODEX_SHORTCUT_DATA='+FILE);
    if(desktopFollow){
      const displays=Screen.getDisplays();
      try{launchDisplay=containingDisplay(displays,mouse.getPos());}catch(_){}
      launchDisplay=launchDisplay||displays.find(d=>d.isPrimary)||null;
    }
    await initializeRecovery();
    if(desktopFollow&&toolbarMode==='auto'&&appMode.readPermission()===true)await setFollowing(true);
    console.log('CODEX_SHORTCUT_MODE='+(appMode?(following?'APP_TOOLBAR_FOLLOW':'APP_TOOLBAR_COPY'):hostManaged?'MENU_FOLLOW':following?'FOLLOW':'DETACHED_COPY'));
    if(coordinated){
      configureCoordinator();
      await coordinator.projectionUnavailable();
      const result=await coordinator.recover();
      if(!result.ok||result.code)console.log('PROMPT_SHORTCUTS_RECOVERY='+String(result.code));
      registerPromptAutomation();
    }
    if(!appMode)await setFollowing(following);
    if(!bar||!coordinator?.allowsProjection())await rebuild();
    // Mount a normal main window off screen so App Shell can handle menu
    // activation without ever showing an unqualified floating toolbar.
    if(foregroundOnly){
      if(following||dockEntry||linkedForeground)await createManager(false);
      else await openManager();
    }
    if(bar&&!browserBridge)console.log('CODEX_SHORTCUT_READY='+JSON.stringify(await bar.getState()));
    startVoicePolling();
    if(desktopFollow&&!following&&!foregroundOnly)
      await toast('窗口跟随需要辅助功能授权。','warning',
        '点快捷栏顶部图标打开管理器，在「设置」中查看授权步骤。');
    if(appMode||!bar&&!external)return;
    if(hostManaged){
      const empty=!data.prompts.some(p=>p.enabled);
      if(empty)await notice('feedback',{
        message:translate('promptShortcuts.empty','提示词快捷栏 · 暂无启用的提示词'),
        caption:translate('promptShortcuts.addPrompts','点击快捷栏上的 OpenDesk 图标添加提示词。'),
        level:'info',timeoutMs:5000,closable:true,position:feedbackPosition});
    }else if(external||startupMode==='copy'||data.prompts.length===0||resolution?.kind==='RECOVERED'){
      await openManager();
      const panel=manager;
      if(!panel)return; // A native close can end the session during first show.
      console.log('CODEX_SHORTCUT_MANAGER_READY='+JSON.stringify(await panel.getState()));
    }
}
async function main(keepAlive=true){
  try{
    startup=prepareDisplay();
    await startup;
    // A closed CLI toolbar may open the manager. Until its first show a
    // toolbar has no native lifecycle handle to wait on.
    while(keepAlive&&!stopping){
      if(openingManager)await openingManager;
      const panel=manager||bar;
      if(!panel&&barUpdating){await barRefresh;continue;}
      if(!panel)break;
      if(panel===bar&&!(await panel.getState()).nativeWindowId){
        await System.delay(250);continue;
      }
      await panel.waitUntilClosed();
    }
  }finally{
    if(keepAlive){
      stopping=true;
      try{
        for(const s of subscribers)s.unsubscribe();subscribers=[];
        cancelFollowRetry();cancelDrag();invalidateComposer(true);setWorkBuddyLayout(null);
        try{await closeNotices();}finally{
          try{if(hostManaged)await closeToolWindows();}finally{if(recovery)await recovery.close();}
        }
      }finally{storage.sessionLease?.close();}
    }
  }
}
async function allowAppQuit(){
  // A quit queued immediately after Open must wait for startup and recovery.
  try{await startup;}catch(_){return true;}
  await openingManager;
  if(pasteMayConsume()){await toast(pendingPasteWarning,'warning');return false;}
  if(saveDrag)await saveDrag().catch(logError);
  if(stopping){await closeToolWindows();return true;}
  if(manager)return (await closeEditor(manager,true))===true;
  if(closing)return false;
  closing=true;
  try{
    // A recovered draft can exist before the toolbar icon has been clicked.
    // Confirm directly without creating an editor or forgetting pending writes.
    if(!(await confirmDiscard()))return false;
    if(editDirty){
      const discarded=discardCheckpoint();
      await checkpointRecovery(discarded);
      editDirty=false;draft=null;
      if(discarded.resolution===null)resolution=null;
    }
    stopping=true;
    await closeToolWindows();
    return true;
  }finally{closing=false;}
}
function registerPromptAutomation(){
  const api=global.automation?.app?.automation;
  if(!api?.available)return;
  const schema=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
  const string=maxLength=>({type:'string',maxLength});
  const array=(items,maxItems)=>({type:'array',items,maxItems});
  const optionalNull=value=>({anyOf:[value,{type:'null'}]});
  const id={type:'string',pattern:'^[A-Za-z0-9_-]{8,64}$'};
  const int={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
  const bool={type:'boolean'};
  const ok={const:true},okOrError=(success,required=Object.keys(success))=>({anyOf:[
    schema({ok,...success},['ok',...required]),schema({ok:{const:false},code:string(64),revision:int},['ok','code'])]});
  const fields={name:string(60),label:string(16),body:string(8192),enabled:bool};
  const anchor=optionalNull(id);
  const operation=(op,properties,required)=>schema({op:{const:op},...properties},['op',...required]);
  const patches={oneOf:[
    operation('create',{...fields,beforeId:anchor},Object.keys(fields)),
    {...operation('update',{id,...fields},['id']),minProperties:3},
    operation('setEnabled',{id,enabled:bool},['id','enabled']),
    operation('move',{id,beforeId:anchor},['id','beforeId']),
    operation('delete',{id},['id']),
    operation('import',{text:string(262144)},['text']),
  ]};
  const fieldNames={enum:Object.keys(fields)};
  const change=schema({op:{enum:['create','update','setEnabled','move','delete','import','undo']},id,beforeId:anchor,
    before:schema({...fields},[]),after:schema(fields,[]),fields:array(fieldNames,4),from:int,to:int,added:array(id,80),
    duplicates:int,downgraded:int,requestId:id,restore:array(id,80),remove:array(id,80),order:optionalNull(array(id,80))},['op']);
  const preview=okOrError({previewId:id,requestId:id,revision:int,changes:array(change,80),unchanged:bool});
  const projection=schema({state:{enum:['closed','pending','visible','hidden_ready','failed']},
    appliedRevision:optionalNull(int),generation:int,revision:int,windowId:optionalNull({anyOf:[int,string(128)]}),
    nativeWindowId:optionalNull(int),
    buildFingerprint:string(64),latencyMs:optionalNull({type:'number',minimum:0})},['state','appliedRevision']);
  const ui=schema({savedRevision:int,manager:projection,toolbar:projection,packageVersion:string(96),packageFingerprint:string(128)},
    ['savedRevision','manager','toolbar']);
  const receipt=schema({ok:bool,code:string(64),requestId:id,revision:int,savedRevision:int,ui,
    availability:{enum:['storage_blocked','projection_failed']}},['ok']);
  const register=(name,scope,inputSchema,outputSchema,meta={})=>({name,version:1,scopes:[scope],...meta,inputSchema,outputSchema,
    handler(input,host){
      const {identity,clientId,grantId,scopes}=host;
      const permissions=scopes.map(scope=>({'metadata.read':'metadata','content.read':'body','config.write':'write'})[scope]);
      return coordinator.dispatch(name,input,{appId:identity.packageId,instanceId:identity.generation,
        principal:JSON.stringify([identity.packageId,identity.libraryPath,clientId,grantId]),permissions,
        fence:fn=>host.fence(fn),replace:fn=>{host.commit(fn);return true;}});
    }});
  automationInstance=api.register({libraryPath:DIR,operations:[
    register('prompts.list','metadata.read',schema({includeBody:bool},[]),okOrError({appId:string(128),libraryId:string(128),
      instanceId:id,revision:int,prompts:array(schema({id,...fields,order:int},['id','name','label','enabled','order']),80)}),{
      description:'List configured prompt shortcuts, current revision, and metadata (optionally including prompt bodies).',
      annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true},
      examples:[{name:'list-metadata',description:'List all prompt shortcuts without full bodies.',input:{includeBody:false},
        output:{ok:true,appId:'com.opendesk.prompt-shortcuts.dev',libraryId:'prompts-library',instanceId:'inst_0001',revision:1,
          prompts:[{id:'prompt_001',name:'Summarize PR',label:'Summarize',enabled:true,order:0}]}}],
    }),
    register('prompts.preview','config.write',schema({expectedRevision:int,operations:{...array(patches,80),minItems:1}}),preview,{
      description:'Validate prompt mutations against expectedRevision and create an atomic previewId/requestId token.',
      annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false},
      examples:[{name:'preview-create-prompt',description:'Stage creating a new prompt shortcut at revision 1.',
        input:{expectedRevision:1,operations:[{op:'create',name:'Code Review',label:'Review',body:'Review the changes concisely.',enabled:true}]},
        output:{ok:true,previewId:'prev_0001',requestId:'req_00001',revision:1,changes:[{op:'create',id:'prompt_002'}],unchanged:false}}],
    }),
    register('prompts.apply','config.write',schema({previewId:id,requestId:id}),receipt,{
      description:'Atomically commit a previously generated prompt preview to disk and refresh open Shortcut UI windows.',
      annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true},
      examples:[{name:'apply-preview',description:'Apply a staged preview using both previewId and requestId.',
        input:{previewId:'prev_0001',requestId:'req_00001'},
        output:{ok:true,requestId:'req_00001',revision:2,savedRevision:2}}],
    }),
    register('prompts.status','config.write',schema({requestId:id}),receipt,{
      description:'Inspect the persisted outcome and UI projection status of a transaction requestId.',
      annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true},
      examples:[{name:'check-apply-receipt',description:'Inspect the committed status for requestId req_00001.',
        input:{requestId:'req_00001'},
        output:{ok:true,requestId:'req_00001',revision:2,savedRevision:2}}],
    }),
    register('prompts.undo','config.write',schema({requestId:id}),preview,{
      description:'Generate a rollback preview for an applied transaction requestId when the saved revision is still current.',
      annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false},
      examples:[{name:'preview-undo',description:'Create an undo preview for a recently applied transaction.',
        input:{requestId:'req_00001'},
        output:{ok:true,previewId:'prev_undo1',requestId:'req_undo1',revision:2,changes:[{op:'undo',requestId:'req_00001'}],unchanged:false}}],
    }),
  ]});
}
function applySavedGeometry(next){
  const rendered=toolbarRender,projected=toolbarProjection;
  if(!bar||!barReady||!projectionGuard||barUpdating||openingManager||stopping||
      managerProjection?.state==='visible'||rendered?.panel!==bar||rendered.revision!==data.revision||
      projected?.appliedRevision!==data.revision||projected.generation!==rendered.generation)return false;
  const serialized=JSON.stringify(next);
  data=next;baseline=serialized;uiSavedRevision=next.revision;
  toolbarRender={...rendered,revision:next.revision};
  toolbarProjection={...projected,appliedRevision:next.revision};
  return true;
}
function configureCoordinator(){
  let presentation;
  if(browserBridge){
    for(const [name,key] of [['browser-host.js','OpenDeskPromptBrowserHost'],
      ['browser-presentation.js','OpenDeskPromptBrowserPresentation']])
      loadModule(name,key);
    // The external build uses bundled display data. A configured test transport
    // is a separate fixture and is not selected from the execution environment.
    presentation=global.OpenDeskPromptBrowserPresentation.create({source:''});
  }
  const library=global.OpenDeskPromptBrowserLibrary.create({file:FILE,libraryDir:DIR,
    storage:{...storage,acquire:()=>storageLock.acquire(),verified,validateLabel:value=>label(value,true),importBackup,exportBackup},
    validateSelection:()=>selected()&&File.realPath(DIR)===DIR,
    readCurrent:()=>data,
    acquireInputBarrier,validateInputBarrier,releaseInputBarrier:token=>{
      if(activeInputBarrier===token)activeInputBarrier=null;
      return token.held?.release();
    },
    automationUI:()=>({savedRevision:uiSavedRevision,
      ...(automationInstance?{packageVersion:automationInstance.identity.packageVersion,
        packageFingerprint:automationInstance.identity.packageFingerprint}:{}),
      manager:managerProjection??{state:'closed',appliedRevision:null},
      toolbar:toolbarProjection??{state:'closed',appliedRevision:null}}),
    async retire(){
      barReady=false;projectionGuard=null;barItems=[];barVersion++;clearPreparedInsertion();
      toolbarRender=null;toolbarProjection={state:'failed',appliedRevision:null};
      if(activeInputBarrier?.panel&&manager===activeInputBarrier.panel){
        manager.invalidateProjection();managerRenderVersion++;
        managerProjection={state:'pending',appliedRevision:null};
      }
      const retired=bar;
      await hideForManager();
      if(retired&&retired===bar){
        const state=await retired.getState();
        if(state.visible||state.onScreen)throw failure('STALE_PROJECTION','旧竖栏仍可见');
      }
    },
    async prepareProjection(next,readbackAt){
      data=next;baseline=JSON.stringify(next);
      uiSavedRevision=next.revision;
      const panel=manager;
      const renderManager=panel?render(true,readbackAt,true).then(()=>managerPublication).then(()=>true,error=>{
        logError(error);
        return false;
      }):null;
      let reveal;
      try{reveal=await rebuild(true,readbackAt);}
      catch(error){await renderManager;logError(error);throw error;}
      if(data!==next||typeof reveal!=='function')throw failure('STALE_PROJECTION','竖栏版本已变更');
      return async guard=>{
        let rendered;
        try{await reveal(guard);}
        catch(error){logError(error);throw error;}
        finally{rendered=await renderManager;}
        if(panel&&manager===panel&&(!rendered||managerProjection?.appliedRevision!==next.revision)){
          managerProjection={state:'failed',appliedRevision:null};
          return false;
        }
      };
    },
    presentation,
  });
  coordinator=library;
  if(browserBridge)browserHost=global.OpenDeskPromptBrowserHost.create({bridge:browserBridge,library,
    language:()=>browserBridge.language(),stop:requestQuit,fallback:switchToNative,
    failed:()=>toast('无法完成浏览器访问。请回到快捷栏重试。','error')});
}
async function reveal(source){
  try{await startup;}catch(_){return;} // The run reports its own startup failure.
  if(stopping||closing||quitPending)return;
  if(windowsManual){await safe(()=>setToolbarMode('manual'))();return;}
  if(dockEntry&&(source==='finder-reopen'||source==='dock-reopen'||source==='prompt-shortcuts.show')){await setToolbarMode('manual');return;}
  if(dockEntry&&source==='prompt-shortcuts.auto'){await setToolbarMode('auto');return;}
  if(!browserDisabled&&!editorSwitch&&!editorExit&&browserHost?.reopen())return;
  if(appMode){
    if(linkedForeground){
      if(dockEntry)await setToolbarMode('auto');
      if(coordinator&&toolbarProjection?.state==='failed')await coordinator.recover();
      if(!bar)await rebuild();
      await sync(false,null,true);
      return;
    }
    if(foregroundOnly){await openManager();return;}
    if(manager&&(await manager.getState()).visible){await showManager(manager);return;}
    if(desktopFollow&&following&&appMode.readPermission()!==true){await openManager();return;}
    if(coordinator&&toolbarProjection?.state==='failed'){await coordinator.recover();return;}
    if(!bar)await rebuild();else await sync(false,null,true);
    if(spaceLimitedTarget?.panel===bar&&spaceLimitedTarget.epoch===followEpoch)await openManager();
    return;
  }
  if(openCodeMenuBinding){
    if(copying)return;
    sceneVersion++;
    invalidateOpenCodeMenuBinding();
    if(bar)await hideInvalidatedFollow(bar);
  }
  menuReveal=true;
  failedPositionKey=null;
  await sync();
}
async function requestQuit(source){
  if(!appMode||stopping||quitPending)return;
  quitPending=true;
  try{
  await startup;
  await toolbarModeChange;
  while(openingManager||copying){
    if(openingManager)await openingManager;
    if(copying)await inputFinished;
  }
  traceLifecycle('quit-input-settled',{source});
  if(foregroundOnly&&source==='window-close'&&manager){await hideManager(manager);return;}
  if(pasteMayConsume()){await toast(pendingPasteWarning,'warning');return;}
  if(manager){
    await appMode.requestQuit(manager);
    // The settings owner keeps its retry/cancel UI after a failed checkpoint.
    // Keep visibility/input fenced until the user explicitly cancels or retries.
    quitReviewPending=!stopping;
  }else if(browserHost){
    if(editorExit||editorSwitch||closing)return;
    closing=true;
    try{
      await browserHost.cancelPanel();
      if(!await browserHost.confirmExit())return;
      editorExit=(async()=>{
        await browserHost.end();
        await coordinator.drain();
        if(barShow)await barShow.request.catch(logError);
        await closeToolWindows();
        coordinator.closeProjection();
        await recovery?.close();
        storage.sessionLease?.close();
        stopping=true;
        await appMode.quit();
      })();
      try{await editorExit;}finally{editorExit=null;}
    }finally{closing=false;}
  }else if(await allowAppQuit())await appMode.quit();
  }finally{quitPending=quitReviewPending;}
}
return {run:main,allowAppQuit,reveal,requestQuit,mainWindowReady};
}
global.OpenDeskPromptShortcuts=Object.freeze({createSession});
})(globalThis);
