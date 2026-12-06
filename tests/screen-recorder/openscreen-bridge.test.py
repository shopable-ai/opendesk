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
BUILD = Path(os.environ.get('OPENDESK_SCREEN_RECORDER_BRIDGE_BUILD_DIR',
                            ROOT / '.runtime/screen-recorder/bridge-build')).resolve()
BRIDGE = BUILD / 'openscreen-session'
TEST_OUTPUT = ROOT / '.runtime/tests/screen-recorder'
FAKE = r'''
import json, os, shutil, sys, time

def emit(event, **fields):
    print(json.dumps(dict(event=event, **fields)), flush=True)

mode = os.environ.get('FAKE_MODE')
assert os.getpgrp() == os.getpgid(os.getppid()), 'Helper escaped the bridge process group'
if sys.argv[1] == '--screen-access-status':
    time.sleep(0.15)
    guarded = {} if mode == 'stock-helper' else {'guardedRegionVersion': 1}
    if mode != 'missing-watermark-capability':
        guarded['watermarkVersion'] = 1
    if mode != 'missing-combined-capability':
        guarded['cameraWatermarkVersion'] = 1
    emit('screen-access', granted=mode != 'denied', **guarded)
    sys.exit()
if sys.argv[1] in ('--camera-status', '--request-camera-access'):
    shapes = {} if mode == 'legacy-camera' else {'cameraShapes': ['rectangle', 'circle']}
    emit('camera-status', cameraPiPVersion=2 if mode == 'wrong-camera-capability' else 1, authorization='denied' if mode == 'camera-denied' else 'authorized',
         devices=[] if mode == 'camera-missing' else [{'id': 'fixture-camera', 'label': 'Fixture Camera'}], **shapes)
    sys.exit()
assert mode != 'denied', 'Recording started after denied preflight'
request = json.loads(sys.argv[1])
path = request['outputs']['screenPath']
if mode == 'startup-error':
    emit('error', code='writer-failed-during-capture', message='fake writer error')
    sys.exit(0)
if mode == 'missing-microphone':
    emit('warning', code='microphone-defaulted', message='Selected microphone replaced with default input')
if mode != 'unsolicited':
    emit('ready')
    required = request.get('excludedWindowIds', [])
    if required and mode != 'missing-exclusion':
        resolved = required[:-1] if mode == 'partial-exclusion' else required + [42]
        emit('capture-window-exclusion', requestedWindowIds=required, resolvedWindowIds=resolved)
    if request.get('source', {}).get('type') == 'region' and mode != 'stock-region':
        region = dict(request['source']['bounds'])
        if mode == 'misplaced-region':
            region['x'] += 1
        geometry = dict(request['source']['displayGeometry'])
        if mode == 'wrong-display-geometry':
            geometry['scale'] = 1
        emit('capture-region', displayId=request['source']['displayId'], **region,
             displayGeometry=geometry, pixelWidth=94 if mode == 'wrong-region-resolution' else 96, pixelHeight=64)
    camera = {'cameraPiPVersion': 1} if request['webcam']['enabled'] and mode != 'missing-camera-confirmation' else {}
    if request.get('watermark') and mode != 'missing-watermark-confirmation':
        camera['watermarkVersion'] = 1
    if request.get('watermark') and request['webcam']['enabled'] and mode != 'missing-combined-confirmation':
        camera['cameraWatermarkVersion'] = True if mode == 'wrong-combined-confirmation' else 1
    emit('recording-started', width=96, height=64, **camera)
    if mode == 'duplicate-start':
        emit('recording-started', width=96, height=64)
    command = sys.stdin.readline()
    if command == '':
        sys.exit(0)
    assert command == 'stop\n', repr(command)
    if mode == 'camera-lost':
        emit('error', code='CAMERA_FRAMES_UNAVAILABLE', message='Camera PiP could not continue.')
        sys.exit()
    if mode == 'missing-system-audio':
        emit('warning', code='system-audio-unavailable', message='System audio stream stopped')
if mode == 'bad-media':
    with open(path, 'wb') as output:
        output.write(b'invalid mp4')
elif mode not in ('unsolicited', 'mismatch'):
    shutil.copyfile(os.environ['FAKE_MP4'], path)
shape = request['webcam'].get('shape')
shape_receipt = {} if not shape or mode == 'missing-shape' else {'cameraShape': 'rectangle' if mode == 'wrong-shape' else shape}
emit('recording-stopped', screenPath=path + ('.other' if mode == 'mismatch' else ''), droppedVideoFrames=2, **shape_receipt)
if mode == 'duplicate-stop':
    emit('recording-stopped', screenPath=path, droppedVideoFrames=2)
if mode == 'exit-error':
    sys.exit(9)
'''


class BridgeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not BRIDGE.is_file():
            raise FileNotFoundError(f'{BRIDGE} is missing. Build the bridge first with build.sh --build-only.')
        TEST_OUTPUT.mkdir(parents=True, exist_ok=True)
        workspace = tempfile.TemporaryDirectory(prefix='bridge-', dir=TEST_OUTPUT)
        cls.addClassCleanup(workspace.cleanup)
        cls.workspace = Path(workspace.name)
        cls.fixture = cls.workspace / 'fixture.mp4'
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=96x64:r=10',
                        '-t', '0.4', '-c:v', 'libx264', str(cls.fixture)], check=True)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=self.workspace)
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.env = dict(os.environ, TMPDIR=self.temp.name, FAKE_MP4=str(self.fixture))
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

    def test_invalid_spotlight_does_not_reach_appkit_or_capture(self):
        self.request['source'] = {'type': 'display', 'displayId': 1}
        self.request['spotlight'] = dict(mode='fixed', radius=46, opacity=60, x=0.75, y=0.25)
        self.assert_failed(self.record(), 'INVALID_SPOTLIGHT')
        self.assertFalse(self.output.exists())

    def test_window_spotlight_is_rejected_before_appkit_or_capture(self):
        self.request['source'] = dict(type='window', windowId=8, windowOwnerPid=9)
        self.request['spotlight'] = dict(mode='fixed', radius=23, opacity=60, x=0.75, y=0.25)
        self.assert_failed(self.record(), 'SPOTLIGHT_SOURCE_UNSUPPORTED')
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

    def region_request(self):
        self.request['source'] = {'type': 'region', 'displayId': 1,
                                  'displayGeometry': {'x': -1920, 'y': 0, 'width': 1920, 'height': 1080,
                                                      'pixelWidth': 3840, 'pixelHeight': 2160, 'scale': 2},
                                  'bounds': {'x': -540, 'y': 112, 'width': 48, 'height': 32}}
        self.request['excludedWindowIds'] = [77]

    def test_region_receipt_requires_confirmed_crop_and_decodable_dimensions(self):
        self.region_request()
        process = self.record()
        self.wait_recording()
        self.run_bridge('stop', self.directory)
        out, err = process.communicate(timeout=6)
        self.assertEqual(process.returncode, 0, err)
        result = json.loads(out)
        self.assertEqual(result['confirmedRegion'], {'displayId': 1, **self.request['source']['bounds'],
                                                     'displayGeometry': self.request['source']['displayGeometry']})
        self.assertEqual((result['pixelWidth'], result['pixelHeight']), (96, 64))
        self.assertEqual(result['confirmedExcludedWindowIds'], [77])
        self.run_bridge('cleanup', self.directory)

    def test_region_start_rejects_helper_without_crop_confirmation(self):
        self.region_request()
        self.assert_failed(self.record('stock-region'), 'OPENSCREEN_REGION_NOT_CONFIRMED')

    def test_region_start_rejects_stock_helper(self):
        self.region_request()
        self.assert_failed(self.record('stock-helper'), 'OPENSCREEN_REGION_HELPER_UNAVAILABLE')

    def test_region_start_rejects_incorrect_crop_origin(self):
        self.region_request()
        self.assert_failed(self.record('misplaced-region'), 'OPENSCREEN_REGION_NOT_CONFIRMED')

    def test_region_start_rejects_changed_display_geometry(self):
        self.region_request()
        self.assert_failed(self.record('wrong-display-geometry'), 'OPENSCREEN_REGION_NOT_CONFIRMED')

    def test_region_start_rejects_inconsistent_dimensions(self):
        self.region_request()
        self.assert_failed(self.record('wrong-region-resolution'), 'OPENSCREEN_REGION_NOT_CONFIRMED')

    def test_region_start_rejects_missing_exclusion_confirmation(self):
        self.region_request()
        self.assert_failed(self.record('missing-exclusion'), 'OPENSCREEN_WINDOW_EXCLUSION_NOT_CONFIRMED')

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

    def test_preflight_checks_output_without_publishing(self):
        destination = self.base / 'recording.mp4'
        self.assertEqual(self.run_bridge('preflight-publish', self.directory, destination).stdout, '')
        self.assertFalse(destination.exists())
        self.assertEqual(self.status(), {'phase': 'pending'})
        destination.write_bytes(b'previous recording')
        collision = self.run_bridge('preflight-publish', self.directory, destination, check=False)
        self.assertNotEqual(collision.returncode, 0)
        self.assertIn('already exists', collision.stderr)
        self.assertEqual(destination.read_bytes(), b'previous recording')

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

    def test_exclusions_are_confirmed_before_recording_can_be_published(self):
        self.request['excludedWindowIds'] = [25, 15]
        process = self.record()
        self.wait_recording()
        self.run_bridge('stop', self.directory)
        out, err = process.communicate(timeout=6)
        self.assertEqual(process.returncode, 0, err)
        self.assertEqual(json.loads(out)['confirmedExcludedWindowIds'], [15, 25])

    def camera_request(self):
        self.request['source'] = {'type': 'display', 'displayId': 1}
        self.request['webcam'] = {'enabled': True, 'deviceId': 'fixture-camera', 'position': 'top-left', 'widthPercent': 45}

    def test_camera_status_and_explicit_access_use_the_same_helper(self):
        for verb in ('camera-status', 'request-camera-access'):
            status = json.loads(self.run_bridge(verb, self.helper).stdout)
            self.assertEqual(status['cameraPiPVersion'], 1)
            self.assertEqual(status['cameraShapes'], ['rectangle', 'circle'])
            self.assertEqual(status['authorization'], 'authorized')
            self.assertEqual(status['devices'], [{'id': 'fixture-camera', 'label': 'Fixture Camera'}])

    def test_camera_request_requires_authorization(self):
        self.camera_request()
        self.assert_failed(self.record('camera-denied'), 'CAMERA_PERMISSION_REQUIRED')

    def test_camera_request_requires_selected_device(self):
        self.camera_request()
        self.assert_failed(self.record('camera-missing'), 'CAMERA_DEVICE_UNAVAILABLE')

    def test_camera_request_requires_valid_geometry(self):
        self.camera_request()
        self.request['webcam']['widthPercent'] = 99
        self.assert_failed(self.record(), 'CAMERA_PIP_INVALID')

    def test_camera_request_requires_first_composed_frame_confirmation(self):
        self.camera_request()
        self.assert_failed(self.record('missing-camera-confirmation'), 'CAMERA_PIP_NOT_CONFIRMED')

    def test_camera_loss_prevents_publish(self):
        self.camera_request()
        self.wait_for_stop_failure('camera-lost', 'CAMERA_FRAMES_UNAVAILABLE')

    def test_camera_confirmation_is_carried_to_final_receipt(self):
        self.camera_request()
        process = self.record('legacy-camera')
        self.wait_recording()
        self.run_bridge('stop', self.directory)
        out, err = process.communicate(timeout=6)
        self.assertEqual(process.returncode, 0, err)
        self.assertEqual(json.loads(out)['cameraPiPVersion'], 1)
        self.assertNotIn('cameraShape', json.loads(out))

    def test_circle_requires_advertised_support(self):
        self.camera_request()
        self.request['webcam']['shape'] = 'circle'
        self.assert_failed(self.record('legacy-camera'), 'CAMERA_SHAPE_UNAVAILABLE')

    def test_circle_requires_terminal_confirmation(self):
        self.camera_request()
        self.request['webcam']['shape'] = 'circle'
        self.wait_for_stop_failure('missing-shape', 'CAMERA_SHAPE_NOT_CONFIRMED')

    def test_circle_rejects_wrong_terminal_shape(self):
        self.camera_request()
        self.request['webcam']['shape'] = 'circle'
        self.wait_for_stop_failure('wrong-shape', 'CAMERA_SHAPE_NOT_CONFIRMED')

    def test_circle_confirmation_is_carried_to_final_receipt(self):
        self.camera_request()
        self.request['webcam']['shape'] = 'circle'
        process = self.record()
        self.wait_recording()
        self.run_bridge('stop', self.directory)
        out, err = process.communicate(timeout=6)
        self.assertEqual(process.returncode, 0, err)
        self.assertEqual(json.loads(out)['cameraShape'], 'circle')

    def test_watermark_capability_missing(self):
        self.request['watermark'] = {'kind': 'image'}
        sidecar = self.directory / 'watermark-source'
        sidecar.touch(mode=0o600)
        self.assert_failed(self.record('missing-watermark-capability'), 'OPENSCREEN_WATERMARK_HELPER_UNAVAILABLE')

    def test_camera_capability_wrong(self):
        self.camera_request()
        self.request['watermark'] = {'kind': 'image'}
        sidecar = self.directory / 'watermark-source'
        sidecar.touch(mode=0o600)
        self.assert_failed(self.record('wrong-camera-capability'), 'CAMERA_PIP_HELPER_UNAVAILABLE')

    def test_watermark_confirmation_missing(self):
        self.request['watermark'] = {'kind': 'image'}
        sidecar = self.directory / 'watermark-source'
        sidecar.touch(mode=0o600)
        self.assert_failed(self.record('missing-watermark-confirmation'), 'OPENSCREEN_WATERMARK_NOT_CONFIRMED')

    def test_combined_capability_missing(self):
        self.camera_request()
        self.request['watermark'] = {'kind': 'image'}
        sidecar = self.directory / 'watermark-source'
        sidecar.touch(mode=0o600)
        self.assert_failed(self.record('missing-combined-capability'), 'OPENSCREEN_CAMERA_WATERMARK_HELPER_UNAVAILABLE')

    def test_combined_confirmation_missing(self):
        self.camera_request()
        self.request['watermark'] = {'kind': 'image'}
        sidecar = self.directory / 'watermark-source'
        sidecar.touch(mode=0o600)
        self.assert_failed(self.record('missing-combined-confirmation'), 'OPENSCREEN_CAMERA_WATERMARK_NOT_CONFIRMED')

    def test_combined_confirmation_wrong_type(self):
        self.camera_request()
        self.request['watermark'] = {'kind': 'image'}
        sidecar = self.directory / 'watermark-source'
        sidecar.touch(mode=0o600)
        self.assert_failed(self.record('wrong-combined-confirmation'), 'OPENSCREEN_CAMERA_WATERMARK_NOT_CONFIRMED')

    def test_combined_confirmation_is_carried_to_final_receipt(self):
        self.camera_request()
        self.request['watermark'] = {'kind': 'text'}
        process = self.record()
        self.wait_recording()
        self.run_bridge('stop', self.directory)
        out, err = process.communicate(timeout=6)
        self.assertEqual(process.returncode, 0, err)
        result = json.loads(out)
        self.assertEqual([result[key] for key in ('cameraPiPVersion', 'watermarkVersion', 'cameraWatermarkVersion')], [1, 1, 1])

    def test_exclusions_are_not_assumed_without_a_helper_event(self):
        self.request['excludedWindowIds'] = [15, 25]
        self.assert_failed(self.record('missing-exclusion'), 'OPENSCREEN_WINDOW_EXCLUSION_NOT_CONFIRMED')

    def test_partial_exclusions_cannot_publish_a_recording(self):
        self.request['excludedWindowIds'] = [15, 25]
        self.assert_failed(self.record('partial-exclusion'), 'OPENSCREEN_WINDOW_EXCLUSION_NOT_CONFIRMED')

    @unittest.skipUnless(int(os.uname().release.split('.')[0]) >= 24, 'Microphone capture requires macOS 15')
    def test_requested_microphone_is_not_silently_replaced(self):
        self.request['audio']['microphone'] = {'enabled': True, 'gain': 1}
        self.assert_failed(self.record('missing-microphone'), 'microphone-defaulted')

    @unittest.skipUnless(int(os.uname().release.split('.')[0]) >= 24, 'Mixed capture requires macOS 15')
    def test_requested_mixed_audio_cannot_publish_after_a_source_reports_failure(self):
        self.request['audio']['microphone'] = {'enabled': True, 'gain': 1}
        self.request['audio']['system']['enabled'] = True
        self.wait_for_stop_failure('missing-system-audio', 'system-audio-unavailable')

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
    unittest.main()
