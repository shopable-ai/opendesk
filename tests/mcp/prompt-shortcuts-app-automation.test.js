'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { MCPStdioClient, EvidenceRecorder } = require('./tools/macos-smoke/main.js');

const root = path.resolve(__dirname, '../..');
const mcpBinaryInput = process.env.OPENDESK_MCP_BINARY;
const packageDir = fs.realpathSync(path.join(root, 'apps/codex-prompt-shortcuts'));
const appBinaryCandidates = [
  process.env.OPENDESK_APP_BINARY,
  '/Applications/OpenDesk.app/Contents/MacOS/opendesk',
  path.join(root, 'dist/opendesk'),
].filter(Boolean);

function resolveExecutable(candidates) {
  for (const candidate of candidates) {
    try {
      const resolved = fs.realpathSync(candidate);
      fs.accessSync(resolved, fs.constants.X_OK);
      return resolved;
    } catch {}
  }
  return null;
}

const appBinary = resolveExecutable(appBinaryCandidates);
const skip = process.platform !== 'darwin' ? 'Script App automation requires macOS'
  : !mcpBinaryInput ? 'set OPENDESK_MCP_BINARY to a current opendesk-mcp binary'
  : !appBinary ? 'no executable OpenDesk App Mode runtime binary found'
  : false;

const sha = value => crypto.createHash('sha256').update(value).digest('hex');

async function waitForMatch(readText, pattern, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = readText().match(pattern);
    if (match) return match;
    await delay(100);
  }
  throw new Error(`timed out waiting for ${label}\n--- output ---\n${readText()}`);
}

function runAppCLI(binary, env, args) {
  const stdout = execFileSync(binary, ['app', 'automation', ...args, '--json'], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 15_000,
  });
  return JSON.parse(stdout);
}

function inspectWindowBounds(windowId) {
  const raw = execFileSync('swift', ['-e', `
    import CoreGraphics
    import Foundation
    let target = CGWindowID(${Number(windowId)})
    let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], target) as? [[String: Any]] ?? []
    let data = try JSONSerialization.data(withJSONObject: list)
    FileHandle.standardOutput.write(data)
  `], { encoding: 'utf8', timeout: 10_000 });
  const rows = JSON.parse(raw);
  return rows.find(row => Number(row.kCGWindowNumber) === Number(windowId)) || null;
}

function captureWindowScreenshot(windowId, outputPath) {
  execFileSync('screencapture', ['-x', '-l', String(windowId), outputPath], { timeout: 10_000 });
  const bytes = fs.readFileSync(outputPath);
  assert(bytes.length > 512, `screenshot too small: ${outputPath}`);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `not a PNG: ${outputPath}`);
  return bytes.length;
}

function ocrScreenshot(imagePath) {
  const raw = execFileSync('swift', ['-e', `
    import Vision
    import AppKit
    let url = URL(fileURLWithPath: CommandLine.arguments[1])
    let img = NSImage(contentsOf: url)!
    var rect = NSRect(origin: .zero, size: img.size)
    let cg = img.cgImage(forProposedRect: &rect, context: nil, hints: nil)!
    func scan(_ image: CGImage) throws -> [String] {
      let req = VNRecognizeTextRequest()
      req.recognitionLevel = .accurate
      req.recognitionLanguages = ["zh-Hans", "en-US"]
      try VNImageRequestHandler(cgImage: image, options: [:]).perform([req])
      return (req.results ?? []).compactMap { obs -> (CGFloat, String)? in
        guard let text = obs.topCandidates(1).first?.string else { return nil }
        return (obs.boundingBox.midY, text)
      }.sorted { $0.0 > $1.0 }.map { $0.1 }
    }
    var texts = try scan(cg)
    if texts.count < 2 {
      var banded: [String] = []
      let step = 80
      for y in stride(from: 0, to: max(1, cg.height - 60), by: step) {
        let h = min(140, cg.height - y)
        guard let crop = cg.cropping(to: CGRect(x: 0, y: y, width: cg.width, height: h)) else { continue }
        for t in try scan(crop) where !banded.contains(t) { banded.append(t) }
      }
      texts = banded
    }
    let data = try JSONSerialization.data(withJSONObject: texts)
    FileHandle.standardOutput.write(data)
  `, imagePath], { encoding: 'utf8', timeout: 15_000 });
  return JSON.parse(raw);
}

async function openMCPSession(binary, credentialFile, env, recorder, runName, evidence) {
  const cwd = path.join(evidence, runName);
  fs.mkdirSync(cwd, { recursive: true });
  const client = new MCPStdioClient({
    binary,
    args: ['--app-automation-credential-file', credentialFile],
    cwd,
    env,
    recorder,
    runName,
    stdoutPath: path.join(cwd, 'stdout.ndjson'),
    stderrPath: path.join(cwd, 'stderr.log'),
    timeoutMs: 15_000,
  });
  await client.start();
  const init = await client.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'prompt-shortcuts-ui-test', version: '1.0.0' },
  });
  assert.equal(init.protocolVersion, '2025-11-25');
  await client.notify('notifications/initialized');
  return client;
}

async function callMCPTool(client, name, args) {
  const response = await client.request('tools/call', { name, arguments: args });
  assert.equal(Array.isArray(response.content), true);
  assert.equal(response.content.length, 1);
  assert.equal(response.content[0].type, 'text');
  return { isError: response.isError === true, payload: JSON.parse(response.content[0].text) };
}

test('real opendesk-mcp edits Prompt Shortcuts over stdio and updates live App Mode UI', {
  skip,
  timeout: 120_000,
}, async t => {
  const mcpBinary = fs.realpathSync(mcpBinaryInput);
  const evidenceBase = path.join(root, '.runtime/tests/mcp-prompt-shortcuts');
  fs.mkdirSync(evidenceBase, { recursive: true });
  const evidence = fs.mkdtempSync(path.join(evidenceBase, `${Date.now()}-`));
  // macOS App Mode singleInstance socket paths have a 104-byte sun_path limit.
  const isolatedHome = fs.realpathSync(fs.mkdtempSync('/tmp/o-'));
  const appEnv = { ...process.env, HOME: isolatedHome };
  const recorder = new EvidenceRecorder(evidence, 'prompt-shortcuts-mcp');
  t.diagnostic(`evidence: ${evidence}`);

  recorder.writeJSON('provenance.json', {
    mcpBinary,
    mcpBinarySha256: sha(fs.readFileSync(mcpBinary)),
    appBinary,
    appBinarySha256: sha(fs.readFileSync(appBinary)),
    packageDir,
    isolatedHome,
    startedAt: new Date().toISOString(),
  });

  const appLogDir = path.join(evidence, 'app-logs');
  fs.mkdirSync(appLogDir, { recursive: true });
  const appStdout = [];
  const appStderr = [];
  const appProc = spawn(appBinary, [
    '-app', packageDir,
    '-console-mode', 'script',
    '-log-dir', appLogDir,
  ], {
    cwd: root,
    env: appEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  appProc.stdout.on('data', chunk => {
    const text = chunk.toString('utf8');
    appStdout.push(text);
    fs.appendFileSync(path.join(evidence, 'app-stdout.log'), text);
  });
  appProc.stderr.on('data', chunk => {
    const text = chunk.toString('utf8');
    appStderr.push(text);
    fs.appendFileSync(path.join(evidence, 'app-stderr.log'), text);
  });

  const clientsToClose = [];
  t.after(async () => {
    for (const client of clientsToClose) {
      if (client.child && !client.exitInfo) {
        try { await client.close(); } catch {}
      }
    }
    if (appProc.exitCode === null && appProc.signalCode === null) {
      appProc.kill('SIGTERM');
      const deadline = Date.now() + 8000;
      while (appProc.exitCode === null && appProc.signalCode === null && Date.now() < deadline) {
        await delay(100);
      }
      if (appProc.exitCode === null && appProc.signalCode === null) {
        appProc.kill('SIGKILL');
      }
    }
    fs.rmSync(isolatedHome, { recursive: true, force: true });
  });

  const readAppOut = () => appStdout.join('');
  const storageMatch = await waitForMatch(readAppOut, /CODEX_SHORTCUT_STORAGE=(.+)$/m, 20_000, 'CODEX_SHORTCUT_STORAGE');
  const modeMatch = await waitForMatch(readAppOut, /CODEX_SHORTCUT_MODE=(.+)$/m, 20_000, 'CODEX_SHORTCUT_MODE');
  const readyMatch = await waitForMatch(readAppOut, /CODEX_SHORTCUT_READY=(.+)$/m, 20_000, 'CODEX_SHORTCUT_READY');
  const storageInfo = JSON.parse(storageMatch[1]);
  const mode = modeMatch[1].trim();
  const initialBar = JSON.parse(readyMatch[1]);
  const libraryFile = storageInfo.file;
  assert.equal(libraryFile.startsWith(isolatedHome), true, 'test must use isolated HOME library');

  // Wait for automation host discovery to publish the running instance.
  let listed = null;
  const discoverDeadline = Date.now() + 10_000;
  while (Date.now() < discoverDeadline) {
    const reply = runAppCLI(appBinary, appEnv, ['list']);
    if (reply.ok && Array.isArray(reply.result) && reply.result.length === 1) {
      listed = reply.result[0];
      break;
    }
    await delay(100);
  }
  assert.ok(listed, 'isolated Prompt Shortcuts instance was not discovered');
  assert.equal(listed.packageId, 'com.opendesk.prompt-shortcuts.dev');
  assert.equal(listed.packagePath, packageDir);
  assert.deepEqual(listed.operations.map(op => op.name), [
    'prompts.list', 'prompts.preview', 'prompts.apply', 'prompts.status', 'prompts.undo',
  ]);
  const instanceRef = listed.ref;
  recorder.writeJSON('discovery.json', listed);

  // Phase 1: Unprivileged & metadata-only credential checks through real opendesk-mcp.
  const credDir = path.join(isolatedHome, 'creds');
  fs.mkdirSync(credDir, { recursive: true, mode: 0o700 });
  const missingCred = path.join(credDir, 'missing.cred');
  const metaCred = path.join(credDir, 'meta-only.cred');
  const rwCred = path.join(credDir, 'rw.cred');

  const unauthClient = await openMCPSession(mcpBinary, missingCred, appEnv, recorder, 'mcp-unauth', evidence);
  clientsToClose.push(unauthClient);
  const toolsList = await unauthClient.request('tools/list', {});
  assert.deepEqual(toolsList.tools.map(tool => tool.name), ['tm_app_automation_list', 'tm_app_automation_call']);

  const discovered = await callMCPTool(unauthClient, 'tm_app_automation_list', {});
  assert.equal(discovered.isError, false);
  assert.equal(discovered.payload.ok, true);
  assert.equal(discovered.payload.result.length, 1);
  assert.equal(discovered.payload.result[0].ref, instanceRef);

  const deniedCall = await callMCPTool(unauthClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.list',
    input: {},
  });
  assert.equal(deniedCall.isError, true);
  assert.equal(deniedCall.payload.error.code, 'PERMISSION_DENIED');
  await unauthClient.close();
  assert.deepEqual(unauthClient.protocolViolations, []);

  // Grant metadata.read only and verify content.read / config.write boundaries.
  const metaGrant = runAppCLI(appBinary, appEnv, [
    'grant', instanceRef,
    '--package', packageDir,
    '--client', 'mcp-meta-only',
    '--scopes', 'metadata.read',
    '--credential-file', metaCred,
  ]);
  assert.equal(metaGrant.ok, true);

  const metaClient = await openMCPSession(mcpBinary, metaCred, appEnv, recorder, 'mcp-meta', evidence);
  clientsToClose.push(metaClient);
  const metaRead = await callMCPTool(metaClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.list',
    input: {},
  });
  assert.equal(metaRead.isError, false);
  assert.equal(metaRead.payload.result.ok, true);
  assert.equal(metaRead.payload.result.prompts.length, 3);
  assert.equal(Object.hasOwn(metaRead.payload.result.prompts[0], 'body'), false);

  const bodyBlocked = await callMCPTool(metaClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.list',
    input: { includeBody: true },
  });
  assert.equal(bodyBlocked.isError, false);
  assert.equal(bodyBlocked.payload.result.ok, false);
  assert.equal(bodyBlocked.payload.result.code, 'FORBIDDEN');

  // Revoke metadata-only client and verify immediate invalidation.
  const revokedMeta = runAppCLI(appBinary, appEnv, [
    'revoke', instanceRef,
    '--package', packageDir,
    '--client', 'mcp-meta-only',
  ]);
  assert.equal(revokedMeta.ok, true);
  const afterRevoke = await callMCPTool(metaClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.list',
    input: {},
  });
  assert.equal(afterRevoke.isError, true);
  assert.equal(afterRevoke.payload.error.code, 'PERMISSION_DENIED');
  await metaClient.close();
  assert.deepEqual(metaClient.protocolViolations, []);

  // Phase 2: Grant full metadata.read,content.read,config.write and verify package pin + UI updates.
  const rwGrant = runAppCLI(appBinary, appEnv, [
    'grant', instanceRef,
    '--package', packageDir,
    '--client', 'mcp-rw-editor',
    '--scopes', 'metadata.read,content.read,config.write',
    '--credential-file', rwCred,
  ]);
  assert.equal(rwGrant.ok, true);

  const rwClient = await openMCPSession(mcpBinary, rwCred, appEnv, recorder, 'mcp-rw', evidence);
  clientsToClose.push(rwClient);

  const fullList = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.list',
    expectedPackagePath: packageDir,
    input: { includeBody: true },
  });
  assert.equal(fullList.isError, false);
  assert.equal(fullList.payload.result.revision, 0);
  const starterPrompts = fullList.payload.result.prompts;
  assert.deepEqual(starterPrompts.map(p => p.name), ['总结', '润色', '下一步']);
  assert.ok(starterPrompts[0].body.length > 0);

  // Write calls without expectedPackagePath or with mismatched path must fail TARGET_MISMATCH.
  const missingPin = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.preview',
    input: { expectedRevision: 0, operations: [{ op: 'setEnabled', id: starterPrompts[2].id, enabled: false }] },
  });
  assert.equal(missingPin.isError, true);
  assert.equal(missingPin.payload.error.code, 'TARGET_MISMATCH');

  const wrongPin = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.preview',
    expectedPackagePath: '/tmp',
    input: { expectedRevision: 0, operations: [{ op: 'setEnabled', id: starterPrompts[2].id, enabled: false }] },
  });
  assert.equal(wrongPin.isError, true);
  assert.equal(wrongPin.payload.error.code, 'TARGET_MISMATCH');

  const initialDiskBytes = fs.readFileSync(libraryFile, 'utf8');
  let initialOCR = null;
  let initialBounds = null;
  if (mode === 'APP_TOOLBAR_COPY' && initialBar.visible && initialBar.nativeWindowId > 0) {
    const cgBefore = inspectWindowBounds(initialBar.nativeWindowId);
    assert.ok(cgBefore, `missing CGWindow for initial toolbar ${initialBar.nativeWindowId}`);
    initialBounds = cgBefore.kCGWindowBounds;
    const beforeShot = path.join(recorder.screenshotsDir, '01-toolbar-initial.png');
    captureWindowScreenshot(initialBar.nativeWindowId, beforeShot);
    initialOCR = ocrScreenshot(beforeShot);
    assert.deepEqual(initialOCR, ['总结', '润色', '下一步']);
  }

  // Preview create + update + move + setEnabled (must NOT mutate disk yet).
  const preview = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.preview',
    expectedPackagePath: packageDir,
    input: {
      expectedRevision: 0,
      operations: [
        { op: 'create', name: 'MCP新项', label: '测试', body: 'MCP_TEST_CREATED_BODY', enabled: true, beforeId: starterPrompts[0].id },
        { op: 'update', id: starterPrompts[0].id, name: '总结改写', label: '改写', body: 'MCP_TEST_UPDATED_BODY' },
        { op: 'move', id: starterPrompts[1].id, beforeId: starterPrompts[0].id },
        { op: 'setEnabled', id: starterPrompts[2].id, enabled: false },
      ],
    },
  });
  assert.equal(preview.isError, false);
  assert.equal(preview.payload.result.ok, true);
  assert.equal(preview.payload.result.revision, 0);
  assert.equal(preview.payload.result.unchanged, false);
  assert.equal(preview.payload.result.changes.length, 4);
  assert.equal(fs.readFileSync(libraryFile, 'utf8'), initialDiskBytes, 'preview must not modify library.json');

  const { previewId, requestId } = preview.payload.result;
  const createdId = preview.payload.result.changes[0].id;

  // Apply and verify live UI projection receipt + independent disk readback.
  const applied = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.apply',
    expectedPackagePath: packageDir,
    input: { previewId, requestId },
  });
  assert.equal(applied.isError, false);
  const applyResult = applied.payload.result;
  assert.equal(applyResult.ok, true);
  assert.equal(applyResult.savedRevision, 1);
  assert.equal(applyResult.ui.savedRevision, 1);
  assert.equal(applyResult.ui.toolbar.appliedRevision, 1);
  let appliedOCR = null;
  if (mode === 'APP_TOOLBAR_COPY') {
    assert.equal(applyResult.ui.toolbar.state, 'visible');
    assert.ok(applyResult.ui.toolbar.windowId > 0);
    const cgAfter = inspectWindowBounds(applyResult.ui.toolbar.windowId);
    assert.ok(cgAfter, `missing CGWindow for updated toolbar ${applyResult.ui.toolbar.windowId}`);
    const afterShot = path.join(recorder.screenshotsDir, '02-toolbar-after-apply.png');
    captureWindowScreenshot(applyResult.ui.toolbar.windowId, afterShot);
    appliedOCR = ocrScreenshot(afterShot);
    assert.deepEqual(appliedOCR, ['测试', '润色', '改写']);
  }

  const diskAfterApply = JSON.parse(fs.readFileSync(libraryFile, 'utf8'));
  assert.equal(diskAfterApply.revision, 1);
  assert.deepEqual(
    diskAfterApply.prompts.map(p => ({ id: p.id, name: p.name, label: p.label, enabled: p.enabled })),
    [
      { id: createdId, name: 'MCP新项', label: '测试', enabled: true },
      { id: starterPrompts[1].id, name: '润色', label: '润色', enabled: true },
      { id: starterPrompts[0].id, name: '总结改写', label: '改写', enabled: true },
      { id: starterPrompts[2].id, name: '下一步', label: '下一', enabled: false },
    ],
  );
  assert.equal(diskAfterApply.prompts[0].body, 'MCP_TEST_CREATED_BODY');
  assert.equal(diskAfterApply.prompts[2].body, 'MCP_TEST_UPDATED_BODY');

  // Verify idempotent status query with same requestId.
  const statusReply = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.status',
    expectedPackagePath: packageDir,
    input: { requestId },
  });
  assert.equal(statusReply.isError, false);
  assert.equal(statusReply.payload.result.ok, true);
  assert.equal(statusReply.payload.result.savedRevision, 1);
  assert.equal(statusReply.payload.result.ui.toolbar.appliedRevision, 1);

  // Undo batch edit (revision 1 -> 2) and verify live UI restores starter buttons.
  const undoBatchPreview = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.undo',
    expectedPackagePath: packageDir,
    input: { requestId },
  });
  assert.equal(undoBatchPreview.isError, false);
  assert.equal(undoBatchPreview.payload.result.ok, true);
  assert.equal(undoBatchPreview.payload.result.revision, 1);

  const undoBatchApply = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.apply',
    expectedPackagePath: packageDir,
    input: {
      previewId: undoBatchPreview.payload.result.previewId,
      requestId: undoBatchPreview.payload.result.requestId,
    },
  });
  assert.equal(undoBatchApply.isError, false);
  assert.equal(undoBatchApply.payload.result.ok, true);
  assert.equal(undoBatchApply.payload.result.savedRevision, 2);
  assert.equal(undoBatchApply.payload.result.ui.toolbar.appliedRevision, 2);
  let undoneBatchOCR = null;
  if (mode === 'APP_TOOLBAR_COPY') {
    assert.equal(undoBatchApply.payload.result.ui.toolbar.state, 'visible');
    const cgUndone = inspectWindowBounds(undoBatchApply.payload.result.ui.toolbar.windowId);
    assert.equal(cgUndone.kCGWindowBounds.Height, initialBounds.Height);
    const undoneShot = path.join(recorder.screenshotsDir, '03-toolbar-after-undo.png');
    captureWindowScreenshot(undoBatchApply.payload.result.ui.toolbar.windowId, undoneShot);
    undoneBatchOCR = ocrScreenshot(undoneShot);
    assert.deepEqual(undoneBatchOCR, ['总结', '润色', '下一步']);
  }

  // Verify delete operation shrinks toolbar UI, then undo delete restores it.
  const deletePreview = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.preview',
    expectedPackagePath: packageDir,
    input: {
      expectedRevision: 2,
      operations: [{ op: 'delete', id: starterPrompts[2].id }],
    },
  });
  assert.equal(deletePreview.isError, false);
  assert.equal(deletePreview.payload.result.ok, true);
  const deleteApply = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.apply',
    expectedPackagePath: packageDir,
    input: {
      previewId: deletePreview.payload.result.previewId,
      requestId: deletePreview.payload.result.requestId,
    },
  });
  assert.equal(deleteApply.isError, false);
  assert.equal(deleteApply.payload.result.savedRevision, 3);
  assert.equal(deleteApply.payload.result.ui.toolbar.appliedRevision, 3);
  let deletedOCR = null;
  if (mode === 'APP_TOOLBAR_COPY') {
    const cgDeleted = inspectWindowBounds(deleteApply.payload.result.ui.toolbar.windowId);
    assert.ok(cgDeleted && cgDeleted.kCGWindowBounds.Height < initialBounds.Height, 'toolbar height should shrink after deleting enabled button');
    const deletedShot = path.join(recorder.screenshotsDir, '04-toolbar-after-delete.png');
    captureWindowScreenshot(deleteApply.payload.result.ui.toolbar.windowId, deletedShot);
    deletedOCR = ocrScreenshot(deletedShot);
    assert.deepEqual(deletedOCR, ['总结', '润色']);
  }

  const undoDeletePreview = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.undo',
    expectedPackagePath: packageDir,
    input: { requestId: deletePreview.payload.result.requestId },
  });
  assert.equal(undoDeletePreview.isError, false);
  assert.equal(undoDeletePreview.payload.result.ok, true);
  const undoDeleteApply = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.apply',
    expectedPackagePath: packageDir,
    input: {
      previewId: undoDeletePreview.payload.result.previewId,
      requestId: undoDeletePreview.payload.result.requestId,
    },
  });
  assert.equal(undoDeleteApply.isError, false);
  assert.equal(undoDeleteApply.payload.result.savedRevision, 4);
  assert.equal(undoDeleteApply.payload.result.ui.toolbar.appliedRevision, 4);

  // Stale undo requestId after newer commits must return CONFLICT.
  const staleUndo = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.undo',
    expectedPackagePath: packageDir,
    input: { requestId },
  });
  assert.equal(staleUndo.isError, false);
  assert.equal(staleUndo.payload.result.ok, false);
  assert.equal(staleUndo.payload.result.code, 'CONFLICT');

  let finalOCR = null;
  if (mode === 'APP_TOOLBAR_COPY') {
    const finalShot = path.join(recorder.screenshotsDir, '05-toolbar-restored.png');
    captureWindowScreenshot(undoDeleteApply.payload.result.ui.toolbar.windowId, finalShot);
    finalOCR = ocrScreenshot(finalShot);
    assert.deepEqual(finalOCR, ['总结', '润色', '下一步']);
  }

  const diskAfterUndo = JSON.parse(fs.readFileSync(libraryFile, 'utf8'));
  assert.equal(diskAfterUndo.revision, 4);
  assert.deepEqual(
    diskAfterUndo.prompts.map(p => ({ id: p.id, name: p.name, label: p.label, body: p.body, enabled: p.enabled })),
    starterPrompts.map(p => ({ id: p.id, name: p.name, label: p.label, body: p.body, enabled: p.enabled })),
  );

  // Revoke rw client and verify MCP fails closed.
  const revokedRW = runAppCLI(appBinary, appEnv, [
    'revoke', instanceRef,
    '--package', packageDir,
    '--client', 'mcp-rw-editor',
  ]);
  assert.equal(revokedRW.ok, true);
  const postRevoke = await callMCPTool(rwClient, 'tm_app_automation_call', {
    instanceRef,
    operation: 'prompts.list',
    expectedPackagePath: packageDir,
    input: {},
  });
  assert.equal(postRevoke.isError, true);
  assert.equal(postRevoke.payload.error.code, 'PERMISSION_DENIED');

  const exit = await rwClient.close();
  assert.equal(exit.code, 0);
  assert.deepEqual(rwClient.protocolViolations, []);
  recorder.writeJSON('summary.json', {
    status: 'PASS',
    mode,
    instanceRef,
    initialToolbarWindowId: initialBar.nativeWindowId,
    appliedToolbarWindowId: applyResult.ui.toolbar.windowId,
    restoredToolbarWindowId: undoDeleteApply.payload.result.ui.toolbar.windowId,
    ocr: { initialOCR, appliedOCR, undoneBatchOCR, deletedOCR, finalOCR },
    screenshots: fs.readdirSync(recorder.screenshotsDir).sort(),
  });
});
