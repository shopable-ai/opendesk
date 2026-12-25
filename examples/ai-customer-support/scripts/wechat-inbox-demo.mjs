import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWechatInboxReview, readWechatInbox } from '../desktop/wechat-inbox.mjs';
import { openWechatReviewCheckpoint } from '../desktop/wechat-inbox-state.mjs';
import { createInboxReplay, demoConfig, demoMessages, queryDemoKnowledge } from '../../../tests/wechat/fixtures/customer-service-inbox.mjs';

const evidenceRoot = '.runtime/tests/wechat-customer-service-r2';
mkdirSync(evidenceRoot, { recursive: true });
const evidenceDir = mkdtempSync(join(evidenceRoot, 'demo.'));
const statePath = join(evidenceDir, 'checkpoint.sqlite');

const replay = createInboxReplay();
replay.show({ selectedIndex: 1, badgeIndex: 0, messages: [], trusted: null });
const before = readWechatInbox((await replay.observe()).frame, replay.sources);
replay.show({ messages: demoMessages });

let queries = 0;
const options = { ...replay, config: demoConfig, requestId: randomUUID,
  query: payload => {
    queries += 1;
    return queryDemoKnowledge(payload);
  },
};

async function review(polls) {
  const state = openWechatReviewCheckpoint(statePath);
  try {
    const poll = createWechatInboxReview({ ...options, claim: state.claim });
    const outcomes = [];
    for (let index = 0; index < polls; index += 1) outcomes.push(await poll());
    return outcomes;
  } finally {
    state.close();
  }
}

const [first, repeated] = await review(2);
const [reopened] = await review(1);
const evidence = { mode: 'synthetic', scan: before, first, repeated, reopened, queries,
  modelCalls: 0, writes: 0, sends: 0, evidenceDir };
const json = JSON.stringify(evidence, null, 2);
writeFileSync(join(evidenceDir, 'review.json'), json + '\n');
console.log(json);
if (before.conversations?.[0]?.unreadState !== 'unread' || first.kind !== 'review' ||
    repeated.kind !== 'duplicate' || reopened.kind !== 'duplicate' || queries !== 1) process.exitCode = 1;
