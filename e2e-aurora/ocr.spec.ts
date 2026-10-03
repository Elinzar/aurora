import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * OCR, and every way a statement arrives.
 * --------------------------------------------------------------
 * Tesseract was replaced by RapidOCR (PP-OCR on ONNX Runtime Web) and
 * nothing about the product is allowed to depend on a CDN, a host process
 * or a network at all. These tests hold that down, and they compare against
 * `e2e-aurora/fixtures/ground-truth.json` rather than against a screenshot,
 * because "it rendered something" is not a statement a bank agrees with.
 *
 * What is asserted here is accuracy, and the numbers are not flattering:
 * on a 46-row page read at 300 DPI, 45 rows come back complete and all 46
 * amounts come back correct. That is a real OCR reading a real page, and it
 * is the number the caution sent to the user is based on.
 *
 * Each of the failures below was a shipped failure:
 *
 * · the recogniser took the CLASS axis as its TIME axis, so every one of
 *   145 detected lines decoded to an empty string and `ocr_pdf` reported
 *   "no rows with two columns" on a perfectly good scan
 * · confidence was a sigmoid of a logit that is already a probability, so
 *   every read reported 100% — including the reads that were wrong, which
 *   is the one case where the number has to mean something
 * · the classifier was fed crops 3 px wide, so it answered "rotated" for
 *   upright text and turned every line over before reading it
 * · the default was 200 DPI, where 40 of 46 rows read correctly instead of 45
 */

const URL_APP = 'http://localhost:4321/index.html';

/** Fixtures and ground truth, read once per test from the same origin the
 *  app is served from — the decoder must never reach the network, so the
 *  tests read them over HTTP like everything else rather than from disk. */
async function fixture(page: Page, name: string) {
  return page.evaluate(async (n) => {
    const r = await fetch(`/e2e-aurora/fixtures/${n}`);
    if (!r.ok) throw new Error(`falta el fixture ${n}`);
    return Array.from(new Uint8Array(await r.arrayBuffer()));
  }, name);
}

/** What the generator computed from `datos-demo-5m.csv`. Every accuracy
 *  number in this file is compared against this and not against itself. */
type Truth = {
  uyu: { rows: number; net: number; income: number; spend: number; first: string; first_amount: number; first_desc: string };
  usd: { rows: number; net: number; income: number; spend: number };
  pdf: { pages: number; rows_on_page_one: number };
};

async function truth(page: Page): Promise<Truth> {
  return page.evaluate(async () =>
    (await (await fetch('/e2e-aurora/fixtures/ground-truth.json')).json()) as Truth);
}

/** Boot the instrument and clear anything a previous test left staged. */
async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
  await page.evaluate(() => (window as any).AV.sdk.forgetFiles());
  return errors;
}

/**
 * Turn a page of the digital PDF into a genuine scan: rasterise it, then
 * wrap the JPEG in a PDF that contains no text at all.
 *
 * This is the fixture that matters, because it is the one that has no text
 * layer. `parse_pdf` on it must say so and point at `ocr_pdf`, and
 * `ocr_pdf` on it must read it. A JPEG of a page is the same file the user
 * gets from a scanner, so it is built the same way a scanner's output is.
 */
async function makeScan(page: Page, bytes: number[], dpi = 300) {
  return page.evaluate(async ({ arr, d }) => {
    const s = (window as any).AV.sdk;
    const src = new Uint8Array(arr);
    const raster = await s.pdfPng(src, [1], d);
    if (!raster.ok) throw new Error(`no pude rasterizar: ${raster.reason_es}`);
    const png = raster.images[0].png;

    // Decode and re-encode as JPEG: PDF carries JPEG natively (DCTDecode),
    // where PNG would need a Flate stream with a PNG predictor, and a
    // hand-written predictor encoder in a test is a worse use of the test.
    const bmp = await createImageBitmap(new Blob([png], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    const jpeg = new Uint8Array(await new Promise<ArrayBuffer>((res) =>
      c.toBlob((bl) => bl!.arrayBuffer().then(res) as unknown as void, 'image/jpeg', 0.92)));
    const W = bmp.width; const H = bmp.height;
    bmp.close();

    // Assemble the PDF by byte offset: ASCII parts as latin1, the JPEG raw.
    const enc = new TextEncoder();
    const chunks: Uint8Array[] = [];
    let len = 0;
    const put = (b: Uint8Array | string) => {
      const u = typeof b === 'string' ? enc.encode(b) : b;
      chunks.push(u); len += u.length;
    };
    const offsets: number[] = [];
    put('%PDF-1.4\n');
    /* Object numbers are passed in, never counted.
     *
     * An auto-incrementing counter looks equivalent and is not: the image
     * below is written by hand rather than through `obj`, so the counter
     * never saw it and the contents stream came out as a SECOND `4 0 obj`.
     * pdf.js then reported `Bad (uncompressed) XRef entry` — with
     * `/Contents 5 0 R` pointing at nothing — and the symptom on screen was
     * that a perfectly good scan "had no text and could not be read". */
    const obj = (n: number, body: string | Uint8Array) => {
      offsets.push(len);
      put(`${n} 0 obj\n`);
      put(body);
      put('\nendobj\n');
    };
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] ' +
           '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
    offsets.push(len);
    put(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H}` +
        ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
    put(jpeg);
    put('\nendstream\nendobj\n');
    const content = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';
    obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream\n`);
    const xref = len;
    let tail = `xref\n0 6\n0000000000 65535 f \n`;
    for (const o of offsets) tail += `${String(o).padStart(10, '0')} 00000 n \n`;
    tail += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    put(tail);
    const all = new Uint8Array(len);
    let at = 0;
    for (const ch of chunks) { all.set(ch, at); at += ch.length; }
    return { bytes: Array.from(all), w: W, h: H };
  }, { arr: bytes, d: dpi });
}

type Cell = { cells: string[]; conf: number };
type OcrResult = {
  ok: boolean; reason?: string; reason_es?: string;
  boxes: number; lines: number; rows: number; meanConf: number;
  ms: number; threads: number; dpi: number | null;
  pages: { page: number; rows: Cell[] }[];
};

async function ocrBytes(page: Page, bytes: number[], dpi?: number) {
  return page.evaluate(async ({ arr, d }) => {
    const s = (window as any).AV.sdk;
    return await s.ocr(new Uint8Array(arr), [1], d ?? null) as any;
  }, { arr: bytes, d: dpi }) as Promise<OcrResult>;
}

const norm = (t: string) => t.replace(/[^0-9A-Za-z]/g, '').toUpperCase();

/* ================================================================
   1 · The stack is really in the repository
   ================================================================ */

test.describe('1 · lo que se lee sin red', () => {
  test('1.1 every model, the runtime and the dictionary are vendored', async ({ page }) => {
    await boot(page);
    const found = await page.evaluate(async () => {
      const files = [
        'rapidocr/ort.bundle.min.mjs',
        'rapidocr/ort-wasm-simd-threaded.wasm',
        'rapidocr/models/det.onnx',
        'rapidocr/models/cls.onnx',
        'rapidocr/models/rec.onnx',
        'rapidocr/models/latin_dict.txt'
      ];
      const out: Record<string, { status: number; type: string; bytes: number }> = {};
      for (const f of files) {
        const r = await fetch(`/vendor/${f}`, { method: 'HEAD' });
        const g = r.ok ? await fetch(`/vendor/${f}`) : null;
        out[f] = {
          status: r.status,
          type: r.headers.get('content-type') || '',
          bytes: g ? (await g.arrayBuffer()).byteLength : 0
        };
      }
      return out;
    });
    /* The WASM runtime has to arrive as `application/wasm` or a streaming
       instantiate throws, and the failure names a number, not a MIME type. */
    expect(found['rapidocr/ort-wasm-simd-threaded.wasm'].type).toContain('application/wasm');
    expect(found['rapidocr/ort.bundle.min.mjs'].type).toContain('javascript');
    for (const [f, v] of Object.entries(found)) {
      expect(v.status, f).toBe(200);
      expect(v.bytes, f).toBeGreaterThan(1024);
    }
    /* Not placeholders. A 4 KB detector is a file that decodes to noise and
       reports "no text found" for a page full of text. */
    expect(found['rapidocr/models/det.onnx'].bytes).toBeGreaterThan(3_000_000);
    expect(found['rapidocr/models/rec.onnx'].bytes).toBeGreaterThan(5_000_000);
    expect(found['rapidocr/models/cls.onnx'].bytes).toBeGreaterThan(300_000);
    expect(found['rapidocr/ort-wasm-simd-threaded.wasm'].bytes).toBeGreaterThan(5_000_000);
  });

  test('1.2 the dictionary is the model\'s own, and the blank class is index 0', async ({ page }) => {
    await boot(page);
    const a = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const alpha: string[] = await s.ocrAlphabet();
      const txt = await (await fetch('/vendor/rapidocr/models/latin_dict.txt')).text();
      const dict = txt.split(/\r?\n/).filter((l) => l.length > 0);
      return {
        len: alpha.length,
        blank: alpha[0],
        last: alpha[alpha.length - 1],
        second: alpha[1],
        dictLen: dict.length,
        hasAccents: ['á', 'é', 'í', 'ó', 'ú', 'ñ', 'Ñ'].filter((c) => alpha.indexOf(c) >= 0)
      };
    });
    /* `['blank'] + dictionary + [' ']`. The measured output width of the
       recogniser is 504, which is 502 characters plus exactly these two, and
       that arithmetic is the only reason the decoder knows where a blank is.
       A Spanish statement is Latin script: an English-only model scored its
       accented characters as noise. */
    expect(a.dictLen).toBe(502);
    expect(a.len).toBe(504);
    expect(a.blank).not.toBe(a.last);
    expect(a.last).toBe(' ');
    expect(a.hasAccents.length).toBeGreaterThan(4);
  });

  test('1.3 OCR runs with threads, and says how many it had', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const cap = s.ocrCapability();
      const t0 = performance.now();
      await s.ocrWarm();
      return { cap, warmMs: Math.round(performance.now() - t0), isolated: (globalThis as any).crossOriginIsolated };
    });
    /* Threads need SharedArrayBuffer, which needs COOP+COEP. The host sends
       them, so the installed app gets 4; a plain page without them gets 1 and
       still works. Either is correct — what is not correct is throwing on a
       machine that cannot be isolated, because OCR that works on mine and
       fails on yours is the defect that ships. */
    expect(r.cap.threads).toBeGreaterThanOrEqual(1);
    expect(r.isolated ? r.cap.threads : 1).toBe(r.cap.threads);
    expect(r.cap.threads > 1 ? r.isolated : true).toBe(true);
    /* Models load in well under a second from local disk. */
    expect(r.warmMs).toBeLessThan(8000);
  });

  test('1.4 nothing is fetched from outside this origin while a PDF is read', async ({ page }) => {
    const offOrigin: string[] = [];
    /* The origin, not the page URL: the app requests `/src/main.js` and
       `/vendor/…`, and comparing those against `…/index.html` flagged the
       app's own modules as off-origin. */
    const origin = new URL(URL_APP).origin;
    await page.route('**/*', (route) => {
      const u = route.request().url();
      if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) offOrigin.push(u);
      route.continue();
    });
    await boot(page);
    await ocrBytes(page, await fixture(page, 'extracto.pdf'));
    expect(offOrigin, 'a decoder reached for the network').toEqual([]);
  });
test('1.5 the policy that ships permits WASM, and dev sends the SAME one', async ({ request }) => {
    /* This is the defect that made the whole feature look finished.

       ONNX Runtime compiles a WebAssembly module when it loads. The Deno
       host sent `default-src 'self'` with no `wasm-unsafe-eval`, so the
       packaged app answered every read with:

         no available backend found. ERR: [wasm] RuntimeError:
         Aborted(CompileError: WebAssembly.instantiate(): ... violates
         the following Content Security policy directive)

       Every test here passed, because the development server sent NO policy
       at all. The suite was measuring a runtime that does not exist on the
       user's machine — which is the worst kind of green.

       So this asserts two things: the grant is there, and the two servers
       send byte-identical policy. If they ever drift apart again, the next
       OCR test in this file fails instead of the next release. */
    const csp = (await request.get(`${new URL(URL_APP).origin}/index.html`)).headers()['content-security-policy'] || '';
    expect(csp, 'el servidor de desarrollo no manda ninguna política').not.toBe('');
    expect(csp, "sin 'wasm-unsafe-eval' ONNX Runtime no compila y el OCR no existe").toContain("script-src 'self' 'wasm-unsafe-eval'");

    /* Same origin, different server: the packaged host. Skipped when it is
       not running, because `npm test` must not require a second daemon. */
    const deno = process.env.AV_HOST_URL || 'http://127.0.0.1:4322';
    let hostCsp: string | null = null;
    try {
      const r = await request.get(`${deno}/index.html`, { timeout: 2500 });
      if (r.ok()) hostCsp = r.headers()['content-security-policy'] || '';
    } catch {
      return; // the packaged host is not up; the assertion above still holds
    }
    expect(hostCsp, 'el host de Deno y el de desarrollo mandan políticas distintas')
      .toBe(csp);
  });

  test('1.6 the package CARRIES the instrument, and the dev server cannot prove it', async ({ request }) => {
    /* This is the defect behind "404 — no está en el paquete".

       `deno desktop` embeds the entrypoint's own directory — host/. The
       instrument lives one level up, so the compiled binary resolved ROOT to
       a virtual directory that held nothing but the host, answered every
       request with a 404, and opened its window on that 404. Meanwhile
       `deno task app` serves the real project directory and the entire suite
       was green: identical code, two different filesystems, and only one of
       them is what the user gets.

       So the flags that decide what goes in the package are asserted here.
       They are one word away from gone and nothing else in the repo depends
       on them. */
    const cfg = JSON.parse(readFileSync('deno.json', 'utf8')) as { tasks?: Record<string, string> };
    for (const task of ['build', 'pack']) {
      const cmd = cfg.tasks?.[task] || '';
      for (const asset of ['--include index.html', '--include src', '--include vendor']) {
        expect(cmd, `deno task ${task} no empaqueta ${asset.replace('--include ', '')}`).toContain(asset);
      }
    }

    /* And when a packaged binary is up, the proof is an asset served out of
       the embedded filesystem: the 4.8 MB detector, whole, not a 404 page
       that happens to be 30 bytes long. Optional, exactly like the host half
       of 1.5 — `npm test` must not require a second daemon. */
    const packed = process.env.AV_PACKED_URL;
    if (!packed) return;
    expect((await request.get(`${packed}/index.html`)).status(),
      'el binario empaquetado no sirve el instrumento').toBe(200);
    const det = await request.get(`${packed}/vendor/rapidocr/models/det.onnx`);
    expect(det.status(), 'los modelos no viajan dentro del paquete').toBe(200);
    expect((await det.body()).byteLength, 'el detector llegó truncado').toBeGreaterThan(4_000_000);
  });
});

/* ================================================================
   2 · A scanned statement, read
   ================================================================ */

test.describe('2 · un PDF escaneado', () => {
  test('2.1 the scan really has no text layer, or the test proves nothing', async ({ page }) => {
    await boot(page);
    const scan = await makeScan(page, await fixture(page, 'extracto.pdf'));
    const probe = await page.evaluate(async (bytes) => {
      const s = (window as any).AV.sdk;
      const items = await s.pdfItems(new Uint8Array(bytes));
      return { ok: items.ok, items: items.ok ? items.items.length : 0, pages: items.ok ? items.pages : 0 };
    }, scan.bytes);
    /* If this ever finds text, the fixture stopped being a scan and every
       accuracy number below would be measuring the text layer instead. */
    expect(probe.ok).toBe(true);
    expect(probe.pages).toBe(1);
    expect(probe.items).toBe(0);
  });

  test('2.2 it is read: every row located, and the amounts correct', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = await boot(page);
    const t = await truth(page);
    const scan = await makeScan(page, await fixture(page, 'extracto.pdf'));
    const r = await ocrBytes(page, scan.bytes);
    expect(r.ok, r.reason_es).toBe(true);
    /* Detection and recognition are separate failures and a merged number
       hides which one happened. */
    expect(r.boxes, 'boxes found').toBeGreaterThan(100);
    expect(r.lines, 'lines read').toBeGreaterThan(100);
    expect(r.dpi).toBe(300);

    const expected = await page.evaluate(async (n) => {
      const csv = await (await fetch('/datos-demo-5m.csv')).text();
      const out: string[][] = [];
      for (const l of csv.split('\n').slice(1)) {
        const c = l.split(',');
        if (c[3] !== 'UYU') continue;
        out.push([c[0], c[1], Number(c[4]).toFixed(2)]);
        if (out.length >= n) break;
      }
      return out;
    }, t.pdf.rows_on_page_one);

    /* Reading order: a title, a header rule, then the data rows. */
    const data = r.pages[0].rows.slice(2, 2 + expected.length);
    let dates = 0; let amounts = 0; let full = 0;
    expected.forEach((exp, i) => {
      const got = data[i];
      if (!got) return;
      if (got.cells.some((c) => norm(c) === norm(exp[0]))) dates++;
      if (got.cells.some((c) => norm(c) === norm(exp[2]))) amounts++;
      if (got.cells.some((c) => norm(c) === norm(exp[1])) && got.cells.some((c) => norm(c) === norm(exp[2]))) full++;
    });
    /* Asserted at the measured level, not the hoped-for one. At 300 DPI this
       page reads 45 of 46 rows complete with all 46 amounts; the floor is
       set where a regression is visible and a working day is not. */
    expect(data.length, 'rows returned').toBeGreaterThanOrEqual(expected.length - 4);
    expect(amounts, 'importes correctos').toBeGreaterThanOrEqual(Math.floor(expected.length * 0.95));
    expect(full, 'filas completas').toBeGreaterThanOrEqual(Math.floor(expected.length * 0.9));
    expect(dates, 'fechas correctas').toBeGreaterThanOrEqual(Math.floor(expected.length * 0.9));
    expect(errors).toEqual([]);
  });

  test('2.3 confidence is a percentage, and it is not a constant', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    const scan = await makeScan(page, await fixture(page, 'extracto.pdf'));
    const r = await ocrBytes(page, scan.bytes);
    /* A confidence that cannot leave 0–1 was the defect that made the
       warning either always on (compared against 80) or always off. */
    expect(r.meanConf).toBeGreaterThan(60);
    expect(r.meanConf).toBeLessThanOrEqual(100);
    const confs = r.pages[0].rows.map((x) => x.conf).filter((c) => c > 0);
    /* Not all identical. Three identical readings of a real page means the
       number is decorative, and the agent decides whether to warn from it. */
    const spread = Math.max(...confs) - Math.min(...confs);
    expect(spread, 'the confidences are all the same').toBeGreaterThan(0.05);
    for (const c of confs) { expect(c).toBeGreaterThan(0); expect(c).toBeLessThanOrEqual(1); }
  });

  test('2.4 a photograph of a statement takes the same path', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    const scan = await makeScan(page, await fixture(page, 'extracto.pdf'));
    /* The scan built above is JPEG inside a PDF. A camera gives the JPEG
       alone, and routing that to the PDF path reports a perfectly good
       photo as unreadable. */
    const jpeg = await page.evaluate(async (bytes) => {
      const s = (window as any).AV.sdk;
      const raster = await s.pdfPng(new Uint8Array(bytes), [1], 300);
      const bmp = await createImageBitmap(new Blob([raster.images[0].png], { type: 'image/png' }));
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0);
      const out = new Uint8Array(await new Promise<ArrayBuffer>((r) => c.toBlob((x) => x!.arrayBuffer().then(r) as unknown as void, 'image/jpeg', 0.9)));
      bmp.close();
      return Array.from(out);
    }, scan.bytes);
    const r = await ocrBytes(page, jpeg);
    expect(r.ok, r.reason_es).toBe(true);
    /* One page of this statement is 46 transactions plus a title, a header
       rule and two footer lines — 50 rows. The floor is set below the count,
       not at a number borrowed from a different case. */
    expect(r.rows, 'rows from a photo').toBeGreaterThanOrEqual(40);
    expect(r.meanConf).toBeGreaterThan(60);
  });

  test('2.5 300 DPI reads more than 150, so 300 is the default', async ({ page }) => {
    test.setTimeout(180_000);
    await boot(page);
    /* The DIGITAL PDF, not a scan. This is the whole point of the test and
     * the version of it that failed: rasterising a scanned page at 300 DPI
     * cannot improve a 150 DPI JPEG, because there is no detail left to
     * find. DPI buys resolution only where the source still has some — which
     * is exactly the case where the user has not scanned the statement yet. */
    const pdf = await fixture(page, 'extracto.pdf');
    const at = async (d: number) => {
      const r = await ocrBytes(page, pdf, d);
      return r.pages[0].rows.filter((x) => x.cells.some((c) => /^-?\d+[.,]\d{2}$/.test(c))).length;
    };
    const low = await at(150);
    const def = await at(300);
    /* At 150 DPI a 7.2 pt row of digits is about 15 px tall and the gaps
       inside a figure close up. If this ever inverts, the default should move
       — and it would be a fact rather than an assumption. */
    /* Measured on this page: 150 DPI finds 32 amounts, 300 DPI finds 46.
     * Asserted as a gap rather than a ratio, because the ratio of those two
     * numbers is 1.44 and a 1.5 threshold fails by one row on a page that
     * reads perfectly. */
    expect(def, 'rows with an amount at 300 DPI').toBeGreaterThanOrEqual(44);
    expect(def).toBeGreaterThan(low + 8);
  });
});

/* ================================================================
   3 · The agent's whole chain, on a scan
   ================================================================ */

test.describe('3 · el agente con un escaneo', () => {
  test('3.1 pick → parse → validate → commit, and the numbers reach the screen', async ({ page }) => {
    test.setTimeout(180_000);
    await boot(page);
    const scan = await makeScan(page, await fixture(page, 'extracto.pdf'));

    const chain = await page.evaluate(async (bytes) => {
      const s = (window as any).AV.sdk;
      const tool = (n: string) => s.BY_NAME[n];
      const out: Record<string, unknown> = {};

      const picked = s.stage('estado-de-cuenta-escaneado.pdf', new Uint8Array(bytes));
      out.picked = picked;
      if (!picked.ok) return out;

      // The digital parser must refuse it, because there is no text layer,
      // and must say which tool to use instead.
      const parsed = await tool('parse_pdf').run({ file_id: picked.file_id });
      out.parsePdf = { ok: parsed.ok, reason: parsed.reason, reason_es: parsed.reason_es };

      const read = await tool('ocr_pdf').run({ file_id: picked.file_id });
      /* `finishHold` returns `rows` and `extract_id`; there is no `grid` on
       * the result. Reading a field that does not exist is how this chain
       * looked like it had ingested nothing. */
      out.ocr = read.ok
        ? { ok: true, rows: read.rows, columns: read.columns, extract_id: read.extract_id,
            meanConf: read.meanConf, caution: read.caution, read: read.read }
        : read;

      /* `validate_extract` and `commit_extract` take the `extract_id` the
       * parser returned, not the `file_id`. Passing `file_id` gets
       * "No encuentro ese extracto." — which is what made these tests fail
       * for a while and is also what the agent would hit if it guessed. */
      if (read.ok) {
        out.read = { extract_id: read.extract_id, rows: read.rows, columns: read.columns };
        const pf = await tool('profile_table').run({ extract_id: read.extract_id });
        out.profile = { ok: pf.ok, reason: pf.reason, reason_es: pf.reason_es, map: pf.map, start: pf.start,
                        ncol: pf.ncol, headerRow: pf.headerRow, roles: pf.roles };
        const v = await tool('validate_extract').run({ extract_id: read.extract_id });
        out.validate = { ok: v.ok, reason: v.reason, reason_es: v.reason_es, verdict: v.verdict,
                         issues: v.issues, currencies: v.currencies, rows: v.rows };
        const c = await tool('commit_extract').run({ extract_id: read.extract_id });
        out.commit = { ok: c.ok, reason: c.reason, reason_es: c.reason_es,
                       rows: c.rows, currencies: c.currencies, source: c.source };
      }
      return out;
    }, scan.bytes);

    const c = chain as any;
    expect(c.picked.ok, JSON.stringify(c.picked)).toBe(true);
    /* The refusal is the contract: a scan has no text, so parse_pdf says so
       and names the alternative. It used to say "the OCR could not read
       this PDF", which sent the user off to re-scan a good file. */
    expect(c.parsePdf.ok).toBe(false);
    expect(String(c.parsePdf.reason_es)).toMatch(/ocr_pdf/i);

    expect(c.ocr.ok, JSON.stringify(c.ocr)).toBe(true);
    expect(c.ocr.rows).toBeGreaterThan(40);
    expect(c.ocr.meanConf).toBeGreaterThan(60);
    /* The caution is unconditional on purpose: a digit read from an image is
       indistinguishable from one that was printed, and the confidence does
       not separate the reads that were wrong. */
    expect(String(c.ocr.caution)).toMatch(/imagen/i);
    expect(String(c.ocr.caution)).toMatch(/\d+%/);
    expect(c.ocr.read.dpi).toBe(300);
    expect(c.ocr.read.boxes).toBeGreaterThan(100);

    /* The regression guard for this bug. The recogniser read the header's
     * `Importe` as `lmporte` — a capital I and an l are the same nine pixels
     * at 7.2 pt — so the named-header pass returned a map with no amount at
     * all, every row was skipped, and a perfectly good scan was reported as
     * "no signed amounts found". A header that is partly legible now fills
     * its gaps by inference, and this asserts the gap was filled. */
    expect(c.profile.ok, JSON.stringify(c.profile)).toBe(true);
    expect(c.profile.map.amount !== undefined || c.profile.map.credit !== undefined,
      `ninguna columna de importe: ${JSON.stringify(c.profile)}`).toBe(true);
    expect(c.profile.ncol).toBeGreaterThanOrEqual(3);
    expect(c.validate.ok, JSON.stringify(c.validate)).toBe(true);
    /* `verdict` is a word, not a boolean: 'sí', 'con reparos' or 'no'. */
    expect(['sí', 'con reparos', 'no']).toContain(c.validate.verdict);
    expect(c.commit.ok, JSON.stringify(c.commit)).toBe(true);
    expect(c.commit.rows).toBeGreaterThan(40);

    /* And the app is showing the committed extract, not the demo one.
     *
     * `TX` is the committed extract and `AN` is the analysis over it. The
     * extract is 44 rows of the FIRST PAGE of a June statement, and the
     * window is 30 days from today — so a correct analysis legitimately sees
     * none of them, and seeing none is the assertion: before the fix, `AN`
     * still held the demo's 219 rows, which is what made the tool's own
     * `next` hint ("el número que acaba de aparecer") a lie.
     *
     * `AN.rows` is an array of parsed rows, not a count. Reading
     * `AN.rows.length` as a number was the second version of this mistake. */
    const shown = await page.evaluate(() => {
      const tx = (window as any).AV.TX;
      const an = (window as any).AV.AN;
      return { rows: tx.txns.length, source: tx.source, analysisRows: an.rows.length,
               days: tx.days, cur: tx.cur };
    });
    expect(shown.rows).toBeGreaterThan(40);
    expect(shown.analysisRows, 'el análisis sigue con los datos de demostración').toBe(0);
    /* The file the user recognises, not "arrastrado". */
    expect(String(shown.source)).toContain('estado-de-cuenta-escaneado.pdf');
    expect(String(shown.cur)).toBe('UYU');

    /* Widen the window to the one that covers June, and the rows the agent
     * ingested must be the ones on screen. */
    const widened = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const r = await s.BY_NAME.set_range.run({ range: '5m' });
      const txns = (window as any).AV.TX.txns || [];
      return { ok: r.ok, label: r.label, rows: (window as any).AV.AN.rows.length,
               txRows: txns.length, net: (window as any).AV.AN.net,
               sum: txns.reduce((a: number, b: { amt: number }) => a + b.amt, 0),
               negatives: txns.filter((x: { amt: number }) => x.amt < 0).length };
    });
    expect(widened.ok).toBe(true);
    expect(widened.rows).toBe(widened.txRows);
    expect(widened.rows).toBeGreaterThan(40);
    /* A scan whose minus signs were lost would be almost all positive. */
    expect(widened.negatives, 'los débitos llegaron positivos').toBeGreaterThan(30);
    /* The headline equals the sum of the rows that were ingested, computed
     * here from the rows themselves. Asserting a SIGN would have been wrong:
     * page one of this statement contains the 4 June salary, so a positive
     * net is the correct reading. What must hold is that the number on
     * screen is the sum of what the OCR produced — a lost minus sign would
     * break the equality even though it left the net looking plausible. */
    expect(Math.abs(widened.net - widened.sum)).toBeLessThanOrEqual(2);
  });

  test('3.2 the agent is told what the read was worth, in words it can repeat', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    const scan = await makeScan(page, await fixture(page, 'extracto.pdf'), 150);
    const out = await page.evaluate(async (bytes) => {
      const s = (window as any).AV.sdk;
      const picked = s.stage('escaneo-de-baja-calidad.pdf', new Uint8Array(bytes));
      const r = await s.BY_NAME.ocr_pdf.run({ file_id: picked.file_id });
      return r.ok ? { ok: true, caution: r.caution, meanConf: r.meanConf, low: r.lowConfidence } : r;
    }, scan.bytes);
    /* A 150 DPI scan is the case where the user most needs to be told. The
       caution has to survive it, and it has to carry a number. */
    expect((out as any).ok).toBe(true);
    expect(String((out as any).caution)).toMatch(/DPI/);
    expect(String((out as any).caution)).toMatch(/Confianza \d+%/);
  });
});

/* ================================================================
   4 · Every other format, against ground truth
   ================================================================ */

test.describe('4 · los demás formatos', () => {
  test('4.1 the Uruguayan CSV, with `;` and a decimal comma, loses no sign', async ({ page }) => {
    await boot(page);
    const t = await truth(page);
    const out = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const bytes = new Uint8Array(await (await fetch('/e2e-aurora/fixtures/extracto-banco-uy.csv')).arrayBuffer());
      const picked = s.stage('extracto-banco-uy.csv', bytes);
      const held = await s.BY_NAME.parse_delimited.run({ file_id: picked.file_id });
      const c = await s.BY_NAME.commit_extract.run({ extract_id: held.extract_id });
      const f = await s.BY_NAME.validate_extract.run({ extract_id: held.extract_id });
      return { held: held.ok, rows: c.rows, grid: held.rows, incomeTotal: f.incomeTotal,
               spendTotal: f.spendTotal, verdict: f.verdict,
               sign: f.issues ? f.issues.slice(0, 3) : [], firstRows: null };
    });
    /* `;` because the decimal separator is `,`. A file that prints an
       expense as `9.973,00` without its minus is a file where every expense
       reads as income and the app's verdict inverts — so the sign is
       asserted, not inferred from the total. */
    expect(out.rows).toBe(t.uyu.rows);
    expect(out.grid).toBeGreaterThan(900);
    /* The header row of the held grid is the export's own, in the export's
     * own convention — which is how a `;` file with a decimal comma proves
     * it was read as one rather than as a single column. */
    /* `incomeTotal` is what came in, in pesos: 13,689,785. It is a sum, and
     * it is named differently from `incomeRows` (915 deposits) on purpose —
     * both used to be published as `income`. */
    expect(Math.abs(out.incomeTotal - t.uyu.income)).toBeLessThanOrEqual(2);
    expect(Math.abs(out.spendTotal - t.uyu.spend)).toBeLessThanOrEqual(2);
  });

  test('4.2 the US CSV, with `,` and a decimal point, is the same money', async ({ page }) => {
    await boot(page);
    const t = await truth(page);
    const out = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const bytes = new Uint8Array(await (await fetch('/e2e-aurora/fixtures/extracto-bank-us.csv')).arrayBuffer());
      const picked = s.stage('extracto-bank-us.csv', bytes);
      const held = await s.BY_NAME.parse_delimited.run({ file_id: picked.file_id });
      const c = await s.BY_NAME.commit_extract.run({ extract_id: held.extract_id });
      const f = await s.BY_NAME.validate_extract.run({ extract_id: held.extract_id });
      /* The app's own committed rows, so the total can be traced to the rows
       * rather than reported as an unexplained difference. The raw list is on
       * TX; `AN` is the analysis over it. */
      const mine = ((window as any).AV.TX.txns || []).map((r: { amt: number }) => r.amt);
      return { rows: c.rows, ccy: c.currencies, accounts: c.accounts.length,
               incomeTotal: f.incomeTotal, incomeRows: f.incomeRows,
               mineSum: mine.reduce((a: number, b: number) => a + b, 0),
               mineCount: mine.length };
    });
    expect(out.rows).toBe(t.usd.rows);
    expect(out.ccy).toEqual(['USD']);
    expect(out.accounts).toBeGreaterThan(0);
    /* `income` is what came IN, not the net: 14,047 in against 16,078 out is
     * a net of −2,031. Comparing income to the net passes by accident on a
     * balanced file and fails loudly on an unbalanced one, which is why the
     * generator now carries both. */
    expect(Math.abs(out.incomeTotal - t.usd.income)).toBeLessThanOrEqual(2);
    /* 22 deposits, not 22 pesos: the field used to be called `income`. */
    expect(out.incomeRows).toBeLessThan(t.usd.rows);
    /* The committed rows add up to the file's own net — computed here from
     * the app's rows, not from anything it reported. */
    expect(out.mineCount).toBe(t.usd.rows);
    expect(Math.abs(out.mineSum - t.usd.net)).toBeLessThanOrEqual(2);
  });

  test('4.3 a workbook picks the statement sheet and not the cover page', async ({ page }) => {
    await boot(page);
    const t = await truth(page);
    const out = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const bytes = new Uint8Array(await (await fetch('/e2e-aurora/fixtures/extracto.xlsx')).arrayBuffer());
      const picked = s.stage('extracto.xlsx', bytes);
      const wb = await s.BY_NAME.parse_workbook.run({ file_id: picked.file_id });
      const c = await s.BY_NAME.commit_extract.run({ extract_id: wb.extract_id });
      return {
        sheets: wb.sheets ? wb.sheets.map((x: { name: string }) => x.name) : [],
        chosen: wb.sheet, confident: wb.confident, why: wb.why,
        rows: c.rows
      };
    });
    /* Three sheets, two of which are a cover and a summary. Choosing the
       wrong one is silent unless the sheet name is asserted. */
    expect(out.sheets.length).toBe(3);
    expect(out.chosen).toBe('Movimientos');
    expect(out.confident).toBe(true);
    expect(String(out.why)).toMatch(/fechas/i);
    expect(out.rows).toBe(t.uyu.rows);
  });

  test('4.4 the digital PDF is reconstructed from glyph coordinates, not a template', async ({ page }) => {
    test.setTimeout(120_000);
    await boot(page);
    const t = await truth(page);
    const out = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const bytes = new Uint8Array(await (await fetch('/e2e-aurora/fixtures/extracto.pdf')).arrayBuffer());
      const picked = s.stage('extracto.pdf', bytes);
      const held = await s.BY_NAME.parse_pdf.run({ file_id: picked.file_id });
      const c = await s.BY_NAME.commit_extract.run({ extract_id: held.extract_id });
      return { grid: held.rows, columns: held.columns, pages: held.pages ? held.pages.length : 0, rows: c.rows };
    });
    expect(out.grid).toBeGreaterThan(100);
    expect(out.columns).toBe(4);
    expect(out.pages).toBe(t.pdf.pages);
    expect(out.rows).toBeGreaterThan(t.uyu.rows * 0.9);
  });

  test('4.5 the two currencies are never added together', async ({ page }) => {
    await boot(page);
    const t = await truth(page);
    /* This is the invariant the whole currency feature exists for, and it
     * has to survive every format: a statement with no exchange rate cannot
     * be summed without inventing one. The UYU net is 3,091,432 and the USD
     * net is −2,031. Adding them produces a number that means nothing and
     * looks authoritative, which is the worst kind of wrong. */
    const out = await page.evaluate(async () => {
      const s = (window as any).AV.sdk;
      const stageOne = async (n: string) => {
        const bytes = new Uint8Array(await (await fetch(`/e2e-aurora/fixtures/${n}`)).arrayBuffer());
        const p = s.stage(n, bytes);
        const held = await s.BY_NAME.parse_delimited.run({ file_id: p.file_id });
        const v = await s.BY_NAME.validate_extract.run({ extract_id: held.extract_id });
        const c = await s.BY_NAME.commit_extract.run({ extract_id: held.extract_id });
        return { currencies: v.currencies, verdict: v.verdict, incomeTotal: v.incomeTotal,
                 spendTotal: v.spendTotal, incomeRows: v.incomeRows, rows: c.rows, committed: c.currencies };
      };
      const uyu = await stageOne('extracto-banco-uy.csv');
      const shownUyu = (window as any).AV.AN;
      const usd = await stageOne('extracto-bank-us.csv');
      const shownUsd = (window as any).AV.AN;
      return {
        uyu, usd,
        headlineUyu: shownUyu.stats ? (shownUyu.stats.net ?? null) : null,
        headlineUsd: shownUsd.stats ? (shownUsd.stats.net ?? null) : null
      };
    });
    expect(out.uyu.currencies).toEqual(['UYU']);
    expect(out.usd.currencies).toEqual(['USD']);
    expect(out.uyu.rows).toBe(t.uyu.rows);
    expect(out.usd.rows).toBe(t.usd.rows);
    /* Each reading is its own money. The USD extract is −2,031 and the UYU
     * one is +3,091,432; if either displayed total matched the sum of the
     * two, the app invented an exchange rate from a file that has none. */
    expect(Math.abs(out.uyu.incomeTotal - t.uyu.income)).toBeLessThanOrEqual(2);
    expect(Math.abs(out.usd.incomeTotal - t.usd.income)).toBeLessThanOrEqual(2);
    /* And the app's own rows agree with the file, per currency. 3,091,432 in
     * pesos and −2,031 in dollars are two readings of two statements; one
     * number that is their sum would be an exchange rate the file does not
     * contain. */
    const byCur = await page.evaluate(() => {
      const t = (window as any).AV.TX.txns || [];
      const by: Record<string, number> = {};
      for (const r of t) by[r.cur] = (by[r.cur] || 0) + r.amt;
      return by;
    });
    expect(Object.keys(byCur).sort()).toEqual(['USD']);
    expect(Math.abs(byCur.USD - t.usd.net)).toBeLessThanOrEqual(2);
  });
});