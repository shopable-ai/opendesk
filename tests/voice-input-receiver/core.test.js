'use strict';
const test=require('node:test');
const C=require('../../apps/voice-input-receiver/core.js');
function runCoreTests(C){
 let count=0;const a=(x,m)=>{if(!x)throw Error(m);count++;};const eq=(x,y)=>a(x===y,`${x} != ${y}`);const bad=(fn,code)=>{try{fn();}catch(e){eq(e.code,code);return;}throw Error('expected '+code);};
 const ids=['11111111','22222222','33333333','44444444','55555555','66666666','77777777'].map(x=>x+'-1111-4111-8111-111111111111');
 const peer={senderId:ids[2],targetDeviceId:ids[3],pairingEpoch:ids[4]};
 const d={version:1,formatVersion:1,deliveryId:ids[0],segmentId:ids[1],...peer,sequence:1,kind:'segment',payload:'你好🕊\r\n# 标题\n',payloadHash:'f52b765a6f4c4a83aea2ba172db3effd5cfb0c85fc76c8704f5c69d744f68cf3'};
 eq(C.sha256('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
 eq(C.sha256(''),'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');eq(C.sha256(d.payload),d.payloadHash);
 const valid=C.delivery(d,peer);eq(valid.bytes,21);bad(()=>C.delivery({...d,extra:1},peer),'INVALID_REQUEST');bad(()=>C.delivery({...d,version:2},peer),'VERSION_UNSUPPORTED');bad(()=>C.delivery({...d,payload:'\ud800'},peer),'INVALID_REQUEST');bad(()=>C.delivery({...d,payload:'x\0'},peer),'INVALID_REQUEST');bad(()=>C.delivery({...d,payload:'x'},peer),'HASH_MISMATCH');bad(()=>C.delivery({...d,senderId:ids[6]},peer),'TARGET_MISMATCH');bad(()=>C.delivery({...d,payload:'x'.repeat(65537)},peer),'PAYLOAD_TOO_LARGE');
 eq(C.accept(d,null,0),true);eq(C.accept(d,valid.canonical,99),false);bad(()=>C.accept({...d,sequence:2},valid.canonical,0),'ID_CONFLICT');bad(()=>C.accept(d,null,1),'STALE_SEQUENCE');
 const doc={documentId:ids[0],documentGeneration:ids[6],revision:0,content:'prefix\n'},r=C.receipt(d,ids[5]),out=C.append(doc,r,d);eq(out.doc.content,doc.content+d.payload);eq(out.receipt.state,'APPLIED');eq(out.receipt.revision,2);const u={version:1,operationId:ids[6],deliveryId:d.deliveryId,targetDeviceId:d.targetDeviceId,pairingEpoch:d.pairingEpoch,expectedReceiptRevision:2,payloadHash:d.payloadHash,appliedAnchor:out.receipt.appliedAnchor};eq(C.undo(u,out.receipt,out.doc,d,true).doc.content,doc.content);bad(()=>C.undo(u,out.receipt,{...out.doc,revision:3},d,true),'ANCHOR_CONFLICT');bad(()=>C.undo(u,out.receipt,out.doc,d,false),'ANCHOR_CONFLICT');eq(C.undo({...u,expectedReceiptRevision:1},r,doc,d,false).receipt.state,'CANCELLED');return count;
}
test('Voice Receiver business protocol and transactional editor plans',()=>{console.log('assertions:',runCoreTests(C));});
