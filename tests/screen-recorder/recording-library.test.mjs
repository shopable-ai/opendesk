import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import libraryModule from '../../apps/screen-recorder/recording-library.js';

const {createRecordingLibrary} = libraryModule;
const fixtureParent = fileURLToPath(new URL('../../.runtime/tests/screen-recorder/', import.meta.url));
const timestamp = '2026-12-02T01:00:00.000Z';

function fixture(t) {
  fs.mkdirSync(fixtureParent, {recursive: true});
  const sandbox = fs.realpathSync(fs.mkdtempSync(join(fixtureParent, 'recording-library-')));
  t.after(() => fs.rmSync(sandbox, {recursive: true, force: true}));
  const root = join(sandbox, 'OpenDesk Screen Recorder');
  const calls = {opened: [], root: 0, lock: []};
  let locked = false;
  const host = {
    join,
    realPath: fs.realpathSync,
    listDir: path => fs.readdirSync(path).sort(),
    stat(path) {
      const info = fs.statSync(path, {throwIfNoEntry: false});
      if (!info) return null;
      return {
        type: info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other',
        size: info.size,
        modifiedAt: info.mtime.toISOString(),
      };
    },
    open(path, mode) {
      assert.equal(path, join(root, '.capture.lock'));
      assert.equal(mode, 'r');
      let acquired = false;
      calls.lock.push('open');
      return {
        tryLock() {
          calls.lock.push('tryLock');
          if (locked) return false;
          locked = acquired = true;
          return true;
        },
        close() {
          calls.lock.push('close');
          if (acquired) locked = false;
        },
      };
    },
    rename: (path, name) => fs.renameSync(path, join(root, name)),
    remove: fs.unlinkSync,
  };
  function write(name, bytes = 'clip', modifiedAt = timestamp) {
    fs.mkdirSync(root, {recursive: true});
    const path = join(root, name);
    fs.writeFileSync(path, bytes);
    fs.utimesSync(path, 0, new Date(modifiedAt));
    return path;
  }
  function create(overrides = {}) {
    return createRecordingLibrary({
      outputRoot: () => { calls.root++; return root; },
      openPath: async path => { calls.opened.push(path); },
      fs: host,
      ...overrides,
    });
  }
  return {sandbox, root, calls, host, write, create, library: create()};
}

test('lists real directory entries, filters out non-recordings, and searches and sorts names', async t => {
  const {sandbox, root, write, library} = fixture(t);
  assert.deepEqual(await library.list(), {entries: [], truncated: false});
  assert.equal(fs.existsSync(root), false);
  write('older.mov');
  const clip = write('Café take.MP4', 'coffee', '2026-12-02T01:01:00.000Z');
  write('newer.mp4', 'new', '2026-12-02T01:02:00.000Z');
  write('empty.mov', '');
  write('capture.mp4.partial');
  write('.hidden.mp4');
  write('.capture.lock', '');
  write('notes.txt');
  fs.mkdirSync(join(root, 'folder.mov'));
  fs.writeFileSync(join(root, 'folder.mov', 'nested.mp4'), 'nested');
  fs.writeFileSync(join(sandbox, 'outside.mov'), 'outside');
  fs.symlinkSync(clip, join(root, 'inside.mov'));
  fs.symlinkSync(join(sandbox, 'outside.mov'), join(root, 'outside.mov'));
  fs.symlinkSync(join(sandbox, 'missing.mov'), join(root, 'dangling.mov'));
  fs.symlinkSync('loop.mov', join(root, 'loop.mov'));

  const {entries, truncated} = await library.list();
  assert.deepEqual(entries.map(entry => entry.name), ['newer.mp4', 'Café take.MP4', 'older.mov']);
  assert.equal(truncated, false);
  assert.deepEqual(entries[1], {
    id: entries[1].id, name: 'Café take.MP4', extension: '.MP4',
    sizeBytes: 6, modifiedAt: '2026-12-02T01:01:00.000Z',
  });
  assert.deepEqual(await library.list({query: ' CAFE\u0301 '}), {entries: [entries[1]], truncated: false});
  assert.deepEqual(await library.list({limit: 1}), {entries: [entries[0]], truncated: true});
  assert.deepEqual(await library.list({query: 'absent'}), {entries: [], truncated: false});
});

test('bounds metadata checks and lets a specific search reach outside the broad scan', async () => {
  const root = '/recordings';
  const names = Array.from({length: 4200}, (_, index) => 'take-' + String(index).padStart(4, '0') + '.mp4');
  let checks = 0;
  const library = createRecordingLibrary({outputRoot: () => root, fs: {
    join,
    listDir: () => names,
    realPath: path => path,
    stat(path) {
      if (path === root) return {type: 'directory'};
      if (path === join(root, '.capture.lock')) return null;
      checks++;
      return {type: 'file', size: 1, modifiedAt: timestamp};
    },
  }});
  const broad = await library.list();
  assert.equal(broad.entries.length, 100);
  assert.equal(broad.truncated, true);
  assert.equal(checks, 4096);
  const narrow = await library.list({query: 'take-0000'});
  assert.deepEqual(narrow.entries.map(entry => entry.name), ['take-0000.mp4']);
  assert.equal(narrow.truncated, false);
  assert.equal(checks, 4097);
  for (const options of [{query: 2}, {query: 'x'.repeat(256)}, {limit: 0}, {limit: 201}]) {
    await assert.rejects(library.list(options), {code: 'INVALID_RECORDING_LIST_OPTIONS'});
  }
});

test('opens a scoped recording, renames it in place, and rejects existing destinations', async t => {
  const {root, write, calls, library} = fixture(t);
  const original = write('old.MOV', 'original');
  write('other.MOV', 'keep');
  fs.mkdirSync(join(root, 'folder.MOV'));
  fs.symlinkSync(join(root, 'missing'), join(root, 'dead.MOV'));
  const {entries: [entry]} = await library.list({query: 'old'});

  await library.open(entry.id);
  assert.deepEqual(calls.opened, [original]);
  for (const stem of ['other', 'OTHER', 'folder', 'dead']) {
    await assert.rejects(library.rename(entry.id, stem), {code: 'RECORDING_NAME_EXISTS'});
  }
  assert.equal(fs.readFileSync(join(root, 'other.MOV'), 'utf8'), 'keep');
  assert.equal(fs.readlinkSync(join(root, 'dead.MOV')), join(root, 'missing'));
  for (const stem of [' ', '.', '..', '.hidden', 'no/slash', 'no\\slash', '/absolute', 'bad\u0000name', 'x'.repeat(253)]) {
    await assert.rejects(library.rename(entry.id, stem), {code: 'INVALID_RECORDING_NAME'});
  }
  assert.deepEqual(await library.rename(entry.id, 'old'), entry);
  assert.equal(fs.readFileSync(original, 'utf8'), 'original');

  const renamed = await library.rename(entry.id, '  Trip clip  ');
  const destination = join(root, 'Trip clip.MOV');
  assert.equal(renamed.name, 'Trip clip.MOV');
  assert.equal(renamed.extension, '.MOV');
  assert.notEqual(renamed.id, entry.id);
  assert.equal(fs.existsSync(original), false);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'original');
  assert.deepEqual((await library.list({query: 'trip'})).entries, [renamed]);
  await assert.rejects(library.open(entry.id), {code: 'RECORDING_NOT_FOUND'});
  await library.open(renamed.id);
  assert.deepEqual(calls.opened, [original, destination]);
});

test('requires explicit delete confirmation and rejects stale selections after replacement', async t => {
  const {write, calls, library} = fixture(t);
  const path = write('target.mp4', 'first');
  const {entries: [entry]} = await library.list();
  const rootCalls = calls.root;
  for (const options of [undefined, null, {}, true, {confirmed: false}, {confirmed: 'true'}, {confirmed: 1},
    Object.create({confirmed: true})]) {
    await assert.rejects(library.delete(entry.id, options), {code: 'RECORDING_DELETE_CONFIRMATION_REQUIRED'});
  }
  assert.equal(calls.root, rootCalls);
  assert.equal(fs.readFileSync(path, 'utf8'), 'first');

  fs.unlinkSync(path);
  write('target.mp4', 'other', '2026-12-02T01:01:00.000Z');
  await assert.rejects(library.open(entry.id), {code: 'RECORDING_CHANGED'});
  await assert.rejects(library.rename(entry.id, 'moved'), {code: 'RECORDING_CHANGED'});
  await assert.rejects(library.delete(entry.id, {confirmed: true}), {code: 'RECORDING_CHANGED'});
  assert.equal(fs.readFileSync(path, 'utf8'), 'other');
  assert.deepEqual(calls.opened, []);
  const {entries: [current]} = await library.list();
  await library.delete(current.id, {confirmed: true});
  assert.equal(fs.existsSync(path), false);
  assert.deepEqual(await library.list(), {entries: [], truncated: false});
  await assert.rejects(library.delete(current.id, {confirmed: true}), {code: 'RECORDING_NOT_FOUND'});
});

test('rejects traversal, aliases, and a root or ancestor symlink', async t => {
  const {sandbox, root, write, calls, create, library} = fixture(t);
  const path = write('source.mp4');
  const {entries: [entry]} = await library.list();
  const id = name => JSON.stringify([name, entry.sizeBytes, entry.modifiedAt, root]);
  for (const name of [path, '../source.mp4', 'dir/source.mp4', 'dir\\source.mp4', '.hidden.mp4', 'notes.txt']) {
    await assert.rejects(library.open(id(name)), {code: 'INVALID_RECORDING_ID'});
    await assert.rejects(library.delete(id(name), {confirmed: true}), {code: 'INVALID_RECORDING_ID'});
  }
  fs.symlinkSync(path, join(root, 'linked.mp4'));
  await assert.rejects(library.open(id('linked.mp4')), {code: 'RECORDING_NOT_FOUND'});
  await assert.rejects(library.rename(id('linked.mp4'), 'elsewhere'), {code: 'RECORDING_NOT_FOUND'});
  await assert.rejects(library.delete(id('linked.mp4'), {confirmed: true}), {code: 'RECORDING_NOT_FOUND'});

  const alias = join(sandbox, 'root-alias');
  fs.symlinkSync(root, alias);
  const parentAlias = join(root, 'parent-alias');
  fs.symlinkSync(sandbox, parentAlias);
  for (const output of [alias, join(parentAlias, 'OpenDesk Screen Recorder'), path]) {
    const unsafe = create({outputRoot: () => output});
    await assert.rejects(unsafe.list(), {code: 'UNSAFE_RECORDING_ROOT'});
    await assert.rejects(unsafe.delete(entry.id, {confirmed: true}), {code: 'UNSAFE_RECORDING_ROOT'});
  }
  for (const output of ['relative', '/', root + '/../OpenDesk Screen Recorder']) {
    const invalid = create({outputRoot: () => output});
    await assert.rejects(invalid.list(), {code: 'INVALID_RECORDING_ROOT'});
  }
  assert.equal(fs.readFileSync(path, 'utf8'), 'clip');
  assert.deepEqual(calls.opened, []);
});

test('coordinates with the capture lease, including during the asynchronous open', async t => {
  const {root, write, calls, host, create, library} = fixture(t);
  const path = write('take.mp4');
  write('.capture.lock', '');
  const {entries: [entry]} = await library.list();
  const capture = host.open(join(root, '.capture.lock'), 'r');
  assert.equal(capture.tryLock(), true);
  await assert.rejects(library.list(), {code: 'RECORDING_BUSY'});
  await assert.rejects(library.open(entry.id), {code: 'RECORDING_BUSY'});
  await assert.rejects(library.rename(entry.id, 'busy'), {code: 'RECORDING_BUSY'});
  await assert.rejects(library.delete(entry.id, {confirmed: true}), {code: 'RECORDING_BUSY'});
  capture.close();
  assert.equal(fs.existsSync(path), true);
  assert.deepEqual(calls.opened, []);

  const opener = Promise.withResolvers();
  const pending = create({openPath: () => opener.promise}).open(entry.id);
  await assert.rejects(library.delete(entry.id, {confirmed: true}), {code: 'RECORDING_BUSY'});
  opener.reject(new Error('opener failure'));
  await assert.rejects(pending, /opener failure/);
  assert.deepEqual((await library.list()).entries, [entry]);
  assert.equal(calls.lock.filter(call => call === 'open').length, calls.lock.filter(call => call === 'close').length);

  fs.unlinkSync(join(root, '.capture.lock'));
  fs.symlinkSync(path, join(root, '.capture.lock'));
  await assert.rejects(library.list(), {code: 'UNSAFE_RECORDING_LOCK'});
});

test('a selection cannot follow an identical file into another output folder', async t => {
  const {root, sandbox, write, create, calls} = fixture(t);
  write('clip.mp4');
  let folder = root;
  const library = create({outputRoot: () => folder});
  const {entries: [entry]} = await library.list();
  folder = join(sandbox, 'second');
  fs.mkdirSync(folder);
  const replacement = join(folder, entry.name);
  fs.writeFileSync(replacement, 'clip');
  fs.utimesSync(replacement, 0, new Date(timestamp));
  await assert.rejects(library.open(entry.id), {code: 'RECORDING_CHANGED'});
  await assert.rejects(library.rename(entry.id, 'other'), {code: 'RECORDING_CHANGED'});
  await assert.rejects(library.delete(entry.id, {confirmed: true}), {code: 'RECORDING_CHANGED'});
  assert.equal(fs.readFileSync(replacement, 'utf8'), 'clip');
  assert.deepEqual(calls.opened, []);
});

test('only a selected recording is probed, and replacement during metadata lookup fails closed', async t => {
  const {write, create} = fixture(t);
  const path = write('test.mp4');
  write('other.mp4');
  const probes = [];
  const library = create({durationMs: async file => {probes.push(file); return 7434;}});
  const {entries: [entry]} = await library.list({query: 'test'});
  assert.deepEqual(probes, []);
  assert.deepEqual(await library.details(entry.id), {path, durationMs: 7434});
  assert.deepEqual(probes, [path]);
  const failed = create({durationMs: async () => {throw new Error('unreadable');}});
  assert.deepEqual(await failed.details(entry.id), {path, durationMs: null});
  const replaced = create({durationMs: async () => {write('test.mp4', 'changed'); return 1000;}});
  await assert.rejects(replaced.details(entry.id), {code: 'RECORDING_CHANGED'});
});
