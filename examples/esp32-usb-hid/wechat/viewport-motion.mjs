export const motionTolerancePixels = 8;

export function viewportBoxPosition(box, bounds) {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const viewportRight = bounds.x + bounds.width;
  const viewportBottom = bounds.y + bounds.height;
  if (box.width <= 0 || box.height <= 0 || right <= bounds.x || bottom <= bounds.y ||
      box.x >= viewportRight || box.y >= viewportBottom) return 'outside';
  if (box.x > bounds.x && box.y > bounds.y && right < viewportRight && bottom < viewportBottom) return 'inside';
  return 'clipped';
}

function uniqueLines({ viewport, lines }) {
  const result = new Map();
  for (const line of lines) {
    const position = viewportBoxPosition(line.bbox, viewport.bounds);
    if (position === 'outside' || !line.text.trim()) continue;
    const usable = position === 'inside' && line.confidence >= 0.8 && !result.has(line.text);
    result.set(line.text, usable ? line.bbox : null);
  }
  return result;
}

// Viewport bounds and OCR boxes use the same screenshot-pixel origin. The caller
// binds the id to the observed surface. Positive direction means content moves down.
export function compareVerticalMotion(before, after, direction) {
  const first = before.viewport;
  const second = after.viewport;
  if (!first.id || first.id !== second.id || !(first.scale > 0) || first.scale !== second.scale ||
      !['x', 'y', 'width', 'height'].every(key => first.bounds[key] === second.bounds[key])) {
    return { state: 'viewport-mismatch' };
  }
  const previous = uniqueLines(before);
  const current = uniqueLines(after);
  const moving = [];
  for (const [text, from] of previous) {
    const to = current.get(text);
    if (!from || !to || Math.abs(from.x - to.x) > motionTolerancePixels) continue;
    const dy = to.y - from.y;
    if (Math.abs(dy) >= 8) moving.push({ from, to, dy });
  }
  // A stationary header cannot vote for motion. Words on one OCR row count as one row.
  const separateRows = moving.some(a => moving.some(b =>
    a.from.y + a.from.height <= b.from.y && a.to.y + a.to.height <= b.to.y));
  if (!separateRows) return { state: 'movement-unconfirmed' };
  const shifts = moving.map(({dy}) => dy);
  const minShiftPixels = Math.min(...shifts);
  const maxShiftPixels = Math.max(...shifts);
  if (maxShiftPixels - minShiftPixels > motionTolerancePixels) return { state: 'movement-unconfirmed' };
  const state = Math.sign(minShiftPixels) === direction ? 'moved' : 'opposite-direction';
  return { state, anchors: moving.length, minShiftPixels, maxShiftPixels };
}
