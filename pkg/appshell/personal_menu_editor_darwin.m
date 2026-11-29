#import <Cocoa/Cocoa.h>
#include "native_darwin.h"

enum { ODMenuRowHeight = 29, ODMenuGroupHeight = 22, ODMenuInset = 18 };

@interface ODMenuEditorWindow : NSPanel
@end

@implementation ODMenuEditorWindow
- (void)cancelOperation:(id)sender { [self performClose:sender]; }
@end

@interface ODMenuEditorRow : NSView
@property(nonatomic, copy) NSString *itemID;
@property(nonatomic, assign) NSButton *checkbox;
@property(nonatomic, assign) NSButton *up;
@property(nonatomic, assign) NSButton *down;
@end

@implementation ODMenuEditorRow
- (void)dealloc { [_itemID release]; [super dealloc]; }
@end

@interface ODMenuEditor : NSObject <NSWindowDelegate>
@property(nonatomic, retain) NSPanel *window;
@property(nonatomic, retain) NSDictionary *spec;
@property(nonatomic, retain) NSArray<NSMutableArray<ODMenuEditorRow *> *> *groups;
@property(nonatomic, retain) NSArray<NSTextField *> *headings;
@property(nonatomic, retain) NSDictionary *baseline;
@property(nonatomic, assign) NSView *document;
@property(nonatomic, assign) NSTextField *status;
@property(nonatomic, assign) NSButton *save;
@property(nonatomic, assign) NSButton *reset;
@property(nonatomic, assign) NSButton *fileActions;
@property(nonatomic) uintptr_t token;
@property(nonatomic) BOOL canSave;
@property(nonatomic) BOOL repair;
@property(nonatomic) BOOL resetPending;
@property(nonatomic) BOOL busy;
@property(nonatomic) BOOL confirming;
- (void)show;
- (void)focus;
- (NSString *)label:(NSString *)key;
- (void)finish:(NSDictionary *)result;
@end

// Owned by the App Shell and accessed exclusively on the AppKit thread.
static ODMenuEditor *ODActiveMenuEditor;

static NSDictionary *ODMenuDecode(NSString *source) {
    NSData *data = [source dataUsingEncoding:NSUTF8StringEncoding];
    id value = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}

static NSButton *ODMenuButton(NSString *title, NSString *identifier, id target, SEL action) {
    NSButton *button = [NSButton buttonWithTitle:title target:target action:action];
    button.bezelStyle = NSBezelStyleRounded;
    [button setAccessibilityIdentifier:identifier];
    [button sizeToFit];
    return button;
}

@implementation ODMenuEditor

- (NSString *)label:(NSString *)key { return self.spec[@"labels"][key] ?: @""; }

- (NSDictionary *)selection {
    NSMutableArray *hidden = [NSMutableArray array];
    NSMutableArray *order = [NSMutableArray array];
    for (NSArray<ODMenuEditorRow *> *group in self.groups) {
        for (ODMenuEditorRow *row in group) {
            [order addObject:row.itemID];
            if (row.checkbox.state == NSControlStateValueOff) [hidden addObject:row.itemID];
        }
    }
    return @{@"hidden": hidden, @"order": order};
}

- (BOOL)changed { return self.resetPending || ![self.baseline isEqual:[self selection]]; }

- (void)setMessage:(NSString *)message error:(BOOL)error {
    self.status.stringValue = message ?: @"";
    self.status.textColor = error ? NSColor.systemRedColor : NSColor.secondaryLabelColor;
    if (self.window.isVisible && message.length) {
        NSAccessibilityPostNotificationWithUserInfo(self.window, NSAccessibilityAnnouncementRequestedNotification,
            @{NSAccessibilityAnnouncementKey: message, NSAccessibilityPriorityKey: @(NSAccessibilityPriorityMedium)});
    }
}

- (void)layoutRows {
    CGFloat width = NSWidth(self.document.bounds);
    CGFloat y = NSHeight(self.document.bounds) - 6;
    BOOL editable = self.canSave && !self.busy;
    for (NSUInteger index = 0; index < self.groups.count; index++) {
        y -= ODMenuGroupHeight;
        self.headings[index].frame = NSMakeRect(10, y, width - 20, 18);
        NSArray<ODMenuEditorRow *> *group = self.groups[index];
        for (NSUInteger i = 0; i < group.count; i++) {
            ODMenuEditorRow *row = group[i];
            y -= ODMenuRowHeight;
            row.frame = NSMakeRect(0, y, width, ODMenuRowHeight);
            row.checkbox.frame = NSMakeRect(14, 2, width - (row.up ? 114 : 22), 25);
            row.up.frame = NSMakeRect(width - 96, 0, 44, ODMenuRowHeight);
            row.down.frame = NSMakeRect(width - 54, 0, 44, ODMenuRowHeight);
            row.checkbox.enabled = editable;
            row.up.enabled = editable && i > 0;
            row.down.enabled = editable && i + 1 < group.count;
        }
        y -= 5;
    }
    self.save.enabled = editable && (self.repair || [self changed]);
    self.reset.enabled = editable;
    self.fileActions.enabled = !self.busy;
    self.window.documentEdited = [self changed];
}

- (void)draftChanged:(id)sender {
    (void)sender;
    self.resetPending = NO;
    if (self.repair || !self.canSave) {
        [self setMessage:self.spec[@"status"] error:!self.canSave];
    } else {
        [self setMessage:[self changed] ? [self label:@"unsaved"] : [self label:@"noChanges"] error:NO];
    }
    [self layoutRows];
}

- (void)move:(NSButton *)sender {
    for (NSMutableArray<ODMenuEditorRow *> *group in self.groups) {
        for (NSUInteger i = 0; i < group.count; i++) {
            ODMenuEditorRow *row = group[i];
            if (row.up != sender && row.down != sender) continue;
            NSInteger next = (NSInteger)i + (row.up == sender ? -1 : 1);
            if (next < 0 || next >= (NSInteger)group.count) return;
            [group exchangeObjectAtIndex:i withObjectAtIndex:(NSUInteger)next];
            [self draftChanged:sender];
            if (!sender.enabled && self.window.firstResponder == sender) [self.window makeFirstResponder:row.checkbox];
            [self.document scrollRectToVisible:row.frame];
            return;
        }
    }
}

- (void)resetLayout:(id)sender {
    (void)sender;
    NSArray *defaults = self.spec[@"defaults"];
    for (NSUInteger i = 0; i < self.groups.count; i++) {
        NSMutableArray<ODMenuEditorRow *> *group = self.groups[i];
        NSMutableDictionary *rows = [NSMutableDictionary dictionary];
        for (ODMenuEditorRow *row in group) rows[row.itemID] = row;
        NSUInteger index = 0;
        for (NSDictionary *item in defaults[i][@"items"]) {
            ODMenuEditorRow *row = rows[item[@"id"]];
            if (!row) continue;
            row.checkbox.state = [item[@"shown"] boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
            NSUInteger current = [group indexOfObjectIdenticalTo:row];
            if (current != index) [group exchangeObjectAtIndex:current withObjectAtIndex:index];
            index++;
        }
    }
    self.resetPending = YES;
    [self layoutRows];
    if (self.repair) [self setMessage:self.spec[@"status"] error:NO];
    else [self setMessage:[self label:@"defaultSelected"] error:NO];
}

- (void)send:(NSString *)action {
    if (self.busy || !self.token) return;
    NSMutableDictionary *event = [NSMutableDictionary dictionaryWithDictionary:[self selection]];
    event[@"action"] = action;
    if (self.resetPending && [action isEqual:@"save"]) {
        [event removeObjectForKey:@"hidden"];
        [event removeObjectForKey:@"order"];
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:event options:0 error:NULL];
    if (!data) return;
    NSString *raw = [[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] autorelease];
    self.busy = YES;
    [self layoutRows];
    if ([action isEqual:@"save"]) [self setMessage:[self label:@"saving"] error:NO];
    opendeskAppShellDarwinMenuEditorEvent(self.token, (char *)raw.UTF8String);
}

- (void)saveLayout:(id)sender { (void)sender; [self send:@"save"]; }
- (void)showFinder:(id)sender { (void)sender; [self send:@"finder"]; }
- (void)openEditor:(id)sender { (void)sender; [self send:@"editor"]; }
- (void)closeWindow:(id)sender { [self.window performClose:sender]; }

- (void)showFiles:(NSButton *)sender {
    NSMenu *menu = [[[NSMenu alloc] initWithTitle:sender.title] autorelease];
    if ([self.spec[@"editor"] boolValue]) {
        NSMenuItem *item = [menu addItemWithTitle:[self label:@"edit"] action:@selector(openEditor:) keyEquivalent:@""];
        item.target = self;
    }
    if ([self.spec[@"finder"] boolValue]) {
        NSMenuItem *item = [menu addItemWithTitle:[self label:@"finder"] action:@selector(showFinder:) keyEquivalent:@""];
        item.target = self;
    }
    [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(0, NSHeight(sender.bounds) + 2) inView:sender];
}

- (void)finish:(NSDictionary *)result {
    self.busy = NO;
    BOOL success = [result[@"success"] boolValue];
    if ([result[@"saved"] boolValue]) {
        self.resetPending = NO;
        self.baseline = [self selection];
        self.repair = NO;
    }
    [self layoutRows];
    [self setMessage:result[@"message"] error:!success];
}

- (BOOL)windowShouldClose:(NSWindow *)window {
    if (self.busy || self.confirming) return NO;
    if (![self changed]) return YES;
    NSAlert *alert = [[[NSAlert alloc] init] autorelease];
    alert.messageText = [self label:@"discardTitle"];
    alert.informativeText = [self label:@"discardBody"];
    [alert addButtonWithTitle:[self label:@"keepEditing"]];
    [alert addButtonWithTitle:[self label:@"discard"]];
    self.confirming = YES;
    [alert beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
        self.confirming = NO;
        if (response == NSAlertSecondButtonReturn) [window close];
    }];
    return NO;
}

- (void)windowWillClose:(NSNotification *)notification {
    (void)notification;
    if (!self.token) return;
    uintptr_t token = self.token;
    self.token = 0;
    opendeskAppShellDarwinMenuEditorEvent(token, NULL);
    if (ODActiveMenuEditor == self) {
        ODActiveMenuEditor = nil;
        [self autorelease]; // Keep the delegate alive throughout the close callback.
    }
}

- (void)focus {
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
}

- (void)show {
    self.canSave = [self.spec[@"canSave"] boolValue];
    self.repair = [self.spec[@"repair"] boolValue];
    NSArray *sections = self.spec[@"groups"];
    NSMutableArray *groups = [NSMutableArray array];
    NSMutableArray *headings = [NSMutableArray array];
    CGFloat listHeight = 10;
    for (NSDictionary *section in sections) {
        listHeight += ODMenuGroupHeight + ODMenuRowHeight * [section[@"items"] count] + 5;
    }
    NSRect area = NSScreen.mainScreen.visibleFrame;
    CGFloat width = MIN(580, NSWidth(area) - 36);
    CGFloat contentWidth = width - 2 * ODMenuInset;
    CGFloat listVisible = MIN(listHeight + 2, MAX(150, NSHeight(area) - 218));
    CGFloat height = listVisible + 156;
    NSPanel *panel = [[[ODMenuEditorWindow alloc] initWithContentRect:NSMakeRect(0, 0, width, height)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO] autorelease];
    panel.title = [self label:@"title"];
    panel.releasedWhenClosed = NO;
    panel.hidesOnDeactivate = NO;
    panel.delegate = self;
    self.window = panel;

    NSTextField *intro = [NSTextField wrappingLabelWithString:[self label:@"hint"]];
    intro.frame = NSMakeRect(ODMenuInset, height - 57, contentWidth, 45);
    [panel.contentView addSubview:intro];

    NSScrollView *scroll = [[[NSScrollView alloc] initWithFrame:NSMakeRect(ODMenuInset, 99, contentWidth, listVisible)] autorelease];
    scroll.borderType = NSBezelBorder;
    scroll.hasVerticalScroller = listHeight + 2 > listVisible;
    scroll.autohidesScrollers = YES;
    scroll.drawsBackground = YES;
    scroll.backgroundColor = NSColor.controlBackgroundColor;
    NSView *document = [[[NSView alloc] initWithFrame:NSMakeRect(0, 0, scroll.contentSize.width, listHeight)] autorelease];
    self.document = document;
    scroll.documentView = document;
    CGFloat origin = MAX(0, listHeight - NSHeight(scroll.contentView.bounds));
    [scroll.contentView scrollToPoint:NSMakePoint(0, origin)];
    [scroll reflectScrolledClipView:scroll.contentView];
    [panel.contentView addSubview:scroll];

    for (NSDictionary *section in sections) {
        NSTextField *heading = [NSTextField labelWithString:[self label:section[@"id"]]];
        heading.font = [NSFont systemFontOfSize:11 weight:NSFontWeightSemibold];
        heading.textColor = NSColor.secondaryLabelColor;
        [document addSubview:heading];
        [headings addObject:heading];
        NSMutableArray *group = [NSMutableArray array];
        NSArray *items = section[@"items"];
        for (NSDictionary *item in items) {
            ODMenuEditorRow *row = [[[ODMenuEditorRow alloc] initWithFrame:NSZeroRect] autorelease];
            row.itemID = item[@"id"];
            NSString *label = item[@"label"];
            row.checkbox = [NSButton checkboxWithTitle:label target:self action:@selector(draftChanged:)];
            row.checkbox.state = [item[@"shown"] boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
            [row.checkbox setAccessibilityIdentifier:[@"menu-show:" stringByAppendingString:row.itemID]];
            [row addSubview:row.checkbox];
            if (items.count > 1) {
                row.up = ODMenuButton(@"↑", [@"menu-up:" stringByAppendingString:row.itemID], self, @selector(move:));
                row.down = ODMenuButton(@"↓", [@"menu-down:" stringByAppendingString:row.itemID], self, @selector(move:));
                row.up.controlSize = row.down.controlSize = NSControlSizeSmall;
                NSString *up = [[self label:@"moveUp"] stringByAppendingFormat:@": %@", label];
                NSString *down = [[self label:@"moveDown"] stringByAppendingFormat:@": %@", label];
                row.up.toolTip = up;
                row.down.toolTip = down;
                [row.up setAccessibilityLabel:up];
                [row.down setAccessibilityLabel:down];
                [row addSubview:row.up];
                [row addSubview:row.down];
            }
            [document addSubview:row];
            [group addObject:row];
        }
        [groups addObject:group];
    }
    self.groups = groups;
    self.headings = headings;
    self.baseline = [self selection];

    NSTextField *status = [NSTextField wrappingLabelWithString:@""];
    status.font = [NSFont systemFontOfSize:12];
    status.frame = NSMakeRect(ODMenuInset, 45, contentWidth, 46);
    [status setAccessibilityIdentifier:@"menu-status"];
    [panel.contentView addSubview:status];
    self.status = status;
    [self setMessage:self.spec[@"status"] error:!self.canSave];

    NSButton *files = ODMenuButton([self label:@"fileActions"], @"menu-files", self, @selector(showFiles:));
    files.hidden = ![self.spec[@"finder"] boolValue] && ![self.spec[@"editor"] boolValue];
    self.fileActions = files;
    self.reset = ODMenuButton([self label:@"reset"], @"menu-reset", self, @selector(resetLayout:));
    self.save = ODMenuButton([self label:@"save"], @"menu-save", self, @selector(saveLayout:));
    NSButton *close = ODMenuButton([self label:@"close"], @"menu-close", self, @selector(closeWindow:));
    CGFloat x = ODMenuInset;
    for (NSButton *button in @[files, self.reset]) {
        [panel.contentView addSubview:button];
        if (button.hidden) continue;
        CGFloat w = MAX(72, NSWidth(button.frame));
        button.frame = NSMakeRect(x, 10, w, 30);
        x += w + 6;
    }
    x = width - ODMenuInset;
    for (NSButton *button in @[self.save, close]) {
        CGFloat w = MAX(72, NSWidth(button.frame));
        button.frame = NSMakeRect(x - w, 10, w, 30);
        x -= w + 6;
        [panel.contentView addSubview:button];
    }
    self.save.keyEquivalent = @"\r";
    panel.defaultButtonCell = (NSButtonCell *)self.save.cell;
    [self layoutRows];
    [panel recalculateKeyViewLoop];
    [panel center];
    [self focus];
}

- (void)dealloc {
    _window.delegate = nil;
    [_window release];
    [_spec release];
    [_groups release];
    [_headings release];
    [_baseline release];
    [super dealloc];
}
@end

void ODAppShellPresentMenuEditor(const char *editorJSON, uintptr_t token) {
    @autoreleasepool {
        NSString *request = [NSString stringWithUTF8String:editorJSON ?: ""];
        dispatch_async(dispatch_get_main_queue(), ^{
            NSDictionary *spec = ODMenuDecode(request);
            if (!ODAppShellMenuEditorHostActive() || !spec || ODActiveMenuEditor) {
                opendeskAppShellDarwinMenuEditorEvent(token, NULL);
                return;
            }
            ODActiveMenuEditor = [ODMenuEditor new];
            ODActiveMenuEditor.spec = spec;
            ODActiveMenuEditor.token = token;
            [ODActiveMenuEditor show];
        });
    }
}

void ODAppShellFocusMenuEditor(void) {
    dispatch_async(dispatch_get_main_queue(), ^{ [ODActiveMenuEditor focus]; });
}

void ODAppShellFinishMenuEditor(uintptr_t token, const char *resultJSON) {
    @autoreleasepool {
        NSString *result = [NSString stringWithUTF8String:resultJSON ?: ""];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (ODActiveMenuEditor.token == token) [ODActiveMenuEditor finish:ODMenuDecode(result)];
        });
    }
}

void ODAppShellCloseMenuEditor(void) { [ODActiveMenuEditor.window close]; }
