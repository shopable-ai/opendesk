import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(testDir, '../..');
const legacyDir = realpathSync(process.argv[2] ?? resolve(root, '../../workspace-old/timebank-log-go'));
const fixture = join(testDir, 'fixtures/deterministic.json');
const legacyTools = join(testDir, 'tools/legacy');
const monitor = join(legacyDir, 'internal/activity/monitor.go');
const moduleFile = join(legacyDir, 'go.mod');
if (!/^module timereview\s*$/m.test(readFileSync(moduleFile, 'utf8'))) {
  throw new Error('Expected a checkout of the timereview Go module at ' + legacyDir);
}

const monitorSource = readFileSync(monitor, 'utf8');
const monitorDeclaration = 'type Monitor struct {\n';
if (!monitorSource.includes(monitorDeclaration) || monitorSource.split('time.Now()').length !== 5) {
  throw new Error('Legacy monitor clock sites changed. Review the fixture overlay against the new source.');
}

const evidenceRoot = join(root, '.runtime/tests/timereview-migration');
mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
const runDir = mkdtempSync(join(evidenceRoot, 'legacy-'));
const tmpDir = join(runDir, 'tmp');
const profile = join(runDir, 'profile');
mkdirSync(tmpDir, { mode: 0o700 });
mkdirSync(profile, { mode: 0o700 });
console.log('Evidence directory', runDir);

// Keep alternate module metadata and Go's transient files out of the old checkout.
const modfile = join(runDir, 'legacy-go.mod');
copyFileSync(moduleFile, modfile);
copyFileSync(join(legacyDir, 'go.sum'), join(runDir, 'legacy-go.sum'));
const env = {
  ...process.env,
  GO111MODULE: 'on',
  GOFLAGS: '',
  GOPROXY: 'off',
  GOTELEMETRY: 'off',
  GOTOOLCHAIN: process.env.GOTOOLCHAIN || 'auto',
  GOWORK: 'off',
  TMPDIR: tmpDir,
  TIMEREVIEW_DATA_DIR: profile,
  TIMEREVIEW_MIGRATION_FIXTURE: fixture,
};
for (const name of ['CONFIG', 'STATE', 'CACHE', 'LOGS']) {
  delete env['TIMEREVIEW_' + name + '_DIR'];
}

const activitySource = join(runDir, 'migration_deterministic_test.go');
const late401Source = join(runDir, 'migration_late_401_probe_test.go');
const patchedMonitor = join(runDir, 'monitor.go');
copyFileSync(join(legacyTools, 'activity_test.go.in'), activitySource);
copyFileSync(join(legacyTools, 'late_401_test.go.in'), late401Source);
writeFileSync(patchedMonitor, monitorSource.replaceAll('time.Now()', 'm.migrationNow()')
  .replace(monitorDeclaration, monitorDeclaration + '\tmigrationClock func() time.Time\n') +
  '\nfunc (m *Monitor) migrationNow() time.Time {\n' +
  '\tif m.migrationClock != nil {\n\t\treturn m.migrationClock()\n\t}\n' +
  '\treturn time.Now()\n}\n');

function writeOverlay(name, replacements) {
  const path = join(runDir, name + '-overlay.json');
  writeFileSync(path, JSON.stringify({ Replace: replacements }, null, 2) + '\n');
  return path;
}

function addedTest(relativePath) {
  const path = join(legacyDir, relativePath);
  if (existsSync(path)) {
    throw new Error('Overlay would shadow an existing legacy test: ' + path);
  }
  return path;
}

const activityOverlay = writeOverlay('deterministic', {
  [monitor]: patchedMonitor,
  [addedTest('internal/activity/migration_deterministic_test.go')]: activitySource,
});
const late401Overlay = writeOverlay('late-401', {
  [addedTest('migration_late_401_probe_test.go')]: late401Source,
});

const baseline = [
  'TestIntegrationLoginOfflineRestartReplay401Relogin',
  'TestUnauthorizedActionStaysOnDiskAndReplaysAfterRelogin',
  'TestLoginCallbackRejectsMalformedDuplicateAndInvalidState',
  'TestConcurrentInvalidationDoesNotClearNewSession',
  'TestReplayPreservesFIFOCheckpointsAndDeduplicates',
  'TestReplayPersistenceFailureDoesNotSend',
  'TestReportSkipsIdlePauseIgnoreAndSuspension',
  'TestMonitorStopCancelsAndJoinsDesktopWork',
  'TestUploadAcknowledgementValidationAndBodyClosure',
  'TestUploadRejectsRedirectsWithoutForwardingCredentials',
  'TestUploadRequestTimeoutRetainsUnacknowledgedAction',
];

function run(name, tests, packages, overlay) {
  const args = [
    'test', '-mod=readonly', '-modfile=' + modfile, '-buildvcs=false', '-count=1', '-timeout=90s', '-json',
    '-run', '^(' + tests.join('|') + ')$',
  ];
  if (overlay) args.push('-vet=off', '-overlay', overlay);
  args.push(...packages);
  const result = spawnSync('go', args, { cwd: legacyDir, env, encoding: 'utf8', maxBuffer: 8 << 20 });
  writeFileSync(join(runDir, name + '.ndjson'), result.stdout ?? '');
  writeFileSync(join(runDir, name + '.stderr.log'), result.stderr ?? '');
  const events = (result.stdout ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { args, status: result.status, signal: result.signal, error: result.error?.message, events };
}

function has(result, test, action) {
  return result.events.some((event) => event.Test === test && event.Action === action);
}

function passed(result, tests) {
  return result.status === 0 && tests.every((test) => has(result, test, 'pass'));
}

function existingLate401Failure(result) {
  const top = 'TestMigrationProbeLate401';
  const same = top + '/same_token';
  const failures = result.events.filter((event) => event.Action === 'fail');
  return result.status === 1 && failures.length === 3 &&
    failures.some((event) => !event.Test && event.Package === 'timereview') &&
    has(result, top, 'fail') && has(result, same, 'fail') && has(result, top + '/different_token_control', 'pass') &&
    result.events.some((event) => event.Test === same &&
      event.Output?.endsWith('late 401 replacement session: want=true got=false\n'));
}

function evidence(result, outcome) {
  const { events, ...command } = result;
  return { ...command, outcome };
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

const legacyHead = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: legacyDir, encoding: 'utf8' });
const goVersion = spawnSync('go', ['version'], { cwd: legacyDir, env, encoding: 'utf8' });
const deterministic = ['TestMigrationDeterministicReplay', 'TestMigrationDeterministicGuards'];
const existing = run('baseline', baseline, ['.', './internal/activity']);
const shared = run('deterministic', deterministic, ['./internal/activity'], activityOverlay);
const late401 = run('late-401', ['TestMigrationProbeLate401'], ['.'], late401Overlay);
const summary = {
  legacyDir,
  legacyHead: legacyHead.stdout?.trim(),
  goVersion: goVersion.stdout?.trim(),
  fixtureSHA256: sha256(readFileSync(fixture)),
  monitorSHA256: sha256(monitorSource),
  baseline: evidence(existing, passed(existing, baseline) ? 'passed' : 'failed'),
  deterministic: evidence(shared, passed(shared, deterministic) ? 'passed' : 'failed'),
  late401: evidence(late401, existingLate401Failure(late401) ? 'legacy-defect-reproduced' : 'unexpected-result'),
};
writeFileSync(join(runDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
for (const check of ['baseline', 'deterministic', 'late401']) {
  console.log(check, summary[check].outcome);
}
if (summary.baseline.outcome !== 'passed' || summary.deterministic.outcome !== 'passed' ||
    summary.late401.outcome !== 'legacy-defect-reproduced') {
  process.exitCode = 1;
}
