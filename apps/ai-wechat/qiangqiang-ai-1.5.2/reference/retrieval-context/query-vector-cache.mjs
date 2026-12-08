import { pythonLower, removePythonWhitespace } from './lexical.mjs';
import { normOf } from './vector.mjs';

const QUERY_CACHE_SIZE = 256;
const QUERY_CACHE_TTL_S = 900;

/** wxmonitor.ai.retriever.query_cache_key (RVA 0x13eec60). */
export function queryCacheKey(text) {
  return pythonLower(removePythonWhitespace(text || ''));
}

/** Synchronous model of the original lock-protected cache operations. */
export class QueryVectorCache {
  #data = new Map();
  #size;
  #ttl;
  #now;

  constructor({ size = QUERY_CACHE_SIZE, ttlSeconds = QUERY_CACHE_TTL_S, now = () => Date.now() / 1000 } = {}) {
    this.#size = Math.max(0, Math.trunc(size));
    this.#ttl = Number(ttlSeconds);
    this.#now = now;
  }

  get(key) {
    if (!key || this.#size <= 0) return null;

    const now = this.#now();
    const item = this.#data.get(key);
    if (!item) return null;

    this.#data.delete(key);
    if (now - item.written > this.#ttl) return null;

    this.#data.set(key, item);
    return [item.vector, item.norm, item.fingerprint];
  }

  put(key, vector, norm, fingerprint) {
    if (!key || this.#size <= 0) return;

    const item = { vector, norm, fingerprint, written: this.#now() };
    this.#data.delete(key);
    this.#data.set(key, item);
    while (this.#data.size > this.#size) {
      this.#data.delete(this.#data.keys().next().value);
    }
  }

  clear() {
    this.#data.clear();
  }
}

/** The injected adapter translates the sample's (raw, elapsed, fingerprint) tuple to an object. */
export async function embedQueryCached(query, { cache, embedQuery }) {
  const key = queryCacheKey(query);
  const cached = cache?.get(key);
  if (cached) {
    const [vector, norm, fingerprint] = cached;
    return { vector, norm, fingerprint, embedMs: 0, queryCacheHit: true };
  }

  const { vector: raw, fingerprint, embedMs = 0 } = await embedQuery(query);
  if (!raw?.length) return { vector: null, norm: 0, fingerprint, embedMs, queryCacheHit: false };

  const vector = Array.from(raw);
  const norm = normOf(vector);
  cache?.put(key, vector, norm, fingerprint);
  return { vector, norm, fingerprint, embedMs, queryCacheHit: false };
}
