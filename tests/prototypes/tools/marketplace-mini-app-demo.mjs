import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {copyFile, mkdir, mkdtemp, readFile, rmdir, unlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {startMarketplaceStaticServer} from './marketplace-local-server.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const FIXTURE = path.join(ROOT, 'tests/prototypes/fixtures/marketplace-mini-app');
const RUNS = path.join(ROOT, '.runtime/tests/marketplace');
const HOST = '127.0.0.1';
const SCHEME = 'opendesk-mini-app-demo';
const BUNDLE_ID = 'com.opendesk.cli.mini-app-demo';
const BUNDLE_NAME = 'OpenDesk Mini App Demo.app';
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const USAGE = 'From the repository root: node tests/prototypes/tools/marketplace-mini-app-demo.mjs [--serve-only]';

async function prepareTLS(runDir, caPath) {
  const certDir = path.join(runDir, 'tls');
  await mkdir(certDir, {mode: 0o700});
  await writeFile(path.join(certDir, 'openssl.cnf'), [
    '[req]', 'distinguished_name = subject', '[subject]', 'CN = Common Name',
    '[ca_ext]', 'basicConstraints = critical, CA:TRUE, pathlen:0', 'keyUsage = critical, keyCertSign, cRLSign',
    '[server_ext]', 'basicConstraints = critical, CA:FALSE', 'keyUsage = critical, digitalSignature, keyEncipherment',
    'extendedKeyUsage = serverAuth', 'subjectAltName = IP:127.0.0.1', '',
  ].join('\n'));
  const openssl = args => execFileSync('openssl', args, {cwd: certDir, stdio: ['ignore', 'ignore', 'pipe']});
  try {
    openssl(['req', '-config', 'openssl.cnf', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256',
      '-days', '2', '-extensions', 'ca_ext', '-keyout', 'ca.key', '-out', caPath, '-subj', '/CN=OpenDesk Marketplace Demo']);
    openssl(['req', '-config', 'openssl.cnf', '-new', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=127.0.0.1']);
    openssl(['x509', '-req', '-in', 'server.csr', '-CA', caPath, '-CAkey', 'ca.key', '-CAcreateserial',
      '-CAserial', 'ca.srl', '-out', 'server.pem', '-days', '2', '-sha256', '-extfile', 'openssl.cnf', '-extensions', 'server_ext']);
    const [key, cert] = await Promise.all(['server.key', 'server.pem'].map(file => readFile(path.join(certDir, file))));
    return {key, cert};
  } finally {
    await Promise.all(['ca.key', 'server.key'].map(async file => {
      try {
        await unlink(path.join(certDir, file));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }));
  }
}

async function prepareReleases(runDir, zipRoot) {
  const manifest = JSON.parse(await readFile(path.join(FIXTURE, 'opendesk.app.json'), 'utf8'));
  const script = await readFile(path.join(FIXTURE, manifest.entry), 'utf8');
  const releases = [
    {...manifest, releaseId: 'v1'},
    {...manifest, releaseId: 'v2', version: '2.0.0'},
    {...manifest, releaseId: 'v1', id: 'com.example.marketplace-notes', name: '演示便签 · Marketplace Demo Notes'},
  ];
  const published = [];
  for (const {releaseId, ...app} of releases) {
    const slug = app.id + '-' + releaseId;
    const source = path.join(runDir, 'packages', slug);
    const file = slug + '.zip';
    const zipPath = path.join(zipRoot, file);
    await mkdir(source, {recursive: true, mode: 0o700});
    await writeFile(path.join(source, 'opendesk.app.json'), JSON.stringify(app, null, 2) + '\n');
    await writeFile(path.join(source, app.entry), script
      .replace('__FIXTURE_NAME__', () => JSON.stringify(app.name))
      .replace('__FIXTURE_VERSION__', () => JSON.stringify(app.version)));
    execFileSync('zip', ['-Xq', zipPath, 'opendesk.app.json', app.entry], {cwd: source});
    const bytes = await readFile(zipPath);
    published.push({appId: app.id, releaseId, version: app.version, file,
      sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length});
  }
  const v1 = published[0];
  const wrongDigest = (v1.sha256.startsWith('0') ? '1' : '0') + v1.sha256.slice(1);
  return [...published,
    {...v1, releaseId: 'download-failure', file: 'missing.zip'},
    {...v1, releaseId: 'digest-mismatch', sha256: wrongDigest},
    {...v1, releaseId: 'identity-mismatch', version: '9.0.0'},
  ];
}

async function buildBundle(distDir, signal) {
  const child = spawn('bash', ['scripts/build_macos_app.sh'], {
    cwd: ROOT,
    env: {...process.env, APP_MODE_PACKAGE: path.join(ROOT, 'apps/opendesk'),
      OPENDESK_MINI_APP_DEMO: '1', DIST_DIR: distDir},
    stdio: ['ignore', process.stderr, process.stderr],
    signal,
  });
  const [code, stopSignal] = await once(child, 'close');
  if (code !== 0) throw new Error('macOS demo build failed: ' + (stopSignal || code));
}

function registerBundle(bundlePath) {
  const info = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-',
    path.join(bundlePath, 'Contents/Info.plist')], {encoding: 'utf8'}));
  const schemes = (info.CFBundleURLTypes ?? []).flatMap(entry => entry.CFBundleURLSchemes ?? []);
  if (info.CFBundleIdentifier !== BUNDLE_ID || schemes.length !== 1 || schemes[0] !== SCHEME ||
      info.CFBundleDocumentTypes?.length || info.UTExportedTypeDeclarations?.length) {
    throw new Error('Refusing to register the demo bundle. Check its isolated bundle ID, URL scheme and document types: ' + bundlePath);
  }
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundlePath], {stdio: 'inherit'});
  execFileSync(LSREGISTER, ['-f', bundlePath], {stdio: 'inherit'});
}

async function run(serveOnly) {
  if (!serveOnly && process.platform !== 'darwin') throw new Error('The demo bundle build requires macOS. Use --serve-only for the static servers.');
  await mkdir(RUNS, {recursive: true});
  const runDir = await mkdtemp(path.join(RUNS, 'mini-app-'));
  const distDir = path.join(runDir, 'dist');
  const siteRoot = path.join(runDir, 'site');
  const zipRoot = path.join(runDir, 'zips');
  const caPath = path.join(distDir, 'mini-app-demo.pem');
  const catalogPath = path.join(distDir, 'mini-app-demo.json');
  const bundlePath = path.join(distDir, BUNDLE_NAME);
  const requestLog = path.join(runDir, 'http-requests.log');
  const registrationLock = path.join(RUNS, '.mini-app-demo-registration.lock');
  const stop = new AbortController();
  const stopRun = () => stop.abort();
  const stopped = once(stop.signal, 'abort');
  process.once('SIGINT', stopRun);
  process.once('SIGTERM', stopRun);
  const servers = [];
  let ownsLock = false;
  let registered = false;
  try {
    if (!serveOnly) {
      try {
        await mkdir(registrationLock, {mode: 0o700});
        ownsLock = true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        throw new Error('A demo build or registration already owns ' + registrationLock + '. Use --serve-only for parallel runs.');
      }
    }
    await Promise.all([distDir, siteRoot, zipRoot].map(dir => mkdir(dir, {mode: 0o700})));
    const page = 'mini-apps.html';
    await copyFile(path.join(ROOT, 'apps/opendesk/prototypes/marketplace', page), path.join(siteRoot, page));
    const releases = await prepareReleases(runDir, zipRoot);
    const tls = await prepareTLS(runDir, caPath);
    const web = await startMarketplaceStaticServer({host: HOST, port: 0, siteRoot, requestLog});
    servers.push(web.server);
    const zip = await startMarketplaceStaticServer({host: HOST, port: 0, siteRoot: zipRoot, requestLog, tls});
    servers.push(zip.server);
    const catalog = releases.map(({file, ...release}) => ({...release, url: zip.baseURL + '/' + file}));
    await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n', {mode: 0o600});

    stop.signal.throwIfAborted();
    if (!serveOnly) {
      await buildBundle(distDir, stop.signal);
      stop.signal.throwIfAborted();
      registerBundle(bundlePath);
      registered = true;
    }
    console.log(JSON.stringify({ready: true, serveOnly, pageURL: web.baseURL + '/' + page, runDir, distDir,
      catalog: catalogPath, ca: caPath, bundle: bundlePath, registered, requestLog,
      appData: path.join(runDir, 'app-data'), receiverLog: path.join(runDir, 'receiver.log')}));
    await stopped;
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    try {
      if (registered) execFileSync(LSREGISTER, ['-u', bundlePath], {stdio: 'inherit'});
    } finally {
      if (ownsLock) await rmdir(registrationLock);
    }
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(USAGE + '\nOpen pageURL in your browser. The default builds and registers the isolated app without launching it.');
} else if (args.length === 0 || (args.length === 1 && args[0] === '--serve-only')) {
  await run(args.length === 1);
} else {
  console.error(USAGE);
  process.exitCode = 1;
}
