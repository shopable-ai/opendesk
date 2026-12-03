"""Exercise native rejection before any helper preflight, AppKit window or capture."""
import json
import os
import pathlib
import subprocess
import sys
import tempfile

bridge = pathlib.Path(sys.argv[1]).resolve()
scratch = pathlib.Path(sys.argv[2]).resolve()
scratch.mkdir(parents=True, exist_ok=True)

with tempfile.TemporaryDirectory(prefix='drawing-gate-', dir=scratch) as temp:
    env = {**os.environ, 'TMPDIR': temp}
    helper = pathlib.Path(temp, 'offline-tripwire')
    tripwire = pathlib.Path(temp, 'helper-was-run')
    helper.write_text('#!/bin/sh\n: > "$DRAWING_OFFLINE_TRIPWIRE"\nexit 1\n')
    helper.chmod(0o700)
    env['DRAWING_OFFLINE_TRIPWIRE'] = str(tripwire)

    def run(*args, data=None):
        return subprocess.run([bridge, *args], env=env, input=data, check=False,
                              text=True, capture_output=True, timeout=5)

    assert json.loads(run('audio-features').stdout)['drawingVersion'] == 1
    mark = {'kind': 'text', 'color': '#ffffff', 'width': 4, 'points': [[1000, 2000]], 'text': '测试'}
    for scenario, source, marks, mode, expected in [
        ('window source', {'type': 'window'}, [mark], 'stdin', 'DRAWING_SOURCE_UNSUPPORTED'),
        ('missing display', {'type': 'display'}, [mark], 'stdin', 'DRAWING_SOURCE_UNSUPPORTED'),
        ('mismatched source', {'type': 'display', 'displayId': 1, 'sourceId': 'screen:2:0'}, [mark],
         'stdin', 'DRAWING_SOURCE_UNSUPPORTED'),
        ('invalid mark', {'type': 'display', 'displayId': 1}, [{**mark, 'width': 5}], 'stdin', 'DRAWING_INVALID'),
        ('empty mark list', {'type': 'display', 'displayId': 1}, [], 'stdin', 'DRAWING_INVALID'),
        ('oversize stdin', {'type': 'display', 'displayId': 1}, [mark], 'oversize', 'DRAWING_INVALID'),
        ('drawing in argv', {'type': 'display', 'displayId': 1}, [mark], 'argv', 'DRAWING_INVALID'),
    ]:
        session = json.loads(run('create-session').stdout)['directory']
        source.setdefault('sourceId', 'screen:1:0')
        request = json.dumps({'source': source, 'drawingMarks': marks, 'excludedWindowIds': [99],
                              'audio': {'system': {'enabled': False}, 'microphone': {'enabled': False}},
                              'webcam': {'enabled': False}, 'outputs': {'screenPath': session + '/capture.mp4'}})
        argument = request if mode == 'argv' else '-'
        payload = (request if mode == 'stdin' else 'x' * 65537) if argument == '-' else None
        action = run('record', session, helper, argument, data=payload)
        assert action.returncode == 1 and action.stderr.strip() == expected, (scenario, action)
        assert not tripwire.exists(), scenario
        status = json.loads(run('status', session).stdout)
        assert status['phase'] == ('pending' if mode == 'oversize' else 'failed'), (scenario, status)
        assert run('cleanup', session).returncode == 0, scenario
        print('PASS', scenario)
