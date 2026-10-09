#!/usr/bin/env python3
"""Extract the native text layer of a PDF with Poppler's pdftotext."""
import argparse
import json
import shutil
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("input")
args = parser.parse_args()
command = shutil.which("pdftotext")
if not command:
    print(json.dumps({"tool": "pdftotext", "status": "blocked", "reason": "pdftotext is not installed"}))
    raise SystemExit(2)
run = subprocess.run([command, "-layout", args.input, "-"], capture_output=True, text=True)
if run.returncode:
    print(json.dumps({"tool": "pdftotext", "status": "failed", "stderr": run.stderr[-4000:]}))
    raise SystemExit(run.returncode)
print(json.dumps({"tool": "pdftotext", "status": "ok", "raw_text": run.stdout, "version": subprocess.run([command, "-v"], capture_output=True, text=True).stderr.splitlines()[0]}, ensure_ascii=False))
