import assert from 'node:assert/strict';
import test from 'node:test';
import { answerText, createAnswerState } from './answer/reference.mjs';
import { createTextSupport, historyKey, mergeUserTexts } from './customer-support-reference.mjs';
import { searchKnowledge } from './retrieval-context/reference.mjs';
import { matchTextActions } from './text-actions/index.mjs';

function controlledPool() {
  const tasks = [];
  const pool = {
    submit(run, item) {
      const task = { run, item };
      tasks.push(task);
      return { addDoneCallback(done) { task.done = done; } };
    },
    async drain() {
      while (tasks.length) {
        const { run, item, done } = tasks.shift();
        await run(item);
        done();
      }
    },
    shutdown() { tasks.length = 0; },
  };
  return pool;
}

const direct = { conversationId: 'peer', senderId: 'peer', isPrivate: true, content: '请问售后时间？' };
const managed = { enabled: true, isManaged: () => true };

test('ordinary actions take precedence over dedicated AI rules and the fallback queue', () => {
  const action = { text: '演示售后时间', delay: 1 };
  const service = createTextSupport({
    matchOrdinary: () => [action],
    aiRules: { hasRulesFor: () => assert.fail('dedicated rules were evaluated') },
    fallback: { ...managed, isManaged: () => assert.fail('fallback was evaluated') },
    queueOptions: { pool: controlledPool() },
  });
  assert.deepEqual(service.receive(direct), { route: 'ordinary-rule', actions: [{ kind: 'rule-reply', action }] });
});

test('dedicated rules receive the resolved owner and notify-only suppresses the rule model', () => {
  const message = { ...direct, isPrivate: false, isGroup: true, conversationId: 'room', roomName: '演示群',
    mentionsMe: true, senderName: '演示用户' };
  const action = { notifyOnly: true, aiQuestion: '演示专用问题' };
  const roomConfig = { notifyOnly: true };
  const service = createTextSupport({
    matchOrdinary(_message, config) { assert.equal(config, roomConfig); return []; },
    configFor: () => roomConfig,
    resolveRuleTarget: () => 'configured-owner',
    aiRules: {
      hasRulesFor: id => id === 'configured-owner',
      match(input, config, options) {
        assert.equal(input, message);
        assert.equal(config, roomConfig);
        assert.deepEqual(options, { conversationId: 'configured-owner', atMe: true, senderName: '演示用户', groupName: '演示群' });
        return action;
      },
    },
    fallback: { ...managed, isManaged: () => assert.fail('fallback was evaluated') },
    queueOptions: { pool: controlledPool() },
  });
  assert.deepEqual(service.receive(message), { route: 'ai-rule', actions: [{ kind: 'notify', action }] });
  action.notifyOnly = false;
  assert.deepEqual(service.receive(message), { route: 'ai-rule', actions: [{ kind: 'ask-rule-ai', action }] });
});

test('cards and sender cooldown end routing before the fallback checks', () => {
  const queueOptions = { pool: controlledPool() };
  const fallback = { ...managed, isManaged: () => assert.fail('fallback was evaluated') };
  const card = createTextSupport({
    matchOrdinary: () => [],
    aiRules: { hasRulesFor: () => assert.fail('dedicated rules were evaluated') },
    fallback, queueOptions,
  });
  assert.deepEqual(card.receive({ ...direct, isAppCard: true }), { route: 'suppressed', reason: 'card' });
  const cooldown = createTextSupport({
    matchOrdinary: () => [],
    aiRules: { hasRulesFor: () => true, match: () => ({ text: '回复' }) },
    senderCoolingDown: () => true, fallback, queueOptions,
  });
  assert.deepEqual(cooldown.receive(direct), { route: 'suppressed', reason: 'sender-cooldown' });
});

test('an exception from the dedicated matcher is reported and yields to the fallback queue', () => {
  const error = new Error('synthetic matching failure');
  const calls = [];
  const service = createTextSupport({
    matchOrdinary: () => [],
    aiRules: { hasRulesFor: () => true, match() { throw error; } },
    onAiRuleError: (cause, message) => calls.push([cause, message]),
    fallback: managed,
    queueOptions: { pool: controlledPool() },
  });
  assert.deepEqual(service.receive(direct), { route: 'ai-queue', key: 'peer', accepted: true });
  assert.deepEqual(calls, [[error, direct]]);
});

test('fallback gates short-circuit and a closed queue exposes submit rejection', () => {
  const calls = [];
  const pool = controlledPool();
  const service = createTextSupport({
    matchOrdinary: () => [],
    fallback: {
      enabled: true,
      isManaged(id) { calls.push('managed'); return id === 'room'; },
      ignoresSender(_id, senderId) { calls.push('sender'); return senderId === 'ignored'; },
      groupTrigger() { calls.push('trigger'); return 'question'; },
      handoffFor(key) { calls.push(key); return key.endsWith(':staff') ? {} : null; },
    },
    queueOptions: { pool },
  });
  assert.deepEqual(service.receive(direct), { route: 'suppressed', reason: 'unmanaged' });
  assert.deepEqual(calls.splice(0), ['managed']);
  const group = { ...direct, isGroup: true, conversationId: 'room' };
  assert.deepEqual(service.receive({ ...group, senderId: 'ignored' }), { route: 'suppressed', reason: 'ignored-sender' });
  assert.deepEqual(calls.splice(0), ['managed', 'sender']);
  assert.deepEqual(service.receive({ ...group, content: '一般陈述' }), { route: 'suppressed', reason: 'group-trigger' });
  assert.deepEqual(calls.splice(0), ['managed', 'sender', 'trigger']);
  assert.deepEqual(service.receive({ ...group, senderId: 'staff' }), { route: 'suppressed', reason: 'active-handoff' });
  assert.deepEqual(calls.splice(0), ['managed', 'sender', 'trigger', 'group:room:staff']);
  service.stop();
  assert.deepEqual(service.receive(group), { route: 'ai-queue', key: 'group:room:peer', accepted: false });
});

test('worker merges pending text and isolates group senders while keeping the first payload', async () => {
  const pool = controlledPool();
  const requests = [];
  const decisions = [];
  const service = createTextSupport({
    matchOrdinary: () => [], fallback: managed,
    queueOptions: { pool, monotonic: () => 0 },
    answer: async request => { requests.push(request); return { action: 'skip', shouldSend: false }; },
    onDecision: decision => decisions.push(decision),
  });
  const group = { ...direct, conversationId: 'room', isGroup: true, roomName: '演示群', senderName: '甲' };
  assert.equal(service.receive(group).key, 'group:room:peer');
  service.receive({ ...group, content: '  我有一笔订单  ' });
  assert.equal(service.receive({ ...group, senderId: 'other', senderName: '乙', content: '你好' }).key, 'group:room:other');
  service.receive({ ...group, content: '怎么处理？', senderName: '频道改名后的甲' });
  service.receive({ ...group, content: '我有一笔订单' });
  await pool.drain();
  assert.deepEqual(requests.map(({ key, text, inquiry }) => [key, text, inquiry]), [
    ['group:room:peer', '请问售后时间？', true],
    ['group:room:other', '你好', false],
    ['group:room:peer', '我有一笔订单\n怎么处理？', true],
  ]);
  assert.equal(requests[2].sceneNote, '当前是群聊「演示群」，正在跟你说话的是「甲」。');
  assert.ok(decisions.every(decision => decision.actions.length === 0));
  assert.equal(historyKey({ senderId: 'private-fallback' }), 'private-fallback');
  assert.equal(historyKey({ conversationId: 'room', isGroup: true }), 'group:room:?');
  assert.equal(mergeUserTexts([' ', null, ' first ', 'second', 'first']), 'first\nsecond');
});

const faqQuestion = '演示订单怎么退款？';
const faqAnswer = '打开演示订单并选择申请退款。';
const snapshot = {
  chunks: [{ kind: 'faq', faqId: 1, text: faqQuestion, question: faqQuestion, answer: faqAnswer }],
  vectors: [[1, 0]], fingerprint: 'synthetic-embedding-v1', vectorReady: true,
};
const rules = [{ enabled: true, targetType: 'all', keywords: ['人工服务时间'], privateReplies: ['演示客服在线。'], privateDelay: 750 }];

function supportFixture({ model, config, retrievedSnapshot = snapshot } = {}) {
  const pool = controlledPool();
  const events = [];
  const state = createAnswerState();
  const activeHandoffs = new Map();
  const support = createTextSupport({
    matchOrdinary: message => matchTextActions(message, rules),
    fallback: { ...managed, handoffFor: key => activeHandoffs.get(key) },
    queueOptions: { pool },
    answer: request => answerText({ ...request, config }, {
      state,
      retrieve: (query, options) => searchKnowledge(query, retrievedSnapshot, {
        ...options,
        embedQuery: async query => ({
          vector: query.includes('退款') ? [1, 0] : [0, 1], fingerprint: 'synthetic-embedding-v1',
        }),
      }),
      model: model ?? (() => {
        events.push({ type: 'unexpected-model-call' });
        assert.fail('model was called without accepted knowledge');
      }),
      recordGap: (text, reason, source) => events.push({ type: 'gap', text, reason, source }),
    }),
    onHandoff(event) {
      activeHandoffs.set(event.key, event.result);
      events.push({ type: 'handoff', ...event });
    },
    onDecision: event => events.push({ type: 'decision', ...event }),
  });
  return { support, pool, events, state };
}

test('end to end: ordinary rule selects a private reply and never schedules the AI worker', async () => {
  const { support, pool, events } = supportFixture();
  const message = { ...direct, content: '人工服务时间' };
  const { route, actions } = support.receive(message);
  assert.equal(route, 'ordinary-rule');
  assert.equal(actions[0].kind, 'rule-reply');
  assert.equal(actions[0].action.text, '演示客服在线。');
  assert.equal(actions[0].action.delay, 0.75);
  assert.equal(actions[0].action.message, message);
  await pool.drain();
  assert.deepEqual(events, []);
});

test('end to end: ranked FAQ evidence reaches the model, then produces a text action and history', async () => {
  let calls = 0;
  const { support, pool, events, state } = supportFixture({
    model: async messages => {
      calls += 1;
      assert.ok(messages.some(({ content }) => content.includes(faqAnswer)));
      assert.equal(messages.at(-1).content, faqQuestion);
      return { text: faqAnswer, usage: { completionTokens: 7 } };
    },
  });
  const message = { ...direct, content: faqQuestion };
  assert.deepEqual(support.receive(message), { route: 'ai-queue', key: 'peer', accepted: true });
  await pool.drain();
  assert.equal(calls, 1);
  assert.deepEqual(events.map(event => event.type), ['decision']);
  assert.equal(events[0].result.acceptedCount, 1);
  assert.equal(events[0].result.retrieved[0].faqId, 1);
  assert.equal(events[0].result.completionTokens, 7);
  assert.deepEqual(events[0].actions, [{ kind: 'text', message, text: faqAnswer }]);
  assert.deepEqual(state.turns('peer'), [
    { role: 'user', content: faqQuestion }, { role: 'assistant', content: faqAnswer },
  ]);
});

test('end to end: consecutive knowledge gaps start handoff without a customer reply', async () => {
  const { support, pool, events, state } = supportFixture({ config: { handoffAfterFallbacks: 2 } });
  const message = { ...direct, content: '请问演示包裹能否寄到月球基地？' };
  support.receive(message);
  await pool.drain();
  assert.deepEqual(events.map(event => event.type), ['gap', 'decision']);
  assert.equal(events[1].result.action, 'fallback');
  assert.deepEqual(events[1].actions, []);

  support.receive({ ...message, content: '请问演示包裹能否从月球基地自取？' });
  await pool.drain();
  assert.deepEqual(events.map(event => event.type), ['gap', 'decision', 'gap', 'handoff', 'decision']);
  assert.equal(events[3].key, 'peer');
  assert.equal(events[4].result.action, 'human');
  assert.deepEqual(events[4].actions, []);
  assert.deepEqual(state.turns('peer'), []);
  assert.deepEqual(support.receive(message), { route: 'suppressed', reason: 'active-handoff' });
});

test('end to end: unconfigured index stops before model, gap recording or handoff', async () => {
  const { support, pool, events } = supportFixture({
    config: { handoffAfterFallbacks: 1 }, retrievedSnapshot: { ...snapshot, fingerprint: '' },
  });
  support.receive({ ...direct, content: faqQuestion });
  await pool.drain();
  assert.deepEqual(events.map(event => event.type), ['decision']);
  assert.equal(events[0].result.action, 'ignore');
  assert.match(events[0].result.reason, /没有建立索引/);
  assert.deepEqual(events[0].actions, []);
});
