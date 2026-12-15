import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main } from '../../examples/esp32-usb-hid/wechat/main.mjs';
import { readConversationList } from '../../examples/esp32-usb-hid/wechat/messages.mjs';

const win = { id: 'darwin:1:native:2', pid: 1, handle: 2, x: 20, y: 80, width: 880, height: 640,
  exeName: 'WeChat', title: '微信', searchOverlay: 0 };
const line = (text, x, y, width = 84, height = 31, confidence = 1) =>
  ({ text, confidence, bbox: { x, y, width, height } });
const dot = { x: 207, y: 123, width: 18, height: 18, area: 236 };
const number = { x: 199, y: 115, width: 32, height: 32, area: 671 };
const selected = { x: 121, y: 104, width: 479, height: 128, area: 54098 };
const digit = line('3', 50, 40, 48, 64);
const system = '文件传输助手';
const binding = (name, type) => ({ window: win, contact: { name, type, evidence: 'search.png',
  ...(type === 'private' ? { contactLabels: [line(name, 256, 197)], sectionEnds: [line('群聊', 166, 301)] }
    : { section: line('功能', 166, 503), result: line(name, 256, 600) }) } });

function sample({ name = '会话甲', second = '会话乙', header = name, reds = [], greens = [], extra = [],
  digits = [digit], proof, shift = 0, background = '#50a976' } = {}) {
  const frame = { messagesSelected: true, searchPlaceholder: true, target: win, png: 'list.png', titles: [header],
    lines: [line('搜索', 194, 43, 51, 28), line(header, 629, 41, 180), line(name, 235, 132 + shift),
      line(second, 235, 262 + shift), line('会话丙', 235, 392 + shift), ...extra] };
  const ImageColor = {
    getSize: () => [1760, 1280], loadBase64: path => 'image:' + path,
    pixel: (_, x, y) => x === 56 && y === 244 ? '#10c065' : background,
    findColorBlocks: (_, color) => color === '#e75f59' ? reds : greens,
    clip: (image, box) => ({ image, box }), resize: (crop, width, height) => ({ ...crop, width, height }),
  };
  const Vision = { runOCR: ({imagePath, imageBase64}) => {
    if (imagePath) return { lines: frame.lines, provider: 'apple' };
    assert.equal(imageBase64.width, 144);
    assert.deepEqual(imageBase64.box, { x: 197, y: 113, width: 36, height: 36 });
    if (digits instanceof Error) throw digits;
    return { lines: digits, provider: 'apple' };
  } };
  return { frame, ImageColor, Vision, binding: proof };
}

function rows(options) {
  const input = sample(options);
  return readConversationList(input.frame, input).items;
}

const flags = ({ unreadState, unreadCount, conversationType }) => [unreadState, unreadCount, conversationType];

test('badge size and same-row position separate a number, muted dot and red avatar', () => {
  const input = sample({ reds: [number, { ...dot, y: dot.y + 130 }, { ...dot, x: 181, y: dot.y + 290 }],
    extra: [line('3', 207, 123, 15, 18), line('免打扰', 550, 307, 23, 23), line('[10条] 甲：摘要', 235, 437)] });
  const {items} = readConversationList(input.frame, input);
  assert.deepEqual(items.map(flags), [['unread', 3, 'unknown'], ['unread', null, 'unknown'], ['unknown', null, 'unknown']]);
  assert.deepEqual(items[0].signals.badge.bbox, {x: 199, y: 115, width: 32, height: 32});
  assert.deepEqual(items[0].signals.badge.ocr.lines, [digit]);
  assert.equal(items[0].evidence, input.frame.png);
  assert.deepEqual(items[0].raw.at(-1), input.frame.lines.at(-3));
});

test('unknown, contradictory and clipped digits do not erase the unread signal or invent counts', () => {
  for (const digits of [[], [digit, digit], [line('99+', 50, 40, 48, 64)], [line('0', 50, 40, 48, 64)],
    [line('3', 50, 40, 48, 64, 0.6)], [line('3', 0, 0, 48, 64)], new Error('provider failure')]) {
    assert.deepEqual(flags(rows({ reds: [number], digits })[0]), ['unread', null, 'unknown']);
  }
  assert.equal(rows({ reds: [number], extra: [line('8', 207, 123, 15, 18)] })[0].unreadCount, null);
  assert.equal(rows({ reds: [dot], extra: [line('4', 207, 123, 15, 18)] })[0].unreadCount, null);
  assert.equal(rows({ reds: [number], digits: [line('12', 25, 40, 94, 64)] })[0].unreadCount, 12);
});

test('missing pixels, red shapes in the avatar, displaced badges and multiple candidates abstain', () => {
  for (const reds of [[], [{ ...dot, x: 197 }], [{ ...number, y: 136 }], [dot, number], [{ ...dot, area: 324 }],
    [{ ...number, width: 22 }], [{ ...dot, x: 530 }]]) {
    assert.deepEqual(flags(rows({ reds })[0]), ['unknown', null, 'unknown']);
  }
  const {frame} = sample();
  assert.deepEqual(flags(readConversationList(frame).items[0]), ['unknown', null, 'unknown']);
  assert.equal(rows({ shift: 51, reds: [dot] }).length, 0);
  assert.equal(rows({ shift: 12, reds: [dot] })[0].unreadState, 'unknown');
  assert.equal(rows({ extra: [line('第二标题', 235, 132)], reds: [dot] })[0].unreadState, 'unknown');
});

test('a cropped title, a lone row and two copies of one OCR line cannot establish layout', () => {
  const input = sample({ reds: [dot] });
  const title = input.frame.lines[2];
  title.bbox.width = 390;
  assert.equal(readConversationList(input.frame, input).items[0].unreadState, 'unknown');
  for (const lines of [[title], [title, title]]) {
    const list = readConversationList({ ...input.frame, lines }, input);
    assert.equal(list.state, 'row-layout-unconfirmed');
    assert.deepEqual(list.unassigned, lines);
  }
});

test('the active row requires one highlight, title agreement and an unobstructed badge area for read', () => {
  assert.deepEqual(flags(rows({ greens: [selected] })[0]), ['read', null, 'unknown']);
  for (const variant of [{ header: '其他' }, { reds: [dot] }, { greens: [selected, selected] },
    { greens: [{ ...selected, height: 99 }] }, { background: '#ffffff' }, { second: '会话甲' },
    { extra: [line('4', 207, 123, 15, 18)] }]) {
    assert.equal(rows({ greens: [selected], ...variant })[0].unreadState, 'unknown');
  }
});

test('types need selected-row proof, distinct member count or a matching verified search section', () => {
  for (const [name, type] of [[system, 'system'], ['会话甲', 'private']]) {
    const proof = binding(name, type);
    const options = { name, proof, greens: [selected] };
    assert.deepEqual(flags(rows(options)[0]), ['read', null, type]);
    for (const changes of [{ second: name }, { header: '另一个会话' }, { proof: undefined }, { greens: [] },
      { proof: { ...proof, window: { ...win, pid: 999 } } }, { proof: { window: win, contact: { name, type } } },
      { header: name + '（32）' }]) {
      assert.equal(rows({ ...options, ...changes })[0].conversationType, 'unknown');
    }
  }
  assert.equal(rows({ name: '甲+乙', header: '甲＋乙（4）', greens: [selected] })[0].conversationType, 'group');
  assert.equal(rows({ name: '会话甲（4）', greens: [selected] })[0].conversationType, 'unknown');
  assert.equal(rows({ name: '甲+乙', second: '甲＋乙', header: '甲＋乙（4）', greens: [selected] })[0].conversationType, 'unknown');
  assert.equal(rows({ name: '甲…', header: '甲…（4）', greens: [selected] })[0].conversationType, 'unknown');
  assert.equal(rows({ header: '会话甲（4）', greens: [selected], extra: [line('另一标题', 820, 42)] })[0].conversationType, 'unknown');
  assert.equal(rows({ header: '会话甲（4）', greens: [selected], extra: [line('会话甲', 235, 262)] })[0].conversationType, 'unknown');
});

test('a mute icon alone does not mark a row unread and a badge stays on its own namesake', () => {
  const result = rows({ second: '会话甲', extra: [line('免打扰', 550, 177, 23, 23)], reds: [{ ...dot, y: 253 }] });
  assert.deepEqual(result.slice(0, 2).map(flags), [['unknown', null, 'unknown'], ['unread', null, 'unknown']]);
});

test('discard stale, ambiguous and inconsistent section evidence', () => {
  const proof = binding('会话甲', 'private');
  const active = { greens: [selected] };
  for (const changes of [{ sectionEnds: [] }, { sectionEnds: [line('群聊', 166, 120)] },
    { contactLabels: [line('会话甲', 256, 197), line('会话甲', 256, 227)] }, { evidence: null }]) {
    const invalid = { ...proof, contact: { ...proof.contact, ...changes } };
    assert.equal(rows({ ...active, proof: invalid })[0].conversationType, 'unknown');
  }
  const wrong = binding(system, 'system');
  wrong.contact.section.text = '联系人';
  assert.equal(rows({ ...active, name: system, proof: wrong })[0].conversationType, 'unknown');
  const cropped = sample({ ...active, header: '会话甲（12）' });
  cropped.frame.lines[1].bbox.width = 550;
  assert.equal(readConversationList(cropped.frame, cropped).items[0].conversationType, 'unknown');
});

test('both normal stages use the captured image and explicit binding without any input', async () => {
  for (const stage of ['read-list', 'read-visible']) {
    const name = '会话甲';
    const files = new Map([['/old/contact.json', JSON.stringify(binding(name, 'private'))]]);
    const pictures = [];
    const {ImageColor, Vision} = sample({ name, greens: [selected], reds: [{ ...dot, y: dot.y + 130 }] });
    await main({ ImageColor, Vision, Execution: { env: { OPENDESK_WECHAT_STAGE: stage,
      OPENDESK_WECHAT_CONTACT: name, OPENDESK_WECHAT_EVIDENCE: '/run', OPENDESK_WECHAT_BINDING: '/old/contact.json' } },
      File: { isDir: () => true, join: (dir, file) => dir + '/' + file, isFile: path => files.has(path),
        read: path => files.get(path), write: (path, value) => files.set(path, value) },
      window: { list: () => [win], getActiveWindow: async () => win }, console: { log() {} },
      page: { screenshot: async ({path}) => { pictures.push(path); return path; } } });
    const list = JSON.parse(files.get('/run/message-list.json'));
    assert.deepEqual(pictures, [list.evidence]);
    assert.deepEqual(list.items.map(flags), [['read', null, 'private'], ['unread', null, 'unknown'], ['unknown', null, 'unknown']]);
    assert.equal(files.has('/run/message-history.json'), stage === 'read-visible');
  }
});
