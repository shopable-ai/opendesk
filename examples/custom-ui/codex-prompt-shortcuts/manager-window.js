// Model the controls used by the existing editor actions. Only this window
// may send input or invoke one of its registered buttons.
(function installPromptManagerWindow(global) {
'use strict';
const SHA256 = '4c3a1358311f80343dc9696898ea319f879e454bf54c266b65ac8f5770ef7a05';
const fields = new Map([['body',8192],['label',16],['name',60],['bundleId',200],['backup',4096],['enabled',0]]);
const buttons = new Set([
  'row0','row1','row2','row3','row4','row5','prev','next','new','up','down','save',
  'delete','discard','copySelected','calibrate','copyMode','follow','appSave','reset',
  'import','export','close','reconcile','quit','checkUpdates',
]);
const appActions = new Set(['settingsOpen','settingsClose','automationEnable','automationCancel',
  'automationSettings','automationCheck','automationDisable','targetCodex','targetClaude','targetOpenCode',
  'quitRetry','quitCancel','quitDiscard']);
const legacyActions = new Set(['calibrate','copyMode','follow','appSave','reset','checkUpdates']);
for(const key of appActions)buttons.add(key);
const output = new Set([...fields.keys(),...buttons,'count','deliveryMode','preview','status','dirty','selection',
  'automationStatus','automationDetail','automationSwitch','targetStatus']);

function attach(native, id, reportError, appMode=false) {
  const handlers=new Map(), models=new Map();
  let ready=false,closed=false,busy=false,sending=false,inputSeq=0;
  let dirtyControls=new Map(),presentation=null,presentationDirty=false,snapshot=null,nextSnapshot=0;
  function model(key){
    if(!models.has(key))models.set(key,{});
    return models.get(key);
  }
  async function flush(){
    if(!ready||closed||sending)return;
    sending=true;
    try{
      while(!closed&&(dirtyControls.size||presentationDirty)){
        if(dirtyControls.size){
          const controls={};
          for(const [key,props] of dirtyControls){
            const state=model(key);
            controls[key]=Object.fromEntries([...props].map(prop=>[prop,state[prop]]));
          }
          dirtyControls=new Map();
          await native.postMessage({type:'controls',inputSeq,controls,...(appMode?{appMode:true}:{})});
        }
        if(!closed&&presentationDirty){
          presentationDirty=false;
          await native.postMessage({type:'presentation',...presentation});
        }
      }
    }catch(error){if(!closed)reportError(error);}
    finally{sending=false;}
  }
  const schedule=()=>{void Promise.resolve().then(flush);};
  function control(key){
    if(!output.has(key))throw new Error('Unknown manager control: '+key);
    return {
      update(patch){
        Object.assign(model(key),patch);
        if(!dirtyControls.has(key))dirtyControls.set(key,new Set());
        for(const prop of Object.keys(patch))dirtyControls.get(key).add(prop);
        schedule();
      },
      getState(){return {...model(key)};},
      on(type,handle){handlers.set(type+':'+key,handle);},
    };
  }
  native.on('close',()=>{closed=true;handlers.clear();dirtyControls.clear();snapshot?.finish(false);});
  native.on('message',async event=>{
    const msg=event.value;
    if(closed||event.windowId!==id||!msg||typeof msg!=='object'||Array.isArray(msg))return;
    const size=Object.keys(msg).length;
    if(msg.type==='ready'&&size===1){
      ready=true;
      // A readiness retry can arrive before the first snapshot is displayed.
      for(const [key,state] of models)dirtyControls.set(key,new Set(Object.keys(state)));
      presentationDirty=!!presentation;
      schedule();return;
    }
    if(!ready)return;
    try{
      if(appMode&&msg.type==='quitSnapshot'&&size===4&&snapshot&&msg.token===snapshot.token){
        snapshot.finish(msg.ok===true&&msg.seq===inputSeq&&!busy);
      }else if(msg.type==='input'&&size===4&&fields.has(msg.id)&&msg.seq===inputSeq+1){
        const {id:key,value}=msg;
        const flag=key==='enabled';
        if(flag?typeof value!=='boolean':typeof value!=='string'||value.length>fields.get(key)||value.includes('\0'))return;
        const type=flag?'change':'input',handle=handlers.get(type+':'+key);
        if(!handle)return;
        inputSeq=msg.seq;
        model(key)[flag?'checked':'value']=value;
        await handle(flag?{checked:value}:{value});
      }else if(msg.type==='action'&&size===2&&buttons.has(msg.id)&&!model(msg.id).disabled){
        if(appMode?legacyActions.has(msg.id):appActions.has(msg.id))return;
        const handle=handlers.get('click:'+msg.id);
        if(!handle)return;
        if(msg.id==='checkUpdates'){await handle();return;}
        if(busy||snapshot)return;
        busy=true;
        try{await handle();}finally{busy=false;}
      }
    }catch(error){if(!closed)reportError(error);}
  });
  return {...native,control,freezeDraft(discard=false){
    if(!ready||closed||snapshot)return Promise.resolve(false);
    return new Promise(resolve=>{
      const token=++nextSnapshot;
      const timer=setTimeout(()=>snapshot?.finish(false),1500);
      snapshot={token,finish(ok){clearTimeout(timer);snapshot=null;resolve(ok);}};
      native.postMessage({type:'freezeDraft',token,discard}).catch(()=>{
        if(snapshot?.token===token)snapshot.finish(false);
      });
    });
  },setPresentation(state){
    presentation=state;presentationDirty=true;schedule();
  }};
}
global.OpenDeskPromptManagerWindow=Object.freeze({SHA256,attach});
})(globalThis);
