# Clean ingestion development
- [x] Discover startup/profile paths with CodeLens.
- [x] Disable sample data independently of development mode.
- [x] Isolate ledger/chat/history and their keys per ingestion run; retain secure OAuth login.
- [x] Add fresh-launch and explicit resume commands and documentation.
- [x] Verify native fresh boot and record tests.

Verified native profile ingest-ecdc581d-7687-41c7-b546-807abe0937a2: zero rows, loaded:false, demo:false. Protected ChatGPT login reconnected successfully. Data-profile isolation tests pass with the native suite (36 checks); no earlier profile was deleted.
