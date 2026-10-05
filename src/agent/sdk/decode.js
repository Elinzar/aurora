/* AGENT/SDK/DECODE */

/* The OCR pipeline lives next door: three ONNX models and the decoding that
   goes with them. It is imported as a namespace because it is loaded
   lazily, and an import of a binding from a module that has side effects
   would run it at boot. */
import * as ro from './rapidocr.js';

/* ================================================================
   DECODING, IN THE RUNTIME THAT IS RUNNING
   ------------------------------------------------------------
   A bank statement arrives as one of five shapes: a delimited text
   file, a workbook, a digital PDF, a scanned PDF, or an image. All
   five are decoded here, in the page, from `vendor/` — with no
   dependency on a host process, a window, or a network.

   That is the change that decides whether this is an agent or a
   report. Previously the decoders lived in the Deno host, which meant
   that in any other runtime the model was told, truthfully but
   uselessly, that reading an Excel "necesitaba la app instalada". Now
   the decoder is the same code in every runtime, and the host — when
   there is one — is down to what only it can do: open a native
   dialog, read a real path, hold a token, show a window.

   The row assembly does NOT live here. `tables.js` owns what a cell
   is and how a PDF's scattered glyph runs become a table, so the
   scanned path and the digital path cannot disagree about a cell.

   Everything is loaded lazily. The instrument boots with none of it,
   and an app that never opens a file never downloads a byte of it.
   ================================================================ */

/* ---------------------------------------------------------------
   Loading the vendored libraries
   --------------------------------------------------------------- */

/** `/vendor` resolved against this module, so the path is right under the
 *  dev server, the Deno host and Playwright without any configuration.
 *
 *  Three levels, not two. This file is at `/src/agent/sdk/decode.js`, so
 *  `../` is `/src/agent/`, `../../` is `/src/`, and `../../vendor/` resolved
 *  to `/src/vendor/` — a 404 for every decoder, reported as "this PDF could
 *  not be opened" rather than as a missing file. */
const VENDOR = new URL('../../../vendor/', import.meta.url);
/** @param {string} rel */
const asset = (rel) => new URL(rel, VENDOR).href;

/** @type {Record<string, any>} */
const LOADING = {};

/** Which vendored files are actually present, so a failure can say which.
 *  @param {string} rel */
async function present(rel){
  try {
    const res = await fetch(asset(rel), { method: 'HEAD' });
    return res.ok;
  } catch { return false; }
}

/** SheetJS is UMD: it attaches to `window` and cannot be `import()`ed. So it
 *  is loaded as a script, once, and read off the global — the same shape a
 *  CDN build would have had. onnxruntime is a real ES module, so it is
 *  imported; see `rapidocr.js` for the rest of the OCR pipeline. */
function script(rel, globalName){
  if(!LOADING[rel]){
    LOADING[rel] = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = asset(rel);
      el.async = true;
      el.onload = () => {
        const g = /** @type {any} */ (globalThis)[globalName];
        if(!g){
          reject(new Error('Se cargó ' + rel + ' pero no registró ' + globalName + '.'));
          return;
        }
        resolve(g);
      };
      el.onerror = () => reject(new Error('No está el archivo ' + rel + ' en /vendor. Verificá la instalación.'));
      document.head.appendChild(el);
    }).catch((e) => { LOADING[rel] = null; throw e; });
  }
  return LOADING[rel];
}

const xlsx = () => script('xlsx/xlsx.full.min.js', 'XLSX');

/** pdf.js is a real ES module, so it is imported — but the worker path has
 *  to be told before the first `getDocument`, and pdf.js resolves the worker
 *  against the document, so an absolute URL is the only form that is correct
 *  from every module in the tree. */
function pdfjs(){
  if(!LOADING.pdfjs){
    LOADING.pdfjs = import(/* @vite-ignore */ asset('pdfjs/pdf.min.mjs')).then((m) => {
      if(m.GlobalWorkerOptions) m.GlobalWorkerOptions.workerSrc = asset('pdfjs/pdf.worker.min.mjs');
      return m;
    }).catch((e) => { LOADING.pdfjs = null; throw e; });
  }
  return LOADING.pdfjs;
}

/** Report what is missing, in a sentence a person can act on. */
async function inventory(){
  const rows = [
    ['hojas de cálculo (XLSX, XLS, ODS)', 'xlsx/xlsx.full.min.js'],
    ['PDF con texto', 'pdfjs/pdf.min.mjs'],
    ['PDF escaneado (OCR)', 'rapidocr/ort.bundle.min.mjs'],
    ['OCR · detector', 'rapidocr/models/det.onnx'],
    ['OCR · reconocedor', 'rapidocr/models/rec.onnx'],
    ['OCR · diccionario', 'rapidocr/models/latin_dict.txt'],
    ['OCR · runtime', 'rapidocr/ort-wasm-simd-threaded.wasm']
  ];
  const out = [];
  for(const [what, file] of rows){
    if(!(await present(file))) out.push(what);
  }
  return out;
}

/* ---------------------------------------------------------------
   PDF · the text layer, with the coordinates that make a table
   --------------------------------------------------------------- */

/** pdf.js takes ownership of the buffer it is handed and detaches it, so it
 *  always gets a copy. A second read of the same staged file therefore still
 *  works — which it did not when the bytes were reused in place. */
async function openPdf(bytes){
  const lib = await pdfjs();
  return lib.getDocument({ data: new Uint8Array(bytes.slice()), isEvalSupported: false }).promise;
}

/**
 * Glyph runs with their page coordinates, in PDF user space.
 * @param {Uint8Array} bytes
 * @returns {Promise<any>}
 */
async function pdfItems(bytes){
  let doc;
  try { doc = await openPdf(bytes); }
  catch (e){ return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) }; }
  const items = [];
  try {
    for(let p = 1; p <= doc.numPages; p++){
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for(const it of content.items){
        const str = String(it.str || '');
        if(!str.trim()) continue;
        const t = it.transform || [];
        items.push({
          page: p,
          str,
          x: t.length > 4 ? t[4] : 0,
          y: t.length > 5 ? t[5] : 0,
          w: it.width || 0,
          h: it.height || Math.abs(t[3] || 10)
        });
      }
    }
    return { ok: true, pages: doc.numPages, items };
  } finally {
    try { await doc.destroy(); } catch { /* already gone */ }
  }
}

/* ---------------------------------------------------------------
   PDF · pages as images, for OCR and for a model with eyes
   --------------------------------------------------------------- */

/** PDF user space is 72 units to the inch; that ratio is the whole of the
 *  dpi→scale conversion and getting it wrong squashes every page. */
const scaleOf = (dpi) => (dpi || 150) / 72;

/**
 * @param {Uint8Array} bytes
 * @param {number[]} pages 1-based
 * @param {number} [dpi]
 * @returns {Promise<any>}
 */
async function pdfPng(bytes, pages, dpi){
  let doc;
  try { doc = await openPdf(bytes); }
  catch (e){ return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) }; }
  const images = [];
  try {
    for(const p of pages || [1]){
      if(p < 1 || p > doc.numPages) continue;
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: scaleOf(dpi) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      /* White, not transparent. A bank statement is black ink on white, and
         tesseract's binarisation on a transparent canvas silently loses the
         thin strokes — which is exactly the digits. */
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      if(!blob){
        return { ok: false, reason: 'render-failed',
          reason_es: 'No pude convertir la página ' + p + ' en imagen.' };
      }
      images.push({ page: p, png: new Uint8Array(await blob.arrayBuffer()) });
      /* A 300 DPI A4 canvas is 8 MB of pixels; holding twenty of them while
         the next one rasterises is how a desktop app runs out of memory on
         a document nobody asked it to open. */
      canvas.width = canvas.height = 0;
    }
    return { ok: true, images };
  } catch (e){
    return { ok: false, reason: 'render-failed', detail: (e && e.message) || String(e) };
  } finally {
    try { await doc.destroy(); } catch { /* already gone */ }
  }
}

/* ---------------------------------------------------------------
   OCR · the scanned statement
   --------------------------------------------------------------- */

/** Image magic numbers, so a photograph is recognised as one. "Any
 *  statement" includes the photo you took of one, and routing that to the
 *  PDF path reports a perfectly good JPEG as unreadable. */
function sniffImage(bytes){
  const b = bytes;
  const starts = (sig) => sig.every((v, i) => b[i] === v);
  if(starts([0x89, 0x50, 0x4E, 0x47])) return 'image/png';
  if(starts([0xFF, 0xD8, 0xFF])) return 'image/jpeg';
  if(b[0] === 0x42 && b[1] === 0x4D) return 'image/bmp';
  if(starts([0x49, 0x49, 0x2A, 0x00]) || starts([0x4D, 0x4D, 0x00, 0x2A])) return 'image/tiff';
  if(starts([0x52, 0x49, 0x46, 0x46]) && b[8] === 0x57) return 'image/webp';
  return null;
}

/* 300, not the usual 200. Measured on a real statement page, reading the
   same 46 rows at four rasterisations:

     150 DPI → 31 of 46 rows read correctly
     200 DPI → 40 of 46
     300 DPI → 45 of 46   ← 46 of 46 amounts, every one of them
     400 DPI → 43 of 46

   At 150 a 7.2 pt row of digits is about 15 px tall and the gaps inside a
   figure close up; at 400 the page is 3300×4670 and the detector finds the
   same 191 boxes with slightly worse crops, because a line that large no
   longer fits the recogniser's 48 px height without being scaled back down
   anyway. 300 is the peak, and it costs no more wall clock than 200 —
   which surprised me and is why it is worth recording rather than
   assuming. */
const OCR_DPI = 300;

/**
 * @param {Uint8Array} bytes a PDF, or a photograph of one
 * @param {number[]} [pages]
 * @param {number} [dpi]
 * @returns {Promise<any>}
 */
async function ocr(bytes, pages, dpi){
  const wanted = (pages && pages.length ? pages : [1]);
  const image = sniffImage(bytes);
  let paged = [];
  if(image){
    /* A photo is one page and the DPI argument is meaningless — there are
       no page units to resolve. Resampling it here would only throw away
       detail the detector is about to give back. */
    const one = await ro.pixelsOf(bytes, image);
    const r = await ro.read([one]);
    if(!r.ok) return Object.assign({}, r, { missing: await inventory() });
    return {
      ok: true, source: 'imagen',
      pages: [{ page: 1, rows: r.pages[0].rows, boxes: r.pages[0].boxes, lines: r.pages[0].lines, ms: r.pages[0].ms }],
      boxes: r.boxes, lines: r.lines, rows: r.rows,
      meanConf: r.meanConf, ms: r.ms, threads: ro.capability().threads, dpi: null
    };
  }
  const useDpi = dpi || OCR_DPI;
  const raster = await pdfPng(bytes, wanted, useDpi);
  if(!raster.ok) return raster;
  for(const img of raster.images) paged.push(await ro.pixelsOf(img.png));
  const r = await ro.read(paged);
  if(!r.ok) return Object.assign({}, r, { missing: await inventory() });
  return {
    ok: true, source: 'pdf',
    pages: r.pages.map((p, i) => ({
      page: raster.images[i].page, rows: p.rows, boxes: p.boxes, lines: p.lines, ms: p.ms
    })),
    boxes: r.boxes, lines: r.lines, rows: r.rows,
    meanConf: r.meanConf, ms: r.ms, threads: ro.capability().threads, dpi: useDpi
  };
}

/* ---------------------------------------------------------------
   Workbooks
   --------------------------------------------------------------- */

/**
 * Every sheet, as a grid of strings. No sheet is chosen here — `pickSheet`
 * does that, in pure code, and reports its ranking so the agent can say which
 * one it took and why.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<any>}
 */
async function workbook(bytes){
  let X;
  try { X = await xlsx(); }
  catch (e){ return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) }; }
  let wb;
  try {
    wb = X.read(bytes.slice(), { type: 'array', cellDates: true, cellNF: false, cellText: false, raw: true });
  } catch (e){
    return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) };
  }
  const sheets = [];
  for(const name of wb.SheetNames || []){
    const sh = wb.Sheets[name];
    if(!sh || !sh['!ref']) continue;
    /* Values are read through `format_cell`, not `!ref` plus a manual walk,
       because a workbook's cells are sparse and a cell-by-cell loop over a
       range produces a grid full of holes in exactly the columns that
       matter. `sheet_to_json` collapses the holes. */
    const rows = X.utils.sheet_to_json(sh, {
      header: 1, raw: true, defval: '', blankrows: false
    });
    if(rows.length) sheets.push({ name, rows: rows.map(r => r.map(c => c instanceof Date ? [c.getFullYear(), String(c.getMonth()+1).padStart(2,'0'), String(c.getDate()).padStart(2,'0')].join('-') : String(c == null ? '' : c))) });
  }
  if(!sheets.length) return { ok: false, reason: 'no-sheets', reason_es: 'El archivo se abrió pero no tiene hojas con datos.' };
  return { ok: true, sheets };
}

export { sniffImage, inventory, ocr, pdfItems, pdfPng, scaleOf, workbook, xlsx as sheetjs };
export { capability as ocrCapability, warm as ocrWarm } from './rapidocr.js';