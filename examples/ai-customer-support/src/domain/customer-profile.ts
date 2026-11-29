import { effectiveEntities, type BusinessState } from './business';
import type { CustomerId } from './catalog';

export type ProfileIdentity = {storeId:string; sourceId:string; customerId:string};
export type ProfileEntry = {date:string; source:string; text:string; quote?:string};
export type CustomerProfile = {preferences:ProfileEntry[]; contacts:ProfileEntry[]};

export const profileKey = ({storeId,sourceId,customerId}:ProfileIdentity) => JSON.stringify([storeId,sourceId,customerId]);
export const profileSizeLimit = 32 * 1024;

export function shopCustomers(business:BusinessState,storeId:string){
  return effectiveEntities(business,storeId,'customer').flatMap(record=>record.data?[{
    storeId,sourceId:record.sourceId,customerId:record.id,name:record.data.name,conversationId:record.data.conversationId
  }]:[]);
}
export type ShopCustomer = ReturnType<typeof shopCustomers>[number];

export function profileForConversation(customers:readonly ShopCustomer[],id:CustomerId){
  const matches=customers.filter(customer=>customer.conversationId===id);
  return matches.length===1?matches[0]:undefined;
}

export function profileTemplate(identity:ProfileIdentity){
  return ['# 客户档案','- 店铺 ID：'+identity.storeId,'- 客户来源：'+identity.sourceId,
    '- 客户 ID：'+identity.customerId,'','## 客户偏好',
    '<!-- 每条用「日期 | 来源 | 主题：偏好」。例：- 2026-11-18 | 聊天 C018 | 通知：优先短信 -->',
    '','## 重要沟通',
    '<!-- 每条用「日期 | 来源 | 内容」。例：- 2026-11-19 | 聊天 C019 | 已约周五回访 -->',''].join('\n');
}

export function profileFilename({sourceId,customerId}:ProfileIdentity){
  // Escape separators and case differences for local case-insensitive filesystems.
  const segment=(id:string)=>id.replace(/[^a-z0-9_-]/g,character=>'%'+character.charCodeAt(0).toString(16));
  const name=segment(sourceId)+'+'+segment(customerId);
  return (name.length<=220?name:'客户档案模板')+'.md';
}

const identifier=/^[A-Za-z0-9][A-Za-z0-9._:@/\-]{0,159}$/;
const quotePattern=/^(.*) <!-- 原话：([^\r\n]{1,120}) -->$/;
const dateValid=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&
  new Date(date).toISOString().startsWith(date+'T');

export function parseCustomerProfile(markdown:string,expected:ProfileIdentity):CustomerProfile {
  const lines=markdown.replace(/^\uFEFF/,'').split(/\r?\n/).map(line=>line.trim());
  const field=(index:number,prefix:string)=>{
    const value=lines[index]?.startsWith(prefix)?lines[index].slice(prefix.length).trim():'';
    if(!identifier.test(value))throw Error('档案开头缺少有效的'+prefix.slice(2,-1)+'。请使用该客户的模板。');
    return value;
  };
  if(lines[0]!=='# 客户档案')throw Error('请选择使用「客户档案」模板的 Markdown 文件。');
  const storeId=field(1,'- 店铺 ID：'),sourceId=field(2,'- 客户来源：'),customerId=field(3,'- 客户 ID：');
  if(storeId!==expected.storeId)throw Error('这是另一家店的档案。请选择当前店铺目录中的文件。');
  if(sourceId!==expected.sourceId||customerId!==expected.customerId)throw Error('客户编号或来源不符。请选择这位客户的文件。');

  const profile:CustomerProfile={preferences:[],contacts:[]};
  const sections=new Set<keyof CustomerProfile>(), topics=new Set<string>(), sources=new Set<string>();
  let section:keyof CustomerProfile|undefined;
  for(const [index,line] of lines.slice(4).entries()){
    if(!line||/^<!-- .* -->$/.test(line))continue;
    const problem=(message:string)=>new Error('第 '+(index+5)+' 行：'+message);
    if(line==='## 客户偏好'||line==='## 重要沟通'){
      section=line==='## 客户偏好'?'preferences':'contacts';
      if(sections.has(section))throw problem('请合并同名小节。');
      sections.add(section);
      continue;
    }
    const match=/^- (\S+)\s*\|\s*([^|]+?)\s*\|\s*(.+)$/.exec(line);
    if(!section||!match||!dateValid(match[1])||!match[2].trim()||!match[3].trim()){
      throw problem('请在对应小节使用「日期 | 来源 | 内容」格式。');
    }
    const [,date,rawSource,body]=match;
    const entry:ProfileEntry={date,source:rawSource.trim(),text:body.trim()};
    if(entry.text.includes('<!-- 原话')){
      const quote=quotePattern.exec(entry.text);
      if(!quote||!quote[1].trim()||!quote[2].trim()||quote[2].includes('-->')){
        throw problem('原话请只摘一小段，写在行末的「<!-- 原话：… -->」内。');
      }
      entry.text=quote[1].trim();
      entry.quote=quote[2].trim();
    }
    if(section==='preferences'){
      const topic=/^([^：:]+)[：:]\s*\S/.exec(entry.text)?.[1].trim();
      if(!topic)throw problem('偏好请写成「主题：偏好」，例如「通知：优先短信」。');
      if(topics.has(topic))throw problem('同一偏好有多条记录，请核实后只保留当前有效的一条。');
      topics.add(topic);
    }else{
      const key=JSON.stringify([entry.date,entry.source,entry.text]);
      if(sources.has(key))throw problem('这条沟通已经记过，请移除重复行后重读。');
      sources.add(key);
    }
    profile[section].push(entry);
  }
  if(!sections.has('preferences')||!sections.has('contacts')){
    throw Error('请保留「客户偏好」和「重要沟通」两个标题，小节可以留空。');
  }
  profile.contacts.reverse().sort((first,second)=>second.date.localeCompare(first.date));
  return profile;
}

export async function readCustomerProfile(file:File,identity:ProfileIdentity){
  if(!file.name.toLowerCase().endsWith('.md')||file.size>profileSizeLimit){
    throw Error('请选择 32 KB 以内的 .md 档案。');
  }
  let markdown:string;
  try{markdown=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
  catch{throw Error('无法读取该文件。请确认已保存为 UTF-8、文件可访问，然后重新选择。');}
  return parseCustomerProfile(markdown,identity);
}
