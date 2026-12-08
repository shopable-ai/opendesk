import assert from 'node:assert/strict';
import test from 'node:test';
import { applyConcat, applyEscapePairs, passesLength, ruleTargets, targetMatches } from './rule-inputs.mjs';

test('room targeting filters empty IDs and admits a group with a matching target or room ID', () => {
  const rule = { targetType: 'room', targetId: 'one', targetIds: ['', 'one', 'two'], roomId: 'three' };
  assert.deepEqual(ruleTargets(rule), { targets: new Set(['one', 'two']), roomTargets: new Set(['one', 'two', 'three']) });
  assert.equal(targetMatches({ isGroup: true, roomId: 'three' }, rule), true);
  assert.equal(targetMatches({ isGroup: true, roomId: 'four' }, rule), false);
  assert.equal(targetMatches({ isGroup: false, roomId: 'three' }, rule), false);
  assert.equal(targetMatches({ isGroup: true }, { targetType: 'room' }), true);
});

test('friend, all and multi target types use the correct identities', () => {
  const group = { isGroup: true, senderId: 'sender', fromId: 'room', conversationId: 'conversation' };
  assert.equal(targetMatches(group, {}), false);
  assert.equal(targetMatches(group, { targetId: 'room' }), false);
  assert.equal(targetMatches(group, { targetId: 'sender' }), true);
  assert.equal(targetMatches({ ...group, isGroup: false }, { targetId: 'room' }), true);
  assert.equal(targetMatches(group, { targetType: 'all' }), true);
  assert.equal(targetMatches(group, { targetType: 'multi', memberIds: new Set(['sender']) }), false);
  assert.equal(targetMatches(group, { targetType: 'multi', memberIds: new Set(['conversation']) }), true);
});

test('length bounds count Unicode code points and include both endpoints', () => {
  const limits = { lengthMin: 2, lengthMax: 3 };
  assert.equal(passesLength('🙂', limits), false);
  assert.equal(passesLength('🙂字', limits), true);
  assert.equal(passesLength('🙂字字', limits), true);
  assert.equal(passesLength('🙂字字字', limits), false);
  assert.equal(passesLength('', { lengthMin: 0, lengthMax: 0 }), true);
});

test('escape pairs replace literally in order and skip empty endpoints', () => {
  assert.equal(applyEscapePairs('ＡＡ', [{ src: 'Ａ', dst: 'B' }, { src: 'B', dst: '$&' }, { src: '$', dst: '' }]), '$&$&');
});

test('concat inserts after the first marker and preserves the no-match slice rule', () => {
  assert.equal(applyConcat('开始：内容：尾巴', '收到', ' ： '), '开始： 收到内容：尾巴');
  assert.equal(applyConcat('🙂内容', '回覆', '缺少'), '🙂 回覆内容');
  assert.equal(applyConcat('原文', '回覆', ''), '原文 回覆');
});
