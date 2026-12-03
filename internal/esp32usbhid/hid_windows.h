#ifndef OPENDESK_ESP32_WINDOWS_HID_H
#define OPENDESK_ESP32_WINDOWS_HID_H

#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0a00
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdbool.h>
#include <stdint.h>

typedef struct {
    uint64_t device, window;
    uint32_t cursor, pid, layout;
    uint8_t usage;
    WCHAR focus[257];
} hid_request;

typedef struct {
    const char *state, *reason;
    uint64_t device, tx_ns;
    uint32_t cursor, sequence, pending, last_executed, ack;
    uint16_t connection, stuck, queue;
    char firmware[16], frame_hex[49];
    bool observed, released;
} hid_result;

typedef struct {
    HANDLE file;
    uint32_t sequence, pending;
    uint64_t identity;
    uint64_t file_index, created;
    uint32_t volume;
} hid_ledger;

const char *hid_open_ledger(hid_ledger *ledger, bool write, bool provision, uint32_t high_water);
const char *hid_open_ledger_path(hid_ledger *ledger, const WCHAR *path, bool write, bool provision, uint32_t high_water);
void hid_close_ledger(hid_ledger *ledger);
bool hid_record(hid_ledger *ledger, uint32_t sequence, uint32_t pending);
bool hid_guard(const hid_request *request);
void hid_run(const hid_request *request, hid_result *result, HANDLE cancel);
#endif
