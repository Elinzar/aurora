# Ingestion completion and latency

## Acceptance

- Send financial attachments with no user prose, using gpt-6-luna in a fresh isolated profile.
- Every valid file must finish, append its movements, and retain model-chosen categories and account names.
- Check exact values against independent synthetic truth; real-file counts alone are not proof of correct transcription.
- Record user steers, model requests, elapsed time, source hashes and per-file outcomes.
- Preserve source documents and the user's live data. Do not commit or build an installer during this investigation.

## Work

- [x] Inspect the previous failed trace and current tool contracts.
- [x] Fix exclusion-only calls, heuristic coverage gates and source evidence lost during compaction.
- [x] Keep live attachment state available to the model and detect repeated no-progress states.
- [x] Report incomplete ingestion as incomplete, never a successful full import.
- [x] Run targeted regression tests, exact-value fixtures and the four-file live reproduction.
- [ ] Document measured outcomes, unsuccessful iterations and remaining limitations.
