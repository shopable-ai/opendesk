#!/usr/bin/env python3
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'artifacts' / 'golden-samples' / 'wechat'
REGISTRY = BASE / 'registry.json'

REQUIRED_FILES = [
    'manifest.json',
    'baseline/golden_layout_baseline.json',
    'baseline/golden_semantic_baseline.json',
    'verify/capture_contract.json',
    'verify/actionability_report.json',
    'verify/send_safety_report.json',
    'compare/summary_report.json',
    'failure/failure_taxonomy.json',
    'evidence/index.json',
]

MANIFEST_KEYS = ['sampleId', 'status', 'baselineTier', 'sourceKind', 'reviewedAt', 'promotionDecision']
LAYOUT_KEYS = ['baselineTier', 'sourceKind', 'status', 'criticalZones', 'topology', 'captureRefs', 'compareHints']
SEMANTIC_KEYS = ['pageType', 'appClass', 'stateFlags', 'guards', 'captureRefs']
CONTRACT_KEYS = ['capturedAt', 'sameWindow', 'geometryHash', 'maxAgeMs', 'captures']
SUMMARY_KEYS = ['comparePurpose', 'decisionKind', 'status', 'gateStatus', 'scoreBreakdown', 'hardGates', 'blockingReasons', 'repairHints']


def load_json(path: Path):
    with path.open('r', encoding='utf-8') as f:
        return json.load(f)


def present(val):
    return val not in (None, '', [])


def check_keys(obj, keys, label, errors):
    for key in keys:
        if not present(obj.get(key)):
            errors.append(f'{label}: missing_or_empty:{key}')


def validate_sample(sample_dir: Path):
    errors = []
    for rel in REQUIRED_FILES:
        if not (sample_dir / rel).exists():
            errors.append(f'missing_file:{rel}')
    if errors:
        return errors

    manifest = load_json(sample_dir / 'manifest.json')
    layout = load_json(sample_dir / 'baseline/golden_layout_baseline.json')
    semantic = load_json(sample_dir / 'baseline/golden_semantic_baseline.json')
    contract = load_json(sample_dir / 'verify/capture_contract.json')
    summary = load_json(sample_dir / 'compare/summary_report.json').get('summary', {})

    check_keys(manifest, MANIFEST_KEYS, 'manifest', errors)
    check_keys(layout, LAYOUT_KEYS, 'layout', errors)
    check_keys(semantic, SEMANTIC_KEYS, 'semantic', errors)
    check_keys(contract, CONTRACT_KEYS, 'capture_contract', errors)
    check_keys(summary, SUMMARY_KEYS, 'compare_summary', errors)

    if manifest.get('status') != 'frozen':
        errors.append('manifest:status_not_frozen')
    if summary.get('gateStatus', {}).get('sendAllowed') not in (False, True):
        errors.append('compare_summary:sendAllowed_missing')
    return errors


def main():
    if not REGISTRY.exists():
        print(f'ERROR: registry not found: {REGISTRY}')
        return 2

    registry = load_json(REGISTRY)
    failures = {}
    for sample in registry.get('samples', []):
        if sample.get('status') != 'frozen':
            continue
        sample_dir = ROOT / sample['dir']
        errs = validate_sample(sample_dir)
        if errs:
            failures[sample['sampleId']] = errs

    if failures:
        print(json.dumps({'ok': False, 'failures': failures}, ensure_ascii=False, indent=2))
        return 1

    print(json.dumps({'ok': True, 'validatedFrozenSamples': [s['sampleId'] for s in registry.get('samples', []) if s.get('status') == 'frozen']}, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
