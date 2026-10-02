# Vendored decoders

These are **in the repository on purpose**. Aurora Veil is a product that has
to work installed, on a plane, with the network off — and the agent's whole
job is turning somebody's bank statement into rows. If that depended on a CDN,
then "the agent cannot read my PDF" would be a function of somebody else's
uptime, and there would be no honest sentence to say about it.

Every file here is loaded from `/vendor/…` by `src/agent/sdk/decode.js`, lazily,
on the first tool call that needs it. The instrument boots without any of it.

| Path | Package | Version | Why | License |
|---|---|---|---|---|
| `xlsx/xlsx.full.min.js` | SheetJS `xlsx` | 0.18.5 | XLSX, XLS, ODS, and CSV | Apache-2.0 |
| `pdfjs/pdf.min.mjs` | `pdfjs-dist` | 4.7.76 | the text layer of a digital PDF, with glyph coordinates | Apache-2.0 |
| `pdfjs/pdf.worker.min.mjs` | `pdfjs-dist` | 4.7.76 | pdf.js worker; pdf.js will not start without it | Apache-2.0 |
| `tesseract/tesseract.min.js` | `tesseract.js` | 5.1.1 | OCR for scanned PDFs | Apache-2.0 |
| `tesseract/worker.min.js` | `tesseract.js` | 5.1.1 | tesseract worker | Apache-2.0 |
| `tesseract/tesseract-core-simd.wasm.js` | `tesseract.js-core` | 5.1.1 | WASM core, single-file build, SIMD | Apache-2.0 |
| `tesseract/tesseract-core.wasm.js` | `tesseract.js-core` | 5.1.1 | WASM core, single-file build, scalar fallback | Apache-2.0 |
| `tesseract/eng.traineddata.gz` | tessdata (`4.0.0`) | 4.0.0 | English model for OCR; `+eng` for Spanish, which bank statements are usually written in | Apache-2.0 |

## Why the scalar core is kept next to the SIMD one

`tesseract.js` picks the SIMD build when the CPU reports it and the scalar one
otherwise. Shipping only SIMD would be smaller by 4.7 MB and would fail on a
machine without it — which is exactly the class of failure this directory
exists to remove. Both cores are single-file emscripten builds: neither looks
for a sibling `.wasm`, so nothing else is missing.

## Refreshing

```sh
# bump a version by editing both the URL and the row above, then:
curl -sSL https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js -o vendor/xlsx/xlsx.full.min.js
curl -sSL https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.min.mjs -o vendor/pdfjs/pdf.min.mjs
curl -sSL https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.worker.min.mjs -o vendor/pdfjs/pdf.worker.min.mjs
curl -sSL https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js -o vendor/tesseract/tesseract.min.js
curl -sSL https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js -o vendor/tesseract/worker.min.js
curl -sSL https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd.wasm.js -o vendor/tesseract/tesseract-core-simd.wasm.js
curl -sSL https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core.wasm.js -o vendor/tesseract/tesseract-core.wasm.js
curl -sSL https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz -o vendor/tesseract/eng.traineddata.gz
```

`deno.json` keeps pins for the *host* side, which still reads files and runs
native dialogs; this directory is what the **browser** side decodes with, so the
two never have to agree about who can read an Excel.