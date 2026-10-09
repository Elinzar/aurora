# Ingestion loop and latency investigation — 2026-10-07

## Findings before changes

1. `import_statement` advertises `pages_without_movements`, but dispatches it to `stageRecords` only if `records` also exists. An exclusion-only call instead reaches the unchanged-preview branch and receives `no-progress`. This is a reproducible contract bug; the previous trace did not record exclusion arguments, so it cannot prove which exclusions Luna supplied.
2. `stageRecords` treats a regex count of date/amount lines as the required transaction count, despite its own comment saying that count is only a routing hint. It also forbids excluding pages with ten or more candidates even after review. Financing tables and payment coupons contain dates/amounts without transactions.
3. `responses.build` starts input at the latest compaction item and drops unfinished document images preceding it. The previous trace shrank from 31 input items/four images to three items/no images at request 8 while a page was still pending.
4. The run returns `ok:true` whenever it can produce final text, including partial imports. Previous run25: 229 seconds, 13 requests, three of four files imported, 80 rows, two failed calls, `ok:true`. This is a failed reproduction, not a green test.
5. Compact category indices silently become literal numeric category names when the dictionary is missing. Object records also ignored the tool's top-level account default.
6. The previous speed runs reported different row counts for identical sources. Their row-count/category checks establish neither exact financial values nor complete transcription. A faster run alone is not an accuracy pass.

## Changes and measured validation

- `import_statement` accepts a reviewed `pages_without_movements` action without an empty `records` array. Page exclusions no longer fail on arbitrary regex candidate counts; rows are checked structurally and page coverage is explicit.
- PDF files now go to the model with their extracted text and the relevant page images before append. A deterministic parser had treated a financing-options page as movements: the synthetic PDF test showed 25 rows from a 12-movement statement. The corrected three-turn test imports exactly 12 and excludes the summary page.
- Pending source images survive provider compaction. The loop carries per-file progress to the model, stops on unchanged progress, and returns `ok:false` with incomplete files rather than `ok:true` for partial work.
- Model-selected bank/product labels and category names are preserved. Identical legitimate movements get distinct stable IDs; reimporting the same document does not add them again.
- Previous real reproduction, run25: 229 s, 13 model requests, 3/4 files imported, 80 rows, 2 failed tool calls; the old `ok:true` was false success.
- Run26 after the first tool fixes: 109 s, 6 requests, 4/4 files, 122 rows. A later regression found that a digital PDF finance page could be imported as movements, so this run is not the acceptance result.
- Run27 with model-led PDF extraction: 110 s, 6 requests, 4/4 files, 123 distinct rows, no failed tool calls. A duplicate-content ID collapsed one of the source movements; that was fixed in the next pass.
- Run28 exposed a worse cross-file bug: a 41-row BROU transcription was attributed to an OCA JPEG. Four successful commit calls and a plausible total were therefore false evidence of correct provenance. The agent now has one active transcription target at a time, and the tool refuses writes to another pending attachment. A mock two-PDF regression verifies the rejection.
- Run30 after source isolation: 109 s, 6 requests, 4/4 source labels correct, but only 121 rows: Itaú 52, BROU 41, OCA screenshots 16 and 12. Visual review shows real card charges without line-level dates were omitted. Card charge/sign instructions and a dedicated exact-value visual fixture are under test.
- The exact-value attachment-only live test passed with generated JPEG, CSV, XLSX and PDF together: 44/44 independently specified dates, descriptions, signed amounts and currencies, with categories. Its PDF included a 12-option financing summary page; none of those options entered the ledger. It took 59.5 s with zero steering turns.
- Targeted static/browser contract tests: 33/33 passed after the PDF routing fix. A separate identical-movement and reimport test passed. Provider compaction tests: 9/9 passed. `npm run typecheck` passed after the duplicate-ID fix.
- Source PDFs independently contain 52 dated movement rows in the Itaú pages and 41 in the BROU pages (read-only `pdftotext -layout` check). The four source SHA-256 values remain unchanged.

The source PDFs and JPEGs are private files outside the repository and were not edited. Count and category checks for the real documents are useful but do not independently verify every individual OCR/vision amount; the generated fixture does cover exact values.
