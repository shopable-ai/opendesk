'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../../apps/timereview');
const read = file => readFileSync(file, 'utf8');
const manifest = JSON.parse(read(path.join(root, 'opendesk.app.json')));
const profile = 'D:\\Fixture\\Profile';
const prefs = path.win32.join(profile, 'timereview', 'windows-preferences.json');
const reports = path.win32.join(profile, 'timereview', 'reports');
const report = path.win32.normalize('D:/Review/本地 时间报表.json');

// Only package assets and explicitly injected synthetic observations and report storage.
function launch({os = 'windows', files = new Map(), failCreate = false, readOnly = false,
  samples = [], storage = {}, start = '2026-12-03T09:00:00', dataRoot = profile} = {}) {
  const entries = manifest.tray.menu.flatMap(i => [i, ...(i.children || [])]);
  const menu = new Map(entries.filter(i => i.id).map(i => [i.id, {...i}]));
  const controls = {}, events = {}, calls = {windows: 0, shows: 0, quits: 0, commands: [], reads: []};
  let action, close, now = Date.parse(start), timer;
  const clock = class extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  };
  const app = {
    getCapabilities: () => ({available: true, packageId: manifest.id, mainWindowId: manifest.window.mainId}),
    onAction(handler, options) { assert.ok(options.guardQuit); action = handler; },
    updateMenuItem(id, patch) { Object.assign(menu.get(id), patch); },
    quit() { calls.quits++; },
  };
  const ui = {toast(message) { calls.toast = message; }, async createWindow(spec) {
    if (failCreate) { failCreate = false; throw Error('host unavailable'); }
    calls.windows++;
    calls.spec = spec;
    const html = read(path.join(root, spec.content.file));
    for (const [, id] of html.matchAll(/ id="([\w-]+)"/g)) {
      assert.ok(!controls[id], id);
      controls[id] = {};
    }
    let closed = false, onClose;
    close = () => {
      closed = true;
      for (const key of Object.keys(controls)) delete controls[key];
      onClose?.({reason: 'user'});
    };
    return {
      on(type, fn) { assert.equal(type, 'close'); onClose = fn; },
      control(id) {
        assert.ok(controls[id], id);
        return {on(type, fn) { events[id + '.' + type] = fn; },
          getState: () => ({...controls[id]}), update: patch => {
            if (id === 'rows') calls.reportUpdates = (calls.reportUpdates || 0) + 1;
            return Object.assign(controls[id], patch);
          }};
      },
      show() {
        if (closed) throw Object.assign(Error('window is closed'), {code: 'INVALID_STATE'});
        calls.shows++;
        return {visible: true};
      },
    };
  }};
  const File = {
    join: (base, ...parts) => (base === root ? path : path.win32).join(base, ...parts),
    ensureDir() {}, realPath: p => p,
    read(file) { assert.ok(file.startsWith(root + path.sep)); return read(file); },
    async readJSON(file, options) {
      calls.reads.push(file);
      if (storage.failReadback && file.startsWith(reports)) throw Error('bad file');
      if (storage.read && file.startsWith(reports)) return storage.read(file);
      if (files.has(file)) return files.get(file);
      if (Object.hasOwn(options, 'defaultValue')) return options.defaultValue;
      throw Error('unreadable');
    },
    async writeJSON(file, value) {
      assert.equal(file, prefs);
      if (readOnly) throw Error('access denied');
      files.set(file, structuredClone(value));
    },
    writeNew(file, json) {
      assert.equal(path.win32.dirname(file), reports);
      if (storage.failWrite || files.has(file)) throw Error('not writable');
      if (storage.write) return storage.write(file, json);
      files.set(file, JSON.parse(json));
    },
  };
  const ready = vm.runInNewContext('(async () => {\n' + read(path.join(root, manifest.entry)) + '\n})()', {
    automation: {app}, Execution: {scriptDir: root}, path: os === 'windows' ? path.win32 : path,
    AbortController, ui, File, Date: clock,
    setTimeout(fn, delay) { assert.equal(delay, 2000); assert.ok(!timer); return timer = fn; },
    clearTimeout(id) { if (timer === id) timer = undefined; },
    System: {getPlatformInfo: () => ({os}), getEnv: () => os === 'windows' ? dataRoot : root},
    Command: {async run(program, args, options) {
      calls.commands.push(program);
      if (os !== 'windows') throw Error('unexpected helper');
      (calls.samples ||= []).push({args: [...args], options});
      const next = samples.shift();
      if (!next) throw Error('missing helper');
      return {stdout: JSON.stringify(typeof next === 'function' ? await next(options.signal, [...args]) : next)};
    }},
  });
  return {ready, calls, controls, destroy: () => close(), item: id => menu.get('timereview.' + id),
    files, scheduled: () => Boolean(timer),
    tick(ms = 2000) { assert.ok(timer); now += ms; const next = timer; timer = undefined; return next(); },
    restrict: async value => {
      controls.onlyWindow.checked = true;
      await events['onlyWindow.change']({checked: true});
      controls.windowTarget.value = value;
    },
    trigger: (id, source = 'tray-menu') => action({id, source}),
    click: id => events[id + '.click']({}), editPath: () => events['reportPath.input']({}),
    choose: value => events['language.change']({value})};
}

module.exports = {launch, root, manifest, prefs, reports, report};
