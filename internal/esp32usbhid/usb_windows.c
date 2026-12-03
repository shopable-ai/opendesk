//go:build cgo


#include "hid_windows.h"
#include <setupapi.h>
#include <winusb.h>
#include <usb.h>
#include <devpropdef.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <wchar.h>
#include "hid_control_protocol.h"

#define MISMATCH "device_mismatch"
#define DISCONNECTED "disconnected"
#define TRANSFER "transfer_failed"
#define PROTOCOL "protocol_mismatch"
#define REJECTED "firmware_rejected"
#define LEDGER "ledger_unavailable"
#define NOT_IDLE "not_idle"
#define OUT_PIPE 0x03
#define IN_PIPE 0x83
#define PACKET 64

// Registration GUID belongs to the WinUSB child, USB\VID_CAFE&PID_4020&MI_02.
static const GUID vendor_guid = {0xa45a1060, 0xbc62, 0x4d16, {0xa6,0x8a,0x83,0x70,0x19,0x86,0xab,0x2b}};
static const DEVPROPKEY arrival_key = {
    {0x83da6326, 0x97a6, 0x4088, {0x94,0x53,0xa1,0x92,0x3f,0x57,0x3b,0x29}}, 102
};
static const WCHAR child_id[] = L"USB\\VID_CAFE&PID_4020&MI_02";

typedef struct {
    HANDLE file, event, cancel;
    WINUSB_INTERFACE_HANDLE usb;
    hid_ledger ledger;
    hid_result *result;
    uint8_t rx[TODO_HID_MAX_FRAME_BYTES + PACKET];
    size_t used;
    uint32_t previous_status_sequence;
    bool key_attempted;
} usb_host;

static bool interrupted(const usb_host *host)
{
    return host->cancel && WaitForSingleObject(host->cancel, 0) == WAIT_OBJECT_0;
}

static const char *usb_error(DWORD error, const char *fallback)
{
    fprintf(stderr, "WinUSB error=%lu\n", (unsigned long)error);
    switch (error) {
    case ERROR_ACCESS_DENIED: return "permission_denied";
    case ERROR_DEVICE_NOT_CONNECTED:
    case ERROR_NO_SUCH_DEVICE:
    case ERROR_FILE_NOT_FOUND: return DISCONNECTED;
    case ERROR_SHARING_VIOLATION:
    case ERROR_BUSY: return "busy";
    default: return fallback;
    }
}

static bool interface_identity(HDEVINFO list, SP_DEVINFO_DATA *dev)
{
    WCHAR ids[1024];
    DWORD type, bytes;
    if (!SetupDiGetDeviceRegistryPropertyW(list, dev, SPDRP_HARDWAREID, &type, (BYTE *)ids, sizeof(ids), &bytes) ||
        type != REG_MULTI_SZ || bytes % sizeof(WCHAR) || bytes < 2 * sizeof(WCHAR) ||
        ids[bytes / sizeof(WCHAR) - 1] || ids[bytes / sizeof(WCHAR) - 2]) return false;
    for (const WCHAR *id = ids; *id; id += wcslen(id) + 1) {
        if (_wcsicmp(id, child_id) == 0) return true;
    }
    return false;
}

static const char *check_vendor_children(bool registered)
{
    HDEVINFO list = SetupDiGetClassDevsW(NULL, L"USB", NULL, DIGCF_PRESENT | DIGCF_ALLCLASSES);
    if (list == INVALID_HANDLE_VALUE) return "unavailable";
    const char *failure = NULL;
    unsigned matches = 0;
    for (DWORD i = 0; ; ++i) {
        SP_DEVINFO_DATA dev = {.cbSize = sizeof(dev)};
        if (!SetupDiEnumDeviceInfo(list, i, &dev)) {
            if (GetLastError() != ERROR_NO_MORE_ITEMS) failure = "unavailable";
            break;
        }
        if (interface_identity(list, &dev) && ++matches > 1) { failure = MISMATCH; break; }
    }
    SetupDiDestroyDeviceInfoList(list);
    if (failure) return failure;
    if (!matches) return DISCONNECTED;
    return registered ? NULL : "driver_unavailable";
}

static uint64_t device_identity(HDEVINFO list, SP_DEVINFO_DATA *dev)
{
    WCHAR instance[1024];
    FILETIME arrival;
    DEVPROPTYPE type;
    DWORD size;
    if (!SetupDiGetDeviceInstanceIdW(list, dev, instance, sizeof(instance) / sizeof(*instance), NULL) ||
        !SetupDiGetDevicePropertyW(list, dev, &arrival_key, &type, (BYTE *)&arrival, sizeof(arrival), &size, 0) ||
        type != DEVPROP_TYPE_FILETIME || size != sizeof(arrival) || !(arrival.dwHighDateTime || arrival.dwLowDateTime)) return 0;
    uint64_t identity = UINT64_C(14695981039346656037);
    for (const WCHAR *p = instance; *p; ++p) { identity ^= *p; identity *= UINT64_C(1099511628211); }
    identity ^= ((uint64_t)arrival.dwHighDateTime << 32) | arrival.dwLowDateTime;
    return identity * UINT64_C(1099511628211);
}

static const char *discover(usb_host *host, const hid_request *request)
{
    HDEVINFO list = SetupDiGetClassDevsW(&vendor_guid, NULL, NULL, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
    if (list == INVALID_HANDLE_VALUE) return "unavailable";
    SP_DEVICE_INTERFACE_DATA iface = {.cbSize = sizeof(iface)}, extra = {.cbSize = sizeof(extra)};
    SP_DEVINFO_DATA dev = {.cbSize = sizeof(dev)};
    SP_DEVICE_INTERFACE_DETAIL_DATA_W *detail = NULL;
    DWORD bytes;
    const char *failure = MISMATCH;
    if (!SetupDiEnumDeviceInterfaces(list, NULL, &vendor_guid, 0, &iface)) {
        failure = GetLastError() == ERROR_NO_MORE_ITEMS ? check_vendor_children(false) : "unavailable";
        goto done;
    }
    if (SetupDiEnumDeviceInterfaces(list, NULL, &vendor_guid, 1, &extra) ||
        GetLastError() != ERROR_NO_MORE_ITEMS || !(iface.Flags & SPINT_ACTIVE)) goto done;
    failure = check_vendor_children(true);
    if (failure) goto done;
    failure = MISMATCH;
    if (SetupDiGetDeviceInterfaceDetailW(list, &iface, NULL, 0, &bytes, NULL) ||
        GetLastError() != ERROR_INSUFFICIENT_BUFFER || bytes < sizeof(*detail)) goto done;
    detail = malloc(bytes);
    if (!detail) { failure = "unavailable"; goto done; }
    detail->cbSize = sizeof(*detail);
    if (!SetupDiGetDeviceInterfaceDetailW(list, &iface, detail, bytes, NULL, &dev) || !interface_identity(list, &dev)) goto done;
    WCHAR service[64];
    DWORD type, size;
    if (!SetupDiGetDeviceRegistryPropertyW(list, &dev, SPDRP_SERVICE, &type, (BYTE *)service, sizeof(service), &size) ||
        type != REG_SZ || size < sizeof(WCHAR) || size % sizeof(WCHAR) || service[size / sizeof(WCHAR) - 1] ||
        _wcsicmp(service, L"WinUSB") != 0) { failure = "driver_unavailable"; goto done; }
    uint64_t identity = device_identity(list, &dev);
    if (!identity) goto done;
    identity ^= host->ledger.identity;
    if (!identity) goto done;
    host->result->device = identity;
    if (request->usage && (identity != request->device || host->ledger.sequence != request->cursor)) {
        failure = "stale_cursor";
        goto done;
    }
    host->file = CreateFileW(detail->DevicePath, GENERIC_READ | GENERIC_WRITE, 0, NULL,
                             OPEN_EXISTING, FILE_FLAG_OVERLAPPED, NULL);
    if (host->file == INVALID_HANDLE_VALUE) failure = usb_error(GetLastError(), "unavailable");
    else if ((device_identity(list, &dev) ^ host->ledger.identity) == identity) failure = NULL;
    else failure = DISCONNECTED;
done:
    free(detail);
    SetupDiDestroyDeviceInfoList(list);
    return failure;
}

static const char *open_vendor(usb_host *host)
{
    if (!WinUsb_Initialize(host->file, &host->usb)) return usb_error(GetLastError(), "driver_unavailable");
    USB_INTERFACE_DESCRIPTOR iface;
    USB_DEVICE_DESCRIPTOR device;
    ULONG size;
    if (!WinUsb_QueryInterfaceSettings(host->usb, 0, &iface)) return usb_error(GetLastError(), MISMATCH);
    if (iface.bInterfaceNumber != 2 ||
        iface.bInterfaceClass != 0xff || iface.bInterfaceSubClass || iface.bInterfaceProtocol ||
        iface.bAlternateSetting != 0 || iface.bNumEndpoints != 2) return MISMATCH;
    if (!WinUsb_GetDescriptor(host->usb, USB_DEVICE_DESCRIPTOR_TYPE, 0, 0, (BYTE *)&device, sizeof(device), &size))
        return usb_error(GetLastError(), MISMATCH);
    if (size != sizeof(device) || device.idVendor != 0xcafe || device.idProduct != 0x4020 ||
        device.bcdDevice != 0x0200 || !device.iSerialNumber) return MISMATCH;
    const WCHAR serial[] = L"dev-only-single-unit";
    BYTE descriptor[sizeof(serial)];
    if (!WinUsb_GetDescriptor(host->usb, USB_STRING_DESCRIPTOR_TYPE, device.iSerialNumber, 0x0409,
        descriptor, sizeof(descriptor), &size)) return usb_error(GetLastError(), MISMATCH);
    if (size != sizeof(descriptor) || descriptor[0] != size ||
        descriptor[1] != USB_STRING_DESCRIPTOR_TYPE || memcmp(descriptor + 2, serial, sizeof(serial) - 2)) return MISMATCH;
    unsigned seen = 0;
    for (UCHAR i = 0; i < 2; ++i) {
        WINUSB_PIPE_INFORMATION pipe;
        if (!WinUsb_QueryPipe(host->usb, 0, i, &pipe)) return usb_error(GetLastError(), MISMATCH);
        if (pipe.PipeType != UsbdPipeTypeBulk || pipe.MaximumPacketSize != PACKET) return MISMATCH;
        if (pipe.PipeId == OUT_PIPE) seen |= 1;
        else if (pipe.PipeId == IN_PIPE) seen |= 2;
    }
    if (seen != 3) return MISMATCH;
    ULONG timeout = 1000;
    UCHAR auto_clear = FALSE;
    if (!WinUsb_SetPipePolicy(host->usb, OUT_PIPE, PIPE_TRANSFER_TIMEOUT, sizeof(timeout), &timeout) ||
        !WinUsb_SetPipePolicy(host->usb, IN_PIPE, PIPE_TRANSFER_TIMEOUT, sizeof(timeout), &timeout) ||
        !WinUsb_SetPipePolicy(host->usb, IN_PIPE, AUTO_CLEAR_STALL, sizeof(auto_clear), &auto_clear))
        return usb_error(GetLastError(), TRANSFER);
    host->event = CreateEventW(NULL, TRUE, FALSE, NULL);
    return host->event ? NULL : "unavailable";
}

static const char *transfer(usb_host *host, bool write, BYTE *data, ULONG capacity, ULONG *count,
                            ULONGLONG deadline, bool cleanup, const hid_request *guard, uint32_t sequence)
{
    OVERLAPPED io = {.hEvent = host->event};
    if (!ResetEvent(host->event)) return TRANSFER;
    *count = 0;
    if (!cleanup && interrupted(host)) return "cancelled";
    if (guard) {
        if (!hid_guard(guard)) return "target_changed";
        LARGE_INTEGER now, frequency;
        if (!QueryPerformanceFrequency(&frequency) || frequency.QuadPart <= 0 ||
            !QueryPerformanceCounter(&now) || now.QuadPart < 0) return "unavailable";
        uint64_t ticks = (uint64_t)now.QuadPart, hz = (uint64_t)frequency.QuadPart;
        if (interrupted(host)) return "cancelled";
        host->result->tx_ns = ticks / hz * UINT64_C(1000000000) + ticks % hz * UINT64_C(1000000000) / hz;
        host->result->sequence = sequence;
        host->key_attempted = true;
        deadline = GetTickCount64() + 1000;
    }
    BOOL done = write ? WinUsb_WritePipe(host->usb, OUT_PIPE, data, capacity, count, &io)
                      : WinUsb_ReadPipe(host->usb, IN_PIPE, data, capacity, count, &io);
    if (done) return NULL;
    DWORD error = GetLastError();
    if (error != ERROR_IO_PENDING) return usb_error(error, TRANSFER);
    // Give cancellation priority when completion and cancellation are both signaled.
    HANDLE events[] = {host->cancel, host->event};
    bool cancellable = !cleanup && host->cancel;
    const char *failure = TRANSFER;
    for (;;) {
        ULONGLONG now = GetTickCount64();
        if (cancellable && interrupted(host)) {
            failure = "cancelled";
            break;
        }
        if (now >= deadline) break;
        DWORD delay = (DWORD)(deadline - now);
        DWORD wait = cancellable ? WaitForMultipleObjects(2, events, FALSE, delay)
                                 : WaitForSingleObject(host->event, delay);
        if (cancellable && wait == WAIT_OBJECT_0) {
            failure = "cancelled";
            break;
        }
        if (wait != WAIT_OBJECT_0 + (cancellable ? 1 : 0)) break;
        if (WinUsb_GetOverlappedResult(host->usb, &io, count, FALSE)) return NULL;
        error = GetLastError();
        if (error != ERROR_IO_INCOMPLETE) return usb_error(error, TRANSFER);
    }
    CancelIoEx(host->file, &io);
    // The buffer and OVERLAPPED must remain live until the driver retires them.
    WinUsb_GetOverlappedResult(host->usb, &io, count, TRUE);
    return failure;
}

static const char *read_data(hid_result *result, const todo_hid_frame_view_t *frame)
{
    const uint8_t *p = frame->payload;
    if (frame->message_type == TODO_HID_MSG_STATUS) {
        if (frame->payload_length != 14) return PROTOCOL;
        result->connection = todo_hid_read_u16_le(p);
        result->stuck = todo_hid_read_u16_le(p + 2);
        result->queue = todo_hid_read_u16_le(p + 4);
        result->last_executed = todo_hid_read_u32_le(p + 6);
    } else {
        static const char firmware[] = "0.2.0-usb-dev";
        const uint32_t caps = TODO_HID_CAP_KEYBOARD | TODO_HID_CAP_RELEASE_ALL | TODO_HID_CAP_HEALTH;
        if (frame->payload_length < 11 || frame->payload_length != 11 + p[10]) return PROTOCOL;
        if (p[10] != sizeof(firmware) - 1 || memcmp(p + 11, firmware, sizeof(firmware) - 1) ||
            (todo_hid_read_u32_le(p) & caps) != caps) return "unsupported_firmware";
        memcpy(result->firmware, firmware, sizeof(firmware));
    }
    return NULL;
}

static const char *responses(usb_host *host, uint32_t sequence, uint8_t expected, bool cleanup, bool key)
{
    ULONGLONG deadline = GetTickCount64() + 1200;
    bool ack = false, data = !expected;
    bool previous_ack = false, previous_data = false, previous_hid_report = false;
    while (!ack || !data) {
        if (!cleanup && interrupted(host)) return "cancelled";
        if (GetTickCount64() >= deadline) return TRANSFER;
        if (host->used >= TODO_HID_HEADER_BYTES) {
            uint16_t payload = todo_hid_read_u16_le(host->rx + 10);
            size_t length = TODO_HID_HEADER_BYTES + payload + TODO_HID_TRAILER_BYTES;
            if (payload > TODO_HID_MAX_PAYLOAD_BYTES) return PROTOCOL;
            if (host->used >= length) {
                todo_hid_frame_view_t frame;
                if (todo_hid_decode_frame(host->rx, length, &frame) != TODO_HID_RESULT_OK ||
                    frame.flags) return PROTOCOL;
                if (host->previous_status_sequence && !ack && !data &&
                    frame.sequence_id == host->previous_status_sequence) {
                    const uint8_t *p = frame.payload;
                    if (!previous_ack && frame.message_type == TODO_HID_MSG_ACK && frame.payload_length == 8 &&
                        todo_hid_read_u32_le(p) == frame.sequence_id && p[4] == 1 && p[5] == 1 &&
                        p[6] <= 1 && p[7] == TODO_HID_RESULT_OK) {
                        previous_ack = true;
                        previous_hid_report = p[6] == 1;
                    } else if (previous_ack && !previous_hid_report && !previous_data &&
                               ((frame.message_type == TODO_HID_MSG_STATUS && frame.payload_length == 14) ||
                                (frame.message_type == TODO_HID_MSG_CAPABILITIES && frame.payload_length >= 11 &&
                                 frame.payload_length == 11 + p[10]))) {
                        previous_data = true;
                    } else return PROTOCOL;
                    fprintf(stderr, "SKIP prior response seq=%" PRIu32 " type=0x%02x\n",
                            frame.sequence_id, (unsigned)frame.message_type);
                    host->used -= length;
                    memmove(host->rx, host->rx + length, host->used);
                    continue;
                }
                if (frame.sequence_id != sequence) return PROTOCOL;
                if (frame.message_type == TODO_HID_MSG_NACK) {
                    return frame.payload_length == 5 && todo_hid_read_u32_le(frame.payload) == sequence ? REJECTED : PROTOCOL;
                }
                if (frame.message_type == TODO_HID_MSG_ACK) {
                    const uint8_t *p = frame.payload;
                    if (ack || frame.payload_length != 8 || todo_hid_read_u32_le(p) != sequence ||
                        p[4] > 1 || p[5] > 1 || p[6] > 1) return PROTOCOL;
                    if (p[4] != 1 || p[5] != 1 || p[6] != (expected ? 0 : 1) || p[7] != TODO_HID_RESULT_OK) return REJECTED;
                    ack = true;
                    if (key) {
                        host->result->ack = sequence;
                        for (size_t i = 0; i < length; ++i)
                            snprintf(host->result->frame_hex + 2 * i, 3, "%02x", host->rx[i]);
                    }
                } else if (frame.message_type == expected && !data) {
                    const char *failure = read_data(host->result, &frame);
                    if (failure) return failure;
                    data = true;
                } else return PROTOCOL;
                host->used -= length;
                memmove(host->rx, host->rx + length, host->used);
                continue;
            }
        }
        ULONG size;
        if (host->used > sizeof(host->rx) - PACKET) return PROTOCOL;
        const char *failure = transfer(host, false, host->rx + host->used, PACKET, &size, deadline, cleanup, NULL, 0);
        if (failure) return failure;
        if (size > PACKET) return PROTOCOL;
        host->used += size;
        if (host->used >= 2 && (host->rx[0] != TODO_HID_MAGIC_0 || host->rx[1] != TODO_HID_MAGIC_1)) return PROTOCOL;
    }
    return host->used ? PROTOCOL : NULL;
}

static const char *exchange(usb_host *host, uint8_t command, const uint8_t *payload, uint16_t size,
                            uint8_t expected, bool cleanup, const hid_request *guard)
{
    if (!cleanup && interrupted(host)) return "cancelled";
    uint64_t next = (uint64_t)host->ledger.sequence + 1;
    time_t now = time(NULL);
    if (now > 0 && (uint64_t)now > next) next = (uint64_t)now;
    if (next > UINT32_MAX) return LEDGER;
    uint32_t sequence = (uint32_t)next;
    uint8_t frame[TODO_HID_MAX_FRAME_BYTES];
    size_t length = todo_hid_encode_frame(command, TODO_HID_FLAG_ACK_REQUIRED, sequence, payload, size, frame, sizeof(frame));
    if (!length) return PROTOCOL;
    uint32_t pending = guard ? sequence : host->ledger.pending;
    if (!hid_record(&host->ledger, sequence, pending)) return LEDGER;
    ULONG written;
    const char *failure = transfer(host, true, frame, (ULONG)length, &written, GetTickCount64() + 1000, cleanup, guard, sequence);
    if (guard && !host->key_attempted && !hid_record(&host->ledger, sequence, 0)) return LEDGER;
    if (failure) return failure;
    if (written != length) return TRANSFER;
    return responses(host, sequence, expected, cleanup, guard != NULL);
}

static const char *status(usb_host *host, bool cleanup)
{
    host->result->observed = false;
    const char *failure = exchange(host, TODO_HID_MSG_GET_STATUS, NULL, 0, TODO_HID_MSG_STATUS, cleanup, NULL);
    host->result->observed = !failure;
    return failure;
}

static bool idle(const hid_result *result)
{
    return result->connection == 1 && !result->stuck && !result->queue;
}

static const char *tap(usb_host *host, const hid_request *request)
{
    hid_result *result = host->result;
    const uint8_t data[] = {0, request->usage, 30, 0};
    result->observed = false;
    const char *failure = exchange(host, TODO_HID_MSG_KEY_TAP, data, sizeof(data), 0, false, request);
    if (failure) return failure;
    failure = status(host, false);
    if (failure) return failure;
    if (result->last_executed != result->sequence || result->connection != 1 || result->queue) return NOT_IDLE;
    if (result->stuck) {
        // A validated ACK and matching idle-queue status tie the stuck keys to this tap.
        if (!exchange(host, TODO_HID_MSG_RELEASE_ALL, NULL, 0, 0, true, NULL) && !status(host, true) && idle(result))
            result->released = true;
        return NOT_IDLE;
    }
    result->released = true;
    if (interrupted(host)) return "cancelled";
    return hid_record(&host->ledger, host->ledger.sequence, 0) ? NULL : LEDGER;
}

void hid_run(const hid_request *request, hid_result *result, HANDLE cancel)
{
    *result = (hid_result){0};
    usb_host host = {.file = INVALID_HANDLE_VALUE, .cancel = cancel,
                     .ledger = {.file = INVALID_HANDLE_VALUE}, .result = result};
    const char *failure = interrupted(&host) ? "cancelled" : hid_open_ledger(&host.ledger, true, false, 0);
    if (!failure && request->usage && host.ledger.pending) failure = "transfer_failed";
    if (!failure && interrupted(&host)) failure = "cancelled";
    if (!failure) failure = discover(&host, request);
    if (!failure && interrupted(&host)) failure = "cancelled";
    if (!failure) failure = open_vendor(&host);
    // Capture the prior firmware sequence before any other diagnostic changes it.
    if (!failure) {
        // Only a read-only invocation may skip residual replies on this device's IN pipe.
        if (!request->usage) host.previous_status_sequence = host.ledger.sequence;
        failure = status(&host, false);
        host.previous_status_sequence = 0;
    }
    if (!failure && request->usage && result->last_executed != request->cursor) failure = "stale_cursor";
    if (!failure) failure = exchange(&host, TODO_HID_MSG_GET_CAPABILITIES, NULL, 0, TODO_HID_MSG_CAPABILITIES, false, NULL);
    if (!failure && !idle(result)) failure = NOT_IDLE;
    if (!failure && request->usage) failure = tap(&host, request);
    if (host.usb) WinUsb_Free(host.usb);
    if (host.event) CloseHandle(host.event);
    if (host.file != INVALID_HANDLE_VALUE) CloseHandle(host.file);
    hid_close_ledger(&host.ledger);
    if (!failure && interrupted(&host)) failure = "cancelled";
    if (!failure && host.ledger.pending) failure = TRANSFER;
    result->pending = host.ledger.pending;
    if (failure) {
        result->reason = failure;
        result->state = host.key_attempted || host.ledger.pending ? "unknown" : failure;
    } else {
        result->state = request->usage ? "acknowledged" : "ready";
        result->cursor = host.ledger.sequence;
    }
}
