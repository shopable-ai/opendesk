import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOptions,parseDone,makeRecorder} from '../../apps/screen-recorder/core.mjs';
function fake(mode='ok'){
  const files=new Map(), calls=[];
  const stat=p=>files.has(p)?{type:'file',size:files.get(p)}:null;
  const rec=makeRecorder({executable:()=>'/trusted/OpenScreen',join:(a,b)=>a+'/'+b,stat,newDirectory:()=>'/unique',run:async(_exe,args)=>{
    calls.push(args);
    const [cmd]=args;
    let result;
    if(cmd==='sources')result={sources:{displays:[{index:0,name:'Primary'}]}};
    if(cmd==='record'){files.set('/unique/recording.openscreen',100);files.set('/source.mov',100);result={screenVideoPath:'/source.mov',durationMs:10000};}
    if(cmd==='export'){files.set('/unique/recording.mp4',mode==='empty'?0:1000);result={outputPath:'/unique/recording.mp4'};}
    return {exitCode:0,stdout:JSON.stringify({event:'done',success:true,...result})};
  }});
  return {rec,calls};
}
test('requires consent; limits duration and rejects unknown fields',()=>{
  assert.throws(()=>validateOptions({}));assert.throws(()=>validateOptions({confirmed:true,durationSeconds:61}));assert.throws(()=>validateOptions({confirmed:true,command:'bad'}));
});
test('rejects malformed, failed, duplicate and absent receipts',()=>{
  for(const output of ['not json','{"event":"error"}','{"event":"done","success":false}','{"event":"done","success":true}\n{"event":"done","success":true}'])assert.throws(()=>parseDone(output,'record'));
});
test('record then export uses argument arrays and checks artifacts',async()=>{
  const {rec,calls}=fake();const output=await rec.record({confirmed:true,microphone:true});
  assert.deepEqual(calls.map(c=>c[0]),['sources','record','export']);
  assert.ok(calls[1].includes('--mic'));assert.equal(output.bytes,1000);assert.equal(output.playbackVerified,false);assert.equal(rec.snapshot().phase,'exported');
});
test('missing display and empty artifact fail closed; releases busy',async()=>{
  const a=fake();await assert.rejects(a.rec.record({confirmed:true,displayIndex:1}));assert.equal(a.calls.length,1);
  const b=fake('empty');await assert.rejects(b.rec.record({confirmed:true}));assert.equal(b.rec.isBusy(),false);assert.equal(b.rec.snapshot().phase,'failed');
});
test('concurrent recording rejected within one controller',async()=>{
  const {rec}=fake();const p=rec.record({confirmed:true});await assert.rejects(rec.record({confirmed:true}));await p;
});
