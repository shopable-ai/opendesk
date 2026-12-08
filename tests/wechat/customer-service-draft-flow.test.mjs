import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraftRunner } from '../../apps/ai-wechat/opendesk-customer-service/draft-flow.mjs';

const input = {
  conversationName: '客服验收',
  rules: [{ id: 'r-hours', phrases: ['营业时间'], reply: '服务时间为周一至周五 09:00–18:00。' }],
};

function fixture() {
  const observation = {
    matches: [{ id: 'chat-1', name: input.conversationName, kind: 'private' }],
    activeConversationId: 'chat-1',
    latestMessage: { id: 'msg-1', text: '请问营业时间？', direction: 'incoming', kind: 'text' },
    draftText: '',
  };
  const writes = [];
  const adapter = {
    observe: async () => structuredClone(observation),
    async writeDraft(name, expected, text) {
      if (name !== observation.matches[0].name || expected.conversationId !== observation.activeConversationId
          || expected.messageId !== observation.latestMessage.id || expected.messageText !== observation.latestMessage.text
          || expected.draftText !== observation.draftText) return 'stale';
      writes.push(text);
      observation.draftText = text;
      return 'written';
    },
  };
  return { observation, writes, adapter };
}

test('fills and reads back the approved draft once for the same message', async () => {
  const { observation, writes, adapter } = fixture();
  const run = createDraftRunner(adapter);
  const result = await run(input);
  assert.deepEqual(result, { status: 'drafted', source: 'rule', evidenceId: 'r-hours' });
  assert.deepEqual(writes, [input.rules[0].reply]);
  assert.equal(observation.draftText, input.rules[0].reply);
  observation.draftText = '';
  assert.deepEqual(await run(input), { status: 'stopped', reason: 'duplicate_message' });
  assert.equal(writes.length, 1);
});

test('refuses an ambiguous name or a different active conversation', async () => {
  const { observation, writes, adapter } = fixture();
  const run = createDraftRunner(adapter);
  observation.matches.push({ ...observation.matches[0], id: 'chat-2' });
  assert.equal((await run(input)).reason, 'conversation_ambiguous');
  observation.matches.pop();
  observation.activeConversationId = 'chat-2';
  assert.equal((await run(input)).reason, 'conversation_mismatch');
  assert.equal(writes.length, 0);
});

test('requires an explicit target, a private chat, and the latest inbound text', async () => {
  const { observation, writes, adapter } = fixture();
  const run = createDraftRunner(adapter);
  assert.equal((await run(null)).reason, 'target_missing');
  observation.matches[0].kind = 'group';
  assert.equal((await run(input)).reason, 'conversation_mismatch');
  observation.matches[0].kind = 'private';
  observation.latestMessage.direction = 'outgoing';
  assert.equal((await run(input)).reason, 'latest_message_not_incoming_text');
  assert.equal(writes.length, 0);
});

test('hands off an unsupported question and preserves a manually written draft', async () => {
  const { observation, writes, adapter } = fixture();
  const run = createDraftRunner(adapter);
  observation.latestMessage.text = '请问如何更换包装？';
  assert.equal((await run(input)).status, 'handoff');
  observation.latestMessage.text = '请问营业时间？';
  observation.draftText = '人工编辑中';
  assert.equal((await run(input)).reason, 'existing_draft');
  assert.equal(observation.draftText, '人工编辑中');
  assert.equal(writes.length, 0);
});

test('stops before the write when a newer message arrives', async () => {
  const { observation, writes, adapter } = fixture();
  const read = adapter.observe;
  let reads = 0;
  adapter.observe = async () => {
    if (++reads === 2) observation.latestMessage.id = 'msg-2';
    return read();
  };
  assert.deepEqual(await createDraftRunner(adapter)(input), { status: 'stopped', reason: 'message_changed' });
  assert.equal(writes.length, 0);
});

test('stops if the expected state changes at the adapter write boundary', async () => {
  const { observation, writes, adapter } = fixture();
  const write = adapter.writeDraft;
  adapter.writeDraft = (name, expected, text) => {
    observation.draftText = '人工刚写入';
    return write(name, expected, text);
  };
  const result = await createDraftRunner(adapter)(input);
  assert.equal(result.reason, 'observation_changed_before_write');
  assert.equal(observation.draftText, '人工刚写入');
  assert.equal(writes.length, 0);
});

test('an uncertain write is never retried by the same runner', async () => {
  const { observation, writes, adapter } = fixture();
  const write = adapter.writeDraft;
  adapter.writeDraft = async (...args) => {
    await write(...args);
    throw new Error('connection lost after write');
  };
  const run = createDraftRunner(adapter);
  assert.equal((await run(input)).reason, 'write_outcome_unknown');
  observation.draftText = '';
  assert.equal((await run(input)).reason, 'previous_write_unknown');
  assert.equal(writes.length, 1);
});

test('a write response alone cannot confirm a draft', async () => {
  const { writes, adapter } = fixture();
  adapter.writeDraft = (_name, _expected, text) => {
    writes.push(text);
    return 'written';
  };
  const run = createDraftRunner(adapter);
  assert.equal((await run(input)).reason, 'draft_unverified');
  assert.equal((await run(input)).reason, 'previous_write_unverified');
  assert.equal(writes.length, 1);
});

test('concurrent attempts on the same message make one write', async () => {
  const { writes, adapter } = fixture();
  const run = createDraftRunner(adapter);
  const results = await Promise.all([run(input), run(input)]);
  assert.deepEqual(results.map(result => result.status).sort(), ['drafted', 'stopped']);
  assert.equal(writes.length, 1);
});
