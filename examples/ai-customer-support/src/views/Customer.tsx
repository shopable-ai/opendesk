import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import { useWorkbench } from '../state';
import { parseCustomerProfile, profileForConversation, profileKey, readCustomerProfile, shopCustomers,
  type CustomerProfile, type ProfileEntry } from '../domain/customer-profile';
import { PanelScroll } from '../components/Common';
import { openLinkedProfile, rememberProfileLink, savedProfileLink, supportsProfileDrop, supportsProfilePicker,
  type ProfileFileLink } from '../domain/profile-file-link';
import { CustomerCrmSummary } from './CustomerCrmSummary';
import { CustomerMarkdown, ProfileFilePicker, type ReadResult } from './CustomerMarkdown';
import flagshipFirst from '../../fixtures/customer-profiles/store-demo/demo+t1.md';
import flagshipSecond from '../../fixtures/customer-profiles/store-demo/demo+t2.md';
import outletFirst from '../../fixtures/customer-profiles/store-outlet/demo+t1.md';

type FileProfile={data:CustomerProfile; filename:string; readAt:string};
const sampleFiles=new Map([
  [profileKey({storeId:'store-demo',sourceId:'demo',customerId:'t1'}),flagshipFirst],
  [profileKey({storeId:'store-demo',sourceId:'demo',customerId:'t2'}),flagshipSecond],
  [profileKey({storeId:'store-outlet',sourceId:'demo',customerId:'t1'}),outletFirst]
]);
const emptyProfile:CustomerProfile={preferences:[],contacts:[]};

export function CustomerView(){
  const {state}=useWorkbench();
  return state.native?<PanelScroll className="profile-scroll">
    <section className="profile-card" aria-label="客户档案">
      <h2>当前会话暂无档案</h2>
      <p>当前桌面演示尚未把原生会话与店铺客户关联。可在离线预览中体验本地档案维护。</p>
    </section>
  </PanelScroll>:<LocalProfiles/>;
}

function LocalProfiles(){
  const {state}=useWorkbench();
  const [directory,setDirectory]=useState(false);
  const [selectedKey,setSelectedKey]=useState<string|null>(null);
  const [query,setQuery]=useState('');
  const [lastThread,setLastThread]=useState(state.threadId);
  const [lastEpoch,setLastEpoch]=useState(state.businessEpoch);
  const [lastTab,setLastTab]=useState(state.tab);
  const [files,setFiles]=useState(new Map<string,FileProfile>());
  const [links,setLinks]=useState(new Map<string,ProfileFileLink|null>());
  const [feedback,setFeedback]=useState<ReadResult>();
  const [maintenanceOpen,setMaintenanceOpen]=useState(false);
  const [reading,setReading]=useState(false);
  const request=useRef(0);
  const back=useRef<HTMLButtonElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const lastRow=useRef<{key:string;top:number}|null>(null);
  const restoreFocus=useRef(false);

  if(lastThread!==state.threadId||lastEpoch!==state.businessEpoch){
    setLastThread(state.threadId);setLastEpoch(state.businessEpoch);
    setDirectory(false);setSelectedKey(null);setMaintenanceOpen(false);setFeedback(undefined);setReading(false);
  }
  if(lastTab!==state.tab){
    setLastTab(state.tab);setReading(false);setMaintenanceOpen(false);
  }
  const customers=shopCustomers(state.business,state.storeId);
  const storeName=state.business.stores.find(store=>store.id===state.storeId)?.name??state.storeId;
  const current=profileForConversation(customers,state.threadId);
  const customer=selectedKey?customers.find(item=>profileKey(item)===selectedKey):current;
  const identity=customer?profileKey(customer):'';
  const loaded=files.get(identity);
  const link=links.get(identity);
  // Preview fixtures are tied to the original CRM identity and never follow a replaced slot.
  const sample=sampleFiles.get(identity);
  const profile=loaded?.data??(sample&&customer?parseCustomerProfile(sample,customer):emptyProfile);
  const conversation=customer&&current&&profileKey(current)===identity?
    state.threads.find(thread=>thread.id===state.threadId)?.name:undefined;

  useLayoutEffect(()=>{
    return ()=>{request.current++;};
  },[identity,directory,state.businessEpoch,state.threadId,state.tab]);

  useEffect(()=>{
    if(!identity||(!supportsProfileDrop&&!supportsProfilePicker))return;
    let active=true;
    void savedProfileLink(identity).then(value=>{
      if(active&&value)setLinks(previous=>previous.has(identity)?previous:new Map(previous).set(identity,value));
    },()=>{});
    return ()=>{active=false;};
  },[identity]);

  useLayoutEffect(()=>{
    if(scroll.current)scroll.current.scrollTop=directory?lastRow.current?.top??0:0;
    if(!restoreFocus.current)return;
    restoreFocus.current=false;
    const row=Array.from(scroll.current?.querySelectorAll<HTMLButtonElement>('button[data-profile-key]')??[])
      .find(button=>button.dataset.profileKey===lastRow.current?.key);
    (directory?row??search.current:back.current)?.focus({preventScroll:true});
  },[directory,identity]);

  function navigate(key?:string|null){
    restoreFocus.current=true;
    if(key&&directory)lastRow.current={key,top:scroll.current?.scrollTop??0};
    setDirectory(key===undefined);setSelectedKey(key??null);
    setMaintenanceOpen(false);setFeedback(undefined);setReading(false);
  }

  async function read(file:File):Promise<ReadResult>{
    if(!customer)return {error:true,message:'请先选择客户。'};
    const attempt=++request.current;
    setReading(true);
    setFeedback(undefined);
    const stale={error:true,message:'读取已取消。请按当前店铺和客户重新选择。'};
    let result:ReadResult;
    try{
      const data=await readCustomerProfile(file,customer);
      if(attempt!==request.current)return stale;
      setFiles(previous=>new Map(previous).set(identity,{
        data,filename:file.name,readAt:new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
      }));
      result={message:'已读取 '+file.name+'。'};
    }catch(error){
      if(attempt!==request.current)return stale;
      result={error:true,message:'读取未通过。'+(error instanceof Error?error.message:'请检查文件后再试。')+
        (loaded?' 仍显示上次读取的档案。':'')};
    }
    setReading(false);setFeedback(result);
    return result;
  }

  async function reloadLink():Promise<ReadResult>{
    if(!link)return {error:true,message:'请先关联原文件。'};
    const attempt=++request.current;
    setReading(true);setFeedback(undefined);
    const stale={error:true,message:'读取已取消。请按当前店铺和客户重新选择。'};
    try{
      const file=await openLinkedProfile(link);
      return attempt===request.current?read(file):stale;
    }catch{
      if(attempt!==request.current)return stale;
      const result={error:true,message:'无法读取已关联的 '+link.name+'。请允许读取、恢复原文件，或断开关联后重新选择。'};
      setReading(false);setFeedback(result);
      return result;
    }
  }

  async function attachLink(acquire:()=>Promise<ProfileFileLink|undefined>):Promise<ReadResult>{
    const attempt=++request.current;
    try{
      const selected=await acquire();
      if(!selected)return {message:'请选择一个 Markdown 文件。'};
      const file=await selected.getFile();
      if(attempt!==request.current)return {error:true,message:'客户已切换，文件未关联。'};
      const result=await read(file);
      if(result.error)return result;
      setLinks(previous=>new Map(previous).set(identity,selected));
      try{await rememberProfileLink(identity,selected);}
      catch{return {message:'已关联 '+file.name+'。浏览器未能记住关联，当前页面内仍可重读。'};}
      return {message:'已关联 '+file.name+'。外部保存后可直接重读原文件。'};
    }catch(error){
      return {message:error instanceof DOMException&&error.name==='AbortError'?
        '已取消关联。':'无法关联这个文件。仍可用「读取档案」选择本地文件。'};
    }
  }

  async function unlink():Promise<ReadResult>{
    setLinks(previous=>new Map(previous).set(identity,null));
    try{await rememberProfileLink(identity,undefined);}
    catch{return {error:true,message:'当前页面已断开。浏览器未能移除记住的关联。'};}
    return {message:'已断开关联。可以重新选择档案。'};
  }

  const term=query.trim().toLowerCase();
  const matches=customers.filter(item=>[item.name,item.customerId,item.sourceId].some(value=>value.toLowerCase().includes(term)));
  return <PanelScroll className="profile-scroll" scrollRef={scroll}>
    {directory?<section aria-label="客户档案列表">
      <div className="profile-directory-toolbar">
        <label className="profile-directory-search"><Search size={15} aria-hidden="true"/>
          <input ref={search} type="search" value={query} onChange={event=>setQuery(event.target.value)}
            aria-label="搜索客户姓名或编号" placeholder="搜索客户姓名或编号"/>
        </label>
      </div>
      <p className="profile-directory-count" role="status">{storeName} · {matches.length} 位客户</p>
      {matches.length?matches.map(item=>{
        const key=profileKey(item),isCurrent=current&&profileKey(current)===key;
        return <button type="button" className="profile-directory-row" key={key} data-profile-key={key} onClick={()=>navigate(key)}>
          <span className="profile-directory-avatar" aria-hidden="true">{Array.from(item.name)[0]}</span>
          <span className="profile-directory-main">
            <strong>{item.name}</strong>{isCurrent&&<span className="profile-directory-current">当前会话</span>}
            <span className="profile-directory-sub">{storeName} · 客户号 {item.customerId} · 来源 {item.sourceId}</span>
          </span>
          <span className="profile-directory-arrow" aria-hidden="true">›</span>
        </button>;
      }):<p className="profile-muted">本店没有匹配的客户。</p>}
    </section>:<section aria-label="客户档案详情">
      <nav className="profile-nav" aria-label="档案导航">
        <button ref={back} type="button" className="profile-nav-back" onClick={()=>navigate()}>
          <ArrowLeft size={15} aria-hidden="true"/>客户列表
        </button>
        {current&&identity!==profileKey(current)&&<button type="button" className="profile-nav-link" onClick={()=>navigate(null)}>返回当前会话</button>}
      </nav>
      {customer?<div key={identity}>
        <CustomerCrmSummary customer={customer} storeName={storeName} conversation={conversation}/>
        <div className="profile-controls profile-file-actions">
          {link?<button type="button" className="profile-button" aria-disabled={reading}
            onClick={()=>{if(!reading)void reloadLink();}}>{loaded?'重新读取原文件':'读取原文件'}</button>:
            <ProfileFilePicker label={loaded?'重新读取':'读取档案'} onRead={read} busy={reading} onCancel={()=>setFeedback({
            message:loaded?'已取消。仍显示上次读取的档案。':'已取消读取。'
          })}/>}
          <button type="button" className="profile-button" aria-haspopup="dialog" onClick={()=>setMaintenanceOpen(true)}>
            维护文件
          </button>
        </div>
        <p className="profile-file-status">
          {loaded?<><strong>{loaded.filename}</strong> · 上次读取 {loaded.readAt}</>:link?<>已关联 <strong>{link.name}</strong>。请选择读取原文件。</>:
            sample?'当前显示示例档案。':'尚未读取这位客户的文件。可在「维护文件」下载模板。'}
        </p>
        {(!maintenanceOpen||reading)&&<p role={!reading&&feedback?.error?'alert':'status'}
          className={'profile-feedback'+(feedback?.message.startsWith('已读取 ')?' profile-read-confirmation':'')}>
          {reading?'正在读取文件…':feedback?.message}
        </p>}
        <section className="profile-card" aria-labelledby="profile-preferences">
          <h3 id="profile-preferences">客户偏好</h3>
          {profile.preferences.length?<ProfileEntries entries={profile.preferences}/>:<p className="profile-muted">暂无已记录的偏好。</p>}
        </section>
        <section className="profile-card" aria-labelledby="profile-contacts">
          <h3 id="profile-contacts">重要沟通</h3>
          {profile.contacts.length?<ProfileEntries entries={profile.contacts.slice(0,2)}/>:<p className="profile-muted">暂无沟通摘记。</p>}
          {profile.contacts.length>2&&<details className="profile-more"><summary>更早的沟通（{profile.contacts.length-2} 条）</summary>
            <ProfileEntries entries={profile.contacts.slice(2)}/>
          </details>}
        </section>
        {maintenanceOpen&&<CustomerMarkdown customer={customer} storeName={storeName} filename={loaded?.filename}
          onRead={read} linkName={link?.name} onReload={link?reloadLink:undefined} onAttach={attachLink} onUnlink={unlink}
          onClose={()=>setMaintenanceOpen(false)}/>}
      </div>:<section className="profile-card">
        <h2>当前会话暂无档案</h2>
        <p>请从客户列表选择客户。可在设置的业务资料中核对会话关联。</p>
      </section>}
    </section>}
  </PanelScroll>;
}

function ProfileEntries({entries}:{entries:ProfileEntry[]}){
  return <ul className="profile-entries">{entries.map(entry=><li key={JSON.stringify([entry.date,entry.source,entry.text])}>
    <span>{entry.text}</span>
    <div className="profile-entry-source">
      <small><time dateTime={entry.date}>{entry.date}</time> · {entry.source}</small>
      {entry.quote&&<details>
        <summary aria-label={'查看原话 '+entry.source}>查看原话</summary>
        <blockquote className="profile-quote">{entry.quote}</blockquote>
      </details>}
    </div>
  </li>)}</ul>;
}
