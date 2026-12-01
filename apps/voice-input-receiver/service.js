'use strict';

function createService(core, randomUUID, buffer) {
  const segments = '/v1/voice-input/segments';
  let peer = null;
  let target = null;
  let paused = true;
  let busy = false;
  let generation = 0;
  // A conservative scope per explicit binding; the unbound inbox is separate.
  let targetScope = 'unbound';
  let lastSequence = 0;
  const results = new Map();
  const capacity = 4096;
  const response = (status, body) => ({status, body});

  function enable() {
    if (peer) return configuration();
    peer = {senderId: randomUUID(), targetDeviceId: randomUUID(), pairingEpoch: randomUUID()};
    return configuration();
  }

  function configuration() {
    return {peer, nextSequence: lastSequence + 1};
  }

  function bind(next) {
    generation++;
    target = next;
    targetScope = next ? randomUUID() : 'unbound';
    paused = !next;
  }

  function togglePause() {
    if (!target) return;
    generation++;
    paused = !paused;
  }

  function revoke() {
    bind(null);
    peer = null;
    lastSequence = 0;
    results.clear();
    buffer.clear();
  }

  function state() {
    return {enabled: !!peer, target: target && target.title, paused, applyReady: !!peer && !!target && !paused,
      buffer: buffer.summary()};
  }

  async function route(request) {
    try {
      const query = request.body;
      core.keys(query, ['method', 'path', 'senderId', 'pairingEpoch'], ['body']);
      const session = peer;
      if (!session || query.senderId !== session.senderId || query.pairingEpoch !== session.pairingEpoch) {
        core.fail(403, 'EPOCH_REVOKED');
      }
      if (typeof query.path !== 'string' || query.path.length > 150 || (query.method === 'GET' && 'body' in query)) {
        core.fail(400, 'INVALID_REQUEST');
      }
      if (query.method === 'GET' && query.path === '/v1/health') {
        return response(200, {version: 1, ...session, deviceId: session.targetDeviceId,
          receiveReady: state().applyReady, applyReady: state().applyReady, capabilities: ['direct-textedit']});
      }
      if (query.method === 'GET' && query.path.startsWith(segments + '/')) {
        const previous = results.get(query.path.slice(segments.length + 1));
        if (previous) return response(200, previous.receipt);
      }
      if (query.method !== 'POST' || query.path !== segments) core.fail(404, 'NOT_FOUND');

      const delivery = query.body;
      const {bytes, canonical} = core.delivery(delivery, session);
      const fingerprint = core.sha256(canonical);
      const prior = results.get(delivery.deliveryId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) core.fail(409, 'ID_CONFLICT');
        return response(prior.receipt.state === 'UNKNOWN' ? 503 : 200, prior.receipt);
      }
      core.accept(delivery, null, lastSequence);
      if (delivery.kind !== 'segment') core.fail(422, 'ONLY_SEGMENTS_SUPPORTED');
      if (target && paused) core.fail(503, 'PAUSED');
      if (busy) core.fail(429, 'BUSY');
      if (results.size >= capacity) core.fail(507, 'SESSION_FULL');
      if (request.signal && request.signal.aborted) core.fail(503, 'REQUEST_STOPPED');

      let receipt = core.receipt(delivery, randomUUID());
      const recoveryScope = JSON.stringify([session.senderId, session.targetDeviceId, session.pairingEpoch, targetScope]);
      function hold() {
        if (!buffer.append(delivery.deliveryId, delivery.payload, bytes, recoveryScope)) {
          const warning = buffer.summary().warning;
          core.fail(warning === 'SCOPE_MISMATCH' ? 409 : 507, warning === 'SCOPE_MISMATCH' ? warning : 'BUFFER_FULL');
        }
        results.set(delivery.deliveryId, {fingerprint, receipt});
        lastSequence = delivery.sequence;
        return response(202, receipt);
      }
      if (!target) return hold();

      const bound = target;
      const startedGeneration = generation;
      const allowed = () => generation === startedGeneration && !(request.signal && request.signal.aborted);
      busy = true;
      try {
        try {
          await bound.insert(delivery.payload, allowed);
          receipt = core.changed(receipt, 'APPLIED', 'PROVED');
        } catch (error) {
          if (error.status) throw error;
          if (error.actionState === 'not_started') {
            // Never accept after pause/rebind/revoke/cancel, even with a native
            // not-started result. Only the still-authorized delivery may be held.
            if (peer !== session || !allowed()) core.fail(503, 'REQUEST_STOPPED');
            if (!['STATE_UNKNOWN', 'ELEMENT_DISABLED', 'ACTION_NOT_SUPPORTED'].includes(error.code) && target === bound) {
              bind(null);
            }
            return hold();
          }
          if (target === bound) bind(null);
          receipt = core.changed(receipt, 'UNKNOWN', 'UNCONFIRMED');
        }
        // A revoked session can finish an already submitted action, but it
        // cannot repopulate deduplication state for the replacement session.
        if (peer === session) {
          results.set(delivery.deliveryId, {fingerprint, receipt});
          lastSequence = delivery.sequence;
        }
        return response(receipt.state === 'APPLIED' ? 202 : 503, receipt);
      } finally {
        busy = false;
      }
    } catch (error) {
      const status = error.status || 503;
      return response(status, {version: 1, error: {code: error.code || 'NOT_READY', retryable: status === 429}});
    }
  }

  return {bind, configuration, enable, revoke, route, state, togglePause};
}

if (typeof module === 'object' && module.exports) module.exports = createService;
else globalThis.VoiceReceiverService = createService;
