'use strict';

function createService(core, randomUUID, buffer, insertBoundText) {
  const segments = '/v1/voice-input/segments';
  const unconfirmedPath = '/v1/voice-input/unconfirmed/';
  const bufferable = new Set(['TARGET_NOT_FOUND', 'STALE_TARGET', 'ELEMENT_DISABLED', 'ACTION_NOT_SUPPORTED',
    'NOT_SUPPORTED', 'CAPABILITY_DISABLED', 'PERMISSION_DENIED', 'STATE_UNKNOWN', 'BINDING_REQUIRED',
    'TARGET_BINDING_CHANGED', 'RESOURCE_LIMIT', 'DRAFT_FULL']);
  let peer = null;
  let bindingId = null;
  let paused = false;
  let activeDelivery = null;
  let lastSequence = 0;
  const unconfirmed = new Set();
  let latestUnconfirmed = null;
  const results = new Map();
  const capacity = 4096;
  const response = (status, body) => ({status, body});
  const failure = (status, code) => response(status, {version: 1, error: {code, retryable: status === 429}});

  function enable() {
    if (!peer) peer = {senderId: randomUUID(), targetDeviceId: randomUUID(), pairingEpoch: randomUUID()};
    return configuration();
  }

  function configuration() {
    return {peer, bindingId, nextSequence: lastSequence + 1};
  }

  function setBound(bound) {
    bindingId = bound ? randomUUID() : null;
  }

  function togglePause() {
    if (!peer) return;
    paused = !paused;
    if (paused && activeDelivery) activeDelivery.abort();
  }

  function revoke() {
    if (activeDelivery) activeDelivery.abort();
    paused = false;
    peer = null;
    lastSequence = 0;
    results.clear();
    buffer.clear();
  }

  function state() {
    return {enabled: !!peer, paused, applyReady: !!peer && !paused && !!bindingId, buffer: buffer.summary(),
      latestUnconfirmed};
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
          receiveReady: !paused, applyReady: state().applyReady, bindingId,
          capabilities: ['bound-textedit', 'controlled-draft', 'targetBindingV1']});
      }
      if (query.method === 'GET' && query.path.startsWith(segments + '/')) {
        const previous = results.get(query.path.slice(segments.length + 1));
        if (previous) return response(200, previous.receipt);
      }
      if (query.method === 'GET' && query.path.startsWith(unconfirmedPath)) {
        const deliveryId = query.path.slice(unconfirmedPath.length);
        if (unconfirmed.has(deliveryId)) return response(200, {version: 1, deliveryId, state: 'UNKNOWN'});
      }
      if (query.method !== 'POST' || query.path !== segments) core.fail(404, 'NOT_FOUND');

      const delivery = query.body;
      const {bytes, canonical} = core.delivery(delivery, session);
      const fingerprint = core.sha256(canonical);
      const prior = results.get(delivery.deliveryId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) core.fail(409, 'ID_CONFLICT');
        return prior.rejection || response(prior.receipt.state === 'UNKNOWN' ? 503 : 200, prior.receipt);
      }
      if (unconfirmed.has(delivery.deliveryId)) core.fail(409, 'DELIVERY_UNCONFIRMED');
      core.accept(delivery, null, lastSequence);
      if (delivery.kind !== 'segment') core.fail(422, 'ONLY_SEGMENTS_SUPPORTED');
      if (paused) core.fail(503, 'PAUSED');
      if (activeDelivery) core.fail(429, 'BUSY');
      if (results.size >= capacity) core.fail(507, 'SESSION_FULL');
      if (unconfirmed.size >= capacity) core.fail(507, 'UNCONFIRMED_LIMIT');
      let receipt = core.receipt(delivery, randomUUID());
      let rejection;
      const controller = new AbortController();
      const stop = () => controller.abort();
      const requestSignal = request.signal;
      activeDelivery = controller;
      try {
        if (requestSignal) {
          requestSignal.addEventListener('abort', stop);
          if (requestSignal.aborted) stop();
        }
        let outcome;
        if (controller.signal.aborted) {
          outcome = {actionState: 'not_started', code: 'CANCELED'};
        } else if (!delivery.bindingId || delivery.bindingId !== bindingId) {
          outcome = {actionState: 'not_started', code: delivery.bindingId ? 'TARGET_BINDING_CHANGED' : 'BINDING_REQUIRED'};
        } else {
          try {
            outcome = await insertBoundText(delivery.payload, controller.signal);
          } catch (error) {
            outcome = error;
          }
        }
        if (outcome?.actionState === 'acknowledged' && outcome.verified === true) {
          receipt = core.changed(receipt, 'APPLIED', 'PROVED');
        } else if (outcome && outcome.actionState === 'not_started') {
          if (controller.signal.aborted || outcome.code === 'CANCELED') {
            rejection = failure(503, 'REQUEST_STOPPED');
          } else if (!bufferable.has(outcome.code)) {
            rejection = failure(409, 'EDITOR_NOT_READY');
          } else if (!buffer.append(delivery.deliveryId, delivery.payload, bytes, session.pairingEpoch)) {
            rejection = failure(507, 'BUFFER_FULL');
          } else {
            receipt.cacheReason = outcome.code;
          }
          if (rejection) receipt = core.changed(receipt, 'CANCELLED', 'CANCELLED');
        } else {
          receipt = core.changed(receipt, 'UNKNOWN', 'UNCONFIRMED');
          unconfirmed.add(delivery.deliveryId);
          latestUnconfirmed = delivery.deliveryId;
        }
        // The original request gets its completion even during revocation.
        // Its credentials are already invalid, and no receipt enters a new session.
        if (peer === session) {
          results.set(delivery.deliveryId, {fingerprint, receipt, rejection});
          lastSequence = delivery.sequence;
        }
        return rejection || response(receipt.state === 'UNKNOWN' ? 503 : 202, receipt);
      } finally {
        if (requestSignal) requestSignal.removeEventListener('abort', stop);
        activeDelivery = null;
      }
    } catch (error) {
      return failure(error.status || 503, error.code || 'NOT_READY');
    }
  }

  return {configuration, enable, revoke, route, setBound, state, togglePause};
}

if (typeof module === 'object' && module.exports) module.exports = createService;
else globalThis.VoiceReceiverService = createService;
