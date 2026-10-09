import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

/**
 * 16 · FIDELIDAD DEL DATO
 * 17 · AUDITORÍA DE DUPLICACIÓN
 * ---------------------------------------------------------------
 * These two live together because they came out of the same afternoon, and
 * because the first is what the second was looking for.
 *
 * 16 · The app rounds the user's money at two boundaries, and neither was
 * visible in a test. Every fixture in the repo writes whole pesos with two
 * decimals — `-9.973,00` — so `Math.round` over a thousand rows changes
 * nothing and the drift measures exactly zero. A real statement says
 * `-9.973,47`. These tests use amounts with actual cents, because a fixture
 * that cannot distinguish the two behaviours cannot test either.
 *
 * 17 · "No repeated code" is not a style preference here; it is the thing
 * that has actually broken the product three times. So it is a TOOL
 * (`scripts/dup-audit.mjs`) and this file is the part of it that goes red.
 *
 * What the audit found, and what it cost:
 *
 *   · `median` defined verbatim in two files
 *   · base64 in FIVE files, two of them without chunking — the version that
 *     works on fixtures and throws a RangeError on a real statement
 *   · `crypto.getRandomValues` for an IV in three files
 *   · day arithmetic in 22 places across 9 files, half of them adding
 *     `864e5 * n` milliseconds to a timestamp and half going through
 *     `day0()` — which is a daylight-saving bug on any machine that has one
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const URL_ = 'http://localhost:4321/index.html';

/**
 * A module with its COMMENTS removed.
 *
 * Two of the assertions below failed on this: a regex for `Math.round(t.amt)`
 * matched the comment explaining that it had been removed, and a count of
 * `864e5` matched three lines of prose about daylight saving before it matched
 * the one definition. Asserting on prose is asserting on my own explanation of
 * the fix rather than on the fix — it passes whether or not the code changed,
 * which is the worst possible property for a regression test.
 *
 * @param {string} rel
 */
function code(rel: string): string {
  const src = readFileSync(ROOT + rel, 'utf8');
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test.describe('16 · fidelidad del dato', () => {
  test('16.1 los centavos de un extracto real llegan enteros a la app', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__at = (p: string) => import(p); });
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });

    /* A statement where every row has cents the fixtures never had. Built
       here rather than committed so the fixture cannot drift back into
       whole pesos and quietly stop testing this. */
    const csv = [
      'Fecha;Detalle;Cuenta;Moneda;Importe',
      '2026-06-01;ALQUILER;UYU 9034;UYU;-420.000,47',
      '2026-06-02;SUPERMERCADO;UYU 9034;UYU;-18.457,29',
      '2026-06-03;SUELDO;UYU 9034;UYU;1.850.000,53',
      '2026-06-04;CINE;UYU 9034;UYU;-4.500,11',
      '2026-06-05;SERVICIOS;UYU 9034;UYU;-31.290,87'
    ].join('\n');

    const out = await page.evaluate(async (text) => {
      const I = await (window as any).__at('/src/data/ingest.js');
      const rows = I.ingestText(text, 'PRUEBA');
      return {
        n: rows.length,
        amounts: rows.map((r: any) => r.amt),
        total: rows.reduce((a: number, r: any) => a + r.amt, 0)
      };
    }, csv);

    expect(out.n).toBe(5);
    /* Every cent survived. `Math.round(-420000.47)` is -420000. */
    expect(out.amounts).toContain(-420000.47);
    expect(out.amounts).toContain(-18457.29);
    expect(out.amounts).toContain(1850000.53);
    expect(out.amounts).toContain(-4500.11);
    expect(out.amounts).toContain(-31290.87);
    /* And the app's total is the file's total, to the cent. */
    /* -420000.47 - 18457.29 + 1850000.53 - 4500.11 - 31290.87. My first
       constant for this was off by 3999.22 and the app was right; the total is
       computed here from the same five literals the CSV is built from, so the
       test cannot drift from its own input. */
    const fileTotal = -420000.47 - 18457.29 + 1850000.53 - 4500.11 - 31290.87;
    expect(out.total).toBeCloseTo(fileTotal, 6);
    expect(out.total).toBeCloseTo(1375751.79, 6);
  });

  test('16.2 un total de 3.000 filas con centavos no deriva un peso', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__at = (p: string) => import(p); });
    await page.goto(URL_, { waitUntil: 'load' });
    const out = await page.evaluate(async () => {
      const I = await (window as any).__at('/src/data/ingest.js');
      /* 3000 rows of 1.47 each: rounding every row loses up to half a peso
         per row, which is the shape of the bug — it only shows up in bulk. */
      const head = 'Fecha;Detalle;Cuenta;Moneda;Importe\n';
      let text = head;
      for (let i = 0; i < 3000; i++) {
        text += `2026-06-01;MOV ${i};UYU 1;UYU;-1,47\n`;
      }
      const rows = I.ingestText(text, 'X');
      return { n: rows.length, total: rows.reduce((a: number, r: any) => a + r.amt, 0) };
    });
    expect(out.n).toBe(3000);
    /* -4410 exactly. With Math.round on every row this is -3000. */
    expect(out.total).toBeCloseTo(-4410, 6);
  });

  test('16.3 el CSV exportado devuelve los mismos centavos', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__at = (p: string) => import(p); });
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });
    const out = await page.evaluate(async () => {
      const AV = (window as any).AV;
      /* One row with cents, in the live extract. */
      AV.TX.txns[0] = { ...AV.TX.txns[0], amt: -1234.56 };
      const S = await (window as any).__at('/src/app/settings.js');
      /* The export builds a Blob and clicks an anchor; the bytes are what
         matter, so they are read off the blob instead of the filesystem. */
      /* Captured as a Blob, then READ — `blob.includes` does not exist, and
         checking it as a string is how this assertion silently became
         `undefined === '-1234.56'`. */
      let blob: any = null;
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = (b: any) => { blob = b; return 'blob:test'; };
      const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {};
      try { S.exportCsv(); }
      finally { URL.createObjectURL = realCreate; HTMLAnchorElement.prototype.click = realClick; }
      const text = blob ? await blob.text() : '';
      return { hasBlob: !!blob, hasCents: text.includes('-1234.56'), len: text.length };
    });
    expect(out.hasBlob, 'se generó un archivo').toBe(true);
    expect(out.hasCents, 'y el CSV exportado conserva los centavos').toBe(true);
    expect(out.len, 'con todas las filas, no sólo la primera').toBeGreaterThan(1000);
  });

  test('16.4 el redondeo ocurre al MOSTRAR, nunca al calcular', async () => {
    const fmt = code('src/format.js');
    const ingest = code('src/data/ingest.js');
    const settings = code('src/app/settings.js');
    /* `money()` rounds for display. That is the one place it belongs. */
    expect(fmt).toMatch(/money\s*=\s*\(v,\s*c\)\s*=>[^\n]*Math\.round/);
    /* Arithmetic keeps every cent: the ingest path and the export path. */
    expect(ingest, 'la ingesta no redondea').not.toMatch(/amt:\s*Math\.round\(amt\)/);
    expect(settings, 'la exportación no redondea').not.toMatch(/Math\.round\(t\.amt\)/);
  });

  /* Run in a timezone that actually has a daylight-saving change. The suite's
     default is America/Montevideo, which does not, so in the default zone the
     naive arithmetic happens to agree with the careful one and the test would
     pass without proving anything. */
  test.describe('con un cambio de hora real', () => {
    test.use({ timezoneId: 'America/New_York' });
    test('16.5 la aritmética de días tiene un dueño, y es daylight-safe', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__at = (p: string) => import(p); });
    await page.goto(URL_, { waitUntil: 'load' });
    const out = await page.evaluate(async () => {
      const F = await (window as any).__at('/src/format.js');
      /* A date that does not exist in Uruguay's calendar but does in plenty
         of others: the second Sunday in March, 01:30 local. If `plusDays`
         added 86,400,000 ms it would land on 00:30 the day before, and a
         "last 30 days" filter would silently include a 31st day. */
      const dst = new Date(2026, 2, 8, 12, 0, 0);
      const plus = F.plusDays(dst, 30);
      /* Compared against the naive arithmetic this replaced. Adding
         86,400,000 ms to a local timestamp crosses a spring-forward boundary
         and lands an hour off, so the two disagree on the DATE — and a "last
         30 days" filter built on the naive version silently covers 31. */
      const naive = new Date(dst.getTime() + 30 * 864e5);
      return {
        span30: F.daySpan(dst, plus),
        atMidnight: plus.getHours() === 0 && plus.getMinutes() === 0,
        dayOfMonth: plus.getDate(),
        month: plus.getMonth(),
        naiveDrifts: naive.getHours() !== 0 || naive.getDate() !== plus.getDate(),
        monthName: plus.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }).split(' ')[0],
        back: F.daySpan(F.plusDays(dst, -30), dst),
        backMonthName: F.plusDays(dst, -30).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }).split(' ')[0]
      };
    });
    expect(out.span30, '30 días son 30 días').toBe(30);
    /* Midnight, always — a day boundary, never 23:00 or 01:00 of the wrong
       day. That IS the daylight-saving guarantee. */
    expect(out.atMidnight, 'un día es un día, nunca las 23:00 ni la 01:00 del día equivocado').toBe(true);
    /* 8 de marzo + 30 días = 7 de abril. March has 31 days, so 23 of them
       finish the month and the remaining 7 land in April. My first expectation
       here was "the 8th of March", which would mean `plusDays` ignored the
       month boundary entirely — and the app was right. */
    expect(out.monthName, 'el mes es abril (índice 3)').toBe('April');
    expect(out.dayOfMonth, 'y el día es el 7').toBe(7);
    expect(out.naiveDrifts, 'y la aritmética ingenua sí se desvía en este hemisferio').toBe(true);
    expect(out.back, '30 días atrás también').toBe(30);
    /* 8 de marzo − 30 días = 6 de febrero, no "el mes anterior" en marzo:
     February 2026 has 28 days, so 8 days reach Feb 28 and 22 more go into
     January's neighbour. The app agrees; my constant did not. */
    expect(out.backMonthName, 'febrero (índice 1)').toBe('February');
    });
  });
});

test.describe('17 · auditoría de duplicación', () => {
  /** @returns {any} */
  function audit() {
    const out = execFileSync(process.execPath, [ROOT + 'scripts/dup-audit.mjs', '--json'], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024
    });
    return JSON.parse(out);
  }

  test('17.1 no hay dos funciones idénticas', () => {
    const r = audit();
    expect(r.exact.map((g: any[]) => g.map((x: any) => x.file + ':' + x.name).join(' == ')),
      'funciones idénticas, módulo por módulo').toEqual([]);
  });

  test('17.2 no hay dos funciones que implementen lo mismo', () => {
    const r = audit();
    /* 0.62 Jaccard over 3-token identifier shingles. The report says which
       pair and how close, because "something is similar" is not actionable. */
    const pairs = r.near.map((n: any) => `${n.a.file}:${n.a.name} ~ ${n.b.file}:${n.b.name} (${n.score})`);
    expect(pairs, 'funciones casi idénticas').toEqual([]);
  });

  test('17.3 el códec de bytes existe en un solo lugar', () => {
    const r = audit();
    const base64 = r.crossCutting.find((c: any) => c.id === 'base64');
    /* One file owns it. `shared/bytes.js` is the only place allowed to call
       `btoa`. The two copies that did NOT chunk were the ones that worked on
       the fixtures and threw a RangeError on a real statement. */
    expect(base64, 'base64 vive en un solo archivo').toBeUndefined();
    const files = new Set<string>();
    for (const f of ['host/bindings.js', 'host/lib/keystore.js', 'shared/bytes.js', 'shared/seal.js',
      'src/agent/sdk/tools.js', 'src/agent/sdk/oauth.js', 'src/agent/sdk/picker.js']) {
      if (/\bbtoa\(|\batob\(/.test(code(f))) files.add(f);
    }
    expect([...files], 'y nadie más lo reimplementa').toEqual(['shared/bytes.js']);
  });

  test('17.4 los bytes aleatorios salen de una implementación', () => {
    const r = audit();
    expect(r.crossCutting.find((c: any) => c.id === 'bytes aleatorios'), 'getRandomValues en un solo archivo').toBeUndefined();
    /* And the shared module has one. */
    expect(code('shared/bytes.js')).toMatch(/export function randomBytes/);
  });

  test('17.5 la aritmética de días no está escrita a mano en ningún módulo', () => {
    const r = audit();
    const days = r.crossCutting.find((c: any) => c.id === 'días → rango');
    expect(days, '864e5 en un solo archivo (format.js lo define)').toBeUndefined();
    /* 22 call sites in 9 files when this started. `DAY_MS` is defined once. */
  const fmt = code('src/format.js');
  const time = code('src/util/time.js');
  expect(fmt.match(/864e5|86400000/g) || [], 'format.js no repite el milisegundo de un día').toHaveLength(0);
  expect(time.match(/864e5|86400000/g) || [], 'el milisegundo de un día, una vez').toHaveLength(1);
    /* Declared once and named once in the export list. `export function
       plusDays` would not match: the module declares it and re-exports at the
       bottom, which is this file's convention. */
    expect(fmt.match(/function plusDays\s*\(/g) || [], 'plusDays se declara una vez').toHaveLength(1);
    expect(fmt).toMatch(/export \{[^}]*\bplusDays\b/);
    expect(fmt.match(/const daySpan = /g) || []).toHaveLength(1);
    expect(fmt).toMatch(/export \{[^}]*\bdaySpan\b/);
  });

  test('17.6 escapar a mano no existe; se usa `esc`', () => {
    const r = audit();
    expect(r.crossCutting.find((c: any) => c.id === 'escape a mano'), 'escapado a mano en más de un archivo').toBeUndefined();
  });

  test('17.7 las reglas del audit no pueden volver a ser ruido', () => {
    /* Two rules were removed for flagging correct code. This asserts they are
       still gone, because the next person to extend the file will try to add
       them back — and a rule that flags `putWindows` teaches you to ignore the
       tool that found the real thing. */
    const src = readFileSync(ROOT + 'scripts/dup-audit.mjs', 'utf8');
    expect(src).not.toMatch(/id:\s*'total de gasto'/);
    expect(src).not.toMatch(/id:\s*'largo de ventana'/);
    /* And the reasons are still on record next to the list. */
    expect(src).toMatch(/TWO RULES WERE HERE AND WERE REMOVED/);
  });

  test('17.8 la auditoría corre sobre el repo entero, no una carpeta', async () => {
    const r = audit();
    /* 60+ modules. If a directory is missing from the walk the audit is
       quietly green over a third of the code. */
    expect(r.files).toBeGreaterThan(55);
    expect(r.functions).toBeGreaterThan(250);
    /* The list, not just the count: a walk that skips a directory is still
       green over the code it skipped. */
    for (const dir of ['src/app/', 'src/agent/sdk/', 'src/charts/', 'src/views/', 'src/data/',
      'src/util/', 'src/gl/', 'src/spot/', 'src/dom/', 'src/format.js', 'host/', 'host/lib/', 'shared/']) {
      const n = r.fileList.filter((f: string) => f.startsWith(dir)).length;
      expect(n, `la auditoría recorrió ${dir}`).toBeGreaterThan(0);
    }
    expect(Object.keys(r)).toContain('crossCutting');
    /* Nothing left. The demo generator still rounds — on purpose, because it
       is fiction and every fixture derives from it — but a rule that fires in
       ONE file is a use, not a duplication, and the tool does not report it.
       Adding a finding here is the way to find out why. */
    expect(r.crossCutting.map((c: any) => `${c.id} in ${c.files} files`),
      'ninguna decisión repetida entre módulos').toEqual([]);
  });
});
