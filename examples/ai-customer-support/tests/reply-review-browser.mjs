// Repository root: node examples/ai-customer-support/tests/reply-review-browser.mjs
// Ego browser + synthetic bridge only; no model, real chat or system clipboard.
import {spawn} from 'node:child_process';
import {mkdir, mkdtemp, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const repo=resolve(fileURLToPath(new URL('../../../',import.meta.url)));
const evidenceRoot=resolve(repo,'.runtime/tests/ai-customer-support/reply-review');
await mkdir(evidenceRoot,{recursive:true});
const config={repo,spaceId:Number(process.env.SUPPORT_REVIEW_SPACE)||null,
  evidence:process.env.SUPPORT_TEST_EVIDENCE?resolve(process.env.SUPPORT_TEST_EVIDENCE):await mkdtemp(evidenceRoot+'/run-'),
  spaceName:'OpenDesk reply review '+process.pid};
console.log('Reply review evidence:',config.evidence);

function ego(source){
  return new Promise((resolveExit,reject)=>{
    const child=spawn('ego-browser',['nodejs'],{stdio:['pipe','inherit','inherit']});
    child.once('error',reject);
    child.stdin.once('error',error=>{if(error.code!=='EPIPE')reject(error);});
    child.once('close',code=>resolveExit(code??1));
    child.stdin.end(source);
  });
}

const code=await ego('const config='+JSON.stringify(config)+';\n'+run.toString()+'\n'+exercise.toString()+'\nawait run();\n');
process.exitCode=code;
if(code===0){
  const report=JSON.parse(await readFile(config.evidence+'/result.json','utf8'));
  const cleanupCode=!config.spaceId&&report.spaceId&&(report.status==='PASS'||report.failure?.assertion)
    ?await ego(`const task=await taskSpace(${report.spaceId}); await task.finish({keep:[]});\n`):0;
  process.exitCode=cleanupCode||(report.status==='PASS'?0:1);
}

async function run(){
  const {mkdir,readFile,writeFile}=await import('node:fs/promises');
  const {createHash}=await import('node:crypto');
  const {pathToFileURL}=await import('node:url');
  const {default:assert}=await import('node:assert/strict');
  const {platform,release}=await import('node:os');
  const evidence=config.evidence;
  const html=config.repo+'/examples/ai-customer-support/preview/index.html';
  const hash=async()=>createHash('sha256').update(await readFile(html)).digest('hex');
  await mkdir(evidence,{recursive:true});
  const report={status:'FAIL',html,htmlSha256:await hash(),spaceId:null,
    scope:{offline:'Formal file preview with simulated conversation',
      host:'Synthetic bridge and fixture responses. No real UI host, Query, model, OS clipboard, or chat.'},
    environment:{os:platform(),osRelease:release(),deviceScaleFactor:1},
    scenarios:[],screenshots:[],failures:[]};
  const state={stage:'startup',page:null};
  try{
    const task=await taskSpace(config.spaceId??config.spaceName);
    report.spaceId=task.spaceId;
    console.log({taskSpaceId:task.spaceId});
    state.page=task.page('p1');
    await exercise({assert,page:state.page,report,state,url:pathToFileURL(html).href,evidence});
    state.stage='verify-formal-html';
    assert.equal(await hash(),report.htmlSha256,'Formal HTML changed during acceptance');
    state.stage='matrix';
    assert.equal(report.failures.length,0,report.failures.map(item=>item.scenario+': '+item.message).join('\n'));
    report.status='PASS';
  }catch(error){
    report.failure={scenario:state.stage,message:error.message,assertion:error.code==='ERR_ASSERTION'};
    // Avoid additional browser commands after a control or connection error.
    if(state.page&&report.failure.assertion&&state.stage!=='matrix'){
      const filename='failure.png';
      try{
        await state.page.screenshot({path:evidence+'/'+filename});
        report.failure.screenshot=filename;
      }catch(captureError){report.failure.screenshotError=captureError.message;}
    }
  }
  if(state.hostScript&&(report.status==='PASS'||report.failure?.assertion)){
    try{
      await state.page.cdp('Page.removeScriptToEvaluateOnNewDocument',{identifier:state.hostScript});
    }catch(error){
      report.status='FAIL';
      report.failure??={scenario:'remove-fixture',message:error.message};
      report.fixtureCleanupError=error.message;
    }
  }
  await writeFile(evidence+'/result.json',JSON.stringify(report,null,2)+'\n');
  console.log(report.status,report.htmlSha256,report.failure??{scenarios:report.scenarios.length,checks:report.checks.length});
}

async function exercise({assert,page,report,state,url,evidence}){
  const shot=async name=>{
    const filename=name+'.png';
    await page.screenshot({path:evidence+'/'+filename});
    report.screenshots.push(filename);
    return filename;
  };
  const viewport=(width,height)=>page.cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  const matrix=[[380,712],[320,640]].flatMap(([width,height])=>
    ['light','dark'].map(theme=>({width,height,theme})));
  const stableLayout=()=>page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const root='[aria-label="客户原话"]';
  const assertLayout=async({width,height,theme})=>{
    const layout=await page.evaluate(()=>{
      const view=document.querySelector('.reply-panel'),footer=document.querySelector('.reply-actions');
      const context=document.querySelector('.reply-customer blockquote');
      const action=footer.querySelector('.primary');
      const panel=view.getBoundingClientRect(),button=action.getBoundingClientRect();
      const luminance=color=>{
        const [red,green,blue]=color.match(/[\d.]+/g).slice(0,3).map(value=>{
          const channel=Number(value)/255;
          return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;
        });
        return 0.2126*red+0.7152*green+0.0722*blue;
      };
      const heading=view.querySelector('.reply-versions-heading');
      const sections=[...view.children].filter(section=>section.checkVisibility()).map(section=>section.getBoundingClientRect());
      const sectionGaps=sections.slice(1).map((section,index)=>section.top-sections[index].bottom);
      const actions=footer.querySelector('.btn-row').getBoundingClientRect();
      const quote=context.closest('.reply-customer').getBoundingClientRect();
      const cards=[...view.querySelectorAll('.reply-card')].map(card=>{
        const body=card.querySelector('.answer'),footer=card.querySelector('.reply-card-footer');
        const bounds=card.getBoundingClientRect(),meta=footer?.querySelector('.reply-card-meta');
        const check=meta?.querySelector('.reply-card-check');
        const rect=body.getBoundingClientRect(),style=getComputedStyle(body);
        const lineHeight=parseFloat(style.lineHeight);
        const buttons=[...(footer?.querySelectorAll('button')??[])];
        const insideCard=element=>{
          const rect=element.getBoundingClientRect();
          return rect.top>=panel.top&&rect.bottom<=panel.bottom+0.5&&rect.left>=bounds.left&&rect.right<=bounds.right;
        };
        const background=luminance(getComputedStyle(card).backgroundColor);
        const textContrast=Math.min(...[body,meta,check,...buttons].filter(Boolean).map(element=>{
          const color=luminance(getComputedStyle(element).color);
          return (Math.max(color,background)+0.05)/(Math.min(color,background)+0.05);
        }));
        return {bodyFirst:card.firstElementChild===body.parentElement&&body.parentElement.firstElementChild===body,
          metadata:meta?.innerText.trim()??'',
          checked:!!check,
          adopted:body.parentElement.getAttribute('aria-pressed')==='true',
          lines:Math.round(rect.height/lineHeight),
          visibleLines:Math.max(0,Math.floor((Math.min(panel.bottom,rect.bottom)-Math.max(panel.top,rect.top)+0.5)/lineHeight)),
          clipped:body.scrollHeight>body.clientHeight+1,
          hasReader:!!footer?.querySelector('.reply-full-trigger'),
          sharedReader:buttons.some(button=>button.getAttribute('aria-label')==='回复与依据'),
          actions:buttons.map(button=>button.textContent),
          toolsVisible:[meta,check,...buttons].filter(Boolean).every(insideCard),
          textContrast,
          textTopInset:rect.top-bounds.top,
          fullVisible:bounds.top>=panel.top&&bounds.bottom<=panel.bottom+0.5,
          cardTop:bounds.top,cardBottom:bounds.bottom};
      });
      return {width:innerWidth,height:innerHeight,theme:document.querySelector('#od-r12').dataset.theme,
        fits:document.documentElement.scrollWidth<=innerWidth&&view.scrollWidth<=view.clientWidth+1,
        customerVisible:context.getBoundingClientRect().top>=panel.top,
        actionVisible:button.top>=panel.bottom&&button.bottom<=innerHeight&&button.left>=0&&button.right<=innerWidth,
        panelBottom:panel.bottom,cards,sectionGaps,
        aligned:Math.abs(quote.left-actions.left)<1&&quote.right<=actions.right+0.5,
        quoteWidth:quote.width,availableWidth:actions.width,
        quoteWeight:getComputedStyle(context).fontWeight,
        heading:heading?.textContent,hasSelectionHint:view.textContent.includes('点击正文选用'),
        font:getComputedStyle(context).fontFamily};
    });
    assert.deepEqual([layout.width,layout.height,layout.theme],[width,height,theme]);
    assert.ok(layout.fits&&layout.customerVisible&&layout.actionVisible,JSON.stringify(layout));
    assert.equal(layout.cards.length,3);
    assert.equal(layout.heading,'回复建议');
    assert.equal(layout.hasSelectionHint,false);
    assert.equal(layout.quoteWeight,'400','Customer text uses regular weight');
    assert.ok(layout.aligned&&layout.sectionGaps.every(gap=>Math.abs(gap-8)<0.5),
      'Reply sections and draft controls share their outer spacing: '+JSON.stringify(layout));
    assert.ok(layout.cards.slice(1).every((card,index)=>Math.abs(card.cardTop-layout.cards[index].cardBottom-8)<0.5),
      'Reply card gaps stay uniform');
    const first=layout.cards[0];
    const rowHeight=first.cardBottom-first.cardTop;
    assert.ok(layout.cards.every(card=>Math.abs(card.cardBottom-card.cardTop-rowHeight)<0.5
      &&Math.abs(card.textTopInset-first.textTopInset)<0.5),
      'Collapsed reply cards align their first lines at a common height: '+JSON.stringify(layout.cards));
    assert.ok(layout.cards.every(card=>card.bodyFirst&&card.fullVisible&&card.visibleLines>=1&&card.checked===card.adopted),
      'All three reply cards and their selection indicators must be completely in view: '+JSON.stringify(layout.cards));
    assert.ok(layout.cards.every(card=>card.lines<=2&&card.visibleLines===card.lines
      &&(card.hasReader||card.sharedReader)===card.clipped&&!(card.hasReader&&card.sharedReader)&&card.toolsVisible),
      'Each reply must show its complete excerpt and every applicable action: '+JSON.stringify(layout.cards));
    assert.ok(layout.cards.every(card=>card.textContrast>=4.5),'Reply text and controls must have at least 4.5:1 contrast');
    return layout;
  };
  const focusAt=async(selector,scenario,screenshot)=>{
    const focus=await page.evaluate(selector=>{
      const active=document.activeElement;
      const pane=document.querySelector('.reply-panel').getBoundingClientRect();
      const footer=document.querySelector('.reply-actions').getBoundingClientRect();
      const rect=active.getBoundingClientRect(),style=getComputedStyle(active);
      const inset=Math.max(0,parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset));
      const hit=document.elementFromPoint((rect.left+rect.right)/2,(rect.top+rect.bottom)/2);
      return {target:active.matches(selector),name:active.getAttribute('aria-label')??active.textContent.trim(),
        indicator:active.matches(':focus-visible')&&style.outlineStyle!=='none'&&parseFloat(style.outlineWidth)>0,
        control:[rect.left,rect.top,rect.right,rect.bottom],
        outline:[rect.left-inset,rect.top-inset,rect.right+inset,rect.bottom+inset],
        clip:[Math.max(pane.left,0),Math.max(pane.top,0),Math.min(pane.right,innerWidth),Math.min(pane.bottom,footer.top,innerHeight)],
        hit:active.contains(hit),scrollTop:document.querySelector('.reply-panel').scrollTop};
    },selector);
    const {outline,clip}=focus;
    const pass=focus.target&&focus.indicator&&focus.hit
      &&outline[0]>=clip[0]-0.5&&outline[1]>=clip[1]-0.5&&outline[2]<=clip[2]+0.5&&outline[3]<=clip[3]+0.5;
    if(!pass)report.failures.push({scenario,message:'Focused control and its outline must fit above the draft footer',
      selector,focus,screenshot:screenshot??await shot(scenario+'-failure')});
    return {...focus,pass};
  };
  const offlineEvidence='.reply-knowledge-trigger';
  const theme='loc=role:button[name="切换明暗主题"]';
  const replyTab='#odiv-tab-reply';
  const option=number=>'.reply-card:nth-child('+number+') > .option';
  const full='.reply-card:first-child .reply-full-trigger';
  const firstSource='.reply-card:first-child .version-link[aria-label^="查看来源"]';
  const reader='.reply-reader[open]';
  const readerClose=reader+' button[aria-label="关闭全文"]';
  const assertReader=async text=>{
    await page.waitForSelector(reader);
    const info=await page.evaluate(selector=>{
      const dialog=document.querySelector(selector),body=dialog.querySelector('.reply-reader-body');
      const heading=dialog.querySelector('h3'),header=heading.parentElement.getBoundingClientRect();
      const close=dialog.querySelector('button').getBoundingClientRect();
      return {text:body.querySelector('p').textContent,focused:document.activeElement===heading,
        named:dialog.getAttribute('aria-labelledby')===heading.id,bodyTop:body.scrollTop,
        scrollable:body.scrollHeight>body.clientHeight+1,headerTop:header.top,
        closeVisible:close.top>=0&&close.bottom<=innerHeight&&close.left>=0&&close.right<=innerWidth};
    },reader);
    assert.equal(info.text,text);
    assert.ok(info.focused&&info.named&&info.closeVisible&&info.bodyTop===0,JSON.stringify(info));
    return info;
  };
  state.stage='offline-reload';
  await page.goto(url);
  await page.waitForSelector(replyTab);
  await page.click(replyTab);
  assert.equal(await page.evaluate(()=>navigator.userActivation.hasBeenActive),true);
  assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),true,
    'Opening suggested replies must allow the page to unload without a confirmation');
  await page.reload();
  await page.waitForSelector(replyTab);
  assert.equal(await page.evaluate(()=>performance.getEntriesByType('navigation')[0]?.type),'reload');
  for(const setup of matrix){
    const name='offline-'+setup.width+'-'+setup.theme;
    state.stage=name;
    await viewport(setup.width,setup.height);
    await page.goto(url);
    await page.waitForSelector(replyTab);
    if(await page.evaluate(selector=>document.querySelector(selector).getAttribute('aria-selected')!=='true',replyTab))
      await page.click(replyTab,{label:'Open suggested replies'});
    await page.waitForSelector(option(3));
    report.environment.userAgent??=await page.evaluate(()=>navigator.userAgent);
    if(setup.theme==='dark')await page.click(theme);
    await stableLayout();
    const quote=await page.evaluate(selector=>document.querySelector(selector).innerText,root);
    assert.equal(quote,'签收后 7 天内还能申请退款吗？');
    const layout=await assertLayout(setup);
    assert.ok(layout.quoteWidth<layout.availableWidth,'The short customer quote fits its content');
    assert.deepEqual(layout.cards.map(card=>card.metadata),['','','']);
    assert.deepEqual(layout.cards.map(card=>card.checked),[true,false,false]);
    assert.deepEqual(layout.cards[0].actions,[''],'The disclosure arrow has no visible label');
    assert.equal(await page.evaluate(()=>document.querySelector('.chosen-label').textContent),'聊天草稿');
    const screenshot=await shot(name+'-default');
    await page.focus(replyTab);
    await page.keyboard.press('Tab');
    const first=await focusAt(option(1),name+'-first-option');
    await page.keyboard.press('Tab');
    const sourceFocus=await focusAt(offlineEvidence,name+'-source-focus');
    assert.equal(sourceFocus.name,layout.cards[0].clipped?'回复与依据':'查看依据');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.reply-knowledge-original');
    assert.equal(await page.evaluate(selector=>document.querySelector(selector).getAttribute('aria-expanded'),offlineEvidence),'true');
    const basis=await page.evaluate(()=>document.querySelector('.reply-knowledge-original').innerText);
    assert.match(basis,/实物订单.*资格需按订单售后政策核实/);
    const originalReply=await page.evaluate(()=>document.querySelector('.reply-card:first-child .answer').textContent);
    assert.equal(layout.cards[0].clipped?basis:'您好，'+basis,originalReply);
    assert.match(await page.evaluate(()=>document.querySelector('.reply-knowledge-detail').innerText),/demo\/after-sales\.json/);
    await shot(name+'-knowledge');
    await page.keyboard.press('Space');
    await page.waitForSelector('.reply-knowledge-original',{state:'hidden'});
    assert.equal(await page.evaluate(selector=>document.querySelector(selector).getAttribute('aria-expanded'),offlineEvidence),'false');
    await page.keyboard.press('Tab');
    const second=await focusAt(option(2),name+'-second-option');
    if(setup.width===320&&setup.theme==='light'){
      await page.keyboard.press('Tab');
      if(layout.cards[1].hasReader)await page.keyboard.press('Tab');
      await focusAt(option(3),name+'-third-option');
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.reply-card>.option')].map(el=>el.getAttribute('aria-pressed'))),
        ['false','false','true']);
      assert.equal(await page.evaluate(()=>document.querySelector('.chat-send textarea').value),'');
      await page.focus(option(2));
    }
    await page.keyboard.press('Space');
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.reply-card>.option')].map(el=>el.getAttribute('aria-pressed'))),
      ['false','true','false']);
    assert.equal(await page.evaluate(()=>document.querySelector('.reply-card-check').closest('.reply-card')
      ===document.querySelector('.reply-card:nth-child(2)')),true);
    assert.deepEqual(await page.evaluate(()=>performance.getEntriesByType('resource').filter(entry=>/^https?:/.test(entry.name)).map(entry=>entry.name)),[]);
    report.scenarios.push({name,...setup,layout,quote,basis,screenshot,focus:{source:sourceFocus,first,second}});
  }
  state.stage='offline-synthetic-refund';
  const editedRefund='您好，请提供订单号和签收日期。核对订单售后条件后，我会回复您。';
  const editReply='loc=role:button[name="编辑选中回复"]';
  const longEdit=editedRefund+'我还会核对商品是否属于特殊售后范围，并确认具体处理步骤和预计时间。'.repeat(3);
  await page.click(option(1));
  await page.click(editReply);
  await page.fill('.inline-edit textarea',longEdit);
  await page.click('.edit-actions button');
  await page.waitForSelector(full);
  assert.equal(await page.evaluate(selector=>document.querySelector(selector).textContent,offlineEvidence),'查看依据');
  await page.click(offlineEvidence);
  assert.equal(await page.evaluate(()=>document.querySelector('.reply-knowledge-original').textContent),
    report.scenarios[0].basis.replace(/^您好，/,''));
  await page.click(offlineEvidence);
  await page.click(full);
  await assertReader(longEdit);
  await page.keyboard.press('Escape');
  await page.waitForSelector(reader,{state:'hidden'});
  await page.click(option(2));
  await page.click(editReply);
  await page.fill('.inline-edit textarea',editedRefund);
  await page.click('.edit-actions button');
  assert.equal(await page.evaluate(()=>document.querySelector('.chat-send textarea').value),'','Review and editing do not create a draft');
  await page.click('.reply-actions .primary');
  await page.waitForFunction(text=>document.querySelector('.chat-send textarea')?.value===text,editedRefund);
  assert.match(await page.evaluate(()=>document.querySelector('.reply-actions .receipt').textContent),/回读模拟草稿 · 未发送/);
  await page.click('loc=css:[aria-label="预览视图"] button:first-child');
  const offlineDraft=await page.evaluate(()=>({
    value:document.querySelector('.chat-send textarea').value,
    visible:document.querySelector('.chat-send textarea').checkVisibility(),
    sends:document.querySelectorAll('#od-messages .bubble.outgoing').length
  }));
  assert.deepEqual(offlineDraft,{value:editedRefund,visible:true,sends:0});
  report.refundTask={scenario:'offline-320-dark',completion:'PASS',
    actions:['Tab to rule reply and its knowledge source','Enter to read original','Space to close original','Tab through reply controls to verification reply',
      'Space to choose it','Click Edit','Enter revised reply','Click Done','Click Fill draft','Open chat to read back'],
    additionalNavigationToFindBasis:0,draft:offlineDraft,screenshot:await shot('offline-320-dark-refund-draft')};
  state.stage='host-setup';
  const binding={generation:1,pid:321,windowId:456,customerId:'t1',messageId:'review-message'};
  const observation={type:'support.observation',revision:1,binding,observing:true,queryAvailable:true,queryEligible:true,
    conversation:{name:'合成审核客户',messages:[
      {id:'earlier-message',who:'customer',text:'我已经签收了实物商品。'},
      {id:binding.messageId,who:'customer',text:'请核对服务时间和售后规则'}
    ],draft:''}};
  const supported=Array.from({length:25},(_,i)=>'第'+(i+1)+'项需要核对实际订单与商品状态并核验售后申请时限');
  const answer=supported.join('。')+'。保证所有商品永久免费。';
  const firstOriginal=supported.slice(1).join('。')+'。';
  const addendumOriginal=supported[0]+'。客服须核对工单编号。';
  const result={type:'support.aiResult',projectId:'synthetic-review',knowledgeBackend:'query_api',modelProvider:'none',
    retrievalStatus:'supported',status:'ready',requiresHumanReview:true,errorCode:null,
    evidencePack:{projectId:'synthetic-review',coverage:'full',items:[
      {id:'e0',sourceType:'knowledge_base',sourceRef:'policy-first',answerHash:'a'.repeat(64),
        source:{title:'售后参考',text:firstOriginal,document:'first.md',association:'service_declared'}},
      {id:'e1',sourceType:'knowledge_base',sourceRef:'policy-second',answerHash:'b'.repeat(64),
        source:{title:'人工核对',text:'退款资格需要人工核对订单。',document:'second.md',association:'service_declared'}},
      {id:'e2',sourceType:'knowledge_base',sourceRef:'policy-addendum',answerHash:'d'.repeat(64),
        source:{title:'售后补充',text:addendumOriginal,document:'addendum.md',association:'service_declared'}}]},
    candidates:[{id:'first',name:'售后建议',symbol:'✦',text:answer,evidenceIds:['e0','e2']},
      {id:'second',name:'服务建议',symbol:'?',text:'请您提供订单号，我会协助核对退款资格。',evidenceIds:['e1']}]};
  const init=({url,observation,result})=>{
    if(location.href!==url)return;
    const listeners=new Set();window.__reviewOut=[];window.__reviewCopies=[];window.__reviewBrowserCopyCalls=0;
    window.__reviewErrors=[];window.addEventListener('error',event=>window.__reviewErrors.push(event.message));
    window.__reviewDeliver=value=>listeners.forEach(handler=>handler(value));
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{window.__reviewBrowserCopyCalls++;}}});
    window.OpenDeskApp={onMessage(handler){listeners.add(handler);return()=>listeners.delete(handler);},postMessage(raw){
      const message=JSON.parse(raw);window.__reviewOut.push(message);
      if(message.type==='support.ready')queueMicrotask(()=>window.__reviewDeliver({...observation,queryAvailable:false}));
      if(message.type==='support.aiQuery'){
        const next=JSON.parse(JSON.stringify(result));
        if(window.__reviewOut.filter(item=>item.type==='support.aiQuery').length>1){
          next.evidencePack.items.forEach(item=>{item.sourceRef+='-new';item.answerHash='c'.repeat(64);});
        }
        queueMicrotask(()=>window.__reviewDeliver({...next,requestId:message.requestId,binding:message.binding}));
      }
      if(message.type==='support.copyReply'){
        window.__reviewCopies.push(message.text);
        queueMicrotask(()=>window.__reviewDeliver({type:'support.copyResult',requestId:message.requestId,
          binding:message.binding,status:'copied'}));
      }
    }};
  };
  const script=await page.cdp('Page.addScriptToEvaluateOnNewDocument',{source:'('+init.toString()+')('+JSON.stringify({url,observation,result})+');'});
  state.hostScript=script.identifier;
  await viewport(380,712);
  await page.goto(url);
  const sendObservation=value=>page.evaluate(message=>window.__reviewDeliver(message),value);
  const requests=()=>page.evaluate(()=>window.__reviewOut.filter(item=>item.type==='support.aiQuery'));
  const waitPastDebounce=()=>new Promise(resolve=>setTimeout(resolve,700));
  const more='loc=role:button[name="更多操作"]';
  const expandHandoff='loc=role:button[name="展开人工交接（仅复制）"]';
  const copyHandoff='loc=role:button[name="复制交接摘要"]';
  const readHandoff=()=>page.evaluate(()=>{
    const field=document.querySelector('textarea[aria-label="人工交接摘要"]');
    return field?.checkVisibility()?field.value:null;
  });
  const openHandoff=async()=>{
    await page.click(more);
    if(await readHandoff()===null)await page.click(expandHandoff);
  };
  const previewHandoff=async()=>{
    await openHandoff();
    const text=await readHandoff();
    await page.click(more);
    return text;
  };
  await page.waitForFunction(()=>document.querySelector('.query-status')?.textContent.includes('知识服务未连接'));
  await waitPastDebounce();
  assert.equal((await requests()).length,0);
  await sendObservation({...observation,revision:2});
  await page.waitForSelector('.option-wrap:nth-child(2)');
  const initialRequests=await requests();
  assert.deepEqual(initialRequests.map(item=>item.binding),[binding]);
  const {requestId}=initialRequests[0];
  await sendObservation({...observation,revision:3});
  await waitPastDebounce();
  assert.equal((await requests()).length,1);
  assert.equal(await page.evaluate(()=>document.querySelector('.native-draft-actions .primary').disabled),true);
  for(const setup of matrix){
    const name='host-'+setup.width+'-'+setup.theme;
    state.stage=name;
    await viewport(setup.width,setup.height);
    // Native mode hides this preview-only toggle. Exercise the same theme styles for the fixture.
    await page.evaluate(theme=>{
      if(document.querySelector('#od-r12').dataset.theme!==theme)
        document.querySelector('button[aria-label="深浅色切换"]').click();
      document.activeElement.blur();
      document.querySelector('.reply-panel').scrollTop=0;
    },setup.theme);
    await stableLayout();
    const layout=await assertLayout(setup);
    assert.deepEqual(layout.cards.map(card=>card.metadata),['版本 1','版本 2','']);
    assert.equal(layout.cards[0].lines,2);
    assert.ok(layout.cards[0].clipped,'Long reply has hidden lines');
    const screenshot=await shot(name+'-default');
    await page.focus(replyTab);
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(()=>document.activeElement.matches('.reply-thread summary')));
    await page.keyboard.press('Tab');
    const optionFocus=await focusAt(option(1),name+'-option-focus');
    await page.keyboard.press('Tab');
    const sourceFocus=await focusAt(firstSource,name+'-source-focus');
    await page.keyboard.press('Tab');
    const fullFocus=await focusAt(full,name+'-reader-trigger');
    const key=setup.theme==='light'?'Enter':'Space';
    await page.keyboard.press(key);
    const reading=await assertReader(answer);
    assert.ok(reading.scrollable,'Reader can scroll long replies');
    const readerScreenshot=await shot(name+'-reader-start');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(sel=>document.activeElement.matches(sel),readerClose),true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement.matches('.reply-reader-body')),true);
    await page.keyboard.press('End');
    await page.waitForFunction(()=>{
      const body=document.querySelector('.reply-reader[open] .reply-reader-body');
      return body.scrollHeight-body.clientHeight-body.scrollTop<=1;
    });
    const tail=await page.evaluate(()=>{
      const dialog=document.querySelector('.reply-reader[open]'),body=dialog.querySelector('.reply-reader-body');
      const text=body.querySelector('p').firstChild,range=new Range();
      range.setStart(text,text.length-'保证所有商品永久免费。'.length);
      range.setEnd(text,text.length);
      const lines=[...range.getClientRects()],bounds=body.getBoundingClientRect();
      return {visible:lines.length>0&&lines.every(line=>line.top>=bounds.top&&line.bottom<=bounds.bottom),
        headerTop:dialog.querySelector('header').getBoundingClientRect().top};
    });
    assert.deepEqual(tail,{visible:true,headerTop:reading.headerTop});
    const tailScreenshot=await shot(name+'-reader-end');
    await page.keyboard.press('Escape');
    await page.waitForSelector(reader,{state:'hidden'});
    const restored=await focusAt(full,name+'-reader-return');
    assert.deepEqual((await assertLayout(setup)).cards,layout.cards,'Reading does not move the shortlist');
    await page.keyboard.press('Shift+Tab');
    const returnFocus=await focusAt(firstSource,name+'-return-focus');
    if(setup.width===320&&setup.theme==='light'){
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await page.waitForSelector(reader);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Shift+Tab');
      await focusAt(firstSource,name+'-immediate-previous-control');
    }
    assert.deepEqual(await page.evaluate(()=>({
      selected:document.querySelectorAll('.option[aria-pressed="true"]').length,
      fillDisabled:document.querySelector('.native-draft-actions .primary').disabled,
    })),{selected:0,fillDisabled:true});
    report.scenarios.push({name,...setup,layout,key,screenshot,readerScreenshot,tailScreenshot,
      reader:{...reading,textMatches:true,tailVisible:tail.visible},
      focus:{option:optionFocus,source:sourceFocus,full:fullFocus,restored,return:returnFocus}});
  }
  state.stage='host-320-pointer-reader';
  await page.evaluate(()=>{document.querySelector('.reply-panel').scrollTop=0;});
  await page.click(full,{label:'Open complete suggested reply'});
  await assertReader(answer);
  await page.click(readerClose,{label:'Close complete suggested reply'});
  await page.waitForSelector(reader,{state:'hidden'});
  assert.equal(await page.evaluate(sel=>document.activeElement.matches(sel),full),true);
  assert.equal(await page.evaluate(()=>document.querySelector('.reply-panel').scrollTop),0,'The shortlist keeps its scroll position');
  state.stage='host-source-isolation-and-edit';
  await viewport(380,712);
  await page.evaluate(()=>{
    document.querySelector('button[aria-label="深浅色切换"]').click();
    document.querySelector('.reply-panel').scrollTop=0;
  });
  await stableLayout();
  await page.evaluate(()=>{document.querySelector('.reply-panel').scrollTop=0;});
  await shot('desktop-380-review');
  await page.press('.reply-thread summary','Enter');
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.reply-thread[open] li')].map(item=>item.innerText)),
    ['我已经签收了实物商品。','请核对服务时间和售后规则']);
  await page.press('.reply-thread summary','Space');
  const sourceLabel=version=>'查看来源 · 版本 '+version;
  const sourceButton=version=>'loc=role:button[name="'+sourceLabel(version)+'"]';
  const reviewScope=version=>'section[aria-label="版本 '+version+'的来源"]';
  const original=version=>reviewScope(version)+' [aria-label="来源原文"] blockquote';
  const readReview=version=>page.evaluate(selector=>{
    const review=document.querySelector(selector);
    return {text:review.innerText,openDetails:review.querySelectorAll('details[open]').length,
      originals:[...review.querySelectorAll('[aria-label="来源原文"] blockquote')].filter(el=>el.checkVisibility()).map(el=>el.innerText),
      claims:[...review.querySelectorAll('.review-claims li')].filter(el=>el.checkVisibility()).map(el=>el.innerText)};
  },reviewScope(version));
  const selectedVersions=()=>page.evaluate(()=>[...document.querySelectorAll('.option[aria-pressed="true"]')]
    .map(el=>el.querySelector('.answer')?.innerText));
  const openSource=async version=>{
    if(!await page.evaluate(selector=>!!document.querySelector(selector)?.checkVisibility(),original(version)))
      await page.click(sourceButton(version));
    await page.waitForSelector(original(version));
  };
  const firstSourcePicker=reviewScope(1)+' select[aria-label="选择参考资料"]';
  const initialCards=await page.evaluate(()=>[...document.querySelectorAll('.option-wrap')].map(card=>({
    text:card.innerText,label:card.querySelector('.option')?.getAttribute('aria-label'),
    nested:!!card.querySelector('.option button[aria-label^="查看来源"]'),
    originalVisible:[...card.querySelectorAll('blockquote')].some(el=>el.checkVisibility())
  })));
  assert.equal(initialCards.length,3);
  assert.match(initialCards.at(-1).label,/^人工核实：/);
  for(const card of initialCards){
    assert.equal(card.nested,false,'Source and selection are separate controls');
    assert.equal(card.originalVisible,false);
    assert.doesNotMatch(card.text,/选用此稿|核对依据|\d+ 段\s*\/|[a-f0-9]{64}/i);
    assert.equal(card.text.includes(requestId),false);
  }
  await openSource(1);
  const first=await readReview(1);
  assert.equal(first.openDetails,0,'The original is readable before opening provenance details');
  assert.deepEqual(first.originals,[firstOriginal]);
  assert.equal(first.text.includes(requestId),false);
  assert.equal(first.claims.length,26);
  assert.match(first.claims[0],/第1项需要核对实际订单.*资料 2/s);
  assert.match(first.claims.at(-1),/保证所有商品永久免费.*待核实/s);
  assert.doesNotMatch(first.text,/policy-second|退款资格需要人工核对订单/);
  await page.click(reviewScope(1)+' .source-identity summary');
  const provenance=await readReview(1);
  assert.equal(provenance.openDetails,1);
  assert.match(provenance.text,/synthetic-review.*policy-first.*a{64}/s);
  assert.ok(provenance.text.includes(requestId));
  await page.click(reviewScope(1)+' .source-identity summary');
  assert.deepEqual(await selectedVersions(),[],'Opening a source does not adopt a reply');
  assert.equal(await page.evaluate(()=>document.querySelector('.native-draft-actions .primary').disabled),true);
  await shot('candidate-review');
  const sourceCount=await page.evaluate(selector=>{
    const picker=document.querySelector(selector);
    picker.selectedIndex=1;
    picker.dispatchEvent(new Event('change',{bubbles:true}));
    return picker.options.length;
  },firstSourcePicker);
  assert.equal(sourceCount,2,'The picker contains only the two cited sources');
  await page.waitForFunction(({selector,text})=>document.querySelector(selector)?.textContent.trim()===text,
    {selector:original(1),text:addendumOriginal});
  const switched=await readReview(1);
  assert.deepEqual(switched.originals,[addendumOriginal]);
  assert.deepEqual(switched.claims,first.claims);
  assert.doesNotMatch(switched.text,/policy-second|退款资格需要人工核对订单/);
  assert.deepEqual(await selectedVersions(),[],'Changing sources does not adopt a reply');
  await page.press(firstSourcePicker,'Escape');
  await page.waitForFunction(selector=>!document.querySelector(selector)?.checkVisibility(),original(1));
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),sourceLabel(1));
  await page.press('.option-wrap:nth-child(1) > .option','Space');
  assert.equal(await page.evaluate(()=>document.querySelector('.option-wrap:nth-child(1) > .option').getAttribute('aria-pressed')),'true');
  assert.equal(await page.evaluate(()=>document.querySelector('.native-draft-actions .primary').disabled),false);
  await openHandoff();
  let handoff=await readHandoff();assert.match(handoff,/合成审核客户/);assert.match(handoff,/policy-first/);
  assert.match(handoff,/保证所有商品永久免费/);assert.doesNotMatch(handoff,/policy-second/);
  await shot('handoff-preview');
  await page.click(copyHandoff);
  await page.waitForFunction(()=>window.__reviewCopies.length===1);
  assert.equal(await page.evaluate(()=>window.__reviewCopies.at(-1)),handoff);
  if(await readHandoff()!==null)await page.click(more);
  await openSource(2);
  const second=await readReview(2);
  assert.equal(second.openDetails,0);
  assert.deepEqual(second.originals,['退款资格需要人工核对订单。']);
  assert.equal(second.text.includes(requestId),false);
  assert.equal(second.claims.length,1);
  assert.match(second.claims[0],/待核实/);
  assert.doesNotMatch(second.text,/policy-first|policy-addendum|保证所有商品永久免费/);
  assert.match((await selectedVersions())[0],/保证所有商品永久免费/,'Reading version 2 leaves version 1 selected');
  assert.equal((await selectedVersions()).length,1);
  await page.click('.option-wrap:nth-child(2) > .option');
  handoff=await previewHandoff();assert.match(handoff,/policy-second/);assert.doesNotMatch(handoff,/policy-first/);
  await page.click('loc=role:button[name="编辑选中回复"]');
  await page.fill('textarea[aria-label="编辑服务建议"]','退款资格需要人工核对订单。');
  await page.click('loc=role:button[name="完成"]');
  await openSource(2);
  const edited=await readReview(2);
  assert.equal(edited.claims.length,1);
  assert.match(edited.claims[0],/退款资格需要人工核对订单.*资料 1/s);
  assert.doesNotMatch(edited.claims[0],/待核实/);
  await openHandoff();
  handoff=await readHandoff();assert.match(handoff,/退款资格需要人工核对订单/);
  assert.doesNotMatch(handoff,/保证所有商品永久免费/);
  await page.click('loc=role:button[name="复制所选回复"]');
  await page.waitForFunction(()=>window.__reviewCopies.length===2);
  assert.equal(await page.evaluate(()=>window.__reviewCopies.at(-1)),'退款资格需要人工核对订单。');
  assert.equal(await page.evaluate(()=>document.activeElement.matches(
    '.native-draft-actions button[aria-label="更多操作"][aria-expanded="false"]')),true,'Reply copy closes More and restores focus');
  state.stage='host-requery-and-version-provenance';
  // A later query preserves this selected human version and its own evidence.
  await page.click(more);
  await page.click('loc=role:button[name="重新查知识"]');
  await page.waitForFunction(()=>document.querySelectorAll('.option-wrap').length===5);
  assert.equal(await previewHandoff(),handoff);
  await page.click('.option-wrap:nth-child(4) > .option');
  handoff=await previewHandoff();assert.match(handoff,/policy-second-new/);assert.match(handoff,/c{64}/);
  assert.doesNotMatch(handoff,/b{64}/);
  await page.click('loc=role:button[name="编辑选中回复"]');
  await page.fill('textarea[aria-label="编辑服务建议"]','未完成编辑时直接复制的当前稿。');
  await openHandoff();
  // Set the AX value after opening the disclosures so editor blur cannot commit it first.
  await page.evaluate(()=>{document.querySelector('textarea[aria-label="编辑服务建议"]').value='当前编辑器的最终稿。';});
  await page.click(copyHandoff);
  await page.waitForFunction(()=>window.__reviewCopies.length===3);
  const copied=await page.evaluate(()=>window.__reviewCopies.at(-1));
  assert.match(copied,/当前编辑器的最终稿/);assert.doesNotMatch(copied,/未完成编辑时直接复制/);
  assert.match(copied,/policy-second-new/);
  if(await readHandoff()===null)await openHandoff();
  assert.notEqual(await readHandoff(),null,'The old turn has an open handoff');
  state.stage='host-customer-switch-and-query-lifecycle';
  const next={...observation,revision:4,binding:{...binding,generation:2,customerId:'t2',messageId:'next-message'},
    conversation:{name:'另一位合成客户',messages:[{id:'next-message',who:'customer',text:'另一个当前问题'}],draft:''}};
  // Keep the service disconnected while interacting with the next turn's fallback.
  await sendObservation({...next,queryAvailable:false});
  await page.waitForFunction(()=>document.querySelector('.reply-customer')?.textContent.includes('另一个当前问题'));
  assert.equal(await page.evaluate(()=>document.querySelector('.native-draft-actions button[aria-label="更多操作"]')?.getAttribute('aria-expanded')),'false');
  assert.equal(await readHandoff(),null,'Switching turns closes the open handoff');
  await page.click('.option-wrap:first-child > .option');
  await page.click(more);
  assert.equal(await readHandoff(),null,'The next turn starts with the nested handoff collapsed');
  await page.click(expandHandoff);
  handoff=await readHandoff();assert.match(handoff,/另一个当前问题/);assert.doesNotMatch(handoff,/policy-first|policy-second|policy-addendum|合成审核客户/);
  assert.match(handoff,/另一位合成客户/);
  await sendObservation({...next,revision:5});
  await page.waitForFunction(()=>{
    const status=document.querySelector('.query-status');
    return status&&!status.textContent.includes('知识服务未连接');
  });
  await page.evaluate(()=>document.querySelector('textarea[aria-label="人工交接摘要"]').focus());
  await sendObservation({...next,revision:6,observing:false});
  await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="人工交接摘要"]')?.checkVisibility());
  await page.waitForFunction(()=>document.activeElement===document.querySelector('.reply-customer p[role="status"]')&&
    document.activeElement.textContent.includes('观察已停止'));
  await waitPastDebounce();
  assert.equal((await requests()).length,2,'Pausing a new turn before dispatch prevents work');
  const resumed={...next,revision:7,binding:{...next.binding,generation:3}};
  await sendObservation(resumed);
  await page.waitForFunction(()=>window.__reviewOut.filter(item=>item.type==='support.aiQuery').length===3);
  assert.deepEqual((await requests()).at(-1).binding,resumed.binding);
  await sendObservation({...resumed,revision:8,observing:false});
  await sendObservation({...resumed,revision:9,binding:{...resumed.binding,generation:4}});
  await waitPastDebounce();
  assert.equal((await requests()).length,3,'Resuming an attempted turn does not repeat it');
  await sendObservation({...resumed,revision:10,binding:{...resumed.binding,generation:5},
    conversation:{...resumed.conversation,messages:[...resumed.conversation.messages,{id:'agent-reply',who:'agent',text:'已处理。'}]}});
  await page.waitForFunction(()=>document.querySelector('.query-status')?.textContent.includes('已回复当前轮次'));
  await waitPastDebounce();
  assert.equal((await requests()).length,3);
  const outgoing=await page.evaluate(()=>window.__reviewOut);
  assert.equal(outgoing.some(item=>item.type==='support.fillDraft'),false);
  const copies=outgoing.filter(item=>item.type==='support.copyReply');
  assert.deepEqual(copies.map(item=>item.binding),[binding,binding,binding]);
  const copyIds=copies.map(item=>item.requestId);
  assert.ok(copyIds.every(id=>typeof id==='string'&&id.trim()));
  assert.equal(new Set(copyIds).size,copies.length);
  assert.equal(await page.evaluate(()=>window.__reviewBrowserCopyCalls),0,'Native copy never calls navigator.clipboard');
  state.stage='host-manual-draft-and-timeout';
  const manualBinding={...resumed.binding,generation:6,messageId:'manual-review-first'};
  const firstManual={id:manualBinding.messageId,who:'customer',text:'请先核对订单。'};
  const nextManual={id:'manual-review-more',who:'customer',text:'补充一条：订单已经签收。'};
  const manualObservation={...resumed,revision:11,binding:manualBinding,queryAvailable:false,
    conversation:{...resumed.conversation,messages:[firstManual]}};
  await sendObservation(manualObservation);
  await page.waitForFunction(()=>document.querySelector('.reply-customer')?.textContent.includes('请先核对订单。'));
  const manualOption='.option-wrap:last-child > .option';
  const edit='loc=role:button[name="编辑选中回复"]';
  const draftText='我会根据您补充的订单情况人工核对。';
  await page.click(manualOption);
  await page.click(edit);
  await page.fill('textarea[aria-label="编辑人工核实"]',draftText);
  await page.click('loc=role:button[name="完成"]');
  const appended={...manualObservation,revision:12,binding:{...manualBinding,generation:7,messageId:nextManual.id},
    conversation:{...manualObservation.conversation,messages:[firstManual,nextManual]}};
  await sendObservation(appended);
  await page.waitForFunction(()=>document.querySelector('.reply-actions .receipt')?.textContent.includes('重新选用人工核实稿'));
  assert.match(await page.evaluate(selector=>document.querySelector(selector).innerText,manualOption),/我会根据您补充的订单情况人工核对。/);
  const primary='.native-draft-actions .primary';
  assert.equal(await page.evaluate(selector=>document.querySelector(selector).disabled,primary),true);
  await shot('manual-draft-reconfirmation');
  await page.press(manualOption,'Space');
  assert.equal(await page.evaluate(selector=>document.querySelector(selector).disabled,primary),false);
  await sendObservation({...appended,revision:13,conversation:{...appended.conversation,draft:'客服已写的未发送草稿。'}});
  await page.waitForFunction(()=>document.querySelector('.reply-actions .receipt')?.textContent.includes('聊天框已有草稿 · 保留原文'));
  assert.equal(await page.evaluate(selector=>document.querySelector(selector).disabled,primary),true);
  assert.equal(await page.evaluate(()=>window.__reviewOut.some(item=>item.type==='support.fillDraft')),false);
  await shot('host-existing-draft-guard');
  await sendObservation({...appended,revision:14});
  await page.waitForFunction(selector=>!document.querySelector(selector)?.disabled,primary);
  // Shorten just the draft receipt timer while keeping the Bridge terminal missing.
  await page.evaluate(()=>{
    const real=window.setTimeout.bind(window);
    window.setTimeout=(fn,ms,...args)=>real(fn,ms>29000&&ms<=30000?50:ms,...args);
  });
  await page.click(primary);
  await page.waitForFunction(()=>document.querySelector('.reply-actions .receipt')?.textContent.includes('已锁定填稿'));
  const fills=await page.evaluate(()=>window.__reviewOut.filter(item=>item.type==='support.fillDraft'));
  assert.equal(fills.length,1);
  assert.equal(fills[0].text,draftText);
  assert.deepEqual(fills[0].binding,appended.binding);
  await sendObservation({type:'support.receipt',binding:appended.binding,requestId:fills[0].requestId,
    status:'verified',draft:draftText,reason:'迟到回执'});
  await sendObservation({...appended,revision:15});
  assert.equal(await page.evaluate(selector=>document.querySelector(selector).disabled,primary),true);
  assert.match(await page.evaluate(()=>document.querySelector('.reply-actions .receipt').innerText),/已锁定填稿/);
  assert.equal(await page.evaluate(()=>window.__reviewOut.filter(item=>item.type==='support.fillDraft').length),1);
  assert.deepEqual(await page.evaluate(()=>window.__reviewErrors),[]);
  assert.deepEqual(await page.evaluate(()=>performance.getEntriesByType('resource').filter(item=>/^https?:/.test(item.name)).map(item=>item.name)),[]);
  report.checks=['offline preview reloads without a leave prompt after interaction','file preview at 380 and 320 in light and dark','whole pending turn read in message order',
    'opt-in source provenance before selection','independent manual fallback after query','candidate-scoped references and source switching','source buttons never select a version','source Escape restores trigger focus','all 26 clauses visible','unsupported tail visible',
    'handoff preview and explicit copy','selected reply copy and focus return','copy uses only the bound Host bridge',
    'selected version evidence','edit re-review','requery preserves selected provenance',
    'new query version carries new evidence','copy commits unfinished editor value',
    'customer switch closes More and isolates handoff','observation stop hides handoff and moves its focus to the stop status','explicit keyboard selection unlocks draft','review and copy never fill implicitly',
    'no query without service','automatic first query without click','repeated snapshots do not query again',
    'pause cancels scheduled query','resume queries a previously unattempted turn','resume does not repeat an attempted turn','own reply closes turn',
    'additional unanswered message preserves manual draft and requires keyboard reconfirmation',
    'missing fill receipt locks further writes and ignores a late success',
    'all three excerpts and applicable actions visible together without scrolling in eight scenarios',
    'selected reply uses one visible checkmark and exposes its pressed state',
    'shared reply and source use one entry; the edited variant keeps the original and complete draft available',
    'one visible selection hint beside the heading in every scenario',
    'visible focus around the source, choice and long reply controls in both themes and widths',
    'third offline reply is distinguishable and selectable by keyboard without filling a draft',
    'two-line Host excerpt and complete scrollable reader, with a fixed close action and keyboard focus return',
    'pointer reader preserves the shortlist and does not implicitly select or fill',
    'an observed unsent draft blocks Host fill and emits no write',
    'offline synthetic refund task inserts edited text and reads the same unsent draft back from the chat form'];
}
