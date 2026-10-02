import { test } from '@playwright/test';

/* Sonda: mide la caja real del disco de concentración y la caja real del
   bloque de texto, en CSS px. Imprime, no afirma: sirve para elegir tamaños
   con números en lugar de a ojo. */
test('probe: geometría del disco y del readout', async ({ page }) => {
  await page.goto('/index.html');
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.TX, null, { timeout: 30_000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window as any).AV.go('orbita'));
  await page.waitForTimeout(2500);

  const m = await page.evaluate(() => {
    const AV = (window as any).AV;
    const cv = document.querySelector('#stage-rings') as HTMLCanvasElement;
    const core = document.querySelector('.ring-core') as HTMLElement;
    const cs = getComputedStyle(core);
    const q = (sel: string) => {
      const el = document.querySelector(sel) as HTMLElement;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), top: +r.top.toFixed(1) };
    };
    const sizes: Record<string, string> = {};
    for (const k of ['k', 'n', 'v', 's']) {
      const el = core.querySelector('.ring-core__' + k) as HTMLElement;
      if (el) sizes[k] = getComputedStyle(el).fontSize;
    }
    return {
      dpr: window.devicePixelRatio,
      canvasBox: { w: cv.clientWidth, h: cv.clientHeight },
      geom: AV.ringGeom ? AV.ringGeom({ width: cv.clientWidth, height: cv.clientHeight }) : null,
      coreBox: core ? { w: +core.getBoundingClientRect().width.toFixed(1), h: +core.getBoundingClientRect().height.toFixed(1) } : null,
      coreWidthStyle: cs.width,
      sizes,
      rows: { n: q('.ring-core__n'), v: q('.ring-core__v'), s: q('.ring-core__s'), k: q('.ring-core__k') },
      text: (core.textContent || '').replace(/\s+/g, ' ').trim(),
    };
  });
  console.log('PROBE ' + JSON.stringify(m, null, 2));
});