'use strict';

function insertTextAtFocus(value, signal) {
  if (typeof Accessibility === 'undefined' || typeof Accessibility.insertTextAtFocus !== 'function') {
    return {actionState: 'not_started', code: 'NOT_SUPPORTED'};
  }
  return Accessibility.insertTextAtFocus(value, {timeout: 3000, signal});
}

globalThis.VoiceReceiverInsertTextAtFocus = insertTextAtFocus;

const textEditPath = '/System/Applications/TextEdit.app/Contents/MacOS/TextEdit';

function notStarted(code) {
  return {actionState: 'not_started', code};
}

function rejectTarget(code) {
  throw Object.assign(new Error(code), notStarted(code));
}

function requireTargetAPIs() {
  if (typeof window === 'undefined' || typeof window.current !== 'function' || typeof window.getAppWindow !== 'function' ||
      typeof Accessibility === 'undefined' || typeof Accessibility.getCapabilities !== 'function' ||
      typeof Accessibility.find !== 'function' || typeof Accessibility.read !== 'function' ||
      typeof Accessibility.perform !== 'function' || typeof Accessibility.release !== 'function') {
    rejectTarget('NOT_SUPPORTED');
  }
}

function checkCapability(accessibility) {
  const caps = accessibility.getCapabilities();
  if (caps?.platform !== 'darwin' || caps.implementation?.available !== true ||
      caps.implementation.actions?.insertText !== true) rejectTarget('NOT_SUPPORTED');
  if (caps.hostAuthorization?.enabled !== true) rejectTarget('CAPABILITY_DISABLED');
  if (caps.permission?.granted !== true) rejectTarget('PERMISSION_DENIED');
}

// The caller must obtain local approval of the exact chooser entry first.
// The native reference stays in the execution that bound it.
async function bindTextEditWindow({target, label}) {
  requireTargetAPIs();
  const accessibility = Accessibility;
  const windows = window;
  const timeLimit = {timeout: 3000};
  const maxDraftLength = 1024 * 1024;

  async function currentWindow() {
    const current = await windows.current(target);
    if (!current || current.id !== target.id || current.pid !== target.pid ||
        current.handle !== target.handle || current.exePath !== textEditPath) rejectTarget('STALE_TARGET');
    return current;
  }

  async function requireForeground() {
    const current = await windows.getAppWindow({pid: target.pid, exePath: textEditPath});
    if (!current || !current.hasFocus || !current.isForeground ||
        current.handle !== target.handle || current.id !== target.id) rejectTarget('TARGET_NOT_FOUND');
    if (current.title !== target.title) rejectTarget('STALE_TARGET');
  }

  checkCapability(accessibility);
  const current = await currentWindow();
  const editor = await accessibility.find({role: 'textField'}, {within: current, ...timeLimit});
  if (!editor) rejectTarget('TARGET_NOT_FOUND');
  let expectedDraft;
  try {
    if (editor.nativeRole !== 'AXTextArea') rejectTarget('ACTION_NOT_SUPPORTED');
    const initial = await accessibility.read(editor, {properties: ['value'], ...timeLimit});
    expectedDraft = initial?.properties?.value;
    if (typeof expectedDraft !== 'string' || expectedDraft.length > maxDraftLength) rejectTarget('STATE_UNKNOWN');
    await currentWindow();
  } catch (error) {
    try { await accessibility.release(editor); } catch (_) { /* Execution teardown owns any remaining ref. */ }
    throw error;
  }

  let pending = null;
  let released = false;
  let stale = false;

  function invalidate() {
    stale = true;
    expectedDraft = null;
  }

  function uncertain(code) {
    invalidate();
    return {actionState: 'unknown', code};
  }

  function refused(code) {
    if (code === 'STALE_TARGET') invalidate();
    return notStarted(code || 'BACKEND_FAILED');
  }

  async function apply(value, signal) {
    if (typeof value !== 'string' || !value || value.length > 64 * 1024 || value.includes('\0')) {
      return notStarted('INVALID_ARGUMENT');
    }
    if (signal?.aborted) return notStarted('CANCELED');

    let expected;
    try {
      checkCapability(accessibility);
      await currentWindow();
      await requireForeground();
      const info = await accessibility.read(editor, {
        properties: ['value', 'focused', 'enabled', 'textInputState'], ...timeLimit,
      });
      const before = info?.properties;
      if (typeof before?.value !== 'string') rejectTarget('STATE_UNKNOWN');
      // Pin the draft between deliveries so a change that reuses the same
      // native element still requires local approval before more input.
      if (released || signal?.aborted) return notStarted('CANCELED');
      if (before.value !== expectedDraft) rejectTarget('STALE_TARGET');
      if (before.focused !== true) rejectTarget('TARGET_NOT_FOUND');
      if (before.enabled === false) rejectTarget('ELEMENT_DISABLED');
      const state = before.textInputState;
      const caret = state?.selection?.location;
      if (state?.unit !== 'utf16' || state.selection?.length !== 0 ||
          !Number.isSafeInteger(caret) || caret < 0 || caret > before.value.length) rejectTarget('STATE_UNKNOWN');
      if (before.value.length + value.length > maxDraftLength) rejectTarget('RESOURCE_LIMIT');
      expected = before.value.slice(0, caret) + value + before.value.slice(caret);
      await requireForeground();
    } catch (error) {
      return refused(error?.code);
    }
    if (released || signal?.aborted) return notStarted('CANCELED');

    try {
      // The native action checks TextEdit's selection/IME state and writes to
      // this element at most once. It does not take a caller-owned expected
      // draft or caret, so also compare the actual result with our preflight.
      const result = await accessibility.perform(editor, {action: 'insertText', value}, timeLimit);
      if (result?.actionState === 'not_started') return refused(result.code);
      if (result?.actionState !== 'acknowledged') return uncertain(result?.code || 'STATE_UNKNOWN');
    } catch (error) {
      if (error?.actionState === 'not_started') return refused(error.code);
      return uncertain(error?.code || 'BACKEND_FAILED');
    }
    try {
      const after = await accessibility.read(editor, {properties: ['value'], ...timeLimit});
      await currentWindow();
      if (after?.properties?.value !== expected) return uncertain('STATE_UNKNOWN');
    } catch (error) {
      return uncertain(error?.code || 'BACKEND_FAILED');
    }
    if (!released) expectedDraft = expected;
    return {actionState: 'acknowledged', verified: true};
  }

  return {
    label,
    async insert(value, signal) {
      if (released || stale) return notStarted('STALE_TARGET');
      if (pending) return notStarted('QUEUE_FULL');
      pending = apply(value, signal);
      try { return await pending; } finally { pending = null; }
    },
    async release() {
      if (released) return false;
      released = true;
      expectedDraft = null;
      if (pending) await pending;
      return accessibility.release(editor);
    },
  };
}

globalThis.VoiceReceiverExternalTarget = function createExternalTarget() {
  let candidates = new Map();
  let nextID = 0;

  function collect(targets) {
    const previous = candidates;
    candidates = new Map();
    for (const target of targets) {
      if (target?.exePath !== textEditPath || typeof target.title !== 'string' || !target.title ||
          typeof target.id !== 'string' || !target.id || target.id.endsWith(':unresolved') ||
          !Number.isSafeInteger(target.pid) || target.pid <= 0 ||
          !Number.isSafeInteger(target.handle) || target.handle <= 0 ||
          !Number.isFinite(target.x) || !Number.isFinite(target.y) ||
          !Number.isFinite(target.width) || target.width <= 0 ||
          !Number.isFinite(target.height) || target.height <= 0) continue;
      const identity = JSON.stringify([target.id, target.pid, target.handle, target.title]);
      const id = previous.get(identity)?.id ?? String(++nextID);
      const label = target.title + ' · ' + target.handle;
      candidates.set(identity, {id, label, target: {...target}});
    }
    return Array.from(candidates.values(), ({id, label}) => ({id, label}));
  }

  return {
    async list() {
      requireTargetAPIs();
      if (typeof window.list !== 'function') rejectTarget('NOT_SUPPORTED');
      checkCapability(Accessibility);
      return collect(window.list({exePath: textEditPath}).filter(item => item.title !== 'TextEdit'));
    },
    async captureForeground() {
      requireTargetAPIs();
      if (typeof window.getActiveWindow !== 'function') rejectTarget('NOT_SUPPORTED');
      checkCapability(Accessibility);
      const active = await window.getActiveWindow();
      if (active?.exePath !== textEditPath) return collect([]);
      const focused = await window.getAppWindow({pid: active.pid, exePath: textEditPath});
      return collect(focused ? [focused] : []);
    },
    async bind(id) {
      const selected = Array.from(candidates.values()).find(candidate => candidate.id === id);
      if (!selected) rejectTarget('STALE_TARGET');
      return bindTextEditWindow(selected);
    },
  };
};
