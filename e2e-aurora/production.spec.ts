import { expect, test } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';

const PORT = process.env.AV_PORT || '4321';
const URL_ = 'http://127.0.0.1:' + PORT + '/index.html';

test('production first boot opens an empty intake without demo rows or controls', async ({ page }) => {
  await mockChatGPT(page);
  await page.route('**/api/app-mode', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify({ mode:'production' }),
  }));
  await page.goto(URL_);
  await page.waitForFunction(() => {
    const w = window as any;
    return document.documentElement.dataset.appMode === 'production' &&
      !!w.AV?.TX && document.getElementById('view-pulso')?.dataset.active === 'true';
  }, null, { timeout:25000 });

  await expect(page.locator('#btn-demo')).toHaveCount(0);
  const state = await page.evaluate(() => {
    const tx = (window as any).AV.TX;
    return { rows:tx.txns.length, loaded:tx.loaded, demo:tx.demo, source:tx.source };
  });
  expect(state).toEqual({ rows:0, loaded:false, demo:false, source:'' });
});
