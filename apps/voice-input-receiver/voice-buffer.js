'use strict';
// App-private, process-lifetime buffer. Only the serial receiver service
// mutates it; never hydrate from SQLite or write to persistent storage.
function createVoiceBuffer({maxBytes=1048576,maxRecords=4096}={}){
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1||!Number.isSafeInteger(maxRecords)||maxRecords<1)throw Error('INVALID_BUFFER_LIMIT');
  const entries=new Map();
  let bytes=0,scope=null,warning=null,revision=0;
  const warn=value=>{if(warning!==value){warning=value;revision++;}};
  const count=()=>entries.size;
  const summary=()=>({count:count(),bytes,warning});
  // deliveryId and byte length come from the validated delivery contract.
  function append(deliveryId,text,validatedBytes,deliveryScope){
    if(typeof deliveryId!=='string'||typeof text!=='string'||!text||!Number.isSafeInteger(validatedBytes)||validatedBytes<1||typeof deliveryScope!=='string'||!deliveryScope)throw Error('INVALID_BUFFER_ENTRY');
    if(scope!==null&&scope!==deliveryScope){warn('SCOPE_MISMATCH');return false;}
    if(entries.has(deliveryId))return false;
    if(count()>=maxRecords||bytes+validatedBytes>maxBytes){warn('BUFFER_FULL');return false;}
    entries.set(deliveryId,{text,bytes:validatedBytes});
    bytes+=validatedBytes;scope=deliveryScope;revision++;return true;
  }
  function getText(){return Array.from(entries.values(),entry=>entry.text).join('');}
  function copy(writeText){
    if(!count())return 0;
    // clipboard.copy is synchronous, verified, void and throws on failure.
    // Neither successful nor failed copy consumes the buffer.
    writeText(getText());return count();
  }
  function remove(deliveryId){
    const entry=entries.get(deliveryId);if(!entry)return false;
    entries.delete(deliveryId);bytes-=entry.bytes;revision++;
    if(!count())scope=null;return true;
  }
  function clear(){
    const removed=count();entries.clear();bytes=0;scope=null;warning=null;revision++;return removed;
  }
  return {append,count,summary,getText,copy,remove,clear,revision:()=>revision};
}
if(typeof module==='object'&&module.exports)module.exports=createVoiceBuffer;
else globalThis.VoiceReceiverBuffer=createVoiceBuffer;
