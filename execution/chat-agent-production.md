# Execution ledger

## 2026-10-05 — architecture review and initial implementation
- Confirmed current branch `master`; only production branch is requested. Existing uncommitted changes include the already authorized OAuth/streaming work.
- Inventoried 27 tools and shared existing list with user before changing catalog.
- Confirmed live account lists GPT-5.6-Luna; app default pinned to it in previous task.
- Found token storage has plaintext fallback when OS keystore fails; removing this is required.
- Found stop only sets a flag; it does not abort network reads. Added abort controller plumbing (pending tests).
- Added initial mode modules, name/navigation/tour settings and custom speaker projection (pending tests).
- User added minimized/floating dashboard layout and Pretext improvements to scope.
- Working checklist: [planning/chat-agent-production.md](../planning/chat-agent-production.md).

## Credential storage security
- Native auth metadata contains no access, refresh, or identity token fields. A fresh 32-byte OS-stored master key derives per-record AES-GCM keys with HKDF-SHA-256, a fresh 32-byte salt, and a fresh 12-byte nonce; the client ID is authenticated as context.
- Linux Secret Service and Windows Credential Manager receive secret values on stdin, never in child-process arguments. If the OS store cannot accept or read the master key, credentials remain memory-only. A refresh keeps the last durable encrypted generation on disk so an interrupted refresh can still restart from it.
- The retained macOS compatibility backend uses `security -w` with its value argument; the no-secret-argv guarantee applies to the Linux and Windows targets.
- Auth writes use a 0600 temporary file, file sync, atomic rename, and a retained encrypted previous generation. Startup restores that generation if the current metadata is missing, malformed, or fails authentication. Legacy plaintext records migrate through the same encrypted write path.
- Native Deno tests cover envelope tampering and randomization, plaintext migration, memory-only fallback, and recovery after an interrupted file write.


## Chat and layout verification
- All helpers were delegated only to `gpt-6-luna` after explicit user authorization.
- 12 WebKit chat tests passed: thinking before auth/network, Stop/Escape AbortSignal, partial text, encrypted/resumable history, welcome dismissal, model list/search/custom ID, escaped custom name and message entry geometry.
- 3 isolated WebKit layout tests passed: minimized width reclaim, floating clear lane, narrow drawer behavior.
- Model-facing registry replaced with eight task-level tools; old parsing/validation are now internal pipeline services. New ledger/guidance regression coverage in progress.
- Synchronous response cancellation follows official OpenAI guidance: terminate the connection, not the background-response cancel API. [OpenAI Docs](https://developers.openai.com/api/docs/guides/background). A same-origin cancellation handshake also aborts native upstream requests.
- Production packaging and empty startup checks in progress; branch creation is deferred until implementation is validated.

## Final verification and delivery
- 26 focused WebKit browser cases pass across chat, history/settings, layout, ledger tools and production startup. One confirmation test initially selected the wrong transaction; corrected the fixture selection and reran all ten ledger tests successfully.
- Native/unit suite: 27 cases passed, followed by an additional passing early-cancellation race regression (28 total). TypeScript and Deno checks pass; git diff whitespace check passes.
- Write tools show a concrete preview and wait for confirmation. Stop cancels pending confirmation without changing ledger data. Batch edits validate atomically; imports append and deduplicate; currency totals remain separate.
- Automatic, soft, button and off presentation modes are enforced. Automatic tours finish; manual tours retain controls. Preference changes and cancellation remove active guidance.
- Development desktop rebuilt and restarted at http://127.0.0.1:38451. A live streamed ChatGPT/Luna answer passed using the protected existing credentials after restart.
- Production Linux package built at prod/aurora-veil; Windows x64 cross-build also passed. Windows runtime behavior has not been exercised on a Windows machine. Native packages require their platform webview (see docs/production.md).
- master remains development. production contains the complete implementation, pins production mode, and replaces the sample generator with an empty module; its packaged app excludes tests and fixtures.
- No crash can be guaranteed harmless during external token rotation: an OS process death between the provider rotating a refresh token and the local durable write can require signing in again. Atomic encrypted generations protect completed local writes and recover malformed/tampered/interrupted files; no plaintext fallback is written.

## Follow-up — floating width and account name
- Removed floating clear-lane margins and position-dependent dashboard sizing. Floating chat overlays the stretched dashboard; docked/minimized/narrow behavior remains covered.
- Settings shows the account name already supplied by the verified login identity. A custom name overrides it; clearing reverts to the current account name or Tu. Account defaults are session-derived rather than copied into persisted overrides; logout clears the account fallback.
- Five chat/settings checks and three layout checks passed, including account-name override/reset. TypeScript/Deno checks and development desktop build passed. Rebuilt/restarted desktop and synchronized the same fix to production.

## Follow-up — accent emphasis and highlight typography
- Restored selected-accent coloring for bold as well as italic Aurora emphasis; highlight notes use the same accent tokens.
- Shared safe prose formatting between chat, resumed history and presentation messages, so restored conversations and annotation messages retain emphasis without accepting HTML.
- Highlight annotations reserve Pretext-measured text height before spotlight placement, cache preparation, and remeasure width/font changes.
- 19 streaming/tool/presentation browser cases passed, including all three accents, annotation Pretext sizing and HTML injection rejection. Five chat/history/settings checks passed, including restored bold emphasis. Type checks and both desktop builds passed.

## Follow-up — unboxed accent text
- Inline code in Aurora replies and highlight annotations now uses the selected accent with no border, padding or background box. Bold/italic emphasis stays accented.
- Browser verification passed for all three accents, including zero border/padding on inline code. Both builds passed; synchronized production and restarted desktop.

## Follow-up — richer smoke palette
- Confirmed a clean, committed baseline at 2c36b03 before editing. Increased dark-mode smoke chroma and slightly raised lightness while preserving the existing hues; light theme and semantic/UI accents stay unchanged.
- Both desktop builds passed. Rebuilt native app starts with WebGL active, the updated palette, and no JavaScript errors. An older static-preview startup test hits a missing native API (404); checked the actual Deno host instead.

## Follow-up — live Markdown
- Streaming now formats each revealed prefix safely rather than appending raw Markdown until completion. Open inline code/bold are provisionally closed for display; ordered/unordered lists preserve separate rows throughout streaming and final rendering.
- Letter settle animation retains each visible grapheme's start time while markup updates. Reduced-motion and cancellation behavior stay covered.
- 13 chat/streaming/history checks plus the new in-progress Markdown regression passed. Type checks and both builds passed; rebuilt/restarted desktop and synchronized production.
