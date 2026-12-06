'use strict';

const app = automation.app;
const caps = app.getCapabilities();
if (!caps.available || caps.packageId !== 'com.opendesk.timereview.storage-demo') {
  throw new Error('请使用 TimeReview 的 OpenDesk 小应用入口。');
}

const panel = await ui.createWindow({
  id: caps.mainWindowId,
  title: 'TimeReview',
  position: {mode: 'anchor', size: {width: 440, height: 340}, horizontal: 'center', vertical: 'center'},
  theme: 'system',
  content: {file: 'panel.html'},
});

let db;
let sample;
let quitting = false;
let writable = false;
let operation;
let fixtureController;

function developmentRoot() {
  const root = System.getEnv('OPENDESK_APP_DATA_DIR');
  return root && path.isAbsolute(root) && File.exists(root) && File.realPath(root) === File.join(root, '.') ? root : null;
}

async function render(status) {
  if (quitting) return;
  let detail = '';
  if (sample) detail = sample.record_id + '\n' + sample.created_at;
  else if (sample === null) detail = '尚无验证记录';
  await Promise.all([
    panel.control('store-status').update({text: status}),
    panel.control('sample-detail').update({text: detail}),
    panel.control('save-sample').update({disabled: !writable || Boolean(sample)}),
  ]);
}

async function readSample() {
  const rows = await db.query('SELECT record_id, created_at FROM storage_sample WHERE slot = 1');
  sample = rows[0] || null;
}

async function initialize() {
  const root = developmentRoot();
  if (!root) {
    await render('请从隔离开发入口打开应用');
    return;
  }
  db = await SQLite.open({path: File.join(root, 'timereview-development.sqlite'), mode: 'rwc'});
  await db.exec('CREATE TABLE IF NOT EXISTS storage_sample (' +
    'slot INTEGER PRIMARY KEY CHECK(slot = 1), record_id TEXT NOT NULL, created_at TEXT NOT NULL)');
  await readSample();
  writable = true;
  await render(sample ? '已从本机读回' : '本机存储就绪');
}

async function saveSample() {
  writable = false;
  await render('正在保存');
  // A repeated click or restart must retain the first committed record.
  try {
    await db.exec('INSERT INTO storage_sample(slot, record_id, created_at) VALUES (1, ?, ?) ' +
      'ON CONFLICT(slot) DO NOTHING', [crypto.randomUUID(), new Date().toISOString()]);
  } catch (_) {
    // A write with an unknown outcome is resolved by reading the same slot.
    await readSample();
    if (!sample) throw new Error('SAMPLE_WRITE_FAILED');
    await render('已从本机读回');
    return;
  }
  await readSample();
  if (!sample) throw new Error('SAMPLE_READ_FAILED');
  await render('已保存到本机');
}

function run(work) {
  operation = work().catch(async () => {
    writable = false;
    await render('本机存储不可用，请退出后重新打开');
  });
  return operation;
}

async function showFixtureStatus(label, detail) {
  if (quitting) return;
  await Promise.all([
    panel.control('store-status').update({text: label}),
    panel.control('sample-detail').update({text: detail}),
    app.updateMenuItem('timereview.status', {label}),
  ]);
}

async function runFixture(root) {
  fixtureController = new AbortController();
  try {
    await Promise.all([
      panel.control('account-status').update({text: '合成账户验证'}),
      panel.control('capture-status').update({text: '应用级合成观测'}),
      panel.control('record-title').update({text: '合成活动同步'}),
      panel.control('record-instruction').update({text: '本次验证将活动提交到隔离队列，并尝试同步至本机接收端。'}),
      panel.control('save-sample').update({visible: false}),
      showFixtureStatus('正在验证', ''),
    ]);
    const helper = System.getEnv('TIMEREVIEW_DEV_CORE');
    if (helper !== File.join(root, 'timereview-core') || File.realPath(helper) !== helper ||
        File.stat(helper)?.type !== 'file') throw new Error('FIXTURE_HELPER_PATH');
    const result = await Command.run(helper, ['fixture'], {
      cwd: root, envMode: 'replace', emitOutput: false, timeout: 35000,
      maxOutputBytes: 4096, signal: fixtureController.signal,
    });
    const status = JSON.parse(result.stdout);
    const pending = status.pending;
    const label = status.fault ? '耐久队列故障' : status.delivery === 'retry' ? '等待补传' : '同步已确认';
    if (!status.connected || !Number.isSafeInteger(pending) || pending < 0) throw new Error('FIXTURE_STATUS');
    await showFixtureStatus(label, '待同步 ' + pending + ' 条');
    console.log('TimeReview fixture: ' + JSON.stringify(status));
  } catch (_) {
    await showFixtureStatus('合成验证失败', '请检查隔离开发入口。');
  }
}

async function quit() {
  if (quitting) return;
  quitting = true;
  if (fixtureController) fixtureController.abort();
  try {
    await operation;
  } finally {
    try {
      if (db) await db.close();
    } finally {
      await app.quit();
    }
  }
}

panel.control('save-sample').on('click', () => {
  if (quitting || !writable || sample) return;
  return run(saveSample);
});
panel.control('quit').on('click', quit);
app.onAction(async event => {
  if (event.id === 'app.quit-requested') await quit();
  if (event.id === 'opendesk.open' && !quitting) await panel.show();
}, {guardQuit: true});

const root = developmentRoot();
if (root && System.getEnv('TIMEREVIEW_DEV_CORE')) {
  operation = runFixture(root);
  if (!quitting) await panel.show();
  await operation;
} else {
  await run(initialize);
  if (!quitting) await panel.show();
}
