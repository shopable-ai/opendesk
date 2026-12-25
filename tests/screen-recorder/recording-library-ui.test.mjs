import assert from 'node:assert/strict';
import test from 'node:test';
import uiModule from '../../apps/screen-recorder/recording-library-ui.js';

const {createRecordingLibraryWindow} = uiModule;
const entry = (id, name) => ({id, name, extension: '.mp4', modifiedAt: '2026-12-02T10:00:00Z', sizeBytes: 2048});

function fixture(initialEntries = [], details) {
  const windows = [];
  const errors = [];
  const calls = {list: [], open: [], rename: [], delete: [], prompt: [], confirm: []};
  const settings = {entries: initialEntries, truncated: false, prompt: () => null, confirm: () => false, onError: error => errors.push(error)};
  const library = {
    details,
    async list(options) {
      calls.list.push(options);
      if (settings.list) return settings.list(options);
      return {entries: settings.entries.filter(row => row.name.includes(options.query)), truncated: settings.truncated};
    },
    async open(id) { calls.open.push(id); await settings.open?.(id); },
    async rename(id, name) { calls.rename.push([id, name]); return settings.rename?.(id, name); },
    async delete(id, options) { calls.delete.push([id, options]); await settings.delete?.(id, options); },
  };
  const ui = {
    async createWindow(spec) {
      const controls = new Map();
      const listeners = new Map();
      const patches = [];
      const visibilityReads = [];
      for (const match of spec.content.html.matchAll(/<\w+\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
        const [, id] = match;
        assert.ok(!controls.has(id), 'duplicate control ' + id);
        controls.set(id, {visible: !match[0].includes(' hidden'), disabled: match[0].includes(' disabled')});
      }
      const window = {
        spec, patches, visibilityReads, controls, shows: 0,
        async show() { assert.ok(!this.closed); this.shows++; },
        async close() { this.closed = true; await listeners.get('close')(); },
        on(type, listener) { listeners.set(type, listener); },
        control(id) {
          assert.ok(controls.has(id), 'undeclared control ' + id);
          return {
            async getState() {
              const page = id === 'back' ? 'detailView' : 'listView';
              visibilityReads.push([id, controls.get(page).visible]);
              return controls.get(id);
            },
            async update(patch) {
              assert.ok(!window.closed, 'update after close');
              await settings.update?.(id, patch);
              patches.push([id, patch]);
              Object.assign(controls.get(id), patch);
              return controls.get(id);
            },
            on(type, listener) { listeners.set(id + ':' + type, listener); },
          };
        },
        event(id, type, data) { return listeners.get(id + ':' + type)(data); },
        click(id) { return this.event(id, 'click', {}); },
        search(value) { return this.event('search', 'input', {value}); },
        key(key, repeat = false) { return listeners.get('key')({fields: {key, repeat}}); },
        state(id) { return controls.get(id); },
      };
      windows.push(window);
      return window;
    },
  };
  const dialog = {
    async prompt(options) { calls.prompt.push(options); return settings.prompt(); },
    async confirm(options) { calls.confirm.push(options); return settings.confirm(); },
  };
  const open = createRecordingLibraryWindow({library, onError: error => settings.onError(error), ui, dialog});
  return {open, windows, errors, calls, settings};
}

test('uses the host window and renders filenames as text, with real row IDs and paging', async () => {
  const name = '<img src=x onerror="alert(1)"> & take.mp4';
  const id = 'opaque<&"id';
  const {open, calls, settings} = fixture([entry(id, name), ...Array.from({length: 8}, (_, index) => entry(index, 'Clip ' + index + '.mp4'))]);
  settings.truncated = true;
  const window = await open();
  assert.equal(window.spec.kind, 'normal');
  assert.equal(window.spec.title, '视频列表');
  assert.equal(window.shows, 1);
  assert.ok(!window.spec.content.html.includes(name) && !window.spec.content.html.includes(id));
  assert.deepEqual(window.patches.find(([control]) => control === 'name0'), ['name0', {text: name}]);
  assert.equal(window.state('size0').text, '2.0 KiB');
  assert.equal(window.state('pager').visible, true);
  assert.equal(window.state('pageNumber').text, '1 / 2');
  assert.match(window.state('status').text, /部分结果/);
  await window.click('open0');
  assert.deepEqual(calls.open, [id]);
  await window.click('next');
  assert.equal(window.state('pageNumber').text, '2 / 2');
  assert.equal(window.state('name0').text, 'Clip 7.mp4');
  assert.equal(window.state('row1').visible, false);
  await window.click('open1');
  assert.deepEqual(calls.open, [id]);
  await window.search('take');
  assert.equal(window.state('name0').text, name);
  assert.equal(window.state('pager').visible, false);
  assert.deepEqual(calls.list, [{query: '', limit: 200}, {query: 'take', limit: 200}]);
});

test('switches between list and cards without replacing the scoped search results', async () => {
  const {open, calls} = fixture([entry('first', 'First.mp4'), entry('second', 'Second.mp4')]);
  const window = await open();
  assert.equal(window.state('layoutList').active, true);
  assert.equal(window.state('layoutCards').active, false);
  await window.search('Second');
  await window.click('layoutCards');
  assert.equal(window.state('layoutList').active, false);
  assert.equal(window.state('layoutCards').active, true);
  assert.deepEqual(window.state('rows').classes, ['cards']);
  assert.equal(window.state('name0').text, 'Second.mp4');
  assert.equal(window.state('row1').visible, false);
  assert.deepEqual(calls.list.map(({query}) => query), ['', 'Second']);

  await window.search('missing');
  assert.equal(window.state('row0').visible, false);
  assert.equal(window.state('empty').visible, true);
  assert.equal(window.state('empty').text, '没有匹配的视频。');
  await window.click('layoutList');
  assert.deepEqual(window.state('rows').classes, ['list']);
  assert.equal(window.state('layoutList').active, true);
  assert.equal(window.state('empty').visible, true);
});

test('shows real file metadata and returns to the same filtered page and layout', async () => {
  const name = '<b>片段</b> & Demo.Mov';
  const id = 'opaque<&"id';
  const target = {
    ...entry(id, name), extension: '.Mov', sizeBytes: 3 * 1024 ** 2,
    modifiedAt: new Date(2026, 11, 2, 10, 5).toISOString(),
  };
  const {open, calls} = fixture([
    entry('other', 'Other.mp4'),
    ...Array.from({length: 8}, (_, index) => entry(index, 'Demo ' + index + '.mp4')),
    target,
  ]);
  const window = await open();
  await window.search('Demo');
  await window.click('layoutCards');
  await window.click('next');
  await window.click('details0');
  assert.equal(window.state('heading').text, '视频详情');
  assert.equal(window.state('listView').visible, false);
  assert.equal(window.state('detailView').visible, true);
  assert.deepEqual(window.visibilityReads.slice(-2), [['search', false], ['back', true]]);
  assert.equal(window.state('detailName').text, name);
  assert.equal(window.state('detailFormat').text, 'MOV');
  assert.equal(window.state('detailSize').text, '3.0 MiB');
  assert.equal(window.state('detailTime').text, '2026-12-02 10:05');
  assert.equal(window.state('detailTime').text, window.state('time0').text);
  assert.deepEqual(calls.open, []);
  assert.ok(!window.spec.content.html.includes(name) && !window.spec.content.html.includes(id));
  await window.click('openDetail');
  assert.deepEqual(calls.open, [id]);

  await window.key('Escape', true);
  assert.equal(window.state('detailView').visible, true);
  await window.key('Escape');
  assert.equal(window.state('detailView').visible, false);
  assert.equal(window.state('listView').visible, true);
  assert.equal(window.state('layoutCards').active, true);
  assert.equal(window.state('pageNumber').text, '2 / 2');
  assert.equal(window.state('name0').text, name);
  assert.deepEqual(calls.list.map(({query}) => query), ['', 'Demo']);
  await window.click('details0');
  await window.click('back');
  assert.equal(window.state('heading').text, '视频列表');
  assert.deepEqual(window.visibilityReads.slice(-2), [['search', true], ['back', false]]);
  await window.click('openDetail');
  assert.deepEqual(calls.open, [id]);
});

test('returns from details with a real file error when the selected record disappears', async () => {
  const {open, calls, settings, errors} = fixture([entry('stale', 'Stale.mp4')]);
  const window = await open();
  await window.click('details0');
  const missing = Object.assign(new Error('missing'), {code: 'RECORDING_NOT_FOUND'});
  settings.open = () => { throw missing; };
  settings.entries = [entry('replacement', 'Replacement.mp4')];
  await window.click('openDetail');
  assert.deepEqual(calls.open, ['stale']);
  assert.deepEqual(errors, [missing]);
  assert.equal(window.state('detailView').visible, false);
  assert.equal(window.state('openDetail').disabled, true);
  assert.equal(window.state('listView').visible, true);
  assert.equal(window.state('status').text, '文件已不存在。');
  assert.equal(window.state('name0').text, 'Replacement.mp4');
});

test('keeps the latest search when a previous scan is pending', async () => {
  const {open, calls, settings} = fixture([entry('first', 'First.mp4')]);
  const window = await open();
  const scanStarted = Promise.withResolvers();
  const scan = Promise.withResolvers();
  settings.list = ({query}) => {
    if (query === 'older') {
      scanStarted.resolve();
      return scan.promise;
    }
    return {entries: [entry('new', 'New match.mp4')], truncated: false};
  };
  const first = window.search('older');
  await scanStarted.promise;
  const second = window.search('newer');
  await window.click('open0');
  assert.deepEqual(calls.open, []);
  scan.resolve({entries: [entry('old', 'Old match.mp4')], truncated: false});
  await Promise.all([first, second]);
  assert.equal(window.state('name0').text, 'New match.mp4');
  assert.ok(!window.patches.some(([id, patch]) => id === 'name0' && patch.text === 'Old match.mp4'));
  assert.deepEqual(calls.list.map(({query}) => query), ['', 'older', 'newer']);
});

test('waits for the rename receipt and reloads the library before changing rows', async () => {
  const source = entry('old', 'Old & "quoted".mp4');
  const {open, calls, settings} = fixture([source]);
  const window = await open();
  await window.click('rename0');
  assert.deepEqual(calls.rename, []);
  assert.equal(calls.prompt[0].defaultValue, 'Old & "quoted"');
  assert.equal(calls.prompt[0].maxLength, 251);

  const renameStarted = Promise.withResolvers();
  const rename = Promise.withResolvers();
  settings.prompt = () => 'New stem';
  settings.rename = () => { renameStarted.resolve(); return rename.promise; };
  const pending = window.click('rename0');
  await renameStarted.promise;
  assert.equal(window.state('name0').text, source.name);
  assert.equal(window.state('rename0').disabled, true);
  assert.equal(calls.list.length, 1);
  settings.entries = [entry('persisted', 'Persisted.mp4')];
  rename.resolve(entry('receipt', 'Receipt.mp4'));
  await pending;
  assert.deepEqual(calls.rename, [['old', 'New stem']]);
  assert.equal(calls.list.length, 2);
  assert.equal(window.state('name0').text, 'Persisted.mp4');
  await window.click('open0');
  assert.deepEqual(calls.open, ['persisted']);
});

test('deletes only after explicit confirmation and reloads the empty state', async () => {
  const source = entry('delete-me', '<img src=x>.mp4');
  const {open, calls, settings} = fixture([source]);
  const window = await open();
  for (const value of [false, 'true']) {
    settings.confirm = () => value;
    await window.click('delete0');
  }
  assert.deepEqual(calls.delete, []);
  assert.equal(calls.confirm[0].defaultAction, 'cancel');
  assert.ok(calls.confirm[0].message.endsWith('\n\n' + source.name));
  settings.confirm = () => true;
  settings.delete = () => { settings.entries = []; };
  await window.click('delete0');
  assert.deepEqual(calls.delete, [['delete-me', {confirmed: true}]]);
  assert.equal(window.state('row0').visible, false);
  assert.deepEqual(window.state('empty'), {visible: true, disabled: false, text: '暂无录制视频。'});
});

test('reports failures, refreshes stale rows, and recovers from a failed scan', async () => {
  const source = entry('target', 'Target.mp4');
  const {open, errors, settings, calls} = fixture([source]);
  const window = await open();
  const openError = Object.assign(new Error('<span>error</span>'), {code: 'RECORDING_CHANGED'});
  settings.entries = [entry('new', 'New.mp4')];
  settings.open = () => { throw openError; };
  await window.click('open0');
  assert.equal(window.state('name0').text, 'New.mp4');
  assert.equal(window.state('status').text, '文件已变化，请重新选择。');

  const deleteError = new Error('permission denied');
  settings.confirm = () => true;
  settings.delete = () => { throw deleteError; };
  await window.click('delete0');
  assert.equal(window.state('name0').text, 'New.mp4');
  assert.equal(window.state('status').text, '无法删除视频。');
  assert.equal(calls.list.length, 2);

  const listError = Object.assign(new Error('lease held'), {code: 'RECORDING_BUSY'});
  settings.list = () => { throw listError; };
  await window.click('refresh');
  assert.equal(window.state('row0').visible, false);
  assert.equal(window.state('empty').visible, false);
  assert.match(window.state('status').text, /正在录制/);
  delete settings.list;
  await window.search('nothing');
  assert.equal(window.state('empty').text, '没有匹配的视频。');
  assert.deepEqual(errors, [openError, deleteError, listError]);
});

test('coalesces opens, reuses live windows, and invalidates consent when a window closes', async () => {
  const {open, calls, settings, windows} = fixture([entry('target', 'Target.mp4')]);
  const [first, other] = await Promise.all([open(), open()]);
  assert.equal(first, other);
  assert.equal(windows.length, 1);
  assert.equal(await open(), first);
  assert.equal(first.shows, 2);
  const confirmationStarted = Promise.withResolvers();
  const confirmation = Promise.withResolvers();
  settings.confirm = () => { confirmationStarted.resolve(); return confirmation.promise; };
  const pending = first.click('delete0');
  await confirmationStarted.promise;
  await first.close();
  const reopened = await open();
  assert.notEqual(first.spec.id, reopened.spec.id);
  confirmation.resolve(true);
  await pending;
  assert.deepEqual(calls.delete, []);
});

test('details show the selected path and measured duration without stale values on lookup failure', async () => {
  const rows = [entry('a','a.mp4'), entry('b','b.mp4')];
  const panel = fixture(rows, async id => ({path: 'D:\\QA\\' + id + '.mp4', durationMs: id === 'a' ? 7434 : null}));
  const window = await panel.open();
  await window.click('details0');
  assert.equal(window.state('detailPath').text, 'D:\\QA\\a.mp4');
  assert.equal(window.state('detailDuration').text, '00:00:07.434');
  await window.click('back');
  await window.click('details1');
  assert.equal(window.state('detailDuration').text, '无法读取');
  assert.equal(window.state('detailPath').text, 'D:\\QA\\b.mp4');
});
