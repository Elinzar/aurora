/* AGENT/SDK/DECODE */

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

/** SheetJS and tesseract are UMD: they attach to `window` and cannot be
 *  `import()`ed. So they are loaded as a script, once, and read off the
 *  global — the same shape a CDN build would have had. */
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
const tess = () => script('tesseract/tesseract.min.js', 'Tesseract');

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
    ['PDF escaneado (OCR)', 'tesseract/tesseract.min.js']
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

/** Words come back with a box; a row is words whose tops agree. */
function toRows(words, tolerance){
  const sorted = (words || []).slice().sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const rows = [];
  let current = null;
  for(const w of sorted){
    if(!current || Math.abs(w.y0 - current.y0) > tolerance){
      current = { y0: w.y0, words: [w] };
      rows.push(current);
    } else {
      current.words.push(w);
    }
  }
  return rows.map(r => ({
    cells: r.words.slice().sort((a, b) => a.x0 - b.x0).map(w => w.text),
    conf: r.words.reduce((a, w) => a + (w.conf || 0), 0) / r.words.length
  })).filter(r => r.cells.length);
}

/**
 * @param {Uint8Array} bytes
 * @param {number[]} [pages]
 * @param {number} [dpi]
 * @returns {Promise<any>}
 */
async function ocr(bytes, pages, dpi){
  const T = await tess();
  const raster = await pdfPng(bytes, (pages && pages.length ? pages : [1]), dpi || 200);
  if(!raster.ok) return raster;

  let worker;
  try {
    /* Everything below is a local path under /vendor. `langPath` is a
       DIRECTORY: tesseract appends `eng.traineddata.gz` itself. Getting this
       wrong is why OCR used to reach for a CDN and fail offline. */
    worker = await T.createWorker('eng', 1, {
      workerPath: asset('tesseract/worker.min.js'),
      corePath: asset('tesseract/'),
      langPath: VENDOR.pathname + 'tesseract',
      gzip: true,
      logger: () => {}
    });
  } catch (e){
    return { ok: false, reason: 'ocr-unavailable',
      reason_es: 'No pude arrancar el OCR: ' + ((e && e.message) || String(e)),
      missing: await inventory() };
  }

  const out = [];
  try {
    for(const img of raster.images){
      const blob = new Blob([img.png], { type: 'image/png' });
      const url = URL.createObjectURL(blob);
      try {
        const res = await worker.recognize(url);
        const d = res && res.data ? res.data : {};
        const words = [];
        /* v5 nests words under blocks→paragraphs→lines; older shapes expose
           them flat. Both are read, because which one arrives is decided by
           the WASM build and not by us. */
        const blocks = d.blocks || [];
        if(blocks.length){
          for(const b of blocks) for(const p of b.paragraphs || []) for(const l of p.lines || [])
            for(const w of l.words || []) words.push(w);
        } else {
          for(const w of d.words || []) words.push(w);
        }
        const shaped = words.map(w => ({
          text: String(w.text || '').trim(),
          x0: (w.bbox && w.bbox.x0) || 0,
          y0: (w.bbox && w.bbox.y0) || 0,
          conf: typeof w.confidence === 'number' ? w.confidence : (w.conf || 0)
        })).filter(w => w.text);
        /* Words join a row when their tops are within this many pixels. Twelve
           is not a guess: at 200 DPI a 10 pt line is 28 px tall and adjacent
           lines are further apart than that, while every word on one line
           shares a top to within a pixel or two. */
        out.push({ page: img.page, rows: toRows(shaped, 12), words: shaped.length });
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  } finally {
    try { await worker.terminate(); } catch { /* already gone */ }
  }
  const confs = out.flatMap(p => p.rows.map(r => r.conf));
  return {
    ok: true, pages: out,
    meanConf: confs.length ? Math.round(confs.reduce((a, b) => a + b, 0) / confs.length) : 0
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
      header: 1, raw: false, defval: '', blankrows: false
    });
    if(rows.length) sheets.push({ name, rows: rows.map(r => r.map(c => String(c == null ? '' : c))) });
  }
  if(!sheets.length) return { ok: false, reason: 'no-sheets', reason_es: 'El archivo se abrió pero no tiene hojas con datos.' };
  return { ok: true, sheets };
}

export { inventory, ocr, pdfItems, pdfPng, scaleOf, workbook, xlsx as sheetjs };