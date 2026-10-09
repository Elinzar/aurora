# Aurora agent memory

Aurora keeps a durable profile so each conversation can pick up the client's preferences, useful categorization rules and statement layouts. It follows Pi `pi-memory-cc`'s index-first flow: inject every note's short description into the system instructions, retrieve full notes when the current task needs their details, and maintain memory during ordinary work without a separate extraction model call. The index has no app-level total-character or item-count cap; only each description is capped at 128 characters. Stored content, note count, batch size, and search results have no small app-defined limit.

## What Aurora remembers

The model can store seven kinds of reusable notes through `manage_memory`:

- `preference` and `feedback`: explicit choices, corrections and confirmed ways the client wants Aurora to work.
- `account`: stable bank/product labels the client uses. Never account or card numbers.
- `statement_format`: verified issuer/product clues, column headings, date and sign conventions, currency behavior, balance handling and a stable mapping.
- `merchant_rule`: a confirmed category preference or a repeatedly validated merchant-to-category rule.
- `financial_pattern`: a cautious summary of repeated activity, with its observation count and time window.
- `analysis_style`: preferences for the wording, grouping or presentation of financial analysis and exports.

The complete index is present before the first model response and contains every note's type, title and description. The description is a compact, searchable summary: it should identify the topic and distinctive rule or learning well enough for a future agent to recognize relevance and formulate a query for the full note. The agent has memory available and searches when it needs detail or wants to verify how a remembered rule applies; it does not need to search for every task. The memory tool remains available after every search result, with no special per-task search quota. It should save a confirmed user correction immediately, save a statement profile after a complete validated import, and save an inferred merchant rule or financial pattern only after the evidence thresholds in the system instructions are met. A `manage_memory` save can update any number of notes atomically; separate calls can be used when that is more practical. The memory API rejects statement profiles without `verified_document` basis, inferred merchant rules with fewer than three observations, and inferred financial patterns without three observations across two periods. The source document and current ledger always outrank memory. A remembered mapping is a useful starting point, never proof that a different statement uses the same columns. The client can explicitly ask Aurora to ignore memory for one task.

Each saved memory includes a Spanish `description` written by the model. Aurora returns that description with the successful save and shows it in the animated chat confirmation card, so the client can see what was remembered. Descriptions are limited to 128 characters and pass through the same privacy redaction as memory content. They default to the title when loading older records that do not have this field. `content` holds the complete useful note—context, evidence, scope, exceptions and how to apply it—and has no small app-defined length cap. The model can rewrite a note's title, description and content by passing its existing `id` to `save`; the ID is returned by `search` and `list`.

Memory is not the ledger. It must not contain transaction rows, full transaction descriptions, statement images/files, transaction IDs, account/card numbers, exact balances or exact amounts. Financial patterns are aggregates. A missing memory or a failed save must never block an import.

## Storage and privacy

The payload is one versioned `agent-memory` record in Aurora's existing vault. The native host seals it with the OS credential store; browser-only operation uses the non-exportable browser key in IndexedDB. If neither protected store is available, the vault reports failure and memory only lasts for the current session. The app does not write memory content as plain JSON to `localStorage`.

When Aurora chats with ChatGPT, the complete index is sent as part of that request's system instructions. Full note content is sent when Aurora retrieves matching notes through `manage_memory search` or the client asks to inspect the complete memory. Memory does not create an extra model call. Anything sent to the model counts toward the request context and is subject to the connected ChatGPT service's handling of that request.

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
      "description": "BROU separa débitos y créditos; el saldo final va aparte.",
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
