import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVerticalMotion } from '../../examples/esp32-usb-hid/wechat/viewport-motion.mjs';

// A document viewport at 1x with a fixed toolbar and a status label inside the crop.
const viewport = { id: 'document:project-log', scale: 1, bounds: { x: 12, y: 20, width: 360, height: 280 } };
const line = (text, y, x = 40) => ({ text, confidence: 0.95, bbox: { x, y, width: 100, height: 12 } });
const frame = (...lines) => ({ viewport, lines });
const before = frame(line('Project log', 30), line('Syncing…', 52), line('First paragraph', 100),
  line('Second paragraph', 136), line('Third paragraph', 165), line('Repeated', 201), line('Repeated', 246),
  line('Clipped at top', 18));
const after = frame(line('Project log', 32), line('Saved', 52), line('First paragraph', 152, 43),
  line('Second paragraph', 185, 38), line('Third paragraoh', 218), line('Repeated', 254), line('Clipped at top', 69));

test('a document viewport confirms motion despite a fixed toolbar, status change, and OCR jitter', () => {
  assert.deepEqual(compareVerticalMotion(before, after, 1), {
    state: 'moved', anchors: 2, minShiftPixels: 49, maxShiftPixels: 52,
  });
  assert.equal(compareVerticalMotion(after, before, 1).state, 'opposite-direction');
  assert.equal(compareVerticalMotion(after, before, -1).state, 'moved');
});

test('identity, crop origin and scale must agree before comparing pixel boxes', () => {
  for (const changed of [{ id: 'document:other-log' }, { scale: 2 }, { bounds: { ...viewport.bounds, x: 13 } }]) {
    assert.equal(compareVerticalMotion(before, { ...after, viewport: { ...viewport, ...changed } }, 1).state,
      'viewport-mismatch');
  }
});

test('stationary, repeated, clipped, and conflicting OCR cannot establish progress', () => {
  assert.equal(compareVerticalMotion(before, before, 1).state, 'movement-unconfirmed');
  assert.equal(compareVerticalMotion(before, frame(line('Repeated', 249), line('First paragraph', 150),
    line('Clipped at top', 69), line('Second paragraph', 190, 360)), 1).state, 'movement-unconfirmed');
  assert.equal(compareVerticalMotion(before, frame(...after.lines, line('Third paragraph', 250)), 1).state,
    'movement-unconfirmed');
  assert.equal(compareVerticalMotion(frame(line('Cell A', 100), line('Cell B', 100, 175)),
    frame(line('Cell A', 150), line('Cell B', 150, 175)), 1).state, 'movement-unconfirmed');
});
