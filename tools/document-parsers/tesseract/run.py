#!/usr/bin/env python3
"""Run Tesseract OCR on an image or a rendered PDF, with TSV boxes."""
import argparse
import csv
import io
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("input")
parser.add_argument("--dpi", type=int, default=300)
args = parser.parse_args()
tesseract = shutil.which("tesseract")
if not tesseract:
    print(json.dumps({"tool": "tesseract", "status": "blocked", "reason": "tesseract is not installed"}))
    raise SystemExit(2)
langs_text = subprocess.run([tesseract, "--list-langs"], capture_output=True, text=True).stdout
langs = [line.strip() for line in langs_text.splitlines()[1:] if line.strip()]
lang = "spa+eng" if "spa" in langs and "eng" in langs else ("spa" if "spa" in langs else "eng")
input_path = Path(args.input)
pages = []
with tempfile.TemporaryDirectory(prefix="aurora-ocr-") as temp:
    if input_path.suffix.lower() == ".pdf":
        render = shutil.which("pdftoppm")
        if not render:
            print(json.dumps({"tool": "tesseract", "status": "blocked", "reason": "pdftoppm is required for PDF input"}))
            raise SystemExit(2)
        prefix = str(Path(temp) / "page")
        result = subprocess.run([render, "-png", "-r", str(args.dpi), str(input_path), prefix], capture_output=True, text=True)
        if result.returncode:
            print(json.dumps({"tool": "tesseract", "status": "failed", "stderr": result.stderr[-4000:]}))
            raise SystemExit(result.returncode)
        images = sorted(Path(temp).glob("page-*.png"))
    else:
        images = [input_path]
    for index, image in enumerate(images, 1):
        text_run = subprocess.run([tesseract, str(image), "stdout", "-l", lang, "--psm", "6"], capture_output=True, text=True)
        tsv_run = subprocess.run([tesseract, str(image), "stdout", "-l", lang, "--psm", "6", "tsv"], capture_output=True, text=True)
        if text_run.returncode or tsv_run.returncode:
            pages.append({"page": index, "status": "failed", "stderr": (text_run.stderr + tsv_run.stderr)[-4000:]})
            continue
        boxes = []
        for row in csv.DictReader(io.StringIO(tsv_run.stdout), delimiter="\t"):
            if row.get("text", "").strip():
                boxes.append({
                    "text": row["text"], "confidence": float(row["conf"]),
                    "left": int(row["left"]), "top": int(row["top"]),
                    "width": int(row["width"]), "height": int(row["height"]),
                })
        pages.append({"page": index, "status": "ok", "raw_text": text_run.stdout, "boxes": boxes})
version = subprocess.run([tesseract, "--version"], capture_output=True, text=True).stdout.splitlines()[0]
print(json.dumps({"tool": "tesseract", "status": "ok" if all(page["status"] == "ok" for page in pages) else "partial", "version": version, "language": lang, "spanish_model_available": "spa" in langs, "pages": pages, "raw_text": "\n".join(page.get("raw_text", "") for page in pages)}, ensure_ascii=False))
