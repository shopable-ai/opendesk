#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

function usage() {
  console.error(
    "Usage: node scripts/compare_wechat_baseline.js <baseline-dir> <runtime-snapshot-dir> [output-dir]"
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

function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}

function ratioDiff(a, b) {
  return {
    x: Math.abs(Number((a && a.x) || 0) - Number((b && b.x) || 0)),
    y: Math.abs(Number((a && a.y) || 0) - Number((b && b.y) || 0)),
    width: Math.abs(Number((a && a.width) || 0) - Number((b && b.width) || 0)),
    height: Math.abs(Number((a && a.height) || 0) - Number((b && b.height) || 0)),
  };
}

function maxDiff(diff) {
  return Math.max(diff.x, diff.y, diff.width, diff.height);
}

function bboxScore(maxRatioDiffValue) {
  if (maxRatioDiffValue <= 0.12) return 1;
  if (maxRatioDiffValue >= 0.22) return 0;
  return clamp01(1 - (maxRatioDiffValue - 0.12) / 0.1);
}

function colorScore(a, b) {
  if (!a || !b) return 0;
  return String(a).toLowerCase() === String(b).toLowerCase() ? 1 : 0;
}

function buildZoneIndex(zones) {
  const map = new Map();
  for (const zone of zones || []) map.set(zone.id, zone);
  return map;
}

function buildTargetIndex(targets) {
  const map = new Map();
  for (const target of targets || []) {
    map.set(target.id, target);
    if (target.intent && !map.has(`intent:${target.intent}`)) {
      map.set(`intent:${target.intent}`, target);
    }
  }
  return map;
}

function buildCaptureIndex(captures) {
  const map = new Map();
  for (const capture of captures || []) {
    const key = capture.zoneId || capture.id;
    if (key && !map.has(key)) map.set(key, capture);
  }
  return map;
}

function inferComparePurpose(baselineLayout, runtimeLayout) {
  const baselineTier = String(baselineLayout.baselineTier || "");
  const runtimeTier = String(runtimeLayout.snapshotTier || "");
  if (baselineTier === "desktop_action" && runtimeTier === "desktop_runtime") {
    return "action_gate";
  }
  if (baselineTier === "desktop_reference" && runtimeTier === "desktop_runtime") {
    return "action_gate";
  }
  return "algorithm_validation";
}

function compareStructural(baseline, runtime) {
  const baselineIndex = buildZoneIndex(baseline.zones || []);
  const runtimeIndex = buildZoneIndex(runtime.zones || []);
  const requiredZones = ["conversation_list", "chat_header", "message_list", "input_area", "send_action_zone"];

  const missingRequiredZones = requiredZones.filter((id) => !runtimeIndex.has(id));
  const results = [];
  let weighted = 0;
  let weightSum = 0;

  for (const [zoneId, baselineZone] of baselineIndex.entries()) {
    const runtimeZone = runtimeIndex.get(zoneId);
    const weight = requiredZones.includes(zoneId) ? 1.3 : 0.7;
    let score = 0;
    let status = "fail";
    let diff = null;
    let cScore = 0;
    if (runtimeZone) {
      diff = ratioDiff(baselineZone.bboxRatio, runtimeZone.bboxRatio);
      const d = maxDiff(diff);
      const bScore = bboxScore(d);
      cScore = colorScore(baselineZone.backgroundColor, runtimeZone.backgroundColor);
      score = round4(bScore * 0.7 + cScore * 0.3);
      status = score >= 0.8 ? "pass" : score >= 0.6 ? "warn" : "fail";
    }
    weighted += score * weight;
    weightSum += weight;
    results.push({
      zoneId,
      status,
      score,
      baselineRole: baselineZone.role,
      runtimeRole: runtimeZone ? runtimeZone.role : "",
      backgroundScore: cScore,
      bboxDiff: diff,
      baselineBBoxRatio: baselineZone.bboxRatio,
      runtimeBBoxRatio: runtimeZone ? runtimeZone.bboxRatio : null,
    });
  }

  const weightedScore = weightSum > 0 ? round4(weighted / weightSum) : 0;
  const status =
    missingRequiredZones.length > 0
      ? "fail"
      : weightedScore >= 0.8
        ? "pass"
        : weightedScore >= 0.65
          ? "warn"
          : "fail";

  return {
    status,
    weightedScore,
    missingRequiredZones,
    zoneResults: results,
  };
}

function compareCaptures(baselineSemantic, runtimeSemantic) {
  const requiredCaptureZones = ["search_area", "conversation_list", "chat_header", "input_area", "message_list", "send_action_zone"];
  const baselineIndex = buildCaptureIndex(baselineSemantic.captures || []);
  const runtimeIndex = buildCaptureIndex(runtimeSemantic.captures || []);
  const results = [];
  let weighted = 0;
  let weightSum = 0;

  for (const zoneId of requiredCaptureZones) {
    const baselineCapture = baselineIndex.get(zoneId);
    const runtimeCapture = runtimeIndex.get(zoneId);
    const weight = zoneId === "send_action_zone" ? 1.3 : 1;
    let score = 0;
    let status = "fail";
    let diff = null;
    if (baselineCapture && runtimeCapture) {
      diff = ratioDiff(baselineCapture.bboxRatio, runtimeCapture.bboxRatio);
      const d = maxDiff(diff);
      const bScore = bboxScore(d);
      const precisionScore =
        baselineCapture.precision && runtimeCapture.precision && baselineCapture.precision === runtimeCapture.precision
          ? 1
          : 0.7;
      score = round4(bScore * 0.75 + precisionScore * 0.25);
      status = score >= 0.8 ? "pass" : score >= 0.6 ? "warn" : "fail";
    }
    weighted += score * weight;
    weightSum += weight;
    results.push({
      zoneId,
      status,
      score,
      baselineExists: Boolean(baselineCapture),
      runtimeExists: Boolean(runtimeCapture),
      bboxDiff: diff,
      baselinePrecision: baselineCapture ? baselineCapture.precision || "" : "",
      runtimePrecision: runtimeCapture ? runtimeCapture.precision || "" : "",
    });
  }

  const missingRequired = requiredCaptureZones.filter((id) => !runtimeIndex.has(id));
  const weightedScore = weightSum > 0 ? round4(weighted / weightSum) : 0;
  const status =
    missingRequired.length > 0
      ? "fail"
      : weightedScore >= 0.8
        ? "pass"
        : weightedScore >= 0.65
          ? "warn"
          : "fail";

  return {
    status,
    weightedScore,
    missingRequiredCaptureZones: missingRequired,
    captureResults: results,
  };
}

function compareSemantic(baseline, runtime) {
  const baselineIndex = buildTargetIndex(baseline.actionTargets || []);
  const runtimeIndex = buildTargetIndex(runtime.actionTargets || []);
  const requiredIntents = ["open_chat", "focus_input", "read_reply"];
  const missingRequiredIntents = requiredIntents.filter((intent) => !runtimeIndex.has(`intent:${intent}`));
  const results = [];
  let weighted = 0;
  let weightSum = 0;

  for (const baselineTarget of baseline.actionTargets || []) {
    const runtimeTarget = runtimeIndex.get(baselineTarget.id) || runtimeIndex.get(`intent:${baselineTarget.intent}`);
    const weight = requiredIntents.includes(baselineTarget.intent) ? 1.4 : 0.8;
    let score = 0;
    let status = "fail";
    let diff = null;
    if (runtimeTarget) {
      diff = ratioDiff(baselineTarget.bboxRatio, runtimeTarget.bboxRatio);
      const d = maxDiff(diff);
      const zoneBindingScore = baselineTarget.zoneId === runtimeTarget.zoneId ? 1 : 0;
      const typeScore = baselineTarget.targetType === runtimeTarget.targetType ? 1 : 0.5;
      score = round4(bboxScore(d) * 0.6 + zoneBindingScore * 0.25 + typeScore * 0.15);
      status = score >= 0.75 ? "pass" : score >= 0.6 ? "warn" : "fail";
    }
    weighted += score * weight;
    weightSum += weight;
    results.push({
      targetId: baselineTarget.id,
      intent: baselineTarget.intent,
      status,
      score,
      baselineZoneId: baselineTarget.zoneId,
      runtimeZoneId: runtimeTarget ? runtimeTarget.zoneId : "",
      bboxDiff: diff,
      baselineCandidateCount: baselineTarget.candidateCount || 0,
      runtimeCandidateCount: runtimeTarget ? runtimeTarget.candidateCount || 0 : 0,
    });
  }

  const capturesReport = compareCaptures(baseline, runtime);

  const guardChecks = {
    sendDisabledByDefault: Boolean(runtime.criticalGuards && runtime.criticalGuards.sendDisabledByDefault),
    headerMustMatchBeforeInput: Boolean(runtime.criticalGuards && runtime.criticalGuards.headerMustMatchBeforeInput),
    focusMustBeVerifiedBeforeDraft: Boolean(runtime.criticalGuards && runtime.criticalGuards.focusMustBeVerifiedBeforeDraft),
    sendGuardPresent: Boolean(runtime.criticalGuards && runtime.criticalGuards.sendGuardPresent),
  };
  const guardScore = round4(
    (Number(guardChecks.sendDisabledByDefault) +
      Number(guardChecks.headerMustMatchBeforeInput) +
      Number(guardChecks.focusMustBeVerifiedBeforeDraft) +
      Number(guardChecks.sendGuardPresent)) /
      4
  );
  const missingCriticalGuards = Object.keys(guardChecks).filter((key) => !guardChecks[key]);

  const weightedScoreBase = weightSum > 0 ? weighted / weightSum : 0;
  const weightedScore = round4(weightedScoreBase * 0.7 + capturesReport.weightedScore * 0.2 + guardScore * 0.1);
  const status =
    missingRequiredIntents.length > 0 || capturesReport.status === "fail" || missingCriticalGuards.length > 0
      ? "fail"
      : weightedScore >= 0.75
        ? "pass"
        : weightedScore >= 0.6
          ? "warn"
          : "fail";

  return {
    status,
    weightedScore,
    missingRequiredIntents,
    missingCriticalGuards,
    guardScore,
    captureReport: capturesReport,
    targetResults: results,
  };
}

function computeActionStageAllowance(summary, semantic) {
  if (summary.comparePurpose !== "action_gate") {
    return "none";
  }
  if (summary.status === "fail") {
    return "none";
  }
  if (summary.status === "warn") {
    return "probe_only";
  }

  const targetIntents = new Set((semantic.targetResults || []).filter((item) => item.status !== "fail").map((item) => item.intent));
  if (targetIntents.has("focus_input")) return "focus_input";
  if (targetIntents.has("open_chat")) return "open_chat";
  return "probe_only";
}

function summaryDecision(structural, semantic, baselineLayout, runtimeLayout, runtimeSemantic) {
  const comparePurpose = inferComparePurpose(baselineLayout, runtimeLayout);
  const sourceKindMismatch =
    baselineLayout.sourceKind &&
    baselineLayout.sourceKind !== "desktop_live" &&
    baselineLayout.sourceKind !== "desktop_reference" &&
    baselineLayout.sourceKind !== "desktop_action";

  let status = "fail";
  if (
    structural.status === "pass" &&
    semantic.status === "pass" &&
    structural.weightedScore >= 0.8 &&
    semantic.weightedScore >= 0.75
  ) {
    status = "pass";
  } else if (
    structural.status !== "fail" &&
    semantic.status !== "fail" &&
    structural.weightedScore >= 0.65 &&
    semantic.weightedScore >= 0.6
  ) {
    status = "warn";
  }

  if (sourceKindMismatch && status === "pass") {
    status = "warn";
  }

  if (comparePurpose === "algorithm_validation") {
    const decisionKind =
      status === "pass"
        ? "algorithm_pass"
        : status === "warn"
          ? "algorithm_warn"
          : "algorithm_fail";
    return {
      comparePurpose,
      decisionKind,
      status,
      gateStatus: {
        goldenPassed: status === "pass",
        realScreenshotValidationPassed: false,
        actionStageAllowed: false,
        allowedActionStage: "none",
        sendAllowed: false,
      },
      allowActions: false,
      allowProbes: status !== "fail",
      sourceKindMismatch,
      structuralScore: structural.weightedScore,
      semanticScore: semantic.weightedScore,
      captureScore: semantic.captureReport.weightedScore,
      guardScore: semantic.guardScore,
      blockingReasons: [
        ...(sourceKindMismatch ? ["baseline sourceKind differs from desktop runtime; compare is development-only"] : []),
      ],
    };
  }

  const sendAllowed = Boolean(runtimeSemantic.criticalGuards && runtimeSemantic.criticalGuards.sendAllowed);
  const allowedActionStage = computeActionStageAllowance(
    {
      comparePurpose,
      status,
    },
    semantic
  );

  return {
    comparePurpose,
    decisionKind: status,
    status,
    gateStatus: {
      goldenPassed: status !== "fail",
      realScreenshotValidationPassed: status !== "fail",
      actionStageAllowed: status === "pass",
      allowedActionStage,
      sendAllowed: status === "pass" && sendAllowed,
    },
    allowActions: status === "pass",
    allowProbes: status === "pass" || status === "warn",
    sourceKindMismatch,
    structuralScore: structural.weightedScore,
    semanticScore: semantic.weightedScore,
    captureScore: semantic.captureReport.weightedScore,
    guardScore: semantic.guardScore,
    blockingReasons: [
      ...structural.missingRequiredZones.map((id) => `missing required zone: ${id}`),
      ...semantic.missingRequiredIntents.map((id) => `missing required intent: ${id}`),
      ...semantic.captureReport.missingRequiredCaptureZones.map((id) => `missing required capture: ${id}`),
      ...semantic.missingCriticalGuards.map((id) => `missing critical guard: ${id}`),
      ...(sourceKindMismatch ? ["baseline sourceKind is not desktop-native; compare is advisory"] : []),
      ...((status === "pass" && !sendAllowed) ? ["send safety gate not passed; send remains frozen"] : []),
    ],
  };
}

function main() {
  const baselineDir = process.argv[2];
  const runtimeDir = process.argv[3];
  if (!baselineDir || !runtimeDir) usage();
  const outputDir = process.argv[4] || path.join(runtimeDir, "compare");

  const baselineLayout = readJson(path.join(baselineDir, "golden_layout_baseline.json"));
  const baselineSemantic = readJson(path.join(baselineDir, "golden_semantic_baseline.json"));
  const runtimeLayout = readJson(path.join(runtimeDir, "runtime_layout_snapshot.json"));
  const runtimeSemantic = readJson(path.join(runtimeDir, "runtime_semantic_snapshot.json"));

  const structural = compareStructural(baselineLayout, runtimeLayout);
  const semantic = compareSemantic(baselineSemantic, runtimeSemantic);
  const summary = summaryDecision(structural, semantic, baselineLayout, runtimeLayout, runtimeSemantic);

  const structuralOut = path.join(outputDir, "structural_report.json");
  const semanticOut = path.join(outputDir, "semantic_report.json");
  const summaryOut = path.join(outputDir, "summary_report.json");

  writeJson(structuralOut, structural);
  writeJson(semanticOut, semantic);
  writeJson(summaryOut, {
    schemaVersion: "0.1.0",
    baselineDir,
    runtimeDir,
    summary,
    gateStatus: summary.gateStatus,
    structuralReport: structuralOut,
    semanticReport: semanticOut,
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        baselineDir,
        runtimeDir,
        outputDir,
        structuralStatus: structural.status,
        semanticStatus: semantic.status,
        decision: summary.status,
        allowActions: summary.allowActions,
        allowProbes: summary.allowProbes,
        allowedActionStage: summary.gateStatus.allowedActionStage,
        sendAllowed: summary.gateStatus.sendAllowed,
      },
      null,
      2
    )
  );
}

main();
