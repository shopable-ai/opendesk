import React, { useLayoutEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { profileFilename, profileTemplate, type ShopCustomer } from '../domain/customer-profile';
import { chooseProfileLink, droppedProfileLink, supportsProfileDrop, supportsProfilePicker,
  type ProfileFileLink } from '../domain/profile-file-link';

export type ReadResult = {message:string; error?:boolean};
type ReadFile = (file:File)=>Promise<ReadResult>;
type ReloadLink = ()=>Promise<ReadResult>;

export function ProfileFilePicker({label,onRead,onCancel,busy=false}:{
  label:string; onRead:(file:File)=>Promise<unknown>; onCancel?:()=>void; busy?:boolean;
}){
  const input=useRef<HTMLInputElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    const element=input.current;
    if(!element)return;
    function cancel(){
      trigger.current?.focus({preventScroll:true});
      onCancel?.();
    }
    element.addEventListener('cancel',cancel);
    return ()=>element.removeEventListener('cancel',cancel);
  },[onCancel]);
  return <>
    <button ref={trigger} type="button" className="profile-button" aria-disabled={busy}
      onClick={()=>{if(!busy)input.current?.click();}}>{label}</button>
    <input ref={input} type="file" accept=".md,text/markdown" aria-label={label+'（.md）'} hidden
      onChange={event=>{
        const file=event.target.files?.[0];
        event.target.value='';
        if(file)void onRead(file);
      }}/>
  </>;
}

export function CustomerMarkdown({customer,storeName,filename,linkName,onRead,onReload,onAttach,onUnlink,onClose}:{
  customer:ShopCustomer;storeName:string;filename?:string;onRead:ReadFile;onClose:()=>void;
  linkName?:string; onReload?:ReloadLink;
  onAttach:(acquire:()=>Promise<ProfileFileLink|undefined>)=>Promise<ReadResult>; onUnlink:()=>Promise<ReadResult>;
}){
  const [result,setResult]=useState<ReadResult>();
  const [busy,setBusy]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const suggested=profileFilename(customer);
  useLayoutEffect(()=>{
    const focus=document.activeElement;
    dialog.current?.showModal();
    return ()=>{if(focus instanceof HTMLElement&&focus.isConnected)focus.focus({preventScroll:true});};
  },[]);
  async function perform(action:()=>Promise<ReadResult>){
    setBusy(true);
    try{setResult(await action());}
    finally{setBusy(false);}
  }
  function download(){
    const url=URL.createObjectURL(new Blob([profileTemplate(customer)],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;
    link.download=suggested;
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    setResult({message:'模板已交给浏览器下载。请在本地编辑器中保存。'});
  }
  return <dialog ref={dialog} className="profile-dialog" aria-labelledby="profile-dialog-title" onClose={onClose}>
    <header className="profile-dialog-header">
      <div>
        <h3 id="profile-dialog-title">维护文件</h3>
        <p>{customer.name} · {storeName} · 客户号 {customer.customerId} · 来源 {customer.sourceId}</p>
      </div>
      <button type="button" className="profile-icon" aria-label="关闭" onClick={()=>dialog.current?.close()}><X size={18} aria-hidden="true"/></button>
    </header>
      <ol className="profile-steps">
        <li>{filename?<>用本地 Markdown 编辑器打开原文件 <strong>{filename}</strong>。</>:
          <>已有档案就打开原文件。首次建档请下载模板，保存到本店的档案目录。</>}</li>
        <li>按模板修改需要保留的偏好或沟通要点，保存这份 .md 文件。</li>
        <li>{onReload?'直接重读关联的原文件，核对页面有没有更新。':'选中刚保存的文件，核对页面有没有更新。'}</li>
      </ol>
      <div className="profile-controls">
        {!filename&&<button type="button" className="profile-button" onClick={download}>
          <Download size={15} aria-hidden="true"/>下载空白模板
        </button>}
        {onReload?<button type="button" className="profile-button" aria-disabled={busy}
          onClick={()=>{if(!busy)void perform(()=>onReload());}}>保存后重读原文件</button>:
          <ProfileFilePicker label="保存后重新读取" busy={busy} onRead={file=>perform(()=>onRead(file))}
            onCancel={()=>setResult({message:'已取消。仍显示上次读取的结果。'})}/>}
      </div>
      {linkName?<p className="profile-controls">
        <span className="profile-muted">已关联 {linkName}</span>
        <button type="button" className="profile-nav-link" aria-disabled={busy}
          onClick={()=>{if(!busy)void perform(onUnlink);}}>断开文件关联</button>
      </p>:(supportsProfilePicker||supportsProfileDrop)&&<details className="profile-more profile-file-link">
        <summary>关联原文件，方便下次重读</summary>
        <p className="profile-muted">只读取这一个文件。浏览器会记住关联，重开时可能请你重新授权。</p>
        {supportsProfilePicker&&<button type="button" className="profile-button" aria-disabled={busy}
          onClick={()=>{if(!busy)void perform(()=>onAttach(chooseProfileLink));}}>选择要关联的文件</button>}
        {supportsProfileDrop&&<div className="profile-file-drop" onDragOver={event=>event.preventDefault()}
          onDrop={event=>{
            event.preventDefault();
            if(busy||event.dataTransfer.items.length!==1)return;
            const selected=droppedProfileLink(event.dataTransfer.items[0]);
            void perform(()=>onAttach(()=>selected));
          }}>也可将原 Markdown 文件拖到这里</div>}
      </details>}
      <p role={result?.error?'alert':'status'} className="profile-feedback">{busy?'正在处理文件…':result?.message}</p>
  </dialog>;
}
