import { test } from '@playwright/test';

/**
 * Los cuatro fallos de interacción (pin del flujo, tooltip de anillos, filtro de
 * texto, brush de densidad) tienen la misma firma: un listener que nunca se
 * registró. En vez de suponer, se mide qué se registró y qué no.
 */
const URL_APP = 'http://localhost:4321/index.html';

test('probe · qué quedó sin registrar', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });

  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.removeItem('av.v1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!((window as any).AV && (window as any).AV.AN && (window as any).AV.AN.n > 0), null, { timeout: 20000 });
  await page.waitForTimeout(1500);

  // ¿terminó de ejecutarse la función de binding? Si algún $('#id') devolvió
  // null a mitad, todo lo que venía después quedó sin escuchar.
  const bound = await page.evaluate(() => {
    const AV = (window as any).AV;
    const ids = ['stage-pulso', 'stage-rings', 'stage-dens', 'f-q', 'f-cat', 'lever-range', 'btn-replace', 'intake-close', 'btn-open-read', 'umbral-drop', 'file'];
    const missing = ids.filter((i) => !document.getElementById(i));
    // ¿existen los contenedores de filas y los canvas midiendo?
    const rows = document.querySelectorAll('#reg-rows > *').length;
    const dens = document.getElementById('stage-dens') as HTMLCanvasElement;
    return {
      missing,
      rows,
      densBox: dens ? { w: dens.clientWidth, h: dens.clientHeight } : null,
      netflix: AV.TX.txns.filter((t: any) => /netflix/i.test(t.desc)).length,
      descs: Array.from(new Set(AV.TX.txns.slice(0, 400).map((t: any) => t.desc))).slice(0, 14),
    };
  });

  // 1 · el filtro de texto, en crudo
  const filtro = await page.evaluate(() => {
    const AV = (window as any).AV;
    const before = document.querySelectorAll('#reg-rows > *').length;
    const el = document.getElementById('f-q') as HTMLInputElement;
    el.value = 'netflix';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const after = document.querySelectorAll('#reg-rows > *').length;
    return { before, after, FILTq: AV.FILT ? AV.FILT.q : 'sin FILT' };
  });

  // 2 · el brush de densidad, en crudo
  const brush = await page.evaluate(() => {
    const AV = (window as any).AV;
    const dc = document.getElementById('stage-dens') as HTMLElement;
    const r = dc.getBoundingClientRect();
    const mk = (t: string, x: number) => new PointerEvent(t, { clientX: x, clientY: r.top + r.height / 2, bubbles: true, pointerId: 1, isPrimary: true });
    dc.dispatchEvent(mk('pointerdown', r.left + r.width * 0.35));
    dc.dispatchEvent(mk('pointermove', r.left + r.width * 0.6));
    dc.dispatchEvent(mk('pointerup', r.left + r.width * 0.6));
    return { from: AV.DENS ? AV.DENS.from : 'sin DENS', to: AV.DENS ? AV.DENS.to : 'sin DENS' };
  });

  console.log('\n' + JSON.stringify({ errors, bound, filtro, brush }, null, 2));
});
