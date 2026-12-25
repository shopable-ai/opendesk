(function installOpenDeskFlowRunner(global) {
  'use strict';

  const CONFIG_FILE = '.opendesk-runner.json';
  const CONFIG_SCHEMA_VERSION = 1;
  const RUN_LOG_ROOT = ['.runtime', 'flow-runner', 'runs'];
  const MAX_OUTPUT_BYTES = 1024 * 1024;
  const MIN_LIST_ROW_CAPACITY = 32;
  const COMPACT_VISIBLE_ENTRY_COUNT = 5;
  const BUTTON_ICONS = Object.freeze({
    run: 'play.fill',
    stop: 'stop.fill',
    openDirectory: 'folder.fill',
    refresh: 'arrow.clockwise',
    restoreOrder: 'arrow.counterclockwise',
    close: 'xmark',
    moveUp: 'square.and.arrow.up',
    moveDown: 'square.and.arrow.down',
    delete: 'trash.fill',
  });

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function escapeHTML(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeError(error, operation) {
    return {
      code: error && error.code ? String(error.code) : 'FLOW_RUNNER_FAILED',
      operation: error && error.operation ? String(error.operation) : String(operation || ''),
      message: error && error.message ? String(error.message) : String(error || 'Unknown failure'),
      exitCode: error && Number.isInteger(error.exitCode) ? error.exitCode : null,
      stdout: error && typeof error.stdout === 'string' ? error.stdout : '',
      stderr: error && typeof error.stderr === 'string' ? error.stderr : '',
    };
  }

  function safeSlug(value) {
    const text = String(value || 'entry')
      .replace(/\.js$/i, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return text || 'entry';
  }

  function isDirectJavaScriptName(name) {
    const value = String(name || '');
    return value.length > 3
      && !value.startsWith('.')
      && (value.toLowerCase().endsWith('.js') || value.toLowerCase().endsWith('.mjs'))
      && !value.includes('/')
      && !value.includes('\\');
  }

  function isDirectRunnableName(name) {
    const value = String(name || '');
    return isDirectJavaScriptName(value)
      || (value.length > 5 && !value.startsWith('.')
        && value.toLowerCase().endsWith('.odpkg')
        && !value.includes('/') && !value.includes('\\'));
  }

  function isFlowEntryName(name) {
    return /^flow:[a-z0-9-]{6,}$/.test(String(name || ''));
  }

  function entryDisplayName(entry) {
    if (!entry) return '';
    if (typeof entry === 'string') return entry;
    return entry.displayName || entry.name || '';
  }

  function validateOrderConfig(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('排序配置必须是 JSON 对象');
    }
    if (value.schemaVersion !== CONFIG_SCHEMA_VERSION || !Array.isArray(value.order)) {
      throw new Error('排序配置 schemaVersion/order 无效');
    }
    const seen = new Set();
    const order = [];
    for (const entry of value.order) {
      if (typeof entry !== 'string' || (!isDirectRunnableName(entry) && !isFlowEntryName(entry)) || seen.has(entry)) {
        throw new Error('排序配置包含非法或重复流程条目名');
      }
      seen.add(entry);
      order.push(entry);
    }
    return order;
  }

  function reconcileOrder(discovered, configured) {
    const existing = new Set(discovered);
    const configuredExisting = configured.filter(name => existing.has(name));
    const configuredSet = new Set(configuredExisting);
    const appended = discovered.filter(name => !configuredSet.has(name));
    return configuredExisting.concat(appended);
  }

  function resolveSelectedEntryKey(entries, selectedKey) {
    const names = (entries || [])
      .map(entry => typeof entry === 'string' ? entry : entry && entry.name)
      .filter(Boolean);
    if (!names.length) return null;
    return selectedKey && names.includes(selectedKey) ? selectedKey : names[0];
  }

  // A successful rescan may change the collection, but it must preserve the
  // user's navigation relationship rather than silently choosing an unrelated
  // first entry when the current runnable entry disappears.
  function reconcileCurrentAfterRefresh(oldOrder, newOrder, currentName) {
    const before = Array.isArray(oldOrder) ? oldOrder.slice() : [];
    const after = Array.isArray(newOrder) ? newOrder.slice() : [];
    if (!after.length) return null;
    if (currentName && after.includes(currentName)) return currentName;
    const oldIndex = currentName ? before.indexOf(currentName) : -1;
    const available = new Set(after);
    if (oldIndex >= 0) {
      for (let index = oldIndex + 1; index < before.length; index++) {
        if (available.has(before[index])) return before[index];
      }
      for (let index = oldIndex - 1; index >= 0; index--) {
        if (available.has(before[index])) return before[index];
      }
    }
    return after[0];
  }

  function deriveViewState(state, entryCount) {
    if (state.loading) return 'loading';
    if (state.loadError || !state.configValid) return 'error';
    if (state.running) return 'running';
    if (entryCount === 0) return 'empty';
    return 'ready';
  }

  function buildCompactSelectorHTML(entries, selectedEntryKey) {
    const items = entries || [];
    const selectedKey = resolveSelectedEntryKey(items, selectedEntryKey);
    const hasOverflow = items.length > COMPACT_VISIBLE_ENTRY_COUNT;
    const rows = items.map((entry, index) => {
      const selected = entry.name === selectedKey;
      const displayName = entryDisplayName(entry);
      return `<button id="compactEntry${index}" class="compact-entry${selected ? ' selected' : ''}" title="选择 ${escapeHTML(displayName)}" aria-label="选择 ${escapeHTML(displayName)}" aria-pressed="${selected ? 'true' : 'false'}"><span class="check">${selected ? '✓' : ''}</span><span class="entry-name">${escapeHTML(displayName)}</span></button>`;
    });
    if (!rows.length) rows.push('<p class="compact-empty">暂无可运行的流程</p>');
    return `<!doctype html><html><head><meta charset="utf-8"></head><body>
      <main>
        <p class="compact-title"><span>当前流程</span><strong>${escapeHTML(selectedKey || '暂无')}</strong><span class="compact-count">共 ${items.length} 个流程${hasOverflow ? ' · 可滚动查看' : ''}</span></p>
        <div class="compact-list${hasOverflow ? ' has-overflow' : ''}">${rows.join('\n')}</div>
        <footer><button id="compactManage" class="manage">管理流程…</button></footer>
      </main>
    </body></html>`;
  }

  const COMPACT_SELECTOR_CSS = `
    html,body{margin:0;padding:0;background:#171717;color:#f4f4f4;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    *{box-sizing:border-box} main{height:100vh;padding:10px;display:flex;flex-direction:column;gap:8px;overflow:hidden}
    .compact-title{margin:0 4px 2px;display:flex;align-items:baseline;gap:6px;font-size:12px;color:#b9b9b9;white-space:nowrap}.compact-title strong{min-width:0;max-width:116px;overflow:hidden;text-overflow:ellipsis;color:#f4f4f4;font-size:13px}.compact-count{margin-left:auto;color:#8ea7bf;font-size:11px;font-weight:600}
    .compact-list{flex:1;min-height:0;overflow-y:auto;border:1px solid #333;border-radius:8px;background:#1d1d1d}.compact-list.has-overflow{box-shadow:inset 0 -14px 18px -18px #8db7ff}
    .compact-entry{width:100%;height:36px;border:0;border-bottom:1px solid #303030;border-radius:0;background:transparent;color:#f4f4f4;padding:0 10px;display:flex;align-items:center;gap:8px;text-align:left;font:inherit}
    .compact-entry:last-child{border-bottom:0}.compact-entry:not(:disabled){cursor:pointer}.compact-entry:hover{background:#292929}.compact-entry.selected{background:#252d3a}
    .check{width:16px;flex:0 0 16px;text-align:center;color:#8db7ff;font-weight:700}.entry-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .compact-empty{margin:0;padding:18px 12px;text-align:center;color:#999}
    footer{padding-top:8px;border-top:1px solid #343434}.manage{width:100%;height:34px;border:1px solid #505050;border-radius:7px;background:#303030;color:#f4f4f4;font:inherit}.manage:hover{background:#3b3b3b;border-color:#666;cursor:pointer}
  `;

  function listStatusText(entries, state) {
    if (state.statusMessage) return state.statusMessage;
    if (state.loading) return '正在读取自动化目录…';
    if (state.loadError) return `无法读取自动化目录：${state.loadError.message || state.loadError}`;
    if (state.flowCatalogError) return `已加载自动化目录，但 Flow Catalog 不可用：${state.flowCatalogError.message}`;
    if (!state.configValid) return `排序配置无效：${state.configError || '请恢复默认排序'}`;
    if (!entries.length) return '';
    if (state.currentRunEntry) return `正在运行：${entryDisplayName(state.currentRunEntry)}`;
    const current = entries.find(entry => entry.name === state.selectedEntryKey) || entries[0];
    return `当前流程：${entryDisplayName(current)}`;
  }

  function listPresentation(entries, state) {
    const view = state.viewState || deriveViewState(state, entries.length);
    return {
      listVisible: view === 'ready' || view === 'running' || (view === 'error' && !state.loadError && entries.length > 0),
      emptyVisible: view === 'empty',
      errorVisible: view === 'error',
      loadingVisible: view === 'loading',
      rootText: `自动化目录：${state.runnableRoot}`,
      statusText: listStatusText(entries, state),
    };
  }

  function buildListHTML(entries, state) {
    const rowCapacity = Math.max(
      Number.isInteger(state.rowCapacity) ? state.rowCapacity : 0,
      entries.length,
      MIN_LIST_ROW_CAPACITY,
    );
    const {listVisible, emptyVisible, errorVisible, loadingVisible, rootText, statusText} = listPresentation(entries, state);
    const rowParts = [];

    for (let index = 0; index < rowCapacity; index++) {
      const entry = entries[index] || null;
      const visible = !!entry && listVisible;
      const hiddenClass = visible ? '' : ' is-hidden';
      const selected = entry && state.selectedEntryKeys && state.selectedEntryKeys.has(entry.name) ? ' checked' : '';
      const upDisabled = !entry || index === 0 ? ' disabled' : '';
      const downDisabled = !entry || index === entries.length - 1 ? ' disabled' : '';
      const deleteDisabled = !entry || state.running || state.pendingDeleteKey ? ' disabled' : '';
      const name = entry ? entryDisplayName(entry) : '';
      // Each automation owns a complete row grid. Control visibility updates
      // reach the native WebView one at a time; keeping all rows in one auto
      // placement grid allowed a temporarily hidden control (especially the
      // newly added delete action) to shift later controls into the wrong row.
      rowParts.push(`<div id="row${index}" class="list-row${hiddenClass}">
        <input id="select${index}" class="select${hiddenClass}" type="checkbox" aria-label="选择第 ${index + 1} 个流程"${selected}>
        <p id="index${index}" class="index${hiddenClass}">${entry ? index + 1 : ''}</p>
        <p id="name${index}" class="name${hiddenClass}" data-icon="doc.text.fill" title="${escapeHTML(name)}">${escapeHTML(name)}</p>
        <button id="run${index}" class="run icon-button${hiddenClass}" data-icon="${BUTTON_ICONS.run}" title="运行 ${escapeHTML(name)}" aria-label="运行第 ${index + 1} 个流程"${entry ? '' : ' disabled'}>运行</button>
        <button id="up${index}" class="order up icon-button${hiddenClass}" data-icon="${BUTTON_ICONS.moveUp}" title="上移 ${escapeHTML(name)}" aria-label="上移第 ${index + 1} 个流程"${upDisabled}>上移</button>
        <button id="down${index}" class="order down icon-button${hiddenClass}" data-icon="${BUTTON_ICONS.moveDown}" title="下移 ${escapeHTML(name)}" aria-label="下移第 ${index + 1} 个流程"${downDisabled}>下移</button>
        <button id="delete${index}" class="delete icon-button${hiddenClass}" data-icon="${BUTTON_ICONS.delete}" title="删除 ${escapeHTML(name)}" aria-label="删除第 ${index + 1} 个流程"${deleteDisabled}>删除</button>
      </div>`);
    }

    const logButton = state.runtimeLogAvailable ? '<button id="openRuntimeLog" data-opendesk-dialog-focus>运行日志</button>' : '';
    const hideDirectoryActions = emptyVisible ? ' hidden' : '';

    return `<!doctype html><html><head><meta charset="utf-8"><title class="title">自动化</title></head><body>
      <main>
        <header>
          <p id="rootStatus" class="subtle" title="${escapeHTML(state.runnableRoot)}">${escapeHTML(rootText)}</p>
          <p id="entryCount" class="count">${entries.length} 个流程</p>
          ${logButton}
        </header>
        <div class="status-area">
          <p id="flowRunnerStatus" class="status" role="status">${escapeHTML(statusText)}</p>
          ${state.permissionsAvailable ? '<button id="openSystemPermissions" hidden>打开系统权限</button>' : ''}
        </div>

        <div class="list-grid">
          <p id="loadingTitle" class="state-title${loadingVisible ? '' : ' is-hidden'}">正在加载流程…</p>
          <p id="loadingHelp" class="state-help${loadingVisible ? '' : ' is-hidden'}">正在读取自动化目录，请稍候。</p>

          <div id="emptyState"${emptyVisible ? '' : ' hidden'}>
            <p id="emptyTitle" class="state-title${emptyVisible ? '' : ' is-hidden'}">暂无可运行的流程</p>
            <p id="emptyHelp" class="state-help${emptyVisible ? '' : ' is-hidden'}">将 JavaScript 脚本或受保护包放入自动化目录，或安装 Flow，然后点击“刷新”。</p>
            <div class="empty-actions">
              <button id="emptyOpenDirectory" class="state-action icon-button${emptyVisible ? '' : ' is-hidden'}" data-icon="${BUTTON_ICONS.openDirectory}" title="打开自动化目录" aria-label="打开自动化目录">打开目录</button>
              <button id="emptyRefresh" class="state-action icon-button${emptyVisible ? '' : ' is-hidden'}" data-icon="${BUTTON_ICONS.refresh}" title="刷新自动化列表" aria-label="空列表时刷新自动化列表">刷新</button>
            </div>
          </div>

          <p id="errorTitle" class="state-title error-title${errorVisible ? '' : ' is-hidden'}">流程列表加载失败</p>
          <p id="errorMessage" class="state-help error-message${errorVisible ? '' : ' is-hidden'}">${escapeHTML(state.loadError ? (state.loadError.message || state.loadError) : state.configError || '未知错误')}</p>
          <button id="errorRefresh" class="state-action icon-button${errorVisible ? '' : ' is-hidden'}" data-icon="${BUTTON_ICONS.refresh}" title="重新扫描自动化目录" aria-label="加载失败后重新扫描自动化目录">重新扫描自动化目录</button>

          <div id="listHeader" class="list-header${listVisible ? '' : ' is-hidden'}">
            <p id="colSelect" class="column-head${listVisible ? '' : ' is-hidden'}"></p>
            <p id="colIndex" class="column-head${listVisible ? '' : ' is-hidden'}">#</p>
            <p id="colName" class="column-head${listVisible ? '' : ' is-hidden'}">流程</p>
            <p id="colRun" class="column-head${listVisible ? '' : ' is-hidden'}">运行</p>
            <p id="colUp" class="column-head${listVisible ? '' : ' is-hidden'}">上移</p>
            <p id="colDown" class="column-head${listVisible ? '' : ' is-hidden'}">下移</p>
            <p id="colDelete" class="column-head${listVisible ? '' : ' is-hidden'}">删除</p>
          </div>
          ${rowParts.join('\n')}
        </div>

        <footer>
          <button id="runSelected" class="icon-button primary" data-icon="${BUTTON_ICONS.run}" title="运行选中的自动化" aria-label="运行选中的自动化" disabled>运行所选</button>
          <button id="stopRun" class="icon-button" data-icon="${BUTTON_ICONS.stop}" title="停止运行" aria-label="停止运行"${state.running ? '' : ' disabled'}>停止</button>
          <button id="openDirectory" class="icon-button" data-icon="${BUTTON_ICONS.openDirectory}" title="打开自动化目录" aria-label="打开自动化目录"${hideDirectoryActions}>打开目录</button>
          <button id="refresh" class="icon-button" data-icon="${BUTTON_ICONS.refresh}" title="刷新自动化列表" aria-label="刷新自动化列表"${hideDirectoryActions}>刷新</button>
          <button id="restoreOrder" class="icon-button${state.configValid ? ' is-hidden' : ''}" data-icon="${BUTTON_ICONS.restoreOrder}" title="恢复默认排序" aria-label="恢复默认排序">恢复默认排序</button>
          <button id="closeList" class="icon-button" data-icon="${BUTTON_ICONS.close}" title="关闭自动化列表" aria-label="关闭自动化列表">关闭</button>
        </footer>
      </main>
    </body></html>`;
  }

  const LIST_CSS = `
    :root{color-scheme:dark;--accent:#99caff;--line:#393d43}
    html,body{margin:0;padding:0;background:#191b1e;color:#f4f4f4;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei UI",sans-serif}
    *{box-sizing:border-box}
    .is-hidden,[hidden]{display:none!important}
    main{height:100vh;padding:14px 16px 12px;display:flex;flex-direction:column;overflow:auto}
    header{display:flex;flex:none;align-items:center;gap:12px;margin-bottom:10px}
    .subtle{flex:1;min-width:0;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:#c2c8d0}
    .count{margin:0;white-space:nowrap;padding:3px 9px;border-radius:12px;background:#24364b;color:#bedcff;font-size:12px;font-weight:600}
    .status-area{display:flex;flex:none;align-items:center;flex-wrap:wrap;gap:0 8px}
    .status{flex:1 1 18em;min-width:0;max-height:5.5em;overflow:auto;overflow-wrap:anywhere;margin:0 0 10px;padding:7px 10px;background:#22272d;border-left:3px solid var(--accent);border-radius:4px;color:#e5edf6;font-size:13px}
    .status:empty{display:none}#openSystemPermissions{margin-bottom:10px}

    .list-grid{flex:1;min-width:0;min-height:96px;overflow:auto;background:#202225;border:1px solid var(--line);border-radius:7px}
    #emptyState{min-height:100%;padding:20px 16px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9px}
    .state-title{margin:20px 0 8px;text-align:center;font-size:18px;font-weight:700}#emptyTitle{margin:0}
    .state-help{margin:0 auto;padding:0 10px;text-align:center;overflow-wrap:anywhere;color:#bbc2cb;font-size:13px;max-width:410px;line-height:1.65}
    .empty-actions{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:8px}
    .error-title{color:#ffb7b7}.error-message{max-width:520px;color:#d9a2a2}
    #errorRefresh{display:flex;width:fit-content;margin:14px auto}

    .list-header,.list-row{display:grid;grid-template-columns:26px 34px minmax(0,1fr) 34px 34px 34px 34px;min-width:408px;align-items:center;gap:8px;padding:0 10px;border-bottom:1px solid var(--line)}
    .list-header{position:sticky;top:0;z-index:1;height:32px;background:#292c31}
    .column-head{margin:0;text-align:center;color:#c2c9d1;font-size:12px;font-weight:600}
    #colName{text-align:left;padding-left:24px}
    .list-row{min-height:44px}.list-row:hover{background:#282c31}.list-row:focus-within{background:#293442}
    .select{grid-column:1;width:16px;height:16px;margin:0;justify-self:center;accent-color:var(--accent)}
    .index{grid-column:2;margin:0;text-align:center;font-size:13px;font-variant-numeric:tabular-nums;color:#b7bdc6}
    .name{grid-column:3;margin:0;min-width:0;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
    .name[data-icon="doc.text.fill"]::before{content:"";display:inline-block;vertical-align:-3px;box-sizing:border-box;width:16px;height:19px;margin-right:8px;border:1.5px solid #aab2bd;border-radius:2px;background:linear-gradient(#aab2bd,#aab2bd) 3px 5px/7px 1px no-repeat,linear-gradient(#aab2bd,#aab2bd) 3px 9px/7px 1px no-repeat,linear-gradient(#aab2bd,#aab2bd) 3px 13px/5px 1px no-repeat}
    .run{grid-column:4}.up{grid-column:5}.down{grid-column:6}.delete{grid-column:7}

    button{-webkit-appearance:none;appearance:none;margin:0;border:1px solid #4a4f56;border-radius:5px;background:#30343a;color:#f4f4f4;font:inherit;font-size:13px;padding:5px 12px;white-space:nowrap}
    button:not(:disabled){cursor:pointer}button:hover:not(:disabled){background:#3b3b3b;border-color:#666}
    button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    @supports not selector(:focus-visible){button:focus,input:focus{outline:2px solid var(--accent);outline-offset:2px}}
    button:disabled{opacity:1;color:#949aa3;background:#272a2e;border-color:#363a40}
    button:active:not(:disabled){filter:brightness(.85)}
    .icon-button{position:relative;width:34px;height:34px;padding:0;display:inline-flex;align-items:center;justify-content:center;font-size:0}
    .icon-button::before{font-size:16px;line-height:1}
    .icon-button[data-icon="play.fill"]::before{content:"▶";transform:translateX(1px)}
    .icon-button[data-icon="stop.fill"]::before{content:"■";font-size:14px}
    .icon-button[data-icon="arrow.clockwise"]::before{content:"↻"}
    .icon-button[data-icon="arrow.counterclockwise"]::before{content:"↺"}
    .icon-button[data-icon="xmark"]::before{content:"×";font-size:20px}
    .icon-button[data-icon="square.and.arrow.up"]::before{content:"↑"}
    .icon-button[data-icon="square.and.arrow.down"]::before{content:"↓"}
    .icon-button[data-icon="folder.fill"]::before{content:"";width:18px;height:13px;border-radius:2px;background:currentColor;clip-path:polygon(0 18%,34% 18%,43% 0,100% 0,100% 100%,0 100%)}
    .icon-button[data-icon="trash.fill"]::before{content:"";width:11px;height:12px;margin-top:3px;border:1.5px solid currentColor;border-top:0;border-radius:0 0 2px 2px}
    .icon-button[data-icon="trash.fill"]::after{content:"";position:absolute;left:10px;top:9px;width:14px;height:5px;background:linear-gradient(currentColor,currentColor) center top/6px 1.5px no-repeat,linear-gradient(currentColor,currentColor) center 3px/14px 1.5px no-repeat}
    .run:not(:disabled){color:var(--accent);background:#26394f;border-color:#395878}
    .run:hover:not(:disabled){background:#345374;border-color:#5884b3}
    .delete:hover:not(:disabled){background:#482a2a;border-color:#815050;color:#ffd7d7}

    footer{display:flex;flex:none;flex-wrap:wrap;gap:6px;padding-top:10px}
    footer .icon-button,.state-action.icon-button{width:auto;height:32px;gap:6px;padding:0 11px;font-size:13px;font-weight:500}
    .state-action.icon-button{height:36px;padding:0 16px}#closeList{margin-left:auto}
    #emptyOpenDirectory:not(:disabled),.primary:not(:disabled){background:#91c6ff;border-color:#a7d2ff;color:#102439;font-weight:600}
    #emptyOpenDirectory:hover:not(:disabled),.primary:hover:not(:disabled){background:#abd4ff}
    #stopRun:not(:disabled){background:#b52f3e;border-color:#ed6975;color:#fff;font-weight:600}
    #stopRun:hover:not(:disabled){background:#c93646}
    @media (max-width:520px){
      main{padding:10px}header{gap:8px;flex-wrap:wrap}.subtle{flex:1 0 100%}
      #openRuntimeLog{margin-left:auto}footer .icon-button{padding:0 8px;gap:4px}
    }
  `;

  function createApp(options) {
    const settings = options || {};
    const file = settings.file || global.File;
    const command = settings.command || global.Command;
    const execution = settings.execution || global.Execution;
    const system = settings.system || global.System;
    const ui = settings.ui || global.ui;
    const dialog = settings.dialog || global.Dialog;
    const Floating = settings.FloatingWindow || global.FloatingWindow;
    const Abort = settings.AbortController || global.AbortController;
    const logger = settings.logger || global.console;
    const runnableRoot = settings.runnableRoot;
    const managedRunnableRoot = settings.managedRunnableRoot !== false;
    const flowCatalogEnabled = settings.flowCatalog === true;
    const openListOnStart = settings.openListOnStart !== false;
    const hideListOnClose = settings.hideListOnClose === true;
    const closeListOnFlowRunnerExit = settings.closeListOnFlowRunnerExit === true;
    const onLogicalAction = typeof settings.onLogicalAction === 'function' ? settings.onLogicalAction : null;
    const {openRuntimeLog, openPermissions, failureFeedback} = settings;

    if (!file || typeof file.join !== 'function' || typeof file.path !== 'function'
      || typeof file.stat !== 'function' || typeof file.listDir !== 'function'
      || typeof file.read !== 'function' || typeof file.write !== 'function'
      || typeof file.ensureDir !== 'function' || typeof file.remove !== 'function') {
      throw new Error('flow runner requires File path/join/stat/listDir/read/write/ensureDir/remove');
    }
    if (!command || typeof command.run !== 'function') throw new Error('flow runner requires Command.run()');
    if (!execution || !execution.workdir) throw new Error('flow runner requires Execution.workdir');
    if (!system || typeof system.getExecutablePath !== 'function' || typeof system.getPlatformInfo !== 'function') {
      throw new Error('flow runner requires System.getExecutablePath()/getPlatformInfo()');
    }
    if (!ui || typeof ui.createWindow !== 'function') throw new Error('flow runner requires ui.createWindow()');
    if (typeof Floating !== 'function') throw new Error('flow runner requires FloatingWindow');
    if (typeof Abort !== 'function') throw new Error('flow runner requires AbortController');
    if (!runnableRoot || typeof runnableRoot !== 'string') throw new Error('flow runner requires runnableRoot');

    const root = file.path(runnableRoot);
    const configFile = file.join(root, CONFIG_FILE);
    const executable = system.getExecutablePath();
    const platform = system.getPlatformInfo().os;
    const selectedEntryKeys = new Set();
    let selectedEntryKey = null;
    let entries = [];
    let configValid = true;
    let configError = '';
    let loadError = null;
    let flowCatalogError = null;
    let loading = false;
    let lastOutcome = null;
    let listWindow = null;
    let listCreating = null;
    let listVisible = false;
    let listSequence = 0;
    let listRowCapacity = MIN_LIST_ROW_CAPACITY;
    let renderedRowCount = 0;
    let selectorWindow = null;
    let selectorCreating = null;
    let selectorVisible = false;
    let selectorSequence = 0;
    let statusMessage = '';
    let statusPermission = false;
    let pendingDeleteKey = null;
    let runPromise = null;
    let activeRun = null;
    let closed = false;
    let configWrite = Promise.resolve();
    let uiUpdates = Promise.resolve();

    const toolbar = new Floating({
      position: {mode: 'anchor', horizontal: 'right', vertical: 'bottom', margin: 16, display: 'active'},
      title: 'OpenDesk — 自动化',
      theme: 'dark',
      alwaysOnTop: true,
      draggable: true,
      orientation: 'horizontal',
      toolbar: {maxWidth: 360},
    });

    function notifyLogicalAction(action, source) {
      if (!onLogicalAction) return;
      try { onLogicalAction(String(action || ''), String(source || '')); } catch (_) {}
    }

    function logRecord(kind, data) {
      const payload = Object.assign({at: new Date().toISOString()}, data || {});
      const line = `${kind}=${JSON.stringify(payload)}`;
      if (logger && typeof logger.log === 'function') logger.log(line);
    }

    function logError(error, operation, extra) {
      const normalized = normalizeError(error, operation);
      const payload = Object.assign({at: new Date().toISOString()}, extra || {}, {error: normalized});
      if (logger && typeof logger.error === 'function') {
        logger.error('FLOW_RUNNER_ERROR=' + JSON.stringify(payload));
      }
      return normalized;
    }

    function createRootError(message, code) {
      const error = new Error(message);
      error.code = code || 'RUNNABLE_ROOT_UNAVAILABLE';
      return error;
    }

    function ensureManagedRoot() {
      const info = file.stat(root);
      if (info === null) {
        if (!managedRunnableRoot) {
          throw createRootError(`配置的自动化目录不存在：${root}`, 'RUNNABLE_ROOT_NOT_FOUND');
        }
        file.ensureDir(root);
        return;
      }
      if (info.type !== 'directory') {
        throw createRootError(`自动化根路径不是目录：${root}`, 'RUNNABLE_ROOT_NOT_DIRECTORY');
      }
    }

    function discoverNames() {
      ensureManagedRoot();
      const names = [];
      for (const name of file.listDir(root)) {
        if (!isDirectRunnableName(name)) continue;
        const path = file.join(root, name);
        const entry = file.stat(path);
        if (entry && entry.type === 'file') names.push(name);
      }
      names.sort((left, right) => left.localeCompare(right));
      return names;
    }

    function directRunnableEntry(name) {
      const extension = String(name).toLowerCase().endsWith('.odpkg') ? '.odpkg' : '';
      return {
        name,
        key: name,
        path: file.join(root, name),
        kind: extension ? 'protected-package' : 'javascript',
        displayName: extension ? name.slice(0, -extension.length) : name,
      };
    }

    function discoverEntries() {
      return discoverNames().map(directRunnableEntry);
    }

    function readOrder() {
      const info = file.stat(configFile);
      if (info === null) return {exists: false, order: []};
      if (info.type !== 'file') throw new Error(`${CONFIG_FILE} 不是普通文件`);
      return {exists: true, order: validateOrderConfig(JSON.parse(String(file.read(configFile))))};
    }

    function setEntriesFromNames(names) {
      setEntries(names.map(directRunnableEntry));
    }

    function setEntries(discoveredEntries) {
      entries = discoveredEntries.map(entry => Object.assign({}, entry, {
        name: entry.key || entry.name,
      }));
      const available = new Set(entries.map(entry => entry.name));
      for (const selected of Array.from(selectedEntryKeys)) {
        if (!available.has(selected)) selectedEntryKeys.delete(selected);
      }
      selectedEntryKey = resolveSelectedEntryKey(entries, selectedEntryKey);
    }

    function decodeCommandJSON(result, operation) {
      const output = result && typeof result.stdout === 'string' ? result.stdout.trim() : '';
      if (!output) throw new Error(`${operation} 没有返回 JSON 结果`);
      let envelope;
      try {
        envelope = JSON.parse(output);
      } catch (error) {
        const failure = new Error(`${operation} 返回了无效 JSON`);
        failure.cause = error;
        throw failure;
      }
      if (!envelope || envelope.ok !== true || !envelope.result) {
        const error = new Error(envelope && envelope.error && envelope.error.message
          ? String(envelope.error.message) : `${operation} 失败`);
        error.code = envelope && envelope.error && envelope.error.code
          ? String(envelope.error.code) : 'FLOW_CATALOG_FAILED';
        throw error;
      }
      return envelope.result;
    }

    async function inspectProtectedDisplayName(entry) {
      try {
        const result = await command.run(executable, ['package', 'inspect', entry.path], {
          cwd: execution.workdir,
          timeout: 30000,
          maxOutputBytes: MAX_OUTPUT_BYTES,
          hideWindow: true,
        });
        const payload = decodeCommandJSON(result, 'package inspect');
        const manifest = payload.manifest || {};
        // Protected v1 has no display-name field. Package ID is authenticated
        // public metadata and is the only safe friendly name available here.
        if (typeof manifest.packageId === 'string' && manifest.packageId.trim()) {
          entry.displayName = manifest.packageId.trim();
        }
      } catch (_) {
        // A malformed or unauthorized package remains visible by its safe file
        // stem and will fail at the existing protected execution boundary.
      }
      return entry;
    }

    async function discoverFlowEntries() {
      const result = await command.run(executable, ['flow', 'list'], {
        cwd: execution.workdir,
        timeout: 30000,
        maxOutputBytes: MAX_OUTPUT_BYTES,
        hideWindow: true,
      });
      const payload = decodeCommandJSON(result, 'flow list');
      if (!Array.isArray(payload.flows)) throw new Error('flow list 返回的 flows 不是数组');
      return payload.flows.map(record => {
        const installId = record && typeof record.installId === 'string' ? record.installId : '';
        const name = record && typeof record.name === 'string' ? record.name.trim() : '';
        if (!/^(?:flow|local)-[a-f0-9]{32}$/.test(installId) || !name) return null;
        return {
          name: `flow:${installId}`,
          key: `flow:${installId}`,
          path: `flow:${installId}`,
          kind: 'flow',
          installId,
          state: record.state || 'blocked',
          displayName: name,
          record,
        };
      }).filter(Boolean);
    }

    async function discoverAllEntries() {
      const direct = discoverEntries();
      const protectedEntries = direct.filter(entry => entry.kind === 'protected-package');
      await Promise.all(protectedEntries.map(inspectProtectedDisplayName));
      if (!flowCatalogEnabled) return direct;
      const flows = await discoverFlowEntries();
      return direct.concat(flows);
    }

    function selectedEntry() {
      if (!selectedEntryKey) return null;
      return entries.find(entry => entry.name === selectedEntryKey) || null;
    }

    function applyDiscoveredEntries(discovered) {
      const discoveredKeys = discovered.map(entry => entry.key || entry.name);
      const byKey = new Map(discovered.map(entry => [entry.key || entry.name, entry]));
      const config = readOrder();
      const orderedKeys = config.exists ? reconcileOrder(discoveredKeys, config.order) : discoveredKeys;
      setEntries(orderedKeys.map(key => byKey.get(key)).filter(Boolean));
      configValid = true;
      configError = '';
    }

    function loadEntries() {
      loadError = null;
      let discovered;
      try {
        discovered = discoverEntries();
      } catch (error) {
        // A directory-read failure is neither an empty list nor permission to
        // replace the current target. Keep the last known collection inert and
        // make the explicit loadError gate every execution path.
        configValid = true;
        configError = '';
        loadError = logError(error, 'FlowRunner.scan', {runnableRoot: root});
        return entries;
      }

      try {
        applyDiscoveredEntries(discovered);
      } catch (error) {
        setEntries(discovered);
        configValid = false;
        configError = normalizeError(error, 'FlowRunner.loadOrder').message;
        logError(error, 'FlowRunner.loadOrder', {configFile});
      }
      return entries;
    }

    async function loadAllEntries() {
      loadError = null;
      flowCatalogError = null;
      let discovered;
      try {
        discovered = await discoverAllEntries();
      } catch (error) {
        configValid = true;
        configError = '';
        flowCatalogError = normalizeError(error, 'FlowRunner.flowCatalog');
        logError(error, 'FlowRunner.flowCatalog', {runnableRoot: root});
        // Keep legacy recipes available when the catalog command is not
        // reachable. A product build still exposes the failure in status so
        // an installed Flow is never silently presented as absent.
        try {
          discovered = discoverEntries();
        } catch (directoryError) {
          loadError = logError(directoryError, 'FlowRunner.scan', {runnableRoot: root});
          return entries;
        }
      }

      try {
        applyDiscoveredEntries(discovered);
      } catch (error) {
        setEntries(discovered);
        configValid = false;
        configError = normalizeError(error, 'FlowRunner.loadOrder').message;
        logError(error, 'FlowRunner.loadOrder', {configFile});
      }
      return entries;
    }

    function queueConfigWrite(order) {
      const payload = JSON.stringify({schemaVersion: CONFIG_SCHEMA_VERSION, order}, null, 2) + '\n';
      configWrite = configWrite.catch(() => {}).then(() => {
        ensureManagedRoot();
        file.write(configFile, payload);
      });
      return configWrite;
    }

    async function saveCurrentOrder() {
      const order = entries.map(entry => entry.name);
      await queueConfigWrite(order);
      configValid = true;
      configError = '';
      loadError = null;
      logRecord('FLOW_RUNNER_ORDER_CHANGED', {order});
    }

    function idleLabel() {
      if (loadError) return '目录错误';
      const current = selectedEntry();
      return current ? entryDisplayName(current) : '暂无流程';
    }

    function currentLabel() {
      if (!activeRun || !activeRun.current) return idleLabel();
      if (activeRun.total > 1) return `${activeRun.index + 1}/${activeRun.total} · ${entryDisplayName(activeRun.current)}`;
      return entryDisplayName(activeRun.current);
    }

    function viewState() {
      return deriveViewState({
        loading,
        loadError,
        configValid,
        running: !!runPromise,
      }, entries.length);
    }

    function listState() {
      return {
        flowCatalogError,
        currentRunEntry: activeRun && activeRun.current,
        selectedEntryKeys,
        selectedEntryKey,
        configValid,
        configError,
        loadError,
        loading,
        running: !!runPromise,
        viewState: viewState(),
        runnableRoot: root,
        statusMessage,
        runtimeLogAvailable: !!openRuntimeLog,
        permissionsAvailable: !!openPermissions,
        pendingDeleteKey,
        rowCapacity: listRowCapacity,
      };
    }

    async function safeControlUpdate(id, patch) {
      if (!listWindow) return null;
      try { return await listWindow.control(id).update(patch); } catch (_) { return null; }
    }

    function queueUIUpdate(update) {
      uiUpdates = uiUpdates.catch(() => {}).then(update);
      return uiUpdates;
    }

    function safeToolbarUpdate() {
      return queueUIUpdate(updateToolbar);
    }

    async function updateToolbar() {
      const busy = !!activeRun || !!pendingDeleteKey;
      const current = selectedEntry();
      const runnable = !loadError && configValid && !!current
        && (current.kind !== 'flow' || current.state === 'ready');
      try {
        await toolbar.updateButton('run', {disabled: busy || !runnable, active: busy});
      } catch (_) {}
      try {
        await toolbar.updateButton('stop', {disabled: !busy, active: false});
      } catch (_) {}
      try {
        await toolbar.updateButton('list', {disabled: busy, active: selectorVisible});
      } catch (_) {}
      try {
        await toolbar.updateLabel('entry', {
          text: currentLabel(),
          tone: loadError || !configValid ? 'error' : (busy ? 'warning' : 'secondary'),
        });
      } catch (_) {}
    }

    function setListStatus(message, permission = false) {
      statusMessage = String(message || '');
      statusPermission = permission;
      return queueUIUpdate(async () => {
        if (!listWindow) return;
        await safeControlUpdate('flowRunnerStatus', {text: listStatusText(entries, listState())});
        if (openPermissions) await safeControlUpdate('openSystemPermissions', {visible: statusPermission});
      });
    }

    function syncListControls() {
      return queueUIUpdate(updateListControls);
    }

    async function updateRunControls(busy) {
      await safeControlUpdate('runSelected', {
        disabled: busy || !!loadError || !configValid || entries.length === 0 || selectedEntryKeys.size === 0
          || entries.some(entry => selectedEntryKeys.has(entry.name)
            && entry.kind === 'flow' && entry.state !== 'ready'),
      });
      await safeControlUpdate('stopRun', {disabled: !activeRun});
    }

    async function updateListControls() {
      if (!listWindow) return;
      const busy = !!activeRun || !!pendingDeleteKey;
      // Each WebView2 patch is a round trip. Keep Stop ahead of the row updates.
      await updateRunControls(busy);
      const {listVisible, emptyVisible, errorVisible, loadingVisible, rootText, statusText} = listPresentation(entries, listState());

      await safeControlUpdate('rootStatus', {text: rootText});
      await safeControlUpdate('entryCount', {text: `${entries.length} 个流程`});
      await safeControlUpdate('flowRunnerStatus', {text: statusText});
      if (openPermissions) await safeControlUpdate('openSystemPermissions', {visible: statusPermission});

      await safeControlUpdate('loadingTitle', {visible: loadingVisible, classes: ['state-title']});
      await safeControlUpdate('loadingHelp', {visible: loadingVisible, classes: ['state-help']});
      await safeControlUpdate('emptyState', {visible: emptyVisible});
      await safeControlUpdate('emptyTitle', {visible: emptyVisible, classes: ['state-title']});
      await safeControlUpdate('emptyHelp', {visible: emptyVisible, classes: ['state-help']});
      const emptyAction = {disabled: busy, visible: emptyVisible, classes: ['state-action', 'icon-button']};
      await safeControlUpdate('emptyOpenDirectory', emptyAction);
      await safeControlUpdate('emptyRefresh', emptyAction);
      const directoryPatch = {disabled: busy, visible: !emptyVisible};
      await safeControlUpdate('refresh', directoryPatch);
      await safeControlUpdate('openDirectory', directoryPatch);
      await safeControlUpdate('errorTitle', {visible: errorVisible, classes: ['state-title', 'error-title']});
      await safeControlUpdate('errorMessage', {visible: errorVisible, classes: ['state-help', 'error-message']});
      await safeControlUpdate('errorRefresh', {disabled: busy, visible: errorVisible, classes: ['state-action', 'icon-button']});
      if (errorVisible) {
        const message = loadError ? loadError.message : configError || '未知错误';
        await safeControlUpdate('errorMessage', {text: message});
      }
      for (const id of ['colSelect', 'colIndex', 'colName', 'colRun', 'colUp', 'colDown', 'colDelete']) {
        await safeControlUpdate(id, {visible: listVisible, classes: ['column-head']});
      }
      await safeControlUpdate('listHeader', {visible: listVisible, classes: ['list-header']});

      // Unused rows start hidden. On shrink also clear the old tail once.
      const rowCount = Math.min(listRowCapacity, Math.max(renderedRowCount, entries.length));
      renderedRowCount = entries.length;
      for (let index = 0; index < rowCount; index++) {
        const entry = entries[index] || null;
        const visible = !!entry && listVisible;
        await safeControlUpdate(`row${index}`, {visible, classes: ['list-row']});
        const basePatches = {visible};
        await safeControlUpdate(`select${index}`, Object.assign({}, basePatches, {
          checked: !!(entry && selectedEntryKeys.has(entry.name)),
          disabled: busy || !entry || !!loadError,
          classes: ['select'],
        }));
        await safeControlUpdate(`index${index}`, {visible, text: entry ? String(index + 1) : '', classes: ['index']});
        const displayName = entry ? entryDisplayName(entry) : '';
        await safeControlUpdate(`name${index}`, {visible, text: displayName, classes: ['name']});
        await safeControlUpdate(`run${index}`, {
          visible,
          disabled: busy || !entry || !configValid || !!loadError
            || (entry.kind === 'flow' && entry.state !== 'ready'),
          icon: BUTTON_ICONS.run,
          text: entry ? `运行 ${displayName}` : '运行自动化',
          classes: ['run', 'icon-button'],
        });
        await safeControlUpdate(`up${index}`, {
          visible,
          disabled: busy || !entry || index === 0 || !!loadError,
          icon: BUTTON_ICONS.moveUp,
          text: entry ? `上移 ${displayName}` : '上移自动化',
          classes: ['order', 'up', 'icon-button'],
        });
        await safeControlUpdate(`down${index}`, {
          visible,
          disabled: busy || !entry || index === entries.length - 1 || !!loadError,
          icon: BUTTON_ICONS.moveDown,
          text: entry ? `下移 ${displayName}` : '下移自动化',
          classes: ['order', 'down', 'icon-button'],
        });
        await safeControlUpdate(`delete${index}`, {
          visible,
          disabled: busy || !entry || !!loadError,
          icon: BUTTON_ICONS.delete,
          text: entry ? `删除 ${displayName}` : '删除自动化',
          classes: ['delete', 'icon-button'],
        });
      }

      await safeControlUpdate('restoreOrder', {disabled: busy || configValid || !!loadError, visible: !configValid && !loadError, classes: ['icon-button']});
    }

    async function syncUI() {
      await safeToolbarUpdate();
      await syncListControls();
    }

    async function captureSelection(window) {
      if (!window) return;
      const available = new Set(entries.map(entry => entry.name));
      for (const selected of Array.from(selectedEntryKeys)) {
        if (!available.has(selected)) selectedEntryKeys.delete(selected);
      }
      for (let index = 0; index < Math.min(entries.length, listRowCapacity); index++) {
        try {
          const state = await window.control(`select${index}`).getState();
          if (state.checked) selectedEntryKeys.add(entries[index].name);
          else selectedEntryKeys.delete(entries[index].name);
        } catch (_) {}
      }
    }

    function nextRunLogDir(entryName) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const parts = [execution.workdir].concat(RUN_LOG_ROOT, [`${stamp}-${safeSlug(entryName)}`]);
      return file.join.apply(file, parts);
    }

    function setRunFailure(entry, error, blockedBeforeStart) {
      const name = entry ? entryDisplayName(entry) : '';
      const normalized = normalizeError(error, 'Command.run');
      if (failureFeedback) {
        const feedback = failureFeedback(name, error, blockedBeforeStart);
        return setListStatus(feedback.text, !!feedback.permission);
      }
      return setListStatus(name ? `运行失败：${name}。队列已停止。 ${normalized.message}` : `运行失败：${normalized.message}`);
    }

    async function executeQueue(queue, source) {
      const controller = new Abort();
      const run = activeRun = {
        controller,
        source,
        queue: queue.slice(),
        total: queue.length,
        index: -1,
        current: null,
        canceled: false,
      };
      statusMessage = `准备运行：${entryDisplayName(queue[0])}`;
      statusPermission = false;
      await closeSelector();
      await syncUI();
      let outcome = {status: 'succeeded', completed: 0, total: queue.length};
      let failure = null;

      try {
        for (let index = 0; index < queue.length; index++) {
          if (run.canceled || controller.signal.aborted) {
            outcome = {status: 'canceled', completed: index, total: queue.length};
            break;
          }
          const entry = queue[index];
          let blockedBeforeStart = true;
          let logDir = '';
          try {
            if (entry.kind === 'flow') {
              if (entry.state !== 'ready') {
                const error = new Error(`Flow 当前不可运行：${entryDisplayName(entry)}（${entry.state || 'blocked'}）`);
                error.code = entry.state === 'needs-activation' ? 'needs_activation' : 'flow_blocked';
                throw error;
              }
            } else {
              const info = file.stat(entry.path);
              if (!info || info.type !== 'file') {
                const error = new Error(`自动化条目已不存在：${entryDisplayName(entry)}`);
                error.code = 'FILE_NOT_FOUND';
                throw error;
              }
            }
            run.index = index;
            run.current = entry;
            logDir = nextRunLogDir(entryDisplayName(entry));
            file.ensureDir(logDir);
            await setListStatus(`正在运行 ${index + 1}/${queue.length}：${entryDisplayName(entry)}`);
            await safeToolbarUpdate();
            if (run.canceled || controller.signal.aborted) {
              outcome = {status: 'canceled', completed: index, total: queue.length};
              break;
            }
            logRecord('FLOW_RUNNER_RUN_START', {
              source,
              index: index + 1,
              total: queue.length,
              entry: entryDisplayName(entry),
              entryKey: entry.name,
              entryPath: entry.path,
              logDir,
            });

            const args = entry.kind === 'flow'
              ? ['flow', 'run', entry.installId, '-log-dir', logDir]
              : ['-script', entry.path, '-console-mode', 'script', '-log-dir', logDir];
            blockedBeforeStart = false;
            const result = await command.run(executable, args, {
              cwd: execution.workdir,
              timeout: 0,
              maxOutputBytes: MAX_OUTPUT_BYTES,
              hideWindow: true,
              signal: controller.signal,
            });
            outcome.completed = index + 1;
            logRecord('FLOW_RUNNER_RUN_FINISH', {
              source,
              index: index + 1,
              total: queue.length,
              entry: entryDisplayName(entry),
              entryKey: entry.name,
              status: 'succeeded',
              exitCode: result.exitCode,
              logDir,
            });
          } catch (error) {
            const normalized = normalizeError(error, 'Command.run');
            if (normalized.code === 'CANCELED' || controller.signal.aborted || run.canceled) {
              run.canceled = true;
              outcome = {status: 'canceled', completed: index, total: queue.length};
              logRecord('FLOW_RUNNER_RUN_CANCELED', {
                source,
                index: index + 1,
                total: queue.length,
                entry: entryDisplayName(entry),
                entryKey: entry.name,
                logDir,
              });
              break;
            }
            outcome = {
              status: 'failed', completed: index, total: queue.length,
              failedEntry: entryDisplayName(entry), error: normalized,
            };
            failure = {entry, error, blockedBeforeStart};
            logError(error, 'Command.run', {
              source,
              index: index + 1,
              total: queue.length,
              entry: entryDisplayName(entry),
              entryKey: entry.name,
              logDir,
            });
            break;
          }
        }

        lastOutcome = clone(outcome);
        if (outcome.status === 'succeeded') {
          await setListStatus(`运行完成：${outcome.completed}/${outcome.total} 个流程成功。`);
        } else if (outcome.status === 'canceled') {
          await setListStatus(`已停止；剩余流程不会继续执行。已完成 ${outcome.completed}/${outcome.total}。`);
        } else {
          await setRunFailure(failure.entry, failure.error, failure.blockedBeforeStart);
        }
        return clone(outcome);
      } finally {
        if (activeRun === run) activeRun = null;
      }
    }

    function requestRun(queue, source) {
      notifyLogicalAction('run', source);
      if (runPromise) return runPromise;
      if (pendingDeleteKey) {
        setListStatus('正在确认删除自动化，请先完成或取消该操作。');
        return Promise.resolve({status: 'blocked', completed: 0, total: 0, reason: 'delete-pending'});
      }
      if (loadError) {
        setListStatus(`自动化目录不可用：${loadError.message}`);
        return Promise.resolve({status: 'blocked', completed: 0, total: 0, reason: 'runnable-root-error'});
      }
      if (!configValid) {
        const error = new Error('排序配置无效；请先在流程列表中恢复默认排序或重新排序');
        error.code = 'INVALID_CONFIG';
        setListStatus(error.message);
        return Promise.reject(error);
      }
      const normalizedQueue = Array.isArray(queue) ? queue.filter(Boolean) : [];
      if (!normalizedQueue.length) {
        setListStatus(entries.length ? '请先勾选至少一个流程。' : '');
        lastOutcome = {status: 'empty', completed: 0, total: 0};
        return Promise.resolve(clone(lastOutcome));
      }
      const pending = executeQueue(normalizedQueue, source)
        .catch(error => {
          const normalized = logError(error, 'FlowRunner.executeQueue', {source});
          const outcome = {status: 'failed', completed: 0, total: normalizedQueue.length, error: normalized};
          lastOutcome = clone(outcome);
          return setRunFailure(null, error, false).then(() => outcome);
        })
        .finally(async () => {
          try {
            await syncUI();
          } finally {
            if (runPromise === pending) runPromise = null;
          }
        });
      runPromise = pending;
      return runPromise;
    }

    async function stopRun(source) {
      notifyLogicalAction('stop', source);
      if (!activeRun) return false;
      activeRun.canceled = true;
      activeRun.controller.abort('flow runner stopped by user');
      await setListStatus('正在停止当前流程；剩余队列已取消…');
      await safeToolbarUpdate();
      return true;
    }

    async function moveEntry(index, delta) {
      if (runPromise || pendingDeleteKey || loadError) return false;
      const target = index + delta;
      if (index < 0 || index >= entries.length || target < 0 || target >= entries.length) return false;
      if (listWindow) await captureSelection(listWindow);
      const next = entries.slice();
      const item = next.splice(index, 1)[0];
      next.splice(target, 0, item);
      entries = next;
      await saveCurrentOrder();
      statusMessage = `已调整顺序；第一项 = ${entries[0] ? entryDisplayName(entries[0]) : '暂无流程'}`;
      await syncUI();
      return true;
    }

    async function restoreDefaultOrder() {
      if (runPromise || pendingDeleteKey) return false;
      const oldOrder = entries.map(entry => entry.name);
      const oldCurrent = selectedEntryKey;
      loading = true;
      await loadAllEntries();
      loading = false;
      const names = entries.map(entry => entry.name);
      selectedEntryKey = reconcileCurrentAfterRefresh(oldOrder, names, oldCurrent);
      await saveCurrentOrder();
      const current = selectedEntry();
      statusMessage = entries.length ? `已恢复默认排序；当前流程 = ${current ? entryDisplayName(current) : '暂无流程'}`
        : '已恢复默认排序。';
      await ensureListCapacity();
      await syncUI();
      return true;
    }

    async function ensureListCapacity() {
      if (!listWindow || entries.length <= listRowCapacity) return false;
      const previous = listWindow;
      const visible = await previous.getState().then(state => state.visible, () => false);
      if (listWindow !== previous) return false;
      listRowCapacity = Math.max(entries.length, listRowCapacity * 2);
      listVisible = listVisible && visible;
      listWindow = null;
      try { await previous.close(); } catch (_) {}
      if (listVisible) await openList(statusMessage);
      else await prepareList();
      return true;
    }

    async function rescan() {
      if (runPromise || pendingDeleteKey) return false;
      if (listWindow) await captureSelection(listWindow);
      const oldOrder = entries.map(entry => entry.name);
      const oldCurrent = selectedEntryKey;
      loading = true;
      loadError = null;
      statusMessage = '正在重新扫描自动化目录…';
      await syncUI();
      if (flowCatalogEnabled) await loadAllEntries();
      else loadEntries();
      loading = false;
      if (!loadError) {
        selectedEntryKey = reconcileCurrentAfterRefresh(oldOrder, entries.map(entry => entry.name), oldCurrent);
      }
      statusMessage = loadError
        ? `重新扫描失败：${loadError.message}`
        : flowCatalogError
          ? `已扫描自动化目录，但 Flow Catalog 不可用：${flowCatalogError.message}`
        : !configValid
          ? `重新扫描完成，但 ${CONFIG_FILE} 仍无效。`
        : entries.length
            ? `已重新扫描；当前流程 = ${entryDisplayName(selectedEntry())}`
            : '已刷新目录。';
      const rebuilt = await ensureListCapacity();
      if (!rebuilt) await syncUI();
      return !loadError;
    }

    async function openRunnableDirectory() {
      if (runPromise || pendingDeleteKey) return null;
      ensureManagedRoot();
      if (platform === 'windows') {
        return command.run('explorer.exe', [root], {cwd: execution.workdir, timeout: 10000, maxOutputBytes: MAX_OUTPUT_BYTES, hideWindow: true});
      }
      if (platform === 'darwin') {
        return command.run('/usr/bin/open', [root], {cwd: execution.workdir, timeout: 10000, maxOutputBytes: MAX_OUTPUT_BYTES, hideWindow: true});
      }
      return command.run('xdg-open', [root], {cwd: execution.workdir, timeout: 10000, maxOutputBytes: MAX_OUTPUT_BYTES, hideWindow: true});
    }

    async function removeAutomation(index) {
      if (runPromise || activeRun || pendingDeleteKey || loadError) return false;
      const entry = entries[index];
      if (!entry) return false;
      if (!dialog || typeof dialog.confirm !== 'function') {
        throw new Error('删除自动化需要 Dialog.confirm()');
      }

      const entryKey = entry.name;
      const displayName = entryDisplayName(entry);
      const oldOrder = entries.map(item => item.name);
      const oldCurrent = selectedEntryKey;
      pendingDeleteKey = entryKey;
      await syncUI();
      try {
        const isFlow = entry.kind === 'flow';
        const accepted = await dialog.confirm({
          title: isFlow ? '卸载自动化' : '删除自动化',
          message: isFlow
            ? `将从 Flow Runner 卸载“${displayName}”。\n\n该 Flow 的独立业务数据将保留；此操作不会运行自动化。`
            : `将永久删除自动化“${displayName}”及其文件：\n${entry.path}\n\n此操作不能撤销。`,
          level: 'warning',
          confirmText: isFlow ? '卸载' : '永久删除',
          cancelText: '取消',
          defaultAction: 'cancel',
        });
        if (!accepted) return false;
        if (runPromise || activeRun) return false;

        const latest = entries.find(item => item.name === entryKey);
        if (!latest || latest.kind !== entry.kind || latest.path !== entry.path) {
          throw new Error('自动化列表已变化，请刷新后重试');
        }

        if (isFlow) {
          const result = await command.run(executable, ['flow', 'uninstall', latest.installId], {
            cwd: execution.workdir,
            timeout: 30000,
            maxOutputBytes: MAX_OUTPUT_BYTES,
            hideWindow: true,
          });
          decodeCommandJSON(result, 'flow uninstall');
        } else {
          const info = file.stat(latest.path);
          if (!info || info.type !== 'file') throw new Error(`自动化文件已不存在：${latest.path}`);
          file.remove(latest.path);
          if (file.stat(latest.path) !== null) throw new Error(`删除后自动化文件仍然存在：${latest.path}`);
        }

        entries = entries.filter(item => item.name !== entryKey);
        selectedEntryKeys.delete(entryKey);
        selectedEntryKey = reconcileCurrentAfterRefresh(oldOrder, entries.map(item => item.name), oldCurrent);
        await saveCurrentOrder();
        statusMessage = isFlow
          ? `已卸载自动化：${displayName}（已保留独立业务数据）`
          : `已删除自动化：${displayName}`;
        logRecord(isFlow ? 'FLOW_RUNNER_FLOW_UNINSTALLED' : 'FLOW_RUNNER_ENTRY_DELETED', {
          entry: displayName,
          entryKey,
          entryPath: entry.path,
        });
        return true;
      } finally {
        if (pendingDeleteKey === entryKey) pendingDeleteKey = null;
        await syncUI();
      }
    }

    function bind(window, controlId, action) {
      window.control(controlId).on('click', async () => {
        try {
          return await action();
        } catch (error) {
          const normalized = logError(error, `FlowRunner.${controlId}`);
          await setListStatus(`${controlId} 失败：${normalized.message}`);
          return null;
        }
      });
    }

    async function closeSelector() {
      const previous = selectorWindow;
      selectorVisible = false;
      selectorWindow = null;
      if (previous) {
        try { await previous.close(); } catch (_) {}
      }
      await safeToolbarUpdate();
    }

    async function selectEntryByKey(key) {
      if (runPromise || activeRun) return false;
      const entry = entries.find(item => item.name === key);
      if (!entry) return false;
      selectedEntryKey = entry.name;
      await setListStatus(`当前流程：${entryDisplayName(entry)}`);
      await closeSelector();
      await safeToolbarUpdate();
      return true;
    }

    async function bindSelectorWindow(window) {
      const names = entries.map(entry => entry.name);
      for (let index = 0; index < names.length; index++) {
        bind(window, `compactEntry${index}`, () => selectEntryByKey(names[index]));
      }
      bind(window, 'compactManage', async () => {
        await closeSelector();
        return openList();
      });
      window.on('close', () => {
        if (selectorWindow === window) {
          selectorWindow = null;
          selectorVisible = false;
        }
        void safeToolbarUpdate();
      });
    }

    async function prepareSelector() {
      if (closed || runPromise || activeRun) return null;
      if (selectorWindow) return selectorWindow;
      if (selectorCreating) return selectorCreating;
      const task = (async () => {
        const window = await ui.createWindow({
          id: `flowRunnerSelector${++selectorSequence}`,
          kind: 'normal',
          title: '选择流程',
          position: {
            mode: 'anchor',
            size: {width: 310, height: 308},
            horizontal: 'right',
            vertical: 'bottom',
            margin: 72,
            display: 'active',
          },
          alwaysOnTop: true,
          draggable: false,
          theme: 'dark',
          content: {html: buildCompactSelectorHTML(entries, selectedEntryKey), css: COMPACT_SELECTOR_CSS},
        });
        if (closed || runPromise || activeRun) {
          try { await window.close(); } catch (_) {}
          return null;
        }
        selectorWindow = window;
        await bindSelectorWindow(window);
        return window;
      })();
      selectorCreating = task;
      try {
        return await task;
      } finally {
        if (selectorCreating === task) selectorCreating = null;
      }
    }

    async function openSelector() {
      const window = await prepareSelector();
      if (!window) return null;
      try {
        await window.show();
        selectorVisible = true;
        await safeToolbarUpdate();
        return window;
      } catch (error) {
        selectorVisible = false;
        throw error;
      }
    }

    async function toggleSelector() {
      if (runPromise || activeRun) return null;
      if (selectorVisible || selectorWindow) {
        await closeSelector();
        return null;
      }
      return openSelector();
    }

    async function bindListWindow(window) {
      if (openRuntimeLog) {
        bind(window, 'openRuntimeLog', () => openRuntimeLog(async () => {
          // The log may finish after the user closes the manager.
          if (closed || listWindow !== window) return;
          const current = await window.getState();
          if (current.visible && !closed && listWindow === window) await window.show();
        }));
      }
      if (openPermissions) bind(window, 'openSystemPermissions', openPermissions);
      bind(window, 'runSelected', async () => {
        await captureSelection(window);
        const queue = entries.filter(entry => selectedEntryKeys.has(entry.name));
        return requestRun(queue, 'selected');
      });
      bind(window, 'stopRun', () => stopRun('list'));
      bind(window, 'openDirectory', openRunnableDirectory);
      bind(window, 'emptyOpenDirectory', openRunnableDirectory);
      bind(window, 'refresh', rescan);
      bind(window, 'emptyRefresh', rescan);
      bind(window, 'errorRefresh', rescan);
      bind(window, 'restoreOrder', restoreDefaultOrder);
      bind(window, 'closeList', closeList);

      for (let index = 0; index < listRowCapacity; index++) {
        bind(window, `run${index}`, () => {
          const entry = entries[index];
          return entry ? requestRun([entry], 'row') : requestRun([], 'row');
        });
        bind(window, `up${index}`, () => moveEntry(index, -1));
        bind(window, `down${index}`, () => moveEntry(index, 1));
        bind(window, `delete${index}`, () => removeAutomation(index));
        window.control(`select${index}`).on('change', async () => {
          try {
            const entry = entries[index];
            if (!entry) return;
            const state = await window.control(`select${index}`).getState();
            if (state.checked) selectedEntryKeys.add(entry.name);
            else selectedEntryKeys.delete(entry.name);
            await queueUIUpdate(() => updateRunControls(!!activeRun || !!pendingDeleteKey));
          } catch (_) {}
        });
      }

      window.on('close', () => {
        // A hidden list stays mounted. A native close retires the handle,
        // even when the footer's Close action normally hides the list.
        if (listWindow !== window) return;
        listVisible = false;
        listWindow = null;
        void safeToolbarUpdate();
      });
    }

    async function prepareList(message) {
      if (closed) return null;
      if (message) statusMessage = String(message);
      if (listWindow) return listWindow;
      if (listCreating) return listCreating;

      listRowCapacity = Math.max(listRowCapacity, entries.length, MIN_LIST_ROW_CAPACITY);
      const task = (async () => {
        const initialRowCount = entries.length;
        const window = await ui.createWindow({
          id: `flowRunnerList${++listSequence}`,
          kind: 'normal',
          title: 'OpenDesk — 自动化',
          position: {
            mode: 'anchor',
            size: {width: 840, height: 520},
            horizontal: 'center',
            vertical: 'center',
            margin: 0,
            display: 'active',
          },
          alwaysOnTop: false,
          draggable: true,
          theme: 'dark',
          content: {html: buildListHTML(entries, listState()), css: LIST_CSS},
        });
        if (closed) {
          try { await window.close(); } catch (_) {}
          return null;
        }
        listWindow = window;
        renderedRowCount = initialRowCount;
        await bindListWindow(window);
        await syncUI();
        return window;
      })();
      listCreating = task;
      try {
        return await task;
      } finally {
        if (listCreating === task) listCreating = null;
      }
    }

    async function openList(message) {
      await closeSelector();
      const window = await prepareList(message);
      if (!window) return null;
      try {
        await window.show();
        listVisible = true;
        await syncUI();
        return window;
      } catch (error) {
        listVisible = false;
        throw error;
      }
    }

    async function closeList() {
      const previous = listWindow;
      listVisible = false;
      if (previous) {
        try {
          if (hideListOnClose) await previous.hide();
          else await previous.close();
        } catch (_) {}
      }
      if (!hideListOnClose) {
        listWindow = null;
      }
      await safeToolbarUpdate();
    }

    toolbar.addButton('run', '运行', 'play.fill', () => {
      const entry = selectedEntry();
      return requestRun(entry ? [entry] : [], 'toolbar');
    });
    toolbar.addButton('stop', '停止', 'stop.fill', () => stopRun('toolbar'));
    toolbar.addLabel('entry', '暂无流程', {
      width: 168,
      alignment: 'center',
      verticalAlignment: 'center',
      tone: 'secondary',
    });
    toolbar.addButton('list', '流程列表', 'list.bullet', toggleSelector);

    toolbar.on('close', () => {
      closed = true;
      if (activeRun) {
        activeRun.canceled = true;
        activeRun.controller.abort('flow runner window closed');
      }
      void closeSelector();
      void closeList();
    });
    toolbar.onError(error => logError(error, 'FloatingWindow'));

    async function run() {
      loading = true;
      if (flowCatalogEnabled) await loadAllEntries();
      else loadEntries();
      loading = false;
      const shown = await toolbar.show();
      if (openListOnStart) await openList();
      const rebuilt = await ensureListCapacity();
      if (!rebuilt) await syncUI();
      logRecord('FLOW_RUNNER_READY', {
        windowId: toolbar.id,
        bounds: shown && shown.bounds ? shown.bounds : null,
        runnableRoot: root,
        configFile,
        entryCount: entries.length,
        defaultEntry: entries.length ? entries[0].name : null,
        selectedEntry: selectedEntryKey,
        configValid,
        viewState: viewState(),
        loadError,
      });
      await toolbar.waitUntilClosed();
      closed = true;
      if (activeRun) {
        activeRun.canceled = true;
        activeRun.controller.abort('flow runner closed');
      }
      await closeSelector();
      if (closeListOnFlowRunnerExit && listWindow) {
        const previous = listWindow;
        listWindow = null;
        listVisible = false;
        try { await previous.close(); } catch (_) {}
      } else {
        await closeList();
      }
      if (runPromise) {
        try { await runPromise; } catch (_) {}
      }
    }

    return Object.freeze({
      run,
      prepareList,
      openList,
      openSelector,
      closeSelector,
      toggleSelector,
      selectEntry: selectEntryByKey,
      rescan,
      stopRun,
      restoreDefaultOrder,
      removeAutomation,
      requestRun,
      entries: () => clone(entries),
      state: () => ({
        runnableRoot: root,
        configFile,
        managedRunnableRoot,
        configValid,
        configError,
        loading,
        loadError: clone(loadError),
        flowCatalogError: clone(flowCatalogError),
        viewState: viewState(),
        entryCount: entries.length,
        selectedEntryKey,
        selectedEntryKeys: Array.from(selectedEntryKeys),
        pendingDeleteKey,
        selectorPrepared: !!selectorWindow,
        selectorVisible,
        listPrepared: !!listWindow,
        listVisible,
        running: !!runPromise,
        lastOutcome: clone(lastOutcome),
        activeRun: activeRun ? {
          source: activeRun.source,
          total: activeRun.total,
          index: activeRun.index,
          current: activeRun.current ? activeRun.current.name : null,
          currentDisplayName: activeRun.current ? entryDisplayName(activeRun.current) : null,
          canceled: activeRun.canceled,
        } : null,
      }),
    });
  }

  global.OpenDeskFlowRunner = Object.freeze({
    createApp,
    validateOrderConfig,
    reconcileOrder,
    resolveSelectedEntryKey,
    reconcileCurrentAfterRefresh,
    isDirectJavaScriptName,
    deriveViewState,
    buildCompactSelectorHTML,
    buildListHTML,
  });
})(globalThis);
