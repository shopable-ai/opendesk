import { requireMessages } from './conversation.mjs';
import { classifyListRows } from './list-signals.mjs';
import { compareVerticalMotion, motionTolerancePixels, viewportBoxPosition } from './viewport-motion.mjs';
import { center, green, linesIn, profile, rects, requireState, sameWindow } from './window.mjs';

const listRegion = [60, 52, 300, 638];
const rowHeight = 65;
const timeLabel = /^(?:\d{1,2}:\d{2}|昨天\s*\d{1,2}:\d{2}|星期[一二三四五六日天]|\d{1,4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?|\d{1,2}月\d{1,2}日(?:\s*\d{1,2}:\d{2})?)$/;

function pixelBox([left, top, right, bottom]) {
  return { x: left * profile.scale, y: top * profile.scale,
    width: (right - left) * profile.scale, height: (bottom - top) * profile.scale };
}

const historyBounds = pixelBox(rects.history);

function raw(line) {
  return { text: line.text, bbox: line.bbox, confidence: line.confidence };
}

export function readConversationList(frame, sources = {}) {
  requireMessages(frame);
  const lines = linesIn(frame, listRegion);
  const rows = [];
  const anchors = new Set();
  for (const {bbox, confidence} of lines) {
    const offset = bbox.y / profile.scale - listRegion[1];
    if (bbox.x >= 226 && bbox.x <= 246 && bbox.height >= 27 && confidence >= 0.8 &&
        offset % rowHeight >= 9 && offset % rowHeight <= 21) anchors.add(Math.floor(offset / rowHeight));
  }
  // The measured list starts at the first row. Shifted rows remain OCR-only.
  if (anchors.size < 2) {
    return { items: [], state: 'row-layout-unconfirmed', unassigned: lines.map(raw), evidence: frame.png };
  }
  for (let top = listRegion[1]; top < listRegion[3]; top += rowHeight) {
    const rect = [listRegion[0], top, listRegion[2], Math.min(top + rowHeight, listRegion[3])];
    const row = linesIn(frame, rect);
    if (!row.length) continue;
    const titleBand = row.filter(line => center(line.bbox)[1] < top + 33);
    const titles = titleBand.filter(({bbox, confidence}) => bbox.x >= 226 && bbox.x <= 246 && confidence >= 0.8);
    const times = titleBand.filter(({bbox, text, confidence}) => bbox.x >= 358 && confidence >= 0.8 && timeLabel.test(text));
    const preview = row.filter(line => center(line.bbox)[1] >= top + 33 && line.bbox.x >= 226 && line.bbox.x <= 246);
    rows.push({ name: titles.length === 1 ? titles[0].text : null,
      preview: preview.length === 1 ? preview[0].text : null, timeLabel: times.length === 1 ? times[0].text : null,
      unreadState: 'unknown', unreadCount: null, conversationType: 'unknown', signals: {},
      state: titles.length === 1 ? 'observed' : 'partial',
      bbox: pixelBox(rect), raw: row.map(raw), evidence: frame.png });
  }
  classifyListRows(frame, rows, sources);
  return { items: rows, state: 'visible-only', unassigned: [], evidence: frame.png };
}

export function readHistory(frame, color) {
  const items = [];
  const lines = frame.lines.filter(({bbox}) => viewportBoxPosition(bbox, historyBounds) !== 'outside')
    .sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x);
  for (const line of lines) {
    const observation = { text: line.text, bbox: { ...line.bbox }, lines: [raw(line)], evidence: frame.png };
    if (viewportBoxPosition(line.bbox, historyBounds) === 'clipped') {
      items.push({ ...observation, kind: 'unclassified', direction: 'unknown', clipped: true });
      continue;
    }
    const [x, y] = center(line.bbox);
    const left = line.bbox.x / profile.scale;
    const sampleX = Math.round(left - 3);
    const probe = (px, py) => color(frame, px, py).toLowerCase();
    const background = probe(sampleX, Math.round(y));
    const solid = probe(sampleX - 2, Math.round(y)) === background;
    const grayBubbleAt = py => [371, 373].every(px => probe(px, py) === '#eeeef0');
    const grayIncoming = left >= 368 && left <= 407 && grayBubbleAt(Math.round(y));
    const outgoing = solid && x > 640 && left > 575 && green(background);
    const direction = outgoing ? 'outgoing'
      : grayIncoming || (solid && left >= 358 && left <= 385 && background === '#ffffff') ? 'incoming' : 'unknown';
    const kind = line.confidence >= 0.8 && timeLabel.test(line.text) && x > 520 && x < 660 && direction === 'unknown' ? 'time-label'
      : direction === 'unknown' || line.confidence < 0.8 ? 'unclassified' : 'text-bubble';
    const prior = items[items.length - 1];
    const gap = prior ? line.bbox.y - prior.bbox.y - prior.bbox.height : Infinity;
    const gapY = Math.round((line.bbox.y - gap / 2) / profile.scale);
    const continuous = prior && gap >= 0 && gap <= 24 && (grayIncoming ? grayBubbleAt(gapY)
      : Math.abs(prior.bbox.x - line.bbox.x) <= 4 && probe(sampleX, gapY) === background);
    // A green or gray bubble can run off the viewport even when its OCR box fits inside.
    const reachesEdge = (edgeY, distance) => distance <= 16 && [edgeY, Math.round((y + edgeY) / 2)]
      .every(py => grayIncoming ? grayBubbleAt(py) : probe(sampleX, py) === background);
    const clipped = (grayIncoming || outgoing) &&
      (reachesEdge(rects.history[1], line.bbox.y / profile.scale - rects.history[1]) ||
       reachesEdge(rects.history[3] - 1, rects.history[3] - (line.bbox.y + line.bbox.height) / profile.scale));
    if (kind === 'text-bubble' && prior?.kind === kind && prior.direction === direction && continuous) {
      prior.text += '\n' + line.text;
      const right = Math.max(prior.bbox.x + prior.bbox.width, line.bbox.x + line.bbox.width);
      prior.bbox.x = Math.min(prior.bbox.x, line.bbox.x);
      prior.bbox.width = right - prior.bbox.x;
      prior.bbox.height = line.bbox.y + line.bbox.height - prior.bbox.y;
      prior.lines.push(raw(line));
      if (clipped) prior.clipped = true;
      continue;
    }
    items.push({ ...observation, kind, direction, ...(clipped ? { clipped: true } : {}) });
  }
  return items;
}

// Older pages precede newer pages. A uniquely positioned contiguous overlap is required.
export function mergeOlderHistory(newer, older) {
  const key = item => item.kind === 'text-bubble' && !item.clipped ? JSON.stringify([item.direction, item.text]) : null;
  const newKeys = newer.map(key);
  const oldKeys = older.map(key);
  const overlaps = [];
  for (let size = 2; size <= Math.min(newKeys.length, oldKeys.length); size++) {
    const start = oldKeys.length - size;
    if (!newKeys.slice(0, size).every((value, i) => value && value === oldKeys[start + i])) continue;
    // Repeated runs of the same text cannot establish identity across captures.
    if (new Set(newKeys.slice(0, size)).size < 2) continue;
    overlaps.push(size);
  }
  if (overlaps.length !== 1) return { state: 'overlap-unconfirmed', items: newer };
  const size = overlaps[0];
  const prefix = newKeys.slice(0, size);
  const count = keys => keys.filter((_, i) => prefix.every((value, j) => keys[i + j] === value)).length;
  if (count(oldKeys) !== 1 || count(newKeys) !== 1) return { state: 'overlap-unconfirmed', items: newer };
  const start = older.length - size;
  const shifts = newer.slice(0, size).map(({bbox}, i) => {
    const next = older[start + i].bbox;
    return bbox && next && Math.abs(next.x - bbox.x) <= motionTolerancePixels ? next.y - bbox.y : NaN;
  });
  const minShift = Math.min(...shifts);
  const maxShift = Math.max(...shifts);
  if (!(minShift >= 8 && maxShift - minShift <= motionTolerancePixels)) {
    return { state: 'movement-unconfirmed', items: newer };
  }
  return { state: 'merged', items: older.slice(0, start).concat(newer), added: start,
    overlap: { count: size, minShiftPixels: minShift, maxShiftPixels: maxShift } };
}

export function captureHistoryPage(frame, color, conversationId) {
  const { id, pid, handle, x, y, width, height } = frame.target;
  const viewport = { id: JSON.stringify([id, pid, handle, x, y, width, height, conversationId]),
    scale: profile.scale, bounds: historyBounds };
  return { evidence: frame.png, viewport, items: readHistory(frame, color) };
}

export function compareHistoryPages(newer, older) {
  const withLines = page => ({ viewport: page.viewport, lines: page.items.flatMap(item => item.clipped ? [] : item.lines) });
  const motion = compareVerticalMotion(withLines(newer), withLines(older), 1);
  const baseline = { state: motion.state, motion, items: newer.items };
  if (motion.state !== 'moved') return baseline;
  const merge = mergeOlderHistory(newer.items, older.items);
  if (merge.state === 'merged') {
    const min = Math.min(merge.overlap.minShiftPixels, motion.minShiftPixels);
    const max = Math.max(merge.overlap.maxShiftPixels, motion.maxShiftPixels);
    if (max - min > motionTolerancePixels) return { ...baseline, state: 'movement-unconfirmed' };
  }
  return { ...merge, motion };
}

export function createMessageReader({ImageColor, Vision, File, sleep}, {name, scrollSteps, binding}, {save, evidence}, {detectPage, color}, {act, align}, {requireConversation}) {
  function captureHistory(frame) {
    requireConversation(frame);
    return captureHistoryPage(frame, color, name);
  }

  function saveList(frame) {
    const path = binding || evidence?.('contact-verified', 'json');
    let verified = null;
    if (path && File.isFile(path)) {
      // Optional for the list. read-visible already enforces its own conversation guard.
      try { verified = JSON.parse(File.read(path)); } catch { /* Keep unverified types unknown. */ }
    }
    save('message-list', readConversationList(frame, { ImageColor, Vision, binding: verified }));
  }

  async function readList() {
    const frame = await detectPage('list-visible');
    saveList(frame);
    return frame;
  }

  async function readVisible() {
    const frame = requireConversation(await detectPage('messages-visible'));
    saveList(frame);
    save('message-history', { contact: name, state: 'visible-only', ...captureHistory(frame) });
    return frame;
  }

  async function scrollHistory() {
    requireState(Number.isInteger(scrollSteps) && scrollSteps >= 1 && scrollSteps <= 4, 'History scroll steps must be 1–4');
    const clip = frame => ImageColor.clip(ImageColor.loadBase64(frame.png), historyBounds);
    let frame = requireConversation(await detectPage('history-before'));
    const pages = [captureHistory(frame)];
    let items = pages[0].items;
    const report = { contact: name, pages, items, stopReason: 'step-limit', scrolls: 0 };
    const diffHistory = (first, second) => ImageColor.diff(first, second, { pixelThreshold: 8 });
    try {
      await align(frame.target, rects.history, [575, 278]);
      for (let i = 1; i <= scrollSteps; i++) {
        const before = requireConversation(await detectPage('history-bound-' + i));
        requireState(sameWindow(frame.target, before.target), 'Window changed before history scroll');
        const baseline = clip(before);
        if (!diffHistory(baseline, clip(frame)).matched) {
          report.stopReason = 'viewport-changed-before-scroll';
          pages.push(captureHistory(before));
          return before;
        }
        await act(before.target, rects.history, 'scroll', [0, -4]);
        report.scrolls++;
        await sleep(550);
        frame = requireConversation(await detectPage('history-after-' + i));
        pages.push(captureHistory(frame));
        const diff = diffHistory(clip(frame), baseline);
        const current = pages[pages.length - 1];
        current.diffPixels = diff.diffPixels;
        current.beforeEvidence = before.png;
        if (diff.matched) {
          report.stopReason = 'no-visible-change';
          break;
        }
        const previous = pages[pages.length - 2];
        const merge = compareHistoryPages(previous, current);
        current.motion = merge.motion;
        report.stopReason = merge.state === 'merged' ? 'step-limit' : merge.state;
        if (merge.state !== 'merged') break;
        current.overlap = merge.overlap;
        items = current.items.slice(0, merge.added).concat(items);
      }
      return frame;
    } catch (error) {
      report.stopReason = 'guard-or-hid-stop';
      report.error = String(error);
      throw error;
    } finally {
      save('history-scroll', { ...report, items });
    }
  }

  return { readList, readVisible, scrollHistory };
}
