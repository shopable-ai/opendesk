#!/usr/bin/env python3
"""Off-desktop verification. Uses a fake helper and a synthetic H.264 fixture."""
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / '.runtime/screen-recorder/bridge-build'
BRIDGE = BUILD / 'openscreen-session'
FAKE = r'''
import json, os, shutil, sys, time

def emit(event, **fields):
    print(json.dumps(dict(event=event, **fields)), flush=True)

mode = os.environ.get('FAKE_MODE')
assert os.getpgrp() == os.getpgid(os.getppid()), 'Helper escaped the bridge process group'
if sys.argv[1] == '--screen-access-status':
    time.sleep(0.15)
    emit('screen-access', granted=mode != 'denied')
    sys.exit()
assert mode != 'denied', 'Recording started after denied preflight'
path = json.loads(sys.argv[1])['outputs']['screenPath']
if mode == 'startup-error':
    emit('error', code='writer-failed-during-capture', message='fake writer error')
    sys.exit(0)
if mode != 'unsolicited':
    emit('ready')
    emit('recording-started', width=96, height=64)
    if mode == 'duplicate-start':
        emit('recording-started', width=96, height=64)
    command = sys.stdin.readline()
    if command == '':
        sys.exit(0)
    assert command == 'stop\n', repr(command)
if mode == 'bad-media':
    with open(path, 'wb') as output:
        output.write(b'invalid mp4')
elif mode not in ('unsolicited', 'mismatch'):
    shutil.copyfile(os.environ['FAKE_MP4'], path)
emit('recording-stopped', screenPath=path + ('.other' if mode == 'mismatch' else ''), droppedVideoFrames=2)
if mode == 'duplicate-stop':
    emit('recording-stopped', screenPath=path, droppedVideoFrames=2)
if mode == 'exit-error':
    sys.exit(9)
'''


class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=BUILD)
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.env = dict(os.environ, TMPDIR=self.temp.name, FAKE_MP4=str(BUILD / 'bridge-fixture.mp4'))
        self.helper = self.base / 'fake-helper'
        self.helper.write_text(f'#!{sys.executable}\n' + FAKE)
        self.helper.chmod(0o700)
        self.directory = Path(json.loads(self.run_bridge('create-session').stdout)['directory'])
        self.output = self.directory / 'capture.mp4'
        self.request = {
            'audio': {'system': {'enabled': False}, 'microphone': {'enabled': False}},
            'webcam': {'enabled': False},
            'outputs': {'screenPath': str(self.output)},
        }

    def run_bridge(self, *args, check=True, env=None):
        return subprocess.run([BRIDGE, *args], env=self.env if env is None else env, capture_output=True,
                              text=True, check=check, timeout=6)

    def status(self):
        return json.loads(self.run_bridge('status', self.directory).stdout)

    def record(self, mode='normal'):
        process = subprocess.Popen([BRIDGE, 'record', self.directory, self.helper, json.dumps(self.request)],
                                   env=dict(self.env, FAKE_MODE=mode), stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, text=True)
        self.addCleanup(self.reap, process)
        return process

    @staticmethod
    def reap(process):
        if process.poll() is None:
            process.kill()
        process.communicate(timeout=3)

    def wait_recording(self):
        for _ in range(100):
            status = self.status()
            if status['phase'] == 'recording':
                return
            self.assertEqual(status, {'phase': 'pending'})
            time.sleep(0.02)
        self.fail('Bridge never reached recording')

    def test_stale_window_does_not_launch_capture(self):
        self.request['source'] = {'type': 'window', 'windowId': 4294967295, 'windowOwnerPid': 2147483647}
        self.assert_failed(self.record(), 'TARGET_UNAVAILABLE')
        self.assertFalse(self.output.exists())

    def assert_failed(self, process, message):
        out, err = process.communicate(timeout=6)
        self.assertNotEqual(process.returncode, 0)
        self.assertEqual(out, '')
        self.assertIn(message, err)
        status = self.status()
        self.assertEqual(status['phase'], 'failed')
        self.assertIn(message, status['error'])
        self.run_bridge('cleanup', self.directory)
        self.assertFalse(self.directory.exists())

    def test_success_and_concurrent_controls(self):
        self.assertEqual(self.status(), {'phase': 'pending'})
        self.assertEqual(self.directory.stat().st_mode & 0o777, 0o700)
        process = self.record()
        self.wait_recording()
        second = self.record()
        self.assertIn('already used', second.communicate(timeout=6)[1])
        self.assertNotEqual(self.run_bridge('cleanup', self.directory, check=False).returncode, 0)
        self.run_bridge('stop', self.directory)
        self.run_bridge('stop', self.directory)
        out, err = process.communicate(timeout=6)
        self.assertEqual(process.returncode, 0, err)
        result = json.loads(out)
        self.assertEqual(result['output'], str(self.output))
        self.assertEqual((result['pixelWidth'], result['pixelHeight'], result['droppedVideoFrames']), (96, 64, 2))
        self.assertEqual(result['sizeBytes'], self.output.stat().st_size)
        self.assertGreater(result['durationMs'], 0)
        self.assertEqual(self.status(), {'phase': 'stopped'})
        self.assertIn('already used', self.record().communicate(timeout=6)[1])
        destination = self.base / 'recording.mp4'
        destination.write_bytes(b'previous recording')
        collision = self.run_bridge('publish', self.directory, destination, check=False)
        self.assertNotEqual(collision.returncode, 0)
        self.assertIn('already exists', collision.stderr)
        self.assertEqual(destination.read_bytes(), b'previous recording')
        self.assertEqual(self.output.stat().st_size, result['sizeBytes'])
        destination.unlink()
        self.assertEqual(self.run_bridge('publish', self.directory, destination).stdout, '')
        self.assertFalse(self.output.exists())
        self.assertEqual(destination.stat().st_size, result['sizeBytes'])
        self.assertEqual(self.run_bridge('publish', self.directory, destination).stdout, '')
        self.run_bridge('cleanup', self.directory)
        self.assertFalse(self.directory.exists())
        self.assertTrue(destination.is_file())

    def test_publish_requires_stopped_session(self):
        destination = self.base / 'recording.mp4'
        self.assertIn('Only a stopped session', self.run_bridge('publish', self.directory, destination, check=False).stderr)
        process = self.record()
        self.wait_recording()
        self.assertIn('still active', self.run_bridge('publish', self.directory, destination, check=False).stderr)
        self.assertFalse(destination.exists())
        self.run_bridge('stop', self.directory)
        process.communicate(timeout=6)
        self.assertEqual(process.returncode, 0)
        invalid = self.directory / 'also-private.mp4'
        self.assertIn('outside the session', self.run_bridge('publish', self.directory, invalid, check=False).stderr)
        self.assertIn('absolute .mp4', self.run_bridge('publish', self.directory, 'relative.mp4', check=False).stderr)
        self.assertEqual(self.run_bridge('publish', self.directory, destination).stdout, '')
        self.assertIn('No matching staged or published MP4', self.run_bridge('publish', self.directory, self.base / 'another.mp4', check=False).stderr)
        replacement = self.base / 'replacement.mp4'
        replacement.write_bytes(destination.read_bytes())
        replacement.replace(destination)
        self.assertIn('No matching staged or published MP4', self.run_bridge('publish', self.directory, destination, check=False).stderr)

    def test_denied_preflight(self):
        self.assert_failed(self.record('denied'), 'permission is unavailable')

    def test_stop_before_record(self):
        self.run_bridge('stop', self.directory)
        self.assert_failed(self.record(), 'canceled before OpenScreen started')

    def test_startup_error(self):
        self.assert_failed(self.record('startup-error'), 'fake writer error')

    def test_unsolicited_stop(self):
        self.assert_failed(self.record('unsolicited'), 'Unexpected, duplicate or mismatched')

    def test_duplicate_start(self):
        self.assert_failed(self.record('duplicate-start'), 'duplicate OpenScreen recording-started')

    def test_mismatched_stop(self):
        self.wait_for_stop_failure('mismatch', 'Unexpected, duplicate or mismatched')

    def test_duplicate_stop(self):
        self.wait_for_stop_failure('duplicate-stop', 'Unexpected, duplicate or mismatched')

    def test_nonzero_exit(self):
        self.wait_for_stop_failure('exit-error', 'exited abnormally')

    def test_invalid_media(self):
        self.wait_for_stop_failure('bad-media', 'Error')

    def wait_for_stop_failure(self, mode, message):
        process = self.record(mode)
        self.wait_recording()
        self.run_bridge('stop', self.directory)
        self.assert_failed(process, message)

    def test_signal_teardown_is_failure(self):
        process = self.record()
        self.wait_recording()
        process.send_signal(signal.SIGTERM)
        self.assert_failed(process, 'interrupted')

    def test_owner_lost(self):
        process = self.record()
        self.wait_recording()
        process.kill()
        process.communicate(timeout=6)
        self.assertEqual(self.status()['phase'], 'failed')
        self.run_bridge('cleanup', self.directory)

    def test_mismatched_request(self):
        self.request['outputs']['screenPath'] = str(self.base / 'foreign.mp4')
        self.assert_failed(self.record(), 'output must be the session')
        self.assertFalse((self.base / 'foreign.mp4').exists())

    def test_cleanup_scope(self):
        copied = Path(json.loads(self.run_bridge('create-session').stdout)['directory'])
        shutil.copyfile(self.directory / 'token', copied / 'token')
        self.assertIn('does not match', self.run_bridge('status', copied, check=False).stderr)
        foreign = self.base / 'foreign.mp4'
        foreign.write_bytes(b'untouched')
        self.output.symlink_to(foreign)
        self.assertNotEqual(self.run_bridge('cleanup', self.directory, check=False).returncode, 0)
        self.assertEqual(foreign.read_bytes(), b'untouched')
        self.output.unlink()
        unknown = self.directory / 'unknown'
        unknown.touch()
        self.assertNotEqual(self.run_bridge('cleanup', self.directory, check=False).returncode, 0)
        self.assertTrue(unknown.exists())
        unknown.unlink()
        self.run_bridge('cleanup', self.directory)


if __name__ == '__main__':
    if not BRIDGE.is_file():
        sys.exit('Build the bridge first with build.sh --build-only.')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=96x64:r=10',
                    '-t', '0.4', '-c:v', 'libx264', str(BUILD / 'bridge-fixture.mp4')], check=True)
    unittest.main()
