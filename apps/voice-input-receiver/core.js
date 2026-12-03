'use strict';
function makeCore(){
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const hash=/^[0-9a-f]{64}$/;
  const fields=['version','deliveryId','segmentId','senderId','targetDeviceId','pairingEpoch','sequence','kind','formatVersion','payload','payloadHash'];
  function fail(status,code){const e=new Error(code);e.status=status;e.code=code;throw e;}
  function keys(o,required,optional=[]){if(!o||typeof o!=='object'||Array.isArray(o)||required.some(k=>!Object.prototype.hasOwnProperty.call(o,k))||Object.keys(o).some(k=>!required.includes(k)&&!optional.includes(k)))fail(400,'INVALID_REQUEST');}
  function utf8(s){if(typeof s!=='string')fail(400,'INVALID_REQUEST');const b=[];for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){let d=s.charCodeAt(++i);if(!(d>=0xdc00&&d<=0xdfff))fail(400,'INVALID_REQUEST');c=0x10000+((c-0xd800)<<10)+(d-0xdc00);}else if(c>=0xdc00&&c<=0xdfff)fail(400,'INVALID_REQUEST');if(c===0)fail(400,'INVALID_REQUEST');if(c<128)b.push(c);else if(c<2048)b.push(192|(c>>6),128|(c&63));else if(c<65536)b.push(224|(c>>12),128|((c>>6)&63),128|(c&63));else b.push(240|(c>>18),128|((c>>12)&63),128|((c>>6)&63),128|(c&63));}return b;}
  // Runtime Web Crypto currently supplies randomUUID/getRandomValues, not subtle.digest.
  // SHA-256 is used only for content identity; never as a replacement for TLS or token authentication.
  function sha256(s){const b=utf8(s);const bits=b.length*8;b.push(128);while(b.length%64!==56)b.push(0);for(let i=7;i>=0;i--)b.push(Math.floor(bits/Math.pow(256,i))&255);
    const k=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    let h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];const r=(x,n)=>(x>>>n)|(x<<(32-n));let w=new Int32Array(64);
    for(let p=0;p<b.length;p+=64){for(let i=0;i<16;i++){let j=p+i*4;w[i]=(b[j]<<24)|(b[j+1]<<16)|(b[j+2]<<8)|b[j+3];}for(let i=16;i<64;i++){let x=w[i-15],y=w[i-2];w[i]=(w[i-16]+(r(x,7)^r(x,18)^(x>>>3))+w[i-7]+(r(y,17)^r(y,19)^(y>>>10)))|0;}let [a,c,d,e,f,g,j,l]=h;for(let i=0;i<64;i++){let t1=(l+(r(f,6)^r(f,11)^r(f,25))+((f&g)^(~f&j))+k[i]+w[i])|0;let t2=((r(a,2)^r(a,13)^r(a,22))+((a&c)^(a&d)^(c&d)))|0;l=j;j=g;g=f;f=(e+t1)|0;e=d;d=c;c=a;a=(t1+t2)|0;}h=h.map((v,i)=>(v+[a,c,d,e,f,g,j,l][i])|0);}
    return h.map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');
  }
  function id(v){return typeof v==='string'&&uuid.test(v);}
  function checkIdentity(d,peer){if(d.senderId!==peer.senderId||d.targetDeviceId!==peer.targetDeviceId||d.pairingEpoch!==peer.pairingEpoch)fail(403,'TARGET_MISMATCH');}
  function canonical(o){if(o===null||typeof o!=='object')return JSON.stringify(o);if(Array.isArray(o))return '['+o.map(canonical).join(',')+']';return '{'+Object.keys(o).sort().map(k=>JSON.stringify(k)+':'+canonical(o[k])).join(',')+'}';}
  function delivery(delivery, peer) {
    keys(delivery, fields, ['bindingId']);
    if (delivery.version !== 1 || delivery.formatVersion !== 1) fail(426, 'VERSION_UNSUPPORTED');
    for (const key of fields.slice(1, 6)) {
      if (!id(delivery[key])) fail(400, 'INVALID_REQUEST');
    }
    if ('bindingId' in delivery && !id(delivery.bindingId)) fail(400, 'INVALID_REQUEST');
    checkIdentity(delivery, peer);
    if (!Number.isSafeInteger(delivery.sequence) || delivery.sequence < 1 ||
        !['segment', 'draft'].includes(delivery.kind) ||
        typeof delivery.payloadHash !== 'string' || !hash.test(delivery.payloadHash)) fail(400, 'INVALID_REQUEST');
    const bytes = utf8(delivery.payload).length;
    if (bytes < 1) fail(400, 'INVALID_REQUEST');
    if (bytes > 65536) fail(413, 'PAYLOAD_TOO_LARGE');
    if (sha256(delivery.payload) !== delivery.payloadHash) fail(400, 'HASH_MISMATCH');
    return {bytes, canonical: canonical(delivery)};
  }
  function accept(d,prior,max){if(prior){if(prior!==canonical(d))fail(409,'ID_CONFLICT');return false;}if(d.sequence<=max)fail(409,'STALE_SEQUENCE');return true;}
  function receipt(delivery, receiptId) {
    const {version, deliveryId, segmentId, senderId, targetDeviceId, pairingEpoch, sequence, payloadHash, bindingId} = delivery;
    return {version, deliveryId, segmentId, senderId, targetDeviceId, pairingEpoch, sequence, payloadHash,
      ...(bindingId ? {bindingId} : {}), receiptId, state: 'RECEIVED', revision: 1, applyStatus: 'NOT_REQUESTED'};
  }
  function changed(r,state,applyStatus,extra={}){return Object.assign({},r,{state,applyStatus,revision:r.revision+1},extra);}
  function append(doc,r,d){if(r.state!=='RECEIVED')fail(409,'ANCHOR_CONFLICT');const content=doc.content+d.payload;if(utf8(content).length>1048576)fail(507,'DOCUMENT_FULL');const anchor={documentId:doc.documentId,documentGeneration:doc.documentGeneration,revision:doc.revision+1,rangeStart:doc.content.length,rangeEnd:content.length,rangeUnit:'utf16',rangeHash:sha256(d.payload),targetRef:'controlled-editor'};return {doc:{...doc,content,revision:doc.revision+1},receipt:changed(r,'APPLIED','PROVED',{appliedAnchor:anchor})};}
  function undo(u,r,doc,d,consent){keys(u,['version','operationId','deliveryId','targetDeviceId','pairingEpoch','expectedReceiptRevision','payloadHash'],['appliedAnchor']);if(u.version!==1)fail(426,'VERSION_UNSUPPORTED');if(!id(u.operationId)||!id(u.deliveryId)||!id(u.targetDeviceId)||!id(u.pairingEpoch)||!Number.isSafeInteger(u.expectedReceiptRevision)||typeof u.payloadHash!=='string'||!hash.test(u.payloadHash))fail(400,'INVALID_REQUEST');if(u.targetDeviceId!==r.targetDeviceId||u.pairingEpoch!==r.pairingEpoch)fail(403,'TARGET_MISMATCH');if(u.deliveryId!==r.deliveryId||u.payloadHash!==r.payloadHash||u.expectedReceiptRevision!==r.revision)fail(409,'ANCHOR_CONFLICT');if(r.state==='UNKNOWN'||r.state==='APPLYING')fail(423,'APPLY_UNKNOWN');if(r.state==='RECEIVED')return {doc:null,receipt:changed(r,'CANCELLED','CANCELLED')};const a=r.appliedAnchor;if(r.state!=='APPLIED'||!consent||!a||!u.appliedAnchor||canonical(a)!==canonical(u.appliedAnchor)||a.documentId!==doc.documentId||a.documentGeneration!==doc.documentGeneration||a.revision!==doc.revision||a.rangeEnd!==doc.content.length||a.rangeStart<0||doc.content.slice(a.rangeStart,a.rangeEnd)!==d.payload||sha256(doc.content.slice(a.rangeStart,a.rangeEnd))!==a.rangeHash)fail(409,'ANCHOR_CONFLICT');return {doc:{...doc,content:doc.content.slice(0,a.rangeStart),revision:doc.revision+1},receipt:changed(r,'UNDONE','UNDONE')};}
  return {id,fail,keys,utf8,sha256,canonical,checkIdentity,delivery,accept,receipt,append,undo,changed};
}
if(typeof module==='object'&&module.exports)module.exports=makeCore();else globalThis.VoiceReceiverCore=makeCore();
