# Chat API and document verification

`window.AV.chat` drives the same composer, attachments, model/tool loop and visible confirmations as a person using Aurora. Await `window.AV.ready` to inspect the initialized app; `chat.send` does this automatically.

```js
const turn = AV.chat.send({ files: [new File([bytes], 'extracto.xlsx')] });
// No text is needed: sending a financial attachment starts reading,
// validated append, categorization of the new rows, and financial analysis.
const result = await turn; // ok/reason, answer text, steps, messages, transcript
```

`chat.attach(files)` stages attachments without starting a turn. `chat.send({files})` sends those attachments with an empty user message. The attachment authorizes appending validated rows and assigning categories only to rows newly added by that append. It never authorizes replacing the ledger, deleting rows, or editing existing rows; those actions still use the visible confirmation. `chat.busy()` reports work in progress; `chat.stop()` cancels it. This API stays inside the app page and exposes no credentials. `inspect_ledger` with `kind:'statement'` and an `extract_id` returns source headers, raw rows and balance reconciliation; the model can check its reading before committing.

Run the repeatable Deno harness against the external example dataset:

```sh
deno task verify:documents --fixtures /path/to/accounting-test-data
# Explicitly include requests to the signed-in Luna account:
deno task verify:documents --fixtures /path/to/accounting-test-data --live
```

The file-only chat regression generates its own JPEG, CSV, XLSX and PDF, then calls `AV.chat.send({files})` with no text. To run it against the connected model, start the Deno host and run the focused Playwright case:

```sh
AV_PORT=4399 deno task app
AV_LIVE_DOCUMENTS=1 AV_DOCUMENT_HOST=http://127.0.0.1:4399 npx playwright test --config playwright.aurora.config.ts e2e-aurora/document-vision-live.spec.ts -g "sent with no user text"
```

The three-year first-pass matrix contains ten unrelated synthetic bank layouts and negative artifacts. Run all cases with parallel browser workers by setting `AV_DOCUMENT_WORKERS` (1–8; default 1), for example:

```sh
AV_DOCUMENT_WORKERS=4 deno task verify:first-pass --live
```

Development testing requires installed Playwright (`npm install` and its WebKit browser). If using a custom WebKit launcher, set `AV_WEBKIT_EXECUTABLE` to its absolute path. The harness starts and stops its own Deno host on an available loopback port, isolates ledger/history in an encrypted browser vault, and hashes all three input files before/after. Existing native credentials serve inference; tests never overwrite the user's saved ledger or history. The desktop runtime remains self-contained Deno; Playwright is development tooling only.

Checks cover every date, amount, account currency, running balance and description against the canonical ledger; original UYU values; rejection of wrong sign inversion; encrypted reload; CSV export with cents; exact-row removal. Live checks send CSV, workbook and PDF fixtures through chat, verify every imported row, and test attachment-only sends across JPEG, CSV, workbook and PDF without a user prompt or visible approval step.

USD-equivalent movement amounts remain labeled USD. Original operation currency/amount are separate metadata. CSV opening balance is inferred from its first balance and movement because the CSV declares no opening balance; XLSX/PDF openings are read from their metadata. A failed balance chain or incomplete interpretation prevents ingestion.
