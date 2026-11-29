import React from 'react';
import type { ShopCustomer } from '../domain/customer-profile';

export function CustomerCrmSummary({customer,storeName,conversation}:{
  customer:ShopCustomer; storeName:string; conversation?:string;
}){
  return <header className="profile-identity">
    <div className="profile-avatar" aria-hidden="true">{Array.from(customer.name)[0]}</div>
    <div className="profile-who" data-customer-id={customer.customerId}>
      <h2>{customer.name}</h2>
      <p>{storeName} · 客户号 {customer.customerId} · 来源 {customer.sourceId}</p>
      {conversation&&<p>当前会话{conversation!==customer.name?' · '+conversation:''}</p>}
    </div>
  </header>;
}
