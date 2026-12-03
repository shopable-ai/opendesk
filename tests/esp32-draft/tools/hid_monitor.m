#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/hid/IOHIDLib.h>
#include <IOKit/hidsystem/IOHIDLib.h>

#include <inttypes.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

#define ESP32_SERIAL "dev-only-single-unit"

static volatile sig_atomic_t stopping;

struct monitor {
    uint64_t registry_id;
    CFIndex report_capacity;
    uint8_t *report_buffer;
    const char *error;
    IOReturn io_result;
};

static void stop_on_signal(int signal_number)
{
    (void)signal_number;
    stopping = 1;
}

static int fail(const char *reason)
{
    printf("{\"type\":\"error\",\"reason\":\"%s\"}\n", reason);
    return EXIT_FAILURE;
}

static int io_failure(const char *reason, IOReturn result)
{
    printf("{\"type\":\"error\",\"reason\":\"%s\",\"io_return\":\"0x%08" PRIx32 "\"}\n",
           reason, (uint32_t)result);
    return EXIT_FAILURE;
}

static int64_t number_property(IOHIDDeviceRef device, CFStringRef key)
{
    CFTypeRef value = IOHIDDeviceGetProperty(device, key);
    int64_t number;
    if (value && CFGetTypeID(value) == CFNumberGetTypeID() &&
        CFNumberGetValue(value, kCFNumberSInt64Type, &number)) {
        return number;
    }
    return -1;
}

static Boolean string_property_equals(IOHIDDeviceRef device, CFStringRef key,
                                      CFStringRef expected)
{
    CFTypeRef value = IOHIDDeviceGetProperty(device, key);
    return value && CFEqual(value, expected);
}

static Boolean is_esp32_keyboard(IOHIDDeviceRef device)
{
    return number_property(device, CFSTR(kIOHIDVendorIDKey)) == 0xcafe &&
           number_property(device, CFSTR(kIOHIDProductIDKey)) == 0x4020 &&
           number_property(device, CFSTR(kIOHIDPrimaryUsagePageKey)) == 1 &&
           number_property(device, CFSTR(kIOHIDPrimaryUsageKey)) == 6 &&
           string_property_equals(device, CFSTR(kIOHIDSerialNumberKey), CFSTR(ESP32_SERIAL)) &&
           string_property_equals(device, CFSTR(kIOHIDTransportKey), CFSTR(kIOHIDTransportUSBValue));
}

static void receive_report(void *context, IOReturn result, void *sender,
                           IOHIDReportType type, uint32_t report_id,
                           uint8_t *report, CFIndex length, uint64_t kernel_timestamp)
{
    (void)sender;
    struct monitor *monitor = context;
    if (stopping || monitor->error) {
        return;
    }
    if (result != kIOReturnSuccess) {
        monitor->error = "input_report_failed";
        monitor->io_result = result;
        return;
    }
    if (type != kIOHIDReportTypeInput || !report || length <= 0 ||
        length > monitor->report_capacity) {
        monitor->error = "invalid_input_report";
        return;
    }

    uint64_t timestamp = clock_gettime_nsec_np(CLOCK_MONOTONIC);
    printf("{\"type\":\"report\",\"registry_id\":\"0x%" PRIx64 "\",\"monotonic_ns\":%" PRIu64
           ",\"mach_absolute_ticks\":%" PRIu64 ",\"report_id\":%" PRIu32 ",\"bytes_hex\":\"",
           monitor->registry_id, timestamp, kernel_timestamp, report_id);
    for (CFIndex i = 0; i < length; i++) {
        printf("%02x", (unsigned int)report[i]);
    }
    puts("\"}");
}

static void device_removed(void *context, IOReturn result, void *sender)
{
    (void)sender;
    struct monitor *monitor = context;
    monitor->error = "device_removed";
    monitor->io_result = result;
}

static uint64_t usb_device_registry_id(io_service_t service)
{
    io_registry_entry_t entry = service;
    IOObjectRetain(entry);
    while (entry) {
        if (IOObjectConformsTo(entry, "IOUSBHostDevice") || IOObjectConformsTo(entry, "IOUSBDevice")) {
            uint64_t id = 0;
            IOReturn status = IORegistryEntryGetRegistryEntryID(entry, &id);
            IOObjectRelease(entry);
            return status == kIOReturnSuccess ? id : 0;
        }
        io_registry_entry_t parent = IO_OBJECT_NULL;
        IOReturn status = IORegistryEntryGetParentEntry(entry, kIOServicePlane, &parent);
        IOObjectRelease(entry);
        if (status != kIOReturnSuccess) break;
        entry = parent;
    }
    return 0;
}

static int monitor_device(IOHIDDeviceRef device)
{
    struct monitor monitor = {0};
    io_service_t service = IOHIDDeviceGetService(device);
    int64_t location = number_property(device, CFSTR(kIOHIDLocationIDKey));
    int64_t report_capacity = number_property(device, CFSTR(kIOHIDMaxInputReportSizeKey));
    if (!service || IORegistryEntryGetRegistryEntryID(service, &monitor.registry_id) != kIOReturnSuccess ||
        !monitor.registry_id || location <= 0 || location > UINT32_MAX ||
        report_capacity <= 0 || report_capacity > UINT16_MAX) {
        return fail("invalid_device_properties");
    }
    uint64_t usb_registry_id = usb_device_registry_id(service);
    if (!usb_registry_id) return fail("usb_device_ancestor_unavailable");
    monitor.report_capacity = (CFIndex)report_capacity;
    monitor.report_buffer = malloc((size_t)report_capacity);
    if (!monitor.report_buffer) {
        return fail("report_buffer_allocation_failed");
    }

    // Check only. IOHIDRequestAccess can display a privacy prompt.
    IOHIDAccessType access = IOHIDCheckAccess(kIOHIDRequestTypeListenEvent);
    if (access != kIOHIDAccessTypeGranted) {
        free(monitor.report_buffer);
        return fail(access == kIOHIDAccessTypeDenied ? "input_monitoring_denied" : "input_monitoring_undetermined");
    }

    IOReturn result = IOHIDDeviceOpen(device, kIOHIDOptionsTypeNone);
    if (result != kIOReturnSuccess) {
        free(monitor.report_buffer);
        return io_failure("device_open_failed", result);
    }

    CFRunLoopRef run_loop = CFRunLoopGetCurrent();
    IOHIDDeviceRegisterInputReportWithTimeStampCallback(device, monitor.report_buffer,
                                                        monitor.report_capacity, receive_report, &monitor);
    IOHIDDeviceRegisterRemovalCallback(device, device_removed, &monitor);
    IOHIDDeviceScheduleWithRunLoop(device, run_loop, kCFRunLoopDefaultMode);
    printf("{\"type\":\"ready\",\"registry_id\":\"0x%" PRIx64 "\",\"location_id\":\"0x%08" PRIx32
           "\",\"usb_device_id\":\"%016" PRIx64 "\",\"vid\":\"0xcafe\",\"pid\":\"0x4020\",\"serial\":\"" ESP32_SERIAL
           "\",\"transport\":\"USB\",\"usage_page\":1,\"usage\":6,\"max_report_bytes\":%" PRId64 "}\n",
           monitor.registry_id, (uint32_t)location, usb_registry_id, report_capacity);

    while (!stopping && !monitor.error) {
        if (CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.1, true) == kCFRunLoopRunFinished) {
            monitor.error = "device_run_loop_finished";
        }
    }

    IOHIDDeviceUnscheduleFromRunLoop(device, run_loop, kCFRunLoopDefaultMode);
    IOHIDDeviceRegisterRemovalCallback(device, NULL, NULL);
    IOHIDDeviceRegisterInputReportWithTimeStampCallback(device, monitor.report_buffer,
                                                        monitor.report_capacity, NULL, NULL);
    IOHIDDeviceClose(device, kIOHIDOptionsTypeNone);
    free(monitor.report_buffer);
    return monitor.error ? io_failure(monitor.error, monitor.io_result) : EXIT_SUCCESS;
}

int main(void)
{
    setvbuf(stdout, NULL, _IOLBF, 0);
    struct sigaction action = {0};
    action.sa_handler = stop_on_signal;
    sigemptyset(&action.sa_mask);
    if (sigaction(SIGTERM, &action, NULL) || sigaction(SIGINT, &action, NULL)) {
        return fail("signal_setup_failed");
    }

    IOHIDManagerRef manager = IOHIDManagerCreate(kCFAllocatorDefault, kIOHIDOptionsTypeNone);
    if (!manager) {
        return fail("manager_creation_failed");
    }
    const void *keys[] = {CFSTR(kIOHIDSerialNumberKey), CFSTR(kIOHIDTransportKey)};
    const void *values[] = {CFSTR(ESP32_SERIAL), CFSTR(kIOHIDTransportUSBValue)};
    CFDictionaryRef matching = CFDictionaryCreate(kCFAllocatorDefault, keys, values, 2,
                                                   &kCFTypeDictionaryKeyCallBacks,
                                                   &kCFTypeDictionaryValueCallBacks);
    if (!matching) {
        CFRelease(manager);
        return fail("matching_dictionary_creation_failed");
    }
    // The manager is only used for enumeration. Open and subscribe to one device.
    IOHIDManagerSetDeviceMatching(manager, matching);
    CFRelease(matching);
    CFSetRef devices = IOHIDManagerCopyDevices(manager);
    CFIndex count = devices ? CFSetGetCount(devices) : 0;
    const void **candidates = count ? calloc((size_t)count, sizeof(*candidates)) : NULL;
    IOHIDDeviceRef device = NULL;
    size_t matches = 0;
    if (candidates) {
        CFSetGetValues(devices, candidates);
        for (CFIndex i = 0; i < count; i++) {
            IOHIDDeviceRef candidate = (IOHIDDeviceRef)candidates[i];
            if (is_esp32_keyboard(candidate)) {
                device = candidate;
                matches++;
            }
        }
    }

    int status;
    if (count && !candidates) {
        status = fail("device_enumeration_allocation_failed");
    } else if (matches != 1) {
        printf("{\"type\":\"error\",\"reason\":\"expected_one_esp32_keyboard\",\"matches\":%zu}\n", matches);
        status = EXIT_FAILURE;
    } else {
        status = monitor_device(device);
    }
    free(candidates);
    if (devices) {
        CFRelease(devices);
    }
    CFRelease(manager);
    return status;
}
