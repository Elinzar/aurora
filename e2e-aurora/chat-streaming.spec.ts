import { expect, test } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';
async function boot(page: any){
  await mockChatGPT(page);
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    (window as any).fetch = (input: any, init: any) => {
      if(String(input) !== '/api/openai/responses') return original(input, init);
      (window as any).requestedModel = JSON.parse(init.body).model;
      (window as any).requestSignal = init.signal;
      return Promise.resolve(new Response(new ReadableStream({ start(controller){
        (window as any).testStream = controller;
        init.signal.addEventListener('abort', () => controller.error(new DOMException('The operation was aborted.', 'AbortError')), { once:true });
      } }), { headers:{ 'content-type':'text/event-stream' } }));
    };
    (window as any).emitEvent = (event: any) => (window as any).testStream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
  });
  await page.goto('http://localhost:4321/index.html');
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');
  await page.fill('#ask-in', 'mi pregunta');
  await page.click('#ask button[type=submit]');
  await page.waitForFunction(() => !!(window as any).testStream);
}
test('text is visible before completion, speakers differ, and Pretext sizes the user message', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => (window as any).requestedModel)).toBe('gpt-5.6-luna');
  await page.evaluate(() => (window as any).emitEvent({ type:'response.output_text.delta', delta:'Estoy leyendo' }));
  const live = page.locator('.msg--streaming');
  await expect(live.locator('.msg__b')).toHaveText('Estoy leyendo');
  await expect(live).toHaveAttribute('aria-busy', 'true');
  await expect(live.locator('.msg__t')).toHaveText('Aurora');
  const user = page.locator('.msg--u').last();
  await expect(user.locator('.msg__t')).toHaveText('Tu');
  await expect(user).toHaveAttribute('data-text-layout', 'pretext');
  expect(await user.evaluate(node => getComputedStyle(node).alignSelf)).toBe('flex-end');
  expect(await live.evaluate(node => getComputedStyle(node).alignSelf)).toBe('flex-start');
  expect(await user.evaluate(node => getComputedStyle(node).borderRadius)).toBe('0px');
  await page.evaluate(() => {
    const w = window as any;
    w.emitEvent({ type:'response.output_text.delta', delta:' tu pregunta.' });
    w.emitEvent({ type:'response.output_item.done', output_index:0, item:{ type:'message', content:[{ type:'output_text', text:'Estoy leyendo tu pregunta.' }] } });
    w.emitEvent({ type:'response.completed', response:{ output:[] } });
    w.testStream.close();
  });
  await expect(page.locator('.msg--streaming')).toHaveCount(0);
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Estoy leyendo tu pregunta.' })).toHaveCount(1);
  await expect(page.locator('.msg--a').filter({ hasText:'Estoy leyendo tu pregunta.' })).toHaveAttribute('aria-busy', 'false');
});
test('interrupted text stays visible and is marked as incomplete', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as any).emitEvent({ type:'response.output_text.delta', delta:'Respuesta parcial' }));
  await expect(page.locator('.msg--streaming .msg__b')).toHaveText('Respuesta parcial');
  await page.evaluate(() => { (window as any).emitEvent({ type:'response.failed', response:{ error:{ code:'test_failure' } } }); (window as any).testStream.close(); });
  await expect(page.locator('.msg--interrupted .msg__b')).toHaveText('Respuesta parcial');
  await expect(page.locator('.msg--interrupted')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.msg--streaming')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).AV.sdk.memory())).toEqual([]);
});
test('the Stop button aborts the active response request and preserves its partial answer', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as any).emitEvent({ type:'response.output_text.delta', delta:'Respuesta que se detiene' }));
  await expect(page.locator('.msg--streaming .msg__b')).toHaveText('Respuesta que se detiene');
  await page.click('#ask-send');
  await expect(page.locator('.msg--interrupted .msg__b')).toHaveText('Respuesta que se detiene');
  await expect(page.locator('.msg--sys').filter({ hasText:'Respuesta detenida.' })).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).requestSignal.aborted)).toBe(true);
});
test('Escape aborts the active response request while the chat is focused', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as any).emitEvent({ type:'response.output_text.delta', delta:'Corte con Escape' }));
  await expect(page.locator('.msg--streaming .msg__b')).toHaveText('Corte con Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('.msg--interrupted .msg__b')).toHaveText('Corte con Escape');
  expect(await page.evaluate(() => (window as any).requestSignal.aborted)).toBe(true);
});
test('conversation uses Aurora tokens and fits a narrow panel in both themes', async ({ page }) => {
  await mockChatGPT(page);
  await page.setViewportSize({ width:1100, height:760 });
  await page.goto('http://localhost:4321/index.html');
  await page.waitForFunction(() => (window as any).AV?.sdk);
  await expect(page.locator('#chat-home')).toBeVisible();
  await page.evaluate(async () => {
    const { push, say } = await import(String('/src/agent/places.js'));
    document.getElementById('chat-home')?.remove();
    document.getElementById('log')!.replaceChildren();
    push('msg--u', 'Vos', 'Quiero probar la interacción con la pantalla.');
    say('Puedo señalar un número, abrir una vista o cambiar un ajuste. ¿Qué querés probar?');
    push('msg--u', 'Vos', 'Elegí vos, lo que quieras probar.');
    push('msg--sys', 'Herramienta', 'set_setting · listo');
    say('Listo, cambié la pantalla al modo oscuro.');
  });
  await expect(page.locator('.msg--u').first()).toHaveAttribute('data-text-layout', 'pretext');
  for(const theme of ['dark', 'light']){
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    const metrics = await page.evaluate(() => {
      const log = document.getElementById('log')!;
      const user = document.querySelector('.msg--u')!;
      const probe = document.createElement('div');
      probe.style.background = 'var(--surface)'; document.body.appendChild(probe);
      const surface = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { overflow:log.scrollWidth > log.clientWidth, user:getComputedStyle(user).backgroundColor, surface };
    });
    expect(metrics.overflow).toBe(false);
    expect(metrics.user).toBe(metrics.surface);
    await page.locator('#console').screenshot({ path:'/tmp/aurora-chat-' + theme + '.png' });
  }
});
test('a network burst reveals across frames and completion flushes the remaining text', async ({ page }) => {
  await page.emulateMedia({ reducedMotion:'no-preference' });
  await boot(page);
  const text = 'Esta respuesta llega en un solo bloque. '.repeat(30);
  const first = await page.evaluate(async text => {
    (window as any).emitEvent({ type:'response.output_text.delta', delta:text });
    while(!document.querySelector('.msg--streaming .msg__b')?.textContent) await new Promise(requestAnimationFrame);
    const body = document.querySelector('.msg--streaming .msg__b')!;
    return { length:body.textContent!.length, fragments:body.querySelectorAll('.msg__reveal').length, cursor:getComputedStyle(body, '::after').animationName, letter:body.querySelector('.msg__reveal')!.textContent, transform:getComputedStyle(body.querySelector('.msg__reveal')!).transform };
  }, text);
  expect(first.length).toBeGreaterThan(0);
  expect(first.length).toBeLessThan(text.length);
  expect(first.fragments).toBeGreaterThan(0);
  expect(first.cursor).toBe('msg-cursor');
  expect(first.letter).toBe('E');
  expect(first.transform).not.toBe('none');
  await page.evaluate(text => {
    const w = window as any;
    w.emitEvent({ type:'response.output_item.done', output_index:0, item:{ type:'message', content:[{ type:'output_text', text }] } });
    w.emitEvent({ type:'response.completed', response:{ output:[] } });
    w.testStream.close();
  }, text);
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:text })).toHaveCount(1);
  await expect(page.locator('.msg--streaming')).toHaveCount(0);
});
test('reduced motion displays the whole incoming chunk', async ({ page }) => {
  await page.emulateMedia({ reducedMotion:'reduce' });
  await boot(page);
  const text = 'Respuesta sin animación. '.repeat(30);
  const first = await page.evaluate(async text => {
    (window as any).emitEvent({ type:'response.output_text.delta', delta:text });
    while(!document.querySelector('.msg--streaming .msg__b')?.textContent) await new Promise(requestAnimationFrame);
    return document.querySelector('.msg--streaming .msg__b')!.textContent;
  }, text);
  expect(first).toBe(text);
  await expect(page.locator('.msg__reveal')).toHaveCount(0);
  expect(await page.locator('.msg--streaming .msg__b').evaluate(body => getComputedStyle(body, '::after').animationName)).toBe('none');
});

test('folding during work preserves a moving ring and idle animates it away', async ({ page }) => {
  await page.emulateMedia({ reducedMotion:'no-preference' });
  await boot(page);
  await page.click('#btn-min-console');
  const dock = page.locator('#console-dock');
  await expect(dock).toHaveAttribute('data-busy', 'true');
  const path = dock.locator('svg');
  const start = await path.evaluate(node => getComputedStyle(node).transform);
  await page.waitForTimeout(100);
  expect(await path.evaluate(node => getComputedStyle(node).transform)).not.toBe(start);
  await page.evaluate(() => {
    const w = window as any;
    w.emitEvent({ type:'response.output_item.done', output_index:0, item:{ type:'message', content:[{ type:'output_text', text:'Listo.' }] } });
    w.emitEvent({ type:'response.completed', response:{ output:[] } });
    w.testStream.close();
  });
  await expect(dock).toHaveAttribute('data-busy', 'false');
  const ring = dock.locator('.dockpill__indicator');
  expect(await ring.evaluate(node => getComputedStyle(node).transitionDuration)).not.toBe('0s');
  await expect(ring).toHaveCSS('opacity', '0');
  await expect(ring).toHaveCSS('width', '0px');
});

test('Markdown lists and open inline code render while the response is still streaming', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as any).emitEvent({ type:'response.output_text.delta', delta:'- `aurora.import_statement`\n- `aurora.inspect_ledger' }));
  const body = page.locator('.msg--streaming .msg__b');
  await expect(body.locator('ul li')).toHaveCount(2);
  await expect(body.locator('code').last()).toHaveText('aurora.inspect_ledger');
  await expect(body).not.toContainText('`');
  await page.evaluate(() => (window as any).emitEvent({ type:'response.output_text.delta', delta:'` — **Consultar movimientos**' }));
  await expect(body.locator('b')).toHaveText('Consultar movimientos');
  await expect(page.locator('.msg--streaming')).toHaveCount(1);
});
