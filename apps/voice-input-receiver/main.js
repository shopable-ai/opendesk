'use strict';

const app = automation.app;
const caps = app.getCapabilities();
if (!caps.available || caps.packageId !== 'com.opendesk.voice-input-receiver') {
  throw Error('Use OpenDesk -app with this package');
}
for (const name of ['core.js', 'voice-buffer.js', 'service.js', 'external-target.js', 'controlled-draft.js', 'buffer-automation.js', 'pairing-panel.js']) {
  (0, eval)(File.read(File.join(Execution.scriptDir, name)) + '\n//# sourceURL=' + name);
}
const buffer = VoiceReceiverBuffer();
const receiver = VoiceReceiverService(VoiceReceiverCore, () => crypto.randomUUID(), buffer, writeToTarget);
let hook = null;
let quitting = false;
let connectionFailed = false;
let deliveryStatus = '';
let target = null;
let writing = false;
let selfTesting = false;
let choosing = false;
let findingTarget = false;
let choices = [];
let targetIssue = '';
let testStatus = '';

// The prompt shortcuts app reads buffer metadata and requests copies through
// the receiver's existing App Automation authorization.
try {
  if (app.automation?.available) {
    const home = System.getEnv('HOME');
    if (typeof home !== 'string' || !path.isAbsolute(home)) throw Error('HOME_UNAVAILABLE');
    const libraryPath = File.join(home, 'Library', 'Application Support', caps.packageId);
    File.ensureDir(libraryPath);
    app.automation.register({libraryPath, operations: VoiceBufferOperations({receiver, buffer,
      sessionId: crypto.randomUUID(), writeText: text => clipboard.copy(text)})});
  }
} catch (_) { console.log('VOICE_BUFFER_AUTOMATION_UNAVAILABLE'); }

const panel = await ui.createWindow({id: caps.mainWindowId, title: 'Voice Input Receiver',
  position: {mode: 'anchor', size: {width: 540, height: 460}, horizontal: 'center', vertical: 'center', display: 'primary'},
  content: {file: 'panel.html', cssFile: 'panel.css'}});
const pairingPanel = VoiceReceiverPairingPanel(panel, app.voiceInputPairing);
const draft = VoiceReceiverControlledDraft(panel.control('draft'), value => VoiceReceiverCore.utf8(value).length);
const external = VoiceReceiverExternalTarget();
const sample = '# 输入自测 Voice input 🧪\n- 中文和 English\n> **Markdown 原文** ✅\n';

function resultMessage(outcome) {
  if (outcome?.actionState === 'acknowledged') return '自测成功 · 已读回确认。';
  if (outcome?.actionState !== 'not_started') return '自测结果待核对 · 请检查原文稿后再操作。';
  switch (outcome.code) {
    case 'PERMISSION_DENIED': return '自测失败 · 请在「系统设置 → 隐私与安全性 → 辅助功能」授权 OpenDesk。';
    case 'STALE_TARGET': return '自测失败 · 文稿已改变或关闭，请重新选择并确认绑定。';
    case 'TARGET_NOT_FOUND': return '自测失败 · 请让已绑定的 TextEdit 文稿取得焦点，再重试。';
    case 'ELEMENT_DISABLED':
    case 'STATE_UNKNOWN':
    case 'ACTION_NOT_SUPPORTED': return '自测失败 · 请在目标文稿中放置单个光标并结束输入法组合，再重试。';
    case 'DRAFT_FULL': return '自测失败 · 面板文稿已满，请复制并保留已有文字。';
    case 'CAPABILITY_DISABLED':
    case 'NOT_SUPPORTED': return '自测失败 · 当前系统或 OpenDesk 版本暂不支持该目标。';
    default: return '自测未写入 · 请检查目标状态后重试。';
  }
}

async function writeToTarget(text, signal) {
  const destination = target;
  if (!destination || targetIssue) return {actionState: 'not_started', code: 'TARGET_NOT_FOUND'};
  if (writing) return {actionState: 'not_started', code: 'WRITE_IN_PROGRESS'};
  writing = true;
  try {
    const result = await destination.insert(text, signal);
    if (destination !== target) return result;
    if (result?.actionState === 'unknown') targetIssue = '请先在原文稿核对内容，再解除并重新绑定。';
    else if (destination !== draftTarget && ['STALE_TARGET', 'PERMISSION_DENIED'].includes(result?.code)) {
      targetIssue = resultMessage(result).replace('自测失败 · ', '');
    }
    if (targetIssue) receiver.setBound(false);
    return result;
  } finally {
    writing = false;
  }
}

const draftTarget = {label: '面板文稿', insert: draft.insert};

function selectTarget(destination) {
  if (writing) return '有一条写入正在处理，请稍后重试。';
  const previous = target;
  target = destination;
  receiver.setBound(!!destination);
  if (previous && previous !== target && previous.release) previous.release().catch(() => {});
  targetIssue = '';
  choosing = false;
  choices = [];
  testStatus = '';
  return destination ? '已绑定。可运行自测或发送新内容。' : '已解除绑定。';
}

async function render() {
  if (quitting) return;
  const s = receiver.state();
  const status = s.enabled ? (s.paused ? '本机已连接 · 已暂停' : '本机已连接 · 接收中') :
    (connectionFailed ? '本机连接启动失败' : '本机连接已关闭');
  await Promise.all([
    panel.control('status').update({text: status}),
    panel.control('config').update({disabled: !s.enabled}),
    panel.control('pause').update({text: s.paused ? '恢复接收' : '暂停接收', disabled: !s.enabled}),
    panel.control('revoke').update({disabled: !s.enabled}),
    panel.control('enable').update({visible: !s.enabled}),
    panel.control('buffer').update({text: '复制语音缓存 (' + s.buffer.count + ')', disabled: !s.buffer.count}),
    panel.control('clear').update({disabled: !s.buffer.count}),
    panel.control('target-status').update({text: targetIssue ? '需要重新绑定' : target ? '已绑定' : '未绑定'}),
    panel.control('target-detail').update({text: target ? [target.label, targetIssue].filter(Boolean).join('。') :
      '确认一份 TextEdit 纯文本文稿。未绑定时，已授权的投递只进入缓存。'}),
    panel.control('find-external').update({disabled: writing || findingTarget}),
    panel.control('capture-external').update({disabled: writing || findingTarget}),
    panel.control('external-window').update({disabled: !choosing || writing,
      ...(!choosing && !findingTarget ? {value: ''} : {})}),
    panel.control('bind-external').update({disabled: !choosing || writing}),
    panel.control('unbind').update({visible: !!target, disabled: writing}),
    panel.control('run-test').update({disabled: !target || writing || selfTesting || !!targetIssue}),
    panel.control('test-status').update({text: testStatus ||
      '绑定后可向该文稿插入一段测试文字，并核对写入结果。'}),
    panel.control('delivery-status').update({text: deliveryStatus || (s.latestUnconfirmed ? '' : '尚未收到投递。')}),
    panel.control('unconfirmed').update({text: s.latestUnconfirmed ?
      '写入结果未知，请核对正文，勿重发。最近一条投递 ID ' + s.latestUnconfirmed : ''}),
  ]);
}

function openConnection() {
  if (hook) return '';
  try {
    const listener = Webhook.listen('voice-input-receiver', async request => {
      const result = await receiver.route(request);
      if (hook === listener) {
        if (result.status === 202 && result.body.state === 'RECEIVED') {
          const reason = result.body.cacheReason;
          deliveryStatus = reason === 'TARGET_BINDING_CHANGED' || reason === 'BINDING_REQUIRED'
            ? '最近一条已缓存，未写入。请让发送端核对当前接收目标。'
            : '最近一条已缓存，未写入。请检查目标焦点、选区或权限。';
        } else if (result.status === 202 && result.body.state === 'APPLIED') {
          deliveryStatus = '最近一条已写入。';
        } else if (result.status === 503 && result.body.state === 'UNKNOWN') {
          deliveryStatus = '';
        } else if (result.body.error && result.body.error.code === 'BUFFER_FULL') {
          deliveryStatus = '缓存已满，最近一条未写入或保存。';
        } else {
          return result;
        }
        render().catch(() => {});
      } else if (result.body.state === 'UNKNOWN') render().catch(() => {});
      return result;
    }, {maxRequestBytes: 262144, maxResponseBytes: 4096, maxQueuedRequests: 32, maxQueuedBytes: 2097152, handlerTimeoutMs: 10000});
    hook = listener;
    receiver.enable();
    connectionFailed = false;
    return '';
  } catch (_) {
    revoke();
    connectionFailed = true;
    return '无法开启本机连接。可在面板中重试。';
  }
}

function revoke() {
  receiver.revoke();
  deliveryStatus = '';
  const listener = hook;
  hook = null;
  if (listener) listener.close();
}

async function quit() {
  if (quitting) return;
  quitting = true;
  pairingPanel.stop();
  try {
    revoke();
  } finally {
    await app.quit();
  }
}

function click(id, action) {
  panel.control(id).on('click', async () => {
    if (quitting) return;
    try {
      const notice = await action();
      if (!quitting) await panel.control('notice').update({text: notice || ''});
      await render();
    } catch (_) {
      if (!quitting) await panel.control('notice').update({text: '本地操作失败。'});
    }
  });
}

function clearBuffer() {
  return buffer.clear() ? '已清空缓存。' : '缓存为空。';
}

click('bind-draft', () => selectTarget(draftTarget));
click('unbind', () => selectTarget(null));
async function chooseTextEdit(capture) {
  if (writing || findingTarget) return '尚有操作正在处理，请稍后重试。';
  findingTarget = true;
  choosing = false;
  choices = [];
  try {
    if (capture) {
      await panel.control('notice').update({text: '请在 5 秒内切到目标 TextEdit 文稿。随后回到面板确认。'});
      await render();
      await new Promise(resolve => setTimeout(resolve, 5000));
      if (quitting) return '';
    }
    const found = await (capture ? external.captureForeground() : external.list());
    if (!found.length) return capture ? '没有捕获到前台 TextEdit 文稿。请打开文稿并重试。' :
      '没有可选的 TextEdit 文稿。打开文稿后可用「识别前台文稿」。';
    const select = panel.control('external-window');
    await select.update({options: [{value: '', label: '选择文稿'},
      ...found.map(({id, label}) => ({value: id, label}))]});
    await select.update({value: capture ? found[0].id : ''});
    choices = found;
    choosing = true;
    return capture ? '已找到一个文稿。请核对名称和编号，再确认绑定。' :
      '请选择确切文稿，把光标放在输入位置后再确认。';
  } catch (error) {
    return resultMessage({actionState: 'not_started', code: error?.code}).replace('自测失败 · ', '');
  } finally {
    findingTarget = false;
  }
}

click('find-external', () => chooseTextEdit(false));
click('capture-external', () => chooseTextEdit(true));
click('bind-external', async () => {
  if (writing) return '有一条写入正在处理，请稍后重试。';
  const {value} = await panel.control('external-window').getState();
  const choice = choices.find(item => item.id === value);
  if (!choice || !choosing) return '请先选择 TextEdit 文稿。';
  try {
    const destination = await external.bind(choice.id);
    const choiceIsCurrent = !quitting && choosing && choices.includes(choice);
    if (!choiceIsCurrent || writing) {
      await destination.release();
      return choiceIsCurrent ? '有一条写入正在处理，请稍后重试。' : '目标列表已刷新，请重新选择。';
    }
    return selectTarget(destination);
  } catch (error) {
    return resultMessage({actionState: 'not_started', code: error?.code}).replace('自测失败 · ', '');
  }
});
click('run-test', async () => {
  if (!target || targetIssue || writing || selfTesting) return '请在目标可用时运行自测。';
  const destination = target;
  selfTesting = true;
  try {
    if (destination !== draftTarget) {
      testStatus = '请在 5 秒内切回已绑定的 TextEdit 文稿，并放置单个光标。';
      await render();
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (quitting || destination !== target) return '目标已改变，请重新发起自测。';
    testStatus = '正在验证写入…';
    render().catch(() => {});
    testStatus = resultMessage(await writeToTarget(sample));
  } catch (_) {
    testStatus = '自测结果待核对 · 请检查原文稿后再操作。';
  } finally {
    selfTesting = false;
  }
  return '';
});

click('enable', openConnection);
click('config', () => {
  if (!hook) return '请先开启本机连接。';
  clipboard.copy(JSON.stringify({transport: 'loopback-webhook', url: hook.url, headers: hook.requestHeaders(), ...receiver.configuration()}));
  return '已复制临时连接配置。';
});
click('pause', () => receiver.togglePause());
click('buffer', () => buffer.copy(value => clipboard.copy(value)) ? '已复制缓存。' : '缓存为空。');
click('clear', clearBuffer);
click('revoke', () => {
  revoke();
  return '已撤销连接并清空缓存。旧配置已失效。';
});
click('quit', quit);
app.onAction(async event => {
  if (event.id === 'app.quit-requested') await quit();
  else if (event.id === 'voice-buffer.clear' && !quitting) {
    const notice = clearBuffer();
    await panel.control('notice').update({text: notice});
    await render();
  } else if (event.id === 'opendesk.open' && !quitting) {
    await render();
    await pairingPanel.resetDisclosures();
    await pairingPanel.refresh();
    await panel.show();
  }
}, {guardQuit: true});

const startupNotice = openConnection();
if (startupNotice) await panel.control('notice').update({text: startupNotice});
await render();
await pairingPanel.refresh();
await panel.show();
console.log('VOICE_RECEIVER_DIRECT_APP_LOADED');
