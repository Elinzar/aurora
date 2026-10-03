import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ================================================================
   12 · EL EXTRACTO DE CINCO MESES
   ------------------------------------------------------------
   El pedido fue "dame datos UYU y USD, de los últimos cinco meses, con
   egresos e ingresos". Eso son cuatro cosas verificables, y tres de ellas se
   rompen en silencio:

     · que el archivo tenga las dos monedas y las dos mitades (ingresos y
       egresos) — un generador puede quedar con 15 ingresos en 150 días y
       seguir "funcionando";
     · que la app lo lea entero, con el mismo número de filas;
     · que los números del archivo y los de la app sean el mismo número, y
       no dos verdades parecidas;
     · que la ventana de cinco meses exista, y signifique cinco meses.

   La paridad es la prueba que sostiene a las otras: el CSV se emite con la
   función real del generador, así que si difieren, algo se cambió en uno de
   los dos lados y hay que saber cuál.
   ================================================================ */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CSV_PATH = resolve(ROOT, 'datos-demo-5m.csv');
const URL_APP = 'http://localhost:4321/index.html';

type Row = { date: string; desc: string; acct: string; cur: string; amt: number };

function readCsv(): { head: string; rows: Row[] } {
  const txt = readFileSync(CSV_PATH, 'utf8');
  const lines = txt.trim().split('\n');
  /* El archivo se emite entrecomillado cuando hace falta; los nombres de
     comercio del generador no traen comas, pero un descriptor futuro sí
     podría, y un test que parsea mal pasa por algo que no funciona. */
  const cells = (line: string) => {
    const out: string[] = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  };
  const head = lines[0];
  const idx = { date: 0, desc: 1, acct: 2, cur: 3, amt: 4 };
  const rows = lines.slice(1).map(l => {
    const c = cells(l);
    return { date: c[idx.date], desc: c[idx.desc], acct: c[idx.acct], cur: c[idx.cur], amt: Math.round(parseFloat(c[idx.amt])) };
  });
  return { head, rows };
}

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('av-boot-cleared')) {
        localStorage.clear();
        sessionStorage.setItem('av-boot-cleared', '1');
      }
    }
    catch { /* sin almacenamiento: el arranque sigue igual */ }
  });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15_000 });
  await page.waitForTimeout(700);
  return errors;
}

test.describe('12 · el extracto de cinco meses', () => {
  test('12.1 el archivo tiene las dos monedas y las dos mitades', () => {
    const { head, rows } = readCsv();
    expect(head, 'la app no reconocería este encabezado').toMatch(/fecha/i);
    expect(rows.length, 'cinco meses tienen que ser más de mil movimientos').toBeGreaterThan(900);

    const curs = Array.from(new Set(rows.map(r => r.cur))).sort();
    expect(curs, 'el pedido era UYU y USD').toEqual(['USD', 'UYU']);
    expect(rows.some(r => /\bARS\b|PESOS? ARG/i.test(r.cur + r.desc)), 'apareció una moneda que no se pidió').toBe(false);

    /* Cada moneda tiene que tener las dos manos: si el USD sólo gastara, el
       selector de moneda mostraría una pantalla vacía y nadie lo notaría
       hasta que laabriera. */
    for (const c of ['UYU', 'USD']) {
      const own = rows.filter(r => r.cur === c);
      const ing = own.filter(r => r.amt > 0), egr = own.filter(r => r.amt < 0);
      expect(ing.length, `${c} sin ingresos en cinco meses`).toBeGreaterThan(4);
      expect(egr.length, `${c} sin egresos en cinco meses`).toBeGreaterThan(50);
    }

    /* Cinco meses calendario, no 150 días. La ventana arranca el día 1. */
    const months = Array.from(new Set(rows.map(r => r.date.slice(0, 7)))).sort();
    expect(months.length, 'no son cinco meses de datos').toBe(5);
    expect(rows[0].date.endsWith('-01'), 'la ventana no arranca en el primer día de un mes').toBe(true);

    /* Al menos cuatro de los cinco meses con ingresos: un mes sin sueldo es
       un artefacto del recorte, no un mes real. */
    const withIncome = months.filter(m => rows.some(r => r.date.startsWith(m) && r.amt > 0));
    expect(withIncome.length, 'meses sin un solo ingreso: la ventana cortó el sueldo').toBeGreaterThanOrEqual(4);

    expect(new Set(rows.map(r => r.acct)).size, 'una sola cuenta no es una casa').toBeGreaterThanOrEqual(5);
    expect(rows.some(r => r.desc.length > 2)).toBe(true);
    /* Un mes entero en rojo y otro claramente en verde: un libro donde todos
       los meses dan lo mismo no le sirve ni para graficar ni para interpretar. */
    const nets = months.map(m => {
      const own = rows.filter(r => r.date.startsWith(m));
      return own.reduce((a, r) => a + r.amt, 0);
    });
    expect(Math.min(...nets)).toBeLessThan(0);
    expect(Math.max(...nets)).toBeGreaterThan(0);
  });

  test('12.2 la app lee el archivo entero y con las dos monedas', async ({ page }) => {
    const errors = await boot(page);
    const { rows } = readCsv();
    await page.locator('#file').setInputFiles(CSV_PATH);
    await page.waitForTimeout(1600);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      return {
        n: AV.TX.txns.length, demo: AV.TX.demo, source: AV.TX.source,
        curs: AV.TX.currencies.slice().sort(), accts: AV.TX.accounts.length,
      };
    });
    expect(st.n, 'la app no leyó todas las filas del archivo').toBe(rows.length);
    expect(st.curs).toEqual(['USD', 'UYU']);
    expect(st.demo, 'un archivo propio quedó marcado como demostración').toBe(false);
    expect(st.source).toBe('datos-demo-5m.csv');
    expect(st.accts).toBeGreaterThanOrEqual(5);
    expect(errors).toEqual([]);
  });

  test('12.3 los números del archivo y los de la app son el mismo número', async ({ page }) => {
    const { rows } = readCsv();
    await boot(page);
    /* The file is loaded HERE. It was not: this test booted the app and
       compared the CSV on disk against whatever extract the demo generator
       produced that day, which is a different dataset that happened to agree
       on the day the CSV was emitted. The demo is anchored to today's date,
       so the agreement expired at midnight and the test started failing for
       a reason that had nothing to do with the parity it claims to measure.

       A parity test has to compare the SAME bytes on both sides: the test
       parses the file, the app parses the file. */
    await page.locator('#file').setInputFiles(CSV_PATH);
    await page.waitForTimeout(1600);
    /* Se calcula desde los datos crudos de la app, no desde lo que muestra:
       si el resumen de la pantalla estuviera mal, compararlo contra el
       archivo taparía el error en vez de encontrarlo. */
    const app = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.TX.days = 150;
      /* La ventana se recalcula acá y no con windowStart: si el test usara la
         función de la app, estaría comparando la función consigo misma y
         no encontraría nunca el desacuerdo que busca. */
      const s = (function() {
        const e = new Date(); e.setHours(0, 0, 0, 0);
        const a = new Date(e.getFullYear(), e.getMonth() - 4, 1);
        return AV.TX.txns.filter((t: any) => t.date >= a && t.date <= e);
      })();
      const out: Record<string, { rows: number; ing: number; egr: number; ti: number; te: number }> = {};
      for (const c of ['UYU', 'USD']) {
        const own = s.filter((t: any) => t.cur === c);
        const ing = own.filter((t: any) => t.amt > 0), egr = own.filter((t: any) => t.amt < 0);
        out[c] = {
          rows: own.length, ing: ing.length, egr: egr.length,
          ti: ing.reduce((a: number, t: any) => a + t.amt, 0),
          te: -egr.reduce((a: number, t: any) => a + t.amt, 0),
        };
      }
      return { out, days: AV.TX.days };
    });
    expect(app.days).toBe(150);

    for (const c of ['UYU', 'USD']) {
      const own = rows.filter(r => r.cur === c);
      const ing = own.filter(r => r.amt > 0), egr = own.filter(r => r.amt < 0);
      expect(app.out[c].rows, `${c}: el archivo y la app no tienen las mismas filas`).toBe(own.length);
      expect(app.out[c].ing, `${c}: distinto número de ingresos`).toBe(ing.length);
      expect(app.out[c].egr, `${c}: distinto número de egresos`).toBe(egr.length);
      expect(app.out[c].ti, `${c}: los ingresos no coinciden`).toBe(Math.round(ing.reduce((a, r) => a + r.amt, 0)));
      expect(app.out[c].te, `${c}: los egresos no coinciden`).toBe(Math.round(-egr.reduce((a, r) => a + r.amt, 0)));
    }
  });

  test('12.4 la ventana de cinco meses existe, significa cinco meses y el agente la usa', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('#seg-period button[data-days="150"]').click();
    await page.waitForTimeout(900);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      return {
        days: AV.TX.days,
        pressed: (document.querySelector('#seg-period button[data-days="150"]') as HTMLElement).getAttribute('aria-pressed'),
        verdict: (document.getElementById('pulso-verdict') as HTMLElement).innerText.trim(),
      };
    });
    expect(st.days, 'el botón de cinco meses no cambió la ventana').toBe(150);
    expect(st.pressed).toBe('true');
    expect(st.verdict.length, 'la ventana de cinco meses dejó el veredicto vacío').toBeGreaterThan(0);

    /* El filtro de días sobrevive a recargar: si no, al volver la sesión
       perdía la ventana que el usuario eligió y volvía a treinta días. */
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15_000 });
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => (window as any).AV.TX.days), 'la ventana de cinco meses no se guardó').toBe(150);

    /* "cinco meses" tiene que llegar al mismo lado que el botón, sin que
       nadie haga clic. */
    await page.evaluate(() => (window as any).AV.answer('pasame los últimos cinco meses'));
    await page.waitForTimeout(700);
    const after = await page.evaluate(() => ({
      days: (window as any).AV.TX.days,
      body: (document.getElementById('answer-say') as HTMLElement)?.innerText || '',
    }));
    expect(after.days, 'el agente no cambió a la ventana de cinco meses').toBe(150);
    expect(after.body).toMatch(/cinco meses|150 d/i);
    expect(errors).toEqual([]);
  });
});
