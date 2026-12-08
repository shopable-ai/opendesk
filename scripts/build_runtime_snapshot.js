#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

function usage() {
  console.error(
    "Usage: node scripts/build_runtime_snapshot.js <run-dir> [output-dir]"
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

function inferScreenFromZones(zonesPayload) {
  const summary = zonesPayload.layoutSummary || {};
  const width = Number(summary.windowWidth || 0);
  const height = Number(summary.windowHeight || 0);
  if (width > 0 && height > 0) return { width, height };
  const zones = zonesPayload.zones || [];
  return {
    width: zones.reduce((max, z) => Math.max(max, Number(z.x || 0) + Number(z.width || 0)), 0),
    height: zones.reduce((max, z) => Math.max(max, Number(z.y || 0) + Number(z.height || 0)), 0),
  };
}

function bboxRatio(bbox, screen) {
  return {
    x: clampRatio(Number(bbox.x || 0) / Math.max(1, Number(screen.width || 1))),
    y: clampRatio(Number(bbox.y || 0) / Math.max(1, Number(screen.height || 1))),
    width: clampRatio(Number(bbox.width || 0) / Math.max(1, Number(screen.width || 1))),
    height: clampRatio(Number(bbox.height || 0) / Math.max(1, Number(screen.height || 1))),
  };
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

function inferGuardState(sendSafetyReport) {
  const summary = sendSafetyReport && typeof sendSafetyReport === "object"
    ? sendSafetyReport.summary || sendSafetyReport
    : {};
  const decision = String(summary.status || summary.decision || "").toLowerCase();
  const sendAllowed = decision === "pass" || decision === "allowed";
  return {
    sendDisabledByDefault: true,
    headerMustMatchBeforeInput: true,
    focusMustBeVerifiedBeforeDraft: true,
    sendGuardPresent: Boolean(sendSafetyReport),
    sendGuardDecision: decision || "missing",
    sendAllowed,
  };
}

function buildLayoutSnapshot(runDir, zonesPayload, captureContract) {
  const screen = inferScreenFromZones(zonesPayload);
  return {
    schemaVersion: "0.1.0",
    snapshotType: "runtime_layout",
    snapshotTier: "desktop_runtime",
    runDir,
    runId: zonesPayload.runId || "",
    screen,
    canProceed: Boolean(zonesPayload.canProceed),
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

function buildSemanticSnapshot(runDir, zonesPayload, actionTargets, captureContract, sendSafetyReport) {
  const screen = inferScreenFromZones(zonesPayload);
  return {
    schemaVersion: "0.1.0",
    snapshotType: "runtime_semantic",
    snapshotTier: "desktop_runtime",
    runDir,
    runId: actionTargets.runId || zonesPayload.runId || "",
    screen,
    canProceed: Boolean(zonesPayload.canProceed),
    actionTargets: (actionTargets.targets || []).map((target) => ({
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
    })),
    captures: ((captureContract && captureContract.captures) || []).map((capture) => ({
      ...normalizeCapture(capture, screen),
    })),
    criticalGuards: inferGuardState(sendSafetyReport),
    runtimeGuards: {
      sendSafetyReportPath: sendSafetyReport ? path.join(runDir, "verify", "send_safety_report.json") : "",
      captureContractPresent: Boolean(captureContract && (captureContract.captures || []).length > 0),
    },
  };
}

function main() {
  const runDir = process.argv[2];
  if (!runDir) usage();
  const outputDir = process.argv[3] || path.join(runDir, "snapshot");

  const zonesPayload = readJson(path.join(runDir, "infer", "zones.json"));
  const actionTargets = readJson(path.join(runDir, "infer", "action_targets.json"));
  const captureContractPath = path.join(runDir, "verify", "capture_contract.json");
  const captureContract = fs.existsSync(captureContractPath)
    ? readJson(captureContractPath)
    : { captures: [] };
  const sendSafetyReport = readOptionalJson(
    path.join(runDir, "verify", "send_safety_report.json"),
    null
  );

  const layoutSnapshot = buildLayoutSnapshot(runDir, zonesPayload, captureContract);
  const semanticSnapshot = buildSemanticSnapshot(
    runDir,
    zonesPayload,
    actionTargets,
    captureContract,
    sendSafetyReport
  );

  const layoutOut = path.join(outputDir, "runtime_layout_snapshot.json");
  const semanticOut = path.join(outputDir, "runtime_semantic_snapshot.json");
  writeJson(layoutOut, layoutSnapshot);
  writeJson(semanticOut, semanticSnapshot);

  console.log(
    JSON.stringify(
      {
        ok: true,
        runDir,
        outputDir,
        layoutSnapshot: layoutOut,
        semanticSnapshot: semanticOut,
        zoneCount: layoutSnapshot.zones.length,
        targetCount: semanticSnapshot.actionTargets.length,
        captureCount: semanticSnapshot.captures.length,
        sendGuardPresent: semanticSnapshot.criticalGuards.sendGuardPresent,
        sendAllowed: semanticSnapshot.criticalGuards.sendAllowed,
      },
      null,
      2
    )
  );
}

main();
