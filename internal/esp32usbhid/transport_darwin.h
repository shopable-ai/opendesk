#ifndef OPENDESK_ESP32_USB_TRANSPORT_H
#define OPENDESK_ESP32_USB_TRANSPORT_H

#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
#include <sys/types.h>

typedef struct {
    pid_t pid;
    uint32_t window;
    const char *focus;
    const char *input_source;
} c2_target_t;

bool c2_front_target(void *context, size_t index);

typedef struct c2_cancel c2_cancel_t;
c2_cancel_t *c2_cancel_new(void);
void c2_cancel_request(c2_cancel_t *token);

typedef struct {
    const char *ledger_path;
    dev_t ledger_dev;
    ino_t ledger_ino;
    uint64_t expected_device;
    uint32_t expected_cursor;
    uint8_t usage; /* Zero requests status only. */
    bool (*guard)(void *, size_t);
    void *guard_context;
    const c2_cancel_t *cancel;
} c2_request_t;

typedef struct {
    const char *state;
    const char *reason;
    uint64_t device;
    uint32_t cursor;
    char firmware[16];
    uint16_t connection_flags;
    uint16_t stuck_flags;
    uint16_t queue_depth;
    uint32_t last_executed;
    uint32_t sequence;
    uint64_t tx_monotonic_ns;
    bool status_observed;
    uint32_t acknowledged_sequence;
    char ack_frame_hex[49]; /* 12-byte header, 8-byte ACK, 4-byte CRC. */
    bool release_verified;
} c2_result_t;

void c2_run(const c2_request_t *request, c2_result_t *result);
#endif
