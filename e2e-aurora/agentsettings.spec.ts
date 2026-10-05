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

test('connected account exposes sign-out and explicit plan permission', async ({ page }) => {
  await mockChatGPT(page);
  await page.goto('http://localhost:4321/index.html');
  await page.click('#btn-settings');
  await expect(page.locator('#set-signout')).toBeVisible();
  await expect(page.locator('#set-chatgpt-block')).toContainText('test@example.com');
  await expect(page.locator('[data-plan]')).toBeChecked();
  await expect(page.locator('#set-chatgpt-new')).toBeVisible();
  const groups = await page.locator('#set-body > .sgroup .micro').allTextContents();
  expect(groups[0]).toBe('Conexión');
});
