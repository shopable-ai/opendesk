'use strict';

const MAX_TEXT_LENGTH = 3000;
const FONT_SIZES = {small: 24, normal: 30, large: 38};
const SCROLL_SPEEDS = {slow: 22, normal: 34, fast: 52};
const DURATIONS = Array.from({length: 33}, (_, index) => Math.round(5 * 1.25 ** index));
const END_OFFSET = 80;
const CAPTURE_POLICY = 'require-exclusion';
let windowSequence = 0;

const sharedCSS = [
  ':root{color-scheme:dark;color:#f4f6fb;background:#111721;font:15px system-ui,sans-serif}',
  '*{box-sizing:border-box}body{margin:0}',
  'button,select,textarea{font:inherit;color:inherit;background:#202a39;border:1px solid #435269;border-radius:7px}',
  'button,select{min-height:36px;padding:4px 12px}button:hover{background:#2d3b50}',
  'button:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid #9bb7ff;outline-offset:2px}',
  '.primary{background:#b4c7ff;border-color:#b4c7ff;color:#121b30;font-weight:650}.primary:hover{background:#d0dcff}',
].join('\n');

function editorSpec(id) {
  return {
    id, title: '编辑提词', kind: 'normal', theme: 'dark',
    position: {mode: 'anchor', size: {width: 720, height: 647}, horizontal: 'center', vertical: 'center', display: 'active'},
    content: {
      html: '<main lang="zh-CN"><header><strong>提词器</strong><button id="dismissEditor" type="button" aria-label="关闭提词编辑">×</button></header><div class="editor-body"><label for="draft">提词正文</label>' +
        '<textarea id="draft" rows="8" maxlength="' + MAX_TEXT_LENGTH + '" placeholder="输入或粘贴提词正文"></textarea>' +
        '<section class="settings"><label for="font">字号</label><select id="font">' +
        '<option value="small">小</option><option value="normal" selected>中</option><option value="large">大</option></select>' +
        '<label for="speed">滚动速度</label><select id="speed">' +
        '<option value="slow">慢</option><option value="normal" selected>标准</option><option value="fast">快</option></select></section>' +
        '<section class="preview" aria-label="滚动预览"><span>滚动预览</span>' +
        '<div class="preview-reading" tabindex="0" aria-label="提词正文预览"><p id="previewText"></p></div>' +
        '<div class="preview-controls"><button id="previewRun" type="button">开始</button>' +
        '<button id="previewPause" type="button" disabled>暂停</button><button id="previewReset" type="button">回到顶部</button></div></section>' +
        '<p class="policy">浮层可见时，只能使用支持排除该窗口的录制模式。</p>' +
        '<p id="error" role="alert"></p></div><footer><button id="cancel" type="button">取消</button>' +
        '<button id="apply" type="button" class="primary">显示提词器</button></footer></main>',
      css: sharedCSS +
        ':root{background:#292b30;font-size:14px}main{height:100vh;padding:16px;display:flex;flex-direction:column;gap:8px}' +
        'header,footer{display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid #41444c;padding-bottom:8px}' +
        'header strong{font-size:16px}.editor-body{display:grid;gap:8px;align-content:start;overflow:auto;margin:0 -4px;padding:4px}' +
        'textarea{display:block;width:100%;resize:vertical;min-height:112px;height:112px;padding:9px 10px;line-height:1.5}' +
        'button,select,textarea{background:#363a41;border-color:#51555f}textarea,select{background:#202226}' +
        '.settings{display:grid;grid-template-columns:auto minmax(0,1fr) auto minmax(0,1fr);gap:8px;align-items:center;min-height:42px}' +
        '.preview{display:grid;gap:8px;color:#bdc1c9}.preview-reading{height:132px;overflow:auto;border:1px solid #41444c;border-radius:7px;background:#202226;padding:8px 10px}' +
        '#previewText{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.4}' +
        Object.entries(FONT_SIZES).map(([key, size]) => '#previewText.' + key + '{font-size:' + size + 'px}').join('') +
        'footer{justify-content:flex-end;margin-top:auto;border-top:1px solid #41444c;border-bottom:0;padding:8px 0 0}' +
        'footer .primary{background:#b92738;color:#fff;border-color:#a13240}button:disabled{opacity:.45}' +
        '.policy{margin:0;color:#bdc1c9}#error{margin:0;color:#ffb4b4}#error:empty{display:none}' +
        '#previewText.running{animation-name:read-script;animation-timing-function:linear;animation-fill-mode:both}' +
        '#previewText.paused{animation-play-state:paused}' +
        '@keyframes read-script{to{transform:translateY(min(0px,calc(116px - 100%)))}}' +
        DURATIONS.map(duration => '#previewText.seconds-' + duration + '{animation-duration:' + duration + 's}').join(''),
    },
  };
}

function overlaySpec(id, fontSize) {
  const scrollEnd = '{to{transform:translateY(calc(-100% + ' + END_OFFSET + 'px))}}';
  return {
    id, title: '提词器', kind: 'floating', theme: 'dark', alwaysOnTop: true, draggable: true,
    position: {mode: 'anchor', size: {width: 720, height: 238}, horizontal: 'center', vertical: 'top', margin: 18, display: 'active'},
    content: {
      html: '<main><header><div class="drag-handle" data-opendesk-drag="true">提词器</div>' +
        '<button id="restart" type="button">从头播放</button><button id="toggle" type="button">暂停</button>' +
        '<button id="dismiss" type="button">关闭</button></header>' +
        '<section class="reading" aria-label="提词正文"><p id="script"></p></section></main>',
      css: sharedCSS + [
        'main{height:100vh;display:flex;flex-direction:column}',
        'header{display:flex;align-items:center;gap:7px;padding:8px 12px;border-bottom:1px solid #2b3748}',
        '.drag-handle{flex:1;min-width:0;padding:8px 4px;cursor:move}',
        '.reading{flex:1;min-height:0;overflow:hidden;padding:8px 22px 0}',
        '#script{margin:0;min-height:' + END_OFFSET + 'px;white-space:pre-wrap;overflow-wrap:anywhere;' +
          'font-size:' + fontSize + 'px;line-height:1.4}',
        '#script.running{animation-name:read-script;animation-timing-function:linear;animation-fill-mode:both}',
        '#script.running.replaying{animation-name:replay-script}',
        '#script.paused{animation-play-state:paused}',
        '@keyframes read-script' + scrollEnd,
        '@keyframes replay-script' + scrollEnd,
        ...DURATIONS.map(duration => '#script.seconds-' + duration + '{animation-duration:' + duration + 's}'),
      ].join('\n'),
    },
  };
}

function failure(code, details) {
  return Object.assign(new Error(code), {code}, details);
}

function isOnScreen(state) {
  return state?.visible === true && state.onScreen === true;
}

function verifiedWindowId(state) {
  const id = state?.nativeWindowId;
  return isOnScreen(state) && Number.isInteger(id) && id > 0 && id <= 0xffffffff ? id : null;
}

function durationClass(height, speed) {
  if (!Number.isFinite(height) || height <= 0) throw failure('TELEPROMPTER_LAYOUT_UNAVAILABLE');
  const seconds = Math.max(0, height - END_OFFSET) / speed;
  return 'seconds-' + (DURATIONS.find(duration => duration >= seconds) ?? DURATIONS[DURATIONS.length - 1]);
}

// Keep the overlay window alive for the entire capture using its reported ID.
// The capture owner must honor captureBlocked and exclude a visible nativeWindowId.
function createNativeTeleprompter({
  onChange,
  onError = error => console.error('TELEPROMPTER_ERROR=' + (error?.code || error?.message || String(error))),
  uiApi = ui,
  platform = System.getPlatformInfo().os,
} = {}) {
  const windows = {editor: null, overlay: null};
  let saved = {text: '', font: 'normal', speed: 'normal'};
  let pending = null;
  let closing = null;

  function getState() {
    const {editor, overlay} = windows;
    const transitioning = Boolean(pending || closing);
    return {
      editorOpen: Boolean(editor), visible: overlay?.visible === true, paused: overlay?.paused === true,
      nativeWindowId: overlay?.nativeWindowId ?? null, capturePolicy: CAPTURE_POLICY, transitioning,
      captureBlocked: Boolean(transitioning || editor || (overlay && !overlay.ready)),
    };
  }

  function emit() {
    if (typeof onChange !== 'function') return;
    try { Promise.resolve(onChange(getState())).catch(onError); }
    catch (error) { onError(error); }
  }

  function change(action) {
    if (closing || pending) return Promise.reject(failure('TELEPROMPTER_BUSY'));
    pending = Promise.resolve().then(action).finally(() => {
      pending = null;
      emit();
    });
    const operation = pending;
    emit();
    return operation;
  }

  function release(record) {
    if (windows[record.kind] !== record) return;
    windows[record.kind] = null;
    for (const unsubscribe of record.subscriptions) unsubscribe();
    emit();
  }

  async function closeWindow(record) {
    if (!record || windows[record.kind] !== record) return;
    const state = await record.window.close();
    if (windows[record.kind] === record && state?.status !== 'closed') {
      throw failure('TELEPROMPTER_CLOSE_UNCONFIRMED');
    }
    release(record);
  }

  async function discardAfterFailure(record, error) {
    try { await closeWindow(record); }
    catch (cleanupError) { throw failure('TELEPROMPTER_CLEANUP_FAILED', {cause: error, cleanupError}); }
    throw error;
  }

  async function ownWindow(kind, spec) {
    const window = await uiApi.createWindow(spec);
    const record = {kind, window, subscriptions: []};
    windows[kind] = record;
    try {
      record.subscriptions.push(window.on('close', () => release(record)));
      return record;
    } catch (error) {
      return discardAfterFailure(record, error);
    }
  }

  function button(record, id, action) {
    record.subscriptions.push(record.window.control(id).on('click', () => {
      if (windows[record.kind] !== record || pending || closing) return;
      return change(action).catch(onError);
    }));
  }

  function checkCurrent(record) {
    if (closing || windows[record.kind] !== record) throw failure('TELEPROMPTER_WINDOW_CLOSED');
  }

  async function setPaused(record, paused, restart = false) {
    if (!record || (!restart && record.paused === paused)) return;
    checkCurrent(record);
    const classes = ['running', record.duration];
    // Changing animation names restarts scrolling with a single host update.
    const replaying = restart ? !record.replaying : record.replaying;
    if (replaying) classes.push('replaying');
    if (paused) classes.push('paused');
    await record.window.control('script').update({classes});
    record.replaying = replaying;
    record.paused = paused;
    await record.window.control('toggle').update({text: paused ? '继续' : '暂停'});
  }

  function bindEditorPreview(editor) {
    const control = id => editor.window.control(id);
    const preview = control('previewText');
    async function paint(classes = []) {
      const [draft, font] = await Promise.all(['draft', 'font'].map(id => control(id).getState()));
      await preview.update({text: draft.value, classes: [font.value, ...classes]});
      editor.previewClasses = classes;
      await control('previewPause').update({disabled: !classes.length || classes.includes('paused')});
    }
    const edit = () => {
      if (windows.editor === editor && !pending && !closing) return change(() => paint()).catch(onError);
    };
    editor.subscriptions.push(control('draft').on('input', edit), control('font').on('change', edit));
    button(editor, 'previewRun', async () => {
      await paint();
      const [body, speed] = await Promise.all([preview.getState(), control('speed').getState()]);
      await paint(['running', durationClass(body.localBounds?.height, SCROLL_SPEEDS[speed.value])]);
    });
    button(editor, 'previewPause', () => paint([...editor.previewClasses, 'paused']));
    button(editor, 'previewReset', () => paint());
    return paint();
  }

  async function applyEditor(editor) {
    const [draft, font, speed] = await Promise.all(['draft', 'font', 'speed'].map(id => editor.window.control(id).getState()));
    const text = draft?.value;
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT_LENGTH) {
      await editor.window.control('error').update({text: '请输入 1–3000 字的提词正文。'});
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(FONT_SIZES, font?.value) ||
        !Object.prototype.hasOwnProperty.call(SCROLL_SPEEDS, speed?.value)) {
      throw failure('INVALID_TELEPROMPTER_SETTINGS');
    }
    await editor.window.control('error').update({text: ''});
    checkCurrent(editor);
    await closeWindow(windows.overlay);
    checkCurrent(editor);
    const overlay = await ownWindow('overlay', overlaySpec('teleprompterOverlay' + (++windowSequence), FONT_SIZES[font.value]));
    try {
      checkCurrent(editor);
      await overlay.window.control('script').update({text});
      button(overlay, 'toggle', () => setPaused(overlay, !overlay.paused));
      button(overlay, 'restart', () => setPaused(overlay, false, true));
      button(overlay, 'dismiss', () => closeWindow(overlay));
      checkCurrent(overlay);
      const state = await overlay.window.show();
      overlay.visible = isOnScreen(state);
      overlay.nativeWindowId = verifiedWindowId(state);
      if (!overlay.nativeWindowId) throw failure('TELEPROMPTER_NATIVE_WINDOW_ID_UNAVAILABLE');
      checkCurrent(editor);
      const script = await overlay.window.control('script').getState();
      overlay.duration = durationClass(script?.localBounds?.height, SCROLL_SPEEDS[speed.value]);
      overlay.paused = true;
      await setPaused(overlay, false);
      checkCurrent(editor);
      await closeWindow(editor);
      checkCurrent(overlay);
      overlay.ready = true;
      saved = {text, font: font.value, speed: speed.value};
    } catch (error) {
      return discardAfterFailure(overlay, error);
    }
  }

  function openEditor() {
    return change(async () => {
      if (windows.editor) return;
      const caps = uiApi.getCapabilities();
      if (platform !== 'darwin' || caps?.enabled !== true || caps.available !== true || caps.window?.nativeIdentity !== true) {
        throw failure('NATIVE_TELEPROMPTER_UNAVAILABLE');
      }
      const editor = await ownWindow('editor', editorSpec('teleprompterEditor' + (++windowSequence)));
      try {
        checkCurrent(editor);
        await Promise.all([editor.window.control('draft').update({value: saved.text}),
          editor.window.control('font').update({value: saved.font}), editor.window.control('speed').update({value: saved.speed})]);
        button(editor, 'apply', () => applyEditor(editor));
        button(editor, 'cancel', () => closeWindow(editor));
        button(editor, 'dismissEditor', () => closeWindow(editor));
        await bindEditorPreview(editor);
        checkCurrent(editor);
        if (!isOnScreen(await editor.window.show())) throw failure('TELEPROMPTER_EDITOR_NOT_VISIBLE');
        checkCurrent(editor);
      } catch (error) {
        return discardAfterFailure(editor, error);
      }
    });
  }

  function close() {
    if (closing) return closing;
    const activeChange = pending;
    closing = Promise.resolve().then(async () => {
      if (activeChange) await activeChange.catch(() => {});
      const result = await Promise.allSettled([closeWindow(windows.editor), closeWindow(windows.overlay)]);
      const errors = result.filter(item => item.status === 'rejected').map(item => item.reason);
      if (errors.length) throw failure('TELEPROMPTER_CLEANUP_FAILED', {cause: errors[0], errors});
    }).finally(() => {
      closing = null;
      emit();
    });
    emit();
    return closing;
  }

  return {getState, openEditor, pause: () => change(() => setPaused(windows.overlay, true)),
    resume: () => change(() => setPaused(windows.overlay, false)), close};
}

module.exports = {createNativeTeleprompter};
