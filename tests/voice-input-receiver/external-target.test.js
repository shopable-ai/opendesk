'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../../apps/voice-input-receiver/external-target'), 'utf8');
const textEditPath = '/System/Applications/TextEdit.app/Contents/MacOS/TextEdit';
const copy = value => JSON.parse(JSON.stringify(value));
const notStarted = code => ({actionState: 'not_started', code});

function fixture() {
  const target = {id: 'window-7:12', pid: 7, handle: 12, title: '同名 Draft', exePath: textEditPath,
    x: 0, y: 0, width: 500, height: 400, isForeground: true, hasFocus: true};
  const sibling = {...target, id: 'window-7:13', handle: 13};
  const state = {
    candidates: [target, sibling], current: target, value: '前😀后', selection: {location: 3, length: 0},
    focused: true, enabled: null, granted: true, foregroundWrites: [],
    editor: {kind: 'AccessibilityElementRef', id: 'ref-12', nativeRole: 'AXTextArea'},
    attempts: [], releases: [], reads: [], finds: [],
  };
  const context = vm.createContext({
    window: {
      list(query) {
        assert.deepEqual(copy(query), {exePath: textEditPath});
        return state.candidates;
      },
      async getActiveWindow() { return state.current; },
      async getAppWindow(query) {
        assert.equal(query.pid, target.pid);
        assert.equal(query.exePath, textEditPath);
        return state.current?.isForeground ? state.current : null;
      },
      async current(windowInfo) {
        assert.equal(windowInfo.id, target.id);
        assert.equal(windowInfo.handle, target.handle);
        return state.current;
      },
    },
    Accessibility: {
      getCapabilities: () => ({platform: 'darwin', hostAuthorization: {enabled: true},
        implementation: {available: true, actions: {insertText: true}}, permission: {granted: state.granted}}),
      async find(selector, options) {
        assert.deepEqual(copy(selector), {role: 'textField'});
        assert.equal(options.within.handle, target.handle);
        state.finds.push(options.within.handle);
        return state.editor;
      },
      async read(ref, options) {
        assert.equal(ref, state.editor);
        const fields = [...options.properties];
        state.reads.push(fields);
        if (state.beforeRead) await state.beforeRead(fields);
        const properties = {};
        for (const name of fields) {
          properties[name] = name === 'textInputState' ? {unit: 'utf16', selection: state.selection} : state[name];
        }
        return {properties};
      },
      async perform(ref, action, options) {
        assert.equal(ref, state.editor);
        assert.equal(action.action, 'insertText');
        assert.deepEqual(copy(options), {timeout: 3000});
        state.attempts.push(action.value);
        if (state.perform) return state.perform(action.value);
        const caret = state.selection.location;
        state.value = state.value.slice(0, caret) + action.value + state.value.slice(caret);
        state.selection = {location: caret + action.value.length, length: 0};
        return {actionState: 'acknowledged'};
      },
      async release(ref) {
        assert.equal(ref, state.editor);
        state.releases.push(ref);
        return true;
      },
      insertTextAtFocus(value, options) {
        state.foregroundWrites.push({value, ...options});
        return {actionState: 'acknowledged'};
      },
    },
  });
  vm.runInContext(source, context);
  const factory = context.VoiceReceiverExternalTarget();
  return {state, context, factory, async bind() {
    const [choice] = await factory.list();
    return factory.bind(choice.id);
  }};
}

test('keeps the loopback entry point and passes its original signal', () => {
  const {state, context} = fixture();
  const signal = new AbortController().signal;
  assert.equal(context.VoiceReceiverInsertTextAtFocus('loopback', signal).actionState, 'acknowledged');
  assert.deepEqual(state.foregroundWrites, [{value: 'loopback', timeout: 3000, signal}]);
  assert.deepEqual(state.attempts, []);
  const noRuntime = vm.createContext({});
  vm.runInContext(source, noRuntime);
  assert.deepEqual(copy(noRuntime.VoiceReceiverInsertTextAtFocus('x')), notStarted('NOT_SUPPORTED'));
});

test('lists exact candidates without reading drafts and keeps local labels distinct', async () => {
  const {state, factory} = fixture();
  const [target, sibling] = state.candidates;
  state.candidates.push({...target, id: 'window-7:unresolved', handle: 0}, {...target, exePath: '/other'});
  const [first, second, ...invalid] = copy(await factory.list());
  assert.deepEqual(invalid, []);
  assert.deepEqual(Object.keys(first).sort(), ['id', 'label']);
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.label, second.label);
  assert.deepEqual(state.finds, []);
  assert.deepEqual(state.reads, []);
  assert.deepEqual(state.attempts, []);
  state.candidates = [sibling, target];
  assert.deepEqual(copy(await factory.list()), [second, first]);
  state.candidates = [{...target, title: 'Renamed draft'}];
  assert.notEqual((await factory.list())[0].id, first.id);
  await assert.rejects(factory.bind(first.id), notStarted('STALE_TARGET'));
  await assert.rejects(factory.bind(second.id), notStarted('STALE_TARGET'));
  assert.deepEqual(state.finds, []);
});

test('binds while the panel is in front and verifies three exact insertions through the same ref', async () => {
  const {state, bind} = fixture();
  state.current = {...state.current, hasFocus: false, isForeground: false};
  const bound = await bind();
  const chunks = ['中文', ' English 🙂', '\n# Markdown\n- **bold**\n'];
  state.current = {...state.current, hasFocus: true, isForeground: true};
  for (const chunk of chunks) {
    assert.deepEqual(copy(await bound.insert(chunk)), {actionState: 'acknowledged', verified: true});
  }
  assert.equal(state.value, '前😀' + chunks.join('') + '后');
  assert.deepEqual(state.attempts, chunks);
  assert.deepEqual(state.finds, [12]);
  assert.deepEqual(state.foregroundWrites, []);
  assert.equal(state.reads.filter(fields => fields.length === 1 && fields[0] === 'value').length, 4);
  assert.equal(await bound.release(), true);
  assert.equal(await bound.release(), false);
  assert.equal(state.releases.length, 1);
  assert.deepEqual(copy(await bound.insert('retired')), notStarted('STALE_TARGET'));
});

test('rejects permission loss, missing focus and noncollapsed or unavailable selection', async () => {
  const {state, bind, factory} = fixture();
  const bound = await bind();
  state.granted = false;
  await assert.rejects(factory.list(), notStarted('PERMISSION_DENIED'));
  assert.deepEqual(copy(await bound.insert('blocked')), notStarted('PERMISSION_DENIED'));
  state.granted = true;
  state.current = {...state.current, hasFocus: false};
  assert.deepEqual(copy(await bound.insert('blocked')), notStarted('TARGET_NOT_FOUND'));
  state.current = {...state.current, hasFocus: true};
  state.focused = null;
  assert.deepEqual(copy(await bound.insert('blocked')), notStarted('TARGET_NOT_FOUND'));
  state.focused = true;
  state.enabled = false;
  assert.deepEqual(copy(await bound.insert('blocked')), notStarted('ELEMENT_DISABLED'));
  state.enabled = null;
  for (const selection of [{location: 1, length: 2}, null, {location: 100, length: 0}]) {
    state.selection = selection;
    assert.deepEqual(copy(await bound.insert('blocked')), notStarted('STATE_UNKNOWN'));
  }
  assert.deepEqual(state.attempts, []);
  assert.equal(state.value, '前😀后');
});

test('refuses unsupported controls, closed windows and a same-title replacement', async () => {
  const {state, factory, bind} = fixture();
  state.editor.nativeRole = 'AXTextField';
  await assert.rejects(bind(), notStarted('ACTION_NOT_SUPPORTED'));
  assert.equal(state.releases.length, 1);
  state.editor.nativeRole = 'AXTextArea';
  const [choice] = await factory.list();
  const original = state.current;
  state.current = null;
  await assert.rejects(factory.bind(choice.id), notStarted('STALE_TARGET'));
  state.current = original;
  const bound = await factory.bind(choice.id);
  state.current = state.candidates[1];
  assert.equal(state.current.title, original.title);
  assert.deepEqual(copy(await bound.insert('blocked')), notStarted('STALE_TARGET'));
  state.current = original;
  assert.deepEqual(copy(await bound.insert('blocked')), notStarted('STALE_TARGET'));
  assert.deepEqual(state.attempts, []);
});

test('requires a new binding if the draft changed independently', async () => {
  const {state, bind} = fixture();
  const bound = await bind();
  state.value += ' local edit';
  assert.deepEqual(copy(await bound.insert('remote')), notStarted('STALE_TARGET'));
  assert.deepEqual(state.attempts, []);
  assert.equal(state.value, '前😀后 local edit');
});

test('missing exact readback or unknown native submission stops the binding', async () => {
  for (const [native, code] of [
    [() => ({actionState: 'acknowledged'}), 'STATE_UNKNOWN'],
    [() => { throw {code: 'TIMEOUT', actionState: 'unknown'}; }, 'TIMEOUT'],
  ]) {
    const {state, bind} = fixture();
    const bound = await bind();
    state.perform = native;
    assert.deepEqual(copy(await bound.insert('once')), {actionState: 'unknown', code});
    assert.deepEqual(copy(await bound.insert('once')), notStarted('STALE_TARGET'));
    assert.deepEqual(state.attempts, ['once']);
  }
});

test('revocation and abort prevent submission while the read preflight is pending', async () => {
  for (const revoke of [false, true]) {
    const {state, bind} = fixture();
    const bound = await bind();
    const controller = new AbortController();
    let complete;
    let notifyRead;
    const reading = new Promise(resolve => { notifyRead = resolve; });
    state.beforeRead = () => new Promise(resolve => {
      complete = resolve;
      notifyRead();
    });
    const pending = bound.insert('once', controller.signal);
    await reading;
    assert.deepEqual(copy(await bound.insert('parallel')), notStarted('QUEUE_FULL'));
    const closing = revoke ? bound.release() : controller.abort();
    complete();
    assert.deepEqual(copy(await pending), notStarted('CANCELED'));
    await closing;
    assert.deepEqual(state.attempts, []);
    assert.equal(state.releases.length, revoke ? 1 : 0);
  }
});

test('release prevents another insert while the dispatched operation settles and reads back', async () => {
  const {state, bind} = fixture();
  const bound = await bind();
  let finish;
  let notifyDispatch;
  const dispatched = new Promise(resolve => { notifyDispatch = resolve; });
  state.perform = value => new Promise(resolve => {
    finish = () => {
      state.value = '前😀' + value + '后';
      resolve({actionState: 'acknowledged'});
    };
    notifyDispatch();
  });
  const pending = bound.insert('once');
  await dispatched;
  const closing = bound.release();
  assert.deepEqual(copy(await bound.insert('another')), notStarted('STALE_TARGET'));
  assert.deepEqual(state.releases, []);
  finish();
  assert.deepEqual(copy(await pending), {actionState: 'acknowledged', verified: true});
  assert.equal(await closing, true);
  assert.deepEqual(state.releases, [state.editor]);
  assert.deepEqual(state.attempts, ['once']);
});
