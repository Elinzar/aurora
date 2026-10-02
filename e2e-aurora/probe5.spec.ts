import { test } from '@playwright/test';

/** Por qué un objetivo que existe no se puede señalar todavía. */
const URL_APP = 'http://localhost:4321/index.html';

test('probe · resolución dentro del cajón', async ({ page }) => {
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.removeItem('av.v1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 20000 });
  await page.waitForTimeout(1800);

  const r = await page.evaluate(() => {
    const snap = (id: string) => {
      const el = document.getElementById(id);
      if (!el) return { id, exists: false };
      const cs = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      return {
        id, exists: true,
        display: cs.display, visibility: cs.visibility,
        w: Math.round(b.width), h: Math.round(b.height),
        left: Math.round(b.left), right: Math.round(b.right),
        hidden: (el as HTMLElement).hidden,
      };
    };
    const before = ['umbral-drop', 'btn-replace', 'umbral-readout', 'intake-live', 'intake'].map(snap);
    document.getElementById('btn-extracto')!.click();
    const t0 = ['umbral-drop', 'btn-replace', 'umbral-readout', 'intake-live', 'intake'].map(snap);
    return { before, t0 };
  });

  console.log('\n=== antes de abrir ===');
  r.before.forEach(x => console.log(' ', JSON.stringify(x)));
  console.log('\n=== en el mismo tick tras openIntake() ===');
  r.t0.forEach(x => console.log(' ', JSON.stringify(x)));

  await page.waitForTimeout(700);
  const after = await page.evaluate(() => {
    const el = document.getElementById('btn-replace')!;
    const b = el.getBoundingClientRect();
    return { left: Math.round(b.left), right: Math.round(b.right), w: Math.round(b.width), vis: getComputedStyle(el).visibility };
  });
  console.log('\n=== 700ms después (ya asentado) ===', JSON.stringify(after));

  const started = await page.evaluate(() => {
    const ok = (window as any).AV.Spot.start({ targets: ['umbral-drop'], alt: ['btn-replace', 'umbral-readout'], label: 'x', intake: true });
    return { ok, live: (window as any).AV.Spot.live, steps: (window as any).AV.Spot.steps };
  });
  console.log('\n=== Spot.start({intake:true}) ===', JSON.stringify(started));
});
