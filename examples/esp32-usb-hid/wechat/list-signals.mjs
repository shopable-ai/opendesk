import { linesIn, rects, sameWindow } from './window.mjs';

// WeChat 4.2.1 light mode, 2x capture. All geometry here is in screenshot pixels.
const selectedColor = '#50a976';
const box = ({ x, y, width, height }) => ({ x, y, width, height });
const near = (value, expected, tolerance) => Math.abs(value - expected) <= tolerance;
const midX = b => b.x + b.width / 2;
const midY = b => b.y + b.height / 2;

function badgeKind(block, top) {
  const { width, height, area } = block;
  const fill = area / (width * height);
  // The badge straddles the avatar's upper right corner. Red inside the avatar is insufficient.
  if (!near(midX(block), 215, 2) || !near(midY(block), top + 27, 2)) return null;
  if (near(width, 18, 1) && near(height, 18, 1) && fill >= 0.65 && fill <= 0.86) return 'dot';
  if (near(width, 32, 2) && near(height, 32, 2) && fill >= 0.49 && fill <= 0.78) return 'number';
  return null;
}

function readNumber(image, badge, original, ImageColor, Vision) {
  const { x, y, width, height } = badge.bbox;
  const crop = { x: x - 2, y: y - 2, width: width + 4, height: height + 4 };
  const scale = 4;
  // Keep the local OCR in its own coordinates. The full-frame OCR remains untouched.
  const ocr = { crop, scale, lines: [] };
  badge.ocr = ocr;
  try {
    const imageBase64 = ImageColor.resize(ImageColor.clip(image, crop), crop.width * scale, crop.height * scale);
    ocr.lines = Vision.runOCR({ imageBase64, provider: 'apple', lang: 'en' }).lines;
  } catch {
    ocr.state = 'unavailable';
    return null;
  }
  if (ocr.lines.length !== 1) return null;
  const { text, bbox, confidence } = ocr.lines[0];
  if (!bbox || !(confidence >= 0.9) || !/^[1-9][0-9]?$/.test(text) ||
      !near(midX(bbox), crop.width * scale / 2, 10) || !near(midY(bbox), crop.height * scale / 2, 10) ||
      bbox.x < 2 * scale || bbox.x + bbox.width > (width + 2) * scale ||
      bbox.width < 14 || bbox.width > (width - 2) * scale || bbox.height < 40 || bbox.height > 84 ||
      original.some(line => line.text !== text)) return null;
  return Number(text);
}

// The measured group header may render a full-width plus where the list uses ASCII.
const titleKey = text => text.replaceAll('＋', '+');
function selectedTitle(frame, rows, row) {
  const headers = linesIn(frame, rects.title);
  if (headers.length !== 1 || !(headers[0].confidence >= 0.8) || /(?:…|\.\.\.)$/.test(row.name)) return null;
  const header = headers[0];
  const { x, y, width, height } = header.bbox;
  if (!near(x, 630, 6) || y < 26 || x + width >= 1170 || y + height > 82) return null;
  const name = titleKey(row.name);
  // A second partial row may still contain the same title, even when it has no unique name.
  if (rows.some(other => other !== row && other.raw.some(line => near(line.bbox.x, 235, 10) &&
      midY(line.bbox) < other.bbox.y + 66 && titleKey(line.text) === name))) return null;
  if (header.text === row.name) return { header, group: false };
  const match = titleKey(header.text).match(/^(.+?)\s*(?:（[1-9]\d*）|\([1-9]\d*\))$/);
  return match && match[1] === name ? { header, group: true } : null;
}

function classifySelected(frame, row, title, binding) {
  const contact = binding?.contact;
  const bound = contact?.name === row.name && sameWindow(frame.target, binding.window);
  if (title.group) {
    if (bound && contact.type !== 'group') return;
    row.conversationType = 'group';
    row.signals.typeSource = 'header-member-count';
    return;
  }
  if (!bound || !contact.evidence) return;
  if (contact.type === 'private' && contact.contactLabels?.length === 1 &&
      contact.contactLabels[0]?.text === row.name && contact.contactLabels[0].confidence >= 0.8 &&
      Array.isArray(contact.sectionEnds) && contact.sectionEnds.some(end => end?.confidence >= 0.8 &&
        ['群聊', '搜索网络结果', '聊天记录', '公众号'].includes(end.text) &&
        end.bbox?.y > contact.contactLabels[0].bbox?.y)) {
    row.conversationType = 'private';
  } else if (contact.type === 'system' && row.name === '文件传输助手' && contact.section?.text === '功能' &&
      contact.section.confidence >= 0.8 && contact.result?.text === row.name && contact.result.confidence >= 0.8 &&
      contact.section.bbox?.y < contact.result.bbox?.y) {
    row.conversationType = 'system';
  } else return;
  row.signals.typeSource = 'verified-search';
  row.signals.bindingEvidence = contact.evidence;
}

export function classifyListRows(frame, rows, { ImageColor, Vision, binding }) {
  if (!rows.length || !ImageColor) return;
  const image = ImageColor.loadBase64(frame.png);
  const reds = ImageColor.findColorBlocks(image, '#e75f59', { x: 160, y: 104, width: 78, height: 1170, threshold: 17 });
  const highlights = ImageColor.findColorBlocks(image, selectedColor, { x: 120, y: 104, width: 480, height: 1170, threshold: 4 })
    .filter(b => b.width >= 470 && b.area >= 44000);
  for (const row of rows) {
    const top = row.bbox.y;
    if (!row.name || row.bbox.height !== 130 || !row.raw.some(({ text, bbox }) => text === row.name &&
        near(bbox.x, 234, 4) && near(bbox.y, top + 31, 7) && bbox.height >= 26 && bbox.height <= 36 &&
        bbox.x + bbox.width < 600)) continue;
    const candidates = reds.filter(b => b.x < 231 && b.x + b.width > 207 && b.y < top + 44 && b.y + b.height > top + 10);
    const original = row.raw.filter(l => l.confidence >= 0.8 && near(midX(l.bbox), 215, 10) && near(midY(l.bbox), top + 27, 10));
    const selected = highlights.find(b => midY(b) >= top && midY(b) < top + 130);
    const signals = row.signals;
    if (candidates.length === 1) {
      const block = candidates[0];
      const kind = badgeKind(block, top);
      if (kind) signals.badge = { kind, bbox: box(block), area: block.area };
    }
    if (selected) {
      signals.highlight = box(selected);
      const title = selectedTitle(frame, rows, row);
      if (highlights.length !== 1 || !near(midY(selected), top + 65, 3) || !near(selected.height, 130, 3) ||
          !title || candidates.length || original.length ||
          ImageColor.pixel(image, 216, top + 23) !== selectedColor) continue;
      signals.header = title.header;
      row.unreadState = 'read';
      classifySelected(frame, row, title, binding);
    } else if (signals.badge) {
      row.unreadState = 'unread';
      if (signals.badge.kind === 'number') row.unreadCount = readNumber(image, signals.badge, original, ImageColor, Vision);
    }
  }
}
