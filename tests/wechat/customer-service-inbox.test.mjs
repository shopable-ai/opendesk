import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createWechatInboxReview, readWechatInbox } from '../../examples/ai-customer-support/desktop/wechat-inbox.mjs';
import { openWechatReviewCheckpoint } from '../../examples/ai-customer-support/desktop/wechat-inbox-state.mjs';
import { createInboxReplay, demoConfig, demoMessages, queryDemoKnowledge } from './fixtures/customer-service-inbox.mjs';

const conversation = JSON.parse(readFileSync(new URL('./fixtures/customer-service-conversation.json', import.meta.url)));
const [faq] = conversation.knowledge;
const latest = demoMessages.at(-1);
const next = { ...latest, id: 'next-faq-message', sequence: latest.sequence + 1 };
const reservation = { accountId: 'demo-account', threadId: 'demo-private', messageId: latest.id, sequence: latest.sequence };
const manual = reason => ({ kind: 'manual', reason });

function setup({ replay = createInboxReplay(), claim = () => true, query = queryDemoKnowledge } = {}) {
  const calls = [];
  const claims = [];
  const queries = [];
  const poll = createWechatInboxReview({
    sources: replay.sources,
    config: demoConfig,
    requestId: () => 'inbox-test-' + (claims.length + 1),
    observe: () => {
      calls.push('observe');
      return replay.observe();
    },
    claim: key => {
      calls.push('claim');
      claims.push(key);
      return claim(key);
    },
    query: payload => {
      calls.push('query');
      queries.push(payload);
      return query(payload);
    },
  });
  return { ...replay, poll, calls, claims, queries };
}

async function checkpointFile(t) {
  const root = fileURLToPath(new URL('../../.runtime/tests/wechat-customer-service-r2/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, 'checkpoint-test.'));
  const path = join(dir, 'checkpoint.sqlite');
  const opened = new Set();
  t.after(async () => {
    for (const checkpoint of opened) checkpoint.close();
    await rm(dir, { recursive: true, force: true });
  });
  return {
    path,
    open() {
      const checkpoint = openWechatReviewCheckpoint(path);
      opened.add(checkpoint);
      return checkpoint;
    },
    close(checkpoint) {
      checkpoint.close();
      opened.delete(checkpoint);
    },
  };
}

test('preserves a checkpoint reservation when a separate process restarts', async t => {
  const { path } = await checkpointFile(t);
  const adapterURL = new URL('../../examples/ai-customer-support/desktop/wechat-inbox-state.mjs', import.meta.url);
  const script = [
    'const { openWechatReviewCheckpoint } = await import(process.argv[1]);',
    'const checkpoint = openWechatReviewCheckpoint(process.argv[2]);',
    'console.log(checkpoint.claim(JSON.parse(process.argv[3])));',
    'checkpoint.close();',
  ].join('\n');
  const run = () => execFileSync(process.execPath, ['--input-type=module', '--eval', script,
    adapterURL.href, path, JSON.stringify(reservation)], { encoding: 'utf8', timeout: 5000 }).trim();
  assert.equal(run(), 'true');
  assert.equal(run(), 'false');
});

async function whileQueryIsPending(replay, check, claim) {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const inbox = setup({ replay, claim, query: async payload => {
    entered.resolve(true);
    await release.promise;
    return queryDemoKnowledge(payload);
  } });
  const pending = inbox.poll();
  try {
    assert.equal(await Promise.race([entered.promise, pending]), true, 'poll should reach the local Query fixture');
    await check(inbox);
  } finally {
    release.resolve();
    await pending;
  }
  return { ...inbox, outcome: await pending };
}

test('projects an unread badge on the other row independently of the selected conversation', async () => {
  const { show, observe, sources } = createInboxReplay();
  show({ badgeIndex: 1 });
  const { frame } = await observe();
  const inbox = readWechatInbox(frame, sources);
  assert.equal(inbox.page, 'messages');
  assert.equal(inbox.listState, 'visible-only');
  assert.equal(inbox.conversations.find(row => row.selected)?.name, conversation.target.conversationName);
  assert.equal(inbox.conversations[1].selected, false);
  assert.equal(inbox.conversations[1].unreadState, 'unread');
});

test('returns a human review grounded in the selected conversation despite another unread row', async () => {
  const { show, poll, calls, claims, queries } = setup();
  show({ badgeIndex: 1 });
  const { kind, result, messages } = await poll();
  assert.equal(kind, 'review');
  assert.deepEqual(messages, [latest]);
  assert.deepEqual(claims, [reservation]);
  assert.deepEqual(calls, ['observe', 'claim', 'query', 'observe']);
  assert.equal(queries[0].query, latest.text);
  assert.equal(queries[0].delivery_mode, 'draft');
  assert.deepEqual(result.binding, { accountId: reservation.accountId, threadId: reservation.threadId,
    messageId: latest.id, customerId: 'demo-customer' });
  assert.equal(result.requiresHumanReview, true);
  assert.equal(result.retrievalStatus, 'supported');
  assert.equal(result.evidencePack.items[0].sourceRef, faq.id);
  assert.equal(result.candidates[0].text, faq.reply);
});

test('queries the full contiguous unread tail in chronological order', async () => {
  const previous = demoMessages.at(-2);
  const { show, poll, claims, queries } = setup();
  show({ messages: [previous, latest] });
  const outcome = await poll();
  assert.equal(outcome.kind, 'review');
  assert.deepEqual(outcome.messages, [previous, latest]);
  assert.deepEqual(queries.map(payload => payload.query), [[previous.text, latest.text].join('\n\n')]);
  assert.deepEqual(claims, [reservation]);
});

test('suppresses an already reviewed message after closing and reopening the checkpoint', async t => {
  const file = await checkpointFile(t);
  const checkpoint = file.open();
  const first = setup({ claim: checkpoint.claim });
  first.show();
  assert.equal((await first.poll()).kind, 'review');
  file.close(checkpoint);

  const restarted = setup({ claim: file.open().claim });
  restarted.show();
  assert.deepEqual(await restarted.poll(), { kind: 'duplicate' });
  assert.deepEqual(restarted.calls, ['observe', 'claim']);
});

test('reviews identical question text under a newer message ID after restart', async t => {
  const file = await checkpointFile(t);
  const checkpoint = file.open();
  assert.equal(await checkpoint.claim(reservation), true);
  file.close(checkpoint);

  const { show, poll, queries } = setup({ claim: file.open().claim });
  show({ messages: [next] });
  const outcome = await poll();
  assert.equal(outcome.kind, 'review');
  assert.equal(outcome.result.binding.messageId, next.id);
  assert.deepEqual(queries.map(payload => payload.query), [latest.text]);
});

test('scopes durable claims by both account and conversation', async t => {
  const file = await checkpointFile(t);
  const { claim } = file.open();
  assert.equal(claim(reservation), true);
  assert.equal(claim({ ...reservation, accountId: 'other-account' }), true);
  assert.equal(claim({ ...reservation, threadId: 'other-thread' }), true);
  assert.equal(claim(reservation), false);
});

for (const [label, message] of [
  ['an older message ID', { ...latest, id: 'older-faq-message', sequence: latest.sequence - 1 }],
  ['a different ID at the high-water sequence', { ...latest, id: 'same-sequence-message' }],
  ['a reused ID at a higher sequence', { ...next, id: latest.id }],
]) {
  test('rejects ' + label + ' after reopening the checkpoint', async t => {
    const file = await checkpointFile(t);
    const checkpoint = file.open();
    assert.equal(await checkpoint.claim(reservation), true);
    file.close(checkpoint);

    const { show, poll, queries } = setup({ claim: file.open().claim });
    show({ messages: [message] });
    assert.deepEqual(await poll(), { kind: 'duplicate' });
    assert.equal(queries.length, 0);
  });
}

for (const [label, options, outcome] of [
  ['a group conversation', { trusted: { channel: 'group' } }, { kind: 'ignore', reason: 'group' }],
  ['a visible group header despite private metadata', { title: conversation.target.conversationName + '（4）' },
    { kind: 'ignore', reason: 'group' }],
  ['the account’s own outgoing message', { messages: [{ ...latest, direction: 'outgoing', senderId: 'demo-account' }] },
    { kind: 'ignore', reason: 'self' }],
  ['a read conversation with another unread row', { trusted: { unreadCount: 0 }, badgeIndex: 1 },
    { kind: 'ignore', reason: 'read' }],
  ['an unread badge without trusted identity', { trusted: null, badgeIndex: 1 }, manual('identity-unconfirmed')],
  ['an unverified sender', { messages: [{ ...latest, senderId: 'other-customer' }] }, manual('sender-unconfirmed')],
  ['an unknown page', { messagesPage: false }, manual('page-unconfirmed')],
  ['a badge overlapping a selected row', { badgeIndex: 0 }, manual('active-conversation-unconfirmed')],
  ['a search overlay', { overlay: true }, manual('page-unconfirmed')],
  ['a background window', { foreground: false }, manual('observation-unavailable')],
  ['an unconfirmed newest boundary', { trusted: { newest: false } }, manual('unread-tail-unconfirmed')],
  ['an ambiguous title shared by two rows', { secondary: conversation.target.conversationName },
    manual('active-conversation-unconfirmed')],
  ['a tail shorter than its trusted unread count', { trusted: { unreadCount: 2 } }, manual('unread-tail-unconfirmed')],
  ['a trusted tail extending beyond the visible messages', { trusted: { unreadCount: 2, messages: demoMessages.slice(-2) } },
    manual('message-unconfirmed')],
  ['trusted messages in a different order from the visible tail',
    { messages: demoMessages.slice(-2), trusted: { messages: [
      { ...latest, sequence: latest.sequence - 1 }, { ...demoMessages.at(-2), sequence: latest.sequence },
    ] } }, manual('message-unconfirmed')],
  ['a sequence gap inside the unread tail', { messages: [demoMessages.at(-2), next] }, manual('message-unconfirmed')],
  ['a duplicate ID inside the unread tail', { messages: [{ ...demoMessages.at(-2), id: latest.id }, latest] },
    manual('message-unconfirmed')],
  ['an existing human draft', { trusted: { draft: '客服正在编辑' } }, manual('operator')],
  ['human takeover', { trusted: { takeover: true } }, manual('operator')],
]) {
  test('skips claiming and querying for ' + label, async () => {
    const { show, poll, calls } = setup();
    show(options);
    assert.deepEqual(await poll(), outcome);
    assert.deepEqual(calls, ['observe']);
  });
}

test('hands off a question without a knowledge match', async () => {
  const { show, poll, calls } = setup();
  show({ messages: [{ ...latest, text: '附近有停车位吗？' }] });
  assert.deepEqual(await poll(), manual('EVIDENCE_UNVERIFIED'));
  assert.deepEqual(calls, ['observe', 'claim', 'query', 'observe']);
});

for (const [label, options] of [
  ['another visible conversation is selected', { selectedIndex: 1 }],
  ['the trusted thread ID changes while the visible title stays the same', { trusted: { threadId: 'another-thread' } }],
  ['the conversation epoch changes while the visible tail stays the same', { trusted: { epoch: 'another-epoch' } }],
  ['a newer message arrives with identical text', { messages: [next] }],
  ['an operator starts a draft', { trusted: { draft: '客服正在编辑' } }],
  ['an operator takes over', { trusted: { takeover: true } }],
]) {
  test('discards the completed Query result when ' + label, async () => {
    const replay = createInboxReplay();
    replay.show();
    const { calls, outcome } = await whileQueryIsPending(replay, () => replay.show(options));
    assert.deepEqual(outcome, manual('stale'));
    assert.deepEqual(calls, ['observe', 'claim', 'query', 'observe']);
  });
}

test('reports busy for a second poll while Query is in flight', async () => {
  const replay = createInboxReplay();
  replay.show();
  const { outcome, calls } = await whileQueryIsPending(replay, async ({ poll }) => {
    assert.deepEqual(await poll(), { kind: 'busy' });
  });
  assert.equal(outcome.kind, 'review');
  assert.deepEqual(calls, ['observe', 'claim', 'query', 'observe']);
});

test('two pollers sharing a checkpoint issue only one Query for the same message', async t => {
  const file = await checkpointFile(t);
  const replay = createInboxReplay();
  replay.show();
  const second = setup({ replay, claim: file.open().claim });
  const first = await whileQueryIsPending(replay, async () => {
    assert.deepEqual(await second.poll(), { kind: 'duplicate' });
  }, file.open().claim);
  assert.equal(first.outcome.kind, 'review');
  assert.equal(first.queries.length, 1);
  assert.equal(second.queries.length, 0);
});

test('fails closed before Query when the checkpoint throws', async () => {
  const { show, poll, calls } = setup({ claim: async () => { throw Error('checkpoint unavailable'); } });
  show();
  assert.deepEqual(await poll(), manual('checkpoint-unavailable'));
  assert.deepEqual(calls, ['observe', 'claim']);
});

test('hands off when Query throws', async () => {
  const { show, poll, calls } = setup({ query: async () => { throw Error('query unavailable'); } });
  show();
  assert.deepEqual(await poll(), manual('query-unavailable'));
  assert.deepEqual(calls, ['observe', 'claim', 'query']);
});

test('allows another poll after a transient checkpoint exception', async () => {
  let attempts = 0;
  const { show, poll, queries } = setup({ claim: async () => {
    attempts += 1;
    if (attempts === 1) throw Error('checkpoint unavailable');
    return true;
  } });
  show();
  assert.deepEqual(await poll(), manual('checkpoint-unavailable'));
  assert.equal((await poll()).kind, 'review');
  assert.equal(queries.length, 1);
});

test('reviews a newer message after the previous Query throws', async t => {
  const file = await checkpointFile(t);
  let attempts = 0;
  const { show, poll } = setup({ claim: file.open().claim, query: async payload => {
    attempts += 1;
    if (attempts === 1) throw Error('query unavailable');
    return queryDemoKnowledge(payload);
  } });
  show();
  assert.deepEqual(await poll(), manual('query-unavailable'));
  show({ messages: [next] });
  const outcome = await poll();
  assert.equal(outcome.kind, 'review');
  assert.equal(outcome.result.binding.messageId, next.id);
});

test('retains an uncertain Query’s durable claim after restart', async t => {
  const file = await checkpointFile(t);
  const checkpoint = file.open();
  const first = setup({ claim: checkpoint.claim, query: async () => { throw Error('query unavailable'); } });
  first.show();
  assert.deepEqual(await first.poll(), manual('query-unavailable'));
  file.close(checkpoint);

  const restarted = setup({ claim: file.open().claim });
  restarted.show();
  assert.deepEqual(await restarted.poll(), { kind: 'duplicate' });
  assert.equal(restarted.queries.length, 0);
});
