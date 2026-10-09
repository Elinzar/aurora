# pdfni WebAssembly artifact

This folder keeps the independently measured browser/web build of [`pdfni`](https://github.com/honononta-2/pdfni). The production copy is in `vendor/pdfni/`; runtime integration and its confidence gates are documented there. This benchmark copy remains the source for the adapter and fixtures. pdfni does not render or OCR scanned/image-only PDFs.

## Exact source and build

- Upstream: `https://github.com/honononta-2/pdfni`
- Crate version: `0.2.0`
- Source commit: `72319552ad6c0b6fc64b5a55bc144678eb71c606`
- Upstream license: Apache-2.0 (`LICENSE`)
- Third-party notice: `NOTICE` (pdf.js-derived reader under Apache-2.0; Adobe CMap resources under BSD-3-Clause)
- Build toolchain used: Rust `1.99.0`, wasm-pack `0.15.0`, wasm-bindgen `0.2.125`
- Cargo.lock SHA-256: `2920423a1db4fa6303492b077e46fa506c8e3100b284fc6015a646c3097d4573`
- Cargo.toml SHA-256: `4c4d97b26f4246e3ec0cd35232968dbf4d42ea41835ef81e0b4bcfb9140dab85`

Rebuild from a clean checkout with the listed tool versions and `wasm32-unknown-unknown` installed:

```sh
git clone https://github.com/honononta-2/pdfni.git
cd pdfni
git checkout 72319552ad6c0b6fc64b5a55bc144678eb71c606
rustup target add wasm32-unknown-unknown
wasm-pack build --release --target web --out-dir pkg --mode no-install \
  --no-default-features \
  --features 'document cmap-japan1 cmap-gb1 cmap-cns1 cmap-korea1'
```

The generated `pkg/pdfni.js`, `pkg/pdfni_bg.wasm`, declarations and package metadata are the files vendored here. `NOTICE` is copied from the upstream source tree because wasm-pack's output directory does not include it. Verify the vendored outputs from this directory with:

```sh
sha256sum --check SHA256SUMS
```

## Runtime and measured size

The WASM is `2,796,281` bytes (2.67 MiB); the generated JS wrapper is `16,526` bytes. The adapter initializes only when called. In two local Chromium/Playwright runs, first import plus extraction of the nine-page, 216-row PDF took `215–632 ms`; the next nine-page PDF took `5.3–6.9 ms`. The ruled, borderless and multiline one-page fixtures took `2.0–2.6 ms`, `0.8–2.6 ms` and `1.2–1.4 ms` respectively. These are local synthetic-fixture timings, not a production latency guarantee.

The browser loads only the local `pdfni.js` and `.wasm` assets from this folder. The Playwright spec asserts both requests stay on the local app origin. The same web-target module is imported in Deno by reading the local WASM bytes; the Deno test runs without network permission.

## Adapter contract

`src/agent/sdk/pdfni-extractor.js` returns page-local tables with cell text, PDF-point bounding boxes, a layout-method confidence heuristic and source references. The e2e adapter re-exports this production implementation so browser and Deno tests cover the same code. The confidence score is not a calibrated probability: `pdfni` does not provide extraction confidence. A description continuation line is joined with a visible newline, while each source segment and its original page/table/row/column reference remains available in `segments` and `sourceRefs`.

The extractor only handles born-digital PDFs with embedded text. Use the existing document-vision path for scans and images; this artifact has no OCR implementation.
