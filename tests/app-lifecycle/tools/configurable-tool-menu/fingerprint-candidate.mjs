import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const [input, ...extra] = process.argv.slice(2);
if (!input || !isAbsolute(input) || !input.endsWith('.app') || extra.length) {
  console.error('Usage: node fingerprint-candidate.mjs /absolute/path/OpenDesk.app');
  process.exit(2);
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || command + ' exited with status ' + result.status);
  }
  return result;
}

function sha256(path) {
  if (!lstatSync(path).isFile()) throw new Error('Expected regular file: ' + path);
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function resources(root, relative) {
  const path = join(root, relative);
  if (!lstatSync(path).isDirectory()) throw new Error('Expected resource directory: ' + path);
  return readdirSync(path).sort().flatMap(name => {
    const child = join(relative, name);
    if (lstatSync(join(root, child)).isDirectory()) return resources(root, child);
    return [[child, sha256(join(root, child))]];
  });
}

function signature(bundle) {
  const lines = run('/usr/bin/codesign', ['-d', '--verbose=4', bundle]).stderr.split('\n');
  const cdhash = lines.find(line => line.startsWith('CDHash='))?.slice('CDHash='.length);
  if (!cdhash) throw new Error('No CDHash for ' + bundle);
  return {
    cdhash,
    details: lines.filter(line => /^(Identifier|Format|Authority|Signature|TeamIdentifier|Signed Time)=/.test(line)),
  };
}

try {
  const bundle = realpathSync(input);
  if (!bundle.endsWith('.app')) throw new Error('Candidate does not resolve to an .app');
  const host = 'Contents/Helpers/OpenDesk UI.app';
  const appMode = 'Contents/Resources/AppMode';
  const verify = () => run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  verify();
  const signing = { app: signature(bundle), uiHost: signature(join(bundle, host)) };
  const keys = [
    'Contents/Info.plist',
    'Contents/MacOS/opendesk',
    'Contents/_CodeSignature/CodeResources',
    join(host, 'Contents/Info.plist'),
    join(host, 'Contents/MacOS/opendesk-ui-host'),
    join(host, 'Contents/_CodeSignature/CodeResources'),
  ];
  const fileSha256 = Object.fromEntries([
    ...keys.map(key => [key, sha256(join(bundle, key))]),
    ...resources(bundle, appMode),
  ]);
  const version = Object.fromEntries(['CFBundleIdentifier', 'CFBundleVersion', 'CFBundleShortVersionString'].map(key => [
    key, run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(bundle, 'Contents/Info.plist')]).stdout.trimEnd(),
  ]));
  verify();
  console.log(JSON.stringify({ bundle, version, signing, fileSha256 }, null, 2));
} catch (error) {
  console.error('fingerprint-candidate: ' + error.message);
  process.exitCode = 1;
}
