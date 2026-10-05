# Storage versions, migrations and backups

## Current storage

Aurora does not currently use SQLite or a server database. It stores encrypted JSON records and native OAuth metadata. SQL migration files are therefore unnecessary for this release, but changes to these JSON formats, encryption envelopes, key identifiers or paths can require **data migrations**.

| Layer | Current format | Compatibility |
|---|---|---|
| Ledger `extract` | `{source,demo,txns}`; each row `[timestamp,description,category,account,currency,amount,auditMetadata?]` | Current reader accepts legacy six-field rows; the optional seventh field preserves balance/source/original-currency evidence. No destructive migration required. |
| View `view` | `{view,cur,days}` | Missing fields use supported defaults. |
| Chat `thread`, `chats` | Thread message array; conversation array with id/title/time/message rows | Treat message/tool shapes as persistent contracts. |
| Import `maps`, `extracts` | Mapping object and recent-import history array | Preserve unknown fields during future transformations. |
| Data encryption | `av1.<iv>.<ciphertext+tag>`; AES-256-GCM with record name authenticated | Envelope version is separate from plaintext schema version. |
| OAuth metadata | `storage_version:4`, `credential_blob` and non-token metadata; encrypted `.previous` recovery generation | Existing reader migrates older credential storage when it can recover valid tokens. |
| Credential envelope | `version:1`, salt, nonce, ciphertext | Salted key derivation and authenticated encryption; never copy plaintext tokens into migration files. |

The ledger payload currently has **no explicit schemaVersion or numbered migration runner**. Do not infer that encryption `av1` is a ledger schema. A future incompatible ledger change must introduce a versioned payload and migration runner before shipping; neither is claimed as implemented here.

## Locations and keys

Native storage follows existing paths to preserve compatibility:

- Windows: `%USERPROFILE%\.config\aurora-veil\` by default.
- Linux: `$XDG_CONFIG_HOME/aurora-veil/`, or `$HOME/.config/aurora-veil/`.
- `auth.json`, `auth.json.previous`, `host-id` and encrypted `vault/*.av` are outside the application install directory.
- On Windows, if `HOME` or `XDG_CONFIG_HOME` is explicitly defined it takes precedence over `USERPROFILE`; do not change launch environments during an upgrade without a path migration.

Windows uses the user-specific WinRT PasswordVault/Credential Locker, Linux Secret Service, and macOS Keychain. The service is `aurora-veil`; the ledger key identifier is `aurora-veil.data-key`, and the auth encryption key is `chatgpt.encryption-key`. They are distinct secrets. The Windows host explicitly loads the WinRT credential types before using PowerShell. See [Microsoft PasswordVault](https://learn.microsoft.com/en-us/uwp/api/windows.security.credentials.passwordvault).

The browser-only development fallback stores encrypted `av.vault.*` values in localStorage and a non-extractable key in IndexedDB. Those are scoped to the browser profile and origin; changing ports or clearing the profile can make them unavailable. Native release persistence uses the host vault and is independent of versioned install directories and loopback ports.

## Existing migrations and this release

`src/app/vault.js` migrates legacy plaintext browser keys (`av.v1`, `av.agent.thread`, `av.bankmaps`, `av.extracts`) into protected records, removing old values only after successful protection. `host/lib/auth.js` handles older token formats and encrypted recovery. This release preserves envelope versions, paths and key names, and makes the optional ledger audit fields backward-readable. **No new bulk database migration is needed.**

This release fixes native ledger key loading: an existing key is reused after restart/update. Previously the loader generated a replacement key on a fresh process, which could strand older ciphertext. The fix cannot decrypt records whose original key was already overwritten. Such files must be preserved; recover from a matching key/backup or reimport the source document. Never solve decryption failure by resetting keys or silently overwriting old records.

## Requirements for future incompatible changes

Before an incompatible change, add a plaintext `schemaVersion` inside the encrypted payload, with legacy unversioned data recognized as a defined old version. Keep explicit ordered migration functions and fixtures for each supported version.

A migration must:

1. Detect version and required key availability before writing; refuse unknown/newer versions without deleting data.
2. Make a pre-upgrade encrypted backup, preserving the original key and record identifiers. Authenticate and validate old records first.
3. Transform in memory, preserve amounts/currencies/dates and unknown metadata, validate totals, row counts and balance evidence.
4. Write to a unique temporary file, flush it, atomically replace the destination where supported, and retain recovery data until the new version is read successfully.
5. Be repeatable after interruption. Record completion only after successful replacement; never run the same transformation twice accidentally.
6. Test clean install, every supported older schema, interrupted migration, missing key, corrupt ciphertext, partial writes and incompatible downgrade.

Renaming an encrypted record changes authenticated data and requires decrypt/reseal with the old name. Changing OS-keystore identifiers or storage paths requires an explicit compatibility reader and migration. Migrating to SQLite in the future requires its own schema version/table or `PRAGMA user_version`, transactional migrations, and a documented import from these existing records.

## Backup and restore

Close Aurora before copying its native data directory. An encrypted-file backup alone is **not portable**: its matching OS-held keys are required, usually on the same user account and machine. Installer updates/uninstall deliberately preserve both data and keys. Maintain OS/profile backups for full recovery. CSV export is useful for portable movement data but does not include the full chat history, settings or all audit metadata; reimport it as data, not as a full profile restore.

Do not distribute personal backups, encryption keys, `auth.json`, or source statements with a release. Never put them in git, installer inputs, test reports or logs. Reauthenticate on a new machine rather than copying OAuth tokens.
