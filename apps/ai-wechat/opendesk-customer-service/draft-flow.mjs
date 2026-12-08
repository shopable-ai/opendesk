import { decideReply } from './reply-decision.mjs';

function stop(reason) {
  return { status: 'stopped', reason };
}

function isNonemptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function readActivePrivateChat(observation, conversationName, binding) {
  if (!observation || !Array.isArray(observation.matches)) return stop('observation_unavailable');
  const { matches, activeConversationId, latestMessage, draftText } = observation;
  if (matches.length === 0) return stop('conversation_not_found');
  if (matches.length !== 1) return stop('conversation_ambiguous');
  const conversation = matches[0];
  if (!conversation || conversation.name !== conversationName || conversation.kind !== 'private'
      || !isNonemptyString(conversation.id) || conversation.id !== activeConversationId) {
    return stop('conversation_mismatch');
  }
  if (binding !== undefined && conversation.id !== binding?.conversationId) {
    return stop('conversation_changed');
  }
  if (!latestMessage || latestMessage.direction !== 'incoming' || latestMessage.kind !== 'text'
      || !isNonemptyString(latestMessage.id) || !isNonemptyString(latestMessage.text)) {
    return stop('latest_message_not_incoming_text');
  }
  if (binding !== undefined && (latestMessage.id !== binding.messageId || latestMessage.text !== binding.messageText)) {
    return stop('message_changed');
  }
  if (typeof draftText !== 'string') return stop('draft_unreadable');
  return {
    conversationId: conversation.id,
    messageId: latestMessage.id,
    messageText: latestMessage.text,
    draftText,
  };
}

function sameMessage(observation, original) {
  return observation.conversationId === original.conversationId
    && observation.messageId === original.messageId
    && observation.messageText === original.messageText;
}

// The adapter observes without input and rechecks the expected snapshot at its write boundary.
// It can report "stale" only when no write occurred. Exceptions leave the outcome unknown.
// An optional fallback receives the bound incoming message after local no_match and supplies a verified reply or a stop/handoff.
export function createDraftRunner(adapter, { decideFallback } = {}) {
  const attempts = new Map();

  async function observe(conversationName, binding) {
    try {
      return readActivePrivateChat(await adapter.observe(conversationName), conversationName, binding);
    } catch {
      return stop('observation_unavailable');
    }
  }

  return async function runDraft(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return stop('target_missing');
    const { conversationName, rules, knowledge, binding } = input;
    if (!isNonemptyString(conversationName)) return stop('target_missing');
    const original = await observe(conversationName, binding);
    if (original.status === 'stopped') return original;

    const key = JSON.stringify([original.conversationId, original.messageId]);
    const attempt = attempts.get(key);
    if (attempt) return stop(attempt);
    if (original.draftText !== '') return stop('existing_draft');

    let decision = decideReply(original.messageText, { rules, knowledge });
    if (decision.status === 'handoff' && decision.reason === 'no_match' && typeof decideFallback === 'function') {
      const { conversationId, messageId, messageText } = original;
      attempts.set(key, 'decision_in_progress');
      try {
        decision = await decideFallback({ conversationId, messageId, messageText });
        const evidenceId = decision?.evidenceId;
        if (decision?.status !== 'handoff' && decision?.status !== 'stopped'
            && !(decision?.status === 'reply' && decision.source === 'knowledge' && isNonemptyString(decision.text)
              && (isNonemptyString(evidenceId) || Number.isFinite(evidenceId)))) {
          decision = stop('decision_unavailable');
        }
      } catch {
        decision = stop('decision_unavailable');
      }
      if (decision.status !== 'reply') {
        attempts.delete(key);
        return decision;
      }
    } else if (decision.status !== 'reply') {
      return decision;
    }

    const { text, source, evidenceId } = decision;
    attempts.set(key, 'write_in_progress');
    const before = await observe(conversationName, binding === undefined ? undefined : original);
    if (before.status === 'stopped' || !sameMessage(before, original) || before.draftText !== '') {
      attempts.delete(key);
      if (before.status === 'stopped') return before;
      return stop(before.draftText !== '' ? 'existing_draft' : 'message_changed');
    }

    try {
      const result = await adapter.writeDraft(conversationName, before, text);
      if (result === 'stale') {
        attempts.delete(key);
        return stop('observation_changed_before_write');
      }
      if (result !== 'written') {
        attempts.set(key, 'previous_write_unknown');
        return stop('write_outcome_unknown');
      }
    } catch {
      attempts.set(key, 'previous_write_unknown');
      return stop('write_outcome_unknown');
    }

    const after = await observe(conversationName);
    if (after.status === 'stopped' || !sameMessage(after, before) || after.draftText !== text) {
      attempts.set(key, 'previous_write_unverified');
      return stop('draft_unverified');
    }

    attempts.set(key, 'duplicate_message');
    return { status: 'drafted', source, evidenceId };
  };
}
