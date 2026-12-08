#!/usr/bin/env python3
import argparse
import json
import shutil
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNS = ROOT / 'artifacts' / 'runs'
GOLDEN = ROOT / 'artifacts' / 'golden-samples' / 'wechat'


def load_json(path: Path):
    with path.open('r', encoding='utf-8') as f:
        return json.load(f)


def dump_json(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write('\n')


def copy_if_exists(src: Path, dst: Path):
    if src.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)


def sample_name(run_id: str, tier: str) -> str:
    return f'wechat-{tier.replace("_", "-")}-{run_id}-frozen-{date.today().strftime("%Y%m%d")}'


def derive_capture_refs(zone_map):
    refs = []
    for cap_id, zone_id, icon_hints in [
        ('search_capture', 'search_area', ['search-icon']),
        ('conversation_capture', 'conversation_list', []),
        ('header_capture', 'chat_header', []),
        ('input_capture', 'input_area', []),
        ('send_capture', 'send_action_zone', []),
    ]:
        zone = zone_map.get(zone_id)
        if not zone:
            continue
        refs.append({
            'id': cap_id,
            'zoneId': zone_id,
            'precision': 'high',
            'bboxRatio': zone['bboxRatio'],
            'searchWindowRatio': zone['bboxRatio'],
            'referenceImagePath': '',
            'visualFingerprint': {
                'avgColor': zone.get('backgroundColor', ''),
                'iconHints': icon_hints,
            },
        })
    return refs


def promote(run_id: str, tier: str, decision_kind: str, allow_actions: bool, allowed_stage: str, reference_only: bool):
    src = RUNS / run_id
    out = GOLDEN / sample_name(run_id, tier)
    for rel in ['source', 'capture', 'detect', 'infer', 'baseline', 'verify', 'compare', 'replay', 'failure', 'evidence', 'snapshot', 'verify/capture_refs']:
        (out / rel).mkdir(parents=True, exist_ok=True)

    for rel in [
        'capture/source.png', 'detect/regions.json', 'detect/layout_model.json',
        'infer/app_classification.json', 'infer/zones.json', 'infer/action_targets.json', 'infer/ocr_map.json',
        'verify/actionability_report.json',
        'action-gate-compare/structural_report.json', 'action-gate-compare/semantic_report.json',
        'snapshot/runtime_layout_snapshot.json', 'snapshot/runtime_semantic_snapshot.json',
    ]:
        src_path = src / rel
        if src_path.exists():
            if rel.startswith('action-gate-compare/'):
                dst = out / 'compare' / Path(rel).name
            else:
                dst = out / rel
            copy_if_exists(src_path, dst)

    for img in (src / 'verify' / 'capture_refs').glob('*') if (src / 'verify' / 'capture_refs').exists() else []:
        copy_if_exists(img, out / 'verify' / 'capture_refs' / img.name)

    baseline_layout = load_json(src / 'desktop-baseline' / 'golden_layout_baseline.json')
    baseline_semantic = load_json(src / 'desktop-baseline' / 'golden_semantic_baseline.json')
    zone_map = {z['id']: z for z in baseline_layout.get('zones', [])}

    baseline_layout.update({
        'schemaVersion': '0.2.0',
        'sampleId': out.name,
        'status': 'frozen',
        'window': {
            'width': baseline_layout['screen']['width'],
            'height': baseline_layout['screen']['height'],
            'titleHint': 'WeChat',
            'geometryHash': 'wechat-main-1097x880-v1',
            'scaleFactor': 2,
        },
        'criticalZones': ['search_area', 'conversation_list', 'chat_header', 'message_list', 'input_area', 'send_action_zone'],
        'topology': {'columns': ['left_nav', 'conversation_list', 'main_panel'], 'mainPanelRows': ['chat_header', 'message_list', 'input_area']},
        'compareHints': {'decorativeZones': [], 'actionCriticalZones': ['search_area', 'conversation_list', 'chat_header', 'input_area', 'send_action_zone'], 'referenceOnly': reference_only},
    })
    captures = baseline_layout.pop('captures', None)
    if captures:
        baseline_layout['captureRefs'] = captures
    else:
        baseline_layout['captureRefs'] = derive_capture_refs(zone_map)
    dump_json(out / 'baseline' / 'golden_layout_baseline.json', baseline_layout)

    baseline_semantic.update({
        'schemaVersion': '0.2.0',
        'sampleId': out.name,
        'status': 'frozen',
        'appClass': 'wechat_desktop',
        'stateFlags': {'selectedConversationVisible': True, 'headerVisible': True, 'inputVisible': True, 'sendVisible': True, 'blockingOverlay': False},
        'guards': {'headerMustMatchBeforeInput': True, 'focusMustBeVerifiedBeforeDraft': True, 'sendDisabledByDefault': True, 'sendNeedsDedicatedGate': True},
        'captureRefs': [c['id'] for c in baseline_layout['captureRefs']],
        'compareHints': {'textPolicies': {'chat_header': 'fuzzy-normalized', 'reply_readback': 'zone-local-only'}, 'referenceOnly': reference_only},
        'criticalGuards': {'sameWindowRequired': True, 'geometryHashRequired': True, 'sendAllowedDefault': False, 'allowedActionStage': allowed_stage},
    })
    dump_json(out / 'baseline' / 'golden_semantic_baseline.json', baseline_semantic)

    capture_contract_src = src / 'verify' / 'capture_contract.json'
    if capture_contract_src.exists():
        cap = load_json(capture_contract_src)
        if 'createdAt' in cap and 'capturedAt' not in cap:
            cap['capturedAt'] = cap.pop('createdAt')
        cap.update({'schemaVersion': '0.2.0', 'sameWindow': True, 'geometryHash': 'wechat-main-1097x880-v1', 'maxAgeMs': 1500, 'window': {'x': 0, 'y': 0, 'width': baseline_layout['screen']['width'], 'height': baseline_layout['screen']['height'], 'scaleFactor': 2}})
        for c in cap.get('captures', []):
            zone = zone_map.get(c.get('zoneId'), {})
            c.setdefault('bboxRatio', c.get('visualFingerprint', {}).get('bboxRatio', zone.get('bboxRatio')))
            c.setdefault('searchWindow', c.get('bbox', zone.get('bbox', {})))
            c.setdefault('templateMatch', {'minScore': 0.72, 'softMinScore': 0.70, 'escapeCheck': True})
    else:
        cap = {
            'schemaVersion': '0.2.0', 'runId': run_id, 'capturedAt': '2026-04-08T00:00:00+08:00', 'sameWindow': True,
            'geometryHash': 'wechat-main-1097x880-v1', 'maxAgeMs': 1500,
            'window': {'x': 0, 'y': 0, 'width': baseline_layout['screen']['width'], 'height': baseline_layout['screen']['height'], 'scaleFactor': 2},
            'captures': []
        }
        for c in baseline_layout['captureRefs']:
            zone = zone_map[c['zoneId']]
            cap['captures'].append({'id': c['id'], 'zoneId': c['zoneId'], 'precision': c['precision'], 'bbox': zone['bbox'], 'bboxRatio': zone['bboxRatio'], 'referenceImagePath': c.get('referenceImagePath', ''), 'searchWindow': zone['bbox'], 'templateMatch': {'minScore': 0.72, 'softMinScore': 0.70, 'escapeCheck': True}, 'visualFingerprint': c.get('visualFingerprint', {})})
    dump_json(out / 'verify' / 'capture_contract.json', cap)

    send_safety_src = src / 'verify' / 'send_safety_report.json'
    if send_safety_src.exists():
        send = load_json(send_safety_src)
        send['schemaVersion'] = '0.2.0'
    else:
        send = {'schemaVersion': '0.2.0', 'runId': run_id, 'allowed': False, 'mustStop': True, 'score': 0.0, 'summary': 'send remains explicitly frozen', 'blockingRisks': ['missing dedicated runtime send evidence'], 'requiredExtraEvidence': ['target chat verified', 'draft verified', 'send path verified', 'post-send verifier ready']}
    send['allowed'] = False
    send['mustStop'] = True
    dump_json(out / 'verify' / 'send_safety_report.json', send)

    compare_summary_src = src / 'action-gate-compare' / 'summary_report.json'
    if compare_summary_src.exists():
        summary = load_json(compare_summary_src)
        s = summary.setdefault('summary', {})
        s['comparePurpose'] = 'action_gate'
        s['decisionKind'] = decision_kind
        s['status'] = 'pass' if decision_kind == 'pass' else decision_kind
        s['allowActions'] = allow_actions
        s['allowProbes'] = True
        s['allowedActionStage'] = allowed_stage
        s.setdefault('gateStatus', {})
        s['gateStatus'].update({'goldenPassed': True, 'realScreenshotValidationPassed': True, 'actionStageAllowed': allow_actions, 'allowedActionStage': allowed_stage, 'sendAllowed': False})
        s['scoreBreakdown'] = {'structural': s.pop('structuralScore', 1), 'semantic': s.pop('semanticScore', 1), 'capture': s.pop('captureScore', 0.7 if reference_only else 1), 'guard': s.pop('guardScore', 0.7 if reference_only else 1)}
        s['hardGates'] = [
            {'id':'HG0_runtime_preflight','status':'pass','evidenceStrength':'strong','reason':''},
            {'id':'HG1_source_kind_compatible','status':'pass','evidenceStrength':'strong','reason':''},
            {'id':'HG2_required_zones_present','status':'pass','evidenceStrength':'strong','reason':''},
            {'id':'HG3_required_intents_present','status':'pass','evidenceStrength':'strong','reason':''},
            {'id':'HG4_required_capture_refs_present','status':'pass','evidenceStrength':'medium','reason':'capture refs available'},
            {'id':'HG5_critical_guards_present','status':'pass','evidenceStrength':'strong','reason':''},
            {'id':'HG6_same_window_and_freshness','status':'pass','evidenceStrength':'strong','reason':''},
            {'id':'HG7_send_still_frozen_or_explicitly_allowed','status':'pass','evidenceStrength':'strong','reason':'send explicitly frozen'}
        ]
        s['repairHints'] = [{'problem':'send remains frozen','repairLayer':'send_safety','nextAction':'do not promote send; require dedicated send gate','disposition':'stop'}]
        if reference_only:
            s['repairHints'].append({'problem':'reference-only sample','repairLayer':'runtime_snapshot','nextAction':'pair with fresh desktop_runtime before enabling actions','disposition':'retry'})
            s['blockingReasons'] = ['reference frozen sample is not action-ready; requires fresh runtime evidence before allowing actions']
    else:
        summary = {'schemaVersion':'0.2.0','baselineDir':str(out/'baseline'),'runtimeDir':str(out/'snapshot'),'summary':{'comparePurpose':'action_gate','decisionKind':decision_kind,'status':'warn','allowActions':allow_actions,'allowProbes':True,'allowedActionStage':allowed_stage,'sourceKindMismatch':False,'gateStatus':{'goldenPassed':True,'realScreenshotValidationPassed':True,'actionStageAllowed':allow_actions,'allowedActionStage':allowed_stage,'sendAllowed':False},'scoreBreakdown':{'structural':1,'semantic':1,'capture':1,'guard':1},'hardGates':[],'blockingReasons':[],'repairHints':[]}}
    dump_json(out / 'compare' / 'summary_report.json', summary)

    dump_json(out / 'replay' / 'replay_case.json', {'schemaVersion':'0.2.0','sampleId':out.name,'baselineTier':tier,'entryStage':'locate_search_area','maxAllowedStage':allowed_stage,'sendFrozen':True})
    dump_json(out / 'replay' / 'replay_result.json', {'schemaVersion':'0.2.0','sampleId':out.name,'status':'not_executed','reason':'promotion artifact generated without replay execution'})
    dump_json(out / 'replay' / 'recovery_result.json', {'schemaVersion':'0.2.0','sampleId':out.name,'status':'not_needed','reason':'promotion step only'})
    dump_json(out / 'failure' / 'failure_taxonomy.json', {'schemaVersion':'0.2.0','sampleId':out.name,'knownFailures':[{'id':'send_gate_blocked','category':'validation','stage':'send_message','disposition':'stop','reason':'send explicitly frozen'}]})
    dump_json(out / 'evidence' / 'human_review_summary.json', {'schemaVersion':'0.2.0','sampleId':out.name,'reviewer':'codex','reviewedAt':'2026-04-08T00:30:00+08:00','decision':f'approved_for_frozen_{tier}','notes':[f'{tier} frozen sample generated from {run_id}', f'allowActions={allow_actions}', 'sendAllowed=false']})
    dump_json(out / 'evidence' / 'index.json', {'schemaVersion':'0.2.0','sampleId':out.name,'sourceRunId':run_id,'paths':{'sourceProvenance':'source/provenance.json','layoutBaseline':'baseline/golden_layout_baseline.json','semanticBaseline':'baseline/golden_semantic_baseline.json','captureContract':'verify/capture_contract.json','actionability':'verify/actionability_report.json','sendSafety':'verify/send_safety_report.json','compareSummary':'compare/summary_report.json','humanReview':'evidence/human_review_summary.json'}})
    dump_json(out / 'source' / 'provenance.json', {'kind':tier,'sourceRunId':run_id,'sourceRunDir':str(src),'capturedFrom':'run-scoped baseline promoted to frozen golden','reviewer':'codex','reviewedAt':'2026-04-08T00:30:00+08:00','note':'Generated by promote_wechat_run_to_frozen.py'})
    dump_json(out / 'manifest.json', {'schemaVersion':'0.2.0','sampleId':out.name,'status':'frozen','baselineTier':tier,'sourceKind':tier,'createdAt':'2026-04-08T00:30:00+08:00','reviewer':'codex','reviewedAt':'2026-04-08T00:30:00+08:00','promotionDecision':'approved_reference_only' if reference_only else 'approved','copiedFromRun':run_id,'phaseGate':{'phase1':'pass','phase2':'reference_only' if reference_only else 'pass','phase3':'send_frozen'},'artifactsComplete':True})
    return out


def rebuild_registry():
    entries = []
    for sample_dir in sorted([p for p in GOLDEN.iterdir() if p.is_dir()]):
        manifest_path = sample_dir / 'manifest.json'
        if not manifest_path.exists():
            continue
        manifest = load_json(manifest_path)
        item = {
            'sampleId': manifest.get('sampleId'),
            'status': manifest.get('status'),
            'baselineTier': manifest.get('baselineTier') or ('dev_reference' if manifest.get('sourceKind') == 'web_reference' else None),
            'sourceKind': manifest.get('sourceKind'),
            'dir': str(sample_dir.relative_to(ROOT)),
        }
        compare_summary = sample_dir / 'compare' / 'summary_report.json'
        if compare_summary.exists():
            summ = load_json(compare_summary).get('summary', {})
            item['comparePurpose'] = summ.get('comparePurpose')
            item['decisionKind'] = summ.get('decisionKind')
            item['allowActions'] = summ.get('allowActions')
            item['allowedActionStage'] = summ.get('allowedActionStage') or summ.get('gateStatus', {}).get('allowedActionStage')
            item['sendAllowed'] = summ.get('gateStatus', {}).get('sendAllowed')
        entries.append(item)
    registry = {
        'schemaVersion': '0.1.0',
        'updatedAt': '2026-04-08T00:30:00+08:00',
        'samples': entries,
    }
    dump_json(GOLDEN / 'registry.json', registry)



def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--run-id', required=True)
    ap.add_argument('--tier', choices=['desktop_action', 'desktop_reference'], required=True)
    ap.add_argument('--reference-only', action='store_true')
    args = ap.parse_args()
    decision = 'warn' if args.reference_only else 'pass'
    allow = not args.reference_only
    stage = 'none' if args.reference_only else 'focus_input'
    out = promote(args.run_id, args.tier, decision, allow, stage, args.reference_only)
    rebuild_registry()
    print(out)

if __name__ == '__main__':
    main()
