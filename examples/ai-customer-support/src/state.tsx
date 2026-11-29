import React, { createContext, useContext, useMemo, useReducer, useEffect, useRef, useCallback } from 'react';
import { connectNative, desktopBridge, nativeCopyTextLimit, parseNativeMessage, postNative, sameBinding, type AutomationStatus, type AutomationRequest, type Binding, type FillRequest, type SettingsRequest } from './desktop';
import { isCustomerId, type CustomerId, type Product, type Order } from './domain/catalog';
import { extractFacts, initialHistory, mergeHistory, type FactStatus, type HistoryByCustomer, type ProfileFact } from './domain/history';
import { initialKnowledge, matchKnowledge, replyOptions, type Knowledge } from './domain/knowledge';
import type { AiQueryRequest, AiState, AiResult } from './domain/ai';
import { parseMappingPlan, runMappingPlan, type MappingPlan } from './domain/business-mapping';
import { createBusinessState, parseBusinessSnapshot, previewBusinessImport, applyBusinessImport,
  saveLocalEntity, clearLocalOverride, parseBusinessBackup, effectiveEntities, addBusinessStore,
  type BusinessState, type Entity, type ImportPreview } from './domain/business';

import {businessFeedback} from './domain/business-feedback';
import {useBusinessWorkspace,type BusinessWorkspace} from './use-business-workspace';

export const tabs = ['reply','knowledge','customer','products','images','orders'] as const;
export type Tab = (typeof tabs)[number];
export type Panel = Tab|'settings';
export const labels: Record<Tab,string> = {reply:'推荐回复',knowledge:'知识库',customer:'客户档案',products:'商品',images:'图片',orders:'订单'};
export interface ChatMessage { id:string; who:'customer'|'agent'; text:string; replyTo?:string }
export interface Thread { id:CustomerId; name:string; messages:ChatMessage[]; sent:string[]; draft:string }
type SlotMapping = Record<CustomerId,string|null>;
type StoreSession = Pick<AppState,'storeId'|'threadId'|'threads'|'history'|'facts'|'knowledge'|'chosen'|'edits'|'takeovers'> & { mapping:SlotMapping };
export interface NativeReplyVersion {
  id:string; name:string; symbol:string; text:string;
  // Keep provenance with the version, never borrow evidence from a later query.
  result:AiResult; candidateId:string; retired:boolean;
}
export interface AppState {
  business:BusinessState; storeId:string; businessEpoch:number; businessPreview:ImportPreview|null; businessStatus:string;
  businessMappings:{plan:MappingPlan;enabled:boolean;version:number}[]; mappingVersion:number; mappingStatus:string;
  mappingPreview:{key:string;version:number}|null;
  storeSessions:Record<string,StoreSession>;
  native:boolean; revision:number; binding:Binding|null; nativeObserving:boolean;
  nativeControlledSendAvailable:boolean; nativeDraftWriteLocked:boolean; nativeControlSeq:number; nativeSendResultUnknown:boolean;
  nativeQueryAvailable:boolean; nativeQueryEligible:boolean; attemptedQueryTurn:string|null; unconfirmedQueryTurns:string[];
  automation:AutomationStatus|null;
  nativeReplyVersions:NativeReplyVersion[];
  nativeReplyReviewId:string|null;
  nativeHumanReplyReview:{revision:number;needsChoice:boolean}|null;
  pendingFill:(FillRequest&{startedAt?:number})|null; fillAttempt:string|null; receiptSeen:string[]; ai:AiState|null;
  threadId:CustomerId; threads:Thread[];
  tab:Panel; settingsOrigin:Tab; permission:boolean; paused:boolean;
  auto:boolean; consented:boolean; consentPending:boolean; follow:boolean;
  verify:boolean; nicknameMode:'original'|'region'; takeovers:CustomerId[];
  chosen:Record<string,string>; edits:Record<string,string>; editing:string|null;
  knowledge:Knowledge[]; history:HistoryByCustomer; facts:ProfileFact[];
  knowledgeImportEpoch:number; historyImportEpoch:number;
  knowledgeImportError:string; historyImportStatus:string;
  productSelected:string|null; imageSelected:{productId:string;imageId:string}|null; orderSelected:string|null;
  receipt:string; offlineReceipt:{key:string;draft:string}|null;
  counter:number; log:string[]; toast:{id:number;message:string}|null;
}
export type Action =
 | {type:'MAPPING_SAVE';text:string;input:string;cursor:string;previousCursor:string|null;storeId:string;epoch:number}
 | {type:'MAPPING_RESTORE';text:string;storeId:string;epoch:number}
 | {type:'MAPPING_TOGGLE';key:string;version:number;storeId:string;epoch:number}
 | {type:'MAPPING_PREVIEW';key:string;version:number;input:string;cursor:string;previousCursor:string|null;storeId:string;epoch:number}
 | {type:'BUSINESS_ADD_STORE';id:string;name:string}
 | {type:'BUSINESS_STORE';storeId:string}
 | {type:'BUSINESS_PREVIEW';text:string;storeId:string;epoch:number}
 | {type:'BUSINESS_APPLY'}
 | {type:'BUSINESS_CANCEL'}
 | {type:'BUSINESS_SAVE';entity:Entity;storeId:string;epoch:number}
 | {type:'BUSINESS_REVERT';key:string;storeId:string}
 | {type:'BUSINESS_RESTORE';text:string;epoch:number}
 | {type:'BUSINESS_ERROR';message:string;storeId:string;epoch:number}
 | {type:'NATIVE_MESSAGE';message:unknown;receivedAt?:number}
 | {type:'NATIVE_FILL';request:FillRequest;replyKey:string;startedAt?:number}
 | {type:'NATIVE_FILL_TIMEOUT';requestId:string}
 | {type:'NATIVE_AI_QUERY';request:AiQueryRequest;automatic?:boolean;startedAt?:number}
 | {type:'NATIVE_AI_WAIT';requestId:string;phase:'slow'|'timed-out'}
 | {type:'NATIVE_FAILURE'}
 | {type:'AUTOMATION_RESUME'}
 | {type:'AUTOMATION_PAUSE'}
 | {type:'TAB';tab:Panel}
 | {type:'OPEN_PRODUCT';id:string}
 | {type:'CLOSE_PRODUCT'}
 | {type:'OPEN_IMAGE';productId:string;imageId:string}
 | {type:'CLOSE_IMAGE'}
 | {type:'OPEN_ORDER';orderId:string}
 | {type:'CLOSE_ORDER'}
 | {type:'SET_THREAD';id:CustomerId}
 | {type:'SET_DRAFT';id:CustomerId;text:string}
 | {type:'RECEIVE';id:CustomerId;text:string}
 | {type:'FILL';id:CustomerId;messageId:string;text:string;replace:boolean;storeId?:string;businessRevision?:number}
 | {type:'SEND';id:CustomerId;messageId:string}
 | {type:'REPLY_CHOICE';key:string;id:string;reviewId?:string|null;replyKey?:string}
 | {type:'REPLY_EDIT';key:string|null;replyKey?:string}
 | {type:'REPLY_TEXT';key:string;text:string;replyKey?:string}
 | {type:'SETTING';key:'permission'|'paused'|'follow'|'verify'|'nicknameMode';value:boolean|string}
 | {type:'AUTO_REQUEST'}
 | {type:'AUTO_CONFIRM'}
 | {type:'AUTO_CANCEL'}
 | {type:'AUTO_DISABLE'}
 | {type:'TAKEOVER'}
 | {type:'IMPORT_KNOWLEDGE';entries:Knowledge[];epoch:number}
 | {type:'IMPORT_HISTORY';history:HistoryByCustomer;epoch:number}
 | {type:'IMPORT_ERROR';kind:'knowledge'|'history';message:string;epoch:number}
 | {type:'EXTRACT_FACTS'}
 | {type:'FACT_STATUS';id:string;customerId:CustomerId;status:FactStatus}
 | {type:'CLEAR_PROFILE';customerId:CustomerId}
 | {type:'CLEAR_LOG'}
 | {type:'RECORD';message:string}
 | {type:'TOAST';message:string}
 | {type:'HIDE_TOAST';id:number}
 | {type:'RESET'};

export function createInitialState(native=false):AppState {
  const history=initialHistory();
  return {
    business:createBusinessState(),storeId:'store-demo',businessEpoch:0,businessPreview:null,businessStatus:'',storeSessions:{},
    businessMappings:[],mappingVersion:0,mappingStatus:'',mappingPreview:null,
    automation:null,nativeReplyVersions:[],nativeReplyReviewId:null,nativeHumanReplyReview:null,
    native,revision:-1,binding:null,nativeObserving:false,
    nativeControlledSendAvailable:false,nativeDraftWriteLocked:false,nativeControlSeq:0,nativeSendResultUnknown:false,pendingFill:null,fillAttempt:null,receiptSeen:[],ai:null,
    nativeQueryAvailable:false,nativeQueryEligible:false,attemptedQueryTurn:null,unconfirmedQueryTurns:[],
    threadId:'t1',threads:[
      {id:'t1',name:native?'等待原生观察':'林女士',messages:native?[]:[{id:'m1',who:'customer',text:'签收后 7 天内还能申请退款吗？'}],sent:[],draft:''},
      {id:'t2',name:native?'等待原生观察':'陈先生',messages:native?[]:[{id:'m2',who:'customer',text:'物流怎么查询？'}],sent:[],draft:''},
      {id:'t3',name:native?'等待原生观察':'周女士',messages:native?[]:[{id:'m3',who:'customer',text:'商品如何选尺码？'}],sent:[],draft:''}
    ],
    tab:'reply',settingsOrigin:'reply',permission:!native,paused:false,auto:false,consented:false,
    consentPending:false,follow:true,verify:true,nicknameMode:'original',takeovers:[],
    chosen:{},edits:{},editing:null,knowledge:native?[]:initialKnowledge(),history,facts:extractFacts(history,[]),
    knowledgeImportEpoch:0,historyImportEpoch:0,knowledgeImportError:'',historyImportStatus:'',
    productSelected:null,imageSelected:null,orderSelected:null,
    receipt:native?'等待原生观察 · 未授权':'尚未发送',offlineReceipt:null,counter:7,log:[],toast:null
  };
}
export const currentThread=(s:AppState)=>s.threads.find(t=>t.id===s.threadId)!;
export const businessProducts=(s:AppState):Product[]=>effectiveEntities(s.business,s.storeId,'product').map(e=>e.data as Product);
// Local CRM links only bind the three fictitious chat slots. Native observation has no store authority.
export const businessOrders=(s:AppState):Order[]=>{
  if(!s.permission||s.native)return [];
  const linked=effectiveEntities(s.business,s.storeId,'customer').filter(e=>
    (e.data as {conversationId:string|null}).conversationId===s.threadId);
  if(linked.length!==1)return [];
  return effectiveEntities(s.business,s.storeId,'order').filter(e=>
    (e.data as Order).customerId===linked[0].id&&e.sourceId===linked[0].sourceId).map(e=>e.data as Order);
};
// Local single-operator file maintenance is independent of chat observation authority.
export const businessManagementEntities=(s:AppState):Entity[]=>effectiveEntities(s.business,s.storeId);
const slots:CustomerId[]=['t1','t2','t3'];
const slotMapping=(business:BusinessState,storeId:string):SlotMapping=>{
  const customers=effectiveEntities(business,storeId,'customer');
  return Object.fromEntries(slots.map(slot=>{
    const linked=customers.filter(e=>e.data?.conversationId===slot);
    return [slot,linked.length===1?JSON.stringify([storeId,linked[0].sourceId,linked[0].id]):null];
  })) as SlotMapping;
};
const scoped=({storeId,threadId,threads,history,facts,knowledge,chosen,edits,takeovers,business}:AppState):StoreSession=>
  ({storeId,threadId,threads,history,facts,knowledge,chosen,edits,takeovers,mapping:slotMapping(business,storeId)});
function reconcile(session:StoreSession,business:BusinessState,storeId:string):StoreSession {
  const mapping=slotMapping(business,storeId);
  const changedSlots=slots.filter(id=>session.storeId!==storeId||session.mapping[id]!==mapping[id]);
  const keepKey=(key:string)=>!changedSlots.some(id=>key.startsWith(session.storeId+':'+id+':'));
  return {...session,storeId,mapping,
    threads:session.threads.map(t=>changedSlots.includes(t.id)?{...t,name:effectiveEntities(business,storeId,'customer')
      .find(e=>e.data?.conversationId===t.id)?.data?.name??'未映射客户',messages:[],draft:'',sent:[]}:t),
    history:Object.fromEntries(slots.map(id=>[id,changedSlots.includes(id)?[]:session.history[id]])) as HistoryByCustomer,
    facts:session.facts.filter(f=>!changedSlots.includes(f.customerId)),
    chosen:Object.fromEntries(Object.entries(session.chosen).filter(([key])=>keepKey(key))),
    edits:Object.fromEntries(Object.entries(session.edits).filter(([key])=>keepKey(key))),
    takeovers:session.takeovers.filter(id=>!changedSlots.includes(id))};
}
function freshSession(business:BusinessState,storeId:string):StoreSession {
  const fresh=createInitialState();
  // Seed messages belong only to the built-in store/source/customer identities.
  // A new store has no imported customer history, even when its slot is t1.
  fresh.storeId=storeId;
  fresh.history={t1:[],t2:[],t3:[]};fresh.facts=[];
  const seed=scoped(fresh);
  seed.threads=seed.threads.map(t=>seed.mapping[t.id]?t:{...t,name:'未映射客户',messages:[]});
  return reconcile(seed,business,storeId);
}
function withBusiness(s:AppState,business:BusinessState,storeId=s.storeId):AppState {
  const storeSessions=s.native?s.storeSessions:{...s.storeSessions,[s.storeId]:scoped(s)};
  if(!s.native)for(const store of business.stores){
    const cached=Object.hasOwn(storeSessions,store.id)?storeSessions[store.id]:undefined;
    if(cached)storeSessions[store.id]=reconcile(cached,business,store.id);
  }
  const session=s.native?null:reconcile((Object.hasOwn(storeSessions,storeId)?storeSessions[storeId]:undefined)??freshSession(business,storeId),business,storeId);
  return {...s,...(session??{}),business,storeId,
    storeSessions:session?{...storeSessions,[storeId]:session}:storeSessions,
    businessEpoch:s.businessEpoch+1,businessPreview:null,mappingPreview:null,
    productSelected:null,imageSelected:null,orderSelected:null,editing:s.native?s.editing:null,
    auto:s.native?s.auto:false,consented:s.native?s.consented:false,consentPending:s.native?s.consentPending:false,
    knowledgeImportEpoch:s.knowledgeImportEpoch+1,historyImportEpoch:s.historyImportEpoch+1,
    knowledgeImportError:'',historyImportStatus:''};
}
export const latestCustomerMessage=(t:Thread)=>t.messages.filter(m=>m.who==='customer').at(-1);
// A later agent message closes the customer turn even if the Host keeps the
// same latest-customer binding. Own messages never authorize a new action.
export const pendingCustomerTurn=(s:AppState)=>{
  const last=currentThread(s).messages.at(-1);
  return last?.who==='customer'&&!!last.text.trim();
};
const pendingCustomerMessages=(messages:ChatMessage[])=>messages.slice(messages.map(m=>m.who).lastIndexOf('agent')+1);
export const observed=(s:AppState)=>s.permission&&!s.paused&&(!s.native||s.nativeObserving);
// Observation generations can change on pause/resume. Compare the conversation
// itself so a draft edit, a render, or resuming the same turn cannot retry it.
const nativeQueryTurn=(s:AppState)=>s.nativeQueryAvailable&&s.binding&&observed(s)&&pendingCustomerTurn(s)
  ?JSON.stringify([latestKey(s),currentThread(s).messages]):null;
const querySlowMs=8000, queryWaitMs=62000;
const draftReceiptWaitMs=30000;
function expireNativeFill(s:AppState):AppState{
  return note({...s,nativeDraftWriteLocked:true,pendingFill:null},'原生草稿 unknown · 未收到回执，请在原聊天核对');
}
const unconfirmedQueryTurnLimit=200;
const nativeUnconfirmedTurn=(s:AppState)=>s.native&&s.binding&&observed(s)&&pendingCustomerTurn(s)
  ?JSON.stringify([latestKey(s),pendingCustomerMessages(currentThread(s).messages)]):null;
export function nativeQueryUnconfirmed(s:AppState){
  const turn=nativeUnconfirmedTurn(s);
  return turn!==null&&(s.unconfirmedQueryTurns.length>=unconfirmedQueryTurnLimit||s.unconfirmedQueryTurns.includes(turn));
}
function expireNativeQuery(s:AppState,ai:AiState):AppState{
  const turn=nativeUnconfirmedTurn(s);
  const unconfirmedQueryTurns=turn!==null&&!nativeQueryUnconfirmed(s)?[...s.unconfirmedQueryTurns,turn]:s.unconfirmedQueryTurns;
  return {...s,unconfirmedQueryTurns,ai:{...ai,status:'timed-out'}};
}
function stopNativeQuery(s:AppState):AppState{
  return {...(s.ai?.status==='loading'?expireNativeQuery(s,s.ai):s),ai:null};
}
function retireNativeReplies(s:AppState):AppState{
  if(!s.nativeReplyVersions.some(version=>!version.retired))return s;
  return {...s,nativeReplyVersions:s.nativeReplyVersions.map(version=>version.retired?version:{...version,retired:true}),
    editing:s.nativeReplyVersions.some(version=>s.editing===latestKey(s)+':'+version.id)?null:s.editing};
}
const automaticQueryTurn=(s:AppState)=>{
  const turn=s.nativeQueryEligible?nativeQueryTurn(s):null;
  return turn!==s.attemptedQueryTurn&&!s.ai&&!s.editing&&!s.pendingFill&&!nativeQueryUnconfirmed(s)?turn:null;
};
export const canRecheckKnowledge=(s:AppState)=>{
  const turn=nativeQueryTurn(s);
  return s.nativeQueryEligible&&turn!==null&&turn===s.attemptedQueryTurn&&!nativeQueryUnconfirmed(s)&&!s.pendingFill&&!!s.ai?.result&&
    !['CONTEXT_LIMIT','QUERY_ALREADY_ATTEMPTED','QUERY_INELIGIBLE','QUERY_RECHECK_UNAVAILABLE','QUERY_RECOVERY_EXHAUSTED'].includes(s.ai.result.errorCode??'');
};
// Human draft identity survives observation generations; request authority does not.
const nativeReplyKey=(binding:Binding|null)=>JSON.stringify(binding&&[
  binding.pid,binding.windowId,binding.customerId,binding.messageId
]);
export const latestKey=(s:AppState)=>s.native?nativeReplyKey(s.binding):
  s.storeId+':'+s.threadId+':'+(latestCustomerMessage(currentThread(s))?.id||'none');
export const activeHit=(s:AppState)=>matchKnowledge(latestCustomerMessage(currentThread(s))?.text,s.knowledge,observed(s));
const nativeHumanReply={id:'human',name:'人工核实',symbol:'♙',text:'您好，我先核对相关资料，确认后再回复您。'};
export const activeOptions=(s:AppState)=>{
  if(!s.native)return replyOptions(activeHit(s));
  // Never present demonstration knowledge as verified native-customer facts.
  return [...s.nativeReplyVersions,nativeHumanReply];
};
export const activeReply=(s:AppState)=>{
  const key=latestKey(s),options=activeOptions(s),picked=s.chosen[key];
  return options.find(x=>x.id===picked)||
    (s.native&&s.edits[key+':'+nativeHumanReply.id]!==undefined?nativeHumanReply:options[0]);
};
export const nativeReplyNeedsChoice=(s:AppState)=>{
  if(!s.native)return false;
  const selected=activeReply(s),version=s.nativeReplyVersions.find(version=>version.id===selected.id);
  return !!version&&(version.retired||s.nativeReplyReviewId!==null||s.chosen[latestKey(s)]!==selected.id);
};
export const nativeReplyResult=(s:AppState,id=activeReply(s).id):AiResult|null=>
  s.nativeReplyVersions.find(version=>version.id===id)?.result??null;
export const activeReplyKey=(s:AppState)=>latestKey(s)+':'+activeReply(s).id;
export const activeReplyText=(s:AppState)=>s.edits[activeReplyKey(s)]??activeReply(s).text;
// Review rotates action authority while keeping the editor's draft key stable.
export function nativeReplyActionKey(s:AppState,id=activeReply(s).id){
  const key=latestKey(s)+':'+id;
  return s.native&&id===nativeHumanReply.id&&s.nativeHumanReplyReview
    ?JSON.stringify([key,s.nativeHumanReplyReview.revision]):key;
}
const isRetiredReplyKey=(s:AppState,key:string|null)=>s.nativeReplyVersions.some(version=>
  version.retired&&key===latestKey(s)+':'+version.id);
const humanReplyNeedsChoice=(s:AppState)=>s.nativeHumanReplyReview?.needsChoice===true;
function canEditReplyKey(s:AppState,key:string|null,replyKey?:string){
  if(key===null)return true;
  if(!observed(s)||!pendingCustomerTurn(s)||key!==activeReplyKey(s)||nativeReplyNeedsChoice(s))return false;
  if(!s.nativeHumanReplyReview||key!==latestKey(s)+':'+nativeHumanReply.id)return true;
  return !humanReplyNeedsChoice(s)&&replyKey===nativeReplyActionKey(s,nativeHumanReply.id);
}
export const nativeFallbackNeedsChoice=(s:AppState)=>{
  const selected=activeReply(s),human=selected.id===nativeHumanReply.id;
  if(human&&humanReplyNeedsChoice(s))return true;
  return s.chosen[latestKey(s)]!==selected.id&&
    (s.nativeQueryAvailable&&(s.ai?.status==='loading'||automaticQueryTurn(s)!==null)||
      human&&s.nativeReplyVersions.some(version=>version.retired));
};
export function canFillNativeDraft(s:AppState,text:string){
  return s.native&&observed(s)&&!s.nativeDraftWriteLocked&&!!pendingCustomerTurn(s)&&!nativeReplyNeedsChoice(s)&&!nativeFallbackNeedsChoice(s)&&
    !s.pendingFill&&currentThread(s).draft===''&&!!text.trim()&&
    s.fillAttempt!==JSON.stringify([s.binding,text.trim(),''])&&
    !(s.ai?.status==='loading'&&nativeReplyResult(s)!==null);
}
export function canCopyNativeReply(s:AppState,binding:Binding,replyKey:string){
  return s.native&&observed(s)&&sameBinding(s.binding,binding)&&!!pendingCustomerTurn(s)&&
    replyKey===nativeReplyActionKey(s)&&!nativeReplyNeedsChoice(s)&&!nativeFallbackNeedsChoice(s);
}
const note=(s:AppState,message:string):AppState=>({...s,receipt:message,
  offlineReceipt:s.native?null:{key:latestKey(s),draft:currentThread(s).draft},log:[message,...s.log].slice(0,40)});
const notify=(s:AppState,message:string):AppState=>({...s,toast:{id:(s.toast?.id??0)+1,message}});
const changed=(s:AppState,id:CustomerId,apply:(t:Thread)=>Thread):AppState=>
  ({...s,threads:s.threads.map(t=>t.id===id?apply(t):t)});
const safeToFill=(s:AppState,id:CustomerId,messageId:string):boolean=>{
  if (!observed(s) || id!==s.threadId || !isCustomerId(id)) return false;
  const t=currentThread(s),latest=latestCustomerMessage(t);
  return !!latest && latest.id===messageId && !t.sent.includes(messageId);
};
const risky=/赔偿|承诺|密码|身份证/;
export const mappingKey=(plan:MappingPlan)=>JSON.stringify([plan.storeId,plan.sourceId]);
function stopAutomation(s:AppState,mode:AutomationStatus['mode'],reason:string):AppState {
  if(!s.nativeControlledSendAvailable)return s;
  const locked=s.automation?.mode==='locked';
  return {...s,auto:false,consentPending:false,consented:mode==='revoked'||mode==='locked'?false:s.consented,
    automation:s.binding?{type:'support.automationStatus',binding:s.binding,mode:locked?'locked':mode,
      reason:locked?s.automation!.reason:reason,requests:s.automation?.requests??0,
      queued:0,lastOutcome:s.automation?.lastOutcome??null,controlSeq:s.automation?.controlSeq,
      statusSeq:s.automation?.statusSeq,deliveryPending:s.automation?.deliveryPending}:null};
}
// Transport decisions use the same state owner and guards as the reducer.
function automationCommand(s:AppState,a:Action,next:AppState):AutomationRequest|null {
  if(!s.native||!s.binding||!s.nativeControlledSendAvailable||s.nativeQueryAvailable)return null;
  let action:AutomationRequest['action']|null=null;
  if(a.type==='AUTO_CONFIRM'&&next!==s)action='enable';
  if(a.type==='AUTOMATION_RESUME'&&next!==s)action='resume';
  if(a.type==='AUTOMATION_PAUSE'||a.type==='SETTING'&&a.key==='paused'&&a.value===true)action='pause';
  if(a.type==='AUTO_DISABLE'||a.type==='SETTING'&&a.key==='permission'&&a.value===false)action='revoke';
  if(a.type==='NATIVE_FILL'&&next!==s)action='takeover';
  if(a.type==='TAKEOVER'||(a.type==='REPLY_TEXT'||a.type==='REPLY_EDIT')&&next!==s&&a.key===activeReplyKey(s))action='takeover';
  if(a.type==='NATIVE_MESSAGE'){
    const m=parseNativeMessage(a.message);
    if(m?.type==='support.observation'&&next!==s&&s.consented&&
      (m.binding.pid!==s.binding.pid||
       m.binding.windowId!==s.binding.windowId||m.binding.customerId!==s.binding.customerId||!m.observing))action='takeover';
  }
  return action?{type:'support.automation',action,binding:s.binding,controlSeq:s.nativeControlSeq+1}:null;
}
export function reducer(s:AppState,a:Action):AppState {
  const next=reduceAction(s,a),request=automationCommand(s,a,next);
  return request?{...next,nativeControlSeq:Math.max(next.nativeControlSeq,request.controlSeq)}:next;
}
export function automationRequest(s:AppState,a:Action):AutomationRequest|null {
  return automationCommand(s,a,reduceAction(s,a));
}
function reduceAction(s:AppState,a:Action):AppState {
  if(s.native&&['RESET','SET_THREAD','SET_DRAFT','RECEIVE','FILL','SEND'].includes(a.type))return s;
  if(s.native&&!s.nativeControlledSendAvailable&&['AUTO_REQUEST','AUTO_CONFIRM','AUTO_DISABLE','AUTOMATION_PAUSE','AUTOMATION_RESUME','TAKEOVER'].includes(a.type))return s;
  switch(a.type) {
    case 'MAPPING_SAVE':
    case 'MAPPING_RESTORE':{
      if(a.storeId!==s.storeId||a.epoch!==s.businessEpoch)return s;
      try{
        const plan=parseMappingPlan(a.text),key=mappingKey(plan);
        if(plan.storeId!==s.storeId)throw Error('方案店铺不同，请先选择对应店铺');
        if(a.type==='MAPPING_SAVE'){
          const previousCursor=s.business.cursors[key]??null;
          if(a.previousCursor!==previousCursor)throw Error('已应用页标记变化，请重新试跑');
          const snapshot=runMappingPlan(plan,a.input,{storeId:s.storeId,sourceId:plan.sourceId,previousCursor,cursor:a.cursor},s.business);
          previewBusinessImport(s.business,snapshot);
        }
        if(s.businessMappings.length>=40&&!s.businessMappings.some(m=>mappingKey(m.plan)===key))throw Error('最多保存40个方案');
        const version=s.mappingVersion+1;
        return {...s,businessMappings:[...s.businessMappings.filter(m=>mappingKey(m.plan)!==key),{plan,version,enabled:false}],
          mappingVersion:version,mappingPreview:null,businessPreview:null,
          mappingStatus:a.type==='MAPPING_RESTORE'?'已恢复方案，默认停用；请试跑核对后启用':'已保存方案，默认停用；启用后可使用'};
      }catch(error){return {...s,mappingStatus:'方案保存失败：'+(error instanceof Error?error.message:'配置无效')};}
    }
    case 'MAPPING_TOGGLE':{
      if(a.storeId!==s.storeId||a.epoch!==s.businessEpoch)return s;
      const current=s.businessMappings.find(m=>mappingKey(m.plan)===a.key&&m.plan.storeId===s.storeId&&m.version===a.version);
      if(!current)return s;
      const version=s.mappingVersion+1;
      return {...s,mappingVersion:version,businessMappings:s.businessMappings.map(m=>m===current?{...m,enabled:!m.enabled,version}:m),
        businessPreview:null,mappingPreview:null,mappingStatus:current.enabled?'已停用方案；已应用资料保留':'已启用方案；仅在手动使用时运行'};
    }
    case 'MAPPING_PREVIEW':{
      if(a.storeId!==s.storeId||a.epoch!==s.businessEpoch)return s;
      try{
        const saved=s.businessMappings.find(m=>mappingKey(m.plan)===a.key&&m.plan.storeId===s.storeId&&m.version===a.version);
        if(!saved?.enabled)throw Error('方案已变更或停用，请重新选择');
        const previousCursor=s.business.cursors[a.key]??null;
        if(a.previousCursor!==previousCursor)throw Error('已应用页标记变化，请重新试跑');
        const snapshot=runMappingPlan(saved.plan,a.input,{storeId:s.storeId,sourceId:saved.plan.sourceId,previousCursor,cursor:a.cursor},s.business);
        return {...s,businessPreview:previewBusinessImport(s.business,snapshot),mappingPreview:{key:a.key,version:a.version},
          businessStatus:'方案预检通过，确认后才应用；所有资料仍需人工核实'};
      }catch(error){return {...s,businessPreview:null,mappingPreview:null,businessStatus:'方案预检失败：'+(error instanceof Error?error.message:'输入无效')};}
    }
    case 'BUSINESS_ADD_STORE':{
      try{return {...s,business:addBusinessStore(s.business,a.id,a.name),businessEpoch:s.businessEpoch+1,
        businessPreview:null,mappingPreview:null,businessStatus:'已新增店铺，可在「资料范围」中选择'};}
      catch(error){return {...s,businessStatus:'新增失败：'+businessFeedback(error)};}
    }
    case 'BUSINESS_STORE':{
      if(!s.business.stores.some(store=>store.id===a.storeId)||a.storeId===s.storeId)return s;
      return {...withBusiness(s,s.business,a.storeId),businessStatus:'已切换资料范围 · 请核对来源'};
    }
    case 'BUSINESS_PREVIEW':{
      if(a.storeId!==s.storeId||a.epoch!==s.businessEpoch)return s;
      try{
        const snapshot=parseBusinessSnapshot(a.text);
        if(snapshot.storeId!==s.storeId)throw Error('文件店铺与当前资料范围不同，请先选择对应店铺');
        const businessPreview=previewBusinessImport(s.business,snapshot);
        return {...s,businessPreview,mappingPreview:null,businessStatus:'预检通过，确认后才应用；所有资料仍需人工核实'};
      }catch(error){return {...s,businessPreview:null,mappingPreview:null,businessStatus:'预检失败：'+businessFeedback(error)};}
    }
    case 'BUSINESS_APPLY':{
      if(!s.businessPreview)return s;
      try{
        if(s.mappingPreview&&!s.businessMappings.some(m=>mappingKey(m.plan)===s.mappingPreview!.key&&m.version===s.mappingPreview!.version&&m.enabled))throw Error('方案已变更或停用，请重新预检');
        return {...withBusiness(s,applyBusinessImport(s.business,s.businessPreview)),businessStatus:'已应用同步页 · 非实时承诺'};
      }catch(error){return {...s,businessPreview:null,mappingPreview:null,businessStatus:'应用失败：'+businessFeedback(error)};}
    }
    case 'BUSINESS_CANCEL':return {...s,businessPreview:null,mappingPreview:null,businessStatus:'已取消预检'};
    case 'BUSINESS_SAVE':{
      if(a.storeId!==s.storeId||a.entity.storeId!==s.storeId||a.epoch!==s.businessEpoch)return s;
      try{return {...withBusiness(s,saveLocalEntity(s.business,a.entity)),businessStatus:'已保存本地资料 · 需要人工核实'};}
      catch(error){return {...s,businessStatus:'保存失败：'+businessFeedback(error)};}
    }
    case 'BUSINESS_REVERT':{
      if(a.storeId!==s.storeId)return s;
      try{return {...withBusiness(s,clearLocalOverride(s.business,a.key)),businessStatus:'已恢复来源资料'};}
      catch(error){return {...s,businessStatus:'恢复失败：'+businessFeedback(error)};}
    }
    case 'BUSINESS_RESTORE':{
      if(a.epoch!==s.businessEpoch)return s;
      try{
        const business=parseBusinessBackup(a.text);
        return {...withBusiness(s,business,business.stores.some(x=>x.id===s.storeId)?s.storeId:business.stores[0].id),
          businessStatus:'已恢复本地数据备份 · 未恢复任何授权'};
      }catch(error){return {...s,businessStatus:'恢复失败：'+businessFeedback(error)};}
    }
    case 'BUSINESS_ERROR':return a.storeId===s.storeId&&a.epoch===s.businessEpoch?
      {...s,businessPreview:null,businessStatus:a.message}:s;
    case 'NATIVE_MESSAGE':{
      if(!s.native)return s;
      const m=parseNativeMessage(a.message);if(!m||m.type==='support.copyResult')return s;
      if(m.type==='support.automationStatus'){
        if(!s.nativeControlledSendAvailable||!s.binding||s.binding.pid!==m.binding.pid||s.binding.windowId!==m.binding.windowId)return s;
        // An uncertain delivery is launch-scoped and survives later observations and controls.
        if(m.mode==='locked')return {...s,automation:m,nativeSendResultUnknown:true,auto:false,consented:false,consentPending:false};
        if(!sameBinding(s.binding,m.binding)||(m.controlSeq??0)<s.nativeControlSeq||
          (m.statusSeq??0)<(s.automation?.statusSeq??0)||s.nativeSendResultUnknown)return s;
        // A late enabled receipt must not undo local human ownership or revocation.
        if((m.mode==='enabled'||m.mode==='enabling')&&
          (!s.consented||!observed(s)||s.automation?.mode==='locked'||s.automation?.mode==='paused'))return s;
        if(s.automation?.mode==='locked')return s;
        return {...s,automation:m,auto:m.mode==='enabled',
          consented:['revoked','disabled','locked'].includes(m.mode)?false:s.consented};
      }
      if(m.type==='support.aiResult'){
        if(!s.ai||s.ai.status!=='loading'||m.requestId!==s.ai.requestId||
          !sameBinding(s.binding,m.binding)||!sameBinding(s.ai.binding,m.binding)||!observed(s)||!pendingCustomerTurn(s))return s;
        if(a.receivedAt!==undefined&&s.ai.startedAt!==undefined&&a.receivedAt>=s.ai.startedAt+queryWaitMs)
          return expireNativeQuery(s,s.ai);
        if(m.status==='error'&&(m.errorCode==='QUERY_TIMEOUT'||m.errorCode==='QUERY_OUTCOME_UNKNOWN'))
          return expireNativeQuery(s,{...s.ai,result:m});
        const next=m.status==='blocked'?retireNativeReplies(s):s;
        let versions=next.nativeReplyVersions;
        if(m.status==='ready'){
          versions=[...versions];
          const usedIds=new Set([nativeHumanReply.id,...versions.map(version=>version.id)]);
          for(const candidate of m.candidates){
            let id=s.nativeReplyVersions.length?m.requestId+':'+candidate.id:candidate.id;
            // UI identity must be unique while source review still uses the provider ID.
            while(usedIds.has(id))id=':'+id;
            usedIds.add(id);
            versions.push({...candidate,id,result:m,candidateId:candidate.id,retired:false});
          }
        }
        return {...next,nativeReplyVersions:versions,
          nativeReplyReviewId:m.status==='blocked'&&versions.length?m.requestId:s.nativeReplyReviewId,
          ai:{...s.ai,status:m.status,result:m},editing:null};
      }
      if(m.type==='support.observation'){
        if(m.revision<=s.revision)return s;
        const b=s.binding,n=m.binding;
        // A new host/window/customer requires an explicit native generation change.
        if(b&&(n.generation<b.generation||(n.generation===b.generation&&
          (n.pid!==b.pid||n.windowId!==b.windowId||n.customerId!==b.customerId))))return s;
        const sameIdentity=sameBinding(b,n);
        // Generations track message/context authority, not automation consent scope.
        const sameSession=!!b&&b.pid===n.pid&&b.windowId===n.windowId&&b.customerId===n.customerId;
        const sameKey=sameSession&&b?.messageId===n.messageId;
        const priorMessages=currentThread(s).messages,messages=m.conversation.messages;
        // Binding alone does not encode text corrections or a later own reply.
        // Preserve human versions independently, but retire work on old context.
        const sameContext=sameIdentity&&JSON.stringify(priorMessages)===JSON.stringify(messages);
        const keepPendingFill=m.observing&&sameContext&&!!s.pendingFill&&
          (m.conversation.draft===s.pendingFill.expectedDraft||m.conversation.draft===s.pendingFill.text);
        const previous=!m.observing||!sameContext?retireNativeReplies(stopNativeQuery(s)):s;
        const priorTurn=pendingCustomerMessages(priorMessages),pendingTurn=pendingCustomerMessages(messages);
        const samePendingTurn=sameSession&&priorTurn.some(old=>pendingTurn.some(message=>message.id===old.id));
        const pendingChanged=samePendingTurn&&JSON.stringify(priorTurn)!==JSON.stringify(pendingTurn);
        const draftKey=latestKey(s),humanKey=draftKey+':'+nativeHumanReply.id;
        // An additional unanswered message changes the action key. Keep only
        // human-authored text under the new key, with old AI sources read-only.
        const versions=sameKey?previous.nativeReplyVersions:samePendingTurn?
          previous.nativeReplyVersions.filter(version=>s.edits[draftKey+':'+version.id]!==undefined):[];
        const nextKey=nativeReplyKey(n);
        const edits=sameKey?s.edits:samePendingTurn?Object.fromEntries(
          [nativeHumanReply,...versions].map(({id})=>[nextKey+':'+id,s.edits[draftKey+':'+id]])
            .filter((entry):entry is [string,string]=>entry[1]!==undefined)):{};
        const humanReview=pendingChanged?{revision:m.revision,needsChoice:s.edits[humanKey]!==undefined}:
          sameKey?s.nativeHumanReplyReview:null;
        const next=changed(previous,n.customerId,t=>({...t,name:m.conversation.name,
          messages:m.conversation.messages,draft:m.conversation.draft,sent:[]}));
        const queryAvailable=m.queryAvailable===true,controlledSendAvailable=!queryAvailable&&m.controlledSendAvailable===true;
        const retainAutomation=sameSession&&controlledSendAvailable;
        const sendResultUnknown=s.nativeSendResultUnknown||m.sendResultUnknown===true;
        return {...next,threadId:n.customerId,binding:n,revision:m.revision,nativeObserving:m.observing,
          nativeQueryAvailable:queryAvailable,nativeQueryEligible:m.queryEligible===true,
          nativeControlledSendAvailable:controlledSendAvailable,
          nativeDraftWriteLocked:s.nativeDraftWriteLocked||m.draftWriteLocked===true||!!s.pendingFill&&!keepPendingFill,
          nativeSendResultUnknown:sendResultUnknown,nativeControlSeq:Math.max(s.nativeControlSeq,m.controlSeq??0),
          attemptedQueryTurn:sameSession?s.attemptedQueryTurn:null,
          // Keep the last receipt intact; the UI waits for the Host's next
          // current-binding status instead of relabeling an old receipt.
          automation:retainAutomation||controlledSendAvailable&&s.automation?.mode==='locked'?s.automation:null,
          auto:retainAutomation&&m.observing&&!sendResultUnknown?s.auto:false,
          consented:retainAutomation&&!sendResultUnknown?s.consented:false,consentPending:retainAutomation&&!sendResultUnknown?s.consentPending:false,
          permission:m.observing,paused:m.observing?false:s.paused||m.observationPaused===true,
          pendingFill:keepPendingFill?s.pendingFill:null,
          ai:m.observing&&sameContext?s.ai:null,
          nativeReplyVersions:versions,
          nativeReplyReviewId:sameKey?s.nativeReplyReviewId:null,
          nativeHumanReplyReview:humanReview,
          chosen:sameKey?s.chosen:{},edits,
          fillAttempt:sameIdentity?s.fillAttempt:null,receiptSeen:sameIdentity?s.receiptSeen:[],
          editing:m.observing&&sameContext?previous.editing:null,
          orderSelected:b?.generation===n.generation?s.orderSelected:null,receipt:m.reason||(m.observing?'原生观察已更新':'原生观察已停止')};
      }
      if(m.status==='unknown'&&s.binding?.pid===m.binding.pid&&s.binding.windowId===m.binding.windowId)
        return note({...s,nativeDraftWriteLocked:true,pendingFill:null},'原生草稿 unknown · '+m.reason);
      const pending=s.pendingFill;
      if(!sameBinding(s.binding,m.binding)||!pending||!observed(s)||m.requestId!==pending.requestId)return s;
      if(a.receivedAt!==undefined&&pending.startedAt!==undefined&&a.receivedAt>=pending.startedAt+draftReceiptWaitMs)
        return expireNativeFill(s);
      if(m.status==='verified'&&m.draft!==pending.text)return s;
      const fingerprint=JSON.stringify(m);if(s.receiptSeen.includes(fingerprint))return s;
      const next=m.draft===undefined?s:changed(s,m.binding.customerId,t=>({...t,draft:m.draft!}));
      return note({...next,pendingFill:null,receiptSeen:[...s.receiptSeen,fingerprint]},'原生草稿 '+m.status+' · '+m.reason);
    }
    case 'NATIVE_AI_QUERY':{
      const r=a.request;
      if(!s.native||!observed(s)||!sameBinding(s.binding,r.binding)||
        !pendingCustomerTurn(s)||s.pendingFill||nativeQueryUnconfirmed(s)||s.ai?.status==='loading'||s.ai?.status==='timed-out'||
        !/^[A-Za-z0-9_-]{1,40}$/.test(r.requestId))return s;
      const turn=a.automatic?automaticQueryTurn(s):null;
      if(a.automatic&&!turn)return s;
      return {...s,attemptedQueryTurn:turn??s.attemptedQueryTurn,
        ai:{status:'loading',requestId:r.requestId,binding:r.binding,result:null,automatic:a.automatic===true,
          startedAt:a.startedAt,previousRequestId:a.automatic?undefined:s.ai?.result?.requestId},editing:null};
    }
    case 'NATIVE_AI_WAIT':{
      const ai=s.ai;
      if(ai?.status!=='loading'||ai.requestId!==a.requestId||!sameBinding(s.binding,ai.binding)||
        !observed(s)||!pendingCustomerTurn(s))return s;
      if(a.phase==='slow')return ai.slow?s:{...s,ai:{...ai,slow:true}};
      return expireNativeQuery(s,ai);
    }
    case 'NATIVE_FILL':{
      const r=a.request,attempt=JSON.stringify([r.binding,r.text,r.expectedDraft]);
      if(!sameBinding(s.binding,r.binding)||a.replyKey!==nativeReplyActionKey(s)||r.expectedDraft!==''||!canFillNativeDraft(s,r.text))return s;
      return {...stopAutomation(s,'paused','填入草稿 · 人工接管'),pendingFill:{...r,startedAt:a.startedAt},
        fillAttempt:attempt,receipt:'已请求原生填入 · 等待原生回执'};
    }
    case 'NATIVE_FILL_TIMEOUT':
      return s.pendingFill?.requestId===a.requestId?expireNativeFill(s):s;
    case 'NATIVE_FAILURE':return s.native?note({...stopAutomation(retireNativeReplies(stopNativeQuery(s)),'locked','原生桥不可用'),nativeObserving:false,
      nativeDraftWriteLocked:s.nativeDraftWriteLocked||!!s.pendingFill,pendingFill:null},'原生桥不可用 · 已停止操作'):s;
    case 'RESET': return {...createInitialState(),businessEpoch:s.businessEpoch+1,knowledgeImportEpoch:s.knowledgeImportEpoch+1,
      historyImportEpoch:s.historyImportEpoch+1};
    case 'TAB': return {...s,tab:a.tab,settingsOrigin:a.tab==='settings'?(s.tab==='settings'?s.settingsOrigin:s.tab):s.settingsOrigin,editing:null};
    case 'OPEN_PRODUCT':return effectiveEntities(s.business,s.storeId,'product').some(p=>p.id===a.id)?{...s,productSelected:a.id,tab:'products'}:s;
    case 'CLOSE_PRODUCT':return {...s,productSelected:null};
    case 'OPEN_IMAGE':return businessProducts(s).find(p=>p.id===a.productId)?.images.some(i=>i.id===a.imageId)?
      {...s,imageSelected:{productId:a.productId,imageId:a.imageId},tab:'images'}:s;
    case 'CLOSE_IMAGE':return {...s,imageSelected:null};
    case 'OPEN_ORDER':return businessOrders(s).some(o=>o.orderId===a.orderId)?
      {...s,orderSelected:a.orderId}:s;
    case 'CLOSE_ORDER':return {...s,orderSelected:null};
    case 'SET_THREAD':
      if (!isCustomerId(a.id)||a.id===s.threadId) return s;
      return {...s,threadId:a.id,editing:null,orderSelected:null};
    case 'SET_DRAFT': return changed(s,a.id,t=>({...t,draft:a.text.slice(0,4000)}));
    case 'RECEIVE':{
      if(a.id!==s.threadId||!a.text.trim())return s;
      const text=a.text.trim().slice(0,400),id='m'+(s.counter+1),current=currentThread(s);
      let next=changed(s,a.id,t=>({...t,messages:[...t.messages,{id,who:'customer',text}]}));
      next={...next,counter:s.counter+1,editing:null};
      if(!observed(next))return note(next,'收到模拟消息，观察已停止');
      if(next.auto&&next.consented&&!next.takeovers.includes(a.id)){
        const hit=matchKnowledge(text,next.knowledge,true);
        if(hit?.exact&&hit.k.eligible&&hit.k.enabled&&!hit.k.scope&&!risky.test(text)&&!current.draft.trim()){
          const answer='您好，'+hit.k.a,rid='r'+(next.counter+1);
          next=changed(next,a.id,t=>({...t,messages:[...t.messages,{id:rid,who:'agent',text:answer,replyTo:id}],sent:[...t.sent,id],draft:''}));
          const receipt=next.verify?'智能托管模拟发送 · 回读一致':'模拟已提交，但未启用回读，状态未确认 · 当前会话转人工';
          return notify(note({...next,counter:next.counter+1,
            takeovers:next.verify?next.takeovers:[...next.takeovers,a.id]},receipt),
            next.verify?'模拟自动回复已确认 · 非真实平台':'模拟已提交，回读未确认 · 已转人工');
        }
        return notify(note({...next,takeovers:[...next.takeovers,a.id]},'未精确命中、草稿被占用或有风险，当前会话转人工'),'已转人工 · 没有自动发送');
      }
      return notify(note(next,'客户新消息 · 等待人工处理'),'已收到模拟消息');
    }
    case 'FILL':{
      if(a.storeId!==undefined&&a.storeId!==s.storeId)return s;
      if(a.businessRevision!==undefined&&a.businessRevision!==s.business.revision)return s;
      if(!safeToFill(s,a.id,a.messageId)||!a.text.trim()) return note(s,'未填入：会话、授权或消息身份不匹配');
      const t=currentThread(s),draft=a.text.trim().slice(0,4000);
      if(t.draft&&t.draft!==draft&&!a.replace)return note(s,'已有未发送草稿，未覆盖');
      const next=changed(s,a.id,t=>({...t,draft}));
      if(currentThread(next).draft!==draft)return note(s,'草稿回读不一致，保持原草稿');
      return notify(note(next,'已填入并回读模拟草稿 · 未发送'),'已填入聊天草稿 · 未发送');
    }
    case 'SEND':{
      if(!safeToFill(s,a.id,a.messageId))return note(s,'未发送：会话变化、观察停止或已回复');
      const t=currentThread(s),message=t.draft.trim();if(!message)return note(s,'未发送：草稿为空');
      const rid='r'+(s.counter+1);
      const next=changed(s,a.id,t=>({...t,messages:[...t.messages,{id:rid,who:'agent',text:message,replyTo:a.messageId}],sent:[...t.sent,a.messageId],draft:''}));
      const receipt=s.verify?'人工模拟发送 · 回读一致':'模拟已提交，但未启用回读，状态未确认';
      return notify(note({...next,counter:s.counter+1},receipt),s.verify?'模拟发送已确认 · 非真实平台':'模拟已提交，回读未确认');
    }
    case 'REPLY_CHOICE':{
      const humanReview=a.id===nativeHumanReply.id?s.nativeHumanReplyReview:null;
      if(s.native&&(!observed(s)||!pendingCustomerTurn(s)||a.key!==latestKey(s)||!activeOptions(s).some(option=>option.id===a.id)||
        isRetiredReplyKey(s,a.key+':'+a.id)||
        (humanReview?.needsChoice&&a.replyKey!==nativeReplyActionKey(s,a.id))||
        (s.nativeReplyReviewId!==null&&a.reviewId!==s.nativeReplyReviewId)))return s;
      return {...s,chosen:{...s.chosen,[a.key]:a.id},editing:null,nativeReplyReviewId:null,
        nativeHumanReplyReview:humanReview?.needsChoice?{...humanReview,needsChoice:false}:s.nativeHumanReplyReview};
    }
    case 'REPLY_EDIT':
    case 'REPLY_TEXT':{
      if(s.native&&!canEditReplyKey(s,a.key,a.replyKey))return s;
      // Opening the editor takes ownership before AX or IME input arrives.
      const current=s.native&&a.key===activeReplyKey(s)&&s.ai?.status==='loading'?stopNativeQuery(s):s;
      const next=s.native&&a.key===activeReplyKey(s)?stopAutomation(current,'paused','人工编辑接管'):current;
      return a.type==='REPLY_EDIT'?{...next,editing:a.key}:{...next,edits:{...s.edits,[a.key]:a.text.slice(0,2000)}};
    }
    case 'SETTING':{
      if(s.native){
        if(a.key==='permission')return a.value===false?{...stopAutomation(retireNativeReplies(stopNativeQuery(s)),'revoked','已撤销授权'),
          permission:false,nativeObserving:false,nativeDraftWriteLocked:s.nativeDraftWriteLocked||!!s.pendingFill,pendingFill:null}:s;
        if(a.key==='paused')return {...(a.value===true?stopAutomation(retireNativeReplies(stopNativeQuery(s)),'paused','观察已暂停'):s),paused:a.value===true,
          nativeObserving:a.value===true?false:s.nativeObserving,
          nativeDraftWriteLocked:s.nativeDraftWriteLocked||!!s.pendingFill,pendingFill:null};
        if(a.key==='follow')return {...s,follow:a.value===true};
        if(a.key==='verify')return s;
      }
      if(a.key==='permission'){
        const on=a.value===true;
        return note({...s,permission:on,auto:on?s.auto:false,consentPending:false,orderSelected:on?s.orderSelected:null},on?'模拟授权已恢复':'模拟授权已撤销 · 停止观察');
      }
      if(a.key==='paused')return note({...s,paused:a.value===true},a.value===true?'已暂停观察':'已恢复观察');
      if(a.key==='follow')return note({...s,follow:a.value===true},a.value?'已启用模拟跟随':'已关闭模拟跟随');
      if(a.key==='verify')return note({...s,verify:a.value===true},a.value?'已开启回读验证':'已关闭回读验证');
      if(a.key==='nicknameMode')return {...s,nicknameMode:a.value==='region'?'region':'original'};
      return s;
    }
    case 'AUTOMATION_PAUSE':return s.native?stopAutomation(s,'paused','已请求暂停'):s;
    case 'AUTOMATION_RESUME':return s.native&&s.consented&&observed(s)&&!s.nativeSendResultUnknown&&!s.nativeDraftWriteLocked&&s.automation?.mode==='paused'&&
      !s.automation.deliveryPending&&sameBinding(s.binding,s.automation.binding)&&
      (s.automation.controlSeq??0)===s.nativeControlSeq?
      {...s,automation:{...s.automation,mode:'enabling',reason:'已请求恢复 · 等待 Host'},auto:false}:s;
    case 'AUTO_REQUEST':if(s.native)return observed(s)&&s.binding&&!s.consented&&!s.nativeSendResultUnknown&&!s.nativeDraftWriteLocked&&s.automation?.mode!=='locked'&&
      !s.automation?.deliveryPending&&(s.automation?.controlSeq??0)===s.nativeControlSeq?
      {...s,consentPending:true}:s;
      return !s.permission?s: s.consented?{...s,auto:true}:{...s,consentPending:true};
    case 'AUTO_CONFIRM':if(s.native)return observed(s)&&s.binding&&s.consentPending&&!s.nativeSendResultUnknown&&!s.nativeDraftWriteLocked&&s.automation?.mode!=='locked'?
      {...s,consented:true,consentPending:false,auto:false,automation:{type:'support.automationStatus',binding:s.binding,
        mode:'enabling',reason:'已明确同意 · 等待 Host',requests:0,queued:0,lastOutcome:null}}:s;
      return !s.permission||!s.consentPending?s:notify({...s,consented:true,auto:true,consentPending:false},'模拟自动回复已启用');
    case 'AUTO_CANCEL':return {...s,consentPending:false};
    case 'AUTO_DISABLE':if(s.native)return stopAutomation(s,'revoked','已撤权 · 重新启用须再次确认');
      return {...s,auto:false,consentPending:false};
    case 'TAKEOVER':{
      if(s.native)return stopAutomation(s,'paused','正在停止自动发送');
      const taken=s.takeovers.includes(s.threadId);
      if(!s.auto&&!taken)return s;
      return note({...s,takeovers:taken?s.takeovers.filter(id=>id!==s.threadId):[...s.takeovers,s.threadId]},
        taken?'已恢复当前会话托管，历史消息不会补发':'已接管当前会话：暂停自动发送');
    }
    case 'IMPORT_KNOWLEDGE':{
      if(s.native)return s;
      if(a.epoch!==s.knowledgeImportEpoch)return notify(s,'知识导入已取消：数据已重置');
      if(!a.entries.length||a.entries.length>100||s.knowledge.length+a.entries.length>150){
        return {...s,knowledgeImportError:'导入失败：单文件限 1–100 条，知识总数不能超过 150 条'};
      }
      // Commit against current state: concurrent File.text() completions share no IDs or stale quota.
      const nextId=Math.max(...s.knowledge.map(k=>Number(k.id.replace(/^k/,''))||0),0);
      const entries=a.entries.map((k,i)=>({...k,id:'k'+(nextId+i+1)}));
      return notify({...s,knowledge:[...s.knowledge,...entries],knowledgeImportError:''},`已导入 ${entries.length} 条知识`);
    }
    case 'IMPORT_HISTORY':{
      if(a.epoch!==s.historyImportEpoch)return notify(s,'客户历史导入已取消：档案已清空或重置');
      try{
        return notify({...s,history:mergeHistory(s.history,a.history),historyImportStatus:'已导入，可点击「提取本店线索」更新档案。'},
          '客户历史已导入 · 未上传');
      }catch(error){
        const message='导入失败：'+(error instanceof Error?error.message:'历史数据冲突');
        return notify({...s,historyImportStatus:message},message);
      }
    }
    case 'IMPORT_ERROR':{
      const current=a.kind==='knowledge'?s.knowledgeImportEpoch:s.historyImportEpoch;
      if(a.epoch!==current)return s;
      const message='导入失败：'+a.message;
      return a.kind==='knowledge'?{...s,knowledgeImportError:message}:notify({...s,historyImportStatus:message},message);
    }
    case 'EXTRACT_FACTS':return notify({...s,facts:extractFacts(s.history,s.facts)},'本地规则提取完成 · 待人工确认');
    case 'FACT_STATUS':return {...s,facts:s.facts.map(f=>f.id===a.id&&f.customerId===a.customerId?{...f,status:a.status}:f)};
    case 'CLEAR_PROFILE':return {...s,history:{...s.history,[a.customerId]:[]},facts:s.facts.filter(f=>f.customerId!==a.customerId),
      historyImportEpoch:s.historyImportEpoch+1,historyImportStatus:''};
    case 'CLEAR_LOG':return {...s,log:[],receipt:'操作记录已清空',offlineReceipt:null};
    case 'RECORD':return note(s,a.message);
    case 'TOAST':return notify(s,a.message);
    case 'HIDE_TOAST':return s.toast?.id===a.id?{...s,toast:null}:s;
    default:return s;
  }
}
type WorkbenchContext={state:AppState;dispatch:React.Dispatch<Action>;fillNative:(text:string)=>void;
  copyNativeReply:(binding:Binding,text:string,label:string)=>void;queryNative:()=>void;workspace:BusinessWorkspace};
const Context=createContext<WorkbenchContext|null>(null);
export function WorkbenchProvider({children}:{children:React.ReactNode}) {
  const [bridge]=React.useState(desktopBridge);
  const [state,reduce]=useReducer(reducer,!!bridge,createInitialState);
  const sent=useRef(new Set<string>()),aiSent=useRef(new Set<string>()),sequence=useRef(0);
  const automaticQueryWindow=useRef<number|null>(null);
  const pendingCopy=useRef<{requestId:string;binding:Binding;replyKey:string;label:string}|null>(null);
  const latestState=useRef(state);
  latestState.current=state;
  const apply=useCallback((action:Action)=>{
    const previous=latestState.current,next=reduceAction(previous,action),request=automationCommand(previous,action,next);
    latestState.current=request?{...next,nativeControlSeq:Math.max(next.nativeControlSeq,request.controlSeq)}:next;
    reduce(action);
    if(bridge&&request&&!postNative(bridge,request)){
      latestState.current=reducer(latestState.current,{type:'NATIVE_FAILURE'});
      reduce({type:'NATIVE_FAILURE'});
    }
  },[bridge]);
  const dispatch=useCallback<React.Dispatch<Action>>((action)=>{
    if(bridge&&action.type==='SETTING'&&['permission','paused','follow'].includes(action.key)){
      if(action.key==='permission'&&action.value!==false)return;
      const request:SettingsRequest=action.key==='permission'?{type:'support.settings',permission:false}:
        action.key==='paused'?{type:'support.settings',paused:action.value===true}:{type:'support.settings',follow:action.value===true};
      apply(action);
      if(!postNative(bridge,request))apply({type:'NATIVE_FAILURE'});
      return;
    }
    // Old editor events must not cancel a query for the next customer turn.
    const current=latestState.current;
    if(bridge&&(action.type==='REPLY_TEXT'||action.type==='REPLY_EDIT'&&action.key!==null)&&
      action.key===activeReplyKey(current)&&canEditReplyKey(current,action.key,action.replyKey)&&
      (!current.nativeQueryAvailable||current.ai?.status==='loading')){
      const requestId=current.nativeQueryAvailable?current.ai?.requestId:undefined;
      if(!postNative(bridge,{type:'support.aiCancel',requestId})){apply({type:'NATIVE_FAILURE'});return;}
    }
    apply(action);
  },[bridge,apply]);
  useEffect(()=>{
    if(!bridge)return;
    return connectNative(bridge,message=>{
      if(message.type==='support.copyResult'){
        const request=pendingCopy.current;
        if(!request||request.requestId!==message.requestId||!sameBinding(request.binding,message.binding))return;
        pendingCopy.current=null;
        if(!canCopyNativeReply(latestState.current,message.binding,request.replyKey))return;
        apply({type:'TOAST',message:message.status==='copied'?request.label+'已复制，可手动粘贴。':message.status==='refused'?
          '未复制：请核对当前聊天和待答消息':message.status==='unknown'?'未能确认复制结果，请先检查剪贴板。':'复制失败，请重试。'});
        return;
      }
      apply({type:'NATIVE_MESSAGE',message,receivedAt:performance.now()});
    },()=>apply({type:'NATIVE_FAILURE'}));
  },[bridge,apply]);
  useEffect(()=>{
    const pending=state.pendingFill;
    if(!bridge||!pending||latestState.current.pendingFill?.requestId!==pending.requestId)return;
    const {startedAt,...request}=pending;
    const remaining=startedAt===undefined?draftReceiptWaitMs:draftReceiptWaitMs-(performance.now()-startedAt);
    const expire=()=>apply({type:'NATIVE_FILL_TIMEOUT',requestId:request.requestId});
    if(remaining<=0){expire();return;}
    if(!sent.current.has(request.requestId)){
      sent.current.add(request.requestId);
      if(!postNative(bridge,request)){apply({type:'NATIVE_FAILURE'});return;}
    }
    const expiry=setTimeout(expire,remaining);
    return ()=>clearTimeout(expiry);
  },[bridge,state.pendingFill,apply]);
  useEffect(()=>{
    const ai=state.ai;
    if(!bridge||!ai||ai.status!=='loading'||latestState.current.ai?.requestId!==ai.requestId||
      aiSent.current.has(ai.requestId))return;
    aiSent.current.add(ai.requestId);
    if(!postNative(bridge,{type:'support.aiQuery',requestId:ai.requestId,binding:ai.binding,
      automatic:ai.automatic===true,previousRequestId:ai.previousRequestId}))
      apply({type:'NATIVE_FAILURE'});
  },[bridge,state.ai,apply]);
  const pendingAiId=state.ai?.status==='loading'?state.ai.requestId:null;
  const pendingAiStart=state.ai?.status==='loading'?state.ai.startedAt:undefined;
  useEffect(()=>{
    if(!bridge||!pendingAiId||pendingAiStart===undefined)return;
    const remaining=(duration:number)=>Math.max(0,pendingAiStart+duration-performance.now());
    const slow=setTimeout(()=>apply({type:'NATIVE_AI_WAIT',requestId:pendingAiId,phase:'slow'}),remaining(querySlowMs));
    // The UI deadline includes Host scheduling, HTTP, and final readback.
    const expiry=setTimeout(()=>apply({type:'NATIVE_AI_WAIT',requestId:pendingAiId,phase:'timed-out'}),remaining(queryWaitMs));
    return ()=>{clearTimeout(slow);clearTimeout(expiry);};
  },[bridge,pendingAiId,pendingAiStart,apply]);
  // Effects run after React commits the DOM. This is render telemetry, not external readback.
  useEffect(()=>{
    if(!bridge||!state.binding)return;
    postNative(bridge,{type:'support.rendered',revision:state.revision,binding:state.binding,tab:state.tab,
      latestText:latestCustomerMessage(currentThread(state))?.text||'',replyText:activeReplyText(state),
      draft:currentThread(state).draft,receipt:state.receipt});
  },[bridge,state]);
  const fillNative=useCallback((text:string)=>{
    if(!state.binding)return;
    apply({type:'NATIVE_FILL',replyKey:nativeReplyActionKey(state),startedAt:performance.now(),request:{type:'support.fillDraft',requestId:'fill-'+Date.now()+'-'+(++sequence.current),
      binding:state.binding,text:text.trim(),expectedDraft:currentThread(state).draft}});
  },[state,apply]);
  const replyKey=nativeReplyActionKey(state);
  const copyNativeReply=useCallback((binding:Binding,text:string,label:string)=>{
    if(!bridge||!canCopyNativeReply(latestState.current,binding,replyKey)||!text.trim()||text.length>nativeCopyTextLimit)return;
    const requestId='copy-'+Date.now()+'-'+(++sequence.current);
    pendingCopy.current={requestId,binding,replyKey,label};
    if(!postNative(bridge,{type:'support.copyReply',requestId,binding,text})){
      pendingCopy.current=null;
      apply({type:'TOAST',message:'无法连接聊天窗口，未复制。'});
    }
  },[bridge,apply,replyKey]);
  const startQuery=useCallback((binding:Binding,automatic:boolean)=>{
    apply({type:'NATIVE_AI_QUERY',request:{type:'support.aiQuery',
      requestId:'ai-'+Date.now()+'-'+(++sequence.current),binding,automatic},automatic,startedAt:performance.now()});
  },[apply]);
  const autoTurn=bridge?automaticQueryTurn(state):null;
  useEffect(()=>{
    if(!autoTurn){automaticQueryWindow.current=null;return;}
    const now=performance.now();
    const started=automaticQueryWindow.current??now;
    automaticQueryWindow.current=started;
    // Wait for a quiet period, with a cap for a stream of adjacent messages.
    const timer=setTimeout(()=>{
      const current=latestState.current;
      if(current.binding&&automaticQueryTurn(current)===autoTurn)startQuery(current.binding,true);
    },Math.min(350,Math.max(0,started+1200-now)));
    return ()=>clearTimeout(timer);
  },[autoTurn,startQuery]);
  const queryNative=useCallback(()=>{
    const current=latestState.current;
    if(current.binding&&canRecheckKnowledge(current))startQuery(current.binding,false);
  },[startQuery]);
  const workspace=useBusinessWorkspace(state,dispatch);
  const context={state,dispatch,fillNative,copyNativeReply,queryNative,workspace};
  return <Context.Provider value={context}>{children}</Context.Provider>;
}
export function useWorkbench():WorkbenchContext{
  const context=useContext(Context);
  if(!context)throw Error('WorkbenchProvider is missing');
  return context;
}
export function useActiveContext(){
  const {state,dispatch}=useWorkbench(),thread=currentThread(state),message=latestCustomerMessage(thread);
  return {state,dispatch,thread,message,active:observed(state),id:state.threadId};
}
