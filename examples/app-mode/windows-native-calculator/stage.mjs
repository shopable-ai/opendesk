import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const source = fileURLToPath(new URL('.', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const extensionSource = join(repo, 'examples', 'native-extensions', 'go-basic');
const outputRoot = join(repo, '.runtime', 'examples', 'windows-native-calculator');
const executableName = 'native-ext-go-basic.exe';

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

function stage() {
  const { values } = parseArgs({ options: {
    name: { type: 'string' },
    'app-id': { type: 'string' },
    evidence: { type: 'boolean', default: false },
    probe: { type: 'boolean', default: false },
  } });
  const name = values.name ?? (values.probe ? 'probe' : 'dev');
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name) || /^(?:con|prn|aux|nul|(?:com|lpt)[1-9])$/.test(name)) {
    throw new Error('--name must be a portable lowercase directory name (up to 40 characters)');
  }
  const appId = values['app-id'] ?? (values.probe
    ? 'com.opendesk.example.windows-native-probe'
    : 'com.opendesk.example.windows-native-calculator');
  const segments = appId.split('.');
  if (appId.length > 255 || segments.length < 2 || !/^[a-z]/.test(appId) ||
      !segments.every(segment => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(segment))) {
    throw new Error('--app-id must be a lowercase reverse-DNS identifier');
  }
  const extension = JSON.parse(readFileSync(join(extensionSource, 'extension.json'), 'utf8'));
  const output = join(outputRoot, name);
  mkdirSync(outputRoot, { recursive: true });
  mkdirSync(output); // Claim a new output. Existing packages may be running.
  try {
    const bundle = join(output, 'native-extensions', extension.id);
    mkdirSync(bundle, { recursive: true });
    const executable = join(bundle, executableName);
    const buildArgs = ['build', '-trimpath', '-buildvcs=false'];
    // Distinct probe builds make the selected A/B artifact observable without changing hello.
    if (values.probe) buildArgs.push('-ldflags=-buildid=opendesk-native-probe-' + name);
    buildArgs.push('-o', executable, '.');
    const build = spawnSync('go', buildArgs, {
      cwd: extensionSource,
      env: {
        ...process.env, GOOS: 'windows', GOARCH: 'amd64', GOAMD64: 'v1', CGO_ENABLED: '0',
        GOFLAGS: '', GOTOOLCHAIN: 'local', GOPROXY: 'off', GOSUMDB: 'off', GOWORK: 'off',
      },
      stdio: 'inherit',
      timeout: 120_000,
    });
    if (build.error) throw build.error;
    if (build.status !== 0) throw new Error('go-basic build failed (' + (build.signal || build.status) + ')');

    const extensionManifest = join(bundle, 'extension.json');
    writeJSON(extensionManifest, { ...extension, executable: executableName });
    const entry = values.probe ? 'probe.js' : 'main.js';
    copyFileSync(join(source, entry), join(output, entry));
    let pageSha256;
    if (!values.probe) {
      copyFileSync(join(source, 'calculator.html'), join(output, 'calculator.html'));
      pageSha256 = sha256(join(output, 'calculator.html'));
      writeJSON(join(output, 'demo-config.json'), { pageSha256, evidence: values.evidence });
    }
    const dependency = {
      id: extension.id,
      version: extension.version,
      target: 'windows-amd64',
      manifestSha256: sha256(extensionManifest),
      executableSha256: sha256(executable),
    };
    writeJSON(join(output, 'opendesk.app.json'), {
      schemaVersion: 1,
      id: appId,
      version: '1.0.0',
      name: values.probe ? 'Windows App Native Extension Probe' : 'Windows Native Calculator',
      runtime: { minVersion: '2.17.0' },
      entry,
      window: { mainId: 'main', closeBehavior: 'quit' },
      ...(values.probe ? {} : {
        singleInstance: true,
        capabilities: ['custom-ui'],
      }),
      nativeExtensions: [dependency],
    });
    console.log(JSON.stringify({ package: output, appId, pageSha256, extension: dependency }, null, 2));
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}

try {
  stage();
} catch (error) {
  console.error('Could not stage Windows Native Calculator: ' + error.message);
  process.exitCode = 1;
}
