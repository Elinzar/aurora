#!/usr/bin/env python3
"""Add a local OCR text layer to a scanned PDF and extract its text."""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def emit(status: str, **values: object) -> None:
    print(json.dumps({"tool": "ocrmypdf+tesseract", "status": status, **values}, ensure_ascii=False))


source = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if source is None or not source.is_file():
    emit("failed", reason="provide an existing PDF path")
    raise SystemExit(2)
local_executable = Path(__file__).resolve().parent / ".venv" / "bin" / "ocrmypdf"
ocrmypdf = str(local_executable) if local_executable.is_file() else shutil.which("ocrmypdf")
if not ocrmypdf:
    emit("blocked", reason="ocrmypdf executable is not installed")
    raise SystemExit(2)
if not shutil.which("pdftotext") or not shutil.which("tesseract"):
    emit("blocked", reason="pdftotext and Tesseract are required")
    raise SystemExit(2)
langs = subprocess.run(["tesseract", "--list-langs"], capture_output=True, text=True).stdout
available = set(langs.splitlines()[1:])
language = "spa+eng" if {"spa", "eng"}.issubset(available) else "spa" if "spa" in available else "eng"
version = subprocess.run([ocrmypdf, "--version"], capture_output=True, text=True).stdout.strip()
with tempfile.TemporaryDirectory(prefix="ocrmypdf-document-parse-") as temp_dir:
    output_pdf = Path(temp_dir) / "searchable.pdf"
    run = subprocess.run(
        [ocrmypdf, "--force-ocr", "--language", language, "--output-type", "pdf", str(source), str(output_pdf)],
        capture_output=True,
        text=True,
    )
    if run.returncode:
        emit("failed", version=version, language=language, reason=run.stderr[-2000:])
        raise SystemExit(1)
    extraction = subprocess.run(["pdftotext", str(output_pdf), "-"], capture_output=True, text=True)
    if extraction.returncode:
        emit("failed", version=version, language=language, reason=extraction.stderr[-2000:])
        raise SystemExit(1)
    emit(
        "ok",
        version=version,
        language=language,
        spanish_model_available="spa" in available,
        raw_text=extraction.stdout,
    )
