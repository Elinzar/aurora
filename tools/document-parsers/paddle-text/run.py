#!/usr/bin/env python3
"""Run PaddleOCR PP-OCRv6 with the Spanish language code."""
import argparse
import importlib
import json

parser = argparse.ArgumentParser()
parser.add_argument("input")
args = parser.parse_args()
try:
    PaddleOCR = importlib.import_module("paddleocr").PaddleOCR
except Exception as error:
    print(json.dumps({"tool": "paddleocr-pp-ocrv6-es", "status": "blocked", "reason": f"paddleocr import failed: {error}"}))
    raise SystemExit(2) from None
try:
    engine = PaddleOCR(lang="es", ocr_version="PP-OCRv6")
    output = engine.predict(args.input)
    pages = [item.json if hasattr(item, "json") else repr(item) for item in output]
    print(json.dumps({"tool": "paddleocr-pp-ocrv6-es", "status": "ok", "language": "es", "pages": pages}, ensure_ascii=False, default=str))
except Exception as error:
    print(json.dumps({"tool": "paddleocr-pp-ocrv6-es", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from error
