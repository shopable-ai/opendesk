// Linked only into the Demo's isolated Custom UI host.
- (void)emitDemoSoundMenuResult:(NSString *)action reason:(NSString *)reason {
  if (self.closed) return;
  NSDictionary *value = @{
    @"type": @"demoSoundMenuResult", @"action": action ?: NSNull.null, @"reason": reason
  };
  [self emitType:@"message" target:nil body:@{@"value": value} reason:nil];
}

- (void)cancelDemoSoundMenu:(NSString *)reason {
  if (self.demoMenuRequest) {
    self.demoMenuRequest = nil;
    [self emitDemoSoundMenuResult:nil reason:reason];
  }
  if (self.demoMenu && !self.demoMenuCancellation) {
    self.demoMenuCancellation = reason;
    [self.demoMenu cancelTracking];
  }
}

- (void)selectDemoSoundMenuItem:(NSMenuItem *)item {
  if (item.menu == self.demoMenu && item.enabled && !self.demoMenuCancellation) {
    self.demoMenuAction = item.representedObject;
  }
}

- (void)trackDemoSoundMenu:(NSString *)source anchor:(NSRect)anchor screen:(NSScreen *)screen {
  NSMenu *menu = [[NSMenu alloc] initWithTitle:@"录制声音"];
  menu.autoenablesItems = NO;
  NSArray *items = @[
    @[@"none", @"不录制声音"], @[@"system", @"系统声音"], @[@"microphone", @"麦克风"],
    @[@"unavailable", @"系统声音与外接麦克风混合录制（设备不可用）"], @[@"settings", @"声音设置…"]
  ];
  for (NSArray<NSString *> *entry in items) {
    NSString *action = entry[0];
    if ([action isEqualToString:@"settings"]) [menu addItem:NSMenuItem.separatorItem];
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:entry[1] action:@selector(selectDemoSoundMenuItem:) keyEquivalent:@""];
    item.target = self;
    item.representedObject = action;
    item.enabled = ![action isEqualToString:@"unavailable"];
    item.state = [action isEqualToString:source] ? NSControlStateValueOn : NSControlStateValueOff;
    [menu addItem:item];
  }

  const CGFloat gap = 5;
  NSRect work = NSInsetRect(screen.visibleFrame, gap, gap);
  NSSize size = menu.size;
  if (!NSIntersectsRect(anchor, work) || size.width > NSWidth(work) || size.height > NSHeight(work)) {
    [self emitDemoSoundMenuResult:nil reason:@"outsideWorkArea"];
    return;
  }
  CGFloat below = NSMinY(anchor) - gap;
  CGFloat above = NSMaxY(anchor) + gap + size.height;
  BOOL belowFits = below - size.height >= NSMinY(work);
  BOOL aboveFits = above <= NSMaxY(work);
  if (!belowFits && !aboveFits) {
    [self emitDemoSoundMenuResult:nil reason:@"noRoomBesideAnchor"];
    return;
  }
  CGFloat x = MIN(MAX(NSMinX(anchor), NSMinX(work)), NSMaxX(work) - size.width);
  CGFloat y = belowFits ? below : above;
  self.demoMenu = menu;
  __weak typeof(self) weakSelf = self;
  id deactivate = [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidResignActiveNotification
    object:NSApp queue:nil usingBlock:^(__unused NSNotification *note) {
      [weakSelf cancelDemoSoundMenu:@"appDeactivated"];
    }];
  [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(x, y) inView:nil];
  [NSNotificationCenter.defaultCenter removeObserver:deactivate];
  NSString *action = self.demoMenuCancellation ? nil : self.demoMenuAction;
  NSString *reason = self.demoMenuCancellation ?: (action ? @"selected" : @"dismissed");
  self.demoMenu = nil;
  self.demoMenuCancellation = nil;
  self.demoMenuAction = nil;
  [self emitDemoSoundMenuResult:action reason:reason];
}

- (void)openDemoSoundMenu:(id)source {
  if (self.demoMenu || self.demoMenuRequest) return;
  if (![@[@"none", @"system", @"microphone"] containsObject:source ?: NSNull.null] ||
      !NSApp.active || !self.window.isKeyWindow || !self.window.visible || self.window.isMiniaturized) {
    [self emitDemoSoundMenuResult:nil reason:@"inactiveTrigger"];
    return;
  }
  NSUUID *request = NSUUID.UUID;
  self.demoMenuRequest = request;
  __weak typeof(self) weakSelf = self;
  // Read the actual focused trigger from the current WKWebView, in an isolated script world.
  [self.webView evaluateJavaScript:
    @"(() => { const b = document.querySelector('button#sound[aria-haspopup=menu]');"
     "if (!b || b.disabled || document.activeElement !== b || getComputedStyle(b).visibility !== 'visible') return null;"
     "for (let e = b; e; e = e.parentElement) if (Number(getComputedStyle(e).opacity) === 0) return null;"
     "const {x, y, width, height} = b.getBoundingClientRect();"
     "if (!b.contains(document.elementFromPoint(x + width / 2, y + height / 2))) return null;"
     "return [x, y, width, height, innerWidth, innerHeight]; })()"
    inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id value, NSError *error) {
      CDWindowController *controller = weakSelf;
      if (!controller || controller.demoMenuRequest != request) return;
      controller.demoMenuRequest = nil;
      WKWebView *web = controller.webView;
      NSWindow *window = controller.window;
      if (error || controller.closed || !window.visible || window.isMiniaturized ||
          !NSApp.active || !window.isKeyWindow || web.window != window || web.isHiddenOrHasHiddenAncestor ||
          ![value isKindOfClass:NSArray.class] || [value count] != 6) {
        [controller emitDemoSoundMenuResult:nil reason:@"invalidAnchor"];
        return;
      }
      for (id number in value) {
        if (![number isKindOfClass:NSNumber.class] || !isfinite([number doubleValue])) {
          [controller emitDemoSoundMenuResult:nil reason:@"invalidAnchor"];
          return;
        }
      }
      NSArray<NSNumber *> *rect = value;
      NSRect viewport = web.bounds;
      CGFloat x = rect[0].doubleValue, y = rect[1].doubleValue;
      CGFloat width = rect[2].doubleValue, height = rect[3].doubleValue;
      if (width <= 0 || height <= 0 || fabs(NSWidth(viewport) - rect[4].doubleValue) > 1 ||
          fabs(NSHeight(viewport) - rect[5].doubleValue) > 1) {
        [controller emitDemoSoundMenuResult:nil reason:@"invalidAnchor"];
        return;
      }
      NSRect local = NSMakeRect(NSMinX(viewport) + x,
        web.isFlipped ? NSMinY(viewport) + y : NSMaxY(viewport) - y - height, width, height);
      if (!NSContainsRect(web.visibleRect, local)) {
        [controller emitDemoSoundMenuResult:nil reason:@"invalidAnchor"];
        return;
      }
      NSRect anchor = [window convertRectToScreen:[web convertRect:local toView:nil]];
      NSPoint center = NSMakePoint(NSMidX(anchor), NSMidY(anchor));
      for (NSScreen *screen in NSScreen.screens) {
        if (!NSPointInRect(center, screen.frame)) continue;
        [controller trackDemoSoundMenu:source anchor:anchor screen:screen];
        return;
      }
      [controller emitDemoSoundMenuResult:nil reason:@"outsideWorkArea"];
    }];
}
