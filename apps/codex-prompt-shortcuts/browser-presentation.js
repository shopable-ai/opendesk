// Versioned display data for the bundled browser manager; no library or grant input.
(function(root){
  'use strict';
  const schema=1,maxBytes=8192,cacheBytes=maxBytes*2+512,timeout=1500;
  const sourceEnv='OPENDESK_PROMPT_MANAGER_CONFIG_URL';
  const fields=['heading','subtitle'];
  const bundled=Object.freeze({
    'zh-CN':Object.freeze({heading:'提示词快捷栏',subtitle:'管理此 OpenDesk 提示词库。'}),
    'en-US':Object.freeze({heading:'Prompt Shortcuts',subtitle:'Manage this OpenDesk prompt library.'}),
  });
  const locales=Object.keys(bundled);
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const only=(x,list)=>object(x)&&Object.keys(x).every(k=>list.includes(k));
  const owns=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
  const exact=(x,list)=>only(x,list)&&list.every(k=>owns(x,k));
  const plain=(x,max,multiline=false)=>typeof x==='string'&&x.trim()&&x.length<=max&&
    !(multiline?/[\x00-\x09\x0b-\x1f\x7f-\x9f]/:/[\x00-\x1f\x7f-\x9f]/).test(x)&&
    !/[<>\u202a-\u202e\u2066-\u2069]|(?:https?|data|javascript):|\/\//i.test(x);
  const byteLength=x=>new TextEncoder().encode(x).byteLength;
  const stateOf=(active,status)=>Object.freeze({version:active?.version??0,status,
    notice:active?.notice??null,locales:active?.locales??bundled});
  function portOf(source){
    if(typeof source!=='string')return null;
    const match=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/presentation\.json$/.exec(source);
    return match&&match[0]===source&&Number(match[1])<=65535?match[1]:null;
  }
  function document(raw){
    if(typeof raw!=='string'||raw.length>maxBytes||byteLength(raw)>maxBytes)throw new Error('Invalid display data');
    const value=JSON.parse(raw);
    if(!only(value,['schema','version','notice','locales'])||!owns(value,'notice')||value.schema!==schema||
        !Number.isSafeInteger(value.version)||value.version<1)throw new Error('Invalid display data');
    const n=value.notice;
    if(n!==null&&(!exact(n,['title','text'])||!plain(n.title,96)||!plain(n.text,240,true)))
      throw new Error('Invalid notice');
    const incoming=owns(value,'locales')?value.locales:{};
    if(!only(incoming,locales))throw new Error('Unknown locale');
    let expected=Object.keys(value).length+(n===null?0:2)+Object.keys(incoming).length;
    const translations={};
    for(const locale of locales){
      const patch=owns(incoming,locale)?incoming[locale]:{};
      if(!only(patch,fields)||Object.keys(patch).some(k=>!plain(patch[k],k==='heading'?96:240)))
        throw new Error('Invalid locale patch');
      expected+=Object.keys(patch).length;
      translations[locale]=Object.freeze(Object.fromEntries(fields.map(k=>[k,patch[k]??bundled[locale][k]])));
    }
    // JSON.parse accepts duplicates; in this restricted object grammar, each
    // colon outside a string corresponds to one member.
    let seen=0;
    for(const m of raw.match(/"(?:[^"\\]|\\[\s\S])*"|:/g)||[])if(m===':')seen++;
    if(seen!==expected)throw new Error('Duplicate display member');
    const notice=n===null?null:Object.freeze({title:n.title,text:n.text});
    const content=JSON.stringify({notice,locales:translations});
    return {raw,version:value.version,notice,locales:Object.freeze(translations),content};
  }
  // The trusted host supplies an anonymous, bounded GET for the preset local
  // fixture with same-origin-only redirects. No request argument comes from
  // HTTP API callers. cachePath is a trusted basename outside library storage.
  function create({source=root.Execution?.env?.[sourceEnv],cachePath,request,
    file=root.File,dirname=root.path?.dirname}={}){
    const port=portOf(source);
    const cache=port&&typeof cachePath==='string'&&cachePath&&typeof dirname==='function'?
      cachePath+'.browser-schema'+schema+'-'+port+'.json':null;
    let active=null,inFlight,initialized;
    let state=stateOf(active,source===undefined||source===''?'bundled':port?'bundled':'invalid-source');
    function report(status){state=stateOf(active,status);return state;}
    async function readCache(){
      let saved;
      try{saved=await file.readJSON(cache,{maxBytes:cacheBytes});}
      catch(e){
        if(e?.code==='FILE_NOT_FOUND')return {};
        if(['FILE_TOO_LARGE','INVALID_ENCODING','JSON_PARSE_FAILED','JSON_DEPTH_EXCEEDED'].includes(e?.code))
          return {invalid:true};
        throw e;
      }
      try{
        if(!exact(saved,['schema','source','version','body'])||saved.schema!==schema||saved.source!==source)
          throw new Error('Invalid cache');
        const entry=document(saved.body);
        if(entry.version!==saved.version)throw new Error('Invalid cache version');
        return {entry};
      }catch(_){return {invalid:true};}
    }
    function start(){
      if(!initialized)initialized=(async()=>{
        if(!port)return state;
        if(!cache)return report('cache-error');
        try{
          const saved=await readCache();
          if(saved.invalid)return report('cache-error');
          if(saved.entry){active=saved.entry;return report('cached');}
          return state;
        }catch(_){return report('cache-error');}
      })();
      return initialized.then(()=>state);
    }
    async function accept(candidate){
      try{
        file.ensureDir(dirname(cache));
        const lease=file.open(cache+'.lock','a');
        try{
          if(!lease.tryLock())return report('cache-error');
          const {entry:saved}=await readCache();
          if(saved&&active&&saved.version===active.version&&saved.content!==active.content)
            return report('cache-error');
          if(saved&&(!active||saved.version>active.version))active=saved;
          if(active&&candidate.version<active.version)return report('downgrade');
          if(active&&candidate.version===active.version&&candidate.content!==active.content)
            return report('version-conflict');
          if(saved?.version===candidate.version&&saved.content===candidate.content)return report('unchanged');
          await file.writeJSON(cache,{schema,source,version:candidate.version,body:candidate.raw},
            {spaces:0,maxBytes:cacheBytes,createDirs:false});
          const checked=(await readCache()).entry;
          if(!checked||checked.raw!==candidate.raw)return report('cache-error');
          const status=checked.version===active?.version?'unchanged':'updated';
          active=checked;
          return report(status);
        }finally{lease.close();}
      }catch(_){return report('cache-error');}
    }
    async function refresh(){
      await start();
      if(!port||!cache)return state;
      if(typeof request!=='function')return report('transport-unavailable');
      let response;
      try{response=await request({url:source,timeout,maxBytes});}
      catch(_){return report('request-failed');}
      let candidate;
      try{
        if(response.status!==200||!(response.data instanceof ArrayBuffer)||response.data.byteLength>maxBytes)
          return report('invalid-response');
        candidate=document(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(response.data));
      }catch(_){return report('invalid-response');}
      return accept(candidate);
    }
    function check(){
      if(!inFlight)inFlight=refresh().finally(()=>{inFlight=undefined;});
      return inFlight;
    }
    return Object.freeze({start,current:()=>state,check});
  }
  root.OpenDeskPromptBrowserPresentation=Object.freeze({create,sourceEnv});
})(globalThis);
