/**
 * Turning bank documents into text the reader can profile.
 *
 * Everything here returns *positions* as well as strings. A PDF table is not
 * a string with pipes in it — it is a set of glyph runs scattered across a
 * page, and the only thing that distinguishes a date column from a
 * description column is where those runs sit on the page. So this module does
 * the decoding and hands back coordinates, and the row/column
 * reconstruction lives in `src/agent/sdk/tables.js` where it is pure and
 * testable without a PDF in sight.
 *
 * The npm packages are imported by their deno.json alias: the version pin
 * lives in exactly one place, and this file never restates it.
 */

/**
 * @typedef {object} Positioned
 * @property {number} page
 * @property {string} str
 * @property {number} x  left edge, PDF user space
 * @property {number} y  baseline, PDF user space (origin bottom-left)
 * @property {number} w
 * @property {number} h
 */

/** @type {Promise<any>|null} */
let pdfMod = null;
function pdfjs() {
  if (!pdfMod) {
    pdfMod = import("pdfjs").then((m) => {
      // pdf.js has to be told there is no worker: under `deno desktop` the
      // Deno isolate has no Worker at all, so spawning one cannot work. The
      // legacy build also avoids the DOM-dependent code paths.
      if (m.GlobalWorkerOptions) m.GlobalWorkerOptions.workerSrc = "";
      return m;
    });
  }
  return pdfMod;
}

/** @type {Promise<any>|null} */
let canvasMod = null;
function canvas() {
  if (!canvasMod) canvasMod = import("canvas");
  return canvasMod;
}

/** @type {Promise<any>|null} */
let xlsxMod = null;
function xlsx() {
  if (!xlsxMod) xlsxMod = import("xlsx");
  return xlsxMod;
}

/** pdf.js detaches the buffer it is handed, so it gets a copy.
 *
 *  The parameter is typed because leaving it loose lets the caller decide the
 *  inference: a `Uint8Array<ArrayBufferLike>` arriving from a fetch is not
 *  assignable to the `Uint8Array<ArrayBuffer>` the SheetJS and pdf.js entry
 *  points declare, and the error lands two files away from the cause.
 *
 *  @param {Uint8Array} bytes */
async function open(bytes) {
  const lib = await pdfjs();
  return lib.getDocument({ data: new Uint8Array(bytes) }).promise;
}

/**
 * Text runs with their page coordinates, in PDF user space.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<{pages: number, items: Positioned[]}>}
 */
export async function pdf_items(bytes) {
  const doc = await open(bytes);
  /** @type {Positioned[]} */
  const items = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for (const it of content.items) {
        const t = it.transform || [];
        const str = String(it.str || "");
        if (!str.trim()) continue;
        items.push({
          page: p,
          str,
          x: t.length > 4 ? t[4] : 0,
          /* transform[5] is the baseline. A run's top edge is the baseline
             plus its own height, so the caller can sort top-down consistently
             instead of guessing at font metrics it cannot see. */
          y: t.length > 5 ? t[5] : 0,
          w: it.width || 0,
          h: it.height || Math.abs(t[3] || 10),
        });
      }
    }
    return { pages: doc.numPages, items };
  } finally {
    await doc.destroy?.();
  }
}

/**
 * Rasterise pages to PNG bytes. Used for OCR and for the vision model.
 *
 * @param {Uint8Array} bytes
 * @param {number[]} pages
 * @param {number} [dpi]
 * @returns {Promise<{page: number, png: Uint8Array}[]>}
 */
export async function pdf_png(bytes, pages, dpi = 150) {
  const doc = await open(bytes);
  /** @type {{page: number, png: Uint8Array}[]} */
  const out = [];
  try {
    const { createCanvas } = await canvas();
    for (const n of pages) {
      if (n < 1 || n > doc.numPages) continue;
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: dpi / 72 });
      const c = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp });
      out.push({ page: n, png: new Uint8Array(c.toBuffer("image/png")) });
    }
    return out;
  } finally {
    await doc.destroy?.();
  }
}

/**
 * XLSX / XLS / ODS / CSV in one call.
 *
 * SheetJS reads all four, and it matters that it does: a bank that mails a
 * statement as a spreadsheet is not rarer than one that mails a PDF, and a
 * tool that only reads one of them is a tool the user finds missing on the
 * day they need it.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<{name: string, rows: string[][], rows_n: number}[]>}
 */
export async function workbook_sheets(bytes) {
  const X = await xlsx();
  const wb = X.read(new Uint8Array(bytes), { type: "array", cellDates: true });
  /** @type {{name: string, rows: string[][], rows_n: number}[]} */
  const out = [];
  for (const name of wb.SheetNames) {
    const sh = wb.Sheets[name];
    if (!sh) continue;
    let raw = [];
    try {
      raw = X.utils.sheet_to_json(sh, { header: [0], raw: false, defval: "" });
    } catch {
      continue; // a sheet with no cell range; skip rather than fail the file
    }
    const rows = raw.map((r) => (Array.isArray(r) ? r : [r]).map((c) => String(c ?? "")));
    /* Trim trailing all-empty rows: an export padded to a fixed print range
       is the norm, and 300 blank rows make every downstream count wrong. */
    while (rows.length && !rows[rows.length - 1].some((c) => c.trim())) rows.pop();
    out.push({ name, rows, rows_n: rows.length });
  }
  return out;
}
