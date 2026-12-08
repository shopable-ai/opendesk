#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

function usage() {
  console.error(
    "Usage: node scripts/extract_desktop_baseline_from_run.js <run-dir> [output-dir] [baseline-tier]"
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

function round4(n) {
  return Number((n || 0).toFixed(4));
}

function inferScreen(zonesPayload) {
  const summary = zonesPayload.layoutSummary || {};
  const width = Number(summary.windowWidth || 0);
  const height = Number(summary.windowHeight || 0);
  if (width > 0 && height > 0) {
    return { width, height };
  }
  const zones = zonesPayload.zones || [];
  return {
    width: zones.reduce((max, z) => Math.max(max, Number(z.x || 0) + Number(z.width || 0)), 0),
    height: zones.reduce((max, z) => Math.max(max, Number(z.y || 0) + Number(z.height || 0)), 0),
  };
}

function bboxRatio(bbox, screen) {
  return {
    x: round4(Number(bbox.x || 0) / Math.max(1, Number(screen.width || 1))),
    y: round4(Number(bbox.y || 0) / Math.max(1, Number(screen.height || 1))),
    width: round4(Number(bbox.width || 0) / Math.max(1, Number(screen.width || 1))),
    height: round4(Number(bbox.height || 0) / Math.max(1, Number(screen.height || 1))),
  };
}

function normalizeBaselineTier(inputTier) {
  if (inputTier === "desktop_action") return "desktop_action";
  return "desktop_reference";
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

function inferAllowedActionStage(targets, baselineTier) {
  if (baselineTier === "desktop_action") return "focus_input";
  const intents = new Set((targets || []).map((target) => target.intent));
  if (intents.has("focus_input")) return "focus_input";
  if (intents.has("open_chat")) return "open_chat";
  return "baseline_only";
}

function buildLayoutBaseline(runDir, runId, zonesPayload, captureContract, baselineTier) {
  const screen = inferScreen(zonesPayload);
  return {
    schemaVersion: "0.1.0",
    baselineType: "golden_layout",
    baselineTier,
    baselineId: `${runId}-${baselineTier}`,
    sourceKind: baselineTier,
    sourceRunDir: runDir,
    sourceRunId: runId,
    screen,
    captures: ((captureContract && captureContract.captures) || []).map((capture) =>
      normalizeCapture(capture, screen)
    ),
    zones: (zonesPayload.zones || []).map((zone) => ({
      id: zone.id,
      role: zone.role,
      bbox: zone.bbox,
      bboxRatio: bboxRatio(zone.bbox || {}, screen),
      backgroundColor: zone.backgroundColor || "",
      confidence: Number(zone.confidence || 0),
      requiredForAction: zone.requiredForAction || [],
      evidence: zone.evidence || [],
    })),
  };
}

function buildSemanticBaseline(runDir, runId, zonesPayload, targetsPayload, captureContract, baselineTier) {
  const screen = inferScreen(zonesPayload);
  const targets = (targetsPayload.targets || []).map((target) => ({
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
    baselineId: `${runId}-${baselineTier}`,
    sourceKind: baselineTier,
    sourceRunDir: runDir,
    sourceRunId: runId,
    targetApp: "WeChat Desktop",
    pageType: "chat_page",
    screen,
    allowedActionStage: inferAllowedActionStage(targets, baselineTier),
    highRiskConstraints: {
      sendRequiresDedicatedGate: true,
      headerVerifyRequiredBeforeInput: true,
      freshScreenshotRequiredPerStep: true,
    },
    zones: (zonesPayload.zones || []).map((zone) => ({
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
  const runDir = process.argv[2];
  if (!runDir) usage();
  const outputDir = process.argv[3] || path.join(runDir, "desktop-baseline");
  const baselineTier = normalizeBaselineTier(process.argv[4] || "desktop_reference");

  const zonesPayload = readJson(path.join(runDir, "infer", "zones.json"));
  const targetsPayload = readJson(path.join(runDir, "infer", "action_targets.json"));
  const captureContractPath = path.join(runDir, "verify", "capture_contract.json");
  const captureContract = fs.existsSync(captureContractPath)
    ? readJson(captureContractPath)
    : { captures: [] };
  const runId = zonesPayload.runId || targetsPayload.runId || path.basename(runDir);

  const layoutBaseline = buildLayoutBaseline(runDir, runId, zonesPayload, captureContract, baselineTier);
  const semanticBaseline = buildSemanticBaseline(
    runDir,
    runId,
    zonesPayload,
    targetsPayload,
    captureContract,
    baselineTier
  );

  const layoutOut = path.join(outputDir, "golden_layout_baseline.json");
  const semanticOut = path.join(outputDir, "golden_semantic_baseline.json");
  writeJson(layoutOut, layoutBaseline);
  writeJson(semanticOut, semanticBaseline);

  console.log(
    JSON.stringify(
      {
        ok: true,
        runDir,
        outputDir,
        baselineTier,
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
