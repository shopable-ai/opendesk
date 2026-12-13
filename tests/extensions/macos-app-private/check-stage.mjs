import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = join(repo, '.runtime', 'tests', 'macos-app-private');
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const executableMode = file => statSync(file).mode & 0o777;

function checkBundle(root, pin, target) {
  const bundle = join(root, 'native-extensions', pin.id);
  const manifestBytes = readFileSync(join(bundle, 'extension.json'));
  const extension = JSON.parse(manifestBytes);
  assert.equal(extension.id, pin.id);
  assert.equal(extension.version, pin.version);
  assert.equal(sha256(manifestBytes), pin.manifestSha256);
  assert.deepEqual(readdirSync(bundle).sort(), ['extension.json', 'native-ext-go-basic']);
  assert.equal(extension.executable, 'native-ext-go-basic');
  const executable = join(bundle, extension.executable);
  const bytes = readFileSync(executable);
  assert.equal(sha256(bytes), pin.executableSha256);
  assert.equal(executableMode(executable), 0o755);
  assert.equal(pin.target, target);
  assert.equal(bytes.readUInt32LE(0), 0xfeedfacf); // Thin 64-bit Mach-O.
  assert.equal(bytes.readUInt32LE(4), { 'darwin-arm64': 0x0100000c, 'darwin-amd64': 0x01000007 }[target]);
  assert.equal(bytes.readUInt32LE(12), 2); // MH_EXECUTE.
}

function checkApp(root, fixture, target) {
  const manifest = readJSON(join(root, 'opendesk.app.json'));
  assert.equal(manifest.runtime.minVersion, '2.18.0');
  assert.equal(manifest.entry, 'main.js');
  assert.deepEqual(readdirSync(root).sort(), ['main.js', 'native-extensions', 'opendesk.app.json']);
  assert.deepEqual(manifest.nativeExtensions, fixture.pins);
  for (const pin of manifest.nativeExtensions) checkBundle(root, pin, target);
  return manifest;
}

function checkMatrix(file) {
  const matrix = readJSON(file);
  const { apps, negative, runtimeControl, target } = matrix;
  assert.deepEqual(Object.keys(apps), ['v1', 'v2', 'v3', 'a', 'b']);
  assert.deepEqual(Object.keys(negative), [
    'missing', 'changed-executable', 'non-executable', 'wrong-version', 'wrong-target',
    'wrong-manifest-hash', 'wrong-executable-hash',
  ]);
  const manifests = {};
  mkdirSync(scratch, { recursive: true });
  const extracted = mkdtempSync(join(scratch, 'extract-'));
  try {
    for (const [name, fixture] of Object.entries(apps)) {
      manifests[name] = checkApp(fixture.dir, fixture, target);
      const dest = join(extracted, name);
      execFileSync('unzip', ['-q', fixture.zip, '-d', dest]);
      assert.deepEqual(checkApp(dest, fixture, target), manifests[name]);
      assert.deepEqual(readFileSync(join(dest, 'main.js')), readFileSync(join(fixture.dir, 'main.js')));
    }
    const badModeDest = join(extracted, 'non-executable');
    execFileSync('unzip', ['-q', negative['non-executable'].zip, '-d', badModeDest]);
    const [pin] = apps.v1.pins;
    assert.equal(executableMode(join(badModeDest, 'native-extensions', pin.id, 'native-ext-go-basic')), 0o644);
  } finally {
    rmSync(extracted, { recursive: true, force: true });
  }

  const [v1] = apps.v1.pins;
  const [v2] = apps.v2.pins;
  assert.equal(manifests.v1.id, manifests.v2.id);
  assert.equal(manifests.v2.id, manifests.v3.id);
  assert.deepEqual([manifests.v1.version, manifests.v2.version, manifests.v3.version], ['4.0.0', '4.1.0', '4.2.0']);
  assert.equal(v1.id, v2.id);
  for (const key of ['version', 'manifestSha256', 'executableSha256']) assert.notEqual(v1[key], v2[key]);
  assert.equal(apps.v3.pins.length, 2);
  assert.deepEqual(apps.v3.pins[0], v2);
  assert.notEqual(apps.v3.pins[1].id, v2.id);

  const [a] = apps.a.pins;
  const [b] = apps.b.pins;
  const control = runtimeControl.pin;
  assert.notEqual(manifests.a.id, manifests.b.id);
  assert.deepEqual([b.id, control.id, b.version, control.version], [a.id, a.id, a.version, a.version]);
  assert.equal(a.manifestSha256, b.manifestSha256);
  assert.equal(new Set([a.executableSha256, b.executableSha256, control.executableSha256]).size, 3);
  checkBundle(runtimeControl.dir, control, target);
  console.log('MACOS_NATIVE_PROBE_STAGE_OK ' + target);
}

const files = process.argv.slice(2);
assert.ok(files.length, 'Pass one or more staged fixtures.json paths');
for (const file of files) checkMatrix(file);
