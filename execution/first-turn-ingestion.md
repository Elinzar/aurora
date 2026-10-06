# First-turn ingestion execution ledger

## 2026-10-06 — completed iteration

### Goal and safety

- Optimize the attachment-only chat path: a financial statement sent without prose should be read, appended, categorized, and analyzed in the same user turn.
- All test data is fictional. No client statement or source file was edited.
- Test model: `gpt-6-luna`; live runs used an isolated Deno app, and each test reset to an empty ledger.
- Existing unrelated working-tree modifications were present before this iteration and were preserved. No commit or installer was created.

### Agent and ingestion behavior

- Reworked the Spanish agent instructions to say that attached financial files authorize appending valid rows and assigning categories; the agent must continue through all attachments and not stop at a document summary or ask whether to import.
- Clarified open-text category selection: existing categories are hints, the model picks a useful label from the transaction and client context, and generic `Otros` is reserved for genuinely unclassifiable rows.
- Directed the agent to identify bank and product from the statement itself and avoid the generic account label `Extracto` when the issuer is visible.
- Kept raw tool failures internal. The user-facing instructions prohibit the word “recuperación” and technical validation jargon; errors should be repaired internally or summarized plainly after processing the other files.
- Made import behavior row-tolerant: valid rows can be appended and categorized even when other rows in the file are damaged. Category-only edits to newly imported rows do not request redundant approval.
- Removed the dashboard-selected currency as a source of evidence. A `$` amount with no defensible currency now stays out of the ledger until the model can derive the currency from the document itself; valid rows from other files continue.
- Added local image decoding before Vision so blank/corrupt image bytes are rejected without breaking the model request for other attachments.
- Improved scanned PDF fixture legibility and retained per-page coverage checks for multipage visual statements.

### Generated test data

- Generator: `e2e-aurora/generate-first-pass-fixtures.mjs`.
- Ten fictional issuers with different statement layouts and formats: CSV, XLSX, digital PDF, six-page JPEG statement, fixed-width TXT, semicolon/decimal-comma CSV, multicurrency debit/credit XLSX, six-page scanned PDF, tab-separated primitive TXT, and headerless CSV.
- Explicit three-year history: 2023–2025, 216 movements per issuer, 2,160 movements total.
- Twenty-five negative/error fixtures cover empty formats, headers without data, corrupt files, unsupported/wrong extensions, mixed-validity rows, ambiguous dollar currency, malformed quotes, duplicate small statement, non-financial files, unrelated menu/car/dog/building images, a blank page, and image noise.
- Fixture contents are synthetic/public-domain examples; `ground-truth.json` is used only by the test harness, never sent to the model.

### Verification results

- Live attachment-only Luna runs passed for all ten valid issuer layouts across the iteration: exact 216/216 rows, amounts and currencies, one issuer/product account label, non-generic categories, successful append and categorization, with no confirmation prompt. The six-page image and scanned-PDF layouts were included.
- Live invalid-input batches passed: blank, corrupt, unrelated, unsupported, malformed, ambiguous-currency, and non-financial attachments left the ledger unchanged. The partial-valid batch appended its readable rows and categorized them in the same attachment-only turn.
- Deterministic end-to-end suite: **36/36 passed**, including all ten 216-row formats, six-page coverage enforcement, and the 25 negative/error cases.
- `npm run typecheck`: passed.
- `node --test tests/responses.test.mjs`: **5/5 passed**.
- `git diff --check`: passed.
- The verification harness computed SHA-256 checksums before and after each run; all source fixture files were unchanged.

### Remaining limits

- These results verify ten deliberately diverse synthetic layouts and the enumerated error cases. They do not establish guaranteed first-pass recognition of every real institution, scan quality, language, or statement design; new real formats should be added as synthetic regression cases after testing, without using client data as a fixture.
- OCR/visual extraction can still misread low-quality source images. The model should import defensible rows and report genuinely unreadable rows rather than claim certainty or block unrelated files.
