import assert from 'node:assert/strict';
import test from 'node:test';
import { allowsReplyAt, missingFunctions, normalizeWorkHours, renderTemplate } from './template.mjs';

test('literal and empty templates preserve their text without a capture match', () => {
  assert.equal(renderTemplate('  您好 '), '  您好 ');
  assert.equal(renderTemplate(''), '');
  assert.equal(renderTemplate('金额 {1.5}'), '金额 {1.5}');
});

test('capture tokens address the whole match and numbered and named groups', () => {
  const match = /(?<order>\d+)-(\w+)/.exec('A42-pickup');
  assert.equal(renderTemplate('{0} / {1} / {02} / {２} / {order}', match), '42-pickup / 42 / pickup / pickup / 42');
});

test('unmatched optional groups go empty and nonexistent groups keep their token', () => {
  const match = /A(?<extra>B)?/.exec('A');
  assert.equal(renderTemplate('[{1}][{extra}][{2}][{unknown}]', match), '[][][{2}][{unknown}]');
  assert.equal(renderTemplate('{1}', /(\{0\})/.exec('{0}')), '{0}');
});

test('missing function names are unique in first-seen order and tested by key membership', () => {
  const template = '{fn:missing_2}{fn:present}{fn:missing_1}{fn:missing_2}{fn:中文}{fn:X中}{fn:no-way}';
  assert.deepEqual(missingFunctions(template, new Map([['present', null]])), ['missing_2', 'missing_1', 'X中']);
  assert.deepEqual(missingFunctions('{fn:toString}', {}), ['toString']);
  assert.deepEqual(missingFunctions('{fn:toString}', { toString: null }), []);
  assert.deepEqual(missingFunctions('普通回复'), []);
});

test('callbacks receive message, time and positional captures and run once per token occurrence', () => {
  const match = /A(B)?/.exec('A');
  const when = new Date(2026, 11, 7, 9);
  const calls = [];
  const funcRegistry = { demo: (...args) => {
    calls.push(args);
    return '{0}' + calls.length;
  } };
  const text = renderTemplate('{fn:demo}/{fn:demo}', match, { message: '订单A', funcRegistry, when });
  assert.equal(text, 'A2/A2');
  assert.deepEqual(calls, [['订单A', when, ['']], ['订单A', when, ['']]]);
});

test('without numbered captures callbacks receive the entire match', () => {
  const match = /订单/.exec('我的订单');
  const text = renderTemplate('{fn:demo}', match, { funcRegistry: new Map([['demo', (_, __, groups) => groups[0]]]) });
  assert.equal(text, '订单');
});

test('an unavailable function or non-string result declines the template immediately', () => {
  const match = /A/.exec('A');
  const funcRegistry = { zero: () => 0, empty: () => '', later: () => assert.fail('must not run') };
  assert.equal(renderTemplate('{fn:missing}{fn:later}', match, { funcRegistry }), null);
  assert.equal(renderTemplate('{fn:zero}{fn:later}', match, { funcRegistry }), null);
  assert.deepEqual(missingFunctions('{fn:zero}', funcRegistry), []);
  assert.equal(renderTemplate('{fn:empty}', match, { funcRegistry }), '');
});

test('function substitution is a single pass and callback errors propagate', () => {
  const match = /A/.exec('A');
  const funcRegistry = { once: () => '{fn:never}', never: () => assert.fail('must not run') };
  assert.equal(renderTemplate('{fn:once}', match, { funcRegistry }), '{fn:never}');
  assert.throws(() => renderTemplate('{fn:once}', match, { funcRegistry: { once: () => { throw new Error('callback'); } } }), /callback/);
});

test('math tokens follow arithmetic precedence and the PE operator allowlist', () => {
  assert.equal(renderTemplate('{=1+2*3}/{=(-2)**2}/{=-2**2}/{=2**3**2}'), '7/4/-4/512');
  assert.equal(renderTemplate('{=-7//3}/{=-7%3}/{=7%-3}/{=1//0.1}'), '-3/2/-2/9');
  assert.equal(renderTemplate('{=（３ x ２＋８÷４）✕２}/{=1e-5}'), '16/1e-05');
});

test('math reads raw numbered captures then normalizes punctuation and fullwidth arithmetic', () => {
  const match = /(：２＋３；)\/(７)/.exec('：２＋３；/７');
  assert.equal(renderTemplate('{=g1*2} / {=g2×2} / {=g99}', match), '8 / 14 / ');
  assert.equal(renderTemplate('{fn:math}/{1}', match, { funcRegistry: { math: () => '{=g2+1}' } }), '8/：２＋３；');
  assert.equal(renderTemplate('{1}', /(\{=2\+2\})/.exec('{=2+2}')), '{=2+2}');
});

test('math allows numeric conversions, half-even rounding, abs and the identity alias', () => {
  assert.equal(renderTemplate('{=int(-2.9)} {=float(2)} {=abs(-4)} {=eval(2+3)}'), '-2 2 4 5');
  assert.equal(renderTemplate('{=round(2.5)} {=round(3.5)} {=round(2.675,2)} {=round(350,-2)}'), '2 4 2.67 400');
});

test('invalid arithmetic, unsupported syntax and guarded powers replace only the math token with empty text', () => {
  const errors = ['1/0', '2**65', '2**-65', '(-1000001)**1', 'missing(2)', 'abs.__call__(1)', 'eval("2+3")',
    '[1,2]', '1 or 2', '1+'.repeat(257) + '1'];
  for (const expression of errors) assert.equal(renderTemplate('a{=' + expression + '}b'), 'ab', expression);
  assert.equal(renderTemplate('{=2**64}/{=1000000**1}'), '18446744073709551616/1000000');
});

test('normalization converts and clamps minutes and sorts selected weekdays', () => {
  assert.deepEqual(normalizeWorkHours({
    work_hours_enabled: -1, work_start_min: -12, work_end_min: '2_000',
    work_weekdays: [5, '2', 2.9, true, '３', '-1', 7, '1.5', null, {}],
  }), {
    work_hours_enabled: true, work_start_min: 0, work_end_min: 1440, work_weekdays: [2, 3, 5],
  });
  assert.equal(normalizeWorkHours({ work_hours_enabled: 'true' }).work_hours_enabled, false);
  assert.equal(normalizeWorkHours({ work_start_min: '５４０' }).work_start_min, 540);
});

test('invalid, equal and reversed ranges become the full day and empty weekdays become every day', () => {
  for (const [start, end] of [[1200, 300], [540, 540], [1600, 1800], [100, 'bad']]) {
    const config = normalizeWorkHours({ work_hours_enabled: true, work_start_min: start, work_end_min: end,
      work_weekdays: [false, 'bad', 7] });
    assert.deepEqual(config, { work_hours_enabled: true, work_start_min: 0, work_end_min: 1440,
      work_weekdays: [0, 1, 2, 3, 4, 5, 6] });
    assert.equal(allowsReplyAt(config, new Date(2026, 11, 6, 23, 59)), true);
  }
});

test('reply gate checks weekday and includes the start minute while excluding the end minute', () => {
  const config = normalizeWorkHours({ work_hours_enabled: true, work_start_min: 540, work_end_min: 1020, work_weekdays: [0] });
  assert.equal(allowsReplyAt(config, new Date(2026, 11, 7, 8, 59, 59)), false);
  assert.equal(allowsReplyAt(config, new Date(2026, 11, 7, 9, 0)), true);
  assert.equal(allowsReplyAt(config, new Date(2026, 11, 7, 16, 59, 59)), true);
  assert.equal(allowsReplyAt(config, new Date(2026, 11, 7, 17, 0)), false);
  assert.equal(allowsReplyAt(config, new Date(2026, 11, 6, 9, 0)), false);
  assert.equal(allowsReplyAt({ ...config, work_hours_enabled: false }, new Date(2026, 11, 6, 9, 0)), true);
  assert.equal(allowsReplyAt({ ...config, work_weekdays: [] }, new Date(2026, 11, 6, 9, 0)), true);
});
