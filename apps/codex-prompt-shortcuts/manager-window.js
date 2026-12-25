// Model the controls used by the existing editor actions. Only this window
// may send input or invoke one of its registered buttons.
(function installPromptManagerWindow(global) {
'use strict';
const SHA256 = '7e76d065000239dfdd6690bcd7272813efdcd6bf62ca2175f1ae645089db50a8';
const PAGE_PROTOCOL = 1;
const TRUSTED_MESSAGE_LIMIT = 64 * 1024;
const CONTROL_PART_LENGTH = 8192;
const fields = new Map([['body',8192],['label',16],['name',60],['bundleId',200],['backup',4096],['enabled',0]]);
const buttons = new Set([
  'row0','row1','row2','row3','row4','row5','prev','next','new','up','down','save',
  'delete','discard','copySelected','calibrate','copyMode','follow','appSave','reset',
  'import','export','copyExportPath','close','reconcile','quit','checkUpdates',
]);
const appActions = new Set(['settingsOpen','settingsClose','automationSettings','automationCheck',
  'quitRetry','quitCancel','quitDiscard','toolbarAuto']);
const legacyActions = new Set(['calibrate','copyMode','follow','appSave','reset','checkUpdates']);
const listActions = ['row0','row1','row2','row3','row4','row5','prev','next','up','down','copySelected'];
const projectedActions = new Set([...listActions,'save','delete','discard']);
const listControls = new Set([...listActions,'selection']);
for(const key of appActions)buttons.add(key);
const output = new Set([...fields.keys(),...buttons,'deliveryMode','preview','status','dirty','selection']);

function attach(native, id, reportError, appMode=false) {
  const handlers=new Map(), models=new Map();
  let ready=false,closed=false,busy=false,sending=false,inputSeq=0;
  let dirtyControls=new Map(),unconfirmedControls=new Map();
  const dirtyListControls=new Map();
  let presentation=null,presentationDirty=false,snapshot=null,nextSnapshot=0;
  let pageProtocol=0,projection=null,projectionQueued=false,projectionGeneration=0;
  let editorUpdate=null;
  const pendingInputs=new Set();
  function model(key){
    if(!models.has(key))models.set(key,{});
    return models.get(key);
  }
  function mergeControlProps(target,source){
    for(const [key,props] of source){
      if(!target.has(key))target.set(key,new Set());
      for(const prop of props)target.get(key).add(prop);
    }
  }
  function markControlDirty(key,props){
    const target=appMode&&listControls.has(key)?dirtyListControls:dirtyControls;
    if(!target.has(key))target.set(key,new Set());
    for(const prop of props)target.get(key).add(prop);
  }
  async function postControls(message){
    const json=JSON.stringify(message);
    // Go's JSON encoder can escape one code unit as six bytes (such as <).
    // The page assembles large projections before applying any controls.
    if(json.length*6<=TRUSTED_MESSAGE_LIMIT){
      await native.postMessage(message);
      return;
    }
    let index=0;
    for(let offset=0;offset<json.length;){
      let end=Math.min(offset+CONTROL_PART_LENGTH,json.length);
      // Each part crosses from Goja to Go as a separate UTF-8 string.
      const lastCodeUnit=json.charCodeAt(end-1);
      if(lastCodeUnit>=0xd800&&lastCodeUnit<=0xdbff)end--;
      await native.postMessage({type:'controlsPart',index:index++,
        text:json.slice(offset,end),last:end>=json.length});
      offset=end;
    }
  }
  async function flush(){
    if(!ready||closed||sending)return;
    sending=true;
    let inFlightControls=null;
    try{
      while(!closed&&(dirtyControls.size||projectionQueued||presentationDirty)){
        if(dirtyControls.size||projectionQueued){
          const publish=projectionQueued&&projection;
          inFlightControls=dirtyControls;
          // Expiry can clear the publication while an older send is still in flight.
          // Keep list deltas queued until they can travel with a generation and its count.
          if(publish){
            mergeControlProps(inFlightControls,dirtyListControls);
            dirtyListControls.clear();
          }
          // Rebuild failed deltas from current models under the next projection.
          if(publish||!appMode){
            mergeControlProps(inFlightControls,unconfirmedControls);
            unconfirmedControls.clear();
          }
          const controls={};
          for(const [key,props] of inFlightControls){
            const state=model(key);
            controls[key]=Object.fromEntries([...props].map(prop=>[prop,state[prop]]));
          }
          dirtyControls=new Map();
          projectionQueued=false;
          if(publish){
            publish.sent=true;
            controls.libraryCounts={text:publish.libraryCounts};
          }
          const editor=publish&&editorUpdate?.generation===publish.identity.generation?editorUpdate:null;
          if(editor)editor.sent=true;
          await postControls({type:'controls',inputSeq,controls,...(appMode?{appMode:true}:{}),
            ...(publish?{projection:publish.identity}:{}),
            ...(editor?{editor:{inputSeq:editor.inputSeq,controls:editor.controls}}:{})});
          inFlightControls=null;
        }
        if(!closed&&presentationDirty){
          presentationDirty=false;
          await native.postMessage({type:'presentation',...presentation});
        }
      }
    }catch(error){
      if(!closed){
        if(inFlightControls)mergeControlProps(unconfirmedControls,inFlightControls);
        reportError(error);
      }
    }finally{
      sending=false;
      if(!closed&&(dirtyControls.size||projectionQueued||presentationDirty))schedule();
    }
  }
  const schedule=()=>{void Promise.resolve().then(flush);};
  function control(key){
    if(!output.has(key))throw new Error('Unknown manager control: '+key);
    return {
      update(patch){
        Object.assign(model(key),patch);
        markControlDirty(key,Object.keys(patch));
        schedule();
      },
      getState(){return {...model(key)};},
      on(type,handle){handlers.set(type+':'+key,handle);},
    };
  }
  function invalidateProjection(){
    projection?.finish(null);
    projection=null;projectionQueued=false;
  }
  native.on('close',()=>{closed=true;handlers.clear();dirtyControls.clear();dirtyListControls.clear();unconfirmedControls.clear();editorUpdate=null;snapshot?.finish(false);invalidateProjection();});
  native.on('message',async event=>{
    const msg=event.value;
    if(closed||event.windowId!==id||!msg||typeof msg!=='object'||Array.isArray(msg))return;
    const size=Object.keys(msg).length;
    if(msg.type==='ready'&&(size===1||size===2&&msg.protocol===PAGE_PROTOCOL)){
      pageProtocol=msg.protocol||0;
      ready=true;
      // A readiness retry can arrive before the first snapshot is displayed.
      for(const [key,state] of models)markControlDirty(key,Object.keys(state));
      presentationDirty=!!presentation;
      projectionQueued=!!projection;
      schedule();return;
    }
    if(!ready)return;
    try{
      if(msg.type==='projectionAck'&&pageProtocol===PAGE_PROTOCOL&&msg.windowId===id){
        const editor=editorUpdate?.sent&&editorUpdate.generation===msg.generation?editorUpdate:null;
        if(editor){
          if(size!==6||msg.revision!==editor.revision||msg.inputSeq!==inputSeq||
              !['applied','preserved'].includes(msg.editor))return;
          editorUpdate=null;
          if(msg.editor==='applied'){
            if(!editor.adopt()){invalidateProjection();return;}
            for(const [key,patch] of Object.entries(editor.controls))Object.assign(model(key),patch);
          }
        }else if(size!==4)return;
        if(projection?.sent&&msg.generation===projection.identity.generation&&msg.revision===projection.identity.revision)
          projection.finish({...projection.identity,buildFingerprint:SHA256});
      }else if(appMode&&msg.type==='quitSnapshot'&&size===4&&snapshot?.kind==='quit'&&msg.token===snapshot.token){
        snapshot.finish(msg.ok===true&&msg.seq===inputSeq&&!busy);
      }else if(appMode&&msg.type==='draftBarrierAck'&&size===4&&snapshot?.kind==='write'&&msg.token===snapshot.token){
        const request=snapshot;
        if(msg.ok!==true||msg.seq!==inputSeq||busy||request.invalidated){request.finish(false);return;}
        await Promise.allSettled([...pendingInputs]);
        if(snapshot===request){request.sequence=msg.seq;request.finish(!closed&&msg.seq===inputSeq&&!busy&&!request.invalidated);}
      }else if(msg.type==='draftBarrierInvalidated'&&size===2&&snapshot?.kind==='write'&&msg.token===snapshot.token){
        snapshot.invalidated=true;snapshot.finish(false);
      }else if(msg.type==='input'&&size===4&&fields.has(msg.id)&&msg.seq===inputSeq+1){
        const {id:key,value}=msg;
        const flag=key==='enabled';
        if(flag?typeof value!=='boolean':typeof value!=='string'||value.length>fields.get(key)||value.includes('\0'))return;
        const type=flag?'change':'input',handle=handlers.get(type+':'+key);
        if(!handle)return;
        inputSeq=msg.seq;
        model(key)[flag?'checked':'value']=value;
        const pending=Promise.resolve(handle(flag?{checked:value}:{value}));
        pendingInputs.add(pending);
        try{await pending;}finally{pendingInputs.delete(pending);}
      }else if(msg.type==='action'&&buttons.has(msg.id)&&!model(msg.id).disabled){
        const projected=appMode&&projectedActions.has(msg.id);
        if(projected?(size!==3||!projection?.applied||msg.generation!==projection.identity.generation):size!==2)return;
        if(appMode?legacyActions.has(msg.id):appActions.has(msg.id))return;
        const handle=handlers.get('click:'+msg.id);
        if(!handle)return;
        if(msg.id==='checkUpdates'||msg.id==='settingsOpen'||msg.id==='settingsClose'){await handle();return;}
        if(busy||snapshot)return;
        busy=true;
        try{await handle();}finally{busy=false;}
      }
    }catch(error){if(!closed)reportError(error);}
  });
  return {...native,control,invalidateProjection,publishProjection(revision,editor,libraryCounts){
    invalidateProjection();
    if(closed)return Promise.resolve(null);
    return new Promise(resolve=>{
      const identity={windowId:id,generation:++projectionGeneration,revision};
      editorUpdate=editor?{...editor,generation:identity.generation,revision,inputSeq}:null;
      const timer=setTimeout(()=>projection?.identity===identity&&invalidateProjection(),1000);
      projection={identity,libraryCounts,applied:false,finish(ack){clearTimeout(timer);projection.applied=!!ack;resolve(ack);}};
      projectionQueued=true;schedule();
    });
  },async acquireDraftBarrier(){
    if(!appMode||!ready||pageProtocol!==PAGE_PROTOCOL||closed||snapshot||busy)return null;
    const token=++nextSnapshot;
    let request;
    const accepted=new Promise(resolve=>{
      const timer=setTimeout(()=>request.finish(false),1000);
      request={kind:'write',token,finish(ok){clearTimeout(timer);resolve(ok);}};
      snapshot=request;
    });
    void Promise.resolve().then(()=>native.postMessage({type:'draftBarrier',token})).catch(()=>request.finish(false));
    const release=()=>{
      if(snapshot!==request)return;
      snapshot=null;
      if(!closed)void Promise.resolve().then(()=>native.postMessage({type:'releaseDraftBarrier',token})).catch(reportError);
    };
    if(!await accepted||closed||snapshot!==request){release();return null;}
    return {valid:()=>snapshot===request&&!closed&&!busy&&!request.invalidated&&inputSeq===request.sequence,release};
  },freezeDraft(discard=false){
    if(!ready||closed||snapshot)return Promise.resolve(false);
    return new Promise(resolve=>{
      const token=++nextSnapshot;
      const timer=setTimeout(()=>snapshot?.finish(false),1500);
      snapshot={kind:'quit',token,finish(ok){clearTimeout(timer);snapshot=null;resolve(ok);}};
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
