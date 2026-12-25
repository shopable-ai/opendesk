'use strict';

// The App Mode entry evaluates this package-local module once and owns the control loop.
globalThis.TimeReviewTray = (() => {
  const prefix = 'timereview.';
  const labels = {
    login: 'tray.menu.login', logout: 'tray.menu.logout', report: 'tray.menu.openReport',
    pause: 'tray.menu.pauseTracking', autostart: 'tray.menu.startAtLogin',
    'autostart.approval': 'autostart.allow', language: 'tray.menu.language',
    'language.system': 'language.followSystem', 'language.zh': 'language.chinese',
    'language.en': 'language.english', 'language.reload': 'language.reloadSystem',
    account: 'tray.menu.growth', tasks: 'tray.menu.earn', quit: 'tray.menu.quit',
  };
  const commands = {
    login: 'login', logout: 'logout', report: 'dash', 'language.system': 'languageSystem',
    'language.zh': 'languageChinese', 'language.en': 'languageEnglish',
    'language.reload': 'languageReload', account: 'growth', tasks: 'money', quit: 'quit',
  };
  const retryable = new Set(['settings_save_failed', 'registration_failed', 'registration_missing', 'registration_stale']);

  function needsApproval(state) {
    const start = state.startAtLogin;
    return start?.desired && (start.state === 'approval' || start.state === 'systemDisabled');
  }

  function action(id, state) {
    if (typeof id !== 'string' || !id.startsWith(prefix)) return '';
    const item = id.slice(prefix.length);
    if (item === 'pause') {
      if (!state.authenticated || state.restoring) return '';
      return state.paused ? 'resume' : 'pause';
    }
    if (item === 'login' && state.authenticated || item === 'logout' && !state.authenticated) return '';
    if (item === 'language.reload' && state.languageMode === 'manual') return '';
    return Object.hasOwn(commands, item) ? commands[item] : '';
  }

  function presentation(state, catalog) {
    function text(key) {
      return (Object.hasOwn(catalog, key) ? catalog[key] : catalog['common.error']).text;
    }
    const manual = state.languageMode === 'manual';
    const start = state.startAtLogin || {state: 'unsupported'};
    const items = {};
    const statusKey = state.messageKey || (state.restoring && 'login.restoring') ||
      (state.loginPending && 'login.waiting') || (state.fault && 'delivery.failed') ||
      (state.pending > 0 && (state.paused ? 'delivery.paused' : 'delivery.pending'));
    items.status = {label: statusKey ? text(statusKey).replace('{count}', String(state.pending || 0)) : 'TimeReview',
      visible: Boolean(statusKey), enabled: false};
    for (const [item, key] of Object.entries(labels)) {
      items[item] = {label: text(key), visible: true, enabled: true};
    }
    items.login.visible = items.login.enabled = !state.authenticated;
    items.logout.visible = Boolean(state.authenticated);
    items.pause.enabled = Boolean(state.authenticated && !state.restoring);
    if (state.paused) items.pause.label = text('tray.menu.resumeTracking');
    const canRetry = retryable.has(start.errorCode);
    if (start.state !== 'disabled' && start.state !== 'enabled') {
      const startKey = start.state === 'failed' && canRetry ? 'autostart.retryTitle' : 'autostart.' + start.state + 'Title';
      items.autostart.label = text(Object.hasOwn(catalog, startKey) ? startKey : 'autostart.failedTitle');
    }
    items.autostart.enabled = start.state !== 'unsupported' && (start.state !== 'failed' || canRetry);
    items['autostart.approval'].enabled = items['autostart.approval'].visible = Boolean(needsApproval(state));
    const hintKey = start.state === 'failed' && start.errorCode ? 'autostart.error.' + start.errorCode : '';
    items['autostart.hint'] = {label: hintKey ? text(hintKey) : 'TimeReview', visible: Boolean(hintKey), enabled: false};
    const selected = manual ? (state.locale === 'zh-CN' ? 'language.zh' : 'language.en') : 'language.system';
    items[selected].label = '✓ ' + items[selected].label;
    if (start.checked) items.autostart.label = '✓ ' + items.autostart.label;
    items['language.reload'].enabled = !manual;
    if (state.localViewer) {
      // No service, account or system-language detector is running on Windows.
      for (const item of ['login', 'logout', 'pause', 'autostart', 'autostart.approval',
        'autostart.hint', 'language.system', 'language.reload', 'account', 'tasks']) {
        items[item].visible = items[item].enabled = false;
      }
      items.report.label = text('viewer.report');
      if (state.tracking) {
        items.pause = {label: text('tracking.stop'), visible: true, enabled: true};
      }
    }
    const icon = !state.authenticated ? 'tray' : state.paused ? 'tray-stop' : 'tray-normal';
    let tooltip = 'tray.tooltip.signedOut';
    if (state.authenticated) {
      tooltip = state.paused ? 'tray.tooltip.paused' : 'tray.tooltip.tracking';
      if (state.username) tooltip += 'User';
    }
    return {items, icons: {macos: 'assets/' + icon + '.png', windows: 'assets/' + icon + '.ico'},
      tooltip: text(tooltip).replace('{username}', () => state.username || '')};
  }

  function create(app) {
    const catalogs = {};
    const applied = new Map();
    const canUpdateTray = System.getPlatformInfo().os === 'darwin' && typeof app.updateTray === 'function';
    let appliedAppearance = {};
    let pending = Promise.resolve();
    function catalogFor(locale) {
      locale = locale === 'zh-CN' ? 'zh-CN' : 'en';
      if (!catalogs[locale]) catalogs[locale] = JSON.parse(File.read(File.join(Execution.scriptDir, 'assets', 'locales', locale + '.json')));
      return catalogs[locale];
    }
    function approvalDialog(locale) {
      const catalog = catalogFor(locale);
      const text = key => catalog['autostart.' + key].text;
      const title = text('dialogTitle');
      return {
        confirm: {title, message: text('dialogMessage'), confirmText: text('openSettings'),
          cancelText: text('later'), defaultAction: 'cancel'},
        settingsFailed: {title, level: 'warning', message: text('settingsOpenFailed'), okText: text('close')},
      };
    }
    async function apply(state) {
      const view = presentation(state, catalogFor(state.locale));
      if (canUpdateTray) {
        const icon = view.icons.macos;
        const tooltip = view.tooltip;
        const patch = {};
        if (appliedAppearance.icon !== icon) patch.icon = icon;
        if (appliedAppearance.tooltip !== tooltip) patch.tooltip = tooltip;
        if (Object.keys(patch).length) {
          try {
            await app.updateTray(patch);
            appliedAppearance = {icon, tooltip};
          } catch (error) {
            console.warn('TimeReview could not update the menu bar appearance:', error.message);
          }
        }
      }
      for (const [item, patch] of Object.entries(view.items)) {
        const previous = applied.get(item);
        if (previous && previous.label === patch.label && previous.enabled === patch.enabled && previous.visible === patch.visible) continue;
        await app.updateMenuItem(prefix + item, patch);
        applied.set(item, patch);
      }
      return view;
    }
    function render(state) {
      // Keep native mutations ordered even when a click and a state poll finish together.
      const result = pending.then(() => apply(state));
      pending = result.catch(() => {});
      return result;
    }
    return {render, action, needsApproval, approvalDialog, catalogFor};
  }
  return {create};
})();
