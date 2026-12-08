#!/usr/bin/env python3
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / 'artifacts' / 'golden-samples' / 'wechat' / 'registry.json'

STAGE_ORDER = {
    'none': 0,
    'locate_search_area': 1,
    'locate_conversation_list': 2,
    'open_chat': 3,
    'verify_chat_header': 4,
    'focus_input': 5,
    'read_reply': 6,
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tier', choices=['desktop_action', 'desktop_reference', 'dev_reference'], required=True)
    ap.add_argument('--min-stage', default='none')
    args = ap.parse_args()

    data = json.loads(REGISTRY.read_text())
    wanted = STAGE_ORDER.get(args.min_stage, 0)
    candidates = []
    for s in data.get('samples', []):
        if s.get('baselineTier') != args.tier:
            continue
        stage = s.get('allowedActionStage') or 'none'
        if STAGE_ORDER.get(stage, 0) < wanted:
            continue
        candidates.append(s)

    if not candidates:
        print(json.dumps({'ok': False, 'reason': 'no matching sample'}, ensure_ascii=False, indent=2))
        raise SystemExit(1)

    candidates.sort(key=lambda s: (s.get('status') == 'frozen', STAGE_ORDER.get(s.get('allowedActionStage') or 'none', 0), s.get('decisionKind') == 'pass'), reverse=True)
    print(json.dumps({'ok': True, 'selected': candidates[0]}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
