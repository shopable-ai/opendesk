#define C2_LEGACY_DRAFT
#include "../../../extensions/esp32-usb-hid/transport.c"

/* Stable runner surface. A missing guard is valid only for the info query.
 * Each tap carries zero modifiers and must pass the guard immediately before TX.
 * Spellings are individual taps so the host can recheck focus before each key. */
int draft_vendor_run(const char *command, bool (*key_guard)(void *, size_t), void *context)
{
    static const struct {
        const char *name;
        uint8_t usages[7];
        size_t count;
    } steps[] = {
        {"nihao",   {0x11, 0x0c, 0x0b, 0x04, 0x12}, 5},
        {"space1",  {0x2c}, 1},
        {"comma",   {0x36}, 1},
        {"zuijin",  {0x1d, 0x18, 0x0c, 0x0d, 0x0c, 0x11}, 6},
        {"space2",  {0x2c}, 1},
        {"zenyang", {0x1d, 0x08, 0x11, 0x1c, 0x04, 0x11, 0x0a}, 7},
        {"space3",  {0x2c}, 1},
    };
    bool info = command && !strcmp(command, "info");
    const uint8_t *usages = NULL;
    size_t count = 0;
    if (!info) {
        if (!command || !key_guard) return USAGE;
        for (size_t i = 0; i < sizeof(steps) / sizeof(steps[0]); ++i) {
            if (strcmp(command, steps[i].name)) continue;
            usages = steps[i].usages;
            count = steps[i].count;
            break;
        }
        if (!count) return USAGE;
    }

    struct sigaction action = {0};
    action.sa_handler = signal_handler;
    sigemptyset(&action.sa_mask);
    if (sigaction(SIGINT, &action, NULL) || sigaction(SIGTERM, &action, NULL)) return SETUP;
    c2_host_t host = {.ledger = -1, .key_guard = key_guard, .guard_context = context};
    io_service_t device = IO_OBJECT_NULL;
    int result = lock_ledger(&host,
        "/Users/shopme/Documents/workspace/todo-user-vue/work/esp32s3-c2/20261016T142944Z/native-host/c2-usb-host.sequence",
        0, 0);
    if (!result) result = discover(false, &device);
    if (!result) result = open_vendor(&host, device);
    if (!result && info)
        result = exchange(&host, TODO_HID_MSG_GET_CAPABILITIES, NULL, 0, TODO_HID_MSG_CAPABILITIES, false);
    if (!result) result = safety_status(&host, info ? "info-idle" : "before-key", 0, 0, false);
    for (size_t i = 0; !result && i < count; ++i) {
        const uint8_t tap[] = {0, usages[i], 30, 0};
        host.key_index = i;
        host.key_attempted = false;
        result = exchange(&host, TODO_HID_MSG_KEY_TAP, tap, sizeof(tap), 0, false);
        if (!result) result = safety_status(&host, "after-key", 0, host.last_sequence, false);
        if (result && host.key_attempted) {
            /* A distinct safety release can run once when a key result is uncertain. */
            int released = exchange(&host, TODO_HID_MSG_RELEASE_ALL, NULL, 0, 0, true);
            if (!released) released = safety_status(&host, "after-safety-release", 0, host.last_sequence, true);
            printf("SAFETY_RELEASE exit=%d\n", released);
        }
    }
    if (host.opened) {
        IOReturn rc = (*host.usb)->USBInterfaceClose(host.usb);
        printf("CLOSE interface=2 IOReturn=0x%08x\n", (unsigned)rc);
        if (!result && rc != kIOReturnSuccess) result = SETUP;
    }
    if (host.usb) (*host.usb)->Release(host.usb);
    if (device) IOObjectRelease(device);
    if (host.ledger >= 0) close(host.ledger);
    if (!result && interrupted) result = INTERRUPTED;
    printf("RESULT command=%s exit=%d real_input_verified=0\n", command, result);
    return result;
}
