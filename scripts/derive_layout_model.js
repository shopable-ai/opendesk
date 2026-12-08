#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

function usage() {
  console.error("Usage: node scripts/derive_layout_model.js <regions.json> [output.json]");
  process.exit(1);
}

const inputPath = process.argv[2];
if (!inputPath) usage();
const outputPath = process.argv[3] || path.join(path.dirname(inputPath), "layout_model.json");

const detect = JSON.parse(fs.readFileSync(inputPath, "utf8"));
const windowBox = detect.window || {};
const screenWidth = Number(windowBox.width || 0);
const screenHeight = Number(windowBox.height || 0);
const regions = Array.isArray(detect.regions) ? detect.regions : [];
const separators = detect.separators || {};

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function overlap(a0, a1, b0, b1) {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function edgeCoverageScore(pos, axis) {
  let score = 0;
  for (const region of regions) {
    const b = region.bbox || {};
    const x = Number(b.x || 0);
    const y = Number(b.y || 0);
    const w = Number(b.width || 0);
    const h = Number(b.height || 0);
    if (axis === "vertical") {
      if (x === pos || x + w === pos) score += h / Math.max(1, screenHeight);
    } else {
      if (y === pos || y + h === pos) score += w / Math.max(1, screenWidth);
    }
  }
  return score;
}

function deriveColumns() {
  const candidates = new Map([[0, 1], [screenWidth, 1]]);
  for (const region of regions) {
    const b = region.bbox || {};
    const x0 = Number(b.x || 0);
    const x1 = x0 + Number(b.width || 0);
    candidates.set(x0, (candidates.get(x0) || 0) + edgeCoverageScore(x0, "vertical"));
    candidates.set(x1, (candidates.get(x1) || 0) + edgeCoverageScore(x1, "vertical"));
  }
  for (const sep of separators.vertical || []) {
    const pos = Number(sep.position || 0);
    const span = (((sep.meta || {}).span) || {});
    const coverage = Math.max(0, Number(span.end || 0) - Number(span.start || 0)) / Math.max(1, screenHeight);
    candidates.set(pos, (candidates.get(pos) || 0) + Number(sep.confidence || 0) + coverage);
  }
  const points = [...candidates.entries()]
    .filter(([pos, score]) => pos >= 0 && pos <= screenWidth && (pos === 0 || pos === screenWidth || score >= 0.75))
    .map(([pos]) => pos)
    .sort((a, b) => a - b);

  const deduped = [];
  for (const p of points) {
    if (!deduped.length || p - deduped[deduped.length - 1] >= 40) deduped.push(p);
    else deduped[deduped.length - 1] = p;
  }
  if (deduped[0] !== 0) deduped.unshift(0);
  if (deduped[deduped.length - 1] !== screenWidth) deduped.push(screenWidth);

  const columns = [];
  for (let i = 0; i < deduped.length - 1; i++) {
    const x = deduped[i];
    const width = deduped[i + 1] - deduped[i];
    if (width <= 0) continue;
    columns.push({
      id: `col_${String(i + 1).padStart(2, "0")}`,
      x,
      width,
      ratio: Number((width / Math.max(1, screenWidth)).toFixed(4)),
    });
  }
  return columns;
}

function deriveRowsForColumn(column) {
  const candidates = new Map([[0, 1], [screenHeight, 1]]);
  const x0 = column.x;
  const x1 = column.x + column.width;

  for (const region of regions) {
    const b = region.bbox || {};
    const rx0 = Number(b.x || 0);
    const ry0 = Number(b.y || 0);
    const rx1 = rx0 + Number(b.width || 0);
    const ry1 = ry0 + Number(b.height || 0);
    const ov = overlap(x0, x1, rx0, rx1);
    if (ov <= 0) continue;
    const weight = ov / Math.max(1, column.width);
    candidates.set(ry0, (candidates.get(ry0) || 0) + weight);
    candidates.set(ry1, (candidates.get(ry1) || 0) + weight);
  }

  for (const sep of separators.horizontal || []) {
    const pos = Number(sep.position || 0);
    const span = (((sep.meta || {}).span) || {});
    const start = Number(span.start || 0);
    const end = Number(span.end || 0);
    const ov = overlap(x0, x1, start, end);
    if (ov <= 0) continue;
    candidates.set(pos, (candidates.get(pos) || 0) + Number(sep.confidence || 0) + ov / Math.max(1, column.width));
  }

  const points = [...candidates.entries()]
    .filter(([pos, score]) => pos >= 0 && pos <= screenHeight && (pos === 0 || pos === screenHeight || score >= 0.75))
    .map(([pos]) => pos)
    .sort((a, b) => a - b);

  const deduped = [];
  for (const p of points) {
    if (!deduped.length || p - deduped[deduped.length - 1] >= 32) deduped.push(p);
    else deduped[deduped.length - 1] = p;
  }
  if (deduped[0] !== 0) deduped.unshift(0);
  if (deduped[deduped.length - 1] !== screenHeight) deduped.push(screenHeight);

  const rows = [];
  for (let i = 0; i < deduped.length - 1; i++) {
    const y = deduped[i];
    const height = deduped[i + 1] - deduped[i];
    if (height <= 0) continue;
    rows.push({
      id: `${column.id}_row_${String(i + 1).padStart(2, "0")}`,
      y,
      height,
      ratio: Number((height / Math.max(1, screenHeight)).toFixed(4)),
    });
  }
  return rows;
}

function classifyApp(columns) {
  if (columns.length >= 4) {
    return {
      appClass: "desktop-chat",
      candidate: "wechat-or-similar-chat-client",
      confidence: 0.72,
      rationale: [
        "Detected narrow left rail + conversation list + large center content + right detail column.",
        "Overall structure is consistent with desktop chat applications.",
      ],
    };
  }
  if (columns.length === 3) {
    return {
      appClass: "desktop-chat-or-messaging",
      candidate: "chat-client",
      confidence: 0.58,
      rationale: [
        "Detected multi-column conversation/content structure, but without a strong right-side detail panel.",
      ],
    };
  }
  return {
    appClass: "generic-desktop-app",
    candidate: "unknown",
    confidence: 0.35,
    rationale: [
      "Column structure is not strong enough for chat-app classification.",
    ],
  };
}

function inferZones(columns) {
  const zones = [];
  if (!columns.length) return zones;
  const first = columns[0];
  if (first.ratio <= 0.12) {
    zones.push({ id: "left_nav", role: "nav_strip", x: first.x, y: 0, width: first.width, height: screenHeight, confidence: 0.78 });
  }
  if (columns[1]) {
    zones.push({ id: "conversation_list", role: "chat_list", x: columns[1].x, y: 0, width: columns[1].width, height: screenHeight, confidence: 0.74 });
  }
  if (columns[2]) {
    zones.push({ id: "chat_main", role: "content_main", x: columns[2].x, y: 0, width: columns[2].width, height: screenHeight, confidence: 0.71 });
  }
  if (columns[3]) {
    const trailing = columns.slice(3);
    const detailX = trailing[0].x;
    const detailWidth = trailing.reduce((sum, col) => sum + col.width, 0);
    zones.push({ id: "detail_panel", role: "aux_panel", x: detailX, y: 0, width: detailWidth, height: screenHeight, confidence: 0.62 });
  }
  return zones;
}

const columns = deriveColumns();
const columnRows = columns.map((column) => ({ ...column, rows: deriveRowsForColumn(column) }));
const app = classifyApp(columns);
const zones = inferZones(columns);

const layoutModel = {
  schemaVersion: "0.1.0",
  createdAt: new Date().toISOString(),
  runId: detect.runId || null,
  sourceImage: detect.sourceImage || null,
  window: detect.window || null,
  appInference: app,
  structure: {
    columnCount: columns.length,
    columns: columnRows,
    majorZones: zones,
  },
  evidence: {
    separatorCounts: {
      vertical: (separators.vertical || []).length,
      horizontal: (separators.horizontal || []).length,
    },
    regionCount: regions.length,
  },
  notes: [
    "This is a business-layer structural interpretation built on top of generic detect output.",
    "It is intended to drive skeleton mirror, role inference, and later find-chat/send/reply workflows.",
  ],
};

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(layoutModel, null, 2) + "\n", "utf8");
console.log(JSON.stringify({
  status: "ok",
  input: path.resolve(inputPath),
  output: path.resolve(outputPath),
  appClass: app.appClass,
  candidate: app.candidate,
  columnCount: columns.length,
  zoneCount: zones.length,
}, null, 2));
