'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'apps', 'opendesk', 'opendesk.app.json'), 'utf8'));
const resources = [
  {id: 'open-api-docs', action: 'opendesk.api-docs', labelKey: 'menu.apiDocs', label: 'API 文档'},
  {id: 'open-examples', action: 'opendesk.examples', labelKey: 'menu.examples', label: '示例代码'},
];

test('the manifest preserves both stable resource item IDs and Official Shell actions', () => {
  for (const resource of resources) {
    const items = manifest.tray.menu.filter(item => item.id === resource.id || item.action === resource.action);
    assert.equal(items.length, 1, resource.id);
    for (const key of Object.keys(resource)) assert.equal(items[0][key], resource[key]);
  }
});

test('both resource menu actions surface missing destinations and failed openers', async () => {
  const activations = [];
  const notices = [];
  const appRuntime = {onAction() {}};
  const context = vm.createContext({
    File: {join: path.posix.join, path: path.posix.resolve, ensureDir() {}},
    System: {getEnv: name => name === 'OPENDESK_APP_DATA_DIR' ? '/app-data' : '', getExecutablePath: () => '/opendesk'},
    Execution: {scriptDir: '/opendesk-app', workdir: '/opendesk-app'},
    automation: {app: appRuntime},
    OpenDeskFlowRunner: {createApp() {}},
    ui: {async toast(message) { notices.push(message); }},
    console: {log() {}, error() {}},
  });
  for (const file of ['flow-runner.js', 'app-controller.js']) {
    const filename = path.join(repo, 'apps', 'opendesk', file);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, {filename});
  }

  let failOpen = false;
  const officialShell = {
    getAction(id) {
      const resource = resources.find(item => item.action === id);
      return resource ? {title: resource.label, visible: true} : null;
    },
    async activate(id) {
      activations.push(id);
      if (failOpen) throw Object.assign(new Error('Open failed'), {stderr: 'Browser unavailable'});
      return {status: 'pending', message: this.getAction(id).title + '暂不可用。'};
    },
  };
  const controller = context.OpenDeskProductAppController.create({
    appRuntime,
    flowRunner: context.OpenDeskProductFlowRunner.create({officialShell}),
    schedulerCenter: {async open() {}, async openCreate() {}},
    about: {async open() {}},
    officialShell,
    logger: {error() {}},
  });

  for (const resource of resources) {
    const item = manifest.tray.menu.find(entry => entry.id === resource.id);
    const event = {id: item.action, source: 'tray-menu'};
    failOpen = false;
    assert.equal(await controller.dispatch(event), true);
    assert.equal(notices.at(-1), resource.label + '暂不可用。');
    failOpen = true;
    assert.equal(await controller.dispatch(event), true);
    assert.equal(notices.at(-1), '无法打开参考资料：' + resource.label + ' · Browser unavailable');
  }
  assert.deepEqual(activations, resources.flatMap(resource => [resource.action, resource.action]));
  assert.equal(notices.length, 4);
});
