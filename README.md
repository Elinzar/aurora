# Aurora

**A personal finance agent that reads your bank statement, draws it, and explains the numbers on screen — never over them.**

Aurora is a self-contained desktop app — a Deno host with a Chromium web view — built around one idea: you open your bank statement and ten seconds later you know how the month is going and what you can do about it. Everything else in the product exists so you can distrust the number.

![Aurora — Pulso view](capturas/01-apertura.png)

## What it does

- **Pulso** — one verdict, the sentence that explains it, four figures, a lever that recalculates the month while you drag it, the daily flow, a Pareto split of where the money goes, and four findings with their cause.
- **Órbita** — the fixed monthly load, its month-by-month evolution, and recurring charges detected by repetition in the user's own movements.
- **Registro** — 90-day density with brush, filters, and a per-category detail.
- **Agent** — eight statement-oriented tools. It can point at one element, several, or a step-by-step tour; the note it writes sits beside the halo, never on top: the geometry guarantees it and the suite checks fourteen cases. It imports, categorizes and fixes movements with a preview and an explicit confirmation, and every reading action obeys the user's navigation preferences.
- **Data** — CSV, XLSX/XLS/ODS and text-layer PDF are decoded locally from `vendor/`; photos and scanned pages go to ChatGPT Vision through an authenticated ChatGPT account. **UYU and USD are never summed**: the statement carries no exchange rate, and any rate the product invented would make every number on screen false.
- **Demo** — five months, UYU and USD, incomes and expenses, from a fixed seed and marked as fictional wherever it appears.

## How the agent works

`src/agent/places.js` is the registry: every addressable region of the app is declared once, with its targets, its alternative texts, and a note that can be a function speaking with the numbers of the moment. `src/agent/resolve.js` resolves a question against those declarations, against the live DOM and against the rows. A region built tomorrow is pointable the same day, without touching the engine.

There is no answer table. The agent points; the screen keeps speaking.

The halo itself is drawn in WebGL: `src/gl/halo.js` does a single pass over the target rects, takes each SDF, punches a real hole per target, and sits the ring on the zero of that SDF with corner brackets, four outer reticle ticks and a sweep of light around the perimeter.

## The WebGL layer

- `src/gl/veil.js` — a full-screen fragment shader paints the substrate with value-noise fbm. The palette arrives by uniform from the design tokens; there is not a single constant colour inside.
- `src/gl/halo.js` — one pass for the halo: SDF holes, brackets, ticks and sweep.
- `src/gl/stage.js` — two instanced batchers: an SDF rounded rectangle for bars and an SDF capsule for polylines and arcs. One `drawArraysInstanced` per primitive type, no libraries.

## Design system

`src/app/settings.js` configures the system at runtime: theme (auto, dark, light), accent (gold, jade, cobalt), density, motion, name, model and the agent's preferences — auto-navigation, soft highlight, buttons or text only, tour start, end and pace, annotations.

Two invariants, both verified by the suite:

- **A theme is a complete re-declaration.** The field shaders read the same tokens as the DOM, so changing theme repaints screen and canvas on the same frame. Dark is the product default; light lowers the accent to a bronze so it keeps 4.5:1 contrast on paper.
- **Preferences apply at runtime.** The agent cannot enable more intervention on its own.

## Security

Tokens are encrypted with AES-GCM under a key from the OS keystore. Every write has its own salt and nonce, atomic replacement and a recoverable previous generation. Credentials never reach the page or `localStorage`. Conversations and the statement live in the encrypted vault.

## Data formats

| Arrives as | Read with | Gives |
|---|---|---|
| CSV with `;` and decimal comma, TSV, fixed-width TXT | `parse_delimited` | delimiter, encoding and sign convention detection |
| XLSX, XLS, ODS | `parse_workbook` | sheets, and the statement sheet chosen with its reason |
| PDF with a text layer | `parse_pdf` | the table is rebuilt by glyph position, no template |
| Scanned or incomplete PDF | `import_statement` → ChatGPT Vision | page images, recovery with per-page references |
| A photo of the statement | `import_statement` → ChatGPT Vision | the original image as a high-resolution visual input |

Structured previews validate profile and coverage; irregular images and PDFs are recovered with page-backed records. Rows are added only after the source is validated as covered.

## Project layout

```text
index.html              entry point; markup and links
src/main.js             loads the module graph and publishes window.AV
src/styles/             tokens + one sheet per area
src/gl/                 core · veil · halo · stage
src/data/               taxonomy · state · ingest · demo · analytics
src/charts/             anim · flow · rings · trend · density · labels
src/views/              pulso · orbita · registro
src/agent/              places · resolve · tours · answer
src/agent/sdk/          tools · agent · screen · decode · tables · store ·
                        providers · oauth · picker · presentation
src/spot/               the halo and its annotations
src/app/                nav · intake · files · redraw · settings · wire
host/                   Deno host: server, bridge, dialogs, tokens
vendor/                 decoders, kept in the repo (see vendor/README.md)
e2e-aurora/             the Playwright suite, the statement generator and fixtures
tests/                  Node unit tests
docs/                   design system, production, release, storage notes
capturas/               screenshots
```

`window.AV` is the only public surface: the suite and the agent use it to enumerate the screen.

## Running it

Development view — Chromium with WebGL2, no build step, native ES modules and plain CSS:

```bash
npm install
npm run dev      # http://localhost:4321/index.html
npm test         # functional suite (Playwright)
npm run probe    # diagnostic probes: prints, does not assert
npm run fixtures # regenerates the test statements in e2e-aurora/fixtures/
```

Desktop — the Deno host:

```bash
deno task app          # no window
deno task desktop      # native window
deno task build:prod   # production build
deno task build:windows
```

Packaging and modes: [docs/production.md](docs/production.md). `master` is development; the `production` branch starts empty, with no demo movements.

## Status

- **v1.4.1**, Windows desktop. Windows setup requires WebView2. The Windows installer is the only packaged target so far; Linux and macOS are not verified.
- Scanned documents require an authenticated ChatGPT connection; everything else — parsing, analytics, the agent's screen work — runs locally.
- Tests: Playwright suite in `e2e-aurora/` and Node unit tests in `tests/` (`npm run typecheck` covers TypeScript and the Deno host).

## How it was built

Specs before code, evidence before "done": the plans and their execution logs lived beside the code while it was built, and the test suite was the referee. AI coding agents did much of the typing; the decisions, the review and the verification are mine.

## License

MIT — see [LICENSE](LICENSE).
