import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { useWorkbench, useActiveContext, type Tab } from '../state';
import { type Product, productArt } from '../domain/catalog';
import { effectiveEntities } from '../domain/business';

export function IconButton({icon:Icon,title,onClick,disabled,className='tool'}:{
  icon:LucideIcon;title:string;onClick:()=>void;disabled?:boolean;className?:string
}) {
  return <button className={className} title={title} aria-label={title} disabled={disabled} onClick={onClick} type="button"><Icon size={16} strokeWidth={1.8}/></button>;
}
export function ProductImage({product,index=0,className=''}:{product:Product;index?:number;className?:string}){
  const {state}=useWorkbench();
  const asset=effectiveEntities(state.business,state.storeId,'image').find(e=>{
    const data=e.data as {productId:string;imageId:string};
    return data.productId===product.id&&data.imageId===product.images[index]?.id;
  });
  const url=(asset?.data as {dataUrl?:string|null}|undefined)?.dataUrl;
  return <img className={className} src={url||productArt(product,index)} alt={product.name+' · '+(product.images[index]?.label||'无关联图片')+(url?'（本地资料，待核实）':'（演示 SVG 示意）')} loading="lazy"/>;
}
export async function copyText(value:string, container:HTMLElement=document.body){
  try{
    if(navigator.clipboard?.writeText){
      await navigator.clipboard.writeText(value);
      return true;
    }
  }catch{ /* file:// or clipboard permission denied: try an in-page copy */ }
  if(!container.isConnected)return false;
  const previousFocus=document.activeElement;
  const field=document.createElement('textarea');
  field.value=value;
  field.readOnly=true;
  field.style.cssText='position:fixed;left:-9999px;top:-9999px;opacity:0';
  container.appendChild(field);
  field.select();
  try{return document.execCommand('copy');}
  catch{return false;}
  finally{
    field.remove();
    if(previousFocus instanceof HTMLElement&&document.activeElement===document.body)previousFocus.focus({preventScroll:true});
  }
}
export function useCopy(){
  const {dispatch}=useActiveContext();
  return async (value:string,label:string)=>{
    const copied=await copyText(value);
    dispatch({type:'TOAST',message:copied?label+'已复制':'复制失败：请手动选择文字'});
  };
}
export function useFillDraft(businessScoped=false){
  const {fillNative}=useWorkbench();
  const {state,dispatch,thread,message,active}=useActiveContext();
  return (value:string)=>{
    if(businessScoped&&state.native){dispatch({type:'TOAST',message:'当前原生会话没有店铺绑定，业务资料仅供浏览'});return;}
    if(!active||!message||thread.sent.includes(message.id)||!value.trim()){
      dispatch({type:'RECORD',message:'未填入：身份、消息或观察状态不满足条件'});return;
    }
    if(state.native){fillNative(value);return;}
    const replace=Boolean(thread.draft&&thread.draft!==value);
    if(replace&&!window.confirm('当前聊天已有未发送草稿，确定替换吗？'))return;
    dispatch({type:'FILL',id:state.threadId,messageId:message.id,text:value,replace,storeId:state.storeId,
      ...(businessScoped?{businessRevision:state.business.revision}:{})});
  };
}
export function Empty({children}:{children:React.ReactNode}){
  return <p className="product-empty">{children}</p>;
}
export function SearchField({value,onChange,placeholder,label}:{value:string;onChange:(value:string)=>void;placeholder:string;label:string}){
  return <label className="product-searchbox"><span aria-hidden="true">⌕</span>
    <input type="search" value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={label}/></label>;
}
export function PanelScroll({children,id,className='',scrollRef}:{children:React.ReactNode;id?:string;className?:string;scrollRef?:React.Ref<HTMLDivElement>}){
  return <div className={'scroll '+className} id={id} ref={scrollRef}>{children}</div>;
}
export function PanelView({id,active,children}:{id:Tab|'settings';active:boolean;children:React.ReactNode}){
  return <section id={'odiv-'+id} className={'view'+(active?' on':'')} role={id==='settings'?'region':'tabpanel'}
    aria-label={id==='settings'?'设置':undefined} aria-labelledby={id==='settings'?undefined:'odiv-tab-'+id} hidden={!active}>{children}</section>;
}
