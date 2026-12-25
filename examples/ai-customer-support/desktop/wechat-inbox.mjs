import './query-api-adapter.js';
import './wechat-review.js';
import { readConversationList, readHistory } from '../../esp32-usb-hid/wechat/messages.mjs';
import { sameWindow } from '../../esp32-usb-hid/wechat/window.mjs';

const id = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;
const sequence = value => Number.isSafeInteger(value) && value > 0;
const manual = reason => ({ kind: 'manual', reason });

// frame and color come from the existing window observer. The visual candidates
// retain their uncertainty and can be shown without an identity provider.
export function readWechatInbox(frame, sources) {
  if (frame.target.searchOverlay) return { page: 'search' };
  if (!frame.messagesSelected || !frame.searchPlaceholder) return { page: 'unknown' };

  const list = readConversationList(frame, sources);
  const selected = list.items.filter(row => row.signals.header);
  const active = selected.length === 1 ? selected[0] : null;
  const conversations = list.items.map(row => ({
    name: row.name, unreadState: row.unreadState, unreadCount: row.unreadCount,
    channel: row.conversationType, selected: row === active,
  }));
  const history = active ? readHistory(frame, sources.color).map(({ kind, direction, text, clipped }) =>
    ({ kind, direction, text, clipped: clipped === true })) : [];
  return { page: 'messages', listState: list.state, conversations, history };
}

// The trusted source supplies a window-bound observation, a context epoch and
// the entire unread tail at the confirmed newest edge. These fields cannot be
// filled by the visual adapter, even when a badge and bubble text look right.
function bind({ frame, trusted, inbox }) {
  if (inbox.page !== 'messages') return manual('page-unconfirmed');
  if (inbox.listState !== 'visible-only') return manual('list-unconfirmed');
  const active = inbox.conversations.find(row => row.selected);
  if (!active) return manual('active-conversation-unconfirmed');
  if (active.channel === 'group' || active.channel === 'system') return { kind: 'ignore', reason: active.channel };
  if (!trusted || trusted.windowId !== frame.target.id || trusted.conversationName !== active.name ||
      ![trusted.windowId, trusted.accountId, trusted.threadId, trusted.customerId, trusted.epoch].every(id)) {
    return manual('identity-unconfirmed');
  }
  if (trusted.channel === 'group' || trusted.channel === 'system') return { kind: 'ignore', reason: trusted.channel };
  if (trusted.channel !== 'private') return manual('identity-unconfirmed');
  if (trusted.takeover !== false || trusted.draft !== '') return manual('operator');
  if (trusted.unreadCount === 0) return { kind: 'ignore', reason: 'read' };
  if (!sequence(trusted.unreadCount) || trusted.unreadCount > 32 || trusted.newest !== true ||
      !Array.isArray(trusted.messages) || trusted.messages.length !== trusted.unreadCount) {
    return manual('unread-tail-unconfirmed');
  }

  const rows = inbox.history.filter(row => row.kind !== 'time-label').slice(-trusted.unreadCount);
  const messages = [];
  const ids = new Set();
  for (const [index, item] of trusted.messages.entries()) {
    const visible = rows[index];
    if (!id(item?.id) || ids.has(item.id) || !sequence(item.sequence) ||
        (index > 0 && item.sequence !== messages[index - 1].sequence + 1) || !id(item.senderId) ||
        !['incoming', 'outgoing'].includes(item.direction) || !visible || visible.kind !== 'text-bubble' ||
        visible.clipped || visible.direction !== item.direction || visible.text !== item.text ||
        typeof item.text !== 'string' || !item.text.trim()) return manual('message-unconfirmed');
    ids.add(item.id);
    messages.push({ id: item.id, sequence: item.sequence, direction: item.direction, senderId: item.senderId, text: item.text });
  }

  const latest = messages.at(-1);
  if (latest.direction === 'outgoing' && latest.senderId === trusted.accountId) return { kind: 'ignore', reason: 'self' };
  if (messages.some(row => row.direction !== 'incoming' || row.senderId !== trusted.customerId ||
      row.senderId === trusted.accountId)) return manual('sender-unconfirmed');
  const question = messages.map(row => row.text).join('\n\n');
  if (question.length > 4000) return manual('unsupported');
  return {
    kind: 'eligible', window: { ...frame.target }, context: JSON.stringify([trusted.epoch, messages]), messages,
    input: { accountId: trusted.accountId, threadId: trusted.threadId, customerId: trusted.customerId,
      senderId: latest.senderId, messageId: latest.id, text: question, channel: 'private', who: 'customer',
      unread: true, latest: true, identityVerified: true, takeover: false, draft: '' },
  };
}

// observe() returns a fresh {frame, trusted} pair from the same observation.
// claim() atomically reserves a message before query(), across pollers/restarts.
export function createWechatInboxReview({ observe, sources, claim, requestId, query, config }) {
  let pending = false;
  async function read() {
    try {
      const { frame, trusted } = await observe();
      return bind({ frame, trusted, inbox: readWechatInbox(frame, sources) });
    } catch {
      return manual('observation-unavailable');
    }
  }

  return async function poll() {
    if (pending) return { kind: 'busy' };
    pending = true;
    try {
      const initial = await read();
      if (initial.kind !== 'eligible') return initial;

      // The durable claim owns deduplication. WX-04 owns the Query envelope,
      // evidence validation, request binding and single-use review result.
      const request = globalThis.OpenDeskWeChatReview.create(config).prepare(initial.input, requestId());
      if (request.kind !== 'draft-request') return request;
      const { accountId, threadId, messageId } = initial.input;
      try {
        const reserved = await claim({ accountId, threadId, messageId, sequence: initial.messages.at(-1).sequence });
        if (reserved === false) return { kind: 'duplicate' };
        if (reserved !== true) return manual('checkpoint-unavailable');
      } catch {
        return manual('checkpoint-unavailable');
      }

      let response;
      try {
        response = await query(request.payload);
      } catch {
        return manual('query-unavailable');
      }
      const current = await read();
      if (current.kind !== 'eligible' || current.context !== initial.context ||
          !sameWindow(initial.window, current.window) || initial.window.exePath !== current.window.exePath) {
        return manual('stale');
      }
      const result = request.finish(current.input, response);
      return result.kind === 'review' ? { ...result, messages: initial.messages } : result;
    } finally {
      pending = false;
    }
  };
}
