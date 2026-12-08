import assert from 'node:assert/strict';
import test from 'node:test';
import { answerText, createAnswerState } from './reference.mjs';

const faq = { kind: 'faq', faqId: 7, chunkHash: 'faq-7', score: 0.91, text: '问：退款多久到账？\n答：三个工作日。' };
const excluded = { kind: 'doc', chunkHash: 'other', score: 0.42, text: '无关内容' };
const request = { text: '　退款多久到账？　', conversationId: 'private-alice' };
const ready = { hits: [faq, excluded], accepted: [faq] };
const gap = { hits: [excluded], accepted: [] };
const never = () => assert.fail('unexpected adapter call');

function withText(text) {
  return { retrieve: () => ready, model: () => ({ text }) };
}

test('FAQ evidence, scene and rules precede the user turn, and the model creates the reply', async () => {
  const result = await answerText({ ...request, sceneNote: '场景说明', isGroup: true,
    config: { aiSelfJudge: true, systemPrompt: '示例客服', temperature: 0.1 },
  }, {
    async retrieve(query, options) {
      assert.equal(query, '退款多久到账？');
      assert.deepEqual(options, { topK: 5, minScore: 0.55, fullScanMax: 8000, lexicalGate: false, contextRadius: 1 });
      return ready;
    },
    async model(messages, options) {
      assert.deepEqual(messages.map(({ role }) => role), ['system', 'system', 'system', 'user']);
      assert.match(messages[0].content, /^示例客服\n\n安全规则[\s\S]+场景说明$/);
      assert.match(messages[1].content, /<<<参考资料 1>>>\n问：退款多久到账？\n答：三个工作日。/);
      assert.doesNotMatch(messages[1].content, /无关内容/);
      assert.match(messages[2].content, /【查不到】[\s\S]+【转人工】[\s\S]+【不回复】/);
      assert.equal(messages[3].content, '退款多久到账？');
      assert.deepEqual(options, { temperature: 0.1, maxTokens: 512, timeoutS: 45 });
      return { text: ' 三个工作日。 ', usage: { prompt_tokens: 16, completionTokens: 4 } };
    },
    getFaqAttachments: async (id) => {
      assert.equal(id, 7);
      return [{ name: 'synthetic.pdf' }];
    },
  });
  assert.equal(result.action, 'reply');
  assert.equal(result.text, '三个工作日。');
  assert.equal(result.shouldSend, true);
  assert.equal(result.knowledgeGap, false);
  assert.equal(result.retrievalScore, 0.91);
  assert.deepEqual(result.retrieved.map(({ accepted }) => accepted), [true, false]);
  assert.deepEqual([result.promptTokens, result.completionTokens], [16, 4]);
  assert.equal(result.attachmentFaq, '退款多久到账？');
  assert.deepEqual(result.attachments, [{ name: 'synthetic.pdf' }]);
});

test('an empty question ignores, while a human keyword precedes quota and retrieval', async () => {
  const adapters = { quotaExceeded: never, retrieve: never, model: never };
  const blank = await answerText({ text: '　\r\n' }, adapters);
  assert.deepEqual([blank.action, blank.reason, blank.shouldSend], ['ignore', '空消息', false]);
  const human = await answerText({ ...request, text: '人工客服', config: { humanKeywords: ['人工'], fallbackText: '请稍候' } }, adapters);
  assert.deepEqual([human.action, human.text, human.reason, human.shouldSend], ['human', '请稍候', '命中转人工关键词', true]);
});

test('not configured ignores and configured retrieval failure falls back without a knowledge gap', async () => {
  const config = { fallbackText: '暂时无法查询', handoffAfterFallbacks: 1 };
  for (const [notConfigured, action, text] of [[true, 'ignore', ''], [false, 'fallback', '暂时无法查询']]) {
    const result = await answerText({ ...request, config }, {
      state: createAnswerState(), model: never, recordGap: never,
      retrieve: () => ({ hits: [], accepted: [], notConfigured, unavailableReason: '合成不可用原因' }),
    });
    assert.deepEqual([result.action, result.text, result.reason, result.knowledgeGap, result.shouldSend],
      [action, text, '合成不可用原因', false, Boolean(text)]);
  }
});

test('no accepted evidence skips the model and an empty fallback suppresses transmission', async () => {
  const result = await answerText(request, { retrieve: () => gap, model: never });
  assert.deepEqual([result.action, result.text, result.knowledgeGap, result.shouldSend], ['fallback', '', true, false]);
  assert.equal(result.reason, '最高相似度 0.42 低于阈值 0.55');
});

test('lexical gate with no explicit availability error remains a knowledge gap', async () => {
  const result = await answerText(request, { retrieve: () => ({ skippedEmbedding: true }), model: never });
  assert.equal(result.reason, '词面无匹配，未调用 Embedding');
  assert.equal(result.knowledgeGap, true);
});

test('inquiries escalate only on the configured count and a successful reply resets it', async () => {
  const events = [];
  const state = createAnswerState();
  const config = { handoffAfterFallbacks: 2, fallbackText: '暂不确定', handoffText: '转接人工' };
  const scoped = { ...request, config, source: '私聊' };
  const adapters = { state, retrieve: () => gap, model: never, recordGap: (...event) => events.push(event) };
  assert.equal((await answerText({ ...scoped, inquiry: false }, adapters)).action, 'fallback');
  assert.equal(events.length, 0);
  assert.equal((await answerText(scoped, adapters)).action, 'fallback');
  assert.equal((await answerText(scoped, { state, ...withText('三个工作日。') })).action, 'reply');
  assert.equal((await answerText(scoped, adapters)).action, 'fallback');
  const result = await answerText(scoped, adapters);
  assert.deepEqual([result.action, result.text, result.reason, result.knowledgeGap],
    ['human', '转接人工', '连续 2 次答不上来，自动转人工', true]);
  assert.deepEqual(events, Array(3).fill(['退款多久到账？', '最高相似度 0.42 低于阈值 0.55', '私聊']));
});

test('handoff streak expires after 1800 seconds and survives a failed gap-store callback', async () => {
  let now = 0;
  const adapters = { state: createAnswerState({ clock: () => now }), retrieve: () => gap, model: never,
    async recordGap() { throw new Error('synthetic persistence failure'); } };
  const scoped = { ...request, config: { handoffAfterFallbacks: 2 } };
  assert.equal((await answerText(scoped, adapters)).action, 'fallback');
  now = 1801;
  assert.equal((await answerText(scoped, adapters)).action, 'fallback');
  now += 1800;
  assert.equal((await answerText(scoped, adapters)).action, 'human');
});

test('model marker precedence, fallback policy and the send predicate are independent of prompting', async () => {
  const config = { fallbackText: '兜底', suppressNoEvidenceReply: false, aiSelfJudge: false };
  for (const [generated, action, knowledgeGap, shouldSend] of [
    ['【不回复】', 'ignore', false, false], ['【查不到】', 'fallback', true, true],
    ['【查不到】 [转 人工】', 'human', false, true], ['　', 'fallback', false, true],
    ['抱歉，我不确定。', 'reply', false, true],
  ]) {
    const result = await answerText({ ...request, config }, withText(generated));
    assert.deepEqual([result.action, result.knowledgeGap, result.shouldSend], [action, knowledgeGap, shouldSend]);
  }
});

test('unanswered model prose and a suspected system prompt leak choose distinct fallbacks', async () => {
  const unanswered = await answerText(request, withText('目前不确定。'));
  assert.deepEqual([unanswered.action, unanswered.knowledgeGap], ['fallback', true]);
  assert.equal(unanswered.reason, '模型表示资料不足，已按知识不足处理');
  const leaked = await answerText({ ...request, config: { systemPrompt: 'ABCDEFGHIJKLMNOP' } }, withText('a b c d e f g h i j k l m n o p'));
  assert.deepEqual([leaked.action, leaked.knowledgeGap], ['fallback', false]);
  assert.equal(leaked.reason, '回复疑似泄漏系统提示词，已丢弃');
});

test('prior user text rewrites retrieval, stored turns keep the original text, and group senders stay isolated', async () => {
  let now = 0;
  const state = createAnswerState({ clock: () => now });
  const group = { conversationId: 'group-a', senderId: 'alice', isGroup: true, config: { historyRounds: 1 } };
  const sent = [];
  const queries = [];
  const adapters = {
    state,
    retrieve(query) { queries.push(query); return ready; },
    model(messages) { sent.push(messages.filter(({ role }) => role !== 'system')); return { text: '三个工作日。' }; },
  };
  await answerText({ ...group, text: '申请退款' }, adapters);
  now = 180;
  await answerText({ ...group, text: '多久？' }, adapters);
  await answerText({ ...group, senderId: 'bob', text: '多久？' }, adapters);
  now = 361;
  await answerText({ ...group, text: '这个呢', remember: false }, adapters);
  assert.deepEqual(queries, ['申请退款', '申请退款 多久？', '多久？', '这个呢']);
  assert.deepEqual(sent.map((turns) => turns.map(({ content }) => content)), [
    ['申请退款'], ['申请退款', '三个工作日。', '多久？'], ['多久？'], ['多久？', '三个工作日。', '这个呢'],
  ]);
  assert.deepEqual(state.turns('group:group-a:alice').map(({ content }) => content), ['多久？', '三个工作日。']);
});

test('quota check runs before retrieval and chat rejection remains a non-send decision', async () => {
  const cap = await answerText(request, { quotaExceeded: () => true, retrieve: never, model: never });
  assert.equal(cap.action, 'quota');
  for (const [message, action] of [['Token 额度用完', 'quota'], ['网络调用异常', 'error']]) {
    const result = await answerText(request, { retrieve: () => ready, model() { throw new Error(message); } });
    assert.deepEqual([result.action, result.reason, result.shouldSend], [action, message, false]);
  }
});
