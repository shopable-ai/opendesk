'use strict';

// Host-side tests for the release-owned Official Shell helper. These tests
// exercise injected Runtime seams; they do not claim native UI or App Shell
// lifecycle verification.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..', '..');
const shellFile = path.join(repo, 'apps', 'opendesk', 'official-shell.js');
const runnerFile = path.join(repo, 'apps', 'opendesk', 'flow-runner', 'controller.js');
const appControllerFile = path.join(repo, 'apps', 'opendesk', 'app-controller.js');
vm.runInThisContext(fs.readFileSync(shellFile, 'utf8'), {filename: shellFile});
vm.runInThisContext(fs.readFileSync(runnerFile, 'utf8'), {filename: runnerFile});
vm.runInThisContext(fs.readFileSync(appControllerFile, 'utf8'), {filename: appControllerFile});
const Shell = globalThis.OpenDeskOfficialShell;
const Runner = globalThis.OpenDeskFlowRunner;
const ProductAppController = globalThis.OpenDeskProductAppController;
const asset = fs.readFileSync(path.join(repo, 'apps', 'opendesk', 'assets', 'product.odcfg'), 'utf8');
const sourceConfig = JSON.parse(fs.readFileSync(path.join(repo, 'configs', 'product.json'), 'utf8'));
const OBFUSCATION_KEY = 'OpenDeskOfficialShell/v1';
const OPENDESK_HOMEPAGE_URL = sourceConfig.actions.home.url;
const OPENDESK_EXAMPLES_URL = sourceConfig.actions.examples.url;
const OPENDESK_API_DOCS_URL = sourceConfig.actions.apiDocs.url;

function checksum16(bytes) {
  let sum = 0;
  for (const byte of bytes) sum = (sum + byte) & 0xffff;
  return sum.toString(16).padStart(4, '0');
}

function encodeConfig(value) {
  const payload = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  let hex = '';
  for (let index = 0; index < payload.length; index++) {
    const byte = payload[index] ^ OBFUSCATION_KEY.charCodeAt(index % OBFUSCATION_KEY.length);
    hex += byte.toString(16).padStart(2, '0');
  }
  return `ODCFG1:${checksum16(payload)}\n${hex}\n`;
}

function config(overrides = {}) {
  return {
    schemaVersion: 1,
    actions: {
      home: {visible: true, url: OPENDESK_HOMEPAGE_URL},
      help: {visible: true, url: ''},
      examples: {visible: true, url: OPENDESK_EXAMPLES_URL},
      apiDocs: {visible: true, url: OPENDESK_API_DOCS_URL},
      customize: {visible: true, url: ''},
      marketplace: {visible: false, url: ''},
      upgrade: {visible: false, url: ''},
      ...overrides,
    },
  };
}

function officialActionID(name) {
  return name === 'apiDocs' ? 'opendesk.api-docs' : `opendesk.${name}`;
}

function fileAPI() {
  return {
    join: path.join,
    read: file => fs.readFileSync(file, 'utf8'),
    exists: file => fs.existsSync(file),
  };
}

function createFixture(configText, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opendesk-official-shell-'));
  fs.mkdirSync(path.join(root, 'assets'));
  if (configText !== undefined) fs.writeFileSync(path.join(root, 'assets', 'product.odcfg'), configText);
  if (options.plaintextText !== undefined) {
    fs.writeFileSync(path.join(root, 'assets', 'product.json'), options.plaintextText);
  }
  if (options.legacyConfigText !== undefined) {
    fs.writeFileSync(path.join(root, 'assets', 'official-shell.odcfg'), options.legacyConfigText);
  }
  const calls = [];
  const warnings = [];
  const shell = Shell.create({
    file: fileAPI(),
    command: {run: async (...args) => { calls.push(args); return {exitCode: 0, stdout: '', stderr: ''}; }},
    system: {
      product: {website: options.productWebsite || OPENDESK_HOMEPAGE_URL},
      getPlatformInfo: () => ({os: options.os || 'darwin'}),
    },
    execution: {workdir: root},
    packageRoot: root,
    logger: {warn: message => warnings.push(message)},
  });
  return {root, shell, calls, warnings};
}

test('the bundled Official Shell config matches the maintained plaintext source', () => {
  assert.deepEqual(Shell.parseConfig(asset), sourceConfig);
});

for (const [name, mutate, expected] of [
  ['invalid header', value => value.replace('ODCFG1:', 'ODCFG0:'), /header is invalid/],
  ['invalid checksum', value => value.replace(/^ODCFG1:[0-9a-f]+/i, 'ODCFG1:ffff'), /checksum mismatch/],
  ['invalid hex', value => value.replace(/\n[0-9a-f]+\n$/i, '\nnot-hex\n'), /not valid hex/],
  ['invalid JSON', () => encodeConfig('not-json'), /Unexpected token|JSON/],
  ['invalid schemaVersion', () => {
    const value = config();
    value.schemaVersion = 99;
    return encodeConfig(value);
  }, /schemaVersion is unsupported/],
]) {
  test(`parseConfig rejects ${name}`, () => assert.throws(() => Shell.parseConfig(mutate(asset)), expected));
}

test('validateConfig rejects non-HTTPS URLs and hidden core actions', () => {
  assert.throws(() => Shell.validateConfig(config({help: {visible: true, url: 'javascript:alert(1)'}})), /only accepts https/);
  assert.throws(() => Shell.validateConfig(config({help: {visible: true, url: 'https://'}})), /only accepts https/);
  assert.throws(() => Shell.validateConfig(config({help: {visible: true, url: 'https://example.com/\n--not-a-url'}})), /only accepts https/);
  assert.throws(() => Shell.validateConfig(config({home: {visible: true, url: 'javascript:alert(1)'}})), /only accepts https/);
  assert.throws(() => Shell.validateConfig(config({home: {visible: true, url: ''}})), /requires an https URL/);
  assert.throws(() => Shell.validateConfig(config({home: {visible: false, url: OPENDESK_HOMEPAGE_URL}})), /core action cannot be hidden/);
  assert.throws(() => Shell.validateConfig(config({help: {visible: false, url: ''}})), /core action cannot be hidden/);
  assert.throws(() => Shell.validateConfig(config({customize: {visible: false, url: ''}})), /core action cannot be hidden/);
  assert.throws(() => Shell.validateConfig(config({examples: {visible: false, url: ''}})), /core action cannot be hidden/);
  assert.throws(() => Shell.validateConfig(config({apiDocs: {visible: false, url: ''}})), /core action cannot be hidden/);
  assert.deepEqual(Shell.validateConfig(config()), config());
});


test('flowDistribution accepts only public production HTTPS prefixes and public release roots', () => {
  const root = '00'.repeat(32);
  const valid = {
    ...config(),
    flowDistribution: {
      resolver: 'static',
      metadataBaseUrl: 'https://downloads.example.test/opendesk/',
      artifactBaseUrl: 'https://cdn.example.test/flows/',
      releaseRoots: {'release-root-1': root},
    },
  };
  assert.deepEqual(Shell.validateConfig(valid), valid);

  for (const metadataBaseUrl of [
    'http://127.0.0.1:51807/',
    'https://127.0.0.1/',
    'https://10.0.0.1/',
    'https://192.168.1.5/',
    'https://[::1]/',
    'https://localhost/',
    'https://printer.local/',
    'https://intranet/',
  ]) {
    assert.throws(() => Shell.validateConfig({
      ...valid,
      flowDistribution: {...valid.flowDistribution, metadataBaseUrl},
    }), /metadataBaseUrl/);
  }
  assert.throws(() => Shell.validateConfig({
    ...valid,
    flowDistribution: {...valid.flowDistribution, releaseRoots: {'release-root-1': '00'}},
  }), /release root/);
});
test('validateConfig rejects missing actions, unknown actions and unknown fields', () => {
  const missing = config();
  delete missing.actions.upgrade;
  assert.throws(() => Shell.validateConfig(missing), /missing action: upgrade/);
  assert.throws(() => Shell.validateConfig(config({unknown: {visible: true, url: 'https://example.com'}})), /unknown action: unknown/);
  assert.throws(() => Shell.validateConfig({...config(), unexpected: true}), /unknown field: unexpected/);
  assert.throws(() => Shell.validateConfig(config({help: {visible: true, url: '', extra: true}})), /unknown field: help\.extra/);

  const backwardCompatible = config();
  delete backwardCompatible.actions.examples;
  delete backwardCompatible.actions.apiDocs;
  assert.deepEqual(Shell.validateConfig(backwardCompatible), backwardCompatible);
});

const contactLink = {id: 'contact-2', labelKey: 'menu.support.Contact-2', url: 'https://support.example/联系?topic=OpenDesk%20App'};

test('supportMenu preserves row order and distinguishes the default from an empty menu', () => {
  assert.deepEqual(Shell.parsePlaintextConfig(JSON.stringify({...config(), supportMenu: null})), config());
  assert.deepEqual(Shell.parseConfig(encodeConfig({...config(), supportMenu: []})).supportMenu, []);

  const value = {...config(), supportMenu: [
    {id: 'customize'},
    {...contactLink, url: '  ' + contactLink.url + '  '},
    {id: 'help', labelKey: '', url: ''},
    {id: 'home'},
  ]};
  const expected = [{id: 'customize'}, contactLink, {id: 'help'}, {id: 'home'}];
  for (const parsed of [Shell.parsePlaintextConfig(JSON.stringify(value)), Shell.parseConfig(encodeConfig(value))]) {
    assert.deepEqual(parsed.supportMenu, expected);
    assert.ok(Object.isFrozen(parsed.supportMenu));
    assert.ok(parsed.supportMenu.every(Object.isFrozen));
  }
});

test('supportMenu rejects malformed rows, missing fields and ambiguous IDs', () => {
  for (const [supportMenu, expected] of [
    [{id: 'home'}, /must be an array/],
    [[null], /row must be an object/],
    [[[]], /row must be an object/],
    [[{}], /invalid id/],
    [[{id: null}], /invalid id/],
    [[{id: 1}], /invalid id/],
    ...[' Home', 'Home', 'home ', 'home\n', '2home', 'home_page', 'home--page', 'home-'].map(id => [[{id}], /invalid id/]),
    [[{id: 'home'}, {id: 'home'}], /duplicate ID/],
    [[contactLink, contactLink], /duplicate ID/],
    [[{id: 'home', extra: true}], /unknown field: extra/],
    [[{id: 'help', labelKey: contactLink.labelKey}], /reference cannot set/],
    [[{id: 'home', url: ' '}], /reference cannot set/],
    [[{id: 'customize', url: contactLink.url}], /reference cannot set/],
    [[{id: 'contact', url: contactLink.url}], /requires a menu labelKey/],
    [[{id: 'contact', labelKey: contactLink.labelKey}], /requires an https URL/],
    [[{...contactLink, labelKey: 1}], /must be strings/],
    [[{...contactLink, url: false}], /must be strings/],
    ...['menuXcontact', 'menu._contact', 'menu.', 'contact', ' menu.contact', 'menu.contact '].map(labelKey => [[{...contactLink, labelKey}], /requires a menu labelKey/]),
    ...['', '  ', null, 'http://support.example', 'https://', 'https://a.example/two words'].map(url => [[{...contactLink, url}], /requires an https URL/]),
  ]) {
    const value = {...config(), supportMenu};
    assert.throws(() => Shell.parsePlaintextConfig(JSON.stringify(value)), expected, JSON.stringify(supportMenu));
    assert.throws(() => Shell.parseConfig(encodeConfig(value)), expected, JSON.stringify(supportMenu));
  }
});

test('configured support links dispatch only from tray-menu and open the selected config URL', async () => {
  const otherLink = {...contactLink, id: 'community', url: 'https://support.example/community'};
  const helpUrl = 'https://support.example/help';
  const fixture = createFixture(encodeConfig({
    ...config({help: {visible: true, url: helpUrl}}),
    supportMenu: [otherLink, {id: 'help'}, contactLink],
  }));
  try {
    const controller = ProductAppController.create({
      appRuntime: {onAction() {}},
      flowRunner: {open() {}},
      schedulerCenter: {open() {}, openCreate() {}},
      about: {open() {}},
      officialShell: fixture.shell,
    });
    const id = 'opendesk.support.' + contactLink.id;
    const event = {id, url: otherLink.url, payload: {url: otherLink.url}};
    assert.equal(await controller.dispatch(event), false);
    assert.equal(await controller.dispatch({...event, source: 'main-window'}), false);
    assert.equal(await controller.dispatch({id: 'opendesk.support.unknown', source: 'tray-menu', url: otherLink.url}), false);
    assert.equal(await controller.dispatch({id: 'opendesk.support.help', source: 'tray-menu'}), false);
    assert.equal(fixture.calls.length, 0);
    assert.equal(await controller.dispatch({...event, source: 'tray-menu'}), true);
    assert.equal(await controller.dispatch({id: 'opendesk.help', source: 'main-window'}), true);
    assert.deepEqual(fixture.calls.map(([executable, args]) => [executable, args]), [
      ['/usr/bin/open', [contactLink.url]],
      ['/usr/bin/open', [helpUrl]],
    ]);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('an invalid protected supportMenu falls back without loading valid plaintext links', async () => {
  const fixture = createFixture(encodeConfig({...config(), supportMenu: [{id: 'contact-2'}]}), {
    plaintextText: JSON.stringify({...config(), supportMenu: [contactLink]}),
  });
  try {
    assert.equal(fixture.shell.state().configSource, 'fallback');
    assert.match(fixture.shell.state().configError, /requires a menu labelKey/);
    assert.equal(fixture.shell.getAction('opendesk.home').visible, true);
    await assert.rejects(fixture.shell.activate('opendesk.support.contact-2'), /unknown official action/);
    assert.equal(fixture.calls.length, 0);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('fixed product basename prefers protected config and never reads sibling plaintext', () => {
  const protectedConfig = config({help: {visible: true, url: 'https://protected.example/help'}});
  const plaintextConfig = config({help: {visible: true, url: 'https://plaintext.example/help'}});
  const fixture = createFixture(encodeConfig(protectedConfig), {
    plaintextText: JSON.stringify(plaintextConfig),
  });
  try {
    assert.equal(fixture.shell.state().configSource, 'bundle');
    assert.equal(fixture.shell.state().configFormat, 'ODCFG1');
    assert.equal(fixture.shell.getAction('opendesk.help').url, 'https://protected.example/help');
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('corrupt protected config fails closed instead of downgrading to sibling plaintext', () => {
  const plaintextConfig = config({help: {visible: true, url: 'https://plaintext.example/help'}});
  const fixture = createFixture('ODCFG1:ffff\n00\n', {
    plaintextText: JSON.stringify(plaintextConfig),
  });
  try {
    assert.equal(fixture.shell.state().configSource, 'fallback');
    assert.equal(fixture.shell.state().configFormat, 'fallback');
    assert.match(fixture.shell.state().configError, /checksum mismatch/);
    assert.equal(fixture.shell.getAction('opendesk.help').url, '');
    assert.ok(fixture.warnings.length > 0);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('plaintext config is a development fallback only when protected config is absent', () => {
  const fixture = createFixture(undefined, {
    plaintextText: JSON.stringify(config({help: {visible: true, url: 'https://plaintext.example/help'}})),
  });
  try {
    assert.equal(fixture.shell.state().configSource, 'plaintext');
    assert.equal(fixture.shell.state().configFormat, 'json');
    assert.equal(fixture.shell.getAction('opendesk.help').url, 'https://plaintext.example/help');
    assert.equal(fixture.warnings.length, 0);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('legacy official-shell basename is not a second configuration source', () => {
  const fixture = createFixture(undefined, {legacyConfigText: asset});
  try {
    assert.equal(fixture.shell.state().configSource, 'fallback');
    assert.match(fixture.shell.state().configError, /file is missing/);
    assert.equal(fixture.shell.getAction('opendesk.help').url, '');
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('missing and corrupt config fail safe to visible pending core actions', async () => {
  const invalidSchema = config();
  invalidSchema.schemaVersion = 99;
  for (const configText of [
    undefined,
    asset.replace(/^ODCFG1:/, 'ODCFG0:'),
    encodeConfig(invalidSchema),
    encodeConfig(config({help: {visible: false, url: ''}})),
  ]) {
    const fixture = createFixture(configText);
    try {
      assert.equal(fixture.shell.state().configSource, 'fallback');
      assert.ok(fixture.warnings.length > 0);
      assert.equal(fixture.shell.getAction('opendesk.home').visible, true);
      assert.equal(fixture.shell.getAction('opendesk.home').url, '');
      assert.equal(fixture.shell.getAction('opendesk.help').visible, true);
      assert.equal(fixture.shell.getAction('opendesk.customize').visible, true);
      assert.equal(fixture.shell.getAction('opendesk.examples').visible, true);
      assert.equal(fixture.shell.getAction('opendesk.api-docs').visible, true);
      assert.equal(fixture.shell.getAction('opendesk.marketplace').visible, false);
      assert.equal(fixture.shell.getAction('opendesk.upgrade').visible, false);
      assert.deepEqual(await fixture.shell.activate('opendesk.help'), {
        status: 'pending', actionId: 'opendesk.help', message: '帮助中心待开放。',
      });
      assert.deepEqual(await fixture.shell.activate('opendesk.customize'), {
        status: 'pending', actionId: 'opendesk.customize', message: '定制自动化服务待开放。',
      });
      assert.equal(fixture.calls.length, 0);
    } finally {
      fs.rmSync(fixture.root, {recursive: true, force: true});
    }
  }
});

test('a bundled homepage that disagrees with System.product.website fails closed', () => {
  const fixture = createFixture(encodeConfig(config()), {
    productWebsite: 'https://github.com/shopable-ai/opendesk#different',
  });
  try {
    assert.equal(fixture.shell.state().configSource, 'fallback');
    assert.match(fixture.shell.state().configError, /does not match System\.product\.website/);
    assert.equal(fixture.shell.getAction('opendesk.home').url, '');
    assert.ok(fixture.warnings.length > 0);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('every visible bundled action opens its configured HTTPS URL', async () => {
  const fixture = createFixture(asset);
  try {
    const visible = Object.entries(sourceConfig.actions).filter(([, action]) => action.visible);
    assert.equal(sourceConfig.actions.marketplace.visible, true);
    for (const [name, action] of visible) {
      assert.equal(new URL(action.url).protocol, 'https:');
      const actionId = officialActionID(name);
      const result = await fixture.shell.activate(actionId);
      assert.equal(result.status, 'opened');
      assert.equal(result.actionId, actionId);
    }
    assert.equal(fixture.calls.length, visible.length);
    assert.deepEqual(fixture.calls.map(call => call[0]), visible.map(() => '/usr/bin/open'));
    assert.deepEqual(fixture.calls.map(call => call[1]), visible.map(([, action]) => [action.url]));
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('marketplace opens only a configured HTTPS URL', async () => {
  const target = 'https://example.com/mini-apps';
  const replacement = createFixture(encodeConfig(config({marketplace: {visible: true, url: target}})));
  const missing = createFixture(encodeConfig(config({marketplace: {visible: true, url: ''}})));
  try {
    assert.equal((await replacement.shell.activate('opendesk.marketplace')).status, 'opened');
    assert.deepEqual(replacement.calls[0].slice(0, 2), ['/usr/bin/open', [target]]);
    assert.equal((await missing.shell.activate('opendesk.marketplace')).status, 'unavailable');
    assert.equal(missing.calls.length, 0);
    assert.throws(() => Shell.validateConfig(config({marketplace: {visible: true, url: 'file:///tmp/other.html'}})), /only accepts https/);
  } finally {
    fs.rmSync(replacement.root, {recursive: true, force: true});
    fs.rmSync(missing.root, {recursive: true, force: true});
  }
});

test('unknown action activation rejects without invoking an external handler', async () => {
  const fixture = createFixture(asset);
  try {
    await assert.rejects(() => fixture.shell.activate('opendesk.unknown'), /unknown official action/);
    assert.equal(fixture.calls.length, 0);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('hidden marketplace and upgrade actions are unavailable', async () => {
  const fixture = createFixture(encodeConfig(config()));
  try {
    assert.equal(fixture.shell.state().configSource, 'bundle');
    assert.deepEqual(await fixture.shell.activate('opendesk.marketplace'), {
      status: 'unavailable', actionId: 'opendesk.marketplace', message: '应用市场暂未开放。',
    });
    assert.deepEqual(await fixture.shell.activate('opendesk.upgrade'), {
      status: 'unavailable', actionId: 'opendesk.upgrade', message: '升级专业版暂未开放。',
    });
    assert.equal(fixture.calls.length, 0);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('HTTPS activation uses platform executable and an argument array', async () => {
  const target = 'https://example.com/help?next=%3Becho%20injected';
  for (const [osName, executable] of [
    ['darwin', '/usr/bin/open'],
    ['windows', 'explorer.exe'],
    ['linux', 'xdg-open'],
  ]) {
    const fixture = createFixture(encodeConfig(config({help: {visible: true, url: target}})));
    const shell = Shell.create({
      file: fileAPI(),
      command: {run: async (...args) => { fixture.calls.push(args); return {exitCode: 0, stdout: '', stderr: ''}; }},
      system: {
        product: {website: OPENDESK_HOMEPAGE_URL},
        getPlatformInfo: () => ({os: osName}),
      },
      execution: {workdir: fixture.root},
      packageRoot: fixture.root,
      logger: {warn: message => fixture.warnings.push(message)},
    });
    try {
      assert.deepEqual(await shell.activate('opendesk.help'), {
        status: 'opened', actionId: 'opendesk.help', message: '已打开帮助与支持。',
      });
      assert.equal(fixture.calls.length, 1);
      assert.equal(fixture.calls[0][0], executable);
      assert.deepEqual(fixture.calls[0][1], [target]);
      assert.equal(typeof fixture.calls[0][1], 'object');
      assert.equal(fixture.warnings.length, 0);
    } finally {
      fs.rmSync(fixture.root, {recursive: true, force: true});
    }
  }
});

test('invalid URL config falls back without invoking an external handler', async () => {
  const fixture = createFixture(encodeConfig(config({help: {visible: true, url: 'file:///tmp/fake'}})));
  try {
    assert.equal(fixture.shell.state().configSource, 'fallback');
    assert.match(fixture.shell.state().configError, /only accepts https/);
    assert.deepEqual(await fixture.shell.activate('opendesk.help'), {
      status: 'pending', actionId: 'opendesk.help', message: '帮助中心待开放。',
    });
    assert.equal(fixture.calls.length, 0);
  } finally {
    fs.rmSync(fixture.root, {recursive: true, force: true});
  }
});

test('product Flow Runner emits only supported Custom UI HTML elements', () => {
  const html = Runner.buildListHTML([{name: 'example.js'}], {
    configValid: true,
    configError: '',
    loadError: null,
    loading: false,
    running: false,
    rowCapacity: 32,
    selectedEntryKeys: new Set(),
    runnableRoot: '/tmp/recipes',
    statusMessage: '',
  });
  const supported = new Set(['html', 'head', 'body', 'meta', 'title', 'style', 'div', 'section', 'main', 'header', 'footer', 'button', 'span', 'p', 'label', 'strong', 'em', 'img', 'input', 'select', 'option']);
  for (const match of html.matchAll(/<\/?([a-z][a-z0-9]*)\b/gi)) {
    assert.equal(supported.has(match[1].toLowerCase()), true, `unsupported Custom UI element <${match[1]}>`);
  }
  assert.match(html, /class="title">自动化/);
});

test('product runner owns current official actions and keeps future actions out of the UI', () => {
  const main = fs.readFileSync(path.join(repo, 'apps', 'opendesk', 'main.js'), 'utf8');
  const productRunner = fs.readFileSync(path.join(repo, 'apps', 'opendesk', 'flow-runner.js'), 'utf8');
  assert.match(main, /OpenDeskProductFlowRunner\.create\(\{\s*officialShell\s*[,}]/);
  assert.match(productRunner, /opendesk\.home/);
  assert.match(productRunner, /opendesk\.help/);
  assert.match(productRunner, /opendesk\.customize/);
  assert.doesNotMatch(productRunner, /opendesk\.marketplace|opendesk\.upgrade/);
});
