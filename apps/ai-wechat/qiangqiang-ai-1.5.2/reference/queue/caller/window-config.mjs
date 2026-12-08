export const DEFAULT_MERGE_WINDOW_MS = 1500;

export function readMergeWindowMs(config = {}) {
  if (!Object.hasOwn(config, 'merge_window_ms')) return DEFAULT_MERGE_WINDOW_MS;

  const value = config.merge_window_ms;
  if (!Number.isFinite(value)) {
    throw new TypeError('Expected merge_window_ms to be a finite JSON number');
  }
  return Math.max(0, Math.min(10000, Math.trunc(value)));
}
