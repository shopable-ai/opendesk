#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#include <mach/mach_time.h>

@interface DraftEditor : NSTextView
@property(nonatomic) NSUInteger markCalls;
@property(nonatomic) NSUInteger insertCalls;
@property(nonatomic) NSUInteger enterEvents;
@property(nonatomic, strong) NSMutableArray<NSDictionary *> *submitEvents;
@property(nonatomic, copy) void (^onStateChanged)(void);
@property(nonatomic, copy) void (^onMarkedText)(void);
@end

@implementation DraftEditor
- (BOOL)isAccessibilityEnabled { return self.isEditable; }
- (void)keyDown:(NSEvent *)event {
    if (event.keyCode == kVK_Return || event.keyCode == kVK_ANSI_KeypadEnter) {
        self.enterEvents++;
        if (self.onStateChanged) self.onStateChanged();
        return;
    }
    [super keyDown:event];
}
- (void)attemptLocalSubmit:(id)sender {
    (void)sender;
    if (!self.submitEvents) self.submitEvents = [NSMutableArray array];
    [self.submitEvents addObject:@{ @"number": @(self.submitEvents.count + 1),
        @"machAbsoluteTicks": @(mach_absolute_time()), @"control": @"local_submit_button" }];
    if (self.onStateChanged) self.onStateChanged();
}
- (NSArray *)submissionEvents { return [self.submitEvents copy] ?: @[]; }
- (void)setMarkedText:(id)string selectedRange:(NSRange)selection replacementRange:(NSRange)replacement {
    self.markCalls++;
    [super setMarkedText:string selectedRange:selection replacementRange:replacement];
    if (self.onMarkedText) self.onMarkedText();
}
- (void)insertText:(id)string replacementRange:(NSRange)replacement {
    self.insertCalls++;
    [super insertText:string replacementRange:replacement];
}
@end

@interface DraftFixture : NSObject <NSApplicationDelegate, NSTextViewDelegate, NSWindowDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) DraftEditor *editor;
@property(nonatomic, copy) NSString *receipt;
@property(nonatomic) NSUInteger changes;
@property(nonatomic) BOOL seeded;
@property(nonatomic) BOOL sameProcessFocusTest;
@property(nonatomic, copy) NSString *change;
@property(nonatomic, strong) NSWindow *competingWindow;
@property(nonatomic, strong) DraftEditor *competingEditor;
@end

@implementation DraftFixture

- (void)addSubmitButton:(DraftEditor *)editor toWindow:(NSWindow *)window {
    NSButton *button = [NSButton buttonWithTitle:@"模拟提交（仅计数）" target:editor action:@selector(attemptLocalSubmit:)];
    button.frame = NSMakeRect(34, 7, 176, 28);
    [window.contentView addSubview:button];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    (void)notification;
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 600, 260)
                                              styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                                backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"OpenDesk ESP32 Draft Fixture";
    self.window.delegate = self;
    [self.window center];
    NSView *content = self.window.contentView;
    NSTextField *heading = [NSTextField labelWithString:@"USB HID 中文草稿对照窗"];
    heading.font = [NSFont boldSystemFontOfSize:23];
    heading.frame = NSMakeRect(34, 194, 530, 38);
    [content addSubview:heading];
    NSTextField *label = [NSTextField labelWithString:@"本地测试 · 草稿输入框"];
    label.frame = NSMakeRect(34, 143, 530, 24);
    [content addSubview:label];

    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(34, 40, 532, 94)];
    scroll.borderType = NSBezelBorder;
    self.editor = [[DraftEditor alloc] initWithFrame:scroll.contentView.bounds];
    self.editor.font = [NSFont systemFontOfSize:22];
    self.editor.richText = NO;
    self.editor.automaticQuoteSubstitutionEnabled = NO;
    self.editor.automaticTextReplacementEnabled = NO;
    self.editor.textContainerInset = NSMakeSize(10, 12);
    self.editor.accessibilityIdentifier = @"fixture.draft.editor";
    self.editor.accessibilityLabel = @"草稿输入框";
    self.editor.delegate = self;
    __weak DraftFixture *fixture = self;
    self.editor.onMarkedText = ^{ [fixture writeState]; };
    self.editor.onStateChanged = ^{ [fixture writeState]; };
    if (self.seeded) self.editor.string = @"预留草稿";
    [self.editor setSelectedRange:NSMakeRange(self.editor.string.length, 0)];
    scroll.documentView = self.editor;
    [content addSubview:scroll];
    [self addSubmitButton:self.editor toWindow:self.window];
    [self.window makeKeyAndOrderFront:nil];
    [self.window makeFirstResponder:self.editor];
    [NSApp activateIgnoringOtherApps:YES];
    [self.editor.inputContext activate];
    [self writeState];
    if (self.sameProcessFocusTest || self.change) {
        [NSTimer scheduledTimerWithTimeInterval:0.025 target:self selector:@selector(switchWindow:)
                                       userInfo:nil repeats:YES];
    }
}

- (void)switchWindow:(NSTimer *)timer {
    NSString *directory = self.receipt.stringByDeletingLastPathComponent;
    if (self.competingWindow) {
        NSString *checked = self.change ? @"change-checked.json" : @"focus-checked.json";
        if (![NSFileManager.defaultManager fileExistsAtPath:[directory stringByAppendingPathComponent:checked]]) return;
        [timer invalidate];
        [self writeState];
        [self writeCompetingState:[directory stringByAppendingPathComponent:self.change ? @"change-final.json" : @"focus-final.json"]];
        return;
    }
    NSString *requestName = self.change ? @"change-request.json" : @"focus-request.json";
    NSData *data = [NSData dataWithContentsOfFile:[directory stringByAppendingPathComponent:requestName]];
    if (!data) return;
    id request = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    if (![request isKindOfClass:NSDictionary.class] ||
        ![request[@"pid"] isEqual:@(NSProcessInfo.processInfo.processIdentifier)] ||
        ![request[@"windowID"] isEqual:@(self.window.windowNumber)]) return;
    if (self.change && (![request[@"change"] isEqual:self.change] || ![request[@"keysCompleted"] isEqual:@6] ||
        ![self.editor.string isEqual:@"你好"] ||
        !self.window.isKeyWindow || self.window.firstResponder != self.editor || self.editor.hasMarkedText ||
        !NSEqualRanges(self.editor.selectedRange, NSMakeRange(self.editor.string.length, 0)))) return;

    self.competingWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 360, 180)
                                                       styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
    self.competingWindow.title = @"OpenDesk ESP32 Draft Guard Fixture";
    self.competingWindow.delegate = self;
    [self.competingWindow center];
    self.competingEditor = [[DraftEditor alloc] initWithFrame:NSMakeRect(34, 44, 292, 112)];
    self.competingEditor.font = [NSFont systemFontOfSize:22];
    self.competingEditor.accessibilityIdentifier = self.editor.accessibilityIdentifier;
    self.competingEditor.string = @"预留草稿";
    [self.competingEditor setSelectedRange:NSMakeRange(self.competingEditor.string.length, 0)];
    [self.competingWindow.contentView addSubview:self.competingEditor];
    [self addSubmitButton:self.competingEditor toWindow:self.competingWindow];
    if (self.change) {
        [self.competingWindow orderBack:nil];
        if ([self.change isEqualToString:@"selection"]) {
            [self.editor setSelectedRange:NSMakeRange(0, 1)];
        } else if ([self.change isEqualToString:@"composition"]) {
            NSRange last = NSMakeRange(self.editor.string.length - 1, 1);
            [self.editor setMarkedText:[self.editor.string substringWithRange:last]
                        selectedRange:NSMakeRange(1, 0) replacementRange:last];
        }
        [self writeState];
        [self writeCompetingState:[directory stringByAppendingPathComponent:@"change-staged.json"]];
        return;
    }
    [self.competingWindow makeKeyAndOrderFront:nil];
    if (![self.competingWindow makeFirstResponder:self.competingEditor] || !self.competingWindow.isKeyWindow) return;
    [self writeCompetingState:[directory stringByAppendingPathComponent:@"focus-ready.json"]];
}

- (void)writeCompetingState:(NSString *)path {
    NSRange selection = self.competingEditor.selectedRange;
    NSDictionary *identity = @{@"pid": @(NSProcessInfo.processInfo.processIdentifier),
        @"windowID": @(self.competingWindow.windowNumber), @"title": self.competingWindow.title,
        @"value": self.competingEditor.string, @"selection": @[@(selection.location), @(selection.length)],
        @"markedText": @(self.competingEditor.hasMarkedText), @"enterEvents": @(self.competingEditor.enterEvents),
        @"submitAttempts": @(self.competingEditor.submitEvents.count), @"submissionEvents": self.competingEditor.submissionEvents,
        @"focused": self.competingWindow.isKeyWindow && self.competingWindow.firstResponder == self.competingEditor ? @YES : @NO};
    NSData *ready = [NSJSONSerialization dataWithJSONObject:identity options:0 error:NULL];
    [ready writeToFile:path atomically:YES];
    [self writeVisualState:self.competingWindow];
}

- (void)textDidChange:(NSNotification *)notification {
    (void)notification;
    self.changes++;
    [self writeState];
    // AppKit can deliver the change callback before updating its marked range.
    dispatch_async(dispatch_get_main_queue(), ^{ [self writeState]; });
}

- (void)textViewDidChangeSelection:(NSNotification *)notification {
    (void)notification;
    [self writeState];
}

- (void)writeState {
    NSRange selection = self.editor.selectedRange;
    NSRange marked = self.editor.markedRange;
    NSDictionary *state = @{
        @"pid": @(NSProcessInfo.processInfo.processIdentifier), @"windowID": @(self.window.windowNumber),
        @"editorValue": self.editor.string, @"selection": @[@(selection.location), @(selection.length)],
        @"markedText": @(self.editor.hasMarkedText), @"markedRange": @[@(marked.location), @(marked.length)],
        @"changes": @(self.changes), @"editable": @(self.editor.isEditable),
        @"enterEvents": @(self.editor.enterEvents), @"submitAttempts": @(self.editor.submitEvents.count),
        @"submissionEvents": self.editor.submissionEvents,
        @"setMarkedTextCalls": @(self.editor.markCalls), @"insertTextCalls": @(self.editor.insertCalls),
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:state options:NSJSONWritingPrettyPrinted error:NULL];
    if (![data writeToFile:self.receipt atomically:YES]) {
        fputs("Cannot write local fixture state\n", stderr);
        [NSApp terminate:nil];
    }
    [self writeVisualState:self.window];
}

- (void)windowDidBecomeKey:(NSNotification *)notification {
    [self writeVisualState:notification.object];
}

- (void)windowDidResignKey:(NSNotification *)notification {
    [self writeVisualState:notification.object];
}

- (void)writeVisualState:(NSWindow *)window {
    BOOL primary = window == self.window;
    DraftEditor *editor = primary ? self.editor : self.competingEditor;
    NSString *name = primary ? [self.receipt.lastPathComponent.stringByDeletingPathExtension
                                stringByAppendingString:@"-visual.json"] : @"second-visual.json";
    CGRect frame = window.frame;
    CGRect editorRect = primary ? [editor convertRect:editor.visibleRect toView:nil]
                                : [editor.superview convertRect:editor.frame toView:nil];
    CGRect composer = [window convertRectToScreen:editorRect];
    CGFloat screenTop = NSMaxY(NSScreen.screens.firstObject.frame);
    NSDictionary *state = @{@"pid": @(NSProcessInfo.processInfo.processIdentifier),
        @"windowID": @(window.windowNumber), @"title": window.title,
        @"focused": @(window.isKeyWindow && window.firstResponder == editor),
        @"windowBounds": @[@(frame.origin.x), @(screenTop - NSMaxY(frame)), @(frame.size.width), @(frame.size.height)],
        @"editorBounds": @[@(composer.origin.x), @(screenTop - NSMaxY(composer)), @(composer.size.width), @(composer.size.height)]};
    NSData *data = [NSJSONSerialization dataWithJSONObject:state options:0 error:NULL];
    [data writeToFile:[self.receipt.stringByDeletingLastPathComponent stringByAppendingPathComponent:name] atomically:YES];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    (void)sender;
    return YES;
}

@end

static int selectSource(const char *expected, const char *replacement) {
    NSString *from = [NSString stringWithUTF8String:expected];
    NSString *to = [NSString stringWithUTF8String:replacement];
    NSString *pinyin = @"com.apple.inputmethod.SCIM.ITABC";
    NSString *abc = @"com.apple.keylayout.ABC";
    if (!(([from isEqual:pinyin] && [to isEqual:abc]) || ([from isEqual:abc] && [to isEqual:pinyin]))) return 2;
    TISInputSourceRef current = TISCopyCurrentKeyboardInputSource();
    NSString *currentID = current ? (__bridge NSString *)TISGetInputSourceProperty(current, kTISPropertyInputSourceID) : nil;
    BOOL matches = [currentID isEqual:from];
    if (current) CFRelease(current);
    if (!matches) return 3;
    NSDictionary *filter = @{(__bridge NSString *)kTISPropertyInputSourceID: to,
        (__bridge NSString *)kTISPropertyInputSourceIsEnabled: @YES,
        (__bridge NSString *)kTISPropertyInputSourceIsSelectCapable: @YES};
    CFArrayRef sources = TISCreateInputSourceList((__bridge CFDictionaryRef)filter, false);
    OSStatus status = paramErr;
    if (sources && CFArrayGetCount(sources) == 1) {
        status = TISSelectInputSource((TISInputSourceRef)CFArrayGetValueAtIndex(sources, 0));
    }
    if (sources) CFRelease(sources);
    return status == noErr ? 0 : 4;
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc == 4 && !strcmp(argv[1], "--compare-and-select-source")) return selectSource(argv[2], argv[3]);
        if (argc < 2 || argc > 3) return 2;
        BOOL seeded = argc == 3 && !strcmp(argv[2], "--seeded");
        BOOL focusTest = argc == 3 && !strcmp(argv[2], "--same-process-focus-loss");
        NSString *change = argc == 3 && !strncmp(argv[2], "--change=", 9)
            ? [NSString stringWithUTF8String:argv[2] + 9] : nil;
        if (argc == 3 && !seeded && !focusTest &&
            ![@[@"selection", @"input-source", @"composition"] containsObject:change ?: @""]) return 2;
        NSString *receipt = [NSString stringWithUTF8String:argv[1]];
        if (!receipt.isAbsolutePath) return 2;
        NSApplication *application = NSApplication.sharedApplication;
        [application setActivationPolicy:NSApplicationActivationPolicyRegular];
        DraftFixture *delegate = [DraftFixture new];
        delegate.receipt = receipt;
        delegate.seeded = seeded;
        delegate.sameProcessFocusTest = focusTest;
        delegate.change = change;
        application.delegate = delegate;
        [application run];
    }
    return 0;
}
