import { expect, test } from '@playwright/test';
const origin = process.env.AV_CHATGPT_HOST_URL || '';
test('the self-contained Deno app returns a live ChatGPT answer', async ({ page }) => {
  test.skip(!origin, 'Set AV_CHATGPT_HOST_URL to a running, signed-in Aurora Deno app.');
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(origin).hostname);
  await page.goto(new URL('/index.html', origin).href);
  await page.waitForFunction(() => (window as any).AV?.sdk);
  const result = await page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    sdk.configure({ provider:'chatgpt' }, { persist:false });
    let streamed = false;
    const result = await sdk.ask('Respondé brevemente: ¿qué hace esta aplicación?', { onText:(_text: string, event: any) => { if(!event.done) streamed = true; } });
    return { ...result, streamed };
  });
  expect(result.ok, result.reason_es || result.reason).toBe(true);
  expect(result.streamed).toBe(true);
  expect(result.text.length).toBeGreaterThan(0);
});
