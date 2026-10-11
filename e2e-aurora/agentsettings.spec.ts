import { expect, test } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';

test('ChatGPT is the only connection path', async ({ page }) => {
  const errors:string[] = [], otherRequests:string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if(r.url().includes('openrouter')) otherRequests.push(r.url()); });
  await page.addInitScript(() => localStorage.setItem('av.agent', JSON.stringify({ provider:'openrouter', openrouterKey:'legacy-secret', model:'old-model' })));
  await mockChatGPT(page, false);
  await page.goto('http://localhost:4321/index.html');
  await page.click('#btn-settings');
  await expect(page.locator('#set-chatgpt-block')).toBeVisible();
  await expect(page.locator('#set-agent')).not.toContainText('OpenRouter');
  await expect(page.locator('#set-or-key, #set-or-model, #set-openrouter-block')).toHaveCount(0);
  await expect(page.locator('#set-chatgpt')).toContainText('Continuar con ChatGPT');
  expect(await page.evaluate(() => (window as any).AV.sdk.provider('openrouter'))).toBeNull();
  const saved = await page.evaluate(() => localStorage.getItem('av.agent'));
  expect(saved).not.toContain('legacy-secret');
  expect(otherRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('connected account exposes sign-out and the AI permission it was granted', async ({ page }) => {
  await mockChatGPT(page);
  await page.goto('http://localhost:4321/index.html');
  await page.click('#btn-settings');
  await expect(page.locator('#set-signout')).toBeVisible();
  await expect(page.locator('#set-chatgpt-block')).toContainText('test@example.com');
  await expect(page.locator('#set-chatgpt-new')).toBeVisible();
  /* El permiso de uso de la IA no se apaga desde acá: se pide al conectar y se
     muestra como un hecho. Un interruptor que lo bajara dejaría la app sin
     ninguna función de IA, que es justo lo que el producto no puede tener. */
  await expect(page.locator('#settings [data-plan]')).toHaveCount(0);
  await expect(page.locator('#set-chatgpt-plan')).toHaveCount(0);
  await expect(page.locator('#set-chatgpt-block')).toContainText('Permisos otorgados');
  await expect(page.locator('#set-chatgpt-block')).toContainText('chatgpt.tokens.use.direct');
  const groups = await page.locator('#set-body > .sgroup .micro').allTextContents();
  expect(groups[0]).toBe('Conexión');
});
