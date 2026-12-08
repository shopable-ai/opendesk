import { createDraftRunner } from '../../apps/ai-wechat/opendesk-customer-service/draft-flow.mjs';

export async function main() {
  const name = '模拟客服会话';
  const chat = { id: 'fixture-chat', name, kind: 'private' };
  const message = { id: 'fixture-message', text: '请问营业时间？', kind: 'text', direction: 'incoming' };
  const reply = '周一至周五 09:00–18:00。';
  let draft = '';
  let writes = 0;
  const run = createDraftRunner({
    observe: async () => ({ matches: [chat], activeConversationId: chat.id, latestMessage: message, draftText: draft }),
    async writeDraft(target, expected, text) {
      if (target !== name || expected.conversationId !== chat.id || expected.messageId !== message.id
          || expected.messageText !== message.text || expected.draftText !== draft) return 'stale';
      writes += 1;
      draft = text;
      return 'written';
    },
  });
  const input = { conversationName: name, knowledge: [{ id: 'fixture-hours', phrases: ['营业时间'], reply }] };
  const result = await run(input);
  if (result.status !== 'drafted' || result.evidenceId !== 'fixture-hours' || draft !== reply) {
    throw new Error('Simulated draft did not match the expected knowledge entry');
  }
  const repeated = await run(input);
  if (repeated.reason !== 'duplicate_message' || writes !== 1) {
    throw new Error('Simulated message was not deduplicated');
  }
  const evidence = { mode: 'simulated', drafted: true, duplicateBlocked: true, writeCount: writes };
  console.log(JSON.stringify(evidence));
  return evidence;
}
