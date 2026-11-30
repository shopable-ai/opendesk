(function installPromptAppSettings(global){
'use strict';

function create({identity,verifyPermission,openSettings,quit}){
  let open=false,state='closed',permission=null,selected='',settingsError='',quitting=false,quitFailed=false;
  let panel,checkpoint,setFollowing;
  const labels={closed:'关闭',waiting:'等待授权',denied:'未授权',revoked:'已暂停',
    unverified:'已暂停',restored:'已暂停',unavailable:'关闭 · 无可用目标',enabled:'开启'};
  const details={closed:'窗口跟随与插入已关闭。你仍可管理和复制提示词。',
    waiting:'如需继续，请在「辅助功能」中为「'+identity+'」授权（未列出时可用 + 添加此应用），再回这里核对。',
    denied:'未授予辅助功能权限。可打开系统设置；继续时请主动重新启用。',
    revoked:'辅助功能权限已撤销。权限恢复后仍需重新启用并选择目标。',
    unverified:'无法核对当前辅助功能权限。自动化保持关闭。',
    restored:'辅助功能权限已恢复。仍需主动重新启用并选择目标。',
    unavailable:'权限已核对。当前开发版没有已验证的编辑器写入能力；你仍可手动复制。',
    enabled:'自动跟随 Codex、Claude Code 与 OpenCode。写入前会核对草稿、选区和输入法状态。无法核对时，可在管理器中复制正文。'};
  function render(){
    const visible=[];
    if(state!=='closed')visible.push('automationSettings','automationCheck');
    if(state==='waiting')visible.push('automationCancel');
    else if(state!=='closed')visible.push('automationDisable');
    if(state==='unavailable')visible.push('targetChoices','targetStatus');
    return panel.postMessage({type:'automation',open,status:'自动化：'+labels[state],detail:details[state]+settingsError,visible,
      enabled:state==='enabled',retry:!['closed','waiting','enabled'].includes(state),target:selected?selected+' 尚未验证；请手动复制。':'选择要核对的编辑器'});
  }
  function read(){
    try{return verifyPermission();}catch(_){return null;}
  }
  function refresh(active=false){
    settingsError='';
    const before=permission;permission=read();
    if(permission!==true)selected='';
    const available=setFollowing?'enabled':'unavailable';
    if(active)state=permission===true?available:permission===false?'waiting':'unverified';
    else if(state==='waiting')state=permission===true?available:permission===false?'denied':'unverified';
    else if(state!=='closed'){
      if(permission===null)state='unverified';
      else if(permission===false&&before===true)state='revoked';
      else if(permission===true&&state!==available)state='restored';
      else if(permission===false&&state==='unverified')state='denied';
    }
  }
  async function updateFollowing(){
    if(setFollowing)await setFollowing(state==='enabled');
    await render();
  }
  async function closeSettings(){
    open=false;settingsError='';
    if(state==='waiting'){state='closed';permission=null;selected='';}
    await render();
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
    setFollowing=actions.setFollowing;
    if(actions.following?.()){state='enabled';permission=true;}
    const bind=(id,fn)=>panel.control(id).on('click',fn);
    bind('settingsOpen',async()=>{
      if(open){await closeSettings();return;}
      open=true;
      if(state!=='closed'&&state!=='waiting')refresh();
      await updateFollowing();
    });
    bind('settingsClose',closeSettings);
    bind('automationEnable',async()=>{
      if(!open||state==='waiting'||state==='enabled')return;
      selected='';refresh(true);await updateFollowing();
    });
    for(const id of ['automationCancel','automationDisable'])bind(id,async()=>{
      if(!open)return;
      state='closed';permission=null;selected='';settingsError='';await updateFollowing();
    });
    bind('automationSettings',async()=>{
      if(!open||state==='closed')return;
      try{
        const result=await openSettings();
        settingsError=result?.opened?.includes('accessibility')?'':' 未能打开系统设置，请手动打开「辅助功能」。';
      }catch(_){settingsError=' 未能打开系统设置，请手动打开「辅助功能」。';}
      await render();
    });
    bind('automationCheck',async()=>{if(open&&state!=='closed'){refresh();await updateFollowing();}});
    for(const [key,label] of [['targetCodex','Codex'],['targetClaude','Claude Code'],['targetOpenCode','OpenCode']]){
      bind(key,async()=>{
        if(!open||state!=='unavailable')return;
        refresh();
        if(state==='unavailable')selected=label;
        await render();
      });
    }
    bind('close',async()=>{await closeSettings();await actions.hide();});
    bind('quit',()=>startQuit(actions.requestQuit));
    bind('quitRetry',()=>{if(quitFailed)startQuit(()=>requestQuit());});
    bind('quitDiscard',()=>{if(quitFailed)startQuit(()=>requestQuit(panel,true));});
    bind('quitCancel',async()=>{
      if(quitting)return;
      quitFailed=false;await panel.postMessage({type:'quitState',failed:false});
    });
    const timer=setInterval(async()=>{
      if(!open&&state==='closed')return;
      try{
        if(open&&!(await panel.getState()).visible){await closeSettings();return;}
        if(state==='closed'||state==='waiting')return;
        const before=state;refresh();
        if(before!==state)await updateFollowing();
      }catch(_){/* Window teardown may happen while this read is in flight. */}
    },1000);
    window.on('close',()=>{
      clearInterval(timer);
      if(panel!==window)return;
      panel=null;open=false;settingsError='';quitFailed=false;
      if(state==='waiting'){state='closed';permission=null;selected='';}
    });
  }
  return {attach,requestQuit,readPermission:read,cancelPending:async()=>{if(state==='waiting')await closeSettings();}};
}
global.OpenDeskPromptAppSettings=Object.freeze({create});
})(globalThis);
