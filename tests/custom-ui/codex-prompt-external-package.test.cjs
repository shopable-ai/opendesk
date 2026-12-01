'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

test('linked macOS ZIP preserves the App Mode runtime dependency closure', {
  skip: process.platform !== 'darwin', timeout: 15000,
}, () => {
  const repo = path.resolve(__dirname, '../..');
  const source = path.join(repo, 'apps/codex-prompt-shortcuts');
  const zip = execFileSync('/bin/bash', ['scripts/package_prompt_shortcuts_macos.sh', '--linked-app'],
    { cwd: repo, encoding: 'utf8' }).trim();
  const root = 'OpenDesk-Prompt-Shortcuts';
  const members = execFileSync('/usr/bin/unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n');
  const expected = ['opendesk.app.json', 'app-mode.js', 'app-settings.js', 'browser-library.js', 'external.js',
    'insert.js', 'lock.js', 'main.js', 'manager-window.js', 'presentation.js', 'preview.js', 'recovery.js',
    'storage.js', 'targets.js', 'tool.js', 'voice-buffer-client.js', 'assets/manager.html', 'assets/opendesk-logo.png',
    'assets/tray.ico', 'assets/prompt-shortcuts-template.png'];
  assert.deepEqual(members, expected.map(file => root + '/' + file));
  for (const file of expected) {
    assert.deepEqual(execFileSync('/usr/bin/unzip', ['-p', zip, root + '/' + file]),
      fs.readFileSync(path.join(source, file)), file);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'opendesk.app.json'), 'utf8'));
  assert.equal(path.basename(zip), root + '-' + manifest.version + '.zip');
});

test('external macOS ZIP includes only runtime files and protects the running session', {
  skip: process.platform !== 'darwin', timeout: 15000,
}, async t => {
  const repo = path.resolve(__dirname, '../..');
  const build = () => execFileSync('/bin/bash', ['scripts/package_prompt_shortcuts_macos.sh'],
    { cwd: repo, encoding: 'utf8' }).trim();
  const zip = build();
  assert.deepEqual(fs.readFileSync(zip), fs.readFileSync(build()));
  const expected = ['INSTALL.zh-CN.md', 'assets/manager.html', 'assets/opendesk-logo.png', 'external.js',
    'insert.js', 'launch.sh', 'lock.js', 'manager-window.js', 'presentation.js', 'recovery.js', 'storage.js',
    'targets.js', 'tool.js'];
  const root = 'OpenDesk-Prompt-Shortcuts';
  const members = execFileSync('/usr/bin/unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(members, expected.map(file => root + '/' + file));
  const isolated = path.join(path.dirname(zip), 'fresh download');
  fs.mkdirSync(isolated);
  execFileSync('/usr/bin/unzip', ['-q', zip, '-d', isolated]);
  const bundle = path.join(isolated, root);
  const sha = createHash('sha256').update(fs.readFileSync(path.join(bundle, 'assets/manager.html'))).digest('hex');
  assert.ok(fs.readFileSync(path.join(bundle, 'manager-window.js'), 'utf8').includes("'" + sha + "'"));

  // A stub makes the handoff observable without opening a UI or touching the user's library.
  const fakeRuntime = path.join(isolated, 'Test Runtime');
  fs.writeFileSync(fakeRuntime, ['#!/bin/bash', 'printf "%s\\n" "$PWD" "$@"',
    '[[ $KEEP_TEST_RUNTIME != 1 ]] || read -r _', ''].join('\n'), { mode: 0o755 });
  const library = path.join(isolated, 'isolated library');
  const env = { ...process.env, OPENDESK_PROMPT_SHORTCUTS_RUNTIME: fakeRuntime,
    OPENDESK_SHORTCUTS_LIBRARY_DIR: library, KEEP_TEST_RUNTIME: '0' };
  const launch = ['/bin/bash', ['./launch.sh']];
  const child = spawn(...launch, { cwd: bundle, env: { ...env, KEEP_TEST_RUNTIME: '1' } });
  const closed = once(child, 'close');
  t.after(async () => { child.stdin.end(); await closed; });
  let output = '';
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    output += chunk;
    if (output.includes('-timeout\n0\n')) break;
  }
  assert.deepEqual(output.trim().split('\n'), [bundle, '-ui', '-script', path.join(bundle, 'external.js'),
    '-console-mode', 'script', '-timeout', '0']);
  const duplicate = spawnSync(...launch, { cwd: bundle, env, encoding: 'utf8', timeout: 4000 });
  assert.equal(duplicate.status, 75, duplicate.stderr);
  assert.match(duplicate.stderr, /已在运行/);
  assert.equal(duplicate.stdout, '');
  assert.equal(child.exitCode, null);
  child.stdin.end('quit\n');
  assert.deepEqual(await closed, [0, null]);
  assert.ok(fs.existsSync(path.join(library, 'launcher.lock')));
  assert.equal(spawnSync(...launch, { cwd: bundle, env, timeout: 4000 }).status, 0);
});
