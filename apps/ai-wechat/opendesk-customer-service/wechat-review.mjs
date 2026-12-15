import { createDraftRunner } from './draft-flow.mjs';
import { decideReply } from './reply-decision.mjs';

const id = value => typeof value === 'string' && value.trim().length > 0;
const unknownHistory = { state: 'unavailable', items: [], olderBoundary: 'unknown', latestBoundary: 'unknown' };

export function mergeHistory(newer, older) {
  const recent = newer.items;
  const previous = older.items;
  const olderIds = new Set(previous.map(row => row.id));
  const newerIds = new Set(recent.map(row => row.id));
  const refused = { ...newer, state: 'overlap-unconfirmed' };
  if ([...recent, ...previous].some(row => !id(row.id)) ||
      olderIds.size !== previous.length || newerIds.size !== recent.length) return refused;
  const length = recent.filter(row => olderIds.has(row.id)).length;
  if (!length || !previous.slice(-length).every((row, i) =>
    row.id === recent[i].id && row.direction === recent[i].direction &&
    row.kind === recent[i].kind && row.text === recent[i].text)) return refused;
  return { state: 'merged', items: previous.slice(0, -length).concat(recent),
    olderBoundary: older.olderBoundary, latestBoundary: newer.latestBoundary };
}

function scopeStop(snapshot, target) {
  if (!snapshot) return 'observation_unavailable';
  if (snapshot.reason) return snapshot.reason;
  if (snapshot.foreground !== true) return 'window_not_foreground';
  if (!id(snapshot.windowId) || snapshot.windowId !== target.windowId) return 'window_changed';
  if (!id(snapshot.accountId) || snapshot.accountId !== target.accountId) return 'account_unconfirmed';
  const matches = snapshot.matches;
  if (!Array.isArray(matches)) return 'session_identity_unconfirmed';
  if (matches.length > 1) return 'conversation_ambiguous';
  if (!matches.length) return 'conversation_not_found';
  const conversation = matches[0];
  if (conversation?.name !== target.conversationName || conversation.kind !== 'private' ||
      !id(snapshot.activeConversationId) || conversation.id !== snapshot.activeConversationId ||
      snapshot.activeConversationId !== target.conversationId) return 'conversation_mismatch';
  return null;
}

function inspect(snapshot, target) {
  const reason = scopeStop(snapshot, target);
  if (reason) return { reason };
  if (snapshot.history?.latestBoundary !== 'reached' || !Array.isArray(snapshot.history.items)) {
    return { reason: 'history_boundary_unconfirmed' };
  }
  const rows = snapshot.history.items.filter(row => row.kind !== 'time-label');
  const latestMessage = rows[rows.length - 1];
  if (latestMessage?.direction !== 'incoming' || latestMessage.kind !== 'text' || !id(latestMessage.text)) {
    return { reason: 'latest_message_not_incoming_text' };
  }
  if (!id(latestMessage.id) || rows.filter(row => row.id === latestMessage.id).length !== 1) {
    return { reason: 'message_instance_unconfirmed' };
  }
  return { latestMessage };
}

// The driver supplies fresh observations. Its conditional write must check every
// expected field at the side-effect boundary, and may report stale only before input.
export function createWechatReview({ mode, target, knowledge, rules, driver, isActive = () => true }) {
  let busy = false;
  let revision = 0;
  let lastFailure = null;
  let unknown = null;
  let review = null;
  let approvedText = null;
  let current = null;
  let accumulated = null;
  const drafted = new Set();
  let state = { mode, revision, conversationName: target.conversationName, observation: null,
    latestMessage: null, recommendation: null, status: 'idle', reason: null, canWrite: false, canScroll: false };

  const update = fields => (state = { ...state, ...fields, revision: ++revision });
  const run = createDraftRunner({
    async observe() {
      current = await read();
      const { reason, latestMessage } = inspect(current, target);
      lastFailure = reason;
      if (reason) return null;
      return { matches: current.matches, activeConversationId: current.activeConversationId,
        draftText: current.draftText, latestMessage };
    },
    async writeDraft(_name, expected, text) {
      if (!isActive() || text !== approvedText) return 'stale';
      return driver.writeDraft({ ...expected, accountId: target.accountId, windowId: target.windowId }, text);
    },
  });

  async function read() {
    try { return await driver.observe(); } catch { return null; }
  }

  function view(snapshot, history = snapshot?.history) {
    return {
      observation: snapshot?.conversations ? { conversations: snapshot.conversations, history: history || unknownHistory } : null,
      draftText: !scopeStop(snapshot, target) && typeof snapshot?.draftText === 'string' ? snapshot.draftText : undefined,
      canScroll: snapshot?.canScroll === true && (typeof driver.observeOlderHistory === 'function' ||
        (typeof driver.scrollHistory === 'function' && !scopeStop(snapshot, target))),
    };
  }

  function fromObservation(snapshot) {
    review = null;
    const { reason, latestMessage } = inspect(snapshot, target);
    const message = latestMessage ? { id: latestMessage.id, text: latestMessage.text } : null;
    const common = { ...view(snapshot), latestMessage: message, recommendation: null, canWrite: false };
    if (unknown) return update({ ...common, canScroll: false, status: 'unknown', ...unknown });
    if (reason) return update({ ...common, status: 'stopped', reason });
    if (drafted.has(message.id)) return update({ ...common, status: 'stopped', reason: 'duplicate_message' });
    const decision = decideReply(message.text, { rules, knowledge });
    if (decision.status !== 'reply') return update({ ...common, ...decision });
    const recommendation = { text: decision.text, source: decision.source, evidenceId: decision.evidenceId,
      reviewId: String(revision + 1) };
    let blocked = null;
    if (typeof snapshot.draftText !== 'string') blocked = 'draft_unreadable';
    else if (snapshot.draftText !== '') blocked = 'existing_draft';
    else if (typeof driver.writeDraft !== 'function') blocked = 'write_capability_unavailable';
    if (!blocked) review = { recommendation, message };
    return update({ ...common, recommendation, canWrite: !blocked, status: blocked ? 'stopped' : 'ready', reason: blocked });
  }

  async function action(work) {
    if (busy || !isActive()) return null;
    busy = true;
    try { return await work(); } finally { busy = false; }
  }

  const refresh = () => action(async () => {
    current = await read();
    accumulated = current?.history || null;
    return fromObservation(current);
  });

  const scroll = () => action(async () => {
    review = null;
    const base = { canWrite: false, latestMessage: null, recommendation: null, status: 'stopped' };
    if (!state.canScroll || unknown) return update({ ...base, status: unknown ? 'unknown' : 'stopped',
      reason: unknown?.reason || 'scroll_capability_unavailable' });
    if (typeof driver.observeOlderHistory === 'function') {
      let visual;
      try { visual = await driver.observeOlderHistory(); } catch { visual = null; }
      return update({ ...view(visual), ...base, reason: visual?.reason || 'observation_unavailable' });
    }
    let result;
    try { result = await driver.scrollHistory(target); } catch { result = null; }
    const stopped = scopeStop(result, target);
    if (stopped || !result?.history || !accumulated) {
      accumulated = null;
      return update({ ...view(result), ...base, reason: stopped || 'observation_unavailable' });
    }
    accumulated = mergeHistory(accumulated, result.history);
    const reason = accumulated.state === 'merged' ? 'history_page_observed' : 'overlap_unconfirmed';
    return update({ ...view(result, accumulated), ...base, reason });
  });

  const write = reviewId => action(async () => {
    if (unknown) return update({ status: 'unknown', ...unknown, canWrite: false });
    const selected = review;
    review = null;
    if (!selected || selected.recommendation.reviewId !== reviewId) {
      return update({ status: 'stopped', canWrite: false,
        reason: state.latestMessage && drafted.has(state.latestMessage.id) ? 'duplicate_message' : 'invalid_review' });
    }
    const { message } = selected;
    approvedText = selected.recommendation.text;
    let result;
    try {
      result = await run({ conversationName: target.conversationName, rules, knowledge,
        binding: { conversationId: target.conversationId, messageId: message.id, messageText: message.text } });
    } finally {
      approvedText = null;
    }
    let reason = result.reason === 'observation_unavailable' ? lastFailure || result.reason : result.reason;
    if (result.status === 'drafted') {
      drafted.add(message.id);
      reason = 'verified_draft';
    }
    if (['write_outcome_unknown', 'draft_unverified', 'previous_write_unknown', 'previous_write_unverified'].includes(reason)) {
      unknown = { reason, recommendation: selected.recommendation };
    }
    const { latestMessage } = inspect(current, target);
    const retain = result.status === 'drafted' || unknown;
    const display = view(current);
    return update({ ...display, latestMessage: latestMessage ? { id: latestMessage.id, text: latestMessage.text } : null,
      status: unknown ? 'unknown' : result.status, reason, canWrite: false, canScroll: !unknown && display.canScroll,
      recommendation: retain ? selected.recommendation : null });
  });

  return { getState: () => state, refresh, scroll, write };
}
