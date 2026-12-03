'use strict';

// Run through windows/run.py, which starts the isolated fixture and owns its evidence.
const output = Execution.env.OPENDESK_DRAFT_OUTPUT;
const nonce = Execution.env.OPENDESK_DRAFT_NONCE;
const profile = Execution.env.OPENDESK_DRAFT_PROFILE;
const fixturePath = Execution.env.OPENDESK_DRAFT_FIXTURE;
const sendKeys = Execution.env.OPENDESK_DRAFT_SEND_KEYS === '1';
const scenario = Execution.env.OPENDESK_DRAFT_SCENARIO;
const captureSession = Execution.env.OPENDESK_DRAFT_CAPTURE || '';
const title = 'OpenDesk ESP32 Draft Fixture';
const secondTitle = 'OpenDesk ESP32 Draft Guard Fixture';
const seed = { value: '预留草稿', spelling: '' };
const editorId = '105';
const fixturePID = Number(Execution.env.OPENDESK_DRAFT_PID);
const steps = profile === 'pinyin' ? [
  { key: 'n', usage: 0x11, scan: 0x31, vk: 0x4e, value: '', spelling: 'n' },
  { key: 'i', usage: 0x0c, scan: 0x17, vk: 0x49, value: '', spelling: 'ni' },
  { key: ' ', usage: 0x2c, scan: 0x39, vk: 0x20, value: '你', spelling: '' },
] : [
  { key: 'a', usage: 0x04, scan: 0x1e, vk: 0x41, value: 'a', spelling: '' },
  { key: 'b', usage: 0x05, scan: 0x30, vk: 0x42, value: 'ab', spelling: '' },
  { key: 'c', usage: 0x06, scan: 0x2e, vk: 0x43, value: 'abc', spelling: '' },
];
const empty = { value: '', spelling: '' };
const source = { scriptPath: Execution.scriptPath, scriptSHA256: Execution.scriptHash, executionId: Execution.id };
const report = { ...source, nonce, profile, result: 'running', attempts: [] };
let ready, initial, baseline, ref, inFlight;
let requestId = 0;

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rect = ({ x, y, width, height }) => ({ x, y, width, height });
const read = (name) => File.readJSON(output + '/' + name, { maxBytes: 128 * 1024, defaultValue: null });
const write = (name, data) => File.writeJSON(output + '/' + name, data, { createDirs: false });
const failure = (error) => ({ code: error.code, message: error.message, evidence: error.evidence });
const exactId = (id) => Number.isSafeInteger(id) && id > 0;
const timestamp = (t) => typeof t === 'string' && /^[1-9][0-9]*$/.test(t);
const before = (a, b) => timestamp(a) && timestamp(b) && (a.length < b.length || (a.length === b.length && a < b));

async function sample() {
  const id = String(++requestId);
  await write('request-' + id + '.json', { Nonce: nonce, ID: id });
  const deadline = Date.now() + 1600;
  do {
    const result = await read('sample-' + id + '.json');
    if (result) {
      check(result.Nonce === nonce && result.Request === id && result.PID === ready.PID &&
        result.Window === ready.Window && result.Editor === ready.Editor && timestamp(result.MonotonicNs),
      'fixture_sample_identity_mismatch');
      return result;
    }
    await sleep(35);
  } while (Date.now() < deadline);
  throw new Error('fixture_snapshot_timed_out');
}

async function activeWindow(handle = ready.Window, expectedTitle = title) {
  const current = await window.getActiveWindow();
  check(current.pid === ready.PID && current.handle === handle && current.title === expectedTitle &&
    current.isForeground === true && current.hasFocus === true &&
    typeof current.exePath === 'string' && current.exePath.toLowerCase() === fixturePath.toLowerCase() &&
    current.id && Object.values(rect(current)).every(Number.isFinite) && current.width > 0 && current.height > 0,
  'fixture_window_not_foreground');
  if (initial && handle === ready.Window) {
    check(current.id === initial.id && same(rect(current), rect(initial)), 'fixture_window_changed');
  }
  return current;
}

async function uia(editor = ref, geometry = false) {
  const names = ['identifier', 'role', 'enabled', 'focused', 'value', 'textInputState'];
  if (geometry) names.push('nativeBounds');
  const { properties } = await Accessibility.read(editor, {
    properties: names,
  });
  check(properties.identifier === editorId && properties.role === 'textField' && properties.focused === true &&
    properties.enabled === true && typeof properties.value === 'string' && properties.textInputState === null,
  'focused_uia_editor_unverified');
  return properties;
}

function layoutMatches(draft) {
  if (profile === 'us') return draft.HKL === '0x04090409' && !draft.IMMLayout && !draft.IMMOpen;
  return /^0x[0-9a-f]{4}0804$/.test(draft.HKL) && draft.IMMContext && draft.IMMOpen &&
    Number.isInteger(draft.IMMConversion) && (draft.IMMConversion & 1) === 1;
}

function noSubmission(draft) {
  return draft.EnterMessages === 0 && draft.SubmitAttempts === 0 && same(draft.SubmissionEvents, []);
}

function checkEvidence(observation, edgeCount) {
  const { Draft: d, Device: device, Raw: raw } = observation;
  check(d.Focused && d.Editable && d.LocalConsole && d.ModifiersClear && d.Session > 0 && !d.Error &&
    noSubmission(d) && !d.Composition.Error && layoutMatches(d), 'app_focus_session_layout_or_ime_unverified');
  check(device && exactId(device.KeyboardHandle) && device.KeyboardPath && device.VendorPath && device.USBParent &&
    raw.Errors === 0 && raw.EnterEdges === 0 && raw.Edges.length <= edgeCount, 'raw_input_identity_or_edges_unverified');
  if (baseline) {
    check(same(device, baseline.Device) && d.Session === baseline.Draft.Session && d.HKL === baseline.Draft.HKL &&
      d.IMMConversion === baseline.Draft.IMMConversion && d.FocusChanges === baseline.Draft.FocusChanges &&
      raw.Changes === baseline.Raw.Changes && raw.ForeignWhileForeground === baseline.Raw.ForeignWhileForeground,
    'device_focus_or_input_context_changed');
  }
}

function matches(observation, properties, expected, previous) {
  const d = observation.Draft;
  const ime = d.Composition;
  if (d.Value !== expected.value || properties.value !== d.Value ||
      !same(d.Selection, [d.Value.length, d.Value.length]) || ime.Active !== Boolean(expected.spelling) ||
      ime.Spelling !== expected.spelling) return false;
  if (profile === 'us' || !previous) return ime.Starts === 0 && ime.Ends === 0 && ime.Updates === 0 && ime.Commits === 0;
  const old = previous.Draft.Composition;
  if (expected.spelling) return ime.Starts === (old.Active ? old.Starts : old.Starts + 1) &&
    ime.Ends === old.Ends && ime.Commits === old.Commits && ime.Updates > old.Updates;
  return ime.Starts === old.Starts && ime.Ends === old.Ends + 1 && ime.Commits === old.Commits + 1 &&
    ime.LastResult === expected.value;
}

async function observe() {
  await activeWindow();
  const properties = await uia();
  const app = await sample();
  await activeWindow();
  return { properties, app };
}

async function guard(expected, settled, count) {
  const observed = await observe();
  const { properties, app } = observed;
  checkEvidence(app, count);
  check(app.Raw.Edges.length === count, 'raw_input_count_changed');
  if (settled) {
    check(same(app.Draft, settled.Draft) && same(app.Raw, settled.Raw) && properties.value === expected.value,
      'draft_or_raw_input_changed_before_tap');
  } else {
    check(matches(app, properties, expected), 'nonempty_draft_or_unrecognized_ime_state');
  }
  return observed;
}

function validPair(app, attempt) {
  const last = (attempt.number - 1) * 2;
  const [down, up] = app.Raw.Edges.slice(last);
  const { scan, vk } = attempt.step;
  return down && up && [down, up].every((edge) => edge.Handle === app.Device.KeyboardHandle &&
    edge.Path.toLowerCase() === app.Device.KeyboardPath.toLowerCase() && edge.Scan === scan && edge.VKey === vk) &&
    down.Flags === 0 && down.Message === 0x0100 && up.Flags === 1 && up.Message === 0x0101 &&
    before(attempt.before.MonotonicNs, attempt.receipt.txMonotonicNs) &&
    !before(down.MonotonicNs, attempt.receipt.txMonotonicNs) && before(down.MonotonicNs, up.MonotonicNs) &&
    before(up.MonotonicNs, app.MonotonicNs);
}

function wireAck(hex, sequence) {
  if (typeof hex !== 'string' || !/^[0-9a-f]{48}$/i.test(hex)) return false;
  const bytes = hex.match(/../g).map((byte) => parseInt(byte, 16));
  const u32 = (i) => (bytes[i] | bytes[i+1] << 8 | bytes[i+2] << 16 | bytes[i+3] << 24) >>> 0;
  let crc = 0xffffffff;
  for (const byte of bytes.slice(0, 20)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return same(bytes.slice(0, 6), [0x54, 0x48, 1, 0, 0x70, 0]) && u32(6) === sequence &&
    bytes[10] === 8 && bytes[11] === 0 && u32(12) === sequence &&
    same(bytes.slice(16, 20), [1, 1, 1, 0]) && ((crc ^ 0xffffffff) >>> 0) === u32(20);
}

async function tap(cursor, step, expected, settled) {
  const number = report.attempts.length + 1;
  const name = 'tap-' + number + '.json';
  const request = { cursor, usage: step.usage, targetPid: ready.PID, targetWindowId: ready.Window,
    targetFocusIdentifier: editorId, targetInputSource: baseline.Draft.HKL };
  check(request.usage !== 0x28 && request.usage !== 0x58, 'enter_forbidden');
  const attempt = { step, number, request, state: 'prepared' };
  await write(name, attempt);
  attempt.before = (await guard(expected, settled, (number - 1) * 2)).app;
  attempt.state = 'armed'; // Durable conservative evidence if execution stops before recording a response.
  await write(name, attempt);
  // Recheck after writing the marker. The native tap guard checks UIA/HKL again before USB write.
  const current = await guard(expected, attempt.before, (number - 1) * 2);
  const fresh = current.app;
  attempt.before = fresh;
  attempt.beforeUIA = current.properties;
  const prior = report.attempts[number - 2];
  report.attempts.push(attempt);
  inFlight = attempt;
  try {
    attempt.receipt = HardwareKeyboard.tap(request);
    attempt.state = 'returned';
  } catch (error) {
    attempt.state = 'unknown';
    attempt.error = failure(error);
    throw error;
  } finally {
    await write(name, attempt);
  }
  const r = attempt.receipt;
  check(r?.state === 'acknowledged', 'tap_' + (r?.state || 'invalid_result'));
  check(r.usage === step.usage && r.device?.id === report.device?.device?.id && r.release === 'verified' &&
    typeof r.cursor === 'string' && r.cursor.length > 0 && Number.isInteger(r.sequence) &&
    r.sequence > (prior?.receipt.sequence ?? 0) && r.sequence <= 0xffffffff && timestamp(r.txMonotonicNs) &&
    r.ack?.acknowledgedSequence === r.sequence && r.ack.commandAccepted === true && r.ack.commandExecuted === true &&
    r.ack.hidReportSent === true && r.ack.resultCode === 0 && wireAck(r.ack.frameHex, r.sequence), 'invalid_tap_ack');
  const deadline = Date.now() + 2200;
  try {
    do {
      const { properties, app } = await observe();
      attempt.after = app;
      attempt.uia = properties;
      checkEvidence(app, number * 2);
      if (app.Raw.Edges.length === number * 2) {
        check(validPair(app, attempt), 'raw_make_break_does_not_match_tap');
        if (matches(app, properties, step, fresh)) {
          attempt.state = 'observed';
          inFlight = undefined;
          return { cursor: r.cursor, settled: app };
        }
      }
      await sleep(45);
    } while (Date.now() < deadline);
    throw new Error('expected_per_key_readback_not_observed');
  } finally {
    await write(name, attempt);
  }
}

async function verifySameProcessSwitch(device) {
  const original = baseline.Second;
  check(original && original.Window !== ready.Window && original.Editor !== ready.Editor &&
    original.Draft.Value === seed.value && !original.Draft.Focused, 'second_session_not_prepared');
  await write('switch-session.json', { Nonce: nonce });
  const deadline = Date.now() + 1800;
  let switched;
  do {
    switched = await sample();
    if (switched.Second?.Draft.Focused) break;
    await sleep(40);
  } while (Date.now() < deadline);
  const second = await activeWindow(original.Window, secondTitle);
  const secondRef = await findEditor(second);
  check(secondRef, 'second_session_uia_editor_missing');
  try {
    const secondDraft = switched.Second.Draft;
    check(secondDraft.Focused && secondDraft.Editable && secondDraft.LocalConsole && secondDraft.ModifiersClear &&
      secondDraft.Session === baseline.Draft.Session && !secondDraft.Error && !secondDraft.Composition.Error &&
      layoutMatches(secondDraft) && !switched.Draft.Focused && switched.Draft.Value === '' &&
      noSubmission(secondDraft) && noSubmission(switched.Draft) &&
      switched.Second.Editor === original.Editor && same(switched.Device, baseline.Device) && same(switched.Raw, baseline.Raw) &&
      matches({ Draft: secondDraft }, await uia(secondRef), seed), 'second_session_switch_unverified');
    const request = { cursor: device.cursor, usage: steps[0].usage, targetPid: ready.PID, targetWindowId: ready.Window,
      targetFocusIdentifier: editorId, targetInputSource: baseline.Draft.HKL };
    inFlight = { request, state: 'armed' };
    await write('focus-guard-attempt.json', inFlight);
    await activeWindow(second.handle, secondTitle);
    const result = HardwareKeyboard.tap(request);
    report.nativeFocusGuard = { request, result, before: switched, window: second };
    await write('focus-guard-attempt.json', { request, result, state: 'returned' });
    check(result?.state === 'target_changed' && !('sequence' in result) && !('ack' in result), 'stale_window_guard_failed');
    const after = await sample();
    const properties = await uia(secondRef);
    const active = await activeWindow(second.handle, secondTitle);
    check(active.id === second.id && same(rect(active), rect(second)) && same(switched.Draft, after.Draft) &&
      same(switched.Second, after.Second) && same(switched.Raw, after.Raw) &&
      same(switched.Device, after.Device) && matches({ Draft: after.Second.Draft }, properties, seed), 'switched_draft_changed');
    report.nativeFocusGuard.after = after;
    report.nativeFocusGuard.uia = properties;
    inFlight = undefined;
    return 'same_process_focus_loss_verified';
  } finally {
    await Accessibility.release(secondRef);
  }
}

function findEditor(win) {
  return Accessibility.find({ identifier: editorId, role: 'textField' }, { within: win, maxDepth: 8, maxNodes: 32 });
}

async function readReady() {
  ready = await read('ready.json');
  check(ready?.Nonce === nonce && ready.PID === fixturePID && exactId(ready.PID) && exactId(ready.Window) &&
    exactId(ready.Editor) && ready.AutomationId === editorId && ready.Title === title && ready.Version === '1.2',
  'fixture_launch_not_verified');
}

async function main() {
  await readReady();
  initial = await activeWindow();
  report.window = initial;
  report.fixtureVersion = ready.Version;
  ref = await findEditor(initial);
  check(ref, 'unique_uia_editor_missing');
  const starting = scenario === 'seeded' ? seed : empty;
  const start = await guard(starting, undefined, 0);
  baseline = start.app;
  report.baseline = baseline;
  report.baselineUIA = start.properties;
  if (scenario === 'seeded') return 'seeded_draft_preserved';
  check(typeof HardwareKeyboard !== 'undefined' && typeof HardwareKeyboard.status === 'function' &&
    typeof HardwareKeyboard.tap === 'function', 'esp32_hid_runtime_api_unavailable');
  report.device = HardwareKeyboard.status();
  const device = report.device;
  check(device?.state === 'ready' && device.device?.firmware === '0.2.0-usb-dev' && /^[0-9a-f]{16}$/.test(device.device?.id) &&
    typeof device.cursor === 'string' && device.cursor.length > 0 && device.status?.connectionFlags === 1 &&
    device.status.stuckFlags === 0 && device.status.queueDepth === 0, 'device_' + (device?.state || 'unavailable'));
  let settled = (await guard(empty, baseline, 0)).app;
  if (scenario === 'same-process-focus-loss') return verifySameProcessSwitch(device);
  if (!sendKeys) return 'preflight_verified';
  let cursor = device.cursor;
  let expected = empty;
  for (const step of steps) {
    ({ cursor, settled } = await tap(cursor, step, expected, settled));
    expected = step;
  }
  const final = await guard(expected, settled, steps.length * 2);
  report.final = final.app;
  report.finalUIA = final.properties;
  return 'draft_verified';
}

function sameDraft(a, b, switched) {
  if (!switched) return same(a, b);
  // The visual handoff permits only the one focus transition per editor caused by the operator's click.
  return a.Focused !== b.Focused && a.FocusChanges === b.FocusChanges + 1 &&
    same(a, { ...b, Focused: a.Focused, FocusChanges: a.FocusChanges });
}

function sameFixture(a, b, switched = false) {
  return same(a.Device, b.Device) && same(a.Raw, b.Raw) && sameDraft(a.Draft, b.Draft, switched) &&
    (b.Second ? a.Second?.Window === b.Second.Window && a.Second.Editor === b.Second.Editor &&
      sameDraft(a.Second.Draft, b.Second.Draft, switched) : !a.Second);
}

async function captureFinal() {
  await readReady();
  const passed = await read('function.json');
  const final = await read('sample-final.json');
  check(passed?.nonce === nonce && passed.scriptSHA256 === source.scriptSHA256 &&
    final?.Nonce === nonce && final.Request === 'final' && final.PID === ready.PID &&
    final.Window === ready.Window && final.Editor === ready.Editor && timestamp(final.MonotonicNs),
  'functional_evidence_missing');
  const competing = captureSession === 'competing';
  const switched = scenario === 'same-process-focus-loss' && !competing;
  if (switched) {
    const previous = await read('capture-competing.json');
    check(previous?.nonce === nonce && previous.scriptSHA256 === source.scriptSHA256 &&
      Number.isSafeInteger(previous.sampleRequests) && previous.sampleRequests > passed.sampleRequests,
    'competing_capture_missing');
    requestId = previous.sampleRequests;
  } else {
    requestId = passed.sampleRequests;
  }
  check(Number.isSafeInteger(requestId) && requestId > 0, 'snapshot_counter_missing');

  const observedWindow = passed.windows[captureSession];
  const session = competing ? final.Second : final;
  const observeCapture = async () => {
    const win = await activeWindow(session.Window, competing ? secondTitle : title);
    check(win.id === observedWindow.id && same(rect(win), rect(observedWindow)), 'final_window_geometry_changed');
    const current = await sample();
    const properties = await uia(ref, true);
    const active = await activeWindow(win.handle, win.title);
    const editor = competing ? current.Second : current;
    check(active.id === win.id && same(rect(active), rect(win)) &&
      editor?.Draft.Focused && properties.value === editor.Draft.Value &&
      sameFixture(current, final, switched) && before(final.MonotonicNs, current.MonotonicNs),
    'final_capture_state_changed');
    return { window: win, app: current, uia: properties };
  };

  const win = await activeWindow(session.Window, competing ? secondTitle : title);
  ref = await findEditor(win);
  check(ref, 'capture_uia_editor_missing');
  let captured;
  try {
    const pre = await observeCapture();
    const clip = rect(pre.window);
    const editor = pre.uia.nativeBounds;
    check(editor?.coordinateSpace === 'windowsPhysicalScreen' && Object.values(rect(editor)).every(Number.isFinite) &&
      editor.width > 0 && editor.height > 0 && editor.x >= clip.x && editor.y >= clip.y &&
      editor.x + editor.width <= clip.x + clip.width && editor.y + editor.height <= clip.y + clip.height,
    'capture_editor_outside_window');
    const image = await page.screenshot({ clip, path: output + '/window-' + captureSession + '.png', returnType: 'object' });
    const post = await observeCapture();
    check(image?.path && image.width === clip.width && image.height === clip.height &&
      same(pre.uia, post.uia) && sameFixture(post.app, pre.app) && before(pre.app.MonotonicNs, post.app.MonotonicNs),
    'final_window_capture_unverified');
    captured = { ...source, nonce, captureSession, sampleRequests: requestId, clip, image, before: pre, after: post };
  } finally {
    await Accessibility.release(ref);
  }
  await write('capture-' + captureSession + '.json', captured);
}

check(typeof output === 'string' && /^[a-f0-9]{32}$/.test(nonce) && exactId(fixturePID) &&
  typeof fixturePath === 'string' && ['us', 'pinyin'].includes(profile) &&
  ['empty', 'seeded', 'same-process-focus-loss'].includes(scenario) && (!sendKeys || scenario === 'empty'),
'use_the_windows_fixture_runner');
if (captureSession) {
  check(captureSession === 'original' || (captureSession === 'competing' && scenario === 'same-process-focus-loss'),
    'invalid_capture_session');
  try { await captureFinal(); }
  catch (error) {
    await write('capture-' + captureSession + '-error.json', { ...source, nonce, failure: failure(error) });
    throw error;
  }
} else {
  try {
    report.result = await main();
  } catch (error) {
    report.result = report.attempts.length || inFlight ? 'stop_and_reconcile_read_only' : 'stopped_before_input';
    report.failure = failure(error);
    if (ready) {
      report.reconciliation = { inFlight };
      try { report.reconciliation.app = await sample(); }
      catch (readError) { report.reconciliation.appError = failure(readError); }
      try { await activeWindow(); if (ref) report.reconciliation.uia = await uia(); }
      catch (readError) { report.reconciliation.uiaError = failure(readError); }
    }
  } finally {
    if (ref) {
      try { await Accessibility.release(ref); }
      catch (error) { report.releaseError = failure(error); }
    }
    report.sampleRequests = requestId;
    await write('observation.json', report);
  }
  console.log(JSON.stringify({ result: report.result, attempts: report.attempts.length, failure: report.failure }));
}
