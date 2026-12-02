#!/usr/bin/env python3
"""R1.3 Gate 1 only: pinned OpenScreen, no Electron, no product integration."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import queue
import re
import shutil
import subprocess as sp
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.runtime/screen-recorder'
SOURCE = WORK / 'openscreen'
PIN = 'eb36b98b205b0b28e69935570f72267fd05b689c'
HELPER = 'openscreen-screencapturekit-helper'
PACKAGE = SOURCE / 'electron/native/screencapturekit'
RECEIPT = WORK / 'openscreen-prepared.json'


def run(*args, timeout=60):
    p = sp.run(args, text=True, stdout=sp.PIPE, stderr=sp.PIPE, timeout=timeout)
    if p.returncode:
        raise RuntimeError(f'{args[0]} exit {p.returncode}: {p.stderr}\n{p.stdout}')
    return p.stdout.strip()


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n')


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest() if hasattr(hashlib, 'file_digest') else hashlib.sha256(f.read()).hexdigest()


def checkout():
    if run('git', '-C', str(SOURCE), 'rev-parse', 'HEAD') != PIN:
        raise RuntimeError('Wrong upstream commit; do not reset an existing checkout')
    if run('git', '-C', str(SOURCE), 'status', '--porcelain'):
        raise RuntimeError('Upstream checkout has changes; inspect without overwriting')


def permission(helper):
    event = json.loads(run(str(helper), '--screen-access-status'))
    if event.get('event') != 'screen-access' or event.get('granted') is not True:
        raise RuntimeError('Screen recording not granted for this launch identity; authorize manually and retry')
    return event


def new_run(prefix):
    WORK.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix=prefix, dir=WORK))


def prepare():
    log = new_run('prepare-')
    print('Build evidence:', log, flush=True)
    environment = {name: run(*cmd) for name, cmd in {
        'macOS': ('sw_vers', '-productVersion'), 'arch': ('uname', '-m'),
        'xcode': ('xcodebuild', '-version'), 'swift': ('swift', '--version'),
        'sdk': ('xcrun', '--sdk', 'macosx', '--show-sdk-version')}.items()}
    write_json(log / 'environment.json', environment)
    if int(environment['macOS'].split('.')[0]) < 13:
        raise RuntimeError('macOS 13 or newer is required')
    if not SOURCE.exists():
        run('git', 'clone', '--branch', 'v2.4.0', '--single-branch',
            'https://github.com/getopenscreen/openscreen.git', str(SOURCE), timeout=600)
    checkout()
    build = ('swift', 'build', '--package-path', str(PACKAGE), '-c', 'release')
    with (log / 'build.log').open('w') as f:
        sp.run((*build, '--product', HELPER), stdout=f, stderr=sp.STDOUT, check=True, timeout=900)
    helper = (Path(run(*build, '--show-bin-path')) / HELPER).resolve(strict=True)
    if not os.access(helper, os.X_OK):
        raise RuntimeError('Helper not executable')
    deps = run('otool', '-L', str(helper))
    (log / 'dependencies.txt').write_text(deps + '\n')
    (log / 'file.txt').write_text(run('file', str(helper)) + '\n')
    receipt = {'upstream': PIN, 'helper': str(helper), 'bytes': helper.stat().st_size,
               'sha256': digest(helper), 'buildEvidence': str(log)}
    write_json(RECEIPT, receipt)
    print(json.dumps(receipt, indent=2), flush=True)
    print('Main display ID:', run('swift', '-e', 'import CoreGraphics; print(CGMainDisplayID())'))
    print('Permission:', permission(helper))


def process_tree(pid):
    rows = []
    for line in run('ps', '-axo', 'pid=,ppid=,comm=').splitlines():
        fields = line.strip().split(None, 2)
        if len(fields) == 3:
            rows.append((int(fields[0]), int(fields[1]), fields[2]))
    ids = {pid}
    while True:
        more = ids | {p for p, parent, _ in rows if parent in ids}
        if more == ids:
            break
        ids = more
    return [dict(pid=p, ppid=parent, command=c) for p, parent, c in rows if p in ids]


def uses_web_runtime(command):
    executable = Path(command).name
    return bool(re.search(r'electron|chromium|^node$', executable, re.I))


def capture(helper, request, directory, seconds=10):
    if not 0 < seconds <= 300:
        raise ValueError('Test capture duration must be positive and at most 300 seconds')
    events = []
    messages = queue.Queue()
    started = stop_sent = False
    p = sp.Popen([str(helper), json.dumps(request)], stdin=sp.PIPE, stdout=sp.PIPE,
                 stderr=sp.PIPE, text=True, encoding='utf-8', errors='replace', bufsize=1)

    def pump(stream, name, notify=False):
        with (directory / name).open('w') as log:
            for line in stream:
                log.write(line)
                log.flush()
                if notify:
                    messages.put(line)
        if notify:
            messages.put(None)

    threads = [threading.Thread(target=pump, args=(p.stdout, 'stdout.jsonl', True)),
               threading.Thread(target=pump, args=(p.stderr, 'stderr.log'))]
    for t in threads:
        t.start()

    def next_event(deadline):
        try:
            line = messages.get(timeout=max(0, deadline - time.monotonic()))
        except queue.Empty:
            return None
        if line is None:
            raise RuntimeError('Helper stdout closed before expected event')
        event = json.loads(line)
        events.append(event)
        if event.get('event') == 'error' or str(event.get('code', '')).startswith('writer-failed'):
            raise RuntimeError(f'Helper error: {event}')
        return event

    def wait_for(name, timeout):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            event = next_event(deadline)
            if event is None:
                break
            if event.get('event') == name:
                return event
            if event.get('event') == 'recording-stopped':
                raise RuntimeError('Recording stopped before requested stop')
        raise RuntimeError(f'Timed out waiting for {name}')

    def stop():
        p.stdin.write('stop\n')
        p.stdin.flush()

    try:
        wait_for('recording-started', 30)
        started = True
        print(f'RECORDING: display {request["source"]["displayId"]}', flush=True)
        tree = process_tree(p.pid)
        write_json(directory / 'process-tree.json', tree)
        if not any(row['pid'] == p.pid for row in tree):
            raise RuntimeError('Helper missing from process snapshot')
        if any(uses_web_runtime(row['command']) for row in tree):
            raise RuntimeError('Unexpected Electron/Chromium/Node process in helper tree')
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            event = next_event(deadline)
            if event and event.get('event') == 'recording-stopped':
                raise RuntimeError('Unsolicited recording-stopped event')
        stop()
        stop_sent = True
        result = wait_for('recording-stopped', 45)
        if result.get('screenPath') != request['outputs']['screenPath']:
            raise RuntimeError('Stopped event returned wrong output path')
        if p.wait(timeout=15) != 0:
            raise RuntimeError('Helper did not exit normally')
        for t in threads:
            t.join(timeout=5)
        while not messages.empty():
            line = messages.get_nowait()
            if line is not None:
                event = json.loads(line)
                events.append(event)
                if event.get('event') == 'error':
                    raise RuntimeError(f'Late helper error: {event}')
        return result
    finally:
        if p.poll() is None:
            try:
                if started and not stop_sent:
                    stop()
                p.wait(timeout=10)
            except (sp.TimeoutExpired, OSError):
                # Failure cleanup only. Never considered a successful stop.
                p.terminate()
                try:
                    p.wait(timeout=5)
                except sp.TimeoutExpired:
                    p.kill()
                    p.wait()
        p.stdin.close()
        for t in threads:
            t.join(timeout=5)
        p.stdout.close()
        p.stderr.close()
        write_json(directory / 'events.json', events)


def verify_video(path, seconds=10):
    probe = json.loads(run('ffprobe', '-v', 'error', '-count_frames', '-show_streams',
                           '-show_format', '-of', 'json', str(path), timeout=120))
    streams = probe['streams']
    video = [s for s in streams if s.get('codec_type') == 'video']
    duration = float(probe['format']['duration'])
    if (len(video) != 1 or len(streams) != 1 or video[0].get('codec_name') != 'h264'
            or 'mp4' not in probe['format']['format_name'].split(',')
            or int(video[0].get('nb_read_frames', '0')) <= 0
            or not seconds - 2 <= duration <= seconds + 4):
        raise RuntimeError('Unexpected video tracks, codec, frame count or duration')
    run('ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-i', str(path),
        '-map', '0:v:0', '-f', 'null', '-', timeout=120)
    return probe


def record(display_id):
    if not 0 < display_id <= 0xffffffff:
        raise RuntimeError('Invalid display ID')
    for name in ('ffprobe', 'ffmpeg'):
        if not shutil.which(name):
            raise RuntimeError(f'{name} required for development acceptance')
    checkout()
    receipt = json.loads(RECEIPT.read_text())
    helper = Path(receipt['helper']).resolve(strict=True)
    if receipt['upstream'] != PIN or digest(helper) != receipt['sha256']:
        raise RuntimeError('Helper provenance mismatch; prepare again')
    permission(helper)
    directory = new_run('record-')
    print('Recording evidence:', directory, flush=True)
    output = directory / 'capture.mp4'
    request = {'schemaVersion': 1, 'source': {'type': 'display', 'sourceId': f'screen:{display_id}:0', 'displayId': display_id},
               'video': {'fps': 30, 'width': 1280, 'height': 720, 'hideSystemCursor': False},
               'audio': {'system': {'enabled': False}, 'microphone': {'enabled': False, 'gain': 1.0}},
               'webcam': {'enabled': False, 'width': 640, 'height': 480, 'fps': 30},
               'cursor': {'mode': 'system'}, 'outputs': {'screenPath': str(output)}}
    write_json(directory / 'request.json', request)
    report = {'status': 'FAIL', 'playback': 'NOT_RUN', 'helper': receipt, 'video': str(output)}
    try:
        report['stopped'] = capture(helper, request, directory)
        probe = verify_video(output)
        write_json(directory / 'ffprobe.json', probe)
        report.update(status='MEDIA_PASS_VISUAL_PENDING', duration=float(probe['format']['duration']),
                      bytes=output.stat().st_size, sha256=digest(output), fullDecode='PASS')
        run('open', '-a', 'QuickTime Player', str(output))
        report['playback'] = 'OPEN_REQUESTED_MANUAL_FIRST_LAST_CHECK_REQUIRED'
    except BaseException as exc:
        report['error'] = str(exc)
        raise
    finally:
        write_json(directory / 'report.json', report)
        print(json.dumps(report, indent=2), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    sub.add_parser('prepare')
    rec = sub.add_parser('record')
    rec.add_argument('--display-id', type=int, required=True)
    rec.add_argument('--confirm-safe-display', action='store_true', required=True,
                     help='Explicitly authorize this display after clearing private content and notifications')
    args = parser.parse_args()
    if platform.system() != 'Darwin':
        parser.error('Real ScreenCaptureKit build/record requires a macOS desktop')
    if args.action == 'prepare':
        prepare()
    else:
        record(args.display_id)


if __name__ == '__main__':
    main()
