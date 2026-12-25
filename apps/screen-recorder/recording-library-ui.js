'use strict';

const PAGE_SIZE = 8;
const LIST_LIMIT = 200;
const NAME_LIMIT = 255;
const ACTIONS = ['details', 'open', 'rename', 'delete'];
let windowSequence = 0;

// Only static controls and numeric slot indices enter this template. File
// names go through the host's text patches and plain-text Dialog API.
const ROWS_HTML = Array.from({length: PAGE_SIZE}, (_, i) => `
  <section id="row${i}" class="row" aria-labelledby="name${i}" hidden>
    <span class="thumb" aria-hidden="true">▶</span>
    <div>
      <strong id="name${i}" class="name" dir="auto"></strong>
      <div class="metadata">
        <span id="format${i}"></span><span id="time${i}"></span><span id="size${i}"></span>
      </div>
    </div>
    <div class="actions">
      <button id="details${i}" type="button" class="detail-button" aria-describedby="name${i}" disabled>详情</button>
      <button id="open${i}" type="button" disabled>打开</button>
      <button id="rename${i}" type="button" disabled>重命名</button>
      <button id="delete${i}" type="button" class="danger" disabled>删除</button>
    </div>
  </section>`).join('');

const HTML = `<main>
  <header class="heading">
    <strong id="heading" role="heading" aria-level="1">视频列表</strong>
  </header>
  <section id="listView" class="page" aria-labelledby="heading">
    <div class="tools">
      <input id="search" type="search" maxlength="255" aria-label="搜索视频" placeholder="搜索视频">
      <div class="actions" role="group" aria-label="视频列表布局">
        <button id="layoutList" type="button" aria-pressed="true">列表</button>
        <button id="layoutCards" type="button" aria-pressed="false">缩略图</button>
      </div>
    </div>
    <div id="rows" class="list">${ROWS_HTML}</div>
    <p id="empty" class="empty" hidden></p>
    <div class="toolbar">
      <button id="refresh" type="button" disabled>刷新</button>
      <div id="pager" class="actions" hidden>
        <button id="previous" type="button" disabled>上一页</button>
        <span id="pageNumber"></span>
        <button id="next" type="button" disabled>下一页</button>
      </div>
    </div>
  </section>
  <section id="detailView" class="detail" aria-labelledby="heading" hidden>
    <strong id="detailName" class="name" dir="auto"></strong>
    <div class="detail-fields">
      <div><span>格式</span><span id="detailFormat"></span></div>
      <div><span>修改时间</span><span id="detailTime"></span></div>
      <div><span>大小</span><span id="detailSize"></span></div>
      <div id="durationRow" hidden><span>时长</span><span id="detailDuration"></span></div>
      <div id="pathRow" hidden><span>文件路径</span><span id="detailPath" dir="auto"></span></div>
    </div>
    <div class="actions">
      <button id="back" type="button">返回视频列表</button>
      <button id="openDetail" type="button" class="detail-button" disabled>打开视频</button>
    </div>
  </section>
  <p id="status" class="status" role="status" aria-live="polite"></p>
</main>`;

const CSS = `
  :root{color-scheme:dark;--surface:#292b30;--field:#202226;--line:#4b4f57;--text:#f4f4f5;--muted:#b8bac2;--focus:#a8e8dc;--danger:#ffb5ba}
  *{box-sizing:border-box}[hidden]{display:none!important}
  html,body{margin:0;background:var(--surface);color:var(--text);font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  main{display:grid;align-content:start;padding:16px;gap:12px}
  .heading{padding-bottom:8px;border-bottom:1px solid var(--line);font-size:16px}
  .page,.detail{display:grid;min-width:0;gap:12px}
  .tools{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}
  .toolbar,.actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
  .toolbar{padding-top:8px;border-top:1px solid var(--line)}
  .row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}
  .row .thumb{display:none}
  .cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .cards .row{grid-template-columns:minmax(0,1fr);align-content:start;border:1px solid var(--line);border-radius:8px;padding:10px}
  .cards .thumb{display:grid;place-items:center;height:66px;border:1px solid #4c5969;border-radius:7px;background:#1b2532;color:var(--muted);font-size:20px}
  .name{display:block;min-width:0;overflow-wrap:anywhere;font-weight:650}
  .metadata,#pageNumber{color:var(--muted);font-variant-numeric:tabular-nums}
  .metadata{display:flex;flex-wrap:wrap;gap:0 6px;font-size:12px;line-height:1.45}
  .metadata span + span::before{content:"·";margin-right:6px}
  .detail-fields{display:grid;gap:8px;padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--field)}
  .detail-fields div{display:grid;grid-template-columns:5em minmax(0,1fr);gap:8px}
  #detailPath{overflow-wrap:anywhere;user-select:text;max-height:9em;overflow:auto}
  #detailDuration{font-variant-numeric:tabular-nums}
  .detail-fields span:first-child{color:var(--muted)}
  input,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;min-height:32px}
  input{width:100%;min-width:0;background:var(--field);border-color:#656974;padding:9px 10px}
  button{background:#32353a;padding:5px 9px;white-space:nowrap;cursor:default}
  .row button{padding:4px 7px}
  .detail-button{background:#363a41}
  button:hover:not(:disabled){background:#41444a}
  button[aria-pressed="true"]{border-color:var(--focus);background:#2f4142}
  button[aria-pressed="true"]:hover:not(:disabled){background:#3b5354}
  button:disabled{color:#9b9ea5;cursor:default}
  button:focus-visible,input:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .danger:not(:disabled),#status.error{color:var(--danger)}
  .empty{text-align:center;margin:0;padding:20px 0;color:var(--muted)}
  #status{margin:0;color:var(--muted)}
  #status:empty{display:none}
  #pager{margin-left:auto}
  @media(max-width:550px){main{padding:12px}.tools,.row{grid-template-columns:minmax(0,1fr)}.cards .thumb{height:46px}}
`;

function formatTime(value) {
  const date = new Date(value);
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatSize(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1);
  const value = bytes / 1024 ** unit;
  return `${value.toFixed(unit > 0 && value < 10 ? 1 : 0)} ${units[unit]}`;
}

function formatDuration(ms) {
  if (!Number.isSafeInteger(ms) || ms <= 0) return '无法读取';
  const parts = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  return parts.map(n => String(n).padStart(2, '0')).join(':') + '.' + String(ms % 1000).padStart(3, '0');
}

function formatKind(entry) {
  return entry.extension.slice(1).toUpperCase();
}

function errorMessage(error, fallback) {
  switch (error?.code) {
    case 'RECORDING_BUSY': return '正在录制。保存完成后请刷新列表。';
    case 'RECORDING_NOT_FOUND': return '文件已不存在。';
    case 'RECORDING_CHANGED': return '文件已变化，请重新选择。';
    case 'RECORDING_NAME_EXISTS': return '已有同名文件。';
    case 'INVALID_RECORDING_NAME': return '请输入有效的文件名。';
    default: return fallback;
  }
}

function createRecordingLibraryWindow({library, onError = () => {}, ui: runtimeUI = ui, dialog = Dialog}) {
  let current = null;
  let opening = null;
  let layout = 'list';

  function report(error) {
    // The caller can log or surface the error without owning window recovery.
    try { Promise.resolve(onError(error)).catch(() => {}); } catch { /* feedback callback */ }
  }

  async function render(view) {
    const pages = Math.max(1, Math.ceil(view.entries.length / PAGE_SIZE));
    view.page = Math.min(view.page, pages - 1);
    const rows = view.entries.slice(view.page * PAGE_SIZE, (view.page + 1) * PAGE_SIZE);
    const detail = view.entries.find(entry => entry.id === view.detailId);
    if (!detail) view.detailId = null;
    const update = (id, patch) => view.window.control(id).update(patch);
    const text = view.error || (view.truncated ? '仅显示部分结果，请缩小搜索范围。' : '');
    view.rows = [];
    view.detail = null;
    await Promise.all([
      update('listView', {visible: !detail}),
      update('detailView', {visible: !!detail}),
    ]);
    const updates = [
      // Refresh native accessibility peers after changing their parent visibility.
      view.window.control('search').getState(),
      view.window.control('back').getState(),
      update('heading', {text: detail ? '视频详情' : '视频列表'}),
      update('openDetail', {disabled: !detail}),
      update('rows', {classes: [layout]}),
      update('layoutList', {active: layout === 'list'}),
      update('layoutCards', {active: layout === 'cards'}),
      update('empty', {visible: !rows.length && !view.error, text: view.query.trim() ? '没有匹配的视频。' : '暂无录制视频。'}),
      update('status', {text, classes: view.error ? ['status', 'error'] : ['status']}),
      update('refresh', {disabled: false}),
      update('pager', {visible: pages > 1}),
      update('pageNumber', {text: `${view.page + 1} / ${pages}`}),
      update('previous', {disabled: view.page === 0}),
      update('next', {disabled: view.page + 1 >= pages}),
    ];
    if (detail) {
      updates.push(
        update('detailName', {text: detail.name}),
        update('detailFormat', {text: formatKind(detail)}),
        update('detailTime', {text: formatTime(detail.modifiedAt)}),
        update('detailSize', {text: formatSize(detail.sizeBytes)}),
      );
      if (view.metadata) updates.push(
        update('durationRow', {visible: true}), update('pathRow', {visible: true}),
        update('detailDuration', {text: formatDuration(view.metadata.durationMs)}),
        update('detailPath', {text: view.metadata.path}),
      );
    }
    for (let i = 0; i < PAGE_SIZE; i++) {
      const row = rows[i];
      updates.push(update('row' + i, {visible: !!row}));
      if (row) {
        updates.push(update('name' + i, {text: row.name}));
        updates.push(update('format' + i, {text: formatKind(row)}));
        updates.push(update('time' + i, {text: formatTime(row.modifiedAt)}));
        updates.push(update('size' + i, {text: formatSize(row.sizeBytes)}));
      }
      for (const action of ACTIONS) updates.push(update(action + i, {disabled: !row}));
    }
    await Promise.all(updates);
    view.rows = rows;
    view.detail = detail;
  }

  async function loadRows(view) {
    const query = view.query;
    view.refreshPending = false;
    try {
      const result = await library.list({query, limit: LIST_LIMIT});
      if (current !== view || view.query !== query) return;
      view.entries = result.entries;
      view.truncated = result.truncated;
    } catch (error) {
      if (current !== view || view.query !== query) return;
      view.entries = [];
      view.truncated = false;
      view.error = errorMessage(error, '无法读取视频列表。');
      report(error);
    }
  }

  async function run(view, task) {
    if (current !== view || view.busy) return;
    view.busy = true;
    try {
      const controls = ['refresh', 'previous', 'next', 'openDetail'];
      for (let i = 0; i < view.rows.length; i++) {
        for (const action of ACTIONS) controls.push(action + i);
      }
      await Promise.all([
        view.window.control('status').update({text: '处理中…', classes: ['status']}),
        ...controls.map(id => view.window.control(id).update({disabled: true})),
      ]);
      if (task && current === view) await task();
      do {
        // Search can continue while a scan or a file action is in flight.
        while (view.refreshPending && current === view) await loadRows(view);
        if (current === view) await render(view);
      } while (view.refreshPending && current === view);
    } catch (error) {
      if (current !== view) return;
      view.rows = [];
      report(error);
      try {
        await view.window.control('status').update({text: '无法更新视频列表。', classes: ['status', 'error']});
        await view.window.control('refresh').update({disabled: false});
      } catch (recoveryError) { report(recoveryError); }
    } finally {
      view.busy = false;
    }
  }

  function refresh(view) {
    view.error = '';
    view.refreshPending = true;
    return run(view);
  }

  function runFileAction(view, entry, fallback, callback) {
    if (!entry) return;
    return run(view, async () => {
      view.error = '';
      try {
        await callback(entry);
      } catch (error) {
        if (current !== view) return;
        view.error = errorMessage(error, fallback);
        if (error?.code === 'RECORDING_CHANGED' || error?.code === 'RECORDING_NOT_FOUND') view.refreshPending = true;
        report(error);
      }
    });
  }

  function bindRowAction(view, index, action, fallback, callback) {
    view.window.control(action + index).on('click', () => runFileAction(view, view.rows[index], fallback, callback));
  }

  function bind(view) {
    const {window} = view;
    const back = () => run(view, () => { view.detailId = null; });
    const openEntry = entry => library.open(entry.id);
    window.on('close', () => { if (current === view) current = null; });
    window.on('key', ({fields}) => {
      if (fields?.key === 'Escape' && !fields.repeat && view.detailId !== null) return back();
    });
    window.control('back').on('click', back);
    window.control('openDetail').on('click', () => runFileAction(view, view.detail, '无法打开视频。', openEntry));
    window.control('layoutList').on('click', () => run(view, () => { layout = 'list'; }));
    window.control('layoutCards').on('click', () => run(view, () => { layout = 'cards'; }));
    window.control('search').on('input', ({value}) => {
      if (current !== view || typeof value !== 'string') return;
      const query = value.slice(0, NAME_LIMIT);
      if (query === view.query) return;
      view.query = query;
      view.page = 0;
      return refresh(view);
    });
    window.control('refresh').on('click', () => refresh(view));
    window.control('previous').on('click', () => run(view, () => { view.page = Math.max(0, view.page - 1); }));
    window.control('next').on('click', () => run(view, () => { view.page++; }));
    for (let i = 0; i < PAGE_SIZE; i++) {
      bindRowAction(view, i, 'details', '无法读取视频详情。', async entry => {
        view.metadata = await library.details?.(entry.id);
        view.detailId = entry.id;
      });
      bindRowAction(view, i, 'open', '无法打开视频。', openEntry);
      bindRowAction(view, i, 'rename', '无法重命名视频。', async entry => {
        const name = await dialog.prompt({
          title: '重命名视频', message: `输入新文件名，保留 ${entry.extension} 扩展名。`,
          defaultValue: entry.name.slice(0, -entry.extension.length), maxLength: NAME_LIMIT - entry.extension.length,
          confirmText: '保存', cancelText: '取消',
        });
        if (typeof name !== 'string' || current !== view) return;
        await library.rename(entry.id, name);
        view.refreshPending = true;
      });
      bindRowAction(view, i, 'delete', '无法删除视频。', async entry => {
        const confirmed = await dialog.confirm({
          title: '删除视频？', message: `将永久删除以下文件。

${entry.name}`, level: 'warning',
          confirmText: '删除', cancelText: '取消', defaultAction: 'cancel',
        });
        if (confirmed !== true || current !== view) return;
        await library.delete(entry.id, {confirmed});
        view.refreshPending = true;
      });
    }
  }

  async function show() {
    if (current) {
      const view = current;
      await view.window.show();
      await refresh(view);
      return current === view ? view.window : null;
    }
    const window = await runtimeUI.createWindow({
      id: 'screenRecorderLibrary' + (++windowSequence), kind: 'normal', theme: 'dark',
      title: '视频列表', keyEvents: true,
      position: {mode: 'anchor', size: {width: 720, height: 550}, horizontal: 'center', vertical: 'center', display: 'active'},
      content: {html: HTML, css: CSS},
    });
    const view = {window, entries: [], rows: [], query: '', page: 0, detailId: null, detail: null, truncated: false, error: '', busy: false, refreshPending: false};
    current = view;
    try {
      bind(view);
      await refresh(view);
      if (current !== view) return null;
      await window.show();
      return current === view ? window : null;
    } catch (error) {
      if (current === view) current = null;
      try { await window.close(); } catch (cleanupError) { report(cleanupError); }
      throw error;
    }
  }

  return function open() {
    if (!opening) {
      opening = show().catch(error => { report(error); throw error; }).finally(() => { opening = null; });
    }
    return opening;
  };
}

module.exports = {createRecordingLibraryWindow};
