console.log('APP_NATIVE_PROBE_START ' + Execution.executionId);

const started = {
  executionId: Execution.executionId,
  source: Execution.source,
  scriptDir: Execution.scriptDir,
  scriptPath: Execution.scriptPath,
  scriptHash: Execution.scriptHash,
  artifactDir: Execution.artifactDir,
};

async function writeReceipt(name, value) {
  const target = path.join(Execution.artifactDir, name);
  await File.writeJSON(target, value);
  return target;
}

async function runProbe(manifest, run) {
  const registered = NativeExtensions.list();
  const checks = [];
  for (const pin of manifest.nativeExtensions) {
    const binding = registered.find(extension => extension.id === pin.id);
    if (!binding || binding.rootKind !== 'app_private' || binding.version !== pin.version ||
        binding.executableSha256 !== pin.executableSha256) {
      throw new Error('随包扩展与清单指纹不符');
    }

    const reply = await NativeExtensions.get(pin.id).hello({ name: 'NativeProbe' });
    if (!reply || reply.message !== 'Hello NativeProbe') {
      throw new Error('扩展返回了意外的消息');
    }
    checks.push({ pin, binding, message: reply.message });
  }

  const receipt = run === 1 ? 'native-probe-result.json' : 'native-probe-result-' + run + '.json';
  const resultPath = await writeReceipt(receipt, {
    ...started,
    appId: manifest.id,
    appVersion: manifest.version,
    run,
    extensions: checks,
  });
  console.log('APP_NATIVE_PROBE_OK ' + resultPath);
  return checks[0].message;
}

async function showProbe(manifest) {
  const panel = new FloatingWindow({
    id: manifest.window.mainId,
    title: 'Native Probe',
    position: { mode: 'anchor', horizontal: 'center', vertical: 'center', display: 'active' },
    keyboardNavigation: true,
    toolbar: { maxWidth: 280 },
  });

  panel.addLabel('status', '准备运行', { width: 116 });
  panel.addLabel('version', '应用 ' + manifest.version, { width: 124, alignment: 'trailing', tone: 'secondary' });
  panel.addLabel('message', '正在调用随包扩展', { width: 240 });
  for (const [index, pin] of manifest.nativeExtensions.entries()) {
    panel.addLabel('extension-' + index, pin.id + ' ' + pin.version, { width: 240, tone: 'secondary' });
  }
  panel.addButton('run', '再次运行', { text: '再次运行' }, runVisible);

  let attempt = 0;
  let running = false;
  async function runVisible() {
    if (running) return;
    running = true;
    const run = ++attempt;
    try {
      await panel.updateButton('run', { disabled: true });
      await panel.updateLabel('status', { text: '第 ' + run + ' 次运行中', tone: 'primary' });
      await panel.updateLabel('message', { text: '正在调用随包扩展', tone: 'secondary' });

      let message;
      try {
        message = await runProbe(manifest, run);
      } catch (error) {
        console.error('APP_NATIVE_PROBE_FAILED ' + run + ' ' + String(error));
        const reason = error.code === 'child_exit_nonzero' ? '扩展进程异常退出，可再次运行' : error.code || error.message;
        await panel.updateLabel('message', { text: reason, tone: 'error' });
        await panel.updateLabel('status', { text: '失败 · 第 ' + run + ' 次', tone: 'error' });
        return;
      }

      await panel.updateLabel('message', { text: message, tone: 'success' });
      await panel.updateLabel('status', { text: '成功 · 第 ' + run + ' 次', tone: 'success' });
    } finally {
      running = false;
      await panel.updateButton('run', { disabled: false });
    }
  }

  await panel.show();
  await runVisible();
  await panel.waitUntilClosed();
}

try {
  // Instrumented acceptance fixtures provide these values before this entry runs.
  if (typeof probeMarker === 'string') {
    await File.writeJSON(path.join(probeMarker, Execution.executionId + '.json'), started);
  }
  await writeReceipt('native-probe-start.json', started);
  const manifest = await File.readJSON(path.join(Execution.scriptDir, 'opendesk.app.json'));
  if (typeof probeInteractive !== 'undefined' && !probeInteractive) {
    await runProbe(manifest, 1);
  } else {
    await showProbe(manifest);
  }
} finally {
  await automation.app.quit();
}
