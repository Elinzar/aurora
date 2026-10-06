# First-turn statement ingestion

## Goal

When a person sends valid financial statement files with no accompanying text, Aurora reads every file, appends every usable transaction to the current ledger, chooses useful open-text categories for the new rows, and makes the data visible in the dashboard in that same assistant turn. The agent must not ask whether to import, leave a valid batch pending, or require the person to steer tool mechanics.

## Acceptance criteria

- Ten fictional issuers have independently formatted statements covering exactly 2023-01-01 through 2025-12-31, with 216 transactions per issuer (2,160 total). PDF, JPEG, Excel, CSV and TXT layouts include polished and primitive forms, mixed currencies and separate debit/credit columns.
- A fresh isolated run sends each issuer's file set to the real `gpt-6-luna` agent as an attachment-only message. Each issuer's expected transactions appear in the ledger after one user turn; account labels come from the statement; signs, dates, amounts and currencies match independent ground truth; recognizable rows receive a useful category.
- All generated error cases are exercised: blank files, empty tables, summary-only documents, truncated/corrupt PDF/JPEG/XLSX, unsupported types, extension mismatch, malformed rows, ambiguous currency, duplicates, unrelated text/PDF/photo, blank scan, and unreadable noise image. Bad files do not roll back good files, create hallucinated movements, or prevent later attachments from being processed.
- Valid rows in mixed-validity documents append immediately. Per-row problems and balance differences are reported afterward; they do not block the valid rows.
- Technical parser/tool output stays internal. User-facing copy does not call this work “recuperación” or imply that data was lost.
- Deterministic browser tests cover parsing, direct vision-record commit, categorization by returned IDs, append preservation, and dashboard state. The live suite uses a genuinely empty test ledger and the connected ChatGPT model, with no answer data supplied to the model.
- Every original customer file remains untouched; generated fixture truth is stored separately from the inputs and is available only to the test assertions.

## Work sequence

1. Keep the real ingestion call chain and error boundary simple: read/preview, append valid rows, return IDs, categorize only those IDs, continue with remaining files.
2. Remove literal line-citation/page-coverage rules from the assistant workflow while keeping basic field validation and source file identity.
3. Generate the diverse three-year fixture collection and independent ground truth.
4. Replace obsolete tests that enforced all-or-nothing behavior and add deterministic tests for the new contract.
5. Run all fixtures through the actual ChatGPT agent using attachment-only turns, compare ledger rows to ground truth, fix each observed failure, and rerun from a fresh ledger.
6. Record model, fixture set, results, failures, and unresolved limits in the execution ledger.

## Out of scope

Do not edit, rename, re-export or otherwise modify client-provided statements. Do not add generated examples to application demo data or production startup. Do not replace/clear an existing user's ledger during an attachment import.
