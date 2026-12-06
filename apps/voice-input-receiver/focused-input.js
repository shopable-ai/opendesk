'use strict';

const focusedManagementMessages = {
  ready: '接收服务已就绪。打开管理页可配对手机或管理已有配对。',
  accessibility_required: '接收服务已启动，需要辅助功能权限才能直写。请在管理页点「打开辅助功能设置」，授权后重新检查。',
  paused: '接收已暂停。可在管理页恢复接收，然后重新检查。',
};

const focusedIdentityErrors = {
  RECEIVER_KEYCHAIN_AUTHORIZATION_REQUIRED: ['接收器需要读取安全身份。macOS 可能要求授权或解锁钥匙串。请点「恢复钥匙串访问」。', true],
  RECEIVER_KEYCHAIN_LOCKED: ['接收器使用的钥匙串已锁定。请解锁后重试，或点「恢复钥匙串访问」。', true],
  RECEIVER_KEYCHAIN_CANCELLED: ['未完成钥匙串授权。可点「恢复钥匙串访问」再次操作。', true],
  RECEIVER_KEYCHAIN_DENIED: ['钥匙串拒绝了接收器的访问。可点「恢复钥匙串访问」重新授权。', true],
  RECEIVER_KEYCHAIN_UNAVAILABLE: ['接收器无法访问钥匙串。请检查当前 macOS 登录会话和钥匙串状态，然后重试。', false],
  RECEIVER_IDENTITY_MISSING: ['未找到接收器身份。已有配对时，请恢复原接收器身份后重试。', false],
  RECEIVER_IDENTITY_INVALID: ['接收器身份无效。请恢复与既有配对匹配的接收器身份后重试。', false],
};

async function VoiceReceiverFocusedInput({app, caps, binary, processId}) {
  const panel = await ui.createWindow({id: caps.mainWindowId, title: 'Voice Input Receiver',
    position: {mode: 'anchor', size: {width: 480, height: 300}, horizontal: 'center', vertical: 'center', display: 'primary'},
    content: {file: 'focused-input.html', cssFile: 'panel.css'}});
  const status = panel.control('focused-status');
  const manage = panel.control('focused-manage');
  const retry = panel.control('focused-retry');
  const recover = panel.control('focused-recover');
  const cancel = panel.control('focused-cancel');
  const dataRoot = System.getEnv('OPENDESK_APP_DATA_DIR');
  const home = System.getEnv('HOME');
  const directory = path.isAbsolute(dataRoot || home || '') ? File.join(
    dataRoot || File.join(home, 'Library', 'Application Support', 'OpenDesk'), 'voice-input-receiver') : '';
  const runtimeDir = directory && File.join(directory, 'bin');
  const helper = runtimeDir && File.join(runtimeDir, 'desktop-receiver');
  const command = (file, args, options) => Command.run(file, args, options);

  let launch;
  let stopCatalogWatch;
  let opening = false;
  let quitting = false;
  let canRecover = false;
  let voiceBuffer;
  let bufferSession;

  try {
    if (binary && directory && app.automation?.available && typeof File.open === 'function' && globalThis.http?.request) {
      if (!path.isAbsolute(home || '')) throw Error('HOME_UNAVAILABLE');
      const libraryPath = File.join(home, 'Library', 'Application Support', caps.packageId);
      File.ensureDir(libraryPath);
      const candidate = VoiceReceiverFocusedBuffer({
        descriptorPath: File.join(directory, '.focused-voice-buffer.json'),
        activeLaunch: () => !quitting && launch && {signal: launch.signal, sessionId: bufferSession},
      });
      app.automation.register({libraryPath, operations: VoiceBufferOperations({focused: candidate})});
      voiceBuffer = candidate;
    }
  } catch (_) { console.log('VOICE_BUFFER_AUTOMATION_UNAVAILABLE'); }

  async function render(text, {management = false, recovery = false, retryLabel = '', waitingForAuthorization = false} = {}) {
    canRecover = recovery;
    await Promise.all([
      status.update({text}),
      manage.update({disabled: !management}),
      recover.update({visible: recovery}),
      retry.update(retryLabel ? {visible: true, text: retryLabel} : {visible: false}),
      cancel.update({visible: waitingForAuthorization}),
    ]);
  }

  async function quit() {
    if (quitting) return;
    quitting = true;
    stopCatalogWatch?.();
    launch?.controller.abort();
    await app.quit();
  }

  function active(current, attempt) {
    return !quitting && launch === current && !current.signal.aborted && current.attempt === attempt;
  }

  function renderManagement(attempt, notice = '') {
    const text = focusedManagementMessages[attempt.management];
    const manual = attempt.manualOnly ? '另一接收器正在使用局域网发现。如需配对，请在管理页查看地址并在手机上手动配对。' : '';
    return render([text, manual, notice].join(' ').trim(), {
      management: true,
      retryLabel: attempt.management === 'ready' ? '' : '重新检查',
    });
  }

  async function checkManagement(current, attempt, remaining = 0) {
    if (!active(current, attempt) || attempt.checking) return;
    clearTimeout(attempt.timer);
    attempt.timer = undefined;
    attempt.checking = true;
    let result = '';
    try {
      const {stdout} = await command(helper, ['-management-status', '-state-dir', directory],
        {timeout: 4000, signal: current.signal, emitOutput: false, maxOutputBytes: 4096});
      result = stdout.trim();
    } catch (_) {}
    attempt.checking = false;
    if (!active(current, attempt)) return;

    if (Object.hasOwn(focusedManagementMessages, result)) {
      attempt.management = result;
      current.awaitingAuthorization = false;
      await renderManagement(attempt);
      return;
    }

    attempt.management = '';
    if (remaining > 0 || current.awaitingAuthorization) {
      const delay = remaining > 7 ? 250 : remaining > 0 ? 1000 : 2000;
      attempt.timer = setTimeout(() => {
        checkManagement(current, attempt, Math.max(0, remaining - 1)).catch(() => {});
      }, delay);
      return;
    }
    await render('接收服务尚未通过就绪检查。可重新检查，或确认已安装配套的接收器版本。', {retryLabel: '重新检查'});
  }

  async function receive(current, args, options, manualOnly = false) {
    const attempt = {manualOnly};
    current.attempt = attempt;
    try {
      const running = command(helper, args, options);
      checkManagement(current, attempt, 9).catch(() => {});
      await running;
    } finally {
      clearTimeout(attempt.timer);
      current.attempt = undefined;
    }
  }

  async function start(withAuthorization = false) {
    if (quitting || launch) return;
    if (!binary) {
      await render('请安装适用于这台 Mac 的接收器版本。');
      return;
    }
    const {enabled, supported} = globalThis.Command?.getCapabilities() ?? {};
    if (!directory || !enabled || !supported) {
      await render('无法启动接收器。请检查 OpenDesk 的运行环境。');
      return;
    }

    const controller = new AbortController();
    const current = {controller, signal: controller.signal, awaitingAuthorization: withAuthorization};
    launch = current;
    const options = {timeout: 3000, signal: current.signal, emitOutput: false, maxOutputBytes: 4096};
    let message = '接收服务已停止。';
    let recovery = false;
    try {
      await render(withAuthorization ? '正在等待 macOS 钥匙串授权。如果出现系统提示，请在提示中操作。' :
        '正在启动并检查接收服务。', {waitingForAuthorization: withAuthorization});
      const listen = await listenAddress(command, options).catch(() => { throw Error('LAN_NETWORK'); });
      const {stdout} = await command('/usr/sbin/scutil', ['--get', 'ComputerName'], options).catch(() => ({stdout: ''}));
      const name = stdout.trim();

      // Linked-app ZIP files are installed without execute bits. Keep the same
      // private executable path and state directory as the installed receiver.
      await command('/usr/bin/install', ['-d', '-m', '0700', directory, runtimeDir], options);
      await command('/usr/bin/install', ['-C', '-m', '0700', binary, helper], options);
      if (current.signal.aborted) return;

      const args = ['-state-dir', directory, '-listen', listen, '-remember-lan-port'];
      if (withAuthorization) args.push('-keychain-user-interaction');
      if (voiceBuffer) {
        bufferSession = crypto.randomUUID();
        args.push('-opendesk-voice-buffer', bufferSession);
      }
      if (name && encodeURIComponent(name).replace(/%[0-9A-F]{2}/g, 'x').length <= 128) args.push('-name', name);
      const runOptions = {...options, timeout: 0, maxOutputBytes: 8192};
      try {
        await receive(current, args, runOptions);
      } catch (error) {
        const detail = error.stderr || '';
        if (current.signal.aborted || !detail.includes('cannot reserve LAN discovery') ||
            !detail.includes('receiver state directory already in use')) throw error;
        if (!current.awaitingAuthorization) await render('正在检查接收服务。局域网发现已由另一接收器使用。');
        if (!current.signal.aborted) await receive(current, [...args, '-no-bonjour'], runOptions, true);
      }
    } catch (error) {
      const detail = error.stderr || '';
      const code = /\bRECEIVER_[A-Z_]+\b/.exec(detail)?.[0];
      if (Object.hasOwn(focusedIdentityErrors, code)) [message, recovery] = focusedIdentityErrors[code];
      else if (code === 'RECEIVER_LAN_PORT_IN_USE') message = '接收器使用的局域网端口已被占用。请释放该端口后重试。';
      else if (error.message === 'LAN_NETWORK') message = '未找到可用的私有局域网。请连接与手机共用的 Wi-Fi。';
      else if (detail.includes('state directory already in use')) {
        message = '接收服务已在运行。请退出之前的接收器，然后重试。';
      } else message = '接收服务未能启动或已退出。';
    } finally {
      current.controller.abort();
      launch = undefined;
      bufferSession = undefined;
      if (!quitting) {
        if (current.cancelled) {
          message = '已停止等待钥匙串授权。若系统提示仍在，请在提示中点「取消」。接收服务未就绪。';
          recovery = true;
        }
        await render(message, {recovery, retryLabel: '重试启动'});
      }
    }
  }

  async function cancelAuthorization() {
    const current = launch;
    if (!current?.awaitingAuthorization || current.signal.aborted) return;
    current.cancelled = true;
    const closing = render('正在停止等待钥匙串授权。');
    current.controller.abort();
    await closing;
  }

  async function recheck() {
    const current = launch;
    const attempt = current?.attempt;
    if (attempt && !current.awaitingAuthorization) await checkManagement(current, attempt);
  }

  async function openManagement() {
    const current = launch;
    const attempt = current?.attempt;
    if (opening || !attempt?.management || !active(current, attempt)) return;
    opening = true;
    try {
      await command(helper, ['-open-management', '-state-dir', directory],
        {timeout: 6000, signal: current.signal, emitOutput: false, maxOutputBytes: 4096});
    } catch (_) {
      await checkManagement(current, attempt);
      if (active(current, attempt) && attempt.management) {
        await renderManagement(attempt, '暂时无法打开管理页。请再试一次。');
      }
    } finally {
      opening = false;
    }
  }

  manage.on('click', openManagement);
  retry.on('click', () => { (launch ? recheck() : start()).catch(() => {}); });
  recover.on('click', () => { if (canRecover) start(true).catch(() => {}); });
  cancel.on('click', cancelAuthorization);
  panel.control('focused-quit').on('click', quit);
  app.onAction(async ({id}) => {
    if (id === 'app.quit-requested') await quit();
    if (id === 'opendesk.open' && !quitting) {
      await panel.show();
      if (!launch?.attempt?.timer) await recheck();
    }
    if (id === 'voice-buffer.clear' && voiceBuffer && !quitting) await voiceBuffer.clear().catch(() => {});
  }, {guardQuit: true});
  await app.updateMenuItem('voice-buffer.clear.menu', {visible: !!voiceBuffer});
  if (globalThis.Command?.getCapabilities().enabled) {
    stopCatalogWatch = await VoiceReceiverCatalogLifetime({executable: System.getExecutablePath(), processId, command, quit});
  }
  if (quitting) {
    stopCatalogWatch?.();
    return;
  }
  await panel.show();
  start().catch(() => {});
}

async function listenAddress(command, options) {
  const {stdout} = await command('/sbin/route', ['-n', 'get', 'default'], options);
  const network = /^\s*interface:\s+(en[0-9]+)\s*$/m.exec(stdout)?.[1];
  if (!network) throw Error('LAN_NETWORK');
  const address = (await command('/usr/sbin/ipconfig', ['getifaddr', network], options)).stdout.trim();
  const octets = address.split('.').map(Number);
  if (!/^([0-9]{1,3}[.]){3}[0-9]{1,3}$/.test(address) || octets.some(number => number > 255) ||
      !(octets[0] === 10 || octets[0] === 192 && octets[1] === 168 || octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)) {
    throw Error('LAN_NETWORK');
  }
  return address + ':0';
}

globalThis.VoiceReceiverFocusedInput = VoiceReceiverFocusedInput;
