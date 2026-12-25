'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..', '..');

function source(relative) {
  return fs.readFileSync(path.join(repo, relative), 'utf8');
}

function createSpec(relative, marker) {
  const text = source(relative);
  const start = text.indexOf(marker);
  assert.notEqual(start, -1, `${relative} is missing its ${marker} window declaration`);
  const end = text.indexOf('\n        });', start);
  return text.slice(start, end === -1 ? start + 1800 : end);
}

test('all OpenDesk full-page windows use normal, non-topmost specifications', () => {
  const pages = [
    ['apps/opendesk/flow-runner/controller.js', 'id: `flowRunnerList', 'Flow Runner List'],
    ['apps/opendesk/recorder/recording-history.js', 'const window = await ui.createWindow({', 'Recorder History'],
    ['apps/opendesk/scheduler-center.js', 'id: `schedulerHistory', 'Scheduler History'],
    ['apps/opendesk/scheduler-center.js', 'id: `schedulerCenter', 'Scheduler Center'],
    ['apps/ai-assistant/controller.js', 'id: mainWindowId', 'AI Assistant'],
    ['apps/opendesk/developer-tools.js', 'id: `openDeskStatus', 'Developer Status'],
    ['apps/opendesk/permissions-center.js', 'id: `permissionsCenter', 'Permissions Center'],
    ['apps/opendesk/runtime-log.js', 'id: `runtimeLog', 'Runtime Log'],
  ];

  for (const [relative, marker, label] of pages) {
    const spec = createSpec(relative, marker);
    assert.match(spec, /kind:\s*'normal'/, `${label} must be a normal window`);
    assert.match(spec, /alwaysOnTop:\s*false/, `${label} must not request permanent topmost`);
    assert.doesNotMatch(spec, /kind:\s*'floating'|alwaysOnTop:\s*true/, `${label} must not acquire panel/topmost semantics`);
  }
});

test('only compact native control bars retain intentional floating topmost behavior', () => {
  const flowRunner = source('apps/opendesk/flow-runner/controller.js');
  const recorder = source('apps/opendesk/recorder/controller-core.js');

  for (const [label, text] of [['Flow Runner control bar', flowRunner], ['Recorder control bar', recorder]]) {
    assert.match(text, /new Floating(?:WindowAPI)?\s*\([\s\S]{0,700}?alwaysOnTop:\s*true/, `${label} must remain an intentional floating control`);
  }
});

test('native hosts preserve normal page activation without tool, panel, or topmost promotion', () => {
  const mac = source('pkg/customui/machost/native_darwin.m');
  assert.match(mac, /@interface CDHostWindow\s*:\s*NSWindow\b/);
  const windows = source('pkg/customui/winhost/Host.cs');
  const web = source('pkg/customui/winhost/WebSurface.cs');

  assert.match(mac, /if \(\[kind isEqualToString:@"floating"\]\)[\s\S]*?NSPanel[\s\S]*?else \{[\s\S]*?CDHostWindow\.class/, 'macOS must reserve NSPanel for explicit floating surfaces');
  assert.match(mac, /controller\.alwaysOnTop \? NSFloatingWindowLevel : NSNormalWindowLevel/, 'macOS normal windows must use NSNormalWindowLevel');
  assert.match(mac, /if \(controller\.window\.isMiniaturized\) \[controller\.window deminiaturize:nil\];/, 'macOS normal-window show must restore a minimized page');
  assert.doesNotMatch(mac, /addChildWindow:|parentWindow/, 'macOS Custom UI host must not create Z-order ownership between product pages');

  assert.match(windows, /ShowInTaskbar=!floating/, 'Windows normal pages must not inherit tool-window visibility');
  assert.match(windows, /Form\.NonActivating=floating/, 'Windows nonactivation must be limited to explicit floating surfaces');
  assert.match(windows, /Form\.WindowState==FormWindowState\.Minimized\)Form\.WindowState=FormWindowState\.Normal/, 'Windows normal-window show must restore a minimized page');
  assert.match(web, /J\.S\(spec,"kind"\)=="floating"\?FormBorderStyle\.SizableToolWindow:FormBorderStyle\.Sizable/, 'Windows tool-window chrome must be limited to explicit floating surfaces');
});

test('Windows full pages expose the native caption buttons and dark pages retain a system fallback', () => {
  const native = source('pkg/customui/winhost/Native.cs');
  const web = source('pkg/customui/winhost/WebSurface.cs');
  assert.doesNotMatch(native, /base\.CreateParams;\s*p\.ExStyle\s*\|=\s*0x80/);
  assert.match(native, /if\s*\(!ShowInTaskbar\)/);
  assert.match(web, /Form\.MinimizeBox\s*=\s*Form\.ShowInTaskbar/);
  assert.match(native, /DwmSetWindowAttribute/);
  assert.match(native, /SystemInformation\.HighContrast/);
  assert.match(native, /OperatingSystem\.IsWindowsVersionAtLeast\(10, 0, 22000\)/);
});

test('narrow non-activating Windows toolbars keep native drag, close and an accessible name', () => {
  const bar = source('pkg/customui/winhost/ToolbarSurface.cs');
  assert.match(bar, /FormBorderStyle.FixedToolWindow/);
  assert.match(bar, /Form.NonActivating=true/);
  assert.match(bar, /Form.DarkCaption=true/);
  assert.match(bar, /"vertical" && desired.Width <= 60/);
  assert.match(bar, /Form.AccessibleName = Form.Text;\s*Form.Text = string.empty;/i);
  assert.doesNotMatch(source('apps/opendesk/flow-runner/player-controller.js'), /openList\('player-manage'\)/);
});

test('Windows single-row toolbars preserve switch semantics and report the font used to draw their symbols', () => {
  const bar = source('pkg/customui/winhost/ToolbarSurface.cs');
  assert.match(bar, /class CompactSwitch : CheckBox/);
  assert.match(bar, /Checked \? track\.Right/);
  assert.match(bar, /new CompactSwitch/);
  assert.match(bar, /"orientation"\) == "horizontal"/);
  assert.match(bar, /Icons\.Symbol\(.*\)/);
  assert.match(bar, /\["fontFamily"\].*family/);
  assert.match(bar, /CheckBox check=>JsonValue.Create\(check.Checked\)/);
});

test('Win11 compact controls use visible icon and frame bounds, including restored pages', () => {
  const native = source('pkg/customui/winhost/RoundedFrame.cs');
  const bar = source('pkg/customui/winhost/ToolbarSurface.cs');
  assert.match(native, /Native\.RoundedRegion\(Size, DeviceDpi/);
  assert.match(native, /g\.ExcludeClip\(client\)/);
  assert.match(native, /getTitleBarInfoEx/);
  assert.match(native, /WindowState != FormWindowState.Normal/);
  assert.match(native, /DpiChanged.*UpdateCorners/);
  assert.match(bar, /PaintTile\(e.Graphics/);
  assert.match(bar, /path.GetBounds\(\)/);
  assert.match(bar, /EnableRoundedFrame/);
  assert.match(source('pkg/customui/winhost/WebSurface.cs'), /EnableRoundedFrame/);
});
