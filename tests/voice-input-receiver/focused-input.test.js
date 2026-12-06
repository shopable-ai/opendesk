'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {setImmediate: flush} = require('node:timers/promises');

const root = process.env.VOICE_RECEIVER_TEST_PACKAGE || path.resolve(__dirname, '../../apps/voice-input-receiver');
const stateDir = '/private/Example App Data/voice-input-receiver';
const helper = stateDir + '/bin/desktop-receiver';
const owner = '/Applications/OpenDesk.app/Contents/MacOS/opendesk';
const linked = '/Applications/OpenDesk.app/Contents/Helpers/opendesk-linked-app';

function runtime({binary = true, packaged = fs.existsSync(path.join(root, 'assets/direct-input')), adapter, executable = owner, address = '192.168.1.20', voiceBuffer = false, management = 'ready'} = {}) {
  const calls = [], controls = new Map(), handlers = new Map();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'opendesk.app.json'), 'utf8'));
  const legacy = Error('legacy mode selected');
  const timers = new Map();
  let parent = '42', nextTimer = 0, action, quitCount = 0, showCount = 0, exitHelper;
  const descriptorFile = stateDir + '/.focused-voice-buffer.json';
  const descriptor = {baseURL: 'http://127.0.0.1:60001', token: 'X'.repeat(43),
    sessionId: '5ae60d62-57ea-4f1d-8be6-1c052d38286d', revision: 0};
  let operations, permission = true, inFence = false, held = false, clip = '', text = '', count = 0;
  let onCopyRead;
  function setBuffer(newText, newCount) {
    text = newText;
    count = newCount;
    descriptor.revision++;
  }
  const app = {
    getCapabilities: () => ({available: true, packageId: manifest.id, mainWindowId: manifest.window.mainId}),
    onAction(handler, options) { assert.equal(options.guardQuit, true); action = handler; },
    async updateMenuItem(id, patch) {
      assert.ok(manifest.tray.menu.some(item => item.id === id));
      assert.equal(patch.visible, id === 'voice-buffer.clear.menu' && voiceBuffer && binary);
    },
    async quit() { quitCount++; },
  };
  if (voiceBuffer) app.automation = {
    available: true,
    register(options) {
      assert.equal(options.libraryPath, '/Users/test/Library/Application Support/' + manifest.id);
      operations = options.operations;
    },
  };
  const globals = {
    AbortController, path, crypto: {randomUUID: () => descriptor.sessionId},
    Execution: {scriptDir: root},
    automation: {app},
    System: {
      getPlatformInfo: () => ({os: 'darwin', arch: 'arm64', processId: 100}),
      getExecutablePath: () => executable,
      getEnv: key => ({HOME: '/Users/test', OPENDESK_APP_DATA_DIR: path.dirname(stateDir), OPENDESK_VOICE_RECEIVER_LAN_DIR: adapter})[key],
    },
    File: {
      join: path.join,
      exists(file) {
        if (file === path.join(root, 'assets/direct-input')) return packaged;
        assert.equal(file, path.join(root, 'assets/desktop-receiver-darwin-arm64'));
        return binary;
      },
      read(file) {
        if (file === descriptorFile) return JSON.stringify(descriptor);
        if (path.basename(file) === 'core.js') throw legacy;
        return fs.readFileSync(file, 'utf8');
      },
      ensureDir() {},
      open(file, mode) {
        assert.equal(file, descriptorFile);
        assert.equal(mode, 'r');
        return {
          tryLock() { assert.equal(held, false); held = true; return true; },
          read(limit) { assert.ok(held && limit === 512); return JSON.stringify(descriptor); },
          close() { held = false; },
        };
      },
    },
    http: {async request(options) {
      assert.equal(inFence, false);
      assert.equal(held, false);
      assert.equal(options.headers.Authorization, 'Bearer ' + descriptor.token);
      assert.ok(options.url.startsWith(descriptor.baseURL + '/focused-voice-buffer/'));
      const operation = options.url.split('/').at(-1);
      const {sessionId, revision} = descriptor;
      const snapshot = {sessionId, revision, count, enabled: true, warning: null};
      if (operation === 'status') return {status: 200, data: snapshot};
      if (operation === 'clear') {
        setBuffer('', 0);
        return {status: 200, data: {}};
      }
      assert.equal(operation, 'copy');
      assert.equal(options.data.sessionId, sessionId);
      assert.equal(options.data.revision, revision);
      const response = {status: 200, data: {...snapshot, text}};
      onCopyRead?.();
      return response;
    }},
    clipboard: {copy(text) {
      assert.equal(inFence, true);
      assert.equal(held, true);
      clip = text;
    }},
    ui: {async createWindow({id, content}) {
      assert.equal(id, manifest.window.mainId);
      const html = fs.readFileSync(path.join(root, content.file), 'utf8');
      assert.match(html, /<p class="title" role="heading" aria-level="1">/);
      assert.match(html, /六位配对码.*松手或点「停止」后，终稿自动写入/);
      assert.match(html, /id="focused-manage"[^>]+ disabled>/);
      assert.equal(manifest.window.closeBehavior, 'hide');
      fs.accessSync(path.join(root, content.cssFile));
      return {
        control(controlID) {
          assert.ok(html.includes('id="' + controlID + '"'));
          return {
            async update(patch) { controls.set(controlID, {...controls.get(controlID), ...patch}); },
            on(event, handler) { assert.equal(event, 'click'); handlers.set(controlID, handler); },
          };
        },
        async show() { showCount++; },
      };
    }},
    Command: {
      getCapabilities: () => ({enabled: true, supported: true}),
      async run(file, args, options) {
        assert.equal(options.emitOutput, false);
        calls.push({file, args: Array.from(args), options});
        if (file === '/bin/ps') return {stdout: args[3] === 'ppid=' ? parent : owner};
        if (file === '/sbin/route') return {stdout: '  interface: en0\n       flags: <UP,GATEWAY>'};
        if (file === '/usr/sbin/ipconfig') return {stdout: address};
        if (file === '/usr/sbin/scutil') return {stdout: 'Test Mac'};
        if (file === helper && args[0] === '-state-dir') {
          return new Promise((resolve, reject) => {
            exitHelper = reject;
            options.signal.addEventListener('abort', () => reject(Object.assign(Error('CANCELED'), {code: 'CANCELED'})), {once: true});
          });
        }
        if (file === helper && args[0] === '-management-status') {
          assert.deepEqual(Array.from(args), ['-management-status', '-state-dir', stateDir]);
          if (typeof management === 'function') return management();
          if (management === null) throw Object.assign(Error('EXIT_NONZERO'), {stdout: 'ready\n'});
          return {stdout: management + '\n'};
        }
        assert.ok(file === '/usr/bin/install' || file === helper);
        return {};
      },
    },
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  async function tick() {
    const [[id, timer]] = timers;
    timers.delete(id);
    await timer();
    await flush();
  }
  const source = fs.readFileSync(path.join(root, manifest.entry), 'utf8');
  return {
    calls, controls, legacy,
    run: async () => { await vm.runInNewContext('(async function () {\n' + source + '\n})()', globals); await flush(); },
    click: async id => { await handlers.get('focused-' + id)(); await flush(); },
    quitCount: () => quitCount,
    showCount: () => showCount,
    hostAction: id => action({id}),
    loseOwner: async () => { parent = '1'; await tick(); },
    tick,
    setManagement(value) { management = value; },
    launches: () => calls.filter(call => call.file === helper && call.args[0] === '-state-dir'),
    pendingChecks: () => timers.size,
    exitHelper: async (stderr = '') => { exitHelper(Object.assign(Error('EXIT_NONZERO'), {stderr})); await flush(); },
    invoke(operation, input = {}, host = {}) {
      return operations.find(op => op.name === 'voiceBuffer.' + operation).handler(input, {
        clientId: 'prompt-shortcuts-voice-buffer', scopes: ['metadata.read', 'content.read'],
        fence(fn) {
          if (!permission) throw Error('PERMISSION_DENIED');
          inFence = true;
          try {
            const value = fn();
            assert.equal(typeof value?.then, 'undefined');
            return value;
          } finally { inFence = false; }
        }, ...host,
      });
    },
    copyRead(fn) { onCopyRead = fn; },
    clipboard: () => clip,
    setBuffer,
    permit(value) { permission = value; },
  };
}

test('candidate stages the helper and gates management on a successful live probe', async () => {
  const r = runtime({management: null});
  await r.run();
  assert.deepEqual(r.calls.filter(call => call.file === '/usr/bin/install').map(call => call.args), [
    ['-d', '-m', '0700', stateDir, path.dirname(helper)],
    ['-C', '-m', '0700', path.join(root, 'assets/desktop-receiver-darwin-arm64'), helper],
  ]);
  const launched = r.launches();
  assert.deepEqual(launched.map(call => call.args), [['-state-dir', stateDir, '-listen', '192.168.1.20:0', '-remember-lan-port', '-name', 'Test Mac']]);
  assert.equal(launched[0].options.timeout, 0);
  assert.match(r.controls.get('focused-status').text, /正在启动并检查/);
  assert.equal(r.controls.get('focused-manage').disabled, true);
  await r.click('manage');
  assert.equal(r.calls.some(call => call.args[0] === '-open-management'), false);
  r.setManagement('ready');
  await r.tick();
  assert.equal(r.controls.get('focused-manage').disabled, false);
  assert.match(r.controls.get('focused-status').text, /接收服务已就绪/);
  await r.click('manage');
  assert.deepEqual(r.calls.at(-1).args, ['-open-management', '-state-dir', stateDir]);
  await r.hostAction('opendesk.open');
  assert.equal(r.showCount(), 2);
  assert.equal(r.launches().length, 1);
  assert.equal(launched[0].options.signal.aborted, false);
  await r.hostAction('app.quit-requested');
  assert.equal(r.quitCount(), 1);
  assert.equal(launched[0].options.signal.aborted, true);
});

test('catalog-owner exit stops the managed helper', async () => {
  const r = runtime({executable: linked});
  await r.run();
  const launch = r.calls.find(call => call.file === helper);
  await r.loseOwner();
  assert.equal(r.quitCount(), 1);
  assert.equal(launch.options.signal.aborted, true);
});

test('helper exit exposes retry and a non-private address prevents launch', async () => {
  const r = runtime();
  await r.run();
  await r.exitHelper();
  assert.equal(r.controls.get('focused-manage').disabled, true);
  assert.equal(r.controls.get('focused-retry').visible, true);
  await r.click('retry');
  assert.equal(r.launches().length, 2);
  assert.equal(r.launches()[1].args.includes('-keychain-user-interaction'), false);
  await r.click('quit');
  assert.equal(r.launches()[1].options.signal.aborted, true);

  const blocked = runtime({address: '8.8.8.8'});
  await blocked.run();
  assert.equal(blocked.calls.some(call => call.file === helper || call.file === '/usr/bin/install'), false);
  assert.equal(blocked.controls.get('focused-retry').visible, true);
});

test('a different discoverable receiver allows this app to offer manual pairing', async () => {
  const r = runtime({management: null});
  await r.run();
  await r.exitHelper('cannot reserve LAN discovery (use -no-bonjour for a manual-only instance): receiver state directory already in use');
  const launches = r.launches();
  assert.equal(launches.length, 2);
  assert.deepEqual(launches[1].args, [...launches[0].args, '-no-bonjour']);
  assert.match(r.controls.get('focused-status').text, /正在检查接收服务/);
  assert.equal(r.controls.get('focused-manage').disabled, true);
  r.setManagement('ready');
  await r.tick();
  assert.match(r.controls.get('focused-status').text, /手动配对/);
  assert.equal(r.controls.get('focused-manage').disabled, false);
  await r.click('quit');
  assert.equal(launches[1].options.signal.aborted, true);
});

test('accessibility and paused states keep management available and refresh without relaunch', async () => {
  const r = runtime({management: 'accessibility_required'});
  await r.run();
  assert.match(r.controls.get('focused-status').text, /需要辅助功能权限.*打开辅助功能设置/);
  assert.equal(r.controls.get('focused-manage').disabled, false);
  await r.click('manage');
  assert.match(r.controls.get('focused-status').text, /需要辅助功能权限/);
  r.setManagement('paused');
  await r.click('retry');
  assert.match(r.controls.get('focused-status').text, /接收已暂停.*在管理页恢复/);
  assert.equal(r.controls.get('focused-manage').disabled, false);
  r.setManagement('ready');
  await r.hostAction('opendesk.open');
  assert.match(r.controls.get('focused-status').text, /接收服务已就绪/);
  assert.equal(r.controls.get('focused-retry').visible, false);
  assert.equal(r.launches().length, 1);
});

test('unsupported or malformed probe results stay unconfirmed and can be checked again', async () => {
  for (const management of [null, 'ready and listening', 'constructor']) {
    const r = runtime({management});
    await r.run();
    while (r.pendingChecks()) await r.tick();
    assert.equal(r.controls.get('focused-manage').disabled, true);
    assert.match(r.controls.get('focused-status').text, /尚未通过就绪检查/);
    assert.equal(r.controls.get('focused-retry').text, '重新检查');
    r.setManagement('ready');
    await r.click('retry');
    assert.equal(r.controls.get('focused-manage').disabled, false);
    assert.equal(r.launches().length, 1);
  }
});

test('a remembered LAN port conflict is actionable and retry keeps the same settings', async () => {
  const r = runtime({management: null});
  await r.run();
  await r.exitHelper('desktop-receiver: RECEIVER_LAN_PORT_IN_USE');
  assert.match(r.controls.get('focused-status').text, /局域网端口已被占用.*释放该端口后重试/);
  assert.equal(r.controls.get('focused-manage').disabled, true);
  assert.equal(r.controls.get('focused-recover').visible, false);
  r.setManagement('ready');
  await r.click('retry');
  assert.deepEqual(r.launches()[1].args, r.launches()[0].args);
  assert.equal(r.controls.get('focused-manage').disabled, false);
});

test('an in-flight probe from an exited helper cannot mark a replacement ready', async () => {
  let finishProbe;
  const r = runtime({management: () => new Promise(resolve => { finishProbe = resolve; })});
  await r.run();
  await r.exitHelper();
  r.setManagement(null);
  await r.click('retry');
  finishProbe({stdout: 'ready'});
  await flush();
  assert.equal(r.controls.get('focused-manage').disabled, true);
  assert.match(r.controls.get('focused-status').text, /正在启动并检查/);
});

for (const [code, label, recovery] of [
  ['KEYCHAIN_AUTHORIZATION_REQUIRED', /可能要求授权或解锁/, true],
  ['KEYCHAIN_LOCKED', /钥匙串已锁定/, true],
  ['KEYCHAIN_CANCELLED', /未完成钥匙串授权/, true],
  ['KEYCHAIN_DENIED', /钥匙串拒绝/, true],
  ['KEYCHAIN_UNAVAILABLE', /无法访问钥匙串/, false],
  ['IDENTITY_MISSING', /未找到接收器身份/, false],
  ['IDENTITY_INVALID', /接收器身份无效/, false],
]) {
  test('reports RECEIVER_' + code + ' with the applicable recovery action', async () => {
    const r = runtime({management: null});
    await r.run();
    await r.exitHelper('desktop-receiver: RECEIVER_' + code + ': private diagnostic');
    assert.match(r.controls.get('focused-status').text, label);
    assert.doesNotMatch(r.controls.get('focused-status').text, /private diagnostic/);
    assert.equal(r.controls.get('focused-recover').visible, recovery);
    assert.equal(r.controls.get('focused-retry').text, '重试启动');
    assert.equal(r.controls.get('focused-manage').disabled, true);
    if (!recovery) await r.click('recover');
    assert.equal(r.launches().length, 1);
  });
}

test('explicit recovery waits for authorization and cancellation stops only that launch', async () => {
  const r = runtime({management: null});
  await r.run();
  await r.exitHelper('RECEIVER_KEYCHAIN_AUTHORIZATION_REQUIRED');
  await r.click('retry');
  assert.equal(r.launches()[1].args.includes('-keychain-user-interaction'), false);
  await r.exitHelper('RECEIVER_KEYCHAIN_LOCKED');
  await r.click('recover');
  const authorizing = r.launches().at(-1);
  assert.equal(authorizing.args.includes('-keychain-user-interaction'), true);
  for (let i = 0; i < 12; i++) await r.tick();
  assert.match(r.controls.get('focused-status').text, /等待 macOS 钥匙串授权/);
  assert.equal(r.controls.get('focused-cancel').visible, true);
  assert.equal(r.controls.get('focused-manage').disabled, true);
  await r.click('cancel');
  assert.equal(authorizing.options.signal.aborted, true);
  assert.equal(r.pendingChecks(), 0);
  assert.equal(r.quitCount(), 0);
  assert.match(r.controls.get('focused-status').text, /已停止等待钥匙串授权.*接收服务未就绪/);
  assert.equal(r.controls.get('focused-cancel').visible, false);

  await r.click('recover');
  await r.exitHelper('RECEIVER_KEYCHAIN_CANCELLED');
  assert.match(r.controls.get('focused-status').text, /未完成钥匙串授权/);
  await r.click('recover');
  r.setManagement('ready');
  await r.tick();
  assert.match(r.controls.get('focused-status').text, /接收服务已就绪/);
  assert.equal(r.controls.get('focused-cancel').visible, false);
  assert.equal(r.controls.get('focused-manage').disabled, false);
  await r.click('cancel');
  assert.equal(r.launches().at(-1).options.signal.aborted, false);
  assert.equal(r.calls.filter(call => call.args[0] === '-management-status').some(call =>
    call.args.includes('-keychain-user-interaction')), false);
});

test('source-only and explicitly configured adapter launches retain the existing entry path', async () => {
  for (const options of [{binary: false}, {adapter: '/private/adapter'}]) {
    const r = runtime({...options, packaged: false});
    await assert.rejects(r.run(), error => error === r.legacy);
    assert.equal(r.calls.length, 0);
  }
});

test('an installation without a matching helper reports an error instead of loading the legacy workflow', async () => {
  const r = runtime({binary: false, packaged: true, adapter: '/private/adapter'});
  await r.run();
  assert.match(r.controls.get('focused-status').text, /请安装适用于这台 Mac/);
  assert.equal(r.calls.length, 0);
});

test('the focused entry exposes the existing shortcut operations with a fenced explicit copy', async () => {
  const r = runtime({voiceBuffer: true});
  await r.run();
  const launch = r.calls.find(call => call.file === helper);
  const flag = launch.args.indexOf('-opendesk-voice-buffer');
  assert.ok(flag >= 0);
  const status = () => r.invoke('status');
  const copy = ({sessionId, revision}) => r.invoke('copy', {sessionId, revision});
  const empty = await status();
  assert.equal(empty.count, 0);
  assert.equal(empty.sessionId, launch.args[flag + 1]);
  await assert.rejects(r.invoke('status', {}, {clientId: 'other'}), {code: 'PERMISSION_DENIED'});
  await assert.rejects(r.invoke('status', {}, {scopes: ['metadata.read']}), {code: 'PERMISSION_DENIED'});
  const text = '# 快捷栏 🕊\r\n- Markdown ✅\n\n';
  r.setBuffer(text, 2);
  const available = await status();
  assert.equal(available.count, 2);
  assert.equal(available.text, undefined);
  assert.equal(r.clipboard(), '');

  r.copyRead(() => r.permit(false));
  await assert.rejects(copy(available), /PERMISSION_DENIED/);
  assert.equal(r.clipboard(), '');
  r.permit(true);
  r.copyRead(() => r.setBuffer('', 0));
  await assert.rejects(copy(available), {code: 'STALE_BUFFER'});
  assert.equal(r.clipboard(), '');
  r.copyRead(undefined);
  r.setBuffer(text, 2);
  const updated = await status();
  assert.equal((await copy(updated)).count, 2);
  assert.deepEqual(Buffer.from(r.clipboard()), Buffer.from(text));
  assert.equal((await copy(updated)).count, 2);
  assert.equal((await status()).count, 2);
  await r.hostAction('voice-buffer.clear');
  assert.equal((await status()).count, 0);
  await assert.rejects(copy(updated), {code: 'STALE_BUFFER'});
  await r.hostAction('app.quit-requested');
  await assert.rejects(status(), {code: 'BUFFER_UNAVAILABLE'});
});
