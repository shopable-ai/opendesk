#!/usr/bin/env python3
"""Build the x64 fixture or run one guarded draft in the local Windows console."""

import argparse
from contextlib import contextmanager
import ctypes
import hashlib
import json
import os
from pathlib import Path
import platform
import secrets
import shutil
import struct
import subprocess
import sys
import tempfile
import time


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SOURCES = ROOT / 'tests' / 'esp32-draft' / 'windows'
CANDIDATE = ROOT / '.runtime' / 'tests' / 'esp32-usb-hid-builtin-r2-20261203'
EVIDENCE = ROOT / '.runtime' / 'tests' / 'esp32-usb-hid' / 'windows-draft'
SEED = '预留草稿'
EXPECTED = {'us': ('abc', [0x04, 0x05, 0x06]), 'pinyin': ('你', [0x11, 0x0c, 0x2c])}


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path, data):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    tmp.replace(path)


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def verify_x64(path):
    with path.open('rb') as stream:
        header = stream.read(64)
        if len(header) != 64 or header[:2] != b'MZ':
            raise RuntimeError(f'Expected Windows PE executable: {path}')
        stream.seek(struct.unpack_from('<I', header, 0x3c)[0])
        pe = stream.read(26)
    if len(pe) != 26 or pe[:6] != b'PE\0\0\x64\x86' or pe[24:26] != b'\x0b\x02':
        raise RuntimeError(f'Expected Windows x64 PE32+ executable: {path}')


def build(go, out):
    compiler = shutil.which(go)
    if not compiler:
        raise RuntimeError('Go 1.21+ is required. Set --go to an existing compiler.')
    sources = sorted(SOURCES.glob('*_windows.go'))
    source_hashes = {str(p.relative_to(ROOT)): sha256(p) for p in sources}
    binary = out / 'draft-fixture.exe'
    (out / 'go-cache').mkdir()
    (out / 'go-tmp').mkdir()
    env = os.environ | dict(GOOS='windows', GOARCH='amd64', GOAMD64='v1', CGO_ENABLED='0',
                            GO111MODULE='off', GOTOOLCHAIN='local', GOENV='off', GOFLAGS='',
                            GOCACHE=str(out / 'go-cache'), GOTMPDIR=str(out / 'go-tmp'))
    command = [compiler, 'build', '-trimpath', '-o', str(binary), *map(str, sources)]
    with (out / 'build.log').open('wb') as log:
        subprocess.run([compiler, 'version'], env=env, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=20)
        subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=180)
    verify_x64(binary)
    if any(sha256(ROOT / path) != digest for path, digest in source_hashes.items()):
        raise RuntimeError('Fixture sources changed during the build')
    write_json(out / 'build.json', {'platform': 'windows/amd64', 'fixtureSHA256': sha256(binary),
                                   'sources': source_hashes,
                                   'command': command})
    return binary


def use_prebuilt(path, expected, out):
    source = path.resolve(strict=True)
    # Verify and launch the same private copy. The supplied digest comes from the build receipt.
    binary = out / 'draft-fixture.exe'
    shutil.copyfile(source, binary)
    verify_x64(binary)
    digest = sha256(binary)
    if digest != expected.lower():
        raise RuntimeError('Prebuilt fixture SHA-256 does not match --fixture-sha256')
    write_json(out / 'build.json', {'platform': 'windows/amd64', 'fixtureSHA256': digest,
                                   'prebuiltFrom': str(source)})
    return binary


@contextmanager
def console_lock():
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p]
    kernel.CreateMutexW.restype = ctypes.c_void_p
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = kernel.CreateMutexW(None, False, 'Local\\OpenDeskEsp32WindowsDraftFixture')
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        if ctypes.get_last_error() == 183:
            raise RuntimeError('Another Windows draft runner already owns this console session')
        yield
    finally:
        kernel.CloseHandle(handle)


def require_local_console():
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    session = ctypes.c_uint32()
    kernel.WTSGetActiveConsoleSessionId.restype = ctypes.c_uint32
    if (not kernel.ProcessIdToSessionId(os.getpid(), ctypes.byref(session)) or
            not session.value or session.value != kernel.WTSGetActiveConsoleSessionId()):
        raise RuntimeError('Run from the active, local Windows console session')


@contextmanager
def child(cmd, log_path, env=None):
    with log_path.open('wb') as log:
        proc = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            yield proc
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)


def wait_json(path, proc, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if path.is_file():
            return read_json(path)
        if proc.poll() is not None:
            raise RuntimeError(f'Fixture exited {proc.returncode} before creating {path.name}')
        time.sleep(0.05)
    raise RuntimeError(f'Fixture did not create {path.name}')


def wait_foreground(hwnd, proc, prompt):
    user = ctypes.WinDLL('user32')
    user.GetForegroundWindow.restype = ctypes.c_void_p
    print(prompt, flush=True)
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError('The draft fixture closed before preflight')
        if user.GetForegroundWindow() == hwnd:
            return
        time.sleep(0.05)
    raise RuntimeError('The expected fixture did not become foreground')


def verify_png(path):
    with path.open('rb') as stream:
        header = stream.read(24)
    if len(header) != 24 or header[:8] != b'\x89PNG\r\n\x1a\n' or header[12:16] != b'IHDR':
        raise RuntimeError(f'Missing PNG screenshot: {path.name}')
    width, height = struct.unpack_from('>II', header, 16)
    if not (0 < width <= 4096 and 0 < height <= 4096):
        raise RuntimeError(f'Unexpected screenshot dimensions: {width}x{height}')
    return {'path': path.name, 'width': width, 'height': height, 'sha256': sha256(path)}


def local_submission(sample):
    sessions = {'original': sample}
    if 'Second' in sample:
        sessions['second'] = sample['Second']
    return {name: {'window': session['Window'], 'editor': session['Editor'],
                   **{key: session['Draft'][key] for key in ('EnterMessages', 'SubmitAttempts', 'SubmissionEvents')}}
            for name, session in sessions.items()}


def receipt(out, name):
    return {'path': name, 'sha256': sha256(out / name)}


def verify_script(report, inputs):
    if (Path(report['scriptPath']).resolve() != Path(inputs['scriptPath']) or
            report['scriptSHA256'] != inputs['scriptSHA256'] or report['nonce'] != inputs['nonce'] or
            not report['executionId']):
        raise RuntimeError('Execution did not attest to the expected script and run')


def verify_observation(args, out, final, runtime_exit, inputs):
    report = read_json(out / 'observation.json')
    verify_script(report, inputs)
    expected_text, usages = EXPECTED[args.profile] if args.send_keys else ('', [])
    expected_result = 'draft_verified' if args.send_keys else 'preflight_verified'
    if args.seeded:
        expected_text, expected_result = SEED, 'seeded_draft_preserved'
    if args.same_process_focus_loss:
        expected_result = 'same_process_focus_loss_verified'
    taps = [read_json(p) for p in sorted(out.glob('tap-*.json'))]
    edges = [json.loads(line) for line in (out / 'raw-input.jsonl').read_text(encoding='utf-8').splitlines()]
    if (runtime_exit != 0 or report.get('result') != expected_result or report.get('releaseError') or
            report['profile'] != args.profile or
            [tap['request']['usage'] for tap in taps] != usages or
            any(tap['state'] != 'observed' for tap in taps) or taps != report['attempts']):
        raise RuntimeError('OpenDesk did not complete the expected sequence; read the low-level evidence before any further input')
    baseline = report['baseline']
    guard = report.get('nativeFocusGuard')
    settled = guard['after'] if args.same_process_focus_loss else report.get('final', baseline)
    draft = final['Draft']
    submissions = local_submission(final)
    if any(row['EnterMessages'] or row['SubmitAttempts'] or row['SubmissionEvents'] != []
           for row in submissions.values()):
        raise RuntimeError('A fixture session observed Enter or a local submission attempt')
    # The runner's independent last snapshot and raw log must agree with the JS evidence.
    if (final['Device'] != baseline['Device'] or final['PID'] != baseline['PID'] or
            final['Window'] != baseline['Window'] or final['Editor'] != baseline['Editor'] or
            final['Draft'] != settled['Draft'] or final['Raw'] != settled['Raw'] or
            final['Raw']['Edges'] != edges or len(edges) != 2 * len(usages) or
            final['Raw']['EnterEdges'] or draft['Value'] != expected_text or
            draft['Selection'] != [len(expected_text), len(expected_text)] or draft['Composition']['Active']):
        raise RuntimeError('Final Raw Input or application evidence differs from the JS readback')
    windows = {'original': report['window']}
    uia = {'original': report.get('finalUIA', report['baselineUIA'])}
    if args.same_process_focus_loss:
        second = final['Second']
        if (second != settled['Second'] or not second['Draft']['Focused'] or second['Draft']['Value'] != SEED or
                second['Draft']['Selection'] != [len(SEED), len(SEED)] or
                second['Draft']['Composition']['Active'] or draft['Focused'] or
                guard['result']['state'] != 'target_changed' or 'sequence' in guard['result']):
            raise RuntimeError('The second session did not retain its own draft after the rejected tap')
        windows['competing'] = guard['window']
        uia['competing'] = guard['uia']
    names = ['inputs.json', 'build.json', 'ready.json', 'observation.json', 'sample-final.json', 'raw-input.jsonl',
             *sorted(p.name for p in out.glob('tap-*.json'))]
    if args.same_process_focus_loss:
        names.append('focus-guard-attempt.json')
        focus_receipt = {'request': guard['request'], 'result': guard['result'], 'state': 'returned'}
        if read_json(out / names[-1]) != focus_receipt:
            raise RuntimeError('The native focus guard differs from its durable receipt')
    snapshot = receipt(out, 'runtime/script_snapshot.js')
    if snapshot['sha256'] != inputs['scriptSHA256']:
        raise RuntimeError('Runtime source snapshot differs from the locked script')
    names.append('runtime/events.ndjson')
    expected = {'original': expected_text}
    if args.same_process_focus_loss:
        expected['competing'] = SEED
    return {'result': expected_result, 'profile': args.profile, 'draft': draft['Value'], 'expectedDrafts': expected,
            'nonce': inputs['nonce'], 'scriptSHA256': inputs['scriptSHA256'], 'executionId': report['executionId'],
            'sampleRequests': report['sampleRequests'], 'fixtureVersion': report['fixtureVersion'],
            'windows': windows, 'uia': uia, 'runtimeExitStatus': runtime_exit,
            'tapCount': len(taps), 'rawEdgeCount': len(edges), 'enterEdges': final['Raw']['EnterEdges'],
            'localSubmission': submissions, 'receipts': [snapshot, *(receipt(out, name) for name in names)]}


def verify_candidate(inputs):
    for path_key, digest_key in (('runtime', 'runtimeSHA256'), ('scriptPath', 'scriptSHA256'),
                                 ('fixture', 'fixtureSHA256'), ('runner', 'runnerSHA256')):
        if sha256(Path(inputs[path_key])) != inputs[digest_key]:
            raise RuntimeError(f'Candidate changed during the run: {path_key}')


def verify_capture(out, session, inputs, function, final):
    name = f'capture-{session}.json'
    capture = read_json(out / name)
    verify_script(capture, inputs)
    png = out / f'window-{session}.png'
    image = verify_png(png)
    clip = capture['clip']
    snapshot = receipt(out, f'visual-{session}/script_snapshot.js')
    if (capture['captureSession'] != session or capture['executionId'] == function['executionId'] or
            snapshot['sha256'] != inputs['scriptSHA256'] or
            Path(capture['image']['path']).resolve() != png or
            capture['image']['mimeType'] != 'image/png' or capture['image']['sizeBytes'] != png.stat().st_size or
            (image['width'], image['height']) != (clip['width'], clip['height'])):
        raise RuntimeError('Final image does not match its capture receipt')
    target = final['Second'] if session == 'competing' else final
    window = function['windows'][session]
    samples = []
    for moment in ('before', 'after'):
        observed = capture[moment]
        sample = observed['app']
        sample_id = int(sample['Request'])
        sample_name = f'sample-{sample_id}.json'
        if (sample_id <= function['sampleRequests'] or read_json(out / sample_name) != sample or
                sample['Nonce'] != inputs['nonce'] or sample['PID'] != final['PID'] or
                observed['window']['handle'] != target['Window'] or observed['window']['pid'] != final['PID'] or
                any(observed['window'][key] != window[key] for key in ('id', 'title', *clip)) or
                any(observed['window'][key] != value for key, value in clip.items())):
            raise RuntimeError('Capture sample or window does not match the functional evidence')
        samples.append(receipt(out, sample_name))
    return {'session': session, 'window': capture['before']['window'], 'editorHWND': target['Editor'], 'clip': clip,
            'editorBounds': capture['before']['uia']['nativeBounds'], 'image': image,
            'capture': receipt(out, name), 'sourceSnapshot': snapshot, 'samples': samples}


def capture_visuals(args, out, fixture, command, env, inputs, function, final):
    visual = {'functional': receipt(out, 'function.json'), 'images': [], 'result': 'capture_failed'}
    try:
        sessions = ('competing', 'original') if args.same_process_focus_loss else ('original',)
        for session in sessions:
            if session == 'original' and args.same_process_focus_loss:
                wait_foreground(final['Window'], fixture,
                                'Competing window captured. Click the original fixture editor once. '
                                'Keep hands off the keyboard.')
            verify_candidate(inputs)
            if receipt(out, 'function.json') != visual['functional'] or any(
                    receipt(out, row['path']) != row for row in function['receipts']):
                raise RuntimeError('Functional evidence changed before capture')
            visual_command = [*command, '-log-dir', str(out / f'visual-{session}')]
            with child(visual_command, out / f'visual-{session}.log', env | {'OPENDESK_DRAFT_CAPTURE': session}) as opendesk:
                if opendesk.wait(timeout=45) != 0:
                    raise RuntimeError(f'Visual execution failed for {session}; see its logs and capture receipt')
            verify_candidate(inputs)
            visual['images'].append({**verify_capture(out, session, inputs, function, final), 'command': visual_command})
        visual['result'] = 'operator_review_pending'
    except (OSError, RuntimeError, ValueError, KeyError, TypeError, subprocess.SubprocessError, KeyboardInterrupt) as error:
        visual['error'] = str(error) or 'interrupted by operator'
    write_json(out / 'visual-capture.json', visual)
    return visual


def run(args, out, binary):
    runtime = args.runtime.resolve(strict=True)
    verify_x64(runtime)
    nonce = secrets.token_hex(16)
    script = (HERE / 'draft.js').resolve(strict=True)
    runner = Path(__file__).resolve(strict=True)
    scenario = 'seeded' if args.seeded else 'same-process-focus-loss' if args.same_process_focus_loss else 'empty'
    command = [str(runtime), '-script', str(script), '-console-mode', 'script']
    fixture_command = [str(binary), str(out), nonce, scenario]
    inputs = {'runtime': str(runtime), 'runtimeSHA256': sha256(runtime),
              'scriptPath': str(script), 'scriptSHA256': sha256(script), 'profile': args.profile,
              'runner': str(runner), 'runnerSHA256': sha256(runner),
              'fixture': str(binary), 'fixtureSHA256': sha256(binary),
              'sendKeys': args.send_keys, 'scenario': scenario, 'nonce': nonce,
              'workingDirectory': str(ROOT), 'runtimeCommand': [*command, '-log-dir', str(out / 'runtime')],
              'fixtureCommand': fixture_command}
    write_json(out / 'inputs.json', inputs)
    with child(fixture_command, out / 'fixture.log') as fixture:
        ready = wait_json(out / 'ready.json', fixture, 10)
        if ready['Nonce'] != nonce or ready['PID'] != fixture.pid:
            raise RuntimeError('Unexpected fixture owner')
        wait_foreground(ready['Window'], fixture,
                        'Click the fixture editor if needed. Leave the fixture in front and keep hands off the keyboard.')
        env = os.environ | dict(OPENDESK_DRAFT_OUTPUT=str(out), OPENDESK_DRAFT_NONCE=nonce,
                                OPENDESK_DRAFT_PROFILE=args.profile, OPENDESK_DRAFT_FIXTURE=str(binary),
                                OPENDESK_DRAFT_PID=str(fixture.pid), OPENDESK_DRAFT_SCENARIO=scenario,
                                OPENDESK_DRAFT_SEND_KEYS='1' if args.send_keys else '0', OPENDESK_DRAFT_CAPTURE='')
        try:
            verify_candidate(inputs)
            with child(inputs['runtimeCommand'], out / 'runtime.log', env) as opendesk:
                runtime_exit = opendesk.wait(timeout=180)
        finally:
            # Read the app and Raw Input after the Runtime child terminates even if the call had no receipt.
            try:
                write_json(out / 'request-final.json', {'Nonce': nonce, 'ID': 'final'})
                final = wait_json(out / 'sample-final.json', fixture, 4)
                if final['Nonce'] != nonce or final['PID'] != fixture.pid or final['Request'] != 'final':
                    raise RuntimeError('Final sample has an unexpected owner')
            except (OSError, RuntimeError, ValueError, KeyError) as error:
                write_json(out / 'reconciliation-error.json', {'error': str(error)})
                final = None
        if final is None:
            raise RuntimeError('Read-only final sample unavailable')
        verify_candidate(inputs)
        function = verify_observation(args, out, final, runtime_exit, inputs)
        write_json(out / 'function.json', function)
        verdict = {**function, 'visualReview': 'not_requested_for_preflight', 'screenshots': []}
        if args.send_keys or args.seeded or args.same_process_focus_loss:
            visual = capture_visuals(args, out, fixture, command, env, inputs, function, final)
            verdict['visualReview'] = visual['result']
            verdict['screenshots'] = [row['image'] for row in visual['images']]
            if 'error' in visual:
                verdict['visualError'] = visual['error']
        return verdict


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--go', default='go', help='Go compiler path or command')
    parser.add_argument('--runtime', type=Path, default=CANDIDATE / 'windows-final' / 'portable' / 'opendesk.exe',
                        help='existing trusted Windows x64 OpenDesk executable')
    parser.add_argument('--fixture', type=Path, help='prebuilt Windows x64 draft-fixture.exe')
    parser.add_argument('--fixture-sha256', help='expected SHA-256 from the prebuilt fixture build receipt')
    parser.add_argument('--profile', choices=EXPECTED, default='us')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--build-only', action='store_true', help='cross-build without starting any Windows process')
    mode.add_argument('--send-keys', action='store_true', help='authorize the three physical keyboard taps in the owned fixture')
    mode.add_argument('--seeded', action='store_true', help='verify that the prefilled local draft is preserved')
    mode.add_argument('--same-process-focus-loss', action='store_true', help='verify old HWND is rejected after a switch to a seeded window')
    args = parser.parse_args()
    if (args.fixture is None) != (args.fixture_sha256 is None):
        parser.error('--fixture and --fixture-sha256 must be supplied together')
    if args.fixture_sha256 is not None and (len(args.fixture_sha256) != 64 or
            any(c not in '0123456789abcdefABCDEF' for c in args.fixture_sha256)):
        parser.error('--fixture-sha256 must contain 64 hexadecimal digits')
    if not args.build_only and (os.name != 'nt' or platform.machine().upper() not in ('AMD64', 'X86_64')):
        parser.error('a local Windows x64 console is required for preflight or input; --build-only works offline')
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    out = Path(tempfile.mkdtemp(prefix='build-' if args.build_only else args.profile + '-', dir=EVIDENCE))
    print(out, flush=True)
    try:
        binary = (use_prebuilt(args.fixture, args.fixture_sha256, out) if args.fixture else build(args.go, out))
        if args.build_only:
            print(binary)
            return 0
        with console_lock():
            require_local_console()
            verdict = run(args, out, binary)
    except (OSError, RuntimeError, ValueError, KeyError, TypeError, subprocess.SubprocessError, KeyboardInterrupt) as error:
        verdict = {'result': 'not_verified', 'error': str(error) or 'interrupted by operator',
                   'visualReview': 'not_run_function_unverified',
                   'tapRecords': sorted(path.name for path in out.glob('tap-*.json'))}
        try:
            observation = read_json(out / 'observation.json')
            verdict['scriptResult'] = observation.get('result')
            verdict['scriptFailure'] = observation.get('failure')
        except (OSError, ValueError):
            pass
        try:
            sample = read_json(out / 'sample-final.json')
            inputs = read_json(out / 'inputs.json')
            if sample['Nonce'] == inputs['nonce'] and sample['Request'] == 'final':
                verdict['localSubmission'] = local_submission(sample)
        except (OSError, ValueError, KeyError, TypeError):
            pass
        write_json(out / 'verdict.json', verdict)
        print(f'Run unverified. Preserve the evidence. {error}', file=sys.stderr)
        return 1
    write_json(out / 'verdict.json', verdict)
    print(verdict['result'])
    if verdict['visualReview'] == 'capture_failed':
        print(f"Function verified. Visual capture failed. {verdict['visualError']}", file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
