import { test } from '@playwright/test';

/* Sonda de diagnóstico de las piezas que fallaron. Imprime; no afirma.
   npx playwright test -c playwright.aurora.config.ts probe.spec.ts */
test('probe · registro, palanca, anillos, insights, órbita, tour', async ({ page }) => {
  const errs: string[] = [];
  page.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await page.addInitScript(() => {
    try { localStorage.clear(); }
    catch { /* sin almacenamiento */ }
  });
  await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15000 });
  await page.waitForTimeout(900);

  const out = await page.evaluate(() => {
    const AV = (window as any).AV;
    const R: any = {};

    /* --- cuántos movimientos hay y qué nombres tienen --- */
    R.txns = AV.TX.txns.length;
    R.descSample = AV.TX.txns.slice(0, 6).map((t: any) => t.desc);
    R.cats = Array.from(new Set(AV.TX.txns.map((t: any) => t.cat))).slice(0, 12);
    R.hasNetflix = AV.TX.txns.some((t: any) => /netflix/i.test(t.desc));
    R.currencies = AV.TX.currencies;

    /* --- filas del registro y filtro --- */
    R.rowsAll = document.querySelectorAll('#reg-rows > *').length;
    R.rowClass = (document.querySelector('#reg-rows > *') || {}).className;
    R.rowAttrs = document.querySelector('#reg-rows > *')?.outerHTML?.slice(0, 200);

    /* --- la palanca --- */
    const lr = document.getElementById('lever-range') as HTMLInputElement;
    R.lever = { min: lr.min, max: lr.max, value: lr.value, type: lr.type };
    const vBefore = document.querySelector('#pulso-verdict .num')?.textContent;
    lr.value = '1000';
    lr.dispatchEvent(new Event('input', { bubbles: true }));
    R.leverAfterValue = lr.value;
    R.verdictBefore = vBefore;
    R.verdictAfter = document.querySelector('#pulso-verdict .num')?.textContent;
    R.verdictHTML = document.getElementById('pulso-verdict')?.innerHTML?.slice(0, 300);

    /* --- anillos --- */
    R.anCats = AV.AN.cats.map((c: any) => c.cat + ' ' + (c.share * 100).toFixed(1) + '%');
    const rc = document.getElementById('stage-rings') as HTMLCanvasElement;
    R.ringsSize = rc.width + 'x' + rc.height + ' client ' + rc.clientWidth + 'x' + rc.clientHeight;
    AV.redrawAll();
    const gl = rc.getContext('webgl2');
    if (gl) {
      const b = new Uint8Array(rc.width * rc.height * 4);
      gl.readPixels(0, 0, rc.width, rc.height, gl.RGBA, gl.UNSIGNED_BYTE, b);
      let lit = 0, maxv = 0;
      for (let i = 0; i < b.length; i += 4) { const v = (b[i] + b[i + 1] + b[i + 2]) / 3; if (v > 4) lit++; if (v > maxv) maxv = v; }
      R.ringsLit = lit + '/' + (rc.width * rc.height) + ' max=' + maxv;
    }

    /* --- insights --- */
    R.insN = document.querySelectorAll('#ins-list [data-ins]').length;
    const first = document.querySelector('#ins-list [data-ins]') as HTMLElement;
    R.insFirstAttrs = first?.dataset ? JSON.stringify(first.dataset) : '(nada)';
    if (first) {
      first.click();
      R.insSpotLive = AV.Spot.live;
      R.insSpotTargets = (AV.Spot.steps[AV.Spot.index] || { targets: [] }).targets;
      R.insHalo = AV.Halo.active();
    }

    /* --- órbita --- */
    R.recN = AV.REC.length;
    R.recRows = document.querySelectorAll('#orbita-list [id^="rec-"]').length;
    R.orbitaListHTML = document.getElementById('orbita-list')?.innerHTML?.slice(0, 260);

    /* --- el recorrido --- */
    AV.Spot.stop();
    AV.answer('recorremé la app');
    R.tourSteps = AV.Spot.steps.map((s: any) => (s.view || '?') + ':' + (s.targets || []).join('+'));
    return R;
  });

  console.log('\n=== DIAGNÓSTICO ===');
  for (const k of Object.keys(out)) console.log(k.padEnd(16), JSON.stringify(out[k]));
  console.log('\n=== ERRORES ===\n' + (errs.length ? errs.join('\n') : '(ninguno)'));
  console.log('');
});
