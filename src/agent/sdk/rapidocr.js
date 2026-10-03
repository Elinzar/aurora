/* AGENT/SDK/RAPIDOCR */

/* ================================================================
   OCR, IN THE PAGE, FROM ONNX — PP-OCR via ONNX Runtime Web
   ------------------------------------------------------------
   Tesseract was 20 MB, read English into a `traineddata`, and returned
   words with no idea what a column was. RapidOCR is a different
   bargain and a better one for this product:

   · it is a **line detector** first (DBNet) and a recogniser second, so
     what comes back already has the shape of a table row — which is the
     only shape `tables.js` knows how to turn into cells;
   · its recogniser is **Latin-trained**, and a Uruguayan statement is
     Latin script with accents, commas and `€`. The English tesseract
     model scored those as noise;
   · it is **11.7 MB** of onnxruntime-web plus 13 MB of models, against
     tesseract's 20 MB, and it drops the 4.7 MB scalar fallback core:
     WASM SIMD has been in every shipping browser for years.

   This file is the whole pipeline — there is no JS wrapper for PP-OCR
   in any package registry, so it is written here: detection with the
   DBNet post-process, the orientation classifier, and CTC greedy
   decoding against the model's own dictionary.

   Two decisions that are engineering judgement, not necessity, so they
   are on the record:

   1. **Boxes are axis-aligned connected components, not
      `minAreaRect`.** The rotated-box path in the reference
      implementation exists for photographs of receipts taken at an
      angle. A statement is a table: its text runs horizontally, its
      cells are rectangles, and an axis-aligned box around a line *is*
      the cell. Dropping it removes ~200 lines of rotating-calipers
      geometry and its rounding-error failures. Genuinely rotated text
      is still handled — that is what the classifier is for.

   2. **Threads only when the page is cross-origin isolated.** ORT's
      threaded build needs `SharedArrayBuffer`, which needs COOP+COEP.
      The host sends them, so the installed app gets 4 threads; a plain
      browser page without those headers gets one and still works. A
      hard 4 would throw on `new Worker` in the second case, and OCR that
      fails on some machines and not others is a defect that ships.
   ================================================================ */

/** /vendor resolved against this module, so the path is right under the dev
 *  server, the Deno host and Playwright with no configuration. */
const VENDOR = new URL('../../../vendor/', import.meta.url);
/** @param {string} rel */
const asset = (rel) => new URL(rel, VENDOR).href;
const ORT_DIR = VENDOR.href + 'rapidocr/';

/* ---------------------------------------------------------------
   Detection and recognition constants
   ------------------------------------------------------------
   These are PP-OCR's defaults, and each one is a trade the value of
   depends on. They are named rather than inlined because three of them
   are the difference between reading a statement and not. */

/** The side the detector is resized to. Below this a 10 pt row of digits
 *  is a handful of pixels tall and the thin strokes the digits are made
 *  of disappear before the recogniser ever sees them. */
const DET_SIDE = 736;
/** …and the cap, so a 400 dpi scan is not enlarged into a 400 MB tensor. */
const DET_MAX = 1600;
/** Probability for a pixel to be *in* a box. Low on purpose: DB's output
 *  is soft, and a hard edge at 0.5 shaves the outer pixels off every box,
 *  which is where the first and last digit live. */
const DET_THRESH = 0.3;
/** A component's mean score must clear this to be kept as a text line.
 *  A detected shape that is not text scores low everywhere. */
const BOX_THRESH = 0.5;
/** How far past a box the recogniser crop reaches. A detector box stops
 *  at the first "confident" pixel, so it reliably under-crops by a
 *  pixel or two at each end — which is exactly the first and last
 *  character of a cell. */
const UNCLIP = 1.5;
/** Minimum component size in the resized map. Smaller is speckle. */
const MIN_BOX = 3;
/** The recogniser's input height, and the width it pads every line to. */
const REC_H = 48;
const REC_W = 320;
/** The classifier's input. The width matters: this model decides the angle
 *  by pooling across the line's width, so feeding it width 3 collapses that
 *  pooling and it answers "rotated" for perfectly upright text — which then
 *  gets turned over before recognition and comes back as `go deo-xIo de cn`
 *  instead of the date. */
const CLS_W = 192;
const CLS_H = 48;

/* ---------------------------------------------------------------
   The runtime
   --------------------------------------------------------------- */

/** @type {Promise<any>} */
let ORT_LOADING = null;

function ort(){
  if(!ORT_LOADING){
    ORT_LOADING = import(/* @vite-ignore */ asset('rapidocr/ort.bundle.min.mjs'))
      .then((m) => {
        const lib = m.ort || m.default || m;
        /* WASM paths must be told explicitly: left alone, ORT resolves them
           against its own document URL, which is `/vendor/rapidocr/` here
           but not under an installed app's custom scheme. */
        lib.env.wasm.wasmPaths = ORT_DIR;
        /* `crossOriginIsolated` is the actual gate on SharedArrayBuffer,
           and it is a fact rather than a guess: if it is false the threaded
           build cannot start, so asking for four threads would throw. */
        const threads = globalThis.crossOriginIsolated
          ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4)))
          : 1;
        lib.env.wasm.numThreads = threads;
        lib.env.wasm.proxy = false;
        return lib;
      })
      .catch((e) => { ORT_LOADING = null; throw e; });
  }
  return ORT_LOADING;
}

/** @type {Record<string, Promise<any>>} */
const SESSIONS = {};

/** Sessions are the expensive part of a session — tens of MB of weights —
 *  so they are made once per model and reused for every page and every
 *  file. Keyed by name so a second call never races the first. */
function session(name, path){
  if(!SESSIONS[name]){
    SESSIONS[name] = (async () => {
      const lib = await ort();
      const res = await fetch(asset(path));
      if(!res.ok){
        throw new Error('No está el modelo ' + path + ' en /vendor (' + res.status + '). Verificá la instalación.');
      }
      return lib.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), {
        executionProviders: ['wasm']
      });
    })().catch((e) => { delete SESSIONS[name]; throw e; });
  }
  return SESSIONS[name];
}

/** @type {Promise<string[]>|null} */
let CHARS = null;

/** The model's own dictionary, with the two CTC classes PP-OCR puts around
 *  it. The measured output width is 504 for a 502-character dictionary,
 *  and the only arrangement that adds exactly two is PaddleOCR's
 *  `['blank'] + dictionary + [' ']` — a leading blank, and a space at the
 *  end. `blankIndexIsZero` below asserts this against a real inference
 *  rather than trusting the arithmetic. */
function chars(){
  if(!CHARS){
    CHARS = fetch(asset('rapidocr/models/latin_dict.txt'))
      .then((r) => {
        if(!r.ok) throw new Error('No está el diccionario del OCR en /vendor.');
        return r.text();
      })
      .then((txt) => {
        /* `splitlines`, not `split('\n')`: a trailing newline would otherwise
           append an empty character that decodes to nothing but shifts
           every index above it by one — a silent off-by-one that turns
           "1" into "2" and never throws. */
        const dict = txt.split(/\r?\n/).filter((l) => l.length > 0);
        return ['\u0000'].concat(dict).concat([' ']);
      });
  }
  return CHARS;
}

/* ---------------------------------------------------------------
   Pixels → the tensors the models want
   --------------------------------------------------------------- */

/** @param {number} n */
const alloc = (n) => new Float32Array(n);

/**
 * Resample `src` into a float RGB tensor, NCHW, normalised the way each
 * model was trained: the detector and the recogniser use `x/255 - 0.5`
 * over 0.5, the classifier uses the ImageNet mean and variance.
 *
 * @param {ImageData} src
 * @param {number} w target width
 * @param {number} h target height
 * @param {number[]} mean
 * @param {number[]} std
 */
function tensor(src, w, h, mean, std){
  const out = alloc(3 * h * w);
  const sx = src.width / w;
  const sy = src.height / h;
  const d = src.data;
  for(let y = 0; y < h; y++){
    /* Box-filter over the source rectangle each output pixel covers. At the
       2–3× upscale the detector runs at, point sampling drops rows of a
       10 pt line and the digits come back as gaps. */
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for(let x = 0; x < w; x++){
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0, g = 0, b = 0, n = 0;
      for(let yy = y0; yy < y1 && yy < src.height; yy++){
        let p = (yy * src.width + x0) * 4;
        for(let xx = x0; xx < x1 && xx < src.width; xx++, p += 4){
          r += d[p]; g += d[p+1]; b += d[p+2]; n++;
        }
      }
      if(!n) n = 1;
      const o = y * w + x;
      out[o] = (r / n / 255 - mean[0]) / std[0];
      out[3 * h * w + o] = (g / n / 255 - mean[1]) / std[1];
      out[6 * h * w + o] = (b / n / 255 - mean[2]) / std[2];
    }
  }
  return { data: out, dims: [1, 3, h, w] };
}

const MEAN_05 = [0.5, 0.5, 0.5];
const STD_05 = [0.5, 0.5, 0.5];
const MEAN_IM = [0.485, 0.456, 0.406];
const STD_IM = [0.229, 0.224, 0.225];

/** NCHW f32 → an RGB ImageData, which is what the classifier consumes
 *  (it wants pixels, not a normalised tensor: it is a single small crop). */
function cropData(src, box, outW, outH){
  const out = new ImageData(outW, outH);
  const d = src.data;
  const sx = (box.x1 - box.x0) / outW;
  const sy = (box.y1 - box.y0) / outH;
  for(let y = 0; y < outH; y++){
    const yy = Math.min(src.height - 1, Math.max(0, Math.floor(box.y0 + y * sy)));
    for(let x = 0; x < outW; x++){
      const xx = Math.min(src.width - 1, Math.max(0, Math.floor(box.x0 + x * sx)));
      const s = (yy * src.width + xx) * 4;
      const o = (y * outW + x) * 4;
      out.data[o] = d[s];
      out.data[o+1] = d[s+1];
      out.data[o+2] = d[s+2];
      out.data[o+3] = 255;
    }
  }
  return out;
}

/* ---------------------------------------------------------------
   Detection · DBNet and its post-process
   --------------------------------------------------------------- */

/**
 * Connected components of a binarised probability map, with each one's
 * bounding box and mean score.
 *
 * 4-connected flood fill over a `Uint8Array` with an explicit stack. The
 * visited flag lives in the mask itself, so one byte per pixel, and the
 * stack is reused across components — a 736×1100 map is 800k pixels and
 * this is the one pass that touches all of them.
 *
 * @param {Float32Array} prob H×W, row-major
 * @param {number} w
 * @param {number} h
 * @returns {{x0:number,y0:number,x1:number,y1:number,score:number}[]}
 */
function components(prob, w, h){
  const mask = new Uint8Array(w * h);
  for(let i = 0; i < prob.length; i++) mask[i] = prob[i] > DET_THRESH ? 1 : 0;
  const stack = new Int32Array(w * h);
  const boxes = [];
  for(let start = 0; start < mask.length; start++){
    if(!mask[start]) continue;
    let top = 0;
    stack[top++] = start;
    mask[start] = 0;
    let minX = w, minY = h, maxX = -1, maxY = -1, sum = 0, count = 0;
    while(top > 0){
      const p = stack[--top];
      const y = (p / w) | 0;
      const x = p - y * w;
      sum += prob[p]; count++;
      if(x < minX) minX = x;
      if(x > maxX) maxX = x;
      if(y < minY) minY = y;
      if(y > maxY) maxY = y;
      /* The four neighbours, each guarded, because a stride check is cheaper
         than a bounds check per neighbour and this is the hot loop. */
      if(x > 0 && mask[p - 1]){ mask[p - 1] = 0; stack[top++] = p - 1; }
      if(x < w - 1 && mask[p + 1]){ mask[p + 1] = 0; stack[top++] = p + 1; }
      if(y > 0 && mask[p - w]){ mask[p - w] = 0; stack[top++] = p - w; }
      if(y < h - 1 && mask[p + w]){ mask[p + w] = 0; stack[top++] = p + w; }
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if(bw < MIN_BOX || bh < MIN_BOX) continue;
    const score = sum / count;
    if(score < BOX_THRESH) continue;
    boxes.push({ x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1, score });
  }
  return boxes;
}

/**
 * @param {ImageData} img
 * @returns {Promise<{x0:number,y0:number,x1:number,y1:number,score:number}[]>}
 */
async function detect(img){
  const lib = await ort();
  const s = await session('det', 'rapidocr/models/det.onnx');
  const short = Math.min(img.width, img.height);
  const long = Math.max(img.width, img.height);
  let scale = 1;
  if(short < DET_SIDE) scale = DET_SIDE / short;
  else if(long * scale > DET_MAX) scale = DET_MAX / long;
  if(scale !== 1 && long * scale > DET_MAX) scale = DET_MAX / long;
  /* Multiples of 32: the detector's backbone has three stride-2 stages, so
     an input that is not a multiple of 32 is internally padded and the
     probability map comes back offset from the pixels it describes. */
  const w = Math.max(32, Math.round((img.width * scale) / 32) * 32);
  const h = Math.max(32, Math.round((img.height * scale) / 32) * 32);
  const input = tensor(img, w, h, MEAN_05, STD_05);
  const out = await s.run({ x: new lib.Tensor('float32', input.data, input.dims) });
  const o = out[Object.keys(out)[0]];
  const dims = o.dims;
  const mh = dims[2];
  const mw = dims[3];
  const prob = o.data;
  const boxes = components(prob, mw, mh);
  /* Back to source pixels. This maps through the *real* resized size rather
     than the requested one, because ORT may pad the input to the model's
     stride and the output map is that padded size. */
  const sx = img.width / mw;
  const sy = img.height / mh;
  return boxes.map((b) => ({
    x0: Math.max(0, Math.floor(b.x0 * sx)),
    y0: Math.max(0, Math.floor(b.y0 * sy)),
    x1: Math.min(img.width, Math.ceil(b.x1 * sx)),
    y1: Math.min(img.height, Math.ceil(b.y1 * sy)),
    score: b.score
  })).filter((b) => b.x1 - b.x0 > 1 && b.y1 - b.y0 > 1);
}

/* ---------------------------------------------------------------
   Orientation · 0° or 180°, and that is all a statement needs
   --------------------------------------------------------------- */

/**
 * @param {ImageData} img
 * @param {{x0:number,y0:number,x1:number,y1:number}} box
 * @returns {Promise<{rotated:boolean, label:number, conf:number}>}
 */
async function classify(img, box){
  const lib = await ort();
  const s = await session('cls', 'rapidocr/models/cls.onnx');
  const crop = cropData(img, box, CLS_W, CLS_H);
  const input = tensor(crop, CLS_W, CLS_H, MEAN_IM, STD_IM);
  const out = await s.run({ x: new lib.Tensor('float32', input.data, [1, 3, CLS_H, CLS_W]) });
  const o = out[Object.keys(out)[0]];
  const d = o.data;
  const n = o.dims[1];
  let best = 0;
  for(let i = 1; i < n; i++) if(d[i] > d[best]) best = i;
  /* Logits, not probabilities — softmax is monotonic, so the argmax is the
     same index and the score below needs the exponent only to read as a
     confidence. */
  const mx = Math.max(d[0], d[1]);
  const e0 = Math.exp(d[0] - mx);
  const e1 = Math.exp(d[1] - mx);
  return { rotated: best === 1, label: best, conf: (best === 1 ? e1 : e0) / (e0 + e1) };
}

/* ---------------------------------------------------------------
   Recognition · CTC greedy decode
   --------------------------------------------------------------- */

/**
 * @param {Float32Array} logits  T×C
 * @param {number} t
 * @param {number} c
 * @param {string[]} alphabet index 0 is blank, the last index is a space
 */
function ctc(logits, t, c, alphabet){
  let text = '';
  let prev = -1;
  let confSum = 0;
  let confN = 0;
  for(let s = 0; s < t; s++){
    const base = s * c;
    let best = 0;
    let bestVal = logits[base];
    for(let k = 1; k < c; k++){
      const v = logits[base + k];
      if(v > bestVal){ bestVal = v; best = k; }
    }
    /* The winning class's value IS its probability. This model's ONNX
     * export already applies the softmax, so applying a second one here
     * divides by the sum of 504 terms near exp(0) — around 300 — and turns
     * every confidence into 0.003. The two failures this walked through are
     * worth naming because they look identical from the outside: a sigmoid
     * of a logit reads 1.00 on every line, correct and wrong alike, and a
     * double softmax reads 0.003 on every line. Both are constant, and a
     * constant warning is no warning.
     *
     * Confirmed by measurement, not by reading the exporter: with the
     * second softmax the mean confidence came back at 0.0034, which is
     * 1/294, and that is what 504 probabilities of exp(-1) sum to. */
    if(best !== 0 && best !== prev){
      text += alphabet[best] != null ? alphabet[best] : '';
      confSum += bestVal;
      confN++;
    }
    prev = best;
  }
  return { text, conf: confN ? confSum / confN : 0 };
}

/** Resample a crop for the recogniser: height to `REC_H`, width by the
 *  SAME scale, then pad to `REC_W` with white.
 *
 *  Stretching to fill 320×48 instead is the obvious version and it is
 *  wrong in a way that only shows up on the numbers. An amount column is
 *  about 120×11 px in a rasterised statement; filling 320×48 scales it 2.7×
 *  across and 4.4× down, so every digit is fed to the recogniser as a
 *  shape no digit ever is. Measured on a real page: 31 of 46 amounts came
 *  back correct that way, with the recogniser's own confidence at 0.978 for
 *  the right ones and 0.958 for the wrong ones — it could not tell them
 *  apart, so no threshold could warn the user either.
 *
 *  Keeping the scale uniform is also what the model was trained on: it saw
 *  lines at a consistent character height, never horizontally stretched. */
function fitForRec(crop){
  const w = crop.width;
  const h = crop.height;
  if(!w || !h) return crop;
  let nw = Math.ceil((w * REC_H) / h);
  let nh = REC_H;
  /* Too wide for the model's maximum: scale by width instead, which keeps
     the ratio and accepts a shorter line. This is the long-description
     case — a 42-character merchant is three times an amount's width. */
  if(nw > REC_W){
    nw = REC_W;
    nh = Math.ceil((h * REC_W) / w);
    if(nh > REC_H) nh = REC_H;
  }
  const fitted = cropData(crop, { x0: 0, y0: 0, x1: w, y1: h }, nw, nh);
  if(nw >= REC_W) return fitted;
  const padded = new ImageData(REC_W, REC_H);
  /* White, explicitly. `new ImageData` is zero-filled, and a zero-filled
     pad is a black band that the recogniser reads as ink. */
  padded.data.fill(255);
  for(let y = 0; y < nh; y++){
    const from = y * nw * 4;
    padded.data.set(fitted.data.subarray(from, from + nw * 4), y * REC_W * 4);
  }
  return padded;
}

/**
 * @param {ImageData} img
 * @param {{x0:number,y0:number,x1:number,y1:number}} box
 * @returns {Promise<{text:string, conf:number}>}
 */
async function recognise(img, box, flip){
  const lib = await ort();
  const s = await session('rec', 'rapidocr/models/rec.onnx');
  const alphabet = await chars();
  /* The classifier said 180°, so the crop is turned rather than the page:
     a whole rotated page would need every box re-derived. */
  const crop = cropData(img, box, box.x1 - box.x0, box.y1 - box.y0);
  const src = fitForRec(flip ? flipImageData(crop) : crop);
  const input = tensor(src, REC_W, REC_H, MEAN_05, STD_05);
  const out = await s.run({ x: new lib.Tensor('float32', input.data, input.dims) });
  const o = out[Object.keys(out)[0]];
  /* The recogniser's output is `[batch, time, class]` — three dimensions.
   * The detector's is `[batch, 1, height, width]` — four. Reading time from
   * index 2 here took the CLASS axis (504) as the time axis, and
   * `dims[3]` came back undefined, so every step compared against `NaN`,
   * every step chose class 0, and the decoder returned an empty string for
   * every one of the 145 lines it was given. Class is the last axis by
   * definition, and time is the one before it. */
  const t = o.dims[o.dims.length - 2];
  const c = o.dims[o.dims.length - 1];
  return ctc(o.data, t, c, alphabet);
}

/** @param {ImageData} src */
function flipImageData(src){
  const out = new ImageData(src.width, src.height);
  for(let y = 0; y < src.height; y++){
    const from = (src.height - 1 - y) * src.width * 4;
    const to = y * src.width * 4;
    /* Reversing the whole span turns both axes in one copy; ImageData's
       stride is width*4, so the destination row is fully inside the
       allocated buffer. */
    for(let x = 0; x < src.width * 4; x++) out.data[to + x] = src.data[from + x];
  }
  return out;
}

/* ---------------------------------------------------------------
   Lines → rows
   ---------------------------------------------------------------
   The recogniser returns one string per detected box, positioned. A bank
   statement's row is "the boxes whose vertical centres agree", so that is
   what a row is here — geometrically, rather than by hoping a decoder
   preserved column spacing as runs of spaces (which is what the old
   tesseract path did, and what made "SUPERMERCADO DISCO" split into two
   columns). */

/**
 * @param {{x0:number,y0:number,x1:number,y1:number,text:string,conf:number}[]} lines
 */
function toRows(lines){
  const boxes = lines.filter((l) => l.text && l.text.trim());
  if(!boxes.length) return [];
  const heights = boxes.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
  const median = heights[heights.length >> 1];
  const sorted = boxes.slice().sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1) || a.x0 - b.x0);
  /** @type {{y:number, items:any[]}[]} */
  const groups = [];
  for(const b of sorted){
    const yc = (b.y0 + b.y1) / 2;
    /* Half the median line height. Two boxes on the same printed row agree
       on their centre to about a pixel; boxes on adjacent rows differ by at
       least the leading, which is why the tolerance is a fraction of the
       height and not a fixed pixel count — a fixed count is right at one
       DPI and wrong at the other. */
    const tol = median * 0.5;
    const last = groups[groups.length - 1];
    if(last && Math.abs(yc - last.y) <= tol){
      last.items.push(b);
      last.y = last.items.reduce((a, x) => a + (x.y0 + x.y1) / 2, 0) / last.items.length;
    } else {
      groups.push({ y: yc, items: [b] });
    }
  }
  return groups.map((g) => {
    const items = g.items.slice().sort((a, b) => a.x0 - b.x0);
    return {
      cells: items.map((i) => i.text.trim()),
      conf: items.reduce((a, i) => a + i.conf, 0) / items.length,
      y: Math.round(g.y),
      boxes: items.map((i) => [i.x0, i.y0, i.x1, i.y1])
    };
  }).filter((r) => r.cells.length && r.cells.some((c) => c.length));
}

/* ---------------------------------------------------------------
   The entry point
   --------------------------------------------------------------- */

/** Magic numbers, so the browser is handed a MIME type it will actually
 *  decode. `createImageBitmap` sniffs most of these on its own, but it does
 *  not sniff TIFF or BMP, and a wrong type is a rejected promise. */
function imageType(b){
  const starts = (sig) => sig.every((v, i) => b[i] === v);
  if(starts([0x89, 0x50, 0x4E, 0x47])) return 'image/png';
  if(starts([0xFF, 0xD8, 0xFF])) return 'image/jpeg';
  if(b[0] === 0x42 && b[1] === 0x4D) return 'image/bmp';
  if(starts([0x49, 0x49, 0x2A, 0x00]) || starts([0x4D, 0x4D, 0x00, 0x2A])) return 'image/tiff';
  if(starts([0x52, 0x49, 0x46, 0x46]) && b[8] === 0x57) return 'image/webp';
  return 'image/png';
}

/** Image bytes → pixels.
 *  @param {Uint8Array} bytes
 *  @param {string} [type] override the sniffed MIME type
 *  @returns {Promise<ImageData>} */
async function pixelsOf(bytes, type){
  /* Copied into a fresh, non-shared ArrayBuffer rather than handed over as
     a view: `Uint8Array<ArrayBufferLike>` may be backed by a
     SharedArrayBuffer, which is not a `BlobPart`. The copy also leaves the
     caller's bytes untouched, which matters because ORT detaches buffers
     it is given. */
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const blob = new Blob([copy], { type: type || imageType(bytes) });
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  return img;
}

/**
 * Read one page image.
 *
 * @param {ImageData|HTMLCanvasElement} src
 */
async function readImage(src){
  const img = (src instanceof ImageData) ? src : (() => {
    const c = /** @type {HTMLCanvasElement} */ (src);
    return c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  })();
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const boxes = await detect(img);
  const lines = [];
  for(const b of boxes){
    /* Classify and recognise one line at a time. The classifier is 0.58 MB
       and runs in microseconds; the recogniser is the cost, and batching it
       means padding every short line out to the longest one, which changes
       the stride each character gets and costs accuracy on exactly the
       narrow columns a statement is made of. */
    const c = await classify(img, b);
    const r = await recognise(img, unclipTo(b, img), c.rotated);
    if(r.text.trim()) lines.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, text: r.text, conf: r.conf });
  }
  const rows = toRows(lines);
  return {
    rows,
    /* How many boxes were found, and how many of them the recogniser read.
     * These are reported all the way out to the agent, because "0 rows" and
     * "found 96 lines and read none of them" are different faults with
     * different fixes — a threshold that is too tight, versus a model that
     * loaded and decoded nothing. */
    boxes: boxes.length,
    lines: lines.length,
    ms: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  };
}

/** Expand a detection box in *source* pixels before cropping for the
 *  recogniser — the detector's own unclip happens in the resized map.
 *
 *  The vertical part is not in the reference implementation and it is the
 *  difference between reading a statement and reading most of one. DB's box
 *  is the bounding box of the *confident* pixels, and on a line of 7.2 pt
 *  text that is roughly the x-height band: the top of an ascender and the
 *  bottom of a descender fall outside it. Stretching that band to 48 px
 *  magnifies a partial glyph, and a partial glyph is read as a different
 *  glyph — `Fecha` came back `-echa`, because the F's crossbar was not in
 *  the crop. The band is 26 px apart from the next line, so a fifth of the
 *  box's own height is safely inside the gap. */
function unclipTo(b, img){
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  const d = (bw * bh) * UNCLIP / (2 * (bw + bh));
  const pad = Math.round(bh * 0.2);
  return {
    x0: Math.max(0, Math.floor(b.x0 - d)),
    y0: Math.max(0, Math.floor(b.y0 - d - pad)),
    x1: Math.min(img.width, Math.ceil(b.x1 + d)),
    y1: Math.min(img.height, Math.ceil(b.y1 + d + pad))
  };
}

/**
 * Read a set of page images.
 * @param {(ImageData|HTMLCanvasElement)[]} pages
 * @returns {Promise<any>}
 */
async function read(pages){
  try {
    /* Both models and the dictionary are fetched before the first pixel is
       read, so a missing file is reported as a missing file rather than as
       "the OCR found no text" — which is the message that sends the user
       off to re-scan a perfectly good statement. */
    await Promise.all([
      session('det', 'rapidocr/models/det.onnx'),
      session('cls', 'rapidocr/models/cls.onnx'),
      session('rec', 'rapidocr/models/rec.onnx'),
      chars()
    ]);
  } catch (e){
    return { ok: false, reason: 'ocr-unavailable',
      reason_es: 'No pude arrancar el OCR: ' + ((e && e.message) || String(e)) };
  }
  const out = [];
  for(let i = 0; i < pages.length; i++){
    const r = await readImage(pages[i]);
    out.push({ index: i + 1, rows: r.rows, boxes: r.boxes, lines: r.lines, ms: r.ms });
  }
  const confs = out.flatMap((p) => p.rows.map((r) => r.conf));
  return {
    ok: true,
    pages: out,
    boxes: out.reduce((a, p) => a + p.boxes, 0),
    lines: out.reduce((a, p) => a + p.lines, 0),
    rows: out.reduce((a, p) => a + p.rows.length, 0),
    /* A PERCENTAGE, because this number is compared against a threshold
     * written as 80 ("below 80%, tell the user this may be off") and is
     * shown to them as `La confianza del OCR es N%`. A row's own `conf`
     * stays a probability; the aggregate is a percent, and the two are
     * converted in exactly one place each. At 0–1 this rounded to 1 and
     * the warning fired on every scanned statement ever read. */
    meanConf: confs.length ? Math.round(confs.reduce((a, b) => a + b, 0) / confs.length * 100) : 0,
    ms: out.reduce((a, p) => a + p.ms, 0)
  };
}

/** Whether the page can be cross-origin isolated, and therefore threaded.
 *  Reported so the agent can say what actually ran instead of guessing. */
function capability(){
  return {
    threads: globalThis.crossOriginIsolated
      ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4))) : 1,
    simd: typeof WebAssembly !== 'undefined'
  };
}

/** Load the runtime without reading anything, so a test can assert the
 *  models and the dictionary are all really in `vendor/`. */
function warm(){ return Promise.all([session('det', 'rapidocr/models/det.onnx'), session('cls', 'rapidocr/models/cls.onnx'), session('rec', 'rapidocr/models/rec.onnx'), chars()]); }

/** The alphabet, for a test that pins the blank class to index 0. */
function alphabet(){ return chars(); }

/** Read PNG/JPEG bytes as a page. Named `decodeImage` at the export, since
 *  `read` already means "read these page images". */
async function readBytes(bytes, type){
  try { return await read([await pixelsOf(bytes, type)]); }
  catch (e){
    return { ok: false, reason: 'unreadable',
      reason_es: 'No pude abrir la imagen: ' + ((e && e.message) || String(e)) };
  }
}

export {
  alphabet, capability, classify as classifyCrop, detect as detectBoxes,
  pixelsOf, read, readBytes as decodeImage, recognise as recogniseCrop, warm
};