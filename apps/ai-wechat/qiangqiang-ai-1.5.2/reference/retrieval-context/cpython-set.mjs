const WORD_MASK = (1n << 64n) - 1n;
const INITIAL_TABLE_SIZE = 8;
const LINEAR_PROBES = 9;

function rotateLeft(value, bits) {
  return ((value << bits) | (value >> (64n - bits))) & WORD_MASK;
}

// PYTHONHASHSEED's unsigned 32-bit expansion. Zero disables hash randomization.
export function hashKeyForSeed(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('hashSeed must be an unsigned 32-bit integer');
  }
  const bytes = new DataView(new ArrayBuffer(16));
  if (seed !== 0) {
    let state = seed;
    for (let index = 0; index < bytes.byteLength; index++) {
      state = (Math.imul(state, 214013) + 2531011) >>> 0;
      bytes.setUint8(index, state >>> 16);
    }
  }
  return [bytes.getBigUint64(0, true), bytes.getBigUint64(8, true)];
}

// CPython hashes the string's little-endian code units at its narrowest width.
function unicodeBytes(text) {
  const points = Array.from(text, character => character.codePointAt(0));
  const max = points.reduce((largest, point) => Math.max(largest, point), 0);
  const width = max < 0x100 ? 1 : max < 0x10000 ? 2 : 4;
  const bytes = new DataView(new ArrayBuffer(points.length * width));
  points.forEach((point, index) => {
    const offset = index * width;
    if (width === 1) bytes.setUint8(offset, point);
    else if (width === 2) bytes.setUint16(offset, point, true);
    else bytes.setUint32(offset, point, true);
  });
  return bytes;
}

function hashString(text, [key0, key1]) {
  const bytes = unicodeBytes(text);
  if (bytes.byteLength === 0) return 0n;
  let v0 = key0 ^ 0x736f6d6570736575n;
  let v1 = key1 ^ 0x646f72616e646f6dn;
  let v2 = key0 ^ 0x6c7967656e657261n;
  let v3 = key1 ^ 0x7465646279746573n;

  function round() {
    v0 = (v0 + v1) & WORD_MASK;
    v1 = rotateLeft(v1, 13n) ^ v0;
    v0 = rotateLeft(v0, 32n);
    v2 = (v2 + v3) & WORD_MASK;
    v3 = rotateLeft(v3, 16n) ^ v2;
    v0 = (v0 + v3) & WORD_MASK;
    v3 = rotateLeft(v3, 21n) ^ v0;
    v2 = (v2 + v1) & WORD_MASK;
    v1 = rotateLeft(v1, 17n) ^ v2;
    v2 = rotateLeft(v2, 32n);
  }

  let offset = 0;
  for (; offset + 8 <= bytes.byteLength; offset += 8) {
    const block = bytes.getBigUint64(offset, true);
    v3 ^= block;
    round();
    v0 ^= block;
  }
  let last = BigInt(bytes.byteLength & 0xff) << 56n;
  for (let index = offset; index < bytes.byteLength; index++) {
    last |= BigInt(bytes.getUint8(index)) << BigInt((index - offset) * 8);
  }
  v3 ^= last;
  round();
  v0 ^= last;
  v2 ^= 0xffn;
  round();
  round();
  round();
  const hash = v0 ^ v1 ^ v2 ^ v3;
  return hash === WORD_MASK ? WORD_MASK - 1n : hash;
}

function insert(table, entry) {
  const mask = table.length - 1;
  let perturb = entry.hash;
  let bucket = Number(perturb & BigInt(mask));
  for (;;) {
    const last = bucket + LINEAR_PROBES <= mask ? bucket + LINEAR_PROBES : bucket;
    for (let index = bucket; index <= last; index++) {
      if (table[index] === undefined) {
        table[index] = entry;
        return;
      }
    }
    perturb >>= 5n;
    bucket = Number((BigInt(bucket * 5 + 1) + perturb) & BigInt(mask));
  }
}

/** Reproduce table iteration for a set built only by adding distinct strings. */
export function cpythonSetOrder(insertionOrder, hashKey) {
  let table = new Array(INITIAL_TABLE_SIZE);
  let used = 0;
  for (const text of insertionOrder) {
    insert(table, { text, hash: hashString(text, hashKey) });
    used++;
    if (used * 5 < (table.length - 1) * 3) continue;

    const minimum = used * (used <= 50000 ? 4 : 2);
    let size = INITIAL_TABLE_SIZE;
    while (size <= minimum) size *= 2;
    const resized = new Array(size);
    table.forEach(entry => insert(resized, entry));
    table = resized;
  }
  return new Set(table.filter(Boolean).map(entry => entry.text));
}
