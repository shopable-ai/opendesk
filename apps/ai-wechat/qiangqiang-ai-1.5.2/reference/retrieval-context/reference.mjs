import { stripPythonWhitespace } from '../rules-reference.mjs';
import { planRetrieval, rankRetrievalHits } from '../retrieval-reference.mjs';
import { BigramIndex } from './lexical.mjs';
import { expandContext } from './context.mjs';
import { embedQueryCached } from './query-vector-cache.mjs';
import { normOf, scaledDot } from './vector.mjs';

export { BigramIndex, bigrams } from './lexical.mjs';
export { buildSearchQuery, expandContext, hitEvidence, mergeSpans, needsContext } from './context.mjs';
export { embedQueryCached, QueryVectorCache, queryCacheKey } from './query-vector-cache.mjs';
export { cosine, normOf, scaledDot } from './vector.mjs';

/** The snapshot supplies same-order units and vectors. Callers can reuse its lexical index. */
export async function searchKnowledge(query, snapshot, {
  embedQuery,
  index = snapshot.index,
  hashSeed = 0,
  cache,
  contextStore,
  contextRadius = 0,
  ...options
} = {}) {
  const { chunks, vectors, norms, fingerprint, vectorReady } = snapshot;
  let lexicalScores;
  const plan = planRetrieval(query, {
    chunkCount: chunks.length,
    fingerprint,
    vectorReady,
    scoresFor(text) {
      lexicalScores = (index ?? new BigramIndex(chunks, { hashSeed })).scores(text);
      return lexicalScores;
    },
  }, options);

  if (!plan.indices) return { hits: [], accepted: [], embedMs: 0, queryCacheHit: false, ...plan };
  const text = stripPythonWhitespace(query);
  const embedding = await embedQueryCached(text, { cache, embedQuery });
  const { vector, norm, fingerprint: actual, embedMs, queryCacheHit } = embedding;
  const result = { hits: [], accepted: [], scanMode: plan.scanMode, embedMs, queryCacheHit };
  if (!vector) return { ...result, unavailableReason: 'Embedding 调用失败' };
  if (actual && actual !== fingerprint) {
    return { ...result, unavailableReason: '知识库由其它 Embedding 模型建立，请重建索引' };
  }

  const candidates = [];
  for (const i of plan.indices) {
    const chunkVector = vectors[i];
    if (chunkVector == null) continue;
    const chunk = chunks[i];
    const hit = {
      ...chunk,
      score: scaledDot(vector, norm, chunkVector, norms?.[i] ?? normOf(chunkVector)),
      lexical: lexicalScores.get(i) ?? 0,
    };
    if (hit.kind === 'faq') {
      hit.faqId ??= chunk.faq_id;
      hit.faq_id ??= chunk.faqId;
      hit.doc_name ||= '常见问答';
      if (typeof chunk.question === 'string' && typeof chunk.answer === 'string') {
        hit.matched_text = chunk.text;
        hit.text = '问：' + chunk.question + '\n答：' + chunk.answer;
      }
    } else {
      hit.chunkHash ??= chunk.chunk_hash;
    }
    candidates.push(hit);
  }
  const { hits, accepted } = rankRetrievalHits(candidates, options);
  if (contextStore) expandContext(contextStore, accepted, contextRadius);
  return { ...result, hits, accepted };
}
