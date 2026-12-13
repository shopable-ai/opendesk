#!/usr/bin/env python3
"""Run the witnessed macOS App-private extension CLI regression matrix."""

import argparse
import hashlib
import json
import os
import platform
import plistlib
import re
import shutil
import signal
import sys
from datetime import datetime, timezone
from pathlib import Path
from subprocess import DEVNULL, PIPE, Popen, TimeoutExpired, run
from tempfile import TemporaryDirectory, mkdtemp

here = Path(__file__).resolve().parent
repo = here.parents[2]
base = repo / '.runtime/tests/macos-app-private'


def readj(path):
    return json.loads(path.read_text(encoding='utf-8'))


def hashfile(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def dump(path, data):
    path.write_text(json.dumps(data, indent=2, default=str) + '\n', encoding='utf-8')


def rows(path):
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line]


def now():
    return datetime.now(timezone.utc).isoformat()


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--fixtures', type=Path, required=True, help='fixtures.json from an --evidence --cli-regression stage')
parser.add_argument('--product', type=Path, required=True, help='current signed OpenDesk.app bundle')
parser.add_argument('--legacy-product', type=Path, help='verified standalone OpenDesk 2.16.0 .app copy')
args = parser.parse_args()
if not __debug__:
    parser.error('Run without Python assertion optimization')
arch = platform.machine()
targets = {'arm64': 'darwin-arm64', 'x86_64': 'darwin-amd64'}
if platform.system() != 'Darwin' or arch not in targets:
    parser.error('Run with a macOS arm64 or x86_64 Python interpreter')

index = args.fixtures.resolve(strict=True)
matrix = readj(index)
assert matrix['target'] == targets[arch], matrix['target']
if matrix.get('interactive') is not False:
    parser.error('Stage dedicated fixtures with --evidence --cli-regression')
if not matrix['markerRoot']:
    parser.error('A separately staged --evidence fixture is required')
markers = Path(matrix['markerRoot']).resolve(strict=True)
cli_entry = re.compile(r'^const probeInteractive[ \t]*=[ \t]*false[ \t]*;[ \t]*$', re.MULTILINE)
for name, fixture in (matrix['apps'] | matrix['negative']).items():
    script = Path(fixture['dir']) / 'main.js'
    if not cli_entry.search(script.read_text(encoding='utf-8')):
        parser.error(f'Expected a noninteractive Native Probe entry: {script}')
    entry = fixture['entryMarkerDir']
    assert entry and Path(entry).resolve() == markers / 'entry' / name, fixture
for fixture in [*matrix['apps'].values(), *matrix['negative'].values(), matrix['runtimeControl']]:
    assert fixture['processMarkers'], f'Missing process witnesses for {fixture["dir"]}'
    for path in map(Path, fixture['processMarkers']):
        assert path.parent.resolve() == markers / 'process' and path.suffix == '.ndjson', path


def snapshot():
    entry = markers / 'entry'
    process = markers / 'process'
    assert entry.is_dir() and process.is_dir(), f'Missing witness snapshot directories under {markers}'
    entries = {str(p.relative_to(markers)): hashfile(p) for p in sorted(entry.rglob('*.json'))}
    processes = {str(p.relative_to(markers)): dict(sha256=hashfile(p), lines=len(rows(p)))
                 for p in sorted(process.glob('*.ndjson'))}
    return dict(entries=entries, processes=processes)


snapshot()
run(['node', here / 'check-stage.mjs', index], cwd=repo, check=True)
base.mkdir(parents=True, exist_ok=True)
root = Path(mkdtemp(prefix='matrix-', dir=base))
print(root, flush=True)
# macOS Unix-domain socket paths need a short temporary HOME.
temporary_home = TemporaryDirectory(prefix='od-', dir='/private/tmp')
home = Path(temporary_home.name)
app_data, tmp = (root / name for name in ('app-data', 'tmp'))
for path in (app_data, tmp):
    path.mkdir(mode=0o700)
env = dict(HOME=str(home), CFFIXED_USER_HOME=str(home), OPENDESK_APP_DATA_DIR=str(app_data), TMPDIR=str(tmp),
           PATH='/usr/bin:/bin:/usr/sbin:/sbin', LANG='en_US.UTF-8', XDG_CACHE_HOME=str(home / '.cache'),
           XDG_CONFIG_HOME=str(home / '.config'), XDG_DATA_HOME=str(home / '.local/share'), XDG_STATE_HOME=str(home / '.local/state'))


def tool(name, *args):
    result = run(args, capture_output=True, text=True, env=env, timeout=45)
    (root / (name + '.log')).write_text(result.stdout + result.stderr)
    assert result.returncode == 0, result.stderr
    return result.stdout + result.stderr


def bundle_provenance(label, bundle):
    executable = bundle / 'Contents/MacOS/opendesk'
    with (bundle / 'Contents/Info.plist').open('rb') as file:
        info = plistlib.load(file)
    assert info['CFBundleIdentifier'] == 'com.opendesk.cli', info['CFBundleIdentifier']
    tool(label + '-verify', '/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=2', bundle)
    tool(label + '-signature', '/usr/bin/codesign', '-dv', '--verbose=4', bundle)
    assert arch in tool(label + '-architecture', '/usr/bin/lipo', '-archs', executable).split()
    return dict(bundle=bundle, executable=executable, bundleId=info['CFBundleIdentifier'],
                version=info['CFBundleShortVersionString'], sha256=hashfile(executable))


bundle = args.product.resolve(strict=True)
product_info = bundle_provenance('product', bundle)
product = product_info['executable']
product_hash = product_info['sha256']
assert tuple(map(int, product_info['version'].split('.'))) >= tuple(map(int, matrix['runtimeMinVersion'].split('.')))
legacy_info = None
if args.legacy_product:
    legacy_info = bundle_provenance('legacy', args.legacy_product.resolve(strict=True))
    assert legacy_info['version'] == '2.16.0', legacy_info

portable = root / 'runtime-control'
portable.mkdir()
clone = portable / 'opendesk'
shutil.copy2(product, clone)
for name in ('polyfills', 'jslibs'):
    shutil.copytree(bundle / 'Contents/Resources' / name, portable / name)
portable_extensions = portable / 'native-extensions'
shutil.copytree(Path(matrix['runtimeControl']['dir']) / 'native-extensions', portable_extensions)
pin = matrix['runtimeControl']['pin']
control_manifest = portable_extensions / pin['id'] / 'extension.json'
control_exe = control_manifest.with_name('native-ext-go-basic')
clean_extensions = bundle / 'Contents/Resources/NativeExtensions'
assert not (clean_extensions / pin['id']).exists()
assert hashfile(clone) == product_hash
assert hashfile(control_manifest) == pin['manifestSha256'] and hashfile(control_exe) == pin['executableSha256']
tool('codesign-portable', '/usr/bin/codesign', '-dv', '--verbose=4', clone)
dump(root / 'provenance.json', dict(runDir=root, fixtureIndex=index, markerRoot=markers, target=matrix['target'],
    interactive=matrix['interactive'],
    product=product_info, legacy=legacy_info, cleanRuntimeExtensionRoot=clean_extensions,
    cleanRuntimeExtensions=sorted(path.name for path in clean_extensions.iterdir()), clone=clone, cloneSha256=hashfile(clone),
    portableRuntimeExtensionRoot=portable_extensions, portableControlManifest=control_manifest, portableControlExecutable=control_exe,
    portableControlPin=pin, home=home, appData=app_data, tmp=tmp))


def no_declaration_app(path, minimum):
    path.mkdir()
    shutil.copytree(Path(matrix['apps']['v1']['dir']) / 'native-extensions', path / 'native-extensions')
    dump(path / 'opendesk.app.json', dict(schemaVersion=1, id='com.opendesk.example.macos-native-probe-old-cli',
         version='1.0.0', entry='main.js', runtime=dict(minVersion=minimum), window=dict(mainId='main', closeBehavior='quit')))
    (path / 'main.js').write_text('''try {
  if (NativeExtensions.list().some(x => x.rootKind === 'app_private')) throw new Error('Unexpected private binding');
  try {
    NativeExtensions.get('com.example.go-basic');
    throw new Error('Unexpected go-basic binding');
  } catch (error) {
    if (error.code !== 'unknown_plugin') throw error;
  }
  await File.writeJSON(path.join(Execution.artifactDir, 'old-app-result.json'), { code: 'unknown_plugin', scriptDir: Execution.scriptDir, artifactDir: Execution.artifactDir });
  console.log('OLD_APP_NO_PRIVATE_BINDING unknown_plugin');
} finally { await automation.app.quit(); }
''', encoding='utf-8')
    return path

results = []


def attempt(name, runtime, args, check, cwd=repo):
    case = root / name
    case.mkdir()
    artifacts = case / 'artifacts'
    before = snapshot()
    command = [runtime, *args, '-log-dir', artifacts, '-console-mode', 'script']
    started = now()
    timed_out = False
    with Popen(command, cwd=cwd, env=env, stdout=PIPE, stderr=PIPE, stdin=DEVNULL,
               text=True, start_new_session=True) as proc:
        try:
            out, err = proc.communicate(timeout=25)
        except TimeoutExpired:
            timed_out = True
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            out, err = proc.communicate()
            err += '\nCLI TIMEOUT\n'
    (case / 'stdout.log').write_text(out)
    (case / 'stderr.log').write_text(err)
    after = snapshot()
    changes = {key: sorted(p for p in before[key].keys() | after[key].keys() if before[key].get(p) != after[key].get(p)) for key in before}
    launches = {}
    for path in changes['processes']:
        seen = before['processes'].get(path, {}).get('lines', 0)
        launches[path] = rows(markers / path)[seen:]
    calls = [event['fields'] for event in rows(artifacts / 'events.ndjson') if event['kind'] == 'native_extension_call']
    artifact_stdout = artifacts / 'stdout.log'
    output = out + err + (artifact_stdout.read_text() if artifact_stdout.exists() else '')
    result = dict(name=name, command=command, cwd=cwd, pid=proc.pid, started=started, ended=now(), exitCode=proc.returncode,
                  artifacts=artifacts, timedOut=timed_out, changedEntryWitnesses=changes['entries'], changedProcessWitnesses=changes['processes'],
                  newProcessWitnesses=launches, nativeExtensionCalls=calls)
    dump(case / 'witnesses.json', dict(before=before, after=after, changes=changes, newProcesses=launches))
    try:
        assert not timed_out, 'CLI timed out'
        check(result, output)
        result['result'] = 'pass'
    except (AssertionError, KeyError, ValueError, OSError) as failure:
        result['result'] = 'fail'
        result['error'] = str(failure) or repr(failure)
    dump(case / 'case.json', result)
    results.append(result)
    dump(root / 'results.json', results)
    print(result['result'].upper(), name, result.get('error', ''), flush=True)


def check_call(call, pin, root_kind):
    assert (call['rootKind'], call['pluginId'], call['executableSha256'], call['method'], call['status'], call['exitCode']) == (
        root_kind, pin['id'], pin['executableSha256'], 'hello', 'succeeded', 0), call


def process_key(path):
    return 'process/' + Path(path).name


def check_launch(record, marker, pin):
    witness, = record['newProcessWitnesses'][process_key(marker)]
    assert witness['ppid'] == record['pid'] and witness['fixture'] == Path(marker).stem, witness
    # The Runtime can remove the private execution copy before the harness reads the witness.
    executable = Path(witness['executable'])
    assert executable.is_absolute() and witness['executableSha256'] == pin['executableSha256'], witness
    return executable


def check_private(record, output, name, item):
    assert record['exitCode'] == 0 and 'APP_NATIVE_PROBE_OK' in output, output
    proof = readj(record['artifacts'] / 'native-probe-result.json')
    record['proof'] = proof
    manifest = readj(Path(item['dir']) / 'opendesk.app.json')
    assert (proof['appId'], proof['appVersion']) == (manifest['id'], manifest['version']), proof
    assert proof['scriptDir'] == item['dir'] and proof['scriptPath'] == str(Path(item['dir']) / 'main.js'), proof
    assert proof['scriptHash'] == hashfile(Path(proof['scriptPath'])) and proof['artifactDir'] == str(record['artifacts'])
    assert [r['pin'] for r in proof['extensions']] == item['pins']
    assert len(record['nativeExtensionCalls']) == len(item['pins']) == len(record['newProcessWitnesses'])
    entry = f'entry/{name}/{proof["executionId"]}.json'
    assert record['changedEntryWitnesses'] == [entry]
    assert readj(markers / entry) == readj(record['artifacts'] / 'native-probe-start.json')
    assert record['changedProcessWitnesses'] == sorted(map(process_key, item['processMarkers']))
    for extension, call, marker in zip(proof['extensions'], record['nativeExtensionCalls'], item['processMarkers'], strict=True):
        expected = extension['pin']
        folder = Path(item['dir']) / 'native-extensions' / expected['id']
        assert hashfile(folder / 'native-ext-go-basic') == expected['executableSha256']
        assert hashfile(folder / 'extension.json') == expected['manifestSha256']
        assert extension['message'] == 'Hello NativeProbe' and extension['binding']['rootKind'] == 'app_private'
        assert extension['binding']['executableSha256'] == expected['executableSha256']
        check_call(call, expected, 'app_private')
        check_launch(record, marker, expected)


def no_change(record):
    assert not record['changedEntryWitnesses'] and not record['changedProcessWitnesses'] and not record['newProcessWitnesses'], record
    assert not record['nativeExtensionCalls'], record


def check_absent(record, output, greeting, app=None):
    assert record['exitCode'] == 0 and greeting + ' unknown_plugin' in output, output
    no_change(record)
    if app is not None:
        record['proof'] = readj(record['artifacts'] / 'old-app-result.json')
        assert record['proof']['code'] == 'unknown_plugin' and record['proof']['scriptDir'] == str(app)


def check_portable(record, output):
    assert record['exitCode'] == 0 and re.search('RUNTIME_NATIVE_PROBE_OK.*Hello NativeProbe', output), output
    marker, = matrix['runtimeControl']['processMarkers']
    assert not record['changedEntryWitnesses'] and record['changedProcessWitnesses'] == [process_key(marker)]
    assert len(record['nativeExtensionCalls']) == 1 == len(record['newProcessWitnesses'])
    check_call(record['nativeExtensionCalls'][0], pin, 'portable')
    assert check_launch(record, marker, pin) == control_exe, record


def check_rejection(record, output, reason):
    record['diagnostic'] = output.strip()
    assert record['exitCode'] == 1 and re.search(reason, output), output
    assert 'APP_NATIVE_PROBE_START' not in output and 'APP_NATIVE_PROBE_OK' not in output, output
    assert not (record['artifacts'] / 'native-probe-start.json').exists()
    assert not (record['artifacts'] / 'native-probe-result.json').exists()
    no_change(record)

for name, item in matrix['apps'].items():
    attempt('private-' + name, product, ['-app', item['dir'], '-allow-app-native-extensions'], lambda record, output: check_private(record, output, name, item))
attempt('clean-script', product, ['-script', matrix['noPrivateScript']], lambda rec, out: check_absent(rec, out, 'NO_APP_PRIVATE_BINDING'), cwd=matrix['apps']['v1']['dir'])
old_app = no_declaration_app(root / 'old-app', matrix['runtimeMinVersion'])
attempt('clean-old-app', product, ['-app', old_app], lambda rec, out: check_absent(rec, out, 'OLD_APP_NO_PRIVATE_BINDING', old_app))
attempt('portable-script', clone, ['-script', matrix['runtimeControl']['script']], check_portable)
assert all(result['result'] == 'pass' for result in results), 'Witness controls must pass before rejection checks'

reasons = {'missing': r'\binvalid_app_dependency_layout\b', 'changed-executable': r'\bdigest_mismatch\b',
   'non-executable': r'\binvalid_app_executable\b|executable must have execute permission',
   'wrong-version': r'\bapp_dependency_identity_mismatch\b', 'wrong-target': r'\binvalid_app_executable\b|APP_NATIVE_EXTENSIONS_UNSUPPORTED',
   'wrong-manifest-hash': r'\bmanifest_digest_mismatch\b', 'wrong-executable-hash': r'\bdigest_mismatch\b'}
first = matrix['apps']['v1']['dir']
assert matrix['negative'].keys() == reasons.keys(), matrix['negative'].keys()
for scope, runtime in [('clean', product), ('same-id', clone)]:
    for name, item in matrix['negative'].items():
        attempt(scope + '-' + name, runtime, ['-app', item['dir'], '-allow-app-native-extensions'],
          lambda rec, out: check_rejection(rec, out, reasons[name]))
    attempt(scope + '-without-auth', runtime, ['-app', first], lambda rec, out: check_rejection(rec, out, 'APP_NATIVE_EXTENSIONS_UNAUTHORIZED'))
attempt('same-id-valid-private-conflict', clone, ['-app', first, '-allow-app-native-extensions'],
        lambda rec, out: check_rejection(rec, out, r'\bduplicate_plugin_id\b'))
assert len(results) == 25, len(results)
assert hashfile(product) == product_hash and not (clean_extensions / pin['id']).exists()

if legacy_info is not None:
    legacy = legacy_info['executable']
    attempt('legacy-script', legacy, ['-script', matrix['noPrivateScript']],
            lambda rec, out: check_absent(rec, out, 'NO_APP_PRIVATE_BINDING'), cwd=first)
    legacy_app = no_declaration_app(root / 'legacy-old-app-package', legacy_info['version'])
    attempt('legacy-old-app', legacy, ['-app', legacy_app],
            lambda rec, out: check_absent(rec, out, 'OLD_APP_NO_PRIVATE_BINDING', legacy_app))

    # Lower the minimum to exercise rejection of the new field independently of the version gate.
    declared = root / 'legacy-declared-app'
    shutil.copytree(first, declared)
    manifest_path = declared / 'opendesk.app.json'
    manifest = readj(manifest_path)
    manifest['runtime']['minVersion'] = legacy_info['version']
    dump(manifest_path, manifest)
    for name, package in [('legacy-new-package', first), ('legacy-new-declaration', declared)]:
        attempt(name, legacy, ['-app', package],
                lambda rec, out: check_rejection(rec, out, r'unknown field "nativeExtensions"'))
    assert hashfile(legacy) == legacy_info['sha256'], legacy_info

temporary_home.cleanup()
passed = sum(result['result'] == 'pass' for result in results)
print(f'{passed}/{len(results)} cases passed; results: {root / "results.json"}')
sys.exit(passed != len(results))
