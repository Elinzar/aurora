# Aurora agent memory

Aurora keeps a compact, durable profile so each conversation can pick up the client's preferences, useful categorization rules and statement layouts. The approach follows the Pi `pi-memory-cc` extension's core loop: inject an indexed memory into the system instructions, search it when relevant, and maintain it during ordinary work without a separate extraction model call.

## What Aurora remembers

The model can store seven kinds of reusable notes through `manage_memory`:

- `preference` and `feedback`: explicit choices, corrections and confirmed ways the client wants Aurora to work.
- `account`: stable bank/product labels the client uses. Never account or card numbers.
- `statement_format`: verified issuer/product clues, column headings, date and sign conventions, currency behavior, balance handling and a stable mapping.
- `merchant_rule`: a confirmed category preference or a repeatedly validated merchant-to-category rule.
- `financial_pattern`: a cautious summary of repeated activity, with its observation count and time window.
- `analysis_style`: preferences for the wording, grouping or presentation of financial analysis and exports.

The agent searches this memory once per import task or batch, not once per file, and at the start of relevant financial tasks. It should save a confirmed user correction immediately, save a statement profile after a complete validated import, and save an inferred merchant rule or financial pattern only after the evidence thresholds in the system instructions are met. It can save up to 32 memories in one `manage_memory` call, with a single vault write for a batch of attachments. The memory API rejects statement profiles without `verified_document` basis, inferred merchant rules with fewer than three observations, and inferred financial patterns without three observations across two periods. The source document and current ledger always outrank memory. A remembered mapping is a useful starting point, never proof that a different statement uses the same columns. The client can explicitly ask Aurora to ignore memory for one task.

Memory is not the ledger. It must not contain transaction rows, full transaction descriptions, statement images/files, transaction IDs, account/card numbers, exact balances or exact amounts. Financial patterns are aggregates. A missing memory or a failed save must never block an import.

## Storage and privacy

The payload is one versioned `agent-memory` record in Aurora's existing vault. The native host seals it with the OS credential store; browser-only operation uses the non-exportable browser key in IndexedDB. If neither protected store is available, the vault reports failure and memory only lasts for the current session. The app does not write memory content as plain JSON to `localStorage`.

When Aurora chats with ChatGPT, the compact memory block is sent as part of that request's system instructions so the model can use it. Memory does not create an extra model call. Its contents therefore count toward the request context and are subject to the connected ChatGPT service's handling of that request.

## Managing memory

In chat, the client can ask Aurora what it remembers, ask it to forget a particular preference or pattern, or ask it to forget everything. `manage_memory` supports `list`, `search`, `save`, `forget` and `clear`. Reading and automatic learning do not require a confirmation; deleting selected memories or clearing the full profile uses the app's confirmation step.

The full data reset in Ajustes removes `agent-memory` together with the ledger and conversation. Clearing only the ledger keeps reusable preferences and statement formats. Starting a new chat clears only the transcript.

## Record format and migrations

The encrypted vault payload currently has this logical shape:

```json
{
  "version": 1,
  "items": [
    {
      "id": "mem-…",
      "type": "statement_format",
      "title": "Banco República · movimientos",
      "content": "CSV con fecha ISO y débito/crédito separados; saldo final excluido del importe.",
      "confidence": "high",
      "evidenceCount": 1,
      "basis": "verified_document",
      "periodsObserved": 1,
      "createdAt": "2026-10-06T00:00:00.000Z",
      "updatedAt": "2026-10-06T00:00:00.000Z"
    }
  ]
}
```

There is no database table or external database migration. The vault stores the record in its existing encrypted-file format. A future incompatible memory payload must add an explicit migration before increasing `version`; an unknown version is preserved and not overwritten. Full reset or `manage_memory clear` erases the record.
