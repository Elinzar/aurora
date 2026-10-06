# Aurora chat, agent and production plan

## Intended outcome
A self-contained Deno desktop app for Linux and Windows, with a responsive animated chat, a small ledger-focused agent tool catalog, user-controlled screen guidance, protected OpenAI credentials, and distinct development and production modes.

## Requirements and decisions
- Preserve Aurora's design tokens, typography, hairlines and fluid motion. Respect reduced motion.
- Immediately show an animated working message, including authentication/tool/network waits.
- Send becomes stop during a turn. Escape cancels only while this app is foreground. Cancel actual inference and pending guidance; preserve partial text.
- User messages enter from right; Aurora messages enter from left.
- Settings name defaults to the OpenAI account name, then `Tu` when absent; custom names are escaped and update message labels.
- Welcome chat shows encrypted conversation history instead of the demo greeting. Sending dismisses it with animation; selecting a conversation resumes it.
- Model control supports searchable catalog, dropdown selection and custom IDs. Default is GPT-5.6-Luna (live catalog lacks GPT-6-Luna); never silently choose Astra.
- Replace 27 model-facing tools with eight coherent tools. Preserve proven parsing/analytics as internal services rather than exposing implementation steps to the model.
- Navigation modes: automatic, soft (visible targets only; no navigation or scroll), chat button, off. Independent tour start, completion, pace and annotation preferences. Actual execution enforces these, not only the prompt.
- Dashboard fills reclaimed space when chat is minimized. Floating chat overlays the full-width dashboard without changing available reading space (updated preference). Apply Pretext where it improves stable text wrapping.
- Existing branch remains development. Create production branch containing implementation, production default mode and no shipped test data. Production can neither seed nor restore demo data. Production defaults remain conservative (button guidance, Luna, OS credential protection).
- Access, refresh and identity tokens belong only to the native host and OS credential storage. Remove plaintext fallback; use memory-only credentials if OS storage is unavailable, keeping the current session usable.

## Existing tool inventory (before replacement)
27 tools: analyze, query, explain_category; pick_statements, import_paths, list_extracts; parse_delimited, parse_workbook, parse_pdf, ocr_pdf, pdf_pages_as_images; profile_table, apply_mapping, save_bank_mapping; validate_extract, commit_extract; export_rows, clear_extract, forget; find_targets, describe_target, highlight, navigate, set_range, set_currency, set_setting; walkthrough.

Image-reader decision: the local OCR/ONNX implementation was removed. Images
and scanned or incomplete PDF pages use ChatGPT Vision through the authenticated
Responses provider; digital PDF text, CSV and workbooks remain locally parsed.

## Proposed catalog
1. `import_statement`: select/staged/pasted file → decode, profile, map, validate; explicit commit stage, append or replace.
2. `inspect_ledger`: data overview, grouping, row search, category explanation and screen target discovery.
3. `categorize_movements`: validated category assignments or merchant rules, preview before changes.
4. `edit_movements`: atomic validated corrections to named movements.
5. `present_insight`: single/group/sequential highlights and custom messages under enforced preferences.
6. `configure_view`: range/currency/view changes under navigation preferences; does not grant itself more intervention.
7. `export_ledger`: CSV export.
8. `remove_data`: exact selection or full ledger with product confirmation; clears relevant encrypted records.

## Checklist
- [x] Inspect architecture and list existing tools before replacement.
- [x] Record plan and execution ledger.
- [x] Thinking state, real cancellation, send/stop control and Escape.
- [x] Message entry animations and custom user name.
- [x] Encrypted history welcome page and animated dismissal/resume.
- [x] Searchable/editable model picker and persisted chosen model.
- [x] Rebuild tool catalog and system prompt; validate input and returned facts.
- [x] Enforce navigation/highlight/tour preferences and cancellation.
- [x] Fix minimized/floating content layout; extend Pretext appropriately.
- [x] Protect tokens with no plaintext fallback, migrate existing storage, verify session still works.
- [x] Implement production/development modes, startup and build tasks.
- [x] Run meaningful browser, unit/native, import, security and production checks.
- [x] Build/restart current desktop app.
- [x] Create production branch with matching implementation and production-only packaging/defaults.
- [x] Update ledger with evidence, limitations and branch names.

## Validation
Use WebKit through local compatible launcher. Cover cancellation during initial wait and streaming, history resume, name injection, model selection/custom IDs, eight-tool catalog, imports/categorization/edits, all intervention modes, tour auto completion, content width/occlusion and production empty startup. Run TypeScript and Deno checks plus native OAuth/storage tests. Inspect actual credential metadata without printing tokens. Test live Luna once if needed, with existing authorized login. No unrelated deployment.

## Follow-up: floating layout and account name
- [x] Keep dashboard full width regardless of floating chat placement.
- [x] Default Settings/chat name from the signed-in OpenAI identity; custom name takes precedence, empty resets to account name or Tu.
- [x] Check layout and name behavior; rebuild desktop and synchronize production.

## Follow-up: accents and highlight text
- [x] Restore bold and italic emphasis through the selected accent.
- [x] Format highlight and resumed-history messages consistently.
- [x] Measure highlight text with Pretext before placement.
- [x] Check all accents, history formatting and safe text; rebuild and sync production.
