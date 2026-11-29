import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');

async function load(path) {
  const { outputFiles } = await build({
    entryPoints: [resolve(root, path)], bundle: true, write: false, platform: 'node',
    format: 'cjs', target: 'node22', logLevel: 'silent',
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

const { applyBusinessImport, createBusinessState, previewBusinessImport } = await load('src/domain/business.ts');
const { parseCustomerProfile, profileFilename, profileForConversation,
  profileKey, profileTemplate, readCustomerProfile, shopCustomers } = await load('src/domain/customer-profile.ts');
const inFlagship = { storeId:'store-demo', sourceId:'demo', customerId:'t1' };
const sameShop = { ...inFlagship, customerId:'t2' };
const sameNumber = { ...inFlagship, storeId:'store-outlet' };
const fixture = await readFile(resolve(root,'fixtures/customer-profiles/store-demo/demo+t1.md'),'utf8');

test('shop and source form a stable identity across same names and reused conversation slots',()=>{
  const original=createBusinessState();
  const inShop=shopCustomers(original,inFlagship.storeId);
  const inOtherShop=shopCustomers(original,sameNumber.storeId);
  assert.equal(profileKey(profileForConversation(inShop,'t1')),profileKey(inFlagship));
  assert.equal(profileKey(profileForConversation(inOtherShop,'t1')),profileKey(sameNumber));
  const other={...inShop[0], sourceId:'replacement', name:inShop[0].name};
  assert.equal(profileForConversation([...inShop,other],'t1'),undefined);
  const rebound=profileForConversation(inShop.map(item=>item.conversationId==='t1'?other:item),'t1');
  assert.notEqual(profileKey(rebound),profileKey(inFlagship));
  assert.throws(()=>parseCustomerProfile(fixture,rebound),/来源不符/);
  assert.notEqual(profileFilename({...inFlagship,customerId:'A'}),profileFilename({...inFlagship,customerId:'a'}));
  assert.notEqual(profileFilename({...inFlagship,sourceId:'a/b',customerId:'c'}),profileFilename({...inFlagship,sourceId:'a',customerId:'b/c'}));
});

test('public CRM import still rejects duplicate conversation mappings atomically',()=>{
  const business=createBusinessState();
  const beforeImport=structuredClone(business);
  function customer(id){
    return {kind:'customer',storeId:'store-outlet',sourceId:'crm-fixture',id,version:1,updatedAt:'2026-11-19T00:00:00.000Z',
      deleted:false,data:{conversationId:'t2',name:'王小明',tags:[],notes:''}};
  }
  const first=customer('first'),second=customer('second');
  const snapshot={schemaVersion:1,storeId:'store-outlet',sourceId:'crm-fixture',previousCursor:null,cursor:'crm-page-1',records:[first]};
  const valid=previewBusinessImport(business,snapshot);
  const duplicate={...snapshot,records:[first,second]};
  assert.throws(()=>previewBusinessImport(business,duplicate),/duplicate conversation mapping/);
  assert.throws(()=>applyBusinessImport(business,{...valid,snapshot:duplicate,added:2}),/duplicate conversation mapping/);
  assert.deepEqual(business,beforeImport);
});

test('an empty template reads back and external edits replace present preferences',()=>{
  assert.deepEqual(parseCustomerProfile(profileTemplate(inFlagship),inFlagship),{preferences:[],contacts:[]});
  const revised=fixture.replace('辣椒另放','少辣');
  const data=parseCustomerProfile('\uFEFF'+revised.replaceAll('\n','\r\n'),inFlagship);
  assert.equal(data.preferences[0].text,'口味：少辣');
  assert.equal(data.contacts[0].source,'客户聊天 C019');
  assert.equal(data.contacts[0].quote,'周五下午四点回访物流，可以，就这个时间。');
  assert.throws(()=>parseCustomerProfile(revised.replace('## 重要沟通','- 2026-11-20 | 新来源 | 口味：重辣\n\n## 重要沟通'),inFlagship),/同一偏好/);
  assert.throws(()=>parseCustomerProfile(revised.replace('2026-11-18','2026-02-30'),inFlagship),/第 7 行/);
  assert.throws(()=>parseCustomerProfile(revised.split('## 重要沟通')[0],inFlagship),/请保留.*两个标题/);
  const sameDay=parseCustomerProfile(revised+'- 2026-11-19 | 客户聊天 C020 | 补充晚间联系。\n',inFlagship);
  assert.deepEqual(sameDay.contacts.map(entry=>entry.source),['客户聊天 C020','客户聊天 C019','客户聊天 C013']);
});

test('externally recorded contacts are attributable and reject repeats and wrong profile files',()=>{
  const note={date:'2026-11-20',source:'模拟聊天 m8',text:'客户请求自提 | 周五 16 点'};
  const clip='- '+note.date+' | '+note.source+' | '+note.text;
  const result=parseCustomerProfile(fixture+clip+'\n',inFlagship);
  assert.deepEqual(result.contacts[0],note);
  assert.throws(()=>parseCustomerProfile(fixture+clip+'\n'+clip,inFlagship),/已经记过/);
  assert.throws(()=>parseCustomerProfile(fixture,sameShop),/客户编号/);
  assert.throws(()=>parseCustomerProfile(fixture,sameNumber),/另一家店/);
});

test('file reads reject wrong format, byte limits, and unavailable or invalid bytes',async()=>{
  const profile=await readCustomerProfile(new File([fixture],'active.md'),inFlagship);
  assert.equal(profile.contacts.length,2);
  await assert.rejects(()=>readCustomerProfile(new File([fixture],'wrong.txt'),inFlagship),/32 KB/);
  await assert.rejects(()=>readCustomerProfile(new File(['x'.repeat(32769)],'large.md'),inFlagship),/32 KB/);
  await assert.rejects(()=>readCustomerProfile(new File([Uint8Array.of(0xff)],'bad.md'),inFlagship),/UTF-8/);
  await assert.rejects(()=>readCustomerProfile({name:'missing.md',size:1,arrayBuffer:async()=>{throw Error('unavailable');}},inFlagship),/无法读取/);
});
