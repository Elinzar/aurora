import { test, expect } from '@playwright/test';

const URL_APP = 'http://localhost:4321/index.html';

/* Mide el bloque de texto contra el anillo: no se trata de que "se vea más
   grande" sino de que la relación de tamaño con el disco sea la misma en
   cualquier estado, y de que ningún renglón se parta a la mitad. */
test('probe10 · equilibrio tipográfico del readout', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15_000 });
  await page.waitForTimeout(900);
  await page.locator('#stage-rings').scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);

  const measure = async () => page.evaluate(() => {
    const core = document.getElementById('rings-core') as HTMLElement;
    const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
    const cr = cv.getBoundingClientRect();
    const px = (sel: string) => {
      const e = core.querySelector(sel) as HTMLElement | null;
      if (!e) return null;
      const cs = getComputedStyle(e);
      return {
        fs: Math.round(parseFloat(cs.fontSize) * 10) / 10,
        lines: e.getClientRects().length,
        w: Math.round(e.getBoundingClientRect().width),
        text: (e.textContent || '').trim(),
      };
    };
    return {
      k: px('.ring-core__k'), n: px('.ring-core__n'),
      v: px('.ring-core__v'), s: px('.ring-core__s'),
      blockH: Math.round(core.getBoundingClientRect().height),
      colW: Math.round(core.getBoundingClientRect().width),
      canvasH: Math.round(cr.height),
    };
  });

  const idle = await measure();

  /* hover real sobre el tercer anillo: el estado que cambia la jerarquía */
  const geo = await page.evaluate(() => {
    const AV = (window as any).AV;
    const r = (document.getElementById('stage-rings') as HTMLCanvasElement).getBoundingClientRect();
    const g = AV.ringGeom({ width: r.width, height: r.height });
    return { left: r.left, top: r.top, g };
  });
  await page.mouse.move(geo.left + geo.g.cx - (geo.g.R - 2 * geo.g.step), geo.top + geo.g.cy);
  await page.waitForTimeout(500);
  const hov = await measure();

  const TH = geo.g.TH;
  console.log(JSON.stringify({
    idle, hov, TH,
    nameOverStroke: idle.n ? +(idle.n.fs / TH).toFixed(2) : null,
    subOverStroke: idle.s ? +(idle.s.fs / TH).toFixed(2) : null,
    idleFits: idle.blockH <= idle.canvasH,
  }, null, 1));
  console.log(`ERRORS ${JSON.stringify(errors)}`);
  expect(errors).toEqual([]);
});
