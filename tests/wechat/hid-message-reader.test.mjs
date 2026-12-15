import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMessageReader, mergeOlderHistory, readConversationList, readHistory } from '../../examples/esp32-usb-hid/wechat/messages.mjs';

const line = (text, x, y, width = 60, height = 30) => ({ text, confidence: 0.9, bbox: {x, y, width, height} });

const listFrame = { messagesSelected: true, searchPlaceholder: true, target: {searchOverlay: 0}, png: 'list.png',
  lines: [line('会话一', 234, 132), line('09:10', 522, 140, 48, 22), line('摘要一', 234, 174),
    line('会话二', 234, 262), line('摘要二', 234, 304)] };

test('list parsing keeps positions, raw OCR, and unknown fields', () => {
  const {items} = readConversationList(listFrame);
  assert.deepEqual(items.map(({name, preview, timeLabel, unreadCount}) => [name, preview, timeLabel, unreadCount]), [
    ['会话一', '摘要一', '09:10', null], ['会话二', '摘要二', null, null],
  ]);
  assert.equal(items[0].evidence, 'list.png');
  assert.deepEqual(items[0].raw[0].bbox, listFrame.lines[0].bbox);
  assert.equal(readConversationList({...listFrame, lines: listFrame.lines.slice(0, 1)}).state, 'row-layout-unconfirmed');
  assert.throws(() => readConversationList({...listFrame, target: {searchOverlay: 96}}), /unconfirmed/);
});

test('history groups wrapped text only within the same continuous bubble', () => {
  const frame = { png: 'history.png', lines: [line('09:10', 1120, 124), line('第一行', 1440, 218),
    line('第二行', 1440, 260), line('独立气泡', 1440, 302), line('未知内容', 810, 408)] };
  const color = (_, x, y) => x > 710 && y >= 108 && y <= 165 && y !== 148 ? '#95ec69' : '#f5f5f5';
  const result = readHistory(frame, color);
  assert.deepEqual(result.map(({kind, text}) => [kind, text]), [
    ['time-label', '09:10'], ['text-bubble', ['第一行', '第二行'].join('\n')], ['text-bubble', '独立气泡'], ['unclassified', '未知内容'],
  ]);
  assert.equal(result[1].lines.length, 2);
  assert.equal(result[1].direction, 'outgoing');
  const dated = line('12月6日18:48', 1120, 124, 130);
  assert.equal(readHistory({...frame, lines: [dated]}, color)[0].kind, 'time-label');
  assert.equal(readHistory({...frame, lines: [{...dated, confidence: 0.3}]}, color)[0].kind, 'unclassified');
});

test('gray incoming group bubbles group wrapped rows with uneven OCR starts', () => {
  const frame = { png: 'group.png', lines: [line('成员名', 739, 192), line('第一行', 801, 240),
    line('第二行', 762, 286), line('另一个气泡', 767, 350)] };
  const color = (_, x, y) => (x === 371 || x === 373) && ((y >= 117 && y <= 159) || y >= 175) ? '#eeeef0' : '#fafafa';
  const items = readHistory(frame, color);
  assert.deepEqual(items.map(({kind, direction}) => [kind, direction]), [
    ['unclassified', 'unknown'], ['text-bubble', 'incoming'], ['text-bubble', 'incoming'],
  ]);
  assert.deepEqual(items[1].lines.map(({text}) => text), ['第一行', '第二行']);
  assert.deepEqual(items[1].bbox, { x: 762, y: 240, width: 99, height: 76 });
});

test('history keeps raw OCR for a viewport-edge bubble and excludes it from overlap', () => {
  const frame = { png: 'edge.png', lines: [line('边界残行', 1440, 100), line('完整气泡', 1440, 180)] };
  const items = readHistory(frame, () => '#95ec69');
  assert.equal(items[0].clipped, true);
  assert.equal(items[0].kind, 'unclassified');
  assert.deepEqual(items[0].lines[0], frame.lines[0]);
  assert.equal(items[1].kind, 'text-bubble');
  const paintedEdge = { ...frame, lines: [line('可见文字', 1440, 120)] };
  assert.equal(readHistory(paintedEdge, () => '#95ec69')[0].clipped, true);
  assert.equal(readHistory(paintedEdge, (_, x, y) => y > 55 ? '#95ec69' : '#f5f5f5')[0].clipped, undefined);
  const newer = [{ ...bubble('残行', 140), clipped: true }, bubble('锚点', 200)];
  const older = [bubble('残行', 200), bubble('锚点', 260)];
  assert.equal(mergeOlderHistory(newer, older).state, 'overlap-unconfirmed');
});

const bubble = (text, y) => ({ kind: 'text-bubble', direction: 'outgoing', text, bbox: {x: 1440, y} });

test('merge requires a unique chronological overlap and preserves repeated content', () => {
  const newer = ['接点甲', '接点乙', '重复', '重复'].map((text, i) => bubble(text, 120 + i * 50));
  const older = ['较旧', '接点甲', '接点乙'].map((text, i) => bubble(text, 120 + i * 50));
  assert.deepEqual(mergeOlderHistory(newer, older).items.map(item => item.text), ['较旧', '接点甲', '接点乙', '重复', '重复']);
  assert.equal(mergeOlderHistory(newer, older.slice(1).concat(older)).state, 'overlap-unconfirmed');
  assert.equal(mergeOlderHistory(newer.slice(2), newer.slice(2)).state, 'overlap-unconfirmed');
  assert.equal(mergeOlderHistory(newer, newer.slice(0, 2)).state, 'movement-unconfirmed');
  assert.equal(mergeOlderHistory(newer, [bubble('接点甲', 220), bubble('接点乙', 235)]).state, 'movement-unconfirmed');
});

function scrollFixture({ wrongTitle = false, wrongTitleAfter = false, changedBefore = false, changedAfter = false,
  movedWindowBefore = false, steps = 4, frames, uncertainReceipt = false } = {}) {
  const commands = [];
  const reports = new Map();
  const reader = createMessageReader({ ImageColor: {
    loadBase64: value => value, clip: value => value,
    diff: (a, b) => {
      const key = value => frames ? frames[value] : changedBefore && value.includes('bound') || changedAfter && value.includes('after');
      const matched = key(a) === key(b);
      return { matched, diffPixels: matched ? 0 : 42 };
    },
  }, sleep: async () => {} }, { name: '会话一', scrollSteps: steps }, { save: (key, report) => reports.set(key, report) }, {
    detectPage: async png => ({ png, target: { id: 'window-1', pid: 10, handle: 15,
      x: movedWindowBefore && png.includes('bound') ? 130 : 100, y: 250, width: 880, height: 640 },
      lines: frames?.[png] ?? [], titles: [wrongTitle || (wrongTitleAfter && png.includes('after')) ? '其他' : '会话一'] }),
    color: (_, x, y) => frames && x > 710 && y > 55 ? '#95ec69' : '#f5f5f5',
  }, { align: async () => {}, act: async (_, rect, action, args) => {
    commands.push({ rect, action, args });
    if (uncertainReceipt) throw new Error('Uncertain HID receipt');
  } }, {
    requireConversation: frame => { if (frame.titles[0] !== '会话一') throw new Error('Wrong conversation'); return frame; },
  });
  return { ...reader, commands, reports };
}

test('history scroll stops after no change or a changed page without verified overlap', async () => {
  for (const [options, expected] of [[{}, 'no-visible-change'], [{ changedAfter: true }, 'movement-unconfirmed']]) {
    const f = scrollFixture(options);
    await f.scrollHistory();
    assert.deepEqual(f.commands, [{ rect: [307, 53, 866, 490], action: 'scroll', args: [0, -4] }]);
    assert.equal(f.reports.get('history-scroll').stopReason, expected);
  }
});

test('scroll blocks stale viewports, wrong conversations, and invalid step limits', async () => {
  const changed = scrollFixture({ changedBefore: true });
  await changed.scrollHistory();
  assert.equal(changed.reports.get('history-scroll').stopReason, 'viewport-changed-before-scroll');
  assert.deepEqual(changed.commands, []);
  for (const [options, reason] of [[{ wrongTitle: true }, /Wrong conversation/], [{ steps: 5 }, /steps must be/],
    [{ movedWindowBefore: true }, /Window changed before history scroll/]]) {
    const f = scrollFixture(options);
    await assert.rejects(f.scrollHistory(), reason);
    assert.deepEqual(f.commands, []);
  }
});

test('scroll stops without retrying after an uncertain receipt or changed conversation', async () => {
  for (const [options, reason, scrolls] of [[{ uncertainReceipt: true }, /Uncertain HID receipt/, 0],
    [{ wrongTitleAfter: true }, /Wrong conversation/, 1]]) {
    const f = scrollFixture(options);
    await assert.rejects(f.scrollHistory(), reason);
    assert.equal(f.commands.length, 1);
    const report = f.reports.get('history-scroll');
    assert.equal(report.stopReason, 'guard-or-hid-stop');
    assert.equal(report.pages.length, 1);
    assert.equal(report.scrolls, scrolls);
  }
});

test('bound scroll merges older pages against the previous viewport and stops at the step limit', async () => {
  const page = names => names.map((text, i) => line(text, 1440, 120 + i * 60));
  const first = page(['丁', '戊', '己']);
  const second = page(['乙', '丙', '丁', '戊']);
  const third = page(['甲', '乙', '丙', '丁']);
  const f = scrollFixture({ steps: 2, frames: { 'history-before': first, 'history-bound-1': first,
    'history-after-1': second, 'history-bound-2': second, 'history-after-2': third } });
  await f.scrollHistory();
  const report = f.reports.get('history-scroll');
  assert.equal(report.stopReason, 'step-limit');
  assert.equal(f.commands.length, 2);
  assert.deepEqual(report.pages.slice(1).map(({overlap}) => overlap.minShiftPixels), [120, 60]);
  assert.deepEqual(report.items.map(({text}) => text), ['甲', '乙', '丙', '丁', '戊', '己']);
});
