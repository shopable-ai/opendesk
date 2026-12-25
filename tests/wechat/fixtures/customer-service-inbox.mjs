import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createObserver } from '../../../examples/esp32-usb-hid/wechat/window.mjs';
import { decideReply } from '../../../apps/ai-wechat/opendesk-customer-service/reply-decision.mjs';

const fixture = JSON.parse(readFileSync(new URL('./customer-service-conversation.json', import.meta.url), 'utf8'));
const name = fixture.target.conversationName;
const customerId = 'demo-customer';
export const demoConfig = { port: 8080, projectId: 'demo', modelProvider: 'auto' };
export const demoMessages = [
  { id: 'demo-4', sequence: 4, direction: 'incoming', senderId: customerId, text: '营业时间' },
  { id: 'demo-5', sequence: 5, direction: 'incoming', senderId: customerId, text: fixture.pages[0].at(-1).text },
];

const win = { id: 'demo-window', pid: 1, handle: 2, x: 20, y: 80, width: 880, height: 640,
  title: '微信', exeName: 'WeChat', exePath: '/synthetic/WeChat' };
const line = (text, x, y, width = 84) => ({ text, confidence: 1, bbox: { x, y, width, height: 30 } });
const rowTop = index => 104 + index * 130;

export function createInboxReplay() {
  let screen;
  function show({ messages = demoMessages.slice(-1), trusted = {}, title, selectedIndex = 0,
    badgeIndex = null, secondary = '另一位联系人', messagesPage = true, foreground = true, overlay = false } = {}) {
    const names = [name, secondary];
    const searchOverlay = { ...win, id: 'demo-search', handle: 3, title: 'WeChat',
      x: win.x + 48, y: win.y + 35, width: 368, height: 220 };
    const header = title ?? names[selectedIndex] ?? '其他会话';
    screen = {
      windows: overlay ? [win, searchOverlay] : [win], active: foreground ? win : null,
      selectedIndex, badgeIndex, messagesPage,
      lines: [line('搜索', 170, 40), line(header, 629, 41, 210),
        ...names.map((label, index) => line(label, 235, rowTop(index) + 28, 170)),
        ...messages.map(({ text, direction }, index) => line(text, direction === 'outgoing' ? 1440 : 760, 200 + index * 68))],
      trusted: trusted === null ? null : {
        windowId: win.id, accountId: 'demo-account', threadId: 'demo-private', customerId, epoch: 'demo-epoch',
        conversationName: name, channel: 'private', takeover: false, draft: '', unreadCount: messages.length,
        newest: true, messages, ...trusted,
      },
    };
  }
  show();
  const ImageColor = {
    getSize: () => [1760, 1280], loadBase64: image => image,
    pixel: (image, x, y) => {
      if (x === 56 && y === 244) return image.messagesPage ? '#10c065' : '#ffffff';
      if (x === 216 && y === rowTop(image.selectedIndex) + 23) return '#50a976';
      return x > 1400 ? '#95ec69' : '#eeeef0';
    },
    findColorBlocks: (image, color) => {
      if (color === '#e75f59') {
        return image.badgeIndex === null ? [] : [{ x: 207, y: rowTop(image.badgeIndex) + 19, width: 18, height: 18, area: 236 }];
      }
      return image.selectedIndex === null ? [] : [{ x: 121, y: rowTop(image.selectedIndex), width: 479, height: 128, area: 54098 }];
    },
  };
  const Vision = { runOCR: ({ imagePath }) => ({ lines: imagePath.lines, provider: 'apple' }) };
  const observer = createObserver({ ImageColor, Vision,
    window: { list: () => screen.windows, getActiveWindow: async () => screen.active },
    page: { screenshot: async () => screen },
  }, { evidence: () => undefined, save: () => {} });
  return {
    show,
    async observe() {
      const snapshot = screen;
      const frame = await observer.detectPage('synthetic-replay');
      if (screen !== snapshot || frame.png !== snapshot) throw Error('Synthetic screen changed during observation');
      return { frame, trusted: snapshot.trusted };
    },
    sources: { ImageColor, Vision, color: observer.color },
  };
}

export function queryDemoKnowledge(payload) {
  if (payload.channel !== 'generic' || payload.delivery_mode !== 'draft' ||
      payload.product_slug !== demoConfig.projectId) throw Error('Unexpected synthetic Query request');
  const matches = payload.query.split('\n\n').map(text => decideReply(text, { knowledge: fixture.knowledge }));
  const answer = matches[0];
  const supported = answer.status === 'reply' && matches.every(part => part.evidenceId === answer.evidenceId);
  const hits = supported ? [{ knowledge_id: answer.evidenceId, status: 'hit', source_original: answer.text,
    answer_hash: createHash('sha256').update(JSON.stringify(answer.text)).digest('hex') }] : [];
  return { status: 200, data: { code: 0, message: 'ok', data: {
    request_id: payload.request_id, product_slug: payload.product_slug,
    delivery_mode_applied: 'draft', delivery_status: 'draft_only', direct_reply_allowed: false,
    selected_answer_strategy: 'rag_raw', model_call_counts: { total_provider_requests: 0 },
    coverage: { status: supported ? 'full' : 'unknown', locked_hits: hits }, review_answer: supported ? answer.text : '',
  } } };
}
