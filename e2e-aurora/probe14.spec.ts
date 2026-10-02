import { test } from '@playwright/test';

/* Una captura por ratio, sólo de la caja de concentración. Sirve para mirar lo
   que miden las sondas: una tabla de números dice si el texto se solapa, no si
   el conjunto se ve bien. */
const RATIOS: [string, number, number][] = [
  ['tablet-820', 820, 1180],
  ['tablet-1024', 1024, 1366],
  ['laptop-1280', 1280, 800],
];

test('probe: la concentración en tablet', async ({ page }) => {
  for (const [label, w, h] of RATIOS) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.TX, null, { timeout: 30_000 });
    await page.waitForTimeout(1000);
    await page.locator('#stage-rings').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1800);
    const panel = page.locator('#pulso-rings');
    await panel.screenshot({ path: 'capturas/ratio-' + label + '.png' });
    console.log('SHOT ratio-' + label + '.png');
  }
});