import { expect, test } from '@playwright/test';
import { mockChatGPT, responseText, streamResponse } from './chatgpt-fixture';

const APP = 'http://localhost:4321/index.html';
const RESPONSES = '**/api/openai/responses';

async function boot(page: any){
  await mockChatGPT(page);
  await page.addInitScript(() => {
    localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'gpt-5.6-luna' }));
  });
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');
}

async function answerWith(page: any, answer: string){
  await page.route(RESPONSES, route => route.fulfill({
    status:200,
    contentType:'text/event-stream',
    body:streamResponse(responseText(answer))
  }));
}

test('thinking appears before session refresh or model network work starts', async ({ page }) => {
  await boot(page);
  let releaseLive!: () => void;
  let reportLive!: () => void;
  const liveRequest = new Promise<void>(resolve => { reportLive = resolve; });
  const liveGate = new Promise<void>(resolve => { releaseLive = resolve; });
  let responseRequests = 0;
  page.on('request', request => { if(request.url().endsWith('/api/openai/responses')) responseRequests++; });
  await page.route('**/api/bridge/chatgpt_live', async route => {
    reportLive();
    await liveGate;
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ok:true, auth:{
      authenticated:true, saved_at:Date.now(), expires_at:Date.now()+3600_000, expires_in:3600,
      scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      usePlan:true, account:{ email:'test@example.com' }
    } }) });
  });
  await answerWith(page, 'Ya terminé.');
  await page.fill('#ask-in', 'Leé esto');
  await page.click('#ask button[type=submit]');
  await liveRequest;
  await expect(page.locator('.msg--thinking .thinking-label')).toHaveText('Pensando');
  expect(responseRequests).toBe(0);
  releaseLive();
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Ya terminé.' })).toHaveCount(1);
});

test('the welcome replaces demo chat, fades as soon as the person types, and resumes encrypted history', async ({ page }) => {
  await boot(page);
  const welcome = page.locator('#chat-home');
  await expect(welcome).toBeVisible();
  await expect(welcome).toContainText('Tu espacio de lectura');
  await expect(welcome).not.toContainText('¿En qué gasté más?');
  await expect(page.locator('#log .msg')).toHaveCount(0);

  await page.fill('#ask-in', '¿Cómo quedó mi lectura?');
  await expect(welcome).toHaveAttribute('data-leaving', 'true');
  await expect(welcome).toHaveAttribute('inert', '');
  await expect(welcome).toHaveCount(0);

  await answerWith(page, 'Quedó **clara** y ordenada.');
  await page.click('#ask button[type=submit]');
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Quedó clara y ordenada.' })).toHaveCount(1);
  await page.waitForFunction(() => localStorage.getItem('av.vault.chats')?.startsWith('av1.') === true);
  const stored = await page.evaluate(() => localStorage.getItem('av.vault.chats'));
  expect(stored).not.toContain('¿Cómo quedó mi lectura?');

  await page.reload();
  await expect(page.locator('#chat-home')).toBeVisible();
  const history = page.locator('.chat-history').filter({ hasText:'¿Cómo quedó mi lectura?' });
  await expect(history).toHaveCount(1);
  await history.click();
  await expect(page.locator('.msg--u .msg__b').filter({ hasText:'¿Cómo quedó mi lectura?' })).toHaveCount(1);
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Quedó clara y ordenada.' })).toHaveCount(1);
  await expect(page.locator('.msg--a .msg__b b')).toHaveText('clara');
  expect(await page.evaluate(() => (window as any).AV.sdk.memory().map((row: any) => row.role))).toEqual(['user', 'assistant']);
});

test('the model picker starts at GPT-5.6 Luna, searches listed models, and accepts a custom ID', async ({ page }) => {
  await mockChatGPT(page);
  await page.route('**/api/openai/models', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ models:[
    { slug:'gpt-5.6-luna', display_name:'GPT-5.6 Luna', visibility:'list' },
    { slug:'gpt-5.6-mini', display_name:'GPT-5.6 Mini', visibility:'list' },
    { slug:'hidden-preview', display_name:'Preview', visibility:'hidden' }
  ] }) }));
  await page.addInitScript(() => localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'' })));
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');
  await page.click('#btn-settings');
  const input = page.locator('#set-model');
  await expect(input).toHaveValue('gpt-5.6-luna');
  await page.click('#model-toggle');
  await expect(page.locator('#model-options [data-model="gpt-5.6-luna"]')).toBeVisible();
  await input.fill('mini');
  await expect(page.locator('#model-options [data-model="gpt-5.6-mini"]')).toBeVisible();
  await expect(page.locator('#model-options [data-model="hidden-preview"]')).toHaveCount(0);
  await page.locator('#model-options [data-model="gpt-5.6-mini"]').click();
  await expect.poll(() => page.evaluate(() => (window as any).AV.sdk.config().model)).toBe('gpt-5.6-mini');

  await input.fill('team/private-model-v2');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).AV.sdk.config().model)).toBe('team/private-model-v2');
});

test('a custom chat name is saved through settings and rendered as text', async ({ page }) => {
  await boot(page);
  await page.click('#btn-settings');
  const name = page.getByLabel(/nombre/i);
  await expect(name).toBeVisible();
  const unsafeName = '<img src=x onerror=alert(1)>';
  await name.fill(unsafeName);
  await name.press('Tab');
  await page.click('#set-close');

  await answerWith(page, 'Listo.');
  await page.fill('#ask-in', 'Probá el nombre');
  await page.click('#ask button[type=submit]');
  const user = page.locator('.msg--u').last();
  await expect(user.locator('.msg__t')).toHaveText(unsafeName);
  await expect(user.locator('img')).toHaveCount(0);
  await expect(user.locator('.msg__b')).toHaveText('Probá el nombre');
});

test('OpenAI account name defaults the settings field and speaker while custom names take precedence', async ({ page }) => {
  await mockChatGPT(page);
  await page.route('**/api/bridge/chatgpt_*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ok:true, auth:{ authenticated:true, usePlan:true, scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', account:{ email:'account@example.com', name:'Nombre OpenAI' } } }) }));
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');
  await expect(page.locator('#chat-home')).toBeVisible();
  await page.click('#btn-settings');
  await expect(page.getByLabel('Tu nombre', { exact:true })).toHaveValue('Nombre OpenAI');
  await page.click('#set-close');
  await answerWith(page, 'Listo.');
  await page.fill('#ask-in', 'Probá la cuenta'); await page.click('#ask-send');
  await expect(page.locator('.msg--u .msg__t').last()).toHaveText('Nombre OpenAI');
  await expect(page.getByRole('button', { name:'Enviar', exact:true })).toBeVisible();
  await page.click('#btn-settings');
  const field = page.getByLabel('Tu nombre', { exact:true });
  await field.fill('Nombre elegido'); await field.press('Tab');
  await expect(page.locator('.msg--u .msg__t').last()).toHaveText('Nombre elegido');
  await field.fill(''); await field.press('Tab');
  await expect(page.locator('.msg--u .msg__t').last()).toHaveText('Nombre OpenAI');
});
