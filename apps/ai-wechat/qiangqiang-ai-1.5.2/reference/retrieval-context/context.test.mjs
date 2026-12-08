import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSearchQuery, expandContext, hitEvidence, mergeSpans, needsContext,
  QueryVectorCache, queryCacheKey,
} from './reference.mjs';

function fixtureStore(documents) {
  const calls = [];
  return {
    calls,
    chunkRange(docId, lo, hi) {
      calls.push([docId, lo, hi]);
      return (documents.get(docId) || []).filter(([ord]) => lo <= ord && ord <= hi);
    },
  };
}

function documentHit(doc_id, ord) {
  return { kind: 'doc', doc_id, ord, text: '检索原文', score: 0.8, context_text: '' };
}

test('sorts spans and folds containment, overlap and adjacency without mutating input', () => {
  const spans = [[12, 12], [5, 7], [1, 2], [2, 4], [5, 5], [-2, -1]];
  assert.deepEqual(mergeSpans(spans), [[-2, -1], [1, 7], [12, 12]]);
  assert.deepEqual(spans, [[12, 12], [5, 7], [1, 2], [2, 4], [5, 5], [-2, -1]]);
  assert.deepEqual(mergeSpans([]), []);
});

test('uses one read per merged span and shares its text among its hits', () => {
  const store = fixtureStore(new Map([[1, [[4, '其四'], [1, '其一'], [0, '其零'], [6, '其六']]]]));
  const first = documentHit(1, 1);
  const second = documentHit(1, 4);
  assert.equal(expandContext(store, [second, first], 1), undefined);
  assert.deepEqual(store.calls, [[1, 0, 5]]);
  assert.equal(hitEvidence(first), '其零\n其一\n其四');
  assert.equal(first.context_text, second.context_text);
  assert.equal(first.text, '检索原文');
  assert.equal(first.score, 0.8);
});

test('preserves separate spans and document groups', () => {
  const store = fixtureStore(new Map([[1, [[0, '文档一'], [9, '远处']]], [2, [[0, '文档二']]]]));
  const one = documentHit(1, 0);
  const far = documentHit(1, 9);
  const two = documentHit(2, 0);
  expandContext(store, [one, two, far], 1);
  assert.deepEqual(store.calls, [[1, -1, 1], [1, 8, 10], [2, -1, 1]]);
  assert.deepEqual([one, two, far].map(hitEvidence), ['文档一', '文档二', '远处']);
});

test('replaces duplicate ordinals and retains equal text at different ordinals', () => {
  const store = fixtureStore(new Map([[1, [[0, '旧值'], [1, '重复'], [0, '重复']]]]));
  const hit = documentHit(1, 0);
  expandContext(store, [hit], 1);
  assert.equal(hit.context_text, '重复\n重复');
});

test('leaves existing context intact if the span yields no rows', () => {
  const store = fixtureStore(new Map());
  const hit = { ...documentHit(5, 0), context_text: '之前的上下文' };
  expandContext(store, [hit], 1);
  assert.equal(hitEvidence(hit), '之前的上下文');
  assert.equal(hitEvidence(documentHit(5, 0)), '检索原文');
});

test('counts a present empty chunk as a row and uses the evidence fallback', () => {
  const hit = { ...documentHit(5, 0), context_text: '旧内容' };
  const store = fixtureStore(new Map([[5, [[0, '']]]]));
  expandContext(store, [hit], 1);
  assert.equal(hit.context_text, '');
  assert.equal(hitEvidence(hit), '检索原文');
});

test('recognizes FAQ, false document IDs, and nonpositive radii', () => {
  const store = fixtureStore(new Map());
  expandContext(store, [{ ...documentHit(2, 1), kind: 'faq' }, documentHit(0, 0)], 2);
  expandContext(store, [documentHit(1, 1)], 0);
  expandContext(store, [documentHit(1, 1)], -1);
  expandContext(store, [], 1);
  assert.deepEqual(store.calls, []);
});

test('uses substring matches for short elliptical questions and rejects disabled detection', () => {
  assert.equal(needsContext('　请问多久？\r\n', 5), true);
  assert.equal(needsContext('这个呢', 3), true);
  assert.equal(needsContext('功能详解', 20), false);
  assert.equal(needsContext('多久', 0), false);
  assert.equal(needsContext('　', 5), false);
});

test('between maxChars and 30 requires an anaphora phrase and counts Unicode code points', () => {
  assert.equal(needsContext('多久？', 2), false);
  assert.equal(needsContext('🙂'.repeat(28) + '这个', 3), true);
  assert.equal(needsContext('🙂'.repeat(29) + '这个', 3), false);
  assert.equal(needsContext('🙂'.repeat(30) + '多久', 32), true);
});

test('adds the leading 60 code points of the previous message only when applicable', () => {
  const prefix = '🙂'.repeat(59) + '甲';
  assert.equal(buildSearchQuery('　' + prefix + '乙 ', '  多久？ ', 4), prefix + ' 多久？');
  assert.equal(buildSearchQuery(' 多久？ ', '多久？', 4), '多久？');
  assert.equal(buildSearchQuery('上次的问题', ' 独立问题 ', 10), '独立问题');
  assert.equal(buildSearchQuery('上次的问题', '　', 10), '');
  assert.equal(buildSearchQuery(null, ' 多久？ ', 10), '多久？');
});

test('normalizes query keys by removing every Python whitespace run and lowercasing', () => {
  assert.equal(queryCacheKey(' A\tB\nC\x85\x1c中　文 '), 'abc中文');
  assert.equal(queryCacheKey(null), '');
  assert.equal(queryCacheKey('\ufeffA'), '\ufeffa');
  assert.equal(queryCacheKey('A Σ'), 'aς');
});

test('accepts the exact TTL boundary and does not reset write time on hits', () => {
  let now = 100;
  const vec = [0.1, 0.3];
  const cache = new QueryVectorCache({ now: () => now });
  cache.put('key', vec, 0.316, 'fp');
  now = 999;
  assert.equal(cache.get('key')[0], vec);
  now = 1000;
  assert.deepEqual(cache.get('key'), [vec, 0.316, 'fp']);
  now = 1001;
  assert.equal(cache.get('key'), null);
  now = 999;
  assert.equal(cache.get('key'), null);
});

test('updates use order on reads and overwrites and evicts the least recently used key', () => {
  let now = 0;
  const cache = new QueryVectorCache({ size: 2.9, ttlSeconds: 10, now: () => now });
  cache.put('a', [1], 1, 'first');
  cache.put('b', [2], 2, 'second');
  assert.deepEqual(cache.get('a'), [[1], 1, 'first']);
  cache.put('c', [3], 3, 'third');
  assert.equal(cache.get('b'), null);
  now = 7;
  cache.put('a', [4], 4, 'updated');
  now = 11;
  cache.put('d', [5], 5, 'fourth');
  assert.equal(cache.get('c'), null);
  assert.deepEqual(cache.get('a'), [[4], 4, 'updated']);
});

test('defaults to 256 entries', () => {
  const cache = new QueryVectorCache({ now: () => 0 });
  for (let i = 0; i < 257; i += 1) cache.put(String(i), [i], i, 'fp');
  assert.equal(cache.get('0'), null);
  assert.deepEqual(cache.get('1'), [[1], 1, 'fp']);
  assert.deepEqual(cache.get('256'), [[256], 256, 'fp']);
});

test('supports explicit clear, rejects empty keys and clamps disabled sizes', () => {
  const ready = new QueryVectorCache({ now: () => 0 });
  ready.put('', [], 0, 'fp');
  ready.put('present', [], 0, 'fp');
  assert.equal(ready.get(''), null);
  assert.deepEqual(ready.get('present'), [[], 0, 'fp']);
  ready.clear();
  assert.equal(ready.get('present'), null);

  const disabled = new QueryVectorCache({ size: -10, now: () => assert.fail('clock was read') });
  disabled.put('ignored', [0], 0, 'fp');
  assert.equal(disabled.get('ignored'), null);
});
