# pdfni 0.2.0 WebAssembly artifact

This folder contains the browser/web build of [pdfni](https://github.com/honononta-2/pdfni), used as an optional table-geometry hint for born-digital PDFs.

## Source and build

- Upstream: `https://github.com/honononta-2/pdfni`
- Crate version: `0.2.0`
- Source commit: `72319552ad6c0b6fc64b5a55bc144678eb71c606`
- License: Apache-2.0 (`LICENSE`)
- Third-party notice: `NOTICE` (pdf.js-derived reader under Apache-2.0; Adobe CMap resources under BSD-3-Clause)
- Toolchain: Rust `1.99.0`, wasm-pack `0.15.0`, wasm-bindgen `0.2.125`
- Cargo.lock SHA-256: `2920423a1db4fa6303492b077e46fa506c8e3100b284fc6015a646c3097d4573`
- Cargo.toml SHA-256: `4c4d97b26f4246e3ec0cd35232968dbf4d42ea41835ef81e0b4bcfb9140dab85`

Rebuild from a clean checkout with `wasm32-unknown-unknown` installed:

```sh
git clone https://github.com/honononta-2/pdfni.git
cd pdfni
git checkout 72319552ad6c0b6fc64b5a55bc144678eb71c606
rustup target add wasm32-unknown-unknown
wasm-pack build --release --target web --out-dir pkg --mode no-install \
  --no-default-features \
  --features 'document cmap-japan1 cmap-gb1 cmap-cns1 cmap-korea1'
```

The generated web module, WASM, declarations, package metadata and upstream license files are copied from the independently benchmarked artifact in `e2e-aurora/fixtures/pdfni-benchmark/`. Verify these copies with `sha256sum --check SHA256SUMS`.

## Runtime and evidence

The WASM is 2,796,281 bytes (2.67 MiB); the generated JavaScript wrapper is 16,526 bytes. The decoder imports this adapter only when a PDF.js text layer exists. Browsers load both local assets from `/vendor/pdfni/`; Deno reads the same WASM from disk. Scanned PDFs and images skip pdfni and keep the existing Vision path. No network download or OCR is involved.

The existing synthetic benchmark returned all 216 rows exactly for each of the Rio Claro and Horizonte PDFs, including ruled, borderless, multiline and split-currency fixtures. The separate 10-PDF adversarial comparison measured the current PDF.js parser at 27/29 exact rows and pdfni at 25/29, with six false positives from each. For that reason pdfni contributes geometry only: the importer requires table confidence of at least `0.90`, a PDF.js candidate confidence of at least `0.82`, and every nonempty cell segment to match text from the same original page. Conflicts retain the PDF.js candidate. Accepted values and `page:row:occurrence` references continue to come from PDF.js text geometry; the pdfni table/cell references are supplemental provenance.

The confidence values are deterministic layout heuristics, not calibrated probabilities. pdfni does not render pages or recognize scanned text.
