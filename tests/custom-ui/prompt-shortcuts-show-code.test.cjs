'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {harness,library,codex}=require('./fixtures/prompt-shortcuts-vm.cjs');

for(const code of ['UI_CANCELED','UI_DRIVER_FAILURE','CANCELED']){
  test(`managed Show consumes only standard native revocation code: ${code}`,async t=>{
    const h=await harness(library(),null,undefined,undefined,{},
      {external:true,linkedMac:{active:codex(),permitted:true,dockReopen:true}},{});
    t.after(()=>h.api.closeRecovery());
    const manager=h.panels.find(panel=>panel.spec.id==='promptToolbar');
    let requests=0;
    h.hooks.beforeShow=async panel=>{
      if(panel!==manager)return;
      requests++;
      throw Object.assign(new Error('native Show rejected'),{code});
    };
    const opening=h.api.openManager();
    if(code==='UI_CANCELED')await opening;
    else await assert.rejects(opening,error=>error.code===code);
    assert.equal(requests,1,'a rejected or unknown Show must never replay');
    assert.equal(manager.state.visible,false);
    if(code==='UI_CANCELED'){
      await h.appAction({id:'prompt-shortcuts.show',source:'tray-menu'});
      assert.equal(h.api.bar().state.onScreen,true,'manual reveal continues after native rejection');
      assert.equal(requests,1);
    }
  });
}
