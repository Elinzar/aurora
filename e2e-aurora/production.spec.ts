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

test('production ignores a saved development demo instead of restoring it as user data', async ({ page }) => {
  await mockChatGPT(page);
  let mode='development';
  await page.route('**/api/app-mode',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({mode})}));
  await page.goto(URL_);
  await page.evaluate(()=>(window as any).AV.ready);
  await page.waitForFunction(()=>localStorage.getItem('av.vault.extract')?.startsWith('av1.'));
  expect(await page.evaluate(()=>(window as any).AV.TX.demo)).toBe(true);
  mode='production';
  await page.reload();
  await page.evaluate(()=>(window as any).AV.ready);
  expect(await page.evaluate(()=>({rows:(window as any).AV.TX.txns.length,demo:(window as any).AV.TX.demo,loaded:(window as any).AV.TX.loaded}))).toEqual({rows:0,demo:false,loaded:false});
  await expect(page.locator('#btn-demo')).toHaveCount(0);
});

test('clean development disables all demo data and controls while retaining development mode',async({page})=>{
 await mockChatGPT(page);
 await page.route('**/api/app-mode',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({mode:'development',demoEnabled:false})}));
 await page.goto(URL_);await page.evaluate(()=>(window as any).AV.ready);
 expect(await page.evaluate(()=>({mode:document.documentElement.dataset.appMode,rows:(window as any).AV.TX.txns.length,loaded:(window as any).AV.TX.loaded}))).toEqual({mode:'development',rows:0,loaded:false});
 await expect(page.locator('#btn-demo')).toHaveCount(0);
});
