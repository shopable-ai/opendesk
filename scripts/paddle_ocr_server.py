#!/usr/bin/env python3
"""
Minimal PaddleOCR HTTP service for testMonkey-go Vision module.

Start:
  pip install -r scripts/requirements-paddle-ocr.txt
  uvicorn scripts.paddle_ocr_server:app --host 127.0.0.1 --port 8868
"""

from __future__ import annotations

import base64
import os
import threading
from typing import Any

import cv2
import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

try:
    from paddleocr import PaddleOCR
except Exception as exc:  # pragma: no cover - runtime dependency check
    raise RuntimeError(
        "Failed to import paddleocr. Install dependencies with "
        "`pip install -r scripts/requirements-paddle-ocr.txt`."
    ) from exc

app = FastAPI(title="PaddleOCR Service", version="0.1.0")

DEFAULT_LANG = os.getenv("PADDLE_OCR_DEFAULT_LANG", "ch").strip() or "ch"
ALLOWED_LANGS_RAW = [x.strip() for x in os.getenv("PADDLE_OCR_LANGS", "").split(",") if x.strip()]
ocr_engines: dict[str, PaddleOCR] = {}
ocr_engines_lock = threading.Lock()
DEFAULT_SUPPORTED_LANGS = ["ch", "en", "chinese_cht", "japan", "korean"]


class OCRRequest(BaseModel):
    image_base64: str
    lang: str = DEFAULT_LANG
    detect_orientation: bool = True
    recognize_direction: bool = True


def normalize_lang(lang: str) -> str:
    value = (lang or "").strip().lower()
    if value in {"", "ch", "zh", "zh-cn", "zh_cn", "zh-hans", "cn", "chi_sim"}:
        return "ch"
    if value in {"chinese_cht", "zh-tw", "zh_tw", "zh-hk", "zh-hant", "chi_tra"}:
        return "chinese_cht"
    if value in {"en", "eng", "english"}:
        return "en"
    if value in {"japan", "ja", "jp", "jpn", "japanese"}:
        return "japan"
    if value in {"korean", "ko", "kr", "kor"}:
        return "korean"
    return value


def get_ocr_engine(lang: str) -> PaddleOCR:
    normalized_lang = normalize_lang(lang)
    allowed_langs = [normalize_lang(x) for x in ALLOWED_LANGS_RAW] or DEFAULT_SUPPORTED_LANGS
    if allowed_langs and normalized_lang not in allowed_langs:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported lang '{normalized_lang}', allowed: {allowed_langs}",
        )

    with ocr_engines_lock:
        cached = ocr_engines.get(normalized_lang)
        if cached is not None:
            return cached
        try:
            engine = PaddleOCR(use_angle_cls=True, lang=normalized_lang)
        except Exception as exc:  # pragma: no cover - runtime dependency/weights issues
            raise HTTPException(
                status_code=500,
                detail=f"failed to initialize PaddleOCR lang '{normalized_lang}': {exc}",
            ) from exc
        ocr_engines[normalized_lang] = engine
        return engine


def decode_base64_image(image_base64: str) -> np.ndarray:
    if "base64," in image_base64:
        image_base64 = image_base64.split("base64,", 1)[1]
    try:
        image_bytes = base64.b64decode(image_base64)
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=400, detail=f"invalid base64 image: {exc}") from exc

    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="failed to decode image bytes")
    return img


@app.post("/predict/ocr_system")
def predict_ocr(payload: OCRRequest) -> dict[str, Any]:
    img = decode_base64_image(payload.image_base64)
    lang = normalize_lang(payload.lang or DEFAULT_LANG)
    ocr_engine = get_ocr_engine(lang)
    # PaddleOCR output format:
    # [[ [ [x1,y1],[x2,y2],[x3,y3],[x4,y4] ], (text, confidence) ], ...]
    raw_result = ocr_engine.ocr(img, cls=payload.detect_orientation)
    lines = []

    if raw_result and isinstance(raw_result, list):
        first = raw_result[0] if raw_result else []
        for row in first or []:
            if not row or len(row) < 2:
                continue
            box = row[0]
            text_pair = row[1]
            text = ""
            confidence = 0.0
            if isinstance(text_pair, (list, tuple)) and len(text_pair) >= 2:
                text = str(text_pair[0])
                confidence = float(text_pair[1])
            elif isinstance(text_pair, str):
                text = text_pair
            lines.append(
                {
                    "text": text,
                    "confidence": confidence,
                    "bbox": box,
                }
            )

    return {
        "provider": "paddle",
        "lang": lang,
        "lineCount": len(lines),
        "lines": lines,
        "available_langs": [normalize_lang(x) for x in ALLOWED_LANGS_RAW] or DEFAULT_SUPPORTED_LANGS,
    }
