import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Capturas de los cuatro arreglos. No afirma nada sobre el diseño: sólo deja
 * una imagen por cambio, porque "está más contrastado" no es un argumento que
 * se pueda leer.
 */
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'capturas');
const URL_APP = 'http://localhost:4321/index.html';

const boot = async (page: Page) => {
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.removeItem('av.v1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!((window as any).AV && (window as any).AV.AN && (window as any).AV.AN.n > 0), null, { timeout: 20000 });
  await page.waitForTimeout(2200);          // deja terminar la coreografía
};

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

test.describe('capturas', () => {

  test('01 · la app abre en la respuesta, no en un formulario', async ({ page }) => {
    await boot(page);
    await expect(page.locator('#view-pulso')).toHaveAttribute('data-active', 'true');
    await expect(page.locator('#view-umbral')).toHaveCount(0);
    await expect(page.locator('#answer-say')).not.toHaveText('—');
    await expect(page.locator('#reading-order button')).toHaveCount(4);
    await page.screenshot({ path: path.join(OUT, '01-apertura.png') });
  });

  test('02 · UYU / USD, y nada de ARS', async ({ page }) => {
    await boot(page);
    const txt = await page.locator('#shell').innerText();
    expect(txt).not.toMatch(/\bARS\b/);
    expect(txt).not.toMatch(/pesos argentinos/i);
    await expect(page.locator('#pulso-cur-label')).toHaveText('pesos uruguayos');
    await page.screenshot({ path: path.join(OUT, '02-uyu-usd.png') });
    await page.locator('#seg-cur button[data-cur="USD"]').click();
    await page.waitForTimeout(1400);
    await expect(page.locator('#pulso-cur-label')).toHaveText('dólares');
    await page.screenshot({ path: path.join(OUT, '02b-usd.png') });
  });

  test('03 · flujo diario: resultado acumulado arriba, gasto diario abajo', async ({ page }) => {
    await boot(page);
    await expect(page.locator('#lg-in')).not.toHaveText('—');
    await expect(page.locator('#lg-out')).not.toHaveText('—');
    /* The legend has to declare the encoding: a coloured column is only
       information if the reader is told what the colour means. */
    await expect(page.locator('#pulso-legend .legend__i[data-k="hi"]')).toBeVisible();
    await expect(page.locator('#pulso-legend .legend__i[data-k="lo"]')).toBeVisible();
    await expect(page.locator('#pulso-stage-hint')).toContainText('cruzó el cero');
    const stage = page.locator('#pulso-stage');
    await stage.scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    await stage.screenshot({ path: path.join(OUT, '03-flujo-diario.png') });
  });

  test('04b · concentración: la lectura al costado del donut, y del tamaño del anillo', async ({ page }) => {
    await boot(page);
    const panel = page.locator('#pulso-rings');
    await panel.scrollIntoViewIfNeeded();
    await ringsSettled(page);
    /* La relación de tamaño se mide, no se supone: la columna de texto tiene
       que leerse a la distancia a la que se lee el disco, así que el nombre
       tiene que medir al menos dos veces el grosor del trazo. */
    const m = await page.evaluate(() => {
      const AV = (window as any).AV;
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const core = document.getElementById('rings-core') as HTMLElement;
      const g = AV.ringGeom({ width: cv.clientWidth, height: cv.clientHeight });
      const n = core.querySelector('.ring-core__n') as HTMLElement | null;
      const s = core.querySelector('.ring-core__s') as HTMLElement | null;
      const fs = (e: HTMLElement | null) => e ? parseFloat(getComputedStyle(e).fontSize) : 0;
      return { TH: g.TH, name: fs(n), sub: fs(s), boxH: core.getBoundingClientRect().height, canvasH: cv.clientHeight };
    });
    expect(m.name / m.TH, `el nombre mide ${m.name}px contra un trazo de ${m.TH}px`).toBeGreaterThan(2.2);
    expect(m.sub / m.TH, `el secundario mide ${m.sub}px contra un trazo de ${m.TH}px`).toBeGreaterThan(1.2);
    expect(m.boxH, 'el bloque de texto no entra en el alto del donut').toBeLessThanOrEqual(m.canvasH);
    await panel.screenshot({ path: path.join(OUT, '09-concentracion.png') });

    /* El estado de señalamiento cambia la jerarquía —el monto pasa a ser la línea
       grande— y el monto es, por lejos, lo más ancho que se escribe ahí. Si
       ese renglón no entra, el arreglo del texto grande no sirve de nada. */
    const g2 = await page.evaluate(() => {
      const AV = (window as any).AV;
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const r = cv.getBoundingClientRect();
      const g = AV.ringGeom({ width: r.width, height: r.height });
      /* The INNERMOST ring that is actually there, not a hardcoded one.
         The hardcoded version asked for ring four at a viewport where
         `R - 3×step` is 7.7px against a 9px stroke: it pointed at a band that
         does not exist, found nothing, and the test reported it as "the
         amount does not appear when a ring is pointed at" — an alarm about
         the product, raised by the test. Asking the geometry which rings fit
         is the same question the geometry already answers. */
      const cats = (AV.AN.cats || []).length;
      let hit = -1;
      for (let i = 0; i < cats; i++){
        if (g.R - i * g.step < g.TH * 1.06) break;
        hit = i;
      }
      if (hit < 0) return { x: 0, y: 0, rr: 0, TH: g.TH, hit: -1 };
      const rr = g.R - hit * g.step;
      return { x: r.left + g.cx - rr, y: r.top + g.cy, rr, TH: g.TH, hit };
    });
    expect(g2.hit, 'no hay ningún anillo que se pueda señalar').toBeGreaterThanOrEqual(0);
    expect(g2.rr, 'el anillo señalado es màs fino que el trazo').toBeGreaterThan(g2.TH);
    await page.mouse.move(g2.x, g2.y);
    /* Again the cursor, not a clock: it is set the frame the pointer lands
       on a ring, so polling it cannot read the idle state and call it a
       hover that did nothing. */
    await expect.poll(
      () => page.evaluate(() => getComputedStyle(document.getElementById('stage-rings')!).cursor),
      { timeout: 5000 },
    ).toBe('pointer');
    const hov = await page.evaluate(() => {
      const core = document.getElementById('rings-core') as HTMLElement;
      const v = core.querySelector('.ring-core__v') as HTMLElement | null;
      return {
        val: v ? v.textContent : null,
        lines: v ? v.getClientRects().length : 0,
        over: v ? v.scrollWidth - core.clientWidth : 0,
      };
    });
    expect(hov.val, 'al señalar un anillo no aparece el monto').toBeTruthy();
    expect(hov.lines, 'el monto se partió en dos renglones: la columna no lo entra').toBe(1);
    expect(hov.over, 'el monto se sale de su columna').toBeLessThanOrEqual(1);
    await panel.screenshot({ path: path.join(OUT, '09b-concentracion-senalada.png') });
  });

  test('04 · evolución con valores por barra', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.go('orbita'));
    await page.waitForTimeout(1800);
    const vals = page.locator('#stage-trend').locator('xpath=..').locator('[data-vals] span');
    const n = await vals.count();
    expect(n, 'la evolución tiene que dibujar los meses que cubre el extracto').toBeGreaterThanOrEqual(3);
    /* Un mes en cero significa que el archivo no llega hasta ahí, no que no
       gastaste: si el gráfico los dibuja, la herramienta está mintiendo. */
    const texts = await vals.allInnerTexts();
    expect(texts.filter(t => /\$0\b/.test(t)), 'meses sin cobertura dibujados como $0').toEqual([]);
    /* El reclamo fue "no hay contraste". Se mide: una columna de cuatro meses
       no puede dejar el 99% del lienzo por debajo del suelo de contraste. */
    const hist = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.redrawAll();
      const cv = document.getElementById('stage-trend') as HTMLCanvasElement;
      const c = document.createElement('canvas');
      c.width = cv.width; c.height = cv.height;
      const x = c.getContext('2d')!;
      x.drawImage(cv, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const lin = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
      let lit = 0;
      const N = d.length / 4;
      for (let i = 0; i < d.length; i += 4) {
        const L = (lin(d[i]) + lin(d[i + 1]) + lin(d[i + 2])) / 3;
        if (L > 0.09) lit++;
      }
      return +((lit / N) * 100).toFixed(1);
    });
    expect(hist, 'la evolución sigue sin contraste legible (% del lienzo por encima del suelo)').toBeGreaterThan(7);
    await page.locator('#orbita-trend').scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);
    await page.locator('#orbita-trend').screenshot({ path: path.join(OUT, '04-evolucion.png') });
  });

  test('05 · la ingesta es un cajón, alcanzable desde cualquier pantalla', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.go('registro'));
    await page.waitForTimeout(700);
    await page.locator('#btn-extracto').click();
    await page.waitForTimeout(700);
    await expect(page.locator('#intake')).toHaveAttribute('data-open', 'true');
    await page.screenshot({ path: path.join(OUT, '05-ingesta.png') });
  });

  test('06 · el agente señala dentro del cajón sin taparlo', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => (window as any).AV.answer('señalamé dónde cargo el archivo'));
    await page.waitForTimeout(1600);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      const steps: any[] = AV.Spot.steps || [];
      const ids: string[] = steps[AV.Spot.index]?.targets || [];
      /* Con un extracto ya cargado el drop no existe: el resolver tiene que
         caer al alternate, que es el botón de reemplazar. */
      const id = ids[0];
      const el = id ? document.getElementById(id) : null;
      const r = el ? el.getBoundingClientRect() : null;
      const note = document.querySelector('.pin__note') as HTMLElement | null;
      const nr = note && !note.hidden ? note.getBoundingClientRect() : null;
      const overlaps = nr && r ? !(nr.right < r.left || nr.left > r.right || nr.bottom < r.top || nr.top > r.bottom) : false;
      return {
        drawer: document.getElementById('intake')!.dataset.open,
        live: AV.Spot.live, halo: AV.Halo.active(), id,
        /* El fallo que Provocaba el tour entero: una sola pregunta, un solo paso. */
        steps: steps.length,
        insideDrawer: !!(el && el.closest('#intake')),
        targetVisible: !!r && r.width > 2 && r.height > 2 && r.top >= 0 && r.bottom <= window.innerHeight + 2,
        noteOnScreen: !!nr && nr.left >= 0 && nr.right <= window.innerWidth,
        overlaps: overlaps,
      };
    });
    expect(st.drawer, 'al preguntar por la carga del archivo tiene que abrirse la ingesta').toBe('true');
    expect(st.live && st.halo, 'el halo tiene que estar encendido').toBe(true);
    expect(st.id, 'el agente tiene que resolver una región a la que señalar').toBeTruthy();
    /* Si cae al recorrido completo es porque no resolvió la pregunta: el tour
      enciende lo primero que encuentra, que casi nunca es lo que se preguntó. */
    expect(st.steps, 'no puede contestar una pregunta con un recorrido de 5 pasos').toBe(1);
    expect(st.insideDrawer, 'tiene que señalar algo que esté dentro del cajón, no una fila del gráfico').toBe(true);
    expect(st.targetVisible, 'el objetivo tiene que estar a la vista').toBe(true);
    expect(st.noteOnScreen, 'la anotación tiene que entrar en pantalla').toBe(true);
    expect(st.overlaps, 'la anotación no puede tapar lo que señala').toBe(false);
    await page.screenshot({ path: path.join(OUT, '06-senalar-en-la-ingesta.png') });
  });

  test('07 · cinco meses, en pesos', async ({ page }) => {
    await boot(page);
    await page.locator('#seg-period button[data-days="150"]').click();
    await page.waitForTimeout(1800);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      /* innerText en minúsculas: los rótulos de la app van en mayúsculas por
         CSS, y lo que se comprueba es lo que el usuario ve, no el fuente. */
      const txt = (document.getElementById('view-pulso') as HTMLElement).innerText.toLowerCase();
      return {
        days: AV.TX.days, cur: AV.TX.cur, ing: AV.AN.income, egr: AV.AN.spend,
        entradas: txt.includes('entradas'), salidas: txt.includes('salidas'),
        periodo: (document.getElementById('pulso-days-label') as HTMLElement).textContent,
      };
    });
    expect(st.days).toBe(150);
    expect(st.ing, 'cinco meses sin ingresos').toBeGreaterThan(0);
    expect(st.egr, 'cinco meses sin egresos').toBeGreaterThan(0);
    expect(st.entradas, 'la pantalla de cinco meses no muestra los ingresos').toBe(true);
    expect(st.salidas, 'la pantalla de cinco meses no muestra los egresos').toBe(true);
    /* Y tiene que decirlo con palabras de meses, no con un número de días:
       "150 días" no es lo que el botón promete. */
    expect(st.periodo, 'el rótulo del período no dice cinco meses').toMatch(/cinco meses/i);
    /* Y el eje tiene que ser legible: cinco meses son 155 días, y 155 rótulos
       de fecha sobre 900 píxeles son un borrón. Se mide el solapamiento real
       entre rótulos vecinos en vez de confiar en el ojo. */
    const axis = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('[data-axis] span')) as HTMLElement[];
      const rects = spans.filter(s => (s.textContent || '').trim()).map(s => s.getBoundingClientRect());
      let worst = 1e9;
      for (let i = 1; i < rects.length; i++) worst = Math.min(worst, rects[i].left - rects[i - 1].right);
      return { n: rects.length, worst };
    });
    expect(axis.n, 'el eje no tiene rótulos').toBeGreaterThan(1);
    expect(axis.n, 'cinco meses no pueden rotularse día por día').toBeLessThanOrEqual(8);
    expect(axis.worst, 'los rótulos del eje se encimaron').toBeGreaterThan(0);
    await page.locator('#stage-pulso').scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT, '07-cinco-meses-uyu.png') });
  });

  test('08 · cinco meses, en dólares', async ({ page }) => {
    await boot(page);
    await page.locator('#seg-period button[data-days="150"]').click();
    await page.waitForTimeout(1000);
    await page.locator('#seg-cur button[data-cur="USD"]').click();
    await page.waitForTimeout(1800);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      return {
        cur: AV.TX.cur, ing: AV.AN.income, egr: AV.AN.spend,
        /* textContent y no innerText: el rótulo va en mayúsculas por CSS y
           innerText devuelve lo pintado, no lo escrito. */
        lbl: (document.getElementById('pulso-cur-label') as HTMLElement).textContent,
      };
    });
    expect(st.cur).toBe('USD');
    expect((st.lbl || '').toLowerCase()).toBe('dólares');
    /* El selector de moneda no puede dejar a nadie con una pantalla vacía. */
    expect(st.ing, 'la ventana de cinco meses en USD no tiene ingresos').toBeGreaterThan(0);
    expect(st.egr, 'la ventana de cinco meses en USD no tiene egresos').toBeGreaterThan(0);
    await page.locator('#stage-pulso').scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT, '08-cinco-meses-usd.png') });
  });

  /* ---- Ajustes → Conexión ------------------------------------ */
  /* La lista se sirve desde el router de pruebas, no desde la red: una
     captura no puede depender de tener internet, y de todos modos lo que se
     documenta es la forma del panel con y sin lista. */
  const CATALOGUE = { data: [
    { id: 'google/gemini-2.5-flash', name: 'Google: Gemini 2.5 Flash', context_length: 1048576,
      pricing: { prompt: '0.0000003', completion: '0.0000025' }, supported_parameters: ['tools'] },
    { id: 'x-ai/grok-4.5', name: 'xAI: Grok 4.5', context_length: 500000,
      pricing: { prompt: '0.000002', completion: '0.000006' }, supported_parameters: ['tools'] },
    { id: 'openai/gpt-5.4', name: 'OpenAI: GPT-5.4', context_length: 1048576,
      pricing: { prompt: '0.0000025', completion: '0.000015' }, supported_parameters: ['tools'] },
    { id: 'anthropic/claude-sonnet-4.5', name: 'Anthropic: Claude Sonnet 4.5', context_length: 1000000,
      pricing: { prompt: '0.000003', completion: '0.000015' }, supported_parameters: ['tools', 'tool_choice'] }
  ] };

  test('11 · conexión: ChatGPT y OpenRouter, sin clave', async ({ page }) => {
    await page.route('**/openrouter.ai/api/v1/models', route =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CATALOGUE) }));
    await boot(page);
    await page.click('#btn-settings');
    await page.waitForTimeout(500);
    await page.locator('#set-agent').screenshot({ path: path.join(OUT, '11-conexion-sin-clave.png') });
  });

  test('12 · conexión: la lista que devuelve OpenRouter', async ({ page }) => {
    await page.route('**/openrouter.ai/api/v1/models', route =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CATALOGUE) }));
    await boot(page);
    await page.click('#btn-settings');
    await page.waitForTimeout(500);
    await page.fill('#set-or-key', 'sk-or-v1-ejemplo');
    await page.locator('#set-or-key').blur();
    await page.waitForTimeout(1500);
    await expect(page.locator('#set-or-model')).toBeVisible();
    await page.locator('#set-agent').screenshot({ path: path.join(OUT, '12-conexion-con-clave.png') });
  });

  test('13 · el chat: una fila de sugerencias, el cuadro crece, y sin botón de ChatGPT', async ({ page }) => {
    await boot(page);
    /* Conectado con OpenRouter: lo que se ve es una línea con quién
       contesta y un "cambiar". El botón de ChatGPT no aparece, y la frase
       que ofrecía OpenRouter tampoco — no tiene sentido ofrecerle OpenRouter
       a quien ya está en OpenRouter. */
    await page.evaluate(() => localStorage.setItem('av.agent', JSON.stringify({
      provider: 'openrouter', model: 'stealth/space-bunny-alpha',
      openrouterKey: 'sk-or-v1-ejemplo', openrouterModel: 'stealth/space-bunny-alpha'
    })));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!((window as any).AV && (window as any).AV.AN && (window as any).AV.AN.n > 0), null, { timeout: 20000 });
    await page.waitForTimeout(1200);
    await page.locator('#console').screenshot({ path: path.join(OUT, '13a-chat-conectado.png') });

    /* Y con una pregunta larga, para que se vea que el cuadro crece. */
    await page.locator('#ask-in').fill('Compará los últimos cinco meses mes a mes y decime en cuál pesó más el alquiler, y si ese mes fue el que más ingresos tuvo.');
    await page.waitForTimeout(200);
    await page.locator('#console').screenshot({ path: path.join(OUT, '13b-chat-cuadro-grande.png') });
  });

});
