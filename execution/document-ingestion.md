# Document ingestion execution ledger

## Findings
- Read-only source data: `/home/elinzar/Projects/accounting-test-data`. No source files were edited or regenerated.
- XLSX: missing Abono synonym lost 39 credits; inferred amount pointed at Saldo; default currency incorrectly used UYU; formatted US-style Excel dates were interpreted day-first.
- CSV: inferred debit/credit roles overrode a named Importe column and consumed Saldo; Tipo carries the actual sign. MonedaOperacion can be UYU while Importe is already converted to USD.
- PDF: nearest-center clustering assigned right-aligned amounts to the wrong columns. Actual Date/Description/Credit/Debit/Solde header anchors now define column boundaries and multiline descriptions remain attached to their movement.

## Changes
- Shared parsing recognizes explicit money/direction/balance roles and keeps named financial mappings authoritative. Workbook date cells normalize to ISO directly from their actual date values.
- Account/currency metadata comes from document context, not current dashboard currency. Original-currency evidence and running balances survive encrypted persistence.
- Tools expose raw headers/rows, selected roles and reconciliation. All balance-bearing movements reconcile in cents; an invalid chain or incomplete dated-row interpretation blocks commit. No salary-based sign guess is permitted.
- Added actual-composer chat API and a Deno orchestration harness; live writes still require visible confirmation. Test ledgers/history use isolated encrypted browser storage.

## Source verification
The independent source verifier (temporary Python environment with openpyxl/pdfplumber) passed **64 checks**, matching all 267 source movements to its canonical ledger. None of its generation scripts were run.

| Format/account | Rows | Credits USD | Debits USD | Net USD | Opening USD | Closing USD |
|---|---:|---:|---:|---:|---:|---:|
| XLSX / Delta | 150 | 137,639.00 | 165,798.73 | -28,159.73 | 45,000.00 | 16,840.27 |
| CSV / Costa | 88 | 39,133.00 | 22,916.22 | 16,216.78 | 4,500.00 (inferred) | 20,716.78 |
| PDF / FMTP | 29 | 54,004.18 | 2,315.50 | 51,688.68 | 60,000.00 | 111,688.68 |

SHA-256 remained unchanged before/after verification:
- XLSX: `f7bca62759432050a7de115d056fddcc5c9a02f21d4328d7992b7353f45ff793`
- CSV: `9e797485099c440d705d66dc9d97e33ed3935e47e2ab877553413b658ddb60f9`
- PDF: `3bb410aed360a05c30a6e4e02b2f5f346b59c0b41d250ee6a346242981c00ce2`

## Test evidence
- Every parsed row matched source/reference date, description, USD amount and balance. Both original-UYU amounts were preserved separately.
- Live GPT-5.6 Luna imported XLSX, CSV and PDF through attachments plus actual visible confirmation: 267 rows, net USD 39,745.73. No fixtures were passed to the model as expected answers.
- Live Luna categorized the imported FIGMA movements using the write tool and presented a UI highlight; dates, amounts and balances remained unchanged.
- Invalid sign inversion is rejected. Encrypted reload preserves original-currency evidence. Export retains cents; exact-row deletion changes only the selected row.
- Native/unit suite: 28 passed. All 26 chat/tool/production regression cases passed across runs; the 11 ledger cases passed again after the final fixes. Added `AV.ready` and made chat API wait for restoration. Type checks pass.
- Visual verification caught a stale dashboard after imports. Commits now repaint the current view and synchronize currency, period and intake controls without navigating away. Live tests assert visible USD labels and controls.
- Corrected ISO date validation in edit_movements; tests check a valid date and an invalid date without partial writes.
- Development and production desktop builds passed; production excludes demonstration data and test fixtures.
- Final full Deno harness: **8 passed in 2.6 minutes**, including both real-model cases and visible USD dashboard checks. Source hashes unchanged.
- Rebuilt desktop restarted successfully with native encrypted vault and WebGL initialized. Changes committed on development and synchronized to production.

## Scope
These checks establish correct parsing and ingestion for the three supplied digital documents and cover existing chat/tool/security regressions. They do not claim universal accuracy for every bank layout or scanned document. Semantic accounting category accuracy across all 267 rows was not compared to the canonical taxonomy; the live categorization check verifies execution and data preservation for an explicit category assignment.
