// Local adapter for the WeChat HID example. Reuse the C2 transport and ledger.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include "transport_darwin.c"

static uint64_t positive_env(const char *key, int base) {
    const char *text = getenv(key);
    if (!text || !*text || *text == '-') return 0;
    char *end = NULL;
    errno = 0;
    uint64_t value = strtoull(text, &end, base);
    return errno || *end ? 0 : value;
}

static bool coordinate(const char *key, double *value) {
    const char *text = getenv(key);
    if (!text || !*text) return false;
    char *end = NULL;
    *value = strtod(text, &end);
    return !*end && isfinite(*value);
}

static bool target_guard(void *context, size_t index) {
    (void)index;
    uint8_t command = *(uint8_t *)context;
    uint64_t pid = positive_env("HID_TEST_PID", 10);
    uint64_t window = positive_env("HID_TEST_WINDOW", 10);
    uint64_t deadline = positive_env("HID_TEST_DEADLINE_UNIX_NS", 10);
    uint64_t now = clock_gettime_nsec_np(CLOCK_REALTIME);
    const char *exe = getenv("HID_TEST_EXE");
    if (!pid || !window || !exe || deadline < now || deadline - now > 8000000000ULL) return false;
    NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
    if ((uint64_t)front.processIdentifier != pid || ![front.bundleIdentifier isEqual:@"com.tencent.xinWeChat"] ||
        ![front.executableURL.path isEqual:@(exe)] || !AXIsProcessTrusted()) return false;

    double x, y, width, height, expectedX, expectedY;
    if (!coordinate("HID_TEST_WINDOW_X", &x) || !coordinate("HID_TEST_WINDOW_Y", &y) ||
        !coordinate("HID_TEST_WINDOW_W", &width) || !coordinate("HID_TEST_WINDOW_H", &height) ||
        !coordinate("HID_TEST_X", &expectedX) || !coordinate("HID_TEST_Y", &expectedY)) return false;
    CGEventRef event = CGEventCreate(NULL);
    if (!event) return false;
    CGPoint mouse = CGEventGetLocation(event);
    CFRelease(event);
    if (!isfinite(mouse.x) || !isfinite(mouse.y) || fabs(mouse.x - expectedX) > 1 || fabs(mouse.y - expectedY) > 1) return false;

    NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
    uint64_t frontForApp = 0;
    uint64_t underPointer = 0;
    for (NSDictionary *candidate in windows) {
        if (![candidate[(__bridge NSString *)kCGWindowLayer] isEqual:@0]) continue;
        CGRect bounds;
        if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)candidate[(__bridge NSString *)kCGWindowBounds], &bounds)) continue;
        uint64_t idNumber = [candidate[(__bridge NSString *)kCGWindowNumber] unsignedLongLongValue];
        if (!underPointer && CGRectContainsPoint(bounds, mouse)) underPointer = idNumber;
        if (!frontForApp && [candidate[(__bridge NSString *)kCGWindowOwnerPID] unsignedLongLongValue] == pid) {
            frontForApp = idNumber;
            if (!CGRectEqualToRect(bounds, CGRectMake(x, y, width, height))) return false;
        }
    }
    if (frontForApp != window) return false;
    if (command != TODO_HID_MSG_POINTER_MOVE_RELATIVE) {
        double left, top, right, bottom;
        if (underPointer != window || !coordinate("HID_TEST_COMPOSER_LEFT", &left) ||
            !coordinate("HID_TEST_COMPOSER_TOP", &top) || !coordinate("HID_TEST_COMPOSER_RIGHT", &right) ||
            !coordinate("HID_TEST_COMPOSER_BOTTOM", &bottom) || mouse.x <= left || mouse.x >= right ||
            mouse.y <= top || mouse.y >= bottom) return false;
    }
    CGEventFlags modifiers = kCGEventFlagMaskShift | kCGEventFlagMaskControl | kCGEventFlagMaskAlternate |
        kCGEventFlagMaskCommand | kCGEventFlagMaskAlphaShift | kCGEventFlagMaskSecondaryFn;
    if ((CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) |
         CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState)) & modifiers) return false;
    if (command == TODO_HID_MSG_KEY_TAP && IsSecureEventInputEnabled()) return false;
    return NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == (pid_t)pid;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        setvbuf(stdout, NULL, _IOLBF, 0);
        const uint8_t click[] = {1, 30, 0};
        const uint8_t paste[] = {8, 0x19, 30, 0}; // Left GUI + V
        uint8_t move[4] = {0};
        const uint8_t *payload = NULL;
        uint16_t size = 0;
        uint8_t command = 0;
        if (argc == 2 && !strcmp(argv[1], "focus-composer")) {
            command = TODO_HID_MSG_POINTER_CLICK; payload = click; size = sizeof(click);
        } else if (argc == 2 && !strcmp(argv[1], "paste")) {
            command = TODO_HID_MSG_KEY_TAP; payload = paste; size = sizeof(paste);
        } else if (argc == 4 && (!strcmp(argv[1], "move") || !strcmp(argv[1], "scroll"))) {
            for (int i = 0; i < 2; i++) {
                char *end = NULL;
                long n = strtol(argv[i + 2], &end, 10);
                if (!*argv[i + 2] || *end || n < -127 || n > 127) return USAGE;
                move[i * 2] = (uint8_t)n;
                move[i * 2 + 1] = n < 0 ? 0xff : 0;
            }
            command = !strcmp(argv[1], "scroll") ? TODO_HID_MSG_SCROLL : TODO_HID_MSG_POINTER_MOVE_RELATIVE;
            payload = move; size = sizeof(move);
        } else return USAGE;
        if (!target_guard(&command, 0)) { puts("TARGET_DENIED before USB open"); return GUARD_DENIED; }
        uint64_t ledgerDev = positive_env("OPENDESK_ESP32_HID_LEDGER_DEVICE", 10);
        uint64_t ledgerIno = positive_env("OPENDESK_ESP32_HID_LEDGER_INODE", 10);
        const char *ledgerPath = getenv("OPENDESK_ESP32_HID_LEDGER");
        uint64_t expected = positive_env("OPENDESK_WECHAT_HID_DEVICE", 16);
        uint64_t cursor = positive_env("HID_TEST_C2_CURSOR", 10);
        if (!ledgerDev || !ledgerIno || !ledgerPath || !expected || !cursor) return USAGE;
        struct sigaction action = {.sa_handler = signal_handler};
        sigemptyset(&action.sa_mask);
        if (sigaction(SIGINT, &action, NULL) || sigaction(SIGTERM, &action, NULL)) return SETUP;
        c2_result_t observed = {0};
        c2_host_t host = {.ledger = -1, .result = &observed, .key_guard = target_guard, .guard_context = &command};
        io_service_t device = IO_OBJECT_NULL;
        uint64_t identity = 0;
        int rc = lock_ledger(&host, ledgerPath, (dev_t)ledgerDev, (ino_t)ledgerIno);
        if (!rc && cursor != host.last_sequence) rc = STALE;
        if (!rc) rc = discover(false, &device);
        if (!rc && (IORegistryEntryGetRegistryEntryID(device, &identity) != kIOReturnSuccess || identity != expected)) rc = IDENTITY;
        if (!rc) rc = open_vendor(&host, device);
        if (!rc) rc = read_status(&host);
        if (!rc && !is_idle(&observed)) rc = NOT_READY;
        if (!rc) rc = exchange(&host, TODO_HID_MSG_GET_CAPABILITIES, NULL, 0, TODO_HID_MSG_CAPABILITIES, false);
        if (!rc) rc = exchange(&host, command, payload, size, 0, false);
        uint32_t sequence = host.last_sequence;
        if (!rc) rc = read_status(&host);
        if (!rc && (!is_idle(&observed) || observed.last_executed != sequence)) rc = NOT_READY;
        if (host.opened && (*host.usb)->USBInterfaceClose(host.usb) != kIOReturnSuccess && !rc) rc = SETUP;
        if (host.usb) (*host.usb)->Release(host.usb);
        if (device) IOObjectRelease(device);
        if (host.ledger >= 0) close(host.ledger);
        printf("OUTCOME sequence=%u attempted=%d status=%s rc=%d\n", sequence, host.key_attempted,
               !rc ? "acknowledged_idle" : host.key_attempted ? "unknown_stop" : "refused", rc);
        return rc;
    }
}
