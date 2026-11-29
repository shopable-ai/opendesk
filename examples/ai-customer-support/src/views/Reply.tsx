import React from 'react';
import { ClipboardCopy, Pencil, Check, RotateCw, ChevronDown, Files } from 'lucide-react';
import { businessProducts, useActiveContext, activeOptions, activeReply, activeReplyKey, activeReplyText, canFillNativeDraft, canRecheckKnowledge, latestKey, nativeFallbackNeedsChoice, nativeQueryUnconfirmed, nativeReplyActionKey, nativeReplyNeedsChoice, pendingCustomerTurn, useWorkbench } from '../state';
import { productFromCustomerText } from '../domain/catalog';
import { buildReplyHandoff, reviewCandidate, type AiResult, type EvidenceItem } from '../domain/ai';
import { inspectKnowledge, type KnowledgeHit } from '../domain/knowledge';
import { PanelScroll, useCopy, useFillDraft } from '../components/Common';

const readableEvidence=(items:EvidenceItem[])=>items.filter(item=>!!item.source?.text.trim());
function useSourceReadFocus(open:boolean){
  const panel=React.useRef<HTMLElement>(null),focusOnOpen=React.useRef(false);
  React.useLayoutEffect(()=>{
    if(!open||!focusOnOpen.current)return;
    focusOnOpen.current=false;
    (panel.current?.querySelector<HTMLElement>('select, .source-evidence'))?.focus();
  },[open]);
  return {panel,focusOnOpen};
}

function EvidenceSources({items,result,children}:{items:EvidenceItem[];result:AiResult;children?:React.ReactNode}){
  const [sourceId,setSourceId]=React.useState('');
  const item=items.find(source=>source.id===sourceId)??items[0];
  if(!item)return <><p>暂无可读的参考资料，请人工核实。</p>{children}</>;
  return <>
    <div className="review-source-picker">
      <h3>参考资料</h3>
      {items.length>1&&<select aria-label="选择参考资料" value={item.id} onChange={event=>setSourceId(event.target.value)}>
        {items.map((source,index)=><option key={source.id} value={source.id}>
          资料 {index+1} · {source.source?.title||source.sourceRef}
        </option>)}
      </select>}
    </div>
    <section className="source-evidence" aria-label="来源原文" tabIndex={0}>
      <strong>{item.source?.title||item.sourceRef}</strong>
      <blockquote>{item.source?.text}</blockquote>
    </section>
    <details className="source-identity" key={item.id}>
      <summary>核对资料出处</summary>
      <p>项目与条目由知识服务提供。请核对资料版本、生效期和适用条件。</p>
      <dl>
        <dt>文档</dt><dd>{item.source?.document||'未提供'}</dd>
        <dt>项目</dt><dd>{result.projectId}</dd>
        <dt>条目</dt><dd>{item.sourceRef}</dd>
        <dt>原文指纹</dt><dd>{item.answerHash}</dd>
        <dt>查询编号</dt><dd>{result.requestId}</dd>
      </dl>
    </details>
    {children}
  </>;
}

function EvidenceReview({text,result,review}:{text:string;result:AiResult;review:ReturnType<typeof reviewCandidate>}){
  const {claims,warnings}=review;
  const items=readableEvidence(review.items);
  // The comparison uses trimmed clauses. Show their original punctuation in the review.
  let cursor=0;
  const starts=claims.map(claim=>{
    const start=text.indexOf(claim.text,cursor);
    cursor=start+claim.text.length;
    return start;
  });
  const sourceNumber=new Map(items.map((item,index)=>[item.id,index+1]));
  return <EvidenceSources items={items} result={result}>
      <h3>回复逐段核对</h3>
      {claims.length?<ol className="review-claims">{claims.map((claim,index)=><li key={index}>
        <span>{text.slice(index===0?0:starts[index],starts[index+1]??text.length).trim()}</span>
        <small>{claim.evidenceIds.length?'文字匹配 · 资料 '+claim.evidenceIds.map(id=>sourceNumber.get(id)).join('、'):'待核实 · 未匹配原文'}</small>
      </li>)}</ol>:<p className="reply-full-text">{text||'暂无可核对的回复。'}</p>}
      <ul className="review-warnings" aria-label="审核提醒">
        <li>仅比对文字；发送前请核对版本、生效期和适用条件。</li>
        {warnings.some(warning=>/^候选引用证据缺失|^引用证据原文不可用/.test(warning))&&<li>部分引用缺少可读原文。</li>}
      </ul>
    </EvidenceSources>;
}

function ReplyCard({version,showVersion,status,name,value,adopted,retired,sourceOpen,onSource,result,candidateId,offlineSource,onChoose,editor}:{
  version:string;showVersion:boolean;status:string;name:string;value:string;adopted:boolean;retired:boolean;
  sourceOpen:boolean;onSource:(open:boolean)=>void;
  result:AiResult|null;candidateId:string;offlineSource:{hit:KnowledgeHit;matchesReply:boolean}|null;
  onChoose:()=>void;editor:React.ReactNode;
}){
  const id=React.useId(),trigger=React.useRef<HTMLButtonElement>(null),answer=React.useRef<HTMLSpanElement>(null);
  const fullTrigger=React.useRef<HTMLButtonElement>(null);
  const reader=React.useRef<HTMLDialogElement>(null),readerTitle=React.useRef<HTMLHeadingElement>(null);
  const readerBody=React.useRef<HTMLDivElement>(null);
  const {panel,focusOnOpen}=useSourceReadFocus(sourceOpen);
  const [clipped,setClipped]=React.useState(false);
  const [reading,setReading]=React.useState(false);
  React.useLayoutEffect(()=>{
    const node=answer.current;
    if(!node)return;
    const measure=()=>setClipped(node.clientHeight>0&&node.scrollHeight>node.clientHeight+1);
    measure();
    const observer=new ResizeObserver(measure);observer.observe(node);
    return ()=>observer.disconnect();
  },[value]);
  const review=result?reviewCandidate(value,result,candidateId):null;
  const hasSources=!!offlineSource||!!review&&readableEvidence(review.items).length>0;
  const directQuote=offlineSource?.matchesReply===true;
  const sharedText=clipped&&directQuote;
  const showFull=((clipped&&!sharedText)||reading)&&!editor;
  const showMeta=showVersion||!!status||adopted;
  function readFull(){
    if(!reader.current)return;
    reader.current.showModal();
    setReading(true);
    if(readerBody.current)readerBody.current.scrollTop=0;
    readerTitle.current?.focus({preventScroll:true});
  }
  function closeFull(){
    reader.current?.close();
    setReading(false);
    const returnTo=clipped?fullTrigger.current:retired?trigger.current:answer.current?.parentElement;
    returnTo?.focus({preventScroll:true});
  }
  return <article className={'option-wrap reply-card'+(adopted?' adopted':'')} onKeyDown={event=>{
    if(event.key==='Escape'&&sourceOpen&&hasSources&&!reader.current?.open){
      event.stopPropagation();onSource(false);trigger.current?.focus();
    }
  }}>
    <button type="button" className={'option'+(adopted?' sel':'')} aria-pressed={adopted} disabled={retired}
      aria-label={name+'：'+value} aria-describedby={status?id+'-state':undefined} onClick={onChoose}>
      <span ref={answer} className="answer">{value}</span>
    </button>
    {(showMeta||hasSources||showFull||review)&&<div className="reply-card-footer">
      {showMeta&&<span className="reply-card-meta">
        {showVersion&&<span>{version}</span>}
        {status&&<span id={id+'-state'}>{status}</span>}
        {adopted&&<Check className="reply-card-check" size={14} aria-hidden="true"/>}
      </span>}
      {hasSources?<button type="button"
        className={'version-link'+(offlineSource?' reply-knowledge-trigger':'')+(directQuote?' reply-source-icon':'')}
        ref={trigger} aria-expanded={sourceOpen}
        aria-controls={id+'-source'} aria-label={offlineSource?(sharedText?'回复与依据':'查看依据'):'查看来源 · '+version}
        onClick={event=>{focusOnOpen.current=!offlineSource&&!sourceOpen&&event.detail===0;onSource(!sourceOpen);}}>
        {!directQuote&&(offlineSource?'查看依据':'查看来源')}<ChevronDown size={directQuote?16:12} aria-hidden="true"/>
      </button>:
        review&&<span className="version-unverified">待核实 · 缺少来源原文</span>}
      {showFull&&<button type="button" ref={fullTrigger} className="version-link reply-full-trigger"
        aria-controls={id+'-reader'} aria-haspopup="dialog" aria-label={'查看完整回复 · '+(version||name)}
        onClick={readFull}>完整回复</button>}
    </div>}
    {editor}
    {hasSources&&<section ref={panel} hidden={!sourceOpen} id={id+'-source'} className="evidence-review version-evidence"
      aria-label={offlineSource?(sharedText?'完整回复与依据':'知识依据'):version+'的来源'}>
      {sourceOpen&&(offlineSource?<OfflineKnowledgeExcerpt hit={offlineSource.hit} reply={sharedText?value:undefined}/>:
        review&&result&&<EvidenceReview text={value} result={result} review={review}/>)}
    </section>}
    {showFull&&<dialog ref={reader} id={id+'-reader'} className="reply-reader" aria-labelledby={id+'-reader-title'}
      onCancel={event=>{event.preventDefault();closeFull();}}>
      <header>
        <h3 ref={readerTitle} id={id+'-reader-title'} tabIndex={-1}>{version||name} · 回复全文</h3>
        <button type="button" className="version-link" aria-label="关闭全文" onClick={closeFull}>关闭</button>
      </header>
      <div ref={readerBody} className="reply-reader-body" tabIndex={0} role="region" aria-label="完整回复"><p>{value}</p></div>
    </dialog>}
  </article>;
}

function PartialSources({result,items}:{result:AiResult;items:EvidenceItem[]}){
  const [open,setOpen]=React.useState(false),trigger=React.useRef<HTMLButtonElement>(null),id=React.useId();
  const {panel,focusOnOpen}=useSourceReadFocus(open);
  return <div className="evidence-review partial-evidence" onKeyDown={event=>{
    if(event.key==='Escape'&&open){event.stopPropagation();trigger.current?.focus();setOpen(false);}
  }}>
    <button type="button" ref={trigger} className="version-link" aria-expanded={open} aria-controls={id}
      onClick={event=>{focusOnOpen.current=!open&&event.detail===0;setOpen(!open);}}>查看来源 · 部分匹配<ChevronDown size={13} aria-hidden="true"/></button>
    <section ref={panel} id={id} aria-label="部分匹配的来源" hidden={!open}>
      {open&&<><p>这些资料只覆盖部分问题。</p><EvidenceSources items={items} result={result}/></>}
    </section>
  </div>;
}

type ReplyToolsProps={
  copyReply?:()=>void;
  recheck?:()=>void;
  handoff?:{preview:()=>string; copy:()=>void; disabled:boolean};
};

function NativeReplyTools({copyReply,recheck,handoff}:ReplyToolsProps){
  const [open,setOpen]=React.useState(false);
  const root=React.useRef<HTMLDivElement>(null),trigger=React.useRef<HTMLButtonElement>(null);
  const panelId=React.useId();
  React.useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!root.current?.contains(event.target))setOpen(false);
    };
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[open]);
  function dismiss(){trigger.current?.focus();setOpen(false);}
  return <div className="reply-tools" ref={root} onBlur={event=>{
    if(event.relatedTarget instanceof Node&&!event.currentTarget.contains(event.relatedTarget))setOpen(false);
  }} onKeyDown={event=>{
    if(open&&event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss();}
  }}>
    <button type="button" className="reply-secondary" aria-label="更多操作" aria-expanded={open}
      aria-controls={panelId} ref={trigger} onClick={event=>{event.currentTarget.focus();setOpen(!open);}}>
      更多<ChevronDown size={13} aria-hidden="true"/>
    </button>
    <div className="reply-tools-panel" id={panelId} hidden={!open} role="group" aria-label="回复辅助操作">
      {open&&<>
        {copyReply&&<button type="button" className="reply-tool-row" onClick={()=>{copyReply();dismiss();}}>
          <ClipboardCopy size={15} aria-hidden="true"/>复制所选回复
        </button>}
        {recheck&&<button type="button" className="reply-tool-row" onClick={()=>{dismiss();recheck();}}>
          <RotateCw size={15} aria-hidden="true"/>重新查知识
        </button>}
        {handoff&&<details className="handoff-review">
          <summary className="reply-tool-row" role="button" aria-label="展开人工交接（仅复制）">
            <Files size={15} aria-hidden="true"/>人工交接 <small>仅复制</small><ChevronDown size={13} aria-hidden="true"/>
          </summary>
          <div className="handoff-preview">
            <p>汇总当前客户问题、选中稿和待核实依据，供人工交接。</p>
            <textarea aria-label="人工交接摘要" readOnly rows={5} value={handoff.preview()}/>
            <button type="button" className="reply-secondary" disabled={handoff.disabled}
              onClick={handoff.copy}>复制交接摘要</button>
          </div>
        </details>}
      </>}
    </div>
  </div>;
}

function OfflineKnowledgeExcerpt({hit,reply}:{hit:KnowledgeHit;reply?:string}){
  return <div className="reply-knowledge-detail">
    <strong>{hit.k.q}</strong>
    {reply===undefined?<blockquote className="reply-knowledge-original">{hit.k.a}</blockquote>:
      <p className="reply-knowledge-original">{reply}</p>}
    <small>来源 · {hit.k.source}</small>
  </div>;
}

export function ReplyView(){
  const {state,dispatch,thread,message,active}=useActiveContext();
  const {queryNative,copyNativeReply}=useWorkbench();
  const ai=state.native?state.ai:null,aiResult=ai?.result;
  const assessment=inspectKnowledge(message?.text,state.knowledge,active&&!state.native);
  const product=active&&!state.native?productFromCustomerText(message?.text,businessProducts(state)):null;
  const options=activeOptions(state),selected=activeReply(state),txt=activeReplyText(state);
  const key=activeReplyKey(state),copy=useCopy(),fill=useFillDraft(),taken=state.takeovers.includes(state.threadId);
  const knowledgeVersions=new Map(state.nativeReplyVersions.map((version,index)=>[version.id,{...version,number:index+1}]));
  const isRetired=(id:string)=>knowledgeVersions.get(id)?.retired===true;
  const visibleOptions=[...options.filter(option=>!isRetired(option.id)),...options.filter(option=>isRetired(option.id))];
  const selectedVersion=knowledgeVersions.get(selected.id);
  const selectedResult=selectedVersion?.result??null;
  const native=state.native;
  const pendingTurn=pendingCustomerTurn(state);
  const pendingMessages=native&&active&&pendingTurn?
    thread.messages.slice(thread.messages.map(item=>item.who).lastIndexOf('agent')+1):[];
  const turnKey=latestKey(state);
  const [openSource,setOpenSource]=React.useState('');
  React.useEffect(()=>setOpenSource(''),[turnKey,state.tab,active]);
  const needsChoice=nativeReplyNeedsChoice(state);
  const fallbackNeedsChoice=nativeFallbackNeedsChoice(state);
  const needsHumanReview=native&&selected.id==='human'&&state.nativeHumanReplyReview?.needsChoice===true;
  const strategyTitle=(name:string,number:number|undefined)=>
    number&&knowledgeVersions.size>1?name+' · 版本 '+number:name;
  const stopReason=state.paused?'观察已暂停。恢复后可继续。'
    :!state.binding?'等待绑定测试聊天窗口。'
    :state.receipt==='观察授权已撤销'?'聊天窗口授权已撤销。'
    :'观察已停止。请确认测试聊天仍在前台。';
  const canRecheck=canRecheckKnowledge(state);
  const showRecovery=canRecheck&&['QUERY_NOT_DISPATCHED','QUERY_HOST_UNAVAILABLE'].includes(aiResult?.errorCode??'');
  const canUseDraft=active&&!!pendingTurn&&!needsChoice&&!needsHumanReview;
  const canCopyDraft=canUseDraft&&!fallbackNeedsChoice;
  const partialSources=ai?.status==='blocked'&&aiResult?.retrievalStatus==='partial'?readableEvidence(aiResult.evidencePack.items):[];
  const retainedReview=state.nativeReplyVersions.at(-1)?.result;
  const reviewStatus=(result:AiResult|null|undefined)=>result?.retrievalStatus==='supported'
    ?'待审核 · 请核对原文与适用条件。':'需人工核实 · 当前依据不完整。';
  const queryStatus=!pendingTurn?(message?'已回复当前轮次。':state.nativeQueryAvailable?'等待新客户消息 · 收到后自动查知识。':'等待客户消息。'):
    !state.nativeQueryAvailable?'知识服务未连接。可人工核实。':
    ai?.status==='loading'?(ai.slow?'查询时间较长。可先人工处理。':ai.automatic?'正在自动查询知识…':'正在重新查知识…'):
    ai?.status==='timed-out'||aiResult?.errorCode==='QUERY_RECHECK_UNAVAILABLE'||nativeQueryUnconfirmed(state)?'未能确认知识查询结果。请先人工处理。':
    ai?.status==='ready'?reviewStatus(aiResult):
    ai?.status==='blocked'?(aiResult?.retrievalStatus==='conflict'?'需人工核实 · 来源存在冲突。':
      aiResult?.retrievalStatus==='partial'?'需人工核实 · 资料仅覆盖部分问题。':'需人工核实 · 目前没有可用建议。'):
    ai?.status==='error'?(aiResult?.errorCode==='QUERY_BUSY'?'知识查询暂时繁忙。可人工处理。':
      aiResult?.errorCode==='CONTEXT_LIMIT'?'待答消息超出查询范围。请人工核实。':
      aiResult?.errorCode==='QUERY_INELIGIBLE'?'当前来信不满足知识查询条件。请人工核实。':
      aiResult?.errorCode==='QUERY_RECOVERY_EXHAUSTED'?'重查未发出。请先人工处理。':
      aiResult?.errorCode==='QUERY_NOT_DISPATCHED'?(canRecheck?'本轮查询未发出。可重新查知识或先人工处理。':'本轮查询未发出。请先人工处理。'):
      aiResult?.errorCode==='QUERY_HOST_UNAVAILABLE'?(canRecheck?'未能完成聊天核对。可重新查知识或先人工处理。':'未能完成聊天核对。请先人工处理。'):
      aiResult?.errorCode==='QUERY_ALREADY_ATTEMPTED'?'本轮已发起查询。可人工处理。':'知识服务不可用。可人工处理。'):
    canRecheck?(retainedReview?reviewStatus(retainedReview):'已停止本轮查询。可人工核实。'):
    !state.nativeQueryEligible?'已有待答消息。可人工处理。':
    state.editing?'编辑完成后自动查知识。':'正在整理待答消息…';
  const receipt=state.nativeDraftWriteLocked?'草稿结果待确认 · 已锁定填稿，请在原聊天核对。':
    !active?stopReason:state.pendingFill?'正在填入并核对聊天草稿…':
    state.receipt.startsWith('原生草稿 verified')?'已填入聊天草稿 · 未发送':
    thread.draft?'聊天框已有草稿 · 保留原文':
    state.receipt.startsWith('原生草稿 refused')?'未填入。请核对当前会话、焦点和聊天框。':
    needsHumanReview?'本轮来信已更新。请核对并重新选用人工核实稿。':
    fallbackNeedsChoice?'可先选用人工核实稿，或等待知识建议。':
    selectedVersion?.retired?'旧稿仅供核对。可选用人工核实稿或新的知识建议。':
    needsChoice?'请先选用一版回复。':
    pendingTurn?'草稿由你在聊天窗口发送。':'等待待答消息。';
  const candidateId=selectedVersion?.candidateId??selected.id;
  const handoff=(text:string)=>buildReplyHandoff({customerName:thread.name,
    question:pendingMessages.map(item=>item.text),text,result:selectedResult,candidateId});
  const editor=React.useRef<{key:string;node:HTMLTextAreaElement}|null>(null);
  const editButton=React.useRef<HTMLButtonElement>(null);
  const queryFeedback=React.useRef<HTMLDivElement>(null);
  const replyScroll=React.useRef<HTMLDivElement>(null),observationStatus=React.useRef<HTMLParagraphElement>(null);
  const replyHadFocus=React.useRef(false);
  React.useLayoutEffect(()=>{
    if(!native)return;
    const remember=(event:FocusEvent)=>{
      if(!(event.target instanceof Node)||event.target===document.body)return;
      replyHadFocus.current=replyScroll.current?.parentElement?.contains(event.target)??false;
    };
    document.addEventListener('focusin',remember);
    return ()=>document.removeEventListener('focusin',remember);
  },[native]);
  React.useLayoutEffect(()=>{
    const focused=document.activeElement;
    const disabledReplyControl=focused?.matches(':disabled')&&replyScroll.current?.parentElement?.contains(focused);
    if(native&&state.tab==='reply'&&!active&&replyHadFocus.current&&
      (focused===document.body||!focused||disabledReplyControl))observationStatus.current?.focus();
  },[native,state.tab,active]);
  function commitEdit(){
    const current=editor.current;
    if(!active||state.editing!==key||current?.key!==key)return txt;
    const text=current.node.value.slice(0,2000);
    dispatch({type:'REPLY_TEXT',key,text,replyKey:nativeReplyActionKey(state)});
    return text;
  }
  function finishEdit(){commitEdit();dispatch({type:'REPLY_EDIT',key:null});editButton.current?.focus();}
  function recheck(){commitEdit();queryNative();if(!canUseDraft||showRecovery)queryFeedback.current?.focus();}
  function copyNative(kind:'reply'|'handoff'){
    if(!state.binding)return;
    const text=commitEdit();
    copyNativeReply(state.binding,kind==='handoff'?handoff(text):text,kind==='handoff'?'交接摘要':'回复');
  }
  const sent=!!message&&thread.sent.includes(message.id);
  const hasOfflineMessage=active&&!!message;
  const offlineReceipt=state.offlineReceipt?.key===latestKey(state)&&state.offlineReceipt.draft===thread.draft
    ?state.receipt:sent?'已回复当前消息':thread.draft?'聊天框已有草稿 · 未发送':'尚未填入聊天草稿';
  const replyHeading=<h2 className="reply-versions-heading">回复建议</h2>;
  return <>
    <PanelScroll key={turnKey} scrollRef={replyScroll} className={'reply-panel '+(native?'native-reply':'offline-reply')}>
    <section aria-label="客户原话" className="reply-customer">
      {active&&message?<blockquote>{message.text}</blockquote>:
        <p ref={observationStatus} tabIndex={native&&!active?-1:undefined} role="status">{active?'等待客户消息。':native?stopReason:
          state.paused?'观察已暂停。恢复后可继续。':'观察授权已撤销。'}</p>}
      {pendingMessages.length>1&&<details className="reply-thread">
        <summary>查看本轮全部 {pendingMessages.length} 条来信</summary>
        <ol>{pendingMessages.map(item=><li key={item.id}>{item.text}</li>)}</ol>
      </details>}
    </section>
    {!native&&<>
      {(state.auto||taken)&&<div className="reply-observation">
        <button type="button" className={'takeover'+(taken?' active':'')} onClick={()=>dispatch({type:'TAKEOVER'})}>
          {taken?'恢复托管':'人工接管'}</button>
      </div>}
    </>}
    {product&&<button type="button" className="hit" aria-label={'查看关联商品：'+product.name}
      onClick={()=>dispatch({type:'OPEN_PRODUCT',id:product.id})}>
      <span className="check">◇</span><span className="flex"><b>商品线索 · {product.name}</b>
      <small>{product.sku} · 演示匹配，信息需人工核实</small></span><span>›</span></button>}
    {native&&active&&<div className="reply-query" ref={queryFeedback} tabIndex={-1} role="group" aria-label="知识查询状态">
      {pendingTurn&&replyHeading}
      <div className="query-feedback">
        <p className="query-status" role="status" data-querying={ai?.status==='loading'}>{queryStatus}</p>
        {showRecovery&&<button type="button" className="query-recover" onClick={recheck}>重新查知识</button>}
      </div>
    </div>}
    {native&&active&&aiResult&&partialSources.length>0&&
      <PartialSources key={aiResult.requestId} result={aiResult} items={partialSources}/>}
    {(native?active&&pendingTurn:hasOfflineMessage)&&<>
    {!native&&replyHeading}
    {!native&&!assessment.hit&&<div className="reply-knowledge-status" role="status">
      {assessment.kind==='conflict'?'知识有冲突 · 需核实':'暂无可用知识 · 请人工核实'}
    </div>}
    <div className="recommend" id="odiv-options">{visibleOptions.map(option=>{
      const optionKey=turnKey+':'+option.id,val=state.edits[optionKey]??option.text;
      const replyKey=nativeReplyActionKey(state,option.id);
      const editing=state.editing===optionKey;
      const version=knowledgeVersions.get(option.id),number=version?.number;
      const optionLabel=strategyTitle(option.name,number);
      const adopted=selected.id===option.id&&!needsChoice&&!fallbackNeedsChoice;
      const reviewHuman=native&&option.id==='human'&&state.nativeHumanReplyReview?.needsChoice===true;
      const onChoose=()=>{commitEdit();dispatch({type:'REPLY_CHOICE',key:turnKey,id:option.id,reviewId:state.nativeReplyReviewId,replyKey});};
      const editorNode=editing?<div className="inline-edit"><textarea autoFocus aria-label={'编辑'+option.name} maxLength={2000}
        ref={node=>{editor.current=node?{key:optionKey,node}:null;}}
        defaultValue={val} onChange={e=>dispatch({type:'REPLY_TEXT',key:optionKey,text:e.target.value,replyKey})}
        onBlur={e=>dispatch({type:'REPLY_TEXT',key:optionKey,text:e.currentTarget.value,replyKey})}/>
        <div className="edit-actions"><span>{native?'修改仅保存在助手':'编辑仅修改此条建议'}</span>
        <button type="button" onClick={finishEdit}>完成</button></div></div>:null;
      const versionLabel=number?'版本 '+number:'';
      const status=version?.retired?'旧稿 · 仅供核对':reviewHuman?'重新选用':'';
      const offlineHit=option.id==='accurate'&&assessment.kind==='exact'?assessment.hit:null;
      return <ReplyCard key={optionKey} version={versionLabel} showVersion={!!version&&knowledgeVersions.size>1}
        status={[status,val!==option.text?'已编辑':''].filter(Boolean).join(' · ')}
        name={optionLabel} value={val} adopted={adopted} retired={version?.retired===true} sourceOpen={openSource===optionKey}
        onSource={open=>setOpenSource(open?optionKey:'')} result={version?.result??null} candidateId={version?.candidateId??option.id}
        offlineSource={offlineHit?{hit:offlineHit,matchesReply:val===option.text}:null} onChoose={onChoose} editor={editorNode}/>;
    })}</div>
    {!native&&assessment.kind==='similar'&&assessment.hit&&<details className="reply-similar-source" key={assessment.hit.k.id}>
      <summary>相似资料 · 需核实</summary>
      <OfflineKnowledgeExcerpt hit={assessment.hit}/>
    </details>}
    </>}
    </PanelScroll>
    <footer className={'bottom compact-actions reply-actions'+(native?' native-draft-actions':'')}><div className="between">
      <span className="chosen-label">{native&&active&&pendingTurn&&(needsChoice||fallbackNeedsChoice)
        ?'等待选用回复':'聊天草稿'}</span>
      {(native?canCopyDraft:hasOfflineMessage)&&<span className="small">{txt.length} 字</span>}</div>
      <div className="btn-row">
        <button type="button" className="primary" disabled={native?!canFillNativeDraft(state,txt):!hasOfflineMessage||sent||!txt.trim()}
          onClick={()=>fill(commitEdit())}>→ 填入聊天草稿</button>
        {(!native||active&&pendingTurn)&&<button type="button" ref={editButton} className="reply-secondary"
          disabled={native?!canUseDraft:!hasOfflineMessage}
          aria-label={state.editing===key?'完成编辑':'编辑选中回复'}
          onClick={()=>state.editing===key?finishEdit():dispatch({type:'REPLY_EDIT',key,replyKey:nativeReplyActionKey(state)})}>
          {state.editing===key?<><Check size={14} aria-hidden="true"/>完成</>:<><Pencil size={14} aria-hidden="true"/>编辑</>}
        </button>}
        {native?
          state.tab==='reply'&&(canCopyDraft||canRecheck&&!showRecovery)&&<NativeReplyTools key={key}
            copyReply={canCopyDraft&&txt.trim()?()=>copyNative('reply'):undefined}
            recheck={canRecheck&&!showRecovery?recheck:undefined}
            handoff={canCopyDraft?{preview:()=>handoff(txt),copy:()=>copyNative('handoff'),
              disabled:!txt.trim()}:undefined}/>
        :<button type="button" className="reply-secondary" aria-label="复制所选回复" disabled={!hasOfflineMessage||!txt.trim()}
          onClick={()=>{void copy(commitEdit(),'回复');}}><ClipboardCopy size={14} aria-hidden="true"/>复制</button>}
      </div>
      {(native||hasOfflineMessage)&&<div className="receipt" role="status" aria-label="聊天草稿状态">{native?receipt:offlineReceipt}</div>}
    </footer>
  </>;
}
