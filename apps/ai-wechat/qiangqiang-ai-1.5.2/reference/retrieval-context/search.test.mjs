import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bigrams, BigramIndex, cosine, embedQueryCached, hitEvidence, normOf,
  QueryVectorCache, scaledDot, searchKnowledge,
} from './reference.mjs';

const snapshot = {
  chunks: [
    { kind: 'faq', faq_id: 10, text: '退款资格', question: '如何退款？', answer: '在订单页申请。' },
    { kind: 'faq', faq_id: 10, text: '申请退款', question: '如何退款？', answer: '在订单页申请。' },
    { kind: 'doc', chunk_hash: 'invoice', doc_id: 2, ord: 3, text: '申请发票' },
    { kind: 'doc', chunk_hash: 'tracking', doc_id: 2, ord: 4, text: '寄送方式' },
    { kind: 'doc', chunk_hash: 'refund', doc_id: 3, ord: 1, text: '退款订单' },
  ],
  vectors: [[0.8, 0.6], [1, 0], [0, 1], [0.3, 1], null],
  fingerprint: 'first-model',
  vectorReady: true,
};

test('embedding cache returns the sample timing and recomputes the norm on misses', async () => {
  let calls = 0;
  let now = 0;
  const source = new Float32Array([3, 4]);
  const options = {
    cache: new QueryVectorCache({ now: () => now }),
    embedQuery(text) {
      calls += 1;
      assert.equal(text, 'AB');
      return { vector: source, fingerprint: 'model', embedMs: 37 };
    },
  };
  const miss = await embedQueryCached('AB', options);
  assert.deepEqual(miss, { vector: [3, 4], norm: 5, fingerprint: 'model', embedMs: 37, queryCacheHit: false });
  source[0] = 9;
  now = 900;
  const hit = await embedQueryCached('a\x1cb', options);
  assert.deepEqual(hit, { ...miss, embedMs: 0, queryCacheHit: true });
  assert.strictEqual(hit.vector, miss.vector);
  assert.equal(calls, 1);
  now += 0.001;
  assert.deepEqual((await embedQueryCached('AB', options)).vector, [9, 4]);
  assert.equal(calls, 2);
});

test('empty embeddings preserve supplied timing and fingerprint and are retried', async () => {
  const cache = new QueryVectorCache();
  let calls = 0;
  const embedQuery = async () => {
    calls += 1;
    return { vector: [], fingerprint: 'model', embedMs: 8 };
  };
  const expected = { vector: null, norm: 0, fingerprint: 'model', embedMs: 8, queryCacheHit: false };
  assert.deepEqual(await embedQueryCached('甲乙', { cache, embedQuery }), expected);
  assert.deepEqual(await embedQueryCached('甲乙', { cache, embedQuery }), expected);
  assert.equal(calls, 2);
});

test('snapshot changes keep the cached model and mismatches are rejected after cache lookup', async () => {
  const cache = new QueryVectorCache();
  let requests = 0;
  let model = snapshot.fingerprint;
  const options = {
    cache,
    embedQuery() {
      requests += 1;
      return { vector: [1, 0], fingerprint: model, embedMs: 21 };
    },
  };
  const first = await searchKnowledge('申请退款', snapshot, options);
  assert.equal(first.embedMs, 21);
  const sameModel = await searchKnowledge('申请退款', { ...snapshot, revision: 2 }, options);
  assert.equal(sameModel.accepted.length, 1);
  assert.equal(sameModel.queryCacheHit, true);

  model = 'second-model';
  const updated = { ...snapshot, fingerprint: model };
  const stale = await searchKnowledge('申请退款', updated, options);
  assert.equal(stale.queryCacheHit, true);
  assert.equal(stale.embedMs, 0);
  assert.equal(stale.unavailableReason, '知识库由其它 Embedding 模型建立，请重建索引');
  assert.deepEqual(stale.hits, []);
  assert.equal(requests, 1);
  cache.clear();
  const current = await searchKnowledge('申请退款', updated, options);
  assert.equal(current.queryCacheHit, false);
  assert.equal(current.accepted.length, 1);
  assert.equal(requests, 2);
});

test('unusable snapshots and lexical gate stop embedding and missing vector reports failure', async () => {
  const embedQuery = () => assert.fail('embedding must be skipped');
  const unavailable = await searchKnowledge('申请退款', { ...snapshot, vectorReady: false }, { embedQuery });
  assert.equal(unavailable.notConfigured, true);
  assert.equal(unavailable.queryCacheHit, false);
  assert.equal(unavailable.embedMs, 0);
  const skipped = await searchKnowledge('签到状态', snapshot, { lexicalGate: true, embedQuery });
  assert.equal(skipped.skippedEmbedding, true);
  const failed = await searchKnowledge('申请退款', snapshot, {
    embedQuery: () => ({ vector: null, fingerprint: '', embedMs: 14 }),
  });
  assert.equal(failed.unavailableReason, 'Embedding 调用失败');
  assert.equal(failed.embedMs, 14);
  assert.deepEqual(failed.accepted, []);
});

test('FAQ variants rank by their vectors, deduplicate by FAQ ID and expose the canonical answer', async () => {
  const result = await searchKnowledge('  申请退款  ', snapshot, {
    lexicalGate: true,
    contextRadius: 2,
    contextStore: { chunkRange: () => assert.fail('FAQ and below-threshold hits do not expand') },
    embedQuery(text) {
      assert.equal(text, '申请退款');
      return { vector: [1, 0], fingerprint: '' };
    },
  });
  assert.equal(result.scanMode, 'full');
  assert.equal(result.queryCacheHit, false);
  assert.equal(result.hits.length, 3);
  assert.equal(result.accepted[0], result.hits[0]);
  assert.deepEqual(result.accepted.map(({ score, matched_text }) => [score, matched_text]), [[1, '申请退款']]);
  assert.equal(hitEvidence(result.accepted[0]), '问：如何退款？\n答：在订单页申请。');
  assert.equal(result.accepted[0].doc_name, '常见问答');
  assert.ok(result.hits[0].lexical > 0);
});

test('accepted document hits share an expanded span and weak hits do not expand', async () => {
  const calls = [];
  const result = await searchKnowledge('申请发票', snapshot, {
    contextRadius: 1,
    contextStore: { chunkRange(doc, lo, hi) {
      calls.push([doc, lo, hi]);
      return [[5, '邮寄地址'], [2, '发票抬头'], [3, '申请发票']];
    } },
    minScore: 0.7,
    embedQuery: () => ({ vector: [0, 1], fingerprint: snapshot.fingerprint }),
  });
  assert.deepEqual(calls, [[2, 2, 5]]);
  assert.deepEqual(result.accepted.map(hitEvidence), Array(2).fill('发票抬头\n申请发票\n邮寄地址'));
  assert.equal(result.hits[0], result.accepted[0]);
  assert.equal(result.hits[2].context_text, undefined);
  assert.equal(snapshot.chunks[2].context_text, undefined);
});

test('large scans keep lexical tie order and omit indices after the 300-item shortlist', async () => {
  const chunks = Array.from({ length: 302 }, (_, index) => ({
    chunkHash: String(index), text: '甲乙',
  }));
  const vectors = chunks.map((_, index) => index < 300 ? [0, 1] : [1, 0]);
  const result = await searchKnowledge('甲乙', {
    chunks, vectors, fingerprint: 'test', vectorReady: true,
  }, {
    fullScanMax: 301,
    embedQuery: () => ({ vector: [1, 0], fingerprint: 'test' }),
    topK: 3,
  });
  assert.equal(result.scanMode, 'lexical');
  assert.deepEqual(result.hits.map(hit => hit.chunkHash), ['0', '1', '2']);
  assert.deepEqual(result.accepted, []);
});

test('an empty large-index shortlist still embeds when lexical gating is off', async () => {
  let embedded = false;
  const result = await searchKnowledge('签到状态', snapshot, {
    fullScanMax: 1,
    embedQuery: () => {
      embedded = true;
      return { vector: [1, 0], fingerprint: snapshot.fingerprint };
    },
  });
  assert.equal(embedded, true);
  assert.equal(result.scanMode, 'lexical');
  assert.deepEqual(result.hits, []);
});

test('lexical port retains CPython Unicode and fixed-seed ordering', () => {
  assert.deepEqual(bigrams(' A B\x1c中🙂!文 '), new Set(['a', 'b', 'ab', 'b中', '中🙂', '!文']));
  assert.deepEqual(bigrams('AΣ'), new Set(['a', 'aς']));
  assert.deepEqual(bigrams('中\ufeff文'), new Set(['中\ufeff', '\ufeff文']));
  const chunks = ['alpha', 'beta', 'gamma', 'delta'].map(text => ({ text }));
  const order = hashSeed => new BigramIndex(chunks, { hashSeed }).search('alpha gamma beta delta').map(([i]) => i);
  assert.deepEqual(order(0), [2, 3, 0, 1]);
  assert.deepEqual(order(1), [3, 2, 0, 1]);
});

test('vector scoring uses supplied norms for equal lengths and recomputes on the shared prefix otherwise', () => {
  assert.equal(normOf([3, 4]), 5);
  assert.equal(cosine([1, 100], [1]), 1);
  assert.equal(cosine([0, 100], [1]), 0);
  assert.equal(cosine([], [1]), 0);
  assert.equal(scaledDot([1, 100], 100, [1], 1), 1);
  assert.equal(scaledDot([0, 0], 0, [1, 0], 1), 0);
  assert.equal(scaledDot([2, 0], 2, [-1, 0], 1), -1);
});
