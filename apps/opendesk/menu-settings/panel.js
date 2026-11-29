(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const bridge = window.OpenDeskApp;
  const groups = $('groups');
  const status = $('status');
  const save = $('save');
  const reset = $('reset');
  const close = $('close');
  const fileActions = $('file-actions');
  const fileOptions = $('file-options');
  const finder = $('finder');
  const editor = $('editor');
  const panel = $('panel');
  const confirmation = $('confirmation');
  const keepEditing = $('keep-editing');
  const discard = $('discard');
  const copy = {
    'en-US': {
      title: 'Menu Configuration', loading: 'Loading menu settings…',
      empty: 'There are no configurable menu items.', requestFailed: 'Could not complete the request. Try again.',
      saved: 'Layout saved and applied.', notSaved: 'Layout not saved.',
      refreshFailed: 'Layout saved, but the menu could not update. Quit and reopen OpenDesk to apply it.',
    },
    'zh-CN': {
      title: '菜单配置', loading: '正在加载菜单配置…',
      empty: '没有可配置的项目。', requestFailed: '无法完成请求，请重试。',
      saved: '布局已保存并应用。', notSaved: '布局未保存。',
      refreshFailed: '布局已保存，但菜单未能刷新。退出并重新打开 OpenDesk 即可应用。',
    },
  };
  let locale = /^zh\b/i.test(navigator.language) ? 'zh-CN' : 'en-US';
  let labels = {};
  let session = '';
  let nextID = 0;
  let pending = null;
  let baseline = [];
  let defaults = [];
  let draft = [];
  let resetPending = false;
  let hasUnavailablePreferences = false;
  let repair = false;
  let canSave = false;
  let initialStatus = '';
  let unapplied = '';
  let previousFocus;

  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const label = key => (hasOwn(labels, key) && typeof labels[key] === 'string' && labels[key])
    || (hasOwn(copy[locale], key) && copy[locale][key]) || key;
  const signature = layout => JSON.stringify(layout.map(group => group.items.map(item => [item.id, item.shown])));
  const clone = layout => layout.map(group => ({ ...group, items: group.items.map(item => ({ ...item })) }));
  const dirty = () => resetPending || signature(draft) !== signature(baseline);
  const editable = () => canSave && !pending;

  function showStatus(message, error = false) {
    const text = unapplied && unapplied !== message ? unapplied + ' ' + message : message;
    if (status.textContent !== text) status.textContent = text;
    status.toggleAttribute('data-error', error || Boolean(unapplied));
  }

  function draftStatus() {
    const message = dirty() ? label(resetPending ? 'defaultSelected' : 'unsaved') : label('noChanges');
    showStatus(repair ? initialStatus + (dirty() ? ' ' + message : '') : message);
  }

  function setFileOptions(open) {
    fileOptions.hidden = !open;
    fileActions.setAttribute('aria-expanded', String(open));
  }

  function syncControls() {
    for (const input of groups.querySelectorAll('input, button')) {
      input.disabled = !editable() || input.hasAttribute('data-boundary');
    }
    save.disabled = !editable() || (!repair && !dirty());
    const defaultLayout = signature(defaults);
    reset.disabled = !editable() || resetPending || (!hasUnavailablePreferences && signature(draft) === defaultLayout && signature(baseline) === defaultLayout);
    close.disabled = !session || Boolean(pending);
    fileActions.disabled = finder.disabled = editor.disabled = Boolean(pending);
  }

  function draftChanged() {
    resetPending = false;
    syncControls();
    draftStatus();
  }

  function groupNode(group) {
    const field = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = label(group.id);
    field.append(legend);
    group.items.forEach((item, index) => {
      const row = $('setting-row').content.firstElementChild.cloneNode(true);
      row.dataset.id = item.id;
      row.querySelector('span').textContent = item.label;
      const checkbox = row.querySelector('input');
      checkbox.checked = item.shown;
      checkbox.addEventListener('change', () => {
        if (!editable()) return;
        item.shown = checkbox.checked;
        draftChanged();
      });
      if (group.items.length < 2) row.querySelector('.move').remove();
      else for (const [direction, offset, key] of [['up', -1, 'moveUp'], ['down', 1, 'moveDown']]) {
        const selector = '[data-direction="' + direction + '"]';
        const button = row.querySelector(selector);
        const next = index + offset;
        button.title = label(key) + ' ' + item.label;
        button.setAttribute('aria-label', button.title);
        button.toggleAttribute('data-boundary', next < 0 || next >= group.items.length);
        button.addEventListener('click', () => {
          if (!editable() || button.disabled) return;
          [group.items[index], group.items[next]] = [group.items[next], group.items[index]];
          const replacement = groupNode(group);
          field.replaceWith(replacement);
          draftChanged();
          const moved = replacement.querySelectorAll('.setting-row')[next];
          (moved.querySelector(selector + ':enabled') || moved.querySelector('input')).focus();
        });
      }
      field.append(row);
    });
    return field;
  }

  function renderDraft() {
    const populated = draft.filter(group => group.items.length);
    if (populated.length) groups.replaceChildren(...populated.map(groupNode));
    else {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = label('empty');
      groups.replaceChildren(empty);
    }
    syncControls();
  }

  function layoutsMatch(groups, defaults) {
    function index(layout) {
      if (!Array.isArray(layout)) return null;
      const byGroup = new Map();
      const allIDs = new Set();
      for (const group of layout) {
        if (!group || typeof group.id !== 'string' || !group.id || byGroup.has(group.id) || !Array.isArray(group.items)) return null;
        const ids = new Set();
        for (const item of group.items) {
          if (!item || typeof item.id !== 'string' || !item.id || allIDs.has(item.id)
            || typeof item.label !== 'string' || typeof item.shown !== 'boolean') return null;
          allIDs.add(item.id);
          ids.add(item.id);
        }
        byGroup.set(group.id, ids);
      }
      return byGroup;
    }
    const current = index(groups);
    const standard = index(defaults);
    return current && standard && current.size === standard.size && [...current].every(([id, ids]) => {
      const other = standard.get(id);
      return other && ids.size === other.size && [...ids].every(item => other.has(item));
    });
  }

  function initialize(message) {
    if (session || typeof message.session !== 'string' || !message.session
      || !hasOwn(copy, message.locale) || !message.labels || typeof message.labels !== 'object'
      || !['canSave', 'repair', 'finder', 'editor'].every(key => typeof message[key] === 'boolean')
      || typeof message.status !== 'string' || !layoutsMatch(message.groups, message.defaults)) return;
    session = message.session;
    locale = message.locale;
    labels = message.labels;
    baseline = clone(message.groups);
    draft = clone(baseline);
    defaults = clone(baseline.map(group => message.defaults.find(other => other.id === group.id)));
    canSave = message.canSave;
    hasUnavailablePreferences = message.hasUnavailablePreferences === true;
    repair = canSave && message.repair && draft.some(group => group.items.length);
    initialStatus = message.status || label('noChanges');

    document.documentElement.lang = locale;
    document.title = label('title');
    for (const [id, key] of Object.entries({ title: 'title', hint: 'hint', save: 'save', reset: 'reset', close: 'close',
      'file-actions': 'fileActions', editor: 'edit', finder: 'finder', 'discard-title': 'discardTitle',
      'discard-body': 'discardBody', 'keep-editing': 'keepEditing', discard: 'discard' })) {
      $(id).textContent = label(key);
    }
    $('files').hidden = !message.finder && !message.editor;
    finder.hidden = !message.finder;
    editor.hidden = !message.editor;
    renderDraft();
    groups.removeAttribute('aria-busy');
    showStatus(initialStatus, !canSave);
    const firstControl = groups.querySelector('input:enabled') || panel.querySelector('button:enabled:not([hidden])');
    if (firstControl && firstControl.getClientRects().length) firstControl.focus({ preventScroll: true });
    else close.focus({ preventScroll: true });
    bridge.postMessage({ v: 1, type: 'initialized', session });
  }

  function send(type, payload) {
    if (!session || pending) return;
    pending = { type, id: ++nextID };
    setFileOptions(false);
    syncControls();
    if (type === 'save') {
      showStatus(label('saving'));
      status.focus();
    }
    try {
      bridge.postMessage({ v: 1, type, session, id: pending.id, ...payload });
    } catch {
      pending = null;
      syncControls();
      showStatus(label('requestFailed'), true);
      status.focus();
    }
  }

  function receiveResult(message) {
    if (!pending || message.session !== session || message.id !== pending.id
      || typeof message.saved !== 'boolean' || typeof message.success !== 'boolean'
      || typeof message.message !== 'string') return;
    const { type } = pending;
    // A successful close is terminal. The native host owns actual dismissal.
    if (type === 'close' && message.success) return;
    pending = null;
    if (type === 'save') {
      if (message.saved) {
        baseline = clone(draft);
        if (resetPending) hasUnavailablePreferences = false;
        resetPending = repair = false;
        unapplied = message.success ? '' : message.message || label('refreshFailed');
      }
      if (message.saved && message.success) showStatus(message.message || label('saved'));
      else if (message.saved) showStatus(unapplied, true);
      else showStatus((!message.success && message.message) || label('notSaved'), true);
    } else if (type === 'close' || !message.success) {
      showStatus(message.message || label('requestFailed'), true);
    } else if (message.message) {
      showStatus(message.message);
    }
    syncControls();
    if (type === 'close') close.focus();
    else if (type !== 'save' && document.activeElement === document.body) fileActions.focus();
  }

  function requestClose() {
    if (!session || pending || !confirmation.hidden) return;
    setFileOptions(false);
    if (!dirty()) {
      send('close');
      return;
    }
    previousFocus = document.activeElement;
    panel.inert = true;
    confirmation.hidden = false;
    keepEditing.focus();
  }

  function leaveConfirmation(continueEditing) {
    confirmation.hidden = true;
    panel.inert = false;
    if (continueEditing) {
      if (previousFocus && previousFocus !== document.body && !fileOptions.contains(previousFocus)) previousFocus.focus();
      else close.focus();
    } else send('close');
    previousFocus = null;
  }

  reset.addEventListener('click', () => {
    if (reset.disabled) return;
    draft = clone(defaults);
    resetPending = hasUnavailablePreferences || signature(draft) !== signature(baseline);
    renderDraft();
    draftStatus();
    (save.disabled ? groups.querySelector('input:enabled') || close : save).focus();
  });
  save.addEventListener('click', () => {
    if (save.disabled) return;
    const items = draft.flatMap(group => group.items);
    send('save', resetPending ? { reset: true } : {
      hidden: items.filter(item => !item.shown).map(item => item.id),
      order: items.map(item => item.id),
    });
  });
  fileActions.addEventListener('click', () => setFileOptions(fileOptions.hidden));
  finder.addEventListener('click', () => send('finder'));
  editor.addEventListener('click', () => send('editor'));
  close.addEventListener('click', requestClose);
  keepEditing.addEventListener('click', () => leaveConfirmation(true));
  discard.addEventListener('click', () => leaveConfirmation(false));

  function tabStops(section) {
    return [...section.querySelectorAll('input:enabled, button:enabled')].filter(control => control.getClientRects().length);
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // Use document order in this editor regardless of WebKit's host tab
      // preference. Disabled and collapsed controls never become stops.
      const controls = tabStops(confirmation.hidden ? panel : confirmation);
      if (!controls.length) return;
      event.preventDefault();
      const active = document.activeElement;
      if (event.shiftKey) controls.reverse();
      const direction = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      const next = controls.find(control => active && active.compareDocumentPosition(control) & direction);
      (next || controls[0]).focus();
      return;
    }
    if (!confirmation.hidden) {
      if (event.key === 'Escape') {
        event.preventDefault();
        leaveConfirmation(true);
      }
    } else if (!fileOptions.hidden && event.key === 'Escape') {
      event.preventDefault();
      setFileOptions(false);
      fileActions.focus();
    }
  });

  document.documentElement.lang = locale;
  $('title').textContent = label('title');
  showStatus(label('loading'));
  if (!bridge) return;
  bridge.onMessage(message => {
    if (!message || message.v !== 1) return;
    if (message.type === 'init') initialize(message);
    else if (message.type === 'result') receiveResult(message);
    else if (message.type === 'closeRequest') requestClose();
  });
  bridge.postMessage({ v: 1, type: 'ready' });
})();
