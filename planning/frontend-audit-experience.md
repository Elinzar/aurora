# Frontend audit experience plan

## Intended outcome

Make statement updates feel continuous, give the agent clear animated action status, and let people audit every loaded date and currency from the responsive Registro view.

## Decisions

- Keep the existing Aurora palette, typography, spacing tokens, and reduced-motion behavior.
- Re-render data in place after ledger writes; only animate the view on actual navigation.
- Use a shared date-window state for Pulso and Registro, with 7 days, 30 days, 90 days, 5 months, 1 year, 3 years, all data, and a custom inclusive date range.
- Keep the existing five-month view as the initial window, with static markup and loaded data in agreement.
- Use on-device conversation history as the chat welcome page; do not seed it with a demo message, and animate it away when a new message starts.
- Keep streamed text and message entry motion legible; identify each speaker and turn Send into Stop while a response is active.
- Make the Registro density chart use the chosen currency and date window. Use daily bars for shorter windows and weekly buckets for longer windows; brushing selects the exact dates covered by those buckets.
- Preserve the last ring highlight while the pointer crosses gaps between rings.
- Prefix each Registro amount with its currency code.
- Use one curated, animated status message per agent action. Saving client memory has its own message: “Memorizando tu pedido”. Never show raw tool diagnostics as user-facing progress.
- Do not estimate remaining ChatGPT plan allowance. Record Aurora-local response usage where available and link to ChatGPT’s authoritative usage page.
- Attempt Responses server-side compaction on the existing stateless, streamed Responses flow; preserve opaque compaction items in the in-flight conversation and safely fall back if the route rejects the optional feature.

## Checklist

- [x] Inspect current UI/data/update paths and preserve existing working-tree changes.
- [x] Add plan and execution ledger before implementation.
- [x] Replace same-view entrance replay on ledger updates with in-place animated updates.
- [x] Use local chat history as the welcome page and animate it away when a new conversation begins.
- [x] Animate streamed text and message entry, identify each speaker, and let Stop/Escape interrupt a response.
- [x] Add action-specific animated agent status, including the memory-save message.
- [x] Expand the composer hit target to its full accent frame.
- [x] Add local response usage metrics and a direct ChatGPT usage-management link.
- [x] Add compactable conversation input and retain opaque compaction items safely.
- [x] Add range presets and a custom inclusive date-range dialog; quick presets apply and close immediately.
- [x] Drive Registro density and row filtering from the selected date window and currency.
- [x] Fix day-zero brush rendering and precise bucket-to-date mapping.
- [x] Prefix Registro values with UYU/USD (or the source currency code).
- [x] Keep ring highlight stable across gaps.
- [x] Make docked chat message content use the full available width as the panel resizes.
- [x] Reflow the period and currency controls on narrow windows without horizontal overflow.
- [x] Add focused unit/browser tests and run the appropriate repository checks.
- [x] Record results, limitations, and any follow-up in the execution ledger.

## Persistent memory follow-up

- [x] Inject every note's title and searchable summary without a total index cap.
- [x] Cap each description at 128 characters while retaining complete note content.
- [x] Remove app-level caps on memory count, batch size, note content and search results.
- [x] Let the agent rewrite an existing note's title, description and content by ID.
- [x] Keep memory available without requiring a search for every task; allow successive searches when useful.
- [x] Test long notes, large indexes, large batches, and repeated searches in the real tool loop.
