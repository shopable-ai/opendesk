'use strict';

const app = automation.app;
const caps = app.getCapabilities();
if (!caps.available || caps.packageId !== 'com.opendesk.voice-input-receiver') {
  throw Error('Use OpenDesk -app with this package');
}
for (const name of ['core.js', 'voice-buffer.js', 'service.js', 'external-target.js', 'buffer-automation.js']) {
  (0, eval)(File.read(File.join(Execution.scriptDir, name)) + '\n//# sourceURL=' + name);
}
const buffer = VoiceReceiverBuffer();
const receiver = VoiceReceiverService(VoiceReceiverCore, () => crypto.randomUUID(), buffer);
let hook = null;
let bound = null;
let quitting = false;
let binding = false;
let bindingGeneration = 0;

// Stable authorization identity only; no body, receipt or buffer is saved.
// Registration failure must not disable the independent receiver.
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

const html = '<main><p class="title" role="heading" aria-level="2">语音输入接收器</p><p id="status">初始化</p>' +
  '<label for="target">TextEdit 窗口标题</label><input id="target" type="text" placeholder="例如 草稿.txt">' +
  '<div><button id="bind">绑定窗口</button><button id="enable">启用本机连接</button><button id="config">复制连接配置</button></div>' +
  '<div><button id="pause">暂停或继续</button><button id="revoke">撤销连接</button><button id="buffer">复制语音缓存</button><button id="quit">退出</button></div>' +
  '<p class="hint">在 TextEdit 中保留插入光标。接收器关闭窗口后仍可接收。连接配置仅提供给同机可信客户端。</p>' +
  '<p id="notice"></p></main>';
const css = 'body{font:14px system-ui;margin:0;background:#f7f8fa;color:#20252e}' +
  'main{padding:18px;display:grid;gap:10px}p{margin:0;overflow-wrap:anywhere}.title{font-size:19px;font-weight:700}' +
  'label{font-weight:600}input,button{box-sizing:border-box;border:1px solid #c9ced7;border-radius:7px;padding:7px 10px;background:white;color:#20252e}' +
  'button{margin:0 5px 3px 0}.hint{font-size:12px;color:#596272}';
const panel = await ui.createWindow({id: caps.mainWindowId, title: 'Voice Input Receiver',
  position: {mode: 'anchor', size: {width: 495, height: 300}, horizontal: 'center', vertical: 'center', display: 'primary'},
  content: {html, css}});

async function render() {
  if (quitting) return;
  const s = receiver.state();
  const status = s.target ? (s.applyReady ? '正在接收 · ' : '已绑定 · ') + s.target : '尚未绑定窗口';
  await panel.control('status').update({text: status + (s.enabled ? (s.paused && s.target ? ' · 已暂停' : '') : ' · 本机连接未启用')});
  await panel.control('buffer').update({text: '复制语音缓存 (' + s.buffer.count + ')', disabled: !s.buffer.count});
}

async function releaseBound() {
  const prior = bound;
  bound = null;
  if (prior) await prior.release().catch(() => {});
}

function revoke() {
  bindingGeneration++;
  receiver.revoke();
  if (hook) hook.close();
  hook = null;
}

async function quit() {
  if (quitting) return;
  quitting = true;
  revoke();
  await app.quit();
}

function click(id, action) {
  panel.control(id).on('click', async () => {
    if (quitting) return;
    try {
      const notice = await action();
      if (!quitting) await panel.control('notice').update({text: notice || ''});
      await render();
    } catch (error) {
      if (!quitting) await panel.control('notice').update({text: error.message || '本地操作失败'});
    }
  });
}

click('bind', async () => {
  if (binding) return;
  binding = true;
  const generation = ++bindingGeneration;
  receiver.bind(null);
  try {
    await releaseBound();
    const {value} = await panel.control('target').getState();
    if (!value.trim()) return '请输入完整的 TextEdit 窗口标题。';
    const next = await VoiceReceiverBindTextEditWindow(value);
    if (generation !== bindingGeneration) {
      await next.release();
      return;
    }
    bound = next;
    receiver.bind(next);
    return '已绑定此窗口的编辑区。';
  } finally {
    binding = false;
    await render();
  }
});
click('enable', () => {
  if (hook) return '本机连接已启用。';
  hook = Webhook.listen('voice-input-receiver', async request => {
    const result = await receiver.route(request);
    if (bound && !receiver.state().target && !binding) {
      releaseBound().catch(() => {});
      render().catch(() => {});
    }
    // Also project capacity/scope rejection warnings and not-started holds.
    render().catch(() => {});
    return result;
  }, {maxRequestBytes: 262144, maxResponseBytes: 4096, maxQueuedRequests: 32, maxQueuedBytes: 2097152, handlerTimeoutMs: 10000});
  receiver.enable();
  return '已启用本机 HTTP 连接。';
});
click('config', () => {
  if (!hook) return '请先启用本机连接。';
  clipboard.copy(JSON.stringify({transport: 'loopback-webhook', url: hook.url, headers: hook.requestHeaders(), ...receiver.configuration()}));
  return '已复制临时连接配置。';
});
click('pause', () => receiver.togglePause());
click('buffer', () => buffer.copy(text => clipboard.copy(text)) ? '已复制缓存。' : '缓存为空。');
click('revoke', async () => {
  revoke();
  await releaseBound();
  return '连接和窗口绑定已解除。';
});
click('quit', quit);
app.onAction(async event => {
  if (event.id === 'app.quit-requested') await quit();
  else if (event.id === 'voice-buffer.clear' && !quitting) {
    buffer.clear();
    await render();
  }
  else if (event.id === 'opendesk.open' && !quitting) {
    await render();
    await panel.show();
  }
}, {guardQuit: true});
await render();
await panel.show();
console.log('VOICE_RECEIVER_DIRECT_APP_LOADED');
