#!/usr/bin/env python3
"""Parse a PDF with pdfplumber: page text plus detected tables."""
import argparse
import importlib.metadata
import json

parser = argparse.ArgumentParser()
parser.add_argument("input")
args = parser.parse_args()
try:
    import pdfplumber
except Exception as error:
    print(json.dumps({"tool": "pdfplumber", "status": "blocked", "reason": f"pdfplumber import failed: {error}"}))
    raise SystemExit(2) from None
try:
    pages = []
    with pdfplumber.open(args.input) as pdf:
        for index, page in enumerate(pdf.pages, 1):
            pages.append({
                "page": index,
                "text": page.extract_text() or "",
                "tables": page.extract_tables(),
            })
    print(json.dumps({
        "tool": "pdfplumber",
        "status": "ok",
        "version": importlib.metadata.version("pdfplumber"),
        "pages": pages,
    }, ensure_ascii=False, default=str))
except Exception as error:
    print(json.dumps({"tool": "pdfplumber", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from error
