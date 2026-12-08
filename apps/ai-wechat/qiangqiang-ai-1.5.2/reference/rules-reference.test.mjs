import assert from 'node:assert/strict';
import test from 'node:test';
import { firstPlainKeywordHit, firstShieldWord, hasShieldWord, senderIsListened, textMatches } from './rules-reference.mjs';

test('matches every required substring and at least one optional substring', () => {
  const rule = { andKeywords: ['订单', '申请'], keywords: ['退款', '退货'] };
  assert.equal(textMatches('订单申请退款', rule), true);
  assert.equal(textMatches('订单申请退货', rule), true);
  assert.equal(textMatches('订单退款', rule), false);
  assert.equal(textMatches('订单申请换货', rule), false);
});

test('a block word vetoes a positive match and empty block entries do nothing', () => {
  const rule = { blockWords: ['', '已退款'], keywords: ['退款'] };
  assert.equal(textMatches('订单已退款', rule), false);
  assert.equal(textMatches('订单待退款', rule), true);
});

test('empty lists and empty entries follow different branches', () => {
  assert.equal(textMatches(null), true);
  assert.equal(textMatches('', { keywords: [''] }), false);
  assert.equal(textMatches('', { andKeywords: [''] }), true);
  assert.equal(textMatches('订单', { andKeywords: ['订单'] }), true);
  assert.equal(textMatches(null, { keywords: ['订单'] }), false);
});

test('keyword matching preserves case, spaces, and Unicode form', () => {
  assert.equal(textMatches('order', { keywords: ['ORDER'] }), false);
  assert.equal(textMatches('退款', { keywords: [' 退款'] }), false);
  assert.equal(textMatches('e\u0301', { keywords: ['é'] }), false);
});

test('plain selection returns the first eligible rule with configured positive words', () => {
  const first = { enabled: true, targetEligible: true, andKeywords: ['订单'] };
  const rules = [
    { enabled: false, targetEligible: true, keywords: ['退款'] },
    { enabled: true, targetEligible: false, keywords: ['退款'] },
    { enabled: true, targetEligible: true },
    { enabled: true, targetEligible: true, keywords: ['退款'], blockWords: ['已退款'] },
    first,
    { enabled: true, targetEligible: true, keywords: ['退款'] },
  ];
  assert.equal(firstPlainKeywordHit('订单已退款', rules), first);
  assert.equal(firstPlainKeywordHit('申请取消', rules), null);
});

test('shield match returns the first configured match after splitting and stripping', () => {
  const words = '换货 / 退款\r\n取消 / ';
  assert.equal(firstShieldWord('取消退款并换货', words), '换货');
  assert.equal(firstShieldWord('申请退款', words), '退款');
  assert.equal(firstShieldWord('取消申请', words), '取消');
  assert.equal(hasShieldWord('申请退款', words), true);
});

test('shield words skip empty segments and use Python whitespace', () => {
  assert.equal(firstShieldWord('退款', ' /\r\n / '), '');
  assert.equal(hasShieldWord('退款', null), false);
  assert.equal(firstShieldWord('退款', '\u0085退款\u001c'), '退款');
  assert.equal(firstShieldWord('退款', '\ufeff退款'), '');
  assert.equal(firstShieldWord('退款', '退款,换货'), '');
});

test('sender membership applies to groups and a nonempty allowlist takes precedence', () => {
  const group = { isGroup: true, senderId: 'synthetic-sender' };
  const excludeSenders = [group.senderId];
  assert.equal(senderIsListened(group, { excludeSenders }), false);
  assert.equal(senderIsListened({ ...group, isGroup: false }, { excludeSenders }), true);
  assert.equal(senderIsListened(group, { listenSenders: ['other-sender'] }), false);
  assert.equal(senderIsListened(group, { listenSenders: [group.senderId], excludeSenders }), true);
  assert.equal(senderIsListened(group), true);
});
