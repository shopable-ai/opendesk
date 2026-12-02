import assert from 'node:assert/strict';
import path from 'node:path/posix';
import test from 'node:test';
import runtime from '../../apps/screen-recorder/native-runtime.js';

function fixture({platform = 'darwin', home = '/home/owner', initial, error, alias} = {}) {
  let value = initial;
  const calls = [];
  const store = runtime.createRecordingProfileStore({
    platform, home, fs: {
      join: path.join,
      stat: () => ({type:'file'}),
      realPath: file => alias?.(file) ?? file,
      async readJSON(file, options) { calls.push(['read', file, options]); if (error) throw error; return value === undefined ? options.defaultValue : value; },
      async writeJSON(file, next, options) { calls.push(['write', file, options]); value = next; }
    },
  });
  return {store, calls};
}

test('native profile scopes bounded atomic reads and writes to separate app-owned settings', async () => {
  const {store, calls} = fixture();
  assert.deepEqual(await store.load(), {version:1,showCursor:true,autoStopSeconds:0});
  const profile = {version:1,showCursor:false,autoStopSeconds:0};
  await store.save(profile);
  assert.deepEqual(await store.load(), profile);
  for (const [kind, file, options] of calls) {
    assert.equal(file, '/home/owner/Library/Application Support/com.opendesk.screen-recorder/settings.json');
    assert.equal(options.maxBytes, 1024);
    if (kind === 'write') assert.ok(!Object.hasOwn(options, 'defaultValue'));
  }
});

test('malformed, unknown and out-of-range settings never become active or get written', async () => {
  for (const value of [null, [], {version:2,showCursor:true,autoStopSeconds:0},
    {version:1,showCursor:'false',autoStopSeconds:0}, {version:1,showCursor:true,autoStopSeconds:86401},
    {version:1,showCursor:true,autoStopSeconds:1.5}, {version:1,showCursor:true,autoStopSeconds:0,output:'/other'}]) {
    const {store, calls} = fixture({initial:value});
    await assert.rejects(store.load(), /INVALID_RECORDING_PROFILE/);
    await assert.rejects(store.save(value), /INVALID_RECORDING_PROFILE/);
    assert.deepEqual(calls.map(([kind])=>kind), ['read']);
  }
});

test('unavailable platforms and nonabsolute home never attempt profile I/O', async () => {
  for (const options of [{platform:'win32'}, {home:'relative'}]) {
    const {store, calls} = fixture(options);
    assert.equal(store.available, false);
    assert.deepEqual(await store.load(), store.defaults());
    await assert.rejects(store.save(store.defaults()), /RECORDING_PROFILE_UNAVAILABLE/);
    assert.deepEqual(calls, []);
  }
});

test('app folder or settings aliases are rejected before opening them', async () => {
  for (const tail of ['com.opendesk.screen-recorder', 'settings.json']) {
    const {store, calls} = fixture({alias: file => file.endsWith(tail) ? '/outside' : file});
    await assert.rejects(store.load(), /RECORDING_PROFILE_ALIAS/);
    await assert.rejects(store.save(store.defaults()), /RECORDING_PROFILE_ALIAS/);
    assert.deepEqual(calls, []);
  }
});
