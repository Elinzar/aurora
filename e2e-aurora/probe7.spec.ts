import { test } from '@playwright/test';

/**
 * Mide el contraste REAL de los dos gráficos que el usuario llamó ilegibles.
 *
 * readPixels sobre el drawing buffer no sirve (el compositor ya lo limpió);
 * lo que sí sirve es copiar el canvas a un 2D en la MISMA tarea, sin ceder el
 * control al navegador, y leer los píxeles de ahí.
 */
const URL_APP = 'http://localhost:4321/index.html';

const boot = async (page: any) => {
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.removeItem('av.v1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!((window as any).AV && (window as any).AV.AN && (window as any).AV.AN.n > 0), null, { timeout: 20000 });
  await page.waitForTimeout(2200);
};

test('probe · histogramas de los gráficos', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as any).AV.go('orbita'));
  await page.waitForTimeout(1800);

  const out = await page.evaluate(() => {
    const AV = (window as any).AV;
    AV.redrawAll();

    const measure = (id: string) => {
      const cv = document.getElementById(id) as HTMLCanvasElement;
      const c = document.createElement('canvas');
      c.width = cv.width; c.height = cv.height;
      const x = c.getContext('2d')!;
      x.drawImage(cv, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      /* Relative luminance of the composited pixel over the canvas paint. */
      const lin = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
      const N = d.length / 4;
      const hist = new Array(8).fill(0);
      let sum = 0, max = 0;
      const bg = [0, 1, 2].reduce((a, i) => a + lin(d[i]) / 3, 0) || 1e-6;
      for (let i = 0; i < d.length; i += 4) {
        const L = (lin(d[i]) + lin(d[i + 1]) + lin(d[i + 2])) / 3;
        const r = (L + 0.05) / (bg + 0.05);
        if (r > max) max = r;
        sum += L;
        const b = Math.min(7, Math.floor(Math.log2(Math.max(1, r)) * 2));
        hist[b]++;
      }
      return {
        size: cv.width + 'x' + cv.height,
        meanLum: +(sum / N).toFixed(4),
        maxContrast: +max.toFixed(1),
        /* porcentaje de píxeles claramente por encima del fondo */
        lit: +(((hist[3] + hist[4] + hist[5] + hist[6] + hist[7]) / N) * 100).toFixed(1),
        faint: +(((hist[0] + hist[1] + hist[2]) / N) * 100).toFixed(1),
      };
    };

    const r: any = { trend: measure('stage-trend'), flow: measure('stage-pulso'), rings: measure('stage-rings') };
    /* Los datos que generan los dos gráficos, para no decidir por el ojo. */
    const an = AV.AN;
    r.data = {
      days: an.days,
      incDays: an.byDay.filter((d: any) => d.inc > 0).length,
      maxIn: Math.max(...an.byDay.map((d: any) => d.inc)),
      medIn: (() => { const v = an.byDay.map((d: any) => d.inc).filter((x: number) => x > 0).sort((a: number, b: number) => a - b); return v[Math.floor(v.length / 2)] || 0; })(),
      maxOut: Math.max(...an.byDay.map((d: any) => d.out)),
      medOut: (() => { const v = an.byDay.map((d: any) => d.out).filter((x: number) => x > 0).sort((a: number, b: number) => a - b); return v[Math.floor(v.length / 2)] || 0; })(),
      burn: Math.round(an.burn),
      daysOverBurn: an.byDay.filter((d: any) => d.out > an.burn).length,
    };
    return r;
  });

  console.log('\n' + JSON.stringify(out, null, 2));
});
