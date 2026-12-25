'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const root = path.resolve(__dirname, '../..');
const builder = fs.readFileSync(path.join(root, 'scripts/build_macos_app.sh'), 'utf8');

// Execute only identity selection and plist rendering, never the build/sign/launch steps.
test('only the known Finder Prompt Shortcuts outer bundle opts into Dock activation', () => {
  const selection = builder.slice(builder.indexOf('APP_MODE_PACKAGE='), builder.indexOf("LEGACY_APP_ROOT=''"));
  const plist = builder.match(/cat > "\$\{PLIST_PATH\}" <<EOF\n([\s\S]*?)\nEOF/)[1];
  for (const [pkg, id, agent] of [
    ['apps/codex-prompt-shortcuts', '', false],
    ['apps/codex-prompt-shortcuts', 'com.example.custom', true],
    ['apps/opendesk', '', true],
    ['apps/screen-recorder', '', true],
    ['', '', true],
    ['examples/app-mode/basic', '', true],
  ]) {
    const output = execFileSync('/bin/bash', ['-c', `${selection}\ncat <<EOF\n${plist}\nEOF`], {
      encoding: 'utf8', cwd: root,
      env: { ...process.env, ROOT_DIR: root, OPENDESK_PRODUCT_APP_NAME: 'OpenDesk.app',
        APP_MODE_PACKAGE: pkg ? path.join(root, pkg) : '', BUNDLE_ID: id,
        DIST_DIR: path.join(root, '.runtime/tests/prompt-dock-layout') },
    });
    assert.match(output, new RegExp(`<key>LSUIElement</key>\\s*<${agent}/>`), pkg || 'template');
  }
  assert.match(builder, /plutil -insert LSUIElement -bool true "\$\{UI_HOST_PLIST\}"/);
});

test('native reopen policy and events survive redundant activation and reject stale lifecycles', {
  skip: process.platform !== 'darwin', timeout: 30000,
}, t => {
  const parent = path.join(root, '.runtime/tests/app-package');
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'native-reopen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'main.m');
  fs.writeFileSync(source, `
#include ${JSON.stringify(path.join(root, 'pkg/appshell/native_darwin.m'))}
#include <assert.h>
// These tests use NSObject doubles only: no NSApplication, WindowServer,
// real clipboard, TCC, user library, or desktop process is created.
@interface TestApplication : NSObject
@property(nonatomic) NSApplicationActivationPolicy policy;
@property(nonatomic) BOOL reject;
@property(nonatomic) int transitions;
@property(nonatomic, getter=isRunning) BOOL running;
@property(nonatomic, assign) id delegate;
- (NSApplicationActivationPolicy)activationPolicy;
- (BOOL)setActivationPolicy:(NSApplicationActivationPolicy)policy;
@end
@implementation TestApplication
- (NSApplicationActivationPolicy)activationPolicy { return self.policy; }
- (BOOL)setActivationPolicy:(NSApplicationActivationPolicy)policy {
    self.transitions++;
    if (self.reject) return NO;
    self.policy = policy;
    return YES;
}
@end
static int events[16], count;
static BOOL detachWhenReady;
void opendeskAppShellDarwinReopenEvent(uint64_t generation, int event) {
    assert(generation == 42);
    events[count++] = event;
    if (detachWhenReady && event == ODAppShellReopenReady) ODAppShellController = nil;
}
void opendeskAppShellDarwinAction(char *a, char *s) { assert(0); }
void opendeskAppShellDarwinPromptAction(uint64_t generation, char *itemID) { assert(0); }
void opendeskAppShellDarwinOpenDocument(char *p) { assert(0); }
void opendeskAppShellDarwinOpenURL(char *p) { assert(0); }
void opendeskAppShellDarwinPersonalMenuResponse(uintptr_t t, int r) { assert(0); }
void ODAppShellCloseMenuEditor(void) { assert(0); }
int main(void) { @autoreleasepool {
    assert(ODReopenActivationPolicy(@{@"CFBundleIdentifier": @"com.opendesk.prompt-shortcuts.dev", @"LSUIElement": @NO}) == NSApplicationActivationPolicyRegular);
    assert(ODReopenActivationPolicy(@{@"CFBundleIdentifier": @"com.opendesk.prompt-shortcuts.dev", @"LSUIElement": @YES}) == NSApplicationActivationPolicyAccessory);
    assert(ODReopenActivationPolicy(@{@"CFBundleIdentifier": @"com.opendesk.prompt-shortcuts.dev"}) == NSApplicationActivationPolicyAccessory);
    assert(ODReopenActivationPolicy(@{@"CFBundleIdentifier": @"com.opendesk.ui-host", @"LSUIElement": @NO}) == NSApplicationActivationPolicyAccessory);
    assert(ODReopenActivationPolicy(@{@"CFBundleIdentifier": @"com.opendesk.prompt-shortcuts.linked", @"LSUIElement": @NO}) == NSApplicationActivationPolicyRegular);
    assert(ODReopenActivationPolicy(@{}) == NSApplicationActivationPolicyAccessory);
    TestApplication *app = [TestApplication new];
    app.policy = NSApplicationActivationPolicyAccessory;
    app.reject = YES;
    assert(ODEnsureReopenActivationPolicy((NSApplication *)app, NSApplicationActivationPolicyAccessory));
    assert(app.transitions == 0);
    assert(!ODEnsureReopenActivationPolicy((NSApplication *)app, NSApplicationActivationPolicyRegular));
    app.reject = NO;
    assert(ODEnsureReopenActivationPolicy((NSApplication *)app, NSApplicationActivationPolicyRegular));
    ODAppShellStatusController *controller = [ODAppShellStatusController new];
    ODAppShellReopenDelegate *delegate = [ODAppShellReopenDelegate new];
    delegate.generation = 42;
    controller.reopenGeneration = 42;
    controller.appDelegate = delegate;
    ODAppShellController = controller;
    app.delegate = delegate;
    ODNotifyReopenReady(42, (NSApplication *)app);
    assert(count == 0); // not running
    app.running = YES;
    ODNotifyReopenReady(41, (NSApplication *)app);
    app.delegate = nil;
    ODNotifyReopenReady(42, (NSApplication *)app);
    assert(count == 0); // stale generation or lost ownership
    app.delegate = delegate;
    ODNotifyReopenReady(42, (NSApplication *)app);
    assert(count == 2 && events[0] == ODAppShellReopenReady && events[1] == ODAppShellReopenLaunched);
    ODNotifyReopenReady(42, (NSApplication *)app);
    assert(count == 2); // cold open exactly once
    [delegate applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:YES];
    [delegate applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:NO];
    assert(count == 4 && events[2] == ODAppShellReopenRequested && events[3] == ODAppShellReopenRequested);
    [delegate applicationShouldTerminate:(NSApplication *)app];
    assert(count == 5 && events[4] == ODAppShellReopenQuitRequested);
    delegate.generation = 0;
    [delegate applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:NO];
    assert(count == 5);
    ODAppShellController = nil;
    ODNotifyReopenReady(42, (NSApplication *)app);
    assert(count == 5);
    // Reentrant shutdown at readiness must not emit a cold open afterwards.
    ODAppShellController = controller;
    controller.reopenReady = NO;
    detachWhenReady = YES;
    ODNotifyReopenReady(42, (NSApplication *)app);
    assert(count == 6 && events[5] == ODAppShellReopenReady && !ODAppShellController);
    [delegate release]; [controller release]; [app release];
} return 0; }
`);
  const binary = path.join(dir, 'native-reopen-test');
  execFileSync('/usr/bin/clang', ['-fblocks', '-Werror', '-Wno-unused-parameter', '-Wno-deprecated-declarations', source,
    '-framework', 'Cocoa', '-o', binary], { encoding: 'utf8' });
  execFileSync(binary, [], { encoding: 'utf8' });
});
