'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '../../polyfills/013-ui-perception.js'), 'utf8');
const WIN = Object.freeze({
  id: 'fixture:17:99', pid: 17, processId: 17, handle: 99, title: 'Fixture', exeName: 'Fixture',
  x: 100, y: 200, width: 400, height: 300,
});

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function structured(code, message, extra) {
  const value = Object.assign(new Error(message || code), {code});
  if (extra) Object.assign(value, extra);
  return value;
}
function ocr(text, x, y) {
  return {source: 'ocr', text, confidence: 0.99, provider: 'fixture', imageBounds: {x: 0, y: 0, width: 10, height: 10},
    bounds: {x, y, width: 40, height: 20, coordinateSpace: 'screen'}, center: {x: x + 20, y: y + 10}};
}
function element(text, box, extra) {
  return Object.assign({text, bbox_norm: box, confidence: 0.99, actionable: true}, extra || {});
}
function perception(elements) {
  return {image: {hash: 'fixture-image'}, window: {bounds_screen: [100, 200, 500, 500]}, elements};
}

function harness(settings = {}) {
  const calls = {ocr: 0, ax: 0, vlm: 0, screenshot: 0, mouse: 0, nativeInput: 0};
  const state = {window: clone(WIN)};
  const UI = {
    getCapabilities: () => ({text: {backend: 'Vision.runOCR'}}),
    findTexts: async (_query, options) => {
      calls.ocr += 1;
      if (settings.moveDuringOCR && calls.ocr === 1) state.window.x += 200;
      if (settings.ocrError) throw settings.ocrError;
      return clone(typeof settings.ocr === 'function' ? await settings.ocr(calls, state, options) : settings.ocr || []);
    },
    findText: async () => null,
    hasText: async () => false,
    tapText: async () => { throw new Error('resolver must own ordinary text input'); },
    tapTexts: async () => { throw new Error('resolver must own ordinary text sequence'); },
    waitText: async () => null,
    waitTextGone: async () => true,
    findTextMatches: async () => [],
    tapTargets: async (_targets, options) => {
      calls.nativeInput += 1;
      calls.nativeOptions = options;
      if (settings.nativeInputError) throw settings.nativeInputError;
      if (settings.nativeInput) return settings.nativeInput(options);
      return {ok: true, action: 'tapTargets', completed: [{action: 'invoke', actionState: 'acknowledged'}]};
    },
  };
  const sandbox = {
    UI,
    window: {getActiveWindow: async () => settings.activeWindow ? settings.activeWindow(state) : clone(state.window)},
    mouse: {clickPoint: async () => {
      calls.mouse += 1;
      if (settings.mouseError) throw settings.mouseError;
      if (settings.onMouse) settings.onMouse();
    }},
    page: {
      screenshot: async () => { calls.screenshot += 1; if (settings.screenshot) await settings.screenshot(); return 'ZmFrZQ=='; },
      waitForTimeout: async milliseconds => { if (settings.wait) await settings.wait(milliseconds); },
    },
    setTimeout,
    Date: settings.Date || Date,
    Promise,
    RegExp,
    Object,
    Array,
    Number,
    String,
    Error,
    console,
  };
  if (settings.ax !== false) {
    sandbox.Accessibility = {
      getCapabilities: () => ({available: true}),
      snapshot: async options => {
        calls.ax += 1;
        if (settings.axError) throw settings.axError;
        return clone(typeof settings.snapshot === 'function' ? await settings.snapshot(options) :
          settings.snapshot || {complete: true, truncated: false, backend: 'fixture-ax', root: null});
      },
    };
  }
  if (settings.runOCR) sandbox.Vision = {runOCR: settings.runOCR};
  if (settings.vlm) {
    sandbox.DesktopVision = {
      getCapabilities: () => Object.assign({policyAllowed: true, configured: true, sharedMultimodal: true}, settings.vlmCapabilities || {}),
      observe: async options => {
        calls.vlm += 1;
        if (settings.observeVLM) await settings.observeVLM(options);
        if (settings.moveDuringVLM) state.window.width += 1;
        if (settings.vlmError) throw settings.vlmError;
        return {transport: 'fixture-vlm', perception: settings.vlm};
      },
    };
  }
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, {filename: '013-ui-perception.js'});
  return {UI, calls, state};
}

// Exercise the real OCR error mapping and managed-ref lifecycle together.
// UIA snapshot can stop at an unmaterialized menu even when find is complete.
function windowsReplay() {
  const button = {role: 'button', name: '2', identifier: 'Key13', enabled: true, actions: ['invoke'], bounds: null,
    nativeBounds: {X: 1987, Y: 978, Width: 126, Height: 105, CoordinateSpace: 'windowsPhysicalScreen'}};
  const snapshot = {backend: 'windows-uia', complete: false, truncated: true, reason: 'unmaterializedSubtree',
    root: {role: 'window', children: [{...button, children: []}]}};
  const win = clone(WIN);
  const calls = {ocr: 0, snapshot: 0, find: [], read: [], perform: [], release: [], mouse: 0, waits: 0};
  const host = {
    window: {getActiveWindow: () => clone(win), current: () => clone(win)},
    Screen: {
      getVirtualBounds: () => ({x: 0, y: 0, width: 800, height: 600}),
      getDisplays: () => [{id: 'fixture', index: 1, isPrimary: true, x: 0, y: 0, width: 800, height: 600,
        pixelWidth: 800, pixelHeight: 600, scale: 1}],
    },
    page: {screenshot: async () => 'fixture-image', waitForTimeout: async () => { calls.waits++; }},
    ImageColor: {getSize: () => [win.width, win.height]},
    Vision: {runOCR: async () => { calls.ocr++; throw Error('fixture OCR unavailable'); }},
    mouse: {click: async () => { calls.mouse++; }},
    Accessibility: {
      getCapabilities: () => ({available: true, backend: snapshot.backend, hostAuthorization: {enabled: true},
        implementation: {available: true, actions: {invoke: true}}, permission: {granted: true}}),
      snapshot: async () => { calls.snapshot++; return clone(snapshot); },
      find: async (selector, options) => {
        calls.find.push({selector: clone(selector), within: clone(options.within)});
        return selector.role === button.role && selector.name === button.name ? {id: 'ref-' + calls.find.length} : null;
      },
      read: async (ref, options) => {
        calls.read.push(ref);
        return {ref, backend: 'windows-uia', properties: Object.fromEntries(options.properties.map(key => [key, button[key]]))};
      },
      perform: async (ref, action) => {
        calls.perform.push({ref, action: action.action});
        return {backend: snapshot.backend, actionState: 'acknowledged', requestId: 'request-' + ref.id};
      },
      release: async ref => { calls.release.push(ref); return true; },
    },
  };
  vm.createContext(host);
  for (const name of ['005-geometry', '006-ui', '011-ui-targets', '012-ui-scope-locator', '013-ui-perception']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../polyfills', name + '.js'), 'utf8'), host, {filename: name + '.js'});
  }
  return {host, calls, button, snapshot, win};
}

async function rejects(run, code) {
  let caught = null;
  try { await run(); } catch (value) { caught = value; }
  assert(caught, `expected ${code}`);
  assert.strictEqual(caught.code, code, caught.stack || String(caught));
  return caught;
}

(async () => {
  let count = 0;
  async function test(name, fn) {
    await fn();
    count += 1;
    console.log(`ok ${count} - ${name}`);
  }

  await test('A native OCR unique target does not invoke VLM', async () => {
    const h = harness({ocr: [ocr('Save', 150, 250)], vlm: perception([element('Save', [0.1, 0.1, 0.2, 0.2])])});
    const result = await h.UI.tapText('Save', {within: clone(WIN)});
    assert.strictEqual(result.target.source, 'ocr');
    assert.strictEqual(h.calls.vlm, 0);
    assert.strictEqual(h.calls.mouse, 1);
    assert.strictEqual(result.requestId, undefined, 'OCR pointer input must not invent a native request id');
  });

  await test('B Apple/OCR provider failure is not converted to target-not-found', async () => {
    const h = harness({ocrError: structured('OCR_FAILED', 'Apple helper unavailable'), ax: false});
    await rejects(() => h.UI.findText('Save', {within: clone(WIN)}), 'OCR_FAILED');
    assert.strictEqual(h.calls.mouse, 0);
  });

  await test('C OCR miss uses unique Accessibility target without VLM', async () => {
    const h = harness({ocr: [], vlm: perception([element('Save', [0.1, 0.1, 0.2, 0.2])]),
      nativeInput: () => ({ok: true, completed: [{action: 'invoke', actionState: 'acknowledged', requestId: 'native-request-C'}]}), snapshot: {
      complete: true, truncated: false, backend: 'fixture-ax', root: {
        role: 'button', name: 'Save', identifier: 'save', enabled: true, actions: ['invoke'],
        // The native owner publishes calibrated screen bounds; raw native
        // coordinates remain diagnostic and must not override that evidence.
        bounds: {x: 150, y: 250, width: 60, height: 30, coordinateSpace: 'screen'},
        nativeBounds: {x: 900, y: 900, width: 60, height: 30, coordinateSpace: 'macos-global-display-points-top-left'}, children: [],
      },
    }});
    const result = await h.UI.tapText('Save', {within: clone(WIN)});
    assert.strictEqual(result.backend, 'accessibility');
    assert.strictEqual(result.requestId, 'native-request-C');
    assert.strictEqual(h.calls.nativeInput, 1);
    assert(h.calls.nativeOptions.timeout > 0 && h.calls.nativeOptions.timeout <= 10000);
    assert.strictEqual(h.calls.nativeOptions.polling, 200);
    assert.strictEqual(h.calls.vlm, 0);
    const sequence = await h.UI.tapTexts(['Save'], {within: clone(WIN)});
    assert.strictEqual(sequence.completed[0].requestId, 'native-request-C');
  });

  await test('C1 missing, untagged or out-of-scope screen bounds cannot be guessed or clipped from native bounds', async () => {
    const nativeBounds = {x: 100, y: 470, width: 80, height: 31,
      coordinateSpace: 'macos-global-display-points-top-left'};
    for (const bounds of [null, {x: 150, y: 250, width: 60, height: 30},
      {x: 150, y: 250, width: 60, height: 30, coordinateSpace: 'macos-global-display-points-top-left'},
      {x: 100, y: 470, width: 80, height: 31, coordinateSpace: 'screen'}]) {
      const h = harness({ocr: [], snapshot: {
        complete: true, truncated: false, backend: 'fixture-ax', root: {
          role: 'button', name: 'Edge', identifier: 'edge', enabled: true, actions: ['invoke'],
          bounds, nativeBounds, children: [],
        },
      }});
      assert.strictEqual(await h.UI.findText('Edge', {within: clone(WIN)}), null);
      assert.strictEqual(await h.UI.hasText('Edge', {within: clone(WIN)}), false);
      await rejects(() => h.UI.tapText('Edge', {within: clone(WIN)}), 'TARGET_NOT_FOUND');
      assert.strictEqual(h.calls.nativeInput, 0);
      assert.strictEqual(h.calls.mouse, 0);
      assert.strictEqual(h.calls.vlm, 0);
    }
  });

  await test('C2 distinct calibrated Accessibility targets remain ambiguous before input', async () => {
    const h = harness({snapshot: {complete: true, truncated: false, root: {children: [150, 300].map(x => ({
      role: 'button', name: 'Save', enabled: true, actions: ['invoke'],
      bounds: {x, y: 250, width: 60, height: 30, coordinateSpace: 'screen'}, children: [],
    }))}}});
    const caught = await rejects(() => h.UI.tapText('Save', {within: clone(WIN)}), 'AMBIGUOUS_TARGET');
    assert.strictEqual(caught.candidateCount, 2);
    assert.strictEqual(h.calls.nativeInput, 0);
    assert.strictEqual(h.calls.mouse, 0);
    assert.strictEqual(h.calls.vlm, 0);
  });

  await test('Windows tapTexts revalidates an exact UIA button after OCR failure without inventing a point', async () => {
    const {host, calls} = windowsReplay();
    const result = await host.UI.tapTexts(['2'], {within: clone(WIN)});
    const locator = {role: 'button', name: '2'};
    assert.strictEqual(calls.ocr, 1);
    assert.strictEqual(calls.snapshot, 0);
    assert.deepStrictEqual(calls.find, [{selector: locator, within: clone(WIN)}]);
    assert.deepStrictEqual(calls.perform, [{ref: {id: 'ref-1'}, action: 'invoke'}]);
    assert.strictEqual(calls.read[0], calls.perform[0].ref);
    assert.strictEqual(calls.release[0], calls.perform[0].ref);
    assert.strictEqual(calls.mouse, 0);
    assert.deepStrictEqual(clone(result.completed), [{ok: true, action: 'invoke', backend: 'windows-uia',
      actionState: 'acknowledged', requestId: 'request-ref-1', target: {source: 'accessibility', text: '2', locator}}]);
  });

  await test('Windows physical-only UIA evidence stays out of geometry APIs and works for a complete OCR miss', async () => {
    const {host, calls, snapshot} = windowsReplay();
    host.Vision.runOCR = async () => ({lines: []});
    Object.assign(snapshot, {complete: true, truncated: false, reason: null});
    Object.assign(snapshot.root.children[0], {value: '2',
      nativeBounds: {x: 1987, y: 978, width: 126, height: 105, coordinateSpace: 'windowsPhysicalScreen'}});
    assert.strictEqual(await host.UI.findText('2'), null);
    await rejects(() => host.UI.readText(), 'TARGET_NOT_FOUND');
    await rejects(() => host.UI.tapText('2'), 'TARGET_NOT_FOUND');
    assert.strictEqual(calls.find.length, 0);
    await host.UI.tapTexts(['2', '2'], {intervalMs: 0});
    assert.deepStrictEqual(calls.release.map(ref => ref.id), ['ref-1', 'ref-2']);
    assert.strictEqual(calls.perform.length, 2);
    assert.strictEqual(calls.mouse, 0);
  });

  await test('Windows UIA cannot relax the matching mode, name, scope or requested pointer gesture', async () => {
    for (const options of [{match: 'contains'}, {click: {button: 'right'}}, {waitForEach: false}, {index: 0},
      {region: {x: 130, y: 220, width: 60, height: 40, coordinateSpace: 'screen'}},
      {relativeTo: {text: 'Anchor', direction: 'right', maxGap: 80}}]) {
      const {host, calls} = windowsReplay();
      await rejects(() => host.UI.tapTexts(['2'], {within: clone(WIN), ...options}), 'OCR_FAILED');
      assert.strictEqual(calls.find.length + calls.perform.length + calls.mouse, 0);
    }
    for (const changes of [{name: 'TEST'}, {name: ' Test '}, {name: null, value: 'Test'}, {name: 'Test', role: 'menuItem'}]) {
      const {host, calls, button} = windowsReplay();
      Object.assign(button, changes);
      await rejects(() => host.UI.tapTexts(['Test']), 'OCR_FAILED');
      assert.deepStrictEqual(calls.find.map(f => f.selector), [{role: 'button', name: 'Test'}]);
      assert.strictEqual(calls.waits + calls.perform.length + calls.mouse, 0);
    }
  });

  await test('Windows never treats a partial snapshot as proof when find fails or is ambiguous', async () => {
    for (const code of ['SEARCH_INCOMPLETE', 'AMBIGUOUS_TARGET', 'STALE_TARGET', 'PERMISSION_DENIED']) {
      const {host, calls} = windowsReplay();
      host.Accessibility.find = async () => { throw structured(code); };
      const error = await rejects(() => host.UI.tapTexts(['2']), code);
      assert.strictEqual(error.actionState, 'not_started');
      assert.strictEqual(error.failedPhase, 'locate');
      assert.strictEqual(calls.snapshot + calls.read.length + calls.perform.length + calls.mouse + calls.waits, 0);
    }
  });

  await test('Windows stops on competing OCR evidence without merging physical and logical rectangles', async () => {
    for (const count of [1, 2]) {
      const {host, calls} = windowsReplay();
      host.Vision.runOCR = async () => ({lines: Array.from({length: count}, (_, i) =>
        ({text: '2', confidence: 1, bbox: {x: 5 + 80 * i, y: 5, width: 40, height: 20}}))});
      const error = await rejects(() => host.UI.tapTexts(['2']), 'AMBIGUOUS_TARGET');
      assert.strictEqual(error.candidateCount, 2);
      assert.strictEqual(calls.release.length, count === 1 ? 1 : 0);
      assert.strictEqual(calls.perform.length + calls.mouse, 0);
    }
  });

  await test('Windows retains a sole OCR target only after a complete native miss', async () => {
    const {host, calls} = windowsReplay();
    host.Vision.runOCR = async () => ({lines: [{text: 'Save', confidence: 1, bbox: {x: 5, y: 5, width: 40, height: 20}}]});
    const result = await host.UI.tapTexts(['Save']);
    assert.deepStrictEqual(clone(result.completed[0].target.sources), ['ocr']);
    assert.strictEqual(calls.find.length, 1);
    assert.strictEqual(calls.mouse, 1);
    assert.strictEqual(calls.read.length + calls.perform.length, 0);
  });

  await test('Windows read-only executions cannot start a native activation', async () => {
    const {host, calls} = windowsReplay();
    const caps = host.Accessibility.getCapabilities();
    caps.hostAuthorization.readOnly = true;
    host.Accessibility.getCapabilities = () => caps;
    await rejects(() => host.UI.tapTexts(['2']), 'CAPABILITY_DISABLED');
    assert.strictEqual(calls.perform.length + calls.mouse, 0);
  });

  await test('Windows UIA rechecks the same ref and stops on window, identity or state drift', async () => {
    for (const [changes, code] of [[{name: 'Other'}, 'STALE_TARGET'], [{role: 'checkbox'}, 'STALE_TARGET'],
      [{enabled: false}, 'ELEMENT_DISABLED'], [{enabled: null}, 'STATE_UNKNOWN'],
      [{actions: []}, 'ACTION_NOT_SUPPORTED'], ['replaced', 'STALE_TARGET'], ['lost', 'STALE_TARGET'], ['otherRef', 'STALE_TARGET']]) {
      const {host, calls, button, win} = windowsReplay();
      host.Accessibility.read = async ref => {
        if (changes === 'replaced') win.handle++;
        if (changes === 'lost') delete win.handle;
        if (changes === 'otherRef') ref = {...ref};
        return {ref, properties: typeof changes === 'string' ? button : {...button, ...changes}};
      };
      const error = await rejects(() => host.UI.tapTexts(['2']), code);
      assert.strictEqual(error.actionState, 'not_started');
      assert.strictEqual(calls.release.length, 1);
      assert.strictEqual(calls.perform.length + calls.mouse, 0);
    }
  });

  await test('Windows shares one step deadline and retains only acknowledged inputs on cancel or timeout', async () => {
    for (const stage of ['read', 'perform']) for (const code of ['CANCELED', 'TIMEOUT']) {
      const {host, calls} = windowsReplay();
      const controller = new AbortController();
      let now = 0;
      host.Date = {now: () => now};
      const original = host.Accessibility[stage];
      host.Accessibility[stage] = async (...args) => {
        const result = await original(...args);
        if (code === 'CANCELED') controller.abort(); else now += 11;
        return result;
      };
      const error = await rejects(() => host.UI.tapTexts(['2', '2'], {
        timeout: 10, intervalMs: 0, signal: controller.signal,
      }), code);
      const submitted = stage === 'perform';
      assert.strictEqual(error.actionState, submitted ? 'acknowledged' : 'not_started');
      assert.strictEqual(error.failedIndex, 0);
      assert.strictEqual(error.completed.length, submitted ? 1 : 0);
      assert.strictEqual(calls.perform.length, error.completed.length);
      assert.deepStrictEqual(calls.release, calls.read);
      assert.strictEqual(calls.find.length, 1);
      assert.strictEqual(calls.mouse + calls.waits, 0);
    }
  });

  await test('Windows only polls complete misses and keeps the first window pinned', async () => {
    const {host, calls, button, win} = windowsReplay();
    host.Vision.runOCR = async () => ({lines: []});
    button.name = 'Other';
    host.page.waitForTimeout = async () => {
      if (++calls.waits === 1) button.name = '2'; else win.handle++;
    };
    const error = await rejects(() => host.UI.tapTargets(['2', '2']), 'STALE_TARGET');
    assert.strictEqual(error.failedIndex, 1);
    assert.strictEqual(error.completed[0].requestId, 'request-ref-2');
    assert.strictEqual(calls.find.length, 2);
    assert.strictEqual(calls.perform.length, 1);
    assert.strictEqual(calls.mouse, 0);
  });

  await test('Windows UIA never retries an uncertain invoke or drops an acknowledgement on cleanup failure', async () => {
    for (const mode of ['unknown', 'rejected', 'cleanup']) {
      const {host, calls} = windowsReplay();
      const perform = host.Accessibility.perform;
      host.Accessibility.perform = async (...args) => {
        const result = await perform(...args);
        if (mode === 'unknown') result.actionState = 'unknown';
        if (mode === 'rejected') throw structured('TARGET_NOT_FOUND', 'after input', {actionState: 'unknown'});
        return result;
      };
      if (mode === 'cleanup') host.Accessibility.release = async ref => { calls.release.push(ref); return false; };
      const error = await rejects(() => host.UI.tapTexts(['2', '2'], {intervalMs: 0}),
        {unknown: 'STATE_UNKNOWN', rejected: 'TARGET_NOT_FOUND', cleanup: 'BACKEND_FAILED'}[mode]);
      assert.strictEqual(error.actionState, mode === 'cleanup' ? 'acknowledged' : 'unknown');
      assert.strictEqual(error.completed.length, mode === 'cleanup' ? 1 : 0);
      assert.strictEqual(error.failedIndex, 0);
      assert.strictEqual(error.failedPhase, 'input');
      assert.strictEqual(calls.ocr, 1);
      assert.strictEqual(calls.perform.length, 1);
      assert.strictEqual(calls.release.length, 1);
      assert.strictEqual(calls.mouse + calls.waits, 0);
    }
  });

  await test('D local unresolved accepts one valid fresh VLM candidate and submits one input', async () => {
    const h = harness({ocr: [], vlm: perception([element('Save', [0.2, 0.2, 0.4, 0.4])])});
    const result = await h.UI.tapText('Save', {within: clone(WIN)});
    assert.strictEqual(result.target.source, 'vlm');
    assert.strictEqual(h.calls.vlm, 1);
    assert.strictEqual(h.calls.mouse, 1);
  });

  await test('E multiple VLM candidates fail closed as ambiguous', async () => {
    const h = harness({ocr: [], vlm: perception([
      element('Save', [0.1, 0.1, 0.2, 0.2]), element('Save', [0.6, 0.6, 0.8, 0.8]),
    ])});
    await rejects(() => h.UI.tapText('Save', {within: clone(WIN)}), 'AMBIGUOUS_TARGET');
    assert.strictEqual(h.calls.mouse, 0);
  });

  await test('F invalid VLM normalized boxes are all rejected before input', async () => {
    const invalid = [[-0.1, 0, 0.2, 0.2], [0, 0, 1.1, 0.2], [0.2, 0.2, 0.2, 0.4], [0.4, 0.4, 0.2, 0.6]];
    for (const box of invalid) {
      const h = harness({ocr: [], vlm: perception([element('Save', box)])});
      await rejects(() => h.UI.tapText('Save', {within: clone(WIN)}), 'VLM_INVALID_RESPONSE');
      assert.strictEqual(h.calls.mouse, 0);
    }
  });

  await test('G window movement while VLM observes makes its coordinates stale', async () => {
    const h = harness({ocr: [], moveDuringVLM: true, vlm: perception([element('Save', [0.2, 0.2, 0.4, 0.4])])});
    await rejects(() => h.UI.tapText('Save', {within: clone(WIN)}), 'STALE_TARGET');
    assert.strictEqual(h.calls.mouse, 0);
  });

  await test('H cloud VLM remains local-only unless policy is explicitly approved', async () => {
    const h = harness({ocr: [], vlm: perception([element('Save', [0.2, 0.2, 0.4, 0.4])]),
      vlmCapabilities: {policyAllowed: false, configured: false}});
    assert.strictEqual(await h.UI.findText('Save', {within: clone(WIN)}), null);
    assert.strictEqual(h.calls.vlm, 0);
    assert.strictEqual(h.calls.screenshot, 0);
  });

  await test('I VLM timeout is terminal, bounded, and sends no input', async () => {
    const h = harness({ocr: [], vlm: perception([]), vlmError: structured('TIMEOUT', 'provider timeout')});
    await rejects(() => h.UI.tapText('Save', {within: clone(WIN), timeout: 50}), 'TIMEOUT');
    assert.strictEqual(h.calls.mouse, 0);
    assert.strictEqual(h.calls.nativeInput, 0);
  });

  await test('J unknown native input completion never falls through to another provider or click', async () => {
    const h = harness({ocr: [], vlm: perception([element('Save', [0.2, 0.2, 0.4, 0.4])]), nativeInputError:
      structured('STATE_UNKNOWN', 'native input completion unknown', {actionState: 'unknown'}), snapshot: {
        complete: true, truncated: false, backend: 'fixture-ax', root: {
          role: 'button', name: 'Save', identifier: 'save', enabled: true, actions: ['invoke'],
          bounds: {x: 150, y: 250, width: 60, height: 30, coordinateSpace: 'screen'}, children: [],
        },
      }});
    const caught = await rejects(() => h.UI.tapText('Save', {within: clone(WIN)}), 'STATE_UNKNOWN');
    assert.strictEqual(caught.actionState, 'unknown');
    assert.strictEqual(h.calls.nativeInput, 1);
    assert.strictEqual(h.calls.vlm, 0);
    assert.strictEqual(h.calls.mouse, 0);
  });

  await test('K readText returns the actual unique native value, never caller expectation', async () => {
    const h = harness({snapshot: {
      complete: true, truncated: false, backend: 'fixture-ax', root: {
        role: 'staticText', name: 'Display', value: '110',
        bounds: {x: 150, y: 220, width: 200, height: 30, coordinateSpace: 'screen'}, children: [],
      },
    }});
    assert.strictEqual(await h.UI.readText({within: clone(WIN)}), '110');
    assert.strictEqual(h.calls.ocr, 0);
  });

  await test('K1 readText consumes the screen bounds published by the native owner', async () => {
    const h = harness({snapshot: {
      complete: true, truncated: false, backend: 'fixture-ax', root: {
        role: 'staticText', name: 'Primary display', value: '660',
        bounds: {x: 150, y: 220, width: 200, height: 30, coordinateSpace: 'screen'},
        nativeBounds: {x: 900, y: 900, width: 200, height: 30,
          coordinateSpace: 'macos-global-display-points-top-left'}, children: [],
      },
    }});
    assert.strictEqual(await h.UI.readText({within: clone(WIN)}), '660');
    assert.strictEqual(h.calls.ocr, 0);
  });
  await test('readText only sends tagged screen regions to the local provider', async () => {
    const region = {x: WIN.x, y: WIN.y, width: 10, height: 10};
    const routes = [];
    const h = harness({runOCR: async options => {
      routes.push(options);
      return {lines: [{text: 'observed'}]};
    }});
    for (const coordinateSpace of [undefined, 'image']) {
      await rejects(() => h.UI.readText({within: clone(WIN), region: {...region, coordinateSpace}}), 'INVALID_ARGUMENT');
    }
    assert.strictEqual(h.calls.ax, 0);
    assert.strictEqual(h.calls.screenshot, 0);
    assert.strictEqual(await h.UI.readText({within: clone(WIN), region: {...region, coordinateSpace: 'screen'}}), 'observed');
    assert.strictEqual(routes.length, 1);
    assert.strictEqual(routes[0].provider, 'local');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(routes[0], 'fallback'), false);
  });

  await test('K2 readText cannot return a native value without valid screen evidence or another readable source', async () => {
    for (const bounds of [null, {x: 150, y: 220, width: 200, height: 30},
      {x: 150, y: 220, width: 200, height: 30, coordinateSpace: 'macos-global-display-points-top-left'},
      {x: 100, y: 470, width: 80, height: 31, coordinateSpace: 'screen'}]) {
      const h = harness({snapshot: {complete: true, truncated: false, root: {
        role: 'staticText', name: 'Display', value: '660', bounds,
        nativeBounds: {x: 150, y: 220, width: 200, height: 30,
          coordinateSpace: 'macos-global-display-points-top-left'}, children: [],
      }}});
      // This fixture has no Vision OCR owner, so zero valid native candidates
      // must fail instead of returning the uncalibrated value.
      await rejects(() => h.UI.readText({within: clone(WIN)}), 'NOT_SUPPORTED');
      assert.strictEqual(h.calls.screenshot, 0);
      assert.strictEqual(h.calls.ocr, 0);
      assert.strictEqual(h.calls.nativeInput, 0);
      assert.strictEqual(h.calls.mouse, 0);
    }
  });

  await test('K3 readText counts distinct calibrated nodes even when their values are equal', async () => {
    for (const values of [['660', '660'], ['660', '110']]) {
      const h = harness({snapshot: {complete: true, truncated: false, root: {children: values.map((value, index) => ({
        role: 'staticText', name: 'Display', value,
        bounds: {x: 150, y: 220 + 40 * index, width: 200, height: 30, coordinateSpace: 'screen'}, children: [],
      }))}}});
      const caught = await rejects(() => h.UI.readText({within: clone(WIN)}), 'AMBIGUOUS_TARGET');
      assert.strictEqual(caught.candidateCount, 2);
      assert.strictEqual(h.calls.screenshot, 0);
      assert.strictEqual(h.calls.ocr, 0);
      assert.strictEqual(h.calls.nativeInput, 0);
      assert.strictEqual(h.calls.mouse, 0);
    }
  });

  await test('waiting sequence rejects a foreground switch during observation in locate before input', async () => {
    const h = harness({ax: false, ocr: (_calls, state) => {
      state.window.id = 'replacement'; state.window.handle = 100;
      return [ocr('Save', 150, 250)];
    }});
    const caught = await rejects(() => h.UI.tapTexts(['Save'], {within: clone(WIN)}), 'STALE_TARGET');
    assert.strictEqual(caught.failedPhase, 'locate');
    assert.strictEqual(caught.failedIndex, 0);
    assert.strictEqual(caught.completed.length, 0);
    assert.strictEqual(h.calls.mouse, 0);
    assert.strictEqual(h.calls.nativeInput, 0);
  });
  await test('local source disagreement is ambiguous rather than first-result-wins', async () => {
    const h = harness({ocr: [ocr('Save', 150, 250)], snapshot: {
      complete: true, truncated: false, backend: 'fixture-ax', root: {
        role: 'button', name: 'Save', enabled: true, actions: ['invoke'],
        bounds: {x: 380, y: 420, width: 50, height: 30, coordinateSpace: 'screen'}, children: [],
      },
    }});
    await rejects(() => h.UI.tapText('Save', {within: clone(WIN)}), 'AMBIGUOUS_TARGET');
    assert.strictEqual(h.calls.mouse, 0);
    assert.strictEqual(h.calls.nativeInput, 0);
  });

  await test('read-only unknown options retain established OCR facade behavior', async () => {
    const h = harness({ax: true, ocr: [ocr('Save', 150, 250)]});
    // Old read-only calls tolerated unknown fields. No extra AX identity may
    // be fabricated for an OCR-only legacy request.
    assert.strictEqual(await h.UI.findText('Save', {within: clone(WIN), preexistingUnknownOption: true}), null);
    assert.strictEqual(h.calls.ocr, 0);
    assert.strictEqual(h.calls.ax, 0);
  });

  await test('string matchers reject invalid options before any observation', async () => {
    const h = harness({ocr: [ocr('Save', 150, 250)]});
    const caught = await rejects(() => h.UI.findText('Save', {within: clone(WIN), match: 'prefix'}), 'INVALID_ARGUMENT');
    assert.strictEqual(caught.operation, 'UI.findText');
    assert.strictEqual(h.calls.ocr, 0);
    assert.strictEqual(h.calls.ax, 0);
  });

  await test('OCR terminal scope errors cannot silently fall through to Accessibility', async () => {
    const h = harness({ocrError: structured('TARGET_SCOPE_NOT_VISIBLE', 'offscreen fixture', {operation: 'UI.findTexts'})});
    const caught = await rejects(() => h.UI.findText('Save', {within: clone(WIN)}), 'TARGET_SCOPE_NOT_VISIBLE');
    assert.strictEqual(caught.operation, 'UI.findText');
    assert.strictEqual(caught.cause.operation, 'UI.findTexts');
    assert.strictEqual(h.calls.ocr, 1);
    assert.strictEqual(h.calls.ax, 0);
  });

  await test('moved unbound OCR window triggers one new observation and one click', async () => {
    const h = harness({
      ax: false,
      moveDuringOCR: true,
      ocr: (_, state) => [ocr('Save', state.window.x + 40, 250)],
    });
    const result = await h.UI.tapText('Save');
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.target.bounds.x, 340);
    assert.strictEqual(h.calls.ocr, 2);
    assert.strictEqual(h.calls.mouse, 1);
  });

  await test('caller-pinned OCR window never retargets itself after movement', async () => {
    const h = harness({
      ax: false,
      moveDuringOCR: true,
      ocr: (_, state) => [ocr('Save', state.window.x + 40, 250)],
    });
    const caught = await rejects(() => h.UI.tapText('Save', {within: clone(WIN)}), 'STALE_TARGET');
    assert.strictEqual(caught.actionState, 'not_started');
    assert.strictEqual(h.calls.ocr, 1);
    assert.strictEqual(h.calls.mouse, 0);
  });

  await test('unknown mouse completion never replays a non-idempotent click', async () => {
    const h = harness({
      ax: false, ocr: [ocr('Save', 150, 250)],
      mouseError: structured('BACKEND_FAILED', 'mouse input outcome is unknown', { actionState: 'unknown' }),
    });
    const caught = await rejects(() => h.UI.tapText('Save', { within: clone(WIN) }), 'BACKEND_FAILED');
    assert.strictEqual(caught.actionState, 'unknown');
    assert.strictEqual(h.calls.ocr, 1);
    assert.strictEqual(h.calls.mouse, 1);
  });

  await test('waitText and waitTextGone reject observations that finish after the total deadline', async () => {
    for (const method of ['waitText', 'waitTextGone']) {
      let now = 0;
      const h = harness({ ax: false, Date: { now: () => now }, ocr: () => {
        now += 11;
        return method === 'waitText' ? [ocr('Save', 150, 250)] : [];
      } });
      const caught = await rejects(() => h.UI[method]('Save', { within: clone(WIN), timeout: 10 }), 'TIMEOUT');
      assert.strictEqual(caught.actionState, 'not_started');
      assert.strictEqual(h.calls.ocr, 1);
    }
  });

  await test('polling observations receive the remaining total budget rather than a renewed timeout', async () => {
    let now = 0;
    const budgets = [];
    const h = harness({ ax: false, Date: { now: () => now },
      wait: milliseconds => { now += milliseconds; },
      ocr: (calls, _state, options) => {
        budgets.push(options.timeout);
        now += calls.ocr === 1 ? 30 : 5;
        return calls.ocr === 1 ? [] : [ocr('Save', 150, 250)];
      },
    });
    assert.strictEqual((await h.UI.waitText('Save', { within: clone(WIN), timeout: 100, polling: 10 })).text, 'Save');
    assert.deepStrictEqual(budgets, [100, 60]);
  });

  await test('OCR, AX and native input share one budget and preserve the original cancellation signal', async () => {
    let now = 0;
    const controller = new AbortController();
    const h = harness({ Date: { now: () => now },
      ocr: () => { now += 35; return []; },
      snapshot: options => {
        assert.strictEqual(options.timeout, 65);
        now += 20;
        return { complete: true, truncated: false, root: { role: 'button', name: 'Save', enabled: true,
          actions: ['invoke'], bounds: { x: 150, y: 250, width: 40, height: 20, coordinateSpace: 'screen' } } };
      },
      nativeInput: options => {
        assert.strictEqual(options.timeout, 45);
        assert.strictEqual(options.signal, controller.signal);
        return { ok: true, completed: [{ actionState: 'acknowledged' }] };
      },
    });
    const result = await h.UI.tapText('Save', { within: clone(WIN), timeout: 100, signal: controller.signal });
    assert.strictEqual(result.actionState, 'acknowledged');
    assert.strictEqual(h.calls.nativeInput, 1);
    assert.strictEqual(h.calls.mouse, 0);
  });

  await test('cancellation or deadline expiry after AX observation prevents all input', async () => {
    for (const failure of ['cancel', 'timeout']) {
      let now = 0;
      const controller = new AbortController();
      const h = harness({ Date: { now: () => now }, snapshot: () => {
        if (failure === 'cancel') controller.abort(); else now += 11;
        return { complete: true, truncated: false, root: { role: 'button', name: 'Save', enabled: true,
          actions: ['invoke'], bounds: { x: 150, y: 250, width: 40, height: 20, coordinateSpace: 'screen' } } };
      } });
      await rejects(() => h.UI.tapText('Save', { within: clone(WIN), timeout: 10, signal: controller.signal }),
        failure === 'cancel' ? 'CANCELED' : 'TIMEOUT');
      assert.strictEqual(h.calls.nativeInput, 0);
      assert.strictEqual(h.calls.mouse, 0);
    }
  });

  await test('per-step timeout stops a late sequence before input, retaining its acknowledged prefix', async () => {
    let now = 0;
    const budgets = [];
    const h = harness({ ax: false, Date: { now: () => now }, wait: milliseconds => { now += milliseconds; },
      ocr: (calls, _state, options) => {
        budgets.push(options.timeout);
        now += calls.ocr === 1 ? 1 : 11;
        return [ocr(calls.ocr === 1 ? 'Save' : 'Next', 150, 250)];
      },
    });
    const caught = await rejects(() => h.UI.tapTexts(['Save', 'Next'], {
      within: clone(WIN), timeout: 10, intervalMs: 5,
    }), 'TIMEOUT');
    assert.strictEqual(caught.failedIndex, 1);
    assert.strictEqual(caught.actionState, 'not_started');
    assert.strictEqual(caught.completed.length, 1);
    assert.strictEqual(h.calls.mouse, 1);
    assert.deepStrictEqual(budgets, [10, 10]);
  });

  await test('cancellation observed after acknowledged native input never changes that receipt or replays it', async () => {
    const controller = new AbortController();
    const h = harness({ snapshot: { complete: true, truncated: false, root: {
      role: 'button', name: 'Save', enabled: true, actions: ['invoke'],
      bounds: { x: 150, y: 250, width: 40, height: 20, coordinateSpace: 'screen' },
    } }, nativeInput: () => {
      controller.abort();
      return { ok: true, completed: [{ actionState: 'acknowledged' }] };
    } });
    const result = await h.UI.tapText('Save', { within: clone(WIN), signal: controller.signal });
    assert.strictEqual(result.actionState, 'acknowledged');
    assert.strictEqual(h.calls.nativeInput, 1);
    assert.strictEqual(h.calls.mouse, 0);
  });

  await test('safe pre-input OCR reacquisition keeps the original deadline', async () => {
    let now = 0;
    const budgets = [];
    const h = harness({ ax: false, Date: { now: () => now }, moveDuringOCR: true,
      ocr: (calls, state, options) => {
        budgets.push(options.timeout);
        now += calls.ocr === 1 ? 6 : 5;
        return [ocr('Save', state.window.x + 40, 250)];
      } });
    const caught = await rejects(() => h.UI.tapText('Save', { timeout: 10 }), 'TIMEOUT');
    assert.strictEqual(caught.actionState, 'not_started');
    assert.deepStrictEqual(budgets, [10, 4]);
    assert.strictEqual(h.calls.mouse, 0);
    assert.strictEqual(h.calls.nativeInput, 0);
  });

  await test('text sequences retain the last acknowledged input when canceled before returning', async () => {
    for (const method of ['tapTexts', 'tapTargets']) {
      const controller = new AbortController();
      const fixture = harness({ax: false, ocr: [ocr('Save', 150, 250)],
        onMouse: () => controller.abort()});
      const caught = await rejects(() => fixture.UI[method](['Save'], {
        within: clone(WIN), signal: controller.signal, intervalMs: 0,
      }), 'CANCELED');
      assert.strictEqual(caught.actionState, 'acknowledged');
      assert.strictEqual(caught.completed.length, 1);
      assert.strictEqual(caught.completed[0].ok, true);
      assert.strictEqual(fixture.calls.mouse, 1);
    }
  });

  await test('window revalidation cannot submit input after cancellation or deadline expiry', async () => {
    for (const cancel of [true, false]) {
      let now = 0, reads = 0;
      const controller = new AbortController();
      const h = harness({ ax: false, Date: { now: () => now }, ocr: [ocr('Save', 150, 250)],
        activeWindow: state => {
          reads += 1;
          if (reads === 2) { if (cancel) controller.abort(); else now = 11; }
          return clone(state.window);
        } });
      const caught = await rejects(() => h.UI.tapText('Save', { timeout: 10, signal: controller.signal }), cancel ? 'CANCELED' : 'TIMEOUT');
      assert.strictEqual(caught.actionState, 'not_started');
      assert.strictEqual(h.calls.mouse, 0);
      assert.strictEqual(h.calls.nativeInput, 0);
    }
  });

  await test('VLM capture and provider share the deadline and recheck cancellation before dispatch', async () => {
    for (const cancel of [true, false]) {
      let now = 0;
      const controller = new AbortController();
      const h = harness({ ax: false, Date: { now: () => now }, vlm: perception([element('Save', [0.1, 0.1, 0.2, 0.2])]),
        ocr: () => { now += 3; return []; },
        screenshot: () => { now += 2; if (cancel) controller.abort(); },
        observeVLM: options => { assert.strictEqual(options.timeoutMs, 5); now += 6; } });
      const caught = await rejects(() => h.UI.tapText('Save', { within: clone(WIN), timeout: 10, signal: controller.signal }), cancel ? 'CANCELED' : 'TIMEOUT');
      assert.strictEqual(caught.actionState, 'not_started');
      assert.strictEqual(h.calls.vlm, cancel ? 0 : 1);
      assert.strictEqual(h.calls.mouse, 0);
      assert.strictEqual(h.calls.nativeInput, 0);
    }
  });

  await test('text sequences preserve legacy ambiguity diagnostics without submitting input', async () => {
    const h = harness({ax: false, ocr: [ocr('Save', 120, 230), ocr('Save', 320, 430)]});
    const caught = await rejects(() => h.UI.tapTexts(['Save'], {within: clone(WIN)}), 'AMBIGUOUS_TARGET');
    assert.strictEqual(caught.candidateCount, 2);
    assert.strictEqual(caught.candidateCount, caught.cause.candidateCount);
    assert.strictEqual(caught.candidates, caught.cause.candidates);
    assert.strictEqual(caught.failedIndex, 0);
    assert.strictEqual(caught.failedPhase, 'locate');
    assert.strictEqual(caught.actionState, 'not_started');
    assert.strictEqual(caught.completed.length, 0);
    assert.strictEqual(h.calls.mouse, 0);
    assert.strictEqual(h.calls.nativeInput, 0);
  });

  await test('legacy RegExp waits discard late OCR observations', async () => {
    for (const method of ['waitText', 'waitTextGone']) {
      for (const elapsed of [10, 80]) {
        const win = {title:'Evidence',id:'fixture:7:9',pid:7,handle:9,x:40,y:60,width:200,height:120};
        let now = 100;
        const host = {
          Date: { now: () => now },
          mouse: { click() { throw Error('unexpected input'); } },
          window: {async getActiveWindow() { return {...win}; }},
          Screen: {
            getVirtualBounds: () => ({x:0,y:0,width:640,height:480}),
            getDisplays: () => [{index:1,isPrimary:true,pixelWidth:640,pixelHeight:480,id:'fixture',x:0,y:0,width:640,height:480,scale:1}],
          },
          page: {
            async screenshot() { return 'fixture-image'; },
            async waitForTimeout() { throw Error('unexpected extra polling'); },
          },
          ImageColor: { getSize() { return [200,120]; } },
          Vision: { async runOCR() {
            now += elapsed;
            return {lines: method === 'waitText' ? [
              {text:'example',confidence:0.99,bbox:{x:5,y:5,width:40,height:20}},
            ] : []};
          }},
        };
        vm.createContext(host);
        for (const name of ['005-geometry','006-ui','013-ui-perception']) {
          vm.runInContext(fs.readFileSync(path.join(__dirname, '../../polyfills', name+'.js'), 'utf8'),host);
        }

        const observation = vm.runInContext('UI.' + method + '(/example/, {timeout:20})', host);
        if (elapsed === 80) {
          await rejects(() => observation, 'TIMEOUT');
        } else {
          const result = await observation;
          assert.strictEqual(method === 'waitText' ? result.text : result, method === 'waitText' ? 'example' : true);
        }
        assert.strictEqual(now, 100 + elapsed);
      }
    }
  });

  console.log(`PASS ${count} UI Perception Resolver deterministic tests`);
})().catch((caught) => {
  console.error(caught && caught.stack || caught);
  process.exitCode = 1;
});
