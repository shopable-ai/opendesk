import { requireMessages } from '../../../examples/esp32-usb-hid/wechat/conversation.mjs';
import { captureHistoryPage, compareHistoryPages, readConversationList } from '../../../examples/esp32-usb-hid/wechat/messages.mjs';
import { createObserver, sameWindow } from '../../../examples/esp32-usb-hid/wechat/window.mjs';

// The current HID reader exposes visual candidates. It supplies no verified
// account, stable message IDs, latest edge, or composer value. Keep the missing
// fields null so that callers cannot use the candidates as write preconditions.
export function createWechatHidObserver(runtime, { conversationName }) {
  const { window, page, ImageColor, Vision } = runtime;
  const observer = createObserver({ window, ImageColor,
    page: { screenshot: async ({ path: _path, returnType: _returnType, ...options }) =>
      page.screenshot({ ...options, returnType: 'base64' }) },
    Vision: { runOCR: ({ imagePath, ...options }) => Vision.runOCR({ ...options, imageBase64: imagePath }) },
  }, { evidence: () => undefined, save: () => {} });
  let boundWindow = null;
  let viewport = null;
  let history = [];

  async function capture() {
    const candidates = window.list({ app: { bundleId: 'com.tencent.xinWeChat' } });
    const active = await window.getActiveWindow();
    if (!candidates.some(candidate => sameWindow(active, candidate))) return { reason: 'window_not_foreground' };
    if (boundWindow && (!sameWindow(boundWindow, active) || boundWindow.exePath !== active.exePath)) {
      return { reason: 'window_changed' };
    }
    const frame = await observer.detectPage('customer-service-visible');
    if (!sameWindow(frame.target, active)) return { reason: 'window_changed' };
    boundWindow = frame.target;
    requireMessages(frame);
    const list = readConversationList(frame);
    const conversations = { state: list.state, items: list.items.map(({ name }) => ({ name })) };
    const namedRows = list.items.filter(row => row.name === conversationName);
    const selectedTitle = frame.titles.length === 1 && frame.titles[0] === conversationName;
    let reason = 'account_unconfirmed';
    if (namedRows.length > 1) reason = 'conversation_ambiguous';
    else if (!selectedTitle) reason = 'conversation_mismatch';
    else if (namedRows.length !== 1) reason = 'session_identity_unconfirmed';
    const canScroll = reason === 'account_unconfirmed';
    return { reason, foreground: true, windowId: frame.target.id, accountId: null, activeConversationId: null,
      matches: null, draftText: null, conversations, canScroll,
      viewportPage: canScroll ? captureHistoryPage(frame, observer.color, conversationName) : null };
  }

  function present(snapshot, historyState, combined) {
    const { viewportPage, ...state } = snapshot;
    const items = combined ?? viewportPage?.items ?? [];
    return { ...state, history: { state: historyState, olderBoundary: 'unknown', latestBoundary: 'unknown',
      items: items.map(row => ({ id: null, kind: row.kind === 'text-bubble' ? 'text' : row.kind,
        direction: row.direction, text: row.text })) } };
  }

  return {
    async observe() {
      viewport = null;
      history = [];
      const snapshot = await capture();
      if (snapshot.canScroll) {
        viewport = snapshot.viewportPage;
        history = viewport.items;
      }
      return present(snapshot, 'visible-only');
    },
    async observeOlderHistory() {
      const previous = viewport;
      const accumulated = history;
      viewport = null;
      history = [];
      const snapshot = await capture();
      if (!snapshot.canScroll) return present(snapshot, 'unavailable');
      viewport = snapshot.viewportPage;
      history = viewport.items;
      if (!previous) return present(snapshot, 'visible-only');
      const overlap = compareHistoryPages(previous, viewport);
      if (overlap.state !== 'merged') return present(snapshot, overlap.state);
      history = viewport.items.slice(0, overlap.added).concat(accumulated);
      return present(snapshot, 'visual-overlap', history);
    },
    audit: () => ({ writes: 0, sends: 0 }),
  };
}
