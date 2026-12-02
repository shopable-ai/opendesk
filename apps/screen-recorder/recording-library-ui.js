'use strict';

const PAGE_SIZE = 8;
const LIST_LIMIT = 200;
const NAME_LIMIT = 255;
const ACTIONS = ['open', 'rename', 'delete'];
let windowSequence = 0;

// Only static controls and numeric slot indices enter this template. File
// names go through the host's text patches and plain-text Dialog API.
const ROWS_HTML = Array.from({length: PAGE_SIZE}, (_, i) => `
  <section id="row${i}" class="row" aria-labelledby="name${i}" hidden>
    <span id="name${i}" class="name" dir="auto"></span>
    <span id="time${i}" class="metadata"></span>
    <span id="size${i}" class="metadata"></span>
    <div class="actions">
      <button id="open${i}" type="button" disabled>打开</button>
      <button id="rename${i}" type="button" disabled>重命名</button>
      <button id="delete${i}" type="button" class="danger" disabled>删除</button>
    </div>
  </section>`).join('');

const HTML = `<main>
  <header class="tools">
    <input id="search" type="search" maxlength="255" aria-label="搜索视频" placeholder="搜索视频">
    <button id="refresh" type="button" disabled>刷新</button>
  </header>
  <div class="list">
    <div id="columns" class="row columns" hidden><span>文件名</span><span>修改时间</span><span>大小</span><span>操作</span></div>
    ${ROWS_HTML}
    <p id="empty" class="empty" hidden></p>
  </div>
  <footer>
    <p id="status" role="status" aria-live="polite"></p>
    <div id="pager" class="actions" hidden>
      <button id="previous" type="button" disabled>上一页</button>
      <span id="pageNumber"></span>
      <button id="next" type="button" disabled>下一页</button>
    </div>
  </footer>
</main>`;

const CSS = `
  :root{color-scheme:dark;--surface:#242629;--field:#1c1d20;--line:#41444a;--text:#f4f4f5;--muted:#b8bac2;--focus:#a8e8dc;--danger:#ffb5ba}
  *{box-sizing:border-box}[hidden]{display:none!important}
  html,body{margin:0;background:var(--surface);color:var(--text);font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  main{min-height:100vh;display:flex;flex-direction:column;padding:16px 18px;gap:12px}
  .tools,footer,.actions{display:flex;align-items:center;gap:8px}
  .list{flex:1;min-height:0}
  .row{display:grid;grid-template-columns:minmax(0,1fr) 126px 68px 190px;align-items:center;gap:12px;min-height:44px;padding:5px 8px;border-bottom:1px solid var(--line)}
  .columns{min-height:32px;font-weight:600;color:var(--muted)}
  .name{min-width:0;overflow-wrap:anywhere;font-weight:600}
  .metadata,#pageNumber{color:var(--muted);font-variant-numeric:tabular-nums}
  input,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;min-height:32px}
  input{flex:1;min-width:0;background:var(--field);padding:6px 10px}
  button{background:#32353a;padding:5px 9px;white-space:nowrap;cursor:pointer}
  button:hover:not(:disabled){background:#41444a}
  button:disabled{color:#9b9ea5;cursor:default}
  button:focus-visible,input:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .danger:not(:disabled),#status.error{color:var(--danger)}
  .empty{text-align:center;padding:38px 8px;color:var(--muted)}
  footer{justify-content:space-between;min-height:34px;flex-wrap:wrap}
  #status{margin:0;color:var(--muted)}
  #pager{margin-left:auto}
  @media(max-width:620px){.row{grid-template-columns:minmax(0,1fr) minmax(110px,auto) auto;gap:6px 10px}.row .actions{grid-column:1/-1}.columns span:last-child{display:none}}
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

  function report(error) {
    // The caller can log or surface the error without owning window recovery.
    try { Promise.resolve(onError(error)).catch(() => {}); } catch { /* feedback callback */ }
  }

  async function render(view) {
    const pages = Math.max(1, Math.ceil(view.entries.length / PAGE_SIZE));
    view.page = Math.min(view.page, pages - 1);
    const rows = view.entries.slice(view.page * PAGE_SIZE, (view.page + 1) * PAGE_SIZE);
    const update = (id, patch) => view.window.control(id).update(patch);
    const text = view.error || (view.truncated ? '仅显示部分结果，请缩小搜索范围。' : '');
    view.rows = [];
    const updates = [
      update('columns', {visible: rows.length > 0}),
      update('empty', {visible: !rows.length && !view.error, text: view.query.trim() ? '没有匹配的视频。' : '暂无录制视频。'}),
      update('status', {text, classes: view.error ? ['error'] : []}),
      update('refresh', {disabled: false}),
      update('pager', {visible: pages > 1}),
      update('pageNumber', {text: `${view.page + 1} / ${pages}`}),
      update('previous', {disabled: view.page === 0}),
      update('next', {disabled: view.page + 1 >= pages}),
    ];
    for (let i = 0; i < PAGE_SIZE; i++) {
      const row = rows[i];
      updates.push(update('row' + i, {visible: !!row}));
      if (row) {
        updates.push(update('name' + i, {text: row.name}));
        updates.push(update('time' + i, {text: formatTime(row.modifiedAt)}));
        updates.push(update('size' + i, {text: formatSize(row.sizeBytes)}));
      }
      for (const action of ACTIONS) updates.push(update(action + i, {disabled: !row}));
    }
    await Promise.all(updates);
    view.rows = rows;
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
      const controls = ['refresh', 'previous', 'next'];
      for (let i = 0; i < view.rows.length; i++) {
        for (const action of ACTIONS) controls.push(action + i);
      }
      await Promise.all([
        view.window.control('status').update({text: '处理中…', classes: []}),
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
        await view.window.control('status').update({text: '无法更新视频列表。', classes: ['error']});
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

  function bindRowAction(view, index, action, fallback, callback) {
    view.window.control(action + index).on('click', () => {
      const entry = view.rows[index];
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
    });
  }

  function bind(view) {
    const {window} = view;
    window.on('close', () => { if (current === view) current = null; });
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
      bindRowAction(view, i, 'open', '无法打开视频。', entry => library.open(entry.id));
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
      title: '视频列表',
      position: {mode: 'anchor', size: {width: 740, height: 550}, horizontal: 'center', vertical: 'center', display: 'active'},
      content: {html: HTML, css: CSS},
    });
    const view = {window, entries: [], rows: [], query: '', page: 0, truncated: false, error: '', busy: false, refreshPending: false};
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
