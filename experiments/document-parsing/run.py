#!/usr/bin/env python3
"""Run the isolated document-parser arms in a fixed, recorded order."""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
CORPUS = ROOT / "corpus"
RESULTS = ROOT / "results" / "latest"
TOOLS = REPO / "tools" / "document-parsers"
PYTHON = sys.executable
NODE = "node"

def tool_python(name: str) -> str:
    candidate = TOOLS / name / ".venv" / "bin" / "python"
    if candidate.exists():
        return str(candidate)
    if name.startswith("paddle-"):
        shared = TOOLS / "paddle-vl" / ".venv" / "bin" / "python"
        if shared.exists():
            return str(shared)
    if name in {"camelot", "pdfplumber"}:
        shared = TOOLS / "pdfplumber" / ".venv" / "bin" / "python"
        if shared.exists():
            return str(shared)
    return PYTHON


def tool_env(name: str = "") -> dict[str, str]:
    """Give Tesseract the Spanish model when it is available locally.

    The system tessdata directory ships `eng` and `osd` only. A downloaded
    tessdata directory removes that limit without changing the system. Other
    arms keep their own tessdata, because OCRmyPDF calls Tesseract with its
    own configuration and fails when the directory has no `configs` folder.
    """
    env = dict(os.environ)
    if not name.startswith("tesseract"):
        return env
    tessdata = ROOT / "tessdata"
    if tessdata.is_dir():
        env["TESSDATA_PREFIX"] = str(tessdata)
    return env


JOBS = [
    ("pdftotext-digital", [PYTHON, str(TOOLS / "pdf-native/run.py"), str(CORPUS / "statement.digital.pdf")]),
    ("pdftotext-scanned", [PYTHON, str(TOOLS / "pdf-native/run.py"), str(CORPUS / "statement.scan.pdf")]),
    ("ocrmypdf-scan", [tool_python("ocrmypdf"), str(TOOLS / "ocrmypdf/run.py"), str(CORPUS / "statement.scan.pdf")]),
    ("tesseract-clean", [PYTHON, str(TOOLS / "tesseract/run.py"), str(CORPUS / "statement.scan.png")]),
    ("tesseract-degraded", [PYTHON, str(TOOLS / "tesseract/run.py"), str(CORPUS / "statement.scan-degraded.png")]),
    ("sheetjs-xlsx", [NODE, str(TOOLS / "sheetjs/run.mjs"), str(CORPUS / "statement.xlsx")]),
    ("sheetjs-csv", [NODE, str(TOOLS / "sheetjs/run.mjs"), str(CORPUS / "statement.csv")]),
    ("pdfplumber-digital", [tool_python("pdfplumber"), str(TOOLS / "pdfplumber/run.py"), str(CORPUS / "statement.digital.pdf")]),
    ("camelot-digital", [tool_python("camelot"), str(TOOLS / "camelot/run.py"), str(CORPUS / "statement.digital.pdf")]),
    ("docling-pdf", [tool_python("docling"), str(TOOLS / "docling/run.py"), str(CORPUS / "statement.digital.pdf")]),
    ("docling-scan-pdf", [tool_python("docling"), str(TOOLS / "docling/run.py"), str(CORPUS / "statement.scan.pdf")]),
    ("docling-scan", [tool_python("docling"), str(TOOLS / "docling/run.py"), str(CORPUS / "statement.scan.png")]),
    ("paddle-vl-scan", [tool_python("paddle-vl"), str(TOOLS / "paddle-vl/run.py"), str(CORPUS / "statement.scan.png")]),
    ("paddle-text-es", [tool_python("paddle-text"), str(TOOLS / "paddle-text/run.py"), str(CORPUS / "statement.scan.png")]),
    ("paddle-structure-scan", [tool_python("paddle-structure"), str(TOOLS / "paddle-structure/run.py"), str(CORPUS / "statement.scan.png")]),
    ("gpt6-luna-low", [PYTHON, str(TOOLS / "gpt6-luna/run.py"), "--effort", "low", str(CORPUS / "statement.scan.png")]),
    ("gpt6-luna-high", [PYTHON, str(TOOLS / "gpt6-luna/run.py"), "--effort", "high", str(CORPUS / "statement.scan.png")]),
    ("gpt6-luna-oauth-scan", [PYTHON, str(TOOLS / "gpt6-luna-oauth/run.py"), str(CORPUS / "statement.scan.png")]),
]


def preflight() -> dict[str, object]:
    checks = {}
    for command in ("pdftotext", "pdftoppm", "tesseract", "node"):
        checks[command] = shutil.which(command) is not None
    local_ocrmypdf = TOOLS / "ocrmypdf" / ".venv" / "bin" / "ocrmypdf"
    checks["ocrmypdf"] = local_ocrmypdf.is_file() or shutil.which("ocrmypdf") is not None
    checks["openai_api_key_present"] = bool(os.environ.get("OPENAI_API_KEY"))
    taste = ROOT / "tessdata"
    checks["tessdata_override"] = str(taste) if (taste / "spa.traineddata").is_file() else None
    checks["python"] = sys.version.split()[0]
    return checks


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tool", default="all", help="all or an exact job name")
    args = parser.parse_args()
    if not (CORPUS / "ground-truth.json").exists():
        subprocess.run([PYTHON, str(ROOT / "generate_corpus.py")], check=True)
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "preflight.json").write_text(json.dumps(preflight(), indent=2) + "\n", encoding="utf-8")
    jobs = JOBS if args.tool == "all" else [job for job in JOBS if job[0] == args.tool]
    if not jobs:
        raise SystemExit(f"Unknown job: {args.tool}")
    manifest_path = RESULTS / "run-manifest.json"
    try:
        previous = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest = {item["job"]: item for item in previous.get("jobs", []) if "job" in item}
    except (OSError, json.JSONDecodeError, TypeError):
        manifest = {}
    for name, command in jobs:
        start = time.perf_counter()
        run = subprocess.run(command, capture_output=True, text=True, cwd=REPO, env=tool_env(name))
        elapsed = round(time.perf_counter() - start, 3)
        try:
            parsed = json.loads(run.stdout)
        except json.JSONDecodeError:
            parsed = {"status": "failed", "reason": "tool did not emit one JSON document", "stdout_tail": run.stdout[-2000:]}
        artifact = {"job": name, "exit_code": run.returncode, "elapsed_seconds": elapsed, "command": command, "result": parsed}
        (RESULTS / f"{name}.json").write_text(json.dumps(parsed, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
        (RESULTS / f"{name}.log").write_text(run.stderr[-8000:], encoding="utf-8")
        manifest[name] = artifact
        print(json.dumps({"job": name, "status": parsed.get("status", "unknown"), "elapsed_seconds": elapsed, "exit_code": run.returncode}, ensure_ascii=False))
    ordered_manifest = [manifest[name] for name, _ in JOBS if name in manifest]
    manifest_path.write_text(json.dumps({"preflight": preflight(), "jobs": ordered_manifest}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    subprocess.run([PYTHON, str(ROOT / "score.py")], check=True, cwd=REPO)


if __name__ == "__main__":
    main()
