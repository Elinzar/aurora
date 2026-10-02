import { test } from '@playwright/test';

/* Por qué el puntero no llega al anillo a 820. Imprime, no afirma: pide qué
   elemento está ENCIMA del punto donde se quiso apuntar, que es la única forma
   de distinguir "el manejador no corrió" de "el manejador corrió y otra cosa
   se comió el evento". */
test('probe: qué tapa el anillo a 820', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.TX, null, { timeout: 30_000 });
  await page.waitForTimeout(1200);
  await page.locator('#stage-rings').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1200);

  const g = await page.evaluate(() => {
    const AV = (window as any).AV;
    const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
    const r = cv.getBoundingClientRect();
    const gg = AV.ringGeom({ width: r.width, height: r.height });
    const i = 3;
    const x = r.left + gg.cx + (gg.R - i * gg.step), y = r.top + gg.cy;
    const top = document.elementFromPoint(x, y);
    return {
      canvas: { w: cv.clientWidth, h: cv.clientHeight, rect: { l: +r.left.toFixed(1), t: +r.top.toFixed(1) } },
      R: +gg.R.toFixed(1), step: +gg.step.toFixed(1), cx: +gg.cx.toFixed(1),
      target: { x: +x.toFixed(1), y: +y.toFixed(1) },
      viewport: { w: window.innerWidth, h: window.innerHeight },
      topEl: top ? (top.id || top.className || top.tagName) : null,
      inCanvas: top === cv,
      consoleAttr: document.getElementById('shell')!.dataset.console || '(sin atributo)',
      consoleBox: (() => {
        const c = document.getElementById('console')!.getBoundingClientRect();
        return { l: +c.left.toFixed(1), w: +c.width.toFixed(1), t: +c.top.toFixed(1) };
      })(),
      btnPressed: document.getElementById('btn-console')!.getAttribute('aria-pressed'),
    };
  });
  console.log('BEFORE ' + JSON.stringify(g, null, 2));

  await page.mouse.move(g.target.x, g.target.y);
  await page.waitForTimeout(700);

  const after = await page.evaluate(() => {
    const core = document.getElementById('rings-core') as HTMLElement;
    return {
      text: (core.innerText || '').replace(/\s+/g, ' ').trim(),
      cursor: getComputedStyle(document.getElementById('stage-rings')!).cursor,
    };
  });
  console.log('AFTER ' + JSON.stringify(after));
});