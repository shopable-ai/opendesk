import { readFileSync } from 'node:fs';
import { cpythonSetOrder, hashKeyForSeed } from './cpython-set.mjs';

const unicode = JSON.parse(readFileSync(new URL('./unicode-data.json', import.meta.url), 'utf8'));
const lowerMapping = new Map(unicode.lower);
const pythonWhitespace = new RegExp('[' + String.fromCodePoint(...unicode.whitespace) + ']+', 'gu');

function inRanges(point, ranges) {
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const [first, last] = ranges[mid];
    if (point < first) hi = mid;
    else if (point > last) lo = mid + 1;
    else return true;
  }
  return false;
}

function adjacentCased(points, index, direction) {
  for (let cursor = index + direction; cursor >= 0 && cursor < points.length; cursor += direction) {
    const point = points[cursor];
    if (!inRanges(point, unicode.caseIgnorable)) return inRanges(point, unicode.cased);
  }
  return false;
}

export function pythonLower(text) {
  const points = Array.from(text, character => character.codePointAt(0));
  return points.map((point, index) => {
    if (point === 0x03a3 && adjacentCased(points, index, -1) && !adjacentCased(points, index, 1)) {
      return 'ς';
    }
    return lowerMapping.get(point) ?? String.fromCodePoint(point);
  }).join('');
}

export function removePythonWhitespace(text) {
  return text.replace(pythonWhitespace, '');
}

/** Unique grams in the order they are submitted to Python's set.add. */
function tokenize(text) {
  const lower = pythonLower(text ?? '');
  const grams = new Set(lower.match(/[a-z0-9]+/g) ?? []);
  const compact = Array.from(removePythonWhitespace(lower));
  for (let index = 1; index < compact.length; index++) {
    const left = compact[index - 1];
    const right = compact[index];
    // ^[\s\W_]+$ matches a compact pair exactly when both characters are non-alphanumeric.
    if (inRanges(left.codePointAt(0), unicode.alnum) || inRanges(right.codePointAt(0), unicode.alnum)) {
      grams.add(left + right);
    }
  }
  return grams;
}

/** Python 3.13 BigramIndex tokens, with a reproducible PYTHONHASHSEED. */
export function bigrams(text, { hashSeed = 0 } = {}) {
  return cpythonSetOrder(tokenize(text), hashKeyForSeed(hashSeed));
}

export class BigramIndex {
  #postings;
  #sizes;
  #hashKey;

  constructor(chunks = [], { hashSeed = 0 } = {}) {
    this.#hashKey = hashKeyForSeed(hashSeed);
    this.build(chunks);
  }

  build(chunks) {
    const postings = new Map();
    const sizes = [];
    for (const { text } of chunks) {
      const grams = tokenize(text);
      const index = sizes.length;
      sizes.push(grams.size || 1);
      for (const gram of grams) {
        if (!postings.has(gram)) postings.set(gram, []);
        postings.get(gram).push(index);
      }
    }
    this.#postings = postings;
    this.#sizes = sizes;
  }

  /** Map order is the order in which query grams first encounter each chunk. */
  scores(query) {
    const scores = new Map();
    if (this.#sizes.length === 0) return scores;
    const queryGrams = cpythonSetOrder(tokenize(query), this.#hashKey);
    for (const gram of queryGrams) {
      for (const index of this.#postings.get(gram) ?? []) {
        scores.set(index, (scores.get(index) ?? 0) + 1);
      }
    }
    for (const [index, count] of scores) {
      scores.set(index, count / Math.sqrt(this.#sizes[index]));
    }
    return scores;
  }

  search(query, topN = 50) {
    return [...this.scores(query)]
      .sort((left, right) => right[1] - left[1])
      .slice(0, topN);
  }
}
