# Fresh development sessions for ingestion testing

From the repository root, close the previous Aurora window and run:

```sh
deno task dev:clean
```

This rebuilds the current development code and opens the desktop app with **no demonstration rows or demo button**. Every invocation creates a new `ingest-<uuid>` data profile, with an empty ledger, chat and import history. It does not delete earlier runs or reset the existing OpenAI login.

The console prints the profile ID, encrypted data location, and a resume command:

```sh
deno task dev:resume ingest-<uuid>
```

Resume loads an existing run without sample data; it does not create a new empty profile. Profiles live under the normal native config directory at `aurora-veil/profiles/<id>/vault/`, outside the repository. Each has its own OS-keystore data-key identifier. Deleting data within one profile does not delete another profile's key. OAuth credentials retain their existing protected location; signing out affects the shared OpenAI login.

The app remains in development mode (`AV_MODE=development`) while `AV_DEMO=0` disables samples. `AV_DATA_PROFILE` selects the native ledger profile. Default development and production launches keep their existing storage paths and behavior. Production always disables samples.

For repeatable tests: start fresh, attach the client's document through chat/import, review the preview and balance reconciliation, confirm import, and inspect the resulting rows. Close that run and execute `dev:clean` for the next attempt. Use `dev:resume` if you want to inspect the previous result. Do not run simultaneous model sessions against the shared login.

Client statements, imported data and exports must remain outside git and installer inputs. Profiles are encrypted local personal data, not test fixtures. Keep terminal/debug logs private: they may contain filenames or UI diagnostics. Nothing in the fresh-session command copies client files into the repository or modifies their originals.
