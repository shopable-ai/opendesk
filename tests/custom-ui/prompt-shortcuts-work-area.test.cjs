'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {harness,library,clone}=require('./fixtures/prompt-shortcuts-vm.cjs');

for(const kind of ['overflow','visible-overflow','valid','negative','legacy'])test('manual Show restores '+kind+' saved position against native work area',async t=>{
  const h=await harness(library(),null,undefined,undefined,{}, {external:true,
    linkedMac:{active:{id:'editor',pid:998,handle:890,isForeground:true},permitted:true,dockReopen:true}},{});
  t.after(()=>h.api.closeRecovery());
  const show=()=>h.appAction({id:'prompt-shortcuts.show',source:'tray-menu'});
  await show();
  const bar=h.api.bar();
  if(kind!=='legacy')bar.state.workArea={x:0,y:25,width:1920,height:985};
  if(kind==='negative'){
    h.hooks.displays=()=>[{bounds:{x:-1920,y:0,width:1920,height:1080}},{bounds:{x:0,y:0,width:1920,height:1080}}];
    bar.state.workArea.x=-1920;
  }
  const saved={x:kind==='negative'?-900:410,y:['valid','negative'].includes(kind)?170:1080-bar.state.bounds.height-2};
  Object.assign(bar.state.bounds,saved);
  await h.api.drag({bounds:clone(bar.state.bounds)});
  const hide=[...bar.buttons].find(([,button])=>button.label.startsWith('隐藏快捷栏'));
  if(kind!=='visible-overflow')await bar.click(hide[0]);
  const placements=[];
  h.hooks.setPlacement=(_panel,placement)=>placements.push(clone(placement));
  await show();
  assert.equal(h.api.bar(),bar);
  assert.equal(bar.state.onScreen,true);
  if(kind.endsWith('overflow')){
    assert.ok(placements.length>=1);
    assert.ok(placements.every(placement=>placement.display==='current'));
    assert.ok(bar.state.bounds.y+bar.state.bounds.height<=1010);
  }else{
    assert.equal(placements.length,0);
    assert.deepEqual({x:bar.state.bounds.x,y:bar.state.bounds.y},saved);
  }
});

test('mixed displays keep an oversized toolbar hidden on the selected work area',async t=>{
  const h=await harness(library(),null,undefined,undefined,{}, {external:true,
    linkedMac:{active:{id:'editor',pid:998,handle:890,isForeground:true},permitted:true,dockReopen:true}},{});
  t.after(()=>h.api.closeRecovery());
  const show=()=>h.appAction({id:'prompt-shortcuts.show',source:'tray-menu'});
  await show();
  const bar=h.api.bar();
  h.hooks.displays=()=>[{bounds:{x:0,y:0,width:1920,height:1080}},{bounds:{x:1920,y:0,width:2560,height:1600}}];
  Object.assign(bar.state.bounds,{x:410,y:170});
  await h.api.drag({bounds:clone(bar.state.bounds)});
  await bar.click([...bar.buttons].find(([,button])=>button.label.startsWith('隐藏快捷栏'))[0]);
  bar.state.workArea={x:0,y:25,width:1920,height:bar.state.bounds.height-1};
  h.hooks.setPlacement=()=>assert.fail('must not request impossible current-display placement');
  await show();
  assert.equal(bar.state.visible,false);
  assert.equal(bar.state.onScreen,false);
});
