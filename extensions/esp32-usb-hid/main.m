#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include <inttypes.h>
#include <stdio.h>
#include "transport.h"
#include "ledger-config.h"
#include "../../internal/esp32usbhid/guard_darwin.m"

static NSString *const ProtocolName = @"opendesk-native-extension";

static uint32_t positive_integer(id value, uint32_t max)
{
    if (![value isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID())
        return 0;
    double number = [value doubleValue];
    return number >= 1 && number <= max && floor(number) == number ? (uint32_t)number : 0;
}

static BOOL parse_cursor(id value, c2_request_t *request)
{
    if (![value isKindOfClass:NSString.class] || [value length] != 27) return NO;
    const char *string = [value UTF8String];
    if (!string || strlen(string) != 27 || string[16] != ':') return NO;
    for (size_t i = 0; i < 16; ++i) {
        const char c = string[i];
        if (!(c >= '0' && c <= '9') && !(c >= 'a' && c <= 'f')) return NO;
    }
    for (size_t i = 17; i < 27; ++i) if (string[i] < '0' || string[i] > '9') return NO;
    request->expected_device = strtoull(string, NULL, 16);
    uint64_t sequence = strtoull(string + 17, NULL, 10);
    if (!request->expected_device || !sequence || sequence > UINT32_MAX) return NO;
    request->expected_cursor = (uint32_t)sequence;
    return YES;
}

static bool prewrite_guard(void *context, size_t index)
{
    NSDictionary *params = (__bridge NSDictionary *)context;
    c2_target_t target = {.pid = [params[@"targetPid"] intValue],
        .window = [params[@"targetWindowId"] unsignedIntValue],
        .focus = [params[@"targetFocusIdentifier"] UTF8String],
        .input_source = [params[@"targetInputSource"] UTF8String]};
    return c2_front_target(&target, index);
}

static BOOL valid_tap(NSDictionary *params, c2_request_t *request)
{
    NSSet *keys = [NSSet setWithArray:@[@"cursor", @"usage", @"targetPid", @"targetWindowId",
        @"targetFocusIdentifier", @"targetInputSource"]];
    if (![[NSSet setWithArray:params.allKeys] isSubsetOfSet:keys]) return NO;
    for (NSString *key in @[@"targetFocusIdentifier", @"targetInputSource"]) {
        id value = params[key];
        if (value && (![value isKindOfClass:NSString.class] || ![value length] || [value length] > 256)) return NO;
    }
    /* Keyboard/Keypad Page usages from A through the standard punctuation block. */
    uint32_t usage = positive_integer(params[@"usage"], 0x38);
    if (usage < 4 || !positive_integer(params[@"targetPid"], INT32_MAX) ||
        !positive_integer(params[@"targetWindowId"], UINT32_MAX) || !parse_cursor(params[@"cursor"], request)) return NO;
    request->usage = (uint8_t)usage;
    request->guard = prewrite_guard;
    request->guard_context = (__bridge void *)params;
    return YES;
}

static NSDictionary *encode_result(const c2_result_t *result, uint8_t usage)
{
    NSMutableDictionary *payload = [@{@"state": @(result->state)} mutableCopy];
    if (result->reason) payload[@"reason"] = @(result->reason);
    if (result->device) payload[@"deviceId"] = [NSString stringWithFormat:@"%016" PRIx64, result->device];
    if (result->firmware[0]) payload[@"firmware"] = @(result->firmware);
    if (result->cursor) payload[@"cursor"] = [NSString stringWithFormat:@"%016" PRIx64 ":%010" PRIu32,
        result->device, result->cursor];
    if (result->status_observed) payload[@"status"] = @{@"connectionFlags": @(result->connection_flags),
        @"stuckFlags": @(result->stuck_flags), @"queueDepth": @(result->queue_depth), @"lastExecutedSequence": @(result->last_executed)};
    if (result->sequence) {
        payload[@"sequence"] = @(result->sequence);
        payload[@"usage"] = @(usage);
        payload[@"txMonotonicNs"] = [NSString stringWithFormat:@"%" PRIu64, result->tx_monotonic_ns];
        payload[@"release"] = result->release_verified ? @"verified" : @"unverified";
    }
    if (result->acknowledged_sequence) payload[@"ack"] = @{@"acknowledgedSequence": @(result->acknowledged_sequence),
        @"frameHex": @(result->ack_frame_hex),
        @"commandAccepted": @YES, @"commandExecuted": @YES,
        @"hidReportSent": @YES, @"resultCode": @0};
    return payload;
}

int main(void)
{
    @autoreleasepool {
        NSFileHandle *input = NSFileHandle.fileHandleWithStandardInput;
        NSData *data = [input readDataUpToLength:65537 error:NULL];
        id wire = data.length && data.length <= 65536 ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
        NSDictionary *request = [wire isKindOfClass:NSDictionary.class] ? wire : nil;
        NSString *requestID = [request[@"id"] isKindOfClass:NSString.class] ? request[@"id"] : @"";
        NSMutableDictionary *reply = [@{@"protocol": ProtocolName, @"version": @1, @"id": requestID, @"ok": @NO} mutableCopy];
        id params = request[@"params"];
        id method = request[@"method"];
        c2_request_t config = {.ledger_path = C2_LEDGER_PATH, .ledger_dev = C2_LEDGER_DEV, .ledger_ino = C2_LEDGER_INO};
        if (!requestID.length || ![request[@"protocol"] isEqual:ProtocolName] || positive_integer(request[@"version"], 1) != 1 ||
            ![params isKindOfClass:NSDictionary.class]) {
            reply[@"error"] = @{@"code": @"invalid_request", @"message": @"Expected a Native Extension V1 request"};
        } else if (!([method isEqual:@"status"] && ![params count]) &&
            !([method isEqual:@"tap"] && valid_tap(params, &config))) {
            reply[@"error"] = @{@"code": @"invalid_params", @"message": @"Invalid ESP32 method or arguments"};
        } else {
            c2_result_t result;
            c2_run(&config, &result);
            reply[@"ok"] = @YES;
            reply[@"result"] = encode_result(&result, config.usage);
        }
        NSData *response = [NSJSONSerialization dataWithJSONObject:reply options:0 error:NULL];
        return response && fwrite(response.bytes, 1, response.length, stdout) == response.length && putchar('\n') != EOF ? 0 : 1;
    }
}
