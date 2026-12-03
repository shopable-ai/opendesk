#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef OPENDESK_DRAFT_INSPECT_ONLY
/* Implemented in vendor_transport.c. Call once on the main thread. The callback
 * runs before every individual KEY_TAP, after the shared ledger reservation. */
int draft_vendor_run(const char *command, bool (*key_guard)(void *, size_t), void *context);
#endif

enum { Usage = 2, Setup = 4, Rejected = 7 };
static NSString *const PinyinSource = @"com.iflytek.inputmethod.iFlytekIME.pinyin";
static NSString *const FixturePinyinSource = @"com.apple.inputmethod.SCIM.ITABC";
static NSString *const FinalDraft = @"你好，最近怎样";

@interface DraftTarget : NSObject
@property pid_t pid;
@property CGWindowID windowID;
@property BOOL discord;
@property (nonatomic, copy) NSString *title;
@property (nonatomic, copy) NSString *prefix;
@property (nonatomic, copy) NSString *spelling;
@property (nonatomic, copy) NSString *preedit;
@property BOOL committing;
@property (nonatomic, strong) id editor;
@property (nonatomic, strong) id window;
@end
@implementation DraftTarget
@end

static id ax_attribute(AXUIElementRef element, CFStringRef key)
{
    CFTypeRef value = NULL;
    AXError error = AXUIElementCopyAttributeValue(element, key, &value);
    id object = CFBridgingRelease(value);
    return error == kAXErrorSuccess ? object : nil;
}

static AXUIElementRef ax_element(id value)
{
    CFTypeRef ref = (__bridge CFTypeRef)value;
    return ref && CFGetTypeID(ref) == AXUIElementGetTypeID() ? (AXUIElementRef)ref : NULL;
}

static BOOL ax_true(AXUIElementRef element, CFStringRef key)
{
    return ax_attribute(element, key) == (__bridge id)kCFBooleanTrue;
}

static BOOL ax_equal(id first, id second)
{
    return ax_element(first) && ax_element(second) &&
        CFEqual((__bridge CFTypeRef)first, (__bridge CFTypeRef)second);
}

static BOOL ax_value(id object, AXValueType type, void *value)
{
    CFTypeRef ref = (__bridge CFTypeRef)object;
    return ref && CFGetTypeID(ref) == AXValueGetTypeID() && AXValueGetValue((AXValueRef)ref, type, value);
}

static NSString *input_source(void)
{
    TISInputSourceRef source = TISCopyCurrentKeyboardInputSource();
    if (!source) return nil;
    NSString *identifier = [(__bridge NSString *)TISGetInputSourceProperty(source, kTISPropertyInputSourceID) copy];
    CFRelease(source);
    return identifier;
}

static BOOL modifiers_clear(void)
{
    const CGEventFlags relevant = kCGEventFlagMaskAlphaShift | kCGEventFlagMaskShift |
        kCGEventFlagMaskControl | kCGEventFlagMaskAlternate | kCGEventFlagMaskCommand |
        kCGEventFlagMaskSecondaryFn | kCGEventFlagMaskHelp;
    return !((CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) |
              CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState)) & relevant);
}

static BOOL front_app_matches(DraftTarget *target)
{
    NSRunningApplication *app = NSWorkspace.sharedWorkspace.frontmostApplication;
    if (!app || app.processIdentifier != target.pid) return NO;
    NSString *path = app.bundleURL.path;
    NSString *resolved = path.stringByStandardizingPath.stringByResolvingSymlinksInPath;
    if (target.discord) {
        if (![app.bundleIdentifier isEqualToString:@"com.hnc.Discord"] ||
            ![path isEqualToString:@"/Applications/Discord.app"] || ![resolved isEqualToString:path]) return NO;
        NSDictionary *info = [NSBundle bundleWithURL:app.bundleURL].infoDictionary;
        // Both short-version forms were observed. Only the observed build is allowed.
        return [info[@"CFBundleVersion"] isEqual:@"0.0.424"] &&
            [@[@"10.0.424", @"0.0.424"] containsObject:info[@"CFBundleShortVersionString"] ?: NSNull.null];
    }
    NSString *hostPath = NSProcessInfo.processInfo.arguments.firstObject;
    NSString *fixturePath = [hostPath.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"OpenDeskDraftFixture.app"];
    return [app.bundleIdentifier isEqualToString:@"com.opendesk.esp32-draft-fixture"] &&
        [resolved isEqualToString:fixturePath.stringByStandardizingPath.stringByResolvingSymlinksInPath];
}

static BOOL target_window(DraftTarget *target, CGRect *bounds)
{
    NSArray<NSDictionary *> *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
    NSDictionary *candidate = nil;
    for (NSDictionary *window in windows) {
        if ([window[(__bridge NSString *)kCGWindowOwnerPID] intValue] != target.pid ||
            ![window[(__bridge NSString *)kCGWindowLayer] isEqual:@0]) continue;
#ifdef OPENDESK_DRAFT_INSPECT_ONLY
        if ([window[(__bridge NSString *)kCGWindowNumber] unsignedIntValue] != target.windowID) continue;
#endif
        if (candidate) return NO;
        candidate = window;
    }
    if (!candidate || [candidate[(__bridge NSString *)kCGWindowNumber] unsignedIntValue] != target.windowID) return NO;
    NSDictionary *geometry = candidate[(__bridge NSString *)kCGWindowBounds];
    return geometry && CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)geometry, bounds) &&
        !CGRectIsEmpty(*bounds);
}

static BOOL editor_matches(DraftTarget *target, id editor, id window)
{
    AXUIElementRef element = ax_element(editor);
    pid_t owner = 0;
    if (!element || AXUIElementGetPid(element, &owner) != kAXErrorSuccess || owner != target.pid) return NO;
    id role = ax_attribute(element, kAXRoleAttribute);
    if (target.discord) {
        id description = ax_attribute(element, kAXDescriptionAttribute);
        if (![role isEqual:@"AXTextArea"] || ![description isKindOfClass:NSString.class] ||
            ![description hasPrefix:@"消息"]) return NO;
    } else if (!([role isEqual:@"AXTextArea"] || [role isEqual:@"AXTextField"]) ||
               ![ax_attribute(element, kAXIdentifierAttribute) isEqual:@"fixture.draft.editor"]) {
        return NO;
    }
    BOOL hasWebArea = NO;
    id node = editor;
    for (unsigned depth = 0; depth < 48 && ax_element(node); ++depth) {
        id nodeRole = ax_attribute(ax_element(node), kAXRoleAttribute);
        if ([nodeRole isEqual:@"AXWindow"]) return ax_equal(node, window) && (!target.discord || hasWebArea);
        if ([nodeRole isEqual:@"AXWebArea"]) hasWebArea = YES;
        id parent = ax_attribute(ax_element(node), kAXParentAttribute);
        if (ax_equal(parent, node)) break;
        node = parent;
    }
    return NO;
}

static BOOL window_title_matches(DraftTarget *target, id window)
{
    return !target.title || [ax_attribute(ax_element(window), kAXTitleAttribute) isEqual:target.title];
}

static NSString *observe(DraftTarget *target, NSMutableDictionary *report)
{
    if (!front_app_matches(target)) return @"app_mismatch";
    CGRect windowBounds;
    if (!target_window(target, &windowBounds)) return @"window_mismatch";
    if (!AXIsProcessTrusted()) return @"ax_untrusted";
    id rootObject = CFBridgingRelease(AXUIElementCreateApplication(target.pid));
    AXUIElementRef root = ax_element(rootObject);
    if (!root || AXUIElementSetMessagingTimeout(root, 0.35f) != kAXErrorSuccess) return @"ax_failed";
    id window = ax_attribute(root, kAXFocusedWindowAttribute);
    if (!ax_element(window)) return @"ax_focused_window_unavailable";
    if (!window_title_matches(target, window)) return @"window_title_mismatch";
    id editor = ax_attribute(root, kAXFocusedUIElementAttribute);
    if (!ax_element(editor)) return @"ax_focus_unavailable";
    if (!editor_matches(target, editor, window)) return @"focused_editor_mismatch";
    report[@"found"] = @YES;
    AXUIElementRef element = ax_element(editor);
    if (!ax_true(element, kAXFocusedAttribute)) return @"editor_not_focused";
    report[@"focused"] = @YES;
    if (!ax_true(element, kAXEnabledAttribute)) return @"editor_not_enabled";
    if ((target.editor && !ax_equal(target.editor, editor)) ||
        (target.window && !ax_equal(target.window, window))) return @"ax_target_changed";

    CGPoint origin;
    CGSize size;
    if (ax_value(ax_attribute(element, kAXPositionAttribute), kAXValueCGPointType, &origin) &&
        ax_value(ax_attribute(element, kAXSizeAttribute), kAXValueCGSizeType, &size) &&
        isfinite(origin.x) && isfinite(origin.y) && isfinite(size.width) && isfinite(size.height) &&
        size.width > 0 && size.height > 0) {
        CGRect bounds = {origin, size};
        if (!CGRectIntersectsRect(windowBounds, bounds)) return @"editor_outside_window";
        report[@"bounds"] = @{@"x": @(origin.x), @"y": @(origin.y), @"width": @(size.width), @"height": @(size.height)};
    }

    id value = ax_attribute(element, kAXValueAttribute);
    CFRange caret;
    if (![value isKindOfClass:NSString.class] ||
        !ax_value(ax_attribute(element, kAXSelectedTextRangeAttribute), kAXValueCFRangeType, &caret) ||
        caret.location < 0 || caret.length < 0 || (NSUInteger)caret.location > [value length] ||
        (NSUInteger)caret.length > [value length] - (NSUInteger)caret.location) return @"ax_value_or_caret_unavailable";

    // Exact raw shapes only. A Discord empty string has no evidence in this profile.
    BOOL emptyValue = target.discord ? [value isEqual:@"\uFEFF\n"] : [value isEqual:@""];
    if (target.discord && [value length] == 0) return @"unapproved_empty_shape";
    BOOL empty = emptyValue && caret.location == (target.discord ? 1 : 0) && caret.length == 0;
    report[@"empty"] = @(empty);
    report[@"caret"] = @(caret.location);
    report[@"selectionLength"] = @(caret.length);
#ifdef OPENDESK_DRAFT_INSPECT_ONLY
    report[@"value"] = value;
    CFRange observedMarkedRange;
    if (ax_value(ax_attribute(element, (__bridge CFStringRef)NSAccessibilityTextInputMarkedRangeAttribute),
                 kAXValueCFRangeType, &observedMarkedRange) && observedMarkedRange.location >= 0 &&
        observedMarkedRange.length > 0) {
        report[@"markedRange"] = @[@(observedMarkedRange.location), @(observedMarkedRange.length)];
    }
#endif
    report[@"matchesFinal"] = @([value isEqual:FinalDraft] && caret.location == (CFIndex)FinalDraft.length && !caret.length);

    if (target.prefix) {
        BOOL prefixMatches = target.prefix.length
            ? [value isEqual:target.prefix] && caret.location == (CFIndex)target.prefix.length && !caret.length
            : empty;
        BOOL localPreedit = NO;
        if (!target.discord && target.preedit.length && (!target.prefix.length || [value hasPrefix:target.prefix])) {
            NSString *marked = [[value substringFromIndex:target.prefix.length] stringByReplacingOccurrencesOfString:@" " withString:@""];
            CFRange range;
            localPreedit = [marked isEqual:target.preedit] && caret.location == (CFIndex)[value length] && !caret.length &&
                ax_value(ax_attribute(element, (__bridge CFStringRef)NSAccessibilityTextInputMarkedRangeAttribute),
                         kAXValueCFRangeType, &range) && range.location == (CFIndex)target.prefix.length &&
                range.length == (CFIndex)([value length] - target.prefix.length);
        }
        if (!target.discord && target.preedit.length) prefixMatches = NO;
        if (!prefixMatches && !localPreedit) {
            // Observe composition metadata only. A marked range never relaxes the raw-value gate.
            CFRange marked;
            BOOL hasMarkedRange = ax_value(ax_attribute(element, (__bridge CFStringRef)NSAccessibilityTextInputMarkedRangeAttribute), kAXValueCFRangeType, &marked) &&
                marked.location >= 0 && marked.length > 0;
            report[@"markedRangeObserved"] = @(hasMarkedRange ||
                ax_attribute(element, CFSTR("AXTextInputMarkedTextMarkerRange")) != nil);
            if (emptyValue) return @"unexpected_caret";
            return target.prefix.length ? @"unexpected_prefix_or_caret" : @"nonempty_draft";
        }
    }

    // Verify identity and focus again after reading the editor, then check the input state.
    if (!front_app_matches(target) || !target_window(target, &windowBounds) ||
        !ax_equal(ax_attribute(root, kAXFocusedWindowAttribute), window) ||
        !window_title_matches(target, window) ||
        !ax_equal(ax_attribute(root, kAXFocusedUIElementAttribute), editor) ||
        !ax_true(element, kAXFocusedAttribute) || !ax_true(element, kAXEnabledAttribute)) return @"ax_target_changed";
    NSString *source = input_source();
    report[@"inputSource"] = source ?: NSNull.null;
    BOOL clear = modifiers_clear();
    report[@"modifiersClear"] = clear ? @YES : @NO;
    if (!target.prefix) {
        if (empty) return @"empty";
        return emptyValue ? @"unexpected_caret" : @"nonempty_draft";
    }
    if (![source isEqualToString:target.discord ? PinyinSource : FixturePinyinSource]) return @"input_source_mismatch";
    if (!clear) return @"modifiers_active";
    target.editor = editor;
    target.window = window;
    return nil;
}

static NSMutableDictionary *new_report(void)
{
    return [@{@"inputSource": input_source() ?: NSNull.null, @"found": @NO, @"focused": @NO,
              @"empty": NSNull.null, @"caret": NSNull.null, @"bounds": NSNull.null} mutableCopy];
}

static BOOL print_report(NSDictionary *report, FILE *stream)
{
    NSData *data = [NSJSONSerialization dataWithJSONObject:report options:NSJSONWritingSortedKeys error:NULL];
    return data && fwrite(data.bytes, 1, data.length, stream) == data.length && fputc('\n', stream) != EOF;
}

#ifndef OPENDESK_DRAFT_INSPECT_ONLY
static bool key_guard(void *context, size_t index)
{
    @autoreleasepool {
        DraftTarget *target = (__bridge DraftTarget *)context;
        target.preedit = target.committing ? target.spelling : [target.spelling substringToIndex:index];
        NSMutableDictionary *report = new_report();
        NSString *reason = observe(target, report);
        if (!reason) return true;
        report[@"reason"] = reason;
        print_report(report, stderr);
        return false;
    }
}

#endif

static uint32_t positive_id(const char *text, uint32_t limit)
{
    if (!*text) return 0;
    uint64_t value = 0;
    for (const char *p = text; *p; ++p) {
        if (*p < '0' || *p > '9') return 0;
        value = value * 10 + (unsigned)(*p - '0');
        if (value > limit) return 0;
    }
    return (uint32_t)value;
}

static void usage(FILE *stream)
{
#ifdef OPENDESK_DRAFT_INSPECT_ONLY
    fputs("draft-hid inspect PID CGWINDOWID fixture\n", stream);
#else
    fputs("draft-hid info\n"
          "draft-hid inspect|nihao|space1|comma|zuijin|space2|zenyang|space3 PID CGWINDOWID fixture|discord\n"
          "Input requires an exact focused-window title in OPENDESK_DRAFT_WINDOW_TITLE.\n", stream);
#endif
}

int main(int argc, char **argv)
{
    @autoreleasepool {
        if (argc == 2 && !strcmp(argv[1], "--help")) { usage(stdout); return 0; }
#ifndef OPENDESK_DRAFT_INSPECT_ONLY
        if (argc == 2 && !strcmp(argv[1], "info")) {
            setvbuf(stdout, NULL, _IONBF, 0);
            return draft_vendor_run("info", NULL, NULL);
        }
#endif
        if (argc != 5) { usage(stderr); return Usage; }
        NSString *command = [NSString stringWithUTF8String:argv[1]];
        BOOL inspect = [command isEqualToString:@"inspect"];
        NSDictionary *prefixes = @{@"nihao": @"", @"space1": @"", @"comma": @"你好",
            @"zuijin": @"你好，", @"space2": @"你好，", @"zenyang": @"你好，最近", @"space3": @"你好，最近"};
        NSString *prefix = command ? prefixes[command] : nil;
        pid_t pid = (pid_t)positive_id(argv[2], INT32_MAX);
        CGWindowID windowID = positive_id(argv[3], UINT32_MAX);
        BOOL discord = !strcmp(argv[4], "discord");
#ifdef OPENDESK_DRAFT_INSPECT_ONLY
        if (!inspect || discord) { usage(stderr); return Usage; }
#endif
        if ((!inspect && !prefix) || !pid || !windowID || (!discord && strcmp(argv[4], "fixture"))) {
            usage(stderr);
            return Usage;
        }
        DraftTarget *target = [DraftTarget new];
        target.pid = pid;
        target.windowID = windowID;
        target.discord = discord;
        target.prefix = prefix;
#ifdef OPENDESK_DRAFT_INSPECT_ONLY
        target.title = @"OpenDesk ESP32 Draft Fixture";
#endif
        target.spelling = (@{@"nihao": @"nihao", @"space1": @"nihao", @"zuijin": @"zuijin",
            @"space2": @"zuijin", @"zenyang": @"zenyang", @"space3": @"zenyang"})[command];
        target.committing = [command hasPrefix:@"space"];
        if (inspect) {
            NSMutableDictionary *report = new_report();
            NSString *reason = observe(target, report);
            report[@"reason"] = reason;
            if (!print_report(report, stdout)) return Setup;
            return [@[@"empty", @"nonempty_draft", @"unexpected_caret"] containsObject:reason] ? 0 : Rejected;
        }
#ifdef OPENDESK_DRAFT_INSPECT_ONLY
        return Usage;
#else
        const char *title = getenv("OPENDESK_DRAFT_WINDOW_TITLE");
        if (title) target.title = [NSString stringWithUTF8String:title];
        if (!target.title.length) {
            fputs("Input requires OPENDESK_DRAFT_WINDOW_TITLE.\n", stderr);
            return Usage;
        }
        if (!key_guard((__bridge void *)target, 0)) return Rejected;
        setvbuf(stdout, NULL, _IONBF, 0);
        return draft_vendor_run(argv[1], key_guard, (__bridge void *)target);
#endif
    }
}
