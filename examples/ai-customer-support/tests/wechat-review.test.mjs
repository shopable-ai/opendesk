import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import '../desktop/query-api-adapter.js';
import '../desktop/wechat-review.js';

const session=()=>globalThis.OpenDeskWeChatReview.create({projectId:'demo',port:8080,modelProvider:'auto'});
const msg={accountId:'a',threadId:'t',customerId:'c',senderId:'c',messageId:'1',who:'customer',
  channel:'private',identityVerified:true,unread:true,latest:true,takeover:false,draft:'',text:'几点营业？'};
const answer='工作日上午九点营业。';
function fixture(patch={}) {
  const hit={knowledge_id:'faq-hours',status:'hit',source_original:answer,
    answer_hash:createHash('sha256').update(JSON.stringify(answer)).digest('hex')};
  return {status:200,data:{code:0,message:'ok',data:{request_id:'r1',product_slug:'demo',
    delivery_mode_applied:'draft',delivery_status:'draft_only',direct_reply_allowed:false,
    selected_answer_strategy:'rag_raw',model_call_counts:{total_provider_requests:0},
    coverage:{status:'full',locked_hits:[hit]},review_answer:answer,...patch}}};
}
test('verified private message produces a sourced suggestion for review only',()=>{
  const s=session(), req=s.prepare(msg,'r1');
  assert.equal(req.payload.delivery_mode,'draft');
  assert.equal(req.payload.query,msg.text);
  const out=req.finish(msg,fixture());
  assert.equal(out.kind,'review');
  assert.equal(out.result.requiresHumanReview,true);
  assert.equal(out.result.candidates[0].text,answer);
  assert.equal(out.result.evidencePack.items[0].sourceRef,'faq-hours');
  assert.equal(req.finish(msg,fixture()).kind,'duplicate');
  assert.equal(s.prepare(msg,'r2').kind,'duplicate');
});
for (const [field,value] of [['channel','group'],['who','self'],['unread',false],
  ['channel',null],['unread','1'],['latest',false],['identityVerified',false],['senderId','x'],
  ['takeover',true],['draft','人工草稿'],['text',' '],['messageId','']]) {
  test('no request for '+field+'='+value,()=>{
    const out=session().prepare({...msg,[field]:value},'r1');
    assert.ok(['manual','ignore'].includes(out.kind));
    assert.equal(out.payload,undefined);
  });
}
test('separate IDs, accounts and threads keep identical text independent',()=>{
  const s=session();
  for (const [i,patch] of [{},{messageId:'2'},{accountId:'b'},{threadId:'u'}].entries())
    assert.equal(s.prepare({...msg,...patch},'r'+i).kind,'draft-request');
  assert.equal(s.prepare({...msg,messageId:'3'},'r0').kind,'manual');
});
test('same ID with changed body invalidates pending reply',()=>{
  const s=session(), req=s.prepare(msg,'r1');
  assert.equal(s.prepare({...msg,text:'新内容'},'r2').kind,'manual');
  assert.equal(req.finish(msg,fixture()).kind,'manual');
});
test('late result cannot cross context or operator changes',()=>{
  for (const patch of [{accountId:'b'},{threadId:'x'},{messageId:'2'},{takeover:true},{draft:'已接管'},{latest:false}])
    assert.equal(session().prepare(msg,'r1').finish({...msg,...patch},fixture()).kind,'manual');
});
test('missing, conflicting, misbound or non-draft response goes to manual review',()=>{
  for (const patch of [{coverage:null},{coverage:{status:'conflict'}},{request_id:'other'},
    {direct_reply_allowed:true},{review_answer:''},{product_slug:'wrong'}])
    assert.equal(session().prepare(msg,'r1').finish(msg,fixture(patch)).kind,'manual');
});
