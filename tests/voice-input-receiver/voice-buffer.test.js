'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../../apps/voice-input-receiver/core.js');
const createBuffer=require('../../apps/voice-input-receiver/voice-buffer.js');
const append=(b,id,text,scope='one')=>b.append(id,text,C.utf8(text).length,scope);
test('100 consecutive Markdown / Unicode chunks retain exact order and bytes',()=>{
  const b=createBuffer(),chunks=Array.from({length:100},(_,i)=>i+' 中文 English 🕊\r\n# Heading\n');
  chunks.forEach((text,i)=>assert.equal(append(b,String(i),text),true));
  assert.equal(b.count(),100);assert.equal(b.getText(),chunks.join(''));
  assert.equal(b.summary().bytes,C.utf8(chunks.join('')).length);
});
test('same delivery deduplicated, same text with distinct IDs retained',()=>{
  const b=createBuffer();
  assert.equal(append(b,'1','x'),true);assert.equal(append(b,'1','x'),false);
  assert.equal(append(b,'2','x'),true);assert.equal(b.getText(),'xx');
});
test('explicit copy retains data, clipboard replacement and failure allow retry',()=>{
  const b=createBuffer();append(b,'1','\n## 中文🙂\r\n');
  let clipboard='previous';const write=text=>{clipboard=text;};
  assert.equal(clipboard,'previous');assert.equal(b.copy(write),1);assert.equal(clipboard,b.getText());
  clipboard='other application';
  assert.throws(()=>b.copy(()=>{throw Error('copy failed');}),/copy failed/);
  assert.equal(b.count(),1);assert.equal(clipboard,'other application');
  assert.equal(b.copy(write),1);assert.equal(clipboard,'\n## 中文🙂\r\n');
});
test('UTF-8 byte cap, no truncation or replacement, sticky warning',()=>{
  const b=createBuffer({maxBytes:8});
  assert.equal(append(b,'a','🙂🙂'),true);assert.equal(append(b,'b','x'),false);
  assert.deepEqual(b.summary(),{count:1,bytes:8,warning:'BUFFER_FULL'});
  assert.equal(b.getText(),'🙂🙂');assert.equal(b.remove('a'),true);
  assert.deepEqual(b.summary(),{count:0,bytes:0,warning:'BUFFER_FULL'});
  assert.equal(b.clear(),0);assert.equal(b.summary().warning,null);
});
test('default 4096 record and 1 MiB caps are independent',()=>{
  const b=createBuffer();
  for(let i=0;i<4096;i++)assert.equal(append(b,String(i),'x'),true);
  assert.equal(append(b,'extra','x'),false);assert.equal(b.count(),4096);
  const large=createBuffer(),chunk='a'.repeat(65536);
  for(let i=0;i<16;i++)assert.equal(append(large,String(i),chunk),true);
  assert.equal(large.summary().bytes,1048576);assert.equal(append(large,'extra','x'),false);
  assert.equal(large.getText(),chunk.repeat(16));
});
test('scope isolation, remove on cancellation, clear and fresh lifetime',()=>{
  const b=createBuffer();append(b,'a','A','old');append(b,'b','B','old');
  assert.equal(append(b,'c','C','new'),false);assert.equal(b.summary().warning,'SCOPE_MISMATCH');
  assert.equal(b.getText(),'AB');assert.equal(b.remove('a'),true);assert.equal(b.remove('absent'),false);
  assert.equal(b.getText(),'B');assert.equal(b.clear(),1);
  assert.equal(b.copy(()=>{throw Error('empty copy');}),0);
  assert.equal(append(b,'c','C','new'),true);assert.equal(createBuffer().count(),0);
});
