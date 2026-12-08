import { stripPythonWhitespace } from '../rules-reference.mjs';

const ANAPHORA = [
  '这个', '那个', '这款', '那款', '这种', '那种', '这些', '那些',
  '它', '他们', '上面', '刚才', '刚说', '刚刚', '这样', '那样',
];
const ELLIPSIS = [
  ...ANAPHORA, '那', '还有', '还能', '也能', '也可以', '那么',
  '多久', '多少', '多长', '怎么', '咋', '行吗', '可以吗', '支持吗', '能吗',
];
const ANAPHORA_MAX_CHARS = 30;
const CONTEXT_PREFIX_CHARS = 60;

export function needsContext(text, maxChars) {
  const body = stripPythonWhitespace(text || '');
  if (!body || maxChars <= 0) return false;

  const length = [...body].length;
  if (length <= maxChars) return ELLIPSIS.some(word => body.includes(word));
  if (length <= ANAPHORA_MAX_CHARS) return ANAPHORA.some(word => body.includes(word));
  return false;
}

export function buildSearchQuery(previous, text, maxChars) {
  const body = stripPythonWhitespace(text || '');
  const prefix = stripPythonWhitespace(previous || '');
  if (!prefix || prefix === body || !needsContext(body, maxChars)) return body;

  return [...prefix].slice(0, CONTEXT_PREFIX_CHARS).join('') + ' ' + body;
}

/** Merge inclusive integer intervals. Leave input spans unchanged. */
export function mergeSpans(spans) {
  const sorted = [...spans].sort(([leftLo, leftHi], [rightLo, rightHi]) => {
    return leftLo - rightLo || leftHi - rightHi;
  });
  const merged = [];
  for (const [lo, hi] of sorted) {
    const last = merged.at(-1);
    if (last && lo <= last[1] + 1) {
      last[1] = Math.max(last[1], hi);
    } else {
      merged.push([lo, hi]);
    }
  }
  return merged;
}

/**
 * Enrich accepted hits in place. The synchronous store adapter exposes
 * chunkRange(docId, lo, hi), returning an iterable of [ordinal, text] pairs.
 */
export function expandContext(store, hits, radius) {
  if (radius <= 0) return;

  const byDoc = new Map();
  for (const hit of hits) {
    if (hit.kind === 'faq' || !hit.doc_id) continue;
    if (!byDoc.has(hit.doc_id)) byDoc.set(hit.doc_id, []);
    byDoc.get(hit.doc_id).push(hit);
  }

  for (const [docId, docHits] of byDoc) {
    const spans = mergeSpans(docHits.map(hit => [hit.ord - radius, hit.ord + radius]));
    const texts = new Map();
    for (const [lo, hi] of spans) {
      for (const [ord, text] of store.chunkRange(docId, lo, hi)) texts.set(ord, text);
    }

    for (const hit of docHits) {
      const span = spans.find(([lo, hi]) => lo <= hit.ord && hit.ord <= hi);
      if (!span) continue;

      const [lo, hi] = span;
      const body = [];
      for (let ord = lo; ord <= hi; ord += 1) {
        if (texts.has(ord)) body.push(texts.get(ord));
      }
      if (body.length > 0) hit.context_text = body.join('\n');
    }
  }
}

export function hitEvidence(hit) {
  return hit.context_text || hit.text;
}
