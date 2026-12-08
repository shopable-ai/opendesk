import assert from 'node:assert/strict';
import test from 'node:test';
import { planRetrieval, rankRetrievalHits } from './retrieval-reference.mjs';

const snapshot = {
  chunkCount: 3, fingerprint: 'synthetic-model', vectorReady: true,
  scoresFor: () => new Map(),
};

test('query normalization and length checks run before lexical scoring', () => {
  const input = { ...snapshot, scoresFor: () => assert.fail('scored an invalid query') };
  assert.deepEqual(planRetrieval('  ', input), { unavailableReason: '空消息' });
  assert.deepEqual(planRetrieval(' 🙂 ', input), { skippedEmbedding: true, unavailableReason: '消息过短' });
});

test('readiness checks and an enabled lexical gate can stop candidate retrieval', () => {
  const input = { ...snapshot, chunkCount: 0, scoresFor: () => assert.fail('scored an empty index') };
  assert.deepEqual(planRetrieval('申请退款', input), { notConfigured: true, unavailableReason: '知识库为空' });
  assert.deepEqual(planRetrieval('申请退款', snapshot, { lexicalGate: true }), { skippedEmbedding: true });
  assert.deepEqual(planRetrieval('申请退款', snapshot), { scanMode: 'full', indices: [0, 1, 2] });
});

test('scan limits are strict, and lexical mode takes the highest 300 candidates', () => {
  const input = {
    ...snapshot,
    chunkCount: 302,
    scoresFor: (query) => {
      assert.equal(query, '申请退款');
      return new Map(Array.from({ length: 302 }, (_, index) => [index, index + 1]));
    },
  };
  assert.equal(planRetrieval('申请退款', input, { fullScanMax: 302 }).scanMode, 'full');
  assert.equal(planRetrieval('申请退款', input, { fullScanMax: 0 }).scanMode, 'full');
  assert.deepEqual(planRetrieval(' 申请退款 ', input, { fullScanMax: 301 }), {
    scanMode: 'lexical', indices: Array.from({ length: 300 }, (_, index) => 301 - index),
  });
});

test('ranking deduplicates before top K and accepts the inclusive score threshold', () => {
  const weak = { kind: 'doc', chunkHash: 'unrelated', score: 0.54 };
  const faq = { kind: 'faq', faqId: 'same', score: 0.9 };
  const doc = { kind: 'doc', chunkHash: 'same', score: 0.55 };
  const duplicate = { ...faq, score: 0.8 };
  assert.deepEqual(rankRetrievalHits([weak, duplicate, doc, faq], { topK: 3 }), {
    hits: [faq, doc, weak], accepted: [faq, doc],
  });
  assert.deepEqual(rankRetrievalHits([weak, duplicate, doc, faq], { topK: 2 }).hits, [faq, doc]);
});
