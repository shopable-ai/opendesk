'use strict';

// The preparation wrapper owns the fixture, permissions, and independent USB listener.
// Reuses the local fixture and inspect-only command from tests/esp32-draft.
const tools = Execution.env.OPENDESK_DRAFT_TOOLS;
const output = Execution.env.OPENDESK_DRAFT_OUTPUT;
const title = 'OpenDesk ESP32 Draft Fixture';
const bundle = 'com.opendesk.esp32-draft-fixture';
const app = tools + '/OpenDeskDraftFixture.app';
const executable = app + '/Contents/MacOS/OpenDeskDraftFixture';
const editorId = 'fixture.draft.editor';
const inputSource = 'com.apple.inputmethod.SCIM.ITABC';
const controlledChange = Execution.env.OPENDESK_DRAFT_CONTROLLED_CHANGE;
const finalDraft = '你好，最近怎样';
const phases = [
  { name: 'nihao', keys: 'nihao', committed: '', composition: true },
  { name: 'space1', keys: ' ', committed: '你好' },
  { name: 'comma', keys: ',', committed: '你好，' },
  { name: 'zuijin', keys: 'zuijin', committed: '你好，', composition: true },
  { name: 'space2', keys: ' ', committed: '你好，最近' },
  { name: 'zenyang', keys: 'zenyang', committed: '你好，最近', composition: true },
  { name: 'space3', keys: ' ', committed: finalDraft },
];

const report = { scenario: 'fixture', scriptPath: Execution.scriptPath, checks: {}, phases: [],
  keyCommandsAttempted: 0, commandStarts: {} };
const shape = ({ x, y, width, height }) => [x, y, width, height];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const token = (value) => typeof value === 'string' && value.length > 0;
const write = (name, value) => File.writeJSON(output + '/' + name, value, { createDirs: false });
const read = (name) => File.readJSON(output + '/' + name, { maxBytes: 96 * 1024 });

let initial;
let ref;
let lastAttempt;
let inFlight;

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

function failure(error) {
  return { name: error.name, code: error.code, message: error.message, operation: error.operation, evidence: error.evidence };
}

function run(command, args) {
  const name = command.slice(command.lastIndexOf('/') + 1);
  report.commandStarts[name] = (report.commandStarts[name] || 0) + 1;
  return Command.run(command, args, { timeout: 14000, maxOutputBytes: 96 * 1024, emitOutput: false });
}

async function activeWindow() {
  const current = await window.getActiveWindow();
  const instances = App.get({ bundleId: bundle })?.instances;
  const instance = instances?.[0];
  const target = {
    instanceCount: instances?.length ?? 0,
    appPathMatches: instance?.path === app,
    instanceExecutableMatches: instance?.executablePath === executable,
    pidMatches: current?.pid === instance?.pid && !!instance,
    launchTimeKnown: !!instance?.launchedAt,
    foregroundExecutableMatches: current?.exePath === executable,
  };
  if (target.instanceCount !== 1 || Object.values(target).slice(1).some(value => !value)) {
    report.targetAppGuard = target;
    throw new Error('target_app_not_foreground');
  }
  check(current.isForeground && current.hasFocus && current.title === title &&
    Number.isSafeInteger(current.pid) && current.pid > 0 &&
    Number.isSafeInteger(current.handle) && current.handle > 0 &&
    current.id === 'darwin:' + current.pid + ':native:' + current.handle &&
    shape(current).every(Number.isFinite) && current.width > 0 && current.height > 0,
  'target_window_not_focused_or_unresolved');
  if (initial) {
    check(current.id === initial.id && instance.launchedAt === report.window.launchedAt &&
      same(shape(current), shape(initial)), 'window_identity_or_geometry_changed');
  } else {
    report.window = { id: current.id, pid: current.pid, handle: current.handle, title,
      rect: shape(current), bundle, executable, launchedAt: instance.launchedAt };
  }
  return current;
}

function isEditor(node) {
  return node.identifier === editorId && ['AXTextArea', 'AXTextField'].includes(node.nativeRole);
}

async function locateEditor() {
  const limits = { within: initial, maxDepth: 16, maxNodes: 128, timeout: 3000 };
  const tree = await Accessibility.snapshot({ ...limits,
    properties: ['nativeRole', 'identifier', 'enabled', 'focused'] });
  const candidates = [];
  let modal = false;
  function visit(node, ancestors) {
    const roles = ancestors.concat(node.nativeRole);
    if (node.identifier === editorId) candidates.push({ node, roles });
    if (node.nativeRole === 'AXSheet' || node.nativeRole === 'AXDialog') modal = true;
    for (const child of node.children || []) visit(child, roles);
  }
  if (tree.root) visit(tree.root, []);
  report.ax = { complete: tree.complete, reason: tree.reason, candidates: candidates.length, modal };
  check(tree.complete && !tree.truncated && candidates.length === 1 && !modal,
    'ax_editor_search_incomplete_or_ambiguous');
  const { node, roles } = candidates[0];
  report.ax.editorPath = roles;
  check(isEditor(node) && node.focused === true && node.enabled === true, 'ax_editor_not_focused_or_enabled');
  ref = await Accessibility.find({ identifier: editorId }, limits);
  check(ref, 'ax_editor_ref_unavailable');
}

async function readEditor() {
  await activeWindow();
  const { properties: p } = await Accessibility.read(ref, {
    properties: ['nativeRole', 'identifier', 'enabled', 'focused', 'bounds', 'value', 'textInputState'],
  });
  check(isEditor(p) && p.enabled === true && p.focused === true && typeof p.value === 'string', 'ax_editor_invalid');
  const selection = p.textInputState?.selection;
  check(selection?.length === 0 && selection.location >= 0 && selection.location <= p.value.length,
    'ax_caret_unavailable_or_selection_active');
  const bounds = p.bounds;
  check(bounds?.coordinateSpace === 'screen' && shape(bounds).every(Number.isFinite) &&
    bounds.width > 0 && bounds.height > 0 && bounds.x >= initial.x && bounds.y >= initial.y &&
    bounds.x + bounds.width <= initial.x + initial.width && bounds.y + bounds.height <= initial.y + initial.height,
  'ax_editor_bounds_unavailable');
  const range = p.textInputState.markedRange;
  return { value: p.value, caret: selection.location, box: shape(bounds),
    markedRange: range ? { location: range.location, length: range.length } : null };
}

async function readFixture() {
  const receipt = await read('fixture-state.json');
  check(receipt?.pid === initial.pid && receipt.windowID === initial.handle &&
    receipt.editable === true,
    'appkit_receipt_identity_mismatch');
  const { pid, windowID, editorValue, selection, markedText, markedRange, changes, enterEvents, submitAttempts, submissionEvents,
    editable, setMarkedTextCalls, insertTextCalls } = receipt;
  return { pid, windowID, editorValue, selection, markedText, markedRange, changes, enterEvents, submitAttempts, submissionEvents,
    editable, setMarkedTextCalls, insertTextCalls };
}

function noSubmission(state) {
  return state.enterEvents === 0 && state.submitAttempts === 0 && same(state.submissionEvents, []);
}

async function observe() {
  return { ax: await readEditor(), appKit: await readFixture() };
}

function matches({ ax, appKit }, { committed, spelling }) {
  if (!noSubmission(appKit) || ax.caret !== ax.value.length || appKit.editorValue !== ax.value ||
      !same(appKit.selection, [ax.caret, 0])) return false;
  if (!spelling) {
    return ax.value === committed && appKit.markedText === false && !(ax.markedRange?.length > 0);
  }
  return ax.value.startsWith(committed) && ax.value.slice(committed.length).replace(/ /g, '') === spelling &&
    ax.markedRange?.location === committed.length && ax.markedRange.length === ax.value.length - committed.length &&
    appKit.markedText === true && same(appKit.markedRange, [ax.markedRange.location, ax.markedRange.length]);
}

async function inspectTarget(expected, state) {
  let result;
  try {
    result = await run(tools + '/draft-hid', ['inspect', String(initial.pid), String(initial.handle), 'fixture']);
  } catch (error) {
    report.nativeInspectionFailure = { ...failure(error), stdout: error.stdout, stderr: error.stderr };
    throw error;
  }
  const inspection = JSON.parse(result.stdout);
  report.lastInspection = inspection;
  check(inspection.found === true && inspection.focused === true, 'native_editor_not_focused');
  check(inspection.inputSource === inputSource, 'apple_simplified_pinyin_required');
  check(inspection.modifiersClear === true, 'keyboard_modifiers_active');
  check(inspection.empty === (expected.committed === '' && !expected.spelling) &&
    inspection.caret === state.ax.caret && inspection.selectionLength === 0 &&
    inspection.bounds && same(shape(inspection.bounds), state.ax.box), 'native_editor_state_disagrees');
  return inspection;
}

async function guardedState(expected) {
  const state = await observe();
  check(matches(state, expected), 'unexpected_draft_or_composition_before_input');
  const inspection = await inspectTarget(expected, state);
  const current = await observe();
  check(same(state.ax, current.ax) && same(state.appKit, current.appKit), 'draft_changed_during_native_inspection');
  await activeWindow();
  return { ...current, inspection };
}

async function settle(expected, attempt) {
  // AX and the independently written AppKit receipt can update on different event turns.
  const deadline = Date.now() + 1200;
  do {
    attempt.after = await observe();
    if (matches(attempt.after, expected)) return;
    await sleep(45);
  } while (Date.now() < deadline);
  throw new Error('expected_draft_or_composition_not_observed');
}

function usageFor(key) {
  return key === ' ' ? 0x2c : key === ',' ? 0x36 : key.charCodeAt(0) - 93;
}

async function tap(cursor, row, key, before, after, controlledProbe = false) {
  const number = report.keyCommandsAttempted + 1;
  const file = 'tap-' + String(number).padStart(2, '0') + '.json';
  const request = { cursor, usage: usageFor(key), targetPid: initial.pid, targetWindowId: initial.handle,
    targetFocusIdentifier: editorId, targetInputSource: inputSource };
  check(request.usage !== 0x28 && request.usage !== 0x58, 'enter_forbidden');
  const attempt = { number, phase: row.name, key, request, state: 'prepared' };
  row.taps.push(file);
  await write(file, attempt);
  try {
    attempt.before = await guardedState(before);
    if (row.taps.length === 1) row.before = attempt.before;
    attempt.state = 'armed';
    await write(file, attempt);
    const fresh = await guardedState(before);
    check(same(fresh, attempt.before), 'target_changed_after_arming');
    check(!controlledProbe, 'controlled_change_not_detected');
  } catch (error) {
    attempt.state = 'guard_rejected';
    attempt.error = failure(error);
    await write(file, attempt);
    throw error;
  }

  report.keyCommandsAttempted++;
  inFlight = attempt;
  attempt.startedEpochMs = Date.now();
  try {
    attempt.result = HardwareKeyboard.tap(request);
    attempt.state = 'returned';
  } catch (error) {
    attempt.state = 'unknown';
    attempt.error = failure(error);
  }
  attempt.endedEpochMs = Date.now();
  await write(file, attempt); // Keep the raw response even if validation or UI read-back fails.
  check(attempt.state !== 'unknown', 'tap_outcome_unknown');
  const result = attempt.result;
  check(result?.state === 'acknowledged', 'tap_' + (result?.state || 'invalid_response'));
  check(result.usage === request.usage && result.device?.id === report.checks.device.device?.id && token(result.cursor) &&
    Number.isInteger(result.sequence) && result.sequence > (lastAttempt?.sequence ?? 0) && result.sequence <= 0xffffffff &&
    typeof result.txMonotonicNs === 'string' && /^[1-9][0-9]*$/.test(result.txMonotonicNs) &&
    result.ack?.acknowledgedSequence === result.sequence && result.ack.commandAccepted === true && result.ack.commandExecuted === true &&
    result.ack.hidReportSent === true && result.ack.resultCode === 0, 'tap_ack_invalid');
  check(result.release === 'verified', 'tap_release_unverified');
  lastAttempt = result;
  try {
    await settle(after, attempt);
    attempt.state = 'observed';
  } catch (error) {
    attempt.error = failure(error);
    throw error;
  } finally {
    await write(file, attempt);
  }
  inFlight = undefined;
  return { cursor: result.cursor, observed: attempt.after };
}

async function verifyFocusLoss() {
  // The opt-in evidence runner owns the focus change and signals when to recheck.
  await write('focus-request.json', { pid: initial.pid, windowID: initial.handle, phase: 'nihao', keysCompleted: report.keyCommandsAttempted });
  await waitForReady('focus-ready.json');
}

async function waitForReady(name) {
  const deadline = Date.now() + 8000;
  while (!File.stat(output + '/' + name)) {
    check(Date.now() < deadline, 'fixture_probe_timed_out');
    await sleep(45);
  }
}

async function verifySameProcessFocusLoss(cursor) {
  await verifyFocusLoss();
  const competing = await read('focus-ready.json');
  check(competing.pid === initial.pid && competing.windowID > 0 && competing.windowID !== initial.handle,
    'same_process_fixture_identity_mismatch');
  let current;
  const deadline = Date.now() + 1400;
  do {
    current = await window.getActiveWindow();
    if (current.isForeground && current.hasFocus && current.pid === competing.pid && current.handle === competing.windowID) break;
    await sleep(45);
  } while (Date.now() < deadline);
  report.competingWindow = { pid: current.pid, handle: current.handle, isForeground: current.isForeground, hasFocus: current.hasFocus };
  check(current.isForeground && current.hasFocus && current.pid === competing.pid && current.handle === competing.windowID,
    'same_process_window_switch_not_observed');
  check(competing.focused === true && competing.value === '预留草稿' && same(competing.selection, [4, 0]) &&
    competing.markedText === false && noSubmission(competing) && current.title === competing.title &&
    current.exePath === executable, 'competing_editor_not_ready');
  const result = HardwareKeyboard.tap({ cursor, usage: usageFor('n'), targetPid: initial.pid, targetWindowId: initial.handle,
    targetFocusIdentifier: editorId, targetInputSource: inputSource });
  report.nativeFocusGuard = { competing, result };
  await write('focus-checked.json', { state: result.state });
  const finalDeadline = Date.now() + 1400;
  while (!File.stat(output + '/focus-final.json')) {
    check(Date.now() < finalDeadline, 'competing_editor_readback_missing');
    await sleep(45);
  }
  const after = await read('focus-final.json');
  report.nativeFocusGuard.after = after;
  check(result.state === 'target_changed' && !('sequence' in result) && !('ack' in result) &&
    same(competing, after), 'native_window_guard_not_verified');
  return 'same_process_focus_loss_verified';
}

async function main() {
  initial = await activeWindow();
  await locateEditor();
  const info = await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', app + '/Contents/Info.plist']);
  const version = JSON.parse(info.stdout);
  check(version.CFBundleIdentifier === bundle && version.CFBundleShortVersionString === '1.1' &&
    version.CFBundleVersion === '2', 'fixture_version_outside_profile');
  report.checks.fixtureVersion = { version: version.CFBundleShortVersionString, build: version.CFBundleVersion };
  const baseline = await observe();
  let expected = { committed: '', spelling: '' };
  report.checks.empty = matches(baseline, expected);
  report.checks.baseline = baseline;
  report.pre = baseline;
  check(report.checks.empty, 'existing_or_unrecognized_draft_preserved');
  report.pre = await guardedState(expected);
  check(typeof HardwareKeyboard !== 'undefined' && typeof HardwareKeyboard.status === 'function' &&
    typeof HardwareKeyboard.tap === 'function', 'esp32_hid_runtime_api_unavailable');
  const device = HardwareKeyboard.status();
  // The macOS runner reads the deviceId receipt key for physical-edge reconciliation.
  report.checks.device = device.device ? { ...device, deviceId: device.device.id } : device;
  check(device?.state === 'ready', 'device_' + (device?.state || 'invalid_response'));
  check(token(device.cursor) && /^[0-9a-f]{16}$/.test(device.device?.id) &&
    device.device?.id === Execution.env.OPENDESK_DRAFT_HID_DEVICE && device.device?.firmware === '0.2.0-usb-dev' &&
    device.status?.connectionFlags === 1 && device.status.stuckFlags === 0 && device.status.queueDepth === 0,
  'device_identity_unverified');
  if (Execution.env.OPENDESK_DRAFT_PREFLIGHT === '1') {
    await guardedState(expected);
    return 'preflight_verified';
  }
  if (Execution.env.OPENDESK_DRAFT_SAME_PROCESS_FOCUS_LOSS === '1') return verifySameProcessFocusLoss(device.cursor);
  let cursor = device.cursor;
  await write('observation.json', report);
  const cancelHeld = Execution.env.OPENDESK_DRAFT_CANCEL_HELD === '1';
  check(!controlledChange || ['selection', 'input-source', 'composition'].includes(controlledChange),
    'unknown_controlled_change');

  for (const phase of phases) {
    const row = { name: phase.name, taps: [], startEpochMs: Date.now() };
    report.phases.push(row);
    let spelling = '';
    for (const key of phase.keys) {
      if (phase.composition) spelling += key;
      const next = { committed: phase.committed, spelling };
      const tapped = await tap(cursor, row, key, expected, next, Boolean(controlledChange && phase.name === 'comma'));
      row.after = tapped.observed;
      cursor = tapped.cursor;
      expected = next;
      if (cancelHeld) throw new Error('first_key_completed_before_runner_cancelled');
      if (phase.name === 'nihao' && spelling === 'ni' && Execution.env.OPENDESK_DRAFT_FOCUS_LOSS === '1') {
        await verifyFocusLoss();
      }
      if (controlledChange && phase.name === 'space1') {
        await write('change-request.json', { pid: initial.pid, windowID: initial.handle, change: controlledChange,
          keysCompleted: report.keyCommandsAttempted, baseline: await guardedState(expected) });
        await waitForReady('change-ready.json');
      }
    }
    row.endEpochMs = Date.now();
    await write('observation.json', report);
  }

  report.post = await guardedState(expected);
  return 'draft_verified';
}

check(typeof tools === 'string' && tools.startsWith('/') && typeof output === 'string' && output.startsWith('/') &&
  Execution.env.OPENDESK_DRAFT_WINDOW_TITLE === title && File.stat(output + '/fixture-state.json')?.type === 'file',
'use_the_local_fixture_preparation_wrapper');

const lock = File.open(output + '/draft-run.lock', 'a');
try {
  check(lock.tryLock() && !File.stat(output + '/observation.json'), 'draft_output_already_used');
  report.result = 'running';
  await write('observation.json', report);
  try {
    report.result = await main();
  } catch (error) {
    report.result = report.keyCommandsAttempted ? 'stop_and_reconcile_read_only' : 'stopped_before_input';
    report.reason = error.code || error.message;
    report.failure = failure(error);
    if (ref && (report.keyCommandsAttempted || report.reason === 'device_busy')) {
      report.reconciliation = { interruptedTap: inFlight };
      try {
        report.reconciliation.appKit = await readFixture();
      } catch (readError) {
        report.reconciliation.appKitError = failure(readError);
      }
      try {
        report.reconciliation.ax = await readEditor();
      } catch (readError) {
        report.reconciliation.error = failure(readError);
      }
      if (inFlight && report.reconciliation.ax) {
        try {
          await activeWindow();
          report.reconciliation.device = HardwareKeyboard.status();
        } catch (statusError) {
          report.reconciliation.deviceError = failure(statusError);
        }
      }
    }
  } finally {
    if (ref) {
      try {
        await Accessibility.release(ref);
      } catch (error) {
        report.cleanupError = failure(error);
      }
    }
    await write('observation.json', report);
  }
} finally {
  lock.close();
}

console.log(JSON.stringify({ result: report.result, reason: report.reason, keyCommandsAttempted: report.keyCommandsAttempted }));
