// Called by showWechatDraft after the synthetic panel is shown and first published.
const panelId = 'supportWechatDraft';
const panelTitle = 'OpenDesk · 微信客服草稿';
const controls = {
  scroll: { role: 'button', name: '向上读取历史' },
  refresh: { role: 'button', name: '重新读取' },
  approve: { role: 'checkbox', name: '我已核对草稿全文和来源' },
  fill: { role: 'button', name: '填入草稿' },
};
const frameKeys = ['x', 'y', 'width', 'height'];
const windowKeys = ['id', 'pid', 'handle', ...frameKeys];
const axWaitMs = 24000;
const snapshotOptions = {
  maxDepth: 32, maxNodes: 1800, timeout: 5000,
  properties: ['role', 'nativeRole', 'name', 'value', 'enabled', 'checked', 'bounds'],
};

function assert(condition, message) {
  if (!condition) throw Error(message);
}

function same(a, b, fields) {
  return !!a && !!b && fields.every(field => a[field] === b[field]);
}

function flatten(node) {
  return [node, ...(node.children ?? []).flatMap(flatten)];
}

function hasText(node, text) {
  return node.name === text || node.value === text;
}

function control(nodes, { role, name }) {
  const matches = nodes.filter(node => node.role === role && node.name === name);
  return matches.length === 1 ? matches[0] : null;
}

function noFillControl(nodes) {
  return !nodes.some(node => node.role === controls.fill.role && node.name === controls.fill.name);
}

function section(nodes, heading, nextHeading) {
  const start = nodes.findIndex(node => hasText(node, heading));
  const end = nodes.findIndex((node, index) => index > start && hasText(node, nextHeading));
  return start >= 0 && end > start ? nodes.slice(start + 1, end) : [];
}

function textBetween(nodes, heading, nextHeading, text) {
  return section(nodes, heading, nextHeading).some(node => hasText(node, text));
}

function hasMetadata(nodes, text) {
  if (nodes.some(node => hasText(node, text))) return true;
  // WebKit may expose adjacent JSX text runs as separate static text nodes.
  const compact = value => value.replace(/\s+/g, '');
  const runs = nodes.map(node => node.value || node.name || '').filter(value => typeof value === 'string');
  const expected = compact(text);
  return runs.some((_, index) => {
    let combined = '';
    for (const run of runs.slice(index)) {
      combined += compact(run);
      if (combined === expected) return true;
      if (!expected.startsWith(combined)) break;
    }
    return false;
  });
}

function inside(bounds, win) {
  return bounds?.coordinateSpace === 'screen' && frameKeys.every(key => Number.isFinite(bounds[key])) &&
    bounds.width > 0 && bounds.height > 0 && bounds.x > win.x && bounds.y > win.y &&
    bounds.x + bounds.width < win.x + win.width && bounds.y + bounds.height < win.y + win.height;
}

export async function verifyWechatDraft({ panel, review, driver, evidence }) {
  const { Accessibility, Command, Execution, File, mouse, sleep, window } = globalThis;
  assert(typeof evidence === 'string' && File.isDir(evidence), 'Expected an existing evidence directory');
  assert(review.getState().mode === 'synthetic', 'Native verification requires the synthetic demo');
  const fixture = await File.readJSON('tests/wechat/fixtures/customer-service-conversation.json');
  const [recent, older] = fixture.pages;
  const latest = recent.at(-1);
  const faq = fixture.knowledge[0];
  const expectedHistory = [...older.slice(0, 2), ...recent];
  const expectedIds = ['msg-01', 'msg-02', 'msg-03', 'msg-04', 'msg-05'];
  const conversation = fixture.target.conversationName;
  const syntheticLabel = '合成会话 · ' + conversation;
  const faqSource = '来源 · 知识库 FAQ · ' + faq.id;
  const report = {
    mode: 'synthetic', executionId: Execution.id, status: 'FAIL',
    checks: [], actions: [], axReadTimeouts: [], screenshots: [],
  };
  let boundWindow;
  let stage = 'bind-panel';
  let lastSyntheticAX;

  function check(id, condition) {
    report.checks.push({ id, status: condition ? 'PASS' : 'FAIL' });
    assert(condition, id);
  }

  function audit(writes) {
    const actual = driver.audit();
    report.audit = actual;
    check('audit-' + stage, actual.writes === writes && actual.sends === 0);
  }

  async function scopedWindow() {
    const state = await panel.getState();
    assert(state.id === panelId && state.visible === true && state.onScreen === true &&
      Number.isSafeInteger(state.hostPid) && state.hostPid > 0 &&
      Number.isSafeInteger(state.nativeWindowId) && state.nativeWindowId > 0 &&
      frameKeys.every(key => Number.isFinite(state.bounds?.[key])) && state.bounds.width > 0 && state.bounds.height > 0,
    'Synthetic panel is not on screen or lacks native identity');
    const identity = { id: 'darwin:' + state.hostPid + ':native:' + state.nativeWindowId,
      pid: state.hostPid, handle: state.nativeWindowId, title: panelTitle, ...state.bounds };
    const current = await window.current(identity);
    assert(same(identity, current, windowKeys), 'Panel does not match its resolved native window');
    if (boundWindow) assert(same(boundWindow, current, windowKeys), 'Synthetic panel moved or changed identity');
    return current;
  }

  async function waitForAX(label, predicate, requireSynthetic = true) {
    const deadline = Date.now() + axWaitMs;
    while (Date.now() < deadline) {
      const win = await scopedWindow();
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      let snapshot;
      try {
        snapshot = await Accessibility.snapshot({ within: win, ...snapshotOptions,
          timeout: Math.min(snapshotOptions.timeout, remaining) });
      } catch (error) {
        if (error.code !== 'TIMEOUT') throw error;
        await scopedWindow();
        report.axReadTimeouts.push({ stage, label, error: String(error) });
        await sleep(150);
        continue;
      }
      await scopedWindow();
      if (snapshot.complete === true && snapshot.truncated === false && snapshot.root) {
        const nodes = flatten(snapshot.root);
        const texts = nodes.filter(node => node.role === 'staticText' || node.nativeRole === 'AXHeading');
        lastSyntheticAX = snapshot;
        const synthetic = hasMetadata(texts, syntheticLabel);
        assert(!requireSynthetic || synthetic, 'Synthetic conversation marker disappeared from the native panel');
        if (synthetic) {
          if (predicate(nodes, texts, review.getState())) return { win, snapshot, nodes };
        }
      } else {
        assert(snapshot.complete === false && snapshot.truncated === false && snapshot.reason === 'unmaterialized',
          'Cannot verify an incomplete AX snapshot: ' + snapshot.reason);
      }
      await sleep(100);
    }
    throw Error('Timed out observing ' + label);
  }

  async function saveAX(name, observation) {
    await File.writeJSON(File.join(evidence, 'native-' + name + '.ax.json'), observation.snapshot);
  }

  async function screenshot(name) {
    const filename = 'native-' + name + '.png';
    const path = File.join(evidence, filename);
    const pending = File.join(evidence, 'native-' + name + '.pending.png');
    let ownsPending = false;
    try {
      const win = await scopedWindow();
      assert(typeof Command?.run === 'function', 'Runtime Command.run is unavailable');
      assert(!File.exists(path) && !File.exists(pending), 'Screenshot output already exists');
      ownsPending = true;
      // Capture only this CGWindowID, including when another app is foreground.
      await Command.run('/usr/sbin/screencapture', ['-x', '-o', '-l' + win.handle, pending],
        { timeout: 8000, maxOutputBytes: 4096, emitOutput: false });
      await scopedWindow();
      assert(File.isFile(pending), 'screencapture did not produce a PNG file');
      File.move(pending, path);
      report.screenshots.push({ name, status: 'saved', file: filename });
    } catch (error) {
      report.screenshots.push({ name, status: 'unavailable', code: error.code, reason: String(error) });
    } finally {
      if (ownsPending && File.exists(pending)) File.remove(pending);
    }
  }

  async function press(key, precondition) {
    const name = controls[key].name;
    const observation = await waitForAX(name + ' preflight', (nodes, texts, state) => {
      const node = control(nodes, controls[key]);
      return node?.enabled === true && inside(node.bounds, boundWindow) && precondition(nodes, texts, state);
    });
    const { bounds } = control(observation.nodes, controls[key]);
    const win = await scopedWindow();
    // Dispatch one AXPress to the native element at the calibrated point. An
    // independent postcondition decides the result even if the receipt is lost.
    const action = { name, backend: 'mouse.clickForPID' };
    report.actions.push(action);
    try {
      // WebKit's checkbox bounds include the label. Its 13-point glyph is
      // flush left in this panel, as verified in the scoped before capture.
      const x = key === 'approve' ? bounds.x + 7 : bounds.x + bounds.width / 2;
      await mouse.clickForPID(win.pid, x, bounds.y + bounds.height / 2);
      action.dispatch = 'returned';
    } catch (error) {
      action.dispatch = 'unconfirmed';
      action.error = String(error);
      action.code = error.code;
    }
  }

  function ready(nodes, texts, state, approved = false, incoming = latest) {
    return state.status === 'ready' && state.canWrite === true &&
      state.latestMessage?.id === incoming.id && state.latestMessage.text === incoming.text &&
      state.recommendation?.source === 'knowledge' && state.recommendation.evidenceId === faq.id &&
      state.recommendation.text === faq.reply &&
      texts.some(node => hasText(node, '微信 AI 客服')) && texts.some(node => hasText(node, '待审阅')) &&
      texts.some(node => hasText(node, '输入框为空')) &&
      textBetween(texts, '最新来信', '建议草稿', incoming.text) &&
      textBetween(texts, '建议草稿', '输入框回读', faq.reply) &&
      hasMetadata(section(texts, '建议草稿', '输入框回读'), faqSource) &&
      control(nodes, controls.approve)?.enabled === true && control(nodes, controls.approve)?.checked === approved &&
      control(nodes, controls.fill)?.enabled === approved;
  }

  function historyInAX(texts) {
    const start = texts.findIndex(node => hasText(node, '消息区'));
    if (start < 0) return false;
    const rows = [];
    let body = [];
    for (const node of texts.slice(start + 1)) {
      const id = [node.name, node.value].find(value => typeof value === 'string' && value.startsWith('消息 ID · '));
      if (!id) {
        body.push(node);
        continue;
      }
      rows.push({ id, body });
      body = [];
    }
    return rows.length === expectedHistory.length && rows.every(({ id, body }, index) => {
      const expected = expectedHistory[index];
      const direction = (expected.direction === 'incoming' ? '客户来信' : '客服消息') + ' · 文本';
      const message = body.findIndex(node => hasText(node, expected.text));
      return id === '消息 ID · ' + expected.id && message >= 0 && hasMetadata(body.slice(0, message), direction);
    });
  }

  async function checkStopsAndRecovery() {
    const observe = driver.observe;
    const scenarios = [
      { reason: 'conversation_ambiguous', label: '发现同名会话，无法唯一确认目标。',
        change: snapshot => ({ ...snapshot, matches: [...snapshot.matches, { ...snapshot.matches[0], id: 'same-name' }] }) },
      { reason: 'window_changed', label: '微信窗口已变化，请核对窗口后重新读取。',
        change: snapshot => ({ ...snapshot, windowId: 'another-window' }) },
      { reason: 'window_not_foreground', label: '微信窗口不在前台，请切回目标窗口后重新读取。',
        change: snapshot => ({ ...snapshot, foreground: false }) },
      { reason: 'existing_draft', label: '输入框已有草稿，原内容已保留。', draftText: '原有草稿「请保留」',
        change: snapshot => ({ ...snapshot, draftText: '原有草稿「请保留」' }) },
      { reason: 'no_match', label: '没有匹配的已批准规则或知识条目。',
        change: snapshot => ({ ...snapshot, history: { ...snapshot.history, items: [...snapshot.history.items,
          { ...latest, id: 'new-unsupported-incoming', text: '附近有停车位吗？' }] } }) },
    ];
    for (const scenario of scenarios) {
      stage = 'stop-' + scenario.reason;
      const prior = review.getState().revision;
      try {
        driver.observe = async () => scenario.change(await observe());
        await press('refresh', (_nodes, _texts, state) => state.revision === prior);
        const stopped = await waitForAX(scenario.label, (nodes, texts, state) => state.revision > prior &&
          state.reason === scenario.reason && texts.some(node => hasText(node, scenario.label)) && noFillControl(nodes) &&
          (scenario.draftText === undefined || textBetween(texts, '输入框回读', '消息区', scenario.draftText)));
        check(stage + '-visible', true);
        await saveAX(stage, stopped);
        audit(0);
      } finally {
        driver.observe = observe;
      }
      const stoppedRevision = review.getState().revision;
      await press('refresh', (_nodes, _texts, state) => state.revision === stoppedRevision);
      await waitForAX('fresh observation after ' + stage, (nodes, texts, state) =>
        state.revision > stoppedRevision && ready(nodes, texts, state));
      check(stage + '-fresh-observation', true);
    }
  }

  async function approveReview(incoming = latest) {
    const revision = review.getState().revision;
    await press('approve', (nodes, texts, state) => state.revision === revision && ready(nodes, texts, state, false, incoming));
    const observation = await waitForAX('checked review and enabled fill', (nodes, texts, state) =>
      state.revision === revision && ready(nodes, texts, state, true, incoming));
    return { revision, observation };
  }

  function newIncoming(snapshot, incoming) {
    return { ...snapshot, history: { ...snapshot.history, items: [...snapshot.history.items, incoming] } };
  }

  try {
    boundWindow = await scopedWindow();
    report.window = Object.fromEntries(windowKeys.map(key => [key, boundWindow[key]]));
    stage = 'initial-review';
    check('owned-fixture', review.getState().conversationName === conversation);
    audit(0);
    await screenshot('before');
    const initial = await waitForAX('initial FAQ and unchecked review controls', ready, false);
    check('faq-source-and-disabled-fill-observed', true);
    await saveAX('before', initial);
    await checkStopsAndRecovery();

    stage = 'scroll-history';
    const initialRevision = review.getState().revision;
    await press('scroll', (nodes, texts, state) => state.revision === initialRevision && ready(nodes, texts, state));
    const scrolled = await waitForAX('merged message history', (nodes, texts, state) =>
      state.revision > initialRevision && state.reason === 'history_page_observed' &&
      texts.some(node => hasText(node, '已读取历史')) &&
      hasMetadata(texts, '读取状态 · 已合并历史页') &&
      control(nodes, controls.refresh)?.enabled === true && noFillControl(nodes) && historyInAX(texts));
    check('ordered-rows-and-directions-observed-in-ax', true);
    const history = review.getState().observation.history;
    check('five-ordered-message-instances', history.items.length === expectedIds.length &&
      history.items.every((row, index) => row.id === expectedIds[index] &&
        same(row, expectedHistory[index], ['id', 'direction', 'kind', 'text'])));
    check('distinct-identical-messages', history.items[1].text === history.items[2].text &&
      history.items[1].id !== history.items[2].id);
    check('merged-boundaries', history.olderBoundary === 'reached' && history.latestBoundary === 'reached');
    report.history = history;
    await saveAX('history', scrolled);
    audit(0);

    stage = 'refresh-before-review';
    const scrollRevision = review.getState().revision;
    await press('refresh', (_nodes, texts, state) => state.revision === scrollRevision &&
      state.reason === 'history_page_observed' && historyInAX(texts));
    const refreshed = await waitForAX('fresh unchecked review', (nodes, texts, state) =>
      state.revision > scrollRevision && ready(nodes, texts, state));
    await saveAX('refreshed', refreshed);

    stage = 'approve-review';
    const { revision: reviewRevision, observation: approved } = await approveReview();
    check('checkbox-enables-fill', true);
    await saveAX('approved', approved);
    audit(0);

    stage = 'new-incoming-after-approval';
    const observe = driver.observe;
    try {
      driver.observe = async () => newIncoming(await observe(), { ...latest, id: 'incoming-after-review' });
      await press('fill', (nodes, texts, state) => state.revision === reviewRevision && ready(nodes, texts, state, true));
      const stopped = await waitForAX('approved draft invalidated by a new incoming message', (nodes, texts, state) =>
        state.revision > reviewRevision && state.reason === 'message_changed' && noFillControl(nodes) &&
        texts.some(node => hasText(node, '最新来信已变化，请重新读取并审阅。')));
      await saveAX('new-incoming', stopped);
      check('new-incoming-invalidates-review', true);
      audit(0);
    } finally {
      driver.observe = observe;
    }
    const changedRevision = review.getState().revision;
    await press('refresh', (_nodes, _texts, state) => state.revision === changedRevision);
    await waitForAX('fresh review after new incoming stop', (nodes, texts, state) =>
      state.revision > changedRevision && ready(nodes, texts, state));
    const { revision: freshReviewRevision } = await approveReview();

    stage = 'fill-and-read-back';
    await press('fill', (nodes, texts, state) => state.revision === freshReviewRevision && ready(nodes, texts, state, true));
    const drafted = await waitForAX('engine and native draft readback', (nodes, texts, state) =>
      state.revision > freshReviewRevision && state.status === 'drafted' && state.reason === 'verified_draft' &&
      state.latestMessage?.id === latest.id && state.draftText === faq.reply &&
      texts.some(node => hasText(node, '已填入草稿')) &&
      texts.some(node => hasText(node, '已回读输入框，草稿全文与审阅内容一致。')) &&
      texts.some(node => hasText(node, '草稿未发送。')) &&
      textBetween(texts, '输入框回读', '消息区', faq.reply) && noFillControl(nodes));
    check('verified-draft-observed-in-ax', true);
    const draftObservation = await driver.observe();
    check('independent-fixture-draft-matches', draftObservation.windowId === fixture.target.windowId &&
      draftObservation.accountId === fixture.target.accountId &&
      draftObservation.activeConversationId === fixture.target.conversationId &&
      draftObservation.history.items.at(-1)?.id === latest.id && draftObservation.draftText === faq.reply);
    report.draftReadback = draftObservation.draftText;
    await saveAX('after', drafted);
    await screenshot('after');
    audit(1);

    stage = 'refresh-stops-duplicate';
    const draftRevision = review.getState().revision;
    await press('refresh', (_nodes, texts, state) => state.revision === draftRevision &&
      state.status === 'drafted' && textBetween(texts, '输入框回读', '消息区', faq.reply));
    const duplicate = await waitForAX('duplicate stops and draft is preserved', (nodes, texts, state) =>
      state.revision > draftRevision && state.status === 'stopped' && state.reason === 'duplicate_message' &&
      state.latestMessage?.id === latest.id && !state.canWrite && state.draftText === faq.reply &&
      texts.some(node => hasText(node, '已停止')) && texts.some(node => hasText(node, '这条来信已处理。')) &&
      textBetween(texts, '输入框回读', '消息区', faq.reply) && noFillControl(nodes));
    check('duplicate-stop-observed', true);
    await saveAX('duplicate', duplicate);
    audit(1);

    stage = 'unknown-write-receipt';
    const unknownIncoming = { ...latest, id: 'incoming-unknown-receipt' };
    const writeDraft = driver.writeDraft;
    driver.observe = async () => newIncoming({ ...await observe(), draftText: '' }, unknownIncoming);
    driver.writeDraft = async () => 'unknown';
    try {
      const prior = review.getState().revision;
      await press('refresh', (_nodes, _texts, state) => state.revision === prior);
      await waitForAX('unknown receipt fixture ready', (nodes, texts, state) =>
        state.revision > prior && ready(nodes, texts, state, false, unknownIncoming));
      const { revision } = await approveReview(unknownIncoming);
      await press('fill', (nodes, texts, state) =>
        state.revision === revision && ready(nodes, texts, state, true, unknownIncoming));
      const isUnknown = (nodes, texts, state) => state.status === 'unknown' && state.reason === 'write_outcome_unknown' &&
        noFillControl(nodes) && texts.some(node => hasText(node, '待人工确认'));
      const pending = await waitForAX('manual reconciliation required', isUnknown);
      await saveAX('unknown-receipt', pending);
      const pendingRevision = review.getState().revision;
      await press('refresh', (_nodes, _texts, state) => state.revision === pendingRevision);
      await waitForAX('unknown result stays locked after refresh', (nodes, texts, state) =>
        state.revision > pendingRevision && isUnknown(nodes, texts, state));
      check('unknown-result-requires-manual-reconciliation', true);
      audit(1);
    } finally {
      driver.observe = observe;
      driver.writeDraft = writeDraft;
    }
    report.status = 'PASS';
    return report;
  } catch (error) {
    report.failure = { stage, error: String(error), code: error.code };
    report.audit = driver.audit();
    const state = review.getState();
    report.lastEngineState = { revision: state.revision, status: state.status, reason: state.reason };
    if (lastSyntheticAX) await File.writeJSON(File.join(evidence, 'native-failure.ax.json'), lastSyntheticAX);
    throw error;
  } finally {
    await File.writeJSON(File.join(evidence, 'native-verification.json'), report);
  }
}
