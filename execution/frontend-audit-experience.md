# Frontend audit experience execution ledger

## 2026-10-06 — implementation and verification

### Baseline and safety

- Branch: `master`.
- The working tree already contained user/previous-agent changes, including `index.html`, `src/app/wire.js`, `src/app/files.js`, screenshots, and ingestion specs. Those edits were preserved.
- CodeLens index was active and fresh before discovery; blast radius was checked for shared redraw, range, chart, chat, and Responses modules.
- Official OpenAI documentation confirms ChatGPT usage is managed in ChatGPT Settings → Usage; Aurora has no documented remaining-quota endpoint. The app will not invent a remaining-use number.

### Scope

- See [the implementation plan](../planning/frontend-audit-experience.md).

### Verification

- `npm run typecheck` — passed (`tsc --noEmit` and `deno check --check-js host/main.js`).
- `git diff --check` — passed.

- Focused unit tests for Responses/compaction, usage accounting, and action captions — 12/12 passed.
- `npx playwright test --config playwright.aurora.config.ts e2e-aurora/frontend-audit.spec.ts --workers=1` — 6/6 passed. Covers custom range, 1-year/3-year/all-history quick actions and modal closure, currency, long-range density, first-bucket brushing, composer focus, same-view refresh, ring highlight stability, and the animated memory-save message.
- Full `npm test` — 304 passed, 43 failed, 25 skipped, and 7 did not run. Failures span existing agent, ingestion/recovery, navigation, integrity, and sign-in tests; they remain for separate baseline triage and are not hidden by the focused UI pass.

### Follow-up

- The visible action status and local usage meter are informative UI, not an authoritative estimate of remaining ChatGPT subscription allowance. Aurora links to the official ChatGPT usage page instead.
- The full end-to-end suite is not green; investigate its 43 failures against a clean baseline before attributing them to this frontend work.

## 2026-10-07 — remaining UI checks and corrections

### Changes

- Connected the audit preset buttons directly to the selected date window and close the modal immediately after a successful selection.
- Kept five months as the initial window and synchronized the HTML pressed state and labels with the loaded 150-day range.
- Wrapped the period and currency controls on narrow windows. The previous single row overflowed the 390px main column by 57px.
- Made choosing one or several files from “Tu extracto” import directly while offline; chat attachment confirmation remains a separate flow.
- Corrected the E2E mocks for the Deno cancellation endpoint and added a deterministic streamed response to the console-error test. These 404s came from the static test server, which does not run the Deno host routes.
- Replaced two obsolete UI assertions: the first chat view now verifies local conversation history instead of a demo greeting, and the presentation test uses the current `present_insight` sequence tool rather than the removed `walkthrough` tool.

### Verification

- Six regression tests passed for default range updates, 390px layout, single/multiple file selection, and the folded-agent busy state.
- Frontend audit, responsive layout, and chat streaming suites — 18/18 passed. This covers dynamic same-view refresh, quick/custom date ranges, currency, density, brushing, ring focus, composer hit target, streamed Markdown, Stop/Escape, reduced motion, action status, and panel resize.
- The updated chat welcome-history and automatic presentation-sequence checks — 2/2 passed.
- The parser-diagnostic privacy check — 1/1 passed through its configured 64-step adversarial loop; raw parser errors stay out of the transcript.
- Focused Responses/compaction, local usage, and action-caption unit tests — 12/12 passed.
- `npm run typecheck` and `git diff --check` — passed.
- The last full `npm test` run, before these follow-up corrections, reported 309 passed, 40 failed, 25 skipped, and 7 not run. The failures included agent, document-recovery, integrity, and sign-in tests. A full run has not been repeated after the targeted fixes, so the repository-wide suite is not claimed green.

### Follow-up

- Remaining subscription allowance is not exposed to Aurora; the UI reports only usage metadata returned to the local app and links to ChatGPT’s usage page.
- Rerun the complete suite after unrelated agent/document/sign-in failures are triaged; keep the focused UI results above as the verified result for this change.

## 2026-10-07 — persistent action progress and memory confirmation

### Changes

- Keep the current high-level action caption in the animated chat status through the tool result and while Aurora prepares its answer. Successful actions show `· listo`; failed actions remain visibly in a retry state. The activity status now fades out instead of vanishing abruptly when streamed text begins.
- Add a separate animated memory confirmation card only after `manage_memory` reports a successful save. It distinguishes a protected save for future conversations from a session-only save, so the UI does not claim durable memory when persistence was unavailable.
- Make the confirmation explicit: it now says `Guardé tu pedido en memoria`, with the future-conversation/session scope stated alongside it.
- Require the model to provide a short Spanish `description` for each memory in `manage_memory` saves; persist and return it, then show up to three saved descriptions in the confirmation card.
- Older memory records remain readable; missing descriptions use the memory title, so the optional field does not require a vault version migration.
- Use a valid client preference in the save-flow fixture; a client-stated `statement_format` is correctly rejected unless it came from a verified document.

### Verification

- `npm test -- e2e-aurora/frontend-audit.spec.ts` — 7/7 passed, including checks that action progress remains visible while the next model response is pending and that a successful memory save gets its own animated confirmation with the saved description.
- `npm test -- e2e-aurora/profile-memory.spec.ts e2e-aurora/frontend-audit.spec.ts` — 11/11 passed. This also verifies that the tool exposes and persists the model's description, the UI displays it, old saves fall back to the title, and privacy redaction applies to descriptions.
- `node --test tests/action-status.test.mjs` — 2/2 passed.
- `npm run typecheck` and `git diff --check` — passed.

## 2026-10-07 — interrupted turns and repeated memory search

### Changes

- A completed tool now yields the chat caption to “Integrando los resultados”; if the model repeats a skipped memory search, the caption changes to “Continuando con el análisis” instead of making the completed search look active.
- After its first memory search, Aurora removes that action from the remaining tool schema for the turn. A repeated request is answered locally with the prior result and does not run another search.
- If the model ignores that restriction and repeats the memory action again, Aurora removes the whole memory tool but keeps the ledger tools available for one more continuation. A second repeat triggers a final no-tools response, so this loop cannot consume all 64 agent steps.
- A stopped turn now persists the original model context and a brief interruption note. For attachment-only turns, the encrypted transcript retains the internal file context for continuity while reopened chat history displays only the user-facing message and filenames.
- The system instructions direct follow-ups to inspect current ledger/import state before claiming files or loaded data are absent, and to continue without duplicating rows.

### Verification

- `npx playwright test e2e-aurora/profile-memory.spec.ts e2e-aurora/frontend-audit.spec.ts` — 13/13 passed, including three forced memory-search calls (only one executes; the circuit breaker produces a final response) and cancellation during a pending model request.
- `npm run typecheck` — passed (`tsc --noEmit` and `deno check --check-js host/main.js`).
- `git diff --check` — passed.

## 2026-10-07 — complete, editable client memory

### Changes

- Removed the 64-note, 900-character content, 25,000-character index, 12-result search, and 32-note batch caps. The encrypted vault now stores and returns every valid memory note; descriptions remain capped at 128 characters.
- Defined `description` as a concise but distinctive index summary and `content` as a complete reusable note with context, evidence, scope, exceptions, and terms useful for finding it later.
- Added ID-based updates so the model can rewrite a note's title, summary, and full content. `search` and `list` return IDs for this purpose.
- Removed the memory-search circuit breaker that hid search after its first use and forced a final response. The system instructions say memory is available when recall is useful, without requiring routine searches; the tool remains available after each search result.
- Updated the memory tool guidance, system instructions, and memory documentation to match this behavior.

### Verification

- `npm run typecheck` — passed (`tsc --noEmit` and `deno check --check-js host/main.js`).
- Focused memory and frontend regression run — 15/15 passed (`e2e-aurora/profile-memory.spec.ts` + `e2e-aurora/frontend-audit.spec.ts`). Memory coverage includes ID-based rewrites, 128-character summaries, a 150-note atomic save, an index above 25,000 characters, complete formatted notes above 900 characters, all search matches, and three successive memory searches in one agent turn.
- `git diff --check` — passed.
