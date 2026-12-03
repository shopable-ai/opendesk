//go:build cgo

#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include "transport_darwin.h"

static id ax_value(AXUIElementRef element, CFStringRef attribute)
{
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element, attribute, &value) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(value);
}

static bool front_window_matches(pid_t pid, CGWindowID handle)
{
    if (NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier != pid) return false;
    NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
    for (NSDictionary *window in windows) {
        if ([window[(__bridge NSString *)kCGWindowOwnerPID] intValue] == pid &&
            [window[(__bridge NSString *)kCGWindowLayer] isEqual:@0]) {
            return [window[(__bridge NSString *)kCGWindowNumber] unsignedIntValue] == handle &&
                NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == pid;
        }
    }
    return false;
}

bool c2_front_target(void *context, size_t index)
{
    (void)index;
    const c2_target_t *target = context;
    pid_t pid = target->pid;
    CGWindowID handle = target->window;
    if (!front_window_matches(pid, handle)) return false;
    NSString *identifier = target->focus ? @(target->focus) : nil;
    if (identifier) {
        id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
        AXUIElementRef ax = (__bridge AXUIElementRef)app;
        if (!ax || AXUIElementSetMessagingTimeout(ax, 0.35f) != kAXErrorSuccess) return false;
        id focus = ax_value(ax, kAXFocusedUIElementAttribute);
        AXUIElementRef editor = (__bridge AXUIElementRef)focus;
        if (!editor || CFGetTypeID(editor) != AXUIElementGetTypeID() ||
            ![ax_value(editor, kAXIdentifierAttribute) isEqual:identifier] ||
            ![ax_value(editor, kAXEnabledAttribute) isEqual:@YES] ||
            ![ax_value(editor, kAXFocusedAttribute) isEqual:@YES]) return false;
        id editorWindow = ax_value(editor, kAXWindowAttribute);
        id focusedWindow = ax_value(ax, kAXFocusedWindowAttribute);
        if (!editorWindow || !focusedWindow || !CFEqual((__bridge CFTypeRef)editorWindow,
                                                        (__bridge CFTypeRef)focusedWindow)) return false;
    }
    NSString *inputSource = target->input_source ? @(target->input_source) : nil;
    if (inputSource) {
        TISInputSourceRef input = TISCopyCurrentKeyboardInputSource();
        CFTypeRef source = input ? TISGetInputSourceProperty(input, kTISPropertyInputSourceID) : NULL;
        BOOL matches = source && [inputSource isEqual:(__bridge id)source];
        if (input) CFRelease(input);
        if (!matches) return false;
    }
    CGEventFlags modifiers = kCGEventFlagMaskShift | kCGEventFlagMaskControl | kCGEventFlagMaskAlternate |
        kCGEventFlagMaskCommand | kCGEventFlagMaskAlphaShift | kCGEventFlagMaskSecondaryFn;
    return !(modifiers & (CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) |
        CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState))) &&
        front_window_matches(pid, handle);
}

