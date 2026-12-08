import assert from 'node:assert/strict';
import test from 'node:test';
import { firstPlainKeywordHit } from '../rules-reference.mjs';
import { matchTextActions } from './index.mjs';

const direct = { msgType: 1, content: '订单退款', fromId: 'customer' };
const enabled = { enabled: true, targetType: 'all' };
const group = { ...direct, isGroup: true, senderId: 'member', roomId: 'room', conversationId: 'room' };

test('text rules return the first action in rule order, including an unqualified rule', () => {
  const rule = { ...enabled, targetEligible: true, replies: ['第一条'] };
  const keyword = { ...enabled, targetEligible: true, keywords: ['退款'], replies: ['第二条'] };
  const choose = (pool) => {
    assert.equal(pool, rule.replies);
    return pool[0];
  };
  assert.equal(firstPlainKeywordHit(direct.content, [rule, keyword]), keyword);
  assert.deepEqual(matchTextActions(direct, [rule, keyword], { choose }), [{
    rule, message: direct, text: '第一条', delay: 0, atWxid: null, quote: false,
    ttsReply: null, notes: [], hitKeywords: [], notifyOnly: false,
  }]);
});

test('disabled, solitaire, wrong-target and blocked rules do not get to the render path', () => {
  const rules = [
    { ...enabled, enabled: false },
    { ...enabled, solitaireEnabled: true },
    { ...enabled, targetType: 'room', roomId: 'other' },
    { ...enabled, targetType: 'friend', targetId: 'other' },
    { ...enabled, targetType: 'multi', memberIds: new Set(['other']) },
    { ...enabled, blockWords: ['退款'] },
    { ...enabled, andKeywords: ['换货'] },
    { ...enabled, keywords: ['下单'] },
  ].map((rule) => ({ ...rule, extractPattern: '订单' }));
  assert.deepEqual(matchTextActions(group, rules, { search: () => assert.fail('should stop at a gate') }), []);
  const member = { ...enabled, targetType: 'multi', memberIds: new Set([group.conversationId]) };
  assert.equal(matchTextActions(group, [...rules, member])[0].rule, member);
});

test('selector applies work hours and sender membership before normalized length and shields', () => {
  const message = { ...group, content: 'Ａ🙂' };
  const rule = { ...enabled, keywords: ['甲'] };
  const config = {
    workHours: { work_hours_enabled: true, work_start_min: 540, work_end_min: 600, work_weekdays: [0] },
    listenSenders: ['member'], excludeSenders: ['member'],
    lengthMin: 2, lengthMax: 2, escapePairs: [{ src: 'Ａ', dst: '甲' }],
  };
  const start = new Date(2026, 11, 7, 9, 0);
  const end = new Date(2026, 11, 7, 10, 0);
  assert.equal(matchTextActions(message, [rule], { config, now: start }).length, 1);
  assert.deepEqual(matchTextActions(message, [rule], { config, now: end }), []);
  assert.deepEqual(matchTextActions({ ...message, senderId: 'other' }, [rule], { config, now: start }), []);
  assert.deepEqual(matchTextActions(message, [rule], { config: { ...config, lengthMax: 1 }, now: start }), []);
  assert.deepEqual(matchTextActions(message, [rule], { config: { ...config, shieldWords: '中止 / 甲' }, now: start }), []);
});

test('regex syntax error and no-match reject only that candidate and log configured keyword rejects', () => {
  const invalid = { ...enabled, andKeywords: ['订单'], extractPattern: '[' };
  const miss = { ...enabled, keywords: ['退款'], extractPattern: '货号[0-9]+' };
  const silentMiss = { ...enabled, extractPattern: '换货' };
  const rule = { ...enabled, extractPattern: '(?<topic>退款)', replies: ['确认{0}/{topic}/{9}'] };
  const why = [];
  const [action] = matchTextActions(direct, [invalid, miss, silentMiss, rule], { why });
  assert.equal(action.text, '确认退款/退款/{9}');
  assert.deepEqual(why, [invalid, miss].map((candidate) => [candidate, '关键词命中了，但「正则」没从消息里取到内容']));
  assert.throws(() => matchTextActions(direct, [rule], {
    search: () => { throw new TypeError('matcher failure'); },
  }), /matcher failure/);
});

test('missing and declining functions fall through while a fixed reply keeps its tokens literally', () => {
  const base = { ...enabled, extractPattern: '订单' };
  const unavailable = { ...base, replies: ['{fn:missing}'] };
  const decline = { ...base, replies: ['{fn:decline}'] };
  const rule = { ...enabled, replies: ['{1}/{fn:missing}/{=2+2}'] };
  const why = [];
  const [action] = matchTextActions(direct, [unavailable, decline, rule], {
    why, funcRegistry: { decline: () => false },
  });
  assert.equal(action.text, '{1}/{fn:missing}/{=2+2}');
  assert.deepEqual(why.map(([candidate]) => candidate), [unavailable, decline]);
  assert.match(why[0][1], /「missing」/);
  assert.match(why[1][1], /判定这条消息不回复/);
});

test('private pool selects its millisecond delay and a group uses its ordinary seconds delay', () => {
  const rule = { ...enabled, replies: ['通用'], privateReplies: ['私聊'], delay: 2, privateDelay: 250 };
  const config = { extraDelayMin: 125, extraDelayMax: 20 };
  const opts = { config, delayRandint: (lo, hi) => {
    assert.deepEqual([lo, hi], [125, 125]);
    return lo;
  } };
  const [privateAction] = matchTextActions(direct, [rule], opts);
  assert.deepEqual([privateAction.text, privateAction.delay], ['私聊', 0.375]);
  const [groupAction] = matchTextActions(group, [rule], opts);
  assert.deepEqual([groupAction.text, groupAction.delay], ['通用', 2.125]);
  const [fallback] = matchTextActions(direct, [{ ...rule, privateReplies: [], delay: -1 }], opts);
  assert.deepEqual([fallback.text, fallback.delay], ['通用', 0.125]);
});

test('groups carry mentions, quote, TTS, notes, deduped keywords and notify-only metadata', () => {
  const rule = {
    ...enabled, keywords: ['退款', '订单', '退款'], andKeywords: ['订单'], replies: ['Ｄ'],
    quoteReply: true, atSender: true, voiceConfig: { enabled: true, fallbackText: true },
    useAi: true, imagePath: 'synthetic-image', concatEnabled: true, concatLocator: '订单',
  };
  assert.deepEqual(matchTextActions(group, [rule], {
    config: { notifyOnly: true, escapePairs: [{ src: 'Ｄ', dst: '确认' }] },
  }), [{
    rule, message: group, text: '订单 确认退款', delay: 0, atWxid: 'member', quote: true,
    ttsReply: rule.voiceConfig, hitKeywords: ['订单', '退款'], notifyOnly: true,
    notes: ['规则配置了 AI 回复（首版未执行，使用固定回复）', '规则配置了图片回复（首版未执行）'],
  }]);
  assert.equal(matchTextActions(direct, [rule])[0].atWxid, null);
});

test('metadata-only and empty rendered actions are distinct and can both terminate the walk', () => {
  const rule = { ...enabled, voiceConfig: { enabled: true } };
  const later = { ...enabled, replies: ['later'] };
  const [metadata] = matchTextActions(direct, [rule, later], { config: { notifyOnly: true } });
  assert.equal(metadata.rule, rule);
  assert.equal(metadata.text, null);
  assert.equal(metadata.ttsReply, null);
  assert.equal(metadata.notifyOnly, true);
  const rendered = { ...rule, extractPattern: '退款', replies: ['{fn:empty}'] };
  const [empty] = matchTextActions(direct, [rendered, later], { funcRegistry: { empty: () => '' } });
  assert.equal(empty.text, '');
  assert.equal(empty.ttsReply, rule.voiceConfig);
});

test('the text entry explicitly gates image, voice, card, app card and solitaire inputs', () => {
  const rule = { ...enabled, replies: ['可匹配文字'] };
  for (const msgType of [3, 34, 42, 49]) {
    assert.deepEqual(matchTextActions({ ...group, msgType }, [rule]), []);
  }
  assert.equal(matchTextActions({ content: direct.content }, [rule])[0].rule, rule);
});
