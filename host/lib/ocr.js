/**
 * Reading a statement that was scanned instead of exported.
 *
 * This is the one capability in the toolset that cannot work honestly out of
 * the box, and the reason is worth stating plainly. OCR needs three binary
 * assets — the worker, the wasm core and the Spanish+English trained data —
 * and the Spanish model alone is about 15 MB. Fetching them on first use
 * would mean the app works on a plane only if it had been opened once on the
 * ground, and would mean a bank statement leaving the machine over a
 * connection the user did not ask for.
 *
 * So they are vendored into `host/assets/tesseract/` at package time, and when
 * they are missing this returns exactly which files are missing rather than
 * silently reaching out. `deno task assets` fetches them once, on the
 * developer's machine, and the packaged app carries them.
 */

import { pdf_png } from "./parse.js";

/** Where the vendored assets live, relative to the repo root. */
const ASSETS = new URL("../assets/tesseract/", import.meta.url);

const REQUIRED = [
  "worker.min.js",
  "tesseract-core-simd.wasm.js",
  "spa.traineddata.gz",
  "eng.traineddata.gz",
];

/** @returns {Promise<{ok: true, dir: string}|{ok: false, missing: string[]}>} */
export async function assetsReady() {
  const missing = [];
  for (const name of REQUIRED) {
    try {
      const info = await Deno.stat(new URL(name, ASSETS));
      if (!info.isFile || info.size === 0) missing.push(name);
    } catch {
      missing.push(name);
    }
  }
  return missing.length ? { ok: false, missing } : { ok: true, dir: ASSETS.pathname };
}

/**
 * @param {string} dir absolute path to the asset directory
 * @returns {Promise<any>}
 */
async function engine(dir) {
  const T = await import("tesseract.js");
  return T.createWorker(["spa", "eng"], 1, {
    workerPath: dir + "/worker.min.js",
    corePath: dir + "/",
    langPath: dir + "/",
    /* gzip: the trained data files are stored gzipped, and tesseract.js will
       not decompress them on its own. */
    gzip: true,
    logger: () => {},
  });
}

/**
 * @typedef {object} OcrRow
 * @property {string[]} cells
 * @property {number} conf  0-100
 */

/**
 * OCR a PDF by rendering it first.
 *
 * Rows come back with their own confidence because a scanned statement is
 * the one input where a wrong number is silently plausible: the digits are
 * all there, one of them is just a 3 instead of an 8. `validate_extract`
 * reads these confidences and is expected to say so out loud rather than
 * ingest a page it is not sure of.
 *
 * @param {Uint8Array} bytes
 * @param {number[]} pages
 * @param {number} [dpi] higher reads small print and costs time
 * @returns {Promise<{ok: true, pages: {page: number, rows: OcrRow[]}[], meanConf: number} | {ok: false, reason: string, missing?: string[]}>}
 */
export async function ocr_pdf(bytes, pages, dpi = 200) {
  const ready = await assetsReady();
  if (!ready.ok) {
    return {
      ok: false,
      reason: "Este PDF es una imagen escaneada y falta el motor de lectura. Se instala una vez con `deno task assets`.",
      missing: ready.missing,
    };
  }

  const shots = await pdf_png(bytes, pages, dpi);
  if (!shots.length) return { ok: false, reason: "El PDF no tiene esas páginas." };

  const worker = await engine(ready.dir);
  /** @type {{page: number, rows: OcrRow[]}[]} */
  const out = [];
  let confSum = 0;
  let confN = 0;
  try {
    for (const shot of shots) {
      const res = await worker.recognize(shot.png);
      /* Split on the same rule a human reads a statement with: runs of two or
         more spaces separate columns. A single space inside a description is
         not a column boundary, and splitting on it turns "SUPERMERCADO
         DISCO" into two cells. */
      const rows = String(res.data.text || "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const cells = line.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
          return { cells, conf: 0 };
        });
      /* One number for the page, not per row: tesseract.js reports a single
         page-level confidence, and inventing per-row numbers by splitting it
         would be a precision the engine never offered. */
      const conf = Math.round(res.data.confidence || 0);
      for (const r of rows) r.conf = conf;
      confSum += conf * Math.max(1, rows.length);
      confN += Math.max(1, rows.length);
      out.push({ page: shot.page, rows });
    }
  } finally {
    await worker.terminate();
  }
  return { ok: true, pages: out, meanConf: confN ? Math.round(confSum / confN) : 0 };
}

export { ASSETS, REQUIRED };
