# Windows installation, distribution and updates

## Build and install

The release path is a **production environment**, independent of branch name. `master` can remain the development branch. The existing `production` branch is optional; no separate branch is required to produce a clean release.

```sh
deno task app:prod              # production-mode local host
deno task build:prod            # native package for this OS
deno task build:windows         # Windows x64 EXE installer
```

Use Deno Desktop 2.9.7 (the version used for this release) and NSIS 3. Set `MAKENSIS` to the compiler path when it is not on PATH. On Windows this is commonly `C:\Program Files (x86)\NSIS\makensis.exe`; on Linux, `makensis`. A relocated Linux NSIS installation also needs `NSISDIR` pointing to its share/nsis directory. Deno supplies the Windows runtime during cross-compilation; Windows users do not install Deno, Node, Python or NSIS. See [Deno distribution](https://docs.deno.com/runtime/desktop/distribution/) and [NSIS command-line usage](https://nsis.sourceforge.io/Docs/Chapter3.html).

The installer and SHA-256 file are produced under `prod/`:

- `Aurora-<version>-windows-x64-setup.exe`
- `Aurora-<version>-windows-x64-setup.exe.sha256`

The version comes from `deno.json`. The full app is embedded in a runtime DLL beside its launcher; distributing the launcher EXE alone does not distribute the app. The setup EXE includes both files and the Microsoft WebView2 bootstrapper.

Run setup normally, close Aurora first, and open Aurora from the Start menu. The default install is per user at `%LOCALAPPDATA%\Programs\Aurora`, with no administrator elevation. App files live in `versions\<version>`. Windows Settings lists Aurora for uninstall. Silent installation: `Aurora-<version>-windows-x64-setup.exe /S`. An optional `/D=C:\chosen\path` must be the final argument. Per-user privileges follow [NSIS RequestExecutionLevel](https://nsis.sourceforge.io/Reference/RequestExecutionLevel).

Windows x64 with Windows PowerShell 5.1 and a working Windows Credential Locker is the target. WebView2 is checked in the Microsoft registry locations. If absent, setup validates the bundled bootstrapper's Microsoft Authenticode signature before invoking it; Internet access is needed to download the runtime. Existing runtime installations permit offline app installation. An unavailable prerequisite aborts setup before app installation. Evergreen WebView2 receives updates from Microsoft; see [Microsoft runtime distribution](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution).

## Production cleanliness and credentials

The builder takes an allowlisted source snapshot, pins production mode, replaces the sample generator with an empty implementation, and audits the snapshot before compilation. Root datasets, tests, screenshots, local configuration, user vaults and authentication files are excluded. Production starts empty on a fresh profile and has no demonstration button. A saved development demonstration ledger is ignored in production. Existing user data can still restore normally; production does not erase a user's ledger.

The audit rejects recognizable API keys, JWT tokens and private keys without printing their values. It is a guard rather than a guarantee against every possible encoded secret; review runtime inputs and the embedded-file listing as part of a release. Never add credentials to `host/`, `src/`, `shared/` or `vendor/`; those are release inputs.

Each user signs in independently. Tokens are handled only by the native host, encrypted with a salted authenticated envelope and an OS-keystore master key. The page sees status and identity, not tokens. If the OS store is unavailable, credentials remain in memory rather than falling back to plaintext disk. Ledger data uses a separate durable OS-keystore key, reused across restarts and upgrades. A missing/corrupt existing key must not be replaced automatically.

## Distribution and signing

Distribute the setup EXE and checksum through an HTTPS download page or an explicitly published repository release. Include the version, release notes, supported platforms, migration compatibility and checksum. This task creates local artifacts; it does not publish them or configure a hosting account.

The current generated installer is **unsigned**. Public releases should sign the app launcher, runtime DLL and generated uninstaller before packaging, then sign the final installer and regenerate its checksum. Use a trusted code-signing certificate or signing service. Keep the certificate/private key outside the repo and build snapshot. NSIS supports signing its generated uninstaller with `!uninstfinalize`; configure that in the release signing environment. Signing is not configured in this repository because no publisher certificate was supplied.

Typical Windows SDK commands (replace the timestamp endpoint with the certificate provider's RFC 3161 service):

```powershell
signtool sign /a /fd SHA256 /tr https://timestamp.example.com /td SHA256 .\Aurora-<version>-windows-x64-setup.exe
signtool verify /pa /v .\Aurora-<version>-windows-x64-setup.exe
Get-FileHash .\Aurora-<version>-windows-x64-setup.exe -Algorithm SHA256
```

Use the actual provider endpoint, not the example above. A SHA-256 checksum detects corruption but does not replace a publisher signature. Microsoft documents [SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) and [timestamping](https://learn.microsoft.com/en-us/windows/win32/seccrypto/time-stamping-authenticode-signatures).

## Updating and rollback

Aurora currently uses **installer-based updates**; there is no background updater, configured update feed, or silent download of app code.

1. Increase `deno.json` version; do not reuse a published version number for different code.
2. Check migration compatibility in [storage migrations](storage-migrations.md). Test an existing encrypted profile with the new build.
3. Run native/security tests and production startup/browser checks, build the installer, sign it for a public release, and verify its checksum.
4. Test clean install, launch, sign-in, import, close/reopen, upgrade, and uninstall on real Windows. Test WebView2 both present and absent.
5. Publish the installer and checksum with release notes. Users close Aurora and run the new installer, which changes the Start menu shortcut only after copying app files successfully.

The installer retains previous version directories for rollback and never touches the user-data directory or OS credential entries. Uninstall removes managed application versions and shortcuts while retaining personal data and WebView2. To erase personal data, use Aurora's explicit data deletion and sign-out controls before uninstalling.

For a compatible rollback, close the app and launch the previous EXE from `versions\<previous>`, or reinstall that release to restore its shortcut. First consult its schema compatibility: an older app may drop new fields when saving. An incompatible downgrade requires a same-account pre-upgrade backup and the matching OS keys; do not downgrade a modified profile blindly. Failed setup does not intentionally delete a working previous version. A repeated install of the same version is a repair; close the app first.

Automatic updates are a future feature. Before adding one, choose an HTTPS endpoint, signed manifests/artifacts, explicit user consent, close/relaunch handling, rollback policy and migration preflight. Do not turn arbitrary downloaded JavaScript into an update mechanism.

## Verification for this artifact

The Windows package and setup EXE were cross-built on Linux using Deno 2.9.7 and NSIS 3.12. The production snapshot audit passed. Native tests include key reuse across restarts and refusal to overwrite lost/corrupt keys. Installer extraction and Wine lifecycle checks are recorded in `execution/windows-release.md`.

Wine checks are packaging checks, not certification of WebView2 or the Windows Credential Locker. Real Windows sign-in, native rendering and absent-runtime installation still require a Windows machine before a public release. No Windows VM or signing certificate was available in this workspace.
