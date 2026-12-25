'use strict';

const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../../../..');
const dir = path.join(root, 'apps/voice-input-receiver');

async function runtime({pairing = {}, draft, onWrite, initial = '原文\n'} = {}) {
  let dispatch, poll, tick;
  const shown = [], controls = new Map(), copied = [], writes = [];
  const app = {
    getCapabilities: () => ({available: true, packageId: 'com.opendesk.voice-input-receiver', mainWindowId: 'main'}),
    onAction(handler) { dispatch = handler; },
    async updateMenuItem() {},
    voiceInputPairing: {status: async () => ({enabled: false, networkReady: false, devices: []}),
      interfaces: async () => [], setAutoPairing: async () => app.voiceInputPairing.status(),
      async setPaused() {}, async enable() {}, async disable() {}, async revoke() {}, async clearAutoPairing() {}, ...pairing},
    voiceInputPanelDraft: draft,
    async quit() {},
  };
  const ui = {async createWindow(spec) {
    let visible = false;
    const html = fs.readFileSync(path.join(dir, spec.content.file), 'utf8');
    const local = new Map();
    for (const [, id] of html.matchAll(/\bid="([\w-]+)"/g)) {
      const state = {id, value: id === 'draft' ? initial : ''};
      const control = {state, async getState() { return {...state}; }, on(event, fn) { this[event] = fn; },
        async update(patch) {
          if (id === 'draft') {
            writes.push(patch.value);
            if (onWrite) return onWrite(state, patch);
          }
          Object.assign(state, patch);
        }};
      local.set(id, control);
      controls.set(id, control);
    }
    return {on() {}, controls: () => [], control: id => local.get(id), async show() {visible = true; shown.push(spec.title);},
      async hide() {visible = false;}, async getState() {return {visible};}};
  }};
  const context = {automation: {app}, Execution: {scriptDir: dir}, File: {join: path.join, exists: () => false,
    read: file => fs.readFileSync(file, 'utf8')}, System: {getPlatformInfo: () => ({os: 'windows', arch: 'amd64'})},
    setInterval(fn) {poll = fn; return fn;}, clearInterval() {poll = undefined;},
    setTimeout(fn) {tick = fn; return fn;}, clearTimeout() {tick = undefined;}, clipboard: {copy: text => copied.push(text)},
    crypto: {randomUUID}, ui, Webhook: {listen: () => ({close() {}})}};
  await vm.runInNewContext('(async () => {' + fs.readFileSync(path.join(dir, 'main.js'), 'utf8') + '\n})()', context);
  return {dispatch, shown, copied, writes, poll: () => poll(), tick: () => tick(), control: id => controls.get(id),
    state: id => controls.get(id).state, click: id => controls.get(id).click()};
}
module.exports = {runtime, root};
