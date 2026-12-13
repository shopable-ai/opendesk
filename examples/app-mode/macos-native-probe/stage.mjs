import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs';
import { machine } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const demoDir = fileURLToPath(new URL('.', import.meta.url));
const sourceDir = join(demoDir, 'native-extensions', 'com.example.go-basic');
const stagesDir = resolve('.runtime', 'examples', 'macos-native-probe');
const appTemplate = JSON.parse(readFileSync(join(demoDir, 'app-manifest.json'), 'utf8'));

const { values: options } = parseArgs({ options: {
  target: { type: 'string' },
  run: { type: 'string' },
  evidence: { type: 'boolean' },
  'marker-dir': { type: 'string' },
  'cli-regression': { type: 'boolean' },
  'release-dir': { type: 'string' },
} });

const machineArch = { arm64: 'arm64', aarch64: 'arm64', x86_64: 'amd64' }[machine()];
const target = options.target ?? 'darwin-' + machineArch;
if (!['darwin-arm64', 'darwin-amd64'].includes(target)) {
  throw new Error('--target must be darwin-arm64 or darwin-amd64');
}
if (options.run !== undefined && !/^[a-z][a-z0-9-]{0,39}$/.test(options.run)) {
  throw new Error('--run must be a lowercase directory suffix (up to 40 characters)');
}
if (options['marker-dir'] !== undefined && (!options.evidence || !isAbsolute(options['marker-dir']))) {
  throw new Error('--marker-dir requires --evidence and an absolute path to a new directory');
}
if (options['cli-regression'] && !options.evidence) {
  throw new Error('--cli-regression requires --evidence');
}
const releaseDir = options['release-dir'];
if (releaseDir !== undefined && (!isAbsolute(releaseDir) || options.run || options.evidence)) {
  throw new Error('--release-dir requires an absolute path to a new directory, without --run or --evidence');
}

const output = releaseDir ?? join(stagesDir, options.run ? target + '-' + options.run : target);
const work = join(output, '.build');
const buildRoot = join(work, 'extensions');
const markerRoot = options.evidence ? resolve(options['marker-dir'] ?? join(output, 'markers')) : null;
const interactive = !options['cli-regression'];
const extensionTemplate = JSON.parse(readFileSync(join(sourceDir, 'extension.json'), 'utf8'));
const executableName = extensionTemplate.executable;
const mainPath = join(demoDir, appTemplate.entry);
const controlSource = readFileSync(join(demoDir, 'control.js'), 'utf8');
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

function run(command, args, options) {
  const result = spawnSync(command, args, { ...options, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' failed (' + (result.signal ?? result.status) + ')');
}

function launchOverlay(label, markerFile) {
  const sourcePath = join(sourceDir, 'opendesk_probe_witness.go');
  const replacementPath = join(work, label + '-witness.go');
  const template = readFileSync(join(demoDir, 'process-witness.go.tmpl'), 'utf8');
  const evidenceSource = template.replace(/__MARKER_FILE__|__FIXTURE__/g,
    placeholder => JSON.stringify(placeholder === '__MARKER_FILE__' ? markerFile : label));
  writeFileSync(replacementPath, evidenceSource);
  const overlay = join(work, label + '-overlay.json');
  writeJSON(overlay, { Replace: { [sourcePath]: replacementPath } });
  return overlay;
}

function buildExtension(label, version, extension = extensionTemplate) {
  const dir = join(buildRoot, label);
  mkdirSync(dir);
  const binary = join(dir, executableName);
  const marker = markerRoot ? join(markerRoot, 'process', label + '.ndjson') : null;
  const buildArgs = ['build', '-trimpath', '-buildvcs=false', '-ldflags=-buildid=opendesk-macos-native-probe-' + label, '-o', binary];
  if (marker) buildArgs.push('-overlay', launchOverlay(label, marker));
  run(process.env.GO || 'go', [...buildArgs, '.'], {
    cwd: sourceDir,
    env: {
      ...process.env,
      GOOS: 'darwin', GOARCH: target.slice('darwin-'.length), CGO_ENABLED: '0',
      GOENV: 'off', GOFLAGS: '', GOWORK: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off', GOSUMDB: 'off',
    },
  });
  chmodSync(binary, 0o755);
  const publisher = releaseDir && process.env.NATIVE_PROBE_SIGN_IDENTITY;
  if (publisher) {
    const sign = ['--force', '--sign', publisher, '--options', 'runtime', '--timestamp'];
    if (process.env.NATIVE_PROBE_SIGN_KEYCHAIN) sign.push('--keychain', process.env.NATIVE_PROBE_SIGN_KEYCHAIN);
    run('/usr/bin/codesign', [...sign, binary]);
  } else if (process.platform === 'darwin' && target === 'darwin-amd64') {
    // Go ad-hoc signs Mach-O on arm64. Sign Intel binaries before pinning them too.
    run('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', binary]);
  }
  if (releaseDir) run('/usr/bin/codesign', ['--verify', '--strict', binary]);
  const manifestFile = join(dir, 'extension.json');
  writeJSON(manifestFile, { ...extension, version });
  const pin = {
    id: extension.id,
    version,
    target,
    manifestSha256: sha256(manifestFile),
    executableSha256: sha256(binary),
  };
  return { dir, binary, pin, marker };
}

function placeBundle(extension, pkg) {
  cpSync(extension.dir, join(pkg, 'native-extensions', extension.pin.id), { recursive: true, errorOnExist: true, force: false });
}

function writeEntry(dir, name) {
  const entryPath = join(dir, appTemplate.entry);
  if (!markerRoot) {
    copyFileSync(mainPath, entryPath);
    return null;
  }
  const entryMarkerDir = join(markerRoot, 'entry', name);
  writeFileSync(entryPath,
    'const probeMarker = ' + JSON.stringify(entryMarkerDir) + ';\n' +
    'const probeInteractive = ' + interactive + ';\n' + readFileSync(mainPath, 'utf8'));
  return entryMarkerDir;
}

function archive(dir, extensions) {
  const zip = dir + '.zip';
  if (releaseDir) {
    const files = ['opendesk.app.json', appTemplate.entry];
    for (const { pin } of extensions) {
      files.push(join('native-extensions', pin.id, 'extension.json'), join('native-extensions', pin.id, executableName));
    }
    const timestamp = new Date('2000-01-01T00:00:00Z');
    for (const file of files) utimesSync(join(dir, file), timestamp, timestamp);
    run('/usr/bin/zip', ['-q', '-X', zip, ...files], { cwd: dir, env: { ...process.env, TZ: 'UTC' } });
  } else {
    run('zip', ['-q', '-X', '-r', zip, '.'], { cwd: dir });
  }
  return zip;
}

function markers(...extensions) {
  return extensions.map(extension => extension.marker).filter(Boolean);
}

function stageApp(name, id, version, extensions) {
  const dir = join(output, name);
  mkdirSync(dir);
  const pins = extensions.map(extension => extension.pin);
  writeJSON(join(dir, 'opendesk.app.json'), {
    ...appTemplate,
    id,
    version,
    nativeExtensions: pins,
  });
  const entryMarkerDir = writeEntry(dir, name);
  for (const extension of extensions) placeBundle(extension, dir);
  return { dir, zip: archive(dir, extensions), entryMarkerDir, processMarkers: markers(...extensions), pins };
}

function stageNegatives(v1, first, other, control) {
  const negativeRoot = join(output, 'negative');
  mkdirSync(negativeRoot);
  const cases = {
    missing: ({ bundle }) => rmSync(bundle, { recursive: true }),
    'changed-executable': ({ binary }) => copyFileSync(other.binary, binary),
    'non-executable': ({ binary }) => chmodSync(binary, 0o644),
    'wrong-version': ({ pin }) => { pin.version = '9.0.0'; },
    'wrong-target': ({ pin }) => { pin.target = target === 'darwin-arm64' ? 'darwin-amd64' : 'darwin-arm64'; },
    'wrong-manifest-hash': ({ pin }) => { pin.manifestSha256 = '0'.repeat(64); },
    'wrong-executable-hash': ({ pin }) => { pin.executableSha256 = '0'.repeat(64); },
  };
  const negatives = {};
  for (const [name, mutate] of Object.entries(cases)) {
    const dir = join(negativeRoot, name);
    cpSync(v1.dir, dir, { recursive: true, errorOnExist: true, force: false });
    const entryMarkerDir = writeEntry(dir, name);
    const appManifest = join(dir, 'opendesk.app.json');
    const manifest = JSON.parse(readFileSync(appManifest, 'utf8'));
    const pin = manifest.nativeExtensions[0];
    const bundle = join(dir, 'native-extensions', pin.id);
    mutate({ pin, bundle, binary: join(bundle, executableName) });
    writeJSON(appManifest, manifest);
    const processMarkers = name === 'changed-executable' ? markers(other, control) : markers(first, control);
    negatives[name] = { dir, zip: archive(dir), entryMarkerDir, processMarkers };
  }
  return negatives;
}

function stage() {
  if (!releaseDir) mkdirSync(stagesDir, { recursive: true });
  mkdirSync(output); // Each staging run owns a new directory.
  let createdMarkerRoot = false;
  try {
    mkdirSync(buildRoot, { recursive: true });
    if (markerRoot) {
      mkdirSync(markerRoot, { mode: 0o700 });
      createdMarkerRoot = true;
      mkdirSync(join(markerRoot, 'process'), { mode: 0o700 });
      mkdirSync(join(markerRoot, 'entry'), { mode: 0o700 });
    }

    const first = buildExtension('v1', extensionTemplate.version);
    const { id, version } = appTemplate;
    if (releaseDir) {
      stageApp('Native-Probe', id, version, [first]);
      rmSync(work, { recursive: true });
      return;
    }
    const second = buildExtension('v2', '0.2.0');
    const extra = buildExtension('v3-extra', '0.1.0', {
      ...extensionTemplate,
      id: 'com.example.go-basic-extra',
      javascript: { namespace: 'goBasicExtra' },
    });
    const a = buildExtension('a', '0.1.0');
    const b = buildExtension('b', '0.1.0');
    const control = buildExtension('runtime-control', '0.1.0');

    const apps = {
      v1: stageApp('v1', id, version, [first]),
      v2: stageApp('v2', id, '4.1.0', [second]),
      v3: stageApp('v3', id, '4.2.0', [second, extra]),
      a: stageApp('a', id + '-a', version, [a]),
      b: stageApp('b', id + '-b', version, [b]),
    };
    const negative = stageNegatives(apps.v1, first, b, control);
    const controlDir = join(output, 'runtime-control');
    const runtimeScript = join(controlDir, 'check.js');
    const noPrivateScript = join(output, 'no-private.js');
    placeBundle(control, controlDir);
    writeFileSync(runtimeScript, 'const runtimePin = ' + JSON.stringify(control.pin) + ';\n' + controlSource);
    writeFileSync(noPrivateScript, 'const runtimePin = null;\n' + controlSource);

    writeJSON(join(output, 'fixtures.json'), {
      target,
      runtimeMinVersion: appTemplate.runtime.minVersion,
      markerRoot,
      interactive,
      apps,
      negative,
      runtimeControl: { dir: controlDir, script: runtimeScript, pin: control.pin, processMarkers: markers(control) },
      noPrivateScript,
    });
    rmSync(work, { recursive: true });
    console.log(join(output, 'fixtures.json'));
  } catch (error) {
    if (createdMarkerRoot) rmSync(markerRoot, { recursive: true, force: true });
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}

stage();
