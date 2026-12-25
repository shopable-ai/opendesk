(function installPromptAppSettings(global){
'use strict';

function create({identity,verifyPermission,openSettings,quit,windowsManual=false}){
  let open=false,state=windowsManual?'manual':'unavailable',permission=null,settingsError='',quitting=false,quitFailed=false;
  let panel,checkpoint,checkPaste=false,promptText='';
  let followingUpdate=Promise.resolve();
  const labels={enabled:'已启用',denied:'待授权',revoked:'权限已撤销',unverified:'无法检查',unavailable:'暂不可用',
    'insertion-blocked':'插入已暂停',manual:'手动复制'};
  const grantHelp='在系统设置的「辅助功能」中允许「'+identity+'」，再点「重新检查」。仍可复制提示词。';
  const details={denied:grantHelp,revoked:'辅助功能权限已撤销。'+grantHelp,
    unverified:'暂时无法确认辅助功能授权。可打开系统设置核对，再点「重新检查」。你仍可复制提示词。',
    unavailable:'当前环境无法启动窗口跟随与插入。你仍可管理和复制提示词。',
    enabled:'跟随受支持的应用窗口。点快捷词可填写已聚焦的草稿，或复制正文以手动粘贴。',
    manual:windowsManual?'点击词条复制全文，在目标输入框按 Ctrl+V 粘贴。Windows 版不会自动跟随窗口或填写草稿。':
      '快捷栏手动显示，点击词条只复制全文。回到任意软件手动粘贴，或恢复自动跟随。',
    'insertion-blocked':'本次运行已暂停填写和快捷复制。请检查目标草稿，可在管理器选取正文。'};
  function recoveryActions(canFollow){
    if(checkPaste)return ['automationCheck'];
    if(state==='denied'||state==='revoked'||state==='unverified')return ['automationSettings','automationCheck'];
    return canFollow&&state==='unavailable'?['automationCheck']:[];
  }
  function render(window,canFollow){
    if(panel!==window)return;
    return window.postMessage({type:'automation',open,state,status:labels[state],
      ...(windowsManual?{backupHint:'在文件资源管理器中选中 JSON 文件，按 Ctrl+Shift+C 复制路径，再粘贴到这里。'}:{}),
      ...(open&&promptText?{promptText}:{}),
      detail:(checkPaste?'请点「重新检查」核对原稿，或回到快捷栏点词条。原稿中已有的正文不用再粘贴。上次粘贴结束前请勿更换剪贴板内容。':details[state])+settingsError,
      visible:recoveryActions(canFollow),enabled:state==='enabled'});
  }
  function read(){
    try{
      const value=verifyPermission();
      return typeof value==='boolean'?value:null;
    }catch(_){return null;}
  }
  async function requestQuit(window=panel,discard=false){
    if(!window||quitting)return;
    quitting=true;
    try{
      await window.show();
      if(!await window.freezeDraft(discard))throw new Error('未收到编辑器的完整草稿。');
      await checkpoint(discard,quit);
    }catch(error){
      quitFailed=true;
      await window.postMessage({type:'quitState',failed:true,
        detail:(String(error?.message||error)+' 窗口和编辑仍保留。').slice(0,350)});
    }finally{quitting=false;}
  }
  function startQuit(task){void task().catch(error=>console.error('提示词快捷栏退出未完成：'+String(error?.message||error)));}
  function attach(window,actions){
    panel=window;checkpoint=actions.checkpoint;
    const canFollow=typeof actions.setFollowing==='function';
    let startFailed=false;
    if(canFollow&&actions.following()){state='enabled';permission=true;}
    const publish=()=>render(window,canFollow);
    const closeSettings=async()=>{
      if(panel!==window||!open)return;
      open=false;settingsError='';
      await publish();
    };
    function refresh(explicit=false,feedback=''){
      const update=followingUpdate.then(async()=>{
        if(panel!==window)return;
        const previous=state, priorPermission=permission,priorCheck=checkPaste,priorText=promptText;
        if(canFollow){
          permission=read();
          const allowed=permission===true;
          if(!allowed||explicit)startFailed=false;
          if(!startFailed&&actions.automatic?.()!==false&&actions.following()!==allowed){
            try{await actions.setFollowing(allowed);}
            catch(_){startFailed=allowed;}
          }
          if(panel!==window)return;
          checkPaste=actions.canCheckCodexPaste?.()===true;
          promptText=open?actions.pendingPromptText?.()||'':'';
          if(checkPaste)state='insertion-blocked';
          else if(allowed)state=startFailed?'unavailable':actions.automatic?.()===false?'manual':actions.insertionBlocked?.()?'insertion-blocked':'enabled';
          else if(permission===null)state='unverified';
          else state=priorPermission===true||previous==='revoked'?'revoked':'denied';
        }
        if(explicit||state!==previous||checkPaste!==priorCheck||promptText!==priorText){
          settingsError=feedback;
          if(open)await publish();
        }
      });
      followingUpdate=update.catch(()=>{});
      return update;
    }
    const bind=(id,fn)=>window.control(id).on('click',fn);
    bind('settingsOpen',async()=>{
      if(panel!==window)return;
      open=true;
      await refresh(true);
    });
    bind('settingsClose',closeSettings);
    bind('automationSettings',async()=>{
      if(panel!==window||!open||!recoveryActions(canFollow).includes('automationSettings'))return;
      let opened=false;
      try{
        const result=await openSettings();
        opened=result?.opened?.includes('accessibility')===true;
      }catch(_){/* Keep manual recovery available. */}
      if(panel!==window||!open||!recoveryActions(canFollow).includes('automationSettings'))return;
      settingsError=opened?'':' 未能打开系统设置，请手动打开「辅助功能」。';
      await publish();
    });
    bind('automationCheck',async()=>{
      if(panel===window&&open&&recoveryActions(canFollow).includes('automationCheck'))
        await refresh(true,checkPaste?' '+await actions.checkCodexPaste():'');
    });
    bind('close',async()=>{await closeSettings();await actions.hide();});
    if(actions.resumeAutomatic)bind('toolbarAuto',actions.resumeAutomatic);
    bind('quit',()=>startQuit(actions.requestQuit));
    bind('quitRetry',()=>{if(quitFailed)startQuit(()=>requestQuit());});
    bind('quitDiscard',()=>{if(quitFailed)startQuit(()=>requestQuit(panel,true));});
    bind('quitCancel',async()=>{
      if(quitting)return;
      quitFailed=false;await panel.postMessage({type:'quitState',failed:false});
    });
    let polling=false;
    const timer=setInterval(async()=>{
      if(polling||panel!==window||!open&&!canFollow)return;
      polling=true;
      try{
        if(open&&!(await window.getState()).visible)await closeSettings();
        if(canFollow)await refresh();
      }catch(_){/* Window teardown may happen while this read is in flight. */}
      finally{polling=false;}
    },1000);
    window.on('close',()=>{
      clearInterval(timer);
      if(panel!==window)return;
      panel=null;open=false;settingsError='';quitFailed=false;
    });
  }
  // The app-open bridge can still call this hook. Default-on has no pending opt-in.
  return {attach,requestQuit,readPermission:read,cancelPending:async()=>{}};
}
global.OpenDeskPromptAppSettings=Object.freeze({create});
})(globalThis);
