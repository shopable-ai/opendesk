'use strict';

const TITLE = '录制设置';
const TABS = [
  ['recording', '录制'], ['storage', '保存'], ['shortcuts', '快捷键'],
];
const FPS = [[24, '24 帧/秒'], [30, '30 帧/秒'], [60, '60 帧/秒']];
const RESOLUTIONS = [[720, '720p'], [1080, '1080p'], [2160, '2160p']];
const COUNTDOWNS = [[0, '关闭'], [3, '3 秒'], [5, '5 秒'], [10, '10 秒']];
const FORMATS = [['mp4', 'MP4'], ['mov', 'MOV']];
const WIDTH = 540;
const FRAME_HEIGHT = {recording: 462, storage: 391, shortcuts: 460};
let windowSequence = 0;

const CSS = `
  :root{color-scheme:dark;--line:#41444a;--muted:#a9abb2;--focus:#99e0ce;
    background:#242629;color:#f1f1f2;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  *{box-sizing:border-box}[hidden]{display:none!important}body{margin:0}
  main{height:100vh;display:flex;flex-direction:column;padding:16px}
  main>header{display:flex;align-items:center;justify-content:space-between;gap:8px;
    padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid var(--line)}
  header strong{font-size:16px}
  button,select,input{font:inherit;color:inherit;border:1px solid var(--line);border-radius:6px}
  button{background:#363a41;min-height:32px;padding:4px 10px;cursor:default}
  button:hover:not(:disabled){background:#41454d}
  :is(button,select,input):focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  :is(button,select,input):disabled{opacity:.55;cursor:default}
  .tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin:2px 0 12px;
    padding:4px;background:#202226;border-radius:8px}
  .tabs button{background:transparent;border-color:transparent;font-size:13px;padding:5px;min-width:0}
  .tabs button[aria-pressed=true]{background:#393d46;color:#f3f4f5;font-weight:650}
  .tabs button[aria-pressed=true]:hover:not(:disabled){background:#494e58}
  .pages{min-height:0;overflow:auto;margin:0 -4px;padding:0 4px 4px;scroll-padding-block:6px}
  .field{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:43px;
    padding:5px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
  .field:last-child{border-bottom:0}
  select,input[type=text]{min-height:30px;min-width:0;padding:4px 8px;background:#1c1d20}
  select{max-width:54%}input[type=checkbox]{margin:0 2px;accent-color:var(--focus)}
  .full-width{display:grid;grid-template-columns:minmax(0,1fr);gap:4px;padding:5px 0}
  .note,.key{color:var(--muted);font-size:13px}.note{margin:8px 0;line-height:1.5}
  .shortcut{min-height:49px}.key{min-width:104px;text-align:center;white-space:nowrap;
    border:1px solid var(--line);border-radius:6px;background:#202226;padding:4px 8px}
  #settingsError{color:#ffb5ba;flex:none;margin:8px 0 0;line-height:1.5;overflow-wrap:anywhere}
  #settingsError:empty{display:none}
  footer{display:flex;justify-content:flex-end;gap:8px;border-top:1px solid var(--line);
    margin-top:8px;padding-top:8px}
  .primary{background:#b92738;border-color:#a13240;font-weight:650}
  .primary:hover:not(:disabled){background:#ce3042}
  @media(max-width:390px){main{padding:12px}.field{gap:6px}.key{min-width:88px}}
`;

function select(id, label, options, description) {
  return `<label class="field" for="${id}"><span>${label}</span><select id="${id}" aria-label="${label}"${
    description ? ' aria-describedby="' + description + '"' : ''}>${
    options.map(([value, title]) => `<option value="${value}">${title}</option>`).join('')
  }</select></label>`;
}

function checkbox(id, label) {
  return `<label class="field" for="${id}"><span>${label}</span>
    <input id="${id}" type="checkbox" aria-label="${label}"></label>`;
}

function windowSpec(initialTab, canConfigureVideo, canSelectFormat, shortcutsAvailable, windowsOS) {
  const tabs = TABS.map(([id, label]) => `<button id="tab-${id}" type="button" aria-controls="page-${id}"
    aria-pressed="${id === initialTab}">${label}</button>`).join('');
  const page = (id, content) => `<section id="page-${id}" role="region" aria-labelledby="tab-${id}"
    ${id === initialTab ? '' : 'hidden'}>${content}</section>`;
  return {
    id: 'recorder-preferences-' + ++windowSequence,
    title: TITLE, kind: 'normal', theme: 'dark', keyEvents: true,
    position: {mode: 'anchor', size: {width: WIDTH, height: FRAME_HEIGHT[initialTab] + (windowsOS && initialTab === 'storage' ? 90 : 0)}, horizontal: 'center', vertical: 'center', display: 'active'},
    content: {css: CSS, html: `<main lang="zh-CN">
      <header><strong>${TITLE}</strong><button id="dismiss" type="button" aria-label="关闭设置">×</button></header>
      <div class="pages">
        <div class="tabs" role="group" aria-label="设置分类">${tabs}</div>
        ${page('recording', `
          ${select('fps', '帧率', FPS, canConfigureVideo ? undefined : 'videoUnavailable')}
          <div class="field"><span>画质</span><span class="note">由录制引擎控制</span></div>
          ${select('maxHeight', '分辨率上限（保持比例）', RESOLUTIONS, canConfigureVideo ? undefined : 'videoUnavailable')}
          ${checkbox('showCursor', '显示鼠标指针')}
          ${select('countdown', '开始前倒计时', COUNTDOWNS)}
          ${canConfigureVideo ? '' : '<p id="videoUnavailable" class="note">当前录制引擎无法调整帧率或分辨率。</p>'}`)}
        ${page('storage', `
          ${select('format', '默认录制格式', FORMATS, 'formatNote')}
          <p id="formatNote" class="note">${canSelectFormat
            ? 'MP4 使用 OpenScreen，MOV 使用 macOS 系统录制。更改并应用后将切回主显示器。'
            : '当前可用的录制引擎决定保存格式。'}本次格式见控制台来源摘要。</p>
          <label class="field full-width" for="folder"><span>保存目录</span>
            <input id="folder" type="text" aria-label="保存目录" maxlength="1024"
              placeholder="默认：${windowsOS ? '视频' : '影片'} / OpenDesk Screen Recorder"></label>
          <label class="field full-width" for="filePrefix"><span>文件名前缀</span>
            <input id="filePrefix" type="text" aria-label="文件名前缀" maxlength="40"></label>`)}
        ${page('shortcuts', `
          <p class="note">${shortcutsAvailable ? '启用后，可在其他窗口中使用下列组合键。' : '当前 Runtime 无法注册系统全局快捷键。'}</p>
          ${checkbox('globalShortcuts', '启用系统全局快捷键')}
          <div class="field shortcut"><strong>开始 / 停止</strong><span class="key">${windowsOS ? '暂不支持' : '⌘⇧⌥R'}</span></div>
          <div class="field shortcut"><strong>暂停 / 继续</strong><span class="key">${windowsOS ? '暂不支持' : '⌘⇧⌥P'}</span></div>
          <p class="note">窗口内可用 Tab 切换控件，按回车执行。</p>`)}
      </div>
      <p id="settingsError" role="alert"></p>
      <footer><button id="cancel" type="button">取消</button><button id="apply" type="button" class="primary">应用</button></footer>
    </main>`},
  };
}

function applyError(error) {
  if (error?.operation === 'globalShortcut.register') {
    switch (error.code) {
      case 'ALREADY_REGISTERED': return '全局快捷键已被占用，请释放该组合键后重试。';
      case 'REGISTRATION_FAILED': return '无法注册全局快捷键，请检查 OpenDesk Screen Recorder 的辅助功能和输入监控权限。';
      case 'NOT_SUPPORTED': return '当前 Runtime 无法注册系统全局快捷键。';
    }
  }
  switch (error?.code || error?.message) {
    case 'RECORDING_BUSY': return '正在录制，录制结束后可应用设置。';
    case 'INVALID_FILE_PREFIX': return '文件名前缀需为 1 至 40 个汉字、英文字母、数字、下划线或连字符。';
    case 'RECORDING_OUTPUT_FOLDER_UNAVAILABLE': return '保存目录不可用，请输入一个已存在的绝对路径，或留空使用默认目录。';
    case 'GLOBAL_SHORTCUT_UNAVAILABLE': return '系统全局快捷键不可用。';
    default: return '无法应用设置，请检查输入和系统权限后重试。';
  }
}

// The caller owns capability checks, profile persistence, and runtime side effects.
// onApply resolves true after committing the patch, or throws on failure.
async function openNativePreferences({
  profile, initialTab = 'recording', canConfigureVideo = false, canSelectFormat = false,
  windowsOS = false, shortcutsAvailable = false, onApply, onClose, uiApi = ui,
}) {
  if (!profile || typeof onApply !== 'function') throw new TypeError('A recording profile and onApply are required');
  let activeTab = TABS.some(([id]) => id === initialTab) ? initialTab : 'recording';
  const fields = [
    {id: 'fps', value: profile.fps, choices: FPS, disabled: !canConfigureVideo},
    {id: 'maxHeight', value: profile.maxHeight, choices: RESOLUTIONS, disabled: !canConfigureVideo},
    {id: 'showCursor', value: profile.showCursor, checkbox: true},
    {id: 'countdown', value: profile.countdown, choices: COUNTDOWNS},
    {id: 'format', value: profile.format, choices: FORMATS, disabled: !canSelectFormat},
    {id: 'folder', value: profile.folder},
    {id: 'filePrefix', value: profile.filePrefix},
    {id: 'globalShortcuts', value: profile.globalShortcuts, checkbox: true, disabled: !shortcutsAvailable},
  ];
  const editableFields = fields.filter(field => !field.disabled);
  const pageFields = {
    recording: ['fps', 'maxHeight', 'showCursor', 'countdown'],
    storage: ['format', 'folder', 'filePrefix'],
    shortcuts: ['globalShortcuts'],
  };
  const window = await uiApi.createWindow(windowSpec(activeTab, canConfigureVideo, canSelectFormat, shortcutsAvailable, windowsOS));
  let closed = false;
  let applying = false;
  let changingTab = false;
  const update = (id, patch) => window.control(id).update(patch);
  const click = (id, listener) => window.control(id).on('click', listener);

  async function showTab(id) {
    if (activeTab === id || changingTab || applying || closed) return;
    changingTab = true;
    try {
      const previous = activeTab;
      await update('page-' + previous, {visible: false});
      await update('tab-' + previous, {active: false});
      await update('page-' + id, {visible: true});
      await update('tab-' + id, {active: true});
      activeTab = id;
      const bounds = (await window.getState()).bounds;
      if (bounds) await window.setSize(bounds.width, FRAME_HEIGHT[id] + (windowsOS && id === 'storage' ? 90 : 0));
      // The host also refreshes the individual accessibility peers on a control read.
      await Promise.all([...pageFields[previous], ...pageFields[id], ...TABS.map(([tab]) => 'tab-' + tab), 'cancel', 'apply']
        .map(controlId => window.control(controlId).getState()));
    } finally {
      changingTab = false;
    }
  }

  async function setApplying(disabled) {
    for (const id of ['apply', 'cancel', 'dismiss', ...editableFields.map(field => field.id)]) {
      await update(id, {disabled});
    }
    await update('apply', {busy: disabled, text: disabled ? '应用中…' : '应用'});
  }

  async function readPatch() {
    const patch = {};
    for (const field of editableFields) {
      const state = await window.control(field.id).getState();
      let value;
      if (field.checkbox) {
        value = state.checked;
        if (typeof value !== 'boolean') throw new Error('INVALID_PREFERENCES_CONTROL_STATE');
      } else if (field.choices) {
        const choice = field.choices.find(([candidate]) => String(candidate) === state.value);
        if (!choice) throw new Error('INVALID_PREFERENCES_CONTROL_STATE');
        [value] = choice;
      } else {
        value = state.value;
        if (value !== field.value) value = value.trim();
      }
      if (value !== field.value) patch[field.id] = value;
    }
    return patch;
  }

  async function apply() {
    if (closed || applying || changingTab) return;
    applying = true;
    let committed = false;
    try {
      await setApplying(true);
      await update('settingsError', {text: ''});
      const patch = await readPatch();
      if (closed) return;
      if (Object.keys(patch).length) {
        if (await onApply(patch) !== true) throw new Error('PREFERENCES_NOT_APPLIED');
        committed = true;
        for (const field of editableFields) {
          if (Object.prototype.hasOwnProperty.call(patch, field.id)) field.value = patch[field.id];
        }
      }
      if (!closed) {
        await window.close();
        closed = true;
      }
    } catch (error) {
      if (!closed) await update('settingsError', {text: committed ? '设置已应用，关闭窗口失败。' : applyError(error)});
    } finally {
      if (!closed) await setApplying(false);
      applying = false;
    }
  }

  const cancel = () => { if (!closed && !applying) return window.close(); };
  try {
    for (const field of fields) {
      const state = field.checkbox ? {checked: field.value} : {value: String(field.value)};
      await update(field.id, {...state, disabled: field.disabled === true});
    }
    for (const [id] of TABS) click('tab-' + id, () => showTab(id));
    click('cancel', cancel);
    click('dismiss', cancel);
    click('apply', apply);
    window.on('key', ({fields: key}) => { if (key?.key === 'Escape' && !key.repeat) return cancel(); });
    window.on('close', () => {
      closed = true;
      return onClose?.(window);
    });
    await window.show();
    return window;
  } catch (error) {
    await window.close().catch(() => {});
    throw error;
  }
}

module.exports = {openNativePreferences};
