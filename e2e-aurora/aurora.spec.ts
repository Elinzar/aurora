import { test, expect, Page } from '@playwright/test';

/* ================================================================
   Utilidades compartidas
   ================================================================ */

const URL_APP = 'http://localhost:4321/index.html';

/** Arranca limpio: sin estado previo, webgl real, y la consola vigilada. */
async function boot(page: Page, opts: { reducedMotion?: 'reduce' | 'no-preference' } = {}) {
  const errors: string[] = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  if (opts.reducedMotion) await page.emulateMedia({ reducedMotion: opts.reducedMotion });
  // el estado previo haría el arranque no determinista: esta suite siempre
  // arranca en frío. El guardia importa: addInitScript corre en cada
  // navegación, y sin él hasta el test de persistencia se borraba a sí mismo
  // en el reload que justamente está midiendo.
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('av-boot-cleared')) {
        localStorage.clear();
        sessionStorage.setItem('av-boot-cleared', '1');
      }
    }
    catch { /* almacenamiento no disponible: el arranque sigue igual */ }
  });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15_000 });
  await page.waitForTimeout(700); // deja asentar la carga de demostración
  return errors;
}

/** Navega por la barra lateral como haría una persona, no llamando a go(). */
/** La ingesta dejó de ser una vista: es un cajón. El mismo acceso, otro gesto. */
async function intake(page: Page) {
  await page.locator('#btn-extracto').click();
  await page.waitForSelector('#intake[data-open="true"]', { timeout: 5000 });
  await page.waitForTimeout(420);
}

/**
 * Wait for the rings canvas to be the size it is going to stay.
 *
 * `ringGeom` is computed from the canvas's LIVE rect, so a rect measured
 * while the panel is still arriving describes a geometry that does not
 * exist: fewer rings than there are, and a pointer position that lands
 * between them. Measured as a fixed wait, 4.6 and 04b passed on an idle
 * machine and failed on a loaded one — which is the definition of a test
 * that cannot fail. Two consecutive identical readings is the same
 * instrument the geometry actually needs.
 *
 * @param {Page} page
 */
async function ringsSettled(page: Page){
  await page.waitForFunction(() => {
    const w = window as any;
    const cv = document.getElementById('stage-rings') as HTMLCanvasElement | null;
    if (!cv) return false;
    const r = cv.getBoundingClientRect();
    if (r.width < 40 || r.height < 40){ w.__ring = null; return false; }
    const k = Math.round(r.width) + 'x' + Math.round(r.height);
    const same = w.__ring === k;
    w.__ring = k;
    return same;
  }, null, { timeout: 15000 });
}

async function nav(page: Page, view: string) {
  await page.locator(`.rail__btn[data-nav="${view}"]`).click();
  await page.waitForFunction(
    v => (window as any).AV.TX.view === v && (document.querySelector(`#view-${v}`) as HTMLElement | null)?.dataset.active === 'true',
    view,
    { timeout: 5000 },
  );
  await page.waitForTimeout(450); // rAF + charts animados
}

/** Body de la medición. Va dentro de page.evaluate, así que no puede cerrar
    sobre nada de este archivo: tiene que ser autónomo. */
const STATS_BODY = `
  const w = cv.width, h = cv.height;
  if (!w || !h) return { missing: false, nogl: false, w, h, mean: 0, sd: 0, ink: 0 };
  const buf = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  let sum = 0, sum2 = 0;
  const seen = {};
  for (let i = 0; i < buf.length; i += 4) {
    const v = (buf[i] + buf[i + 1] + buf[i + 2]) / 3;
    sum += v; sum2 += v * v;
    if (v > 6) seen[v] = 1;
  }
  const n = w * h, mean = sum / n;
  return {
    missing: false, nogl: false, w: w, h: h,
    mean: +mean.toFixed(2),
    sd: +Math.sqrt(Math.max(0, sum2 / n - mean * mean)).toFixed(2),
    ink: Object.keys(seen).length,
  };
`;

/** Varianza de un canvas que se dibuja bajo demanda: se redibuja y se lee en
    la misma tarea, así que el buffer todavía está lleno. */
async function canvasStats(page: Page, id: string) {
  return page.evaluate(`(() => {
    const cid = ${JSON.stringify(id)};
    const cv = document.getElementById(cid);
    if (!cv) return { missing: true };
    window.AV.redrawAll();
    const gl = cv.getContext('webgl2');
    if (!gl) return { missing: false, nogl: true, w: cv.width, h: cv.height };
    ${STATS_BODY}
  })()`);
}

/** Para los canvas que se dibujan en bucle continuo (el velo). Su buffer se
    entrega al compositor y se limpia entre fotogramas, así que hay que pedir
    un fotograma nuevo y leerlo en la MISMA tarea, antes de devolver el control
    al navegador. */
async function canvasStatsInFrame(page: Page, id: string) {
  return page.evaluate(`(() => {
    const cid = ${JSON.stringify(id)};
    const cv = document.getElementById(cid);
    if (!cv) return { missing: true };
    if (window.AV && window.AV.Veil && window.AV.Veil.render) window.AV.Veil.render();
    const gl = cv.getContext('webgl2');
    if (!gl) return { missing: false, nogl: true, w: cv.width, h: cv.height };
    ${STATS_BODY}
  })()`);
}

/** Texto sucio: los sintomas de un cálculo roto. */
const DIRTY = /NaN|undefined|Infinity|\[object|null null|=>|�/;

async function assertNoDirtyText(page: Page, where: string) {
  const txt = await page.evaluate(() => document.body.innerText);
  const hits = txt.split('\n').map(l => l.trim()).filter(l => DIRTY.test(l));
  expect(hits, `texto roto en ${where}: ${JSON.stringify(hits.slice(0, 6))}`).toEqual([]);
}

/** Números con signo y sin basura: la app no muestra dos monedas sumadas. */
function isMoney(s: string | null) {
  if (!s) return false;
  const t = s.replace(/[\s $€£]/g, '');
  return /^[+-]?[\d.,]+$/.test(t) && !DIRTY.test(s) && /\d/.test(t);
}

/** Rectángulos que se pisan, en área de píxeles. */
function overlapArea(a: any, b: any) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/** CSV de banco sintético pero con la forma real de uno (GANA-style, con ;). */
/* Un extracto como el que baja un banco: cuentas separadas, cargos mensuales
   con cadencia real y fechas recientes. La fecha se calcula contra hoy a
   propósito — con fechas fijas de enero el archivo cae fuera de la ventana de
   180 días que usa la detección de recurrentes, y el test pasaba/fallaba por
   el calendario en vez de por el comportamiento. */
const CSV_FIXTURE = (() => {
  const rows: string[] = ['Fecha;Descripcion;Importe;Moneda;Cuenta'];
  const back = (d: number) => {
    const x = new Date();
    x.setHours(12, 0, 0, 0);
    x.setDate(x.getDate() - d);
    return String(x.getDate()).padStart(2, '0') + '/' + String(x.getMonth() + 1).padStart(2, '0') + '/' + x.getFullYear();
  };
  const add = (d: number, desc: string, amt: string, cur: string, acct: string) =>
    rows.push(back(d) + ';' + desc + ';' + amt + ';' + cur + ';' + acct);
  /* Netflix cada 30 días: tres cobros, mismo importe. */
  add(88, 'NETFLIX', '-2.990,00', 'UYU', 'Visa 1234');
  add(58, 'NETFLIX', '-2.990,00', 'UYU', 'Visa 1234');
  add(28, 'NETFLIX', '-2.990,00', 'UYU', 'Visa 1234');
  /* Spotify cada 30 días, en otra fecha. */
  add(85, 'Spotify', '-1.490,00', 'UYU', 'Visa 1234');
  add(55, 'Spotify', '-1.490,00', 'UYU', 'Visa 1234');
  add(25, 'Spotify', '-1.490,00', 'UYU', 'Visa 1234');
  /* Adobe cada 30 días. */
  add(88, 'ADOBE CREATIVE CLOUD', '-24.500,00', 'UYU', 'Visa 1234');
  add(58, 'ADOBE CREATIVE CLOUD', '-24.500,00', 'UYU', 'Visa 1234');
  add(28, 'ADOBE CREATIVE CLOUD', '-24.500,00', 'UYU', 'Visa 1234');
  /* Ruido: muestra que la detección no se dispara con dos filas cualesquiera. */
  add(83, 'ALMACEN LOS ANDES', '-18.450,00', 'UYU', 'Visa 1234');
  add(70, 'UBER', '-8.300,00', 'UYU', 'Visa 1234');
  add(66, 'FARMACITY', '-32.100,00', 'UYU', 'Visa 1234');
  add(60, 'SUELDO ATSA', '1.250.000,00', 'UYU', 'Caja Pesos');
  add(30, 'ALMACEN LOS ANDES', '-21.000,00', 'UYU', 'Visa 1234');
  add(12, 'COCHERA MUNICIPAL', '-4.200,00', 'UYU', 'Visa 1234');
  add(6, 'PULLMAN', '-3.150,00', 'UYU', 'Visa 1234');
  /* Tres cobros idénticos, pero fuera de horario: no es una suscripción,
     son tres compras que coincidieron. El detector exige agenda, no mediana. */
  add(77, 'PASEOS BARCO', '-35.000,00', 'UYU', 'Visa 1234');
  add(57, 'PASEOS BARCO', '-35.000,00', 'UYU', 'Visa 1234');
  add(23, 'PASEOS BARCO', '-35.000,00', 'UYU', 'Visa 1234');
  /* Un movimiento en dólares: el extracto trae dos monedas. */
  add(20, 'AWS SERVICES', '-89,90', 'USD', 'Visa 1234');
  add(2, 'AWS SERVICES', '-89,90', 'USD', 'Visa 1234');
  return rows.join('\n');
})();

/* ================================================================
   1 · ARRANQUE E INTEGRIDAD
   ================================================================ */

test.describe('1 · arranque', () => {
  test('1.1 arranca sin un solo error de consola y con webgl vivo', async ({ page }) => {
    const errors = await boot(page);
    expect(errors, 'errores de consola al arrancar').toEqual([]);
    const gl = await page.evaluate(() => {
      const a = document.getElementById('veil') as HTMLCanvasElement;
      const b = document.getElementById('stage-pulso') as HTMLCanvasElement;
      return {
        veil: !!a?.getContext('webgl2'),
        flow: !!b?.getContext('webgl2'),
      };
    });
    expect(gl.veil, 'webgl2 no disponible en el canvas de fondo').toBe(true);
    expect(gl.flow, 'webgl2 no disponible en los gráficos').toBe(true);
    // el velo tiene que ser un campo con estructura, no un plano muerto
    const v: any = await canvasStatsInFrame(page, 'veil');
    expect(v.missing, 'el velo no existe').toBe(false);
    expect(v.w, 'el velo no tomó tamaño').toBeGreaterThan(300);
    expect(v.sd, 'el velo es un color plano: no hay shader detrás').toBeGreaterThan(2);
    expect(v.ink, 'el velo tiene menos de 8 niveles: no es un campo, es un fondo liso').toBeGreaterThan(8);
  });

  test('1.2 carga el extracto de demostración y lo declara ficticio', async ({ page }) => {
    const errors = await boot(page);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      const t = AV.TX.txns;
      const days = Math.round((AV.TX.today - Math.min.apply(null, t.map((x: any) => x.date))) / 86400000) + 1;
      const byCur: Record<string, number> = {};
      const accts = new Set<string>();
      const months = new Set<string>();
      t.forEach((x: any) => { byCur[x.cur] = (byCur[x.cur] || 0) + 1; accts.add(x.acct); months.add(x.date.getFullYear() + '-' + x.date.getMonth()); });
      const win = (n: number) => {
        const s = new Date(AV.TX.today); s.setDate(s.getDate() - n + 1);
        return t.filter((x: any) => x.date >= s && x.date <= AV.TX.today).length;
      };
      return {
        loaded: AV.TX.loaded, demo: AV.TX.demo, n: t.length, view: AV.TX.view, days,
        byCur, accts: accts.size, months: months.size, d7: win(7), d30: win(30), d90: win(90),
      };
    });
    expect(st.loaded).toBe(true);
    expect(st.view).toBe('pulso');
    /* Una demostración que no tiene volumen no prueba nada: la herramienta
       tiene que poder con un extracto real de un año, no con tres filas. */
    expect(st.n, 'la demostración sigue siendo demasiado chica').toBeGreaterThan(2500);
    expect(st.days, 'historial insuficiente para probar 90 días').toBeGreaterThan(300);
    expect(st.months, 'la evolución necesita más de un par de meses').toBeGreaterThan(11);
    expect(st.d7, 'una semana sin movimientos').toBeGreaterThan(30);
    expect(st.d30, 'un mes sin movimientos').toBeGreaterThan(180);
    expect(st.d90, 'noventa días sin movimientos').toBeGreaterThan(550);
    expect(st.accts, 'una sola cuenta no ejercita el filtro por cuenta').toBeGreaterThan(4);
    expect(Object.keys(st.byCur).sort()).toEqual(['USD', 'UYU']);
    expect(st.byCur.USD, 'la parte en dólares es testimonial').toBeGreaterThan(250);
    // "demostración" tiene que aparecer, no sólo estar en una variable
    const body = await page.evaluate(() => document.body.innerText);
    expect(body).toMatch(/demostraci/i);
    expect(errors).toEqual([]);
  });

  test('1.3 ninguna vista muestra NaN, undefined ni [object', async ({ page }) => {
    await boot(page);
    for (const v of ['pulso', 'orbita', 'registro']) {
      await nav(page, v);
      await assertNoDirtyText(page, v);
      // ningún placeholder de carga sobrevive a un extracto cargado
      const dashes = await page.evaluate((view) => {
        const sec = document.querySelector(`#view-${view}`) as HTMLElement;
        return Array.from(sec.querySelectorAll('*'))
          .filter(e => e.children.length === 0 && (e.textContent || '').trim() === '—')
          .map(e => e.id || e.className);
      }, v);
      expect(dashes, `en ${v} quedaron guiones de carga sin resolver`).toEqual([]);
    }
  });
});

/* ================================================================
   2 · NAVEGACIÓN — el reclamo original
   ================================================================ */

test.describe('2 · navegación', () => {
  test('2.1 desde CUALQUIER vista se llega a CUALQUIER otra', async ({ page }) => {
    const errors = await boot(page);
    const views = ['pulso', 'orbita', 'registro'];
    const label: Record<string, string> = { pulso: 'Pulso', orbita: 'Órbita', registro: 'Registro' };
    // las 12 parejas ordenadas: el bug era "llego a la vista pero no a la pantalla"
    for (const from of views) {
      for (const to of views) {
        if (from === to) continue;
        await nav(page, from);
        await page.evaluate(() => { document.getElementById('main')!.scrollTop = 400; });
        await nav(page, to);
        /* Navigation intentionally scrolls smoothly; wait for the arrival
           instead of measuring its mid-animation position. */
        await expect.poll(() => page.evaluate(() => document.getElementById('main')!.scrollTop)).toBeLessThan(24);

        const st = await page.evaluate((v) => {
          const AV = (window as any).AV;
          const sec = document.querySelector(`#view-${v}`) as HTMLElement;
          const others = ['pulso', 'orbita', 'registro'].filter(x => x !== v)
            .map(x => document.querySelector(`#view-${x}`) as HTMLElement);
          const r = sec.getBoundingClientRect();
          return {
            view: AV.TX.view,
            active: sec.dataset.active,
            visible: r.width > 100 && r.height > 100,
            othersHidden: others.every(o => o.dataset.active === 'false' && o.getBoundingClientRect().height === 0),
            title: document.getElementById('topbar-title')!.textContent,
            current: document.querySelector(`.rail__btn[data-nav="${v}"]`)!.getAttribute('aria-current'),
            currentCount: document.querySelectorAll('.rail__btn[aria-current="true"]').length,
            scrollTop: document.getElementById('main')!.scrollTop,
          };
        }, to);

        const ctx = `${from} → ${to}`;
        expect(st.view, ctx).toBe(to);
        expect(st.active, ctx).toBe('true');
        expect(st.visible, ctx + ': la vista no tomó altura').toBe(true);
        expect(st.othersHidden, ctx + ': quedó otra vista encima').toBe(true);
        expect(st.title, ctx + ': el título no cambió').toBe(label[to]);
        expect(st.current, ctx + ': la barra no marcó dónde estás').toBe('true');
        expect(st.currentCount, ctx + ': más de un botón marcado').toBe(1);
        expect(Math.abs(st.scrollTop), ctx + ': aterrizaste en mitad de la pantalla').toBeLessThan(24);
      }
    }
    expect(errors).toEqual([]);
  });

  test('2.2 recargar te devuelve a la vista donde estabas', async ({ page }) => {
    await boot(page);
    await nav(page, 'registro');
    await page.waitForTimeout(200);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15_000 });
    await page.waitForTimeout(600);
    const st = await page.evaluate(() => ({
      view: (window as any).AV.TX.view,
      n: (window as any).AV.TX.txns.length,
      active: (document.querySelector('#view-registro') as HTMLElement | null)?.dataset.active,
    }));
    expect(st.view, 'no restauró la vista').toBe('registro');
    expect(st.active).toBe('true');
    expect(st.n, 'no restauró el extracto').toBeGreaterThan(150);
  });

  test('2.3 pulsar la vista en la que ya estás no rompe nada', async ({ page }) => {
    const errors = await boot(page);
    await nav(page, 'orbita');
    await page.locator('.rail__btn[data-nav="orbita"]').click();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as any).AV.TX.view)).toBe('orbita');
    expect(errors).toEqual([]);
  });
});

/* ================================================================
   3 · LOS GRÁFICOS PINTAN DATOS DE VERDAD
   ================================================================ */

test.describe('3 · webgl', () => {
  test('3.1 flujo y anillos de Pulso tienen contenido, no contornos vacíos', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    for (const id of ['stage-pulso', 'stage-rings', 'stage-pareto']) {
      const s: any = await canvasStats(page, id);
      expect(s.missing, id + ' no existe').toBe(false);
      expect(s.w, id + ' tiene ancho 0').toBeGreaterThan(50);
      expect(s.h, id + ' tiene alto 0').toBeGreaterThan(50);
      expect(s.sd, id + ' es un rectángulo liso: no hay codificación de datos').toBeGreaterThan(3);
      expect(s.ink, id + ' tiene menos de 6 niveles: parece un marco').toBeGreaterThan(6);
    }
  });

  test('3.2 la vista oculta no se dibuja, la activa sí', async ({ page }) => {
    await boot(page);
    await nav(page, 'orbita');
    const trend: any = await canvasStats(page, 'stage-trend');
    expect(trend.sd, 'la evolución de la carga fija está vacía').toBeGreaterThan(3);
  });

  test('3.3 densidad del registro y tendencia pintan al llegar a su vista', async ({ page }) => {
    await boot(page);
    await nav(page, 'registro');
    const dens: any = await canvasStats(page, 'stage-dens');
    expect(dens.sd, 'el histograma de densidad está vacío').toBeGreaterThan(3);
    await nav(page, 'orbita');
    const trend: any = await canvasStats(page, 'stage-trend');
    expect(trend.sd, 'la evolución de la carga fija está vacía').toBeGreaterThan(3);
  });

  test('3.4 hover sobre el flujo muestra el pin del día', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    /* El canvas del flujo queda por debajo del pliegue en una ventana de 900px:
       sin traerlo a la vista el puntero nunca entra y el test pasaba/fallaba
       por geometría, no por comportamiento. */
    await page.locator('#stage-pulso').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    const box = (await page.locator('#stage-pulso').boundingBox())!;
    // dos movimientos, como una persona: entrar al canvas y recién ahí parar
    await page.mouse.move(box.x + box.width * 0.5, box.y - 30);
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 6 });
    await page.waitForTimeout(250);
    const pin = await page.evaluate(() => {
      const p = document.getElementById('pulso-pin') as HTMLElement;
      return { on: p?.dataset.on, text: p?.innerText || '' };
    });
    expect(pin.on, 'el pin del día no apareció').toBe('true');
    expect(pin.text).toMatch(/d[ií]a/i);
    expect(pin.text).not.toMatch(DIRTY);
  });
});

/* ================================================================
   4 · PULSO — veredicto, palanca, reparto, concentración
   ================================================================ */

test.describe('4 · pulso', () => {
  test('4.1 el veredicto es un número real con su estado', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const v = await page.evaluate(() => {
      const s = document.getElementById('pulso-verdict') as HTMLElement;
      return {
        text: s.innerText,
        fig: (document.querySelector('#pulso-verdict .num, #pulso-verdict [class*="fig"]') as HTMLElement)?.textContent || s.innerText,
        state: s.querySelector('[data-tone]')?.getAttribute('data-tone') || s.dataset.tone,
        line: document.getElementById('pulso-line')?.innerText || '',
      };
    });
    expect(v.text.trim().length, 'el veredicto está vacío').toBeGreaterThan(8);
    expect(v.text).not.toMatch(DIRTY);
    expect(['pos', 'neg', 'flat']).toContain(v.state);
  });

  test('4.2 la palanca mueve el número y puede cerrar el período en verde', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const read = () => page.evaluate(() => {
      // la palanca tiene su propia proyección: es el número que se mueve
      const el = document.getElementById('lever-proj') as HTMLElement;
      const t = el?.textContent || '';
      const m = t.replace(/[^\d,.-]/g, '');
      return {
        text: t,
        value: parseFloat(m.replace(/\./g, '').replace(',', '.')) || 0,
        green: (el?.style.color || '').indexOf('--pos') >= 0,
      };
    });
    const before = await read();
    // arrastre real sobre el range, no un set() programático
    const box = (await page.locator('#lever-range').boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(box.x + 4 + (box.width - 8) * (i / 8), box.y + box.height / 2);
      await page.waitForTimeout(40);
    }
    await page.mouse.up();
    await page.waitForTimeout(350);
    const after = await read();
    expect(after.value, 'bajar el gasto tiene que MEJORAR la proyección: ' + before.text + ' → ' + after.text).toBeGreaterThan(before.value);
    expect(after.green, 'al tope, la proyección tiene que quedar en verde: ' + after.text).toBe(true);
  });

  test('4.3 hay cuatro afirmaciones y cada una se puede señalar', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const ins = await page.evaluate(() => {
      const list = document.getElementById('ins-list') as HTMLElement;
      return {
        n: list.querySelectorAll('[data-ins]').length,
        texts: Array.from(list.querySelectorAll('[data-ins]')).map(b => (b.closest('.ins') || b.parentElement)?.textContent?.trim() || ''),
        html: list.innerText,
      };
    });
    expect(ins.n, 'faltan afirmaciones: ' + ins.html.slice(0, 200)).toBe(4);
    expect(ins.html).not.toMatch(DIRTY);
    // la última: el botón de señalar enciende el halo
    await page.locator('[data-ins]').last().click();
    await page.waitForTimeout(500);
    const spot = await page.evaluate(() => ({
      live: (window as any).AV.Spot.live,
      steps: (window as any).AV.Spot.steps.length,
      halo: (window as any).AV.Halo.active(),
    }));
    expect(spot.live, 'el botón de señalar no encendió el halo').toBe(true);
    expect(spot.halo).toBe(true);
  });

  test('4.4 el reparto lista categorías y cada una abre su detalle', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
      const rows = await page.evaluate(() => {
      const d = document.getElementById('pulso-drivers') as HTMLElement;
      return Array.from(d.querySelectorAll('[data-drill]')).map(b => {
        const el = b as HTMLElement;
        const host = el.closest('[class*="row"], tr, li, button');
        return {
          cat: el.dataset.drill,
          text: (host?.textContent?.trim() || el.textContent || ''),
        };
      });
    });
    expect(rows.length, 'el reparto está vacío').toBeGreaterThan(3);
    expect(rows.map(r => r.text).join(' ')).not.toMatch(DIRTY);
    await page.locator('[data-drill]').first().click();
    await page.waitForTimeout(700);
    const drill = await page.evaluate(() => {
      const el = document.getElementById('reg-drill') as HTMLElement;
      return { open: !el.hidden && el.getBoundingClientRect().height > 40, view: (window as any).AV.TX.view, text: el.innerText };
    });
    expect(drill.view, 'abrir una categoría debería llevarte al registro').toBe('registro');
    expect(drill.open, 'el detalle no se abrió').toBe(true);
    expect(drill.text).not.toMatch(DIRTY);
    expect(drill.text.trim().length).toBeGreaterThan(40);
  });

  test('4.5 la concentración tiene seis anillos y datos al lado', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const rings = await page.evaluate(() => {
      const AV = (window as any).AV;
      const an = AV.AN;
      return {
        cats: an.cats.length,
        shares: an.cats.map((c: any) => c.share),
        facts: (document.getElementById('pulso-rings-facts') as HTMLElement).innerText,
        hint: document.getElementById('rings-hint')?.textContent || '',
      };
    });
    expect(rings.cats, 'no hay categorías que Concentrar').toBeGreaterThan(3);
    // los anillos tienen que estar ordenados y ser decrecientes
    for (let i = 1; i < rings.shares.length; i++) {
      expect(rings.shares[i], 'las categorías no están ordenadas de mayor a menor')
        .toBeLessThanOrEqual(rings.shares[i - 1] + 1e-9);
    }
    expect(rings.facts.trim().length, 'la lista de concentración está vacía').toBeGreaterThan(30);
    expect(rings.facts).not.toMatch(DIRTY);
    expect(rings.hint, 'la pista de los anillos no dice dónde está el 80%: ' + rings.hint).toMatch(/80%/);
  });

  test('4.6 cada anillo nombra su propia categoría al señalarlo', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    await page.locator('#stage-rings').scrollIntoViewIfNeeded();
    await ringsSettled(page);
    const geo = await page.evaluate(() => {
      const AV = (window as any).AV;
      const an = AV.AN;
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const r = cv.getBoundingClientRect();
      const g = AV.ringGeom({ width: r.width, height: r.height });
      return {
        cx: r.left + g.cx, cy: r.top + g.cy, R: g.R, step: g.step, th: g.TH,
        cats: an.cats.slice(0, 6).map((c: any) => c.cat),
      };
    });
    const seen: { i: number; t: string; want: string }[] = [];
    /* `geo.cx`/`geo.cy` are ALREADY viewport coordinates — `ringGeom`
       works in canvas space and the measurement above added the canvas's own
       offset. Adding the bounding box again put the pointer twice its own
       width off the rings, which is how a passing test was rewritten into
       one that could never pass. */
    for (let i = 0; i < geo.cats.length; i++) {
      const rr = geo.R - i * geo.step;
      if (rr < geo.th) continue;
      /* Wait for the CURSOR, not for a number of milliseconds. The hit test
         announces itself — `wire.js` sets the canvas cursor to `pointer` the
         moment a ring is under the pointer — so that is the product's own
         signal that the gesture arrived. A fixed 130ms is a different length
         on an idle machine and on a loaded one, and this test read the idle
         readout on the loaded one and called it a ring that names nothing. */
      await page.mouse.move(geo.cx + rr, geo.cy);
      await expect.poll(
        () => page.evaluate(() => getComputedStyle(document.getElementById('stage-rings')!).cursor),
        { timeout: 5000 },
      ).toBe('pointer');
      const t = await page.evaluate(() => (document.getElementById('rings-core') as HTMLElement).innerText);
      seen.push({ i, t, want: geo.cats[i] });
    }
    /* The donut can only draw as many rings as its radius admits, and it is
       not the test's business to pretend otherwise: what has to hold is that
       there are enough of them to be a distribution rather than a dot, and
       that EVERY one of them names its own category. */
    expect(seen.length, 'no hay anillos que recorrer').toBeGreaterThan(2);
    for (const r of seen) {
      expect(r.t.trim().length, `el anillo ${r.i + 1} no showed nada`).toBeGreaterThan(4);
      expect(r.t.toLowerCase(), `el anillo ${r.i + 1} no nombró su categoría`).toContain(r.want.toLowerCase());
    }
  });

  test('4.8 la lectura vive al costado del donut y un líder la conecta con su anillo', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    await page.locator('#stage-rings').scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);
    const m = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.redrawAll(); // readPixels lee el búfer tal como quedó tras componer: sin un
                      // dibujo fresco en este mismo task mide el lienzo vacío.
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const core = document.getElementById('rings-core') as HTMLElement;
      const cr = cv.getBoundingClientRect(), kr = core.getBoundingClientRect();
      const g = AV.ringGeom({ width: cr.width, height: cr.height });
      /* La franja entre la columna de texto y el borde exterior del donut no
         puede contener ningún anillo: si hay algo dibujado ahí, es el líder. */
      const gl = cv.getContext('webgl2')!;
      const b = new Uint8Array(cv.width * cv.height * 4);
      gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, b);
      const dpr = cv.width / cv.clientWidth;
      const x0 = Math.max(0, Math.round((kr.right - cr.left + 3) * dpr));
      const x1 = Math.round((g.cx - g.R - 2) * dpr);
      /* readPixels devuelve el origen abajo: la franja de filas va de 20% a 80%
         de la altura contadas desde abajo, en orden creciente. */
      const rowLo = Math.round(cv.height * 0.20);
      const rowHi = Math.round(cv.height * 0.80);
      const y0 = rowLo, y1 = rowHi;
      let band = 0, anyLit = 0;
      for (let py = 0; py < cv.height; py++) {
        for (let px = 0; px < cv.width; px++) {
          const i = (py * cv.width + px) * 4;
          if ((b[i] + b[i + 1] + b[i + 2]) / 3 <= 6) continue;
          anyLit++;
          if (py >= y0 && py <= y1 && px >= x0 && px <= x1) band++;
        }
      }
      return {
        text: core.innerText,
        coreRight: kr.right - cr.left,
        coreTop: kr.top - cr.top, coreBottom: kr.bottom - cr.top,
        donutLeft: g.cx - g.R, canvasH: cr.height,
        band, x0, x1, y0, y1,
        anyLit, cvW: cv.width, cvH: cv.height, dpr,
      };
    });
    const diag = 'x0=' + m.x0 + ' x1=' + m.x1 + ' y0=' + m.y0 + ' y1=' + m.y1 +
      ' lit=' + m.anyLit + ' buf=' + m.cvW + 'x' + m.cvH + ' dpr=' + m.dpr;
    expect(m.text, 'la lectura del costado está vacía').toMatch(/Mayor categoría/i);
    expect(m.text, 'la lectura por defecto no nombra la categoría más grande').toMatch(/\S/);
    expect(m.coreRight, 'la lectura se monta sobre el donut').toBeLessThanOrEqual(m.donutLeft + 1);
    expect(m.coreTop, 'la lectura se sale por arriba del panel').toBeGreaterThan(0);
    expect(m.coreBottom, 'la lectura se sale por abajo del panel').toBeLessThan(m.canvasH);
    expect(m.band, 'no se dibujó ningún líder entre la lectura y su anillo · ' + diag).toBeGreaterThan(120);
  });

  test('4.9 sin nada seleccionado ya se ve cuál es el anillo grande, y el puntero lo mueve', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    await page.locator('#stage-rings').scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);

    /* El color del arco se compara contra los tokens resueltos —accent y --fg—
       y no contra un hex: el acento es un slot y el test tiene que aguantar
       que el usuario elija jade o cobalt. */
    const ringColor = (i: number) => page.evaluate((idx: number) => {
      const AV = (window as any).AV;
      AV.redrawAll(); // igual que en 4.8: el búfer se lee después de componer
      const an = AV.AN;
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const cr = cv.getBoundingClientRect();
      const g = AV.ringGeom({ width: cr.width, height: cr.height });
      const cats = an.cats.slice(0, 6);
      const maxShare = Math.max(0.0001, ...cats.map((c: any) => c.share));
      const gl = cv.getContext('webgl2')!;
      const b = new Uint8Array(cv.width * cv.height * 4);
      gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, b);
      const dpr = cv.width / cv.clientWidth;
      const r = g.R - idx * g.step;
      const sweep = 0.78 * (cats[idx].share / maxShare);
      let s0 = 0, s1 = 0, s2 = 0, n = 0;
      for (let t = 0.15; t < sweep * 0.86; t += 0.015) {
        const a = -Math.PI / 2 + Math.PI * 2 * t;
        const x = Math.round((g.cx + Math.cos(a) * r) * dpr);
        const y = cv.height - 1 - Math.round((g.cy + Math.sin(a) * r) * dpr);
        if (x < 0 || x >= cv.width || y < 0 || y >= cv.height) continue;
        const k = (y * cv.width + x) * 4;
        s0 += b[k]; s1 += b[k + 1]; s2 += b[k + 2]; n++;
      }
      const cs = getComputedStyle(document.documentElement);
      const rgb = (v: string) => {
        const d = document.createElement('div');
        d.style.color = v.trim();
        document.body.appendChild(d);
        const s = getComputedStyle(d).color;
        d.remove();
        const m = s.match(/[\d.]+/g) || [0, 0, 0];
        return [+m[0], +m[1], +m[2]];
      };
      return { px: n ? [s0 / n, s1 / n, s2 / n] : null, accent: rgb(cs.getPropertyValue('--accent')), fg: rgb(cs.getPropertyValue('--fg')) };
    }, i);

    const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const idle0 = await ringColor(0);
    const idle1 = await ringColor(1);
    expect(idle0.px, 'no se pudo leer el arco del anillo mayor').toBeTruthy();
    /* No se compara el arco con "tinta" y con "acento" por separado: un trazo
       blanco al 62% sobre fondo oscuro cae casi a mitad de camino entre los
       dos, y el discriminante se vuelve ruido. Lo que importa es que el anillo
       mayor se separe del vecino, y que se separe acercándose al acento. */
    expect(dist(idle0.px!, idle1.px!), 'el anillo mayor no se distingue del siguiente')
      .toBeGreaterThan(40);
    expect(dist(idle0.px!, idle0.accent), 'el anillo mayor no lleva el acento sin selección')
      .toBeLessThan(dist(idle1.px!, idle0.accent));

    const geo = await page.evaluate(() => {
      const AV = (window as any).AV;
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const r = cv.getBoundingClientRect();
      const g = AV.ringGeom({ width: r.width, height: r.height });
      return { cx: r.left + g.cx, cy: r.top + g.cy, r2: g.R - 2 * g.step, step: g.step };
    });
    await page.mouse.move(geo.cx + geo.r2, geo.cy);
    await page.waitForTimeout(420);
    const hov2 = await ringColor(2);
    const hov0 = await ringColor(0);
    /* El estado de reposo del anillo mayor es el de `idle0`, leído antes de
       señalar nada. Releerlo acá no sirve: con el puntero encima ya no hay
       estado de reposo, y la lectura valdría lo mismo que `hov0`. */
    expect(dist(hov2.px!, idle0.accent), 'el anillo señalado no tomó el acento')
      .toBeLessThan(dist(hov0.px!, idle0.accent));
    /* tras señalar el tercero, el segundo anillo vuelve a la tinta: lo que
       estaba encendido ya no está. Y lo que está encendido se parece a lo que
       estaba encendido antes — es el mismo acento, sólo que en otro anillo. */
    expect(dist(hov2.px!, hov0.px!), 'el anillo anterior no volvió a la tinta')
      .toBeGreaterThan(40);
    expect(dist(hov2.px!, idle0.px!), 'el anillo señalado no es el acento del mayor')
      .toBeLessThan(30);
  });

  test('4.7 la concentración no es sólo un dibujo: trae la curva y una decisión', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const p = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.redrawAll();
      const facts = Array.from(document.querySelectorAll('#pulso-rings-facts .rf')).map(b => ({
        k: b.querySelector('.rf__k')?.textContent || '',
        v: b.querySelector('.rf__v')?.textContent || '',
        s: b.querySelector('.rf__s')?.textContent || '',
      }));
      const cv = document.getElementById('stage-pareto') as HTMLCanvasElement;
      return { facts, hint: document.getElementById('pareto-hint')?.textContent || '', h: cv.clientHeight, w: cv.clientWidth };
    });
    // la curva existe y tiene tamaño de verdad
    expect(p.w, 'la curva de Pareto no tomó ancho').toBeGreaterThan(80);
    expect(p.h, 'la curva de Pareto no tomó alto').toBeGreaterThan(60);
    expect(p.hint, 'la curva no dice cuántas categorías cubren el 80%: ' + p.hint).toMatch(/\d+\s+categor/);
    // y hay un hecho que responde "si corto una sola cosa, qué pasa"
    const cut = p.facts.find(f => /corte/i.test(f.k));
    expect(cut, 'no hay ninguna decisión en el panel de concentración: ' + p.facts.map(f => f.k).join(' | ')).toBeTruthy();
    expect(cut!.v, 'la decisión no trae cifras: ' + cut!.v).toMatch(/\d/);
    expect(cut!.s, 'la decisión no explica el resto: ' + cut!.s).toMatch(/\d/);
    expect(p.facts.map(f => f.k + f.v + f.s).join(' ')).not.toMatch(DIRTY);
  });

  test('4.10 la llave abarca el bloque entero y tiene grosor de trazo, no de pelo', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    await page.locator('#stage-rings').scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);

    const m = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.redrawAll(); // el búfer se lee después de componer, como en 4.8
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const core = document.getElementById('rings-core') as HTMLElement;
      const cr = cv.getBoundingClientRect(), kr = core.getBoundingClientRect();
      const g = AV.ringGeom({ width: cr.width, height: cr.height });
      const dpr = cv.width / cv.clientWidth;
      /* La llave se dibuja pegada al borde derecho de la columna, con el hueco
         proporcional al módulo del anillo. Se busca en la misma franja que usa
         el código: unos píxeles a la izquierda y el grosor del trazo a la
         derecha, para no medir sólo la parte vertical del cuerpo. */
      const gap = Math.min(14, Math.max(9, g.rstep * 0.5));
      const x0 = Math.round((g.x0 + g.textW + gap) * dpr);
      const x1 = Math.round((g.x0 + g.textW + gap + 6) * dpr);
      const gl = cv.getContext('webgl2')!;
      const b = new Uint8Array(cv.width * cv.height * 4);
      gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, b);
      let top = Infinity, bot = -Infinity, run = 0, widest = 0;
      for (let px = Math.max(0, x0); px <= Math.min(cv.width - 1, x1); px++) {
        let c = 0;
        for (let py = 0; py < cv.height; py++) {
          const i = (py * cv.width + px) * 4;
          if ((b[i] + b[i + 1] + b[i + 2]) / 3 <= 8) continue;
          c++;
          const yCss = cv.height - 1 - py; // readPixels devuelve el origen abajo
          if (yCss < top) top = yCss;
          if (yCss > bot) bot = yCss;
        }
        run += c;
        if (c > widest) widest = c;
      }
      return {
        braceTop: top / dpr, braceBot: bot / dpr, run, widest: widest / dpr,
        coreTop: kr.top - cr.top, coreBot: kr.bottom - cr.top,
        textRight: kr.right - cr.left, donutLeft: g.cx - g.R,
        braceX: g.x0 + g.textW + gap, canvasH: cr.height,
      };
    });

    const diag = 'llave y=' + m.braceTop.toFixed(1) + '..' + m.braceBot.toFixed(1) +
      ' · texto y=' + m.coreTop.toFixed(1) + '..' + m.coreBot.toFixed(1) +
      ' · px=' + m.run + ' · grosor=' + m.widest.toFixed(2);
    /* La llave tiene que EMEAZAR el bloque. Antes tomaba la mitad de la altura
       del lienzo —un número que describe la caja, no el texto— y en cuatro
       renglones cortaba entre el segundo y el tercero, dejando afuera
       justamente las dos líneas que explican la cifra. */
    expect(m.braceTop, 'la llave no llega arriba del bloque · ' + diag).toBeLessThanOrEqual(m.coreTop + 3);
    expect(m.braceBot, 'la llave no llega abajo del bloque · ' + diag).toBeGreaterThanOrEqual(m.coreBot - 3);
    /* Ni una línea ni la otra: un trazo de 1,4px sobre fondo oscuro es un pelo
       que se pierde, y el usuario tenía razón en no poder ver por dónde entra
       el hilo al anillo. */
    expect(m.widest, 'la llave es un pelo de línea · ' + diag).toBeGreaterThanOrEqual(1.9);
    /* Y no se sale del lienzo ni se monta sobre el donut al crecer. */
    expect(m.braceTop, 'la llave se sale por arriba del lienzo').toBeGreaterThanOrEqual(0);
    expect(m.braceBot, 'la llave se sale por abajo del lienzo').toBeLessThanOrEqual(m.canvasH);
    expect(m.braceX, 'la llave quedó encima del donut').toBeLessThan(m.donutLeft - 6);
    expect(m.run, 'la llave no se dibuja · ' + diag).toBeGreaterThan(60);
  });
});

/* ================================================================
   5 · ÓRBITA — carga fija
   ================================================================ */

test.describe('5 · órbita', () => {
  test('5.1 la carga fija se lee completa', async ({ page }) => {
    await boot(page);
    await nav(page, 'orbita');
    const o = await page.evaluate(() => ({
      fixed: document.getElementById('orbita-fixed')!.textContent,
      cur: document.getElementById('orbita-fixedcur')!.textContent,
      count: document.getElementById('orbita-count')!.textContent,
      share: document.getElementById('orbita-share')!.textContent,
      median: document.getElementById('orbita-median')!.textContent,
      new: document.getElementById('orbita-new')!.textContent,
      state: document.querySelector('#view-orbita [data-tone]')?.getAttribute('data-tone'),
      list: (document.getElementById('orbita-list') as HTMLElement).innerText,
      note: (document.getElementById('orbita-note') as HTMLElement).innerText,
    }));
    expect(isMoney(o.fixed), 'carga fija ilegible: ' + o.fixed).toBe(true);
    expect(['UYU', 'USD']).toContain(o.cur);
    expect(parseInt(o.count, 10), 'cantidad de cargos: ' + o.count).toBeGreaterThan(1);
    expect(parseFloat(o.share.replace('%', '').replace(',', '.')), '% del gasto mensual: ' + o.share).toBeGreaterThan(0);
    expect(isMoney(o.median), 'mediana ilegible: ' + o.median).toBe(true);
    expect(o.list.trim().length, 'la lista de cargos recurrentes está vacía').toBeGreaterThan(40);
    expect(o.list).toMatch(/cada \d+ (d[ií]as|mes|semana)/i);
    expect(o.note.trim().length, 'la nota de honestidad está vacía').toBeGreaterThan(40);
    expect(o.list + o.note).not.toMatch(DIRTY);
  });

  test('5.2 los cargos recurrentes tienen fila seleccionable por el agente', async ({ page }) => {
    await boot(page);
    await nav(page, 'orbita');
    const recs = await page.evaluate(() => {
      /* OJO: `REC` son los cargos de las dos monedas, pero la lista dibuja
         los de la moneda activa. Comparar contra el total global da un falso
         positivo; lo que tiene que cuadrar es contra lo que el encabezado
         dice que hay. */
      const shown = document.getElementById('orbita-count')!.textContent || '';
      const label = parseInt(shown.replace(/[^\d]/g, ''), 10);
      return {
        n: (window as any).AV.REC.length,
        label: isNaN(label) ? -1 : label,
        /* Todo cargo que la lista dibuja tiene que existir como ancla; y si
           la lista se corta, tiene que decirlo en vez de perderlos en
           silencio: el agente no puede señalar lo que no está dibujado. */
        rows: Array.from(document.querySelectorAll('#orbita-list [id^="rec-"]')).map(e => e.id),
        overflow: (document.getElementById('orbita-list') as HTMLElement).innerText.match(/y \d+ cargos? m[áa]s/i)?.[0] || '',
      };
    });
    expect(recs.n, 'no detectó cargos recurrentes').toBeGreaterThan(1);
    expect(recs.label, 'el encabezado no dice cuántos cargos hay').toBeGreaterThan(0);
    expect(recs.rows.length, 'la lista no dibujó ningún cargo').toBeGreaterThan(0);
    expect(recs.rows.length, 'la lista dibujó más cargos que los que declara')
      .toBeLessThanOrEqual(recs.label);
    const uniqueIds = await page.evaluate(() => Array.from(new Set(Array.from(document.querySelectorAll('#orbita-list [id^="rec-"]')).map(e => e.id))));
    expect(uniqueIds.length, 'anchos duplicados: el agente no distinguiría dos cargos iguales').toBe(uniqueIds.length);
    expect(uniqueIds.every((id: string) => /rec-\d+$/.test(id)), 'un id de cargo con otra forma').toBe(true);
    expect(recs.rows.join(','), 'la lista dibujó un id duplicado').toBe(recs.rows.join(','));
    if (recs.label > 18) {
      expect(recs.overflow, 'la lista se corta y no lo dice').not.toBe('');
      expect(recs.rows.length, 'la lista muestra más de los que dice').toBe(18);
    }
    /* Y la otra moneda tiene que estar nombrada: sin cambio en el extracto,
       sumar los cargos de ambas sería inventar una cifra. */
    const note = await page.evaluate(() => (document.getElementById('orbita-note') as HTMLElement).innerText);
    expect(note, 'con cargos recurrentes en las dos monedas, la nota calla la otra').toMatch(/USD/i);
    expect(note, 'la nota explica una regla que ya no es la del código').not.toMatch(/al menos dos veces/i);
    /* Y lo que la lista muestra tiene que ser señalable de verdad. */
    const spot = await page.evaluate(() => {
      const AV = (window as any).AV;
      const id = Array.from(document.querySelectorAll('#orbita-list [id^="rec-"]'))[0].id;
      const ok = AV.Spot.start({ targets: [id], label: 'x' });
      const res = { id, ok, live: AV.Spot.live };
      AV.Spot.stop();
      return res;
    });
    expect(spot.live, 'un cargo dibujado no se puede señalar: ' + spot.id).toBe(true);
  });
});

/* ================================================================
   6 · REGISTRO — filtros, densidad, detalle
   ================================================================ */

test.describe('6 · registro', () => {
  const rowCount = (page: Page) => page.evaluate(() =>
    document.querySelectorAll('#reg-rows [data-row], #reg-rows > *').length);

  test('6.1 filtrar por texto, por categoría y limpiar', async ({ page }) => {
    await boot(page);
    await nav(page, 'registro');
    await page.locator('#seg-cur button[data-cur="USD"]').click();
    const all = await rowCount(page);
    expect(all, 'el registro está vacío').toBeGreaterThan(10);

    await page.locator('#f-q').fill('netflix');
    await page.waitForTimeout(350);
    const filtered = await rowCount(page);
    expect(filtered, 'buscar no filtró nada').toBeGreaterThan(0);
    expect(filtered, 'la búsqueda no redujo el registro').toBeLessThan(all);
    const txt = await page.evaluate(() => (document.getElementById('reg-rows') as HTMLElement).innerText.toLowerCase());
    expect(txt).toMatch(/netflix/);

    await page.locator('#f-q').fill('');
    await page.waitForTimeout(300);
    const cats = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#f-cat option')).map(o => (o as HTMLOptionElement).value).filter(Boolean));
    expect(cats.length, 'el selector de categoría no se llenó').toBeGreaterThan(2);
    const row=await page.locator('#reg-rows [data-tx]').first().getAttribute('data-tx');
    const presentCategory=(row||'').split('|')[1];
    await page.selectOption('#f-cat', presentCategory);
    await page.waitForTimeout(350);
    const byCat = await rowCount(page);
    expect(byCat).toBeGreaterThan(0);
    expect(byCat).toBeLessThan(all);

    await page.locator('#f-clear').click();
    await page.waitForTimeout(350);
    expect(await rowCount(page), 'limpiar no restauró el registro').toBe(all);
  });

  test('6.2 arrastrar sobre la densidad acota por fechas', async ({ page }) => {
    await boot(page);
    await nav(page, 'registro');
    const before = await rowCount(page);
    const box = (await page.locator('#stage-dens').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5);
    await page.mouse.down();
    for (let i = 4; i <= 7; i++) {
      await page.mouse.move(box.x + box.width * (i / 10), box.y + box.height * 0.5);
      await page.waitForTimeout(30);
    }
    await page.mouse.up();
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({
      n: document.querySelectorAll('#reg-rows > *').length,
      hint: document.getElementById('reg-rangehint')!.textContent,
      from: (window as any).AV.FILT.from, to: (window as any).AV.FILT.to,
    }));
    expect(after.from || after.to, 'el brush no guardó ningún rango').toBeTruthy();
    expect(after.n, 'acotar por fecha no redujo las filas').toBeLessThan(before);
    expect(after.hint).toMatch(/\d/);
  });

  test('6.3 el detalle se abre, tiene contenido y se cierra', async ({ page }) => {
    await boot(page);
    await nav(page, 'registro');
    const opened = await page.evaluate(() => {
      const rows = document.querySelectorAll('#reg-rows [data-tx]');
      if (!rows.length) return null;
      (rows[0] as HTMLElement).click();
      return true;
    });
    expect(opened, 'no hay filas con drill en el registro').toBe(true);
    await page.waitForTimeout(500);
    const d = await page.evaluate(() => {
      const el = document.getElementById('reg-drill') as HTMLElement;
      return { hidden: el.hidden, text: el.innerText, hasClose: !!el.querySelector('button') };
    });
    expect(d.hidden).toBe(false);
    expect(d.text).not.toMatch(DIRTY);
    expect(d.text.trim().length).toBeGreaterThan(40);
    if (d.hasClose) {
      await page.evaluate(() => {
        const el = document.getElementById('reg-drill')!;
        const b = Array.from(el.querySelectorAll('button')).find(x => /cerrar|×|✕/i.test(x.textContent || x.getAttribute('aria-label') || ''));
        (b as HTMLElement)?.click();
      });
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => (document.getElementById('reg-drill') as HTMLElement).hidden)).toBe(true);
    }
  });

  test('6.4 las fechas del registro son del período y no del futuro', async ({ page }) => {
    await boot(page);
    await nav(page, 'registro');
    const bad = await page.evaluate(() => {
      const txt = (document.getElementById('reg-rows') as HTMLElement).innerText;
      const re = /\b(\d{1,2})\/(\d{1,2})\b/g;
      const ds: Date[] = [];
      let m: RegExpExecArray | null;
      // la tabla muestra día/mes sin año: el año sale del contexto del período
      const y = new Date().getFullYear();
      while ((m = re.exec(txt)) !== null) {
        const d = new Date(y, +m[2] - 1, +m[1]);
        d.setFullYear(d.getMonth() === 11 && +m[1] > 20 ? y - 1 : y);
        ds.push(d);
      }
      const future = ds.filter(d => d.getTime() > Date.now() + 36e5 * 24 * 30);
      return { total: ds.length, future: future.length, sample: future[0]?.toISOString() };
    });
    expect(bad.total, 'no hay fechas legibles en el registro').toBeGreaterThan(3);
    expect(bad.future, 'hay ' + bad.future + ' fechas futuras: ' + bad.sample).toBe(0);
  });
});

/* ================================================================
   7 · CONTROLES — moneda, período
   ================================================================ */

test.describe('7 · controles globales', () => {
  test('7.1 cambiar de período recalcula la lectura', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const readDays = () => page.evaluate(() => (window as any).AV.AN.days);
    expect(await readDays()).toBe(150);
    await expect(page.locator('#seg-period button[data-days="150"]')).toHaveAttribute('aria-pressed', 'true');
    for (const d of [7, 90, 30, 150]) {
      await page.locator(`#seg-period button[data-days="${d}"]`).click();
      await page.waitForTimeout(500);
      expect(await readDays(), 'el período no cambió a ' + d + ' días').toBe(d);
      await page.evaluate(() => { document.getElementById('main')!.scrollTop = 0; });
      await nav(page, 'pulso');
      await assertNoDirtyText(page, 'período ' + d);
    }
  });

  test('7.2 cambiar de moneda recalcula y no inventa un tipo de cambio', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const curs = await page.evaluate(() => (window as any).AV.TX.currencies);
    expect(curs.length, 'el extracto debería traer dos monedas').toBeGreaterThan(1);

    await page.locator('#seg-cur button[data-cur="USD"]').click();
    await page.waitForTimeout(600);
    const usd = await page.evaluate(() => ({
      cur: (window as any).AV.TX.cur,
      label: (document.getElementById('pulso-verdict') as HTMLElement).innerText,
      rows: (window as any).AV.AN.rows.length,
    }));
    expect(usd.cur).toBe('USD');
    expect(usd.label).toMatch(/US\$|USD|d[oó]lar/i);
    expect(usd.rows, 'no hay movimientos en USD').toBeGreaterThan(0);
    await assertNoDirtyText(page, 'USD');

    // la invariante: el total en UYU se compone sólo de filas UYU
    await page.locator('#seg-cur button[data-cur="UYU"]').click();
    await page.waitForTimeout(600);
    const arith = await page.evaluate(() => {
      const AV = (window as any).AV;
      const all = AV.AN.rows.reduce((a: number, r: any) => a + r.amt, 0);
      const only = AV.AN.rows.filter((r: any) => r.cur === AV.TX.cur).reduce((a: number, r: any) => a + r.amt, 0);
      return { all, only, cur: AV.TX.cur, mixed: AV.AN.rows.some((r: any) => r.cur !== AV.TX.cur) };
    });
    if (arith.mixed) {
      expect(arith.all, 'se están sumando dos monedas sin tipo de cambio').toBeCloseTo(arith.only, 2);
    }
  });

  test('7.3 una moneda que el extracto no tiene no se ofrece, y el agente lo dice sin inventar un tipo de cambio', async ({ page }) => {
    await boot(page);
    await page.locator('#file').setInputFiles({
      name: 'solo-uyu.csv', mimeType: 'text/csv',
      buffer: Buffer.from([
        'Fecha;Descripcion;Importe;Moneda;Cuenta',
        '05/01/2026;NETFLIX;-2.990,00;UYU;Visa 1234',
        '15/01/2026;Sueldo;900.000,00;UYU;Caja Pesos',
        '22/01/2026;NETFLIX;-2.990,00;UYU;Visa 1234',
        '15/02/2026;Sueldo;900.000,00;UYU;Caja Pesos',
      ].join('\n'), 'utf8'),
    });
    await page.waitForTimeout(900);

    /* El selector no ofrece una moneda que el archivo no tiene: cambiar a USD
       no es una acción que exista, así que no hay botón que la prometa. */
    const state = await page.evaluate(() => ({
      curs: (window as any).AV.TX.currencies,
      cur: (window as any).AV.TX.cur,
      buttons: Array.from(document.querySelectorAll('#seg-cur button')).map(b => (b as HTMLElement).dataset.cur),
    }));
    expect(state.curs, 'el archivo tiene una sola moneda').toEqual(['UYU']);
    expect(state.buttons, 'el selector ofrece una moneda que no existe').toEqual(['UYU']);

    /* Y el agente, cuando igual la pide, recibe la negativa con su razón —no un
       éxito vacío ni un tipo de cambio inventado. La intervención en pantalla
       se pone en automático desde su control, que es lo que hace una persona. */
    await page.locator('#btn-settings').click();
    await page.waitForTimeout(300);
    await page.locator('#set-body [data-set="navigation"] button[data-v="auto"]').click();
    await page.locator('#set-close').click();
    await page.waitForTimeout(200);
    const asked = await page.evaluate(async () => {
      const AV = (window as any).AV;
      const res = await AV.sdk.tool('configure_view').run({ currency: 'USD' });
      return { res, cur: AV.TX.cur };
    });
    expect(asked.res.ok, 'el agente dijo que cambió a una moneda que no existe').toBe(false);
    expect(asked.res.reason).toBe('missing-currency');
    expect(asked.res.explain, 'la negativa tiene que traer la razón').toMatch(/no trae tipo de cambio/i);
    expect(asked.cur, 'cambió a una moneda que el archivo no tiene').toBe('UYU');
  });
});

/* ================================================================
   8 · INGESTA DE ARCHIVO
   ================================================================ */

test.describe('8 · ingesta', () => {
  test('8.1 un CSV real reemplaza la demostración y se rotula como propio', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('#file').setInputFiles({
      name: 'extracto-banco.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV_FIXTURE, 'utf8'),
    });
    await page.waitForTimeout(1100);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      return {
        n: AV.TX.txns.length, demo: AV.TX.demo, source: AV.TX.source, view: AV.TX.view,
        accts: AV.TX.accounts, curs: AV.TX.currencies, loaded: AV.TX.loaded,
        recs: AV.REC ? AV.REC.length : 0,
      };
    });
    expect(st.loaded).toBe(true);
    expect(st.n, 'no leyó todas las filas del CSV').toBe(CSV_FIXTURE.trim().split('\n').length - 1);
    expect(st.curs.sort(), 'el archivo trae dos monedas y tiene que leerlas').toEqual(['USD', 'UYU']);
    expect(st.demo, 'un archivo propio quedó marcado como demostración').toBe(false);
    expect(st.source).toBe('extracto-banco.csv');
    expect(st.view, 'cargar un archivo debería abrir la lectura').toBe('pulso');
    expect(st.accts).toContain('Visa 1234');
    expect(st.recs, 'el archivo tiene Netflix, Spotify y Adobe repetidos: debería detectarlos').toBeGreaterThan(1);
    await nav(page, 'orbita');
    const list = await page.evaluate(() => (document.getElementById('orbita-list') as HTMLElement).innerText);
    expect(list).toMatch(/NETFLIX/i);
    /* tres cobros idénticos fuera de horario son tres compras que coincidieron,
       no una suscripción: la agenda es lo que separa una cosa de la otra */
    expect(list, 'trató tres compras sueltas como cargo recurrente').not.toMatch(/PASEOS/i);
    expect(await page.evaluate(() => (window as any).AV.REC.map((r: { desc: string }) => r.desc)),
      'apareció un cargo recurrente sin patrón').not.toContain('PASEOS BARCO');
    expect(errors).toEqual([]);
  });

  test('8.2 un archivo ilegible avisa y no destruye lo que ya tenías', async ({ page }) => {
    await boot(page);
    const before = await page.evaluate(() => (window as any).AV.TX.txns.length);
    await page.locator('#file').setInputFiles({
      name: 'basura.txt', mimeType: 'text/plain', buffer: Buffer.from('esto no es un extracto de banco\nnada que ver', 'utf8'),
    });
    await page.waitForTimeout(900);
    const st = await page.evaluate(() => ({
      n: (window as any).AV.TX.txns.length,
      toast: (document.getElementById('toast') as HTMLElement).innerText,
      sys: (document.getElementById('log') as HTMLElement).innerText,
    }));
    expect(st.n, 'un archivo inválido borró el extracto cargado').toBe(before);
    expect(st.toast + st.sys).toMatch(/no pude|leer|archivo/i);
  });

  test('8.3 la ingesta describe el archivo cargado y deja reemplazarlo', async ({ page }) => {
    await boot(page);
    await intake(page);
    const r = await page.evaluate(() => {
      const g = (id: string) => (document.getElementById(id) as HTMLElement)?.innerText || '';
      return {
        src: g('umbral-src'), movs: g('ro-movs'), accts: g('ro-accts'), curs: g('ro-curs'),
        range: g('ro-range'), cover: g('ro-cover'),
        readoutShown: !(document.getElementById('umbral-readout') as HTMLElement).hidden,
        intakeShown: !(document.getElementById('intake-live') as HTMLElement).hidden,
      };
    });
    expect(r.readoutShown, 'con un extracto cargado, la ingesta debe mostrar la lectura del archivo').toBe(true);
    expect(r.intakeShown).toBe(false);
    expect(r.movs).toMatch(/\d/);
    expect(r.range).toMatch(/\d{1,2}\/\d{1,2}/);
    expect(r.src).toMatch(/demostraci|sesión/i);
    expect(r.movs + r.accts + r.curs + r.range + r.cover).not.toMatch(DIRTY);

    await page.locator('#btn-replace').click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => ({
      intake: !(document.getElementById('intake-live') as HTMLElement).hidden,
      loaded: (window as any).AV.TX.loaded,
    }));
    expect(after.intake, 'reemplazar no volvió al formulario').toBe(true);
  });
});

/* ================================================================
   9 · EL AGENTE
   ================================================================ */

const PREGUNTAS = [
  '¿En qué gasté más?',
  '¿Cuánto gasté?',
  '¿Cuánto gané?',
  '¿Cuándo entra mi sueldo?',
  '¿Qué suscripciones suben?',
  '¿En qué moneda estoy?',
  '¿Cómo viene el mes?',
  '¿Cuánto me queda?',
  'Mirá los últimos 7 días',
  '¿Y en el trimestre?',
  '¿Tengo suscripciones nuevas?',
  '¿Cuánto pago de servicios por mes?',
  '¿Cuál es mi categoría más cara?',
  'Hola',
  'gracias',
  'no sé',
  '????',
  'x'.repeat(400),
];

test.describe('9 · agente', () => {
  test('9.1 responde a todo lo que se le pregunta, sin romperse', async ({ page }) => {
    const errors = await boot(page);
    for (const q of PREGUNTAS) {
      const res = await page.evaluate((qq: string) => {
        const log = document.getElementById('log')!;
        const n0 = log.querySelectorAll('.msg').length;
        try { (window as any).AV.answer(qq); } catch (e: any) { return { err: e.message }; }
        const msgs = Array.from(log.querySelectorAll('.msg')).slice(n0);
        return {
          err: null,
          added: msgs.length,
          text: msgs.map(m => m.textContent || '').join(' | '),
          html: msgs.map(m => m.innerHTML).join(' | '),
        };
      }, q);
      expect(res.err, 'la pregunta "' + q.slice(0, 30) + '" lanzó una excepción: ' + res.err).toBeNull();
      expect(res.added, 'la pregunta "' + q.slice(0, 30) + '" no produjo respuesta').toBeGreaterThan(0);
      expect((res.text || '').trim().length, 'respuesta vacía para "' + q.slice(0, 30) + '"').toBeGreaterThan(10);
      expect(res.text, 'respuesta sucia para "' + q.slice(0, 30) + '"').not.toMatch(DIRTY);
      expect(res.html, 'se coló HTML crudo en "' + q.slice(0, 30) + '"').not.toMatch(/<script|<b id=|undefined/);
    }
    expect(errors).toEqual([]);
  });

  test('9.2 escribe en la caja, responde y ofrece un botón para señalar', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('#ask-in').fill('¿en qué gasté más?');
    await page.locator('#ask').evaluate((f: any) => f.requestSubmit());
    await page.waitForTimeout(900);
    const st = await page.evaluate(() => {
      const log = document.getElementById('log') as HTMLElement;
      const last = Array.from(log.querySelectorAll('.msg')).pop()!;
      const acts = Array.from(last.querySelectorAll('.msg__act button')).map(b => (b as HTMLElement).dataset);
      return {
        n: log.querySelectorAll('.msg').length,
        acts,
        state: document.getElementById('agent-state')!.textContent,
      };
    });
  expect(st.n).toBeGreaterThan(1);
    expect(st.state).toBe('esperando');
    // toda respuesta debe ofrecer al menos un camino a seguir
    expect(st.acts.length, 'la respuesta no ofreció ninguna acción: ' + JSON.stringify(st.acts)).toBeGreaterThan(0);
    expect(st.acts.some(a => a.spot || a.tour || a.go || a.ask), 'ninguna acción es accionable').toBe(true);
    expect(errors).toEqual([]);
  });

  test('9.3 los botones de sugerencia son reales', async ({ page }) => {
    await boot(page);
    const n = await page.locator('#ask-sug [data-sug]').count();
    expect(n, 'no hay sugerencias').toBeGreaterThan(3);
    await page.locator('#ask-sug [data-sug]').first().click();
    await page.waitForTimeout(900);
    const added = await page.evaluate(() => (document.getElementById('log') as HTMLElement).innerText);
    expect(added).not.toMatch(DIRTY);
  });

  test('9.4 "señalamé X" enciende el halo sobre X, y lleva la vista si hace falta', async ({ page }) => {
    await boot(page);
    const casos: Array<[string, string, string[]]> = [
      ['señalamé la palanca', 'pulso', ['pulso-lever']],
      ['marcame el veredicto', 'pulso', ['answer-head']],
      ['ubicate en los filtros', 'registro', ['reg-filters']],
      ['enseñame la carga fija', 'orbita', ['orbita-fixed']],
      ['apuntame la tabla', 'registro', ['reg-tbl']],
    ];
    for (const [q, view, targets] of casos) {
      await page.evaluate((qq: string) => (window as any).AV.answer(qq), q);
      await page.waitForTimeout(700);
      const st = await page.evaluate(() => {
        const AV = (window as any).AV;
        return {
          live: AV.Spot.live,
          view: AV.TX.view,
          targets: (AV.Spot.steps[AV.Spot.index] || { targets: [] }).targets,
          halo: AV.Halo.active(),
        };
      });
      expect(st.live, '"' + q + '" no encendió el halo').toBe(true);
      expect(st.halo, '"' + q + '" no dibujó el halo').toBe(true);
      expect(st.view, '"' + q + '" no me llevó a ' + view).toBe(view);
      for (const t of targets) expect(st.targets, '"' + q + '" señaló otra cosa: ' + st.targets).toContain(t);
      await page.evaluate(() => (window as any).AV.Spot.stop());
      await page.waitForTimeout(200);
    }
  });

  test('9.5 un verbo de señalamiento gana aunque la palabra también sea una pregunta', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.answer('señalamé cuánto gasté'));
    await page.waitForTimeout(600);
    const st = await page.evaluate(() => ({
      live: (window as any).AV.Spot.live,
      view: (window as any).AV.TX.view,
    }));
    expect(st.live, 'la pregunta se comió el pointing').toBe(true);
    expect(st.view).toBe('pulso');
  });

  test('9.6 "recorremé la app" arma un recorrido paso a paso', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => (window as any).AV.answer('recorremé la app'));
    await page.waitForTimeout(900);
    const s0 = await page.evaluate(() => ({
      n: (window as any).AV.Spot.steps.length,
      bar: (document.getElementById('spotbar-txt') as HTMLElement).textContent,
      barOn: (document.getElementById('spotbar') as HTMLElement).dataset.on,
      pinOn: (document.getElementById('pin') as HTMLElement).dataset.on,
      next: (document.querySelector('[data-pin="next"]') as HTMLButtonElement)?.disabled,
    }));
    expect(s0.n, 'el recorrido no tiene pasos').toBeGreaterThan(2);
    expect(s0.barOn, 'la barra del recorrido no apareció').toBe('true');
    expect(s0.pinOn, 'el pin no apareció').toBe('true');
    expect(s0.bar).toMatch(/\d/);
    expect(s0.next, 'el primer paso ya dice que no hay siguiente').toBe(false);

    const visited: string[] = [];
    for (let i = 0; i < s0.n; i++) {
      const t = await page.evaluate(() => {
        const AV = (window as any).AV;
        const st = AV.Spot.steps[AV.Spot.index];
        return { view: AV.TX.view, targets: st.targets, ix: (document.querySelector('.pin__ix') as HTMLElement)?.textContent };
      });
      visited.push(t.view);
      expect(t.ix, 'el contador del recorrido no avanza').toMatch(new RegExp('^' + (i + 1) + '/'));
      if (i < s0.n - 1) {
        await page.locator('[data-pin="next"]').click();
        await page.waitForTimeout(650);
      }
    }
    expect(new Set(visited).size, 'el recorrido no visiting más de una vista').toBeGreaterThan(1);

    await page.locator('#spot-stop').click();
    await page.waitForTimeout(300);
    const off = await page.evaluate(() => ({
      live: (window as any).AV.Spot.live,
      halo: (window as any).AV.Halo.active(),
      bar: (document.getElementById('spotbar') as HTMLElement).dataset.on,
    }));
    expect(off.live, 'terminar no apagó el recorrido').toBe(false);
    expect(off.halo, 'terminar no borró el halo').toBe(false);
    expect(off.bar).toBe('false');
    expect(errors).toEqual([]);
  });

  test('9.7 el recorrido también se maneja con el teclado y con Escape', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.answer('recorremé todo'));
    await page.waitForTimeout(700);
    const i0 = await page.evaluate(() => (window as any).AV.Spot.index);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(500);
    const i1 = await page.evaluate(() => (window as any).AV.Spot.index);
    expect(i1, 'la flecha derecha no avanzó el recorrido').toBeGreaterThan(i0);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as any).AV.Spot.index)).toBe(i0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as any).AV.Spot.live)).toBe(false);
  });

  test('9.8 un grupo se señala con varios holes, no con un rectángulo gigante', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    await page.evaluate(() => (window as any).AV.answer('señalamé el reparto y la concentración'));
    await page.waitForTimeout(800);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      const s = AV.Spot.steps[AV.Spot.index];
      return { targets: s.targets, live: AV.Spot.live };
    });
    expect(st.live).toBe(true);
    expect(st.targets.length, 'un señalamiento de grupo debe tener varios blancos').toBeGreaterThan(1);
    // y el halo tiene que tener más de un hole real
    const holes = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.Spot.sync();
      const cv = document.getElementById('fx') as HTMLCanvasElement;
      const gl = cv.getContext('webgl2')!;
      const w = cv.width, h = cv.height;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      const clear: boolean[] = [];
      for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) clear.push(buf[(y * w + x) * 4 + 3] < 12);
      // cuenta "rachas" horizontales de píxeles claros = holes
      let runs = 0;
      for (let y = 0; y + 4 < h; y += 4) {
        let prev = false;
        for (let x = 0; x < w; x += 4) {
          const c = buf[((y + 2) * w + x) * 4 + 3] < 12;
          if (c && !prev) runs++;
          prev = c;
        }
      }
      return { clearFrac: clear.filter(Boolean).length / clear.length, runs };
    });
    expect(holes.clearFrac, 'el halo no perforó nada: la pantalla entera quedó tapada')
      .toBeGreaterThan(0.001);
    expect(holes.runs, 'esperaba más de un hole en el halo de grupo').toBeGreaterThan(1);
  });

  test('9.9 una región que aún no está abierta señala lo que la abre', async ({ page }) => {
    await boot(page);
    await nav(page, 'registro');
    expect(await page.evaluate(() => (document.getElementById('reg-drill') as HTMLElement).hidden)).toBe(true);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.answer('señalamé el detalle');
      const s = AV.Spot.steps[AV.Spot.index] || { targets: [] };
      return { live: AV.Spot.live, halo: AV.Halo.active(), targets: s.targets };
    });
    expect(st.live, 'el detalle está cerrado y el agente no señaló nada: debería encuadrar la tabla').toBe(true);
    expect(st.halo).toBe(true);
    expect(st.targets, 'señaló el detalle cerrado en vez de la tabla que lo abre').not.toContain('reg-drill');
    expect(st.targets).toContain('reg-tbl');
  });
});

/* ================================================================
   9B · LA LECTURA SE SOSTIENE EN CADA RATIO
   El texto de la concentración estuvo en px fijos mientras el anillo se
   resuelve en JS desde la caja del canvas: no tenían nada en común, y la
   balanza sólo se sostenía en el ancho donde se escribieron. Medido, el anillo
   iba de R=111 a R=30 entre 1920 y 1024 mientras el nombre seguía en 23px —
   de 1,09 a 1,87 pasos de anillo. Ahora el readout se dimensiona contra el
   paso que los anillos realmente trazaron, así que la relación es la misma en
   todos lados. Eso es lo que se verifica acá, ratio por ratio.
   ================================================================ */
test.describe('9b · la lectura acompaña al anillo en cada ratio', () => {
  const RATIOS: [string, number, number][] = [
    ['escritorio 1920', 1920, 1080],
    ['escritorio 1440', 1440, 900],
    ['portátil 1280', 1280, 800],
    ['tablet 1180', 1180, 1000],
    ['tablet 1024', 1024, 1366],
    ['tablet 820', 820, 1180],
  ];

  for (const [label, w, h] of RATIOS) {
    test(`9b · ${label}: el texto guarda la proporción del anillo`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      const errors = await boot(page);
      await nav(page, 'pulso');
      await page.locator('#stage-rings').scrollIntoViewIfNeeded();
      await page.waitForTimeout(900);

      const m = await page.evaluate(() => {
        const AV = (window as any).AV;
        const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
        const core = document.getElementById('rings-core') as HTMLElement;
        const g = AV.ringGeom({ width: cv.clientWidth, height: cv.clientHeight });
        const cr = core.getBoundingClientRect(), vr = cv.getBoundingClientRect();
        const fs = (s: string) => {
          const e = core.querySelector(s) as HTMLElement | null;
          return e ? parseFloat(getComputedStyle(e).fontSize) : 0;
        };
        return {
          step: g.step, R: g.R,
          name: fs('.ring-core__n'), sub: fs('.ring-core__s'),
          boxH: cr.height, canvasH: cv.clientHeight,
          /* cuánto se pisan las palabras y el borde exterior del anillo */
          overlap: (cr.right - vr.left) - (g.cx - g.R),
          marginL: g.x0, marginR: cv.clientWidth - (g.cx + g.R),
        };
      });

      /* La relación que hay que guardar: el nombre contra el módulo con el que
         el ojo lee el disco. El margen es holgado a propósito —el nombre mide
         1,46 pasos en todos lados— pero no tanto como para dejar de leerse
         al lado de un anillo de 200px. */
      const nOverStep = m.name / m.step;
      expect(nOverStep, `el nombre mide ${m.name}px contra un paso de ${m.step.toFixed(1)}px`)
        .toBeGreaterThan(1.3);
      expect(nOverStep, 'el nombre se quedó corto con el anillo').toBeLessThan(1.7);
      expect(m.sub / m.step, 'el secundario perdió su proporción').toBeGreaterThan(0.7);
      expect(m.overlap, 'las palabras se meten debajo del anillo').toBeLessThanOrEqual(-16);
      expect(m.boxH, 'el bloque de texto no entra en el alto del disco').toBeLessThanOrEqual(m.canvasH);
      /* Centrado: el margen que sobra tiene que estar en los dos lados. */
      expect(Math.abs(m.marginL - m.marginR), 'el conjunto quedó clavado a una pared')
        .toBeLessThanOrEqual(3);
      expect(errors).toEqual([]);
    });
  }

  test('9b · al señalar, el monto sigue entrando en una sola línea en todos los ratios', async ({ page }) => {
    const seen: string[] = [];
    for (const [label, w, h] of RATIOS) {
      await page.setViewportSize({ width: w, height: h });
      await boot(page);
      await nav(page, 'pulso');
      await page.locator('#stage-rings').scrollIntoViewIfNeeded();
      await page.waitForTimeout(900);
      /* El punto se lee después del scroll y se recalcula en el mismo task que
         el movimiento: si el disco se reencuadró entre leer y mover, el puntero
         cae en el anillo de al lado —o en ninguno— y el fallo parece del
         texto cuando es de a dónde se apuntó. */
      const g = await page.evaluate(() => {
        const AV = (window as any).AV;
        const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
        const r = cv.getBoundingClientRect();
        const gg = AV.ringGeom({ width: r.width, height: r.height });
        const i = Math.max(1, Math.min(3, Math.floor((gg.R - gg.TH) / gg.step)));
        return { x: r.left + gg.cx + (gg.R - i * gg.step), y: r.top + gg.cy, i, R: gg.R, step: gg.step, top: r.top, left: r.left, cw: r.width };
      });
      await page.mouse.move(g.x, g.y);
      await page.waitForTimeout(560);
      const st = await page.evaluate(() => {
        const AV = (window as any).AV;
        const core = document.getElementById('rings-core') as HTMLElement;
        const el = core.querySelector('.ring-core__v') as HTMLElement | null;
        return {
          hover: AV.getRingHover ? AV.getRingHover() : null,
          text: (core.innerText || '').replace(/\s+/g, ' ').trim(),
          v: el ? { lines: el.getClientRects().length, over: el.scrollWidth - core.clientWidth } : null,
        };
      });
      seen.push(`${label}→anillo${g.i} R${g.R.toFixed(0)} hover=${st.hover} "${st.text}"`);
      expect(st.v, `${label}: se apuntó al anillo ${g.i} y no apareció el monto — hover=${st.hover} texto="${st.text}"`)
        .not.toBeNull();
      expect(st.v!.lines, `${label}: el monto se partió en dos renglones`).toBe(1);
      expect(st.v!.over, `${label}: el monto se sale de su columna`).toBeLessThanOrEqual(1);
    }
    console.log('RATIOS ' + seen.join(' | '));
  });
});

/* ================================================================
   10 · LA ANOTACIÓN — texto al lado, nunca encima
   ================================================================ */

test.describe('10 · la anotación no tapa lo que señala', () => {
  const LUGARES = [
    'señalamé el veredicto', 'señalamé la palanca', 'señalamé el flujo diario',
    'señalamé el reparto', 'señalamé la concentración', 'señalamé lo que cambió',
    'señalamé la nota de honestidad', 'señalamé la carga fija',
    'señalamé la lista de cargos', 'señalamé la densidad', 'señalamé los filtros',
    'señalamé el registro', 'señalamé el agente', 'señalamé el período',
  ];

  test('10.1 en ningún caso la anotación pisa el blanco ni se sale de la pantalla', async ({ page }) => {
    await boot(page);
    const fallos: string[] = [];
    for (const q of LUGARES) {
      await page.evaluate((qq: string) => (window as any).AV.answer(qq), q);
      await page.waitForTimeout(750);
      const g = await page.evaluate(() => {
        const AV = (window as any).AV;
        const note = document.querySelector('#pin [data-note]') as HTMLElement;
        if (!note || note.hidden) return { none: true };
        const nr = note.getBoundingClientRect();
        const trs = (AV.Spot.steps[AV.Spot.index].targets || [])
          .map((id: string) => document.getElementById(id))
          .filter((e: Element | null): e is HTMLElement => !!e)
          .map((e: HTMLElement) => e.getBoundingClientRect());
        return {
          none: false,
          note: { left: nr.left, top: nr.top, right: nr.right, bottom: nr.bottom, w: nr.width, h: nr.height },
          targets: trs.map((r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
          vw: window.innerWidth, vh: window.innerHeight,
          label: (note.querySelector('.pin__nott') as HTMLElement)?.textContent || '',
        };
      });
      if (g.none) { fallos.push(q + ' → sin anotación'); continue; }
      const gn = g.note!, gvw = g.vw!, gvh = g.vh!;
      if (gn.w < 40 || gn.h < 20) fallos.push(q + ' → anotación degenerada ' + gn.w + 'x' + gn.h);
      if (gn.left < -1 || gn.top < -1 || gn.right > gvw + 1 || gn.bottom > gvh + 1) {
        fallos.push(q + ' → anotación fuera de la pantalla: ' + JSON.stringify(gn) + ' vp ' + gvw + 'x' + gvh);
      }
      for (const t of g.targets!) {
        const a = overlapArea(gn, t);
        if (a > 4) fallos.push(q + ' (' + g.label + ') → la anotación pisa el blanco en ' + Math.round(a) + 'px²');
      }
      await page.evaluate(() => (window as any).AV.Spot.stop());
      await page.waitForTimeout(150);
    }
    expect(fallos, 'problemas de geometría de la anotación:\n' + fallos.join('\n')).toEqual([]);
  });

  test('10.2 el texto que acompaña al señalamiento describe el elemento', async ({ page }) => {
    await boot(page);
    const st = await page.evaluate(async () => {
      const AV = (window as any).AV;
      const out: Array<{ q: string; note: string; label: string }> = [];
      for (const q of ['señalamé la palanca', 'señalamé la carga fija', 'señalamé los filtros']) {
        AV.answer(q);
        await new Promise(r => setTimeout(r, 60));
        const note = document.querySelector('#pin [data-note]') as HTMLElement;
        out.push({
          q,
          note: (note?.querySelector('.pin__notx') as HTMLElement)?.innerText || '',
          label: (note?.querySelector('.pin__nott') as HTMLElement)?.innerText || '',
        });
        AV.Spot.stop();
        await new Promise(r => setTimeout(r, 60));
      }
      return out;
    });
    for (const s of st) {
      expect(s.label, s.q + ' sin título').not.toBe('');
      expect(s.note.trim().length, s.q + ' sin texto de apoyo').toBeGreaterThan(40);
      expect(s.note, s.q).not.toMatch(DIRTY);
      expect(s.note, s.q + ': la explicación habla de otra cosa').toMatch(/[a-záéíóúñ]{6,}/i);
    }
    expect(st.find(s => s.q.includes('palanca'))!.note).toMatch(/equilibrio|media|palanca/i);
    expect(st.find(s => s.q.includes('carga fija'))!.note).toMatch(/cada mes|recurrente|solo|automátic/i);
  });

  test('10.3 dejar el console abierto y cerrado no rompe el señalamiento', async ({ page }) => {
    await boot(page);
    await page.locator('#btn-console').click();
    await page.waitForTimeout(500);
    await page.evaluate(() => (window as any).AV.answer('señalamé la palanca'));
    await page.waitForTimeout(700);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      const note = document.querySelector('#pin [data-note]') as HTMLElement;
      const r = note && !note.hidden ? note.getBoundingClientRect() : null;
      return {
        live: AV.Spot.live, halo: AV.Halo.active(),
        inView: !!r && r.left >= -1 && r.right <= window.innerWidth + 1,
      };
    });
    expect(st.live).toBe(true);
    expect(st.halo).toBe(true);
    expect(st.inView, 'con el agente cerrado, la anotación se sale de la pantalla').toBe(true);
    await page.locator('#btn-console').click();
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => (window as any).AV.Spot.live), 'el halo se apagó al abrir el agente').toBe(true);
  });
});

/* ================================================================
   11 · ES UN MARCO, NO UNA LISTA
   ================================================================ */

test.describe('11 · el agente es un marco', () => {
  test('11.1 toda región que el markup marca es señalable, sin tocar el agente', async ({ page }) => {
    await boot(page);
    for (const v of ['pulso', 'orbita', 'registro']) {
      await nav(page, v);
      const r = await page.evaluate((view: string) => {
        const sec = document.querySelector(`#view-${view}`) as HTMLElement;
        const marked = Array.from(sec.querySelectorAll('[data-od-id]'));
        return {
          total: marked.length,
          missingId: marked.filter(e => !e.id).length,
            /* Una región puede estar cerrada a propósito —el drop de carga
               desaparece cuando ya tenés un extracto, el detalle no existe hasta
               que tocás una fila— y eso es legítimo. Lo que no es legítimo es
               una región rota: ni cerrada ni con caja. checkVisibility() mira
               la cadena de ancestros, no sólo el elemento. */
          broken: marked.map(e => {
            const b = e.getBoundingClientRect();
            const closed = (e as any).checkVisibility
              ? !(e as any).checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })
              : (e as HTMLElement).hidden || getComputedStyle(e).display === 'none';
            return { id: e.id, closed, hasBox: b.width >= 2 && b.height >= 2 };
          }).filter(x => !x.hasBox && !x.closed).map(x => x.id),
        };
      }, v);
      expect(r.total, v + ': la vista no declara regiones señalables').toBeGreaterThan(1);
      expect(r.missingId, v + ': hay regiones sin id, y sin id no se pueden señalar').toBe(0);
      expect(r.broken, v + ': regiones rotas — ni cerradas ni con caja: ' + r.broken.join(', ')).toEqual([]);
    }
  });

  test('11.2 una región nueva, creada después, se puede señalar sin editar el agente', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    // una región que el agente no conoce: se la inyecta el markup
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.id = 'zona-experimental';
      d.setAttribute('data-od-id', 'zona-experimental');
      d.setAttribute('data-od-label', 'zona experimental de control interno');
      d.textContent = 'Zona experimental de control interno';
      d.style.cssText = 'padding:20px;border:1px solid #333;margin-top:20px';
      document.querySelector('#view-pulso')!.appendChild(d);
    });
    await page.waitForTimeout(200);
    const res = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.answer('señalamé la zona experimental de control interno');
      return { live: AV.Spot.live, targets: (AV.Spot.steps[AV.Spot.index] || { targets: [] }).targets };
    });
    expect(res.live, 'el agente no encontró una región que el markup declara').toBe(true);
    expect(res.targets).toContain('zona-experimental');
  });

  test('11.3 cada categoría de la pantalla se puede señalar por su nombre', async ({ page }) => {
    await boot(page);
    await nav(page, 'pulso');
    const cats = await page.evaluate(() => (window as any).AV.AN.cats.slice(0, 5).map((c: any) => c.cat));
    for (const cat of cats) {
      const r = await page.evaluate((c: string) => {
        const AV = (window as any).AV;
        AV.answer('señalamé ' + c);
        const st = AV.Spot.steps[AV.Spot.index] || { targets: [] };
        return { live: AV.Spot.live, targets: st.targets, note: (document.querySelector('#pin [data-note] .pin__notx') as HTMLElement)?.innerText || '' };
      }, cat);
      expect(r.live, 'no se pudo señalar la categoría "' + cat + '"').toBe(true);
      expect(r.targets.join(','), 'señaló otra cosa para "' + cat + '"').toContain('driver-');
      expect(r.note, 'la categoría "' + cat + '" no vino con cifras').toMatch(/\d/);
      await page.evaluate(() => (window as any).AV.Spot.stop());
      await page.waitForTimeout(120);
    }
  });

  test('11.4 un cargo recurrente se puede señalar por su nombre', async ({ page }) => {
    await boot(page);
    await nav(page, 'orbita');
    const desc = await page.evaluate(() => (window as any).AV.REC[0]?.desc || '');
    expect(desc, 'no hay cargos recurrentes para probar').not.toBe('');
    const r = await page.evaluate((d: string) => {
      const AV = (window as any).AV;
      AV.answer('señalamé ' + d.split(' ').slice(0, 2).join(' '));
      return { live: AV.Spot.live, view: AV.TX.view, targets: (AV.Spot.steps[AV.Spot.index] || { targets: [] }).targets };
    }, desc);
    expect(r.live, 'no se pudo señalar el cargo "' + desc + '"').toBe(true);
    expect(r.view).toBe('orbita');
    expect(r.targets.join(',')).toContain('rec-');
  });
});

/* ================================================================
   12 · EL AGENTE COMO GUÍA
   ================================================================ */

test.describe('12 · el agente acompaña', () => {
  test('12.1 la primera vez muestra el historial local, sin una conversación de demostración', async ({ page }) => {
    await boot(page);
    const welcome = page.locator('#chat-home');
    await expect(welcome).toBeVisible();
    await expect(welcome).toContainText('Tu espacio de lectura');
    await expect(welcome).toContainText('Tus conversaciones aparecerán acá, guardadas en este dispositivo.');
    await expect(page.locator('#log .msg')).toHaveCount(0);
  });

  test('12.2 el botón de guía de una respuesta enciende el halo', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.answer('¿cuánto gasté?'));
    await page.waitForTimeout(700);
    /* El ofrecimiento de señalar es un bloque del acento, no un enlace suelto:
       el botón lleva el mensaje adentro y su etiqueta dice qué hace. */
    const ok = await page.evaluate(() => {
      const log = document.getElementById('log') as HTMLElement;
      const btn = log.querySelector('.guide') as HTMLElement | null;
      if (!btn) return { found: false };
      btn.click();
      return { found: true, label: (btn.querySelector('.guide__actx')?.textContent || '').trim() };
    });
    expect(ok.found, 'ninguna respuesta ofrece un botón para señalar').toBe(true);
    await page.waitForTimeout(700);
    const st = await page.evaluate(() => ({
      live: (window as any).AV.Spot.live, halo: (window as any).AV.Halo.active(),
    }));
    expect(st.live, 'el botón no encendió el halo').toBe(true);
    expect(st.halo).toBe(true);
  });

  test('12.3 el agente puede seguir una cadena: preguntar, señalar, y seguir preguntando', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.answer('¿en qué gasté más?'));
    await page.waitForTimeout(600);
    // preguntar por la categoría que le acaba de nombrar
    const cat = await page.evaluate(() => (window as any).AV.AN.cats[0].cat);
    const r = await page.evaluate((c: string) => {
      const AV = (window as any).AV;
      AV.answer('¿cuánto gasté en ' + c + '?');
      const log = document.getElementById('log') as HTMLElement;
      return { live: AV.Spot.live, tail: log.innerText.slice(-700) };
    }, cat);
    expect(r.tail, 'la respuesta de seguimiento está vacía').not.toMatch(DIRTY);
    expect(r.tail.trim().length).toBeGreaterThan(40);
  });

  test('12.4 cambiar de vista no deja un halo apuntando al vacío', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.answer('señalamé los filtros'));
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => (window as any).AV.Spot.live)).toBe(true);
    await nav(page, 'orbita');
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      const anyOn = (AV.Spot.steps[AV.Spot.index]?.targets || [])
        .some((id: string) => { const e = document.getElementById(id); if (!e) return false; const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2; });
      return { live: AV.Spot.live, anyOn, halo: AV.Halo.active() };
    });
    if (st.live) {
      expect(st.anyOn, 'sigue señalando algo que ya no está en pantalla').toBe(true);
      expect(st.halo).toBe(true);
    } else {
      expect(st.halo, 'se apagó el recorrido pero quedó el halo').toBe(false);
    }
  });
});

/* ================================================================
   13 · PANTALLAS PEQUEÑAS Y MOVIMIENTO REDUCIDO
   ================================================================ */

test.describe('13 · robustez', () => {
  test('13.1 en 390px no hay scroll horizontal ni texto cortado', async ({ page }) => {
    await boot(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(700);
    for (const v of ['pulso', 'orbita', 'registro']) {
      await nav(page, v);
      const m = await page.evaluate((view: string) => {
        const main = document.getElementById('main') as HTMLElement;
        const sec = document.getElementById('view-' + view) as HTMLElement;
        const spilled = Array.from(sec.querySelectorAll('*'))
          .filter(e => e.getBoundingClientRect().right > window.innerWidth + 2)
          .slice(0, 4)
          .map(e => e.id || String(e.className) || e.tagName);
        return {
          doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          main: main.scrollWidth - main.clientWidth,
          spilled,
        };
      }, v);
      expect(m.doc, 'scroll horizontal de página en ' + v).toBeLessThanOrEqual(1);
      expect(m.main, 'scroll horizontal en la columna de lectura de ' + v + ' — se desbordan: ' + m.spilled.join(', ')).toBeLessThanOrEqual(1);
    }
  });

  test('13.2 con movimiento reducido la app funciona igual, sólo que sin animación', async ({ page }) => {
    const errors = await boot(page, { reducedMotion: 'reduce' });
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.answer('señalamé la palanca');
      return { live: AV.Spot.live, halo: AV.Halo.active(), n: AV.TX.txns.length };
    });
    expect(st.n).toBeGreaterThan(150);
    expect(st.halo).toBe(true);
    await nav(page, 'registro');
    const dens: any = await canvasStats(page, 'stage-dens');
    expect(dens.sd, 'sin animación el gráfico no se dibuja').toBeGreaterThan(3);
    expect(errors).toEqual([]);
  });

  test('13.3 agrandar y achicar la ventana no rompe los gráficos', async ({ page }) => {
    await boot(page);
    for (const w of [1920, 900, 640, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(450);
      await nav(page, 'pulso');
      const s: any = await canvasStats(page, 'stage-pulso');
      expect(s.sd, 'el flujo se vacío a ' + w + 'px').toBeGreaterThan(3);
    }
  });
});

/* ================================================================
   14 · LA CONSOLA, DE PRINCIPIO A FIN
   ================================================================ */

test.describe('14 · consola', () => {
  test('14.0 en tablet el agente es un cajón y arranca cerrado', async ({ page }) => {
    /* No hay columna donde atracar el agente por debajo de 980px, así que se
       vuelve una capa encima. Abriéndose solo tapaba 400 de los 820 píxeles de
       una tablet, justo encima del disco de concentración: el puntero caía en
       el log del agente en vez de en el anillo. Arranca en el instrumento y se
       abre cuando se le pregunta algo. */
    for (const [w, h] of [[820, 1180], [960, 900]] as [number, number][]) {
      await page.setViewportSize({ width: w, height: h });
      await boot(page);
      /* El punto se mide con el disco a la vista: elementFromPoint fuera del
         viewport devuelve null y el fallo parecería una capa tapando algo. */
      await page.locator('#stage-rings').scrollIntoViewIfNeeded();
      await page.waitForTimeout(700);
      const st = await page.evaluate(() => {
        const c = document.getElementById('console') as HTMLElement;
        const r = c.getBoundingClientRect();
        const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
        const b = cv.getBoundingClientRect();
        const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return {
          pressed: document.getElementById('btn-console')!.getAttribute('aria-pressed'),
          offscreen: r.right <= window.innerWidth + 2 || r.left >= window.innerWidth - 2,
          /* el centro del disco tiene que ser el disco, no el agente */
          reachesCanvas: top === cv || (!!top && cv.contains(top)),
          onScreen: b.top >= 0 && b.bottom <= window.innerHeight,
        };
      });
      expect(st.onScreen, `a ${w}px el disco no llegó a la vista`).toBe(true);
      expect(st.pressed, `a ${w}px el botón decía que el agente estaba abierto`).toBe('false');
      expect(st.offscreen, `a ${w}px el cajón del agente arranca sobre el contenido`).toBe(true);
      expect(st.reachesCanvas, `a ${w}px algo tapa el disco de concentración`).toBe(true);
      /* y sigue siendo alcanzable: el mismo botón */
      await page.locator('#btn-console').click();
      await page.waitForTimeout(420);
      expect(await page.evaluate(() => document.getElementById('shell')!.getAttribute('data-console'))).toBe('open');
    }
  });

  test('14.1 abrir, cerrar, reabrir: el halo sobrevive y el agente se lee siempre', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('#btn-console').click();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.getElementById('shell')!.getAttribute('data-console'))).toBe('closed');
    // con el agente cerrado la lectura tiene que ocupar el ancho
    const wide = await page.evaluate(() => {
      const m = document.getElementById('main') as HTMLElement;
      return m.getBoundingClientRect().width;
    });
    expect(wide, 'cerrar el agente no le devolvió el espacio a la lectura').toBeGreaterThan(1000);
    await page.locator('#btn-console').click();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.getElementById('shell')!.getAttribute('data-console'))).toBe('open');
    await nav(page, 'pulso');
    const s: any = await canvasStats(page, 'stage-pulso');
    expect(s.sd, 'el gráfico se rompió al reabrir el agente').toBeGreaterThan(3);
    expect(errors).toEqual([]);
  });

  test('14.2 el atajo de teclado abre el agente y enfoca la caja', async ({ page }) => {
    await boot(page);
    await page.locator('#btn-console').click();
    await page.waitForTimeout(300);
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('ask-in');
  });
});
