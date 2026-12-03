// Included in CDWindowController's implementation.
- (BOOL)isTrustedMessage:(WKScriptMessage *)message {
    NSURL *url = self.trustedSchemeHandler.url;
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    return url && !self.closed && message.webView == self.webView && message.frameInfo.mainFrame &&
        [message.frameInfo.request.URL.absoluteString isEqualToString:url.absoluteString] &&
        [origin.protocol isEqualToString:url.scheme] && [origin.host isEqualToString:url.host] && origin.port == 0 &&
        [message.body isKindOfClass:NSDictionary.class];
}

- (void)finishTrustedMenu:(NSString *)action {
    void (^reply)(id, NSString *) = self.trustedMenuReply;
    self.trustedMenuReply = nil;
    self.trustedMenuRequest = nil;
    if (self.trustedMenuActivationObserver) {
        [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self.trustedMenuActivationObserver];
        self.trustedMenuActivationObserver = nil;
    }
    if (reply) reply(action ?: NSNull.null, nil);
}

- (void)cancelTrustedMenu {
    if (self.trustedMenu) {
        if (self.trustedMenuCanceled) return;
        self.trustedMenuCanceled = YES;
        [self.trustedMenu cancelTracking];
        return;
    }
    [self finishTrustedMenu:nil];
}

- (void)chooseTrustedMenuItem:(NSMenuItem *)item {
    if (item.menu == self.trustedMenu && item.isEnabled && !self.trustedMenuCanceled) {
        self.trustedMenuSelection = item.representedObject;
    }
}

- (NSMenu *)trustedMenuFromValue:(id)value {
    if (![value isKindOfClass:NSArray.class] || [value count] < 1 || [value count] > 24) return nil;
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
    menu.autoenablesItems = NO;
    NSMutableSet<NSString *> *identifiers = [NSMutableSet set];
    BOOL previousSeparator = YES;
    for (id row in value) {
        if (row == NSNull.null) {
            if (previousSeparator) return nil;
            [menu addItem:NSMenuItem.separatorItem];
            previousSeparator = YES;
            continue;
        }
        if (![row isKindOfClass:NSDictionary.class]) return nil;
        NSDictionary *fields = row;
        NSString *identifier = fields[@"id"], *title = fields[@"title"];
        id enabled = fields[@"enabled"], checked = fields[@"checked"];
        if (![identifier isKindOfClass:NSString.class] || !identifier.length || identifier.length > 64 ||
            [identifiers containsObject:identifier] || ![title isKindOfClass:NSString.class] || !title.length || title.length > 128 ||
            [title rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
            (enabled && CFGetTypeID((__bridge CFTypeRef)enabled) != CFBooleanGetTypeID()) ||
            (checked && CFGetTypeID((__bridge CFTypeRef)checked) != CFBooleanGetTypeID()) ||
            fields.count != 2 + (enabled != nil) + (checked != nil)) return nil;
        [identifiers addObject:identifier];
        NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:title action:@selector(chooseTrustedMenuItem:) keyEquivalent:@""];
        item.target = self;
        item.representedObject = identifier;
        item.enabled = !enabled || [enabled boolValue];
        item.state = [checked boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
        [menu addItem:item];
        previousSeparator = NO;
    }
    return previousSeparator ? nil : menu;
}

- (NSRect)trustedMenuAnchor:(id)value {
    if (![value isKindOfClass:NSArray.class] || [value count] != 6) return NSZeroRect;
    for (id number in value) {
        if (![number isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)number) == CFBooleanGetTypeID() || !isfinite([number doubleValue])) return NSZeroRect;
    }
    NSArray<NSNumber *> *rect = value;
    WKWebView *web = self.webView;
    NSRect viewport = web.bounds;
    CGFloat width = rect[2].doubleValue, height = rect[3].doubleValue;
    if (width <= 0 || height <= 0 || fabs(NSWidth(viewport) - rect[4].doubleValue) > 1 ||
        fabs(NSHeight(viewport) - rect[5].doubleValue) > 1) return NSZeroRect;
    CGFloat x = NSMinX(viewport) + rect[0].doubleValue;
    CGFloat y = web.isFlipped ? NSMinY(viewport) + rect[1].doubleValue : NSMaxY(viewport) - rect[1].doubleValue - height;
    NSRect local = NSMakeRect(x, y, width, height);
    if (!NSContainsRect(web.visibleRect, local)) return NSZeroRect;
    return [self.window convertRectToScreen:[web convertRect:local toView:nil]];
}

- (void)trackTrustedMenu:(NSMenu *)menu anchor:(NSRect)anchor screen:(NSScreen *)screen frontmost:(pid_t)frontmost {
    const CGFloat gap = 5;
    NSRect work = NSInsetRect(screen.visibleFrame, gap, gap);
    NSSize size = menu.size;
    CGFloat below = NSMinY(anchor) - gap;
    CGFloat above = NSMaxY(anchor) + gap + size.height;
    if (!NSIntersectsRect(anchor, work) || size.width > NSWidth(work) ||
        (below - size.height < NSMinY(work) && above > NSMaxY(work))) {
        [self finishTrustedMenu:nil];
        return;
    }
    CGFloat x = MIN(MAX(NSMinX(anchor), NSMinX(work)), NSMaxX(work) - size.width);
    CGFloat y = below - size.height >= NSMinY(work) ? below : above;
    self.trustedMenu = menu;
    BOOL chosen = [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(x, y) inView:nil];
    NSString *selection = nil;
    if (chosen && !self.trustedMenuCanceled && self.window.isKeyWindow &&
        NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == frontmost) {
        selection = self.trustedMenuSelection;
    }
    self.trustedMenu = nil;
    self.trustedMenuCanceled = NO;
    self.trustedMenuSelection = nil;
    [self finishTrustedMenu:selection];
}

- (BOOL)canShowWithTrustedFocusOwner {
    CDWindowController *owner = self.trustedFocusOwner;
    return self.trustedFocusFrontmost > 0 &&
        NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == self.trustedFocusFrontmost &&
        owner && !owner.closed && owner.window.visible && !owner.window.isMiniaturized &&
        owner.window.isKeyWindow && CDWebViewHasFirstResponder(owner);
}

- (void)clearTrustedFocusOwner {
    self.trustedFocusLink = nil;
    if (self.trustedFocusActivationObserver) {
        [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self.trustedFocusActivationObserver];
        self.trustedFocusActivationObserver = nil;
        ((NSPanel *)self.window).becomesKeyOnlyIfNeeded = self.trustedFocusOriginalKeyPolicy;
    }
    self.trustedFocusOwner = nil;
    self.trustedFocusFrontmost = 0;
}

- (BOOL)linkTrustedFocusOwner:(id)identifier {
    if (![identifier isKindOfClass:NSString.class] || [identifier length] < 1 || [identifier length] > 64 ||
        ![self.kind isEqualToString:@"floating"] || self.trustedFrameless || self.window.visible ||
        self.window.isMiniaturized || self.trustedFocusLink) return NO;
    CDWindowController *owner = CDWindows[CDWindowKey(self.sessionID, identifier)];
    if (owner == self || !owner.trustedSchemeHandler || !owner.trustedFrameless ||
        ![owner.sessionID isEqualToString:self.sessionID]) return NO;
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    pid_t frontmost = workspace.frontmostApplication.processIdentifier;
    self.trustedFocusOwner = owner;
    self.trustedFocusFrontmost = frontmost;
    if (![self canShowWithTrustedFocusOwner]) {
        [self clearTrustedFocusOwner];
        return NO;
    }
    self.trustedFocusOriginalKeyPolicy = ((NSPanel *)self.window).becomesKeyOnlyIfNeeded;
    NSUUID *link = NSUUID.UUID;
    self.trustedFocusLink = link;
    __weak typeof(self) weakSelf = self;
    self.trustedFocusActivationObserver = [workspace.notificationCenter addObserverForName:NSWorkspaceDidActivateApplicationNotification
        object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            CDWindowController *child = weakSelf;
            NSRunningApplication *application = note.userInfo[NSWorkspaceApplicationKey];
            // Invalidate even if the original foreground application returns before dismissal.
            if (child.trustedFocusLink == link && application.processIdentifier != frontmost) child.trustedFocusFrontmost = 0;
        }];
    return YES;
}

- (void)restoreTrustedOwnerFocus {
    CDWindowController *owner = self.trustedFocusOwner;
    pid_t frontmost = self.trustedFocusFrontmost;
    BOOL wasKey = self.window.isKeyWindow;
    [self clearTrustedFocusOwner];
    if (!owner || owner.closed || !owner.window.visible || owner.window.isMiniaturized ||
        !wasKey || frontmost <= 0 || NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier != frontmost) return;
    [owner.window makeKeyWindow];
    if (owner.window.isKeyWindow && !CDWebViewHasFirstResponder(owner)) [owner.window makeFirstResponder:owner.webView];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                  replyHandler:(void (^)(id, NSString *))reply {
    if (![message.name isEqualToString:@"opendeskTrustedMenu"] || ![self isTrustedMessage:message] ||
        controller != self.webView.configuration.userContentController ||
        ![message.world isEqual:WKContentWorld.pageWorld] || !self.bridgeReady || !self.navigationFinished) {
        reply(nil, @"Invalid trusted surface request");
        return;
    }
    NSDictionary *body = message.body;
    if (body.count != 2 || ![body[@"nonce"] isKindOfClass:NSString.class] ||
        ![body[@"nonce"] isEqualToString:self.trustedNonce] || (!body[@"ownerId"] && !body[@"json"])) {
        reply(nil, @"Invalid trusted surface request");
        return;
    }
    if (body[@"ownerId"]) {
        reply(@([self linkTrustedFocusOwner:body[@"ownerId"]]), nil);
        return;
    }
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    pid_t frontmost = workspace.frontmostApplication.processIdentifier;
    if (frontmost <= 0 || self.trustedMenuReply || !self.window.isKeyWindow || !self.window.visible ||
        self.window.isMiniaturized || !CDWebViewHasFirstResponder(self)) {
        reply(NSNull.null, nil);
        return;
    }
    NSString *json = body[@"json"];
    NSData *data = [json isKindOfClass:NSString.class] && json.length <= 65536 ? [json dataUsingEncoding:NSUTF8StringEncoding] : nil;
    id value = data && data.length <= 65536 ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
    NSMenu *menu = CDTrustedJSON(value) ? [self trustedMenuFromValue:value] : nil;
    if (!menu) {
        reply(nil, @"Invalid trusted menu items");
        return;
    }
    self.trustedMenuReply = reply;
    NSUUID *request = NSUUID.UUID;
    self.trustedMenuRequest = request;
    __weak typeof(self) weakSelf = self;
    self.trustedMenuActivationObserver = [workspace.notificationCenter addObserverForName:NSWorkspaceDidActivateApplicationNotification
        object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            CDWindowController *owner = weakSelf;
            NSRunningApplication *application = note.userInfo[NSWorkspaceApplicationKey];
            if (owner.trustedMenuRequest == request && application.processIdentifier != frontmost) [owner cancelTrustedMenu];
        }];
    // Bound the isolated geometry read, without interrupting a menu already being tracked.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        CDWindowController *owner = weakSelf;
        if (owner.trustedMenuRequest == request && !owner.trustedMenu) [owner cancelTrustedMenu];
    });

    [self.webView evaluateJavaScript:
        @"(() => { const b = document.activeElement;"
         "if (!document.hasFocus() || !b || !b.matches('button[aria-haspopup=menu]') || b.disabled ||"
         " (visualViewport && visualViewport.scale !== 1) || getComputedStyle(b).visibility !== 'visible') return null;"
         "for (let e = b; e; e = e.parentElement) if (Number(getComputedStyle(e).opacity) === 0) return null;"
         "const {x,y,width,height} = b.getBoundingClientRect();"
         "if (!b.contains(document.elementFromPoint(x + width / 2,y + height / 2))) return null;"
         "return [x,y,width,height,innerWidth,innerHeight]; })()"
        inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id value, NSError *error) {
            CDWindowController *owner = weakSelf;
            if (!owner.trustedMenuReply || owner.trustedMenuRequest != request) return;
            if (error || owner.closed || !owner.window.visible || !owner.window.isKeyWindow ||
                owner.window.isMiniaturized || !CDWebViewHasFirstResponder(owner) || owner.webView.window != owner.window || owner.webView.isHiddenOrHasHiddenAncestor ||
                workspace.frontmostApplication.processIdentifier != frontmost) {
                [owner finishTrustedMenu:nil];
                return;
            }
            NSRect anchor = [owner trustedMenuAnchor:value];
            if (!NSIsEmptyRect(anchor)) {
                NSPoint center = NSMakePoint(NSMidX(anchor), NSMidY(anchor));
                for (NSScreen *screen in NSScreen.screens) {
                    if (!NSPointInRect(center, screen.frame)) continue;
                    [owner trackTrustedMenu:menu anchor:anchor screen:screen frontmost:frontmost];
                    return;
                }
            }
            [owner finishTrustedMenu:nil];
        }];
}
