import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createDraftRunner } from '../../apps/ai-wechat/opendesk-customer-service/draft-flow.mjs';
import { answerText } from '../../apps/ai-wechat/qiangqiang-ai-1.5.2/reference/answer/reference.mjs';
import { searchKnowledge } from '../../apps/ai-wechat/qiangqiang-ai-1.5.2/reference/retrieval-context/reference.mjs';

// Resolve the preview's extensionless import without installing its bundler.
const reviewUrl = new URL('../../examples/ai-customer-support/src/domain/ai.ts', import.meta.url).href;
const reviewResolver = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === reviewUrl && specifier === '../desktop') {
      return next('../desktop.ts', context);
    }
    return next(specifier, context);
  },
});
const { reviewCandidate } = await import(reviewUrl).finally(() => reviewResolver.deregister());

const conversationName = '合成客服私聊';
const faq = {
  kind: 'faq', faqId: 'faq-hours', question: '营业时间？',
  answer: '工作日 09:00 开门。\n周六 10:00 开门。',
};
const distractor = {
  kind: 'faq', faqId: 'faq-exhibits', question: '展品有哪些？', answer: '展出合成模型。',
};
const rule = { id: 'rule-hours', phrases: ['营业时间'], reply: '请查看门店当天的营业公告。' };
const fingerprint = 'synthetic-embedding';
const knowledge = {
  chunks: [faq, distractor].map(item => ({ ...item, text: item.question })),
  vectors: [[1, 0, 0], [0, 1, 0]],
  fingerprint,
  vectorReady: true,
};

function bind(state) {
  return {
    conversationId: state.activeConversationId,
    messageId: state.latestMessage.id,
    messageText: state.latestMessage.text,
  };
}

function channel({ message = faq.question, beforeCompare, writeOutcome = 'written', readbackText } = {}) {
  const state = {
    matches: [{ id: 'chat-1', name: conversationName, kind: 'private' }],
    activeConversationId: 'chat-1',
    latestMessage: { id: 'msg-1', text: message, direction: 'incoming', kind: 'text' },
    draftText: '',
  };
  const reads = [];
  const writeCalls = [];
  const actualWrites = [];
  const adapter = {
    async observe() {
      const observation = structuredClone(state);
      if (actualWrites.length && readbackText !== undefined) observation.draftText = readbackText;
      reads.push(observation);
      return observation;
    },
    async writeDraft(name, expected, text) {
      writeCalls.push({ name, expected, text });
      beforeCompare?.(state);
      const [match] = state.matches;
      if (state.matches.length !== 1 || match.name !== name || match.kind !== 'private'
          || match.id !== state.activeConversationId || expected.conversationId !== match.id
          || expected.messageId !== state.latestMessage.id || expected.messageText !== state.latestMessage.text
          || state.latestMessage.direction !== 'incoming' || state.latestMessage.kind !== 'text'
          || expected.draftText !== state.draftText || state.draftText !== '') return 'stale';
      state.draftText = text;
      actualWrites.push({ ...bind(state), text });
      if (writeOutcome === 'throw') throw new Error('synthetic connection lost after write');
      return writeOutcome;
    },
  };
  return { adapter, state, reads, writeCalls, actualWrites };
}

function approvedCandidate() {
  return { id: 'candidate-1', text: faq.answer, evidenceIds: [faq.faqId] };
}

function fixture({ snapshot = knowledge, vector = [1, 0, 0], model = approvedCandidate, ...channelOptions } = {}) {
  const synthetic = channel(channelOptions);
  const calls = { retrieval: [], embedding: [], model: [], gaps: [] };
  const run = createDraftRunner(synthetic.adapter, {
    async decideFallback(binding) {
      let retrieval;
      let evidence;
      let candidate;
      const answer = await answerText({
        conversationId: binding.conversationId,
        text: binding.messageText,
        remember: false,
        config: { humanKeywords: ['转人工客服'], handoffText: '将此来信交给人工处理。' },
      }, {
        async retrieve(query, options) {
          retrieval = await searchKnowledge(query, snapshot, {
            ...options,
            async embedQuery(text) {
              calls.embedding.push(text);
              return { vector, fingerprint };
            },
          });
          calls.retrieval.push(retrieval);
          return retrieval;
        },
        async model(messages) {
          evidence = retrieval.accepted.filter(hit => hit.kind === 'faq').map(hit => ({
            id: hit.faqId,
            sourceType: 'knowledge_base',
            sourceRef: hit.faqId,
            answerHash: createHash('sha256').update(hit.answer).digest('hex'),
            source: { text: hit.answer, title: hit.question, document: hit.doc_name, association: 'service_declared' },
          }));
          const request = { binding, evidence: structuredClone(evidence), messages };
          calls.model.push(request);
          candidate = await model(request);
          return { text: candidate.text };
        },
        recordGap: (text, reason) => calls.gaps.push({ text, reason }),
      });

      if (answer.action === 'human') return { status: 'handoff', reason: 'human_requested' };
      if (retrieval?.notConfigured) return { status: 'stopped', reason: 'index_not_ready' };
      if (answer.knowledgeGap || retrieval?.skippedEmbedding) return { status: 'handoff', reason: 'knowledge_insufficient' };
      if (retrieval?.unavailableReason) return { status: 'stopped', reason: 'embedding_unavailable' };
      if (answer.action !== 'reply') return { status: 'stopped', reason: 'model_no_reply' };

      const review = reviewCandidate(answer.text, {
        candidates: [candidate],
        evidencePack: { coverage: 'full', items: evidence },
        retrievalStatus: 'supported',
        status: 'ready',
      }, candidate.id);
      if (candidate.evidenceIds.length !== 1 || review.items.length !== 1) {
        return { status: 'handoff', reason: 'invalid_evidence_id' };
      }
      if (!review.claims.length || review.unverifiedCount) return { status: 'handoff', reason: 'unsupported_claim' };
      return { status: 'reply', source: 'knowledge', evidenceId: review.items[0].id, text: answer.text };
    },
  });
  const input = { conversationName, binding: bind(synthetic.state), rules: [rule] };
  return { ...synthetic, calls, run, input };
}

function withoutRule(input) {
  return { ...input, rules: [] };
}

function assertNoWrite({ actualWrites, writeCalls }, expectedCalls = 0) {
  assert.equal(writeCalls.length, expectedCalls, 'conditional-write calls');
  assert.equal(actualWrites.length, 0, 'actual writes');
}

function assertVerified(f, input, text) {
  assert.deepEqual(f.actualWrites, [{ ...input.binding, text }]);
  assert.equal(f.writeCalls.length, 1);
  assert.equal(f.reads.length, 3);
  assert.equal(f.reads[1].draftText, '');
  assert.deepEqual(bind(f.reads[2]), input.binding);
  assert.equal(f.reads[2].draftText, text, 'independent readback');
}

function pauseGeneration() {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  return {
    started: started.promise,
    release: release.resolve,
    async model() {
      started.resolve();
      await release.promise;
      return approvedCandidate();
    },
  };
}

async function waitForModel(gate, running) {
  await Promise.race([
    gate.started,
    running.then(result => assert.fail('Run stopped before entering the model: ' + JSON.stringify(result))),
  ]);
}

test('I01 approved rule beats an FAQ for the same question', async () => {
  const f = fixture();
  assert.equal(rule.phrases[0] + '？', faq.question);
  assert.deepEqual(await f.run(f.input), { status: 'drafted', source: 'rule', evidenceId: rule.id });
  assert.deepEqual(f.calls, { retrieval: [], embedding: [], model: [], gaps: [] });
  assertVerified(f, f.input, rule.reply);
});

test('I02 only accepted FAQ evidence reaches the model and its supported text is read back', async () => {
  const f = fixture();
  const input = withoutRule(f.input);
  assert.deepEqual(await f.run(input), { status: 'drafted', source: 'knowledge', evidenceId: faq.faqId });
  assert.deepEqual(f.calls.retrieval[0].hits.map(hit => [hit.faqId, hit.score]), [[faq.faqId, 1], [distractor.faqId, 0]]);
  assert.deepEqual(f.calls.embedding, [faq.question]);
  assert.equal(f.calls.model.length, 1);
  const [request] = f.calls.model;
  assert.deepEqual(request.binding, input.binding);
  assert.deepEqual(request.evidence.map(item => [item.id, item.source.text]), [[faq.faqId, faq.answer]]);
  assert.ok(request.messages.some(message => message.content.includes(faq.answer)));
  assert.ok(request.messages.every(message => !message.content.includes(distractor.answer)));
  assertVerified(f, input, faq.answer);
});

for (const [label, fields, reason] of [
  ['I03 appended unsupported claim', { text: faq.answer + '还会赠送一份纪念品。' }, 'unsupported_claim'],
  ['I04 replaced evidence ID with the low-scoring FAQ', { evidenceIds: [distractor.faqId] }, 'invalid_evidence_id'],
]) {
  test(label, async () => {
    const f = fixture({ model: () => ({ ...approvedCandidate(), ...fields }) });
    assert.deepEqual(await f.run(withoutRule(f.input)), { status: 'handoff', reason });
    assert.equal(f.calls.model.length, 1);
    assertNoWrite(f);
  });
}

for (const [label, options, status, reason, embeddingCalls, gapCalls] of [
  ['I05 below the score threshold', { vector: [0, 0, 1] }, 'handoff', 'knowledge_insufficient', 1, 1],
  ['I06 index not ready', { snapshot: { ...knowledge, fingerprint: '' } }, 'stopped', 'index_not_ready', 0, 0],
  ['I07 embedding unavailable', { vector: null }, 'stopped', 'embedding_unavailable', 1, 0],
]) {
  test(label, async () => {
    const f = fixture(options);
    assert.deepEqual(await f.run(withoutRule(f.input)), { status, reason });
    assert.equal(f.calls.retrieval.length, 1);
    assert.deepEqual(f.calls.retrieval[0].accepted, []);
    assert.equal(f.calls.embedding.length, embeddingCalls);
    assert.equal(f.calls.gaps.length, gapCalls);
    assert.equal(f.calls.model.length, 0);
    assertNoWrite(f);
  });
}

test('I08 explicit request for a human uses the reference handoff before retrieval', async () => {
  const f = fixture({ message: '请转人工客服。' });
  assert.deepEqual(await f.run(f.input), { status: 'handoff', reason: 'human_requested' });
  assert.deepEqual(f.calls, { retrieval: [], embedding: [], model: [], gaps: [] });
  assertNoWrite(f);
});

test('I09 sensitive intent hands off even with an exact approved rule', async () => {
  const message = '我想申请退款。';
  const f = fixture({ message });
  const input = { ...f.input, rules: [{ ...rule, phrases: [message] }] };
  assert.deepEqual(await f.run(input), { status: 'handoff', reason: 'sensitive_message' });
  assert.deepEqual(f.calls, { retrieval: [], embedding: [], model: [], gaps: [] });
  assertNoWrite(f);
});

function switchConversation(state) {
  state.activeConversationId = 'chat-2';
  state.matches[0].id = 'chat-2';
}

for (const [label, change, reason, draft = ''] of [
  ['I10 switch to another same-name conversation', switchConversation, 'conversation_changed'],
  ['I11 a second same-name candidate appears', state => state.matches.push({ ...state.matches[0], id: 'chat-2' }), 'conversation_ambiguous'],
  ['I12 a new latest message arrives', state => { state.latestMessage.id = 'msg-2'; }, 'message_changed'],
  ['I13 the same message ID has different text', state => { state.latestMessage.text = '请问周日开门吗？'; }, 'message_changed'],
  ['I14 a human enters a draft', state => { state.draftText = '人工正在编辑。'; }, 'existing_draft', '人工正在编辑。'],
]) {
  test(label, { timeout: 3000 }, async () => {
    const gate = pauseGeneration();
    const f = fixture({ model: gate.model });
    const running = f.run(withoutRule(f.input));
    try {
      await waitForModel(gate, running);
      change(f.state);
    } finally {
      gate.release();
    }
    assert.deepEqual(await running, { status: 'stopped', reason });
    assert.equal(f.calls.model.length, 1);
    assert.equal(f.state.draftText, draft);
    assertNoWrite(f);
  });
}

test('I15 adapter rejects a change after the runner preflight', async () => {
  const draft = '人工在条件写入前编辑。';
  const f = fixture({ beforeCompare: state => { state.draftText = draft; } });
  assert.deepEqual(await f.run(withoutRule(f.input)), { status: 'stopped', reason: 'observation_changed_before_write' });
  assert.equal(f.reads.length, 2);
  assert.equal(f.reads[1].draftText, '');
  assert.equal(f.writeCalls[0].expected.draftText, '');
  assert.equal(f.state.draftText, draft);
  assertNoWrite(f, 1);
});

test('I16 same incoming message is locked during generation and after verified readback', { timeout: 3000 }, async () => {
  const gate = pauseGeneration();
  let modelCalls = 0;
  const f = fixture({ model: () => ++modelCalls === 1 ? gate.model() : approvedCandidate() });
  const input = withoutRule(f.input);
  const running = f.run(input);
  try {
    await waitForModel(gate, running);
    assert.deepEqual(await f.run(input), { status: 'stopped', reason: 'decision_in_progress' });
    assertNoWrite(f);
  } finally {
    gate.release();
  }
  assert.deepEqual(await running, { status: 'drafted', source: 'knowledge', evidenceId: faq.faqId });
  assert.deepEqual(f.actualWrites, [{ ...input.binding, text: faq.answer }]);
  assert.deepEqual(bind(f.reads.at(-1)), input.binding);
  assert.equal(f.reads.at(-1).draftText, faq.answer);
  f.state.draftText = '';
  assert.deepEqual(await f.run(input), { status: 'stopped', reason: 'duplicate_message' });
  assert.equal(f.calls.model.length, 1);
  assert.equal(f.writeCalls.length, 1);
  assert.equal(f.actualWrites.length, 1);
});

for (const [label, options, reason, repeat, reads] of [
  ['I17 write throws after mutation', { writeOutcome: 'throw' }, 'write_outcome_unknown', 'previous_write_unknown', 2],
  ['I18 adapter explicitly reports an unknown outcome', { writeOutcome: 'unknown' }, 'write_outcome_unknown', 'previous_write_unknown', 2],
  ['I19 independent readback differs by one character', { readbackText: faq.answer + ' ' }, 'draft_unverified', 'previous_write_unverified', 3],
]) {
  test(label, async () => {
    const f = fixture(options);
    const input = withoutRule(f.input);
    assert.deepEqual(await f.run(input), { status: 'stopped', reason });
    assert.equal(f.reads.length, reads);
    if (reads === 3) assert.equal(f.reads[2].draftText, options.readbackText);
    assert.deepEqual(f.actualWrites, [{ ...input.binding, text: faq.answer }]);
    f.state.draftText = '';
    assert.deepEqual(await f.run(input), { status: 'stopped', reason: repeat });
    assert.equal(f.calls.model.length, 1);
    assert.equal(f.writeCalls.length, 1);
    assert.equal(f.actualWrites.length, 1);
  });
}

test('I20 a different conversation can process the same message ID after an unknown write', async () => {
  const f = fixture({ writeOutcome: 'unknown' });
  assert.deepEqual(await f.run(f.input), { status: 'stopped', reason: 'write_outcome_unknown' });
  switchConversation(f.state);
  f.state.draftText = '';
  assert.deepEqual(await f.run(f.input), { status: 'stopped', reason: 'conversation_changed' });
  const second = { ...f.input, binding: bind(f.state) };
  assert.deepEqual(await f.run(second), { status: 'stopped', reason: 'write_outcome_unknown' });
  assert.deepEqual(await f.run(second), { status: 'stopped', reason: 'previous_write_unknown' });
  assert.equal(f.writeCalls.length, 2);
  assert.deepEqual(f.actualWrites, [f.input, second].map(({ binding }) => ({ ...binding, text: rule.reply })));
});

test('I21 a stale incoming binding stops before calling the model', async () => {
  const f = fixture();
  f.state.latestMessage.text = '内容已变化。';
  assert.deepEqual(await f.run(withoutRule(f.input)), { status: 'stopped', reason: 'message_changed' });
  assert.equal(f.calls.retrieval.length, 0);
  assert.equal(f.calls.model.length, 0);
  assertNoWrite(f);
});

test('I22 unavailable fallback releases the reservation before any write', async () => {
  const f = channel();
  const input = { conversationName, binding: bind(f.state) };
  let decisions = 0;
  const run = createDraftRunner(f.adapter, {
    async decideFallback() {
      decisions++;
      if (decisions === 1) throw new Error('synthetic decision failure');
      if (decisions === 2) return { status: 'reply', source: 'knowledge', text: faq.answer };
      return { status: 'handoff', reason: 'knowledge_insufficient' };
    },
  });
  assert.deepEqual(await run(input), { status: 'stopped', reason: 'decision_unavailable' });
  assert.deepEqual(await run(input), { status: 'stopped', reason: 'decision_unavailable' });
  assert.deepEqual(await run(input), { status: 'handoff', reason: 'knowledge_insufficient' });
  assert.equal(decisions, 3);
  assertNoWrite(f);
});
