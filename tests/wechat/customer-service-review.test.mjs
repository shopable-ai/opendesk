import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createFixtureDriver } from '../../apps/ai-wechat/opendesk-customer-service/wechat-fixture.mjs';
import { createWechatReview, mergeHistory } from '../../apps/ai-wechat/opendesk-customer-service/wechat-review.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/customer-service-conversation.json', import.meta.url)));
const expected = fixture.knowledge[0];

function setup() {
  const driver = createFixtureDriver(fixture);
  const review = createWechatReview({ mode: 'synthetic', ...fixture, driver });
  return { driver, review };
}

test('uses the reviewed FAQ text, reads it independently, and deduplicates in the same window instance', async () => {
  const { review, driver } = setup();
  const observe = driver.observe;
  let reads = 0;
  driver.observe = async () => { reads += 1; return observe(); };
  const ready = await review.refresh();
  assert.equal(ready.latestMessage.id, 'msg-05');
  assert.equal(ready.recommendation.evidenceId, expected.id);
  assert.equal(ready.recommendation.source, 'knowledge');
  const [verified, concurrent] = await Promise.all([review.write(ready.recommendation.reviewId), review.write(ready.recommendation.reviewId)]);
  assert.equal(concurrent, null);
  assert.equal(reads, 4);
  assert.equal(verified.status, 'drafted');
  assert.equal(verified.draftText, expected.reply);
  assert.equal((await review.write(ready.recommendation.reviewId)).reason, 'duplicate_message');
  assert.equal((await review.refresh()).reason, 'duplicate_message');
  assert.deepEqual(driver.audit(), { writes: 1, sends: 0 });
});

test('scroll requires a refresh before review, merges overlap by ID and preserves identical text instances', async () => {
  const { review, driver } = setup();
  const ready = await review.refresh();
  const scrolled = await review.scroll();
  assert.equal(scrolled.reason, 'history_page_observed');
  assert.equal(scrolled.recommendation, null);
  assert.equal(scrolled.canWrite, false);
  assert.equal(scrolled.observation.history.olderBoundary, 'reached');
  assert.deepEqual(scrolled.observation.history.items.map(m => m.id), ['msg-01', 'msg-02', 'msg-03', 'msg-04', 'msg-05']);
  assert.deepEqual(scrolled.observation.history.items.filter(m => m.text === '你好').map(m => m.id), ['msg-02', 'msg-03']);
  assert.equal((await review.write(ready.recommendation.reviewId)).reason, 'invalid_review');
  assert.equal((await review.refresh()).canWrite, true);
  assert.equal(driver.audit().writes, 0);
});

test('refuses a contradictory overlap or matching text without confirmed IDs', () => {
  const [latest, older] = fixture.pages.map(items => ({ items, state: 'visible-only' }));
  assert.equal(mergeHistory(latest, { ...older, items: older.items.map(row => ({ ...row, id: null })) }).state, 'overlap-unconfirmed');
  const reversed = { ...older, items: [...older.items].reverse() };
  assert.deepEqual(mergeHistory(latest, reversed), { ...latest, state: 'overlap-unconfirmed' });
});

const changedLatest = (snapshot, text) => ({ ...snapshot, history: { ...snapshot.history, items: [
  ...snapshot.history.items, { id: 'latest-new-id', kind: 'text', direction: 'incoming', text },
] } });

for (const [reason, change] of [
  ['conversation_ambiguous', s => ({ ...s, matches: [...s.matches, { ...s.matches[0], id: 'same-name' }] })],
  ['conversation_mismatch', s => ({ ...s, activeConversationId: 'another-conversation' })],
  ['window_changed', s => ({ ...s, windowId: 'another-window' })],
  ['window_not_foreground', s => ({ ...s, foreground: false })],
  ['account_unconfirmed', s => ({ ...s, accountId: 'another-account' })],
  ['existing_draft', s => ({ ...s, draftText: '客服的原有草稿' })],
  ['draft_unreadable', s => ({ ...s, draftText: null })],
  ['history_boundary_unconfirmed', s => ({ ...s, history: { ...s.history, latestBoundary: 'unknown' } })],
  ['message_instance_unconfirmed', s => ({ ...s, history: { ...s.history, items: [...s.history.items, { ...s.history.items.at(-1), id: null }] } })],
  ['message_changed', s => changedLatest(s, s.history.items.at(-1).text)],
]) {
  test('refuses ' + reason + ' before writing and recovers with a new review', async () => {
    const { driver, review } = setup();
    const observe = driver.observe;
    const ready = await review.refresh();
    driver.observe = async () => change(await observe());
    const stopped = await review.write(ready.recommendation.reviewId);
    assert.equal(stopped.reason, reason);
    assert.equal(stopped.canWrite, false);
    if (reason === 'existing_draft') assert.equal(stopped.draftText, '客服的原有草稿');
    assert.deepEqual(driver.audit(), { writes: 0, sends: 0 });
    driver.observe = observe;
    assert.equal((await review.refresh()).status, 'ready');
    assert.equal((await review.write(ready.recommendation.reviewId)).reason, 'invalid_review');
  });
}

test('hands off a newly observed unsupported question', async () => {
  const { driver, review } = setup();
  const observe = driver.observe;
  driver.observe = async () => changedLatest(await observe(), '附近有停车位吗？');
  const state = await review.refresh();
  assert.equal(state.status, 'handoff');
  assert.equal(state.reason, 'no_match');
  assert.equal(state.recommendation, null);
  assert.equal(state.canWrite, false);
  assert.equal(driver.audit().writes, 0);
});

test('a conditional stale return requires a new observation and new review', async () => {
  const { driver, review } = setup();
  const write = driver.writeDraft;
  driver.writeDraft = async () => 'stale';
  const ready = await review.refresh();
  assert.equal((await review.write(ready.recommendation.reviewId)).reason, 'observation_changed_before_write');
  assert.equal(driver.audit().writes, 0);
  const recovered = await review.refresh();
  driver.writeDraft = write;
  assert.equal((await review.write(recovered.recommendation.reviewId)).status, 'drafted');
});

for (const cause of ['write_outcome_unknown', 'draft_unverified']) {
  test('locks this instance after ' + cause, async () => {
    const { driver, review } = setup();
    const write = driver.writeDraft;
    const observe = driver.observe;
    driver.writeDraft = async (expectedState, text) => {
      await write(expectedState, text);
      if (cause === 'write_outcome_unknown') throw Error('receipt lost after input');
      driver.observe = async () => ({ ...await observe(), draftText: 'incomplete readback' });
      return 'written';
    };
    const ready = await review.refresh();
    const stopped = await review.write(ready.recommendation.reviewId);
    assert.equal(stopped.status, 'unknown');
    assert.equal(stopped.reason, cause);
    driver.observe = async () => changedLatest(await observe(), fixture.pages[0].at(-1).text);
    assert.equal((await review.refresh()).status, 'unknown');
    assert.equal((await review.write(ready.recommendation.reviewId)).status, 'unknown');
    assert.deepEqual(driver.audit(), { writes: 1, sends: 0 });
  });
}
