#!/usr/bin/env python3
"""Call GPT-6 Luna native image vision through the saved ChatGPT session token.

The token is read from a file and never printed. Set AURORA_OAUTH_TOKEN_FILE to
point at another auth file. The request shape matches
`src/agent/sdk/providers.js`, which is the path the product itself uses.
"""
from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import urllib.error
import urllib.request
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("input")
parser.add_argument("--effort", choices=("low", "medium", "high"), default="low")
parser.add_argument("--token-file", default=os.environ.get("AURORA_OAUTH_TOKEN_FILE", "~/.pi/agent/auth.json"))
args = parser.parse_args()

SCHEMA = {
    "type": "object",
    "properties": {
        "transactions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "date": {"type": "string"},
                    "description": {"type": "string"},
                    "amount": {"type": "number"},
                    "currency": {"type": "string"},
                    "source_text": {"type": "string"},
                },
                "required": ["date", "description", "amount", "currency", "source_text"],
                "additionalProperties": False,
            },
        },
        "excluded_summary_rows": {"type": "array", "items": {"type": "string"}},
        "uncertain_rows": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["transactions", "excluded_summary_rows", "uncertain_rows"],
    "additionalProperties": False,
}
PROMPT = (
    "Read this fictional Spanish financial statement. Extract only actual dated transactions. "
    "Do not include monthly summaries, totals, balances, or hidden/context rows as transactions. "
    "Dates use DD/MM/YYYY. Amounts use dot thousands and comma decimals. Return signed numeric amounts. "
    "Preserve currency and source text exactly. If a value is unclear, list it in uncertain_rows and do not guess."
)


def access_token(path: Path) -> str | None:
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    entry = document.get("openai") or {}
    token = entry.get("access")
    return token if isinstance(token, str) and token else None


token = access_token(Path(os.path.expanduser(args.token_file)))
if not token:
    print(json.dumps({"tool": "gpt-6-luna-oauth-vision", "status": "blocked", "reason": "no saved session token in the token file; no credential was printed"}))
    raise SystemExit(2)

path = Path(args.input)
mime = mimetypes.guess_type(path.name)[0] or "image/png"
payload = {
    "model": "gpt-6-luna",
    "reasoning": {"effort": args.effort},
    "store": False,
    "stream": True,
    "input": [{"role": "user", "content": [
        {"type": "input_text", "text": PROMPT},
        {"type": "input_image", "image_url": f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode('ascii')}", "detail": "high"},
    ]}],
    "text": {"format": {"type": "json_schema", "name": "statement_extract", "strict": True, "schema": SCHEMA}},
}
request = urllib.request.Request(
    "https://api.openai.com/v1/responses",
    data=json.dumps(payload).encode("utf-8"),
    headers={"content-type": "application/json", "authorization": "Bearer " + token, "openai-beta": "responses=v1"},
    method="POST",
)
try:
    with urllib.request.urlopen(request, timeout=600) as response:
        raw = response.read().decode("utf-8", "replace")
except urllib.error.HTTPError as error:
    print(json.dumps({"tool": "gpt-6-luna-oauth-vision", "status": "failed", "http_status": error.code, "reason": error.read().decode("utf-8", "replace")[:2000]}))
    raise SystemExit(1) from None
except Exception as error:
    print(json.dumps({"tool": "gpt-6-luna-oauth-vision", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from None

text = ""
completed = None
for line in raw.splitlines():
    if not line.startswith("data:"):
        continue
    chunk = line[5:].strip()
    if chunk == "[DONE]":
        break
    try:
        event = json.loads(chunk)
    except json.JSONDecodeError:
        continue
    if event.get("type") == "response.output_text.delta":
        text += event.get("delta", "")
    elif event.get("type") == "response.completed":
        completed = event.get("response")
if not text and completed:
    for item in completed.get("output", []):
        for part in item.get("content", []):
            if part.get("type") == "output_text":
                text += part.get("text", "")
if not text:
    print(json.dumps({"tool": "gpt-6-luna-oauth-vision", "status": "failed", "reason": "the Responses stream returned no output text"}))
    raise SystemExit(1)
try:
    extracted = json.loads(text)
except json.JSONDecodeError:
    print(json.dumps({"tool": "gpt-6-luna-oauth-vision", "status": "failed", "reason": "the model did not return one JSON document", "raw_text": text[:2000]}))
    raise SystemExit(1)
print(json.dumps({"tool": "gpt-6-luna-oauth-vision", "status": "ok", "effort": args.effort, **extracted}, ensure_ascii=False))
