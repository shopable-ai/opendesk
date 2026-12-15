import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWechatHidObserver } from '../../apps/ai-wechat/opendesk-customer-service/wechat-hid-observer.mjs';
import { createWechatReview } from '../../apps/ai-wechat/opendesk-customer-service/wechat-review.mjs';

const conversationName = '客服测试私聊';
const target = { id: 'window-1', pid: 1, handle: 20, x: 0, y: 0, width: 880, height: 640,
  title: '微信', exeName: 'WeChat', exePath: '/WeChat' };
const line = (text, x, y) => ({ text, confidence: 0.9, bbox: { x, y, width: 60, height: 30 } });
const page = (rows, title = conversationName, secondary = '另一位联系人') => [
  line('搜索', 170, 40), line(title, 660, 40), line(conversationName, 234, 132), line(secondary, 234, 262),
  ...rows.map(([text, direction], i) => line(text, direction === 'incoming' ? 760 : 1440, 200 + 68 * i)),
];

const recent = [['接点甲', 'incoming'], ['接点乙', 'outgoing'], ['重复', 'incoming'], ['重复', 'incoming']];
const older = [['前一条', 'incoming'], ...recent.slice(0, 2)];

function setup(initialLines) {
  let lines = initialLines;
  const runtime = {
    window: { list: () => [target], getActiveWindow: async () => target },
    page: { screenshot: async () => 'current-viewport' },
    ImageColor: { getSize: () => [1760, 1280], pixel: (_, x) => x === 56 || x > 1400 ? '#95ec69' : '#eeeef0' },
    Vision: { runOCR: () => ({ lines }) },
  };
  const driver = createWechatHidObserver(runtime, { conversationName });
  const review = createWechatReview({ mode: 'wechat', target: { conversationName }, driver });
  return { driver, review, display: frame => { lines = frame; } };
}

test('passive history combines visual overlap while retaining repeated rows and unknown identities', async () => {
  const { driver, review, display } = setup(page(recent));
  assert.equal((await review.refresh()).canScroll, true);
  display(page(older));
  const state = await review.scroll();
  assert.equal(state.reason, 'account_unconfirmed');
  assert.equal(state.canWrite, false);
  assert.equal(state.recommendation, null);
  const { history } = state.observation;
  assert.equal(history.state, 'visual-overlap');
  assert.equal(history.latestBoundary, 'unknown');
  assert.equal(history.olderBoundary, 'unknown');
  assert.deepEqual(history.items.map(row => [row.text, row.direction]), older.slice(0, 1).concat(recent));
  assert.ok(history.items.every(row => row.id === null));
  assert.deepEqual(driver.audit(), { writes: 0, sends: 0 });
});

test('an unconfirmed overlap shows only the current viewport and a same-name change drops the baseline', async () => {
  const { review, display } = setup(page(recent));
  await review.refresh();
  const uncertain = [...older, ['遮挡边缘', 'outgoing']];
  display(page(uncertain));
  const unconfirmed = await review.scroll();
  assert.equal(unconfirmed.observation.history.state, 'overlap-unconfirmed');
  assert.deepEqual(unconfirmed.observation.history.items.map(row => row.text), uncertain.map(([text]) => text));
  display(page(older, conversationName, conversationName));
  const ambiguous = await review.scroll();
  assert.equal(ambiguous.reason, 'conversation_ambiguous');
  assert.equal(ambiguous.canScroll, false);
  assert.deepEqual(ambiguous.observation.history.items, []);
  display(page(older));
  const recovered = await review.refresh();
  assert.equal(recovered.canScroll, true);
  assert.equal(recovered.observation.history.state, 'visible-only');
  assert.equal(recovered.canWrite, false);
});
