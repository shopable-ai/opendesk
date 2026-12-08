package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"

	"clawdesk/pkg/visionrun"
)

func main() {
	var opts visionrun.InitOptions
	var sourceImage string
	var realScreenshot string
	var realReport string
	var mode string
	var maxRealValidationRetries int
	var withRuntimePreflight bool
	var withInfer bool
	var withMirror bool
	var withCompare bool
	var phaseStopAfter string
	var cellSize int
	var quantize int
	var tolerance float64
	var minRegionArea int
	var minSeparatorScore float64
	var cellColorMode string
	var boundarySpanWidth int

	flag.StringVar(&opts.RepoRoot, "repo-root", ".", "repository root")
	flag.StringVar(&opts.RunID, "run-id", "", "explicit run id")
	flag.StringVar(&opts.Goal, "goal", "structure-first -> app/page inference -> semantic zones -> action targets -> OCR assist -> send/reply", "run goal")
	flag.StringVar(&opts.TargetApp, "target-app", "WeChat Desktop", "target app label")
	flag.StringVar(&opts.TargetChatName, "target-chat-name", "", "target chat identity to match before any send action")
	flag.StringVar(&opts.WindowHint, "window-hint", "微信 / WeChat", "window hint")
	flag.StringVar(&opts.CaptureMode, "capture-mode", "single-window screenshot", "capture mode")
	flag.StringVar(&opts.OCRProvider, "ocr-provider", "paddle|local", "ocr provider label")
	flag.StringVar(&opts.LayoutEngine, "layout-engine", "automation/image_layout.go", "layout engine label")
	flag.StringVar(&opts.Source, "source", "visionrun-cli", "source label")
	flag.StringVar(&opts.PreflightPath, "preflight", "", "preflight report path (default: .runtime/preflight/current/latest.json)")
	flag.StringVar(&sourceImage, "source-image", "", "existing image path for detect contract generation")
	flag.StringVar(&realScreenshot, "real-screenshot", "", "real app screenshot path for validate/send modes")
	flag.StringVar(&realReport, "real-report", "", "worker-generated real app report path for validate/send modes")
	flag.StringVar(&mode, "mode", "legacy", "run mode: legacy|parse|validate|send")
	flag.IntVar(&maxRealValidationRetries, "max-real-validation-retries", 1, "maximum bounded diagnose/repair/rerun attempts to record for real validation")
	flag.BoolVar(&withRuntimePreflight, "with-runtime-preflight", true, "generate runtime preflight report after detect")
	flag.BoolVar(&withInfer, "with-infer", true, "generate structure-first infer/verify artifacts after detect")
	flag.BoolVar(&withMirror, "with-mirror", true, "generate mirror html/css/meta after detect as auxiliary layout evidence")
	flag.BoolVar(&withCompare, "with-compare", false, "generate compare/report.json and compare/diff.png (requires mirror.png)")
	flag.StringVar(&phaseStopAfter, "phase-stop-after", "phase2", "stop after phase1 or phase2 artifact generation (phase1|phase2|all)")
	flag.IntVar(&cellSize, "cell-size", 8, "layout cell size for detect mode")
	flag.IntVar(&quantize, "quantize", 16, "layout quantize value for detect mode")
	flag.Float64Var(&tolerance, "tolerance", 32, "layout tolerance for detect mode")
	flag.IntVar(&minRegionArea, "min-region-area", 4, "minimum layout region area for detect mode")
	flag.Float64Var(&minSeparatorScore, "min-separator-score", 0.08, "minimum separator score for detect mode")
	flag.StringVar(&cellColorMode, "cell-color-mode", "median", "layout cell color mode for detect mode")
	flag.IntVar(&boundarySpanWidth, "boundary-span-width", 3, "layout boundary span width for detect mode")
	flag.Parse()

	bundle, err := visionrun.InitBundle(opts)
	if err != nil {
		fmt.Fprintf(os.Stderr, "visionrun init failed: %v\n", err)
		os.Exit(1)
	}

	payload := map[string]any{
		"runId":          bundle.RunID,
		"baseDir":        bundle.BaseDir,
		"requirement":    bundle.Requirement,
		"preflight":      bundle.Preflight,
		"auditLog":       bundle.AuditLog,
		"decision":       bundle.Decision,
		"runReport":      bundle.RunReport,
		"preflightState": bundle.PreflightState,
	}
	if mode != "legacy" {
		runMode := visionrun.RunMode(mode)
		runResult, err := visionrun.Run(bundle, visionrun.RunOptions{
			Mode:                     runMode,
			SourceImagePath:          sourceImage,
			RealScreenshotPath:       realScreenshot,
			RealReportPath:           realReport,
			UseRuntimePreflight:      withRuntimePreflight,
			AllowOfflineSourceImage:  true,
			MaxRealValidationRetries: maxRealValidationRetries,
			DetectOptions: visionrun.DetectOptions{
				SourceImagePath: sourceImage,
				LayoutOptions: map[string]any{
					"cellSize":          cellSize,
					"quantize":          quantize,
					"tolerance":         tolerance,
					"minRegionArea":     minRegionArea,
					"minSeparatorScore": minSeparatorScore,
					"cellColorMode":     cellColorMode,
					"boundarySpanWidth": boundarySpanWidth,
				},
			},
		})
		if err != nil {
			fmt.Fprintf(os.Stderr, "visionrun run failed: %v\n", err)
			os.Exit(1)
		}
		payload["mode"] = mode
		payload["summary"] = runResult.Summary
		payload["gates"] = runResult.Gates
		if reportData, readErr := os.ReadFile(bundle.RunReport); readErr == nil {
			var runReport map[string]any
			if jsonErr := json.Unmarshal(reportData, &runReport); jsonErr == nil {
				payload["gateAnswerSummary"] = runReport["gateAnswerSummary"]
				if input := runReport["input"]; input != nil {
					payload["resolvedInput"] = input
				}
			}
		}
		payload["realInput"] = map[string]any{
			"realScreenshot":           realScreenshot,
			"realReport":               realReport,
			"maxRealValidationRetries": maxRealValidationRetries,
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(payload)
		return
	}

	if sourceImage != "" {
		detectResult, err := visionrun.RunDetect(bundle, visionrun.DetectOptions{
			SourceImagePath: sourceImage,
			LayoutOptions: map[string]any{
				"cellSize":          cellSize,
				"quantize":          quantize,
				"tolerance":         tolerance,
				"minRegionArea":     minRegionArea,
				"minSeparatorScore": minSeparatorScore,
				"cellColorMode":     cellColorMode,
				"boundarySpanWidth": boundarySpanWidth,
			},
		})
		if err != nil {
			fmt.Fprintf(os.Stderr, "visionrun detect failed: %v\n", err)
			os.Exit(1)
		}
		payload["sourceImage"] = detectResult.SourceImage
		payload["regions"] = detectResult.RegionsPath
		payload["annotatedImage"] = detectResult.AnnotatedImage
		payload["regionCount"] = detectResult.RegionCount

		if withRuntimePreflight {
			runtimeResult, err := visionrun.RunRuntimePreflight(bundle, visionrun.RuntimePreflightOptions{
				AllowOfflineSourceImage: true,
			})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun runtime preflight failed: %v\n", err)
				os.Exit(1)
			}
			payload["runtimePreflight"] = runtimeResult.ReportPath
			payload["runtimeStatus"] = runtimeResult.Status
			payload["runtimeCanProbe"] = runtimeResult.CanProbe
			payload["runtimeCanSend"] = runtimeResult.CanSend
		}

		if withInfer {
			inferResult, err := visionrun.RunInfer(bundle, visionrun.InferOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun infer failed: %v\n", err)
				os.Exit(1)
			}
			payload["layoutModel"] = inferResult.LayoutModelPath
			payload["appClassification"] = inferResult.AppClassificationPath
			payload["zones"] = inferResult.ZonesPath
			payload["actionTargets"] = inferResult.ActionTargetsPath
			payload["ocrMap"] = inferResult.OCRMapPath
			payload["actionabilityReport"] = inferResult.ActionabilityReportPath
			payload["zoneCount"] = inferResult.ZoneCount
			payload["targetCount"] = inferResult.TargetCount
			payload["canProceed"] = inferResult.CanProceed
			payload["canSend"] = inferResult.CanSend

			if withMirror {
				mirrorResult, err := visionrun.RunMirror(bundle, visionrun.MirrorOptions{Auxiliary: true})
				if err != nil {
					fmt.Fprintf(os.Stderr, "visionrun mirror failed: %v\n", err)
					os.Exit(1)
				}
				payload["mirrorHtml"] = mirrorResult.HTMLPath
				payload["layoutHtml"] = mirrorResult.LayoutHTMLPath
				payload["semanticHtml"] = mirrorResult.SemanticHTMLPath
				payload["semanticModel"] = mirrorResult.SemanticModelPath
				payload["inferSemanticModel"] = mirrorResult.InferSemanticPath
				payload["mirrorCss"] = mirrorResult.CSSPath
				payload["mirrorMeta"] = mirrorResult.MetaPath
				payload["domValidationReport"] = mirrorResult.DOMReportPath
				payload["mirrorImage"] = mirrorResult.RenderedImagePath
			}

			if phaseStopAfter == "phase1" {
				enc := json.NewEncoder(os.Stdout)
				enc.SetIndent("", "  ")
				_ = enc.Encode(payload)
				return
			}

			evidenceResult, err := visionrun.RunEvidence(bundle, visionrun.EvidenceOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun evidence failed: %v\n", err)
				os.Exit(1)
			}
			payload["probeActionIndex"] = evidenceResult.ActionIndexPath
			payload["ocrProbePlan"] = evidenceResult.OCRIndexPath
			payload["anchorCount"] = evidenceResult.AnchorCount
			payload["ocrProbeCount"] = evidenceResult.OCRProbeImageCount

			ocrProbeResult, err := visionrun.RunOCRProbes(bundle, visionrun.OCRProbeOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun ocr probes failed: %v\n", err)
				os.Exit(1)
			}
			payload["ocrProbeResults"] = ocrProbeResult.ReportPath
			payload["ocrExecuted"] = ocrProbeResult.Executed
			payload["ocrSucceeded"] = ocrProbeResult.Succeeded

			chatCandidatesResult, err := visionrun.RunChatCandidates(bundle, visionrun.ChatCandidatesOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun chat candidates failed: %v\n", err)
				os.Exit(1)
			}
			payload["chatCandidates"] = chatCandidatesResult.ReportPath
			payload["chatCandidateCount"] = chatCandidatesResult.CandidateCount

			postSendPlan, err := visionrun.RunPostSendPlan(bundle, visionrun.PostSendPlanOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun post-send plan failed: %v\n", err)
				os.Exit(1)
			}
			payload["postSendPlan"] = postSendPlan.ReportPath

			preSendBaseline, err := visionrun.RunPreSendBaseline(bundle, visionrun.PreSendBaselineOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun pre-send baseline failed: %v\n", err)
				os.Exit(1)
			}
			payload["preSendBaseline"] = preSendBaseline.ReportPath

			postSendVerifier, err := visionrun.RunPostSendVerifier(bundle, visionrun.PostSendVerifierOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun post-send verifier failed: %v\n", err)
				os.Exit(1)
			}
			payload["postSendVerifierResult"] = postSendVerifier.ReportPath
			payload["postSendVerifierStatus"] = postSendVerifier.Status

			actionabilityRefresh, err := visionrun.RunActionabilityRefresh(bundle, visionrun.ActionabilityRefreshOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun actionability refresh failed: %v\n", err)
				os.Exit(1)
			}
			payload["actionabilityReport"] = actionabilityRefresh.ReportPath
			payload["canProceed"] = actionabilityRefresh.CanProceed

			probePlan, err := visionrun.RunProbePlan(bundle, visionrun.ProbePlanOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun probe plan failed: %v\n", err)
				os.Exit(1)
			}
			payload["probeExecutionPlan"] = probePlan.ReportPath
			payload["probeStepCount"] = probePlan.StepCount

			sendSafetyResult, err := visionrun.RunSendSafety(bundle, visionrun.SendSafetyOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun send safety failed: %v\n", err)
				os.Exit(1)
			}
			payload["sendSafetyReport"] = sendSafetyResult.ReportPath
			payload["canSend"] = sendSafetyResult.Allowed

			replayResult, err := visionrun.RunReplayState(bundle, visionrun.ReplayStateOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun replay state failed: %v\n", err)
				os.Exit(1)
			}
			payload["stateSnapshot"] = replayResult.StateSnapshotPath
			payload["replayResult"] = replayResult.ReplayResultPath
			payload["stateTransitionLog"] = replayResult.StateTransitionLogPath
			payload["resumeFrom"] = replayResult.ResumeFrom
		}

		if withCompare && phaseStopAfter != "phase1" {
			compareResult, err := visionrun.RunCompare(bundle, visionrun.CompareOptions{})
			if err != nil {
				fmt.Fprintf(os.Stderr, "visionrun compare failed: %v\n", err)
				os.Exit(1)
			}
			payload["compareReport"] = compareResult.ReportPath
			payload["compareDiff"] = compareResult.DiffImagePath
			payload["pixelDiffRatio"] = compareResult.PixelDiffRatio
			payload["compareStatus"] = compareResult.Status
		}
	}

	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	_ = enc.Encode(payload)
}
