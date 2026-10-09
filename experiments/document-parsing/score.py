#!/usr/bin/env python3
"""Score parser outputs against the synthetic corpus ground truth."""
from __future__ import annotations

import html
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
CORPUS = ROOT / "corpus"
RESULTS = ROOT / "results" / "latest"
ROW_PATTERN = re.compile(
    r"(?P<date>\d{2}/\d{2}/\d{4}|\d{4}-\d{2}-\d{2})\s+"
    r"(?P<description>.*?)\s+"
    r"(?P<amount>-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2}|\.\d{2})?)\s+"
    r"(?P<currency>UYU|USD)\b",
    re.IGNORECASE,
)


def normalize_date(value: Any) -> str:
    text = str(value).strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text
    match = re.fullmatch(r"(\d{2})/(\d{2})/(\d{4})", text)
    if match:
        day, month, year = match.groups()
        return f"{year}-{month}-{day}"
    return text


def cents(value: Any) -> int | None:
    if isinstance(value, (int, float)):
        try:
            return round(float(value) * 100)
        except (OverflowError, ValueError):
            return None
    text = re.sub(r"[^\d,.-]", "", str(value)).strip()
    if not text:
        return None
    if text.count(".") > 1 and re.fullmatch(r"-?\d{1,3}(?:\.\d{3})+\.\d{2}", text):
        whole, fraction = text.rsplit(".", 1)
        text = whole.replace(".", "") + "." + fraction
    if "," in text and "." in text:
        if text.rfind(",") > text.rfind("."):
            text = text.replace(".", "").replace(",", ".")
        else:
            text = text.replace(",", "")
    elif "," in text:
        text = text.replace(".", "").replace(",", ".")
    try:
        return round(float(text) * 100)
    except ValueError:
        return None


def clean_description(value: Any) -> str:
    return " ".join(re.findall(r"[A-Z0-9]+", str(value).upper()))


def record(value: dict[str, Any]) -> dict[str, Any] | None:
    date = value.get("date") or value.get("Fecha")
    description = value.get("description") or value.get("Detalle") or value.get("descripción")
    amount = value.get("amount") if "amount" in value else value.get("Importe")
    currency = value.get("currency") or value.get("Moneda")
    if date is None or description is None or amount is None or currency is None:
        return None
    return {
        "date": normalize_date(date),
        "description": str(description).strip(),
        "amount_cents": cents(amount),
        "currency": str(currency).strip().upper(),
        "hidden": bool(value.get("hidden", False)),
    }


def from_sheetjs(document: dict[str, Any]) -> tuple[list[dict[str, Any]], int]:
    found: list[dict[str, Any]] = []
    excluded_hidden_rows = 0
    for sheet in document.get("sheets", []):
        rows = sheet.get("rows", [])
        hidden_rows = set(sheet.get("hidden_rows", []))
        for index, row in enumerate(rows):
            headers = [str(cell).strip().lower() for cell in row]
            if not {"fecha", "detalle", "importe", "moneda"}.issubset(set(headers)):
                continue
            positions = {header: headers.index(header) for header in ("fecha", "detalle", "importe", "moneda")}
            for row_index, values in enumerate(rows[index + 1 :], start=index + 2):
                if row_index in hidden_rows:
                    excluded_hidden_rows += 1
                    continue
                if not isinstance(values, list):
                    continue
                value = {
                    "date": values[positions["fecha"]] if len(values) > positions["fecha"] else "",
                    "description": values[positions["detalle"]] if len(values) > positions["detalle"] else "",
                    "amount": values[positions["importe"]] if len(values) > positions["importe"] else "",
                    "currency": values[positions["moneda"]] if len(values) > positions["moneda"] else "",
                    "hidden": row_index in hidden_rows,
                }
                parsed = record(value)
                if parsed:
                    found.append(parsed)
            break
    return found, excluded_hidden_rows


def collect_text(value: Any) -> list[str]:
    if isinstance(value, str):
        text = value.strip()
        if text.startswith(("{", "[")):
            try:
                decoded = json.loads(text)
            except json.JSONDecodeError:
                return [value]
            return collect_text(decoded)
        return [value]
    if isinstance(value, list):
        return [text for item in value for text in collect_text(item)]
    if isinstance(value, dict):
        for field in ("raw_text", "markdown", "text", "source_text", "rec_texts", "block_content"):
            item = value.get(field)
            if isinstance(item, str) and item.strip():
                return [item]
        nested = ("pages", "json", "result", "res", "data", "parsing_res_list", "blocks", "cells", "content_list")
        return [text for field in nested if field in value for text in collect_text(value[field])]
    return []


def header_key(value: Any) -> str:
    normalized = unicodedata.normalize("NFKD", str(value))
    plain = "".join(character for character in normalized if not unicodedata.combining(character))
    key = re.sub(r"[^a-z0-9]", "", plain.lower())
    return {"mioneda": "moneda"}.get(key, key)


def table_rows(text: str) -> list[list[str]]:
    rows = []
    for markup in re.findall(r"<tr\b[^>]*>(.*?)</tr>", text, flags=re.IGNORECASE | re.DOTALL):
        cells = [html.unescape(re.sub(r"<[^>]+>", " ", cell)).strip() for cell in re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", markup, flags=re.IGNORECASE | re.DOTALL)]
        if cells:
            rows.append(cells)
    for line in text.splitlines():
        if "|" not in line:
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if len(cells) >= 4 and not all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells):
            rows.append(cells)
    return rows


def records_from_table(rows: list[list[str]]) -> list[dict[str, Any]]:
    required = ("fecha", "descripcion", "importe", "moneda")
    for index, row in enumerate(rows):
        headers = [header_key(value) for value in row]
        if not set(required).issubset(headers):
            continue
        positions = {name: headers.index(name) for name in required}
        found = []
        for values in rows[index + 1 :]:
            if max(positions.values()) >= len(values):
                continue
            date = values[positions["fecha"]].strip()
            currency = values[positions["moneda"]].strip().upper()
            if not re.fullmatch(r"\d{2}/\d{2}/\d{4}|\d{4}-\d{2}-\d{2}", date) or currency not in {"UYU", "USD"}:
                continue
            parsed = record({
                "date": date,
                "description": values[positions["descripcion"]],
                "amount": values[positions["importe"]],
                "currency": currency,
            })
            if parsed:
                found.append(parsed)
        return found
    return []


def extract_records(document: dict[str, Any]) -> list[dict[str, Any]]:
    structured = document.get("transactions")
    if isinstance(structured, list):
        parsed = [record(row) for row in structured if isinstance(row, dict)]
        return [row for row in parsed if row is not None]
    records = []
    for text in collect_text(document):
        records.extend(records_from_table(table_rows(text)))
        for match in ROW_PATTERN.finditer(text):
            parsed = record(match.groupdict())
            if parsed:
                records.append(parsed)
    return records


def key(row: dict[str, Any]) -> tuple[Any, ...]:
    return (row["date"], clean_description(row["description"]), row["amount_cents"], row["currency"])


def score_file(path: Path, expected: list[dict[str, Any]], elapsed_by_arm: dict[str, float]) -> dict[str, Any]:
    elapsed = elapsed_by_arm.get(path.stem)
    try:
        result = json.loads(path.read_text(encoding="utf-8"))
    except Exception as error:
        return {"arm": path.stem, "tool": path.stem, "status": "invalid-output", "elapsed_seconds": elapsed, "reason": str(error)}
    status = result.get("status", "unknown")
    if status != "ok" and status != "partial":
        return {"arm": path.stem, "tool": result.get("tool", path.stem), "status": status, "elapsed_seconds": elapsed, "reason": result.get("reason", "no successful output")}
    excluded_hidden_rows = 0
    if result.get("tool") == "sheetjs-ce":
        predicted, excluded_hidden_rows = from_sheetjs(result)
    else:
        predicted = extract_records(result)
    actual_counts = Counter(key(row) for row in predicted)
    expected_counts = Counter(key(row) for row in expected)
    matched = sum((actual_counts & expected_counts).values())
    unexpected = list((actual_counts - expected_counts).elements())
    missing = list((expected_counts - actual_counts).elements())
    total = len(expected)
    precision = matched / len(predicted) if predicted else 0.0
    recall = matched / total if total else 1.0
    return {
        "arm": path.stem,
        "tool": result.get("tool", path.stem),
        "status": status,
        "elapsed_seconds": elapsed,
        "expected_rows": total,
        "predicted_rows": len(predicted),
        "exact_rows": matched,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "exact_row_rate": round(recall, 4),
        "unexpected_rows": [list(item) for item in unexpected],
        "missing_rows": [list(item) for item in missing],
        "excluded_summary_rows": result.get("excluded_summary_rows", []),
        "excluded_hidden_rows": excluded_hidden_rows,
        "uncertain_rows": result.get("uncertain_rows", []),
    }


def main() -> None:
    try:
        truth = json.loads((CORPUS / "ground-truth.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise SystemExit(f"Cannot read ground truth: {error}") from error
    expected = [record(row) for row in truth["rows"]]
    expected = [row for row in expected if row is not None]
    try:
        manifest = json.loads((RESULTS / "run-manifest.json").read_text(encoding="utf-8"))
        elapsed_by_arm = {item["job"]: item["elapsed_seconds"] for item in manifest.get("jobs", [])}
    except (OSError, json.JSONDecodeError, TypeError, KeyError):
        elapsed_by_arm = {}
    ignored = {"scores.json", "preflight.json", "run-manifest.json"}
    result_files = [path for path in sorted(RESULTS.glob("*.json")) if path.name not in ignored]
    scores = [score_file(path, expected, elapsed_by_arm) for path in result_files]
    report = {
        "corpus": "synthetic Spanish financial rows",
        "expected_rows": len(expected),
        "totals": truth["totals"],
        "scores": scores,
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "scores.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
