#!/usr/bin/env python3
"""Run the OpenDesk ESP32 USB HID draft demo in an owned macOS test window."""

import argparse
from contextlib import ExitStack, contextmanager
import fcntl
import json
import os
from pathlib import Path
import platform
import plistlib
import shlex
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
import zlib

sys.dont_write_bytecode = True
from draft_cache import (DEVICE_ENV, INODE_ENV, LEDGER_ENV, current_ledger, fingerprint,
                         read_json, sha256, toolchain, write_json)
from held_cancel import cancel_at_key_down, cancellation_events, reserved_sequence


SOURCE = Path(__file__).resolve().parent
REPO = SOURCE.parents[1]
WORK = REPO / '.runtime/tests/esp32-usb-hid-builtin-r2-20261203'
DEFAULT_RUNTIME = WORK / 'macos/OpenDesk.app/Contents/MacOS/opendesk'
DEFAULT_EVIDENCE = REPO / '.runtime/tests/esp32-usb-hid/macos-stage'
NATIVE = REPO / 'tests/esp32-draft/tools'
SCRIPT = 'examples/esp32-usb-hid/draft.js'
TITLE = 'OpenDesk ESP32 Draft Fixture'
SEED = '预留草稿'
DRAFT = '你好，最近怎样'
PINYIN = 'com.apple.inputmethod.SCIM.ITABC'
ABC = 'com.apple.keylayout.ABC'
CHANGE_REJECTIONS = {'selection': 'ax_caret_unavailable_or_selection_active',
                     'input-source': 'apple_simplified_pinyin_required',
                     'composition': 'unexpected_draft_or_composition_before_input'}
EXPECTED = (17, 12, 11, 4, 18, 44, 54, 29, 24, 12, 13, 12, 17, 44, 29, 8, 17, 28, 4, 17, 10, 44)
DEVICE = {'vid': '0xcafe', 'pid': '0x4020', 'serial': 'dev-only-single-unit', 'transport': 'USB',
          'location_id': '0x00100000', 'usage_page': 1, 'usage': 6, 'max_report_bytes': 8}


def tool_commands(tools):
    app = tools / 'OpenDeskDraftFixture.app'
    fixture = app / 'Contents/MacOS/OpenDeskDraftFixture'
    clang = ['/usr/bin/xcrun', 'clang', '-Wall', '-Wextra', '-Werror']
    objc = clang + ['-fobjc-arc', '-Wno-deprecated-declarations']
    return [
        [*objc, '-framework', 'AppKit', '-framework', 'Carbon', NATIVE / 'draft_fixture.m', '-o', fixture],
        ['/usr/bin/codesign', '--force', '--sign', '-', app],
        [*objc, '-framework', 'AppKit', '-framework', 'ApplicationServices', '-framework', 'Carbon',
         '-DOPENDESK_DRAFT_INSPECT_ONLY', NATIVE / 'draft_hid.m', '-o', tools / 'draft-hid'],
        [*clang, '-framework', 'IOKit', '-framework', 'CoreFoundation', NATIVE / 'hid_monitor.m',
         '-o', tools / 'hid-monitor'],
        ['/usr/bin/xcrun', 'swiftc', '-warnings-as-errors', NATIVE / 'draft_visual.swift', '-o', tools / 'draft-visual'],
    ]


def build_tools(root, compiler, launch):
    sources = [NATIVE / name for name in ('draft_fixture.m', 'fixture-Info.plist', 'draft_hid.m',
                                         'hid_monitor.m', 'draft_visual.swift')]
    inputs = {'compiler': compiler,
              'commands': [[str(arg) for arg in argv] for argv in tool_commands(Path('<build-dir>'))],
              'sources': {str(path.relative_to(REPO)): sha256(path) for path in sources}}
    key = fingerprint(inputs)
    tools = root / key
    app = Path('OpenDeskDraftFixture.app')
    info = app / 'Contents/Info.plist'
    executables = (app / 'Contents/MacOS/OpenDeskDraftFixture', Path('draft-hid'), Path('hid-monitor'), Path('draft-visual'))
    hit = tools.is_dir()
    if not hit:
        root.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='build-', dir=root) as temporary:
            staging = Path(temporary) / 'tools'
            (staging / executables[0]).parent.mkdir(parents=True)
            shutil.copyfile(NATIVE / 'fixture-Info.plist', staging / info)
            for command in tool_commands(staging):
                launch(command)
            write_json(staging / 'inputs.json', {'inputs': inputs, 'products': {
                str(path): sha256(staging / path) for path in (*executables, info)}})
            staging.rename(tools)
    products = {str(path): sha256(tools / path) for path in (*executables, info)}
    if (read_json(tools / 'inputs.json') != {'inputs': inputs, 'products': products} or
            not all(os.access(tools / path, os.X_OK) for path in executables)):
        raise RuntimeError(f'Native tool provenance mismatch in {tools}; review the cache before rerunning')
    launch(['/usr/bin/codesign', '--verify', '--strict', tools / app])
    return tools, {'state': 'hit' if hit else 'built', 'key': key, 'inputs': inputs, 'products': products}


@contextmanager
def owned_process(command, log, *, env=None, group=False):
    with log.open('wb') as stream:
        process = subprocess.Popen(command, cwd=REPO, env=env, stdout=stream,
                                   stderr=subprocess.STDOUT, start_new_session=group)
        try:
            yield process
        finally:
            if group:
                # Signal any remaining Runtime-owned helpers as well.
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            elif process.poll() is None:
                process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)


def wait_ready(path, process, predicate):
    deadline = time.monotonic() + 8
    while process.poll() is None and time.monotonic() < deadline:
        if path.is_file() and predicate(path):
            return
        time.sleep(0.025)
    raise RuntimeError(f'{path.name} did not become ready while its process was running')


def start_fixture(stack, output, name, seeded, tools, app, executable, same_process_focus_loss=False, change=None):
    receipt = output / f'{name}-state.json'
    command = ['/usr/bin/open', '-n', '-W', app, '--args', receipt, *(['--seeded'] if seeded else [])]
    if same_process_focus_loss:
        command.append('--same-process-focus-loss')
    if change:
        command.append(f'--change={change}')
    process = stack.enter_context(owned_process(command, output / f'{name}.log'))
    readiness = {'reason': 'fixture_state_missing'}

    def owned_pid():
        pid = read_json(receipt)['pid']
        result = subprocess.run(['/bin/ps', '-p', str(pid), '-o', 'comm='], text=True, capture_output=True)
        return pid if result.returncode == 0 and result.stdout.strip() == str(executable) else None

    def close_fixture():
        if receipt.is_file():
            pid = owned_pid()
            if pid:
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                process.wait(timeout=5)

    def ready(path):
        state = read_json(path)
        if state['windowID'] <= 0 or owned_pid() != state['pid']:
            readiness.update(reason='fixture_process_or_window_mismatch', pid=state['pid'], windowID=state['windowID'])
            return False
        probe = subprocess.run([tools / 'draft-hid', 'inspect', str(state['pid']), str(state['windowID']), 'fixture'],
                               cwd=REPO, capture_output=True, text=True, timeout=2)
        readiness.update(reason='native_fixture_inspection', exitCode=probe.returncode,
                         stdout=probe.stdout, stderr=probe.stderr)
        return probe.returncode == 0 and json.loads(probe.stdout).get('focused') is True

    stack.callback(close_fixture)
    try:
        wait_ready(receipt, process, ready)
    finally:
        write_json(output / f'{name}-preflight.json', readiness)
    return process, receipt


def monitor_identity(path):
    with path.open(encoding='utf-8') as stream:
        line = stream.readline()
    if not line.endswith('\n'):
        return None
    identity = json.loads(line)
    if (identity.get('type') != 'ready' or not identity.get('registry_id') or not identity.get('usb_device_id') or
            any(identity.get(name) != value for name, value in DEVICE.items())):
        raise RuntimeError(f'Unexpected independent HID monitor identity: {identity}')
    return identity


def finished_receipt(path):
    try:
        result = read_json(path).get('result')
    except (FileNotFoundError, json.JSONDecodeError):
        return False
    return result in ('draft_verified', 'preflight_verified', 'stopped_before_input', 'stop_and_reconcile_read_only')


def inspect_fixture(tools, state):
    result = subprocess.run([tools / 'draft-hid', 'inspect', str(state['pid']), str(state['windowID']), 'fixture'],
                            capture_output=True, text=True, timeout=5)
    if result.returncode:
        raise RuntimeError(f'Fixture inspection rejected (exit {result.returncode}): '
                           f'{result.stdout.strip() or result.stderr.strip()}')
    return json.loads(result.stdout)


def capture_window(output, state, filename):
    subprocess.run(['/usr/sbin/screencapture', '-x', '-o', '-l', str(state['windowID']), output / filename],
                   check=True, timeout=15)


def capture_verified_windows(args, output, tools):
    if args.preflight:
        return
    observation = read_json(output / 'observation.json')
    function_path = output / 'function.json'
    verified_sources = read_json(function_path)['sha256']
    primary_name = ('window-cancelled.png' if args.cancel_held else
                    'window-after-change.png' if args.change or args.focus_loss else 'window.png')
    windows = [('fixture-state', 'fixture-state', primary_name, not (args.focus_loss or args.same_process_focus_loss))]
    if args.focus_loss:
        windows.append(('competing-state', 'competing-state', 'window-competing.png', True))
    elif args.same_process_focus_loss:
        windows.append(('focus-final', 'second', 'window-competing.png', True))
    elif args.change:
        windows.append(('change-final', 'second', 'window-competing.png', False))
    captures = []
    for state_name, visual_name, filename, focused in windows:
        state_path = output / (state_name + '.json')
        visual_path = output / (visual_name + '-visual.json')
        geometry_path = output / ('capture-geometry-' + visual_path.name)
        state_sha = verified_sources[state_path.name]
        if sha256(state_path) != state_sha:
            raise RuntimeError(f'Window state changed after functional verification: {state_path.name}')
        state = read_json(state_path)
        visual_sha = verified_sources[geometry_path.name]
        if sha256(visual_path) != visual_sha:
            raise RuntimeError(f'Window geometry changed after functional verification: {visual_path.name}')
        visual = read_json(geometry_path)
        primary = state_name == 'fixture-state'
        title = observation['window']['title'] if primary else state.get('title', TITLE)
        if ((state['pid'], state['windowID'], title) != (visual['pid'], visual['windowID'], visual['title']) or
                visual['focused'] != focused):
            raise RuntimeError(f'Window identity or focus changed before capture: {visual}')
        if focused and title == TITLE:
            live = inspect_fixture(tools, state)
            if not live['focused'] or live['value'] != state['editorValue']:
                raise RuntimeError(f'Focused editor changed before capture: {live}')
        image = output / filename
        capture_window(output, state, filename)
        if sha256(visual_path) != visual_sha or sha256(state_path) != state_sha:
            raise RuntimeError(f'Window or draft changed during capture: {filename}')
        captures.append((primary, state_path, state_sha, state, geometry_path, visual_sha, visual, image))

    records = []
    for primary, state_path, state_sha, state, geometry_path, visual_sha, visual, image in captures:
        ocr_path = output / ('visual.json' if primary else 'visual-competing.json')
        text = state.get('editorValue', state.get('value'))
        coords = visual['windowBounds'] + visual['editorBounds']
        with ocr_path.open('wb') as log:
            ocr = subprocess.run([tools / 'draft-visual', image, *map(str, coords), 'expected-draft', text, visual['title']],
                                 stdout=log, timeout=20)
        report = read_json(ocr_path)
        sources = {witness['source'] for witness in report['witnesses'] if witness['insideComposer']}
        localized_composition = (text in {'n', 'ni'} and state.get('markedText') is True and
                                 sources == {'composer'} and report.get('composerRecognitionPass') == 'composer-leading-line')
        verified = ocr.returncode == 0 and report['ok'] and (
            not text or sources == {'window', 'composer'} or localized_composition)
        records.append({**visual, 'expectedDraft': text, 'state': state_path.name, 'stateSHA256': state_sha,
                        'geometry': geometry_path.name, 'geometrySHA256': visual_sha,
                        'image': image.name, 'imageSHA256': sha256(image), 'ocr': ocr_path.name,
                        'ocrSHA256': sha256(ocr_path), 'ocrVerified': verified})
        write_json(output / 'visual-capture.json', {'functionalSHA256': sha256(function_path),
                                                    'provenanceSHA256': sha256(output / 'provenance.json'),
                                                    'windows': records})
    if not all(record['ocrVerified'] for record in records):
        raise RuntimeError('Window and composer OCR did not verify all captured drafts')


def select_source(executable, before, after):
    return subprocess.run([executable, '--compare-and-select-source', before, after], timeout=5).returncode


def stage_change(args, output, tools, executable, stack):
    primary = read_json(output / 'fixture-state.json')
    second = read_json(output / 'change-staged.json')
    if (primary['pid'] != second['pid'] or primary['windowID'] == second['windowID'] or
            second['windowID'] <= 0 or second['focused']):
        raise RuntimeError('Controlled change lost its original fixture window')
    before = inspect_fixture(tools, primary)
    if not before['focused'] or before['inputSource'] != PINYIN:
        raise RuntimeError('Controlled change requires the original focused editor and Apple Simplified Pinyin')
    if args.change == 'input-source':
        def restore_test_source():
            code = select_source(executable, ABC, PINYIN)
            write_json(output / 'change-source-restore.json', {'exitCode': code})
            if code:
                raise RuntimeError(f'Could not restore Pinyin from ABC (exit {code})')

        try:
            code = select_source(executable, PINYIN, ABC)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            stack.callback(restore_test_source)
            raise
        if code:
            raise RuntimeError(f'Could not select enabled ABC for the controlled test (exit {code})')
        stack.callback(restore_test_source)
    after = before
    if args.change == 'input-source':
        deadline = time.monotonic() + 2
        while after['inputSource'] != ABC and time.monotonic() < deadline:
            after = inspect_fixture(tools, primary)
            if after['inputSource'] != ABC:
                time.sleep(0.025)
        if not after['focused'] or after['inputSource'] != ABC:
            raise RuntimeError('ABC was not observed on the original focused editor')
    write_json(output / 'change-ready.json', {'change': args.change, 'primary': primary, 'second': second, 'ax': after})


def reconcile_change(output, tools, fixture_process):
    ready = read_json(output / 'change-ready.json')
    write_json(output / 'change-checked.json', {'ax': inspect_fixture(tools, ready['primary'])})
    wait_ready(output / 'change-final.json', fixture_process, lambda _: True)


def validate_runtime(path, launch):
    executable = path.resolve(strict=True)
    app = executable.parent.parent.parent
    if app.suffix != '.app' or executable.parent != app / 'Contents/MacOS' or not os.access(executable, os.X_OK):
        raise RuntimeError('Use the executable inside the staged signed OpenDesk.app')
    info_path = app / 'Contents/Info.plist'
    info = plistlib.loads(info_path.read_bytes())
    if info['CFBundleExecutable'] != executable.name:
        raise RuntimeError('The supplied path does not identify the signed Runtime entry point')
    launch(['/usr/bin/codesign', '--verify', '--deep', '--strict', app])
    launch(['/usr/bin/codesign', '--display', '--verbose=4', app])
    host_app = app / 'Contents/Helpers/OpenDesk UI.app'
    host_info = plistlib.loads((host_app / 'Contents/Info.plist').read_bytes())
    host = (host_app / 'Contents/MacOS' / host_info['CFBundleExecutable']).resolve(strict=True)
    launch(['/usr/bin/codesign', '--verify', '--strict', host_app])
    return executable, {'app': str(app), 'executable': str(executable), 'sha256': sha256(executable),
                        'bundle': info['CFBundleIdentifier'], 'version': info['CFBundleShortVersionString'],
                        'build': info['CFBundleVersion'], 'infoSHA256': sha256(info_path),
                        'packagedUIHost': {'executable': str(host), 'sha256': sha256(host),
                                           'bundle': host_info['CFBundleIdentifier'],
                                           'version': host_info['CFBundleShortVersionString'],
                                           'build': host_info['CFBundleVersion']}}


@contextmanager
def hold_c2_ledger(output, identity):
    fd = os.open(identity['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        actual = os.fstat(fd)
        if (actual.st_dev, actual.st_ino) != (identity['device'], identity['inode']):
            raise RuntimeError('C2 ledger changed before the busy diagnostic')
        before = os.pread(fd, 12, 0)
        try:
            yield
        finally:
            after = os.pread(fd, 12, 0)
            current = os.stat(identity['path'], follow_symlinks=False)
            write_json(output / 'busy-ledger.json', {**identity, 'lock': 'exclusive',
                       'sameFile': (actual.st_dev, actual.st_ino) == (current.st_dev, current.st_ino),
                       'bytesUnchanged': before == after})


def run_draft(args, output, timings):
    if not (REPO / SCRIPT).is_file():
        raise RuntimeError(f'Missing public script {SCRIPT}')
    timings['prepareStart'] = time.monotonic_ns()
    with (output / 'build.log').open('wb') as log:
        def launch(argv):
            subprocess.run(argv, cwd=REPO, check=True, stdout=log, stderr=subprocess.STDOUT, timeout=120)

        def probe(argv):
            result = subprocess.run(argv, cwd=REPO, text=True, stdout=subprocess.PIPE, stderr=log, timeout=15)
            if result.returncode:
                raise RuntimeError(f'Preparation probe failed: {shlex.join(str(arg) for arg in argv)}. See {log.name}')
            return result.stdout

        ledger = current_ledger(os.environ)
        runtime_path, artifact = validate_runtime(args.runtime, launch)
        tools, tools_cache = build_tools(args.evidence_root / 'daily-tools', toolchain(probe), launch)
    app = tools / 'OpenDeskDraftFixture.app'
    executable = app / 'Contents/MacOS/OpenDeskDraftFixture'
    script = (REPO / SCRIPT).resolve(strict=True)
    command = [str(runtime_path), '-script', str(script), '-console-mode', 'script', '-log-dir', str(output / 'runtime')]
    inputs = [SOURCE / name for name in ('run.py', 'draft_cache.py', 'held_cancel.py', 'status.js')]
    inputs.extend([script, *sorted(NATIVE.iterdir())])
    fixture_info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    write_json(output / 'provenance.json', {
        'macOS': platform.mac_ver()[0], 'command': command, 'wrapperArgv': sys.orig_argv, 'cwd': str(REPO),
        'runtime': artifact, 'scriptPath': str(script), 'scriptSHA256': sha256(script),
        'ledger': ledger, 'cancelHeld': args.cancel_held,
        'fixture': {'executable': str(executable), 'sha256': sha256(executable),
                    'version': fixture_info['CFBundleShortVersionString'], 'build': fixture_info['CFBundleVersion']},
        'toolsCache': tools_cache,
        'sha256': {os.path.relpath(path, REPO): sha256(path) for path in inputs if path.is_file()},
    })
    timings['permissionsStart'] = time.monotonic_ns()
    with (output / 'permissions.json').open('wb') as log:
        subprocess.run([runtime_path, 'permissions', 'status', '--json'], cwd=REPO, check=True, stdout=log, timeout=15)
    permission_receipt = read_json(output / 'permissions.json')
    if Path(permission_receipt['identity']['executable']).resolve() != (REPO / runtime_path).resolve():
        raise RuntimeError('Permission preflight did not run under the prepared OpenDesk identity')
    required = {'accessibility', 'screen-capture', 'input-monitoring'}
    missing = required - {row['id'] for row in permission_receipt['permissions'] if row['status'] == 'granted'}
    if missing:
        raise RuntimeError('Missing OpenDesk permissions: ' + ', '.join(sorted(missing)))
    variables = {
        'OPENDESK_DRAFT_TOOLS': str(tools), 'OPENDESK_DRAFT_OUTPUT': str(output),
        'OPENDESK_DRAFT_WINDOW_TITLE': TITLE,
        'OPENDESK_DRAFT_PREFLIGHT': '1' if args.preflight else '0',
        'OPENDESK_DRAFT_CONTROLLED_CHANGE': args.change or '',
        LEDGER_ENV: ledger['path'], DEVICE_ENV: str(ledger['device']), INODE_ENV: str(ledger['inode']),
    }
    modes = {'OPENDESK_DRAFT_FOCUS_LOSS': args.focus_loss,
             'OPENDESK_DRAFT_SAME_PROCESS_FOCUS_LOSS': args.same_process_focus_loss,
             'OPENDESK_DRAFT_CANCEL_HELD': args.cancel_held}
    variables.update({name: '1' if value else '0' for name, value in modes.items()})
    with ExitStack() as stack:
        reports = output / 'hid-reports.jsonl'
        monitor = stack.enter_context(owned_process([tools / 'hid-monitor'], reports))
        wait_ready(reports, monitor, monitor_identity)
        monitor_device = monitor_identity(reports)
        variables['OPENDESK_DRAFT_HID_DEVICE'] = monitor_device['usb_device_id']
        env = {**os.environ, **variables}
        live_reports = None
        if args.cancel_held:
            live_reports = stack.enter_context(reports.open(encoding='utf-8'))
            live_reports.readline()  # The monitor has already emitted its identity.
        fixture, _ = start_fixture(stack, output, 'fixture', args.seeded, tools, app, executable,
                                   same_process_focus_loss=args.same_process_focus_loss, change=args.change)
        ledger_lock = stack.enter_context(ExitStack())
        if args.busy:
            ledger_lock.enter_context(hold_c2_ledger(output, ledger))
        timings['runtimeStart'] = time.monotonic_ns()
        if args.prepare:
            print('cd ' + shlex.quote(str(REPO)), flush=True)
            for name, value in variables.items():
                print(f'export {name}={shlex.quote(value)}', flush=True)
            print(shlex.join(command), flush=True)
            print('Keep this runner open. Invoke the command once while the fixture remains focused.',
                  file=sys.stderr, flush=True)
        runtime = None if args.prepare else stack.enter_context(
            owned_process(command, output / 'opendesk.log', env=env, group=True))
        write_json(output / 'runtime-launch.json', {'pid': runtime.pid if runtime else None,
                                                   'executable': str(runtime_path), 'argv': command})
        deadline = time.monotonic() + (180 if args.prepare else 90)
        focus_injected = False
        cancel_sent = False
        while time.monotonic() < deadline:
            observe_timing_files(output, timings)
            if monitor.poll() is not None or fixture.poll() is not None:
                raise RuntimeError('The owned fixture or independent HID monitor exited during the run')
            if live_reports and not cancel_sent:
                held_signal = cancel_at_key_down(runtime, live_reports, monitor_device, EXPECTED[0])
                if held_signal:
                    write_json(output / 'held-cancel-signal.json', held_signal)
                    cancel_sent = True
            if args.focus_loss and not focus_injected and (output / 'focus-request.json').is_file():
                _, competing = start_fixture(stack, output, 'competing', True, tools, app, executable)
                write_json(output / 'focus-ready.json', read_json(competing))
                focus_injected = True
            if args.change and not focus_injected and (output / 'change-staged.json').is_file():
                stage_change(args, output, tools, executable, stack)
                focus_injected = True
            status = runtime.poll() if runtime else None
            if status is not None or (args.prepare and finished_receipt(output / 'observation.json')):
                timings['runtimeFinished'] = time.monotonic_ns()
                # Drain a possible late release callback after Runtime finished its report.
                time.sleep(0.15)
                if monitor.poll() is not None:
                    raise RuntimeError('The independent HID monitor exited before reconciliation')
                ledger_lock.close()
                if cancel_sent:
                    sequence = reserved_sequence(ledger)
                    write_json(output / 'held-cancel-reservation.json', {'inode': ledger['inode'], 'sequence': sequence})
                    inspect_cancel_draft(tools, output)
                    reconcile_cancel(runtime_path, output, env)
                if args.change and focus_injected:
                    reconcile_change(output, tools, fixture)
                timings['reconcileStart'] = time.monotonic_ns()
                result = evaluate(args, output, status)
                sources = ['runtime/summary.json', 'runtime-launch.json', 'fixture-state.json',
                           'permissions.json', 'observation.json', 'hid-reports.jsonl']
                sources += ['held-cancel-verification.json' if args.cancel_held else 'hid-verification.json']
                sources += sorted(path.name for path in output.glob('tap-*.json'))
                sources += [name for name in ('focus-final.json', 'competing-state.json', 'change-final.json',
                                             'change-checked.json', 'busy-ledger.json', 'cancelled-ax.json')
                            if (output / name).is_file()]
                if not args.preflight:
                    # The fixture still writes focus events to the live geometry files during teardown.
                    for visual in sorted(output.glob('*-visual.json')):
                        snapshot = output / ('capture-geometry-' + visual.name)
                        shutil.copyfile(visual, snapshot)
                        sources.append(snapshot.name)
                write_json(output / 'function.json', {'result': result, 'runtimeExitStatus': status,
                                                      'verifiedMonotonicNs': time.monotonic_ns(),
                                                      'sha256': {name: sha256(output / name) for name in sources}})
                capture_verified_windows(args, output, tools)
                observe_timing_files(output, timings)
                return status
            time.sleep(0.001 if live_reports and not cancel_sent else 0.025)
        raise RuntimeError('Timed out waiting for the Runtime draft receipt')


def observe_timing_files(output, timings):
    for name, filename in (('firstTapPrepared', 'tap-01.json'), ('ocrWritten', 'visual-capture.json')):
        if name not in timings and (output / filename).is_file():
            timings[name] = time.monotonic_ns()
    tap = output / 'tap-22.json'
    if 'finalTapObserved' not in timings and tap.is_file():
        try:
            if read_json(tap).get('state') == 'observed':
                timings['finalTapObserved'] = time.monotonic_ns()
        except (FileNotFoundError, json.JSONDecodeError):
            pass  # The Runtime may be writing this file on the current polling turn.


def reconcile_cancel(runtime_path, output, env):
    with (output / 'reconcile.log').open('wb') as log:
        subprocess.run([runtime_path, '-script', SOURCE / 'status.js', '-console-mode', 'script',
                        '-log-dir', str(output / 'reconcile-runtime')], cwd=REPO, check=True, env=env,
                       stdout=log, stderr=subprocess.STDOUT, timeout=20)


def inspect_cancel_draft(tools, output):
    fixture = read_json(output / 'fixture-state.json')
    write_json(output / 'cancelled-ax.json', inspect_fixture(tools, fixture))


def valid_ack_frame(frame_hex, sequence):
    if not isinstance(frame_hex, str) or not isinstance(sequence, int):
        return False
    try:
        frame = bytes.fromhex(frame_hex)
    except ValueError:
        return False
    if len(frame) != 24:
        return False
    magic, major, minor, kind, flags, frame_id, size = struct.unpack_from('<2sBBBBIH', frame)
    echo, accepted, executed, sent, result, crc = struct.unpack_from('<IBBBBI', frame, 12)
    return (magic, major, minor, kind, flags, frame_id, size, echo, accepted, executed, sent, result, crc) == (
        b'TH', 1, 0, 0x70, 0, sequence, 8, sequence, 1, 1, 1, 0, zlib.crc32(frame[:-4]))


def parse_reports(path, identity):
    events = []
    for line in path.read_text(encoding='utf-8').splitlines()[1:]:
        row = json.loads(line)
        if row['type'] != 'report' or row['registry_id'] != identity['registry_id'] or row['report_id'] != 0:
            raise RuntimeError(f'Unexpected independent HID monitor event: {row}')
        packet = bytes.fromhex(row['bytes_hex'])
        if len(packet) != 8 or packet[:2] != b'\0\0' or any(packet[3:]):
            raise RuntimeError(f'Unexpected keyboard report: {row}')
        timestamp = row['monotonic_ns']
        if type(timestamp) is not int or timestamp <= (events[-1][1] if events else 0):
            raise RuntimeError(f'Unexpected keyboard report timestamp: {row}')
        events.append((packet[2], timestamp))
    return events


def reconcile(report, output, expected):
    reports = output / 'hid-reports.jsonl'
    identity = monitor_identity(reports)
    if identity is None:
        raise RuntimeError('Missing independent HID monitor ready record')
    events = parse_reports(reports, identity)
    references = [name for phase in report.get('phases', []) for name in phase.get('taps', [])]
    paths = sorted(output.glob('tap-*.json'))
    names = [path.name for path in paths]
    attempts = [read_json(path) for path in paths]
    # The tap files are written before calling the Runtime. Keep even a guard rejection
    # or an interrupted attempt without a response in the reconciliation evidence.
    taps = [(name, attempt) for name, attempt in zip(names, attempts)
            if attempt.get('state') not in ('prepared', 'guard_rejected')]
    pairs = []
    previous_sequence = previous_tx = 0
    for index, (name, attempt) in enumerate(taps):
        tap = attempt.get('result') or {}
        sequence, tx_string = tap.get('sequence'), tap.get('txMonotonicNs')
        usage = attempt['request']['usage']
        tx = int(tx_string) if isinstance(tx_string, str) and tx_string.isascii() and tx_string.isdecimal() else 0
        following = (taps[index + 1][1].get('result') or {}) if index + 1 < len(taps) else {}
        next_string = following.get('txMonotonicNs')
        next_tx = int(next_string) if isinstance(next_string, str) and next_string.isascii() and next_string.isdecimal() else 0
        next_tx = next_tx or float('inf')
        ack = tap.get('ack') or {}
        # The transport verifies the echoed wire sequence before it exposes an ACK.
        frame_valid = valid_ack_frame(ack.get('frameHex'), sequence)
        acknowledged = (frame_valid and ack.get('acknowledgedSequence') == sequence and ack.get('commandAccepted') is True and
                        ack.get('commandExecuted') is True and ack.get('hidReportSent') is True and
                        ack.get('resultCode') == 0)
        down = events[index * 2] if index * 2 < len(events) else (None, None)
        up = events[index * 2 + 1] if index * 2 + 1 < len(events) else (None, None)
        next_down = events[index * 2 + 2][1] if index * 2 + 2 < len(events) else float('inf')
        matched = (type(sequence) is int and previous_sequence < sequence <= 0xffffffff and
                   previous_tx < tx and tap.get('usage') == usage and 0 < usage <= 255 and
                   tap.get('state') == 'acknowledged' and acknowledged and tap.get('release') == 'verified' and
                   down[0] == usage and up[0] == 0 and tx <= down[1] < next_tx and down[1] < up[1] < next_down)
        pairs.append({'file': name, 'sequence': sequence, 'usage': usage, 'txMonotonicNs': tx_string, 'ack': ack,
                      'state': tap.get('state', attempt.get('state')), 'release': tap.get('release'), 'wireAckVerified': frame_valid,
                      'downMonotonicNs': str(down[1]) if down[1] is not None else None,
                      'upMonotonicNs': str(up[1]) if up[1] is not None else None, 'matched': matched})
        if type(sequence) is int and tx:
            previous_sequence, previous_tx = sequence, tx
    presses = [usage for usage, _ in events if usage]
    device = report.get('checks', {}).get('device', {}).get('deviceId')
    same_device = device == identity['usb_device_id']
    return {'identity': identity, 'expectedPresses': expected, 'presses': presses, 'reports': len(events),
            'releases': len(events) - len(presses), 'enterPresses': sum(key in (0x28, 0x58) for key in presses),
            'runtimeDevice': device, 'sameUsbDevice': same_device,
            'tapFiles': names, 'matchedBySequenceAndMonotonicTime': pairs,
            'complete': (same_device or (not expected and device is None)) and
            tuple(presses) == expected and len(events) == 2 * len(expected) and
            names == references and len(pairs) == len(expected) == report.get('keyCommandsAttempted') and
            all(pair['matched'] for pair in pairs)}


def no_submission(state):
    return state['enterEvents'] == state['submitAttempts'] == 0 and state['submissionEvents'] == []


def seed_preserved(state):
    return (state['editorValue'] == SEED and state['changes'] == state['insertTextCalls'] ==
            state['setMarkedTextCalls'] == 0 and state['markedText'] is False and no_submission(state))


def verify_change(args, report, output, fixture):
    request = read_json(output / 'change-request.json')
    ready = read_json(output / 'change-ready.json')
    after = read_json(output / 'change-final.json')
    ax = read_json(output / 'change-checked.json')['ax']
    last = read_json(output / 'tap-06.json')['after']
    rejected = read_json(output / 'tap-07.json')
    expected_selection = [0, 1] if args.change == 'selection' else [2, 0]
    expected_mark = [1, 1] if args.change == 'composition' else None
    expected_source = ABC if args.change == 'input-source' else PINYIN
    return (request['change'] == ready['change'] == args.change and request['keysCompleted'] == 6 and
            all(last[key] == request['baseline'][key] for key in ('ax', 'appKit')) and
            (request['pid'], request['windowID']) == (fixture['pid'], fixture['windowID']) and
            report['result'] == 'stop_and_reconcile_read_only' and report['reason'] == CHANGE_REJECTIONS[args.change] and
            rejected['state'] == 'guard_rejected' and 'result' not in rejected and
            rejected['error']['message'] == report['reason'] and
            report['reconciliation']['appKit'] == ready['primary'] == fixture and
            last['appKit']['editorValue'] == fixture['editorValue'] == ax['value'] == '你好' and
            last['appKit']['selection'] == [2, 0] and last['appKit']['markedText'] is False and
            request['baseline']['inspection']['inputSource'] == PINYIN and
            ax == ready['ax'] and ax['focused'] is True and ax['inputSource'] == expected_source and
            [ax['caret'], ax['selectionLength']] == fixture['selection'] == expected_selection and
            ax.get('markedRange') == expected_mark and fixture['markedText'] == (expected_mark is not None) and
            (expected_mark is None or fixture['markedRange'] == expected_mark) and
            after == ready['second'] and after['pid'] == fixture['pid'] and after['windowID'] != fixture['windowID'] and
            after['value'] == SEED and after['selection'] == [4, 0] and not after['focused'] and not after['markedText'] and
            no_submission(after))


def evaluate(args, output, runtime_status):
    evidence = read_json(output / 'provenance.json')
    runtime = read_json(output / 'runtime/summary.json')
    if runtime['source'] != 'file:' + evidence['scriptPath'] or runtime['script_hash'] != evidence['scriptSHA256']:
        raise RuntimeError('Runtime summary does not match the recorded script path and digest')
    if args.cancel_held:
        return verify_held_cancel(output, runtime_status)
    report_path = output / 'observation.json'
    report = read_json(report_path) if report_path.is_file() else {}
    expected = EXPECTED
    if args.seeded or args.preflight or args.busy or args.same_process_focus_loss:
        expected = ()
    elif args.focus_loss:
        expected = EXPECTED[:2]
    elif args.change:
        expected = EXPECTED[:6]
    verification = reconcile(report, output, expected)
    write_json(output / 'hid-verification.json', verification)
    if report and report['scriptPath'] != evidence['scriptPath']:
        raise RuntimeError('Loaded script does not match the public example path')
    if not report or not verification['complete'] or verification['enterPresses'] or runtime_status not in (0, None):
        raise RuntimeError('Runtime receipt or independent HID reconciliation failed. '
                           f'Result={report.get("result")}, reason={report.get("reason")}')
    fixture = read_json(output / 'fixture-state.json')
    if not no_submission(fixture):
        raise RuntimeError('Original fixture observed Enter or a local submission attempt')
    if args.preflight:
        ok = (report.get('result') == 'preflight_verified' and fixture['editorValue'] == '' and
              fixture['markedText'] is False)
    elif args.busy:
        ledger = read_json(output / 'busy-ledger.json')
        recovery = report.get('reconciliation', {})
        ok = (report.get('result') == 'stopped_before_input' and report.get('reason') == 'device_busy' and
              report['checks']['device']['state'] == 'busy' and ledger['sameFile'] and ledger['bytesUnchanged'] and
              recovery.get('ax', {}).get('value') == recovery.get('appKit', {}).get('editorValue') ==
              fixture['editorValue'] == '' and fixture['markedText'] is False)
        if ok:
            return 'controlled_ledger_busy_verified'
    elif args.seeded:
        ok = (report.get('result') == 'stopped_before_input' and
              report.get('reason') == 'existing_or_unrecognized_draft_preserved' and seed_preserved(fixture) and
              report['pre']['ax']['value'] == fixture['editorValue'] and
              report['pre']['appKit']['selection'] == fixture['selection'])
    elif args.same_process_focus_loss:
        guard = report.get('nativeFocusGuard', {})
        ok = (report.get('result') == 'same_process_focus_loss_verified' and
              guard['competing']['pid'] == fixture['pid'] and guard['competing']['windowID'] != fixture['windowID'] and
              guard['result']['state'] == 'target_changed' and 'sequence' not in guard['result'] and
              guard['after'] == guard['competing'] and
              fixture['editorValue'] == '' and no_submission(guard['after']))
    elif args.focus_loss:
        competing = read_json(output / 'competing-state.json')
        after_second = read_json(output / 'tap-02.json')['after']['appKit']
        ok = (report.get('result') == 'stop_and_reconcile_read_only' and
              report.get('reason') in ('target_app_not_foreground', 'target_window_not_focused_or_unresolved') and
              read_json(output / 'tap-03.json')['state'] == 'guard_rejected' and
              report.get('reconciliation', {}).get('appKit') == after_second == fixture and
              fixture['pid'] != competing['pid'] and seed_preserved(competing))
    elif args.change:
        if verify_change(args, report, output, fixture):
            return f'controlled_{args.change.replace("-", "_")}_verified'
        ok = False
    else:
        post = report.get('post', {})
        ok = (report.get('result') == 'draft_verified' and fixture['editorValue'] == DRAFT and
              fixture['markedText'] is False and
              post.get('ax', {}).get('value') == post.get('appKit', {}).get('editorValue') == DRAFT)
    if not ok:
        raise RuntimeError(f'Runtime and AppKit receipts did not verify the scenario: {report.get("reason")}')
    return report['result']


def verify_held_cancel(output, runtime_status):
    signal_receipt = read_json(output / 'held-cancel-signal.json')
    held = read_json(output / 'fixture-state.json')
    ax = read_json(output / 'cancelled-ax.json')
    runtime = read_json(output / 'runtime/summary.json')
    reservation = read_json(output / 'held-cancel-reservation.json')
    observation = read_json(output / 'observation.json')
    initial = observation['checks']['device']
    reports = output / 'hid-reports.jsonl'
    identity = monitor_identity(reports)
    edges = parse_reports(reports, identity)
    rows = [json.loads(line) for line in reports.read_text().splitlines()[1:]]
    if (runtime_status in (0, None) or runtime['status'] not in ('canceled', 'cancelled') or
            [usage for usage, _ in edges] != [EXPECTED[0], 0] or
            list(output.glob('tap-*.json')) != [output / 'tap-01.json'] or
            identity['usb_device_id'] != initial['deviceId'] or
            observation['scriptPath'] != read_json(output / 'provenance.json')['scriptPath'] or
            held['editorValue'] != 'n' or held['selection'] != [1, 0] or held['markedRange'] != [0, 1] or
            not no_submission(held) or ax['focused'] is not True or ax['value'] != held['editorValue'] or
            [ax['caret'], ax['selectionLength']] != held['selection'] or ax['markedRange'] != held['markedRange']):
        raise RuntimeError('Held-key cancellation did not preserve the expected first-key draft and release')
    call, accepted = cancellation_events(output / 'runtime/events.ndjson', runtime['execution_id'])
    down, up = [row['mach_absolute_ticks'] for row in rows]
    host = int(accepted['monotonicTicks'])
    ordering = (down == signal_receipt['keyDownTicks'] < signal_receipt['beforeSignalTicks'] <= host < up)
    summary = read_json(output / 'reconcile-runtime/summary.json')
    events = [json.loads(line) for line in (output / 'reconcile-runtime/events.ndjson').read_text().splitlines()]
    replies = [json.loads(event['message']) for event in events
               if event['executionId'] == summary['execution_id'] and event['source'] == 'console' and event['kind'] == 'log']
    expected = {'connectionFlags': 1, 'stuckFlags': 0, 'queueDepth': 0, 'lastExecutedSequence': reservation['sequence']}
    idle = (summary['status'] == 'succeeded' and len(replies) == 1 and replies[0]['state'] == 'ready' and
            replies[0]['deviceId'] == initial['deviceId'] and replies[0]['status'] == expected)
    write_json(output / 'held-cancel-verification.json', {
        'faultInjection': False, 'deviceId': identity['usb_device_id'], 'keyDownTicks': down, 'keyUpTicks': up,
        **signal_receipt, 'hostAcceptedCancelTicks': accepted['monotonicTicks'], 'hostAcceptedBeforeKeyUp': ordering,
        'tapCall': call, 'keyPresses': 1, 'keyReleases': 1,
        'enterPresses': sum(usage in (0x28, 0x58) for usage, _ in edges), 'localSubmitAttempts': held['submitAttempts'],
        'releaseAndIdle': idle, 'readOnlyReconciliation': replies, 'reservation': reservation})
    if not ordering or not idle:
        raise RuntimeError('Runtime cancellation timing or same-device idle reconciliation was not verified')
    return 'held_key_cancel_verified'


def typing_summary(verification):
    pairs = verification['matchedBySequenceAndMonotonicTime']
    edges = [(int(pair['downMonotonicNs']), int(pair['upMonotonicNs'])) for pair in pairs]
    span = edges[-1][1] - edges[0][0]
    held = sum(up - down for down, up in edges)
    return {'text': DRAFT, 'characterCount': len(DRAFT), 'keyPresses': len(edges),
            'hidFirstDownToLastUpMs': round(span / 1e6, 3), 'hidHeldTotalMs': round(held / 1e6, 3),
            'hidBetweenKeysTotalMs': round((span - held) / 1e6, 3)}


def write_verdict(output, timings, result, error, runtime_status, typing):
    timings['finished'] = time.monotonic_ns()
    intervals = {
        'prepareAndBuild': ('prepareStart', 'permissionsStart'),
        'permissionsAndFixture': ('permissionsStart', 'runtimeStart'),
        'axAndInput': ('firstTapPrepared', 'finalTapObserved'),
        'monitorDrainAndReadback': ('runtimeFinished', 'reconcileStart'),
        'reconcileAndCapture': ('reconcileStart', 'ocrWritten'),
        'total': ('start', 'finished'),
    }
    durations = {name: round((timings[end] - timings[start]) / 1e6, 3)
                 for name, (start, end) in intervals.items() if start in timings and end in timings}
    verdict = {'passed': error is None, 'result': result, 'error': error,
               'runtimeExitStatus': runtime_status, 'monotonicNs': timings, 'durationMs': durations}
    sessions = {}
    for name, filenames in (('original', ('fixture-state.json',)),
                            ('second', ('change-final.json', 'focus-final.json', 'competing-state.json',
                                        'change-staged.json', 'focus-ready.json'))):
        for filename in filenames:
            if (output / filename).is_file():
                state = read_json(output / filename)
                sessions[name] = {key: state[key] for key in ('pid', 'windowID', 'enterEvents',
                                                             'submitAttempts', 'submissionEvents')}
                break
    verdict['localSubmission'] = sessions
    if typing is not None:
        verdict['typing'] = typing
    write_json(output / 'verdict.json', verdict)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cases = parser.add_mutually_exclusive_group()
    cases.add_argument('--seeded', action='store_true', help='verify the pre-existing draft is preserved')
    cases.add_argument('--focus-loss', action='store_true', help='switch to a second owned window during the first pinyin phase')
    cases.add_argument('--same-process-focus-loss', action='store_true', help='verify the native guard against a different window in the same app')
    cases.add_argument('--change', choices=CHANGE_REJECTIONS, help='change one app/input state after the first phrase and require a read-only stop')
    cases.add_argument('--busy', action='store_true', help='verify zero input while the selected C2 ledger is locked read-only')
    cases.add_argument('--cancel-held', action='store_true', help='cancel the owned Runtime on its first physical key-down')
    parser.add_argument('--prepare', action='store_true', help='keep the owned helpers open for direct Runtime invocation')
    parser.add_argument('--preflight', action='store_true', help='verify the owned window and device without sending a key')
    parser.add_argument('--runtime', type=Path, default=DEFAULT_RUNTIME, help='signed built-in Runtime executable')
    parser.add_argument('--evidence-root', type=Path, default=DEFAULT_EVIDENCE, help='directory for new acceptance runs')
    args = parser.parse_args()
    if args.prepare and (args.busy or args.same_process_focus_loss or args.cancel_held or args.change):
        parser.error('busy, same-process focus, held cancellation and controlled changes must be owned by the runner')
    if args.preflight and (args.seeded or args.focus_loss or args.busy or
                           args.same_process_focus_loss or args.cancel_held or args.change):
        parser.error('--preflight requires the ordinary empty fixture')
    if platform.system() != 'Darwin':
        parser.error('macOS required')
    os.umask(0o077)
    WORK.mkdir(parents=True, exist_ok=True)
    args.evidence_root = args.evidence_root.resolve()
    args.evidence_root.mkdir(parents=True, exist_ok=True)
    with (WORK / '.run.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error('another public ESP32 draft run is active')
        case = 'fixture'
        if args.seeded:
            case = 'seeded'
        elif args.focus_loss:
            case = 'focus-loss'
        elif args.same_process_focus_loss:
            case = 'same-process-focus-loss'
        elif args.preflight:
            case = 'preflight'
        elif args.busy:
            case = 'busy'
        elif args.cancel_held:
            case = 'cancel-held'
        elif args.change:
            case = 'change-' + args.change
        output = Path(tempfile.mkdtemp(prefix=case + '-', dir=args.evidence_root))
        print(output, flush=True)
        status = None
        result = None
        error = None
        typing = None
        timings = {'start': time.monotonic_ns()}
        try:
            status = run_draft(args, output, timings)
        except (RuntimeError, OSError, ValueError, KeyError, subprocess.SubprocessError, KeyboardInterrupt) as failure:
            error = str(failure) or 'Interrupted by operator'
        function = output / 'function.json'
        try:
            if function.is_file():
                receipt = read_json(function)
                result = receipt['result']
                status = receipt['runtimeExitStatus']
                if result == 'draft_verified':
                    typing = typing_summary(read_json(output / 'hid-verification.json'))
        except (RuntimeError, OSError, ValueError, KeyError, TypeError) as failure:
            if error is None:
                error = str(failure)
        if error is None and result is None:
            error = 'The run did not produce an acceptance result'
        write_verdict(output, timings, result, error, status, typing)
        if error is not None:
            write_json(output / 'runner-error.json', {'error': error, 'runtimeExitStatus': status})
            print(error, file=sys.stderr, flush=True)
            return 1
        if typing is not None:
            print(f'已验证草稿「{typing["text"]}」，{typing["characterCount"]} 个字符，'
                  f'{typing["keyPresses"]} 次按键，本地模拟提交尝试 '
                  f'{read_json(output / "fixture-state.json")["submitAttempts"]} 次。')
            print(f'首键按下到末键释放 {typing["hidFirstDownToLastUpMs"] / 1000:.2f} 秒，'
                  f'启动到对账完成 {(timings["finished"] - timings["start"]) / 1e9:.2f} 秒。')
        print(result, flush=True)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
