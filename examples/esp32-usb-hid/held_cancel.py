"""Observe a real HID down edge and cancel only the runner's own OpenDesk process."""

import ctypes
import fcntl
import json
import os
import re
import signal


def cancel_at_key_down(runtime, reports, identity, expected_usage):
    position = reports.tell()
    line = reports.readline()
    if not line.endswith('\n'):
        reports.seek(position)
        return None
    row = json.loads(line)
    if (row['type'] != 'report' or row['registry_id'] != identity['registry_id'] or row['report_id'] != 0 or
            bytes.fromhex(row['bytes_hex']) != bytes((0, 0, expected_usage, 0, 0, 0, 0, 0))):
        raise RuntimeError('Unexpected first HID report during held-key cancellation')
    down = row['mach_absolute_ticks']
    if type(down) is not int or down <= 0:
        raise RuntimeError('Missing kernel timestamp for the first HID report')

    if runtime.poll() is not None:
        raise RuntimeError('The owned Runtime already exited before the first HID report was observed')
    clock = ctypes.CDLL('/usr/lib/libSystem.B.dylib').mach_absolute_time
    clock.restype = ctypes.c_uint64
    signal_start = clock()
    if signal_start <= down:
        raise RuntimeError('HID report and host use different monotonic clocks')
    runtime.send_signal(signal.SIGINT)
    return {'signal': 'SIGINT', 'clock': 'mach_absolute_time', 'runtimePid': runtime.pid,
            'keyDownTicks': down, 'beforeSignalTicks': signal_start, 'afterSignalTicks': clock()}


def cancellation_events(path, execution_id):
    """Read cancellation accepted by the Runtime in the same Execution as the tap."""
    events = [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines()]
    events = [event for event in events if event['source'] == 'runtime' and event['executionId'] == execution_id]
    calls = [event['fields'] for event in events if event['kind'] == 'esp32_hid_call' and
             event['fields'].get('method') == 'tap']
    cancellations = [event['fields'] for event in events if event['kind'] == 'esp32_hid_cancel' and
                     event['fields'].get('method') == 'tap']
    canceled = ('canceled', 'cancelled')
    if (len(calls) != 1 or len(cancellations) != 1 or
            not (calls[0].get('status') in canceled or
                 (calls[0].get('status') == 'unknown' and calls[0].get('reason') in canceled))):
        raise RuntimeError('Expected one canceled ESP32HID tap and one Runtime cancellation event')
    ticks = cancellations[0].get('monotonicTicks')
    if not isinstance(ticks, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', ticks) or int(ticks) > 2**64 - 1:
        raise RuntimeError('Runtime cancellation did not report decimal mach_absolute_time ticks')
    return calls[0], cancellations[0]


def reserved_sequence(identity):
    # Read only, after the canceled process has relinquished its lock. The
    # following status probe compares this reservation with the device's history.
    fd = os.open(identity['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        info = os.fstat(fd)
        if (info.st_dev, info.st_ino) != (identity['device'], identity['inode']):
            raise RuntimeError('Sequence ledger identity changed before cancellation reconciliation')
        data = os.pread(fd, 12, 0)
        if len(data) != 11 or not data.endswith(b'\n') or not data[:10].isdigit():
            raise RuntimeError('Sequence reservation unavailable after cancellation')
        sequence = int(data)
        if not 0 < sequence <= 0xffffffff:
            raise RuntimeError('Sequence reservation out of range after cancellation')
        return sequence
    finally:
        os.close(fd)
