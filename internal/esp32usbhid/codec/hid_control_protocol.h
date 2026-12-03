// Generated from automation/contracts/hid-control-protocol.yaml.
// Protocol version 1.0; little-endian; CRC-32/ISO-HDLC.
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define TODO_HID_MAGIC_0 ((uint8_t)0x54)
#define TODO_HID_MAGIC_1 ((uint8_t)0x48)
#define TODO_HID_PROTOCOL_MAJOR 1
#define TODO_HID_PROTOCOL_MINOR 0
#define TODO_HID_HEADER_BYTES 12
#define TODO_HID_TRAILER_BYTES 4
#define TODO_HID_MAX_PAYLOAD_BYTES 512
#define TODO_HID_MAX_FRAME_BYTES (TODO_HID_HEADER_BYTES + TODO_HID_MAX_PAYLOAD_BYTES + TODO_HID_TRAILER_BYTES)

#define TODO_HID_FLAG_ACK_REQUIRED 0x01
#define TODO_HID_FLAG_ENCRYPTED_TRANSPORT_REQUIRED 0x02
#define TODO_HID_FLAG_HIGH_PRIORITY 0x04
#define TODO_HID_FLAG_CANCEL_PREVIOUS 0x08

typedef enum {
    TODO_HID_MSG_KEY_DOWN = 0x01,
    TODO_HID_MSG_KEY_UP = 0x02,
    TODO_HID_MSG_KEY_TAP = 0x03,
    TODO_HID_MSG_TYPE_ASCII = 0x04,
    TODO_HID_MSG_POINTER_MOVE_RELATIVE = 0x10,
    TODO_HID_MSG_POINTER_CLICK = 0x11,
    TODO_HID_MSG_SCROLL = 0x12,
    TODO_HID_MSG_POINTER_MOVE_ABSOLUTE = 0x20,
    TODO_HID_MSG_TOUCH_TAP_ABSOLUTE = 0x21,
    TODO_HID_MSG_TOUCH_SWIPE_ABSOLUTE = 0x22,
    TODO_HID_MSG_RELEASE_ALL = 0x30,
    TODO_HID_MSG_GET_STATUS = 0x31,
    TODO_HID_MSG_GET_CAPABILITIES = 0x32,
    TODO_HID_MSG_HEARTBEAT = 0x33,
    TODO_HID_MSG_CANCEL = 0x34,
    TODO_HID_MSG_ACK = 0x70,
    TODO_HID_MSG_NACK = 0x71,
    TODO_HID_MSG_STATUS = 0x72,
    TODO_HID_MSG_CAPABILITIES = 0x73,
    TODO_HID_MSG_HEALTH = 0x74,
} todo_hid_message_type_t;

typedef enum {
    TODO_HID_RESULT_OK = 0,
    TODO_HID_RESULT_INVALID_FRAME = 1,
    TODO_HID_RESULT_CRC_MISMATCH = 2,
    TODO_HID_RESULT_PROTOCOL_MISMATCH = 3,
    TODO_HID_RESULT_UNSUPPORTED_COMMAND = 4,
    TODO_HID_RESULT_INVALID_PAYLOAD = 5,
    TODO_HID_RESULT_QUEUE_FULL = 6,
    TODO_HID_RESULT_HID_HOST_NOT_CONNECTED = 7,
    TODO_HID_RESULT_HID_REPORT_FAILED = 8,
    TODO_HID_RESULT_SECURITY_REJECTED = 9,
    TODO_HID_RESULT_CANCELLED = 10,
    TODO_HID_RESULT_BUSY = 11,
    TODO_HID_RESULT_INTERNAL_ERROR = 255,
} todo_hid_result_code_t;

typedef enum {
    TODO_HID_CAP_KEYBOARD = 1u << 0,
    TODO_HID_CAP_ASCII_US_LAYOUT = 1u << 1,
    TODO_HID_CAP_RELATIVE_POINTER = 1u << 2,
    TODO_HID_CAP_SCROLL = 1u << 3,
    TODO_HID_CAP_ABSOLUTE_POINTER = 1u << 4,
    TODO_HID_CAP_TOUCH = 1u << 5,
    TODO_HID_CAP_MULTITOUCH = 1u << 6,
    TODO_HID_CAP_CANCEL = 1u << 7,
    TODO_HID_CAP_RELEASE_ALL = 1u << 8,
    TODO_HID_CAP_HEALTH = 1u << 9,
    TODO_HID_CAP_ENCRYPTION_REQUIRED = 1u << 10,
} todo_hid_capability_t;

typedef struct {
    uint8_t protocol_major;
    uint8_t protocol_minor;
    uint8_t message_type;
    uint8_t flags;
    uint32_t sequence_id;
    uint16_t payload_length;
    const uint8_t *payload;
    uint32_t crc32;
} todo_hid_frame_view_t;

typedef struct {
    uint32_t acknowledged_sequence_id;
    bool command_accepted;
    bool command_executed;
    bool hid_report_sent;
    todo_hid_result_code_t result_code;
} todo_hid_ack_t;

typedef struct {
    uint32_t capability_mask;
    uint16_t maximum_queue_depth;
    uint16_t absolute_logical_maximum_x;
    uint16_t absolute_logical_maximum_y;
    const char *firmware_version;
} todo_hid_capabilities_t;

typedef struct {
    uint16_t connection_flags;
    uint16_t stuck_input_flags;
    uint16_t queue_depth;
    uint32_t last_executed_sequence_id;
    uint32_t uptime_seconds;
} todo_hid_status_t;

uint32_t todo_hid_crc32(const uint8_t *data, size_t length);

todo_hid_result_code_t todo_hid_decode_frame(
    const uint8_t *frame,
    size_t frame_length,
    todo_hid_frame_view_t *out_view);

size_t todo_hid_encode_frame(
    uint8_t message_type,
    uint8_t flags,
    uint32_t sequence_id,
    const uint8_t *payload,
    uint16_t payload_length,
    uint8_t *out_frame,
    size_t out_capacity);

size_t todo_hid_encode_ack(
    uint32_t response_sequence_id,
    const todo_hid_ack_t *ack,
    uint8_t *out_frame,
    size_t out_capacity);

size_t todo_hid_encode_nack(
    uint32_t response_sequence_id,
    uint32_t acknowledged_sequence_id,
    todo_hid_result_code_t result_code,
    uint8_t *out_frame,
    size_t out_capacity);

size_t todo_hid_encode_capabilities(
    uint32_t response_sequence_id,
    const todo_hid_capabilities_t *capabilities,
    uint8_t *out_frame,
    size_t out_capacity);

size_t todo_hid_encode_status(
    uint32_t response_sequence_id,
    const todo_hid_status_t *status,
    uint8_t *out_frame,
    size_t out_capacity);

uint16_t todo_hid_read_u16_le(const uint8_t *bytes);
int16_t todo_hid_read_i16_le(const uint8_t *bytes);
uint32_t todo_hid_read_u32_le(const uint8_t *bytes);
void todo_hid_write_u16_le(uint8_t *bytes, uint16_t value);
void todo_hid_write_u32_le(uint8_t *bytes, uint32_t value);

#ifdef __cplusplus
}
#endif
