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
| `xlsx/xlsx.full.min.js` | SheetJS 0.18.5 | Apache-2.0 | XLSX/XLS/ODS workbooks |
| `pdfjs/pdf.min.mjs` | pdfjs-dist 4.7.76 | Apache-2.0 | PDF text and page rendering |
| `pdfjs/pdf.worker.min.mjs` | pdfjs-dist 4.7.76 | Apache-2.0 | PDF parsing worker |

The image bytes stay in the current local conversation flow, are sent through
the app's Deno OpenAI bridge, and are not stored by the Responses request
(`store:false`). Do not commit client statements, extracted rows, or screenshots
from real client data. Synthetic fixtures are generated at test time.
