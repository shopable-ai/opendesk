#include "hid_control_protocol.h"

#include <string.h>

uint16_t todo_hid_read_u16_le(const uint8_t *bytes)
{
    return (uint16_t)bytes[0] | ((uint16_t)bytes[1] << 8);
}

int16_t todo_hid_read_i16_le(const uint8_t *bytes)
{
    return (int16_t)todo_hid_read_u16_le(bytes);
}

uint32_t todo_hid_read_u32_le(const uint8_t *bytes)
{
    return (uint32_t)bytes[0] |
           ((uint32_t)bytes[1] << 8) |
           ((uint32_t)bytes[2] << 16) |
           ((uint32_t)bytes[3] << 24);
}

void todo_hid_write_u16_le(uint8_t *bytes, uint16_t value)
{
    bytes[0] = (uint8_t)(value & 0xffu);
    bytes[1] = (uint8_t)((value >> 8) & 0xffu);
}

void todo_hid_write_u32_le(uint8_t *bytes, uint32_t value)
{
    bytes[0] = (uint8_t)(value & 0xffu);
    bytes[1] = (uint8_t)((value >> 8) & 0xffu);
    bytes[2] = (uint8_t)((value >> 16) & 0xffu);
    bytes[3] = (uint8_t)((value >> 24) & 0xffu);
}

uint32_t todo_hid_crc32(const uint8_t *data, size_t length)
{
    uint32_t crc = 0xffffffffu;
    for (size_t i = 0; i < length; ++i) {
        crc ^= data[i];
        for (int bit = 0; bit < 8; ++bit) {
            crc = (crc >> 1) ^ ((crc & 1u) ? 0xedb88320u : 0u);
        }
    }
    return crc ^ 0xffffffffu;
}

todo_hid_result_code_t todo_hid_decode_frame(
    const uint8_t *frame,
    size_t frame_length,
    todo_hid_frame_view_t *out_view)
{
    if (frame == NULL || out_view == NULL ||
        frame_length < TODO_HID_HEADER_BYTES + TODO_HID_TRAILER_BYTES) {
        return TODO_HID_RESULT_INVALID_FRAME;
    }
    if (frame[0] != TODO_HID_MAGIC_0 || frame[1] != TODO_HID_MAGIC_1) {
        return TODO_HID_RESULT_INVALID_FRAME;
    }
    const uint8_t major = frame[2];
    const uint8_t minor = frame[3];
    if (major != TODO_HID_PROTOCOL_MAJOR || minor > TODO_HID_PROTOCOL_MINOR) {
        return TODO_HID_RESULT_PROTOCOL_MISMATCH;
    }
    const uint16_t payload_length = todo_hid_read_u16_le(frame + 10);
    const size_t expected_length = TODO_HID_HEADER_BYTES + payload_length + TODO_HID_TRAILER_BYTES;
    if (payload_length > TODO_HID_MAX_PAYLOAD_BYTES || frame_length != expected_length) {
        return TODO_HID_RESULT_INVALID_FRAME;
    }
    const uint32_t expected_crc = todo_hid_read_u32_le(frame + TODO_HID_HEADER_BYTES + payload_length);
    const uint32_t actual_crc = todo_hid_crc32(frame, TODO_HID_HEADER_BYTES + payload_length);
    if (expected_crc != actual_crc) {
        return TODO_HID_RESULT_CRC_MISMATCH;
    }
    *out_view = (todo_hid_frame_view_t) {
        .protocol_major = major,
        .protocol_minor = minor,
        .message_type = frame[4],
        .flags = frame[5],
        .sequence_id = todo_hid_read_u32_le(frame + 6),
        .payload_length = payload_length,
        .payload = frame + TODO_HID_HEADER_BYTES,
        .crc32 = expected_crc,
    };
    return TODO_HID_RESULT_OK;
}

size_t todo_hid_encode_frame(
    uint8_t message_type,
    uint8_t flags,
    uint32_t sequence_id,
    const uint8_t *payload,
    uint16_t payload_length,
    uint8_t *out_frame,
    size_t out_capacity)
{
    const size_t frame_length = TODO_HID_HEADER_BYTES + payload_length + TODO_HID_TRAILER_BYTES;
    if (out_frame == NULL || payload_length > TODO_HID_MAX_PAYLOAD_BYTES || out_capacity < frame_length) {
        return 0;
    }
    if (payload_length > 0 && payload == NULL) {
        return 0;
    }
    out_frame[0] = TODO_HID_MAGIC_0;
    out_frame[1] = TODO_HID_MAGIC_1;
    out_frame[2] = TODO_HID_PROTOCOL_MAJOR;
    out_frame[3] = TODO_HID_PROTOCOL_MINOR;
    out_frame[4] = message_type;
    out_frame[5] = flags;
    todo_hid_write_u32_le(out_frame + 6, sequence_id);
    todo_hid_write_u16_le(out_frame + 10, payload_length);
    if (payload_length > 0) {
        memcpy(out_frame + TODO_HID_HEADER_BYTES, payload, payload_length);
    }
    const uint32_t crc = todo_hid_crc32(out_frame, TODO_HID_HEADER_BYTES + payload_length);
    todo_hid_write_u32_le(out_frame + TODO_HID_HEADER_BYTES + payload_length, crc);
    return frame_length;
}

size_t todo_hid_encode_ack(
    uint32_t response_sequence_id,
    const todo_hid_ack_t *ack,
    uint8_t *out_frame,
    size_t out_capacity)
{
    if (ack == NULL) {
        return 0;
    }
    uint8_t payload[8] = {0};
    todo_hid_write_u32_le(payload, ack->acknowledged_sequence_id);
    payload[4] = ack->command_accepted ? 1u : 0u;
    payload[5] = ack->command_executed ? 1u : 0u;
    payload[6] = ack->hid_report_sent ? 1u : 0u;
    payload[7] = (uint8_t)ack->result_code;
    return todo_hid_encode_frame(
        TODO_HID_MSG_ACK,
        0,
        response_sequence_id,
        payload,
        sizeof(payload),
        out_frame,
        out_capacity);
}

size_t todo_hid_encode_nack(
    uint32_t response_sequence_id,
    uint32_t acknowledged_sequence_id,
    todo_hid_result_code_t result_code,
    uint8_t *out_frame,
    size_t out_capacity)
{
    uint8_t payload[5] = {0};
    todo_hid_write_u32_le(payload, acknowledged_sequence_id);
    payload[4] = (uint8_t)result_code;
    return todo_hid_encode_frame(
        TODO_HID_MSG_NACK,
        0,
        response_sequence_id,
        payload,
        sizeof(payload),
        out_frame,
        out_capacity);
}

size_t todo_hid_encode_capabilities(
    uint32_t response_sequence_id,
    const todo_hid_capabilities_t *capabilities,
    uint8_t *out_frame,
    size_t out_capacity)
{
    if (capabilities == NULL || capabilities->firmware_version == NULL) {
        return 0;
    }
    const size_t version_length = strlen(capabilities->firmware_version);
    if (version_length > 255u) {
        return 0;
    }
    uint8_t payload[11 + 255] = {0};
    todo_hid_write_u32_le(payload, capabilities->capability_mask);
    todo_hid_write_u16_le(payload + 4, capabilities->maximum_queue_depth);
    todo_hid_write_u16_le(payload + 6, capabilities->absolute_logical_maximum_x);
    todo_hid_write_u16_le(payload + 8, capabilities->absolute_logical_maximum_y);
    payload[10] = (uint8_t)version_length;
    memcpy(payload + 11, capabilities->firmware_version, version_length);
    return todo_hid_encode_frame(
        TODO_HID_MSG_CAPABILITIES,
        0,
        response_sequence_id,
        payload,
        (uint16_t)(11 + version_length),
        out_frame,
        out_capacity);
}

size_t todo_hid_encode_status(
    uint32_t response_sequence_id,
    const todo_hid_status_t *status,
    uint8_t *out_frame,
    size_t out_capacity)
{
    if (status == NULL) {
        return 0;
    }
    uint8_t payload[14] = {0};
    todo_hid_write_u16_le(payload, status->connection_flags);
    todo_hid_write_u16_le(payload + 2, status->stuck_input_flags);
    todo_hid_write_u16_le(payload + 4, status->queue_depth);
    todo_hid_write_u32_le(payload + 6, status->last_executed_sequence_id);
    todo_hid_write_u32_le(payload + 10, status->uptime_seconds);
    return todo_hid_encode_frame(
        TODO_HID_MSG_STATUS,
        0,
        response_sequence_id,
        payload,
        sizeof(payload),
        out_frame,
        out_capacity);
}
