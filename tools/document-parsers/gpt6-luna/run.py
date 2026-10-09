#!/usr/bin/env python3
"""Call GPT-6 Luna native image vision through the OpenAI Responses API."""
import argparse
import base64
import http.client
import json
import mimetypes
import os
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--effort", choices=("low", "medium", "high"), default="medium")
parser.add_argument("input")
args = parser.parse_args()
api_key = os.environ.get("OPENAI_API_KEY")
if not api_key:
    print(json.dumps({"tool": "gpt-6-luna-native-vision", "status": "blocked", "reason": "OPENAI_API_KEY is not set; no credential was read or printed"}))
    raise SystemExit(2)
path = Path(args.input)
mime = mimetypes.guess_type(path.name)[0] or "image/png"
image_data = base64.b64encode(path.read_bytes()).decode("ascii")
schema = {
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
prompt = (
    "Read this fictional Spanish financial statement. Extract only actual dated transactions. "
    "Do not include monthly summaries, totals, balances, or hidden/context rows as transactions. "
    "Dates use DD/MM/YYYY. Amounts use dot thousands and comma decimals. Return signed numeric amounts. "
    "Preserve currency and source text exactly. If a value is unclear, list it in uncertain_rows and do not guess."
)
payload = {
    "model": "gpt-6-luna",
    "reasoning": {"effort": args.effort},
    "input": [{"role": "user", "content": [
        {"type": "input_text", "text": prompt},
        {"type": "input_image", "image_url": f"data:{mime};base64,{image_data}"},
    ]}],
    "text": {"format": {"type": "json_schema", "name": "statement_extract", "strict": True, "schema": schema}},
}
connection = http.client.HTTPSConnection("api.openai.com", timeout=180)
try:
    connection.request(
        "POST",
        "/v1/responses",
        body=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
    )
    response = connection.getresponse()
    body = response.read()
except Exception as error:
    print(json.dumps({"tool": "gpt-6-luna-native-vision", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from error
finally:
    connection.close()
if response.status >= 300:
    print(json.dumps({"tool": "gpt-6-luna-native-vision", "status": "failed", "http_status": response.status, "reason": body.decode("utf-8", "replace")[:2000]}))
    raise SystemExit(1)
try:
    result = json.loads(body)
except json.JSONDecodeError as error:
    print(json.dumps({"tool": "gpt-6-luna-native-vision", "status": "failed", "reason": "Responses API returned invalid JSON"}))
    raise SystemExit(1) from error
texts = [part.get("text", "") for item in result.get("output", []) if item.get("type") == "message" for part in item.get("content", []) if part.get("type") == "output_text"]
if not texts:
    print(json.dumps({"tool": "gpt-6-luna-native-vision", "status": "failed", "reason": "Responses API returned no output_text"}))
    raise SystemExit(1)
try:
    extracted = json.loads("\n".join(texts))
except json.JSONDecodeError as error:
    print(json.dumps({"tool": "gpt-6-luna-native-vision", "status": "failed", "raw_text": "\n".join(texts)}))
    raise SystemExit(1) from error
print(json.dumps({"tool": "gpt-6-luna-native-vision", "status": "ok", **extracted}, ensure_ascii=False))
