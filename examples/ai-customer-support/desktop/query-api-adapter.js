// Pure, app-owned adapter. Query API remains in its separate (private) repository.
// No untrusted UI data chooses the backend, project or query text.
(function(root){
  'use strict';
  const projectRE=/^[a-z0-9][a-z0-9_-]{0,63}$/;
  const requestRE=/^[A-Za-z0-9_-]{1,40}$/;
  const providers=new Set(['auto','http','codex_cli']);
  const text=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max?v:'';
  const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  // SHA-256 routine shared in form with tests/runtime-api/crypto.js.
  const words = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  function rightRotate(value, shift) {
    return (value >>> shift) | (value << (32 - shift));
  }

  function sourceFingerprint(original) {
    // The Query index hashes the UTF-8 JSON string, including quotes.
    const message = Array.from(new TextEncoder().encode(JSON.stringify(original)));
    const bitLength = message.length * 8;
    message.push(0x80);
    while ((message.length % 64) !== 56) message.push(0);
    for (let index = 7; index >= 0; index -= 1) message.push((bitLength / Math.pow(2, index * 8)) & 0xff);
    const hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const schedule = new Array(64);
    for (let offset = 0; offset < message.length; offset += 64) {
      for (let index = 0; index < 16; index += 1) {
        schedule[index] = ((message[offset + index * 4] << 24) | (message[offset + index * 4 + 1] << 16) | (message[offset + index * 4 + 2] << 8) | message[offset + index * 4 + 3]) >>> 0;
      }
      for (let index = 16; index < 64; index += 1) {
        const a = rightRotate(schedule[index - 15], 7) ^ rightRotate(schedule[index - 15], 18) ^ (schedule[index - 15] >>> 3);
        const b = rightRotate(schedule[index - 2], 17) ^ rightRotate(schedule[index - 2], 19) ^ (schedule[index - 2] >>> 10);
        schedule[index] = (schedule[index - 16] + a + schedule[index - 7] + b) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = hash;
      for (let index = 0; index < 64; index += 1) {
        const s1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
        const choose = (e & f) ^ (~e & g);
        const t1 = (h + s1 + choose + words[index] + schedule[index]) >>> 0;
        const s0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
        const majority = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (s0 + majority) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      hash[0] = (hash[0] + a) >>> 0;
      hash[1] = (hash[1] + b) >>> 0;
      hash[2] = (hash[2] + c) >>> 0;
      hash[3] = (hash[3] + d) >>> 0;
      hash[4] = (hash[4] + e) >>> 0;
      hash[5] = (hash[5] + f) >>> 0;
      hash[6] = (hash[6] + g) >>> 0;
      hash[7] = (hash[7] + h) >>> 0;
    }
    return hash.map((part) => part.toString(16).padStart(8, '0')).join('');
  }

  function config(raw){
    if(!object(raw)||!Number.isSafeInteger(raw.port)||raw.port<1||raw.port>65535||
       !text(raw.projectId,64)||!projectRE.test(raw.projectId)||!providers.has(raw.modelProvider))return null;
    return {url:'http://127.0.0.1:'+raw.port+'/api/query',projectId:raw.projectId,modelProvider:raw.modelProvider};
  }
  function request(c,ctx){
    if(!c||!requestRE.test(ctx.requestId)||!text(ctx.question,4000))throw Error('INVALID_AI_REQUEST');
    const strategy=c.modelProvider==='http'?'context_http':
      c.modelProvider==='codex_cli'?'context_codex_cli':'auto';
    // draft does not grant any channel send/asset/action authority.
    return {request_id:ctx.requestId,product_slug:c.projectId,query:ctx.question,
      channel:'generic',delivery_mode:'draft',answer_strategy:strategy};
  }
  function base(c,ctx,status,errorCode){
    return {type:'support.aiResult',requestId:ctx.requestId,binding:ctx.binding,
      projectId:c?.projectId||'unconfigured',knowledgeBackend:'query_api',modelProvider:'none',
      retrievalStatus:'unavailable',status,evidencePack:{projectId:c?.projectId||'unconfigured',coverage:'unknown',items:[]},
      candidates:[],requiresHumanReview:true,errorCode};
  }
  function failed(c,ctx,code='QUERY_UNAVAILABLE'){
    return base(c,ctx,'error',code);
  }
  function convert(c,ctx,httpResult){
    if(!c||!httpResult||httpResult.status!==200)return failed(c,ctx,'QUERY_HTTP_FAILED');
    let v=httpResult.data;
    // Old Query API returns {code,message,data}; a raw DTO is not an approved transport.
    if(!object(v)||v.code!==0||typeof v.message!=='string'||!object(v.data))return failed(c,ctx,'QUERY_ENVELOPE_INVALID');
    v=v.data;
    if(v.request_id!==ctx.requestId||v.product_slug!==c.projectId||
      (v.actual_product_slug!==undefined&&v.actual_product_slug!==c.projectId)||
      (v.requested_product_slug!==undefined&&v.requested_product_slug!==c.projectId)||
      v.delivery_mode_applied!=='draft'||v.delivery_status!=='draft_only'||
      v.direct_reply_allowed!==false)return failed(c,ctx,'QUERY_CONTRACT_MISMATCH');
    const selected=text(v.selected_answer_strategy,40);
    if((c.modelProvider==='http'&&selected!=='context_http')||
       (c.modelProvider==='codex_cli'&&selected!=='context_codex_cli'))
      return failed(c,ctx,'PROVIDER_MISMATCH');
    const declaredCoverage=object(v.coverage)?v.coverage.status:undefined;
    if(declaredCoverage!==undefined&&v.coverage_status!==undefined&&declaredCoverage!==v.coverage_status)
      return failed(c,ctx,'QUERY_COVERAGE_MISMATCH');
    const coverage=object(v.coverage)&&['full','partial','unknown','conflict'].includes(v.coverage.status)?
      v.coverage.status:['full','partial','unknown','conflict'].includes(v.coverage_status)?v.coverage_status:'unknown';
    const result=base(c,ctx,'ready',null);
    result.evidencePack.coverage=coverage;
    const hits=object(v.coverage)&&Array.isArray(v.coverage.locked_hits)?v.coverage.locked_hits:[];
    if(coverage==='conflict'){
      result.retrievalStatus='conflict';
      result.status='blocked';result.errorCode='EVIDENCE_CONFLICT';return result;
    }
    const bounded=hits.slice(0,8);
    if(coverage==='full'||coverage==='partial'){
      for(const h of bounded){
        if(!object(h)||!text(h.knowledge_id,160)||typeof h.answer_hash!=='string'||
           !/^[a-f0-9]{64}$/.test(h.answer_hash)||
           bounded.filter(other=>other?.knowledge_id===h.knowledge_id).length!==1)continue;
        const legacy=hits.length===1&&v.matched_id===h.knowledge_id&&v.source_answer_hash===h.answer_hash&&
          (h.status===undefined||h.status==='hit'||h.status==='partial');
        const attached=h.source_original!==undefined;
        const original=attached
          ?(h.status==='hit'||h.status==='partial'?text(h.source_original,12000):'')
          :(legacy?text(v.knowledge_answer,12000):'');
        if(!original.trim()||sourceFingerprint(original)!==h.answer_hash)continue;
        const sources=legacy&&v.matched_layer==='canonical_knowledge'&&
          object(v.retrieval_index_manifest)?v.retrieval_index_manifest.primary_sources:null;
        const document=object(sources)&&v.knowledge_answer===original?text(sources.faq,300):'';
        result.evidencePack.items.push({id:'e'+result.evidencePack.items.length,sourceType:'knowledge_base',
          sourceRef:h.knowledge_id,answerHash:h.answer_hash,
          source:{text:original,title:text(attached?h.source_question:v.canonical_question,500),
            document,association:'service_declared'}});
      }
    }
    const complete=coverage==='full'&&hits.length>0&&result.evidencePack.items.length===hits.length;
    result.retrievalStatus=complete?'supported':coverage==='partial'?'partial':'unverified';
    if(!complete){
      result.status='blocked';result.errorCode=coverage==='partial'?'EVIDENCE_PARTIAL':'EVIDENCE_UNVERIFIED';
      return result;
    }
    const answer=text(v.review_answer,2000);
    if(!answer||!answer.trim())return failed(c,ctx,'EMPTY_AI_REPLY');
    // One legacy API reply -> one candidate. reply_segments are NOT strategies.
    const calls=object(v.model_call_counts)?v.model_call_counts:{};
    const count=calls.total_provider_requests;
    if(!['rag_raw','rag_rewrite','context_http','context_codex_cli'].includes(selected))
      return failed(c,ctx,'PROVIDER_MISMATCH');
    if(selected!=='rag_raw'&&(!Number.isSafeInteger(count)||count<=0))
      return failed(c,ctx,'PROVIDER_MISMATCH');
    if(selected==='rag_raw'&&(count!==0||!['none','',null,undefined].includes(v.model_provider)))
      return failed(c,ctx,'PROVIDER_MISMATCH');
    if(typeof count==='number'&&Number.isSafeInteger(count)&&count>0){
      // Counts and a strategy name alone do not establish the actual route.
      // Keep unknown/mock/fallback claims from becoming an HTTP-model badge.
      const provider=text(v.model_provider,100);
      const httpProviders=new Set(['http','openai','openai-compatible','openai_compatible']);
      if(selected==='context_codex_cli'&&provider==='codex_cli')result.modelProvider='codex_cli';
      else if(['context_http','rag_rewrite'].includes(selected)&&httpProviders.has(provider))result.modelProvider='http';
      else return failed(c,ctx,'PROVIDER_MISMATCH');
    }
    result.candidates=[{id:'query',name:'知识建议',symbol:'✦',text:answer,
      evidenceIds:result.evidencePack.items.map(item=>item.id)}];
    result.requiresHumanReview=true;
    return result;
  }
  root.OpenDeskSupportQueryAPI={config,request,convert,failed};
})(globalThis);
