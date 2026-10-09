# Local document decoders

Aurora keeps the non-AI file decoders in this directory so CSV, Excel, and
selectable PDF text can be read inside the self-contained app. `xlsx/` contains
SheetJS for XLSX/XLS/ODS workbooks; `pdfjs/` contains PDF.js for text and page
rendering.

Photographs and scanned PDF pages are sent to ChatGPT Vision as high-detail
image inputs. Aurora does not package a local OCR model, ONNX runtime, model
weights, or image-recognition dictionary. Vision requires an authenticated
ChatGPT connection; it does not fall back to a local recognizer.

| Path | Package | License | Use |
|---|---|---|---|
| `xlsx/xlsx.full.min.js` | SheetJS CE 0.20.3 (official CDN build) | Apache-2.0 | XLSX/XLS/ODS workbooks |
| `pdfjs/pdf.min.mjs` | pdfjs-dist 4.7.76 | Apache-2.0 | PDF text and page rendering |
| `pdfjs/pdf.worker.min.mjs` | pdfjs-dist 4.7.76 | Apache-2.0 | PDF parsing worker |

The SheetJS browser build was downloaded from the official release URL
`https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js`.
SHA-256: `cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41`.
Version 0.20.3 includes fixes beyond the 0.19.3 prototype-pollution floor,
including the official ReDoS remediation floor of 0.20.2. The adversarial
fixture `invalid/prototype-pollution.xlsx` verifies that parsing does not
change `Object.prototype`.

The image bytes stay in the current local conversation flow, are sent through
the app's Deno OpenAI bridge, and are not stored by the Responses request
(`store:false`). Do not commit client statements, extracted rows, or screenshots
from real client data. Synthetic fixtures are generated at test time.
