// WX-04: normalized observations only. No capture, transport, UI writes or send authority.
// The host must establish trusted IDs, active account, current tail and manual takeover.
(function(root) {
  'use strict';
  const valid = s => typeof s === 'string' && s.length > 0 && s.length <= 256 && s.trim() === s;
  const manual = reason => ({kind:'manual',reason});
  function inspect(m) {
    if (m?.channel === 'group' || m?.who === 'self' || m?.unread === false)
      return {kind:'ignore'};
    if (m?.channel !== 'private' || m.who !== 'customer' || m.unread !== true ||
        m.identityVerified !== true || m.latest !== true ||
        ![m.accountId,m.threadId,m.customerId,m.messageId].every(valid) ||
        m.senderId !== m.customerId) return manual('unverified');
    if (m.takeover !== false || m.draft !== '') return manual('operator');
    if (typeof m.text !== 'string' || !m.text.trim() || m.text.length > 4000)
      return manual('unsupported');
    const key=JSON.stringify([m.accountId,m.threadId,m.messageId]);
    return {kind:'eligible',key};
  }

  // One session. Reuse it for polling. Restart requires a fresh host baseline.
  function create(config) {
    const api=root.OpenDeskSupportQueryAPI;
    const cfg=api.config(config);
    const seen=new Map();
    const requests=new Set();
    function prepare(m,requestId) {
      const check=inspect(m);
      if (check.kind !== 'eligible') return check;
      const key=check.key;
      const previous=seen.get(key);
      if (previous) {
        if (previous.text !== m.text || previous.customerId !== m.customerId) {
          previous.invalid=true;
          return manual('identity-conflict');
        }
        return previous.invalid ? manual('identity-conflict') : {kind:'duplicate'};
      }
      if (!cfg || !valid(requestId) || !/^[A-Za-z0-9_-]{1,40}$/.test(requestId) ||
          requests.has(requestId) || seen.size >= 2000) return manual('request-unavailable');
      const binding=Object.freeze({accountId:m.accountId,threadId:m.threadId,
        customerId:m.customerId,messageId:m.messageId});
      const ctx={requestId,binding,question:m.text};
      const payload=api.request(cfg,ctx);
      const record={text:m.text,customerId:m.customerId};
      seen.set(key,record);
      requests.add(requestId);
      let consumed=false;
      // Re-check the host's latest observation before exposing any review text.
      function finish(current,response) {
        if (consumed) return {kind:'duplicate'};
        consumed=true;
        if (record.invalid || inspect(current).key !== key ||
            current.customerId !== binding.customerId || current.text !== ctx.question)
          return manual('stale');
        const result=api.convert(cfg,ctx,response);
        if (result.status !== 'ready' || result.retrievalStatus !== 'supported' ||
            !result.requiresHumanReview || !result.candidates.length)
          return manual(result.errorCode || 'no-evidence');
        return {kind:'review',result};
      }
      return {kind:'draft-request',payload,finish};
    }
    return {prepare};
  }
  root.OpenDeskWeChatReview={create};
})(globalThis);
