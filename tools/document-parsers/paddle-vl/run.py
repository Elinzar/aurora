#!/usr/bin/env python3
"""Run PaddleOCR-VL 1.6 locally on an image or PDF."""
import argparse
import importlib
import json

parser = argparse.ArgumentParser()
parser.add_argument("input")
args = parser.parse_args()
try:
    PaddleOCRVL = importlib.import_module("paddleocr").PaddleOCRVL
except Exception as error:
    print(json.dumps({"tool": "paddleocr-vl-1.6", "status": "blocked", "reason": f"paddleocr import failed: {error}"}))
    raise SystemExit(2) from None
try:
    pipeline = PaddleOCRVL(pipeline_version="v1.6")
    results = pipeline.predict(args.input)
    pages = []
    for index, result in enumerate(results):
        item: dict[str, object] = {"page": index + 1}
        errors = []
        for attr in ("json", "markdown", "html", "text", "layout"):
            value = getattr(result, attr, None)
            if callable(value):
                try:
                    value = value()
                except Exception as error:
                    errors.append(f"{attr}: {error}")
            if value is not None:
                item[attr] = value
        if errors:
            item["serialization_errors"] = errors
        if len(item) == 1:
            item["repr"] = repr(result)
        pages.append(item)
    print(json.dumps({"tool": "paddleocr-vl-1.6", "status": "ok", "pages": pages}, ensure_ascii=False, default=str))
except Exception as error:
    print(json.dumps({"tool": "paddleocr-vl-1.6", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from error
