#!/usr/bin/env python3
"""Run PaddleOCR PP-StructureV3 on a local image or PDF."""
import argparse
import importlib
import json

parser = argparse.ArgumentParser()
parser.add_argument("input")
args = parser.parse_args()
try:
    PPStructureV3 = importlib.import_module("paddleocr").PPStructureV3
except Exception as error:
    print(json.dumps({"tool": "paddleocr-pp-structure-v3", "status": "blocked", "reason": f"paddleocr import failed: {error}"}))
    raise SystemExit(2) from None
try:
    pipeline = PPStructureV3()
    results = pipeline.predict(args.input)
    pages = []
    for index, result in enumerate(results):
        value = getattr(result, "json", None)
        if callable(value):
            value = value()
        if value is None and hasattr(result, "to_dict"):
            value = result.to_dict()
        pages.append({"page": index + 1, "result": value if value is not None else repr(result)})
    print(json.dumps({"tool": "paddleocr-pp-structure-v3", "status": "ok", "pages": pages}, ensure_ascii=False, default=str))
except Exception as error:
    print(json.dumps({"tool": "paddleocr-pp-structure-v3", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from error
