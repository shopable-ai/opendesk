//go:build cgo


/* OpenDesk draft transport, derived from the Mac96 reconnect host
 * (2026-12-02, SHA-256 1f671e0044ac38fe98b0d57df47d6eb7153c9ead2125c25a62475929ffe23f13).
 * Opens only the vendor interface. Shares the existing sequence ledger with that host. */
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOCFPlugIn.h>
#include <IOKit/IOKitLib.h>
#include <IOKit/usb/IOUSBLib.h>
#include <IOKit/usb/USB.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <limits.h>
#include <signal.h>
#include <stdarg.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include "hid_control_protocol.h"
#include "transport_darwin.h"

enum { OK = 0, USAGE = 2, IDENTITY = 3, SETUP = 4, TRANSFER = 5,
       PROTOCOL = 6, REJECTED = 7, SEQUENCE = 8, INTERRUPTED = 9, BUSY = 10, DISCONNECTED = 11,
       STALE = 12, GUARD_DENIED = 13, NOT_READY = 14, FIRMWARE = 15, PERMISSION = 16 };
enum { TARGET_VID = 0xcafe, TARGET_PID = 0x4020, TARGET_LOCATION = 0x00100000,
       TARGET_INTERFACE = 2, PACKET = 64, DEADLINE_MS = 2500 };
static const char TARGET_SERIAL[] = "dev-only-single-unit";
#ifndef C2_RUNTIME
static volatile sig_atomic_t interrupted;
static FILE *log_stream;
static FILE *c2_log(void) { return log_stream ? log_stream : stdout; }
static void signal_handler(int signo) { interrupted = signo; }
#endif

struct c2_cancel { atomic_bool requested; };

c2_cancel_t *c2_cancel_new(void)
{
    c2_cancel_t *token = malloc(sizeof(*token));
    if (token) atomic_init(&token->requested, false);
    return token;
}

void c2_cancel_request(c2_cancel_t *token) { atomic_store(&token->requested, true); }

static void c2_trace(const char *format, ...) __attribute__((format(printf, 1, 2)));
static void c2_trace(const char *format, ...)
{
#ifndef C2_RUNTIME
    va_list args;
    va_start(args, format);
    vfprintf(c2_log(), format, args);
    va_end(args);
#else
    (void)format;
#endif
}

static int usb_error(const char *operation, IOReturn rc);


typedef struct {
    IOUSBInterfaceInterface500 **usb;
    bool opened;
    UInt8 in_pipe, out_pipe;
    uint8_t rx[2 * TODO_HID_MAX_FRAME_BYTES];
    size_t used;
    int ledger;
    uint32_t last_sequence;
    bool assert_status;
    uint16_t expected_stuck;
    uint32_t expected_previous;
    bool (*key_guard)(void *, size_t);
    void *guard_context;
    size_t key_index;
    bool key_attempted;
    uint32_t previous_status_sequence;
    c2_result_t *result;
    const c2_cancel_t *cancel;
} c2_host_t;

static bool should_stop(const c2_host_t *host)
{
    if (host->cancel) return atomic_load(&host->cancel->requested);
#ifndef C2_RUNTIME
    return interrupted != 0;
#else
    return false;
#endif
}

static uint64_t milliseconds(void)
{
    struct timespec now;
    (void)clock_gettime(CLOCK_MONOTONIC, &now);
    return (uint64_t)now.tv_sec * 1000 + (uint64_t)now.tv_nsec / 1000000;
}

static void io_error(const char *operation, IOReturn rc)
{
    c2_trace("ERROR %s IOReturn=0x%08x\n", operation, (unsigned)rc);
}

static int usb_error(const char *operation, IOReturn rc)
{
    io_error(operation, rc);
    switch (rc) {
    case kIOReturnNotPrivileged:
    case kIOReturnNotPermitted:
        return PERMISSION;
    case kIOReturnExclusiveAccess:
    case kIOReturnBusy:
        return BUSY;
    case kIOReturnNoDevice:
    case kIOReturnNotAttached:
        return DISCONNECTED;
    default:
        return SETUP;
    }
}

static void hex_log(const char *direction, const uint8_t *bytes, size_t count)
{
    c2_trace("%s bytes=%zu hex=", direction, count);
    for (size_t i = 0; i < count; ++i) c2_trace("%s%02x", i ? " " : "", bytes[i]);
    c2_trace("\n");
}

/* Registry properties only: enum never creates a plug-in or opens a service. */
static bool number_property(io_registry_entry_t entry, CFStringRef key, uint32_t *out)
{
    CFTypeRef value = IORegistryEntryCreateCFProperty(entry, key, kCFAllocatorDefault, 0);
    int64_t n = -1;
    bool valid = value && CFGetTypeID(value) == CFNumberGetTypeID() &&
        CFNumberGetValue((CFNumberRef)value, kCFNumberSInt64Type, &n) &&
        n >= 0 && (uint64_t)n <= UINT32_MAX;
    if (value) CFRelease(value);
    if (valid) *out = (uint32_t)n;
    return valid;
}

static bool string_property(io_registry_entry_t entry, CFStringRef key, char *out, size_t size)
{
    CFTypeRef value = IORegistryEntryCreateCFProperty(entry, key, kCFAllocatorDefault, 0);
    out[0] = '\0';
    bool valid = value && CFGetTypeID(value) == CFStringGetTypeID() &&
        CFStringGetCString((CFStringRef)value, out, (CFIndex)size, kCFStringEncodingUTF8);
    if (value) CFRelease(value);
    return valid;
}

static bool is_target(io_service_t device, bool log)
{
    uint32_t vid = 0, pid = 0, location = 0;
    char serial[256];
    bool v = number_property(device, CFSTR("idVendor"), &vid);
    bool p = number_property(device, CFSTR("idProduct"), &pid);
    bool l = number_property(device, CFSTR("locationID"), &location);
    bool s = string_property(device, CFSTR("USB Serial Number"), serial, sizeof(serial));
    bool match = v && p && l && s && vid == TARGET_VID && pid == TARGET_PID &&
        location == TARGET_LOCATION && strcmp(serial, TARGET_SERIAL) == 0;
    if (log) {
        uint64_t id = 0;
        (void)IORegistryEntryGetRegistryEntryID(device, &id);
        c2_trace("DEVICE registry_id=0x%" PRIx64 " vid=0x%04x pid=0x%04x "
               "location=0x%08x serial=\"%s\" identity_complete=%u eligible=%u\n",
               id, vid, pid, location, s ? serial : "<missing>", v && p && l && s, match);
    }
    return match;
}

/* Return one retained Vendor interface, without opening any interface. */
static int interfaces(io_service_t device, bool log, io_service_t *selected)
{
    io_iterator_t iterator = IO_OBJECT_NULL;
    IOReturn rc = IORegistryEntryCreateIterator(device, kIOServicePlane,
        kIORegistryIterateRecursively, &iterator);
    if (rc != kIOReturnSuccess) { io_error("interface registry iterator", rc); return SETUP; }
    unsigned matches = 0;
    io_service_t child;
    while ((child = IOIteratorNext(iterator))) {
        if (IOObjectConformsTo(child, "IOUSBHostInterface") ||
            IOObjectConformsTo(child, kIOUSBInterfaceClassName)) {
            uint32_t number = UINT32_MAX, cls = UINT32_MAX, alt = UINT32_MAX;
            bool valid = number_property(child, CFSTR("bInterfaceNumber"), &number);
            valid = number_property(child, CFSTR("bInterfaceClass"), &cls) && valid;
            valid = number_property(child, CFSTR("bAlternateSetting"), &alt) && valid;
            bool match = valid && number == TARGET_INTERFACE && cls == 0xff && alt == 0;
            if (log) c2_trace("  INTERFACE number=%u class=0x%x alternate=%u vendor_target=%u\n",
                            number, cls, alt, match);
            if (match) {
                ++matches;
                if (selected && !*selected) { IOObjectRetain(child); *selected = child; }
            }
        }
        IOObjectRelease(child);
    }
    bool valid_iterator = IOIteratorIsValid(iterator);
    IOObjectRelease(iterator);
    if (!valid_iterator) { c2_trace("ERROR interface registry changed; abort\n"); return SETUP; }
    if (selected && matches != 1) {
        c2_trace("ERROR expected unique interface 2 class ff alternate 0; matches=%u\n", matches);
        return IDENTITY;
    }
    return OK;
}

static int discover(bool enumerate, io_service_t *selected)
{
    /* Host classes on modern macOS, legacy classes for older IOUSBLib stacks. */
    const char *classes[] = { "IOUSBHostDevice", kIOUSBDeviceClassName };
    uint64_t seen[1024];
    size_t seen_count = 0;
    unsigned matches = 0;
    for (size_t c = 0; c < sizeof(classes) / sizeof(classes[0]); ++c) {
        io_iterator_t iterator = IO_OBJECT_NULL;
        CFMutableDictionaryRef query = IOServiceMatching(classes[c]);
        if (!query) { c2_trace("ERROR cannot create USB registry match\n"); return SETUP; }
        IOReturn rc = IOServiceGetMatchingServices(kIOMainPortDefault, query, &iterator);
        if (rc != kIOReturnSuccess) { io_error("USB registry matching", rc); return SETUP; }
        io_service_t device;
        int result = OK;
        while ((device = IOIteratorNext(iterator))) {
            uint64_t id = 0;
            rc = IORegistryEntryGetRegistryEntryID(device, &id);
            if (rc != kIOReturnSuccess) { io_error("registry ID", rc); result = SETUP; }
            bool duplicate = false;
            for (size_t i = 0; i < seen_count; ++i) duplicate |= seen[i] == id;
            if (!result && !duplicate) {
                if (seen_count == sizeof(seen) / sizeof(seen[0])) {
                    c2_trace("ERROR registry enumeration limit exceeded\n"); result = SETUP;
                } else {
                    seen[seen_count++] = id;
                    bool match = is_target(device, enumerate);
                    if (match) {
                        ++matches;
                        if (!*selected) { IOObjectRetain(device); *selected = device; }
                    }
                    if (enumerate) result = interfaces(device, true, NULL);
                }
            }
            IOObjectRelease(device);
            if (result) break;
        }
        bool valid_iterator = IOIteratorIsValid(iterator);
        IOObjectRelease(iterator);
        if (result) return result;
        if (!valid_iterator) { c2_trace("ERROR USB registry changed; abort\n"); return SETUP; }
    }
    c2_trace("ENUM devices=%zu exact_target_matches=%u registry_only=%u\n", seen_count, matches, enumerate);
    if (!enumerate && matches != 1) {
        c2_trace("ERROR require exactly one CAFE:4020 serial=%s location=0x%08x\n",
               TARGET_SERIAL, TARGET_LOCATION);
        return matches == 0 ? DISCONNECTED : IDENTITY;
    }
    return OK;
}

static int open_vendor(c2_host_t *host, io_service_t device)
{
    if (!is_target(device, true)) { c2_trace("ERROR identity changed\n"); return IDENTITY; }
    io_service_t interface = IO_OBJECT_NULL;
    int result = interfaces(device, true, &interface);
    if (result) { if (interface) IOObjectRelease(interface); return result; }
    IOCFPlugInInterface **plugin = NULL;
    SInt32 score = 0;
    IOReturn rc = IOCreatePlugInInterfaceForService(interface, kIOUSBInterfaceUserClientTypeID,
        kIOCFPlugInInterfaceID, &plugin, &score);
    IOObjectRelease(interface);
    if (rc != kIOReturnSuccess || !plugin) {
        io_error("Vendor interface plug-in", rc); return SETUP;
    }
    HRESULT hr = (*plugin)->QueryInterface(plugin,
        CFUUIDGetUUIDBytes(kIOUSBInterfaceInterfaceID500), (LPVOID *)&host->usb);
    (void)IODestroyPlugInInterface(plugin);
    if (hr || !host->usb) { c2_trace("ERROR IOUSBLib QueryInterface HRESULT=0x%08x\n", (unsigned)hr); return SETUP; }
    UInt8 number = 0, cls = 0, alt = 0, count = 0;
    UInt32 location = 0;
    UInt16 vid = 0, pid = 0;
#define USB_CHECK(call) do { rc = (call); if (rc != kIOReturnSuccess) return usb_error(#call, rc); } while (0)
    USB_CHECK((*host->usb)->GetInterfaceNumber(host->usb, &number));
    USB_CHECK((*host->usb)->GetInterfaceClass(host->usb, &cls));
    USB_CHECK((*host->usb)->GetAlternateSetting(host->usb, &alt));
    USB_CHECK((*host->usb)->GetLocationID(host->usb, &location));
    USB_CHECK((*host->usb)->GetDeviceVendor(host->usb, &vid));
    USB_CHECK((*host->usb)->GetDeviceProduct(host->usb, &pid));
    if (number != TARGET_INTERFACE || cls != 0xff || alt != 0 ||
        location != TARGET_LOCATION || vid != TARGET_VID || pid != TARGET_PID || !is_target(device, false)) {
        c2_trace("ERROR IOUSBLib identity/interface mismatch before open\n"); return IDENTITY;
    }
    USB_CHECK((*host->usb)->USBInterfaceOpen(host->usb));
    host->opened = true;
    USB_CHECK((*host->usb)->GetNumEndpoints(host->usb, &count));
    if (count != 2) { c2_trace("ERROR interface 2 endpoint count=%u expected=2\n", count); return IDENTITY; }
    for (UInt8 pipe = 1; pipe <= count; ++pipe) {
        UInt8 direction = 0, endpoint = 0, type = 0, interval = 0;
        UInt16 packet = 0;
        USB_CHECK((*host->usb)->GetPipeProperties(host->usb, pipe, &direction, &endpoint, &type, &packet, &interval));
        unsigned address = endpoint | (direction == kUSBIn ? 0x80u : 0u);
        c2_trace("PIPE ref=%u endpoint=0x%02x transfer=%u max_packet=%u\n", pipe, address, type, packet);
        if (endpoint != 3 || type != kUSBBulk || packet != PACKET ||
            (direction != kUSBIn && direction != kUSBOut)) {
            c2_trace("ERROR only bulk endpoints 03/83 max_packet=64 permitted\n"); return IDENTITY;
        }
        if (direction == kUSBIn) {
            if (host->in_pipe) return IDENTITY;
            host->in_pipe = pipe;
        } else {
            if (host->out_pipe) return IDENTITY;
            host->out_pipe = pipe;
        }
    }
#undef USB_CHECK
    if (!host->in_pipe || !host->out_pipe) { c2_trace("ERROR missing 03/83 pair\n"); return IDENTITY; }
    c2_trace("OPEN interface=2 mode=non-seizing device_open=0 hid_open=0\n");
    return OK;
}

/* Persist each reserved sequence BEFORE its one and only write, across runs.
 * Keep the exclusive lock for the whole session; never wrap or reset the file. */
static int lock_ledger(c2_host_t *host, const char *path, dev_t dev, ino_t ino)
{
    /* Do not follow links, create or replace the shared sequence file. */
    host->ledger = open(path, O_RDWR | O_NOFOLLOW | O_CLOEXEC);
    if (host->ledger < 0) return SEQUENCE;
    if (flock(host->ledger, LOCK_EX | LOCK_NB)) return errno == EWOULDBLOCK ? BUSY : SEQUENCE;
    struct stat st;
    if (fstat(host->ledger, &st) || !S_ISREG(st.st_mode) || st.st_nlink != 1 ||
        st.st_uid != getuid() || (st.st_mode & 077) || (st.st_size != 0 && st.st_size != 11) ||
        (ino && (st.st_ino != ino || st.st_dev != dev || st.st_size != 11))) {
        c2_trace("ERROR sequence ledger must be private regular file, empty or 11 bytes\n"); return SEQUENCE;
    }
    if (st.st_size) {
        char text[12] = {0};
        if (pread(host->ledger, text, 11, 0) != 11 || text[10] != '\n') return SEQUENCE;
        uint64_t value = 0;
        for (size_t i = 0; i < 10; ++i) {
            if (text[i] < '0' || text[i] > '9') { c2_trace("ERROR malformed sequence ledger\n"); return SEQUENCE; }
            value = value * 10 + (unsigned)(text[i] - '0');
        }
        if (!value || value > UINT32_MAX) { c2_trace("ERROR invalid sequence ledger value\n"); return SEQUENCE; }
        host->last_sequence = (uint32_t)value;
    }
    c2_trace("SEQUENCE ledger=%s last_reserved=%" PRIu32 " exclusive_lock=1\n", path, host->last_sequence);
    return OK;
}

static int reserve_sequence(c2_host_t *host, uint32_t *sequence)
{
    uint64_t next = (uint64_t)host->last_sequence + 1;
    time_t now = time(NULL);
    if (now > 0 && (uint64_t)now > next) next = (uint64_t)now;
    if (next > UINT32_MAX) { c2_trace("ERROR sequence space exhausted; no wrap permitted\n"); return SEQUENCE; }
    char text[12];
    (void)snprintf(text, sizeof(text), "%010" PRIu32 "\n", (uint32_t)next);
    if (pwrite(host->ledger, text, 11, 0) != 11 || fsync(host->ledger)) {
        c2_trace("ERROR cannot persist sequence reservation: %s\n", strerror(errno)); return SEQUENCE;
    }
    host->last_sequence = *sequence = (uint32_t)next;
    c2_trace("SEQUENCE reserved=%" PRIu32 " persisted=1 replay=never\n", *sequence);
    return OK;
}

static int data_response(c2_host_t *host, const todo_hid_frame_view_t *frame)
{
    const uint8_t *p = frame->payload;
    if (frame->message_type == TODO_HID_MSG_CAPABILITIES) {
        if (frame->payload_length < 11 || frame->payload_length != (uint16_t)(11 + p[10])) {
            c2_trace("ERROR malformed CAPABILITIES payload\n"); return PROTOCOL;
        }
        c2_trace("CAPABILITIES seq=%" PRIu32 " mask=0x%08" PRIx32 " max_queue=%u absolute_x=%u absolute_y=%u firmware_hex=",
            frame->sequence_id, todo_hid_read_u32_le(p), todo_hid_read_u16_le(p + 4),
            todo_hid_read_u16_le(p + 6), todo_hid_read_u16_le(p + 8));
        if (host->result) {
            static const char firmware[] = "0.2.0-usb-dev";
            const uint32_t required = TODO_HID_CAP_KEYBOARD | TODO_HID_CAP_RELEASE_ALL | TODO_HID_CAP_HEALTH;
            if (p[10] != sizeof(firmware) - 1 || memcmp(p + 11, firmware, sizeof(firmware) - 1) ||
                (todo_hid_read_u32_le(p) & required) != required) return FIRMWARE;
            memcpy(host->result->firmware, firmware, sizeof(firmware));
        }
        for (unsigned i = 0; i < p[10]; ++i) c2_trace("%02x", p[11 + i]);
        c2_trace("\n");
    } else {
        if (frame->payload_length != 14) { c2_trace("ERROR malformed STATUS payload\n"); return PROTOCOL; }
        c2_trace("STATUS seq=%" PRIu32 " connection_flags=0x%04x stuck_input_flags=0x%04x queue_depth=%u "
               "last_executed_sequence=%" PRIu32 " uptime_seconds=%" PRIu32 "\n",
            frame->sequence_id, todo_hid_read_u16_le(p), todo_hid_read_u16_le(p + 2),
            todo_hid_read_u16_le(p + 4), todo_hid_read_u32_le(p + 6), todo_hid_read_u32_le(p + 10));
        if (host->result) {
            host->result->connection_flags = todo_hid_read_u16_le(p);
            host->result->stuck_flags = todo_hid_read_u16_le(p + 2);
            host->result->queue_depth = todo_hid_read_u16_le(p + 4);
            host->result->last_executed = todo_hid_read_u32_le(p + 6);
        }
        if (host->assert_status) {
            if (todo_hid_read_u16_le(p) != 0x0001u ||
                todo_hid_read_u16_le(p + 2) != host->expected_stuck ||
                todo_hid_read_u16_le(p + 4) != 0 ||
                (host->expected_previous && todo_hid_read_u32_le(p + 6) != host->expected_previous)) {
                c2_trace("ERROR safety STATUS assertion failed\n"); return REJECTED;
            }
            c2_trace("STATE_PASS connected=1 stuck=0x%04x queue=0 last_executed_checked=%u\n",
                   host->expected_stuck, host->expected_previous != 0);
        }
    }
    return OK;
}

#ifdef C2_TEST_FAULTS
static void wait_for_test_cancellation(const c2_result_t *result)
{
    const char *path = getenv("OPENDESK_ESP32_TEST_HANDSHAKE");
    if (!path) return;
    int fd = open(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) return;
    dprintf(fd, "{\"sequence\":%" PRIu32 ",\"txMonotonicNs\":\"%" PRIu64
        "\",\"ackFrameHex\":\"%s\",\"pid\":%d}\n",
        result->sequence, result->tx_monotonic_ns, result->ack_frame_hex, getpid());
    close(fd);
    struct timespec delay = {.tv_sec = 10};
    (void)nanosleep(&delay, NULL);
}
#endif

static int exchange(c2_host_t *host, uint8_t command, const uint8_t *payload, uint16_t length,
                    uint8_t expected_data, bool cleanup)
{
    if (should_stop(host) && !cleanup) { c2_trace("ERROR interrupted before TX\n"); return INTERRUPTED; }
    uint32_t sequence = 0;
    int result = reserve_sequence(host, &sequence);
    if (result) return result;
    uint8_t tx[TODO_HID_MAX_FRAME_BYTES];
    size_t tx_length = todo_hid_encode_frame(command, TODO_HID_FLAG_ACK_REQUIRED,
        sequence, payload, length, tx, sizeof(tx));
    if (!tx_length) { c2_trace("ERROR request encoding failed\n"); return PROTOCOL; }
    bool guarded_input = command == TODO_HID_MSG_KEY_TAP ||
        command == TODO_HID_MSG_POINTER_MOVE_RELATIVE || command == TODO_HID_MSG_POINTER_CLICK ||
        command == TODO_HID_MSG_SCROLL;
    if (guarded_input) {
        if (!host->key_guard || !host->key_guard(host->guard_context, host->key_index)) {
            c2_trace("ERROR native input guard denied; no input TX\n");
            return GUARD_DENIED;
        }
        if (should_stop(host)) return INTERRUPTED;
        host->key_attempted = true;
        /* No logging, status exchange, or ledger I/O between the guard and TX. */
    } else {
        c2_trace("REQUEST type=0x%02x seq=%" PRIu32 " write_attempts=1\n", command, sequence);
        hex_log("TX", tx, tx_length);
    }
    uint64_t issued = clock_gettime_nsec_np(CLOCK_MONOTONIC);
    if (host->result && command == TODO_HID_MSG_KEY_TAP) {
        host->result->sequence = sequence;
        host->result->tx_monotonic_ns = issued;
    }
#ifdef C2_TEST_FAULTS
    const char *fault = getenv("OPENDESK_ESP32_TEST_FAULT");
    if (host->result && command == TODO_HID_MSG_KEY_TAP && fault && !strcmp(fault, "disconnect"))
        return DISCONNECTED;
#endif
    IOReturn rc = (*host->usb)->WritePipeTO(host->usb, host->out_pipe, tx, (UInt32)tx_length, 500, 1000);
    if (command == TODO_HID_MSG_KEY_TAP) {
        c2_trace("REQUEST type=0x%02x seq=%" PRIu32 " write_attempts=1\n", command, sequence);
        c2_trace("KEY_TX seq=%" PRIu32 " usage=%u monotonic_ns=%" PRIu64 "\n", sequence, payload[1], issued);
        hex_log("TX", tx, tx_length);
    } else if (guarded_input) {
        c2_trace("INPUT_TX type=0x%02x seq=%" PRIu32 " monotonic_ns=%" PRIu64 "\n", command, sequence, issued);
        hex_log("TX", tx, tx_length);
    }
    c2_trace("TX_RESULT seq=%" PRIu32 " IOReturn=0x%08x\n", sequence, (unsigned)rc);
    if (rc != kIOReturnSuccess) {
        c2_trace("ERROR TX completion uncertain; request will NEVER be retried\n");
        return usb_error("USB TX", rc) == DISCONNECTED ? DISCONNECTED : TRANSFER;
    }
    bool ack = false, data = expected_data == 0;
    bool previous_ack = false, previous_data = false, previous_key_ack = false;
    uint64_t deadline = milliseconds() + DEADLINE_MS;
    while (!ack || !data) {
        if (should_stop(host) && !cleanup) { c2_trace("ERROR interrupted awaiting response; no replay\n"); return INTERRUPTED; }
        if (milliseconds() >= deadline) {
            c2_trace("ERROR response deadline seq=%" PRIu32 " ack=%u data=%u no_replay=1\n", sequence, ack, data);
            return TRANSFER;
        }
        if (host->used >= TODO_HID_HEADER_BYTES) {
            uint16_t payload_length = todo_hid_read_u16_le(host->rx + 10);
            if (payload_length > TODO_HID_MAX_PAYLOAD_BYTES) { c2_trace("ERROR excessive RX payload\n"); return PROTOCOL; }
            size_t frame_length = TODO_HID_HEADER_BYTES + payload_length + TODO_HID_TRAILER_BYTES;
            if (host->used >= frame_length) {
                hex_log("RX_FRAME", host->rx, frame_length);
                todo_hid_frame_view_t frame;
                todo_hid_result_code_t decoded = todo_hid_decode_frame(host->rx, frame_length, &frame);
                if (decoded != TODO_HID_RESULT_OK) {
                    c2_trace("ERROR frame/CRC/version validation code=%u\n", (unsigned)decoded); return PROTOCOL;
                }
                c2_trace("RX_VALID type=0x%02x seq=%" PRIu32 " crc=0x%08" PRIx32 "\n",
                       frame.message_type, frame.sequence_id, frame.crc32);
                if (host->previous_status_sequence && !ack && !data && !frame.flags &&
                    frame.sequence_id == host->previous_status_sequence) {
                    const uint8_t *p = frame.payload;
                    if (!previous_ack && frame.message_type == TODO_HID_MSG_ACK && frame.payload_length == 8 &&
                        todo_hid_read_u32_le(p) == frame.sequence_id && p[4] == 1 && p[5] == 1 &&
                        p[6] <= 1 && p[7] == TODO_HID_RESULT_OK) {
                        previous_ack = true;
                        previous_key_ack = p[6] == 1;
                    } else if (previous_ack && !previous_key_ack && !previous_data &&
                               ((frame.message_type == TODO_HID_MSG_STATUS && frame.payload_length == 14) ||
                                (frame.message_type == TODO_HID_MSG_CAPABILITIES && frame.payload_length >= 11 &&
                                 frame.payload_length == (uint16_t)(11 + p[10])))) {
                        previous_data = true;
                    } else {
                        c2_trace("ERROR unexpected prior response frame\n");
                        return PROTOCOL;
                    }
                    c2_trace("SKIP prior response seq=%" PRIu32 " type=0x%02x\n",
                            frame.sequence_id, frame.message_type);
                    host->used -= frame_length;
                    memmove(host->rx, host->rx + frame_length, host->used);
                    continue;
                }
                if (frame.sequence_id != sequence || frame.flags != 0) {
                    c2_trace("ERROR response sequence/flags mismatch expected_seq=%" PRIu32 " flags=0\n", sequence); return PROTOCOL;
                }
                if (frame.message_type == TODO_HID_MSG_ACK) {
                    if (ack || frame.payload_length != 8 || todo_hid_read_u32_le(frame.payload) != sequence ||
                        frame.payload[4] > 1 || frame.payload[5] > 1 || frame.payload[6] > 1) {
                        c2_trace("ERROR duplicate/malformed ACK or ACK sequence echo mismatch\n"); return PROTOCOL;
                    }
                    unsigned accepted = frame.payload[4], executed = frame.payload[5];
                    unsigned sent = frame.payload[6], code = frame.payload[7];
                    c2_trace("ACK seq=%" PRIu32 " acknowledged_sequence=%" PRIu32
                           " command_accepted=%u command_executed=%u hid_report_sent=%u result_code=%u\n",
                           frame.sequence_id, todo_hid_read_u32_le(frame.payload), accepted, executed, sent, code);
                    if (accepted != 1 || executed != 1 || code != TODO_HID_RESULT_OK || sent != (expected_data ? 0u : 1u)) {
                        c2_trace("ERROR ACK four-field contract failed\n"); return REJECTED;
                    }
                    if (host->result && command == TODO_HID_MSG_KEY_TAP) {
#ifdef C2_TEST_FAULTS
                        if (fault && !strcmp(fault, "drop-key-ack")) return TRANSFER;
#endif
                        host->result->acknowledged_sequence = todo_hid_read_u32_le(frame.payload);
                        for (size_t byte = 0; byte < frame_length; ++byte) {
                            char *out = host->result->ack_frame_hex + 2 * byte;
                            (void)snprintf(out, 3, "%02x", host->rx[byte]);
                        }
#ifdef C2_TEST_FAULTS
                        if (fault && !strcmp(fault, "cancel-after-write")) {
                            wait_for_test_cancellation(host->result);
                            return INTERRUPTED;
                        }
#endif
                    }
                    ack = true;
                } else if (frame.message_type == TODO_HID_MSG_NACK) {
                    if (frame.payload_length != 5 || todo_hid_read_u32_le(frame.payload) != sequence) {
                        c2_trace("ERROR malformed NACK/echo\n"); return PROTOCOL;
                    }
                    c2_trace("ERROR NACK seq=%" PRIu32 " result_code=%u\n", sequence, frame.payload[4]); return REJECTED;
                } else if (expected_data && frame.message_type == expected_data && !data) {
                    result = data_response(host, &frame);
                    if (result) return result;
                    data = true;
                } else { c2_trace("ERROR unexpected/duplicate response type=0x%02x\n", frame.message_type); return PROTOCOL; }
                host->used -= frame_length;
                memmove(host->rx, host->rx + frame_length, host->used);
                continue;
            }
        }
        uint8_t packet[PACKET] = {0};
        UInt32 count = sizeof(packet);
        uint64_t now = milliseconds();
        UInt32 remaining = now < deadline ? (UInt32)(deadline - now) : 1;
        rc = (*host->usb)->ReadPipeTO(host->usb, host->in_pipe, packet, &count, remaining, remaining);
        if (rc != kIOReturnSuccess) {
            c2_trace("RX_RESULT IOReturn=0x%08x returned_count=%u\n", (unsigned)rc, (unsigned)count);
            /* A failed read may have consumed partial bytes. Never silently discard them. */
            c2_trace("ERROR RX failed/timeout; completion uncertain; no request replay\n");
            return usb_error("USB RX", rc) == DISCONNECTED ? DISCONNECTED : TRANSFER;
        }
        if (count > sizeof(packet) || host->used + count > sizeof(host->rx)) {
            c2_trace("ERROR RX buffer bounds\n"); return PROTOCOL;
        }
        hex_log("RX", packet, count);
        if (count) memcpy(host->rx + host->used, packet, count);
        host->used += count;
        if (host->used >= 2 && (host->rx[0] != TODO_HID_MAGIC_0 || host->rx[1] != TODO_HID_MAGIC_1)) {
            c2_trace("ERROR RX magic; refusing resynchronization/discard\n"); return PROTOCOL;
        }
    }
    if (host->used) { c2_trace("ERROR unsolicited trailing response bytes=%zu\n", host->used); return PROTOCOL; }
    c2_trace("COMMAND_PASS type=0x%02x seq=%" PRIu32 " ack_valid=1 data_response=%u real_input_verified=0\n",
           command, sequence, expected_data != 0);
    return OK;
}

/* This local whitelist case is not a general input API or a replay loop. */
#ifdef C2_LEGACY_DRAFT
static void safety_phase(const char *phase)
{
    c2_trace("SAFETY_PHASE name=%s epoch_seconds=%.6f\n", phase,
           CFAbsoluteTimeGetCurrent() + kCFAbsoluteTimeIntervalSince1970);
}

static int safety_status(c2_host_t *host, const char *phase, uint16_t stuck,
                         uint32_t previous, bool cleanup)
{
    safety_phase(phase);
    host->assert_status = true;
    host->expected_stuck = stuck;
    host->expected_previous = previous;
    c2_trace("STATE_EXPECT connection_flags=0x0001 stuck=0x%04x queue=0 previous=%" PRIu32 "\n",
           stuck, previous);
    int result = exchange(host, TODO_HID_MSG_GET_STATUS, NULL, 0, TODO_HID_MSG_STATUS, cleanup);
    host->assert_status = false;
    return result;
}
#endif

static const char *state_for(int status)
{
    switch (status) {
    case IDENTITY: return "device_mismatch";
    case BUSY: return "busy";
    case DISCONNECTED: return "disconnected";
    case STALE: return "stale_cursor";
    case GUARD_DENIED: return "target_changed";
    case INTERRUPTED: return "cancelled";
    case NOT_READY: return "not_idle";
    case FIRMWARE: return "unsupported_firmware";
    case SEQUENCE: return "ledger_unavailable";
    case PERMISSION: return "permission_denied";
    case TRANSFER: return "transfer_failed";
    case PROTOCOL: return "protocol_mismatch";
    case REJECTED: return "firmware_rejected";
    default: return "unavailable";
    }
}

static int read_status(c2_host_t *host)
{
    host->result->status_observed = false;
    int status = exchange(host, TODO_HID_MSG_GET_STATUS, NULL, 0, TODO_HID_MSG_STATUS, false);
    host->result->status_observed = status == OK;
    return status;
}

static bool is_idle(const c2_result_t *result)
{
    return result->connection_flags == 1 && !result->stuck_flags && !result->queue_depth;
}

void c2_run(const c2_request_t *request, c2_result_t *result)
{
    *result = (c2_result_t){0};
#ifndef C2_RUNTIME
    log_stream = stderr;
    struct sigaction action = {0};
    action.sa_handler = signal_handler;
    sigemptyset(&action.sa_mask);
    if (sigaction(SIGINT, &action, NULL) || sigaction(SIGTERM, &action, NULL)) {
        result->state = "unavailable";
        return;
    }
#endif
    c2_host_t host = {.ledger = -1, .key_guard = request->guard, .guard_context = request->guard_context,
        .result = result, .cancel = request->cancel};
    io_service_t device = IO_OBJECT_NULL;
#ifdef C2_RUNTIME
    int status = should_stop(&host) ? INTERRUPTED : discover(false, &device);
    if (!status) status = request->ledger_path ?
        lock_ledger(&host, request->ledger_path, request->ledger_dev, request->ledger_ino) : SEQUENCE;
#else
    int status = lock_ledger(&host, request->ledger_path, request->ledger_dev, request->ledger_ino);
    if (!status) status = discover(false, &device);
#endif
    if (!status && IORegistryEntryGetRegistryEntryID(device, &result->device) != kIOReturnSuccess)
        status = DISCONNECTED;
    if (!status && request->usage && (result->device != request->expected_device ||
        host.last_sequence != request->expected_cursor)) status = STALE;
    if (!status) status = open_vendor(&host, device);
    // Read before any other query when reconciling lastExecutedSequence. The
    // firmware counts successful diagnostic commands as executed sequences too.
    if (!status && !request->usage) {
        /* A killed earlier call can leave its reply on the IN endpoint. The
         * first read-only exchange may skip only that reservation's frames. */
        host.previous_status_sequence = host.last_sequence;
        status = read_status(&host);
        host.previous_status_sequence = 0;
    }
    if (!status) status = exchange(&host, TODO_HID_MSG_GET_CAPABILITIES, NULL, 0, TODO_HID_MSG_CAPABILITIES, false);
    if (!status && request->usage) status = read_status(&host);
    if (!status && !is_idle(result)) status = NOT_READY;
    if (!status && request->usage) {
        const uint8_t tap[] = {0, request->usage, 30, 0};
        result->status_observed = false;
        status = exchange(&host, TODO_HID_MSG_KEY_TAP, tap, sizeof(tap), 0, false);
        if (!status) status = read_status(&host);
        if (!status && (!is_idle(result) || result->last_executed != result->sequence)) status = NOT_READY;
        if (!status) result->release_verified = true;
        /* With a validated ACK and an idle queue, a matching status proves that
         * stuck state belongs to this tap. Issue one safety release only then. */
        if (status == NOT_READY && result->status_observed && result->acknowledged_sequence == result->sequence &&
            result->sequence &&
            result->last_executed == result->sequence && result->connection_flags == 1 &&
            !result->queue_depth && result->stuck_flags) {
            int cleanup = exchange(&host, TODO_HID_MSG_RELEASE_ALL, NULL, 0, 0, true);
            if (!cleanup && !read_status(&host) && is_idle(result)) result->release_verified = true;
        }
    }
    if (host.opened) {
        IOReturn rc = (*host.usb)->USBInterfaceClose(host.usb);
        if (!status && rc != kIOReturnSuccess) status = usb_error("USBInterfaceClose", rc);
    }
    if (host.usb) (*host.usb)->Release(host.usb);
    if (device) IOObjectRelease(device);
    if (host.ledger >= 0) close(host.ledger);
    if (!status && should_stop(&host)) status = INTERRUPTED;
    if (status) {
        result->reason = state_for(status);
        result->state = host.key_attempted ? "unknown" : result->reason;
    } else {
        result->state = request->usage ? "acknowledged" : "ready";
        result->cursor = host.last_sequence;
    }
}
