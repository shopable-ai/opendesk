// Operate and independently read only the two windows owned by this launch.
const evidence = System.getEnv('OPENDESK_SUPPORT_ORDINARY_RUN');
const synthetic = System.getEnv('OPENDESK_SUPPORT_SYNTHETIC_DIR');
const root = File.join(File.cwd(), '.runtime/tests/ai-customer-support');
const assert = (ok, message) => { if (!ok) throw Error(message); };
assert(evidence?.startsWith(File.join(root, 'desktop/runs')+'/') &&
  synthetic?.startsWith(File.join(root, 'synthetic-demo.')), 'Owned demo run required');

const config = await File.readJSON(File.join(evidence, 'launch.json'));
const owned = await File.readJSON(File.join(evidence, 'owned-processes.json'));
const service = await File.readJSON(File.join(synthetic, 'synthetic-ready.json'));
const target = {pid: config.pid, exePath: config.exePath};
assert(!config.verify && !config.verifyAI && !config.verifyControlled && owned.query === null &&
  owned.fixture === target.pid && config.queryApi?.port === service.port &&
  config.queryApi?.projectId === 'synthetic-support' && service.host === '127.0.0.1',
  'Ordinary synthetic launch required');

const readRows = (dir, name) => {
  const path = File.join(dir, name+'.jsonl');
  return File.exists(path) ? File.read(path).trim().split('\n').filter(Boolean).map(JSON.parse) : [];
};
const events = () => readRows(evidence, 'events');
const accepted = () => readRows(synthetic, 'query-accepted');
const getRender = () => events().filter(row => row.type === 'react-rendered').at(-1)?.render;
const wait = async (fn, label, timeout = 10000) => {
  const deadline = Date.now()+timeout;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await sleep(100);
  }
  throw Error('Timed out: '+label);
};
const idle = async () => sleep(100);
const checks = [], actions = [];
const log = (type, data) => {
  actions.push({at: new Date().toISOString(), type, ...data});
  File.writeJSON(File.join(synthetic, 'operator-actions.json'), actions);
};
const check = (id, result) => {
  checks.push({id, result});
  console.log('PASS '+id);
};
let fixture, assistantWindow;
const getBound = () => fixture;
const panel = {getState: async () => {
  const current = await window.getAppWindow(target);
  assert(current?.handle === fixture.handle && current.exePath === target.exePath, 'Test chat lost foreground');
  const actual = await window.current(assistantWindow);
  assert(actual.handle === assistantWindow.handle && actual.pid === assistantWindow.pid &&
    actual.exePath === assistantWindow.exePath, 'Assistant window identity changed');
  return {...events().filter(row => ['shown', 'hidden'].includes(row.type)).at(-1).state,
    bounds: {x: actual.x, y: actual.y, width: actual.width, height: actual.height}};
}};

(0, eval)(File.read(File.join(File.cwd(), 'examples/ai-customer-support/desktop/native-adapter.js')));
const nativeGate = File.read(File.join(File.cwd(), 'tests/custom-ui/ai-customer-support-r30b-native.js'));
const start = nativeGate.indexOf('  async function reactSnapshot(');
const end = nativeGate.indexOf('  async function checkDraftOnlySettings(');
assert(start >= 0 && end > start, 'Maintained native locator helpers unavailable');
const h = eval('(function(){'+nativeGate.slice(start, end)+'\nreturn {act, assistant, click, editReply, pressReact, sectionText, shot, tree};})()');
const candidate = /^知识建议(?: · 版本 [0-9]+)?：/;
const fillLabel = '→ 填入聊天草稿';
const sourceButton = '查看来源 · 版本 1';
const panelNodes = async () => OpenDeskSupportNative.nodes(await h.tree(await h.assistant()));
const oracle = () => File.readJSON(File.join(evidence, 'fixture-oracle.json'));

async function chatAction(identifier, action) {
  const w = await window.getAppWindow(target);
  assert(w?.handle === fixture.handle && w.exePath === fixture.exePath, 'Chat action scope changed');
  const snapshot = await h.tree(w, true);
  assert(snapshot.complete && !snapshot.truncated, 'Chat preflight incomplete');
  const matches = OpenDeskSupportNative.nodes(snapshot).filter(node => node.identifier === identifier);
  assert(matches.length === 1 && matches[0].enabled !== false &&
    matches[0].actions.includes(action.action), 'Invalid chat target '+identifier);
  await h.act(identifier, action);
  log('chat-action', {identifier, action: action.action});
}

async function readCompose(label, session, expected) {
  const current = await window.getAppWindow(target);
  assert(current?.handle === fixture.handle && current.exePath === target.exePath, 'Chat readback scope changed');
  const snapshot = await h.tree(current, true);
  const parsed = OpenDeskSupportNative.parse(snapshot);
  const disk = await oracle();
  assert(snapshot.complete && !snapshot.truncated && parsed.customerId === session &&
    parsed.draft === expected && disk.session === session && disk.windowNumber === current.handle &&
    disk.sessions.find(row => row.session === session)?.draft === expected && disk.sendActions === 0,
    'Fresh external Compose and fixture oracle disagree for '+session);
  const record = {at: new Date().toISOString(), requestId: snapshot.requestId, session, draft: parsed.draft,
    window: current, disk, snapshot};
  await File.writeJSON(File.join(synthetic, label+'.json'), record);
  return record;
}

async function observeDispatch(session, question, count) {
  const request = await wait(() => accepted()[count-1], 'independent loopback ingress for '+session);
  assert(accepted().length === count && request.payload.query === question &&
    request.payload.delivery_mode === 'draft', 'Unexpected synthetic request');
  const rows = events();
  const sent = rows.find(row => row.type === 'ai-request' && row.requestId === request.requestId);
  const arrival = rows.find(row => row.type === 'observation' && row.observation.queryEligible &&
    row.observation.binding?.messageId === sent?.binding.messageId &&
    row.observation.conversation.messages.at(-1)?.text === question);
  assert(arrival && sent?.binding.customerId === session && sent.binding.pid === target.pid &&
    sent.binding.windowId === fixture.handle && sent.binding.messageId === arrival.observation.binding.messageId,
    'Observed incoming message and HTTP target disagree');
  const delayMs = Date.parse(sent.at)-Date.parse(arrival.at);
  assert(delayMs >= 0 && delayMs <= 2000, 'Automatic query exceeded 2 seconds after observation');
  return {requestId: request.requestId, delayMs, sent, arrival};
}

let status = 'FAIL', failure;
try {
  await wait(() => getRender()?.receipt === '原生观察已更新' &&
    events().filter(row => ['shown', 'hidden'].includes(row.type)).at(-1)?.type === 'shown',
    'native assistant ready');
  fixture = await window.getAppWindow(target);
  assert(fixture?.title === 'OpenDesk R2.3 Test Chat' && fixture.exePath === target.exePath, 'Owned test chat must stay foreground');
  const initial = events().filter(row => row.type === 'shown').at(-1).state;
  assistantWindow = await window.current({id: 'darwin:'+initial.hostPid+':native:'+initial.nativeWindowId,
    pid: initial.hostPid, handle: initial.nativeWindowId, title: 'OpenDesk · AI 客服助手 R2.3', ...initial.bounds});
  assert(assistantWindow.exePath === File.join(File.cwd(),
    'dist/OpenDesk.app/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host'), 'Unexpected UI host');
  await File.writeJSON(File.join(synthetic, 'windows.json'), {fixture, assistant: assistantWindow});
  const baseline = await readCompose('01-baseline-compose', 't1', '');
  assert(baseline.disk.sessions.every(row => !row.draft && !row.messages.length) && !accepted().length, 'Nonempty baseline');
  assert((await panelNodes()).filter(node => node.role === 'radioButton').length === 6, 'Expected six business tabs');
  await h.pressReact('知识库', 'radioButton', {action: 'select'});
  await wait(() => getRender()?.tab === 'knowledge', 'knowledge tab');
  await chatAction('support.customer-input', {action: 'setValue', value: service.question});
  await chatAction('support.add-message', {action: 'invoke'});
  const first = await observeDispatch('t1', service.question, 1);
  await wait(() => events().some(row => row.type === 'ai-result' &&
    row.requestId === first.requestId && row.status === 'ready' && row.candidates === 1), 'first recommendation');
  assert(getRender()?.tab === 'knowledge' && accepted().length === 1, 'First query did not complete on Knowledge');
  await h.shot('01-query-on-knowledge-tab');
  check('auto-query-on-knowledge-tab', {requestId: first.requestId, delayMs: first.delayMs, manualQueryActions: 0});
  await h.pressReact('推荐回复', 'radioButton', {action: 'select'});
  await wait(() => getRender()?.tab === 'reply', 'reply tab');
  const suggestion = (await panelNodes()).filter(node => node.role === 'checkbox' && candidate.test(node.name || ''));
  assert(suggestion.length === 1 && suggestion[0].checked === false &&
    (await panelNodes()).some(node => node.name === fillLabel && node.enabled === false), 'Suggested reply was selected without review');
  await readCompose('02-before-explicit-fill', 't1', '');
  await h.shot('02-suggestion');
  await h.click(sourceButton);
  const source = await h.sectionText('来源原文');
  assert(OpenDeskSupportNative.nodes(source).some(node =>
    [node.name, node.value].some(value => typeof value === 'string' &&
      value.includes('【合成来源】') && value.includes('以 APP 页面为准'))), 'Source text missing');
  await File.writeJSON(File.join(synthetic, 'source-ax.json'), source);
  await h.shot('03-source');
  check('source-opened', {requestId: first.requestId});
  await h.click(candidate, 'checkbox', true);
  const selected = suggestion[0].name.slice(suggestion[0].name.indexOf('：')+1).trim();
  await wait(() => getRender()?.replyText === selected, 'operator selected recommendation');
  assert(selected.includes('视频循环'), 'Unexpected selected reply');
  await h.click('编辑选中回复');
  const edited = selected+' 请以您当前的 APP 页面为准。';
  await h.editReply(selected, edited);
  await wait(() => getRender()?.replyText === edited, 'operator edit saved');
  await readCompose('03-after-edit-before-fill', 't1', '');
  await h.click(fillLabel);
  await wait(() => getRender()?.receipt?.includes('verified'), 'assistant verified draft');
  const filled = await readCompose('04-filled-compose', 't1', edited);
  assert(filled.disk.draftWrites === 1 && filled.disk.sessions.filter(row => row.session !== 't1')
    .every(row => !row.draft), 'Fill wrote more than the one authorized draft');
  await h.shot('04-explicit-fill-not-sent');
  check('edited-draft-independently-read', {draft: edited, readbackId: filled.requestId, sendActions: filled.disk.sendActions});

  const manual = '客服已有草稿：请保留这段文字。';
  await chatAction('support.draft.t1', {action: 'setValue', value: manual});
  await wait(() => getRender()?.draft === manual, 'Host observes current human draft');
  const fill = (await panelNodes()).find(node => node.role === 'button' && node.name === fillLabel);
  assert(fill, 'Missing explicit fill control');
  if (fill.enabled !== false) {
    await h.click(fillLabel);
    await wait(() => getRender()?.receipt?.includes('refused'), 'Host refusal to overwrite');
  }
  const protectedDraft = await readCompose('05-human-draft', 't1', manual);
  assert(protectedDraft.disk.draftWrites === 1 && accepted().length === 1, 'Hand editing caused an extra write or query');
  await h.shot('05-human-draft-protected');
  check('human-draft-preserved', {draft: manual, draftWrites: protectedDraft.disk.draftWrites});

  await chatAction('support.contact.t2', {action: 'invoke'});
  await wait(() => getRender()?.binding?.customerId === 't2', 'switch to second customer');
  assert(!(await panelNodes()).some(node => candidate.test(node.name || '') ||
    node.name === sourceButton), 'First customer leaked into the second');
  const controlDraft = '第二位客户的人工草稿。';
  await chatAction('support.draft.t2', {action: 'setValue', value: controlDraft});
  await chatAction('support.customer-input', {action: 'setValue', value: service.lateQuestion});
  await chatAction('support.add-message', {action: 'invoke'});
  const late = await observeDispatch('t2', service.lateQuestion, 2);
  assert(!readRows(synthetic, 'query-responses').some(row => row.requestId === late.requestId), 'Second response arrived before switch');
  await h.shot('06-second-customer-waiting');
  await chatAction('support.contact.t1', {action: 'invoke'});
  await wait(() => getRender()?.binding?.customerId === 't1', 'return to first customer');
  log('release-held-response', {requestId: late.requestId, currentCustomer: 't1'});
  await File.write(File.join(synthetic, 'release-late'), late.requestId);
  const stale = await wait(() => events().find(row => row.type === 'ai-stale' && row.requestId === late.requestId), 'Host discards late response');
  assert(readRows(synthetic, 'query-responses').some(row => row.requestId === late.requestId && row.status === 200) &&
    events().some(row => row.type === 'ai-response' && row.requestId === late.requestId && row.httpStatus === 200) &&
    !events().some(row => row.type === 'ai-result' && row.requestId === late.requestId) &&
    !(await panelNodes()).some(node => node.name?.includes('第二位客户的合成建议')), 'Late result was not independently received and discarded');
  const afterLate = await readCompose('06-after-late-compose', 't1', manual);
  assert(afterLate.disk.sessions.every(row => row.draft === ({t1: manual, t2: controlDraft, t3: ''})[row.session] &&
    row.messages.every(message => message.who === 'customer')) && afterLate.disk.draftWrites === 1,
    'Late result changed a draft or conversation history');
  // Give repeated native observations time to run after returning to the backlog.
  await sleep(2400);
  assert(events().filter(row => row.type === 'ai-request').length === 2 && accepted().length === 2 &&
    readRows(synthetic, 'ingress').length === 2 && readRows(synthetic, 'query-responses').length === 2,
    'Unexpected loopback requests or responses');
  await h.shot('07-late-result-isolated');
  check('late-result-isolated-and-zero-send', {requestId: late.requestId, delayMs: late.delayMs, stale,
    drafts: afterLate.disk.sessions.map(({session, draft}) => ({session, draft})), sendActions: afterLate.disk.sendActions});

  const w = await h.assistant();
  const titlebar = await Accessibility.snapshot({within: w, maxDepth: 24, maxNodes: 1800,
    properties: ['role', 'nativeSubrole', 'enabled', 'bounds']});
  const close = OpenDeskSupportNative.nodes(titlebar).filter(node => node.nativeSubrole === 'AXCloseButton');
  const b = close[0]?.bounds, fresh = await h.assistant();
  assert(close.length === 1 && close[0].enabled !== false && b?.coordinateSpace === 'screen' &&
    b.y >= w.y && b.y+b.height < w.y+45 &&
    ['pid','handle','x','y','width','height'].every(key => w[key] === fresh[key]), 'Unsafe titlebar close target');
  await mouse.clickForPID(w.pid, b.x+b.width/2, b.y+b.height/2);
  await wait(() => events().some(row => row.type === 'cleanup' && row.window.status === 'closed'), 'normal titlebar close');
  check('normal-titlebar-close', {pid: w.pid, windowId: w.handle});
  status = 'PASS';
} catch (error) {
  failure = {message: String(error), code: error.code, actionState: error.actionState};
  throw error;
} finally {
  await File.writeJSON(File.join(synthetic, 'results.json'), {status, checks, failure});
}
