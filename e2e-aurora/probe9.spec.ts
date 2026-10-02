import { test, expect } from '@playwright/test';

const URL_APP = 'http://localhost:4321/index.html';

test('probe9 · dónde queda el líder', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15_000 });
  await page.waitForTimeout(900);
  // el mismo preámbulo que el test 4.8
  await page.locator('#stage-rings').scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);

  const out = await page.evaluate(() => {
    const AV = (window as any).AV;
    AV.redrawAll();
    const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
    const core = document.getElementById('rings-core') as HTMLElement;
    const cr = cv.getBoundingClientRect(), kr = core.getBoundingClientRect();
    const g = AV.ringGeom({ width: cr.width, height: cr.height });
    const gl = cv.getContext('webgl2')!;
    const b = new Uint8Array(cv.width * cv.height * 4);
    gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, b);
    const lit = (px: number, py: number) => {
      const i = (py * cv.width + px) * 4;
      return (b[i] + b[i + 1] + b[i + 2]) / 3 > 6;
    };
    const dpr = cv.width / cv.clientWidth;
    const x0 = Math.max(0, Math.round((kr.right - cr.left + 3) * dpr));
    const x1 = Math.round((g.cx - g.R - 2) * dpr);
    const y0 = Math.round(cv.height * 0.82), y1 = Math.round(cv.height * 0.18);
    let band = 0, anyLit = 0;
    const inBand: number[] = [];
    for (let py = 0; py < cv.height; py++) {
      for (let px = 0; px < cv.width; px++) {
        if (!lit(px, py)) continue;
        anyLit++;
        if (py >= y0 && py < y1 && px >= x0 && px < x1) {
          band++;
          if (!inBand.includes(px)) inBand.push(px);
        }
      }
    }
    /* la fila donde vive la corrida horizontal, en CSS px desde arriba */
    const midRow = cv.height - Math.round(g.cy * dpr);
    const runRow: number[] = [];
    for (let px = 0; px < cv.width; px++) if (lit(px, midRow)) runRow.push(px);
    return {
      band, anyLit, x0, x1, y0, y1, dpr,
      inBandFirst: inBand[0], inBandLast: inBand[inBand.length - 1], inBandN: inBand.length,
      midRow, runRowFirst: runRow[0], runRowLast: runRow[runRow.length - 1], runRowN: runRow.length,
      donutLeft: g.cx - g.R, coreRightRel: kr.right - cr.left, g,
    };
  });
  console.log(JSON.stringify(out));
  console.log(`ERRORS ${JSON.stringify(errors)}`);
  expect(errors).toEqual([]);
});