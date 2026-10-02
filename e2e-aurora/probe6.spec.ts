import { test } from '@playwright/test';

/** Reproduce el mismo tick exacto en que el agente responde. */
const URL_APP = 'http://localhost:4321/index.html';

test('probe · el tick exacto', async ({ page }) => {
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.removeItem('av.v1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 20000 });
  await page.waitForTimeout(1800);

  const r = await page.evaluate(() => {
    const AV = (window as any).AV;
    const out: any = {};
    // 1 · qué resuelve el resolvedor, sin tocar nada
    out.places = AV.registry ? 'has-registry' : 'no-registry';
    // 2 · qué devuelve Spot.start con intake, con el cajón CERRADO
    out.closedStart = AV.Spot.start({ targets: ['umbral-drop'], alt: ['btn-replace', 'umbral-readout'], label: 'x' });
    AV.Spot.stop();
    // 3 · abrir el cajón y resolver en el MISMO tick, que es lo que hace answer()
    const d = document.getElementById('intake') as HTMLElement;
    d.dataset.open = 'true';
    const boxOfLike = (id: string) => {
      const el = document.getElementById(id);
      if (!el) return 'missing';
      const cs = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      return `vis=${cs.visibility} disp=${cs.display} ${Math.round(b.width)}x${Math.round(b.height)}`;
    };
    out.sameTick = {
      drop: boxOfLike('umbral-drop'),
      replace: boxOfLike('btn-replace'),
      readout: boxOfLike('umbral-readout'),
    };
    out.startAfterOpen = AV.Spot.start({ targets: ['umbral-drop'], alt: ['btn-replace', 'umbral-readout'], label: 'x' });
    AV.Spot.stop();
    return out;
  });
  console.log('\n' + JSON.stringify(r, null, 2));
});
