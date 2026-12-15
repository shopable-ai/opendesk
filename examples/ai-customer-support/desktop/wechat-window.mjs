import { createWechatReview } from '../../../apps/ai-wechat/opendesk-customer-service/wechat-review.mjs';

const { Execution, File, ui } = globalThis;

function evidenceOf(state, audit) {
  const { mode, revision, status, reason, latestMessage, recommendation, draftText, observation } = state;
  const { conversations, history } = observation || {};
  return { mode, revision, status, reason, canWrite: state.canWrite, canScroll: state.canScroll,
    conversationCount: conversations?.items.length ?? null, conversationListState: conversations?.state ?? null,
    historyState: history?.state ?? null, olderBoundary: history?.olderBoundary ?? 'unknown',
    latestBoundary: history?.latestBoundary ?? 'unknown',
    rows: history?.items.map(row => ({ direction: row.direction, kind: row.kind, instanceKnown: !!row.id })) ?? [],
    latestMessageVerified: !!latestMessage, source: recommendation?.source ?? null,
    draftReadbackMatches: status === 'drafted' && draftText === recommendation?.text,
    ...(audit ? audit() : {}),
    ...(mode === 'synthetic' ? { syntheticState: state } : {}),
  };
}

export async function showWechatDraft(options, verify) {
  const evidence = Execution.env.OPENDESK_SUPPORT_WECHAT_EVIDENCE;
  const sha256 = Execution.env.OPENDESK_SUPPORT_WECHAT_PREVIEW_SHA256;
  if (!evidence || !File.isDir(evidence) || !/^[a-f0-9]{64}$/.test(sha256 || '')) {
    throw Error('Start this window with the customer support desktop launcher.');
  }
  let closed = false;
  const review = createWechatReview({ ...options, isActive: () => !closed });
  const panel = await ui.createTrustedWindow({ id: 'supportWechatDraft', kind: 'floating',
    title: 'OpenDesk · 微信客服草稿', position: { mode: 'absolute', bounds: { x: 180, y: 100, width: 400, height: 680 } },
    content: { file: 'preview/index.html', basePath: Execution.scriptDir, sha256 } });
  let work = Promise.resolve();

  async function publish(state) {
    if (closed || !state) return;
    const report = evidenceOf(state, options.driver.audit);
    File.append(File.join(evidence, 'states.jsonl'), JSON.stringify(report) + '\n');
    await panel.postMessage(JSON.stringify({ type: 'support.wechat.state', state }));
  }

  const offMessage = panel.on('message', event => {
    let message = event.value;
    if (typeof message === 'string') { try { message = JSON.parse(message); } catch { return; } }
    if (closed || !message || typeof message !== 'object') return;
    if (message.type === 'support.wechat.connect') {
      void publish(review.getState()).catch(() => {});
      return;
    }
    let action;
    if (message.type === 'support.wechat.refresh') action = review.refresh;
    if (message.type === 'support.wechat.scroll') action = review.scroll;
    if (message.type === 'support.wechat.write' && typeof message.reviewId === 'string') action = () => review.write(message.reviewId);
    if (action) {
      // The controller drops actions while busy, so a queued click cannot write
      // under a review created by a different in-flight observation.
      work = Promise.all([work, action().then(publish)]).catch(() => {});
    }
  });
  const offClose = panel.on('close', () => { closed = true; });
  try {
    await review.refresh();
    await panel.show();
    const { hostPid, nativeWindowId, bounds, visible, onScreen } = await panel.getState();
    await File.writeJSON(File.join(evidence, 'panel-window.json'), { hostPid, nativeWindowId, bounds, visible, onScreen });
    await publish(review.getState());
    if (verify) await verify({ panel, review, driver: options.driver, evidence });
    else await panel.waitUntilClosed();
  } finally {
    closed = true;
    offMessage();
    offClose();
    await work;
    await panel.close();
  }
}
