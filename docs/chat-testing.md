# Chat API and document verification

`window.AV.chat` drives the same composer, attachments, model/tool loop and visible confirmations as a person using Aurora. Await `window.AV.ready` to inspect the initialized app; `chat.send` does this automatically.

```js
const turn = AV.chat.send({
  text: 'Leé este extracto, verificá los saldos e importá los movimientos.',
  files: [new File([bytes], 'extracto.xlsx')],
});
// Review the visible write preview, then click Sí in the app, or explicitly:
AV.chat.confirm(true); // false rejects the currently pending write
const result = await turn; // ok/reason, answer text, steps, messages, transcript
```

`chat.attach(files)` stages attachments without importing them. `chat.busy()` reports work in progress; `chat.stop()` cancels it. This API stays inside the app page and exposes no credentials. It does not bypass write confirmation. `inspect_ledger` with `kind:'statement'` and an `extract_id` returns source headers, raw rows and balance reconciliation; the model can check its reading before committing.

Run the repeatable Deno harness against the external example dataset:

```sh
deno task verify:documents --fixtures /path/to/accounting-test-data
# Explicitly include requests to the signed-in Luna account:
deno task verify:documents --fixtures /path/to/accounting-test-data --live
```

Development testing requires installed Playwright (`npm install` and its WebKit browser). If using a custom WebKit launcher, set `AV_WEBKIT_EXECUTABLE` to its absolute path. The harness starts and stops its own Deno host on an available loopback port, isolates ledger/history in an encrypted browser vault, and hashes all three input files before/after. Existing native credentials serve inference; tests never overwrite the user's saved ledger or history. The desktop runtime remains self-contained Deno; Playwright is development tooling only.

Checks cover every date, amount, account currency, running balance and description against the canonical ledger; original UYU values; rejection of wrong sign inversion; encrypted reload; CSV export with cents; exact-row removal. Live checks send all three attachments through chat, assert that rows stay unchanged until visible confirmation, verify all 267 committed rows, and exercise model-driven categorization and UI guidance.

USD-equivalent movement amounts remain labeled USD. Original operation currency/amount are separate metadata. CSV opening balance is inferred from its first balance and movement because the CSV declares no opening balance; XLSX/PDF openings are read from their metadata. A failed balance chain or incomplete interpretation prevents ingestion.
