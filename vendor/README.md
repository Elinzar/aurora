# Vendored decoders

These are **in the repository on purpose**. Aurora Veil is a product that has
to work installed, on a plane, with the network off — and the agent's whole
job is turning somebody's bank statement into rows. If that depended on a CDN,
then "the agent cannot read my PDF" would be a function of somebody else's
uptime, and there would be no honest sentence to say about it.

Every file here is loaded from `/vendor/…` by `src/agent/sdk/decode.js` and
`src/agent/sdk/rapidocr.js`, lazily, on the first tool call that needs it. The
instrument boots without any of it. `e2e-aurora/ocr.spec.ts` asserts that all
of it is really here, and that reading a PDF fetches nothing from outside this
origin.

## What changed, and why

OCR used to be **Tesseract**: 20 MB, four JavaScript files, two WASM cores and
a gzipped English model. It was replaced by **RapidOCR** — PP-OCR running on
ONNX Runtime Web — for three reasons that are about this product and not about
benchmarks:

| | Tesseract | RapidOCR (PP-OCR) |
|---|---|---|
| Shape of the result | words, no idea what a column is | **text lines with boxes**, which is the shape a table row already has |
| Languages | `eng`, one model | `latin_PP-OCRv5` — trained on Latin script, with `á é í ó ú ñ Ñ ü €` in its dictionary |
| Size on disk | 20 MB | **11.7 MB** |

The middle row is the one that mattered. A Uruguayan statement is Latin script
with accented characters, commas for decimals and `€` on one card; the English
model scored those as noise. And because the old result was *words*, the table
had to be rebuilt by splitting each line on runs of two or more spaces — which
splits `SUPERMERCADO DISCO` into a description and a mysterious numeric tail.

## The stack

| Path | Package | Version | Why | License |
|---|---|---|---|---|
| `rapidocr/ort.bundle.min.mjs` | `onnxruntime-web` | 1.20.1 | the inference runtime | MIT |
| `rapidocr/ort-wasm-simd-threaded.wasm` | `onnxruntime-web` | 1.20.1 | its WASM runtime | MIT |
| `rapidocr/models/det.onnx` | PP-OCRv5 det (mobile) | v3.9.2 | DBNet: finds the text lines | Apache-2.0 |
| `rapidocr/models/cls.onnx` | `ch_ppocr_mobile_v2.0` | v2.0 | decides 0° or 180° | Apache-2.0 |
| `rapidocr/models/rec.onnx` | `latin_PP-OCRv5` rec (mobile) | v3.9.2 | reads the line | Apache-2.0 |
| `rapidocr/models/latin_dict.txt` | `ppocrv5_latin_dict` | v3.9.2 | the recogniser's 502 characters | Apache-2.0 |
| `xlsx/xlsx.full.min.js` | SheetJS `xlsx` | 0.18.5 | XLSX, XLS, ODS, and CSV | Apache-2.0 |
| `pdfjs/pdf.min.mjs` | `pdfjs-dist` | 4.7.76 | the text layer of a digital PDF, with glyph coordinates | Apache-2.0 |
| `pdfjs/pdf.worker.min.mjs` | `pdfjs-dist` | 4.7.76 | pdf.js worker; pdf.js will not start without it | Apache-2.0 |

There is no JavaScript wrapper for PP-OCR in any package registry, so the
pipeline around these three models is written in `src/agent/sdk/rapidocr.js`:
the DBNet post-process (connected components, unclip, angle), the classifier,
CTC greedy decoding, and the grouping of detected lines into rows.

## The dictionary is not decoration

The recogniser emits **504 classes** for a **502-character** dictionary, and the
only arrangement that adds exactly two is PaddleOCR's
`['blank'] + dictionary + [' ']` — a leading blank and a space at the end. That
arithmetic is how the decoder knows where a blank is. `ocr.spec.ts` §1.2 asserts
the dictionary length, the alphabet length, the blank at index 0, and that the
accented characters are present.

## Threads, and why they are conditional

`ort-wasm-simd-threaded.wasm` needs `SharedArrayBuffer`, which the browser only
exposes to a cross-origin-isolated document. `host/lib/serve.js` and
`scripts/static-server.mjs` both send `Cross-Origin-Opener-Policy: same-origin`
and `Cross-Origin-Embedder-Policy: require-corp`, so the installed app gets 4
threads. A plain page without those headers gets 1 and still works: the code
checks `crossOriginIsolated` rather than assuming it, because OCR that works on
one machine and throws on another is the class of failure this directory
exists to remove. `ocr.spec.ts` §1.3 asserts the reported thread count is
consistent with isolation, and that the models load in well under 8 seconds
from local disk (measured: 0.6 s).

## Refreshing

```sh
MS=https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.9.2
ORT=https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist

curl -sSL "$ORT/ort.bundle.min.mjs"                              -o vendor/rapidocr/ort.bundle.min.mjs
curl -sSL "$ORT/ort-wasm-simd-threaded.wasm"                     -o vendor/rapidocr/ort-wasm-simd-threaded.wasm
curl -sSL "$MS/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx"    -o vendor/rapidocr/models/det.onnx
curl -sSL "$MS/onnx/PP-OCRv5/rec/latin_PP-OCRv5_rec_mobile.onnx" -o vendor/rapidocr/models/rec.onnx
curl -sSL "$MS/paddle/PP-OCRv5/rec/latin_PP-OCRv5_rec_mobile/ppocrv5_latin_dict.txt" -o vendor/rapidocr/models/latin_dict.txt
curl -sSL "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv3/ch_ppocr_mobile_v2.0_cls_train.onnx" -o vendor/rapidocr/models/cls.onnx
curl -sSL https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js -o vendor/xlsx/xlsx.full.min.js
curl -sSL https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.min.mjs -o vendor/pdfjs/pdf.min.mjs
curl -sSL https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.worker.min.mjs -o vendor/pdfjs/pdf.worker.min.mjs
```

**After refreshing, check the shapes.** The decoder is written against the
measured output dimensions, not against documentation: the detector is
`[1, 1, H, W]` and the recogniser is `[1, T, 504]` — three axes, where time is
`dims[1]` and the class axis is `dims[2]`. Reading time from `dims[2]` takes
the class axis for the time axis, every step compares against `NaN`, every
line decodes to an empty string, and the tool reports "no rows with two
columns" on a page full of text. That mistake is in the commit history and
`ocr.spec.ts` §2.2 is the test that catches it.

`deno.json` keeps no npm pins: the host needs nothing from npm to serve or to
run the bridge, and this directory is what the **browser** side decodes with, so
the two never have to agree about who can read an Excel.