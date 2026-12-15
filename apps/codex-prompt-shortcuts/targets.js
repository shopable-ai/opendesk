// Script-local target adapters. No enumeration, input, or desktop side effects.
(function(root){
  'use strict';

  const layoutKeys=['sidebarWidth','gap','top','bottom','right'];
  const defaultLayout=Object.freeze({sidebarWidth:300,gap:16,top:16,bottom:16,right:16});
  const fallbackLayout=Object.freeze({sidebarWidth:0,gap:16,top:16,bottom:16,right:16});
  // The user's 1440 × 900 pt WorkBuddy window had a 280 pt sidebar and
  // the toolbar at (291, 229), 60 × 289 pt. Anchor its center at ~42%.
  const workBuddyLayout=Object.freeze({...fallbackLayout,sidebarWidth:280,gap:12,top:56});
  // Antigravity 2.39.0 uses a 256 pt collapsible Sidebar and a ~42 pt header.
  const antigravityLayout=Object.freeze({...fallbackLayout,sidebarWidth:256,gap:16,top:56});

  function contentAreaFor(layout,source){
    // Logical pt, relative to the window. These are user-accepted placement
    // defaults, not AX measurements or input-readiness evidence. main clips
    // against the screen frame; keep the full height here for vertical centering.
    const {sidebarWidth,gap,top,bottom,right}=layout;
    const x=sidebarWidth+gap;
    return function(win){
      if(!win||!Number.isFinite(win.width)||!Number.isFinite(win.height))return null;
      const width=win.width-x-right,height=win.height-top-bottom;
      if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return null;
      return {x,y:top,width,height,source,composerMeasured:false};
    };
  }

  const windowFallback=contentAreaFor(fallbackLayout,'window-relative-fallback');
  const workBuddyArea=contentAreaFor(workBuddyLayout,'window-relative-default');
  function workBuddyContentArea(win){
    const area=workBuddyArea(win);
    return area?{...area,anchorY:win.height*5/12}:null;
  }
  const antigravityArea=contentAreaFor(antigravityLayout,'window-relative-default');
  function antigravityContentArea(win){
    const area=antigravityArea(win);
    return area?{...area,anchorY:win.height*5/12}:null;
  }
  // Serializable descriptors; createRegistry compiles layout into a pure function.
  // Additional configured identities do not imply live application qualification.
  const defaultProfiles=Object.freeze([Object.freeze({
    id:'codex',name:'ChatGPT（Codex）桌面应用',app:Object.freeze({bundleId:'com.openai.codex'}),
    layout:defaultLayout,inputMode:'paste',
    // Codex 26.1023: one live AXTextArea; placeholder/name changes between a
    // new chat and a thread. The window tree reaches beyond depth 32.
    editorDiscovery:Object.freeze({role:'textField',nativeRole:'AXTextArea',maxDepth:64}),
  }),Object.freeze({
    id:'claude-code',name:'Claude Code',app:Object.freeze({bundleId:'com.anthropic.claudefordesktop'}),
    layout:fallbackLayout,scene:'claude-code',inputMode:'paste',
    editorSelector:Object.freeze({role:'textField',name:'Prompt'}),
  }),Object.freeze({
    id:'opencode',name:'OpenCode',app:Object.freeze({bundleId:'ai.opencode.desktop'}),
    layout:fallbackLayout,inputMode:'paste',
    // OpenCode 2.2.0 exposes one AXTextArea; its name varies with locale.
    editorDiscovery:Object.freeze({role:'textField',nativeRole:'AXTextArea',maxDepth:24}),
  }),Object.freeze({
    id:'workbuddy',name:'WorkBuddy',app:Object.freeze({bundleId:'com.tencent.workbuddy.mac'}),
    layout:workBuddyLayout,contentArea:workBuddyContentArea,standardWindow:true,shareStandaloneDrag:false,inputMode:'paste',
    editorDiscovery:Object.freeze({role:'textField',nativeRole:'AXTextArea',maxDepth:48}),
  }),Object.freeze({
    id:'antigravity',name:'Antigravity',app:Object.freeze({bundleId:'com.google.antigravity'}),
    layout:antigravityLayout,contentArea:antigravityContentArea,standardWindow:true,shareStandaloneDrag:false,inputMode:'paste',
    editorDiscovery:Object.freeze({role:'textField',nativeRole:'AXTextArea',maxDepth:64}),
  })]);
  const text=value=>typeof value==='string'&&value.length>0&&
    value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value);

  function validApp(app){
    if(!app||typeof app!=='object'||Array.isArray(app))return false;
    const keys=Reflect.ownKeys(app);
    if(keys.length!==1||Object.keys(app).length!==1||
        typeof keys[0]!=='string'||!text(app[keys[0]]))return false;
    if(keys[0]==='bundleId')return !/[\s/\\]/.test(app.bundleId);
    return keys[0]==='path'&&(/^(\/|[A-Za-z]:[\\/])/.test(app.path)||
      /^\\\\[^\\]+\\[^\\]+/.test(app.path));
  }

  function validLayout(layout){
    return !!layout&&typeof layout==='object'&&!Array.isArray(layout)&&
      Reflect.ownKeys(layout).length===layoutKeys.length&&
      Object.keys(layout).length===layoutKeys.length&&
      layoutKeys.every(k=>Object.prototype.hasOwnProperty.call(layout,k)&&
        Number.isFinite(layout[k])&&layout[k]>=0)&&
      Number.isFinite(layout.sidebarWidth+layout.gap+layout.right)&&
      Number.isFinite(layout.top+layout.bottom);
  }

  function validEditor(selector){
    return !!selector&&typeof selector==='object'&&!Array.isArray(selector)&&
      selector.role==='textField'&&Reflect.ownKeys(selector).length===Object.keys(selector).length&&
      Object.keys(selector).every(k=>['role','name','identifier'].includes(k)&&text(selector[k]))&&
      ['name','identifier'].some(k=>text(selector[k]));
  }

  function validEditorDiscovery(discovery){
    const keys=['role','nativeRole','maxDepth'];
    return !!discovery&&typeof discovery==='object'&&!Array.isArray(discovery)&&
      Reflect.ownKeys(discovery).length===keys.length&&Object.keys(discovery).length===keys.length&&
      keys.every(k=>Object.prototype.hasOwnProperty.call(discovery,k))&&
      discovery.role==='textField'&&text(discovery.nativeRole)&&
      Number.isInteger(discovery.maxDepth)&&discovery.maxDepth>=1&&discovery.maxDepth<=64;
  }

  // Script-local location policy: identity, editor evidence and text semantics
  // travel together, including executable-bound/custom aliases. No window/ref
  // is cached here; the shared insertion engine owns the guarded operation.
  function editorPolicy(profile,scene=null){
    const app=profile?.app||{},path=app.path||'';
    const model=profile?.id==='codex'||app.bundleId==='com.openai.codex'||
        /\/ChatGPT\.app(?:\/Contents\/MacOS\/ChatGPT)?$/.test(path)?'codex':
      profile?.scene==='claude-code'?'claude-code':
      profile?.id==='workbuddy'||app.bundleId==='com.tencent.workbuddy.mac'?'workbuddy':
      profile?.id==='antigravity'||app.bundleId==='com.google.antigravity'||
        /\/Antigravity\.app(?:\/Contents\/MacOS\/Antigravity)?$/.test(path)?'antigravity':
      profile?.id==='opencode'||app.bundleId==='ai.opencode.desktop'||
        /\/OpenCode\.app(?:\/Contents\/MacOS\/OpenCode)?$/.test(path)?'opencode':'plain';
    const claude=model==='claude-code',codex=model==='codex',antigravity=model==='antigravity';
    return {model,inputMode:profile?.inputMode||'strict',
      selector:claude?scene?.editorSelector:profile?.editorSelector,
      discovery:claude?undefined:profile?.editorDiscovery,
      nativeRole:claude||codex||antigravity?'AXTextArea':profile?.editorDiscovery?.nativeRole,
      maxDepth:claude||codex||antigravity?64:profile?.editorDiscovery?.maxDepth||24};
  }

  function createRegistry({App,profiles=defaultProfiles,scope,scopes}){
    if(scope!==undefined&&scopes!==undefined)throw new TypeError('scope and scopes are mutually exclusive');
    const explicit=scope!==undefined||scopes!==undefined;
    if(!explicit&&(!App||typeof App.get!=='function'))throw new TypeError('App.get is required');
    if(!Array.isArray(profiles))throw new TypeError('profiles must be an array');
    const inputs=scope!==undefined?[scope]:scopes;
    if(explicit&&(!Array.isArray(inputs)||inputs.length<1||inputs.length>16))
      throw new TypeError('scopes must contain 1..16 entries');
    const allowed=new Map();
    const snapshots=[];
    for(const entry of inputs||[]){
      if(!entry||typeof entry!=='object'||Array.isArray(entry)||
          Object.keys(entry).length!==3||Reflect.ownKeys(entry).length!==3||
          !['pid','exePath','profile'].every(k=>Object.prototype.hasOwnProperty.call(entry,k))||
          !Number.isInteger(entry.pid)||entry.pid<=0||entry.pid>2147483647||
          !text(entry.exePath)||!validApp({path:entry.exePath})||!text(entry.profile)||
          allowed.has(entry.pid))
        throw new TypeError('Invalid or duplicate target scope');
      const saved=Object.freeze({pid:entry.pid,exePath:entry.exePath,profile:entry.profile});
      allowed.set(saved.pid,saved);
      snapshots.push(saved);
    }
    const scopedList=Object.freeze(snapshots);
    const scoped=scope===undefined?null:scopedList[0];
    // Scope binds the exact executable while retaining each built-in layout
    // and input policy. Placement defaults are not composer evidence.
    for(const builtin of defaultProfiles){
      const selected=scopedList.find(entry=>entry.profile===builtin.id);
      if(selected&&!profiles.some(p=>p?.id===builtin.id))
        profiles=[...profiles,{...builtin,app:{path:selected.exePath}}];
    }
    const byId=new Map();
    // Snapshot stable identities so caller edits cannot silently retarget a registry.
    for(const profile of profiles){
      if(!profile||typeof profile!=='object'||Array.isArray(profile)||!text(profile.id)||profile.id==='configured'||byId.has(profile.id)||
          !text(profile.name)||!validApp(profile.app)||
          (profile.standardWindow!==undefined&&typeof profile.standardWindow!=='boolean')||
          (profile.shareStandaloneDrag!==undefined&&typeof profile.shareStandaloneDrag!=='boolean')||
          (profile.inputMode!==undefined&&!['copy','paste','strict'].includes(profile.inputMode))||
          (profile.inputMode==='copy'&&(profile.editorSelector!==undefined||profile.editorDiscovery!==undefined||
            profile.scene!==undefined))||
          (profile.layout!==undefined&&!validLayout(profile.layout))||
          (profile.editorSelector!==undefined&&!validEditor(profile.editorSelector))||
          (profile.editorDiscovery!==undefined&&!validEditorDiscovery(profile.editorDiscovery))||
          (profile.scene!==undefined&&profile.scene!=='claude-code')||
          (profile.id==='claude-code'&&profile.scene!=='claude-code')||
          (profile.contentArea!==undefined&&typeof profile.contentArea!=='function')||
          (profile.inputMode!=='copy'&&profile.layout===undefined&&profile.contentArea===undefined))
        throw new TypeError('Invalid or duplicate target profile');
      const inputMode=profile.inputMode??'strict';
      const layout=profile.layout===undefined?(inputMode==='copy'?fallbackLayout:undefined):Object.freeze({...profile.layout});
      const contentArea=profile.contentArea||(profile.layout===undefined?windowFallback:contentAreaFor(layout,'window-relative-default'));
      byId.set(profile.id,Object.freeze({id:profile.id,name:profile.name,
        inputMode,app:Object.freeze({...profile.app}),...(layout?{layout}:{}),
        ...(profile.standardWindow?{standardWindow:true}:{}),
        shareStandaloneDrag:profile.shareStandaloneDrag!==false,
        // Script-local read-only candidate discovery, not input qualification.
        ...(profile.editorDiscovery?{editorDiscovery:Object.freeze({...profile.editorDiscovery})}:{}),
        ...(profile.editorSelector?{editorSelector:Object.freeze({...profile.editorSelector})}:{}),
        ...(inputMode!=='copy'&&(profile.scene||profile.app.bundleId==='com.anthropic.claudefordesktop'||
          /\/Claude\.app(?:\/Contents\/MacOS\/Claude)?$/.test(profile.app.path||''))?{scene:'claude-code'}:{}),contentArea}));
    }

    for(const entry of scopedList){
      const profile=byId.get(entry.profile);
      if(!profile)throw new TypeError('Unknown scoped profile');
      const appPath=profile.app.path;
      // A bundle path may own its executable; titles never establish identity.
      const bundleExecutable=appPath&&appPath.endsWith('.app')&&
        entry.exePath.startsWith(appPath+'/Contents/MacOS/')&&
        /^[^/\\]+$/.test(entry.exePath.slice((appPath+'/Contents/MacOS/').length))&&
        !['.','..'].includes(entry.exePath.slice((appPath+'/Contents/MacOS/').length));
      if(appPath&&appPath!==entry.exePath&&!bundleExecutable)
        throw new TypeError('Scoped executable conflicts with profile identity');
      allowed.set(entry.pid,Object.freeze({profileId:entry.profile,
        positionProfileId:entry.profile,
        identity:Object.freeze({kind:'path',value:entry.exePath}),profile}));
    }
    function candidatesFor(overrideBundleId){
      if(typeof overrideBundleId!=='string')return [];
      const candidates=Array.from(byId.values());
      if(overrideBundleId!==''){
        const app={bundleId:overrideBundleId};
        if(!validApp(app))return [];
        // Select only the configured identity, retaining its known layout rules.
        // Two profiles for that identity still require an explicit layout choice.
        const known=candidates.filter(profile=>profile.app.bundleId===overrideBundleId);
        if(known.length>1)return [];
        const [builtin]=known;
        const profile=Object.freeze({...builtin,id:'configured',
          name:builtin?.name||'Configured application',app:Object.freeze(app),
          inputMode:builtin?.inputMode||'copy',
          shareStandaloneDrag:builtin?.shareStandaloneDrag??false,
          layout:builtin?.layout||fallbackLayout,
          contentArea:builtin?.contentArea||windowFallback});
        // Keep configured match metadata while sharing persisted placement with the known profile.
        return [{profileId:profile.id,positionProfileId:builtin?.id||profile.id,profile}];
      }
      return candidates.map(profile=>({profileId:profile.id,positionProfileId:profile.id,profile}));
    }
    function matchPid(pid,overrideBundleId=''){
      if(explicit)return allowed.get(pid)||null;
      if(!Number.isSafeInteger(pid)||pid<=0)return null;
      let match=null;
      for(const candidate of candidatesFor(overrideBundleId)){
        const {profile}=candidate;
        // A read error must escape before any partial match can be returned.
        const group=App.get(profile.app);
        if(!group)continue;
        const member=(Array.isArray(group.pids)&&group.pids.includes(pid))||
          (Array.isArray(group.instances)&&group.instances.some(p=>p&&p.pid===pid));
        if(!member)continue;
        const kind=Object.keys(profile.app)[0];
        // Retain the Runtime's actual stable identity, never a title or PID alias.
        if(!group.identity||group.identity.kind!==kind||
            group.identity.value!==profile.app[kind])return null;
        if(match)return null;
        match={...candidate,identity:group.identity,group};
      }
      return match;
    }
    // Configured profiles are per-match settings, not a cached registry entry.
    return {scope:scoped,scopes:scopedList,matchPid,getProfile(id){return byId.get(id)||null;},
      canMatchBundle(override){return !explicit&&candidatesFor(override).every(({profile})=>profile.app.bundleId);},
      matchBundle(bundleId,override){
        const matches=candidatesFor(override).filter(({profile})=>profile.app.bundleId===bundleId);
        if(matches.length!==1)return null;
        return {...matches[0],identity:{kind:'bundleId',value:bundleId}};
      }};
  }

  // Read-only measurement, not composer/input readiness or content calibration.
  function createComposerTracker(options){
    const stop=code=>{throw Object.assign(new Error(code),{code});};
    const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
    const identityKeys=['id','pid','handle','exePath'];
    const geometryKeys=['x','y','width','height'];
    const validIdentity=win=>object(win)&&typeof win.id==='string'&&win.id.length>0&&
      !win.id.endsWith(':unresolved')&&Number.isSafeInteger(win.pid)&&win.pid>0&&
      Number.isSafeInteger(win.handle)&&win.handle>0&&
      typeof win.exePath==='string'&&win.exePath.length>0;
    const dimensions=win=>object(win)&&Number.isFinite(win.width)&&win.width>0&&
      Number.isFinite(win.height)&&win.height>0;
    const geometry=win=>dimensions(win)&&geometryKeys.every(k=>Number.isFinite(win[k]))&&
      Number.isFinite(win.x+win.width)&&Number.isFinite(win.y+win.height);
    if(!object(options))stop('INVALID_ARGUMENT');
    const {Accessibility,editorSelector,layout}=options;
    if(!Accessibility||typeof Accessibility.snapshot!=='function'||
        !object(editorSelector)||editorSelector.role!=='textField'||
        !Object.keys(editorSelector).includes('role')||
        Reflect.ownKeys(editorSelector).length!==Object.keys(editorSelector).length||
        Reflect.ownKeys(editorSelector).some(k=>!['role','name','identifier'].includes(k))||
        Object.keys(editorSelector).some(k=>typeof editorSelector[k]!=='string'||
          editorSelector[k].length===0)||
        !['name','identifier'].some(k=>typeof editorSelector[k]==='string'&&editorSelector[k].length>0)||
        !object(layout)||!validIdentity(layout.window)||!dimensions(layout.window))
      stop('INVALID_ARGUMENT');
    const identity=Object.fromEntries(identityKeys.map(k=>[k,layout.window[k]]));
    const selector={...editorSelector},selectorKeys=Object.keys(selector);
    const snapshot=Accessibility.snapshot.bind(Accessibility);
    const matchesWindow=win=>validIdentity(win)&&identityKeys.every(k=>win[k]===identity[k]);
    return {matchesWindow,async measure(win){
      if(!validIdentity(win)||!geometry(win))stop('INVALID_ARGUMENT');
      if(identityKeys.some(k=>win[k]!==identity[k]))stop('STALE_TARGET');
      const frame=Object.fromEntries(geometryKeys.map(k=>[k,win[k]]));
      let result;
      try{
        result=await snapshot({within:win,
          properties:['role','name','identifier','enabled','bounds'],
          timeout:250,maxDepth:16,maxNodes:2000});
      }catch(error){
        const failure=Object.assign(new Error('Composer snapshot failed'),{
          code:typeof error?.code==='string'&&error.code?error.code:'BACKEND_FAILED'});
        throw failure;
      }
      if(identityKeys.some(k=>win[k]!==identity[k])||
          geometryKeys.some(k=>win[k]!==frame[k]))stop('STALE_TARGET');
      if(!result||result.complete!==true||result.truncated!==false||!result.root)
        stop('SEARCH_INCOMPLETE');
      const stack=[{node:result.root,depth:0}],seen=new Set(),matches=[];
      while(stack.length){
        const {node,depth}=stack.pop();
        if(!object(node)||seen.has(node)||seen.size>=2000||depth>16||
            !Array.isArray(node.children))stop('SEARCH_INCOMPLETE');
        seen.add(node);
        if(selectorKeys.every(k=>node[k]===selector[k]))matches.push(node);
        if(node.children.length>2000-seen.size-stack.length)stop('SEARCH_INCOMPLETE');
        for(const child of node.children)stack.push({node:child,depth:depth+1});
      }
      if(matches.length!==1)stop(matches.length?'AMBIGUOUS_TARGET':'TARGET_NOT_FOUND');
      const field=matches[0],bounds=field.bounds;
      if(field.enabled!==true)stop(field.enabled===false?'ELEMENT_DISABLED':'STATE_UNKNOWN');
      if(!geometry(bounds)||bounds.coordinateSpace!=='screen'||
          bounds.x<frame.x||bounds.y<frame.y||
          bounds.x+bounds.width>frame.x+frame.width||
          bounds.y+bounds.height>frame.y+frame.height)stop('STATE_UNKNOWN');
      return {x:bounds.x-frame.x,y:bounds.y-frame.y,width:bounds.width,height:bounds.height,
        source:'accessibility',composerMeasured:true};
    }};
  }

  // Claude 4.29 desktop Code evidence. All predicates belong to the same
  // complete native window tree. A title, Code navigation button, or generic
  // text area alone cannot qualify Chat/Cowork/setup as a Code workspace.
  async function inspectClaudeCode({Accessibility,window:win,measure=true}){
    const stop=code=>{throw Object.assign(new Error(code),{code});};
    const result=await Accessibility.snapshot({within:win,maxDepth:64,maxNodes:2000,timeout:1500,
      properties:['role','nativeRole','name','identifier','enabled',...(measure?['bounds']:[])]});
    if(result?.complete!==true||result.truncated!==false||!result.root)stop('SEARCH_INCOMPLETE');
    const entries=[],seen=new Set(),stack=[{node:result.root,parent:null,depth:0}];
    while(stack.length){
      const entry=stack.pop(),{node,depth}=entry;
      if(!node||seen.has(node)||seen.size>=2000||depth>64||!Array.isArray(node.children))stop('SEARCH_INCOMPLETE');
      seen.add(node);entries.push(entry);
      for(const child of node.children)stack.push({node:child,parent:entry,depth:depth+1});
    }
    const matches=(role,name)=>entries.filter(e=>e.node.role===role&&e.node.name===name);
    const headings=entries.filter(e=>e.node.nativeRole==='AXHeading'&&e.node.name==='Claude Code');
    const panes=matches('group','Primary pane');
    const editors=matches('textField','Prompt');
    if(editors.length!==1)return null;
    const editor=editors[0];
    const inside=(entry,ancestor)=>{for(let e=entry;e;e=e.parent)if(e===ancestor)return true;return false;};
    const control=name=>entries.filter(e=>inside(e,pane)&&e.node.name===name&&
      ['button','checkbox'].includes(e.node.role)&&e.node.enabled===true).length===1;
    const document=entry=>{for(let e=entry;e;e=e.parent)if(e.node.nativeRole==='AXWebArea')return e;return null;};
    const doc=document(editor);
    if(!doc)return null;
    let pane=panes.length===1?panes[0]:null;
    if(headings.length===1&&pane){
      if(!inside(editor,pane)||document(headings[0])!==doc||!control('Terminal')||!control('Files'))return null;
    }else{
      // File > New Session in New Window has no sidebar/Primary pane. Measured
      // Code-only environment/folder/permissions/model/usage controls must all
      // belong to the same WebArea as its unique Prompt and matching heading.
      if(headings.length||panes.length)return null;
      const local=entries.filter(e=>document(e)===doc);
      if(local.filter(e=>e.node.nativeRole==='AXHeading'&&e.node.name===doc.node.name&&
          typeof e.node.name==='string'&&e.node.name.length>0).length!==1)return null;
      for(const prefix of ['Environment: ','Folder: ','Permissions: ','Model: ','Usage: '])
        if(local.filter(e=>e.node.role==='popUpButton'&&e.node.enabled===true&&
            typeof e.node.name==='string'&&e.node.name.startsWith(prefix)&&e.node.name.length>prefix.length).length!==1)return null;
      pane=doc;
    }
    const field=editor.node,b=field.bounds;
    const sceneKey=JSON.stringify([doc.node.name,field.identifier]);
    if(field.nativeRole!=='AXTextArea'||field.enabled!==true)stop('COMPOSER_UNAVAILABLE');
    // A final complete structural read rejects late Code -> Chat/Cowork
    // transitions without paying to query every node's two geometry fields.
    // This carries no editor ref, placement or permission to write.
    if(!measure)return {sceneKey};
    const p=pane.node.bounds;
    const within=b=>b&&b.coordinateSpace==='screen'&&
      ['x','y','width','height'].every(k=>Number.isFinite(b[k])&&Number.isFinite(win[k]))&&
      b.width>0&&b.height>0&&b.x>=win.x&&b.y>=win.y&&
      b.x+b.width<=win.x+win.width&&b.y+b.height<=win.y+win.height;
    if(field.nativeRole!=='AXTextArea'||field.enabled!==true||!b||b.coordinateSpace!=='screen'||
        !within(b)||!within(p)||p.width<=32||p.height<=32||b.x<p.x||b.y<p.y||
        b.x+b.width>p.x+p.width||b.y+b.height>p.y+p.height)stop('COMPOSER_UNAVAILABLE');
    return {sceneKey,signature:JSON.stringify([doc.node.name,field.identifier,b.x,b.y,b.width,b.height]),
      editorSelector:{role:'textField',name:'Prompt',...(field.identifier?{identifier:field.identifier}:{})},
      contentArea:{x:p.x-win.x+16,y:p.y-win.y+16,width:p.width-32,height:p.height-32,
        source:'accessibility-code-pane',composerMeasured:false},
      composer:{x:b.x-win.x,y:b.y-win.y,width:b.width,height:b.height,
        source:'accessibility',composerMeasured:true}};
  }

  const electronRectWithin=(win,b)=>b?.coordinateSpace==='screen'&&[b.x,b.y,b.width,b.height].every(Number.isFinite)&&
    b.width>0&&b.height>0&&b.x>=win.x&&b.y>=win.y&&b.x+b.width<=win.x+win.width&&b.y+b.height<=win.y+win.height;

  async function readElectronTree({Accessibility,window:win,maxDepth,maxNodes=2000,readDraft=false,allowPartial=false,errorMessage}){
    const read=async()=>{
      const tree=await Accessibility.snapshot({within:win,maxDepth,maxNodes,timeout:1500,
        properties:['role','nativeRole','nativeSubrole','name','bounds','identifier','enabled','selected',
          ...(readDraft?['value']:[])]});
      if(tree.root?.nativeSubrole!=='AXStandardWindow')return null;
      const partial=tree.complete!==true||tree.truncated!==false;
      if(partial&&!allowPartial)
        throw Object.assign(new Error(errorMessage),{code:'COMPOSER_UNAVAILABLE'});
      const entries=[],pending=[{node:tree.root,parent:null,document:null}];
      while(pending.length){
        const entry=pending.pop();
        if(entry.node.nativeRole==='AXWebArea')entry.document=entry;
        entries.push(entry);
        const children=entry.node.children;
        for(let i=0;i<children.length;i++)
          pending.push({node:children[i],parent:entry,document:entry.document,previousSibling:children[i-1]});
      }
      return allowPartial?{entries,partial}:entries;
    };
    let result=await read();
    if(!result)return null;
    const entriesOf=v=>allowPartial?v.entries:v;
    if(!readDraft&&!entriesOf(result).some(e=>e.document)){
      // Electron can take over two seconds to publish its accessibility tree.
      // The find deadline includes enabling the renderer and all its retries.
      const ref=await Accessibility.find({role:'textField'},{within:win,maxDepth,maxNodes,
        timeout:4000,enableRendererAccessibility:true});
      if(ref)await Accessibility.release(ref);
      result=await read();
      if(!result)return null;
    }
    return result;
  }

  async function inspectWorkBuddyLayout({Accessibility,window:win,readDraft=false}){
    const entries=await readElectronTree({Accessibility,window:win,maxDepth:48,maxNodes:2000,readDraft,
      errorMessage:'WorkBuddy 窗口布局未读完整'});
    if(!entries)return null;
    const editors=entries.filter(e=>e.node.nativeRole==='AXTextArea');
    const sends=entries.filter(e=>e.node.nativeRole==='AXButton'&&e.node.name==='发送');
    const controls=[...editors,...sends];
    if(controls.some(e=>!electronRectWithin(win,e.node.bounds)))
      throw Object.assign(new Error('WorkBuddy 输入区边界未确认'),{code:'COMPOSER_UNAVAILABLE'});
    if(!controls.length)return {avoid:null,draft:null};
    const bounds=controls.map(e=>e.node.bounds);
    const draft=workBuddyDraft(entries,editors,sends,readDraft);
    // The text area excludes composer padding and the send button's row.
    return {avoid:{left:Math.min(...bounds.map(b=>b.x))-win.x-20,
      top:Math.min(...bounds.map(b=>b.y))-win.y-16,
      right:Math.max(...bounds.map(b=>b.x+b.width))-win.x+20,
      bottom:Math.max(...bounds.map(b=>b.y+b.height))-win.y+16},draft};
  }

  function workBuddyDraft(entries,editors,sends,readDraft){
    if(editors.length!==1||sends.length!==1)return null;
    const [editor]=editors,[send]=sends;
    if(!editor.document||send.document!==editor.document||editor.node.role!=='textField'||
        editor.node.enabled!==true)return null;
    const unique=(role,name)=>{
      const matches=entries.filter(e=>e.document===editor.document&&e.node.nativeRole===role&&e.node.name===name);
      return matches.length===1?matches[0]:null;
    };
    const tabs=unique('AXTabGroup','Agents tabs');
    if(!tabs)return null;
    const selected=tabs.node.children.filter(node=>node.nativeRole==='AXRadioButton'&&node.selected===true);
    if(selected.length!==1)return null;
    const [tab]=selected;
    const newTask=tab.name==='新建任务';
    if(!newTask&&tab.name!=='助理 BETA')return null;
    // WorkBuddy 5.12.3 Assistant has the same composer without the New Task heading.
    const heading=newTask?unique('AXHeading','WorkBuddy, 我帮你'):null;
    if(newTask&&!heading)return null;
    const contains=(ancestor,entry)=>{
      for(let current=entry;current;current=current.parent)if(current===ancestor)return true;
      return false;
    };
    let composer=editor.parent;
    while(composer&&!contains(composer,send))composer=composer.parent;
    if(!composer||contains(composer,tabs)||contains(composer,heading)||
        !contains(editor.document,composer))return null;
    if(readDraft&&typeof editor.node.value!=='string')return null;
    // The public scene signature can repeat after the editor is remounted.
    return {key:JSON.stringify([tabs.node.identifier,tab.name,tab.identifier,
      heading?.node.identifier,editor.node.identifier,send.node.identifier]),
      editor:{name:editor.node.name,identifier:editor.node.identifier,bounds:editor.node.bounds},
      ...(readDraft?{value:editor.node.value}:{})};
  }

  async function inspectAntigravityLayout({Accessibility,window:win,readDraft=false}){
    const result=await readElectronTree({Accessibility,window:win,maxDepth:64,maxNodes:5000,readDraft,
      allowPartial:!readDraft,errorMessage:'Antigravity 窗口布局未读完整'});
    if(!result)return null;
    const entries=Array.isArray(result)?result:result.entries;
    const partial=Array.isArray(result)?false:result.partial;
    const within=b=>electronRectWithin(win,b);
    const sidebars=entries.filter(e=>e.document&&e.node.nativeRole==='AXGroup'&&
      e.node.nativeSubrole==='AXLandmarkNavigation'&&e.node.name==='Sidebar');
    const expandedSidebar=sidebars.length===1&&within(sidebars[0].node.bounds)&&
      sidebars[0].node.bounds.x<=win.x+8&&sidebars[0].node.bounds.width>40&&
      sidebars[0].node.bounds.width<win.width-100?sidebars[0].node.bounds:null;
    const contentX=expandedSidebar?(expandedSidebar.x-win.x)+expandedSidebar.width+antigravityLayout.gap:
      partial?antigravityLayout.sidebarWidth+antigravityLayout.gap:16;
    const width=win.width-contentX-antigravityLayout.right,height=win.height-antigravityLayout.top-antigravityLayout.bottom;
    const contentArea=width>0&&height>0?{x:contentX,y:antigravityLayout.top,width,height,
      anchorY:win.height*5/12,source:expandedSidebar||partial?'window-relative-default':'window-relative-collapsed-sidebar',
      composerMeasured:false}:null;
    const textAreas=entries.filter(e=>e.node.nativeRole==='AXTextArea');
    const editors=textAreas.filter(e=>e.document&&e.node.role==='textField'&&e.node.name==='Message input');
    const isComposerAction=(e,doc)=>e.document===doc&&(
      e.node.nativeRole==='AXButton'&&['Record voice memo','Send message','Start Voice mode','Cancel (⌃C)'].includes(e.node.name)||
      e.node.nativeRole==='AXPopUpButton'&&/^(?:Add context|Select model|Agent permissions|Where the agent runs|Select project|Select Environment|Branch)\b/i.test(e.node.name||''));
    const composerControls=editors.length===1?entries.filter(e=>isComposerAction(e,editors[0].document)):[];
    const controls=[...textAreas,...composerControls];
    if(controls.some(e=>!within(e.node.bounds)))
      throw Object.assign(new Error('Antigravity 输入区边界未确认'),{code:'COMPOSER_UNAVAILABLE'});
    const draft=partial?null:antigravityDraft(entries,textAreas,editors,readDraft);
    if(!controls.length)return {contentArea,avoid:null,draft:null};
    const bounds=controls.map(e=>e.node.bounds);
    // Suggested action titles can change. Each action precedes its dismiss
    // button in the new-conversation view, in the same web area as the composer.
    // Native snapshot wrappers do not preserve object identity across reads.
    for(const {node,previousSibling:action,document} of entries){
      if(!document||document!==editors[0]?.document||node.nativeRole!=='AXButton'||node.name!=='Dismiss suggestion')continue;
      if(action?.nativeRole!=='AXButton'||action.name===node.name||!within(action.bounds))continue;
      bounds.push(action.bounds);
      if(within(node.bounds))bounds.push(node.bounds);
    }
    return {contentArea,avoid:{left:Math.min(...bounds.map(b=>b.x))-win.x-16,
      top:Math.min(...bounds.map(b=>b.y))-win.y-16,
      right:Math.max(...bounds.map(b=>b.x+b.width))-win.x+16,
      bottom:Math.max(...bounds.map(b=>b.y+b.height))-win.y+16},draft};
  }

  function antigravityDraft(entries,textAreas,editors,readDraft){
    if(textAreas.length!==1||editors.length!==1)return null;
    const [editor]=editors;
    if(!editor.document||editor.node.role!=='textField'||editor.node.name!=='Message input'||
        editor.node.enabled!==true)return null;
    if(entries.some(e=>e.node.role==='dialog'||e.node.nativeRole==='AXSheet'||
        e.node.nativeSubrole==='AXDialog'||e.node.nativeSubrole==='AXApplicationDialog'))return null;
    const unique=(role,matcher)=>{
      const fn=typeof matcher==='function'?matcher:name=>name===matcher;
      const matches=entries.filter(e=>e.document===editor.document&&e.node.nativeRole===role&&fn(e.node.name));
      return matches.length===1?matches[0]:null;
    };
    const voiceMemo=unique('AXButton','Record voice memo');
    const send=unique('AXButton',name=>name==='Send message'||name==='Start Voice mode');
    if(!voiceMemo||!send)return null;
    const contains=(ancestor,entry)=>{
      for(let current=entry;current;current=current.parent)if(current===ancestor)return true;
      return false;
    };
    const sidebar=unique('AXGroup','Sidebar');
    const logHeading=unique('AXHeading','Conversation Log');
    let composer=editor.parent;
    while(composer&&!(contains(composer,voiceMemo)&&contains(composer,send)))composer=composer.parent;
    if(!composer||contains(composer,sidebar)||contains(composer,logHeading)||
        !contains(editor.document,composer))return null;
    if(readDraft&&typeof editor.node.value!=='string')return null;
    const breadcrumb=unique('AXGroup','Breadcrumb');
    const runTarget=unique('AXPopUpButton',name=>typeof name==='string'&&name.startsWith('Where the agent runs'));
    return {key:JSON.stringify([editor.document.node.name||'',Boolean(breadcrumb),Boolean(runTarget),
      editor.node.name,editor.node.identifier??null,voiceMemo.node.identifier??null,send.node.identifier??null]),
      editor:{name:editor.node.name,identifier:editor.node.identifier??null,bounds:editor.node.bounds},
      ...(readDraft?{value:editor.node.value}:{})};
  }

  async function readDraftEditor(Accessibility,ref,draft,readDraft=false,errorMessage='编辑器引用与当前草稿不一致'){
    const properties=['nativeRole','name','identifier','bounds','enabled'];
    if(readDraft)properties.push('value');
    const result=(await Accessibility.read(ref,{properties,timeout:500})).properties;
    const editor=draft.editor;
    const sameBounds=result.bounds&&['coordinateSpace','x','y','width','height'].every(key=>
      result.bounds[key]===editor.bounds[key]);
    if(result.nativeRole!=='AXTextArea'||result.enabled!==true||!sameBounds||
        (result.name??'')!==(editor.name??'')||(result.identifier??null)!==(editor.identifier??null)||
        readDraft&&result.value!==draft.value)
      throw Object.assign(new Error(errorMessage),{code:'SCENE_CHANGED'});
    return result;
  }

  async function retainDraftEditor(Accessibility,win,draft,{maxDepth=48,maxNodes=2000,readEditor}){
    const {name,identifier}=draft.editor;
    const ref=await Accessibility.find({role:'textField',...(name?{name}:{}),...(identifier?{identifier}:{})},
      {within:win,maxDepth,maxNodes,timeout:1500});
    if(!ref)return null;
    try{await readEditor(Accessibility,ref,draft);}
    catch(error){await Accessibility.release(ref);throw error;}
    return ref;
  }

  const readWorkBuddyEditor=(Accessibility,ref,draft,readDraft=false)=>
    readDraftEditor(Accessibility,ref,draft,readDraft,'WorkBuddy 编辑器引用与当前草稿不一致');
  const retainWorkBuddyEditor=(Accessibility,win,draft)=>
    retainDraftEditor(Accessibility,win,draft,{maxDepth:48,maxNodes:2000,readEditor:readWorkBuddyEditor});
  const readAntigravityEditor=(Accessibility,ref,draft,readDraft=false)=>
    readDraftEditor(Accessibility,ref,draft,readDraft,'Antigravity 编辑器引用与当前草稿不一致');
  const retainAntigravityEditor=(Accessibility,win,draft)=>
    retainDraftEditor(Accessibility,win,draft,{maxDepth:64,maxNodes:5000,readEditor:readAntigravityEditor});

  root.OpenDeskPromptTargets={createRegistry,defaultProfiles,editorPolicy,createComposerTracker,inspectClaudeCode,
    inspectWorkBuddyLayout,readWorkBuddyEditor,retainWorkBuddyEditor,
    inspectAntigravityLayout,readAntigravityEditor,retainAntigravityEditor};
})(globalThis);
