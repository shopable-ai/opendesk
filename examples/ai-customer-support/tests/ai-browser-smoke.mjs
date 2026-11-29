// Browser Bridge stub only: never real Query API, model or native draft evidence.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {resolve,join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const root=resolve(import.meta.dirname,'..');
const evidence=resolve(process.env.SUPPORT_TEST_EVIDENCE||join(root,'../../.runtime/tests/ai-customer-support/r30b/ai-browser'));
await mkdir(evidence,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
const binding={generation:1,pid:321,windowId:456,customerId:'t1',messageId:'external-1'};
const observation=(revision=1,b=binding)=>({type:'support.observation',revision,binding:b,observing:true,queryAvailable:true,queryEligible:true,
  conversation:{name:'受控测试客户',messages:[{id:b.messageId,who:'customer',text:'物流如何查询？'}],draft:''}});
const shippingSource='在订单详情查看物流。';
const shippingEvidence={id:'e0',sourceType:'knowledge_base',sourceRef:'synthetic-faq',answerHash:'a'.repeat(64),
  source:{title:'物流参考',text:shippingSource,document:'shipping.md',association:'service_declared'}};
const result=(request,changes={})=>({type:'support.aiResult',requestId:request.requestId,binding:request.binding,
  projectId:'approved-demo',knowledgeBackend:'query_api',modelProvider:'none',retrievalStatus:'supported',status:'ready',
  evidencePack:{projectId:'approved-demo',coverage:'full',items:[shippingEvidence]},
  candidates:[{id:'query',name:'知识建议',symbol:'✦',text:'合成协议回复：在订单详情查看物流。',evidenceIds:['e0']}],requiresHumanReview:true,errorCode:null,...changes});
let passed=0;
const selectSuggestion=page=>page.getByRole('button',{name:/^知识建议：/}).click();
const sourceButton=(page,version)=>page.getByRole('button',{name:'查看来源 · 版本 '+version,exact:true});
const sourcePanel=(page,version)=>page.locator('section[aria-label="版本 '+version+'的来源"]');
const sourceOriginal=scope=>scope.locator('[aria-label="来源原文"] blockquote');
const fillButton=page=>page.getByRole('button',{name:/填入聊天草稿/});
async function scenario(name,run,options={},initial=observation()){
 const page=await browser.newPage(options);const requests=[],errors=[];
 page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(obs=>{
  const listeners=new Set();window.__out=[];
  window.__deliver=value=>{for(const h of listeners)h(value);};
  window.OpenDeskApp={onMessage(h){listeners.add(h);return()=>listeners.delete(h);},postMessage(raw){
   const m=JSON.parse(raw);window.__out.push(m);
   if(m.type==='support.ready')queueMicrotask(()=>window.__deliver(obs));
  }};
 },initial);
 try{
  await page.goto(pathToFileURL(process.env.SUPPORT_TEST_PREVIEW||join(root,'preview/index.html')).href);
  await page.waitForFunction(()=>window.__out.some(x=>x.type==='support.rendered'));
  if(initial.queryAvailable)await page.waitForFunction(()=>window.__out.some(x=>x.type==='support.aiQuery'));
  const request=await page.evaluate(()=>window.__out.find(x=>x.type==='support.aiQuery'));
  await run(page,request);
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[],'React never calls the old Query API directly');
  await page.screenshot({path:join(evidence,name+'.png')});passed++;console.log('PASS browser stub: '+name);
 }finally{await page.close();}
}
try{
 await scenario('display-one-source-and-human-edit',async(p,r)=>{
  assert.equal(await fillButton(p).isEnabled(),false,'The initial search does not auto-adopt a fallback');
  await p.evaluate(m=>window.__deliver(m),result(r));
  await p.locator('.option .answer').filter({hasText:'合成协议回复：在订单详情查看物流。'}).waitFor();
  assert.equal(await p.locator('.option-wrap').count(),2);
  const card=p.locator('.option-wrap').first();
  await p.getByRole('button',{name:/^人工核实：/}).waitFor();
  const button=sourceButton(p,1),review=sourcePanel(p,1),original=sourceOriginal(review);
  assert.equal(await card.getByRole('button',{name:'查看来源 · 版本 1',exact:true}).count(),1);
  assert.equal(await card.locator('.option').getByRole('button',{name:'查看来源 · 版本 1',exact:true}).count(),0);
  assert.equal(await original.isVisible(),false);
  const collapsed=await card.innerText();
  assert.doesNotMatch(collapsed,/核对依据|\d+ 段\s*\/|[a-f0-9]{64}/i);
  assert.equal(collapsed.includes(r.requestId),false);
  await button.press('Enter');
  await original.waitFor();
  assert.equal(await original.locator('..').evaluate(el=>document.activeElement===el),true,'Keyboard opening goes directly to the source');
  assert.equal(await original.innerText(),shippingSource);
  assert.match(await review.locator('.review-claims').innerText(),/合成协议回复：在订单详情查看物流/);
  assert.equal(await review.locator('details[open], select[aria-label="选择参考资料"]').count(),0);
  assert.equal((await review.innerText()).includes(r.requestId),false);
  assert.equal(await fillButton(p).isEnabled(),false,'Reading source leaves the version unselected');
  // Keep actual focus wherever opening placed it; pressing the locator would refocus it first.
  await p.keyboard.press('Escape');
  await original.waitFor({state:'hidden'});
  assert.equal(await button.evaluate(el=>document.activeElement===el),true,'Escape returns focus to the source trigger');
  await p.locator('.native-draft-actions').getByRole('button',{name:'更多操作',exact:true}).click();
  await p.getByRole('button',{name:'重新查知识',exact:true}).waitFor();
  for(const name of ['复制所选回复','展开人工交接（仅复制）']){
   assert.equal(await p.getByRole('button',{name,exact:true}).isVisible(),false,'Copy and handoff require a usable reply');
  }
  await p.getByRole('button',{name:'重新查知识',exact:true}).press('Escape');
  await selectSuggestion(p);
  await p.getByRole('button',{name:'编辑选中回复',exact:true}).click();
  assert.equal(await p.getByRole('textbox',{name:'编辑知识建议',exact:true})
    .evaluate(el=>document.activeElement===el),true,'Opening edit focuses the actual reply editor');
  await p.getByRole('textbox',{name:'编辑知识建议',exact:true}).fill('人工编辑：请核对订单后回复。');
  await p.getByRole('button',{name:'完成',exact:true}).click();
  await p.getByRole('button',{name:'→ 填入聊天草稿',exact:true}).click();
  await p.waitForFunction(()=>window.__out.some(x=>x.type==='support.fillDraft'));
  const fill=await p.evaluate(()=>window.__out.find(x=>x.type==='support.fillDraft'));
  assert.equal(fill.text,'人工编辑：请核对订单后回复。');assert.deepEqual(fill.binding,binding);
  assert.equal(fill.expectedDraft,''); // Intent only; no fabricated native receipt.
 });
 await scenario('requery-keeps-human-version-until-explicit-choice',async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r));
  await selectSuggestion(p);
  await p.getByRole('button',{name:'编辑选中回复',exact:true}).click();
  await p.getByRole('textbox',{name:'编辑知识建议',exact:true}).fill('最后人工稿');
  await p.getByRole('button',{name:'完成',exact:true}).click();
  const more=p.locator('.native-draft-actions').getByRole('button',{name:'更多操作',exact:true});
  const secondary=['重新查知识','复制所选回复','展开人工交接（仅复制）'].map(name=>p.getByRole('button',{name,exact:true}));
  const [recheck]=secondary;
  const waitForCollapsed=()=>Promise.all(secondary.map(action=>action.waitFor({state:'hidden'})));
  assert.equal((await more.innerText()).trim(),'更多');
  await waitForCollapsed();
  await more.press('Enter');
  await Promise.all(secondary.map(action=>action.waitFor()));
  await recheck.press('Escape');
  await waitForCollapsed();
  await more.click();
  await recheck.waitFor();
  await p.locator('.reply-customer').getByText('物流如何查询？',{exact:true}).click();
  await waitForCollapsed();
  await more.click();
  await recheck.waitFor();
  // Switch tabs by keyboard so an outside pointer event cannot close More first.
  await p.getByRole('tab',{name:'推荐回复',exact:true}).press('ArrowRight');
  await p.getByRole('tab',{name:'知识库',exact:true,selected:true}).press('ArrowLeft');
  await more.waitFor();
  await waitForCollapsed();
  await more.click();
  await recheck.click();
  await p.waitForFunction(()=>window.__out.filter(x=>x.type==='support.aiQuery').length===2);
  await waitForCollapsed();
  if(await more.isVisible()){
   assert.equal(await more.evaluate(el=>document.activeElement===el),true,'Recheck returns focus to More');
   await more.click();
   await secondary[1].waitFor();
   assert.equal(await recheck.isVisible(),false,'A query in progress cannot be rechecked');
   await more.click();
  }
  const next=await p.evaluate(()=>window.__out.filter(x=>x.type==='support.aiQuery').at(-1));
  assert.equal(await p.locator('.option.sel .answer').innerText(),'最后人工稿');
  await p.evaluate(m=>window.__deliver(m),result(next,{candidates:[
    {id:'query',name:'知识建议',symbol:'✦',text:'第二版候选',evidenceIds:['e0']}]}));
  assert.equal(await p.locator('.option.sel .answer').innerText(),'最后人工稿');
  await sourceButton(p,2).click();
  const other=sourceOriginal(sourcePanel(p,2));
  await other.waitFor();
  assert.equal(await other.innerText(),shippingSource);
  assert.equal(await p.locator('.option.sel .answer').innerText(),'最后人工稿','Reading version 2 does not replace the edited version 1');
  await p.keyboard.press('Escape');
  await other.waitFor({state:'hidden'});
  await p.getByRole('button',{name:'知识建议 · 版本 2：第二版候选',exact:true}).click();
  assert.equal(await p.locator('.option.sel .answer').innerText(),'第二版候选');
  await p.getByRole('button',{name:'知识建议 · 版本 1：最后人工稿',exact:true}).click();
  assert.equal(await p.locator('.option.sel .answer').innerText(),'最后人工稿');
  const cancels=await p.evaluate(()=>window.__out.filter(x=>x.type==='support.aiCancel'));
  assert.equal(cancels.length,0,'Editing settled suggestions does not cancel Host work');
 });
 await scenario('conflicting-recheck-keeps-stale-knowledge-readable-and-inactive',async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r));
  await selectSuggestion(p);
  await p.getByRole('button',{name:'编辑选中回复',exact:true}).click();
  await p.getByRole('textbox',{name:'编辑知识建议',exact:true}).fill('先保留这份客服修改。');
  await p.getByRole('button',{name:'完成',exact:true}).click();
  const more=p.getByRole('button',{name:'更多操作',exact:true});
  const recheck=p.getByRole('button',{name:'重新查知识',exact:true});
  await more.click();
  await recheck.click();
  await p.waitForFunction(()=>window.__out.filter(x=>x.type==='support.aiQuery').length===2);
  const next=await p.evaluate(()=>window.__out.filter(x=>x.type==='support.aiQuery').at(-1));
  await p.evaluate(m=>window.__deliver(m),result(next,{status:'blocked',retrievalStatus:'conflict',
    evidencePack:{projectId:'approved-demo',coverage:'conflict',items:[]},candidates:[],errorCode:'EVIDENCE_CONFLICT'}));
  const old=p.getByRole('button',{name:'知识建议：先保留这份客服修改。',exact:true});
  const manual=p.getByRole('button',{name:/^人工核实：/});
  await p.getByText('需人工核实 · 来源存在冲突。',{exact:true}).waitFor();
  assert.equal(await old.isEnabled(),false);
  assert.equal(await fillButton(p).isEnabled(),false);
  assert.equal(await p.locator('.option-wrap').first().getByRole('button',{name:/^人工核实：/}).count(),1);
  await sourceButton(p,1).click();
  assert.equal(await sourceOriginal(sourcePanel(p,1)).innerText(),shippingSource);
  await more.click();
  assert.equal(await p.getByRole('button',{name:'复制所选回复',exact:true}).count(),0);
  await manual.click();
  assert.equal(await fillButton(p).isEnabled(),true);
  assert.equal(await old.isEnabled(),false);
  assert.equal(await p.evaluate(()=>window.__out.some(x=>x.type==='support.fillDraft'||x.type==='support.copyReply')),false);
 });
 await scenario('partial-match-exposes-original-without-ai-candidate',async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r,{status:'blocked',retrievalStatus:'partial',
    evidencePack:{projectId:'approved-demo',coverage:'partial',items:[shippingEvidence]},candidates:[]}));
  const trigger=p.getByRole('button',{name:'查看来源 · 部分匹配',exact:true});
  await trigger.waitFor();
  const original=sourceOriginal(p);
  assert.equal(await original.isVisible(),false);
  const before=await p.locator('.option[aria-pressed="true"]').allTextContents();
  await trigger.press('Enter');
  await original.waitFor();
  assert.equal(await original.locator('..').evaluate(el=>document.activeElement===el),true,'Partial source is keyboard readable without crossing the candidate');
  assert.equal(await original.innerText(),shippingSource);
  assert.equal(await p.getByRole('button',{name:/^知识建议：/}).count(),0);
  assert.deepEqual(await p.locator('.option[aria-pressed="true"]').allTextContents(),before);
  assert.equal(await p.evaluate(()=>window.__out.some(x=>x.type==='support.fillDraft')),false);
  await p.keyboard.press('Escape');
  await original.waitFor({state:'hidden'});
  assert.equal(await trigger.evaluate(el=>document.activeElement===el),true,'Partial source Escape restores its trigger');
 });
 await scenario('narrow-full-text-only-for-clamped-answer',async(p,r)=>{
  const shortText='请核对订单。',tail='请人工核对这段回复末尾。';
  const longText='请核对订单记录与服务条件。'.repeat(24)+tail;
  const candidate=(id,text)=>({id,name:'生成建议',symbol:'✦',text,evidenceIds:['e0']});
  const {source,...unreadable}=shippingEvidence;
  await p.evaluate(m=>window.__deliver(m),result(r,{modelProvider:'http',retrievalStatus:'unverified',
    evidencePack:{projectId:'approved-demo',coverage:'unknown',items:[unreadable]},
    candidates:[candidate('short',shortText),candidate('long',longText)]}));
  const cards=p.locator('.option-wrap');
  await cards.nth(1).locator('.answer').waitFor();
  assert.equal(await cards.count(),3);
  const short=cards.nth(0),long=cards.nth(1);
  const clipped=card=>card.locator('.answer').evaluate(el=>el.scrollHeight>el.clientHeight+1);
  const fullText=card=>card.getByRole('button',{name:/^查看全文(?: · 版本 \d+)?$/});
  await short.getByText('待核实 · 缺少来源原文',{exact:true}).waitFor();
  await long.getByText('待核实 · 缺少来源原文',{exact:true}).waitFor();
  assert.equal(await cards.getByRole('button',{name:/^(待核实|查看来源)/}).count(),0);
  assert.equal(await clipped(short),false,'The short answer actually fits at narrow width');
  assert.equal(await fullText(short).count(),0);
  assert.equal(await clipped(long),true,'The long answer actually overflows its rendered box');
  await fullText(long).waitFor();
  await fullText(long).click();
  await p.getByText(longText,{exact:true}).first().waitFor();
  assert.ok(await p.getByText(longText,{exact:true}).evaluateAll(elements=>elements.some(el=>
    el.checkVisibility()&&el.clientHeight>0&&el.scrollHeight<=el.clientHeight+1)),
    'Opening full text reveals the complete answer rather than another clipped excerpt');
  assert.equal(await fillButton(p).isEnabled(),false,'Reading the full text does not adopt the draft');
  const footer=await p.locator('.native-draft-actions').boundingBox();
  const button=await fillButton(p).boundingBox();
  const {width,height}=p.viewportSize();
  for(const box of [footer,button])assert.ok(box&&box.x>=-1&&box.y>=-1&&box.x+box.width<=width+1&&box.y+box.height<=height+1,
    'Fixed draft actions stay in view at 320×420');
  assert.equal(await p.locator('.native-reply').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 },{viewport:{width:320,height:420}});
 await scenario('late-result-keeps-human-edit',async(p,r)=>{
  await p.getByRole('button',{name:'编辑选中回复',exact:true}).click();
  await p.getByRole('textbox',{name:'编辑人工核实',exact:true}).fill('人工保留：请先核对。');
  await p.evaluate(m=>window.__deliver(m),result(r));
  assert.equal(await p.getByRole('textbox',{name:'编辑人工核实',exact:true}).inputValue(),'人工保留：请先核对。');
  assert.equal(await p.locator('.option .answer').filter({hasText:'合成协议回复：在订单详情查看物流。'}).count(),0);
 });
 for(const action of ['完成','完成编辑','→ 填入聊天草稿'])await scenario('accessibility-value-commits-'+action,async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r));
  await selectSuggestion(p);
  await p.getByRole('button',{name:'编辑选中回复',exact:true}).click();
  // Simulate a native accessibility value change without fabricating an input
  // event. The separate Mac gate performs the real scoped AX setter/readback.
  await p.getByRole('textbox',{name:'编辑知识建议',exact:true}).evaluate(el=>{
    el.value='人工核对后的可访问性编辑';
  });
  // HTMLElement.click models invoke without mouse focus transfer: no blur.
  await p.getByRole('button',{name:action,exact:true}).evaluate(el=>el.click());
  if(action!=='→ 填入聊天草稿')await p.getByRole('button',{name:'→ 填入聊天草稿',exact:true}).evaluate(el=>el.click());
  await p.waitForFunction(()=>window.__out.some(x=>x.type==='support.fillDraft'));
  const fill=await p.evaluate(()=>window.__out.find(x=>x.type==='support.fillDraft'));
  assert.equal(fill.text,'人工核对后的可访问性编辑');
 });
 await scenario('switched-customer-rejects-late-result',async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),observation(2,{...binding,generation:2,customerId:'t2',messageId:'external-2'}));
  await p.evaluate(m=>window.__deliver(m),result(r));
  assert.equal(await p.locator('.option .answer').filter({hasText:'合成协议回复：在订单详情查看物流。'}).count(),0);
 });
 await scenario('service-failure-keeps-safe-review',async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r,{status:'error',retrievalStatus:'unavailable',modelProvider:'none',
   evidencePack:{projectId:'approved-demo',coverage:'unknown',items:[]},candidates:[],errorCode:'QUERY_UNAVAILABLE'}));
  await p.locator('.query-status[role="status"]').filter({hasText:'知识服务不可用。可人工处理。'}).waitFor();
  const message=p.locator('.reply-customer');
  await message.getByText('物流如何查询？',{exact:true}).waitFor();
  assert.doesNotMatch(await message.innerText(),/知识服务不可用/);
  assert.equal(await message.getByRole('button').count(),0);
  assert.equal(await p.locator('.option .answer').filter({hasText:'合成协议回复：在订单详情查看物流。'}).count(),0);
 });
 await scenario('recoverable-query-exposes-one-recheck',async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r,{status:'error',retrievalStatus:'unavailable',modelProvider:'none',
   evidencePack:{projectId:'approved-demo',coverage:'unknown',items:[]},candidates:[],errorCode:'QUERY_NOT_DISPATCHED'}));
  const recheck=p.getByRole('button',{name:'重新查知识',exact:true});
  await recheck.waitFor();
  assert.equal(await p.locator('.query-feedback').getByRole('button',{name:'重新查知识'}).count(),1);
  await p.getByRole('button',{name:'更多操作',exact:true}).click();
  assert.equal(await recheck.count(),1,'A recoverable query exposes one retry, without duplicating it under More');
  await p.locator('.query-feedback').getByRole('button',{name:'重新查知识'}).click();
  await p.waitForFunction(()=>window.__out.filter(x=>x.type==='support.aiQuery').length===2);
  assert.equal(await p.getByRole('group',{name:'知识查询状态'}).evaluate(el=>document.activeElement===el),true,'Retry focus moves to the persistent query status');
 });
 for(const code of ['QUERY_TIMEOUT','QUERY_OUTCOME_UNKNOWN'])await scenario('no-recheck-after-'+code.toLowerCase(),async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r,{status:'error',retrievalStatus:'unavailable',modelProvider:'none',
   evidencePack:{projectId:'approved-demo',coverage:'unknown',items:[]},candidates:[],errorCode:code}));
  await p.getByText('未能确认知识查询结果。请先人工处理。',{exact:true}).waitFor();
  await p.getByRole('button',{name:/^人工核实：/}).click();
  assert.equal(await fillButton(p).isEnabled(),true,'Manual reply remains usable after a Query outcome becomes unknown');
  await p.getByRole('button',{name:'更多操作',exact:true}).click();
  assert.equal(await p.getByRole('button',{name:'重新查知识',exact:true}).count(),0);
  assert.equal(await p.evaluate(()=>window.__out.filter(item=>item.type==='support.aiQuery').length),1);
 });
 await scenario('ineligible-query-does-not-offer-recheck',async(p,r)=>{
  await p.evaluate(m=>window.__deliver(m),result(r,{status:'error',retrievalStatus:'unavailable',modelProvider:'none',
   evidencePack:{projectId:'approved-demo',coverage:'unknown',items:[]},candidates:[],errorCode:'QUERY_INELIGIBLE'}));
  await p.getByText('当前来信不满足知识查询条件。请人工核实。',{exact:true}).waitFor();
  await p.getByRole('button',{name:'更多操作',exact:true}).click();
  assert.equal(await p.getByRole('button',{name:'重新查知识',exact:true}).count(),0);
  assert.equal(await fillButton(p).isEnabled(),true);
 });
 const longTurn=observation();longTurn.queryAvailable=false;
 longTurn.conversation.messages.unshift(...Array.from({length:8},(_,i)=>({id:'earlier-'+i,who:'customer',text:`本轮来信 ${i+1}：${'请'.repeat(500)}`})));
 await scenario('handoff-marks-excerpt-and-keeps-multiple-recent-messages',async p=>{
  const wholeTurn=p.getByText('查看本轮全部 9 条来信',{exact:true});
  await wholeTurn.click();
  assert.match(await p.locator('.reply-thread li').first().innerText(),/^本轮来信 1：/);
  await p.getByRole('button',{name:'更多操作',exact:true}).click();
  await p.getByRole('button',{name:'展开人工交接（仅复制）',exact:true}).click();
  const handoff=p.getByRole('textbox',{name:'人工交接摘要',exact:true});
  const text=await handoff.inputValue();
  assert.match(text,/（摘要已节选[^\n]+\n本轮来信 2[\s\S]+本轮来信 8：请+\n物流如何查询？/);
  assert.doesNotMatch(text,/本轮来信 1/);
  await p.getByRole('button',{name:'复制交接摘要',exact:true}).click();
  await p.waitForFunction(expected=>window.__out.some(item=>item.type==='support.copyReply'&&item.text===expected),text);
 },{},longTurn);
 const reviewTurn=observation();reviewTurn.queryAvailable=false;
 reviewTurn.conversation.messages.unshift({id:'same-turn-earlier',who:'customer',text:'请先核对旧地址。'});
 await scenario('edited-manual-requires-a-new-choice-after-earlier-message-changes',async p=>{
  const edited='我先核对旧地址，确认后再回复。';
  await p.getByRole('button',{name:/^人工核实：/}).click();
  await p.getByRole('button',{name:'编辑选中回复',exact:true}).click();
  await p.getByRole('textbox',{name:'编辑人工核实',exact:true}).fill(edited);
  await p.getByRole('button',{name:'完成',exact:true}).click();
  assert.equal(await fillButton(p).isEnabled(),true);
  const updated={...reviewTurn,revision:2,binding:{...binding,generation:2},conversation:{...reviewTurn.conversation,
   messages:[{...reviewTurn.conversation.messages[0],text:'请改为核对新地址。'},reviewTurn.conversation.messages[1]]}};
  await p.evaluate(m=>window.__deliver(m),updated);
  await p.getByText('本轮来信已更新。请核对并重新选用人工核实稿。',{exact:true}).waitFor();
  const fallback=p.getByRole('button',{name:'人工核实：'+edited,exact:true});
  assert.equal(await fallback.getAttribute('aria-pressed'),'false');
  assert.equal(await fillButton(p).isEnabled(),false);
  assert.equal(await p.getByRole('button',{name:'编辑选中回复',exact:true}).isEnabled(),false);
  assert.equal(await p.getByRole('button',{name:'更多操作',exact:true}).count(),0);
  await fallback.press('Enter');
  assert.equal(await fallback.getAttribute('aria-pressed'),'true');
  await p.getByRole('button',{name:'编辑选中回复',exact:true}).click();
  await p.getByRole('textbox',{name:'编辑人工核实',exact:true}).fill('我先核对新地址。');
  await p.getByRole('button',{name:'完成',exact:true}).click();
  await fillButton(p).click();
  await p.waitForFunction(()=>window.__out.some(item=>item.type==='support.fillDraft'&&item.text==='我先核对新地址。'));
 },{},reviewTurn);
 await scenario('stop-while-enabling-across-tabs-and-ignore-late-ack',async p=>{
  const settings=p.getByRole('button',{name:'打开设置',exact:true});
  const pause=p.getByRole('button',{name:'暂停观察',exact:true});
  const stop=p.getByRole('button',{name:'停止自动发送',exact:true});
  await settings.click();
  await p.getByRole('checkbox',{name:'本地测试自动回复：启用'}).click();
  await p.getByRole('button',{name:'本地测试自动回复：确认启用'}).click();
  await stop.waitFor();
  await p.getByRole('button',{name:'← 返回'}).click();
  await p.getByRole('tab',{name:'知识库'}).click();
  assert.equal(await stop.isEnabled(),true,'Still stoppable with no enable acknowledgement');
  await stop.press('Enter');
  assert.equal(await pause.evaluate(el=>document.activeElement===el),true,'Stop returns focus to stable observation control');
  await p.getByText('正在停止自动发送…',{exact:true}).waitFor();
  const [enable,takeover]=await p.evaluate(()=>window.__out.filter(x=>x.type==='support.automation'));
  assert.equal(enable.action,'enable');assert.equal(takeover.action,'takeover');
  const host=(mode,controlSeq,statusSeq)=>({type:'support.automationStatus',binding,mode,controlSeq,statusSeq,
    requests:0,queued:0,lastOutcome:null,reason:''});
  await p.evaluate(m=>window.__deliver(m),host('enabled',enable.controlSeq,1));
  await p.getByText('正在停止自动发送…',{exact:true}).waitFor();
  assert.equal(await stop.count(),0);
  await p.evaluate(m=>window.__deliver(m),host('paused',takeover.controlSeq,2));
  await p.getByText('人工处理 · 继续观察',{exact:true}).waitFor();
  assert.equal(await p.getByRole('tab',{name:'知识库'}).getAttribute('aria-selected'),'true');
  await p.evaluate(m=>window.__deliver(m),{...host('paused',takeover.controlSeq,3),reason:'send-failed'});
  await p.getByText('发送失败 · 请人工处理，继续观察',{exact:true}).waitFor();
  await settings.click();
  await p.getByRole('button',{name:'本地测试自动回复：恢复'}).click();
  assert.equal(await p.locator('summary[aria-label="查看本地测试授权范围"]').evaluate(el=>document.activeElement===el),true);
  await stop.focus();
  await p.evaluate(m=>window.__deliver(m),host('locked',takeover.controlSeq+1,4));
  await p.getByText('发送结果未知 · 已锁定，请在原聊天核对。',{exact:true}).waitFor();
  assert.equal(await pause.evaluate(el=>document.activeElement===el),true,'Asynchronous locking preserves an accessible focus destination');
 },{viewport:{width:320,height:420}},{...observation(),queryAvailable:false,queryEligible:false,controlledSendAvailable:true});
 console.log('AI_BROWSER_STUB_PASSED='+passed+'; realQuery=false; realModel=false; nativeDraft=false');
}finally{await browser.close();}
