#import <Cocoa/Cocoa.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#include "_cgo_export.h"

@interface ODLinkInstallWindow : NSWindow
@property(nonatomic, copy) void (^cancelInstall)(void);
@end

@implementation ODLinkInstallWindow
- (BOOL)performKeyEquivalent:(NSEvent *)event {
    NSEventModifierFlags modifiers = event.modifierFlags &
        (NSEventModifierFlagCommand | NSEventModifierFlagOption | NSEventModifierFlagControl | NSEventModifierFlagShift);
    if (self.isKeyWindow && !modifiers && event.keyCode == 53 && self.cancelInstall) {
        self.cancelInstall();
        return YES;
    }
    // The menu bar app has no Edit menu to dispatch these WebKit commands.
    if (self.isKeyWindow && modifiers == NSEventModifierFlagCommand) {
        NSString *key = event.charactersIgnoringModifiers.lowercaseString;
        SEL action = NULL;
        if ([key isEqualToString:@"c"]) action = @selector(copy:);
        else if ([key isEqualToString:@"v"]) action = @selector(paste:);
        else if ([key isEqualToString:@"x"]) action = @selector(cut:);
        else if ([key isEqualToString:@"a"]) action = @selector(selectAll:);
        if (action && [NSApp sendAction:action to:nil from:self]) return YES;
    }
    return [super performKeyEquivalent:event];
}
- (void)dealloc {
    [_cancelInstall release];
    [super dealloc];
}
@end

@interface ODLinkInstallView : WKWebView
@property(nonatomic, copy) BOOL (^canDrop)(void);
@property(nonatomic, copy) void (^receiveDrop)(NSArray<NSURL *> *);
@end

@implementation ODLinkInstallView
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
    if (self.canDrop && self.canDrop() && [sender.draggingPasteboard canReadObjectForClasses:@[NSURL.class]
            options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}]) return NSDragOperationCopy;
    return NSDragOperationNone;
}
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
    return [self draggingEntered:sender];
}
- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)sender {
    return [self draggingEntered:sender] == NSDragOperationCopy;
}
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
    if (![self prepareForDragOperation:sender] || !self.receiveDrop) return NO;
    NSArray<NSURL *> *files = [sender.draggingPasteboard readObjectsForClasses:@[NSURL.class]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}];
    self.receiveDrop(files);
    return YES;
}
@end

@interface ODLinkInstaller : NSObject <NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property(nonatomic) uintptr_t token;
@property(nonatomic, retain) ODLinkInstallWindow *window;
@property(nonatomic, retain) ODLinkInstallView *web;
@property(nonatomic, retain) NSDictionary *labels;
@property(nonatomic, copy) NSString *stage;
@property(nonatomic, copy) NSString *pending;
@property(nonatomic, retain) NSOpenPanel *picker;
@property(nonatomic) BOOL ready, presented, stopping, closing;
@property(nonatomic) BOOL canManage;
- (BOOL)canPick;
- (void)chooseFiles:(NSArray<NSURL *> *)urls;
- (void)cancelOrClose;
- (void)focus;
@end

// All native state is confined to the AppKit main queue.
static NSMutableDictionary<NSNumber *, ODLinkInstaller *> *ODLinkInstallers;

static id ODLinkInstallDecode(const char *raw) {
    NSString *text = [NSString stringWithUTF8String:raw];
    return [NSJSONSerialization JSONObjectWithData:[text dataUsingEncoding:NSUTF8StringEncoding] options:0 error:NULL];
}

@implementation ODLinkInstaller
- (void)start:(NSString *)html {
    WKWebViewConfiguration *config = [[[WKWebViewConfiguration alloc] init] autorelease];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    config.preferences.tabFocusesLinks = YES;
    [config.userContentController addScriptMessageHandler:self name:@"linkApp"];
    NSRect workArea = NSScreen.mainScreen.visibleFrame;
    CGFloat width = MIN(620, MAX(320, NSWidth(workArea) - 60));
    NSRect bounds = NSMakeRect(0, 0, width, 368);
    self.window = [[[ODLinkInstallWindow alloc] initWithContentRect:bounds
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
        backing:NSBackingStoreBuffered defer:NO] autorelease];
    self.window.title = self.labels[@"title"];
    self.window.releasedWhenClosed = NO;
    self.window.delegate = self;
    self.window.cancelInstall = ^{ [self cancelOrClose]; };
    [self.window center];
    self.web = [[[ODLinkInstallView alloc] initWithFrame:bounds configuration:config] autorelease];
    self.web.navigationDelegate = self;
    // Blocks are cleared when closing, before the view and controller are released.
    self.web.canDrop = ^BOOL { return [self canPick]; };
    self.web.receiveDrop = ^(NSArray<NSURL *> *files) { [self chooseFiles:files]; };
    [self.web registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
    self.window.contentView = self.web;
    self.window.initialFirstResponder = self.web;
    [self.web loadHTMLString:html baseURL:nil];
}

- (void)dealloc {
    [_window release];
    [_web release];
    [_labels release];
    [_stage release];
    [_pending release];
    [_picker release];
    [super dealloc];
}

- (void)emit:(NSString *)action source:(NSString *)source {
    if (self.closing) return;
    opendeskLinkInstallAction(self.token, (char *)action.UTF8String, (char *)source.UTF8String);
}

- (void)shutdown {
    self.closing = YES;
    if (self.picker) [self.picker cancel:nil];
    self.window.delegate = nil;
    self.window.cancelInstall = nil;
    self.web.navigationDelegate = nil;
    self.web.canDrop = nil;
    self.web.receiveDrop = nil;
    [self.web.configuration.userContentController removeScriptMessageHandlerForName:@"linkApp"];
    [self.web stopLoading];
    [self.window close];
}

- (BOOL)canPick {
    return self.ready && !self.closing && !self.pending && !self.picker &&
        [self.stage isEqualToString:@"source"];
}

- (void)chooseFiles:(NSArray<NSURL *> *)urls {
    if (![self canPick]) return;
    NSString *path = urls.count == 1 && urls.firstObject.isFileURL ? urls.firstObject.path : nil;
    if (![path.pathExtension.lowercaseString isEqualToString:@"zip"]) path = nil;
    [self.web callAsyncJavaScript:@"window.linkAppChoose(path, error)"
        arguments:@{@"path": path ?: @"", @"error": path ? @"" : self.labels[@"invalidDrop"]}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)pickFile {
    if (![self canPick]) return;
    self.picker = [NSOpenPanel openPanel];
    self.picker.title = self.labels[@"pick"];
    self.picker.allowedContentTypes = @[UTTypeZIP];
    self.picker.canChooseFiles = YES;
    self.picker.canChooseDirectories = NO;
    self.picker.allowsMultipleSelection = NO;
    [self.picker beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse choice) {
        NSArray<NSURL *> *paths = self.picker.URLs;
        self.picker = nil;
        if (self.closing) return;
        if (choice == NSModalResponseOK) [self chooseFiles:paths];
        else [self.web evaluateJavaScript:@"window.linkAppChoose('', '')" completionHandler:nil];
    }];
}

- (void)resizeToContent:(double)height {
    if (!isfinite(height) || height <= 0) return;
    NSRect screen = (self.window.screen ?: NSScreen.mainScreen).visibleFrame;
    NSRect content = [self.window contentRectForFrameRect:self.window.frame];
    CGFloat chrome = NSHeight(self.window.frame) - NSHeight(content);
    content.size.height = ceil(MIN(MAX(220, height), MAX(220, NSHeight(screen) - chrome - 32)));
    NSRect frame = [self.window frameRectForContentRect:content];
    frame.origin.y = MAX(NSMinY(screen), NSMaxY(self.window.frame) - NSHeight(frame));
    if (!NSEqualRects(frame, self.window.frame)) [self.window setFrame:frame display:YES];
}

- (void)presentWithHeight:(NSNumber *)height {
    self.presented = YES;
    [self resizeToContent:height.doubleValue];
    [self.window center];
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
}

- (void)focus {
    if (!self.presented || self.closing) return;
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
}

- (void)cancelOrClose {
    if (self.picker || self.closing) return;
    if ([self.pending isEqualToString:@"check"]) {
        if (!self.stopping) {
            self.stopping = YES;
            [self emit:@"stop" source:nil];
        }
    } else if (!self.pending) {
        [self windowShouldClose:self.window];
    }
}

- (void)publish:(NSDictionary *)state {
    if (self.closing) return;
    self.stage = state[@"stage"];
    if ([self.stage isEqualToString:@"marketplace"] && self.picker) [self.picker cancel:nil];
    NSString *manageTitle = self.labels[@"manageTitle"];
    self.canManage = manageTitle.length && [state[@"canManage"] boolValue];
    self.window.title = manageTitle.length && [self.stage isEqualToString:@"manage"] ? manageTitle : self.labels[@"title"];
    self.pending = nil;
    self.stopping = NO;
    [self.web callAsyncJavaScript:@"window.linkAppReceive(state); return window.linkAppHeight()" arguments:@{@"state": state}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id result, NSError *error) {
            if (self.closing) return;
            if (error || ![result isKindOfClass:NSNumber.class]) {
                [self emit:@"failed" source:nil];
            } else if (!self.presented) {
                [self presentWithHeight:result];
            } else if ([state[@"checkMarketplace"] boolValue]) {
                [self focus];
            }
        }];
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
    if (self.closing) return YES;
    if (!self.pending || [self checkingSource]) {
        [self emit:@"close" source:nil];
        self.closing = YES;
    }
    return NO;
}

- (BOOL)checkingSource {
    return [self.pending isEqualToString:@"check"] || [self.pending isEqualToString:@"checkProbe"];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (self.closing || !self.ready || !message.frameInfo.mainFrame || ![message.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *body = message.body;
    NSString *action = body[@"action"];
    if (![action isKindOfClass:NSString.class]) return;
    if ([action isEqualToString:@"resize"]) {
        NSNumber *height = body[@"height"];
        if ([height isKindOfClass:NSNumber.class]) [self resizeToContent:height.doubleValue];
    } else if ([action isEqualToString:@"pick"]) {
        [self pickFile];
    } else if ([action isEqualToString:@"close"]) {
        [self windowShouldClose:self.window];
    } else if ([action isEqualToString:@"stop"]) {
        if ([self checkingSource] && !self.stopping) {
            self.stopping = YES;
            [self emit:action source:nil];
        }
    } else if (!self.pending && !self.picker) {
        NSString *source = nil;
        BOOL atSource = [self.stage isEqualToString:@"source"];
        BOOL atMarketplace = [self.stage isEqualToString:@"marketplace"];
        BOOL atReview = [self.stage isEqualToString:@"review"];
        BOOL atResult = [self.stage isEqualToString:@"result"];
        BOOL atManager = [self.stage isEqualToString:@"manage"] && [self.labels[@"manageTitle"] length];
        if (atSource && [action isEqualToString:@"check"]) {
            source = body[@"source"];
            if (![source isKindOfClass:NSString.class]) return;
        } else if (atReview && [action isEqualToString:@"trustInstall"]) {
            source = [body[@"source"] isKindOfClass:NSString.class] ? body[@"source"] : nil;
        } else if (atManager && [@[@"open", @"pin", @"unpin", @"remove"] containsObject:action]) {
            source = body[@"source"];
            if (![source isKindOfClass:NSString.class] || source.length == 0) return;
        } else if (!((atReview && [action isEqualToString:@"back"]) ||
                (atSource && [self.labels[@"bundledNativeProbe"] length] && [action isEqualToString:@"checkProbe"]) ||
                (atMarketplace && [action isEqualToString:@"check"]) ||
                (atResult && [action isEqualToString:@"launch"]) ||
                ((atResult || atManager) && [action isEqualToString:@"retryMenu"]) ||
                ((atSource || atMarketplace) && self.canManage && [action isEqualToString:@"manage"]) ||
                (atManager && [action isEqualToString:@"source"]))) return;
        self.pending = action;
        [self emit:action source:source];
    }
}

- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
        decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    BOOL initialPage = !self.ready && action.targetFrame.mainFrame && [action.request.URL.absoluteString isEqualToString:@"about:blank"];
    decisionHandler(initialPage ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation {
    if (self.ready || self.closing) return;
    self.ready = YES;
    self.stage = @"source";
    [self.web callAsyncJavaScript:@"window.linkAppInitialize(labels); return window.linkAppHeight()"
        arguments:@{@"labels": self.labels} inFrame:nil inContentWorld:WKContentWorld.pageWorld
        completionHandler:^(id result, NSError *error) {
            if (self.closing) return;
            if (error || ![result isKindOfClass:NSNumber.class]) {
                [self emit:@"failed" source:nil];
                return;
            }
            if ([self.labels[@"manageTitle"] length]) {
                self.pending = @"ready";
                [self emit:@"ready" source:nil];
            } else {
                [self presentWithHeight:result];
            }
        }];
}

- (void)webView:(WKWebView *)web didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self emit:@"failed" source:nil];
}
- (void)webView:(WKWebView *)web didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self emit:@"failed" source:nil];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web {
    [self emit:@"failed" source:nil];
}
@end

void ODLinkInstallOpen(uintptr_t token, const char *html, const char *labels) {
    @autoreleasepool {
        NSString *document = [NSString stringWithUTF8String:html];
        NSDictionary *l10n = ODLinkInstallDecode(labels);
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!NSApp.isRunning) {
                opendeskLinkInstallAction(token, (char *)"failed", NULL);
                return;
            }
            ODLinkInstaller *installer = [[[ODLinkInstaller alloc] init] autorelease];
            installer.token = token;
            installer.labels = l10n;
            if (!ODLinkInstallers) ODLinkInstallers = [[NSMutableDictionary alloc] init];
            ODLinkInstallers[@(token)] = installer;
            [installer start:document];
        });
    }
}

void ODLinkInstallPublish(uintptr_t token, const char *raw) {
    @autoreleasepool {
        NSDictionary *state = ODLinkInstallDecode(raw);
        dispatch_async(dispatch_get_main_queue(), ^{ [ODLinkInstallers[@(token)] publish:state]; });
    }
}

void ODLinkInstallClose(uintptr_t token) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [ODLinkInstallers[@(token)] shutdown];
        [ODLinkInstallers removeObjectForKey:@(token)];
        opendeskLinkInstallClosed(token);
    });
}

void ODLinkInstallFocus(uintptr_t token) {
    dispatch_async(dispatch_get_main_queue(), ^{ [ODLinkInstallers[@(token)] focus]; });
}
