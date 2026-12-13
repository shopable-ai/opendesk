'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../..');
const mcpBinary = process.env.OPENDESK_MCP_BINARY || path.join(repoRoot, 'dist/opendesk-mcp');
const appBinary = process.env.OPENDESK_APP_BINARY || path.join(repoRoot, '.runtime/tests/bin/opendesk');
const promptShortcutsPkg = path.join(repoRoot, 'apps/codex-prompt-shortcuts');
const basicAppPkg = path.join(repoRoot, 'examples/app-mode/basic');

function requireExecutable(filePath, label) {
  assert.ok(fs.existsSync(filePath), `${label} binary not found at ${filePath}`);
  fs.accessSync(filePath, fs.constants.X_OK);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollUntil(label, fn, timeoutMs = 25000, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function snapshotRealPromptShortcutsDir() {
  const realDir = path.join(os.homedir(), 'Library', 'Application Support', 'com.opendesk.prompt-shortcuts.dev');
  if (!fs.existsSync(realDir)) return { exists: false, entries: [] };
  const entries = fs
    .readdirSync(realDir)
    .filter((name) => name !== 'library.lock')
    .sort()
    .map((name) => {
      const st = fs.lstatSync(path.join(realDir, name));
      return { name, size: st.size, mtimeMs: st.mtimeMs };
    });
  return { exists: true, entries };
}

function createMCPClient(command, args, env, jsonRpcLogPath) {
  const proc = spawn(command, args, {
    cwd: repoRoot,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  let stdoutBuf = '';
  let nextId = 1;
  const pending = new Map();

  function logLine(entry) {
    fs.appendFileSync(jsonRpcLogPath, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
  }

  proc.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  proc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    while (true) {
      const nl = stdoutBuf.indexOf('\n');
      if (nl === -1) break;
      const rawLine = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!rawLine) continue;
      const msg = JSON.parse(rawLine);
      logLine({ dir: 'in', msg });
      if (Object.prototype.hasOwnProperty.call(msg, 'id') && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(`JSON-RPC error ${msg.error.code}: ${msg.error.message}`);
          err.rpcError = msg.error;
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
      }
    }
  });

  proc.on('exit', (code, signal) => {
    for (const entry of pending.values()) {
      entry.reject(new Error(`MCP server exited early (code=${code}, signal=${signal}): ${stderr}`));
    }
    pending.clear();
  });

  function send(msg) {
    logLine({ dir: 'out', msg });
    proc.stdin.write(JSON.stringify(msg) + '\n');
  }

  function request(method, params, timeoutMs = 15000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`MCP request ${method} timed out after ${timeoutMs}ms. stderr=${stderr}`));
        }
      }, timeoutMs);
      pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      send({ jsonrpc: '2.0', id, method, params });
    });
  }

  async function init() {
    const result = await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'multi-app-automation-e2e', version: '1.0.0' },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    return result;
  }

  async function callTool(name, argsObj) {
    const res = await request('tools/call', { name, arguments: argsObj });
    let parsed = res.structuredContent !== undefined ? res.structuredContent : null;
    const text = Array.isArray(res.content) && res.content[0] && typeof res.content[0].text === 'string'
      ? res.content[0].text
      : '';
    if (parsed === null && text) {
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        parsed = null;
      }
    }
    const isFailed = Boolean(res.isError) || (parsed !== null && parsed.ok === false);
    const payload = parsed && Object.prototype.hasOwnProperty.call(parsed, 'result') ? parsed.result : parsed;
    const errorCode = parsed && parsed.error && parsed.error.code ? parsed.error.code : null;
    return { raw: res, isError: Boolean(res.isError), isFailed, text, data: parsed, payload, errorCode };
  }

  async function close() {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    try {
      proc.stdin.end();
    } catch (_) {}
    await Promise.race([
      new Promise((resolve) => proc.once('exit', resolve)),
      sleep(1500).then(() => {
        if (proc.exitCode === null) proc.kill('SIGTERM');
      }),
    ]);
  }

  return { proc, init, request, callTool, close, getStderr: () => stderr };
}

function getProcessTreePids(rootPid) {
  const raw = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' });
  const childrenMap = new Map();
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue;
    if (!childrenMap.has(ppid)) childrenMap.set(ppid, []);
    childrenMap.get(ppid).push(pid);
  }
  const seen = new Set();
  const queue = [rootPid];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const child of childrenMap.get(cur) || []) {
      queue.push(child);
    }
  }
  return Array.from(seen);
}

function listVisibleCGWindowsForPids(pids) {
  const pidArg = pids.join(',');
  const swiftSrc = `
import Foundation
import CoreGraphics
let wanted = Set("${pidArg}".split(separator: ",").compactMap { Int($0) })
let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
var matches: [[String: Any]] = []
for w in info {
  guard let ownerPid = w[kCGWindowOwnerPID as String] as? Int, wanted.contains(ownerPid) else { continue }
  let wid = w[kCGWindowNumber as String] as? Int ?? 0
  let layer = w[kCGWindowLayer as String] as? Int ?? 0
  let title = w[kCGWindowName as String] as? String ?? ""
  let bounds = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
  let width = bounds["Width"] as? Double ?? 0
  let height = bounds["Height"] as? Double ?? 0
  if wid > 0 && width >= 40 && height >= 20 {
    matches.append(["windowId": wid, "ownerPid": ownerPid, "layer": layer, "title": title, "width": width, "height": height])
  }
}
let data = try JSONSerialization.data(withJSONObject: matches)
print(String(data: data, encoding: .utf8)!)
`;
  const out = execFileSync('/usr/bin/swift', ['-e', swiftSrc], { encoding: 'utf8' });
  return JSON.parse(out.trim() || '[]');
}

function captureWindowAndOCR(windowId, outPngPath, languages = ['en-US', 'zh-Hans']) {
  execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(windowId), outPngPath]);
  assert.ok(fs.existsSync(outPngPath), `screenshot was not written: ${outPngPath}`);
  assert.ok(fs.statSync(outPngPath).size > 1000, `screenshot looks empty: ${outPngPath}`);
  const swiftSrc = `
import Foundation
import Vision
import ImageIO
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
  fatalError("failed to open PNG")
}
let req = VNRecognizeTextRequest()
req.recognitionLanguages = Array(CommandLine.arguments.dropFirst(2))
req.recognitionLevel = .accurate
try VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
let texts = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }
let data = try JSONSerialization.data(withJSONObject: texts)
print(String(data: data, encoding: .utf8)!)
`;
  const ocrOut = execFileSync('/usr/bin/swift', ['-e', swiftSrc, outPngPath, ...languages], { encoding: 'utf8' });
  return JSON.parse(ocrOut.trim() || '[]');
}

function findStringInJsonFiles(dirPath, needle) {
  const hits = [];
  if (!fs.existsSync(dirPath)) return hits;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      hits.push(...findStringInJsonFiles(full, needle));
    } else if (entry.name.endsWith('.json')) {
      const content = fs.readFileSync(full, 'utf8');
      if (content.includes(needle)) hits.push(full);
    }
  }
  return hits;
}

async function stopChild(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  try {
    proc.kill('SIGTERM');
  } catch (_) {}
  await Promise.race([
    new Promise((resolve) => proc.once('exit', resolve)),
    sleep(3000).then(() => {
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch (_) {}
      }
    }),
  ]);
}

function credField(filePath, field) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))[field];
}

test('opendesk-mcp --api-docs-root exposes updated automation.app.automation docs and types via tm_api_catalog and tm_api_read', async () => {
  requireExecutable(mcpBinary, 'opendesk-mcp');
  const docsLogDir = path.join(repoRoot, '.runtime/tests/mcp-multi-app', `docs-${Date.now()}-${process.pid}`);
  fs.mkdirSync(docsLogDir, { recursive: true });
  const mcpClient = createMCPClient(mcpBinary, ['--api-docs-root', repoRoot], process.env, path.join(docsLogDir, 'jsonrpc-docs.jsonl'));
  try {
    const initResult = await mcpClient.init();
    assert.ok(initResult && initResult.serverInfo, 'MCP initialize must succeed');

    const catRes = await mcpClient.callTool('tm_api_catalog', { group: 'presentation' });
    assert.equal(catRes.isError, false, `tm_api_catalog failed: ${catRes.text}`);
    assert.match(catRes.text, /automation\.app\.automation/, 'catalog missing automation.app.automation');

    const readRes = await mcpClient.callTool('tm_api_read', {
      doc: 'automation-app',
      selector: 'automation.app.automation.register',
      withTypes: true,
    });
    assert.equal(readRes.isError, false, `tm_api_read failed: ${readRes.text}`);
    assert.match(readRes.text, /## automation\.app\.automation\.register\(registration\)/);
    assert.match(readRes.text, /interface OpenDeskAppAutomationOperation/);
  } finally {
    await mcpClient.close();
  }
});

test('single opendesk-mcp with --app-automation-credential-dir isolates, describes, mutates, OCR-verifies, and revokes multiple live App Mode apps', async () => {
  requireExecutable(mcpBinary, 'opendesk-mcp');
  requireExecutable(appBinary, 'opendesk');

  const realBefore = snapshotRealPromptShortcutsDir();
  const isolatedHome = fs.realpathSync(fs.mkdtempSync('/tmp/o-'));
  const credDir = path.join(isolatedHome, '.opendesk-mcp-creds');
  fs.mkdirSync(credDir, { recursive: true, mode: 0o700 });

  const runId = `${Date.now()}-${process.pid}`;
  const evidenceDir = path.join(repoRoot, '.runtime/tests/mcp-multi-app', runId);
  const screenshotsDir = path.join(evidenceDir, 'screenshots');
  const logsDir = path.join(evidenceDir, 'app-logs');
  fs.mkdirSync(screenshotsDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });

  const jsonRpcLogPath = path.join(evidenceDir, 'jsonrpc-multi-app.jsonl');
  const testEnv = { ...process.env, HOME: isolatedHome };

  let app1Proc = null;
  let app2Proc = null;
  let mcpClient = null;
  const summary = { status: 'RUNNING', runId, isolatedHome, credDir, screenshots: [], ocr: {} };

  try {
    app1Proc = spawn(appBinary, ['-app', promptShortcutsPkg], {
      cwd: repoRoot,
      env: testEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const app1Stdout = fs.createWriteStream(path.join(logsDir, 'prompt-shortcuts.stdout.log'));
    const app1Stderr = fs.createWriteStream(path.join(logsDir, 'prompt-shortcuts.stderr.log'));
    app1Proc.stdout.pipe(app1Stdout);
    app1Proc.stderr.pipe(app1Stderr);

    let basicReady = false;
    app2Proc = spawn(appBinary, ['-app', basicAppPkg], {
      cwd: repoRoot,
      env: testEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const app2Stdout = fs.createWriteStream(path.join(logsDir, 'basic.stdout.log'));
    const app2Stderr = fs.createWriteStream(path.join(logsDir, 'basic.stderr.log'));
    app2Proc.stdout.on('data', (chunk) => {
      app2Stdout.write(chunk);
      if (chunk.toString('utf8').includes('APP_MODE_READY=')) basicReady = true;
    });
    app2Proc.stderr.pipe(app2Stderr);

    mcpClient = createMCPClient(mcpBinary, ['--app-automation-credential-dir', credDir], testEnv, jsonRpcLogPath);
    const initResult = await mcpClient.init();
    assert.ok(initResult && initResult.serverInfo, 'MCP initialize must succeed');

    const toolsList = await mcpClient.request('tools/list', {});
    const toolNames = (toolsList.tools || []).map((t) => t.name).sort();
    assert.deepEqual(toolNames, ['tm_app_automation_call', 'tm_app_automation_list'], 'credential-dir mode must expose only app automation tools');

    // Poll tm_app_automation_list until both real App Mode instances are live and discovered.
    const discovered = await pollUntil('both App Mode instances via tm_app_automation_list', async () => {
      if (!basicReady) return null;
      const res = await mcpClient.callTool('tm_app_automation_list', {});
      assert.equal(res.isFailed, false, `tm_app_automation_list failed: ${res.text}`);
      const instances = Array.isArray(res.payload) ? res.payload : [];
      const app1 = instances.find((i) => i.packagePath === promptShortcutsPkg);
      const app2 = instances.find((i) => i.packagePath === basicAppPkg);
      if (app1 && app2) return { instances, app1, app2 };
      return null;
    }, 25000, 300);

    fs.writeFileSync(path.join(evidenceDir, 'discovery.json'), JSON.stringify(discovered.instances, null, 2));
    const { app1, app2 } = discovered;
    summary.app1 = { ref: app1.ref, packageId: app1.packageId, pid: app1.pid, libraryPath: app1.libraryPath };
    summary.app2 = { ref: app2.ref, packageId: app2.packageId, pid: app2.pid, libraryPath: app2.libraryPath };

    // Assert every operation on both apps carries non-empty self-description metadata (description, annotations, examples).
    for (const app of [app1, app2]) {
      for (const op of app.operations) {
        assert.equal(typeof op.description, 'string', `${op.name} missing description`);
        assert.ok(op.description.trim().length > 0, `${op.name} empty description`);
        assert.ok(op.annotations && typeof op.annotations === 'object', `${op.name} missing annotations`);
        assert.equal(typeof op.annotations.readOnlyHint, 'boolean', `${op.name} missing readOnlyHint`);
        assert.ok(Array.isArray(op.examples) && op.examples.length >= 1, `${op.name} missing examples`);
      }
    }
    const opByName = (app, name) => app.operations.find((o) => o.name === name);
    assert.equal(opByName(app1, 'prompts.list').annotations.readOnlyHint, true);
    assert.equal(opByName(app1, 'prompts.preview').annotations.readOnlyHint, false);
    assert.equal(opByName(app1, 'prompts.apply').annotations.idempotentHint, true);
    assert.equal(opByName(app2, 'sample.counter.read').annotations.readOnlyHint, true);
    assert.equal(opByName(app2, 'sample.counter.add').annotations.readOnlyHint, false);

    // 1. Before any grant: both apps MUST reject with PERMISSION_DENIED.
    const unauth1 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app1.ref,
      operation: 'prompts.list',
      input: { includeBody: false },
    });
    assert.equal(unauth1.isFailed, true, 'unauthorized call to app1 must fail');
    assert.equal(unauth1.errorCode, 'PERMISSION_DENIED', unauth1.text);

    const unauth2 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.read',
      input: {},
    });
    assert.equal(unauth2.isFailed, true, 'unauthorized call to app2 must fail');
    assert.equal(unauth2.errorCode, 'PERMISSION_DENIED', unauth2.text);

    // 2. Grant ONLY app1 into credDir -> app1 succeeds, app2 STILL fails PERMISSION_DENIED via the SAME MCP process!
    const cred1Path = path.join(credDir, 'prompt-shortcuts.cred');
    execFileSync(
      appBinary,
      [
        'app', 'automation', 'grant', app1.ref,
        '--package', app1.packagePath,
        '--client', 'mcp-multi',
        '--scopes', 'metadata.read,config.write',
        '--credential-file', cred1Path,
        '--json',
      ],
      { cwd: repoRoot, env: testEnv }
    );
    assert.equal(fs.statSync(cred1Path).mode & 0o777, 0o600, 'issued credential file must have mode 0600');
    const cred1Json = JSON.parse(fs.readFileSync(cred1Path, 'utf8'));
    assert.equal(cred1Json.packageId, app1.packageId);
    assert.equal(cred1Json.libraryPath, app1.libraryPath);

    const listApp1 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app1.ref,
      operation: 'prompts.list',
      input: { includeBody: false },
    });
    assert.equal(listApp1.isFailed, false, `authorized prompts.list failed: ${listApp1.text}`);
    assert.equal(listApp1.payload.ok, true);
    assert.ok(Array.isArray(listApp1.payload.prompts) && listApp1.payload.prompts.length >= 1, 'prompt-shortcuts should have seeded prompts');

    const stillDeniedApp2 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.read',
      input: {},
    });
    assert.equal(stillDeniedApp2.isFailed, true, 'app1 grant must never authorize app2');
    assert.equal(stillDeniedApp2.errorCode, 'PERMISSION_DENIED', stillDeniedApp2.text);

    // 3. Grant app2 into the SAME credDir -> single MCP process operates BOTH simultaneously!
    const cred2Path = path.join(credDir, 'basic.cred');
    execFileSync(
      appBinary,
      [
        'app', 'automation', 'grant', app2.ref,
        '--package', app2.packagePath,
        '--client', 'mcp-multi',
        '--scopes', 'metadata.read,config.write',
        '--credential-file', cred2Path,
        '--json',
      ],
      { cwd: repoRoot, env: testEnv }
    );

    const readBasic0 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.read',
      input: {},
    });
    assert.equal(readBasic0.isFailed, false, `authorized sample.counter.read failed: ${readBasic0.text}`);
    assert.deepEqual(readBasic0.payload, { count: 0 });

    // 4. Test expectedPackagePath cross-app pin protection (TARGET_MISMATCH) & missing pin rejection on config.write.
    const missingPinBasic = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.add',
      input: { delta: 2 },
    });
    assert.equal(missingPinBasic.isFailed, true, 'config.write without expectedPackagePath must fail');

    const wrongPinBasic = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.add',
      expectedPackagePath: app1.packagePath,
      input: { delta: 2 },
    });
    assert.equal(wrongPinBasic.isFailed, true, 'cross-app expectedPackagePath must fail');
    assert.equal(wrongPinBasic.errorCode, 'TARGET_MISMATCH', wrongPinBasic.text);

    const wrongPinApp1 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app1.ref,
      operation: 'prompts.preview',
      expectedPackagePath: app2.packagePath,
      input: {
        expectedRevision: listApp1.payload.revision,
        operations: [{ op: 'setEnabled', id: listApp1.payload.prompts[0].id, enabled: false }],
      },
    });
    assert.equal(wrongPinApp1.isFailed, true, 'cross-app expectedPackagePath on app1 must fail');
    assert.equal(wrongPinApp1.errorCode, 'TARGET_MISMATCH', wrongPinApp1.text);

    // Verify rejected cross-app write left basic counter untouched at 0.
    const verifyBasicStill0 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.read',
      input: {},
    });
    assert.deepEqual(verifyBasicStill0.payload, { count: 0 });

    // 5. Test cross-app credential isolation explicitly (both client-side binding & host secret rejection).
    const swapDir = path.join(isolatedHome, '.swapped-creds');
    fs.mkdirSync(swapDir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(cred2Path, path.join(swapDir, 'only-basic.cred'));
    fs.chmodSync(path.join(swapDir, 'only-basic.cred'), 0o600);
    const listInputPath = path.join(isolatedHome, 'prompts-list-input.json');
    fs.writeFileSync(listInputPath, '{"includeBody":false}', { mode: 0o600 });
    assert.throws(
      () => execFileSync(
        appBinary,
        [
          'app', 'automation', 'call', app1.ref, 'prompts.list',
          '--credential-dir', swapDir,
          '--input', listInputPath,
          '--json',
        ],
        { cwd: repoRoot, env: testEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      ),
      (err) => {
        const out = String(err.stdout || '') + '\n' + String(err.stderr || '') + '\n' + String(err.message || '');
        assert.match(out, /PERMISSION_DENIED/, `expected PERMISSION_DENIED, got: ${out}`);
        return true;
      },
      'swapped credential in cred-dir must fail PERMISSION_DENIED without calling target'
    );

    const forgedCredPath = path.join(isolatedHome, 'forged-app1.cred');
    fs.writeFileSync(
      forgedCredPath,
      JSON.stringify({
        clientId: credField(cred2Path, 'clientId'),
        secret: credField(cred2Path, 'secret'),
        packageId: app1.packageId,
        libraryPath: app1.libraryPath,
      }),
      { mode: 0o600 }
    );
    assert.throws(
      () => execFileSync(
        appBinary,
        [
          'app', 'automation', 'call', app1.ref, 'prompts.list',
          '--credential-file', forgedCredPath,
          '--input', listInputPath,
          '--json',
        ],
        { cwd: repoRoot, env: testEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      ),
      (err) => {
        const out = String(err.stdout || '') + '\n' + String(err.stderr || '') + '\n' + String(err.message || '');
        assert.match(out, /PERMISSION_DENIED/, `expected PERMISSION_DENIED, got: ${out}`);
        return true;
      },
      'forged secret bound to app1 identity must fail PERMISSION_DENIED on host'
    );

    // 6. Capture INITIAL real window screenshot of basic app before write mutation.
    const basicWindows = await pollUntil('visible CGWindow for basic app', () => {
      const wins = listVisibleCGWindowsForPids(getProcessTreePids(app2.pid));
      return wins.length > 0 ? wins : null;
    }, 10000, 250);
    const basicWindowId = basicWindows[0].windowId;
    const basicInitPng = path.join(screenshotsDir, '01-basic-initial.png');
    const basicInitOcr = captureWindowAndOCR(basicWindowId, basicInitPng);
    summary.screenshots.push('screenshots/01-basic-initial.png');
    summary.ocr.basicInitial = basicInitOcr;
    assert.ok(
      basicInitOcr.some((line) => line.includes('App Mode is running')) &&
      basicInitOcr.some((line) => line.includes('Execution')),
      `expected initial Basic App Mode text in OCR, got ${JSON.stringify(basicInitOcr)}`
    );

    // 7. Mutate BOTH real apps through the SAME single opendesk-mcp server and verify live UI updates!
    // 7a. Basic app: sample.counter.add({ delta: 4 })
    const addBasicRes = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.add',
      expectedPackagePath: app2.packagePath,
      input: { delta: 4 },
    });
    assert.equal(addBasicRes.isFailed, false, `sample.counter.add failed: ${addBasicRes.text}`);
    assert.deepEqual(addBasicRes.payload, { count: 4 });

    const basicAppliedPng = path.join(screenshotsDir, '02-basic-after-add.png');
    const basicAppliedOcr = await pollUntil('OCR seeing Counter: 4 on basic window', () => {
      const lines = captureWindowAndOCR(basicWindowId, basicAppliedPng);
      return lines.some((l) => l.includes('Counter: 4')) ? lines : null;
    }, 8000, 300);
    summary.screenshots.push('screenshots/02-basic-after-add.png');
    summary.ocr.basicAfterAdd = basicAppliedOcr;

    // 7b. Prompt Shortcuts app: prompts.preview -> prompts.apply changing first prompt label to '联调'
    const targetPrompt = listApp1.payload.prompts[0];
    const previewApp1 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app1.ref,
      operation: 'prompts.preview',
      expectedPackagePath: app1.packagePath,
      input: {
        expectedRevision: listApp1.payload.revision,
        operations: [{ op: 'update', id: targetPrompt.id, label: '联调' }],
      },
    });
    assert.equal(previewApp1.isFailed, false, `prompts.preview failed: ${previewApp1.text}`);
    assert.equal(previewApp1.payload.ok, true);

    const applyApp1 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app1.ref,
      operation: 'prompts.apply',
      expectedPackagePath: app1.packagePath,
      input: {
        previewId: previewApp1.payload.previewId,
        requestId: previewApp1.payload.requestId,
      },
    });
    assert.equal(applyApp1.isFailed, false, `prompts.apply failed: ${applyApp1.text}`);
    assert.equal(applyApp1.payload.ok, true);
    assert.equal(applyApp1.payload.savedRevision, listApp1.payload.revision + 1);
    const toolbarWinId = applyApp1.payload.ui && applyApp1.payload.ui.toolbar && (applyApp1.payload.ui.toolbar.nativeWindowId || applyApp1.payload.ui.toolbar.windowId);
    assert.ok(toolbarWinId, 'toolbar windowId expected');

    // Disk persistence readback in isolatedHome
    const diskHits = findStringInJsonFiles(app1.libraryPath, '联调');
    assert.ok(diskHits.length >= 1, `expected persisted JSON with updated label under ${app1.libraryPath}`);

    const psAppliedPng = path.join(screenshotsDir, '02-prompt-shortcuts-after-apply.png');
    const psAppliedOcr = await pollUntil('OCR seeing updated label 联调 on prompt-shortcuts toolbar', () => {
      const lines = captureWindowAndOCR(toolbarWinId, psAppliedPng, ['zh-Hans', 'en-US']);
      return lines.some((l) => l.includes('联调')) ? lines : null;
    }, 8000, 300);
    summary.screenshots.push('screenshots/02-prompt-shortcuts-after-apply.png');
    summary.ocr.promptShortcutsAfterApply = psAppliedOcr;

    // 8. Independent revoke: revoke ONLY app1 on host while keeping BOTH cred files in credDir.
    //    app1 must immediately fail PERMISSION_DENIED; app2 must keep working via the SAME MCP process!
    execFileSync(
      appBinary,
      ['app', 'automation', 'revoke', app1.ref, '--package', app1.packagePath, '--client', 'mcp-multi', '--json'],
      { cwd: repoRoot, env: testEnv }
    );

    const revokedApp1 = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app1.ref,
      operation: 'prompts.list',
      input: { includeBody: false },
    });
    assert.equal(revokedApp1.isFailed, true, 'revoked app1 must fail');
    assert.equal(revokedApp1.errorCode, 'PERMISSION_DENIED', revokedApp1.text);

    const addBasicAfterRevoke = await mcpClient.callTool('tm_app_automation_call', {
      instanceRef: app2.ref,
      operation: 'sample.counter.add',
      expectedPackagePath: app2.packagePath,
      input: { delta: 1 },
    });
    assert.equal(addBasicAfterRevoke.isFailed, false, `app2 must keep working after app1 revoke: ${addBasicAfterRevoke.text}`);
    assert.deepEqual(addBasicAfterRevoke.payload, { count: 5 });

    const basicPostRevokePng = path.join(screenshotsDir, '03-basic-after-app1-revoke.png');
    const basicPostRevokeOcr = await pollUntil('OCR seeing Counter: 5 after app1 revoke', () => {
      const lines = captureWindowAndOCR(basicWindowId, basicPostRevokePng);
      return lines.some((l) => l.includes('Counter: 5')) ? lines : null;
    }, 8000, 300);
    summary.screenshots.push('screenshots/03-basic-after-app1-revoke.png');
    summary.ocr.basicAfterApp1Revoke = basicPostRevokeOcr;

    summary.status = 'PASS';
    fs.writeFileSync(path.join(evidenceDir, 'summary.json'), JSON.stringify(summary, null, 2));
  } catch (err) {
    summary.status = 'FAIL';
    summary.error = err.stack || err.message;
    fs.writeFileSync(path.join(evidenceDir, 'summary.json'), JSON.stringify(summary, null, 2));
    throw err;
  } finally {
    if (mcpClient) await mcpClient.close();
    await stopChild(app1Proc);
    await stopChild(app2Proc);
    fs.rmSync(isolatedHome, { recursive: true, force: true });
    const realAfter = snapshotRealPromptShortcutsDir();
    assert.deepEqual(realAfter, realBefore, 'real user prompt-shortcuts Application Support data files must remain untouched');
  }
});
