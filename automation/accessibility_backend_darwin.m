#include "accessibility_backend_darwin.h"

#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#import <AppKit/NSAccessibilityConstants.h>
#import <AppKit/NSRunningApplication.h>
#import <Carbon/Carbon.h>
#import <dispatch/dispatch.h>

#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <math.h>
#include <libproc.h>

// AX geometry is encoded as AXValue, not a CFData byte buffer or an
// Objective-C NSValue whose objCType can be assumed to match CGPoint/CGSize.
// Missing attributes are handled by the caller; supplied malformed geometry
// must not masquerade as a provider that exposes no geometry.
static int32_t opendesk_ax_decode_bounds(CFTypeRef position_value, CFTypeRef size_value, CGRect *bounds) {
    if (position_value == NULL || size_value == NULL || bounds == NULL ||
        CFGetTypeID(position_value) != AXValueGetTypeID() ||
        CFGetTypeID(size_value) != AXValueGetTypeID() ||
        AXValueGetType((AXValueRef)position_value) != kAXValueCGPointType ||
        AXValueGetType((AXValueRef)size_value) != kAXValueCGSizeType) return OPENDESK_AX_STATUS_TYPE_MISMATCH;
    CGPoint position = CGPointZero;
    CGSize size = CGSizeZero;
    if (!AXValueGetValue((AXValueRef)position_value, kAXValueCGPointType, &position) ||
        !AXValueGetValue((AXValueRef)size_value, kAXValueCGSizeType, &size) ||
        !isfinite(position.x) || !isfinite(position.y) ||
        !isfinite(size.width) || !isfinite(size.height) ||
        size.width < 0 || size.height < 0) return OPENDESK_AX_STATUS_TYPE_MISMATCH;
    *bounds = CGRectMake(position.x, position.y, size.width, size.height);
    return kAXErrorSuccess;
}

static AXUIElementRef opendesk_ax_element(uintptr_t token) {
    return (AXUIElementRef)(void *)token;
}

// Each public bridge call installs one absolute monotonic deadline. Helpers
// refresh the element's messaging timeout before every provider message, so a
// compound inspection/mutation cannot receive a fresh full timeout for each
// attribute it reads.
static _Thread_local double opendesk_ax_deadline_seconds = 0.0;

static double opendesk_ax_monotonic_seconds(void) {
    struct timespec value = {0, 0};
    if (clock_gettime(CLOCK_MONOTONIC, &value) != 0) return 0.0;
    return (double)value.tv_sec + ((double)value.tv_nsec / 1000000000.0);
}

static int32_t opendesk_ax_refresh_timeout(AXUIElementRef element) {
    if (element == NULL || opendesk_ax_deadline_seconds <= 0.0) return kAXErrorIllegalArgument;
    double remaining = opendesk_ax_deadline_seconds - opendesk_ax_monotonic_seconds();
    if (remaining <= 0.0) return kAXErrorCannotComplete;
    return (int32_t)AXUIElementSetMessagingTimeout(element, (float)remaining);
}

static int32_t opendesk_ax_set_timeout(AXUIElementRef element, double timeout_seconds) {
    if (element == NULL || timeout_seconds <= 0.0) return kAXErrorIllegalArgument;
    double now = opendesk_ax_monotonic_seconds();
    if (now <= 0.0) return kAXErrorFailure;
    opendesk_ax_deadline_seconds = now + timeout_seconds;
    return opendesk_ax_refresh_timeout(element);
}

static CFStringRef opendesk_ax_element_attribute(int32_t attribute) {
    switch (attribute) {
        case OPENDESK_AX_ELEMENT_ATTRIBUTE_MENU_BAR: return kAXMenuBarAttribute;
        case OPENDESK_AX_ELEMENT_ATTRIBUTE_CHILDREN: return kAXChildrenAttribute;
        case OPENDESK_AX_ELEMENT_ATTRIBUTE_WINDOWS: return kAXWindowsAttribute;
        case OPENDESK_AX_ELEMENT_ATTRIBUTE_PARENT: return kAXParentAttribute;
        case OPENDESK_AX_ELEMENT_ATTRIBUTE_FOCUSED_UI_ELEMENT: return kAXFocusedUIElementAttribute;
        case OPENDESK_AX_ELEMENT_ATTRIBUTE_FOCUSED_WINDOW: return kAXFocusedWindowAttribute;
        case OPENDESK_AX_ELEMENT_ATTRIBUTE_WINDOW: return kAXWindowAttribute;
        default: return NULL;
    }
}

static CFStringRef opendesk_ax_bool_attribute(int32_t attribute) {
    switch (attribute) {
        case OPENDESK_AX_BOOL_ATTRIBUTE_EXPANDED: return kAXExpandedAttribute;
        case OPENDESK_AX_BOOL_ATTRIBUTE_SELECTED: return kAXSelectedAttribute;
        default: return NULL;
    }
}

static CFStringRef opendesk_ax_action(int32_t action) {
    switch (action) {
        case OPENDESK_AX_ACTION_PRESS: return kAXPressAction;
        case OPENDESK_AX_ACTION_SHOW_MENU: return kAXShowMenuAction;
        default: return NULL;
    }
}

// Optional attributes use NULL for the ordinary "not exposed by this element"
// cases. Provider, permission, stale-element, and timeout failures remain errors.
static int32_t opendesk_ax_copy_optional(
    AXUIElementRef element,
    CFStringRef attribute,
    CFTypeRef *value,
    int32_t *present) {
    *value = NULL;
    *present = 0;
    int32_t deadline_status = opendesk_ax_refresh_timeout(element);
    if (deadline_status != kAXErrorSuccess) return deadline_status;
    AXError status = AXUIElementCopyAttributeValue(element, attribute, value);
    if (status == kAXErrorSuccess) {
        if (*value != NULL) *present = 1;
        return kAXErrorSuccess;
    }
    if (*value != NULL) {
        CFRelease(*value);
        *value = NULL;
    }
    if (status == kAXErrorNoValue || status == kAXErrorAttributeUnsupported) {
        return kAXErrorSuccess;
    }
    return (int32_t)status;
}

static int32_t opendesk_ax_copy_optional_string(
    AXUIElementRef element,
    CFStringRef attribute,
    CFStringRef *value,
    int32_t *present) {
    CFTypeRef raw = NULL;
    int32_t status = opendesk_ax_copy_optional(element, attribute, &raw, present);
    if (status != kAXErrorSuccess || !*present) {
        *value = NULL;
        return status;
    }
    if (CFGetTypeID(raw) != CFStringGetTypeID()) {
        CFRelease(raw);
        *value = NULL;
        *present = 0;
        return OPENDESK_AX_STATUS_TYPE_MISMATCH;
    }
    *value = (CFStringRef)raw;
    return kAXErrorSuccess;
}

static int32_t opendesk_ax_copy_optional_bool(
    AXUIElementRef element,
    CFStringRef attribute,
    int32_t *value,
    int32_t *present) {
    CFTypeRef raw = NULL;
    int32_t status = opendesk_ax_copy_optional(element, attribute, &raw, present);
    if (status != kAXErrorSuccess || !*present) return status;
    if (CFGetTypeID(raw) == CFBooleanGetTypeID()) {
        *value = CFBooleanGetValue((CFBooleanRef)raw) ? 1 : 0;
        CFRelease(raw);
        return kAXErrorSuccess;
    }
    if (CFGetTypeID(raw) == CFNumberGetTypeID()) {
        int32_t number = 0;
        Boolean converted = CFNumberGetValue((CFNumberRef)raw, kCFNumberSInt32Type, &number);
        CFRelease(raw);
        if (!converted) {
            *present = 0;
            return OPENDESK_AX_STATUS_TYPE_MISMATCH;
        }
        *value = number != 0 ? 1 : 0;
        return kAXErrorSuccess;
    }
    CFRelease(raw);
    *present = 0;
    return OPENDESK_AX_STATUS_TYPE_MISMATCH;
}

static int32_t opendesk_ax_is_settable(
    AXUIElementRef element,
    CFStringRef attribute,
    int32_t *settable) {
    Boolean native_settable = false;
    int32_t deadline_status = opendesk_ax_refresh_timeout(element);
    if (deadline_status != kAXErrorSuccess) return deadline_status;
    AXError status = AXUIElementIsAttributeSettable(element, attribute, &native_settable);
    if (status == kAXErrorSuccess) {
        *settable = native_settable ? 1 : 0;
        return kAXErrorSuccess;
    }
    if (status == kAXErrorNoValue || status == kAXErrorAttributeUnsupported) {
        *settable = 0;
        return kAXErrorSuccess;
    }
    return (int32_t)status;
}

static int32_t opendesk_ax_copy_actions(
    AXUIElementRef element,
    CFArrayRef *actions) {
    *actions = NULL;
    int32_t deadline_status = opendesk_ax_refresh_timeout(element);
    if (deadline_status != kAXErrorSuccess) return deadline_status;
    AXError status = AXUIElementCopyActionNames(element, actions);
    if (status == kAXErrorSuccess) return kAXErrorSuccess;
    if (*actions != NULL) {
        CFRelease(*actions);
        *actions = NULL;
    }
    if (status == kAXErrorNoValue || status == kAXErrorActionUnsupported ||
        status == kAXErrorAttributeUnsupported) {
        return kAXErrorSuccess;
    }
    return (int32_t)status;
}

static int32_t opendesk_ax_check_enabled(AXUIElementRef element) {
    int32_t enabled = 0;
    int32_t present = 0;
    int32_t status = opendesk_ax_copy_optional_bool(element, kAXEnabledAttribute, &enabled, &present);
    if (status != kAXErrorSuccess) return status;
    if (!present) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    return enabled ? kAXErrorSuccess : OPENDESK_AX_STATUS_ELEMENT_DISABLED;
}

/* Some standard writable AppKit text views omit AXEnabled altogether. For a
 * string mutation, AXValue settable + non-secure is the native capability
 * proof; an explicitly false AXEnabled must still reject the action. */
static int32_t opendesk_ax_check_not_disabled(AXUIElementRef element) {
    int32_t enabled = 0;
    int32_t present = 0;
    int32_t status = opendesk_ax_copy_optional_bool(element, kAXEnabledAttribute, &enabled, &present);
    if (status != kAXErrorSuccess) return status;
    if (present && !enabled) return OPENDESK_AX_STATUS_ELEMENT_DISABLED;
    return kAXErrorSuccess;
}

static int32_t opendesk_ax_is_secure(AXUIElementRef element, int32_t *secure) {
    CFStringRef subrole = NULL;
    int32_t present = 0;
    int32_t status = opendesk_ax_copy_optional_string(element, kAXSubroleAttribute, &subrole, &present);
    if (status != kAXErrorSuccess) return status;
    *secure = present && CFEqual(subrole, kAXSecureTextFieldSubrole) ? 1 : 0;
    if (subrole != NULL) CFRelease(subrole);
    return kAXErrorSuccess;
}

static int32_t opendesk_ax_focus_is_protected(AXUIElementRef editor) {
    int32_t secure = 0, present = 0;
    if (IsSecureEventInputEnabled()) return OPENDESK_AX_STATUS_PROTECTED_VALUE;
    int32_t status = opendesk_ax_is_secure(editor, &secure);
    if (status != kAXErrorSuccess || secure) return secure ? OPENDESK_AX_STATUS_PROTECTED_VALUE : status;
    status = opendesk_ax_copy_optional_bool(editor, CFSTR("AXContainsProtectedContent"), &secure, &present);
    if (status == kAXErrorSuccess && present && secure) return OPENDESK_AX_STATUS_PROTECTED_VALUE;
    return status;
}

static id opendesk_ax_json_scalar(CFTypeRef value) {
    if (value == NULL) return [NSNull null];
    CFTypeID type = CFGetTypeID(value);
    if (type == CFStringGetTypeID() || type == CFBooleanGetTypeID() || type == CFNumberGetTypeID()) {
        return (__bridge id)value;
    }
    return nil;
}

static int32_t opendesk_ax_add_optional_string(
    NSMutableDictionary *result,
    NSString *key,
    AXUIElementRef element,
    CFStringRef attribute,
    CFStringRef *copied_value) {
    CFStringRef value = NULL;
    int32_t present = 0;
    int32_t status = opendesk_ax_copy_optional_string(element, attribute, &value, &present);
    if (status != kAXErrorSuccess) return status;
    result[key] = present ? (__bridge id)value : [NSNull null];
    if (copied_value != NULL && value != NULL) {
        *copied_value = (CFStringRef)CFRetain(value);
    }
    if (value != NULL) CFRelease(value);
    return kAXErrorSuccess;
}

static int32_t opendesk_ax_add_optional_bool(
    NSMutableDictionary *result,
    NSString *key,
    AXUIElementRef element,
    CFStringRef attribute) {
    int32_t value = 0;
    int32_t present = 0;
    int32_t status = opendesk_ax_copy_optional_bool(element, attribute, &value, &present);
    if (status != kAXErrorSuccess) return status;
    result[key] = present ? [NSNumber numberWithBool:(value != 0)] : [NSNull null];
    return kAXErrorSuccess;
}

int32_t opendesk_ax_is_process_trusted(void) {
    return AXIsProcessTrusted() ? 1 : 0;
}

uintptr_t opendesk_ax_create_application(int32_t pid) {
    if (pid <= 0) return (uintptr_t)0;
    AXUIElementRef element = AXUIElementCreateApplication((pid_t)pid);
    return (uintptr_t)(void *)element;
}

int32_t opendesk_ax_enable_renderer_accessibility(uintptr_t token, double timeout_seconds) {
    AXUIElementRef application = opendesk_ax_element(token);
    int32_t status = opendesk_ax_set_timeout(application, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    pid_t pid = 0;
    status = (int32_t)AXUIElementGetPid(application, &pid);
    if (status != kAXErrorSuccess) return status;
    NSRunningApplication *process = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    BOOL isCodex = [process.bundleIdentifier isEqualToString:@"com.openai.codex"];
    CFStringRef attribute = isCodex ? CFSTR("AXEnhancedUserInterface") : CFSTR("AXManualAccessibility");
    Boolean settable = false;
    status = (int32_t)AXUIElementIsAttributeSettable(application, attribute, &settable);
    if (status != kAXErrorSuccess) return status;
    if (!settable) return kAXErrorAttributeUnsupported;
    status = opendesk_ax_refresh_timeout(application);
    if (status != kAXErrorSuccess) return status;
    status = (int32_t)AXUIElementSetAttributeValue(application, attribute, kCFBooleanTrue);
    if (!isCodex || status != kAXErrorNotImplemented) return status;

    // Codex's AppKit application can accept this setting while the AX bridge
    // returns NotImplemented. Require an affirmative readback before retrying
    // editor discovery. Electron keeps its own opt-in and status handling.
    status = opendesk_ax_refresh_timeout(application);
    if (status != kAXErrorSuccess) return status;
    CFTypeRef enabled = NULL;
    status = (int32_t)AXUIElementCopyAttributeValue(application, attribute, &enabled);
    BOOL confirmed = status == kAXErrorSuccess && enabled != NULL && CFEqual(enabled, kCFBooleanTrue);
    if (enabled != NULL) CFRelease(enabled);
    return confirmed ? kAXErrorSuccess : kAXErrorNotImplemented;
}

uintptr_t opendesk_ax_retain_element(uintptr_t token) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL) return (uintptr_t)0;
    return (uintptr_t)(void *)CFRetain(element);
}

void opendesk_ax_release_element(uintptr_t token) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element != NULL) CFRelease(element);
}

int32_t opendesk_ax_copy_element_at_position(
    double x,
    double y,
    double timeout_seconds,
    uintptr_t *result) {
    if (result == NULL) return kAXErrorIllegalArgument;
    *result = (uintptr_t)0;
    AXUIElementRef system = AXUIElementCreateSystemWide();
    if (system == NULL) return kAXErrorFailure;
    int32_t status = opendesk_ax_set_timeout(system, timeout_seconds);
    AXUIElementRef element = NULL;
    if (status == kAXErrorSuccess) {
        status = (int32_t)AXUIElementCopyElementAtPosition(system, (float)x, (float)y, &element);
    }
    CFRelease(system);
    if (status != kAXErrorSuccess) {
        if (element != NULL) CFRelease(element);
        return status;
    }
    if (element == NULL) return OPENDESK_AX_STATUS_TARGET_NOT_FOUND;
    *result = (uintptr_t)(void *)element;
    return kAXErrorSuccess;
}

int32_t opendesk_ax_element_pid(
    uintptr_t token,
    double timeout_seconds,
    int32_t *pid) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || pid == NULL) return kAXErrorIllegalArgument;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    pid_t native_pid = 0;
    status = (int32_t)AXUIElementGetPid(element, &native_pid);
    if (status == kAXErrorSuccess) *pid = (int32_t)native_pid;
    return status;
}

int32_t opendesk_ax_copy_element_attribute(
    uintptr_t token,
    int32_t attribute,
    double timeout_seconds,
    uintptr_t *result) {
    AXUIElementRef element = opendesk_ax_element(token);
    CFStringRef native_attribute = opendesk_ax_element_attribute(attribute);
    if (element == NULL || native_attribute == NULL || result == NULL) return kAXErrorIllegalArgument;
    *result = (uintptr_t)0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    CFTypeRef value = NULL;
    AXError copy_status = AXUIElementCopyAttributeValue(element, native_attribute, &value);
    if (copy_status == kAXErrorNoValue || copy_status == kAXErrorAttributeUnsupported) {
        if (value != NULL) CFRelease(value);
        return OPENDESK_AX_STATUS_TARGET_NOT_FOUND;
    }
    if (copy_status != kAXErrorSuccess) {
        if (value != NULL) CFRelease(value);
        return (int32_t)copy_status;
    }
    if (value == NULL || CFGetTypeID(value) != AXUIElementGetTypeID()) {
        if (value != NULL) CFRelease(value);
        return OPENDESK_AX_STATUS_TYPE_MISMATCH;
    }
    *result = (uintptr_t)(void *)value;
    return kAXErrorSuccess;
}

int32_t opendesk_ax_copy_element_array_attribute(
    uintptr_t token,
    int32_t attribute,
    double timeout_seconds,
    uintptr_t **results,
    int64_t *count,
    int32_t *materialized) {
    AXUIElementRef element = opendesk_ax_element(token);
    CFStringRef native_attribute = opendesk_ax_element_attribute(attribute);
    if (element == NULL || native_attribute == NULL || results == NULL || count == NULL || materialized == NULL) {
        return kAXErrorIllegalArgument;
    }
    *results = NULL;
    *count = 0;
    *materialized = 0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    CFTypeRef value = NULL;
    AXError copy_status = AXUIElementCopyAttributeValue(element, native_attribute, &value);
    if (copy_status == kAXErrorNoValue || copy_status == kAXErrorAttributeUnsupported) {
        if (value != NULL) CFRelease(value);
        return kAXErrorSuccess;
    }
    if (copy_status != kAXErrorSuccess) {
        if (value != NULL) CFRelease(value);
        return (int32_t)copy_status;
    }
    if (value == NULL || CFGetTypeID(value) != CFArrayGetTypeID()) {
        if (value != NULL) CFRelease(value);
        return OPENDESK_AX_STATUS_TYPE_MISMATCH;
    }
    CFArrayRef array = (CFArrayRef)value;
    CFIndex native_count = CFArrayGetCount(array);
    uintptr_t *native_results = NULL;
    if (native_count > 0) {
        native_results = calloc((size_t)native_count, sizeof(uintptr_t));
        if (native_results == NULL) {
            CFRelease(array);
            return kAXErrorFailure;
        }
        for (CFIndex index = 0; index < native_count; index++) {
            CFTypeRef item = CFArrayGetValueAtIndex(array, index);
            if (item == NULL || CFGetTypeID(item) != AXUIElementGetTypeID()) {
                for (CFIndex retained = 0; retained < index; retained++) {
                    CFRelease(opendesk_ax_element(native_results[retained]));
                }
                free(native_results);
                CFRelease(array);
                return OPENDESK_AX_STATUS_TYPE_MISMATCH;
            }
            native_results[index] = (uintptr_t)(void *)CFRetain(item);
        }
    }
    *results = native_results;
    *count = (int64_t)native_count;
    *materialized = 1;
    CFRelease(array);
    return kAXErrorSuccess;
}

void opendesk_ax_free_element_array(uintptr_t *elements) {
    if (elements != NULL) free(elements);
}

static int32_t opendesk_ax_inspect_json_fields(
    uintptr_t token,
    double timeout_seconds,
    int32_t include_value,
    uint32_t properties,
    char **json_result) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || json_result == NULL) return kAXErrorIllegalArgument;
    *json_result = NULL;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;

    @autoreleasepool {
        // Declare every retainable object before the first failure jump. cgo's
        // package-wide Objective-C flags enable ARC, which forbids jumping over
        // initialization of strong locals.
        NSMutableDictionary *result = [NSMutableDictionary dictionary];
        NSMutableArray *actions = [NSMutableArray array];
        id checked = [NSNull null];
        id scalar = nil;
        NSError *serialization_error = nil;
        NSData *json = nil;
        CFStringRef native_role = NULL;
        CFStringRef subrole = NULL;
        CFStringRef title = NULL;
        CFStringRef description = NULL;
        CFStringRef mark = NULL;
        CFArrayRef native_actions = NULL;
        CFTypeRef raw_checked = NULL;
        CFTypeRef position_value = NULL;
        CFTypeRef size_value = NULL;
        CFTypeRef raw_value = NULL;
        char *output = NULL;
        int32_t present = 0;
        int32_t checked_present = 0;
        int32_t mark_present = 0;
        int32_t value_settable = 0;
        int32_t expanded_settable = 0;
        int32_t selected_settable = 0;
        int32_t position_present = 0;
        int32_t size_present = 0;
        int32_t value_present = 0;
        int32_t number = 0;
        BOOL secure = NO;
        BOOL menu_item = NO;
        BOOL wants_actions = (properties & OPENDESK_AX_SNAPSHOT_ACTIONS) != 0;
        CGRect bounds = CGRectZero;

        status = opendesk_ax_copy_optional_string(element, kAXRoleAttribute, &native_role, &present);
        if (status != kAXErrorSuccess) goto cleanup;
        result[@"nativeRole"] = present ? (__bridge id)native_role : [NSNull null];

        menu_item = native_role != NULL &&
            (CFEqual(native_role, kAXMenuItemRole) || CFEqual(native_role, kAXMenuBarItemRole));

        if ((properties & OPENDESK_AX_SNAPSHOT_SUBROLE) || wants_actions || include_value) {
            present = 0;
            status = opendesk_ax_copy_optional_string(element, kAXSubroleAttribute, &subrole, &present);
            // SwiftUI Calculator's toolbar AXButtons advertise AXSubrole but return
            // kAXErrorFailure for it (including in a multiple-attribute read). On a
            // button this optional metadata is not a secure-text discriminator.
            // Keep every other role, attribute, and provider error strict; mutation
            // preconditions below still perform their own native checks.
            if (status == kAXErrorFailure && native_role != NULL && CFEqual(native_role, kAXButtonRole)) {
                status = kAXErrorSuccess;
            }
            if (status != kAXErrorSuccess) goto cleanup;
            result[@"subrole"] = present ? (__bridge id)subrole : [NSNull null];
            secure = present && CFEqual(subrole, kAXSecureTextFieldSubrole);
            result[@"secure"] = [NSNumber numberWithBool:secure];
        }

        if (properties & OPENDESK_AX_SNAPSHOT_NAME) {
            present = 0;
            status = opendesk_ax_copy_optional_string(element, kAXTitleAttribute, &title, &present);
            if (status != kAXErrorSuccess) goto cleanup;
            if (!present || title == NULL || CFStringGetLength(title) == 0) {
                status = opendesk_ax_copy_optional_string(element, kAXDescriptionAttribute, &description, &present);
                if (status != kAXErrorSuccess) goto cleanup;
            }
            if (title != NULL && CFStringGetLength(title) > 0) {
                result[@"name"] = (__bridge id)title;
            } else if (present && description != NULL) {
                result[@"name"] = (__bridge id)description;
            } else {
                // Preserve an actual empty AXTitle when no description exists.
                result[@"name"] = title != NULL ? (__bridge id)title : [NSNull null];
            }
        }

        if ((properties & OPENDESK_AX_SNAPSHOT_IDENTIFIER)) {
            status = opendesk_ax_add_optional_string(result, @"identifier", element, kAXIdentifierAttribute, NULL);
            if (status != kAXErrorSuccess) goto cleanup;
        }
        if ((properties & OPENDESK_AX_SNAPSHOT_ENABLED)) {
            status = opendesk_ax_add_optional_bool(result, @"enabled", element, kAXEnabledAttribute);
            if (status != kAXErrorSuccess) goto cleanup;
        }
        if ((properties & OPENDESK_AX_SNAPSHOT_FOCUSED)) {
            status = opendesk_ax_add_optional_bool(result, @"focused", element, kAXFocusedAttribute);
            if (status != kAXErrorSuccess) goto cleanup;
        }
        if ((properties & OPENDESK_AX_SNAPSHOT_SELECTED) || menu_item || wants_actions) {
            status = opendesk_ax_add_optional_bool(result, @"selected", element, kAXSelectedAttribute);
            if (status != kAXErrorSuccess) goto cleanup;
        }
        if ((properties & OPENDESK_AX_SNAPSHOT_EXPANDED) || menu_item || wants_actions) {
            status = opendesk_ax_add_optional_bool(result, @"expanded", element, kAXExpandedAttribute);
            if (status != kAXErrorSuccess) goto cleanup;
        }

        if (native_role != NULL &&
            ((CFEqual(native_role, kAXCheckBoxRole) && (properties & OPENDESK_AX_SNAPSHOT_CHECKED)) ||
             (CFEqual(native_role, kAXRadioButtonRole) &&
              ((properties & OPENDESK_AX_SNAPSHOT_SELECTED) || wants_actions)))) {
            status = opendesk_ax_copy_optional(element, kAXValueAttribute, &raw_checked, &checked_present);
            if (status != kAXErrorSuccess) goto cleanup;
            if (checked_present && CFGetTypeID(raw_checked) == CFNumberGetTypeID()) {
                if (!CFNumberGetValue((CFNumberRef)raw_checked, kCFNumberSInt32Type, &number)) {
                    status = OPENDESK_AX_STATUS_TYPE_MISMATCH;
                    goto cleanup;
                }
                if (number == 0 || number == 1) {
                    if (CFEqual(native_role, kAXRadioButtonRole)) {
                        result[@"selected"] = [NSNumber numberWithBool:(number == 1)];
                    } else {
                        checked = [NSNumber numberWithBool:(number == 1)];
                    }
                }
            } else if (checked_present && CFGetTypeID(raw_checked) == CFBooleanGetTypeID()) {
                if (CFEqual(native_role, kAXRadioButtonRole)) {
                    result[@"selected"] = [NSNumber numberWithBool:CFBooleanGetValue((CFBooleanRef)raw_checked)];
                } else {
                    checked = [NSNumber numberWithBool:CFBooleanGetValue((CFBooleanRef)raw_checked)];
                }
            }
            if (raw_checked != NULL) {
                CFRelease(raw_checked);
                raw_checked = NULL;
            }
        } else if ((properties & OPENDESK_AX_SNAPSHOT_CHECKED) &&
                   native_role != NULL && CFEqual(native_role, kAXMenuItemRole)) {
            status = opendesk_ax_copy_optional_string(element, kAXMenuItemMarkCharAttribute, &mark, &mark_present);
            if (status != kAXErrorSuccess) goto cleanup;
            if (mark_present) checked = [NSNumber numberWithBool:(CFStringGetLength(mark) > 0)];
            if (mark != NULL) {
                CFRelease(mark);
                mark = NULL;
            }
        }
        result[@"checked"] = checked;

        if (wants_actions || menu_item) {
            status = opendesk_ax_copy_actions(element, &native_actions);
            if (status != kAXErrorSuccess) goto cleanup;
            if (native_actions != NULL) {
                CFIndex action_count = CFArrayGetCount(native_actions);
                for (CFIndex index = 0; index < action_count; index++) {
                    CFTypeRef action = CFArrayGetValueAtIndex(native_actions, index);
                    if (action == NULL || CFGetTypeID(action) != CFStringGetTypeID()) {
                        status = OPENDESK_AX_STATUS_TYPE_MISMATCH;
                        goto cleanup;
                    }
                    [actions addObject:(__bridge id)action];
                }
                if (native_actions != NULL) {
                    CFRelease(native_actions);
                    native_actions = NULL;
                }
            }
            result[@"nativeActions"] = actions;
        }

        if (wants_actions) {
            status = opendesk_ax_is_settable(element, kAXValueAttribute, &value_settable);
            if (status != kAXErrorSuccess) goto cleanup;
        }
        if (wants_actions || menu_item) {
            status = opendesk_ax_is_settable(element, kAXExpandedAttribute, &expanded_settable);
            if (status != kAXErrorSuccess) goto cleanup;
        }
        if (wants_actions) {
            status = opendesk_ax_is_settable(element, kAXSelectedAttribute, &selected_settable);
            if (status != kAXErrorSuccess) goto cleanup;
        }
        result[@"valueSettable"] = [NSNumber numberWithBool:(value_settable != 0)];
        result[@"expandedSettable"] = [NSNumber numberWithBool:(expanded_settable != 0)];
        result[@"selectedSettable"] = [NSNumber numberWithBool:(selected_settable != 0)];

        if (properties & OPENDESK_AX_SNAPSHOT_BOUNDS) {
            status = opendesk_ax_copy_optional(element, kAXPositionAttribute, &position_value, &position_present);
            if (status != kAXErrorSuccess) goto cleanup;
            status = opendesk_ax_copy_optional(element, kAXSizeAttribute, &size_value, &size_present);
            if (status != kAXErrorSuccess) goto cleanup;
            if (position_present && size_present) {
                status = opendesk_ax_decode_bounds(position_value, size_value, &bounds);
                if (status != kAXErrorSuccess) goto cleanup;
                result[@"nativeBounds"] = @{
                    @"x": @(bounds.origin.x), @"y": @(bounds.origin.y),
                    @"width": @(bounds.size.width), @"height": @(bounds.size.height)
                };
            } else {
                result[@"nativeBounds"] = [NSNull null];
            }
            if (position_value != NULL) {
                CFRelease(position_value);
                position_value = NULL;
            }
            if (size_value != NULL) {
                CFRelease(size_value);
                size_value = NULL;
            }
        }

        result[@"valueIncluded"] = [NSNumber numberWithBool:(include_value != 0)];
        if (include_value != 0) {
            if (secure) {
                status = OPENDESK_AX_STATUS_PROTECTED_VALUE;
                goto cleanup;
            }
            status = opendesk_ax_copy_optional(element, kAXValueAttribute, &raw_value, &value_present);
            if (status != kAXErrorSuccess) goto cleanup;
            if (!value_present) {
                result[@"value"] = [NSNull null];
            } else {
                scalar = opendesk_ax_json_scalar(raw_value);
                if (scalar == nil) {
                    status = OPENDESK_AX_STATUS_VALUE_UNSUPPORTED;
                    goto cleanup;
                }
                result[@"value"] = scalar;
            }
            if (raw_value != NULL) {
                CFRelease(raw_value);
                raw_value = NULL;
            }
        }

        json = [NSJSONSerialization dataWithJSONObject:result options:0 error:&serialization_error];
        if (json == nil || serialization_error != nil) {
            status = OPENDESK_AX_STATUS_SERIALIZATION_FAILED;
            goto cleanup;
        }
        output = malloc(json.length + 1);
        if (output == NULL) {
            status = kAXErrorFailure;
            goto cleanup;
        }
        memcpy(output, json.bytes, json.length);
        output[json.length] = '\0';
        *json_result = output;
        status = kAXErrorSuccess;

cleanup:
        if (raw_checked != NULL) CFRelease(raw_checked);
        if (mark != NULL) CFRelease(mark);
        if (native_actions != NULL) CFRelease(native_actions);
        if (position_value != NULL) CFRelease(position_value);
        if (size_value != NULL) CFRelease(size_value);
        if (raw_value != NULL) CFRelease(raw_value);
        if (native_role != NULL) CFRelease(native_role);
        if (subrole != NULL) CFRelease(subrole);
        if (title != NULL) CFRelease(title);
        if (description != NULL) CFRelease(description);
        return status;
    }
}

// Keep the existing all-field bridge for find/read/perform and native callers.
int32_t opendesk_ax_inspect_json(
    uintptr_t token, double timeout_seconds, int32_t include_value, char **json_result) {
    return opendesk_ax_inspect_json_fields(token, timeout_seconds, include_value,
                                         OPENDESK_AX_SNAPSHOT_ALL, json_result);
}

// Read-only snapshot inspection: native role and menu traversal dependencies
// remain internal even when the final public projection omits them.
int32_t opendesk_ax_inspect_snapshot_json(
    uintptr_t token, double timeout_seconds, int32_t include_value,
    uint32_t properties, char **json_result) {
    return opendesk_ax_inspect_json_fields(token, timeout_seconds, include_value,
                                         properties, json_result);
}

// Accept only real AXValue CFRange data, with no inferred selection/IME state.
static int opendesk_ax_get_range(CFTypeRef raw, CFRange *range) {
    return raw != NULL && CFGetTypeID(raw) == AXValueGetTypeID() &&
        AXValueGetType((AXValueRef)raw) == kAXValueCFRangeType &&
        AXValueGetValue((AXValueRef)raw, kAXValueCFRangeType, range);
}

static int opendesk_ax_valid_text_range(CFRange range) {
    // Bound to exact JavaScript integers and reject NSNotFound/overflow.
    const int64_t maximum = 9007199254740991LL;
    return range.location >= 0 && range.length >= 0 &&
        range.location <= maximum && range.length <= maximum - range.location;
}

static int32_t opendesk_ax_text_role(AXUIElementRef element, int32_t *is_text) {
    CFStringRef role = NULL;
    int32_t present = 0;
    int32_t status = opendesk_ax_copy_optional_string(element, kAXRoleAttribute, &role, &present);
    *is_text = present && (CFEqual(role, kAXTextFieldRole) || CFEqual(role, kAXTextAreaRole));
    if (role != NULL) CFRelease(role);
    return status;
}

static int32_t opendesk_ax_text_input_state_impl(
    AXUIElementRef element, opendesk_ax_text_input_state *result) {
    memset(result, 0, sizeof(*result));
    int32_t is_text = 0, secure = 0;
    int32_t status = opendesk_ax_is_secure(element, &secure);
    if (status != kAXErrorSuccess) return status;
    if (secure) return OPENDESK_AX_STATUS_PROTECTED_VALUE;
    status = opendesk_ax_text_role(element, &is_text);
    if (status != kAXErrorSuccess || !is_text) return status;
    result->available = 1;

    CFTypeRef raw = NULL;
    CFRange selected = CFRangeMake(0, 0);
    int32_t present = 0;
    status = opendesk_ax_copy_optional(element, kAXSelectedTextRangeAttribute, &raw, &present);
    if (status != kAXErrorSuccess) return status;
    int single = present && opendesk_ax_get_range(raw, &selected) && opendesk_ax_valid_text_range(selected);
    if (raw != NULL) CFRelease(raw);
    raw = NULL;
    // Missing plural metadata is not a proof of single selection: the actual
    // singular CFRange must still have been read. Exposed plural metadata must
    // contain exactly that one range; malformed/empty/multiple is unsafe.
    status = opendesk_ax_copy_optional(element, kAXSelectedTextRangesAttribute, &raw, &present);
    if (status != kAXErrorSuccess) return status;
    if (present) {
        CFRange plural = CFRangeMake(0, 0);
        single = single && CFGetTypeID(raw) == CFArrayGetTypeID() &&
            CFArrayGetCount((CFArrayRef)raw) == 1 &&
            opendesk_ax_get_range(CFArrayGetValueAtIndex((CFArrayRef)raw, 0), &plural) &&
            plural.location == selected.location && plural.length == selected.length;
    }
    if (raw != NULL) CFRelease(raw);
    raw = NULL;
    if (single) {
        result->selection_present = 1;
        result->location = selected.location;
        result->length = selected.length;
    }

    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) return status;
    status = (int32_t)AXUIElementCopyAttributeValue(element,
        (__bridge CFStringRef)NSAccessibilityTextInputMarkedRangeAttribute, &raw);
    if (status == kAXErrorAttributeUnsupported || status == kAXErrorNotImplemented) result->composition_reason = 1;
    else if (status == kAXErrorNoValue) result->composition_reason = 2;
    else if (status != kAXErrorSuccess) {
        if (raw != NULL) CFRelease(raw);
        return status;
    } else if (raw == NULL || CFGetTypeID(raw) == CFNullGetTypeID()) result->composition_reason = 3;
    else {
        CFRange marked = CFRangeMake(0, 0);
        if (!opendesk_ax_get_range(raw, &marked)) result->composition_reason = 4;
        else {
            // Preserve exact raw CFRange when representable by JavaScript.
            if (marked.location >= -9007199254740991LL && marked.location <= 9007199254740991LL &&
                marked.length >= -9007199254740991LL && marked.length <= 9007199254740991LL) {
                result->marked_present = 1;
                result->marked_location = marked.location;
                result->marked_length = marked.length;
            }
            // The AX constant has no documented no-composition sentinel.
            // NSTextInputClient's markedRange contract belongs to another
            // protocol. Preserve the observation without promoting it to an
            // input permission until this specific provider is qualified.
            if ((marked.location == -1 && marked.length == 0) || opendesk_ax_valid_text_range(marked))
                result->composition_reason = 6;
            else result->composition_reason = 5;
        }
    }
    // Unsupported, NoValue, null, wrong type, and invalid ranges stay unknown.
    if (raw != NULL) CFRelease(raw);
    return kAXErrorSuccess;
}

int32_t opendesk_ax_read_text_input_state(
    uintptr_t token, double timeout_seconds, opendesk_ax_text_input_state *result) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || result == NULL) return kAXErrorIllegalArgument;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    return opendesk_ax_text_input_state_impl(element, result);
}

static int32_t opendesk_ax_check_text_append(
    AXUIElementRef element, CFStringRef expected, opendesk_ax_text_input_state *state) {
    int32_t status = opendesk_ax_text_input_state_impl(element, state);
    if (status != kAXErrorSuccess) return status;
    if (!state->available) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    if (!state->selection_present || state->composition != 1) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    CFIndex length = CFStringGetLength(expected);
    if (state->location > length || state->length > length - state->location) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    status = opendesk_ax_check_not_disabled(element);
    if (status != kAXErrorSuccess) return status;
    int32_t focused = 0, present = 0;
    status = opendesk_ax_copy_optional_bool(element, kAXFocusedAttribute, &focused, &present);
    if (status != kAXErrorSuccess) return status;
    if (!present || !focused) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    int32_t writable = 0;
    status = opendesk_ax_is_settable(element, kAXValueAttribute, &writable);
    if (status != kAXErrorSuccess) return status;
    if (!writable) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    status = opendesk_ax_is_settable(element, kAXSelectedTextRangeAttribute, &writable);
    if (status != kAXErrorSuccess) return status;
    if (!writable) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    CFStringRef current = NULL;
    status = opendesk_ax_copy_optional_string(element, kAXValueAttribute, &current, &present);
    if (status != kAXErrorSuccess) return status;
    // Zero flags select literal comparison (including exact Unicode form).
    int equal = present && CFStringCompare(current, expected, 0) == kCFCompareEqualTo;
    if (current != NULL) CFRelease(current);
    return equal ? kAXErrorSuccess : OPENDESK_AX_STATUS_STATE_UNKNOWN;
}

int32_t opendesk_ax_prepare_text_append(
    uintptr_t token, double timeout_seconds, const char *expected,
    int64_t expected_length, int32_t *attempted, int32_t *already_satisfied) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || expected == NULL || expected_length < 0 || expected_length > 1024 * 1024 ||
        attempted == NULL || already_satisfied == NULL) return kAXErrorIllegalArgument;
    *attempted = 0;
    *already_satisfied = 0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    CFStringRef desired = CFStringCreateWithBytes(kCFAllocatorDefault, (const UInt8 *)expected,
        (CFIndex)expected_length, kCFStringEncodingUTF8, false);
    if (desired == NULL) return kAXErrorIllegalArgument;
    opendesk_ax_text_input_state state;
    status = opendesk_ax_check_text_append(element, desired, &state);
    if (status == kAXErrorSuccess) {
        CFRange end = CFRangeMake(CFStringGetLength(desired), 0);
        if (state.location == end.location && state.length == 0) {
            *already_satisfied = 1;
        } else {
            AXValueRef range = AXValueCreate(kAXValueCFRangeType, &end);
            if (range == NULL) status = kAXErrorFailure;
            else {
                status = opendesk_ax_refresh_timeout(element);
                if (status == kAXErrorSuccess) {
                    *attempted = 1;
                    status = (int32_t)AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute, range);
                }
                CFRelease(range);
            }
        }
        if (status == kAXErrorSuccess) {
            status = opendesk_ax_check_text_append(element, desired, &state);
            if (status == kAXErrorSuccess && (state.location != end.location || state.length != 0))
                status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        }
    }
    CFRelease(desired);
    return status;
}

int32_t opendesk_ax_insert_textedit_text(
    uintptr_t token, double timeout_seconds, const char *value,
    int64_t value_length, int32_t *attempted) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || value == NULL || value_length <= 0 || attempted == NULL)
        return kAXErrorIllegalArgument;
    *attempted = 0;
    pid_t pid = 0;
    char executable[PROC_PIDPATHINFO_MAXSIZE];
    if (AXUIElementGetPid(element, &pid) != kAXErrorSuccess ||
        proc_pidpath(pid, executable, sizeof(executable)) <= 0 ||
        strcmp(executable, "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit") != 0)
        return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;

    CFStringRef before = NULL, after = NULL, text = NULL;
    CFMutableStringRef expected = NULL;
    int32_t present = 0, writable = 0;
    status = opendesk_ax_check_not_disabled(element);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_is_settable(element, kAXSelectedTextAttribute, &writable);
    if (status != kAXErrorSuccess) goto done;
    if (!writable) { status = OPENDESK_AX_STATUS_ACTION_UNSUPPORTED; goto done; }
    text = CFStringCreateWithBytes(kCFAllocatorDefault, (const UInt8 *)value,
        (CFIndex)value_length, kCFStringEncodingUTF8, false);
    if (text == NULL) { status = kAXErrorIllegalArgument; goto done; }

    status = opendesk_ax_copy_optional_string(element, kAXValueAttribute, &before, &present);
    if (status != kAXErrorSuccess) goto done;
    if (!present || CFStringGetLength(before) > 1024 * 1024) {
        status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        goto done;
    }
    opendesk_ax_text_input_state state;
    status = opendesk_ax_text_input_state_impl(element, &state);
    if (status != kAXErrorSuccess) goto done;
    // Stock TextEdit exposes a zero-length marked range when idle. This rule
    // applies only to this bridge, after Go verifies the provider executable.
    if (!state.available || !state.selection_present || state.length != 0 ||
        state.location > CFStringGetLength(before) || !state.marked_present ||
        state.marked_length != 0 || state.marked_location < 0 ||
        state.marked_location > CFStringGetLength(before) + 1) {
        status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        goto done;
    }
    expected = CFStringCreateMutableCopy(kCFAllocatorDefault, 0, before);
    if (expected == NULL) { status = kAXErrorFailure; goto done; }
    CFStringInsert(expected, (CFIndex)state.location, text);
    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) goto done;
    *attempted = 1;
    status = (int32_t)AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute, text);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_copy_optional_string(element, kAXValueAttribute, &after, &present);
    if (status == kAXErrorSuccess &&
        (!present || CFStringCompare(after, expected, 0) != kCFCompareEqualTo))
        status = OPENDESK_AX_STATUS_STATE_UNKNOWN;

done:
    if (expected != NULL) CFRelease(expected);
    if (text != NULL) CFRelease(text);
    if (after != NULL) CFRelease(after);
    if (before != NULL) CFRelease(before);
    return status;
}

typedef struct {
    AXUIElementRef app;
    AXUIElementRef window;
    AXUIElementRef editor;
} opendesk_ax_focus;

static void opendesk_ax_release_focus(opendesk_ax_focus *focus) {
    if (focus->editor != NULL) CFRelease(focus->editor);
    if (focus->window != NULL) CFRelease(focus->window);
    if (focus->app != NULL) CFRelease(focus->app);
}

static int32_t opendesk_ax_copy_focus_element(
    AXUIElementRef root, CFStringRef attribute, pid_t owner, AXUIElementRef *result) {
    CFTypeRef raw = NULL;
    int32_t present = 0;
    int32_t status = opendesk_ax_copy_optional(root, attribute, &raw, &present);
    if (status == kAXErrorSuccess) {
        pid_t pid = 0;
        if (!present || CFGetTypeID(raw) != AXUIElementGetTypeID() ||
            AXUIElementGetPid((AXUIElementRef)raw, &pid) != kAXErrorSuccess ||
            pid <= 0 || (owner != 0 && pid != owner)) {
            status = OPENDESK_AX_STATUS_TARGET_NOT_FOUND;
        } else {
            *result = (AXUIElementRef)raw;
            return kAXErrorSuccess;
        }
    }
    if (raw != NULL) CFRelease(raw);
    return status;
}

static int32_t opendesk_ax_read_focus(AXUIElementRef system, opendesk_ax_focus *focus) {
    int32_t status = opendesk_ax_copy_focus_element(system, kAXFocusedApplicationAttribute, 0, &focus->app);
    if (status != kAXErrorSuccess) return status;
    pid_t pid = 0;
    if (AXUIElementGetPid(focus->app, &pid) != kAXErrorSuccess || pid <= 0)
        return OPENDESK_AX_STATUS_TARGET_NOT_FOUND;
    status = opendesk_ax_copy_focus_element(focus->app, kAXFocusedWindowAttribute, pid, &focus->window);
    if (status != kAXErrorSuccess) return status;
    status = opendesk_ax_copy_focus_element(focus->app, kAXFocusedUIElementAttribute, pid, &focus->editor);
    if (status != kAXErrorSuccess) return status;
    AXUIElementRef owner = NULL;
    status = opendesk_ax_copy_focus_element(focus->editor, kAXWindowAttribute, pid, &owner);
    if (status == kAXErrorSuccess && !CFEqual(owner, focus->window))
        status = OPENDESK_AX_STATUS_TARGET_NOT_FOUND;
    if (owner != NULL) CFRelease(owner);
    if (status != kAXErrorSuccess) return status;
    int32_t focused = 0, present = 0;
    status = opendesk_ax_copy_optional_bool(focus->editor, kAXFocusedAttribute, &focused, &present);
    if (status == kAXErrorSuccess && (!present || !focused)) return OPENDESK_AX_STATUS_TARGET_NOT_FOUND;
    return status;
}

static int32_t opendesk_ax_same_focus(AXUIElementRef system, const opendesk_ax_focus *expected) {
    opendesk_ax_focus current = {0};
    int32_t status = opendesk_ax_read_focus(system, &current);
    if (status == OPENDESK_AX_STATUS_TARGET_NOT_FOUND ||
        (status == kAXErrorSuccess && (!CFEqual(expected->app, current.app) ||
         !CFEqual(expected->window, current.window) || !CFEqual(expected->editor, current.editor)))) {
        status = OPENDESK_AX_STATUS_FOCUS_CHANGED;
    }
    opendesk_ax_release_focus(&current);
    return status;
}

static int32_t opendesk_ax_confirm_system_editor(AXUIElementRef system, AXUIElementRef expected) {
    AXUIElementRef editor = NULL;
    int32_t status = opendesk_ax_copy_focus_element(system, kAXFocusedUIElementAttribute, 0, &editor);
    if (status == OPENDESK_AX_STATUS_TARGET_NOT_FOUND ||
        (status == kAXErrorSuccess && !CFEqual(editor, expected))) status = OPENDESK_AX_STATUS_FOCUS_CHANGED;
    if (editor != NULL) CFRelease(editor);
    return status;
}

static int opendesk_ax_query_plain_keyboard_layout(void) {
    TISInputSourceRef source = TISCopyCurrentKeyboardInputSource();
    if (source == NULL) return 0;
    CFTypeRef type = TISGetInputSourceProperty(source, kTISPropertyInputSourceType);
    int plain = type != NULL && CFEqual(type, kTISTypeKeyboardLayout);
    CFRelease(source);
    return plain;
}

static int opendesk_ax_plain_keyboard_layout(void) {
    if (NSThread.isMainThread) return opendesk_ax_query_plain_keyboard_layout();
    double remaining = opendesk_ax_deadline_seconds - opendesk_ax_monotonic_seconds();
    if (remaining <= 0.0) return 0;
    dispatch_semaphore_t ready = dispatch_semaphore_create(0);
    if (ready == NULL) return 0;
    __block int plain = 0;
#if !__has_feature(objc_arc)
    dispatch_retain(ready);
#endif
    dispatch_async(dispatch_get_main_queue(), ^{
        plain = opendesk_ax_query_plain_keyboard_layout();
        dispatch_semaphore_signal(ready);
#if !__has_feature(objc_arc)
        dispatch_release(ready);
#endif
    });
    // Executions without a running AppKit queue fail closed, within the AX budget.
    int64_t wait = (int64_t)(fmin(remaining, 0.150) * NSEC_PER_SEC);
    int result = dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, wait)) == 0 && plain;
#if !__has_feature(objc_arc)
    dispatch_release(ready);
#endif
    return result;
}

static int32_t opendesk_ax_focus_caret(AXUIElementRef editor, int32_t stock_textedit,
    CFIndex length, CFIndex *caret) {
    opendesk_ax_text_input_state state;
    int32_t status = opendesk_ax_text_input_state_impl(editor, &state);
    if (status != kAXErrorSuccess) return status;
    if (!state.available || !state.selection_present || state.length != 0 || state.location > length)
        return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    if (state.marked_present) {
        if (state.marked_length != 0 || state.marked_location < (stock_textedit ? 0 : -1) ||
            state.marked_location > length + 1) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    } else if (stock_textedit || (state.composition_reason != 1 && state.composition_reason != 2) ||
               !opendesk_ax_plain_keyboard_layout()) {
        return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    }
    *caret = (CFIndex)state.location;
    return kAXErrorSuccess;
}

static int32_t opendesk_ax_confirm_focused_caret(AXUIElementRef editor, CFIndex caret) {
    const void *names[] = {kAXFocusedAttribute, kAXSelectedTextRangeAttribute};
    CFArrayRef attributes = CFArrayCreate(kCFAllocatorDefault, names, 2, &kCFTypeArrayCallBacks);
    if (attributes == NULL) return kAXErrorFailure;
    CFArrayRef values = NULL;
    int32_t status = opendesk_ax_refresh_timeout(editor);
    if (status == kAXErrorSuccess)
        status = (int32_t)AXUIElementCopyMultipleAttributeValues(editor, attributes,
            kAXCopyMultipleAttributeOptionStopOnError, &values);
    CFRelease(attributes);
    if (status == kAXErrorSuccess) {
        CFRange selection;
        if (values == NULL || CFArrayGetCount(values) != 2) status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        else if (!CFEqual(CFArrayGetValueAtIndex(values, 0), kCFBooleanTrue))
            status = OPENDESK_AX_STATUS_FOCUS_CHANGED;
        else if (!opendesk_ax_get_range(CFArrayGetValueAtIndex(values, 1), &selection) ||
                 selection.location != caret || selection.length != 0)
            status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
    }
    if (values != NULL) CFRelease(values);
    return status;
}

// Some web editors implement the native text-range replacement operation, but
// expose AXSelectedText as read-only. Require both a writable editor and an
// advertised operation before obtaining its collapsed, provider-owned marker.
static int32_t opendesk_ax_focus_marker(AXUIElementRef editor, CFTypeRef *marker) {
    int32_t writable = 0, present = 0;
    int32_t status = opendesk_ax_is_settable(editor, kAXValueAttribute, &writable);
    if (status != kAXErrorSuccess) return status;
    if (!writable) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    status = opendesk_ax_refresh_timeout(editor);
    if (status != kAXErrorSuccess) return status;
    CFArrayRef names = NULL;
    status = (int32_t)AXUIElementCopyParameterizedAttributeNames(editor, &names);
    int supported = status == kAXErrorSuccess && names != NULL &&
        CFArrayContainsValue(names, CFRangeMake(0, CFArrayGetCount(names)), CFSTR("AXTextOperation"));
    if (names != NULL) CFRelease(names);
    if (status != kAXErrorSuccess) return status;
    if (!supported) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    status = opendesk_ax_copy_optional(editor, CFSTR("AXSelectedTextMarkerRange"), marker, &present);
    if (status != kAXErrorSuccess) return status;
    if (!present) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    status = opendesk_ax_refresh_timeout(editor);
    if (status != kAXErrorSuccess) return status;
    CFTypeRef selected = NULL;
    status = (int32_t)AXUIElementCopyParameterizedAttributeValue(editor,
        CFSTR("AXStringForTextMarkerRange"), *marker, &selected);
    if (status == kAXErrorSuccess && (selected == NULL || CFGetTypeID(selected) != CFStringGetTypeID() ||
        CFStringGetLength((CFStringRef)selected) != 0)) status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
    if (selected != NULL) CFRelease(selected);
    return status;
}

static int32_t opendesk_ax_confirm_marker_caret(AXUIElementRef editor, CFTypeRef range, CFIndex caret) {
    const CFStringRef endpoints[] = {CFSTR("AXStartTextMarkerForTextMarkerRange"),
        CFSTR("AXEndTextMarkerForTextMarkerRange")};
    for (size_t i = 0; i < sizeof(endpoints) / sizeof(endpoints[0]); i++) {
        CFTypeRef marker = NULL, offset = NULL;
        int32_t status = opendesk_ax_refresh_timeout(editor);
        if (status == kAXErrorSuccess)
            status = (int32_t)AXUIElementCopyParameterizedAttributeValue(editor, endpoints[i], range, &marker);
        if (status == kAXErrorSuccess && marker == NULL) status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        if (status == kAXErrorSuccess) status = opendesk_ax_refresh_timeout(editor);
        if (status == kAXErrorSuccess)
            status = (int32_t)AXUIElementCopyParameterizedAttributeValue(editor, CFSTR("AXIndexForTextMarker"), marker, &offset);
        CFIndex location = -1;
        if (status == kAXErrorSuccess && (offset == NULL || CFGetTypeID(offset) != CFNumberGetTypeID() ||
            !CFNumberGetValue((CFNumberRef)offset, kCFNumberCFIndexType, &location) || location != caret))
            status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        if (offset != NULL) CFRelease(offset);
        if (marker != NULL) CFRelease(marker);
        if (status != kAXErrorSuccess) return status;
    }
    return kAXErrorSuccess;
}

static int opendesk_ax_exact_string(CFStringRef a, CFStringRef b) {
    CFIndex length = CFStringGetLength(a);
    if (length != CFStringGetLength(b)) return 0;
    UniChar left[256], right[256];
    for (CFIndex start = 0; start < length; start += 256) {
        CFIndex count = length - start < 256 ? length - start : 256;
        CFStringGetCharacters(a, CFRangeMake(start, count), left);
        CFStringGetCharacters(b, CFRangeMake(start, count), right);
        if (memcmp(left, right, (size_t)count * sizeof(UniChar)) != 0) return 0;
    }
    return 1;
}

int32_t opendesk_ax_insert_text_at_focus(
    double timeout_seconds, const char *value, int64_t value_length,
    opendesk_ax_focus_commit_callback may_submit, uintptr_t commit, int32_t *attempted) {
    if (value == NULL || value_length <= 0 || may_submit == NULL || attempted == NULL) return kAXErrorIllegalArgument;
    *attempted = 0;
    AXUIElementRef system = AXUIElementCreateSystemWide();
    if (system == NULL) return kAXErrorFailure;
    opendesk_ax_focus focus = {0};
    CFStringRef before = NULL, checked = NULL, after = NULL, text = NULL;
    CFMutableStringRef expected = NULL;
    CFTypeRef marker = NULL;
    CFDictionaryRef operation = NULL;
    int32_t present = 0, is_text = 0, writable = 0;
    CFIndex caret = 0, current_caret = 0, length = 0;
    int32_t status = opendesk_ax_set_timeout(system, timeout_seconds);
    if (status != kAXErrorSuccess) goto done;
    if (IsSecureEventInputEnabled()) { status = OPENDESK_AX_STATUS_PROTECTED_VALUE; goto done; }
    status = opendesk_ax_read_focus(system, &focus);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_focus_is_protected(focus.editor);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_text_role(focus.editor, &is_text);
    if (status != kAXErrorSuccess) goto done;
    if (!is_text) { status = OPENDESK_AX_STATUS_ACTION_UNSUPPORTED; goto done; }
    status = opendesk_ax_check_not_disabled(focus.editor);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_is_settable(focus.editor, kAXSelectedTextAttribute, &writable);
    if (status != kAXErrorSuccess) goto done;
    if (!writable) {
        status = opendesk_ax_focus_marker(focus.editor, &marker);
        if (status != kAXErrorSuccess) goto done;
    }

    pid_t pid = 0;
    char executable[PROC_PIDPATHINFO_MAXSIZE];
    int32_t stock_textedit = AXUIElementGetPid(focus.editor, &pid) == kAXErrorSuccess &&
        proc_pidpath(pid, executable, sizeof(executable)) > 0 &&
        strcmp(executable, "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit") == 0;
    status = opendesk_ax_copy_optional_string(focus.editor, kAXValueAttribute, &before, &present);
    if (status != kAXErrorSuccess) goto done;
    if (!present || (length = CFStringGetLength(before)) > 1024 * 1024) {
        status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        goto done;
    }
    status = opendesk_ax_focus_caret(focus.editor, stock_textedit, length, &caret);
    if (status != kAXErrorSuccess) goto done;
    text = CFStringCreateWithBytes(kCFAllocatorDefault, (const UInt8 *)value,
        (CFIndex)value_length, kCFStringEncodingUTF8, false);
    expected = CFStringCreateMutableCopy(kCFAllocatorDefault, 0, before);
    if (text == NULL || expected == NULL) { status = kAXErrorFailure; goto done; }
    // Refuse a native range pointing between the two code units of a surrogate pair.
    if (caret > 0 && caret < length && CFStringIsSurrogateHighCharacter(CFStringGetCharacterAtIndex(before, caret - 1)) &&
        CFStringIsSurrogateLowCharacter(CFStringGetCharacterAtIndex(before, caret))) {
        status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        goto done;
    }
    CFStringInsert(expected, caret, text);

    status = opendesk_ax_copy_optional_string(focus.editor, kAXValueAttribute, &checked, &present);
    if (status != kAXErrorSuccess) goto done;
    if (!present || !opendesk_ax_exact_string(checked, before)) { status = OPENDESK_AX_STATUS_STATE_UNKNOWN; goto done; }
    status = opendesk_ax_same_focus(system, &focus);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_focus_caret(focus.editor, stock_textedit, length, &current_caret);
    if (status != kAXErrorSuccess) goto done;
    if (current_caret != caret) { status = OPENDESK_AX_STATUS_STATE_UNKNOWN; goto done; }
    if (marker != NULL) {
        CFTypeRef current_marker = NULL;
        status = opendesk_ax_copy_optional(focus.editor, CFSTR("AXSelectedTextMarkerRange"), &current_marker, &present);
        if (status == kAXErrorSuccess && (!present || !CFEqual(current_marker, marker)))
            status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
        if (current_marker != NULL) CFRelease(current_marker);
        if (status != kAXErrorSuccess) goto done;
        status = opendesk_ax_confirm_marker_caret(focus.editor, marker, caret);
        if (status != kAXErrorSuccess) goto done;
        CFArrayRef ranges = CFArrayCreate(kCFAllocatorDefault, &marker, 1, &kCFTypeArrayCallBacks);
        if (ranges == NULL) { status = kAXErrorFailure; goto done; }
        const void *keys[] = {CFSTR("AXTextOperationType"), CFSTR("AXTextOperationMarkerRanges"),
            CFSTR("AXTextOperationReplacementString")};
        const void *values[] = {CFSTR("TextOperationReplacePreserveCase"), ranges, text};
        operation = CFDictionaryCreate(kCFAllocatorDefault, keys, values, 3,
            &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
        CFRelease(ranges);
        if (operation == NULL) { status = kAXErrorFailure; goto done; }
    }
    status = opendesk_ax_focus_is_protected(focus.editor);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_confirm_system_editor(system, focus.editor);
    if (status != kAXErrorSuccess) goto done;
    status = opendesk_ax_confirm_focused_caret(focus.editor, caret);
    if (status != kAXErrorSuccess) goto done;
    if (IsSecureEventInputEnabled()) { status = OPENDESK_AX_STATUS_PROTECTED_VALUE; goto done; }
    status = opendesk_ax_refresh_timeout(focus.editor);
    if (status != kAXErrorSuccess) goto done;
    if (!may_submit(commit)) { status = OPENDESK_AX_STATUS_SUBMISSION_STOPPED; goto done; }
    *attempted = 1;
    if (operation != NULL) {
        CFTypeRef response = NULL;
        status = (int32_t)AXUIElementCopyParameterizedAttributeValue(focus.editor,
            CFSTR("AXTextOperation"), operation, &response);
        if (response != NULL) CFRelease(response);
    } else {
        status = (int32_t)AXUIElementSetAttributeValue(focus.editor, kAXSelectedTextAttribute, text);
    }
    if (status != kAXErrorSuccess) goto done;
    // A browser can acknowledge the IPC before its renderer publishes AXValue.
    const double readback_deadline = opendesk_ax_monotonic_seconds() + 0.250;
    for (;;) {
        status = opendesk_ax_copy_optional_string(focus.editor, kAXValueAttribute, &after, &present);
        if (status != kAXErrorSuccess || (present && opendesk_ax_exact_string(after, expected))) break;
        if (operation == NULL || !present || !opendesk_ax_exact_string(after, before) ||
            opendesk_ax_monotonic_seconds() >= readback_deadline) {
            status = OPENDESK_AX_STATUS_STATE_UNKNOWN;
            break;
        }
        CFRelease(after);
        after = NULL;
        nanosleep(&(struct timespec){.tv_nsec = 10 * 1000 * 1000}, NULL);
    }

done:
    if (operation != NULL) CFRelease(operation);
    if (marker != NULL) CFRelease(marker);
    if (expected != NULL) CFRelease(expected);
    if (text != NULL) CFRelease(text);
    if (after != NULL) CFRelease(after);
    if (checked != NULL) CFRelease(checked);
    if (before != NULL) CFRelease(before);
    opendesk_ax_release_focus(&focus);
    CFRelease(system);
    return status;
}

int32_t opendesk_ax_set_string_value(
    uintptr_t token,
    double timeout_seconds,
    const char *value,
    int64_t value_length,
    int32_t *attempted,
    int32_t *already_satisfied) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || value == NULL || value_length < 0 || attempted == NULL || already_satisfied == NULL) {
        return kAXErrorIllegalArgument;
    }
    *attempted = 0;
    *already_satisfied = 0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    status = opendesk_ax_check_not_disabled(element);
    if (status != kAXErrorSuccess) return status;
    int32_t secure = 0;
    status = opendesk_ax_is_secure(element, &secure);
    if (status != kAXErrorSuccess) return status;
    if (secure) return OPENDESK_AX_STATUS_PROTECTED_VALUE;

    int32_t settable = 0;
    status = opendesk_ax_is_settable(element, kAXValueAttribute, &settable);
    if (status != kAXErrorSuccess) return status;
    if (!settable) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;

    CFStringRef desired = CFStringCreateWithBytes(
        kCFAllocatorDefault,
        (const UInt8 *)value,
        (CFIndex)value_length,
        kCFStringEncodingUTF8,
        false);
    if (desired == NULL) return kAXErrorFailure;
    CFStringRef current = NULL;
    int32_t present = 0;
    status = opendesk_ax_copy_optional_string(element, kAXValueAttribute, &current, &present);
    if (status != kAXErrorSuccess) {
        CFRelease(desired);
        return status;
    }
    if (present && CFEqual(current, desired)) {
        *already_satisfied = 1;
        CFRelease(current);
        CFRelease(desired);
        return kAXErrorSuccess;
    }
    if (current != NULL) CFRelease(current);
    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) {
        CFRelease(desired);
        return status;
    }
    *attempted = 1;
    status = (int32_t)AXUIElementSetAttributeValue(element, kAXValueAttribute, desired);
    CFRelease(desired);
    return status;
}

int32_t opendesk_ax_set_bool_attribute(
    uintptr_t token,
    int32_t attribute,
    int32_t desired,
    double timeout_seconds,
    int32_t *attempted,
    int32_t *already_satisfied) {
    AXUIElementRef element = opendesk_ax_element(token);
    CFStringRef native_attribute = opendesk_ax_bool_attribute(attribute);
    if (element == NULL || native_attribute == NULL || attempted == NULL || already_satisfied == NULL) {
        return kAXErrorIllegalArgument;
    }
    *attempted = 0;
    *already_satisfied = 0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    status = opendesk_ax_check_enabled(element);
    if (status != kAXErrorSuccess) return status;

    int32_t current = 0;
    int32_t present = 0;
    status = opendesk_ax_copy_optional_bool(element, native_attribute, &current, &present);
    if (status != kAXErrorSuccess) return status;
    if (!present) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    if ((current != 0) == (desired != 0)) {
        *already_satisfied = 1;
        return kAXErrorSuccess;
    }
    int32_t settable = 0;
    status = opendesk_ax_is_settable(element, native_attribute, &settable);
    if (status != kAXErrorSuccess) return status;
    if (!settable) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) return status;
    *attempted = 1;
    return (int32_t)AXUIElementSetAttributeValue(
        element,
        native_attribute,
        desired != 0 ? kCFBooleanTrue : kCFBooleanFalse);
}

int32_t opendesk_ax_set_checked(
    uintptr_t token,
    int32_t desired,
    double timeout_seconds,
    int32_t *attempted,
    int32_t *already_satisfied) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || attempted == NULL || already_satisfied == NULL) return kAXErrorIllegalArgument;
    *attempted = 0;
    *already_satisfied = 0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    status = opendesk_ax_check_enabled(element);
    if (status != kAXErrorSuccess) return status;

    CFStringRef role = NULL;
    int32_t role_present = 0;
    status = opendesk_ax_copy_optional_string(element, kAXRoleAttribute, &role, &role_present);
    if (status != kAXErrorSuccess) return status;
    if (!role_present || !CFEqual(role, kAXCheckBoxRole)) {
        if (role != NULL) CFRelease(role);
        return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    }
    CFRelease(role);

    CFTypeRef raw_value = NULL;
    int32_t value_present = 0;
    status = opendesk_ax_copy_optional(element, kAXValueAttribute, &raw_value, &value_present);
    if (status != kAXErrorSuccess) return status;
    if (!value_present) {
        if (raw_value != NULL) CFRelease(raw_value);
        return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    }
    int32_t current = -1;
    Boolean value_is_boolean = CFGetTypeID(raw_value) == CFBooleanGetTypeID();
    Boolean converted = false;
    if (value_is_boolean) {
        current = CFBooleanGetValue((CFBooleanRef)raw_value) ? 1 : 0;
        converted = true;
    } else if (CFGetTypeID(raw_value) == CFNumberGetTypeID()) {
        converted = CFNumberGetValue((CFNumberRef)raw_value, kCFNumberSInt32Type, &current);
    }
    CFRelease(raw_value);
    if (!converted || (current != 0 && current != 1)) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
    if ((current == 1) == (desired != 0)) {
        *already_satisfied = 1;
        return kAXErrorSuccess;
    }
    int32_t settable = 0;
    status = opendesk_ax_is_settable(element, kAXValueAttribute, &settable);
    if (status != kAXErrorSuccess) return status;
    if (!settable) {
        // A native checkbox may expose an immutable AXValue together with a
        // single AXPress action. Because the two-state value was read above,
        // one press is a bounded, state-directed setChecked operation rather
        // than an unbounded toggle loop.
        CFArrayRef actions = NULL;
        status = opendesk_ax_copy_actions(element, &actions);
        if (status != kAXErrorSuccess) return status;
        Boolean supports_press = actions != NULL && CFArrayContainsValue(
            actions,
            CFRangeMake(0, CFArrayGetCount(actions)),
            kAXPressAction);
        if (actions != NULL) CFRelease(actions);
        if (!supports_press) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
        status = opendesk_ax_refresh_timeout(element);
        if (status != kAXErrorSuccess) return status;
        *attempted = 1;
        return (int32_t)AXUIElementPerformAction(element, kAXPressAction);
    }
    int32_t native_desired = desired != 0 ? 1 : 0;
    CFTypeRef native_value = desired != 0 ? kCFBooleanTrue : kCFBooleanFalse;
    CFNumberRef number = NULL;
    if (!value_is_boolean) {
        number = CFNumberCreate(kCFAllocatorDefault, kCFNumberSInt32Type, &native_desired);
        if (number == NULL) return kAXErrorFailure;
        native_value = number;
    }
    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) {
        if (number != NULL) CFRelease(number);
        return status;
    }
    *attempted = 1;
    status = (int32_t)AXUIElementSetAttributeValue(element, kAXValueAttribute, native_value);
    if (number != NULL) CFRelease(number);
    return status;
}

int32_t opendesk_ax_perform_action(
    uintptr_t token,
    int32_t action,
    double timeout_seconds,
    int32_t *attempted) {
    AXUIElementRef element = opendesk_ax_element(token);
    CFStringRef native_action = opendesk_ax_action(action);
    if (element == NULL || native_action == NULL || attempted == NULL) return kAXErrorIllegalArgument;
    *attempted = 0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;
    status = opendesk_ax_check_enabled(element);
    if (status != kAXErrorSuccess) return status;
    CFArrayRef actions = NULL;
    status = opendesk_ax_copy_actions(element, &actions);
    if (status != kAXErrorSuccess) return status;
    Boolean supported = actions != NULL && CFArrayContainsValue(
        actions,
        CFRangeMake(0, CFArrayGetCount(actions)),
        native_action);
    if (actions != NULL) CFRelease(actions);
    if (!supported) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) return status;
    *attempted = 1;
    return (int32_t)AXUIElementPerformAction(element, native_action);
}

static int32_t opendesk_ax_check_collapsed_menu(
    AXUIElementRef element,
    int32_t *already_satisfied) {
    if (element == NULL || already_satisfied == NULL) return kAXErrorIllegalArgument;
    *already_satisfied = 0;

    int32_t status = opendesk_ax_check_enabled(element);
    if (status != kAXErrorSuccess) return status;

    CFStringRef role = NULL;
    int32_t role_present = 0;
    status = opendesk_ax_copy_optional_string(element, kAXRoleAttribute, &role, &role_present);
    if (status != kAXErrorSuccess) return status;
    Boolean menu_role = role_present && role != NULL &&
        (CFEqual(role, kAXMenuBarItemRole) || CFEqual(role, kAXMenuItemRole));
    if (role != NULL) CFRelease(role);
    if (!menu_role) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;

    CFTypeRef raw_children = NULL;
    int32_t children_present = 0;
    status = opendesk_ax_copy_optional(element, kAXChildrenAttribute, &raw_children, &children_present);
    if (status != kAXErrorSuccess) return status;
    Boolean has_menu_child = false;
    Boolean menu_visibility_known = false;
    Boolean menu_visible = false;
    if (children_present && raw_children != NULL) {
        CFTypeID children_type = CFGetTypeID(raw_children);
        CFIndex child_count = children_type == CFArrayGetTypeID()
            ? CFArrayGetCount((CFArrayRef)raw_children)
            : (children_type == AXUIElementGetTypeID() ? 1 : 0);
        for (CFIndex index = 0; index < child_count && !has_menu_child; index++) {
            CFTypeRef child = children_type == CFArrayGetTypeID()
                ? CFArrayGetValueAtIndex((CFArrayRef)raw_children, index)
                : raw_children;
            if (child == NULL || CFGetTypeID(child) != AXUIElementGetTypeID()) continue;
            CFStringRef child_role = NULL;
            int32_t child_role_present = 0;
            status = opendesk_ax_copy_optional_string(
                (AXUIElementRef)child, kAXRoleAttribute, &child_role, &child_role_present);
            if (status != kAXErrorSuccess) {
                if (child_role != NULL) CFRelease(child_role);
                CFRelease(raw_children);
                return status;
            }
            has_menu_child = child_role_present && child_role != NULL && CFEqual(child_role, kAXMenuRole);
            if (child_role != NULL) CFRelease(child_role);
            if (has_menu_child) {
                CFTypeRef position_value = NULL;
                CFTypeRef size_value = NULL;
                int32_t position_present = 0;
                int32_t size_present = 0;
                status = opendesk_ax_copy_optional(
                    (AXUIElementRef)child, kAXPositionAttribute, &position_value, &position_present);
                if (status == kAXErrorSuccess) {
                    status = opendesk_ax_copy_optional(
                        (AXUIElementRef)child, kAXSizeAttribute, &size_value, &size_present);
                }
                if (status != kAXErrorSuccess) {
                    if (position_value != NULL) CFRelease(position_value);
                    if (size_value != NULL) CFRelease(size_value);
                    CFRelease(raw_children);
                    return status;
                }
                if (position_present && size_present &&
                    CFGetTypeID(position_value) == AXValueGetTypeID() &&
                    CFGetTypeID(size_value) == AXValueGetTypeID() &&
                    AXValueGetType((AXValueRef)position_value) == kAXValueCGPointType &&
                    AXValueGetType((AXValueRef)size_value) == kAXValueCGSizeType) {
                    CGPoint position = CGPointZero;
                    CGSize size = CGSizeZero;
                    if (AXValueGetValue((AXValueRef)position_value, kAXValueCGPointType, &position) &&
                        AXValueGetValue((AXValueRef)size_value, kAXValueCGSizeType, &size)) {
                        menu_visibility_known = true;
                        if (size.width > 0.0 && size.height > 0.0) {
                            CGRect menu_bounds = CGRectMake(position.x, position.y, size.width, size.height);
                            CGDirectDisplayID displays[32];
                            uint32_t display_count = 0;
                            if (CGGetActiveDisplayList(32, displays, &display_count) == kCGErrorSuccess) {
                                for (uint32_t display_index = 0; display_index < display_count; display_index++) {
                                    if (CGRectIntersectsRect(menu_bounds, CGDisplayBounds(displays[display_index]))) {
                                        menu_visible = true;
                                        break;
                                    }
                                }
                            } else {
                                menu_visibility_known = false;
                            }
                        }
                    }
                }
                if (position_value != NULL) CFRelease(position_value);
                if (size_value != NULL) CFRelease(size_value);
            }
        }
        CFRelease(raw_children);
    }
    if (!has_menu_child) return OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;

    if (menu_visibility_known && menu_visible) {
        *already_satisfied = 1;
        return kAXErrorSuccess;
    }
    if (!menu_visibility_known) {
        int32_t open = 0;
        int32_t open_present = 0;
        status = opendesk_ax_copy_optional_bool(element, kAXExpandedAttribute, &open, &open_present);
        if (status != kAXErrorSuccess) return status;
        if (!open_present) {
            status = opendesk_ax_copy_optional_bool(element, kAXSelectedAttribute, &open, &open_present);
            if (status != kAXErrorSuccess) return status;
        }
        if (!open_present) return OPENDESK_AX_STATUS_STATE_UNKNOWN;
        if (open) {
            *already_satisfied = 1;
            return kAXErrorSuccess;
        }
    }

    CFArrayRef actions = NULL;
    status = opendesk_ax_copy_actions(element, &actions);
    if (status != kAXErrorSuccess) return status;
    Boolean supports_press = actions != NULL && CFArrayContainsValue(
        actions,
        CFRangeMake(0, CFArrayGetCount(actions)),
        kAXPressAction);
    if (actions != NULL) CFRelease(actions);
    return supports_press ? kAXErrorSuccess : OPENDESK_AX_STATUS_ACTION_UNSUPPORTED;
}

int32_t opendesk_ax_press_collapsed_menu(
    uintptr_t token,
    double timeout_seconds,
    int32_t *attempted,
    int32_t *already_satisfied) {
    AXUIElementRef element = opendesk_ax_element(token);
    if (element == NULL || attempted == NULL || already_satisfied == NULL) {
        return kAXErrorIllegalArgument;
    }
    *attempted = 0;
    *already_satisfied = 0;
    int32_t status = opendesk_ax_set_timeout(element, timeout_seconds);
    if (status != kAXErrorSuccess) return status;

    // Keep the collapsed-state check and the one mutation inside a single
    // bridge call. Recheck immediately before AXPress so a menu opened by the
    // user or another client is reported as already satisfied, never toggled
    // closed by a stale Go-side observation.
    status = opendesk_ax_check_collapsed_menu(element, already_satisfied);
    if (status != kAXErrorSuccess || *already_satisfied != 0) return status;
    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) return status;
    status = opendesk_ax_check_collapsed_menu(element, already_satisfied);
    if (status != kAXErrorSuccess || *already_satisfied != 0) return status;
    status = opendesk_ax_refresh_timeout(element);
    if (status != kAXErrorSuccess) return status;
    *attempted = 1;
    return (int32_t)AXUIElementPerformAction(element, kAXPressAction);
}

void opendesk_ax_free(void *value) {
    if (value != NULL) free(value);
}
