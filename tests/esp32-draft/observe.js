'use strict';

// Runs in the OpenDesk JavaScript Runtime. Desktop observation only, except
// for the narrowly scoped USB vendor command executed by draft-hid.
const env = Execution.env;
const root = Execution.workdir;
const tools = env.OPENDESK_DRAFT_TOOLS;
const output = env.OPENDESK_DRAFT_OUTPUT;
const scenario = env.OPENDESK_DRAFT_SCENARIO;
const inspectOnly = env.OPENDESK_DRAFT_MODE === 'inspect';
const expectedTitle = env.OPENDESK_DRAFT_WINDOW_TITLE;
const finalDraft = '你好，最近怎样';
const pinyin = scenario === 'fixture' ? 'com.apple.inputmethod.SCIM.ITABC' : 'com.iflytek.inputmethod.iFlytekIME.pinyin';

const profiles = {
  fixture: {
    bundle: 'com.opendesk.esp32-draft-fixture',
    app: tools + '/OpenDeskDraftFixture.app',
    executable: 'OpenDeskDraftFixture',
    matches: (node) => node.identifier === 'fixture.draft.editor',
  },
  discord: {
    bundle: 'com.hnc.Discord',
    app: '/Applications/Discord.app',
    executable: 'Discord',
    matches: (node) => node.nativeRole === 'AXTextArea' && typeof node.name === 'string' && node.name.startsWith('消息'),
  },
};

const profile = profiles[scenario];
const phases = [
  { name: 'nihao', before: '', after: '', preedit: 'nihao' },
  { name: 'space1', before: '', after: '你好' },
  { name: 'comma', before: '你好', after: '你好，' },
  { name: 'zuijin', before: '你好，', after: '你好，', preedit: 'zuijin' },
  { name: 'space2', before: '你好，', after: '你好，最近' },
  { name: 'zenyang', before: '你好，最近', after: '你好，最近', preedit: 'zenyang' },
  { name: 'space3', before: '你好，最近', after: finalDraft },
];

const report = { scenario, checks: {}, phases: [], keyCommandsAttempted: 0 };
const shape = (row) => [row.x, row.y, row.width, row.height];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function requireState(ok, code) {
  if (!ok) throw new Error(code);
}

async function run(executable, args) {
  return Command.run(executable, args, { timeout: 14000, maxOutputBytes: 96 * 1024, emitOutput: false });
}

async function commandLog(executable, args, log) {
  try {
    const result = await run(executable, args);
    await File.write(output + '/' + log, result.stdout + result.stderr);
    return result.stdout;
  } catch (error) {
    await File.write(output + '/' + log, (error.stdout || '') + (error.stderr || ''));
    throw new Error(log + ': ' + (error.code || error.message));
  }
}

let initial;
let ref;

async function activeWindow() {
  const current = await window.getActiveWindow();
  const path = profile.app + '/Contents/MacOS/' + profile.executable;
  const instance = App.get({ bundleId: profile.bundle })?.instances?.filter((entry) => entry.executablePath === path);
  requireState(instance?.length === 1 && instance[0].path === profile.app &&
    instance[0].executablePath === path && instance[0].pid === current.pid &&
    instance[0].launchedAt && current.exePath === path, 'target_app_not_foreground');
  requireState(current.isForeground && current.hasFocus &&
    current.id === 'darwin:' + current.pid + ':native:' + current.handle &&
    current.width > 0 && current.height > 0, 'target_window_not_focused_or_unresolved');
  if (expectedTitle) requireState(current.title === expectedTitle, 'approved_window_title_changed');
  if (initial) {
    if (!(current.id === initial.id && current.title === initial.title &&
      instance[0].launchedAt === report.window.launchedAt && same(shape(current), shape(initial)))) {
      report.changedWindow = { id: current.id, rect: shape(current), launchedAt: instance[0].launchedAt };
      throw new Error('window_identity_or_geometry_changed');
    }
  } else {
    report.window = { id: current.id, pid: current.pid, handle: current.handle, title: current.title,
      rect: shape(current), bundle: profile.bundle, executable: path, launchedAt: instance[0].launchedAt };
  }
  return current;
}

async function locate(win) {
  const limits = { within: win, maxDepth: 64, maxNodes: 5000, timeout: 5000 };
  const tree = await Accessibility.snapshot({ ...limits,
    properties: ['role', 'nativeRole', 'name', 'identifier', 'enabled', 'focused'] });
  const candidates = [];
  const roles = new Map();
  function visit(node, parents) {
    if (!node) return;
    const path = parents.concat(node.nativeRole);
    roles.set(node.nativeRole, (roles.get(node.nativeRole) || 0) + 1);
    if (profile.matches(node)) candidates.push({ node, path });
    for (const child of node.children || []) visit(child, path);
  }
  visit(tree.root, []);
  report.ax = { complete: tree.complete, reason: tree.reason, stats: tree.stats,
    roles: Object.fromEntries(roles), candidates: candidates.length };
  requireState(tree.complete && !tree.truncated && candidates.length === 1, 'ax_editor_search_incomplete_or_ambiguous');
  requireState(!roles.has('AXSheet') && !roles.has('AXDialog'), 'ax_modal_present');
  const { node, path } = candidates[0];
  report.ax.editorPath = path;
  report.ax.editorState = { enabled: node.enabled, focused: node.focused };
  requireState(node.enabled === true && node.focused === true &&
    (scenario === 'fixture' || path.includes('AXWebArea')), 'ax_editor_not_focused_or_enabled');
  ref = await Accessibility.find(scenario === 'fixture' ? { identifier: node.identifier } :
    { role: node.role, name: node.name }, limits);
  requireState(ref, 'ax_editor_ref_unavailable');
}

async function editor() {
  await activeWindow();
  const { properties: p } = await Accessibility.read(ref, {
    properties: ['role', 'nativeRole', 'name', 'identifier', 'enabled', 'focused', 'bounds', 'value', 'textInputState'],
  });
  requireState(profile.matches(p) && p.enabled === true && p.focused === true && typeof p.value === 'string', 'ax_editor_invalid');
  const selection = p.textInputState?.selection;
  requireState(selection?.length === 0 && selection.location <= p.value.length, 'ax_caret_unavailable_or_selection_active');
  const box = p.bounds;
  requireState(box && box.coordinateSpace === 'screen' && box.width > 0 && box.height > 0, 'ax_editor_bounds_unavailable');
  return { value: p.value, caret: selection.location, box: shape(box), markedRange: p.textInputState.markedRange };
}

function empty(state) {
  return scenario === 'fixture' ? state.value === '' && state.caret === 0 :
    state.value === '\ufeff\n' && state.caret === 1;
}

function at(state, expected) {
  return expected ? state.value === expected && state.caret === expected.length : empty(state);
}

function stageMatches(state, phase) {
  return at(state, phase.after) || (scenario === 'fixture' && phase.preedit &&
    state.value.startsWith(phase.after) && state.value.slice(phase.after.length).replace(/ /g, '') === phase.preedit &&
    state.caret === state.value.length);
}

async function settle(phase) {
  for (let i = 0; i < 16; ++i) {
    const state = await editor();
    if (stageMatches(state, phase)) return state;
    await sleep(45);
  }
  throw new Error('unexpected_ax_value_after_' + phase.name);
}

function args(name) {
  return [name, String(initial.pid), String(initial.handle), scenario];
}

async function main() {
  requireState(root && tools && output && profile && (inspectOnly || expectedTitle), 'use_run_py');
  initial = await activeWindow();
  await locate(initial);
  const baseline = await editor();
  report.checks.empty = empty(baseline);
  report.checks.caret = baseline.caret;
  report.checks.valueLength = baseline.value.length;
  report.checks.editorBounds = baseline.box;
  if (!report.checks.empty) {
    report.checks.existingDraftEqualsTestText = baseline.value === finalDraft;
    throw new Error('existing_or_unrecognized_draft_preserved');
  }
  const inspection = JSON.parse(await commandLog(tools + '/draft-hid', args('inspect'), 'native-preflight.json'));
  report.checks.inputSource = inspection.inputSource;
  report.checks.modifiersClear = inspection.modifiersClear;
  if (inspectOnly) return;
  requireState(inspection.empty === true && inspection.focused === true && inspection.inputSource === pinyin &&
    inspection.modifiersClear === true, 'native_empty_focus_pinyin_and_clear_modifiers_required');
  const link = await commandLog(tools + '/draft-hid', ['info'], 'device-preflight.log');
  requireState(/^CAPABILITIES .* firmware_hex=302e322e302d7573622d646576$/m.test(link), 'unobserved_device_firmware');
  report.checks.firmware = '0.2.0-usb-dev';
  const image = output + '/window.png';
  const capture = (file) => run('/usr/sbin/screencapture', ['-x', '-o', '-l', String(initial.handle), file]);
  await capture(output + '/window-before.png');
  requireState(empty(await editor()), 'baseline_changed_during_capture');
  let preceding;
  for (const phase of phases) {
    const before = await editor();
    requireState(at(before, phase.before) || (preceding && stageMatches(before, preceding)), 'draft_changed_before_' + phase.name);
    report.keyCommandsAttempted++;
    const row = { name: phase.name, startEpochMs: Date.now() };
    report.phases.push(row);
    await commandLog(tools + '/draft-hid', args(phase.name), phase.name + '.log');
    row.endEpochMs = Date.now();
    if (phase.preedit) await sleep(450);
    const after = await settle(phase);
    row.ax = { value: after.value, caret: after.caret, markedRange: after.markedRange };
    if (scenario === 'fixture' && phase.preedit) {
      const fixture = await File.readJSON(output + '/fixture-state.json');
      requireState(fixture.pid === initial.pid && fixture.windowID === initial.handle && fixture.markedText &&
        fixture.editorValue === after.value, 'local_pinyin_preedit_not_observed');
      row.appKitMarkedRange = fixture.markedRange;
    }
    preceding = phase;
  }
  const beforeCapture = await editor();
  requireState(at(beforeCapture, finalDraft), 'draft_changed_before_capture');
  await capture(image);
  const afterCapture = await editor();
  requireState(at(afterCapture, finalDraft) && same(beforeCapture.box, afterCapture.box), 'draft_or_bounds_changed_during_capture');
  report.final = afterCapture;
  await commandLog(tools + '/draft-visual', [image, ...shape(initial).map(String), ...afterCapture.box.map(String),
    'expected-draft'], 'visual.json');
}

try {
  await main();
  report.result = inspectOnly ? 'observed_empty_draft' : 'draft_verified';
} catch (error) {
  report.result = report.keyCommandsAttempted ? 'stop_and_reconcile_read_only' : 'stopped_before_input';
  report.reason = error.code || error.message;
  if (error.code) report.failure = { operation: error.operation || null, message: error.message };
  if (report.keyCommandsAttempted && ref) {
    try {
      const state = await editor();
      report.reconciliation = { valueLength: state.value.length, caret: state.caret,
        knownPrefix: phases.some((phase) => stageMatches(state, phase)) ? state.value : null };
    } catch (readError) {
      report.reconciliation = { reason: readError.code || readError.message };
    }
  }
} finally {
  if (ref) await Accessibility.release(ref);
  await File.writeJSON(output + '/observation.json', report);
}
console.log(JSON.stringify({ result: report.result, reason: report.reason, keyCommandsAttempted: report.keyCommandsAttempted }));
