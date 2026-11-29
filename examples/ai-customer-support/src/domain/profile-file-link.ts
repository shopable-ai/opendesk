type ReadPermission = {mode:'read'};
export type ProfileFileLink = FileSystemFileHandle & {
  requestPermission:(options:ReadPermission)=>Promise<PermissionState>;
};

const handlePicker=(globalThis.window as (Window & {
  showOpenFilePicker?:(options:{types:{description:string;accept:Record<string,string[]>}[]})=>Promise<ProfileFileLink[]>;
})|undefined)?.showOpenFilePicker;
export const supportsProfilePicker=Boolean(handlePicker);
export const supportsProfileDrop=typeof DataTransferItem!=='undefined'&&'getAsFileSystemHandle' in DataTransferItem.prototype;

export async function chooseProfileLink(){
  const handles=await handlePicker?.call(window,{types:[{description:'Markdown 档案',accept:{'text/markdown':['.md']}}]});
  return handles?.[0];
}

export async function droppedProfileLink(item:DataTransferItem|undefined){
  const handle=await (item as (DataTransferItem & {
    getAsFileSystemHandle?:()=>Promise<FileSystemHandle|null>;
  })|undefined)?.getAsFileSystemHandle?.();
  return handle?.kind==='file'?handle as ProfileFileLink:undefined;
}

export async function openLinkedProfile(link:ProfileFileLink){
  if(await link.requestPermission({mode:'read'})!=='granted')throw Error('没有获得读取原文件的权限。');
  return link.getFile();
}

async function accessLinks<T>(mode:IDBTransactionMode,operation:(store:IDBObjectStore)=>IDBRequest<T>){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('OpenDeskSupportProfileLinks',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('files');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error('文件关联存储不可用。'));
  });
  try{
    return await new Promise<T>((resolve,reject)=>{
      const transaction=db.transaction('files',mode);
      const request=operation(transaction.objectStore('files'));
      transaction.oncomplete=()=>resolve(request.result);
      transaction.onabort=()=>reject(transaction.error);
    });
  }finally{db.close();}
}

const pageLinkKey=(identity:string)=>JSON.stringify([location.href.split(/[?#]/,1)[0],identity]);

export function savedProfileLink(identity:string){
  return accessLinks<ProfileFileLink|undefined>('readonly',store=>store.get(pageLinkKey(identity)));
}

export function rememberProfileLink(identity:string,link:ProfileFileLink|undefined){
  const key=pageLinkKey(identity);
  return link?accessLinks('readwrite',store=>store.put(link,key)):
    accessLinks('readwrite',store=>store.delete(key));
}
