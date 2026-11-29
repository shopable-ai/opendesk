'use strict';

// Offline comparison: no app launch, desktop input, clipboard, or user library.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const read = file => fs.readFileSync(file, 'utf8');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

function replaceOnce(source, from, to) {
  const parts = source.split(from);
  assert.equal(parts.length, 2, 'Fixture seam changed: ' + from);
  return parts.join(to);
}

function loadFixture(name, boundary, wrap, exported, bindings) {
  const file = path.join(root, 'tests/custom-ui', name);
  const split = read(file).split(boundary);
  assert.equal(split.length, 2, 'Fixture boundary changed: ' + name);
  const fn = vm.compileFunction(wrap(split[0]) + '\nreturn ' + exported + ';',
    ['require', '__dirname', ...Object.keys(bindings)], { filename: file });
  return fn(createRequire(file), path.dirname(file), ...Object.values(bindings));
}

async function run() {
  const [handoffPath, ...extra] = process.argv.slice(2);
  assert.ok(handoffPath && path.isAbsolute(handoffPath) && !extra.length,
    'Pass the absolute path to a frozen js-candidate.json');
  const handoffSha256 = sha(handoffPath);
  const handoff = JSON.parse(read(handoffPath));
  const expected = handoff.bundle.fingerprint;
  assert.equal(sha(expected.path), expected.sha256, 'Handoff fingerprint changed');
  const fingerprint = () => JSON.parse(execFileSync(process.execPath,
    [path.join(__dirname, 'fingerprint-candidate.mjs'), handoff.bundle.path], { encoding: 'utf8' }));
  const before = fingerprint();
  assert.deepEqual(before, JSON.parse(read(expected.path)), 'Candidate no longer matches handoff');
  const resources = path.join(before.bundle, 'Contents/Resources/AppMode/tools/prompt-shortcuts');
  const evidenceRoot = path.join(root, '.runtime/tests/configurable-tool-menu');
  fs.mkdirSync(evidenceRoot, { recursive: true });
  const runDir = fs.mkdtempSync(path.join(evidenceRoot, 'placement-offline.'));
  const fixtureRun = path.join(runDir, 'synthetic');
  fs.mkdirSync(fixtureRun);
  write(path.join(runDir, 'candidate-fingerprint.json'), before);
  const receipt = { scope: 'offline VM; no native gesture, target detection or UI qualification',
    handoffPath, handoffSha256, bundleMode: handoff.bundle.mode, cases: {} };

  try {
    // Reuse only the fixtures, without registering their test suites. Wrap the
    // test adapters to use frozen resources and expose the registered callback.
    const { harness, codex, library } = loadFixture('codex-prompt-shortcuts.test.cjs', 'const model = harness();', source => {
      source = replaceOnce(source, "const toolPath = path.resolve(__dirname, '../../examples/custom-ui/codex-prompt-shortcuts/tool.js');",
        "const toolPath = path.join(resources, 'tool.js');");
      source = replaceOnce(source, "path.join(path.dirname(toolPath), 'message-demo.json')", 'demoFixture');
      source = replaceOnce(source, 'const panel = { spec, state,',
        'const panel = { spec, state, emitNative: (type, payload) => emit(listeners, type, payload),');
      return replaceOnce(source, '    useRealInsertion(){', '    setInput(input){context.Execution.input=input;},\n    useRealInsertion(){');
    }, '{ harness, codex, library }', { resources, demoFixture: path.join(root,
      'examples/custom-ui/codex-prompt-shortcuts/message-demo.json') });
    const storageFixture = loadFixture('codex-prompt-storage.test.cjs', '\nconst code=value=>', source => {
      source = replaceOnce(source, "const scripts=path.join(repo,'examples/custom-ui/codex-prompt-shortcuts');", 'const scripts=resources;');
      return replaceOnce(source, "const run=fs.mkdtempSync((fs.mkdirSync(path.join(repo,'.runtime/tests/codex-prompt-storage'),{recursive:true}),\n  path.join(repo,'.runtime/tests/codex-prompt-storage/node-')));", 'const run=fixtureRun;');
    }, 'fixture', { resources, fixtureRun });

    const old = library();
    const codexPathKey = JSON.stringify(['codex', 'path', codex().exePath]);
    const otherKey = JSON.stringify(['opencode', 'bundleId', 'ai.opencode.desktop']);
    old.settings = { appBundleId: '', offsetX: 21, offsetY: -10, positions: {
      [codexPathKey]: { offsetX: 75, offsetY: 22 }, [otherKey]: { offsetX: 12, offsetY: -8 },
    } };
    const scope = { pid: codex().pid, exePath: codex().exePath, profile: 'codex' };
    const start = async ({ managed, input, configured, environment, initial = old, newWindow }) => {
      const config = '/synthetic/targets.json';
      const h = await harness(clone(initial), null, undefined, undefined, { ...environment,
        ...(configured ? { OPENDESK_SHORTCUTS_TARGET_CONFIG: config } : {}),
      }, { hostManaged: managed });
      if (newWindow) {
        h.env.active = newWindow;
        h.env.group.pids = [newWindow.pid];
        h.env.group.instances = [{ pid: newWindow.pid }];
      }
      if (input) h.setInput(input);
      if (configured) h.files.set(config, JSON.stringify({ schemaVersion: 1, scope: configured }));
      const scopedReads = [];
      h.hooks.scoped = async query => {
        scopedReads.push(query);
        assert.equal(query.exePath, h.env.active.exePath);
        assert.equal(query.pid, h.env.active.pid);
        return clone(h.env.active);
      };
      await h.api.main();
      const bar = h.api.bar();
      assert.ok(bar?.state.visible);
      assert.equal(bar.spec.options.draggable, true);
      assert.equal(bar.spec.options.orientation, 'vertical');
      assert.equal(h.panels.length, 1);
      assert.deepEqual([h.calls.copies.length, h.calls.inserts.length, h.calls.writes.length], [0, 0, 0]);
      assert.ok(!h.calls.logs.some(line => line.startsWith('CODEX_SHORTCUT_ERROR=')), h.calls.logs.join('\n'));
      return { h, bar, scopedReads };
    };
    const cli = await start({ managed: false, input: { scope } });
    const menu = await start({ managed: true, input: { scope } });
    const configured = await start({ managed: true, configured: scope });
    assert.ok(cli.scopedReads.length > 0 && configured.scopedReads.length > 0);
    assert.equal(menu.scopedReads.length, 0);
    assert.ok(menu.h.calls.appGets.some(query => query.bundleId === 'com.openai.codex'));
    assert.deepEqual(configured.bar.state.bounds, cli.bar.state.bounds);
    assert.equal(cli.bar.state.bounds.x - menu.bar.state.bounds.x, 54);
    assert.equal(cli.bar.state.bounds.y - menu.bar.state.bounds.y, 32);
    receipt.cases.targetIdentity = { cliInputPath: clone(cli.bar.state.bounds), menuDefaultBundle: clone(menu.bar.state.bounds),
      menuConfiguredPath: clone(configured.bar.state.bounds), oldSettings: old.settings };

    const baseline = clone(menu.bar.state.bounds);
    const newWindow = { ...codex(), id: 'mac:202:502', pid: 202, handle: 502 };
    for (const [dx, dy] of [[60, 29], [0, 0]]) {
      const changed = { ...baseline, x: baseline.x + dx, y: baseline.y + dy };
      Object.assign(menu.bar.state.bounds, changed);
      await menu.bar.emitNative('move', { bounds: clone(changed) });
      await tick();
      const timers = [...menu.h.timerDelays].filter(([, delay]) => delay === 160);
      assert.equal(timers.length, 1, 'Registered move callback must schedule exactly one save');
      const [[id]] = timers;
      const commit = menu.h.timers.get(id);
      menu.h.timerDelays.delete(id);
      menu.h.timers.delete(id);
      commit();
      await tick();
      await menu.h.api.sync();
      assert.deepEqual(menu.bar.state.bounds, changed);
      assert.deepEqual(menu.h.disk().settings, { ...old.settings, offsetX: 21 + dx, offsetY: -10 + dy });
      const restart = await start({ managed: true, initial: menu.h.disk(), newWindow });
      assert.deepEqual(restart.bar.state.bounds, changed);
      (receipt.cases.deliveredMove ??= []).push({ bounds: clone(changed), settings: menu.h.disk().settings,
        reopenedWithChangedPid: restart.h.env.active.pid, reopenedBounds: clone(restart.bar.state.bounds) });
    }
    assert.equal(menu.h.disk().revision, old.revision + 2);

    const f = storageFixture();
    const legacy = path.join(f.legacy(f.cwd), 'library.json');
    const original = f.put(legacy, JSON.stringify(old));
    const appData = path.join(f.root, 'app-data');
    const overridden = await start({ managed: true, environment: { OPENDESK_APP_DATA_DIR: appData } });
    const installed = f.context({ script: resources });
    const menuFirst = await f.initialize(menu.h.calls.storageOptions, installed);
    assert.equal(menuFirst.status, 'created');
    assert.equal(menuFirst.data.prompts.length, 0);
    const stable = menuFirst.file;
    menuFirst.sessionLease.close();
    const cliImport = await f.initialize(cli.h.calls.storageOptions);
    assert.equal(cliImport.file, stable);
    assert.deepEqual(clone(cliImport.data.settings), old.settings);
    cliImport.sessionLease.close();
    const menuAfter = await f.initialize(menu.h.calls.storageOptions, installed);
    assert.deepEqual(clone(menuAfter.data.settings), old.settings);
    assert.equal(read(menuAfter.file), original);
    menuAfter.sessionLease.close();
    const separated = await f.initialize(overridden.h.calls.storageOptions, installed);
    assert.equal(separated.status, 'created');
    assert.equal(separated.data.prompts.length, 0);
    assert.notEqual(separated.file, stable);
    separated.sessionLease.close();
    assert.equal(read(legacy), original);
    receipt.cases.storage = { legacy, stable, menuFirst: menuFirst.status, cli: cliImport.status,
      menuAfterCLI: menuAfter.status, appDataOverride: separated.file, legacyUnchanged: true,
      importedBytesMatchLegacy: true, retained: old.settings };

    assert.deepEqual(fingerprint(), before, 'Candidate drifted during the comparison');
    assert.equal(sha(handoffPath), handoffSha256, 'Handoff drifted during the comparison');
    receipt.status = 'observed';
  } catch (error) {
    receipt.status = 'failed';
    receipt.error = String(error.stack || error);
    process.exitCode = 1;
  }
  const file = path.join(runDir, 'comparison.json');
  write(file, receipt);
  console.log(file);
  if (receipt.error) console.error(receipt.error);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
