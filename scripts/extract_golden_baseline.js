#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

function usage() {
  console.error(
    "Usage: node scripts/extract_golden_baseline.js <golden-sample-dir> [output-dir]"
  );
  process.exit(1);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function clampRatio(n) {
  return Number((n || 0).toFixed(4));
}

function bboxRatio(bbox, screen) {
  return {
    x: clampRatio(Number(bbox.x || 0) / Math.max(1, Number(screen.width || 1))),
    y: clampRatio(Number(bbox.y || 0) / Math.max(1, Number(screen.height || 1))),
    width: clampRatio(Number(bbox.width || 0) / Math.max(1, Number(screen.width || 1))),
    height: clampRatio(Number(bbox.height || 0) / Math.max(1, Number(screen.height || 1))),
  };
}

function parseInlineStyle(styleText) {
  const out = {};
  for (const part of String(styleText || "").split(";")) {
    const [rawKey, rawValue] = part.split(":");
    if (!rawKey || !rawValue) continue;
    out[rawKey.trim()] = rawValue.trim();
  }
  return out;
}

function extractBackgroundMapFromLayoutHtml(html) {
  const map = {};
  const sectionRegex =
    /<section[^>]*data-zone-id="([^"]+)"[^>]*style="([^"]*)"[^>]*>/g;
  let match = null;
  while ((match = sectionRegex.exec(html)) !== null) {
    const zoneId = match[1];
    const style = parseInlineStyle(match[2]);
    if (style.background) {
      map[zoneId] = style.background;
    }
  }
  return map;
}

function inferScreen(zones, actionTargets) {
  const allBoxes = [];
  for (const zone of zones || []) {
    if (zone && zone.bbox) allBoxes.push(zone.bbox);
  }
  for (const target of actionTargets || []) {
    if (target && target.bbox) allBoxes.push(target.bbox);
  }
  const width = allBoxes.reduce(
    (max, bbox) => Math.max(max, Number(bbox.x || 0) + Number(bbox.width || 0)),
    0
  );
  const height = allBoxes.reduce(
    (max, bbox) => Math.max(max, Number(bbox.y || 0) + Number(bbox.height || 0)),
    0
  );
  return { width, height };
}

function inferBaselineTier(manifest) {
  if (manifest.baselineTier) return manifest.baselineTier;
  if (manifest.sourceKind === "web_reference") return "dev_reference";
  if (manifest.sourceKind === "desktop_action") return "desktop_action";
  if (manifest.sourceKind === "desktop_reference" || manifest.sourceKind === "real_app") {
    return "desktop_reference";
  }
  return "dev_reference";
}

function inferSourceKind(manifest) {
  if (manifest.sourceKind) return manifest.sourceKind;
  return "web_reference";
}

function readOptionalJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return readJson(filePath);
}

function normalizeCapture(capture, screen) {
  return {
    id: capture.id,
    zoneId: capture.zoneId,
    precision: capture.precision || "",
    purpose: capture.purpose || "",
    anchorPoint: capture.anchorPoint || null,
    bbox: capture.bbox,
    bboxRatio:
      capture.visualFingerprint && capture.visualFingerprint.bboxRatio
        ? capture.visualFingerprint.bboxRatio
        : bboxRatio(capture.bbox || {}, screen),
    backgroundColor:
      capture.backgroundColor ||
      (capture.visualFingerprint && capture.visualFingerprint.backgroundColor) ||
      "",
    referenceImagePath: capture.referenceImagePath || "",
    matchHints: capture.matchHints || [],
    zoneConfidence: Number(capture.zoneConfidence || 0),
  };
}

function inferAllowedActionStage(targets) {
  const intents = new Set((targets || []).map((target) => target.intent));
  if (intents.has("send_message")) return "send_candidate_frozen";
  if (intents.has("focus_input")) return "focus_input";
  if (intents.has("open_chat")) return "open_chat";
  return "baseline_only";
}

function buildLayoutBaseline(sampleDir, manifest, zones, layoutHtml, captureContract) {
  const backgroundMap = extractBackgroundMapFromLayoutHtml(layoutHtml);
  const screen = inferScreen(zones.zones || [], []);
  const baselineTier = inferBaselineTier(manifest);
  const sourceKind = inferSourceKind(manifest);
  return {
    schemaVersion: "0.1.0",
    baselineType: "golden_layout",
    baselineTier,
    baselineId: manifest.sampleId,
    sourceKind,
    sourceSampleDir: sampleDir,
    sourceRunId: zones.runId || manifest.copiedFromRun || "",
    screen,
    sampleStatus: manifest.status || "candidate",
    phaseGate: manifest.phaseGate || {},
    captures: ((captureContract && captureContract.captures) || []).map((capture) =>
      normalizeCapture(capture, screen)
    ),
    zones: (zones.zones || []).map((zone) => ({
      id: zone.id,
      role: zone.role,
      bbox: zone.bbox,
      bboxRatio: bboxRatio(zone.bbox || {}, screen),
      backgroundColor: backgroundMap[zone.id] || zone.backgroundColor || "",
      confidence: Number(zone.confidence || 0),
      requiredForAction: zone.requiredForAction || [],
      evidence: zone.evidence || [],
    })),
  };
}

function buildSemanticBaseline(sampleDir, manifest, zones, actionTargets, captureContract) {
  const screen = inferScreen(zones.zones || [], actionTargets.targets || []);
  const baselineTier = inferBaselineTier(manifest);
  const sourceKind = inferSourceKind(manifest);
  const targets = (actionTargets.targets || []).map((target) => ({
    id: target.id,
    intent: target.intent,
    zoneId: target.zoneId,
    targetType: target.targetType,
    bbox: target.bbox,
    bboxRatio: bboxRatio(target.bbox || {}, screen),
    point: target.point,
    confidence: Number(target.confidence || 0),
    riskLevel: target.riskLevel || "",
    fallbacks: target.fallbacks || [],
    preconditions: target.preconditions || [],
    postconditions: target.postconditions || [],
    selectorLogic: target.selectorLogic || {},
    candidateCount: Array.isArray(target.candidates) ? target.candidates.length : 0,
  }));
  return {
    schemaVersion: "0.1.0",
    baselineType: "golden_semantic",
    baselineTier,
    baselineId: manifest.sampleId,
    sourceKind,
    sourceSampleDir: sampleDir,
    sourceRunId: actionTargets.runId || manifest.copiedFromRun || "",
    targetApp: "WeChat",
    pageType: "chat_page",
    screen,
    sampleStatus: manifest.status || "candidate",
    allowedActionStage: inferAllowedActionStage(targets),
    highRiskConstraints: {
      sendRequiresDedicatedGate: true,
      headerVerifyRequiredBeforeInput: true,
      freshScreenshotRequiredPerStep: true,
    },
    zones: (zones.zones || []).map((zone) => ({
      id: zone.id,
      role: zone.role,
      bbox: zone.bbox,
      bboxRatio: bboxRatio(zone.bbox || {}, screen),
    })),
    actionTargets: targets,
    captures: ((captureContract && captureContract.captures) || []).map((capture) =>
      normalizeCapture(capture, screen)
    ),
    criticalGuards: {
      sendDisabledByDefault: true,
      headerMustMatchBeforeInput: true,
      focusMustBeVerifiedBeforeDraft: true,
    },
  };
}

function main() {
  const sampleDir = process.argv[2];
  if (!sampleDir) usage();

  const outputDir =
    process.argv[3] || path.join(sampleDir, "baseline");

  const manifest = readJson(path.join(sampleDir, "manifest.json"));
  const zones = readJson(path.join(sampleDir, "infer", "zones.json"));
  const actionTargets = readJson(
    path.join(sampleDir, "infer", "action_targets.json")
  );
  const captureContract = readOptionalJson(
    path.join(sampleDir, "verify", "capture_contract.json"),
    { captures: [] }
  );
  const layoutHtml = fs.readFileSync(
    path.join(sampleDir, "mirror", "layout.html"),
    "utf8"
  );

  const layoutBaseline = buildLayoutBaseline(
    sampleDir,
    manifest,
    zones,
    layoutHtml,
    captureContract
  );
  const semanticBaseline = buildSemanticBaseline(
    sampleDir,
    manifest,
    zones,
    actionTargets,
    captureContract
  );

  const layoutOut = path.join(outputDir, "golden_layout_baseline.json");
  const semanticOut = path.join(outputDir, "golden_semantic_baseline.json");

  writeJson(layoutOut, layoutBaseline);
  writeJson(semanticOut, semanticBaseline);

  console.log(
    JSON.stringify(
      {
        ok: true,
        sampleDir,
        outputDir,
        baselineTier: semanticBaseline.baselineTier,
        layoutBaseline: layoutOut,
        semanticBaseline: semanticOut,
        zoneCount: layoutBaseline.zones.length,
        targetCount: semanticBaseline.actionTargets.length,
        captureCount: semanticBaseline.captures.length,
      },
      null,
      2
    )
  );
}

main();
