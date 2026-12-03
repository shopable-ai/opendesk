import assert from 'node:assert/strict';
import test from 'node:test';
import teleprompterModule from '../../apps/screen-recorder/native-teleprompter.js';

function fixture({platform = 'darwin', enabled = true, nativeIdentity = true,
  identity, visibility, beforeCreate, beforeClose, scriptHeight = 760} = {}) {
  const windows = [];
  const updates = [];
  const changes = [];
  const errors = [];
  const host = {
    getCapabilities: () => ({enabled, available: true, window: {nativeIdentity}}),
    async createWindow(spec) {
      await beforeCreate?.(spec);
      const ordinal = windows.length + 1;
      const listeners = new Map();
      const values = new Map();
      function subscribe(event, listener) {
        const set = listeners.get(event) ?? new Set();
        listeners.set(event, set);
        set.add(listener);
        return () => set.delete(listener);
      }
      const window = {
        spec, values, visible: false, closed: false, shows: 0, closes: 0,
        on: subscribe,
        async show() {
          this.shows += 1;
          this.visible = true;
          return {visible: true, onScreen: visibility ? visibility(spec) : true,
            nativeWindowId: identity ? identity(spec, ordinal) : 1000 + ordinal};
        },
        async close() {
          this.closes += 1;
          const result = await beforeClose?.(this);
          if (result) return result;
          this.nativeClose();
          return {status: 'closed', visible: false};
        },
        nativeClose() {
          this.visible = false;
          this.closed = true;
          for (const listener of [...(listeners.get('close') ?? [])]) listener();
        },
        control(id) {
          assert.ok(spec.content.html.includes('id="' + id + '"'), 'Unknown control: ' + id);
          return {
            async getState() {
              assert.equal(window.closed, false);
              return {...values.get(id), localBounds: {height: id === 'script' ? scriptHeight : 18}};
            },
            async update(patch) {
              assert.equal(window.closed, false);
              updates.push({window: spec.id, id, patch});
              values.set(id, {...values.get(id), ...patch});
              return this.getState();
            },
            on(event, listener) { return subscribe(id + ':' + event, listener); },
          };
        },
        async click(id) {
          for (const listener of [...(listeners.get(id + ':click') ?? [])]) await listener();
        },
        listenerCount() {
          return [...listeners.values()].reduce((count, set) => count + set.size, 0);
        },
      };
      windows.push(window);
      return window;
    },
  };
  const service = teleprompterModule.createNativeTeleprompter({
    platform, uiApi: host, onChange: state => changes.push(state), onError: error => errors.push(error),
  });
  async function edit(text, {font = 'normal', speed = 'normal'} = {}) {
    await service.openEditor();
    const editor = windows.at(-1);
    await editor.control('draft').update({value: text});
    await editor.control('font').update({value: font});
    await editor.control('speed').update({value: speed});
    return editor;
  }
  return {service, windows, updates, changes, errors, edit};
}

const hiddenState = {editorOpen: false, visible: false, paused: false, nativeWindowId: null,
  capturePolicy: 'require-exclusion', transitioning: false, captureBlocked: false};

test('creates a wide multiline editor and shows a distinct native overlay with script text as data', async () => {
  const {service, windows, changes, edit} = fixture();
  const value = '第一行\n</textarea><script>second line</script>\n第三行';
  assert.deepEqual(service.getState(), hiddenState);
  const editor = await edit(value, {font: 'large', speed: 'slow'});
  assert.equal(editor.spec.kind, 'normal');
  assert.equal(editor.spec.position.size.width, 720);
  assert.match(editor.spec.content.html, /<textarea id="draft" rows="8"/);
  assert.match(editor.spec.content.html, /支持排除该窗口/);
  assert.match(editor.spec.content.css, /textarea\{display:block;width:100%/);
  assert.equal(service.getState().captureBlocked, true);

  await editor.click('apply');
  const overlay = windows.at(-1);
  assert.notEqual(overlay, editor);
  assert.equal(editor.closed, true);
  assert.equal(overlay.spec.kind, 'floating');
  assert.equal(overlay.spec.alwaysOnTop, true);
  assert.equal(overlay.spec.draggable, true);
  assert.equal(overlay.spec.content.html.includes(value), false);
  assert.equal(overlay.values.get('script').text, value);
  assert.match(overlay.spec.content.css, /@keyframes read-script\{to\{transform:translateY/);
  assert.match(overlay.spec.content.css, /white-space:pre-wrap/);
  assert.match(overlay.spec.content.css, /font-size:38px/);
  assert.equal(overlay.spec.content.css.includes('\\'), false);
  const duration = overlay.values.get('script').classes[1];
  assert.ok(overlay.spec.content.css.includes('#script.' + duration + '{animation-duration:'));
  assert.deepEqual(service.getState(), {...hiddenState, visible: true, nativeWindowId: 1002});
  assert.deepEqual(changes.at(-1), service.getState());
  assert.ok(changes.some(state => state.editorOpen && state.captureBlocked));
});

test('pause, resume and replay change the same native window without replacing its capture ID', async () => {
  const {service, edit, windows, updates} = fixture();
  await (await edit('First\nSecond')).click('apply');
  const overlay = windows.at(-1);
  const id = service.getState().nativeWindowId;
  const started = overlay.values.get('script').classes;
  await overlay.click('toggle');
  assert.deepEqual(overlay.values.get('script').classes, [...started, 'paused']);
  assert.equal(overlay.values.get('toggle').text, '继续');
  assert.equal(service.getState().paused, true);
  await service.resume();
  assert.deepEqual(overlay.values.get('script').classes, started);
  assert.equal(service.getState().paused, false);
  await service.pause();
  await overlay.click('restart');
  assert.deepEqual(updates.slice(-2).map(({id, patch}) => [id, patch]), [
    ['script', {classes: [...started, 'replaying']}], ['toggle', {text: '暂停'}],
  ]);
  assert.match(overlay.spec.content.css, /#script.running.replaying{animation-name:replay-script}/);
  await service.pause();
  assert.deepEqual(overlay.values.get('script').classes, [...started, 'replaying', 'paused']);
  await service.resume();
  assert.deepEqual(overlay.values.get('script').classes, [...started, 'replaying']);
  await overlay.click('restart');
  assert.deepEqual(overlay.values.get('script').classes, started);
  assert.equal(service.getState().nativeWindowId, id);
  assert.equal(overlay.shows, 1);
  assert.equal(windows.length, 2);
});

test('cancel leaves applied settings and the existing exclusion identity intact', async () => {
  const {service, edit, windows} = fixture();
  await (await edit('Saved script', {font: 'small', speed: 'fast'})).click('apply');
  const identity = service.getState().nativeWindowId;
  await service.openEditor();
  const editor = windows.at(-1);
  assert.deepEqual(['draft', 'font', 'speed'].map(id => editor.values.get(id).value), ['Saved script', 'small', 'fast']);
  await editor.control('draft').update({value: 'Unsaved draft'});
  await editor.click('cancel');
  assert.equal(service.getState().nativeWindowId, identity);
  assert.equal(service.getState().captureBlocked, false);
  await service.openEditor();
  assert.equal(windows.at(-1).values.get('draft').value, 'Saved script');
});

test('replacing a script closes the old overlay and reports the replacement identity', async () => {
  const {service, edit, windows} = fixture();
  await (await edit('First script')).click('apply');
  const original = windows.at(-1);
  const id = service.getState().nativeWindowId;
  await (await edit('New script')).click('apply');
  assert.equal(original.closed, true);
  assert.equal(original.listenerCount(), 0);
  assert.notEqual(service.getState().nativeWindowId, id);
  assert.equal(windows.at(-1).values.get('script').text, 'New script');
  assert.equal(service.getState().captureBlocked, false);
});

test('invalid drafts display an error and create no native overlay', async () => {
  const {service, edit, windows, errors} = fixture();
  const editor = await edit('  \n ');
  await editor.click('apply');
  assert.match(editor.values.get('error').text, /3000/);
  await editor.control('draft').update({value: '过'.repeat(3001)});
  await editor.click('apply');
  assert.equal(windows.length, 1);
  assert.equal(service.getState().captureBlocked, true);
  assert.deepEqual(errors, []);
});

test('a missing native window identity or visibility closes the candidate and keeps the draft open', async () => {
  for (const options of [
    {identity: spec => spec.kind === 'floating' ? 0 : 1201},
    {visibility: spec => spec.kind !== 'floating'},
  ]) {
    const {service, edit, windows, errors} = fixture(options);
    const editor = await edit('Draft for retry');
    await editor.click('apply');
    assert.equal(errors[0].code, 'TELEPROMPTER_NATIVE_WINDOW_ID_UNAVAILABLE');
    assert.equal(windows.at(-1).closed, true);
    assert.equal(windows.at(-1).listenerCount(), 0);
    assert.deepEqual(service.getState(), {...hiddenState, editorOpen: true, captureBlocked: true});
    assert.equal(editor.values.get('draft').value, 'Draft for retry');
  }
});

test('explicit and native close release window handlers and clear reported ID', async () => {
  const {service, edit, windows} = fixture();
  await (await edit('Test close')).click('apply');
  const overlay = windows.at(-1);
  overlay.nativeClose();
  assert.deepEqual(service.getState(), hiddenState);
  assert.equal(overlay.listenerCount(), 0);
  await (await edit('Close again')).click('apply');
  await service.openEditor();
  await service.close();
  await service.close();
  assert.deepEqual(service.getState(), hiddenState);
  assert.ok(windows.every(window => window.closed && window.listenerCount() === 0));
});

test('close waits for an in-flight editor creation and disposes its hidden window', async () => {
  let created;
  const gate = new Promise(resolve => { created = resolve; });
  const {service, windows} = fixture({beforeCreate: () => gate});
  const opening = service.openEditor();
  assert.equal(service.getState().captureBlocked, true);
  await assert.rejects(service.openEditor(), {code: 'TELEPROMPTER_BUSY'});
  const closing = service.close();
  assert.equal(service.close(), closing);
  created();
  await assert.rejects(opening, {code: 'TELEPROMPTER_WINDOW_CLOSED'});
  await closing;
  assert.equal(windows[0].shows, 0);
  assert.equal(windows[0].closed, true);
  assert.deepEqual(service.getState(), hiddenState);
});

test('an unconfirmed close reports failure, retains ownership and allows cleanup retry', async () => {
  let rejectClose = true;
  const {service, edit, windows} = fixture({beforeClose: window =>
    rejectClose && window.spec.kind === 'floating' ? {status: 'visible'} : null});
  await (await edit('Script')).click('apply');
  const id = service.getState().nativeWindowId;
  await assert.rejects(service.close(), error => error.code === 'TELEPROMPTER_CLEANUP_FAILED' &&
    error.cause.code === 'TELEPROMPTER_CLOSE_UNCONFIRMED');
  assert.equal(service.getState().nativeWindowId, id);
  assert.equal(windows.at(-1).visible, true);
  rejectClose = false;
  await service.close();
  assert.deepEqual(service.getState(), hiddenState);
});

test('capture remains blocked if a visible overlay has no confirmed identity and cleanup fails', async () => {
  let closeFails = true;
  const {service, edit, windows, errors} = fixture({
    identity: spec => spec.kind === 'floating' ? null : 1201,
    beforeClose: window => closeFails && window.spec.kind === 'floating' ? {status: 'visible'} : null,
  });
  const editor = await edit('Private script');
  await editor.click('apply');
  await editor.click('cancel');
  assert.equal(windows.at(-1).visible, true);
  assert.deepEqual(service.getState(), {...hiddenState, visible: true, captureBlocked: true});
  assert.equal(errors[0].code, 'TELEPROMPTER_CLEANUP_FAILED');
  assert.equal(errors[0].cause.code, 'TELEPROMPTER_NATIVE_WINDOW_ID_UNAVAILABLE');
  closeFails = false;
  await service.close();
  assert.deepEqual(service.getState(), hiddenState);
});

test('unsupported platforms and hosts without native window identities create no windows', async () => {
  for (const options of [{platform: 'win32'}, {nativeIdentity: false}, {enabled: false}]) {
    const {service, windows} = fixture(options);
    await assert.rejects(service.openEditor(), {code: 'NATIVE_TELEPROMPTER_UNAVAILABLE'});
    assert.deepEqual(service.getState(), hiddenState);
    assert.equal(windows.length, 0);
  }
});
