// Private native control plane. The web page receives neither this object nor
// a general native bridge. Pairing always begins with a genuine toolbar action.
(function(root){
  'use strict';
  const recoveryCodes=new Set(['BUSY','LOCKED','UNKNOWN','STORAGE_BLOCKED','SELECTION_CHANGED','CAPACITY','SAVED_PROJECTION_FAILED']);
  // FloatingWindow is served by the same execution's Custom UI host as the toolbar.
  function createPanel(){
    let active=null;
    async function choose(title,body,buttons,askCode=false){
      const panel=new FloatingWindow({title,orientation:'vertical',alwaysOnTop:true,
        position:{mode:'anchor',horizontal:'center',vertical:'center',display:'active'}});
      let settle,finished,clicked=false;
      const cleanup=new Promise(resolve=>{finished=resolve;});
      const answer=new Promise(resolve=>{settle=resolve;});
      const cancelled=askCode?null:-1;
      const lines=body.split('\n').flatMap(line=>{
        const chars=Array.from(line);
        const width=/[^\x00-\x7f]/.test(line)?16:28;
        const parts=[];
        for(let i=0;i<chars.length;i+=width)parts.push(chars.slice(i,i+width).join(''));
        return parts;
      });
      // Fail closed if the address or local path cannot be shown in full.
      if(lines.length>15)throw new Error('Browser access details exceed the native panel');
      lines.forEach((line,i)=>panel.addLabel('line'+i,line,{width:240}));
      if(askCode)panel.addInput('code','Pairing code / 配对码',{maxLength:6,width:240});
      if(buttons.length>1)panel.addSelect('choice','Action / 操作',{
        options:buttons.map((label,i)=>({value:String(i),label})),value:'0',width:240});
      panel.addButton('select','Confirm / 确认',{text:'OK'},async()=>{
        if(clicked||active?.panel!==panel)return;
        clicked=true;
        try{
          const pick=buttons.length>1?Number((await panel.getControlState('choice')).value):0;
          const result=askCode?(pick===1?(await panel.getControlState('code')).value:null):pick;
          if(active?.panel===panel)settle(result);
        }catch(_){settle(cancelled);}
      });
      panel.on('close',()=>settle(cancelled));
      active={panel,cancel:()=>{settle(cancelled);return cleanup;}};
      try{await panel.show();return await answer;}
      finally{
        try{await panel.close();}
        finally{if(active?.panel===panel)active=null;finished();}
      }
    }
    return {choose,show:()=>active?.panel.show(),cancel:()=>active?.cancel()};
  }
  function create({bridge,library,language,stop,fallback,failed,panel=createPanel()}){
    let control=null,opening=null,lastOpen=-Infinity,closed=false,prior=null,ending=null;
    const work=new Set();
    const closedReply={ok:false,code:'CLOSED'};
    function track(fn){
      if(closed)return Promise.resolve(closedReply);
      const task=Promise.resolve().then(()=>closed?closedReply:fn());
      work.add(task);
      const remove=()=>work.delete(task);
      void task.then(remove,remove);
      return task;
    }
    function end(){
      if(!ending){
        closed=true;panel.cancel();
        // Begin revocation before awaiting local work. A prepared operation
        // must not take a later replacement fence just because we are draining.
        ending=(async()=>{
          await bridge.end();
          // Observe host settlement, including durable receipts or pending
          // intents. A browser response or callback is never needed here.
          await Promise.allSettled([...work]);
          await bridge.finishEnd();
        })().catch(error=>{bridge.close();throw error;});
      }
      return ending;
    }
    function state(){
      const value=JSON.parse(bridge.state());
      if(!value.busy)prior=value;
      return value.busy&&prior&&value.libraryLabel===prior.libraryLabel?{...value,grants:prior.grants}:value;
    }
    const en=()=>language()==='en-US';
    const tr=(zh,english)=>en()?english:zh;
    const title=()=>tr('提示词快捷栏 · 浏览器访问','Prompt Shortcuts · Browser Access');
    function choose(body,actions){
      return panel.choose(title(),body,actions);
    }
    function selectedLocation(){
      try{return library.nativeLocation()||null;}catch(_){return null;}
    }
    function identity({address,roundId},location=selectedLocation()){
      // This path stays in the native dialog. Keep controls and direction changes
      // in a directory name from impersonating a separate line or field.
      const shown=location?JSON.stringify(location).replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u007f-\u009f\u2028\u2029]/gu,
        char=>'\\u{'+char.codePointAt(0).toString(16)+'}'):
        tr('不可用','Unavailable');
      return [tr('编辑器地址：','Editor address: ')+address,tr('提示词库位置：','Prompt library location: ')+shown,
        ...(roundId?[tr('配对轮次：','Pairing round: ')+roundId]:[])].join('\n');
    }
    const tell=body=>choose(body,[tr('关闭','Close')]);
    async function launch(){
      if(closed)return;
      if(bridge.ready()!==true)return fallback();
      const location=selectedLocation();
      if(!location||(!bridge.active()&&await track(()=>bridge.start((op,slot,raw,fence,nativeReplace,checkpoint,respond)=>{
        async function replace(fn){
          let failed=false,error;
          const allowed=await nativeReplace(()=>{try{fn();}catch(e){failed=true;error=e;}});
          if(failed)throw error;
          return allowed;
        }
        void track(()=>library.dispatch(op,JSON.parse(raw),{slot,fence,replace,checkpoint,transportOwnsDelivery:true}))
          .then(result=>respond(JSON.stringify(result)))
          .catch(()=>respond('{"ok":false,"code":"UNAVAILABLE"}'));
      },location))!==true)){
        if(!closed&&await choose(tr('本地编辑器未能启动。','The local editor could not start.'),
          [tr('关闭','Close'),tr('使用原生管理器…','Use native manager…')])===1&&!closed)await fallback();
        return;
      }
      if(closed)return;
      const roundId=await bridge.openRound();
      if(closed)return;
      if(!roundId){
        await tell(tr('暂时无法开启配对。如果已有两个授权标签，请先撤销一个，再重试。',
          'Pairing is unavailable. If two tabs already have access, revoke one and try again.'));
        return;
      }
      // Save the endpoint for this launch; never substitute a restarted listener's address.
      const launched=state();
      if(!launched.active||!launched.address||!launched.libraryLabel)return retiredLaunch();
      let accepted=false;
      try{accepted=await bridge.requestBrowserLaunch(roundId,launched.libraryLabel);}catch(_){}
      if(closed)return;
      const arrival=await bridge.waitForPage(roundId,launched.libraryLabel);
      if(closed||arrival==='reached')return;
      const current=state();
      if(arrival!=='timeout'||!current.active||current.libraryLabel!==launched.libraryLabel||
          (!current.busy&&current.roundId!==roundId))return retiredLaunch();
      if(current.pageReached)return;
      const message=accepted?tr('系统已接受打开请求，但尚未收到编辑器页面的响应。',
        'The system accepted the browser launch request, but the editor page has not checked in.'):
        tr('未能确认系统打开浏览器，且尚未收到编辑器页面的响应。',
          'The system did not confirm the browser launch, and the editor page has not checked in.');
      const pick=await choose(message+'\n'+identity({...launched,roundId})+'\n'+
        tr('可在普通浏览器中手动输入该地址。也可从栏顶图标选择「打开新锁定标签」重新开始。',
          'You can enter this address in a regular browser. To start over, use Open a new locked tab from the bar icon.'),
        [tr('保留配对，关闭提示','Keep pairing open and close'),tr('取消此次配对','Cancel this pairing')]);
      if(!closed&&pick===1)await bridge.cancel(roundId,launched.libraryLabel);
    }
    function retiredLaunch(){
      return tell(tr('此次浏览器请求已失效。请回到快捷栏，重新点击栏顶 OpenDesk 图标。',
        'This browser request is no longer active. Click the OpenDesk icon on the bar to try again.'));
    }
    async function approve(initial){
      const {roundId}=initial;
      const location=selectedLocation();
      const stillSelected=()=>{
        const latest=state();
        return location&&selectedLocation()===location&&latest.active&&latest.address===initial.address&&latest.libraryLabel===initial.libraryLabel&&
          (latest.busy||(latest.roundOpen&&latest.pending&&latest.roundId===roundId));
      };
      if(!roundId||!initial.address||!initial.libraryLabel)return;
      const abandon=async()=>{if(!closed)await bridge.cancel(roundId,initial.libraryLabel);};
      const stale=async()=>{
        await abandon();
        if(!closed)await tell(tr('提示词库或配对轮次已变更。未授权。','The prompt library or pairing round changed. Access was not granted.'));
      };
      if(!stillSelected())return stale();
      const details=identity(initial,location);
      const code=await panel.choose(title(),details+'\n'+tr('核对地址与轮次，输入锁定页上的六位配对码。',
        'Match the address and round. Enter the six digits from your locked page.'),
        [tr('取消','Cancel'),tr('继续','Continue')],true);
      if(closed)return;
      if(code==null)return abandon();
      if(!/^\d{6}$/.test(code)){
        await choose(tr('需要六位数字。未授权。','Enter exactly six digits. Access was not granted.'),[tr('关闭','Close')]);return;
      }
      if(!stillSelected())return stale();
      const permission=await choose(details+'\n'+tr('只读允许查看与下载备份；读写也可更改提示词及保存草稿。',
        'Read only allows viewing and export. Read and write also allows editing and saving drafts.'),
        [tr('取消','Cancel'),tr('允许只读','Allow read only'),tr('继续配置读写','Set up read and write')]);
      if(closed)return;
      if(permission!==1&&permission!==2)return abandon();
      let slot='';
      if(permission===2){
        if(!stillSelected())return stale();
        const latest=state();
        const occupied=new Set(latest.grants.map(g=>g.slot));
        const slots=library.slots().filter(item=>!occupied.has(item.id))
          .sort((a,b)=>Number(b.pending)-Number(a.pending)||(b.updatedAt||0)-(a.updatedAt||0));
        const pick=await choose(tr('建立新草稿槽，或明确选回一个非活动槽。','Create a new draft slot or choose an inactive slot.'),
          [tr('取消','Cancel'),tr('使用新槽','Use a new slot'),...(slots.length?[tr('选择旧槽…','Choose an existing slot…')]:[])]);
        if(closed)return;
        if(pick!==1&&(pick!==2||!slots.length))return abandon();
        if(pick===2){
          // Page the native chooser; never display a saved draft's contents.
          for(let index=0;index<slots.length;index+=5){
            const batch=slots.slice(index,index+5),more=index+5<slots.length;
            const pickSlot=await choose(tr('选择此标签可恢复的槽。','Choose the slot this tab may recover.'),
              [tr('取消','Cancel'),...batch.map(s=>s.name+' · '+(s.updatedAt?new Date(s.updatedAt).toLocaleString():tr('未知时间','Unknown time'))+
                (s.pending?tr(' · 待核对',' · Needs verification'):'')),...(more?[tr('下一页','Next')]:[])]);
            if(closed)return;
            if(!Number.isInteger(pickSlot)||pickSlot<1)return abandon();
            if(pickSlot<=batch.length){slot=batch[pickSlot-1].id;break;}
            if(!more||pickSlot!==batch.length+1)return abandon();
          }
          if(!slot)return abandon();
        }
        if(await choose(details+'\n'+tr('允许此标签修改上述提示词库？','Allow this tab to change this prompt library?'),
          [tr('取消','Cancel'),tr('允许读写','Allow read and write')])!==1)return abandon();
      }
      if(closed)return;
      if(!stillSelected())return stale();
      const ok=await bridge.approve(roundId,initial.libraryLabel,location,code,permission===1?'read':'write',slot);
      if(closed)return;
      await choose(ok?tr('已批准。切回浏览器中的申请标签。','Approved. Return to the tab that requested access.'):
        tr('无法完成配对。请核对提示词库、当前轮次、配对码和草稿槽后重试。未授权。',
          'Pairing could not complete. Check the library, current round, code and draft slot before trying again. Access was not granted.'),[tr('关闭','Close')]);
    }
    async function revoke(current){
      const buttons=[tr('取消','Cancel'),tr('撤销全部','Revoke all'),...current.grants.map(g=>
        tr('撤销标签 ','Revoke tab ')+g.displayLabel+(g.permission==='write'?tr('（读写）',' (read and write)'):tr('（只读）',' (read only)')))];
      const pick=await choose(identity(current)+'\n'+tr('请核对浏览器标签上显示的标记。撤销后浏览器将失去访问权限，已确认的保存和草稿会保留。',
        'Match the label shown in the browser tab. Revocation removes access. Confirmed saves and draft checkpoints remain.'),buttons);
      if(closed||pick<1)return;
      const selected=pick===1?null:current.grants[pick-2];
      if(pick!==1&&!selected)return;
      const revoking=bridge.revoke(selected?.id??'');
      await revoking;
      for(const g of selected?[selected]:current.grants)library.release(g.slot);
      if(!closed)await choose(tr('访问已撤销。','Access revoked.'),[tr('关闭','Close')]);
    }
    async function recover(){
      const storage=state().busy?null:library.exitState();
      const busy=!storage||storage.hasActiveOperation;
      let reply;
      if(busy)reply={code:'BUSY'};
      else if(storage.hasPending||storage.storageBlocked){
        try{reply=await track(()=>library.recover());}catch(_){reply={code:'STORAGE_BLOCKED'};}
      }else reply={ok:true};
      if(closed)return;
      const code=recoveryCodes.has(reply?.code)?reply.code:reply?.ok===true?'':'STORAGE_BLOCKED';
      const message=code?code==='SAVED_PROJECTION_FAILED'?tr('库状态已核对，但快捷栏未能刷新。','Library checked; the shortcut bar could not refresh.'):
        tr('暂时无法完成恢复。','Recovery could not finish.'):
        reply.resolution==='committed'?tr('已恢复：上次更改已提交。','Recovered: the previous change was committed.'):
        reply.resolution==='not_committed'?tr('已恢复：上次更改未提交。','Recovered: the previous change was not committed.'):
        tr('已恢复：没有待核对的更改。','Recovered: no change needs verification.');
      await choose(message+(code?' ('+code+')':''),[tr('关闭','Close')]);
    }
    function access(){
      if(closed)return;
      if(control)return panel.show();
      control=(async()=>{
        const saved=state();
        const items=[[tr('关闭','Close'),()=>{}]];
        if(saved.pending&&saved.roundOpen&&saved.roundId)items.push([tr('输入配对码…','Enter pairing code…'),()=>approve(saved)]);
        if(saved.active){
          items.push([tr('找回现有标签','Find the current tab'),()=>choose(
            tr('请在浏览器中查找此地址。此操作不创建标签。','Look for this address in your browser. This does not open a new tab.')+'\n'+identity(saved),[tr('关闭','Close')])]);
          if(!saved.busy)items.push([tr('打开新锁定标签','Open a new locked tab'),launch]);
        }
        if(saved.pending||saved.grants.length||saved.busy)items.push([tr('撤销访问…','Revoke access…'),()=>revoke(saved)]);
        const storage=saved.busy?null:library.exitState();
        if(storage&&!storage.hasActiveOperation&&(storage.hasPending||storage.storageBlocked))
          items.push([tr('核对并恢复提示词库…','Check and recover the prompt library…'),recover]);
        items.push([tr('使用原生管理器…','Use native manager…'),fallback]);
        items.push([tr('结束提示词快捷栏…','Close Prompt Shortcuts…'),stop]);
        const pick=await choose(saved.active?tr('仅批准您刚刚在浏览器发起的请求。','Approve only a request you just made in the browser.')+'\n'+identity(saved)+
          (saved.roundOpen?'\n'+(saved.pageReached?tr('已收到编辑器页面的响应。','The editor page checked in.'):
            tr('尚未收到编辑器页面的响应。','The editor page has not checked in.')):''):
          tr('浏览器访问尚未开启。回到快捷栏并点栏顶 OpenDesk 图标。','Browser access is inactive. Click the OpenDesk icon at the top of the shortcut bar.'),items.map(row=>row[0]));
        if(!closed&&items[pick])await items[pick][1]();
      })().catch(()=>{if(!closed)return failed();}).finally(()=>{control=null;});
      return control;
    }
    async function logo(){
      const at=Date.now();
      if(closed||opening||control||at-lastOpen<2000)return;
      lastOpen=at;
      const current=state();
      if(current.grants.length||current.roundOpen||current.busy)return access();
      opening=launch().catch(()=>{if(!closed)return failed();}).finally(()=>{opening=null;});
      return opening;
    }
    function reopen(){
      if(closed||bridge.ready()!==true)return false;
      const current=state();
      if(!current.active||!current.pending&&!current.grants.length)return false;
      void access().catch(()=>{if(!closed)return failed();});
      return true;
    }
    const confirmExit=async()=>await choose(tr('退出会撤销网页访问并结束本机编辑器。',
      'Quitting revokes browser access and stops the local editor.'),[tr('取消','Cancel'),tr('退出','Quit')])===1;
    return Object.freeze({logo,reopen,confirmExit,cancelPanel:()=>panel.cancel(),track,end,
      close(){if(!closed){closed=true;panel.cancel();bridge.close();}}});
  }
  root.OpenDeskPromptBrowserHost=Object.freeze({create});
})(globalThis);
