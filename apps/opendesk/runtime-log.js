(function installOpenDeskRuntimeLog(global) {
  'use strict';

  const file = global.File;
  const command = global.Command;
  const system = global.System;
  const runtimeUI = global.ui;
  const logger = global.console;
  const productPaths = global.OpenDeskProductPaths;
  const RUN_LOG_ROOT = ['.runtime', 'flow-runner', 'runs'];
  // Read-only migration support for runs written by Script Runner. New runs
  // are always written beneath RUN_LOG_ROOT.
  const LEGACY_RUN_LOG_ROOT = ['.runtime', 'examples', 'custom-ui', 'script-runner-simple', 'runs'];
  const MAX_TAIL_CHARS = 128 * 1024;
  const MAX_DIRECT_READ_BYTES = 512 * 1024;

  if (!file || typeof file.join !== 'function' || typeof file.stat !== 'function'
    || typeof file.listDir !== 'function' || typeof file.read !== 'function') {
    throw new Error('OpenDesk Runtime Log requires File join/stat/listDir/read');
  }
  if (!runtimeUI || typeof runtimeUI.createWindow !== 'function') {
    throw new Error('OpenDesk Runtime Log requires ui.createWindow()');
  }
  if (!productPaths || !productPaths.appDataRoot) {
    throw new Error('OpenDesk Runtime Log requires OpenDeskProductPaths.appDataRoot');
  }

  function basename(path) {
    const parts = String(path || '').split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  }

  function automationNameFromSource(source) {
    const value = String(source || '');
    const schedulerFile = value.match(/^scheduler:file:(.+)$/);
    if (schedulerFile) return basename(schedulerFile[1]);
    const schedulerInline = value.match(/^scheduler:inline:(.+)$/);
    if (schedulerInline) return schedulerInline[1];
    return basename(value.replace(/^file:/, ''));
  }

  function readSummary(path, failures) {
    try {
      const info = file.stat(path);
      if (!info || info.type !== 'file') return null;
      const value = JSON.parse(String(file.read(path)));
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Expected a JSON object');
      }
      return value;
    } catch (error) {
      if (failures) failures.push({artifact: basename(path), detail: String(error && error.message || error)});
      return null;
    }
  }

  function compactJSON(value) {
    if (!value) return '';
    try { return JSON.stringify(value, null, 2); } catch (_) { return String(value); }
  }

  function runRoot() {
    return file.join.apply(file, [productPaths.appDataRoot].concat(RUN_LOG_ROOT));
  }

  function legacyRunRoot() {
    return file.join.apply(file, [productPaths.appDataRoot].concat(LEGACY_RUN_LOG_ROOT));
  }

  function latestRunDirectory() {
    const candidates = [runRoot(), legacyRunRoot()]
      .filter((root, index, roots) => roots.indexOf(root) === index)
      .flatMap(root => {
        const rootInfo = file.stat(root);
        if (!rootInfo || rootInfo.type !== 'directory') return [];
        return file.listDir(root)
          .filter(name => {
            const info = file.stat(file.join(root, name));
            return info && info.type === 'directory';
          })
          .map(name => {
            const directory = file.join(root, name);
            const info = file.stat(directory) || {};
            const summary = readSummary(file.join(directory, 'summary.json')) || {};
            const agentSummary = readSummary(file.join(directory, 'agent_summary.json')) || {};
            const timestamp = Date.parse(summary.started_at || agentSummary.startedAt || info.modifiedAt || '') || 0;
            return {directory, name, timestamp};
          });
      })
      .sort((left, right) => right.timestamp - left.timestamp || right.name.localeCompare(left.name));
    return candidates.length ? candidates[0].directory : '';
  }

  async function readTail(path, failures) {
    try {
      const info = file.stat(path);
      if (!info || info.type !== 'file') return '';
      const size = Number(info.size || 0);
      if (!size || size <= MAX_DIRECT_READ_BYTES || !command || typeof command.run !== 'function') {
        return String(file.read(path)).slice(-MAX_TAIL_CHARS);
      }

      const platform = system && typeof system.getPlatformInfo === 'function'
        ? system.getPlatformInfo().os
        : '';
      let result;
      if (platform === 'windows') {
        const quoted = String(path).replace(/'/g, "''");
        result = await command.run('powershell.exe', [
          '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
          `Get-Content -LiteralPath '${quoted}' -Tail 4000 -ErrorAction Stop | Out-String -Width 4096`,
        ], {timeout: 10000, maxOutputBytes: MAX_TAIL_CHARS * 2, hideWindow: true});
      } else {
        result = await command.run('/usr/bin/tail', ['-c', String(MAX_TAIL_CHARS), path], {
          timeout: 10000,
          maxOutputBytes: MAX_TAIL_CHARS * 2,
          hideWindow: true,
        });
      }
      return String(result && result.stdout ? result.stdout : '').slice(-MAX_TAIL_CHARS);
    } catch (error) {
      const detail = String(error && error.stderr || '').trim() || String(error && error.message || error);
      failures.push({artifact: basename(path), detail});
      if (logger && typeof logger.warn === 'function') {
        logger.warn('RUNTIME_LOG_TAIL_FALLBACK=' + JSON.stringify({
          path,
          error: detail,
        }));
      }
      return '';
    }
  }

  function buildHTML() {
    const windows = system?.getPlatformInfo?.().os === 'windows';
    return `<!doctype html><html><head><meta charset="utf-8"></head><body><main>
      <header><div>${windows ? '' : '<strong>运行日志</strong>'}<p id="location" class="subtle">正在定位最近一次自动化…</p></div><div class="actions"><button id="refresh">刷新</button><div class="view"><label for="logView">日志视图</label><select id="logView" aria-label="日志视图"><option value="normal">普通</option><option value="detailed">详细</option></select></div><button id="autoScroll" aria-pressed="true">自动滚动：开</button><button id="openDirectory">打开运行日志根目录</button><button id="close">关闭</button></div></header>
      <section id="executionDetails" aria-label="当前显示的执行" hidden><strong>当前显示的执行</strong><div class="facts"><div><span>自动化</span><strong id="automation">—</strong></div><div><span>Execution ID</span><strong id="executionId">—</strong></div><div><span>状态</span><strong id="runStatus">—</strong></div><div><span>开始</span><strong id="startedAt">—</strong></div><div><span>结束 / 结果</span><strong id="finishedAt">—</strong></div></div></section>
      <p id="notice" class="notice" role="status">尚未加载运行日志。</p>
      <button id="tryRootDirectory" hidden>打开运行日志根目录</button>
      <section id="logPanels" class="logs" hidden>
        <div class="log-panel"><strong id="stdoutLabel">脚本输出</strong><div id="stdoutScroll" class="log-scroll follow-tail" role="region" tabindex="0" aria-labelledby="stdoutLabel"><p id="stdout" class="log-output"></p></div></div>
        <div class="log-panel"><strong id="stderrLabel">错误</strong><div id="stderrScroll" class="log-scroll follow-tail" role="region" tabindex="0" aria-labelledby="stderrLabel"><p id="stderr" class="log-output"></p></div></div>
        <div class="log-panel"><strong id="summaryLabel">摘要</strong><div id="summaryScroll" class="log-scroll follow-tail" role="region" tabindex="0" aria-labelledby="summaryLabel"><p id="summary" class="log-output"></p></div></div>
      </section>
    </main></body></html>`;
  }

  const CSS = `
    html,body{margin:0;padding:0;background:#171717;color:#f4f4f4;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    *{box-sizing:border-box}[hidden]{display:none!important}main{height:100vh;padding:18px;display:flex;flex-direction:column;gap:12px;overflow:auto}
    header{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap}header strong{font-size:22px}.subtle{margin:5px 0 0;color:#aaa;font-size:12px;overflow-wrap:anywhere}
    header #location:only-child{margin:0;line-height:34px}
    .actions,.view{display:flex;gap:8px;flex-wrap:wrap;align-items:center}button,select{border:1px solid #505050;border-radius:7px;background:#303030;color:#f4f4f4;padding:7px 10px;font:inherit}button:hover{background:#3b3b3b;cursor:pointer}
    :focus-visible{outline:2px solid #8eb9ff;outline-offset:2px}.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,9em),1fr));gap:8px;margin-top:6px}.facts div{min-width:0;border:1px solid #343434;border-radius:8px;background:#202020;padding:8px 10px}.facts span{display:block;color:#aaa;font-size:11px;margin-bottom:4px}.facts strong{display:block;overflow-wrap:anywhere}
    .notice{margin:0;padding:8px 10px;border:1px solid #393939;border-radius:7px;background:#202020;color:#cfcfcf;overflow-wrap:anywhere;white-space:pre-wrap}#tryRootDirectory{align-self:flex-start}
    .logs{flex:1;min-height:160px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.log-panel{min-width:0;min-height:0;display:flex;flex-direction:column;border:1px solid #343434;border-radius:9px;background:#1d1d1d}.log-panel>strong{font-size:12px;margin:0;padding:9px 10px;border-bottom:1px solid #333;color:#aaa}
    .log-scroll{flex:1;min-height:0;overflow:auto}.log-scroll:focus-visible{outline-offset:-2px}.follow-tail{display:flex;flex-direction:column-reverse}.follow-tail::before{content:"";flex:1 0 0}.log-output{flex:none;margin:0;padding:10px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;line-height:1.45}
    @media(max-width:640px){.logs{grid-template-columns:1fr;grid-template-rows:repeat(3,minmax(9em,1fr));min-height:30em}}
  `;

  const SCROLL_CONTROLS = ['stdoutScroll', 'stderrScroll', 'summaryScroll'];

  function createRuntimeLog(options) {
    const settings = options || {};
    const flowRunner = settings.flowRunner || null;
    let window = null;
    let opening = null;
    let sequence = 0;
    let selectedDirectory = '';
    let autoScroll = true;
    let detailMode = 'normal';
    let refreshing = null;
    let returnFocus = null;
    let lastError = '';

    async function update(win, id, patch, translate = true) {
      if (!win || window !== win) return;
      try { await win.control(id).update(patch, translate); } catch (_) {}
    }

    function flowRunnerState() {
      try { return flowRunner && typeof flowRunner.state === 'function' ? flowRunner.state() : null; } catch (_) { return null; }
    }

    function resolveRunDirectory(current) {
      const candidate = current && current.latestExecution && current.latestExecution.logDir;
      const info = candidate ? file.stat(candidate) : null;
      if (info && info.type === 'directory' && current.latestExecution.status === 'running') return candidate;
      const discovered = latestRunDirectory();
      if (!info || info.type !== 'directory') return discovered;
      if (!discovered || discovered === candidate) return candidate;
      const latest = current.latestExecution || {};
      const candidateSummary = readSummary(file.join(candidate, 'summary.json')) || {};
      const discoveredSummary = readSummary(file.join(discovered, 'summary.json')) || {};
      const candidateInfo = file.stat(candidate) || {};
      const discoveredInfo = file.stat(discovered) || {};
      const candidateAgent = readSummary(file.join(candidate, 'agent_summary.json')) || {};
      const discoveredAgent = readSummary(file.join(discovered, 'agent_summary.json')) || {};
      const candidateTime = Date.parse(candidateSummary.started_at || candidateAgent.startedAt || latest.startedAt || candidateInfo.modifiedAt || '') || 0;
      const discoveredTime = Date.parse(discoveredSummary.started_at || discoveredAgent.startedAt || discoveredInfo.modifiedAt || '') || 0;
      return discoveredTime > candidateTime ? discovered : candidate;
    }

    async function renderLog(win) {
      const safeUpdate = (id, patch, translate) => update(win, id, patch, translate);
      lastError = '';
      await safeUpdate('refresh', {disabled: true});
      await safeUpdate('tryRootDirectory', {visible: false});
      await safeUpdate('notice', {text: '正在读取最近一次自动化日志…', visible: true});
      try {
        const current = flowRunnerState();
        const directory = resolveRunDirectory(current);
        const latest = current && current.latestExecution;
        const matching = latest && latest.logDir === directory ? latest : {};
        const failures = [];
        const summary = directory && readSummary(file.join(directory, 'summary.json'), failures) || {};
        const agentSummary = directory && readSummary(file.join(directory, 'agent_summary.json'), failures) || {};
        const output = directory ? await readTail(file.join(directory, 'stdout.log'), failures) : '';
        const errorOutput = directory ? await readTail(file.join(directory, 'stderr.log'), failures) : '';
        const events = directory && detailMode === 'detailed' ? await readTail(file.join(directory, 'events.ndjson'), failures) : '';
        if (window !== win) return;
        selectedDirectory = directory;
        lastError = failures.map(({artifact, detail}) => artifact + ' · ' + detail).join('\n');
        const readNotice = lastError ? '运行日志读取失败：' + lastError + '\n请刷新记录或打开所选日志目录。' : '';
        const automationName = basename(matching.entryPath || matching.scriptPath)
          || automationNameFromSource(agentSummary.source || summary.source)
          || basename(summary.script_snapshot_path) || basename(directory);
        const status = summary.status || agentSummary.status || matching.status;
        const labels = {running: '运行中', failed: '失败', succeeded: '成功', timed_out: '已超时', canceled: '已取消'};
        const structuredErrors = [
          summary.error || '',
          Array.isArray(agentSummary.errors) && agentSummary.errors.length ? compactJSON(agentSummary.errors) : '',
        ].filter(Boolean).join('\n\n');
        const summaryText = [
          Object.keys(summary).length ? compactJSON(summary) : '',
          Object.keys(agentSummary).length ? 'Agent summary\n' + compactJSON(agentSummary) : '',
          events ? 'Events tail\n' + events : '',
        ].filter(Boolean).join('\n\n');

        await safeUpdate('location', {text: directory || runRoot()}, false);
        await safeUpdate('automation', {text: automationName || '—'}, false);
        await safeUpdate('executionId', {text: String(summary.execution_id || agentSummary.executionId || matching.executionId || '—')}, false);
        const displayStatus = Object.prototype.hasOwnProperty.call(labels, status) ? labels[status] : '未知';
        await safeUpdate('runStatus', {text: directory ? displayStatus : '—'});
        await safeUpdate('startedAt', {text: String(summary.started_at || agentSummary.startedAt || matching.startedAt || '—')}, false);
        await safeUpdate('finishedAt', {text: String(summary.finished_at || agentSummary.finishedAt || matching.finishedAt || '—')}, false);
        const missingOutput = directory && !failures.some(failure => failure.artifact === 'stdout.log') ? '（无 stdout）' : '';
        const missingErrors = directory && !failures.some(failure => failure.artifact === 'stderr.log') ? '（无 stderr / Errors）' : '';
        await safeUpdate('stdout', {text: output || missingOutput}, !output);
        await safeUpdate('stderr', {text: errorOutput || structuredErrors || missingErrors}, !errorOutput && !structuredErrors);
        await safeUpdate('summary', {text: summaryText || (directory ? '（暂无 summary）' : '')}, !summaryText);
        await safeUpdate('executionDetails', {visible: !!directory});
        await safeUpdate('logPanels', {visible: !!directory});
        await safeUpdate('openDirectory', {text: directory ? '打开所选日志目录' : '打开运行日志根目录'});
        const emptyNotice = !directory ? '暂无执行记录。' : output || errorOutput || summaryText
          ? '' : '该次运行暂无可读取的日志。';
        const notice = [emptyNotice, readNotice].filter(Boolean).join('\n');
        await safeUpdate('notice', {text: notice, visible: !!notice});
      } catch (error) {
        if (window !== win) return;
        lastError = String(error && error.message || error);
        await safeUpdate('notice', {text: '运行日志读取失败：' + lastError, visible: true});
        if (logger && typeof logger.error === 'function') logger.error('RUNTIME_LOG_REFRESH_ERROR=' + lastError);
      } finally {
        await safeUpdate('refresh', {disabled: false});
      }
    }

    async function refresh() {
      if (!window) return state();
      if (refreshing) {
        await refreshing;
        return state();
      }
      const task = renderLog(window);
      refreshing = task;
      try {
        await task;
      } finally {
        if (refreshing === task) refreshing = null;
      }
      return state();
    }

    async function openFolder(target, win, isSelected) {
      try {
        const info = file.stat(target);
        if (!info || info.type !== 'directory') throw new Error('目录不存在或已移动。');
        if (!command || typeof command.run !== 'function') throw new Error('当前无法调用文件管理器。');
        const platform = system && typeof system.getPlatformInfo === 'function' ? system.getPlatformInfo().os : '';
        const executable = platform === 'windows' ? 'explorer.exe' : platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';
        return await command.run(executable, [target], {timeout: 10000, hideWindow: true, emitOutput: false});
      } catch (error) {
        const detail = String(error && error.stderr || '').trim() || String(error && error.message || error);
        const reason = '无法打开日志目录：' + detail;
        const retry = '请检查目录是否存在且当前用户有访问权限，再重试。';
        if (win) {
          const nextStep = isSelected ? '请刷新记录或尝试打开运行日志根目录。' : retry;
          await update(win, 'notice', {text: reason + ' ' + nextStep, visible: true});
          if (isSelected) await update(win, 'tryRootDirectory', {visible: true});
        } else {
          const notify = runtimeUI.toast || runtimeUI.notify;
          if (typeof notify === 'function') {
            try {
              await notify.call(runtimeUI, {message: reason, caption: retry, level: 'error'});
            } catch (_) {}
          }
          throw error;
        }
        return null;
      }
    }

    function openRootDirectory() {
      return openFolder(runRoot());
    }

    async function setDetailMode(mode) {
      detailMode = mode === 'detailed' ? 'detailed' : 'normal';
      const win = window;
      if (win) {
        await update(win, 'logView', {value: detailMode});
        if (refreshing) await refreshing;
        if (window === win) await refresh();
      }
      return state();
    }

    async function syncAutoScroll(win) {
      await update(win, 'autoScroll', {text: autoScroll ? '自动滚动：开' : '自动滚动：关', active: autoScroll});
      for (const id of SCROLL_CONTROLS) {
        await update(win, id, {classes: autoScroll ? ['log-scroll', 'follow-tail'] : ['log-scroll']});
      }
    }

    function bind(win) {
      win.control('refresh').on('click', refresh);
      win.control('logView').on('change', event => setDetailMode(event.value));
      win.control('openDirectory').on('click', () => openFolder(selectedDirectory || runRoot(), win, !!selectedDirectory));
      win.control('tryRootDirectory').on('click', () => openFolder(runRoot(), win, false));
      win.control('autoScroll').on('click', () => {
        autoScroll = !autoScroll;
        return syncAutoScroll(win);
      });
      win.control('close').on('click', () => win.close());
      win.on('close', async () => {
        if (window !== win) return;
        window = null;
        opening = null;
        refreshing = null;
        selectedDirectory = '';
        const restore = returnFocus;
        returnFocus = null;
        if (restore) {
          try { await restore(); } catch (_) {}
        }
      });
    }

    async function open(source, restoreFocus) {
      if (restoreFocus) returnFocus = restoreFocus;
      if (opening) {
        await opening;
        return state();
      }
      const task = (async () => {
        if (!window) {
          const next = await runtimeUI.createWindow({
            id: `runtimeLog${++sequence}`,
            // Logs are a regular, focusable product page.
            kind: 'normal',
            title: '运行日志',
            position: {mode:'anchor',size:{width:1180,height:700},horizontal:'center',vertical:'center',margin:0,display:'active'},
            theme: 'dark',
            alwaysOnTop: false,
            draggable: true,
            content: {html: buildHTML(), css: CSS},
          });
          window = next;
          bind(next);
          await update(next, 'logView', {value: detailMode});
          if (!autoScroll) await syncAutoScroll(next);
        }
        if (!window) return;
        await window.show();
        await refresh();
      })();
      opening = task;
      try {
        await task;
      } catch (error) {
        if (opening === task && !window) returnFocus = null;
        throw error;
      } finally {
        if (opening === task) opening = null;
      }
      return state();
    }

    function state() {
      return Object.freeze({
        open: !!window,
        opening: !!opening,
        loading: !!refreshing,
        autoScroll,
        detailMode,
        selectedDirectory,
        runRoot: runRoot(),
        lastError,
      });
    }

    return Object.freeze({open, openRootDirectory, refresh, setDetailMode, state});
  }

  global.OpenDeskRuntimeLog = Object.freeze({create: createRuntimeLog});
})(globalThis);
