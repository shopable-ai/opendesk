import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main } from '../../examples/esp32-usb-hid/wechat/main.mjs';
const name = '示例联系人';
const message = '示例消息？';
const win = { id: 'darwin:20:native:21', pid: 20, handle: 21, title: '微信', exeName: 'WeChat', x: 0, y: 0, width: 880, height: 640 };
const ocr = (text, x, y, width = 48) => ({ text, confidence: 1, bbox: { x: x * 2, y: y * 2, width: width * 2, height: 24 } });

function fixture(stage, { attempt = '', contact, duplicate = false, input = message, result = 'outgoing', locked = false,
  contactType = 'private', section = '功能' } = {}) {
  const system = contactType === 'system';
  const targetName = system ? '文件传输助手' : name;
  const files = new Map([
    ['/run/contact-verified.json', JSON.stringify({ contact: { name: targetName, type: contactType }, window: win })],
    ['/run/focus-draft-after.json', JSON.stringify({ target: win, messagesSelected: true, searchPlaceholder: true,
      titles: [targetName] })],
    ['/run/send-attempt.jsonl', attempt],
    ['/ledger', '1234567890'],
  ]);
  const commands = [];
  const observations = [];
  const popup = { title: 'WeChat', pid: 20, x: 48, y: 35, width: 368, height: 426 };
  let opened = false;
  const searching = () => stage === 'open' && !opened;
  const results = system ? [ocr('六 搜索网络结果', 84, 54, 96), ocr('Q ' + targetName, 86, 86, 92),
    ocr(section, 82, 251, 24), ocr(targetName, 128, 298, 84),
    ...(duplicate ? [ocr(targetName, 128, 340, 84)] : [])]
    : [ocr('联系人', 82, 54, 36), ocr(targetName, 130, 99), ocr('群聊', 83, 151, 24),
      ...(duplicate ? [ocr(targetName, 130, 127)] : [])];
  const isAfterSend = (path) => /\/(send|verify)-after-/.test(path);
  const context = {
    Execution: { env: {
      OPENDESK_WECHAT_STAGE: stage, OPENDESK_WECHAT_EVIDENCE: '/run', OPENDESK_WECHAT_CONTACT: targetName,
      OPENDESK_WECHAT_CONTACT_TYPE: contactType,
      OPENDESK_WECHAT_MESSAGE: message, OPENDESK_WECHAT_HID_HELPER: '/hardware', OPENDESK_ESP32_HID_LEDGER: '/ledger',
    } },
    File: {
      join: (dir, file) => dir + '/' + file,
      isDir: () => true,
      exists: (path) => files.has(path),
      read: (path) => files.get(path),
      write: (path, value) => files.set(path, value),
      open: (path) => ({ tryLock: () => !locked, write: (value) => files.set(path, files.get(path) + value), sync() {}, close() {} }),
    },
    window: { list: () => searching() ? [win, popup] : [win], getActiveWindow: async () => win },
    mouse: { getPos: () => searching() && system ? { x: 170, y: 304 } : { x: 832, y: 606 } },
    page: { screenshot: async ({ path }) => { observations.push(path); return path; } },
    ImageColor: {
      getSize: () => [1760, 1280],
      pixel: (path, x, y) => (x === 56 && y === 244) || (input && !isAfterSend(path) && x === 1630) ||
        (isAfterSend(path) && result === 'outgoing' && x > 1000 && y < 400) ? '#10c065' : '#dfdfdf',
    },
    Vision: { runOCR: ({ imagePath }) => ({ provider: 'apple', lines: [
      ocr(searching() ? targetName : '搜索', 96, 23), ocr(contact ?? targetName, 318, 22), ocr('发送', 821, 600, 22),
      ...(searching() ? results : []),
      ...(!isAfterSend(imagePath) ? (input ? [ocr(input, 322, 512)] : [])
        : result === 'missing' ? [] : [ocr(message, 717, 116)]),
    ] }) },
    Command: { run: async (helper, args) => {
      commands.push({ helper, args, journal: files.get('/run/send-attempt.jsonl') });
      if (searching() && system && args[0] === 'focus-composer') {
        opened = true;
        return { stdout: 'OUTCOME sequence=1234567891 attempted=1 status=acknowledged_idle rc=0' };
      }
      throw Object.assign(new Error('command timeout'), { code: 'TIMEOUT' });
    } },
    console: { log() {} },
    sleep: async () => {},
  };
  return { commands, files, observations, run: () => main(context) };
}

test('multiple private search results stop before any HID command', async () => {
  const f = fixture('open', { duplicate: true });
  await assert.rejects(f.run(), /ambiguous/);
  assert.equal(f.commands.length, 0);
});

test('a changed recipient stops before any HID command', async () => {
  const f = fixture('send', { contact: 'other' });
  await assert.rejects(f.run(), /identity changed/);
  assert.equal(f.commands.length, 0);
});

test('a mismatched draft stops before any HID command', async () => {
  const f = fixture('send', { input: 'unexpected' });
  await assert.rejects(f.run(), /Exact text/);
  assert.equal(f.commands.length, 0);
});

test('an existing attempt and an active lease both block a send before observation', async () => {
  for (const options of [{ attempt: '{"pending":true}\n' }, { locked: true }]) {
    const f = fixture('send', options);
    await assert.rejects(f.run(), /already attempted|another send/i);
    assert.equal(f.commands.length, 0);
    assert.equal(f.observations.length, 0);
  }
});

test('an uncertain command with observed new outgoing text is reconciled read-only', async () => {
  const f = fixture('send');
  await f.run();
  assert.equal(f.commands.length, 1);
  assert.deepEqual(Array.from(f.commands[0].args), ['focus-composer']);
  assert.equal(JSON.parse(f.commands[0].journal).baselineMatches, 0);
  assert.equal(JSON.parse(f.files.get('/run/sent-message.json')).direction, 'outgoing');
  await assert.rejects(f.run(), /already attempted/);
  assert.equal(f.commands.length, 1);
});

test('no outgoing color leaves the result unknown and does not resend', async () => {
  const f = fixture('send', { result: 'unknown' });
  await assert.rejects(f.run(), /outcome unknown/);
  assert.equal(f.commands.length, 1);
  assert.equal(JSON.parse(f.files.get('/run/sent-message.json')).state, 'unknown');
});

test('the unique File Transfer Assistant under 功能 opens and verifies its system title', async () => {
  const f = fixture('open', { contactType: 'system' });
  await f.run();
  assert.deepEqual(f.commands.map(({ args }) => args[0]), ['focus-composer']);
  const { contact } = JSON.parse(f.files.get('/run/contact-verified.json'));
  assert.equal(contact.type, 'system');
  assert.equal(contact.section.text, '功能');
  assert.equal(JSON.parse(f.files.get('/run/conversation-after.json')).titles[0], '文件传输助手');
});

test('missing or ambiguous system function results stop before HID', async () => {
  for (const options of [{ section: '联系人' }, { duplicate: true }]) {
    const f = fixture('open', { contactType: 'system', ...options });
    await assert.rejects(f.run(), /System (function|result)/);
    assert.equal(f.commands.length, 0);
  }
});

test('system draft mode refuses sending before any observation or HID command', async () => {
  const f = fixture('send', { contactType: 'system' });
  await assert.rejects(f.run(), /only supports a File Transfer Assistant draft/);
  assert.equal(f.commands.length, 0);
  assert.equal(f.observations.length, 0);
  assert.equal(f.files.get('/run/send-attempt.jsonl'), '');
});

test('a prior system composer click cannot substitute for current focus', async () => {
  const f = fixture('draft', { contactType: 'system', input: '' });
  await assert.rejects(f.run(), /Live composer focus is unconfirmed/);
  assert.equal(f.commands.length, 0);
  assert.equal(f.observations.length, 5);
});
