#!/usr/bin/env python3
"""Run the controlled OpenDesk ESP32 draft qualification on macOS."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import signal
import shutil
import subprocess
import sys
import tempfile
import time


SOURCE = Path(__file__).resolve().parent
REPO = SOURCE.parents[1]
WORK = REPO / '.runtime/tests/esp32-draft'
TOOLS = SOURCE / 'tools'
APP = WORK / 'OpenDeskDraftFixture.app'
EXECUTABLE = APP / 'Contents/MacOS/OpenDeskDraftFixture'
RUNTIME = Path('/Applications/OpenDesk.app/Contents/MacOS/opendesk')
PROTOCOL = REPO.parent / 'todo-user-vue/experiments/android-single-phone-hid/firmware/main'
PROTOCOL_SHA = {
    'hid_control_protocol.c': 'cdf05bd36a94d92f6227985120c64af3e037649491fbc3ec2edaf6a96e815580',
    'hid_control_protocol.h': '759517afb4a5c229b5c3505933f42abe8744792d249c8766d79838a16928f346',
}
EXPECTED_KEYS = tuple(0x2c if letter == ' ' else 0x36 if letter == ',' else ord(letter) - 93
                      for letter in 'nihao ,zuijin zenyang ')
STAGES = ('nihao', 'space1', 'comma', 'zuijin', 'space2', 'zenyang', 'space3')


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def run(*args, **options):
    return subprocess.run(args, cwd=REPO, check=True, **options)


def compile_tools(log, local, observe_only):
    built = [WORK / 'draft-hid']
    if local:
        EXECUTABLE.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(TOOLS / 'fixture-Info.plist', APP / 'Contents/Info.plist')
        run('xcrun', 'clang', '-fobjc-arc', '-Wall', '-Wextra', '-Werror', '-Wno-deprecated-declarations',
            '-framework', 'AppKit', '-framework', 'Carbon', TOOLS / 'draft_fixture.m', '-o', EXECUTABLE, stdout=log, stderr=log)
        run('/usr/bin/codesign', '--force', '--sign', '-', APP, stdout=log, stderr=log)
        built.append(EXECUTABLE)
    for name, expected in PROTOCOL_SHA.items():
        if not (PROTOCOL / name).is_file() or sha256(PROTOCOL / name) != expected:
            raise RuntimeError('pinned ESP32 protocol source unavailable: ' + name)
    run('xcrun', 'clang', '-fobjc-arc', '-Wall', '-Wextra', '-Werror', '-Wno-deprecated-declarations',
        '-framework', 'AppKit', '-framework', 'ApplicationServices', '-framework', 'Carbon', '-framework', 'IOKit',
        '-I', PROTOCOL, TOOLS / 'draft_hid.m', TOOLS / 'vendor_transport.c', PROTOCOL / 'hid_control_protocol.c',
        '-o', WORK / 'draft-hid', stdout=log, stderr=log)
    if not observe_only:
        run('xcrun', 'clang', '-Wall', '-Wextra', '-Werror', '-framework', 'IOKit', '-framework', 'CoreFoundation',
            TOOLS / 'hid_monitor.m', '-o', WORK / 'hid-monitor', stdout=log, stderr=log)
        run('xcrun', 'swiftc', '-warnings-as-errors', TOOLS / 'draft_visual.swift',
            '-o', WORK / 'draft-visual', stdout=log, stderr=log)
        built.extend([WORK / 'hid-monitor', WORK / 'draft-visual'])
    return built


def wait_ready(path, process, is_ready):
    for _ in range(100):
        if process.poll() is not None:
            break
        if path.exists():
            try:
                if is_ready(path.read_text(encoding='utf-8')):
                    return
            except (ValueError, IndexError):
                pass
        time.sleep(0.05)
    raise RuntimeError(path.name + ' failed readiness; inspect its run evidence')


def stop_owned(process):
    if process is not None and process.poll() is None:
        process.terminate()
        process.wait(timeout=5)


def stop_fixture(state, launcher):
    if state is not None and state.is_file():
        pid = json.loads(state.read_text())['pid']
        owned = subprocess.run(['/bin/ps', '-p', str(pid), '-o', 'comm='], capture_output=True, text=True)
        if owned.returncode == 0 and owned.stdout.strip() == str(EXECUTABLE):
            os.kill(pid, signal.SIGTERM)
    if launcher is not None:
        launcher.wait(timeout=5)


def check_hid(directory):
    rows = [json.loads(line) for line in (directory / 'hid-reports.jsonl').read_text().splitlines()]
    identity, *reports = rows
    if identity['type'] != 'ready' or any(row['type'] != 'report' or
            row['registry_id'] != identity['registry_id'] or row['report_id'] != 0 for row in reports):
        raise RuntimeError('monitor device removed, mismatched or unreadable')
    pressed = []
    held = None
    press_times = []
    release_times = []
    for row in reports:
        packet = bytes.fromhex(row['bytes_hex'])
        if len(packet) != 8 or packet[:2] != b'\0\0' or any(packet[3:]):
            raise RuntimeError('unexpected USB keyboard report shape')
        if packet[2]:
            if held is not None:
                raise RuntimeError('missing release between USB key reports')
            pressed.append(packet[2])
            held = row['monotonic_ns']
            press_times.append(held)
        elif held is not None:
            release_times.append(row['monotonic_ns'])
            held = None
    transmissions = []
    for name in STAGES:
        log = (directory / (name + '.log')).read_text()
        acknowledgements = set(re.findall(r'^ACK seq=(\d+) acknowledged_sequence=\1 '
                                          r'command_accepted=1 command_executed=1 hid_report_sent=1 result_code=0$', log, re.M))
        for seq, key, timestamp in re.findall(r'^KEY_TX seq=(\d+) usage=(\d+) monotonic_ns=(\d+)$', log, re.M):
            transmissions.append({'stage': name, 'seq': int(seq), 'key': int(key), 'txNs': int(timestamp),
                                  'ack': seq in acknowledgements})
    paired = []
    for index, (tx, key, down, up) in enumerate(zip(transmissions, pressed, press_times, release_times)):
        next_tx = transmissions[index + 1]['txNs'] if index + 1 < len(transmissions) else float('inf')
        next_down = press_times[index + 1] if index + 1 < len(press_times) else float('inf')
        # The completion ACK can precede the independent callback for release.
        matched = tx['key'] == key and tx['ack'] and tx['txNs'] <= down < next_tx and down < up < next_down
        paired.append({**tx, 'downNs': down, 'upNs': up, 'matched': matched})
    return {
        'identity': identity, 'reports': len(reports), 'presses': pressed, 'releases': len(release_times),
        'expectedPresses': EXPECTED_KEYS, 'enterPresses': sum(key in (0x28, 0x58) for key in pressed),
        'matchedBySequenceAndMonotonicTime': paired,
        'complete': tuple(pressed) == EXPECTED_KEYS and len(release_times) == len(paired) == len(transmissions) == len(EXPECTED_KEYS)
                    and held is None and len({tx['seq'] for tx in transmissions}) == len(paired)
                    and all(row['matched'] for row in paired),
    }


def execute(args, output):
    local = args.scenario in ('fixture', 'seeded')
    observe_only = args.inspect or args.scenario == 'seeded'
    app = APP if local else Path('/Applications/Discord.app')
    title = 'OpenDesk ESP32 Draft Fixture' if local else (args.window_title or '')
    fixture = monitor = state = None
    environment = os.environ.copy()
    environment.update(OPENDESK_DRAFT_TOOLS=str(WORK), OPENDESK_DRAFT_OUTPUT=str(output),
                       OPENDESK_DRAFT_SCENARIO='fixture' if local else 'discord',
                       OPENDESK_DRAFT_MODE='inspect' if observe_only else 'enter',
                       OPENDESK_DRAFT_WINDOW_TITLE=title)
    with (output / 'build.log').open('wb') as log:
        built = compile_tools(log, local, observe_only)
    with (app / 'Contents/Info.plist').open('rb') as file:
        bundle = plistlib.load(file)
    version = [bundle['CFBundleShortVersionString'], bundle['CFBundleVersion']]
    if not local and (version[0] not in ('10.0.424', '0.0.424') or version[1] != '0.0.424'):
        raise RuntimeError('Discord version outside observed range: ' + '/'.join(version))
    with (output / 'permissions.json').open('wb') as file:
        run(RUNTIME, 'permissions', 'status', '--json', stdout=file)
    permissions = json.loads((output / 'permissions.json').read_text())
    required = {'accessibility'} if observe_only else {'accessibility', 'screen-capture', 'input-monitoring'}
    granted = {row['id'] for row in permissions['permissions'] if row['status'] == 'granted'}
    if required - granted:
        raise RuntimeError('missing OpenDesk permissions: ' + ', '.join(sorted(required - granted)))
    provenance = {
        'macOS': platform.mac_ver()[0], 'bundle': bundle['CFBundleIdentifier'], 'version': version,
        'runtime': str(RUNTIME), 'runtimeSHA256': sha256(RUNTIME),
        'gitHEAD': run('git', 'rev-parse', 'HEAD', capture_output=True, text=True).stdout.strip(),
        'sourceSHA256': {str(path.relative_to(REPO)): sha256(path)
                         for path in [SOURCE / 'run.py', SOURCE / 'observe.js', *sorted(TOOLS.glob('*'))] if path.is_file()},
        'protocolSHA256': PROTOCOL_SHA,
        'builtExecutableSHA256': {str(path.relative_to(REPO)): sha256(path) for path in built},
    }
    write_json(output / 'provenance.json', provenance)

    with (output / 'hid-reports.jsonl').open('wb') as reports, (output / 'fixture.log').open('wb') as fixture_log:
        try:
            if not observe_only:
                monitor = subprocess.Popen([WORK / 'hid-monitor'], stdout=reports, stderr=subprocess.STDOUT)
                wait_ready(output / 'hid-reports.jsonl', monitor,
                           lambda text: json.loads(text.splitlines()[0])['type'] == 'ready')
            if local:
                state = output / 'fixture-state.json'
                fixture_args = ['/usr/bin/open', '-n', '-W', APP, '--args', state]
                if args.scenario == 'seeded':
                    fixture_args += ['--seeded']
                fixture = subprocess.Popen(fixture_args, stdout=fixture_log, stderr=subprocess.STDOUT)
                wait_ready(state, fixture, lambda text: json.loads(text)['windowID'] > 0)
                time.sleep(0.35)  # Allow the owned window's activation animation to settle.
            with (output / 'opendesk.log').open('wb') as log:
                run(RUNTIME, '-script', SOURCE / 'observe.js', '-timeout', '2', '-console-mode', 'script',
                    '-log-dir', output / 'opendesk', env=environment, stdout=log, stderr=subprocess.STDOUT)
        finally:
            stop_owned(monitor)
            stop_fixture(state, fixture)
    observation = json.loads((output / 'observation.json').read_text())
    if args.scenario == 'seeded':
        state = json.loads((output / 'fixture-state.json').read_text())
        return (observation.get('reason') == 'existing_or_unrecognized_draft_preserved' and
                observation['keyCommandsAttempted'] == 0 and state['editorValue'] == '预留草稿' and state['changes'] == 0)
    print(observation['result'] + (' ' + observation['reason'] if observation.get('reason') else ''), flush=True)
    if observe_only or observation['result'] != 'draft_verified':
        return observation['result'] == 'observed_empty_draft'
    verification = check_hid(output)
    write_json(output / 'hid-verification.json', verification)
    if local:
        state = json.loads((output / 'fixture-state.json').read_text())
        if (state['editorValue'] != '你好，最近怎样' or state['markedText'] or state['enterEvents'] or
                state['submitAttempts'] or state['submissionEvents']):
            raise RuntimeError('independent AppKit fixture receipt did not confirm committed draft')
    return verification['complete']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scenario', choices=('fixture', 'seeded', 'discord'))
    parser.add_argument('--inspect', action='store_true', help='observe the focused editor without sending USB commands')
    parser.add_argument('--window-title', help='exact approved Discord conversation window title')
    parser.add_argument('--runtime', type=Path, help='signed built-in Runtime for fixture or seeded')
    args = parser.parse_args()
    if args.scenario in ('fixture', 'seeded') and not args.inspect:
        script = REPO / 'examples/esp32-usb-hid/run.py'
        command = [sys.executable, '-B', str(script)]
        if args.scenario == 'seeded':
            command.append('--seeded')
        if args.runtime:
            command.extend(['--runtime', str(args.runtime)])
        os.execv(sys.executable, command)
    if args.scenario == 'discord' and not args.inspect and not args.window_title:
        parser.error('Discord input requires --window-title for the approved focused conversation')
    if platform.system() != 'Darwin':
        parser.error('macOS required')
    os.umask(0o077)
    WORK.mkdir(parents=True, exist_ok=True)
    with (WORK / '.run.lock').open('w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error('another ESP32 draft run is active')
        output = Path(tempfile.mkdtemp(prefix=args.scenario + '-', dir=WORK))
        print(output, flush=True)
        try:
            ok = execute(args, output)
        except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as error:
            print(error, flush=True)
            write_json(output / 'runner-error.json', {'error': str(error)})
            return 1
    return 0 if ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
