import { stripPythonWhitespace } from './rules-reference.mjs';

/** Search decisions recovered from Retriever.search (RVA 0x14075a0). */
export function planRetrieval(query, { chunkCount, fingerprint, vectorReady, scoresFor }, {
  lexicalGate = false,
  fullScanMax = 8000,
} = {}) {
  const text = stripPythonWhitespace(query ?? '');
  if (text === '') return { unavailableReason: '空消息' };
  if ([...text].length < 2) return { skippedEmbedding: true, unavailableReason: '消息过短' };
  if (chunkCount === 0) return { notConfigured: true, unavailableReason: '知识库为空' };
  if (!fingerprint) return { notConfigured: true, unavailableReason: '知识库还没有建立索引，请点「重建索引」' };
  if (!vectorReady) return { notConfigured: true, unavailableReason: '知识库还没有算向量，请点「重建索引」' };

  const lexicalScores = scoresFor(text);
  if (lexicalGate && lexicalScores.size === 0) return { skippedEmbedding: true };

  if (fullScanMax > 0 && chunkCount > fullScanMax) {
    const indices = [...lexicalScores]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 300)
      .map(([index]) => index);
    return { scanMode: 'lexical', indices };
  }
  return { scanMode: 'full', indices: Array.from({ length: chunkCount }, (_, index) => index) };
}

/** Caller supplies candidates with scores and stable FAQ IDs or document hashes. */
export function rankRetrievalHits(candidates, { topK = 5, minScore = 0.55 } = {}) {
  const ranked = [...candidates].sort((left, right) => right.score - left.score);
  const seenFaqIds = new Set();
  const seenChunkHashes = new Set();
  const hits = [];

  for (const candidate of ranked) {
    const isFaq = candidate.kind === 'faq';
    const seen = isFaq ? seenFaqIds : seenChunkHashes;
    const key = isFaq ? candidate.faqId : candidate.chunkHash;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push(candidate);
    if (hits.length >= topK) break;
  }
  return { hits, accepted: hits.filter(({ score }) => score >= minScore) };
}
