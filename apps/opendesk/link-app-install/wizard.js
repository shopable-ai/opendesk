'use strict';

(() => {
  const element = (id) => document.getElementById(id);
  const write = (id, value) => { element(id).textContent = value ?? ''; };
  const wizard = element('wizard');
  const source = element('source-input');
  const picker = element('pick-file');
  const stepBar = wizard.querySelector('.steps');
  const steps = [...stepBar.children];
  const wizardStages = ['source', 'review', 'result'];
  const panels = { source: element('source-form'), marketplace: element('marketplace'), review: element('review'), result: element('result'), manage: element('manage') };
  const manageList = element('manage-apps');
  let labels;
  let manageEnabled = false;
  let state = { stage: 'source' };
  let pending = '';
  let pendingRow = '';
  let lastHeight = 0;

  function post(message) {
    window.webkit.messageHandlers.linkApp.postMessage(message);
  }

  function measureHeight() {
    return Math.ceil(wizard.getBoundingClientRect().height);
  }

  function reportHeight() {
    const height = measureHeight();
    if (height > 0 && height !== lastHeight) {
      lastHeight = height;
      post({ action: 'resize', height });
    }
  }

  function showSourceError(message, invalid) {
    write('source-error', message);
    if (invalid) source.setAttribute('aria-invalid', 'true');
    else source.removeAttribute('aria-invalid');
    source.setAttribute('aria-describedby', message ? 'source-instruction source-error' : 'source-instruction');
  }

  function setDetails(open) {
    const toggle = element('toggle-details');
    const action = open ? labels.hideDetails : (state.review?.trustDetails ? labels.moreDetails : labels.details);
    toggle.closest('.review-card').toggleAttribute('data-details-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', action);
    toggle.title = action;
  }

  function renderStage() {
    const active = wizardStages.indexOf(state.stage === 'marketplace' ? 'review' : state.stage);
    stepBar.hidden = state.stage === 'manage';
    for (const [stage, panel] of Object.entries(panels)) panel.hidden = stage !== state.stage;
    steps.forEach((step, index) => {
      step.toggleAttribute('data-completed', index < active);
      step.firstElementChild.textContent = index < active ? '✓' : String(index + 1);
      if (index === active) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
  }

  function renderReview(review) {
    element('review-help').hidden = !review.replacesApp;
    write('review-name', review.name);
    write('review-version', review.version);
    write('review-version-label', review.previousVersion ? labels.marketNew : labels.version);
    write('installed-version', review.previousVersion);
    element('installed-version-row').hidden = !review.previousVersion;
    write('review-source', review.source);
    write('review-redirect', review.redirect);
    write('review-full-label', review.local ? labels.fullLocal : labels.fullSource);
    write('review-full-source', review.fullSource);
    write('review-full-redirect', review.fullRedirect);
    write('review-app-id', review.appID);
    write('install-advice', manageEnabled ? labels.trustAdvice : labels.advice);
    write('review-trust-details', review.trustDetails);
    element('trust-details-row').hidden = !review.trustDetails;
    element('redirect-row').hidden = !review.redirect;
    element('full-redirect-row').hidden = !review.fullRedirect;
    element('query-omitted').hidden = !review.queryOmitted;
  }

  function renderResult(review) {
    write('result-heading', review.replacesApp ? labels.replaced : labels.installed);
    write('result-identity', [review.name, review.version].filter(Boolean).join(' · '));
    const route = element('menu-route-items');
    route.replaceChildren(route.firstElementChild);
    const segments = manageEnabled && state.menuPath?.length ? state.menuPath : [state.menuLabel || review.name];
    for (const segment of segments) {
      const destination = document.createElement('span');
      destination.className = 'menu-destination';
      const chevron = document.createElement('span');
      chevron.className = 'menu-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      chevron.textContent = '›';
      const name = document.createElement('strong');
      name.textContent = segment;
      destination.append(chevron, name);
      route.append(document.createElement('wbr'), destination);
    }
    write('result-icon', '✓');
    element('menu-path').hidden = Boolean(state.menuPending);
    element('refresh-hint').hidden = !state.menuPending;
    element('reopen-app').hidden = !review.replacesApp;
  }

  function renderManage() {
    const apps = state.apps ?? [];
    const pinFull = apps.filter((app) => app.pinned).length >= 4;
    const scrollTop = manageList.scrollTop;
    const rows = apps.map((app) => {
      const row = element('manage-row').content.firstElementChild.cloneNode(true);
      row.dataset.key = app.key;
      row.dataset.appId = app.appID || app.key;
      row.querySelector('h2').textContent = app.name;
      row.querySelector('.field-help').textContent = app.location;
      const pin = row.querySelector('[data-action="pin"]');
      pin.dataset.action = app.pinned ? 'unpin' : 'pin';
      pin.dataset.label = app.pinned ? 'manageUnpin' : 'managePin';
      pin.toggleAttribute('data-pin-full', pinFull && !app.pinned);
      for (const button of row.querySelectorAll('button')) {
        const label = labels[button.dataset.label];
        button.title = label;
        button.setAttribute('aria-label', [label, app.name].join(' · '));
      }
      return row;
    });
    manageList.replaceChildren(...rows);
    manageList.hidden = apps.length === 0;
    manageList.scrollTop = scrollTop;
    element('manage-empty').hidden = apps.length !== 0;
    write('manage-summary', state.summary);
    write('manage-hint', state.hint);
    element('manage-hint').hidden = !state.hint;
  }

  function isChecking() { return pending === 'check' || pending === 'checkProbe'; }

  function renderControls() {
    const busy = Boolean(pending);
    const checking = isChecking() || pending === 'stop';
    const result = state.stage === 'result';
    source.readOnly = busy;
    picker.disabled = busy;
    element('continue').disabled = busy;
    element('cancel-source').disabled = busy && !isChecking();
    element('bundled-probe').hidden = !labels.bundledNativeProbe;
    element('bundled-probe').disabled = busy;
    element('source-manage').hidden = !(manageEnabled && state.canManage);
    element('source-manage').disabled = busy;
    element('back').disabled = busy;
    element('install').disabled = busy;
    element('toggle-details').disabled = busy;
    element('done').disabled = busy;
    element('launch').disabled = busy;
    for (const id of ['retry-menu', 'manage-retry-menu']) {
      element(id).hidden = !state.menuPending;
      element(id).disabled = busy;
    }
    element('manage-done').disabled = busy;
    element('manage-install').disabled = busy;
    panels.manage.setAttribute('aria-busy', String(busy && state.stage === 'manage'));
    for (const button of manageList.querySelectorAll('button')) {
      button.disabled = busy || button.hasAttribute('data-pin-full');
    }
    write('cancel-source', checking ? labels.stop : labels.cancel);
    write('source-status', checking ? labels.checking : '');
    write('marketplace-cancel', checking ? labels.stop : labels.cancel);
    write('marketplace-status', checking ? labels.checking : '');
    element('marketplace-cancel').disabled = busy && pending !== 'check';
    element('marketplace-retry').hidden = busy || !state.retryMarketplace;
    element('marketplace-manage').hidden = busy || !state.canManage;
    write('install-status', pending === 'install' || pending === 'trustInstall' ? labels.installing : '');
    const replace = state.review?.replacesApp;
    const installLabel = replace ? labels.replace : labels.install;
    const trustLabel = replace ? labels.trustReplace : labels.trustInstall;
    write('install', manageEnabled ? trustLabel : (state.stage === 'review' && state.message ? labels.retryInstall : installLabel));
    write('launch-label', result && state.message ? labels.retryLaunch : labels.launch);
    write('launch-status', pending === 'launch' ? labels.launching : (result && state.launchRequested ? labels.launchRequested : ''));
    write('menu-refresh-status', result && pending === 'retryMenu' ? labels.refreshingMenu : '');
    write('manage-message', pending === 'retryMenu' ? labels.refreshingMenu : state.message);
  }

  function start(action, payload = {}, appID = '') {
    if (!labels || (pending && !(isChecking() && action === 'stop'))) return;
    pending = action;
    pendingRow = appID;
    renderControls();
    if (isChecking()) element(state.stage === 'marketplace' ? 'marketplace-cancel' : 'cancel-source').focus();
    post({ action, ...payload });
  }

  function closeOrStop() {
    start(isChecking() ? 'stop' : 'close');
  }

  window.linkAppHeight = measureHeight;

  window.linkAppInitialize = (strings) => {
    labels = strings;
    manageEnabled = Boolean(labels.manageTitle);
    if (manageEnabled) pending = 'ready';
    document.title = labels.title;
    document.documentElement.lang = labels.locale || 'en';
    wizard.setAttribute('aria-label', labels.title);
    for (const node of wizard.querySelectorAll('[data-label]')) {
      const key = node.dataset.label;
      node.textContent = labels[key] ?? (key === 'manageButton' ? labels.manageTitle : '') ?? '';
    }
    source.setAttribute('aria-label', labels.sourceLabel);
    picker.setAttribute('aria-label', labels.pick);
    picker.title = labels.pick;
    setDetails(false);
    renderControls();
    wizard.hidden = false;
    if (!manageEnabled) source.focus();
    reportHeight();
  };

  window.linkAppReceive = (next) => {
    if (!labels || !Object.prototype.hasOwnProperty.call(panels, next.stage) || (next.stage === 'manage' && !manageEnabled)) return;
    const previousStage = state.stage;
    const previouslyRequested = state.launchRequested;
    const operation = pending;
    const appID = pendingRow;
    state = next;
    pending = '';
    pendingRow = '';
    showSourceError(next.stage === 'source' ? next.message : '', next.stage === 'source' && next.invalidSource);
    write('marketplace-message', next.stage === 'marketplace' ? next.message : '');
    write('save-error', next.stage === 'review' ? next.message : '');
    write('result-error', next.stage === 'result' ? next.message : '');
    if (next.stage === 'review' && next.review) {
      if (previousStage !== 'review') setDetails(false);
      renderReview(next.review);
    }
    if (next.stage === 'result' && next.review) renderResult(next.review);
    renderStage();
    if (next.stage === 'manage') renderManage();
    renderControls();

    if (next.stage === 'source') {
      source.focus();
    }
    if (next.stage === 'marketplace') {
      if (next.checkMarketplace) start('check');
      else element(next.retryMarketplace ? 'marketplace-retry' : 'marketplace-heading').focus();
    }
    if (next.stage === 'review') {
      element(previousStage === 'review' && next.message ? 'install' : 'review-heading').focus();
    }
    if (next.stage === 'result') {
      if (operation === 'retryMenu' && next.menuPending) element('retry-menu').focus();
      else if (operation === 'retryMenu') element('result-heading').focus();
      else if (next.launchRequested) element('done').focus();
      else if ((operation === 'launch' || previouslyRequested) && next.message) element('launch').focus();
      else element('result-heading').focus();
    }
    if (next.stage === 'manage') {
      if (operation === 'retryMenu' && next.menuPending) {
        element('manage-retry-menu').focus();
        return;
      }
      const row = [...manageList.children].find((item) => item.dataset.appId === appID);
      const actions = row?.querySelectorAll('[data-action]:enabled') ?? [];
      const button = [...actions].find(({dataset}) => dataset.action === operation ||
        (operation === 'pin' && dataset.action === 'unpin') || (operation === 'unpin' && dataset.action === 'pin'));
      const feedback = operation === 'remove' && !row && next.message;
      (button ?? element(feedback ? 'manage-message' : 'manage-heading')).focus();
    }
  };

  window.linkAppChoose = (path, error) => {
    if (!labels || state.stage !== 'source' || (pending && pending !== 'pick')) return;
    pending = '';
    if (error) showSourceError(typeof error === 'string' ? error : labels.invalidDrop, false);
    else if (path) {
      source.value = path;
      showSourceError('', false);
    }
    renderControls();
    source.focus();
  };

  panels.source.addEventListener('submit', (event) => {
    event.preventDefault();
    if (pending) return;
    setDetails(false);
    showSourceError('', false);
    start('check', { source: source.value.trim() });
  });
  source.addEventListener('input', () => showSourceError('', false));
  picker.addEventListener('click', () => start('pick'));
  element('cancel-source').addEventListener('click', closeOrStop);
  element('bundled-probe').addEventListener('click', () => {
    setDetails(false);
    showSourceError('', false);
    start('checkProbe');
  });
  element('marketplace-cancel').addEventListener('click', closeOrStop);
  element('marketplace-manage').addEventListener('click', () => start('manage'));
  element('marketplace-retry').addEventListener('click', () => {
    write('marketplace-message', '');
    start('check');
  });
  element('toggle-details').addEventListener('click', ({ currentTarget }) => {
    setDetails(currentTarget.getAttribute('aria-expanded') !== 'true');
    currentTarget.scrollIntoView({ block: 'nearest' });
  });
  for (const action of ['back', 'install', 'launch']) {
    element(action).addEventListener('click', () => {
      if (action === 'install') write('save-error', '');
      if (action === 'launch') write('result-error', '');
      const authorize = action === 'install' && manageEnabled;
      start(authorize ? 'trustInstall' : action, action === 'install' && state.reviewToken ? { source: state.reviewToken } : {});
    });
  }
  element('done').addEventListener('click', () => start('close'));
  element('retry-menu').addEventListener('click', () => start('retryMenu'));
  element('source-manage').addEventListener('click', () => start('manage'));
  element('manage-done').addEventListener('click', () => start('close'));
  element('manage-retry-menu').addEventListener('click', () => start('retryMenu'));
  element('manage-install').addEventListener('click', () => start('source'));
  manageList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { key, appId } = button.closest('.manage-row').dataset;
    start(button.dataset.action, { source: key }, appId);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && labels) {
      event.preventDefault();
      closeOrStop();
    }
  });
  // The native view owns file drops. Suppress the document's drop navigation.
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => event.preventDefault());
  new ResizeObserver(reportHeight).observe(wizard);
})();
