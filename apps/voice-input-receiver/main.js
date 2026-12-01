'use strict';
const app = automation.app;
const caps = app.getCapabilities();
if (!caps.available || caps.packageId !== 'com.opendesk.voice-input-receiver') throw Error('Use OpenDesk -app with this package');
for (const name of ['core.js','voice-buffer.js','service.js','external-target.js']) (0,eval)(File.read(File.join(Execution.scriptDir,name))+'\n//# sourceURL='+name);
const home=System.getEnv('HOME')||System.getEnv('USERPROFILE');
const override=System.getEnv('OPENDESK_APP_DATA_DIR');
if(!override&&!home)throw Error('App data root unavailable');
const root=override||File.join(home,'.opendesk','apps','com.opendesk.voice-input-receiver');
File.ensureDir(root);
const dbPath=File.join(root,'voice-receiver.sqlite');
if(!File.stat(dbPath))File.writeNew(dbPath,'');
if(File.stat(dbPath).type!=='file')throw Error('Invalid database path');
const db=await SQLite.open({path:dbPath,mode:'rw',timeoutMs:5000});
const receiver=VoiceReceiverService(VoiceReceiverCore,db,()=>crypto.randomUUID());
try{await receiver.initialize();}catch(e){await db.close();throw Error('Voice receiver database initialization failed');}
let hook=null,windowHandle=null,quitting=false,editRevision=null,renderTask=null,renderDirty=false,opening=null;
const html='<main><header><h2>语音输入接收器</h2><p id="status">初始化</p><p id="device"></p><p>LAN：关闭（尚未资格化） · 本机测试设备需手动授权</p></header>'+
'<div class="buttons"><button id="enable">启用本机测试设备</button><button id="bind">绑定文稿（30 分钟）</button><button id="pause">暂停</button><button id="revoke">撤权</button></div>'+
'<div class="buttons"><button id="config">复制测试连接配置</button><button id="copy">复制文稿</button><button id="voice-buffer" title="复制临时语音缓存" disabled>语音缓存 0</button><button id="external">外部目标资格检查</button><button id="load">暂停并修改文稿</button><button id="quit">退出</button></div>'+
'<p class="hint">连接配置含本机临时凭据，仅给同机可信测试程序，避免同步剪贴板。外部应用自动输入未资格化。</p>'+
'<label for="editor">受控文稿（持久保存）</label><textarea id="editor" readonly rows="9"></textarea>'+
'<label for="revision">本地修改区（先暂停并载入）</label><textarea id="revision" rows="4"></textarea><button id="save">保存修改</button><p id="notice"></p></main>';
const css='body{font:14px system-ui;margin:0;background:#f7f8fa;color:#20252e}main{padding:16px;display:grid;gap:9px}header h2{font-size:19px;margin:0}p{margin:3px 0;overflow-wrap:anywhere}.buttons{display:flex;flex-wrap:wrap;gap:6px}button{border:1px solid #c9ced7;border-radius:7px;padding:7px 10px;background:white;color:#20252e}#voice-buffer:disabled{opacity:.48}textarea{box-sizing:border-box;width:100%;font:14px system-ui;resize:vertical;border:1px solid #c9ced7;border-radius:7px;padding:8px;background:white;color:#20252e}.hint{font-size:12px;color:#596272}label{font-weight:600}';
function render(){
  renderDirty=true;
  if(renderTask)return renderTask;
  renderTask=(async()=>{
    while(renderDirty&&!quitting){
      renderDirty=false;
      if(!windowHandle)return;
      const s=receiver.getState();
      const status=s.fault?'存储故障：已停止':!s.enabled?'未授权测试设备':s.paused?'已暂停':s.applyReady?'接收并写入受控文稿':'接收（尚未绑定文稿）';
      const bufferWarning=s.voiceBuffer.warning==='BUFFER_FULL'?' · 缓存已满，超限文字仅保留投递记录':s.voiceBuffer.warning==='SCOPE_MISMATCH'?' · 缓存目标不同，未混合；请先复制并清空':'';
      await windowHandle.control('status').update({text:status+bufferWarning});
      await windowHandle.control('voice-buffer').update({text:'语音缓存 '+s.voiceBuffer.count,disabled:s.fault||!s.voiceBuffer.count});
      await windowHandle.control('device').update({text:'本机测试身份：'+s.peer.senderId.slice(0,8)+' · epoch '+s.peer.pairingEpoch.slice(0,8)+' · 文稿版本 '+s.doc.revision});
      await windowHandle.control('editor').update({value:s.doc.content});
    }
  })().catch(()=>console.error('VOICE_RECEIVER_RENDER_FAILED')).finally(()=>{renderTask=null;if(renderDirty&&!quitting)render();});
  return renderTask;
}
async function notice(t){if(windowHandle&&!quitting){try{await windowHandle.control('notice').update({text:t});}catch(e){console.error('VOICE_RECEIVER_UI_NOTICE_FAILED');}}}
function createHook(){
  if(hook)return;
  hook=Webhook.listen('voice-input-receiver',async request=>{
    const response=await receiver.route(request);
    // Renderer is a projection of the transaction; don't alter receipt truth
    // or expose document text if the UI host is unavailable.
    render().catch(()=>{});
    return response;
  },{maxRequestBytes:262144,maxResponseBytes:262144,maxQueuedRequests:32,maxQueuedBytes:2097152,handlerTimeoutMs:10000});
}
async function quit(){
  if(quitting)return;quitting=true;
  if(hook){hook.close();hook=null;}
  if(renderTask)await renderTask.catch(()=>{});
  try{await receiver.shutdown();}finally{await app.quit();}
}
async function action(fn){if(quitting)return;try{await fn();await render();}catch(e){await notice('操作未完成：'+(e.status?e.code:'本地操作失败'));}}
async function open(){
  if(opening)return opening;
  opening=(async()=>{
  if(!windowHandle){
    windowHandle=await ui.createWindow({id:caps.mainWindowId,title:'Voice Input Receiver',position:{mode:'anchor',size:{width:650,height:690},horizontal:'center',vertical:'center',display:'primary'},content:{html,css}});
    const click=(id,fn)=>windowHandle.control(id).on('click',()=>action(fn));
    click('enable',async()=>{createHook();await receiver.localEnable();await notice('仅本机测试通道已启用。');});
    click('bind',async()=>{await receiver.localBind();editRevision=null;await notice('已授权当前测试设备追加到受控文稿，历史收件不自动补发。');});
    click('pause',async()=>{await receiver.localPause();await notice('已暂停新接收及自动输入，仍可查询已接收回执。');});
    click('revoke',async()=>{if(hook){hook.close();hook=null;}await receiver.localRevoke();editRevision=null;await notice('旧测试连接及 epoch 已撤销，临时语音缓存已清空，投递记录保留。');});
    click('config',async()=>{if(!hook)throw Error('no connection');const config=await receiver.configuration();clipboard.copy(JSON.stringify({transport:'loopback-webhook',url:hook.url,headers:hook.requestHeaders(),dbPath,...config}));await notice('已主动复制临时配置；请仅保存到权限受限的本机测试文件。');});
    click('external',async()=>{const result=VoiceReceiverExternalTargetStatus(Accessibility);await notice('外部编辑目标未获资格：'+result.code+'；只允许主动复制，不执行键盘操作。');});
    click('copy',async()=>{clipboard.copy(receiver.getState().doc.content);await notice('已复制文稿；不代表已输入外部应用。');});
    click('voice-buffer',async()=>{const n=await receiver.localCopyBuffer(text=>clipboard.copy(text));await notice('已复制 '+n+' 段语音缓存；缓存仍保留，不代表已粘贴。');});
    click('load',async()=>{await receiver.localPause();const d=receiver.getState().doc;editRevision=d.revision;await windowHandle.control('revision').update({value:d.content});await notice('修改区已载入。保存前不得重新绑定。');});
    click('save',async()=>{if(editRevision===null)throw Error('load first');const v=await windowHandle.control('revision').getState();await receiver.localEdit(v.value,editRevision);editRevision=null;await notice('已保存修改，旧范围锚点失效。');});
    click('quit',quit);
  }
  if(!quitting){await render();await windowHandle.show();}
  })().finally(()=>{opening=null;});return opening;
}
app.onAction(async event=>{if(event.id==='app.quit-requested')await quit();else if(event.id==='opendesk.open'&&!quitting)await open();else if(event.id==='voice-buffer.clear'&&!quitting)await action(async()=>{const n=await receiver.localClearBuffer();await notice('已清空 '+n+' 段临时语音缓存；投递记录保留。');});},{guardQuit:true});
try{await open();}catch(e){if(hook)hook.close();await receiver.shutdown();throw Error('Voice receiver UI startup failed');}
console.log('VOICE_RECEIVER_APP_LOADED (LAN disabled; loopback requires local approval)');
