#import <Cocoa/Cocoa.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdatomic.h>
#include "native_darwin.h"

// Cancellation is visible before the main thread can service teardown. This
// fences ready/actions even when teardown wins before -run or during tracking.
static _Atomic(uint64_t) ODReopenCancelledGeneration;
static BOOL ODReopenCancelled(uint64_t generation) {
    return generation && atomic_load(&ODReopenCancelledGeneration) >= generation;
}

@interface ODAppShellApplicationDelegate : NSObject <NSApplicationDelegate>
@end

@implementation ODAppShellApplicationDelegate

- (BOOL)applicationShouldHandleReopen:(NSApplication *)application hasVisibleWindows:(BOOL)hasVisibleWindows {
    (void)application;
    (void)hasVisibleWindows;
    char action[] = "opendesk.open";
    char source[] = "finder-reopen";
    opendeskAppShellDarwinAction(action, source);
    return NO;
}

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)application {
    (void)application;
    char action[] = "opendesk.quit";
    char source[] = "os-quit";
    opendeskAppShellDarwinAction(action, source);
    return NSTerminateCancel;
}

- (void)application:(NSApplication *)application openFiles:(NSArray<NSString *> *)filenames {
    (void)application;
    for (NSString *filename in filenames) {
        if (![filename isKindOfClass:NSString.class] || !filename.length) continue;
        char *rawPath = strdup(filename.fileSystemRepresentation ?: "");
        if (!rawPath) continue;
        opendeskAppShellDarwinOpenDocument(rawPath);
        free(rawPath);
    }
    [NSApp replyToOpenOrPrint:NSApplicationDelegateReplySuccess];
}

- (BOOL)application:(NSApplication *)application openFile:(NSString *)filename {
    [self application:application openFiles:filename.length ? @[filename] : @[]];
    return YES;
}

- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)urls {
    (void)application;
    for (NSURL *url in urls) {
        if (![url isKindOfClass:NSURL.class] || !url.absoluteString.length) continue;
        char *rawURL = strdup(url.absoluteString.UTF8String ?: "");
        if (!rawURL) continue;
        opendeskAppShellDarwinOpenURL(rawURL);
        free(rawURL);
    }
}

@end

@interface ODAppShellReopenDelegate : NSObject <NSApplicationDelegate>
@property(nonatomic) uint64_t generation;
@end

@implementation ODAppShellReopenDelegate

- (BOOL)applicationShouldHandleReopen:(NSApplication *)application hasVisibleWindows:(BOOL)hasVisibleWindows {
    (void)hasVisibleWindows;
    if (application.delegate == self && self.generation && !ODReopenCancelled(self.generation)) {
        opendeskAppShellDarwinReopenEvent(self.generation, ODAppShellReopenRequested);
    }
    return NO;
}

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)application {
    if (application.delegate == self && self.generation && !ODReopenCancelled(self.generation)) {
        opendeskAppShellDarwinReopenEvent(self.generation, ODAppShellReopenQuitRequested);
    }
    // The Shell's existing quit path settles the execution and stops AppKit.
    return NSTerminateCancel;
}

@end

@interface ODFlowTrustDetailsController : NSObject
@property(nonatomic, copy) NSString *flowID;
@property(nonatomic, copy) NSString *publisher;
@property(nonatomic, copy) NSString *keyID;
@property(nonatomic, copy) NSString *fingerprint;
- (void)showSecurityDetails:(id)sender;
@end

@implementation ODFlowTrustDetailsController

- (void)showSecurityDetails:(id)sender {
    (void)sender;
    NSAlert *details = [NSAlert new];
    details.alertStyle = NSAlertStyleInformational;
    details.messageText = @"Security Details";
    details.informativeText = [NSString stringWithFormat:@"Package signature: Valid\nFlow ID: %@\nPublisher: %@\nSigning key: %@\nFingerprint:\n%@", self.flowID ?: @"unknown", self.publisher ?: @"unknown", self.keyID ?: @"unknown", self.fingerprint ?: @"unknown"];
    [details addButtonWithTitle:@"Done"];
    [details runModal];
}

@end

@interface ODPersonalMenuPanel : NSPanel
@end

@implementation ODPersonalMenuPanel
- (void)cancelOperation:(id)sender {
    (void)sender;
    [self close];
}
@end

@interface ODPersonalMenuPanelController : NSObject <NSWindowDelegate>
@property(nonatomic, retain) NSPanel *panel;
@property(nonatomic) uintptr_t token;
@property(nonatomic) int response;
- (void)choose:(NSButton *)sender;
@end

@implementation ODPersonalMenuPanelController
- (void)choose:(NSButton *)sender {
    self.response = (int)sender.tag;
    [self.panel close];
}

- (void)windowWillClose:(NSNotification *)notification {
    (void)notification;
    uintptr_t token = self.token;
    self.token = 0;
    if (token) opendeskAppShellDarwinPersonalMenuResponse(token, self.response);
}

- (void)dealloc {
    _panel.delegate = nil;
    [_panel release];
    [super dealloc];
}
@end

@interface ODAppShellStatusController : NSObject
@property(nonatomic, strong) NSStatusItem *statusItem;
@property(nonatomic, strong) NSMenu *menu;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSMenuItem *> *items;
@property(nonatomic, strong) id<NSApplicationDelegate> appDelegate;
@property(nonatomic, retain) id<NSApplicationDelegate> previousDelegate;
@property(nonatomic) NSApplicationActivationPolicy previousActivationPolicy;
@property(nonatomic) uint64_t reopenGeneration;
@property(nonatomic) BOOL reopenReady;
@property(nonatomic) BOOL promptActionsReady;
@property(nonatomic) uint64_t promptSequence;
@property(nonatomic, retain) ODPersonalMenuPanelController *personalMenuPanel;
- (void)menuPressed:(id)sender;
@end

static ODAppShellStatusController *ODAppShellController;

int ODAppShellMenuEditorHostActive(void) {
    return ODAppShellController.statusItem != nil;
}

static void ODSetError(char **target, NSString *message) {
    if (!target) return;
    const char *value = (message ?: @"unknown AppKit error").UTF8String;
    *target = strdup(value ?: "unknown AppKit error");
}

static BOOL ODOnMainThread(void (^block)(void)) {
    if (!block) return NO;
    if (NSThread.isMainThread) block();
    else dispatch_sync(dispatch_get_main_queue(), block);
    return YES;
}

void ODAppShellPresentPersonalMenuPanel(const char *panelJSON, uintptr_t token) {
    @autoreleasepool {
        NSString *request = [NSString stringWithUTF8String:panelJSON ?: ""];
        // Do not present from inside menu tracking or synchronously wait on a
        // response. The product can continue startup and quit with it visible.
        dispatch_async(dispatch_get_main_queue(), ^{
            @autoreleasepool {
                NSData *data = [request dataUsingEncoding:NSUTF8StringEncoding];
                NSDictionary *spec = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
                if (!ODAppShellController.statusItem || ![spec isKindOfClass:NSDictionary.class]) {
                    if (token) opendeskAppShellDarwinPersonalMenuResponse(token, -1);
                    return;
                }

                [ODAppShellController.personalMenuPanel.panel close];
                ODPersonalMenuPanelController *controller = [[[ODPersonalMenuPanelController alloc] init] autorelease];
                controller.token = token;
                controller.response = -1;
                ODAppShellController.personalMenuPanel = controller;

                NSRect workArea = NSScreen.mainScreen.visibleFrame;
                CGFloat width = MIN(540, NSWidth(workArea) - 32);
                CGFloat inset = 20;
                CGFloat contentWidth = width - 2 * inset;
                NSFont *font = [NSFont systemFontOfSize:NSFont.systemFontSize];
                NSString *body = spec[@"body"];
                NSRect bounds = [body boundingRectWithSize:NSMakeSize(contentWidth - 22, CGFLOAT_MAX)
                    options:NSStringDrawingUsesLineFragmentOrigin | NSStringDrawingUsesFontLeading
                    attributes:@{NSFontAttributeName: font}];
                NSArray<NSString *> *labels = spec[@"buttons"];
                // Stack buttons when a reduced work area cannot fit the row.
                NSMutableArray<NSButton *> *buttons = [NSMutableArray array];
                CGFloat rowWidth = 0;
                for (NSString *label in labels) {
                    NSButton *button = [NSButton buttonWithTitle:label target:controller action:@selector(choose:)];
                    button.bezelStyle = NSBezelStyleRounded;
                    button.tag = (NSInteger)buttons.count;
                    [button sizeToFit];
                    rowWidth += NSWidth(button.frame) + 8;
                    [buttons addObject:button];
                }
                BOOL stacked = rowWidth > contentWidth;
                CGFloat buttonArea = stacked ? 32 * buttons.count : 32;
                CGFloat textHeight = MIN(ceil(NSHeight(bounds)) + 14, NSHeight(workArea) - 104 - buttonArea);
                CGFloat height = 3 * inset + buttonArea + textHeight;
                NSPanel *panel = [[[ODPersonalMenuPanel alloc] initWithContentRect:NSMakeRect(0, 0, width, height)
                    styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                    backing:NSBackingStoreBuffered defer:NO] autorelease];
                panel.releasedWhenClosed = NO;
                panel.title = spec[@"title"];
                panel.delegate = controller;
                panel.hidesOnDeactivate = NO;
                controller.panel = panel;

                NSScrollView *scroll = [[[NSScrollView alloc] initWithFrame:
                    NSMakeRect(inset, height - inset - textHeight, contentWidth, textHeight)] autorelease];
                scroll.hasVerticalScroller = YES;
                scroll.autohidesScrollers = YES;
                NSSize viewport = scroll.contentSize;
                NSTextView *message = [[[NSTextView alloc] initWithFrame:NSMakeRect(0, 0, viewport.width, viewport.height)] autorelease];
                message.string = body;
                message.font = font;
                message.textColor = NSColor.labelColor;
                message.editable = NO;
                message.selectable = YES;
                message.drawsBackground = NO;
                message.verticallyResizable = YES;
                message.autoresizingMask = NSViewWidthSizable;
                message.textContainer.widthTracksTextView = YES;
                [message setAccessibilityLabel:panel.title];
                scroll.drawsBackground = NO;
                scroll.documentView = message;
                [panel.contentView addSubview:scroll];

                CGFloat x = width - inset;
                CGFloat y = inset + (stacked ? 32 * (buttons.count - 1) : 0);
                NSView *previous = nil;
                for (NSButton *button in buttons) {
                    CGFloat w = MIN(NSWidth(button.frame), contentWidth);
                    [button setFrame:NSMakeRect(x - w, y, w, 32)];
                    [panel.contentView addSubview:button];
                    if (previous) previous.nextKeyView = button;
                    previous = button;
                    if (stacked) y -= 32;
                    else x -= w + 8;
                }
                if (buttons.count) {
                    buttons.firstObject.keyEquivalent = @"\r";
                    panel.defaultButtonCell = (NSButtonCell *)buttons.firstObject.cell;
                    if (buttons.count > 1) buttons.lastObject.keyEquivalent = @"\e";
                    buttons.lastObject.nextKeyView = message;
                    message.nextKeyView = buttons.firstObject;
                    panel.initialFirstResponder = buttons.firstObject;
                }
                [panel center];
                [NSApp activateIgnoringOtherApps:YES];
                [panel makeKeyAndOrderFront:nil];
                [panel makeFirstResponder:buttons.firstObject];
            }
        });
    }
}

@implementation ODAppShellStatusController

- (void)emitItemID:(NSString *)itemID source:(NSString *)source {
    if (!itemID.length) return;
    char *rawItem = strdup(itemID.UTF8String ?: "");
    char *rawSource = strdup(source.UTF8String ?: "tray-menu");
    opendeskAppShellDarwinAction(rawItem, rawSource);
    free(rawItem);
    free(rawSource);
}

- (void)menuPressed:(NSMenuItem *)sender {
    NSString *itemID = [sender.representedObject isKindOfClass:NSString.class] ? sender.representedObject : @"";
    if (self.items[itemID] != sender) return;
    fprintf(stderr, "[APP_SHELL] action-id=%s stage=native-received\n", itemID.UTF8String ?: "");
    fflush(stderr);
    if (self.reopenGeneration) {
        if (ODAppShellController != self || ODReopenCancelled(self.reopenGeneration) || !self.reopenReady || !self.promptActionsReady || !sender.enabled) return;
        fprintf(stderr, "[PROMPT_MENU] generation=%llu sequence=%llu stage=native-ingress action=%s wallMs=%.3f monotonicMs=%.3f\n",
            (unsigned long long)self.reopenGeneration, (unsigned long long)++self.promptSequence,
            itemID.UTF8String ?: "", NSDate.date.timeIntervalSince1970 * 1000,
            NSProcessInfo.processInfo.systemUptime * 1000);
        fflush(stderr);
        char *rawItem = strdup(itemID.UTF8String ?: "");
        opendeskAppShellDarwinPromptAction(self.reopenGeneration, rawItem);
        free(rawItem);
        return;
    }
    [self emitItemID:itemID source:@"tray-menu"];
}

@end

static BOOL ODAddMenuEntries(ODAppShellStatusController *controller, NSMenu *menu, NSMutableDictionary *items, NSArray *entries, char **errorMessage) {
    for (id rawEntry in entries) {
        if (![rawEntry isKindOfClass:NSDictionary.class]) {
            ODSetError(errorMessage, @"tray menu entry is invalid");
            return NO;
        }
        NSDictionary *entry = (NSDictionary *)rawEntry;
        if ([entry[@"type"] isEqualToString:@"separator"]) {
            [menu addItem:NSMenuItem.separatorItem];
            continue;
        }
        NSString *label = [entry[@"label"] isKindOfClass:NSString.class] ? entry[@"label"] : @"";
        NSString *itemID = [entry[@"id"] isKindOfClass:NSString.class] ? entry[@"id"] : @"";
        BOOL enabled = entry[@"enabled"] ? [entry[@"enabled"] boolValue] : YES;
        BOOL hidden = entry[@"visible"] ? ![entry[@"visible"] boolValue] : NO;
        NSArray *children = [entry[@"children"] isKindOfClass:NSArray.class] ? entry[@"children"] : nil;
        NSMenuItem *item = [[[NSMenuItem alloc] initWithTitle:label action:NULL keyEquivalent:@""] autorelease];
        item.enabled = enabled;
        item.hidden = hidden;
        if (children != nil) {
            item.representedObject = @(!hidden);
            NSMenu *submenu = [[[NSMenu alloc] init] autorelease];
            submenu.autoenablesItems = NO;
            item.submenu = submenu;
            if (!ODAddMenuEntries(controller, submenu, items, children, errorMessage)) return NO;
        } else {
            item.target = controller;
            item.action = @selector(menuPressed:);
            item.representedObject = itemID;
        }
        [menu addItem:item];
        if (itemID.length) items[itemID] = item;
    }
    return YES;
}

static void ODClearMenuTargets(NSMenu *menu) {
    for (NSMenuItem *item in menu.itemArray) {
        item.target = nil;
        if (item.submenu != nil) ODClearMenuTargets(item.submenu);
    }
}

static BOOL ODRefreshMenuSeparators(NSMenu *menu) {
    BOOL hasVisibleItem = NO;
    NSMenuItem *pending = nil;
    for (NSMenuItem *item in menu.itemArray) {
        if (item.isSeparatorItem) {
            item.hidden = YES;
            if (hasVisibleItem && !pending) pending = item;
        } else {
            if (item.submenu) {
                BOOL hasChildren = ODRefreshMenuSeparators(item.submenu);
                item.hidden = ![item.representedObject boolValue] || !hasChildren;
            }
            if (item.isHidden) continue;
            if (pending) pending.hidden = NO;
            pending = nil;
            hasVisibleItem = YES;
        }
    }
    return hasVisibleItem;
}

static BOOL ODInstallMenu(ODAppShellStatusController *controller, const char *menuJSON, char **errorMessage) {
    NSData *data = menuJSON ? [[NSString stringWithUTF8String:menuJSON] dataUsingEncoding:NSUTF8StringEncoding] : nil;
    NSError *jsonError = nil;
    id decoded = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:&jsonError] : nil;
    if (![decoded isKindOfClass:NSArray.class]) {
        ODSetError(errorMessage, jsonError.localizedDescription ?: @"tray menu JSON is invalid");
        return NO;
    }
    NSMenu *menu = [[[NSMenu alloc] init] autorelease];
    menu.autoenablesItems = NO;
    NSMutableDictionary *items = [NSMutableDictionary dictionary];
    if (!ODAddMenuEntries(controller, menu, items, decoded, errorMessage)) return NO;
    ODRefreshMenuSeparators(menu);
    ODClearMenuTargets(controller.menu);
    [controller.menu cancelTracking];
    controller.items = items;
    controller.menu = menu;
    controller.statusItem.menu = menu;
    return YES;
}

static NSImage *ODLoadTrayImage(const char *iconPath, int iconTemplate, char **errorMessage) {
    NSString *path = iconPath ? [NSString stringWithUTF8String:iconPath] : @"";
    NSImage *image = [[[NSImage alloc] initWithContentsOfFile:path] autorelease];
    if (!image) {
        ODSetError(errorMessage, [NSString stringWithFormat:@"cannot load menu bar icon at %@", path]);
        return nil;
    }
    image.template = iconTemplate != 0;
    // Normalize Retina-sized assets to the point size used for the status item.
    image.size = NSMakeSize(18.0, 18.0);
    return image;
}

static void ODSetTrayTooltip(NSStatusBarButton *button, NSString *tooltip) {
    button.toolTip = tooltip.length ? tooltip : nil;
    [button setAccessibilityLabel:button.toolTip];
}

int ODAppShellStart(const char *iconPath, int iconTemplate, const char *tooltip, const char *menuJSON, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        @autoreleasepool {
            if (ODAppShellController) {
                ODSetError(errorMessage, @"an App Shell status item is already active");
                return;
            }
            // NSStatusBar touches WindowServer state and requires NSApplication to
            // have established the process connection first. This must happen on
            // the primordial main thread before creating the status item.
            [NSApplication sharedApplication];
            [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
            NSImage *image = ODLoadTrayImage(iconPath, iconTemplate, errorMessage);
            if (!image) return;
            ODAppShellStatusController *controller = [ODAppShellStatusController new];
            if (!ODInstallMenu(controller, menuJSON, errorMessage)) {
                [controller release];
                return;
            }
            controller.appDelegate = [ODAppShellApplicationDelegate new];
            [NSApp setDelegate:controller.appDelegate];
            controller.statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSSquareStatusItemLength];
            controller.statusItem.button.image = image;
            controller.statusItem.button.imageScaling = NSImageScaleProportionallyDown;
            ODSetTrayTooltip(controller.statusItem.button, tooltip ? [NSString stringWithUTF8String:tooltip] : nil);
            controller.statusItem.menu = controller.menu;

            ODAppShellController = controller;
            success = YES;
        }
    });
    return success ? 1 : 0;
}

// The verified standalone Prompt Shortcuts outer bundle owns the Dock entry.
// Generic shells and the separate UI host retain their agent policy.
static NSApplicationActivationPolicy ODReopenActivationPolicy(NSDictionary *info) {
    id agent = info[@"LSUIElement"];
    if (([info[@"CFBundleIdentifier"] isEqual:@"com.opendesk.prompt-shortcuts.dev"] ||
         [info[@"CFBundleIdentifier"] isEqual:@"com.opendesk.prompt-shortcuts.linked"]) &&
        [agent isKindOfClass:NSNumber.class] && ![agent boolValue]) {
        return NSApplicationActivationPolicyRegular;
    }
    return NSApplicationActivationPolicyAccessory;
}

static BOOL ODEnsureReopenActivationPolicy(NSApplication *application, NSApplicationActivationPolicy policy) {
    // AppKit can reject a redundant policy request. Registration depends on the
    // resulting policy, not on whether a transition was performed.
    if (application.activationPolicy != policy) [application setActivationPolicy:policy];
    return application.activationPolicy == policy;
}

static void ODRefreshPromptActions(ODAppShellStatusController *controller) {
    BOOL ready = controller.reopenReady && controller.promptActionsReady;
    for (NSMenuItem *item in controller.items.allValues) item.enabled = ready;
}

// A run-loop block also runs during native menu tracking. Never block the Go
// execution on dispatch_sync(main) while AppKit is tracking a menu.
void ODAppShellSetPromptActionsReady(uint64_t generation, int ready) {
    CFRunLoopRef loop = CFRunLoopGetMain();
    CFRunLoopPerformBlock(loop, (CFArrayRef)@[NSRunLoopCommonModes, NSEventTrackingRunLoopMode], ^{
        ODAppShellStatusController *controller = ODAppShellController;
        if (!generation || ODReopenCancelled(generation) || controller.reopenGeneration != generation) return;
        controller.promptActionsReady = ready != 0;
        ODRefreshPromptActions(controller);
    });
    CFRunLoopWakeUp(loop);
}

int ODAppShellInstallPromptMenu(uint64_t generation, const char *iconPath, char **errorMessage) {
    if (!NSThread.isMainThread || !generation || ODAppShellController.reopenGeneration != generation) {
        ODSetError(errorMessage, @"managed prompt menu requires its current AppKit generation");
        return 0;
    }
    @autoreleasepool {
        ODAppShellStatusController *controller = ODAppShellController;
        NSImage *image = ODLoadTrayImage(iconPath, 1, errorMessage);
        if (!image) return 0;
        const char *menuJSON = "[{\"id\":\"prompt-shortcuts.show\",\"label\":\"显示快捷栏\",\"enabled\":false},{\"id\":\"prompt-shortcuts.auto\",\"label\":\"恢复自动跟随\",\"enabled\":false},{\"type\":\"separator\"},{\"id\":\"opendesk.quit\",\"label\":\"退出提示词快捷栏\",\"enabled\":false}]";
        if (!ODInstallMenu(controller, menuJSON, errorMessage)) return 0;
        controller.statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSSquareStatusItemLength];
        if (!controller.statusItem.button) {
            ODClearMenuTargets(controller.menu);
            [NSStatusBar.systemStatusBar removeStatusItem:controller.statusItem];
            controller.statusItem = nil;
            controller.menu = nil;
            controller.items = nil;
            ODSetError(errorMessage, @"AppKit did not create the managed status button; Dock retained");
            return 0;
        }
        controller.statusItem.button.image = image;
        controller.statusItem.button.imageScaling = NSImageScaleProportionallyDown;
        ODSetTrayTooltip(controller.statusItem.button, @"提示词快捷栏");
        controller.statusItem.menu = controller.menu;
        fprintf(stderr, "[PROMPT_MENU] generation=%llu stage=registered\n", (unsigned long long)generation);
        fflush(stderr);
        return 1;
    }
}

static void ODNotifyReopenReady(uint64_t generation, NSApplication *application) {
    ODAppShellStatusController *controller = ODAppShellController;
    if (!generation || ODReopenCancelled(generation) || controller.reopenGeneration != generation || controller.reopenReady ||
        !application.running || application.delegate != controller.appDelegate) return;
    controller.reopenReady = YES;
    ODRefreshPromptActions(controller);
    opendeskAppShellDarwinReopenEvent(generation, ODAppShellReopenReady);
    // Launch Services delivers an open-application event on cold launch, not a
    // reopen event. Send the same explicit open after the loop becomes usable.
    // A quit/teardown caused by the ready callback must suppress this request.
    if (ODAppShellController.reopenGeneration == generation && application.running &&
        application.delegate == ODAppShellController.appDelegate) {
        opendeskAppShellDarwinReopenEvent(generation, ODAppShellReopenLaunched);
    }
}

int ODAppShellStartReopen(uint64_t generation, char **errorMessage) {
    if (!NSThread.isMainThread) {
        ODSetError(errorMessage, @"Finder reopen must start on the AppKit main thread");
        return 0;
    }
    @autoreleasepool {
        if (!generation || ODAppShellController) {
            ODSetError(errorMessage, @"cannot start a second App Shell lifecycle");
            return 0;
        }
        NSApplication *application = [NSApplication sharedApplication];
        if (!application || application.running) {
            ODSetError(errorMessage, @"cannot take ownership of the AppKit main loop");
            return 0;
        }
        NSApplicationActivationPolicy previousPolicy = application.activationPolicy;
        NSApplicationActivationPolicy policy = ODReopenActivationPolicy(NSBundle.mainBundle.infoDictionary);
        if (!ODEnsureReopenActivationPolicy(application, policy)) {
            ODSetError(errorMessage, [NSString stringWithFormat:@"cannot activate the AppKit reopen host (expected policy %ld, actual %ld)",
                (long)policy, (long)application.activationPolicy]);
            return 0;
        }
        id<NSApplicationDelegate> previous = [[application delegate] retain];
        ODAppShellReopenDelegate *delegate = [[ODAppShellReopenDelegate alloc] init];
        delegate.generation = generation;
        application.delegate = delegate;
        if (application.delegate != delegate) {
            [application setActivationPolicy:previousPolicy];
            [previous release];
            [delegate release];
            ODSetError(errorMessage, @"AppKit did not install the Finder reopen delegate");
            return 0;
        }
        ODAppShellStatusController *controller = [[ODAppShellStatusController alloc] init];
        controller.appDelegate = delegate;
        controller.previousDelegate = previous;
        controller.previousActivationPolicy = previousPolicy;
        controller.reopenGeneration = generation;
        ODAppShellController = controller;
        [delegate release];
        [previous release];
        return 1;
    }
}

int ODAppShellUpdateTray(const char *iconPath, int iconTemplate, const char *tooltip, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        @autoreleasepool {
            NSStatusBarButton *button = ODAppShellController.statusItem.button;
            if (!button) {
                ODSetError(errorMessage, @"the App Shell status item is no longer active");
                return;
            }
            NSString *text = tooltip ? [NSString stringWithUTF8String:tooltip] : nil;
            if (tooltip && !text) {
                ODSetError(errorMessage, @"tray tooltip is not valid UTF-8");
                return;
            }
            NSImage *image = iconPath ? ODLoadTrayImage(iconPath, iconTemplate, errorMessage) : nil;
            if (iconPath && !image) return;
            if (image) button.image = image;
            if (tooltip) ODSetTrayTooltip(button, text);
            success = YES;
        }
    });
    return success ? 1 : 0;
}

int ODAppShellReplaceMenu(const char *menuJSON, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        @autoreleasepool {
            if (!ODAppShellController.statusItem) {
                ODSetError(errorMessage, @"the App Shell status item is no longer active");
                return;
            }
            success = ODInstallMenu(ODAppShellController, menuJSON, errorMessage);
        }
    });
    return success ? 1 : 0;
}

int ODAppShellUpdateMenuItem(const char *itemID, const char *label, int hasLabel, int enabled, int hasEnabled, int visible, int hasVisible, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        NSString *identifier = itemID ? [NSString stringWithUTF8String:itemID] : @"";
        NSMenuItem *item = ODAppShellController.items[identifier];
        if (!item) {
            ODSetError(errorMessage, [NSString stringWithFormat:@"menu item %@ is not active", identifier]);
            return;
        }
        if (hasLabel) item.title = label ? [NSString stringWithUTF8String:label] : @"";
        if (hasEnabled) item.enabled = enabled != 0;
        if (hasVisible) {
            if (item.submenu) item.representedObject = @(visible != 0);
            else item.hidden = visible == 0;
            ODRefreshMenuSeparators(ODAppShellController.menu);
        }
        success = YES;
    });
    return success ? 1 : 0;
}

void ODAppShellActivate(void) {
    void (^activate)(void) = ^{ [NSApp activateIgnoringOtherApps:YES]; };
    if (NSThread.isMainThread) activate();
    else dispatch_async(dispatch_get_main_queue(), activate);
}

void ODAppShellActivateReopen(uint64_t generation) {
    void (^activate)(void) = ^{
        if (ODAppShellController.reopenGeneration == generation && NSApp.delegate == ODAppShellController.appDelegate) {
            [NSApp activateIgnoringOtherApps:YES];
        }
    };
    if (NSThread.isMainThread) activate();
    else dispatch_async(dispatch_get_main_queue(), activate);
}

// Main-thread-only token prevents a delayed cancel from closing a later dialog.
static unsigned long long ODBrowserDialogToken = 0;
static NSWindow *ODBrowserDialogWindow = nil;
static NSMutableSet<NSNumber *> *ODBrowserCancelledTokens;
void ODAppShellCancelBrowserPrompt(unsigned long long token) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!ODBrowserCancelledTokens) ODBrowserCancelledTokens = [NSMutableSet set];
        // Cancellation can reach the main queue before the prompt is presented.
        // Bound stale markers; tokens are unique and never reused.
        if (ODBrowserCancelledTokens.count >= 128) [ODBrowserCancelledTokens removeAllObjects];
        [ODBrowserCancelledTokens addObject:@(token)];
        if (ODBrowserDialogToken == token && ODBrowserDialogWindow) [NSApp abortModal];
    });
}

int ODAppShellBrowserPrompt(const char *requestJSON, char **responseJSON, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        @autoreleasepool {
            NSData *data = [[NSString stringWithUTF8String:requestJSON ?: ""] dataUsingEncoding:NSUTF8StringEncoding];
            NSDictionary *request = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if (![request isKindOfClass:NSDictionary.class]) { ODSetError(errorMessage, @"invalid Browser dialog"); return; }
            NSString *kind = request[@"kind"];
            ODBrowserDialogToken = [request[@"token"] unsignedLongLongValue];
            unsigned long long token = ODBrowserDialogToken;
        if ([ODBrowserCancelledTokens containsObject:@(token)]) {
            [ODBrowserCancelledTokens removeObject:@(token)];
            ODBrowserDialogToken = 0;
            NSData *cancelled = [NSJSONSerialization dataWithJSONObject:@{@"approved": @NO} options:0 error:nil];
            if (responseJSON) *responseJSON = strdup([[[NSString alloc] initWithData:cancelled encoding:NSUTF8StringEncoding] UTF8String]);
            success = responseJSON && *responseJSON;
            return;
        }
            NSNumber *deadline = request[@"deadlineMillis"];
            if (deadline && deadline.longLongValue > 0) {
                double seconds = deadline.doubleValue / 1000.0 - NSDate.date.timeIntervalSince1970;
                if (seconds <= 0) {
                    ODBrowserDialogToken = 0;
                    NSData *cancelled = [NSJSONSerialization dataWithJSONObject:@{@"approved": @NO} options:0 error:nil];
                    if (responseJSON) *responseJSON = strdup([[[NSString alloc] initWithData:cancelled encoding:NSUTF8StringEncoding] UTF8String]);
                    success = responseJSON && *responseJSON;
                    return;
                }
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(seconds * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                    if (ODBrowserDialogToken == token && ODBrowserDialogWindow) [NSApp abortModal];
                });
            }
            NSMutableDictionary *choice = [@{@"approved": @NO} mutableCopy];
            [NSApp activateIgnoringOtherApps:YES];
            NSAlert *alert = [[NSAlert alloc] init];
            alert.messageText = @"OpenDesk 浏览器连接";
            if ([kind isEqualToString:@"pair"]) {
                alert.alertStyle = NSAlertStyleWarning;
                alert.informativeText = [NSString stringWithFormat:@"开发版申请与本机配对。\n\n扩展 ID：%@\n渠道：开发版（来源未经签名验证）\n\n请核对浏览器设置中显示的 ID，仅在你刚刚点击配对时确认。任意网站也能发出此申请。确认只登记这个 ID，不授予文件、网站或运行权限；已有其他 Host 安装不会被覆盖。", request[@"extensionId"] ?: @""];
                [alert addButtonWithTitle:@"取消"]; [alert addButtonWithTitle:@"确认开发版配对"];
                ODBrowserDialogWindow = alert.window;
                choice[@"approved"] = @([alert runModal] == NSAlertSecondButtonReturn);
            } else if ([kind isEqualToString:@"add-project"]) {
                NSOpenPanel *panel = [NSOpenPanel openPanel];
                panel.title = @"选择要授权给浏览器的 JS 单文件";
                panel.canChooseFiles = YES; panel.canChooseDirectories = NO;
                panel.allowsMultipleSelection = NO; panel.allowedFileTypes = @[@"js", @"mjs"];
                ODBrowserDialogWindow = panel;
                if ([panel runModal] == NSModalResponseOK && panel.URL.isFileURL) {
                    alert.messageText = @"授权浏览器单文件";
                    alert.informativeText = [NSString stringWithFormat:@"%@\n\n仅授权此文件的读取。文件变化不会自动运行。网站权限和明确点击运行仍由浏览器分别确认。多文件/npm 项目继续使用高级 MCP。", panel.URL.path];
                    NSView *view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 390, 90)];
                    NSPopUpButton *runtime = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(0, 57, 390, 27) pullsDown:NO];
                    [runtime addItemsWithTitles:@[@"Controller · async main", @"Page · async main", @"Page · classic userscript"]];
                    NSTextField *label = [NSTextField labelWithString:@"网站 Origin（例如 http://127.0.0.1:43111）"];
                    label.frame = NSMakeRect(0, 32, 390, 20);
                    NSTextField *origin = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 2, 390, 25)];
                    origin.placeholderString = @"https://example.com";
                    [view addSubview:runtime]; [view addSubview:label]; [view addSubview:origin];
                    alert.accessoryView = view;
                    [alert addButtonWithTitle:@"取消"]; [alert addButtonWithTitle:@"授权此文件"];
                    ODBrowserDialogWindow = alert.window;
                    if ([alert runModal] == NSAlertSecondButtonReturn) {
                        choice[@"approved"] = @YES; choice[@"path"] = panel.URL.path;
                        choice[@"runtimeKind"] = runtime.indexOfSelectedItem == 0 ? @"controller" : @"page-userscript";
                        choice[@"entryFormat"] = runtime.indexOfSelectedItem == 2 ? @"classic-userscript" : @"async-main";
                        choice[@"siteOrigin"] = origin.stringValue;
                    }
                }
            } else if ([kind isEqualToString:@"revoke-project"]) {
                NSArray *projects = request[@"projects"] ?: @[];
                alert.messageText = @"撤销浏览器文件授权";
                alert.informativeText = projects.count ? @"选中的授权将立即移除。已有运行保留冻结源码，不会自动重放或停止。" : @"尚未授权任何文件。";
                NSPopUpButton *select = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(0, 0, 390, 28) pullsDown:NO];
                for (NSDictionary *project in projects) [select addItemWithTitle:[NSString stringWithFormat:@"%@ · %@", project[@"name"], project[@"bindingId"]]];
                if (projects.count) alert.accessoryView = select;
                [alert addButtonWithTitle:@"取消"];
                if (projects.count) [alert addButtonWithTitle:@"撤销选中文件"];
                ODBrowserDialogWindow = alert.window;
                if ([alert runModal] == NSAlertSecondButtonReturn && select.indexOfSelectedItem >= 0 && select.indexOfSelectedItem < projects.count) {
                    choice[@"approved"] = @YES; choice[@"bindingId"] = projects[select.indexOfSelectedItem][@"bindingId"];
                }
            } else if ([kind isEqualToString:@"status"]) {
                alert.informativeText = request[@"message"] ?: @"状态不可用";
                [alert addButtonWithTitle:@"好"]; ODBrowserDialogWindow = alert.window; [alert runModal];
            } else { ODSetError(errorMessage, @"unknown Browser dialog"); return; }
            NSData *response = [NSJSONSerialization dataWithJSONObject:choice options:0 error:nil];
            ODBrowserDialogWindow = nil; ODBrowserDialogToken = 0;
        [ODBrowserCancelledTokens removeObject:@(token)];
            NSString *json = [[NSString alloc] initWithData:response encoding:NSUTF8StringEncoding];
            if (responseJSON) *responseJSON = strdup(json.UTF8String ?: "{\"approved\":false}");
            success = responseJSON && *responseJSON;
        }
    });
    return success ? 1 : 0;
}

int ODAppShellPickFlowFiles(char **pathsJSON, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        @autoreleasepool {
            NSOpenPanel *panel = [NSOpenPanel openPanel];
            panel.canChooseFiles = YES;
            panel.canChooseDirectories = NO;
            panel.allowsMultipleSelection = YES;
            panel.allowedFileTypes = @[@"odflow", @"js", @"mjs"];
            NSInteger response = [panel runModal];
            if (response != NSModalResponseOK) {
                if (pathsJSON) *pathsJSON = strdup("[]");
                success = pathsJSON != NULL;
                return;
            }
            NSMutableArray *paths = [NSMutableArray arrayWithCapacity:panel.URLs.count];
            for (NSURL *url in panel.URLs) {
                if (url.isFileURL && url.path.length) [paths addObject:url.path];
            }
            NSError *jsonError = nil;
            NSData *data = [NSJSONSerialization dataWithJSONObject:paths options:0 error:&jsonError];
            if (!data) {
                ODSetError(errorMessage, jsonError.localizedDescription ?: @"cannot encode selected Flow paths");
                return;
            }
            NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
            if (pathsJSON) *pathsJSON = strdup(json.UTF8String ?: "[]");
            success = pathsJSON != NULL && *pathsJSON != NULL;
        }
    });
    return success ? 1 : 0;
}

int ODAppShellConfirmFlowTrust(const char *flowID, const char *name, const char *publisherID, const char *keyID, const char *fingerprint, int *decision, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        @autoreleasepool {
            NSString *flowName = name ? [NSString stringWithUTF8String:name] : @"Flow";
            NSString *publisher = publisherID ? [NSString stringWithUTF8String:publisherID] : @"unknown";
            NSString *key = keyID ? [NSString stringWithUTF8String:keyID] : @"unknown";
            NSString *finger = fingerprint ? [NSString stringWithUTF8String:fingerprint] : @"unknown";
            NSString *identifier = flowID ? [NSString stringWithUTF8String:flowID] : @"unknown";

            NSAlert *alert = [NSAlert new];
            alert.alertStyle = NSAlertStyleWarning;
            alert.messageText = [NSString stringWithFormat:@"Install “%@”?", flowName];
            alert.informativeText = [NSString stringWithFormat:@"Publisher: %@\n\n✓ Package signature is valid.\nPublisher identity is not verified by OpenDesk.\n\nBy default, trust is limited to this Flow. Installing does not run the Flow.", publisher];

            NSButton *trustPublisher = [NSButton checkboxWithTitle:@"Trust this publisher for future Flows" target:nil action:nil];
            trustPublisher.state = NSControlStateValueOff;
            trustPublisher.toolTip = @"Optional. Expands trust to other Flows signed by this exact publisher key.";

            NSTextField *scopeHelp = [NSTextField labelWithString:@"Optional. Other Flows signed by this exact publisher key can use publisher-level trust without another publisher trust prompt. Flow permissions and licensing remain separate."];
            scopeHelp.font = [NSFont systemFontOfSize:NSFont.smallSystemFontSize];
            scopeHelp.textColor = NSColor.secondaryLabelColor;
            scopeHelp.maximumNumberOfLines = 0;
            scopeHelp.lineBreakMode = NSLineBreakByWordWrapping;
            scopeHelp.preferredMaxLayoutWidth = 380.0;

            ODFlowTrustDetailsController *detailsController = [ODFlowTrustDetailsController new];
            detailsController.flowID = identifier;
            detailsController.publisher = publisher;
            detailsController.keyID = key;
            detailsController.fingerprint = finger;
            NSButton *detailsButton = [NSButton buttonWithTitle:@"Security Details…" target:detailsController action:@selector(showSecurityDetails:)];
            detailsButton.bezelStyle = NSBezelStyleInline;
            detailsButton.controlSize = NSControlSizeSmall;
            detailsButton.toolTip = @"Show the Flow ID, signing key, and publisher key fingerprint.";

            NSStackView *accessory = [NSStackView stackViewWithViews:@[trustPublisher, scopeHelp, detailsButton]];
            accessory.orientation = NSUserInterfaceLayoutOrientationVertical;
            accessory.alignment = NSLayoutAttributeLeading;
            accessory.spacing = 6.0;
            [accessory.widthAnchor constraintGreaterThanOrEqualToConstant:380.0].active = YES;
            alert.accessoryView = accessory;

            [alert addButtonWithTitle:@"Install"];
            [alert addButtonWithTitle:@"Cancel"];
            alert.buttons.firstObject.keyEquivalent = @"\r";
            alert.buttons.lastObject.keyEquivalent = @"\e";

            NSModalResponse response = [alert runModal];
            if (decision) {
                if (response == NSAlertFirstButtonReturn) {
                    *decision = trustPublisher.state == NSControlStateValueOn ? 2 : 1;
                } else {
                    *decision = 0;
                }
            }
            success = YES;
        }
    });
    if (!success && errorMessage && !*errorMessage) ODSetError(errorMessage, @"Flow trust prompt failed");
    return success ? 1 : 0;
}

int ODAppShellConfirmMarketplaceInstall(const char *flowID, const char *releaseID, const char *name, const char *version, const char *publisherID, const char *keyID, const char *fingerprint, int verifiedPublisher, int signatureVerified, int trustRequired, int *decision, char **errorMessage) {
    __block BOOL success = NO;
    ODOnMainThread(^{
        @autoreleasepool {
            if (!signatureVerified) {
                ODSetError(errorMessage, @"Marketplace install confirmation requires a verified package signature");
                return;
            }
            NSString *flowName = name ? [NSString stringWithUTF8String:name] : @"Flow";
            NSString *flow = flowID ? [NSString stringWithUTF8String:flowID] : @"unknown";
            NSString *release = releaseID ? [NSString stringWithUTF8String:releaseID] : @"unknown";
            NSString *releaseVersion = version ? [NSString stringWithUTF8String:version] : @"unknown";
            NSString *publisher = publisherID ? [NSString stringWithUTF8String:publisherID] : @"unknown";
            NSString *key = keyID ? [NSString stringWithUTF8String:keyID] : @"unknown";
            NSString *finger = fingerprint ? [NSString stringWithUTF8String:fingerprint] : @"unknown";
            NSString *publisherVerification = verifiedPublisher ? @"✓ Marketplace has verified this publisher identity. This is not local publisher trust." : @"Marketplace has not verified this publisher identity. This does not change local trust.";
            NSString *trustSummary = trustRequired ? @"A new local trust record will be created for this Flow only. Installing does not run the Flow." : @"This Flow already has local trust. No new trust permission will be created. Installing does not run the Flow.";

            NSAlert *alert = [NSAlert new];
            alert.alertStyle = NSAlertStyleInformational;
            alert.messageText = [NSString stringWithFormat:@"Install “%@” from Marketplace?", flowName];
            alert.informativeText = [NSString stringWithFormat:@"Release: %@ (%@)\nFlow: %@\nPublisher: %@\n\n✓ Marketplace release attestation is valid.\n✓ Package signature is valid.\n%@\n\n%@", releaseVersion, release, flow, publisher, publisherVerification, trustSummary];

            ODFlowTrustDetailsController *detailsController = [ODFlowTrustDetailsController new];
            detailsController.flowID = flow;
            detailsController.publisher = publisher;
            detailsController.keyID = key;
            detailsController.fingerprint = finger;
            NSButton *detailsButton = [NSButton buttonWithTitle:@"Security Details…" target:detailsController action:@selector(showSecurityDetails:)];
            detailsButton.bezelStyle = NSBezelStyleInline;
            detailsButton.controlSize = NSControlSizeSmall;
            detailsButton.toolTip = @"Show the Flow ID, signing key, and publisher key fingerprint.";

            NSMutableArray<NSView *> *accessoryViews = [NSMutableArray array];
            NSButton *trustPublisher = nil;
            if (trustRequired) {
                trustPublisher = [NSButton checkboxWithTitle:@"Trust this publisher for future Flows" target:nil action:nil];
                trustPublisher.state = NSControlStateValueOff;
                trustPublisher.toolTip = @"Optional. Expands trust to other Flows signed by this exact publisher key.";

                NSTextField *scopeHelp = [NSTextField labelWithString:@"By default, only this Flow is trusted. Publisher-wide trust is optional; Flow permissions and licensing remain separate."];
                scopeHelp.font = [NSFont systemFontOfSize:NSFont.smallSystemFontSize];
                scopeHelp.textColor = NSColor.secondaryLabelColor;
                scopeHelp.maximumNumberOfLines = 0;
                scopeHelp.lineBreakMode = NSLineBreakByWordWrapping;
                scopeHelp.preferredMaxLayoutWidth = 500.0;
                [accessoryViews addObject:trustPublisher];
                [accessoryViews addObject:scopeHelp];
            }
            [accessoryViews addObject:detailsButton];
            NSStackView *accessory = [NSStackView stackViewWithViews:accessoryViews];
            accessory.orientation = NSUserInterfaceLayoutOrientationVertical;
            accessory.alignment = NSLayoutAttributeLeading;
            accessory.spacing = 6.0;
            accessory.frame = NSMakeRect(0.0, 0.0, 500.0, trustRequired ? 94.0 : 24.0);
            [accessory.widthAnchor constraintEqualToConstant:500.0].active = YES;
            alert.accessoryView = accessory;

            [alert addButtonWithTitle:@"Install"];
            [alert addButtonWithTitle:@"Cancel"];
            alert.buttons.firstObject.keyEquivalent = @"\r";
            alert.buttons.lastObject.keyEquivalent = @"\e";
            [alert.window setContentMinSize:NSMakeSize(620.0, trustRequired ? 430.0 : 360.0)];
            [alert.window setContentSize:NSMakeSize(620.0, trustRequired ? 470.0 : 400.0)];
            NSModalResponse response = [alert runModal];
            if (decision) {
                if (response == NSAlertFirstButtonReturn) {
                    *decision = trustRequired && trustPublisher.state == NSControlStateValueOn ? 2 : 1;
                } else {
                    *decision = 0;
                }
            }
            success = YES;
        }
    });
    if (!success && errorMessage && !*errorMessage) ODSetError(errorMessage, @"Marketplace install confirmation could not be displayed");
    return success ? 1 : 0;
}

static void ODStopAppShellLoop(void) {
    if (NSApp.running) [NSApp stop:nil];
    NSEvent *wake = [NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint
        modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0];
    [NSApp postEvent:wake atStart:NO];
}

void ODAppShellTeardown(void) {
    if (!NSThread.isMainThread) {
        // Menu tracking can suspend the main dispatch queue until the menu closes.
        CFRunLoopRef mainLoop = CFRunLoopGetMain();
        CFRunLoopPerformBlock(mainLoop, (CFArrayRef)@[NSRunLoopCommonModes, NSEventTrackingRunLoopMode], ^{
            [ODAppShellController.menu cancelTracking];
        });
        CFRunLoopWakeUp(mainLoop);
    }
    ODOnMainThread(^{
        if (ODAppShellController.reopenGeneration) return;
        if (ODAppShellController) {
            ODAppShellCloseMenuEditor();
            [ODAppShellController.personalMenuPanel.panel close];
            ODAppShellController.personalMenuPanel = nil;
            [ODAppShellController.menu cancelTracking];
            ODAppShellController.statusItem.menu = nil;
            ODClearMenuTargets(ODAppShellController.menu);
            if (ODAppShellController.statusItem) {
                [NSStatusBar.systemStatusBar removeStatusItem:ODAppShellController.statusItem];
            }
            if (NSApp.delegate == ODAppShellController.appDelegate) [NSApp setDelegate:nil];
            ODAppShellController = nil;
        }
        ODStopAppShellLoop();
    });
}

void ODAppShellTeardownReopen(uint64_t generation) {
    uint64_t previous = atomic_load(&ODReopenCancelledGeneration);
    while (previous < generation && !atomic_compare_exchange_weak(&ODReopenCancelledGeneration, &previous, generation)) {}
    void (^teardown)(void) = ^{
        @autoreleasepool {
            ODAppShellStatusController *controller = ODAppShellController;
            if (!generation || controller.reopenGeneration != generation) return;
            // Revoke the generation before cancelling tracking or clearing targets.
            controller.reopenGeneration = 0;
            controller.reopenReady = NO;
            controller.promptActionsReady = NO;
            [controller.menu cancelTracking];
            ODClearMenuTargets(controller.menu);
            controller.statusItem.menu = nil;
            if (controller.statusItem) [NSStatusBar.systemStatusBar removeStatusItem:controller.statusItem];
            controller.statusItem = nil;
            controller.menu = nil;
            controller.items = nil;
            ODAppShellController = nil;
            ODAppShellReopenDelegate *delegate = (ODAppShellReopenDelegate *)controller.appDelegate;
            delegate.generation = 0;
            if (NSApp.delegate == delegate) {
                NSApp.delegate = controller.previousDelegate;
                [NSApp setActivationPolicy:controller.previousActivationPolicy];
            }
            controller.appDelegate = nil;
            controller.previousDelegate = nil;
            [controller release];
            if (NSApp.running) ODStopAppShellLoop();
        }
    };
    // The execution may finish before RunMain starts, or after AppKit has
    // already returned. Do not synchronously wait for the main queue here.
    if (NSThread.isMainThread) teardown();
    else {
        CFRunLoopRef loop = CFRunLoopGetMain();
        CFRunLoopPerformBlock(loop, (CFArrayRef)@[NSRunLoopCommonModes, NSEventTrackingRunLoopMode], teardown);
        CFRunLoopWakeUp(loop);
    }
}

int ODAppShellRunReopen(uint64_t generation, char **errorMessage) {
    if (!NSThread.isMainThread) {
        ODSetError(errorMessage, @"Finder reopen requires the AppKit main thread");
        return 0;
    }
    if (ODAppShellController.reopenGeneration != generation) return 1;
    if (ODReopenCancelled(generation)) { ODAppShellTeardownReopen(generation); return 1; }
    if (NSApp.delegate != ODAppShellController.appDelegate) {
        ODAppShellTeardownReopen(generation);
        ODSetError(errorMessage, @"AppKit no longer owns the Finder reopen delegate");
        return 0;
    }
    // Entering -run is insufficient. A block must actually execute on the
    // AppKit main queue while this generation still owns the delegate.
    dispatch_async(dispatch_get_main_queue(), ^{
        ODNotifyReopenReady(generation, NSApp);
    });
    @autoreleasepool {
        [NSApp run];
    }
    opendeskAppShellDarwinReopenEvent(generation, ODAppShellReopenStopped);
    // An unexpected loop stop must detach the delegate before falling back.
    ODAppShellTeardownReopen(generation);
    return 1;
}

void ODAppShellRun(void) {
    if (!NSThread.isMainThread || !ODAppShellController) return;
    // AppKit may return from -run after a stop request even though the status
    // item is still live. The App Shell owns the process lifetime, so resume
    // the loop until its one teardown path has removed that ownership. During
    // normal teardown ODAppShellTeardown clears the controller before stopping
    // NSApp, which makes this loop exit immediately after -run returns.
    while (ODAppShellController) {
        @autoreleasepool {
            [NSApp run];
        }
        // A foreign stop request must not turn into a tight main-thread spin
        // while the Shell still owns the status item. Re-enter promptly, but
        // yield a bounded slice first so an abnormal repeated return remains
        // observable and does not consume a CPU core.
        if (ODAppShellController) {
            [NSThread sleepForTimeInterval:0.01];
        }
    }
}

void ODAppShellFree(char *value) { free(value); }
