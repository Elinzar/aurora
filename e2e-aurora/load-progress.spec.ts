import { expect, test } from '@playwright/test';

/* La carga de extractos muestra un solo mensaje con su barra.
   La prueba emite los mismos eventos que el agente emite durante una carga
   real, así que mira la pantalla que ve la persona, no una copia. */

const APP = 'http://localhost:4321/index.html?av_test=1';

async function boot(page: any) {
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.test?.progress);
  /* La app termina de restaurar la conversación después de quedar lista; un
     mensaje empujado antes de eso lo borra el propio restaurado. */
  await page.waitForTimeout(2500);
}

const read = (page: any) => page.evaluate(() => {
  const bubble = document.querySelector('.msg--attachment-progress') as HTMLElement | null;
  const fill = document.querySelector('[data-load-fill]') as HTMLElement | null;
  const track = document.querySelector('[data-load-track]');
  return {
    bubbles: document.querySelectorAll('.msg--attachment-progress').length,
    width: fill ? parseFloat(fill.style.width || '0') : -1,
    now: Number(track?.getAttribute('aria-valuenow') || -1),
    count: document.querySelector('[data-load-count]')?.textContent || '',
    detail: document.querySelector('[data-load-detail]')?.textContent || '',
    complete: bubble?.classList.contains('msg--action-complete') === true
  };
});

test('la carga entera vive en un solo mensaje con su barra', async ({ page }) => {
  await boot(page);
  const steps = [
    { fileNumber: 1, totalFiles: 4, action: 'read' },
    { fileNumber: 1, totalFiles: 4, action: 'load', acceptedCount: 22 },
    { fileNumber: 1, totalFiles: 4, complete: true, acceptedCount: 22 },
    { fileNumber: 2, totalFiles: 4, action: 'read' },
    { fileNumber: 2, totalFiles: 4, action: 'load', acceptedCount: 15 },
    { fileNumber: 2, totalFiles: 4, complete: true, acceptedCount: 15 },
    { fileNumber: 3, totalFiles: 4, action: 'load', acceptedCount: 41 },
    { fileNumber: 4, totalFiles: 4, complete: true, acceptedCount: 53 }
  ];
  const seen: any[] = [];
  for (const step of steps) {
    await page.evaluate(event => (window as any).AV.test.progress(event), step);
    seen.push(await read(page));
  }
  /* Un solo mensaje durante toda la carga: nunca aparece una burbuja por
     archivo, que era lo que llenaba la conversación de estados sueltos. */
  expect(seen.every(state => state.bubbles === 1)).toBe(true);
  expect(seen[0].count).toBe('1 de 4');
  expect(seen.at(-1).count).toBe('4 de 4');
  expect(seen[0].detail).toContain('Leyendo');
  expect(seen[1].detail).toBe('22 movimientos agregados');
  expect(seen.at(-1).detail).toBe('53 movimientos cargados');
  /* La barra avanza y termina llena. */
  const widths = seen.map(state => state.width);
  expect(widths[0]).toBeGreaterThan(0);
  expect(widths).toEqual([...widths].sort((a, b) => a - b));
  expect(seen.at(-1).width).toBe(100);
  expect(seen.at(-1).now).toBe(100);
  expect(seen.at(-1).complete).toBe(true);
});

test('la barra no retrocede cuando una etapa llega fuera de orden', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const av = (window as any).AV;
    av.test.progress({ fileNumber: 3, totalFiles: 4, action: 'load', acceptedCount: 41 });
  });
  const late = await read(page);
  await page.evaluate(() => (window as any).AV.test.progress({ fileNumber: 1, totalFiles: 4, action: 'read' }));
  const after = await read(page);
  expect(late.width).toBeGreaterThan(50);
  expect(after.width).toBe(late.width);
  expect(after.count).toBe('1 de 4');
});

test('la barra se mueve con una transición y su brillo corre solo', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as any).AV.test.progress({ fileNumber: 1, totalFiles: 4, action: 'load', acceptedCount: 22 }));
  const style = await page.evaluate(() => {
    const fill = document.querySelector('[data-load-fill]') as HTMLElement;
    const computed = getComputedStyle(fill);
    const shine = getComputedStyle(fill, '::after');
    return { transitionProperty: computed.transitionProperty, transitionDuration: computed.transitionDuration,
      animationName: shine.animationName, animationIterationCount: shine.animationIterationCount };
  });
  /* Sin transición la barra salta de una etapa a la otra; sin animación
     propia el brillo no corre. Las dos cosas se miden, no se suponen. */
  expect(style.transitionProperty).toContain('width');
  expect(parseFloat(style.transitionDuration)).toBeGreaterThan(0.2);
  expect(style.animationName).toContain('load-flow');
  expect(style.animationIterationCount).toBe('infinite');
});

test('el mensaje de carga se retira cuando llega la respuesta final', async ({ page }) => {
  test.setTimeout(120000);
  await mockChatGPT(page);
  await page.goto(APP.replace('?av_test=1', ''));
  await page.waitForFunction(() => (window as any).AV?.chat);
  await page.evaluate(async () => {
    const av = (window as any);
    await av.AV.ready;
    av.AV.TX.txns = []; av.AV.TX.demo = false; av.AV.TX.loaded = false;
    av.AV.sdk.forgetFiles();
    av.AV.sdk.configure({ provider: 'chatgpt', model: 'gpt-6-luna' });
  });
  const csv = (tag: string) => 'fecha,detalle,importe,moneda\n2026-09-01,' + tag + ' UNO,-100.00,UYU\n2026-09-02,' + tag + ' DOS,-200.00,UYU\n';
  let request = 0;
  await page.route('**/api/openai/responses', async route => {
    request++;
    const body = route.request().postDataJSON();
    /* El manifiesto de adjuntos viaja como texto: «1. uno.csv · file_id f1 · csv». */
    const ids = [...new Set([...JSON.stringify(body.input || '').matchAll(/file_id (f\d+)/g)].map(match => match[1]))];
    if (request === 1) {
      const output: any[] = [];
      for (const id of ids) output.push(...responseCall('inspect_ledger', { kind: 'file', file_id: id }).output);
      for (const id of ids) output.push(...responseCall('import_statement', { file_id: id }).output);
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: streamResponse({ output }) });
      return;
    }
    if (request === 2) {
      /* Los identificadores salen de los resultados que la propia app ya
         devolvió: el modelo no inventa filas ni identificadores. */
      const rowIds = [...new Set([...JSON.stringify(body.input || '').matchAll(/"id":"([0-9a-f]{6,})"/g)].map(match => match[1]))];
      const output = rowIds.length ? responseCall('categorize_movements', { assignments: [{ category: 'Compras', row_ids: rowIds }] }).output : [];
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: streamResponse({ output }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: streamResponse({ output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Cargué 4 movimientos de 2 archivos.' }] }] }) });
  });
  const during: number[] = [];
  const turn = page.evaluate(async (csv: string) => {
    const av = (window as any).AV;
    const files = [new File([csv], 'uno.csv', { type: 'text/csv' }), new File([csv.replace(' UNO', ' TRES').replace(' DOS', ' CUATRO')], 'dos.csv', { type: 'text/csv' })];
    const seen: number[] = [];
    const timer = setInterval(() => seen.push(document.querySelectorAll('.msg--attachment-progress').length), 120);
    const result = await av.chat.send({ files });
    clearInterval(timer);
    (window as any).during = seen;
    return result;
  }, csv('PRIMERA'));
  await page.waitForTimeout(1500);
  during.push(...await page.evaluate(() => (window as any).during || []));
  const result: any = await turn;
  /* Esta prueba mide la pantalla, no el cierre del archivo: el cierre lo
     cubren las suites de ingesta. Acá importa que la carga haya pasado por
     un solo mensaje y que ese mensaje se retire. */
  expect(result.text, JSON.stringify(result).slice(0, 300)).toContain('Cargué');
  /* Hubo un mensaje de carga y sólo uno. */
  expect(Math.max(...during)).toBe(1);
  /* Y al terminar el turno ya no queda: la respuesta final es el único
     mensaje que la persona ve después de la carga. */
  expect(await page.locator('.msg--attachment-progress').count()).toBe(0);
  expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(4);
  expect(await page.locator('#log').innerText()).toContain('Cargué 4 movimientos');
});

import { mockChatGPT, responseCall, streamResponse } from './chatgpt-fixture';

test('con un solo extracto la barra avanza por cada etapa', async ({ page }) => {
  await boot(page);
  const stages = [
    { fileNumber: 1, totalFiles: 1, action: 'read' },
    { fileNumber: 1, totalFiles: 1, action: 'load', acceptedCount: 41 },
    { fileNumber: 1, totalFiles: 1, complete: true, acceptedCount: 41 }
  ];
  const seen: any[] = [];
  for (const stage of stages) {
    await page.evaluate(event => (window as any).AV.test.progress(event), stage);
    seen.push(await read(page));
  }
  const widths = seen.map(state => state.width);
  /* Un archivo solo no deja la barra clavada en cero hasta el final: avanza
     con la lectura, con la carga y con el cierre. */
  expect(widths[0]).toBeGreaterThan(0);
  expect(widths[1]).toBeGreaterThan(widths[0]);
  expect(widths[2]).toBe(100);
  expect(seen.every(state => state.count === '1 de 1')).toBe(true);
});
