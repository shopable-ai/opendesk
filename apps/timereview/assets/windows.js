'use strict';

// Both local observations and imported days use the same read-only viewer.
// Account data and the delivery queue are never used as report history.
globalThis.TimeReviewWindows = async ({app, caps, dataRoot, tray}) => {
  const preferences = dataRoot && /^[A-Za-z]:[\\/]/.test(dataRoot) && path.isAbsolute(dataRoot) &&
    File.join(dataRoot, 'timereview', 'windows-preferences.json');
  let locale = 'zh-CN', feedback = '', panel, closing = false, rendered = false;
  let report = {status: 'idle'};
  let activity, timer, trackingStatus = 'ready', scoped = false, target = '';
  let lastProgress;
  let pending = Promise.resolve();
  const text = key => tray.catalogFor(locale)[key].text;
  const update = (id, patch) => panel.control(id).update(patch);
  const tracking = () => Boolean(activity && !activity.controller.signal.aborted);
  const menu = (messageKey = tracking() ? (scoped ? 'tracking.scoped' : 'tracking.running') : 'tracking.' + trackingStatus) =>
    tray.render({localViewer: true, languageMode: 'manual', locale, messageKey, tracking: tracking()});

  function enqueue(work) {
    if (closing) return;
    pending = pending.then(() => work()).catch(async () => {
      rendered = false;
      if (closing) return;
      try { await menu('viewer.windowFailed'); } catch (_) { /* Try native feedback independently. */ }
      try { await ui.toast(text('viewer.windowFailed')); } catch (_) { /* The UI host may be unavailable. */ }
    });
    return pending;
  }

  function parseDay(response) {
    const list = response?.data?.list;
    if (![0, 1000].includes(response?.code) || !Array.isArray(list)) return {status: 'invalidFormat'};
    if (!list.length) return {status: 'empty'};
    const date = list[0]?.createTime;
    if (typeof date !== 'string') return {status: 'invalidFormat'};
    const day = date.slice(0, 10);
    const calendar = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return {status: 'invalidFormat'};
    const rows = [];
    let length = 0, totalSeconds = 0;
    for (const row of list) {
      if (row?.userId !== list[0].userId || typeof row?.createTime !== 'string' ||
          !/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?$/.test(row.createTime) ||
          row.createTime.slice(0, 10) !== day || typeof row.name !== 'string' || !row.name.trim() ||
          /[\x00-\x1f\x7f\u2028\u2029]/.test(row.name)) return {status: 'invalidFormat'};
      // Keep escaped control text and its native readback below the UI frame limit.
      const seconds = row.durationSeconds;
      const timed = Number.isInteger(seconds) && seconds >= 0 && seconds < 86400;
      // Older imports may lack durations. Never present a partial sum as the day total.
      if (!timed) totalSeconds = null;
      else if (totalSeconds !== null) totalSeconds += seconds;
      const duration = timed ? '    · ' + seconds + ' s' : '';
      length += row.name.length + 13 + duration.length;
      if (length > 1000000) return {status: 'invalidFormat'};
      rows.push(row.createTime.slice(11, 19) + '    ' + row.name.trim() + duration);
    }
    return {status: 'count', day, totalSeconds, count: rows.length, rows: rows.join('\n')};
  }

  async function renderReport() {
    let summary = text('viewer.' + report.status);
    if (report.status === 'count') {
      summary = summary.replace('{date}', report.day).replace('{count}', String(report.count));
      if (report.totalSeconds !== null) summary += '  ·  ' + text('viewer.total').replace('{seconds}', String(report.totalSeconds));
    }
    const rows = report.status === 'idle' ? text('viewer.instructions') : report.rows || '';
    await update('rows', {text: rows});
    await update('summary', {text: summary});
  }

  async function readReport() {
    const input = (await panel.control('reportPath').getState()).value.trim().replace(/^"(.*)"$/, '$1');
    // Accept Explorer's Copy as path. Avoid UNC, device names and alternate streams.
    if (!/^[A-Za-z]:[\\/][^:<>"|?*\x00-\x1f]+\.json$/i.test(input) ||
        /[\\/](?:con|aux|prn|nul|com[1-9]|lpt[1-9])(?:\.|[\\/])/i.test(input)) {
      report = {status: 'invalidPath'};
      return renderReport();
    }
    await update('readReport', {disabled: true});
    try {
      report = {status: 'loading'};
      await renderReport();
      try {
        report = parseDay(await File.readJSON(input, {maxBytes: 4 * 1024 * 1024}));
        report.path = input;
      } catch (error) {
        report = {status: error.code === 'JSON_PARSE_FAILED' ? 'invalidFormat' : 'readFailed'};
      }
      if (report.status === 'count') await clearSaveNotice();
      await renderReport();
    } finally {
      await update('readReport', {disabled: false});
    }
  }

  async function clearSaveNotice() {
    if (!['saved', 'verifyFailed'].includes(trackingStatus)) return;
    trackingStatus = 'ready';
    await showProgress();
    try { await menu(); } catch (_) { feedback = 'viewer.menuFailed'; }
  }

  async function renderTracking() {
    if (!panel) return;
    const retry = trackingStatus === 'writeFailed';
    await update('onlyWindow', {checked: scoped, disabled: Boolean(activity)});
    await update('windowTarget', {disabled: !scoped || Boolean(activity)});
    await update('startTracking', {text: text('tracking.start'), disabled: Boolean(activity)});
    await update('stopTracking', {text: text(retry ? 'tracking.retry' : 'tracking.stop'), disabled: !activity});
    await update('discardTracking', {text: text('tracking.discard'), visible: retry, disabled: !retry});
    await showProgress();
  }

  async function showProgress() {
    const message = text('tracking.' + trackingStatus).replace('{count}', String(activity?.count || 0));
    if (panel && message !== lastProgress) {
      await update('trackingStatus', {text: message});
      lastProgress = message;
    }
  }

  function cancelSample() {
    clearTimeout(timer);
    activity?.controller.abort();
  }

  async function finish(reason) {
    if (!activity) return;
    cancelSample();
    trackingStatus = reason || (activity.count ? 'saved' : 'empty');
    if (activity.count) {
      let saved;
      try {
        saved = activity.save();
      } catch (_) {
        trackingStatus = 'writeFailed'; // Retain the stopped session for an explicit retry.
      }
      if (saved) {
        activity = undefined;
        try {
          const disk = await File.readJSON(saved.file, {maxBytes: 4 * 1024 * 1024});
          report = parseDay(disk);
          if (report.status !== 'count' || JSON.stringify(disk) !== saved.json) throw Error('Readback mismatch');
        } catch (_) {
          trackingStatus = 'verifyFailed';
          report = {status: 'readFailed'};
        }
        report.path = saved.file;
      }
    } else activity = undefined;
    try { await menu(); } catch (_) { feedback = 'viewer.menuFailed'; }
    if (panel && !closing) {
      await renderTracking();
      if (report.path) await update('reportPath', {value: report.path});
      await renderReport();
    }
  }

  // Stop immediately, including a command already in flight. The queued part
  // only publishes completed observations, never results delivered after stop.
  function stopTracking() {
    const current = activity;
    if (!current || closing) return;
    cancelSample();
    return enqueue(() => current === activity && finish());
  }

  async function observe(current) {
    if (closing || current !== activity || !tracking()) return;
    let state;
    try { state = await current.sample(); }
    catch (_) { state = 'failed'; }
    if (!tracking() || closing) return;
    if (['failed', 'midnight', 'limit', 'stale'].includes(state)) return finish(state);
    trackingStatus = state === 'outside' && scoped ? 'waiting' : state;
    timer = setTimeout(() => enqueue(() => observe(current)), TimeReviewActivity.interval);
    await showProgress();
  }

  async function startTracking() {
    if (activity || closing) return;
    const only = (await panel.control('onlyWindow').getState()).checked;
    const input = (await panel.control('windowTarget').getState()).value;
    if (typeof only !== 'boolean' || only !== scoped || (only ? !TimeReviewActivity.validTarget(input) : input)) {
      trackingStatus = 'invalid';
      return showProgress();
    }
    if (!preferences) {
      trackingStatus = 'noFolder';
      return showProgress();
    }
    if (closing) return;
    target = only ? input : '';
    const current = TimeReviewActivity.create(dataRoot, only ? target : null);
    activity = current;
    trackingStatus = only ? 'scoped' : 'running';
    // Require a working notification and stop action before sampling while hidden.
    try {
      await menu();
      await renderTracking();
    } catch (_) { return finish('failed'); }
    await observe(current);
  }

  async function changeLanguage(next) {
    if (next !== 'zh-CN' && next !== 'en') return;
    try {
      if (!preferences) throw Error('Missing data directory');
      await File.writeJSON(preferences, {locale: next});
      locale = next;
      feedback = 'viewer.saved';
    } catch (error) {
      if (error.committed) locale = next;
      feedback = error.committed ? 'viewer.saved' : 'language.saveFailed';
    }
    await open(true);
  }

  function bind() {
    panel.control('onlyWindow').on('change', event => enqueue(async () => {
      if (activity || typeof event.checked !== 'boolean') return;
      scoped = event.checked;
      target = '';
      await update('windowTarget', {disabled: !scoped, value: ''});
    }));
    panel.control('startTracking').on('click', () => enqueue(startTracking));
    panel.control('stopTracking').on('click', stopTracking);
    panel.control('discardTracking').on('click', () => enqueue(async () => {
      if (trackingStatus !== 'writeFailed') return;
      activity = undefined;
      trackingStatus = 'ready';
      await renderTracking();
      await menu();
    }));
    panel.control('reportPath').on('input', () => {
      if (report.status === 'idle') return;
      return enqueue(async () => {
        report = {status: 'idle'};
        await clearSaveNotice();
        await renderReport();
      });
    });
    panel.control('readReport').on('click', () => enqueue(readReport));
    panel.control('clearReport').on('click', () => enqueue(async () => {
      report = {status: 'idle'};
      await clearSaveNotice();
      await update('reportPath', {value: ''});
      await renderReport();
    }));
    panel.control('language').on('change', event => enqueue(() => changeLanguage(event.value)));
  }

  async function open(refresh = false) {
    // Re-show without replacing the report or disturbing the user's selection.
    if (closing) return;
    if (rendered && !refresh) return panel.show();
    try {
      await menu();
      if (feedback === 'viewer.menuFailed') feedback = '';
    } catch (_) { feedback = 'viewer.menuFailed'; }
    if (closing) return;
    if (!panel) {
      panel = await ui.createWindow({
        id: caps.mainWindowId, title: 'TimeReview', kind: 'normal', alwaysOnTop: false, theme: 'system',
        position: {mode: 'anchor', size: {width: 620, height: 590}, horizontal: 'center', vertical: 'center', display: 'active'},
        content: {file: 'assets/report.html'},
      });
      const current = panel;
      lastProgress = undefined;
      current.on('close', () => {
        // A terminal native close invalidates the handle. A normal hide keeps it.
        if (panel !== current) return;
        panel = undefined;
        rendered = false;
      });
      if (report.path) await update('reportPath', {value: report.path});
      await update('windowTarget', {value: target});
      bind();
    }
    const labels = {heading: 'viewer.report', scope: 'viewer.scope', languageLabel: 'tray.menu.language',
      pathLabel: 'viewer.path', readReport: 'viewer.open', clearReport: 'viewer.clear',
      windowLabel: 'tracking.only', hint: 'viewer.hideHint'};
    await Promise.all(Object.entries(labels).map(([id, key]) => update(id, {text: text(key)})));
    await update('language', {value: locale});
    await update('feedback', {text: feedback ? text(feedback) : ''});
    await renderTracking();
    await renderReport();
    if (!closing) {
      await panel.show();
      rendered = feedback !== 'viewer.menuFailed';
    }
  }

  // Register before awaiting preferences or creating the window. A second launch
  // during either operation must reuse the same handle and preserve its input.
  app.onAction(async ({id}) => {
    if (closing) return;
    if (id === 'app.quit-requested' || id === 'timereview.quit') {
      closing = true;
      cancelSample();
      await pending;
      if (activity && trackingStatus !== 'writeFailed') await finish();
      if (activity) {
        closing = false;
        return enqueue(() => open(true));
      }
      return app.quit();
    }
    if (id === 'timereview.pause' && tracking()) return stopTracking();
    if (id === 'opendesk.open' || id === 'timereview.report') return enqueue(open);
    if (id === 'timereview.language.zh') return enqueue(() => changeLanguage('zh-CN'));
    if (id === 'timereview.language.en') return enqueue(() => changeLanguage('en'));
  }, {guardQuit: true});
  await enqueue(async () => {
    try {
      if (!preferences) throw Error('Missing data directory');
      const saved = await File.readJSON(preferences, {defaultValue: {locale}, maxBytes: 4096});
      if (saved?.locale !== 'zh-CN' && saved?.locale !== 'en') throw Error('Invalid language');
      locale = saved.locale;
    } catch (_) { feedback = 'viewer.loadFailed'; }
    await open();
  });
};
