import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMergeWindowMs } from './window-config.mjs';

test('omitting the field uses the production configuration default', () => {
  assert.equal(readMergeWindowMs(), 1500);
  assert.equal(readMergeWindowMs(JSON.parse('{"other":true}')), 1500);
});

test('an explicit zero is preserved', () => {
  assert.equal(readMergeWindowMs(JSON.parse('{"merge_window_ms":0}')), 0);
});

test('a configured positive value is truncated to integer milliseconds', () => {
  assert.equal(readMergeWindowMs({ merge_window_ms: 2250.9 }), 2250);
});

test('the configured number is clamped to the closed interval 0–10000', () => {
  assert.equal(readMergeWindowMs({ merge_window_ms: -4.5 }), 0);
  assert.equal(readMergeWindowMs({ merge_window_ms: 9999.9 }), 9999);
  assert.equal(readMergeWindowMs({ merge_window_ms: 10000 }), 10000);
  assert.equal(readMergeWindowMs({ merge_window_ms: 10001 }), 10000);
});
