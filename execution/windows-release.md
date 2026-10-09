# Windows release execution ledger

## Delivered

- Production environment/build path retained; an additional branch is not required. Existing development remains `master`.
- `deno task build:windows` cross-builds the production x64 launcher/runtime, bundles a Microsoft WebView2 bootstrapper and creates a per-user NSIS setup EXE with uninstall registration and Start menu shortcuts.
- Production source audit checks the allowlisted snapshot for recognizable secrets, private keys and state/fixture directories. It asserts production mode and the empty sample generator before embedding files.
- Fixed native vault key reuse after restart/update, with missing/corrupt-key protection and no plaintext fallback. Windows PowerShell explicitly initializes the WinRT credential types.
- Added `docs/windows-release.md`, `docs/storage-migrations.md` and `agent.md`; updated `docs/production.md`.

## Build evidence

Deno 2.9.7 / NSIS 3.12, Linux build host:

- Production source snapshot: **133 files**, production mode, **zero sample rows**; credential audit passed.
- Windows package cross-build passed; setup compiler emitted no warnings.
- Installer: `prod/Aurora-1.1.0-windows-x64-setup.exe`, **39,871,972 bytes**.
- SHA-256: `cc973c307c5815ddb165810e7907d337c212565f11747a9a05f14d97a3c95c22`.
- Corresponding checksum file: `prod/Aurora-1.1.0-windows-x64-setup.exe.sha256`.
- 7-Zip recognized a valid NSIS 3 Unicode/LZMA archive containing only installer plugins, the Microsoft prerequisite, launcher, runtime DLL and uninstaller. Application payload includes no root test fixtures or native personal state.
- Linux production desktop build passed. A real packaged first boot with an isolated data directory logged `txns:0`, `loaded:false`, `demo:false` and initialized WebGL and native encrypted storage.
- Development desktop rebuilt/restarted; its existing encrypted demonstration ledger restored successfully instead of being regenerated, exercising durable native key reuse.

## Refreshed installer — 2026-10-07

- Rebuilt `prod/Aurora-1.1.1-windows-x64-setup.exe` after adding model-written memory descriptions and showing them in the chat confirmation card.
- Production snapshot audit passed: 133 files, production mode, zero sample rows; credential audit passed. NSIS compilation emitted no warnings.
- Installer size: **25,732,081 bytes**. SHA-256: `3f9e00e1e7385b62ee70b7557eba00f820cfc4630c5976d423881f87219c516d`.
- `file` identified a Windows PE NSIS installer; `7z t` validated all 8 packaged files; `sha256sum -c` passed against the generated checksum file.
- This was a Linux cross-build and archive verification; no Windows machine was used for a live install test.

## Tests

- Type checks passed; native/security suite **32 passed**.
- New key tests cover cross-process-equivalent key reuse, concurrent initialization, missing/corrupt-key refusal, and unavailable-store behavior.
- New production audit test rejects fabricated API credentials and personal-state directories without printing secret values.
- Production browser tests **2 passed**: fresh production has no rows/demo button; a saved development demo is ignored in production.
- Wine lifecycle tests use an isolated prefix and a simulated pre-existing WebView2 registry entry. They verify installation/reinstallation payload hashes and that an outside-install-directory user-data sentinel survives uninstall. This does not test the absent-runtime installation path or Windows Credential Locker.

## Release limits

The installer is unsigned. A public release still needs trusted publisher signing, a hosted HTTPS distribution location, and real Windows checks for startup/rendering, native credential persistence, user sign-in, import, upgrade and absent-runtime prerequisite installation. No real Windows machine or publisher certificate was available. Nothing was uploaded/published. Updates are manual installer replacements; no auto-update feed is configured.

The current encrypted JSON records require no SQL migration for this release. Future incompatible schema/envelope/path/key changes require a versioned, validated and interruption-safe migration, described in the storage documentation. This fix cannot recover previously stranded ciphertext without its original key.
