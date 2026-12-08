/** norm_of (RVA 0x13ef7a0). */
export function normOf(vector) {
  return Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
}

/** cosine (RVA 0x13f27b0). For unequal lengths, recompute norms on the common prefix. */
export function cosine(a, b) {
  const size = Math.min(a.length, b.length);
  let dot = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < size; i++) {
    dot += a[i] * b[i];
    sumA += a[i] * a[i];
    sumB += b[i] * b[i];
  }
  if (sumA <= 0 || sumB <= 0) return 0;
  return dot / (Math.sqrt(sumA) * Math.sqrt(sumB));
}

/** scaled_dot (RVA 0x13fa2a0). Use supplied norms only for equal-length vectors. */
export function scaledDot(a, aNorm, b, bNorm) {
  if (a.length !== b.length) return cosine(a, b);
  if (aNorm <= 0 || bNorm <= 0) return 0;
  return a.reduce((sum, value, i) => sum + value * b[i], 0) / (aNorm * bNorm);
}
