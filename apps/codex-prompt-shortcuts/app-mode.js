'use strict';

const app=automation.app;
const caps=app.getCapabilities();
if(caps.packageId!=='com.opendesk.prompt-shortcuts.dev'||caps.closeBehavior!=='quit')
  throw new Error('请用 opendesk -app 打开包含 opendesk.app.json 的提示词快捷栏脚本包目录。');
if(!caps.guardQuit)
  throw new Error('此 OpenDesk Runtime 不支持退出草稿保护（guardQuit）。请换用支持该能力的 Runtime，再用 -app 打开此脚本包。');
const browserBridge=globalThis.__opendeskPromptManager;
function loadPinnedSource(name){
  const bytes=browserBridge.source(name);
  const source=typeof bytes==='string'?bytes:bytes instanceof ArrayBuffer||ArrayBuffer.isView(bytes)?
    new TextDecoder('utf-8',{fatal:true}).decode(bytes):null;
  if(!source)throw new Error('签名脚本资源不可用：'+name);
  return source;
}
for(const file of ['tool.js','app-settings.js']){
  const source=File.join(Execution.scriptDir,file);
  (0,eval)(browserBridge?loadPinnedSource(file):File.read(source)+'\n//# sourceURL='+source);
}
const platform=System.getPlatformInfo().os;
let libraryDirectory;
if(browserBridge){
  libraryDirectory=browserBridge.libraryPath();
  if(typeof libraryDirectory!=='string'||!path.isAbsolute(libraryDirectory)||
      browserBridge.allowLibrary(libraryDirectory)!==true)
    throw new Error('宿主未批准固定的提示词库目录。');
}else if(platform==='windows'){
  // Use the same per-user directory as storage.js, without relying on HOME.
  const roaming=System.getEnv('APPDATA');
  if(typeof roaming!=='string'||!path.isAbsolute(roaming))throw new Error('无法确认当前用户的应用数据目录。');
  libraryDirectory=File.join(roaming,'OpenDesk','codex-prompt-shortcuts');
}else{
  const home=System.getEnv('HOME');
  if(typeof home!=='string'||!path.isAbsolute(home))throw new Error('无法确认当前用户的数据目录。');
  libraryDirectory=File.join(home,'Library','Application Support',caps.packageId);
}
const quit=()=>app.quit();
const desktopFollow=platform==='darwin';
const windowsManual=platform==='windows';
const settings=OpenDeskPromptAppSettings.create({
  windowsManual,
  identity:desktopFollow&&!browserBridge?'OpenDesk 或其本地应用启动程序':'OpenDesk 提示词快捷栏（开发版）',
  verifyPermission:()=>{
    const value=Accessibility.getCapabilities();
    return value.hostAuthorization.enabled&&value.implementation.available&&typeof value.permission.granted==='boolean'
      ?value.permission.granted:null;
  },
  openSettings:()=>page.openMacOSPrivacySettings('accessibility'),
  quit,
});
const session=OpenDeskPromptShortcuts.createSession({scriptDir:Execution.scriptDir,external:true,browserBridge,readPinnedSource:browserBridge?loadPinnedSource:null,
  appMode:{...settings,desktopFollow,windowsManual,foregroundOnly:desktopFollow,dockEntry:desktopFollow&&(!!browserBridge||caps.dockReopen===true),
    initialAutomatic:!browserBridge,
    voiceBuffer:desktopFollow&&!browserBridge,mainId:caps.mainWindowId,libraryDirectory,quit}});
let actionSequence=0;
app.onAction(async event=>{
  console.log('PROMPT_SHORTCUT_ACTION='+JSON.stringify({id:event.id,source:event.source,
    sequence:++actionSequence,nativeGeneration:event.nativeGeneration,executionId:Execution.id,
    observedAtMs:event.observedAtMs,wallMs:Date.now(),
    monotonicMs:app.automation?.monotonicMs?.()??globalThis.performance?.now?.()??null}));
  if(event.id==='app.quit-requested')await (await session).requestQuit(event.source);
  else if(event.id==='prompt-shortcuts.show'||event.id==='prompt-shortcuts.auto'){
    await settings.cancelPending();
    await (await session).reveal(event.id);
  }else if(event.id==='opendesk.open'){
    await settings.cancelPending();
    await (await session).reveal(event.source);
  }
},{guardQuit:true});
const running=await session;
await running.run(false);
// App Mode requires a mounted main window when the entry completes.
await running.mainWindowReady;
