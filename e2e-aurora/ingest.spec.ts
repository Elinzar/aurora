import { expect, test, type Page } from '@playwright/test';

/**
 * Every ingest door, every statement format.
 * --------------------------------------------------------------
 * The product has five ways a statement gets in and three ways it gets
 * read, and until now only one of the fifteen combinations had ever been
 * executed. The two failures this file exists for were both invisible to
 * the rest of the suite:
 *
 * · dropping a file on the chat panel showed the chip and stopped. It
 *   staged the bytes, drew the attachment, and never submitted — so
 *   nothing reached the model and the panel looked like it had eaten the
 *   file. `wire()` only attaches a `drop` listener; only the form's
 *   `submit` handler starts a turn, and a drop fires no submit.
 * · `pick_stage`'s decoder had a windows-1252 fallback behind a `catch`,
 *   and `new TextDecoder('utf-8').decode()` never throws: invalid bytes
 *   come back as U+FFFD. So the fallback was unreachable and a bank export
 *   with a single accented merchant name decoded to replacement
 *   characters instead of falling back.
 *
 * Accuracy is compared against `ground-truth.json`, which the generator
 * computed from the raw rows — never against whatever the screen shows.
 */

const URL_APP = 'http://localhost:4321/index.html';

type Truth = {
  uyu: { rows: number; net: number; income: number; spend: number; first: string; first_amount: number; first_desc: string };
  usd: { rows: number; net: number; income: number; spend: number };
  pdf: { pages: number; rows_on_page_one: number };
};

async function fixture(page: Page, name: string) {
  return page.evaluate(async (n) => {
    const r = await fetch(`/e2e-aurora/fixtures/${n}`);
    if (!r.ok) throw new Error(`falta el fixture ${n}`);
    return Array.from(new Uint8Array(await r.arrayBuffer()));
  }, name);
}

async function truth(page: Page): Promise<Truth> {
  return page.evaluate(async () =>
    (await (await fetch('/e2e-aurora/fixtures/ground-truth.json')).json()) as Truth);
}

/** Boot the instrument and leave nothing staged from a previous test. */
async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* private mode */ }
  });
  await page.goto(URL_APP, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk, null, { timeout: 20000 });
  return errors;
}

/** Stage bytes and run the chain exactly as the model runs it: through the
 *  tool registry, not through the barrel. `S.tool(name).run(...)` is the
 *  call the loop makes, so a decoder that works only when reached some
 *  other way is not a decoder the model can use.
 *
 *  PDF is routed the way a model is told to route it — `parse_pdf` first,
 *  and `ocr_pdf` when it answers `scanned`. Returns the tool results
 *  verbatim so the assertion is on the reason a decoder gave, not on a
 *  sentence this file invented. */
async function throughTools(page: Page, name: string, bytes: number[]) {
  return page.evaluate(async ([n, b]) => {
    const S = (window as any).AV.sdk;
    const st = S.stage(n, Uint8Array.from(b as number[]));
    if (!st.ok) return { door: 'stage', ok: false, reason: st.reason, reason_es: st.reason_es };
    const kind: string = st.kind;

    let parsed: any;
    if (kind === 'pdf') {
      parsed = await S.tool('parse_pdf').run({ file_id: st.file_id, name: n });
      if (!parsed.ok && parsed.reason === 'scanned') {
        parsed = await S.tool('ocr_pdf').run({ file_id: st.file_id, name: n });
        parsed = Object.assign(parsed, { via: 'ocr' });
      } else parsed = Object.assign(parsed, { via: 'pdf' });
    } else if (kind === 'xlsx' || kind === 'xls' || kind === 'ods') {
      parsed = await S.tool('parse_workbook').run({ file_id: st.file_id, name: n });
    } else {
      parsed = await S.tool('parse_delimited').run({ file_id: st.file_id, name: n });
    }

    if (!parsed || parsed.ok !== true) {
      return { door: 'parse:' + kind, ok: false, kind, reason: parsed && parsed.reason, reason_es: parsed && parsed.reason_es };
    }
    /* `ingestById` takes the FILE id and re-decodes, profiles and validates
     * in one step; `commit_extract` takes the EXTRACT id that comes back.
     * Two different ids for two different things — passing the extract id to
     * the first one answers "I don't have that file", which is a truthful
     * sentence about a wrong question. */
    const ing = await S.ingestById(st.file_id);
    return {
      door: 'parse:' + kind, ok: ing.ok === true, kind, via: parsed.via,
      rows: ing.rows, extract_id: ing.extract_id,
      verdict: ing.verdict, verdict_es: ing.verdict_es,
      profile: ing.profile, error: ing.reason_es || ing.reason
    };
  }, [name, bytes] as const);
}

/** ================================================================
 * 19.1 · Every door delivers the file to the same place.
 * ================================================================ */

test('19.1 a drop on the panel starts a turn instead of only drawing a chip', async ({ page }) => {
  await boot(page);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');

  /* What the user does: drag a file onto the panel and let go. A real
     DataTransfer dispatched as three events, because that is what a
     browser actually hands the page. */
  const sent = await page.evaluate(async (b) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(b as number[])], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    const panel = document.getElementById('console')!;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      panel.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
    /* The chip is the visible half; the turn is the half that was missing. */
    await new Promise((r) => setTimeout(r, 700));
    return {
      chips: document.querySelectorAll('#ask-files .att').length,
      /* A submitted question must be on screen as a Vos message — a drop
         that reached the pipeline and stayed silent would be the same bug
         wearing a different hat. */
      asked: Array.from(document.querySelectorAll('.msg--u')).map((n) => n.textContent || '').join(' | '),
      busy: document.getElementById('agent-dot')?.getAttribute('data-busy'),
    };
  }, bytes);

  /* The chip is transient by design: submitting consumes the attachment,
     so asserting it would be asserting that nothing happened. What has to
     survive the drop is the QUESTION — and it has to name the file, which
     is the only proof the bytes were carried into the turn rather than
     merely drawn. */
  expect(sent.asked, 'la pregunta del drop debe estar en la conversación').not.toBe('');
  expect(sent.asked, 'la pregunta tiene que nombrar el archivo soltado')
    .toContain('extracto-banco-uy.csv');
});

/* ================================================================
 * 19.2 · The paperclip door reaches the same place.
 * ================================================================ */

test('19.2 the paperclip stages and the question carries the file id to the model', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const S = (window as any).AV.sdk;
    const r = await fetch('/e2e-aurora/fixtures/extracto-banco-uy.csv');
    const bytes = new Uint8Array(await r.arrayBuffer());
    const input = document.getElementById('ask-file') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((x) => setTimeout(x, 300));
    /* The manifest is what the model actually receives. It must carry an
       id the tools can resolve, or the model is told about a file it has
       no way to open. */
    const manifest = (window as any).AV.attach.manifest();
    const id = (manifest.match(/·\s*(\S+)\s+—/) || [])[1] || '';
    const back = S.take(id);
    return {
      chips: document.querySelectorAll('#ask-files .att').length,
      manifest: manifest.slice(0, 200),
      hasId: !!id,
      resolves: !!(back && back.ok),
      bytesBack: back && back.bytes ? back.bytes.length : 0,
      name: back && back.name
    };
  });

  expect(out.chips).toBe(1);
  expect(out.hasId, 'el manifiesto debe traer un file_id').toBe(true);
  expect(out.resolves, 'ese id debe volver al staging').toBe(true);
  expect(out.bytesBack).toBeGreaterThan(1000);
  expect(out.name).toBe('extracto-banco-uy.csv');
});

/* ================================================================
 * 19.3 · Text decoding. The fallback must be reachable.
 * ================================================================ */

test('19.3 a windows-1252 bank export decodes to letters, not replacement characters', async ({ page }) => {
  await boot(page);
  /* Written the way a bank writes it: latin-1 bytes with accents and decimal
     commas. The bytes are built in Node because the browser cannot express
     latin-1, and a fixture that cannot be expressed cannot test anything. */
  const line = 'Fecha;Concepto;Debe;Haber\n2026-06-01;CAFÉ MARTÍNEZ;1234,56;\n2026-06-02;ÑANDÚ SAÑUD;0,00;890,10\n';
  const bytes = Array.from(Buffer.from(line, 'latin1'));
  const out = await page.evaluate(async (b) => {
    const S = (window as any).AV.sdk;
    const st = S.stage('latin1.csv', Uint8Array.from(b as number[]));
    const back = S.take(st.file_id);
    const parsed = await S.tool('parse_delimited').run({ file_id: st.file_id, name: 'latin1.csv' });
    return {
      text: back.text,
      bad: (back.text.match(/\uFFFD/g) || []).length,
      hasAccent: /MARTÍNEZ/.test(back.text),
      nandu: /ÑANDÚ/.test(back.text),
      parsedOk: parsed.ok === true,
      rows: parsed.rows,
      columns: parsed.columns
    };
  }, bytes);

  expect(out.bad, `ningún U+FFFD en un archivo latin-1 · texto: ${JSON.stringify(out.text)}`).toBe(0);
  expect(out.hasAccent, 'los acentos deben sobrevivir').toBe(true);
  expect(out.nandu, 'la eñe debe sobrevivir').toBe(true);
  /* The merchant names are what the decoders read; if they arrive as
     replacement characters the table is a table of diamonds. */
  expect(out.parsedOk, 'un CSV latin-1 tiene que parsear igual que uno utf-8').toBe(true);
  /* Three lines in the file, one of them the header: two movements. This said
     3 because the header used to be counted as a movement, and it was a file
     whose whole point was that the letters decoded — so the count was the one
     thing about it nobody was checking. */
  expect(out.rows).toBe(2);
  expect(out.columns).toBe(4);
});

test('19.4 a utf-8 export is not mangled by the fallback', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const S = (window as any).AV.sdk;
    const line = 'Fecha;Concepto;Debe\n2026-06-01;CAFE ÑANDÚ;1234,56\n';
    const st = S.stage('utf8.csv', new TextEncoder().encode(line));
    const back = S.take(st.file_id);
    return { text: back.text, bad: (back.text.match(/\uFFFD/g) || []).length };
  });
  expect(out.bad).toBe(0);
  expect(out.text).toContain('ÑANDÚ');
});

/* ================================================================
 * 19.5 · Every fixture, every decoder, against ground truth.
 * ================================================================ */

const CASES: { file: string; kind: string }[] = [
  { file: 'extracto-banco-uy.csv', kind: 'csv' },
  { file: 'extracto-bank-us.csv', kind: 'csv' },
  { file: 'extracto.tsv', kind: 'tsv' },
  { file: 'extracto.txt', kind: 'txt' },
  { file: 'extracto.xlsx', kind: 'xlsx' },
  { file: 'extracto.pdf', kind: 'pdf' }
];

for (const c of CASES) {
  test(`19.5 ${c.file} decodes and validates`, async ({ page }) => {
    const errors = await boot(page);
    const t = await truth(page);
    const bytes = await fixture(page, c.file);
    const out = await throughTools(page, c.file, bytes);

    expect(out.ok, `${c.file}: ${out.reason_es || out.error || 'la cadena falló'}`).toBe(true);
    expect(out.rows, `${c.file} debe traer filas`).toBeGreaterThan(10);
    expect(out.verdict, `${c.file}: ${out.verdict_es || ''}`).not.toBe('no');
    expect(errors, `${c.file} sin errores de consola`).toEqual([]);
    void t;
  });
}

/* ================================================================
 * 19.6 · Parity: the CSV the generator wrote and the rows the app holds.
 * ================================================================ */

test('19.6 the app holds exactly the rows of the Uruguay CSV', async ({ page }) => {
  await boot(page);
  const t = await truth(page);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');
  const out = await page.evaluate(async (b) => {
    const S = (window as any).AV.sdk;
    const st = S.stage('extracto-banco-uy.csv', Uint8Array.from(b as number[]));
    const d = await S.tool('parse_delimited').run({ file_id: st.file_id, name: 'extracto-banco-uy.csv' });
    const ing = await S.ingestById(st.file_id);
    const c = await S.tool('commit_extract').run({ extract_id: d.extract_id });
    /* Totals computed from the app's OWN rows, over the whole file.
       `analyse(30, …)` is a 30-day window and the truth is a five-month
       one, so comparing those two is comparing two different questions —
       which is exactly how a parity test can go green for the wrong
       reason. */
    const rows = (window as any).AV.TX.txns.filter((r: any) => r.cur === 'UYU');
    let income = 0, spend = 0;
    for (const r of rows) { if (r.amt > 0) income += r.amt; else spend += r.amt; }
    return {
      rows: c.rows, loaded: (window as any).AV.TX.txns.length,
      uyu: rows.length, income, spend, net: income + spend, ok: c.ok,
      verdict: ing.verdict, verdict_es: ing.verdict_es, readRows: ing.rows
    };
  }, bytes);

  /* Validation happens BEFORE the commit, so a file that fails it must
     never reach the rows — and the verdict has to be clean for this one. */
  expect(out.verdict, `el veredicto del CSV tiene que ser limpio: ${out.verdict_es || ''}`).not.toBe('no');
  /* Parse and commit have to agree, and both have to be the file's real count.
     These used to differ by exactly one — parse counted the header line as a
     movement, commit did not — and the test asserted that difference, which
     pinned the off-by-one in place. It reached a person as "leí 916
     movimientos" about a file with 915. Agreement is the stronger property,
     and it is what makes the number next to the file name trustworthy. */
  expect(out.readRows, 'parsear y escribir tienen que contar lo mismo').toBe(out.rows);
  expect(out.ok, 'commit_extract tiene que aceptar el extracto').toBe(true);
  expect(out.rows).toBe(t.uyu.rows);
  expect(out.loaded).toBe(t.uyu.rows);
  /* Parity with the generator's own arithmetic over the same bytes. */
  expect(out.uyu).toBe(t.uyu.rows);
  expect(Math.round(out.income), 'entradas').toBe(t.uyu.income);
  expect(Math.round(out.spend), 'salidas').toBe(t.uyu.spend);
  expect(Math.round(out.net), 'neto').toBe(t.uyu.net);
});

/* ================================================================
 * 19.7 · The window drop: the app's own chain, not the agent's.
 * ================================================================ */

test('19.7 a drop on the intake zone commits rows through the app chain', async ({ page }) => {
  await boot(page);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');
  const out = await page.evaluate(async (b) => {
    const drop = document.getElementById('umbral-drop');
    drop.scrollIntoView();
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(b as number[])], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    drop.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    /* The chain decodes, profiles and writes; it is not instant. */
    for (let i = 0; i < 100 && !(window as any).AV.TX.txns.length; i++) await new Promise((r) => setTimeout(r, 100));
    return { rows: (window as any).AV.TX.txns.length, view: (window as any).AV.TX.view };
  }, bytes);

  expect(out.rows, 'el drop del intake tiene que escribir filas').toBeGreaterThan(1000);
});

/* ================================================================
 * 19.8 · No door may silently swallow a file.
 * ================================================================ */

test('19.8 every refusal reaches the conversation as a sentence', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const panel = document.getElementById('console')!;
    const dt = new DataTransfer();
    /* Not a statement: an unsupported extension. The drop must say so
       where the person is looking, not stage nothing and look broken. */
    dt.items.add(new File([new Uint8Array([1, 2, 3])], 'captura.png.bin', { type: 'application/octet-stream' }));
    panel.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    await new Promise((r) => setTimeout(r, 400));
    return {
      sys: Array.from(document.querySelectorAll('.msg--sys')).map((n) => n.textContent || '').join(' | ')
    };
  });
  expect(out.sys, 'un rechazo tiene que ser una frase en la conversación').not.toBe('');
});

/* ================================================================
 * 19.9 · The file button — the fourth door.
 * ================================================================ */

test('19.9 the file button commits the statement too', async ({ page }) => {
  await boot(page);
  const t = await truth(page);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');
  await page.evaluate(async (b) => {
    const input = document.getElementById('file') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(b as number[])], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, bytes);
  await page.waitForFunction(() => (window as any).AV.TX.txns.length > 100, null, { timeout: 20000 });
  await expect.poll(async () => page.evaluate(() =>
    Array.from(document.querySelectorAll('#log .msg')).map((e: any) => e.textContent).join(' | ')),
    { timeout: 30_000 }).toContain('extracto-banco-uy.csv');

  /* Read AFTER the app says it read the file, not before.
     `waitForFunction(length > 100)` was satisfied by the DEMO extract, which
     loads asynchronously on boot and is 3756 rows: the wait returned, the
     test read 3756, and it looked exactly like the commit having kept the
     demo's movements. The app was right and the assertion was measuring the
     wrong moment. */
  await expect.poll(async () => page.evaluate(() => (window as any).AV.TX.txns.length),
    { timeout: 20_000 }).toBe(t.uyu.rows);

  const got = await page.evaluate(() => {
    const t = (window as any).AV.TX;
    const cur = new Set(t.txns.map((r: any) => r.cur));
    return { rows: t.txns.length, cur: Array.from(cur), demo: t.demo, source: t.source };
  });
  expect(got.rows, 'los movimientos del archivo, y sólo los del archivo').toBe(t.uyu.rows);
  /* The demo extract carries two currencies and this file carries one, so the
     currencies are a property of WHICH extract is loaded rather than of how
     many rows are in it. Asserting a formatted date label instead measured
     the table's own column formatting. */
  expect(got.cur, 'un extracto en pesos no deja dólares adentro').toEqual(['UYU']);
  expect(got.demo, 'la demostración ya no es el extracto').toBeFalsy();
  if (got.source) expect(String(got.source)).not.toMatch(/demo/i);
});