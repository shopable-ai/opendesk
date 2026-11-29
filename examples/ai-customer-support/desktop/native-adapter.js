// App-specific parsing and identity/deduplication. No UI or business reducer.
(function(root) {
  'use strict';
  const names = {t1:'林女士',t2:'陈先生',t3:'周女士'};
  const draftReceiver='support.fixture.draft-command-v1';
  function nodes(snapshot) {
    if (!snapshot || !snapshot.complete || snapshot.truncated || !snapshot.root) throw Error('AX snapshot incomplete');
    const out=[];
    (function visit(n){out.push(n);for(const child of n.children||[])visit(child);})(snapshot.root);
    return out;
  }
  function parse(snapshot) {
    const all=nodes(snapshot), sessions=all.filter(n=>n.identifier==='support.session');
    if(sessions.length!==1||typeof sessions[0].value!=='string')throw Error('Session missing or ambiguous');
    const match=/^(t[123]) · (.+)$/.exec(sessions[0].value);
    if(!match||names[match[1]]!==match[2])throw Error('Session identity not recognized');
    const customerId=match[1], draftNodes=all.filter(n=>n.identifier==='support.draft.'+customerId);
    if(draftNodes.length!==1||typeof draftNodes[0].value!=='string')throw Error('Draft missing or ambiguous');
    const messages=[],seen=new Set();
    for(const n of all.filter(n=>typeof n.identifier==='string'&&n.identifier.startsWith('support.message.'))){
      const id=/^support\.message\.(t[123]-m[1-9]\d*)\.(customer|agent)$/.exec(n.identifier);
      if(!id||!id[1].startsWith(customerId+'-')||seen.has(id[1]))throw Error('Cross-session or duplicate message identity');
      const prefix=(id[2]==='customer'?'客户':'客服')+' · '+id[1]+'\n';
      if(typeof n.value!=='string'||!n.value.startsWith(prefix))throw Error('Message metadata/body disagree');
      const text=n.value.slice(prefix.length);
      if(!text.trim()||text.length>4000)throw Error('Message body invalid');
      seen.add(id[1]);messages.push({id:id[1],who:id[2],text});
    }
    messages.sort((a,b)=>Number(a.id.split('-m')[1])-Number(b.id.split('-m')[1]));
    return {customerId,name:names[customerId],messages,draft:draftNodes[0].value};
  }
  function draftState(value){
    if(typeof value!=='string'||value.length>4096)return null;
    try{
      const state=JSON.parse(value);
      return state?.version===1&&Number.isSafeInteger(state.epoch)&&state.epoch>=0?state:null;
    }catch{return null;}
  }
  function fixtureDraftState(snapshot){
    const receivers=nodes(snapshot).filter(n=>n.identifier===draftReceiver);
    return receivers.length===1?draftState(receivers[0].value):null;
  }
  function fixtureAutoProof(state,win,conversation){
    if(!state||state.active!==true||state.pid!==win.pid||state.windowId!==win.handle||
      state.customerId!==conversation.customerId||!Array.isArray(state.arrivals))return null;
    const customers=new Set(conversation.messages.filter(m=>m.who==='customer').map(m=>m.id));
    if(state.arrivals.length!==customers.size)return null;
    const arrivals=new Map();
    for(const item of state.arrivals){
      if(!customers.has(item?.messageId)||arrivals.has(item.messageId))return null;
      const epoch=item.epoch===undefined?null:item.epoch;
      if(epoch!==null&&(!Number.isSafeInteger(epoch)||epoch<0||epoch>state.epoch))return null;
      arrivals.set(item.messageId,epoch);
    }
    return {epoch:state.epoch,arrivals};
  }
  function create(target) {
    let generation=0,revision=0,current=null,fingerprint='',enabled=true;
    let draftEpoch=null,baselineProof=null,eligibleArrivals=[];
    const seen=new Map();
    return {
      get current(){return current;},
      get draftEpoch(){return draftEpoch;},
      invalidate(reason){
        generation++;fingerprint='';
        baselineProof=null;eligibleArrivals=[];
        if(!current)return null;
        current={...current,revision:++revision,binding:{...current.binding,generation},observing:false,queryEligible:false,reason};
        return current;
      },
      revoke(){enabled=false;return this.invalidate('观察授权已撤销');},
      accept(win,snapshot){
        if(!enabled)throw Error('Observation authorization revoked');
        if(win.pid!==target.pid||win.exePath!==target.exePath||!win.handle||!win.isForeground)throw Error('Unverified target');
        const conversation=parse(snapshot),latest=conversation.messages.filter(m=>m.who==='customer').at(-1);
        const identity=[win.pid,win.handle,conversation.customerId,latest?.id||'none'].join(':');
        const contextChanged=!!current&&JSON.stringify(current.conversation.messages)!==JSON.stringify(conversation.messages);
        const state=fixtureDraftState(snapshot);
        const nextEpoch=state?.epoch??null;
        const continuityChanged=nextEpoch!==draftEpoch;
        const last=current?.binding;
        if(!last||last.windowId!==win.handle||last.customerId!==conversation.customerId||last.messageId!==(latest?.id||'none')||!current.observing||contextChanged||continuityChanged)generation++;
        const events=[];
        for(const m of conversation.messages){
          const key=win.pid+':'+win.handle+':'+conversation.customerId+':'+m.id,old=seen.get(key);
          const content=JSON.stringify([m.who,m.text]);
          if(old!==undefined&&old!==content)throw Error('Same message identity changed body');
          if(old===undefined){if(seen.size>=2000)throw Error('Observation budget exhausted; explicit relaunch required');seen.set(key,content);events.push({...m,customerId:conversation.customerId,source:{backend:snapshot.backend,requestId:snapshot.requestId,pid:win.pid,windowId:win.handle,identifier:'support.message.'+m.id+'.'+m.who}});}
        }
        const proof=fixtureAutoProof(state,win,conversation);
        const continuous=!!proof&&baselineProof?.epoch===proof.epoch&&current?.observing&&
          last.pid===win.pid&&last.windowId===win.handle&&last.customerId===conversation.customerId;
        const prior=current?.conversation.messages;
        if(!continuous||!prior.every((m,i)=>{
          const observed=conversation.messages[i];
          return observed?.id===m.id&&observed.who===m.who&&observed.text===m.text&&
            proof.arrivals.get(m.id)===baselineProof.arrivals.get(m.id);
        }))eligibleArrivals=[];
        else if(contextChanged){
          const appended=conversation.messages.slice(prior.length).filter(m=>m.who==='customer');
          const arrived=new Set(events.map(m=>m.id));
          eligibleArrivals=appended.every(m=>arrived.has(m.id))?appended.map(m=>m.id):[];
        }
        if(!proof||conversation.messages.at(-1)?.who!=='customer'||
          !eligibleArrivals.every(id=>proof.arrivals.get(id)===proof.epoch))eligibleArrivals=[];
        baselineProof=proof;
        const queryEligible=eligibleArrivals.length>0;
        const key=JSON.stringify([identity,conversation,nextEpoch,queryEligible]);
        const changed=key!==fingerprint;fingerprint=key;
        draftEpoch=nextEpoch;
        if(changed){
          current={type:'support.observation',revision:++revision,
            binding:{generation,pid:win.pid,windowId:win.handle,customerId:conversation.customerId,messageId:latest?.id||'none'},
            conversation:{name:conversation.name,messages:conversation.messages,draft:conversation.draft},observing:true,queryEligible};
        }
        return {observation:current,changed,events};
      },
      matches(binding){return !!current&&current.observing&&!!binding&&['generation','pid','windowId','customerId','messageId'].every(k=>current.binding[k]===binding[k]);},
      matchesAutomatic(binding,snapshot,conversation,win){
        if(!this.matches(binding)||!eligibleArrivals.length)return false;
        const proof=fixtureAutoProof(fixtureDraftState(snapshot),win,conversation);
        return !!proof&&proof.epoch===baselineProof?.epoch&&
          eligibleArrivals.every(id=>proof.arrivals.get(id)===proof.epoch);
      },
      validateFill(request){
        if(!request||request.type!=='support.fillDraft'||typeof request.requestId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(request.requestId)||!this.matches(request.binding))throw Error('Stale draft request');
        if(typeof request.text!=='string'||!request.text.trim()||request.text.length>4000||typeof request.expectedDraft!=='string')throw Error('Invalid draft request');
        if(current.conversation.draft!==request.expectedDraft)throw Error('Draft changed since selection');
        if(request.expectedDraft!=='')throw Error('Existing manual draft preserved');
        return request.text;
      }
    };
  }
  root.OpenDeskSupportNative={nodes,parse,create,draftReceiver,draftState,fixtureDraftState};
})(globalThis);
