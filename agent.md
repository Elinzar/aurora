# Aurora agent handoff

Follow any repository/session `AGENTS.md` instructions. Use branch-scoped CodeLens (`cl_current`, `cl_explore`/`cl_search`, then `cl_impact` for shared changes) before broad code discovery; read exact current files before edits. This file adds release/storage guidance.

- Release from a production environment, regardless of branch: `deno task build:prod` or `deno task build:windows`. Normal `build` is a development build.
- Read `docs/windows-release.md`, `docs/storage-migrations.md` and `docs/production.md` before packaging or changing persistence.
- Keep planning tasks in `planning/` and evidence/results in `execution/`.
- Never embed user statements, sample transactions, local vaults, access/refresh/ID tokens, API keys or signing keys. Run the production snapshot audit; never print matches from a secret scan.
- Preserve native storage paths and OS-keystore service/key names across releases. Never generate a replacement key when an existing vault lost its key. Do not rotate a ledger key at restart/update.
- The storage envelope version is not a database schema version. Current JSON payloads have no numbered migration runner. Introduce one and backward-version tests before incompatible changes; preserve authenticated backups and fail safely for unknown versions.
- Close Aurora before installation/update. App releases use versioned per-user directories; installer/uninstall must preserve personal data and OS credentials.
- Bump `deno.json` for each distinct release. Build/sign/verify on a controlled release machine, test real Windows startup, sign-in, encrypted restart, upgrade and uninstall, then publish only if explicitly authorized.
- Current updates are manually downloaded installers. No automatic update endpoint or updater is configured. Never claim otherwise.
- Windows setup requires WebView2; install only the Microsoft-signed prerequisite. Do not assume Wine proves Windows rendering or credential persistence.
- Run `npm run typecheck`, `deno test -A tests/`, production UI checks, and affected browser tests. Document unsigned artifacts and any missing real-Windows verification honestly.
- Source documents in `/home/elinzar/Projects/accounting-test-data` are read-only examples. `docs/chat-testing.md` describes the actual chat API and opt-in live verification.
- For client ingestion testing, use `deno task dev:clean` (new isolated data/key profile every launch) or `dev:resume <id>` for an existing run. See `docs/clean-development.md`. Never copy client inputs into fixtures or git. OAuth login is shared; ledger profiles are isolated.

Document ingestion recovery: follow [docs/agent-ingestion.md](docs/agent-ingestion.md). Preserve originals. Verify PDF, JPEG/PNG, Excel, and CSV through real attachments plus explicit confirmation; use source pagination, explicit mapping and source-backed recovery before refusing a layout. Plans and execution evidence live in planning/document-recovery.md and execution/document-recovery.md. Do not add client statements or credentials to git/build inputs.
