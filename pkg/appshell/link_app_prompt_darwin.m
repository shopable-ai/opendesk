#import <Cocoa/Cocoa.h>
#include "_cgo_export.h"

@interface ODLinkAppInput : NSTextField
@end

@implementation ODLinkAppInput
- (BOOL)performKeyEquivalent:(NSEvent *)event {
    NSText *editor = self.currentEditor;
    NSEventModifierFlags modifiers = event.modifierFlags &
        (NSEventModifierFlagCommand | NSEventModifierFlagOption | NSEventModifierFlagControl | NSEventModifierFlagShift);
    // A menu bar app may not have an Edit menu to route these shortcuts.
    if (editor && modifiers == NSEventModifierFlagCommand) {
        NSString *key = event.charactersIgnoringModifiers.lowercaseString;
        if ([key isEqualToString:@"v"]) { [editor paste:nil]; return YES; }
        if ([key isEqualToString:@"c"]) { [editor copy:nil]; return YES; }
        if ([key isEqualToString:@"x"]) { [editor cut:nil]; return YES; }
        if ([key isEqualToString:@"a"]) { [editor selectAll:nil]; return YES; }
    }
    return [super performKeyEquivalent:event];
}
@end

// Accessed only on the AppKit thread. The main queue serializes presentations.
static uintptr_t ODLinkAppModalToken;
static NSWindow *ODLinkAppModalWindow;

static NSView *ODLinkAppBody(NSString *body, CGFloat width, CGFloat maxHeight) {
    // Size the viewport using the same text layout that draws the source. A
    // long URL wraps within the alert; unusually tall details can be scrolled.
    NSTextView *text = [[[NSTextView alloc] initWithFrame:NSMakeRect(0, 0, width, 1)] autorelease];
    text.editable = NO;
    text.selectable = YES;
    text.richText = NO;
    text.drawsBackground = NO;
    text.textContainer.lineFragmentPadding = 0;
    text.textContainer.widthTracksTextView = YES;
    text.textContainer.heightTracksTextView = NO;
    text.textContainer.containerSize = NSMakeSize(width, CGFLOAT_MAX);
    text.verticallyResizable = YES;
    text.autoresizingMask = NSViewWidthSizable;
    text.string = body;
    text.font = [NSFont systemFontOfSize:NSFont.systemFontSize];
    text.textColor = NSColor.labelColor;
    [text.layoutManager ensureLayoutForTextContainer:text.textContainer];
    CGFloat height = ceil(NSHeight([text.layoutManager usedRectForTextContainer:text.textContainer]));
    [text setFrameSize:NSMakeSize(width, height)];
    if (height <= maxHeight) return text;

    NSScrollView *scroll = [[[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, width, maxHeight)] autorelease];
    scroll.drawsBackground = NO;
    scroll.hasVerticalScroller = YES;
    scroll.scrollerStyle = NSScrollerStyleLegacy;
    scroll.documentView = text;
    return scroll;
}

static void ODAppShellRunLinkAppPrompt(NSString *request, uintptr_t token) {
    NSDictionary *spec = [NSJSONSerialization JSONObjectWithData:[request dataUsingEncoding:NSUTF8StringEncoding]
        options:0 error:NULL];
    if (!spec || opendeskAppShellDarwinLinkAppCanceled(token)) {
        opendeskAppShellDarwinLinkAppResponse(token, NULL, 0, 0);
        return;
    }

    NSAlert *alert = [[[NSAlert alloc] init] autorelease];
    alert.messageText = spec[@"title"];
    if ([spec[@"defaultCancel"] boolValue]) {
        alert.informativeText = @"Scroll to review the package and extension fingerprints.";
    }
    NSString *accept = spec[@"accept"];
    NSButton *acceptButton = [alert addButtonWithTitle:accept.length ? accept : NSLocalizedString(@"OK", nil)];
    acceptButton.keyEquivalent = @"\r";
    NSString *cancel = spec[@"cancel"];
    NSButton *cancelButton = cancel.length ? [alert addButtonWithTitle:cancel] : nil;
    cancelButton.keyEquivalent = @"\033";

    NSRect workArea = NSScreen.mainScreen.visibleFrame;
    CGFloat width = MIN(440, MAX(240, NSWidth(workArea) - 120));
    CGFloat maxBodyHeight = MIN(250, MAX(84, NSHeight(workArea) / 2 - 90));
    NSView *accessory = [[[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, 0)] autorelease];
    ODLinkAppInput *input = nil;
    CGFloat height = 0;
    NSString *inputLabel = spec[@"inputLabel"];
    if (inputLabel.length) {
        input = [[[ODLinkAppInput alloc] initWithFrame:NSMakeRect(0, 0, width, 24)] autorelease];
        ((NSTextFieldCell *)input.cell).usesSingleLineMode = YES;
        input.cell.scrollable = YES;
        [input setAccessibilityLabel:inputLabel];
        input.target = acceptButton;
        input.action = @selector(performClick:);
        [accessory addSubview:input];

        NSTextField *label = [NSTextField wrappingLabelWithString:inputLabel];
        NSSize labelSize = [label.cell cellSizeForBounds:NSMakeRect(0, 0, width, CGFLOAT_MAX)];
        label.frame = NSMakeRect(0, 29, width, ceil(labelSize.height));
        [accessory addSubview:label];
        height = NSMaxY(label.frame);
    }
    NSString *body = spec[@"body"];
    if (body.length) {
        NSView *message = ODLinkAppBody(body, width, maxBodyHeight);
        NSRect frame = message.frame;
        frame.origin.y = height + (height > 0 ? 12 : 0);
        message.frame = frame;
        [accessory addSubview:message];
        height = NSMaxY(frame);
    }
    if (height > 0) {
        [accessory setFrameSize:NSMakeSize(width, height)];
        alert.accessoryView = accessory;
    }
    [alert layout];
    NSWindow *window = alert.window;
    if (cancelButton && [spec[@"defaultCancel"] boolValue]) {
        acceptButton.keyEquivalent = @"";
        window.defaultButtonCell = cancelButton.cell;
    }
    if (input) {
        window.initialFirstResponder = input;
        [window makeFirstResponder:input];
    }
    [NSApp activateIgnoringOtherApps:YES];
    ODLinkAppModalToken = token;
    ODLinkAppModalWindow = window;
    NSModalResponse response = NSModalResponseCancel;
    if (!opendeskAppShellDarwinLinkAppCanceled(token)) response = [alert runModal];
    ODLinkAppModalToken = 0;
    ODLinkAppModalWindow = nil;
    BOOL accepted = response == NSAlertFirstButtonReturn;
    NSString *value = accepted ? (input.currentEditor.string ?: input.stringValue) : nil;
    NSData *bytes = [value dataUsingEncoding:NSUTF8StringEncoding];
    if (window.isVisible) [window orderOut:nil];
    opendeskAppShellDarwinLinkAppResponse(token, (char *)bytes.bytes, (int)bytes.length, accepted);
}

void ODAppShellPresentLinkAppPrompt(const char *raw, uintptr_t token, int startup) {
    @autoreleasepool {
        NSString *request = [NSString stringWithUTF8String:raw];
        if (startup) {
            if (![NSThread isMainThread]) {
                opendeskAppShellDarwinLinkAppResponse(token, NULL, 0, 0);
                return;
            }
            [NSApplication sharedApplication];
            [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
            ODAppShellRunLinkAppPrompt(request, token);
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            @autoreleasepool {
                if (!NSApp.isRunning) {
                    opendeskAppShellDarwinLinkAppResponse(token, NULL, 0, 0);
                    return;
                }
                ODAppShellRunLinkAppPrompt(request, token);
            }
        });
    }
}

void ODAppShellCancelLinkAppPrompt(uintptr_t token) {
    // A main-queue block would be stuck behind the block running the alert.
    // Submit the dismissal to the run loop mode AppKit uses inside runModal.
    CFRunLoopRef main = CFRunLoopGetMain();
    CFRunLoopPerformBlock(main, (CFStringRef)NSModalPanelRunLoopMode, ^{
        if (ODLinkAppModalToken != token || NSApp.modalWindow != ODLinkAppModalWindow) return;
        [NSApp stopModalWithCode:NSModalResponseCancel];
        [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint
            modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0] atStart:NO];
    });
    CFRunLoopWakeUp(main);
}
