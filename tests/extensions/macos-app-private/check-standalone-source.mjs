import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
} from 'node:fs';
import { machine } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const source = join(repo, 'examples', 'app-mode', 'macos-native-probe');
const scratch = join(repo, '.runtime', 'tests', 'macos-app-private');
const checkStage = fileURLToPath(new URL('./check-stage.mjs', import.meta.url));
const run = 'standalone-source';

mkdirSync(scratch, { recursive: true });
const fixture = mkdtempSync(join(scratch, 'standalone source '));
const app = join(fixture, 'Native Probe');
try {
  cpSync(source, app, {
    recursive: true,
    filter: path => {
      if (['.runtime', '.DS_Store'].includes(basename(path))) return false;
      assert.ok(!lstatSync(path).isSymbolicLink(), 'Standalone source must not link to ' + path);
      return true;
    },
  });

  const bundle = join('native-extensions', 'com.example.go-basic');
  const { executable } = JSON.parse(readFileSync(join(app, bundle, 'extension.json'), 'utf8'));
  const assertSourceOnly = () => {
    assert.ok(!existsSync(join(app, 'opendesk.app.json')), 'Source contains a staged App manifest');
    assert.ok(!existsSync(join(app, bundle, executable)), 'Source contains a staged executable');
  };
  assertSourceOnly();
  assert.ok(!existsSync(join(app, '.runtime')), 'Copied preexisting staging output');

  // The copied module must contribute code to the package, even with a warm Go cache.
  const sentinel = 'OpenDesk standalone source build ' + basename(fixture);
  appendFileSync(join(app, bundle, 'main.go'), '\nfunc init() { println(' + JSON.stringify(sentinel) + ') }\n');

  const hostTarget = { arm64: 'darwin-arm64', x86_64: 'darwin-amd64' }[machine()];
  for (const target of ['darwin-arm64', 'darwin-amd64']) {
    const output = join(app, '.runtime', 'examples', 'macos-native-probe', target + '-' + run);
    const index = execFileSync(process.execPath, [
      'stage.mjs', '--target', target, '--run', run,
    ], { cwd: app, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
    assert.equal(index, join(output, 'fixtures.json'));
    assertSourceOnly();

    execFileSync(process.execPath, [checkStage, index], { stdio: 'inherit' });
    const fixtures = JSON.parse(readFileSync(index, 'utf8'));
    assert.equal(fixtures.interactive, true);
    assert.equal(fixtures.markerRoot, null);
    assert.deepEqual(readFileSync(join(output, 'v1', 'main.js')), readFileSync(join(app, 'main.js')));
    const binary = join(output, 'v1', bundle, executable);
    assert.ok(readFileSync(binary).includes(Buffer.from(sentinel)), 'Staged executable omitted the copied Go source edit');

    if (process.platform === 'darwin') {
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', binary]);
      if (target === hostTarget) {
        const request = { protocol: 'opendesk-native-extension', version: 1, id: 'check-add', method: 'add' };
        const add = params => JSON.parse(execFileSync(binary, {
          input: JSON.stringify({ ...request, params }), stdio: ['pipe', 'pipe', 'pipe'],
        }));
        assert.deepEqual(add({ a: 0, b: 22 }).result, { value: 22 });
        for (const params of [{ a: null, b: 22 }, { a: 22, b: null }]) {
          const reply = add(params);
          assert.equal(reply.ok, false);
          assert.equal(reply.error.code, 'invalid_params');
        }
      }
    }
    console.log('MACOS_NATIVE_PROBE_STANDALONE_SOURCE_OK ' + target);
  }
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
