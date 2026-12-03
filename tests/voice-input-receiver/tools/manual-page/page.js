'use strict';

const byId = id => document.getElementById(id);
const payload = byId('payload');
const accessCode = byId('access-code');
const pendingKey = 'voice-manual-pending';
let waiting = false;
let ready = null;
let bindingId = null;
let delivery = null;
let latestId = null;
let blocked = false;
let pendingId = sessionStorage.getItem(pendingKey);

const messages = {
  pending: ['正在投递', '正在等待接收器回执。'],
  applied: ['已插入', '接收器已确认插入。请到当时聚焦的编辑区核对插入文字和前后文。'],
  cached: ['只缓存', '请核对目标全文。可以从接收器手动复制缓存。'],
  rejected: ['已拒绝', '请按下方状态处理接收器，再决定是否发送新的投递。'],
  unknown: ['结果未知', '先查询回执，并核对目标实际内容。手测页会暂停新投递。'],
};
const checks = {
  found: '已查到同一投递的回执。',
  duplicate: '接收器返回原回执（HTTP 200）。请核对目标中这段文字只出现一次。',
  missing: '接收器暂未找到此投递的回执。',
  unavailable: '本次查询或重试未得到可核对的回执。',
};
const errors = {
  CHANGED: '最新投递已更新。请核对状态后再决定是否发送。',
  BUSY: '有投递或查询正在处理。请稍后刷新连接状态或查询回执。',
  UNRESOLVED: '请先查回执并核对目标内容。',
  NO_DELIVERY: '手测服务未找到对应投递。请核对目标内容，再检查原会话。',
  ID_CONFLICT: '此投递 ID 已使用，请查询原回执。',
  INVALID_TEXT: '请输入有效的 UTF-8 测试文字，每次最多 64 KiB。',
};

function remember(id) {
  pendingId = id;
  if (id) sessionStorage.setItem(pendingKey, id);
  else sessionStorage.removeItem(pendingKey);
}

function render() {
  byId('connection').textContent = ready === true ? '连接正常 · 接收中' : ready === false
    ? '连接正常 · 接收已暂停'
    : '连接不可用 · 检查接收器与临时配置';
  const unresolved = pendingId && (delivery?.id !== pendingId || delivery?.state === 'pending');
  const state = unresolved ? (waiting ? 'pending' : 'unknown') : delivery?.state;
  const [title, hint] = delivery?.state === 'cached' && delivery.code === 'TARGET_BINDING_CHANGED' && !unresolved
    ? ['只缓存', '目标已变更。请在 Mac 核对目标，刷新后再发起新的投递。']
    : messages[state] ?? ['尚未发送', '在 Mac 的目标编辑区点出插入光标，再从发送端点击发送。'];
  byId('result').dataset.state = state || '';
  byId('result-title').textContent = title;
  byId('result-hint').textContent = hint;
  let details = [];
  if (unresolved) details = ['投递 ' + pendingId];
  else if (delivery) {
    details = ['序号 ' + delivery.sequence, '投递 ' + delivery.id];
    if (delivery.http) details.push('HTTP ' + delivery.http);
    if (delivery.receiptId) details.push('回执 ' + delivery.receiptId);
    if (delivery.code) details.push(delivery.code);
  }
  byId('result-meta').textContent = details.join(' · ');
  byId('result-meta').hidden = !details.length;
  payload.disabled = waiting || !!pendingId || state === 'unknown';
  byId('send').disabled = payload.disabled || blocked || state === 'pending' || ready === null || !payload.value;
  byId('refresh').disabled = waiting;
  byId('receipt-actions').hidden = !pendingId && !delivery;
  byId('lookup').disabled = waiting;
  byId('retry').hidden = !!pendingId || delivery?.id !== latestId || !['applied', 'cached'].includes(state);
  byId('retry').disabled = waiting;
}

async function post(path, body = {}) {
  const response = await fetch('/api/' + path, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
    signal: AbortSignal.timeout(27000),
  });
  return {status: response.status, data: await response.json()};
}

function showUnlocked(unlocked) {
  byId('test-panel').hidden = !unlocked;
  byId('unlock-panel').hidden = unlocked;
}

async function run(path, body) {
  waiting = true;
  byId('notice').textContent = '';
  render();
  try {
    const {status, data} = await post(path, body);
    if (status === 401 && data.error === 'LOCKED') {
      showUnlocked(false);
      if (path === 'send') remember(null);
      return;
    }
    if ('ready' in data) ready = data.ready;
    if ('bindingId' in data) bindingId = data.bindingId;
    if ('delivery' in data) delivery = data.delivery;
    if ('latestId' in data) latestId = data.latestId;
    if ('blocked' in data) blocked = data.blocked;
    if (delivery && delivery.id === pendingId && delivery.state !== 'pending') {
      if (['applied', 'cached'].includes(delivery.state)) payload.value = '';
      remember(null);
    } else if (path === 'send' && status < 500 && errors[data.error]) {
      remember(null);
    }
    showUnlocked(true);
    byId('notice').textContent = errors[data.error] || checks[data.check] ||
      (data.error ? '手测页暂时无法确认操作结果，请查询回执。' : '');
  } catch {
    if (path === 'status') ready = null;
    showUnlocked(true);
    byId('notice').textContent = '手测服务暂时无响应。请恢复连接后查询回执。';
  } finally {
    waiting = false;
    render();
  }
}

function newId() {
  // HTTP on a LAN IP still provides getRandomValues, even without randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

byId('unlock-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('unlock-button');
  if (button.disabled) return;
  button.disabled = true;
  byId('unlock-error').textContent = '';
  const code = accessCode.value.trim();
  accessCode.value = '';
  try {
    const {status} = await post('unlock', {code});
    if (status === 200) await run('status');
    else byId('unlock-error').textContent = '访问码无效。请查看当前手测服务的终端。';
  } catch {
    byId('unlock-error').textContent = '手测服务暂时无响应。';
  } finally {
    button.disabled = false;
  }
});
byId('send-form').addEventListener('submit', event => {
  event.preventDefault();
  if (byId('send').disabled) return;
  const id = newId();
  remember(id);
  run('send', {id, previousId: latestId, text: payload.value, bindingId});
});
payload.addEventListener('input', render);
byId('refresh').addEventListener('click', () => run('status'));
byId('lookup').addEventListener('click', () => run('lookup', {id: pendingId || delivery.id}));
byId('retry').addEventListener('click', () => run('retry', {id: delivery.id}));
run('status');
