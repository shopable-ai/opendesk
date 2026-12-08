import assert from 'node:assert/strict';
import test from 'node:test';
import { decideReply } from '../../apps/ai-wechat/opendesk-customer-service/reply-decision.mjs';

const hours = { id: 'hours', phrases: ['营业时间', '几点开门'], reply: '营业时间为 09:00–18:00。' };
const address = { id: 'address', phrases: ['门店地址'], reply: '门店在中山路 10 号。' };

test('a unique rule takes priority over matching knowledge entries', () => {
  const rule = { ...hours, id: 'holiday-hours', reply: '今天 10:00 开门。' };
  const knowledge = [hours, { ...hours, id: 'regular-hours' }];

  assert.deepEqual(decideReply('几点开门？', { rules: [rule], knowledge }), {
    status: 'reply', source: 'rule', evidenceId: rule.id, text: rule.reply,
  });
});

test('a clear knowledge match returns the approved text verbatim with its evidence ID', () => {
  const entry = { ...hours, id: 15, reply: '营业时间\n09:00–18:00。 ' };
  const options = { rules: [address], knowledge: [entry] };

  assert.deepEqual(decideReply('  您好！请问贵店的营业时间是几点？  ', options), {
    status: 'reply', source: 'knowledge', evidenceId: entry.id, text: entry.reply,
  });
});

test('alias matching normalizes case, width and spaces without interpreting pattern characters', () => {
  const entry = { id: 'sdk', phrases: ['C++   SDK', 'Ｃ＋＋ SDK！'], reply: 'See the SDK guide.' };
  const options = { rules: [entry] };

  assert.deepEqual(decideReply('What is the Ｃ＋＋ SDK?', options), {
    status: 'reply', source: 'rule', evidenceId: entry.id, text: entry.reply,
  });
  assert.deepEqual(decideReply('C SDK?', options), { status: 'handoff', reason: 'no_match' });
});

test('short aliases do not match inside other words or a different question', () => {
  const options = {
    knowledge: [
      { id: 'address', phrases: ['地址'], reply: address.reply },
      { id: 'app', phrases: ['app'], reply: 'See the app guide.' },
      hours,
    ],
  };

  for (const message of ['网址地址怎么填？', 'happy', 'app crashes', '我问的不是营业时间', '营业时间变了吗？']) {
    assert.deepEqual(decideReply(message, options), { status: 'handoff', reason: 'no_match' }, message);
  }
});

test('competing rules hand off regardless of order, even with a matching knowledge entry', () => {
  const competing = { ...hours, id: 'special-hours', phrases: ['营业时间是几点'] };
  for (const rules of [[hours, competing], [competing, hours]]) {
    assert.deepEqual(decideReply('营业时间是几点？', { rules, knowledge: [hours] }), {
      status: 'handoff', reason: 'ambiguous_rule',
    });
  }
});

test('two knowledge entries covering the same alias hand off even if their replies agree', () => {
  const knowledge = [hours, { ...hours, id: 'also-hours', phrases: ['营业时间？'] }];

  assert.deepEqual(decideReply('营业时间', { knowledge }), {
    status: 'handoff', reason: 'ambiguous_knowledge',
  });
});

test('separate known questions in one message hand off', () => {
  const message = '请问营业时间是几点？门店地址在哪？';

  assert.deepEqual(decideReply(message, { knowledge: [hours, address] }), {
    status: 'handoff', reason: 'ambiguous_knowledge',
  });
  assert.deepEqual(decideReply(message, { rules: [hours, address] }), {
    status: 'handoff', reason: 'ambiguous_rule',
  });
});

test('one matching clause does not authorize a reply to a message with extra context', () => {
  const message = '几点开门？我上次的情况怎么办？';
  const knowledge = [{ ...hours, phrases: [message] }];

  assert.deepEqual(decideReply(message, { rules: [hours], knowledge }), {
    status: 'handoff', reason: 'unclear_match',
  });
  assert.deepEqual(decideReply(message, { knowledge: [hours] }), {
    status: 'handoff', reason: 'unclear_match',
  });
});

test('sensitive intent takes priority over even an exact approved rule', () => {
  for (const message of [
    '开门后我可以退　款吗？',
    '营业时间内我要投訴',
    '请提供客户资料',
    '能用信用卡支付吗？',
    '你能承諾今天送到吗？',
    '我的订单到哪了？',
    '我的包裹到哪了？',
    '能把钱退给我吗？',
    'What is the ＲＥＦＵＮＤ policy?',
    'Can you share their personal information?',
  ]) {
    const rules = [{ ...hours, phrases: [message] }];
    assert.deepEqual(decideReply(message, { rules }), {
      status: 'handoff', reason: 'sensitive_message',
    }, message);
  }
});

test('a sensitive approved reply hands off without substituting another reply', () => {
  const rules = [{ ...hours, reply: '保证今天能办完。' }];
  assert.deepEqual(decideReply('营业时间', { rules, knowledge: [hours] }), {
    status: 'handoff', reason: 'sensitive_reply',
  });
});

test('missing entries and unknown messages hand off with a stable reason', () => {
  assert.deepEqual(decideReply('几点开门'), { status: 'handoff', reason: 'no_match' });
  assert.deepEqual(decideReply('你们周末开门吗', { rules: [hours], knowledge: [address] }), {
    status: 'handoff', reason: 'no_match',
  });
});

test('non-text and blank messages hand off without coercion', () => {
  for (const message of [undefined, null, 42, ['营业时间'], { text: '营业时间' }, ' \t\n ', '？……']) {
    assert.deepEqual(decideReply(message, { rules: [hours] }), {
      status: 'handoff', reason: 'invalid_message',
    });
  }
});

test('invalid configuration fails closed with no fallback to another entry or tier', () => {
  for (const options of [
    null, [], 42, { rules: {} }, { rules: [null], knowledge: [hours] },
    { rules: [hours, { ...address, id: hours.id }] },
    { rules: [hours], knowledge: null }, { rules: Array(1) },
  ]) {
    assert.deepEqual(decideReply('营业时间', options), { status: 'handoff', reason: 'invalid_config' });
  }

  for (const fields of [
    { id: ' ' }, { id: '\u200b' }, { id: NaN }, { phrases: '营业时间' }, { phrases: [] },
    { phrases: ['营业时间', 1] }, { phrases: Array(1) }, { phrases: ['？'] },
    { reply: '\t' }, { reply: '\u200b' }, { reply: 42 },
  ]) {
    assert.deepEqual(decideReply('营业时间', { rules: [{ ...hours, ...fields }], knowledge: [hours] }), {
      status: 'handoff', reason: 'invalid_config',
    });
  }
});
