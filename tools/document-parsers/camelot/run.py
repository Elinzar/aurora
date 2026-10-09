#!/usr/bin/env python3
"""Parse a PDF with Camelot: stream and lattice table extraction."""
import argparse
import importlib.metadata
import json

parser = argparse.ArgumentParser()
parser.add_argument("input")
args = parser.parse_args()
try:
    import camelot
except Exception as error:
    print(json.dumps({"tool": "camelot", "status": "blocked", "reason": f"camelot import failed: {error}"}))
    raise SystemExit(2) from None
try:
    flavors = {}
    for flavor in ("stream", "lattice"):
        try:
            tables = camelot.read_pdf(args.input, pages="all", flavor=flavor)
            flavors[flavor] = {
                "tables_found": len(tables),
                "tables": [table.df.values.tolist() for table in tables],
            }
        except Exception as error:
            flavors[flavor] = {"error": str(error)}
    print(json.dumps({
        "tool": "camelot",
        "status": "ok",
        "version": importlib.metadata.version("camelot-py"),
        "flavors": flavors,
    }, ensure_ascii=False, default=str))
except Exception as error:
    print(json.dumps({"tool": "camelot", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from error
