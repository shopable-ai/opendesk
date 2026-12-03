"""Run the WinUSB exchange and dispatch code against synthetic USB packets on a C11 host."""

import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

SOURCE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(SOURCE.parent))
from prepare import PROTOCOL_DIGESTS, ROOT, digest

CODEC = ROOT / 'internal/esp32usbhid/codec'
EVIDENCE = ROOT / '.runtime/tests/esp32-usb-hid/windows-stale-offline'

# Minimal host types for compiling the real transport functions without a Windows SDK.
WINDOWS_HEADER = '''
#include <stdint.h>
#include <wchar.h>
typedef void *HANDLE;
typedef wchar_t WCHAR;
'''

DOUBLES = r'''
static unsigned ledger_opens;
static DWORD discover_error, init_error, transfer_error;
static uint32_t WaitForSingleObject(HANDLE event, uint32_t timeout)
{
    assert(event && timeout == 0);
    return WAIT_OBJECT_0;
}
static ULONGLONG GetTickCount64(void) { return 0; }
static time_t fixture_time(time_t *unused) { (void)unused; return 90; }
#define time fixture_time
static void CloseHandle(HANDLE handle) { (void)handle; }
static void WinUsb_Free(WINUSB_INTERFACE_HANDLE usb) { (void)usb; }
const char *hid_open_ledger(hid_ledger *ledger, bool write, bool provision, uint32_t high_water)
{
    assert(write && !provision && !high_water);
    ++ledger_opens;
    ledger->sequence = 17;
    return NULL;
}
void hid_close_ledger(hid_ledger *ledger) { (void)ledger; }
bool hid_record(hid_ledger *ledger, uint32_t sequence, uint32_t pending)
{
    assert(sequence > ledger->sequence && !pending);
    ledger->sequence = sequence;
    return true;
}
static const char *discover(usb_host *host, const hid_request *request)
{
    (void)request;
    if (discover_error) return usb_error(discover_error, "unavailable");
    host->result->device = 7;
    return NULL;
}
static const char *open_vendor(usb_host *host)
{
    if (init_error) return usb_error(init_error, "driver_unavailable");
    host->usb = host;
    return NULL;
}

enum { OLD_ACK, OLD_KEY_ACK, OLD_STATUS, OLD_CAPS, OLD_CRC, OLD_FLAGS, OLD_ECHO,
       OLD_NACK, OLDER_ACK, MALFORMED_STATUS, ACK, STATUS, CAPS, END };
static const uint8_t *script[2];
static unsigned writes;
static uint8_t stream[192];
static size_t available, offset;

static void append_frame(unsigned kind, uint32_t current)
{
    uint8_t command = TODO_HID_MSG_ACK, flags = 0, payload[24] = {0};
    uint32_t seq = kind >= ACK ? current : kind == OLDER_ACK ? 16 : 17;
    size_t size = 8;
    todo_hid_write_u32_le(payload, seq + (kind == OLD_ECHO));
    payload[4] = payload[5] = 1;
    payload[6] = kind == OLD_KEY_ACK;
    if (kind == OLD_FLAGS) flags = TODO_HID_FLAG_ACK_REQUIRED;
    if (kind == OLD_NACK) { command = TODO_HID_MSG_NACK; size = 5; }
    if (kind == STATUS || kind == OLD_STATUS || kind == MALFORMED_STATUS) {
        command = TODO_HID_MSG_STATUS;
        memset(payload, 0, sizeof(payload));
        payload[0] = 1;
        todo_hid_write_u32_le(payload + 6, kind == STATUS ? 17 : 16);
        size = kind == MALFORMED_STATUS ? 13 : 14;
    }
    if (kind == CAPS || kind == OLD_CAPS) {
        command = TODO_HID_MSG_CAPABILITIES;
        todo_hid_write_u32_le(payload, TODO_HID_CAP_KEYBOARD | TODO_HID_CAP_RELEASE_ALL | TODO_HID_CAP_HEALTH);
        payload[10] = 13;
        memcpy(payload + 11, "0.2.0-usb-dev", 13);
        size = sizeof(payload);
    }
    size_t length = todo_hid_encode_frame(command, flags, seq, payload, (uint16_t)size,
                                          stream + available, sizeof(stream) - available);
    assert(length);
    available += length;
    if (kind == OLD_CRC) stream[available - 1] ^= 1;
}

static const char *transfer(usb_host *host, bool write, BYTE *data, ULONG capacity, ULONG *count,
                            ULONGLONG deadline, bool cleanup, const hid_request *guard, uint32_t sequence)
{
    assert(host->usb == host && !cleanup && !guard && deadline > 0);
    if (write) {
        assert(writes < 2 && offset == available && sequence == 90 + writes);
        assert(host->ledger.sequence == sequence);
        todo_hid_frame_view_t request;
        assert(todo_hid_decode_frame(data, capacity, &request) == TODO_HID_RESULT_OK);
        assert(request.sequence_id == sequence && request.message_type ==
               (writes ? TODO_HID_MSG_GET_CAPABILITIES : TODO_HID_MSG_GET_STATUS));
        available = offset = 0;
        const uint8_t *frame = script[writes++];
        if (transfer_error) return usb_error(transfer_error, TRANSFER);
        for (; *frame != END; ++frame) append_frame(*frame, sequence);
        *count = capacity;
    } else {
        if (offset == available) return TRANSFER;
        assert(capacity == PACKET);
        // Split frames across reads and sometimes put two in the same read.
        *count = available - offset < 37 ? (ULONG)(available - offset) : 37;
        memcpy(data, stream + offset, *count);
        offset += *count;
    }
    return NULL;
}
'''

CASES = r'''
static void run(const char *name, bool tap_request, const char *reason, unsigned expected_writes,
                const uint8_t *first, const uint8_t *second)
{
    fprintf(stderr, "CASE %s\n", name);
    const hid_request request = {.device = 7, .cursor = 17, .usage = tap_request ? 4 : 0};
    hid_result result;
    writes = offset = available = 0;
    script[0] = first;
    script[1] = second;
    hid_run(&request, &result, NULL);
    assert(writes == expected_writes && !result.ack && !result.pending && !result.sequence);
    if (reason) {
        assert(result.reason && !strcmp(result.reason, reason));
    } else {
        assert(!result.reason && !strcmp(result.state, "ready") && result.observed);
        assert(result.last_executed == 17 && result.cursor == 91);
    }
}

#define FRAMES(...) ((const uint8_t[]){__VA_ARGS__, END})
#define GOOD FRAMES(ACK, STATUS)
#define CAPS_OK FRAMES(ACK, CAPS)
#define REJECT(name, ...) run(name, false, PROTOCOL, 1, FRAMES(__VA_ARGS__), NULL)

static void check_tap_ack(uint32_t current, const char *reason)
{
    hid_result result = {0};
    usb_host host = {.result = &result};
    host.usb = &host;
    offset = available = 0;
    append_frame(OLD_KEY_ACK, current);
    const char *failure = responses(&host, current, 0, false, true);
    if (reason) {
        assert(failure && !strcmp(failure, reason) && !result.ack && !result.frame_hex[0]);
    } else {
        // Sequence 17, successful HID ACK, CRC32/ISO-HDLC 0x18851ffa.
        assert(!failure && result.ack == current);
        assert(!strcmp(result.frame_hex, "5448010070001100000008001100000001010100fa1f8518"));
    }
}

static void check_transport_error(const char *name, DWORD *stage, DWORD error,
                                  const char *reason, unsigned expected_writes)
{
    fprintf(stderr, "CASE %s\n", name);
    hid_result result;
    writes = offset = available = 0;
    script[0] = GOOD;
    *stage = error;
    hid_run(&(hid_request){0}, &result, NULL);
    *stage = 0;
    assert(!strcmp(result.state, reason) && !strcmp(result.reason, reason));
    assert(writes == expected_writes && !result.ack && !result.observed && !result.frame_hex[0]);
}

int main(void)
{
    const hid_request cancelled_tap = {.device = 7, .cursor = 17, .usage = 4};
    hid_result cancelled;
    int signaled_event;
    hid_run(&cancelled_tap, &cancelled, &signaled_event);
    assert(!ledger_opens && !cancelled.sequence && !cancelled.pending);
    assert(!strcmp(cancelled.state, "cancelled") && !strcmp(cancelled.reason, "cancelled"));
    run("clean", false, NULL, 2, GOOD, CAPS_OK);
    run("old status", false, NULL, 2, FRAMES(OLD_ACK, OLD_STATUS, ACK, STATUS), CAPS_OK);
    run("old capabilities", false, NULL, 2, FRAMES(OLD_ACK, OLD_CAPS, ACK, STATUS), CAPS_OK);
    run("old HID ACK", false, NULL, 2, FRAMES(OLD_KEY_ACK, ACK, STATUS), CAPS_OK);
    run("old ACK only", false, NULL, 2, FRAMES(OLD_ACK, ACK, STATUS), CAPS_OK);
    REJECT("other sequence", OLDER_ACK, ACK, STATUS);
    REJECT("bad CRC", OLD_CRC, ACK, STATUS);
    REJECT("flags", OLD_FLAGS, ACK, STATUS);
    REJECT("echo", OLD_ECHO, ACK, STATUS);
    REJECT("NACK", OLD_NACK, ACK, STATUS);
    REJECT("duplicate old ACK", OLD_ACK, OLD_ACK, ACK, STATUS);
    REJECT("duplicate old data", OLD_ACK, OLD_STATUS, OLD_CAPS, ACK, STATUS);
    REJECT("old data without ACK", OLD_STATUS, ACK, STATUS);
    REJECT("malformed old data", OLD_ACK, MALFORMED_STATUS, ACK, STATUS);
    REJECT("old data after HID ACK", OLD_KEY_ACK, OLD_STATUS, ACK, STATUS);
    REJECT("old frame after current ACK", ACK, OLD_ACK, STATUS);
    REJECT("old frame after current data", STATUS, OLD_ACK, ACK);
    run("old replies cannot satisfy current query", false, TRANSFER, 1, FRAMES(OLD_ACK, OLD_STATUS), NULL);
    run("second diagnostic is strict", false, PROTOCOL, 2, GOOD, FRAMES(OLD_ACK, ACK, CAPS));
    run("tap preflight is strict", true, PROTOCOL, 1, FRAMES(OLD_ACK, ACK, STATUS), NULL);
    check_tap_ack(90, PROTOCOL);
    check_tap_ack(17, NULL);
    puts("PASS 22 WinUSB stale-status and tap ACK cases, plus cancellation before admission");
    check_transport_error("open access denied", &discover_error, ERROR_ACCESS_DENIED, "permission_denied", 0);
    check_transport_error("initialization access denied", &init_error, ERROR_ACCESS_DENIED, "permission_denied", 0);
    check_transport_error("transfer access denied", &transfer_error, ERROR_ACCESS_DENIED, "permission_denied", 1);
    check_transport_error("driver unavailable", &init_error, ERROR_INVALID_FUNCTION, "driver_unavailable", 0);
    check_transport_error("open busy", &discover_error, ERROR_SHARING_VIOLATION, "busy", 0);
    check_transport_error("open disconnected", &discover_error, ERROR_DEVICE_NOT_CONNECTED, DISCONNECTED, 0);
    puts("PASS synthetic error mapping for open, initialization and transfer stages");
}
'''


def main():
    for name, expected in PROTOCOL_DIGESTS.items():
        if digest(CODEC / name) != expected:
            raise SystemExit(f'unexpected C2 protocol source: {name}')
    source = (SOURCE.parents[2] / 'internal/esp32usbhid/usb_windows.c').read_text()
    # Compile the production error mapper, parser, exchange, and dispatch with scripted I/O.
    constants = source[source.index('#define MISMATCH'):source.index('// Registration GUID')]
    host = source[source.index('typedef struct {'):source.index('static bool interrupted')]
    helpers = source[source.index('static bool interrupted'):source.index('static bool interface_identity')]
    dispatch = source[source.index('static const char *read_data'):]
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    out = Path(tempfile.mkdtemp(prefix='case-', dir=EVIDENCE))
    (out / 'windows.h').write_text(WINDOWS_HEADER)
    fixture = out / 'stale_status.c'
    fixture.write_text('''
#include "hid_windows.h"
#include "hid_control_protocol.h"
#include <assert.h>
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
typedef HANDLE WINUSB_INTERFACE_HANDLE;
typedef uint64_t ULONGLONG;
typedef uint32_t DWORD;
typedef uint32_t ULONG;
typedef uint8_t BYTE;
#define INVALID_HANDLE_VALUE ((HANDLE)-1)
#define WAIT_OBJECT_0 0
#define TRUE true
#define FALSE false
#define ERROR_INVALID_FUNCTION 1
#define ERROR_FILE_NOT_FOUND 2
#define ERROR_ACCESS_DENIED 5
#define ERROR_SHARING_VIOLATION 32
#define ERROR_BUSY 170
#define ERROR_NO_SUCH_DEVICE 433
#define ERROR_DEVICE_NOT_CONNECTED 1167
static uint32_t WaitForSingleObject(HANDLE event, uint32_t timeout);
''' + constants + host + helpers + DOUBLES + dispatch + CASES)
    executable = out / 'stale_status'
    subprocess.run([os.environ.get('CC', 'cc'), '-std=c11', '-Wall', '-Wextra', '-Werror',
                    '-I', str(out), '-I', str(SOURCE), '-I', str(CODEC),
                    str(fixture), str(CODEC / 'hid_control_protocol.c'), '-o', str(executable)],
                   env={**os.environ, 'TMPDIR': str(out)}, check=True)
    result = subprocess.run([str(executable)], cwd=out, capture_output=True, text=True)
    (out / 'stderr.log').write_text(result.stderr)
    sys.stdout.write(result.stdout)
    sys.stderr.write(result.stderr)
    result.check_returncode()
    lines = result.stderr.splitlines()
    assert lines.count('WinUSB error=5') == 3
    assert 'SKIP prior response seq=17 type=0x70' in lines
    assert all(re.fullmatch(r'CASE .+|WinUSB error=\d+|SKIP prior response seq=\d+ type=0x[0-9a-f]{2}', line)
               for line in lines), 'unexpected default stderr output'
    print('PASS default stderr contains only case labels and numeric transport audit, with no raw frames')


if __name__ == '__main__':
    main()
