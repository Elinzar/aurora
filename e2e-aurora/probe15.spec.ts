import { test } from '@playwright/test';

/* Una sola pregunta: ¿de dónde sale el tamaño con el que se está dibujando el
   nombre de la categoría? Imprime la cadena completa — el módulo del anillo, el
   valor que realmente llegó a la variable CSS, y el tamaño computado — porque
   la relación entre ellos está rota y hay que saber en cuál de los dos. */
test('probe: la escala del readout', async ({ page }) => {
  for (const [label, w, h] of [['escritorio 1440', 1440, 900], ['tablet 1024', 1024, 1366]] as [string, number, number][]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.TX, null, { timeout: 30_000 });
    await page.waitForTimeout(900);
    await page.locator('#stage-rings').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
    const m = await page.evaluate(() => {
      const AV = (window as any).AV;
      const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
      const core = document.getElementById('rings-core') as HTMLElement;
      const g = AV.ringGeom({ width: cv.clientWidth, height: cv.clientHeight });
      const n = core.querySelector('.ring-core__n') as HTMLElement | null;
      const s = core.querySelector('.ring-core__s') as HTMLElement | null;
      return {
        cw: cv.clientWidth, ch: cv.clientHeight,
        R: g.R, rstep: g.rstep, step: g.step, textW: g.textW,
        cssRstep: core.style.getPropertyValue('--rstep'),
        name: n ? parseFloat(getComputedStyle(n).fontSize) : 0,
        nameVar: n ? getComputedStyle(n).fontSize : '',
        sub: s ? parseFloat(getComputedStyle(s).fontSize) : 0,
        boxH: core.getBoundingClientRect().height,
        family: n ? getComputedStyle(n).fontFamily.slice(0, 40) : '',
      };
    });
    console.log('RSCALE ' + label + ' ' + JSON.stringify(m) +
      ' ratio=' + (m.name / m.step).toFixed(3) + ' name/rstep=' + (m.name / m.rstep).toFixed(3));
  }
});