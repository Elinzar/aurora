import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT, responseCall, responseText, streamResponse } from './chatgpt-fixture';

/* ================================================================
   LA GUÍA VISUAL: EL BLOQUE, EL RITMO Y LA TRANSICIÓN
   ------------------------------------------------------------
   Todo lo que se mide acá salió de una queja concreta:

   · el ofrecimiento de señalar era un párrafo con un enlace chico abajo,
     y después el agente repetía lo mismo en otro mensaje;
   · con la intervención en automático no quedaba ningún botón para
     volver a ver la guía;
   · el ritmo entre paso y paso no daba tiempo a leer, ni en el modo
     pausado, porque la transición se comía la mitad del tiempo;
   · el avance manual saltaba sin animación.

   Cada afirmación se mide sobre la pantalla: la clase del botón, su
   etiqueta, cuántos mensajes hay en el registro, el índice del paso, y
   los rectángulos que el halo está dibujando en ese instante.
   ================================================================ */

const URL_APP = 'http://localhost:4321/index.html';
const RESPONSES = '**/api/openai/responses';

async function boot(page: Page){
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if(message.type() === 'error') errors.push('consola: ' + message.text()); });
  await page.goto(URL_APP, { waitUntil:'load' });
  await page.waitForFunction(() => Boolean((window as any).AV?.AN));
  await page.waitForTimeout(600);
  return errors;
}

/** La intervención en pantalla, por su control en Ajustes. */
async function setNavigation(page: Page, value: string){
  await page.evaluate(() => document.getElementById('btn-settings')!.click());
  await page.waitForTimeout(300);
  await page.locator(`#set-body [data-set="navigation"] button[data-v="${value}"]`).click();
  await page.evaluate(() => document.getElementById('set-close')!.click());
  await page.waitForTimeout(200);
}

/** Los bloques de guía del registro, con lo que se ve de cada uno. */
const guides = (page: Page) => page.evaluate(() =>
  Array.from(document.querySelectorAll('#log .guide')).map((node: any) => {
    const box = node.getBoundingClientRect();
    const act = node.querySelector('.guide__actx');
    return {
      label: (act?.textContent || '').trim(),
      accent: act ? getComputedStyle(act).color : '',
      text: (node.querySelector('.guide__tx')?.textContent || '').trim(),
      more: Array.from(node.querySelectorAll('.guide__more')).map((n: any) => n.textContent.trim()),
      shown: node.dataset.shown === 'true',
      empty: node.dataset.empty === 'true',
      h: Math.round(box.height),
      chamfer: getComputedStyle(node).clipPath.startsWith('polygon')
    };
  }));

test('G1 · el ofrecimiento de señalar es un botón del acento, con el mensaje adentro', async ({ page }) => {
  const errors = await boot(page);
  await page.evaluate(async () => {
    await (window as any).AV.sdk.tool('present_insight').run({ steps:[{
      ids:['pulso-rings'], message:'Acá están los anillos: cada uno es una categoría, del más pesado al más liviano.', label:'Los anillos'
    }] });
  });
  await page.waitForTimeout(300);

  const list = await guides(page);
  expect(list.length, 'no apareció ningún bloque de guía').toBe(1);
  expect(list[0].text).toContain('los anillos');
  expect(list[0].label, 'antes de mostrarse ofrece').toMatch(/mostrar en pantalla/i);
  expect(list[0].shown).toBe(false);
  expect(list[0].h, 'el bloque mide menos de 44px').toBeGreaterThanOrEqual(44);
  expect(list[0].chamfer, 'el bloque no tiene el chaflán del resto del producto').toBe(true);
  expect(list[0].accent, 'la etiqueta no está en el color del acento').toContain('0.83 0.152 84');

  /* Ni un enlace suelto ni un segundo mensaje: el bloque es el mensaje. */
  const links = await page.locator('#log .msg__act button.link[data-spot]').count();
  expect(links, 'el enlace viejo de señalar sigue existiendo').toBe(0);
  expect(await page.locator('#log .msg--a').count(), 'hay más de un mensaje del agente').toBe(1);
  expect(errors).toEqual([]);
});

test('G2 · un clic en el bloque enciende la guía y la etiqueta pasa a «Ver otra vez»', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    await (window as any).AV.sdk.tool('present_insight').run({ steps:[{
      ids:['pulso-lever'], message:'La palanca mueve el resultado del período.', label:'La palanca'
    }] });
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).AV.Spot.live), 'la guía arrancó sola en modo botón').toBe(false);

  await page.locator('#log .guide').last().click();
  await page.waitForTimeout(700);
  const afterClick = await page.evaluate(() => ({ live:(window as any).AV.Spot.live, targets:(window as any).AV.Spot.steps[0].targets }));
  expect(afterClick.live, 'el clic no encendió el halo').toBe(true);
  expect(afterClick.targets).toContain('pulso-lever');
  expect((await guides(page))[0].label, 'la etiqueta no cambió').toMatch(/ver otra vez/i);

  /* Y el mismo botón vuelve a correr la misma guía, desde el primer paso. */
  await page.evaluate(() => (window as any).AV.Spot.stop());
  await page.waitForTimeout(150);
  await page.locator('#log .guide').last().click();
  await page.waitForTimeout(700);
  const again = await page.evaluate(() => ({ live:(window as any).AV.Spot.live, index:(window as any).AV.Spot.index }));
  expect(again.live, 'el segundo clic no volvió a encender el halo').toBe(true);
  expect(again.index, 'no volvió al primer paso').toBe(0);
});

test('G3 · con la intervención en automático el bloque igual aparece, ya en «Ver otra vez»', async ({ page }) => {
  await boot(page);
  await setNavigation(page, 'auto');
  const result = await page.evaluate(async () => {
    const res = await (window as any).AV.sdk.tool('present_insight').run({ steps:[{
      ids:['pulso-stage'], message:'El flujo diario: arriba el saldo, abajo cada día que gastaste.', label:'El flujo'
    }] });
    await new Promise(resolve => setTimeout(resolve, 500));
    return { res, live:(window as any).AV.Spot.live };
  });
  expect(result.res.mode).toBe('auto');
  expect(result.live, 'en automático la guía tiene que estar encendida sin clic').toBe(true);
  const list = await guides(page);
  expect(list.length, 'en automático no hay botón para volver a verla').toBe(1);
  expect(list[0].shown).toBe(true);
  expect(list[0].label).toMatch(/ver otra vez/i);
  expect(list[0].text).toContain('flujo diario');
});

test('G4 · el texto final del modelo no agrega un segundo mensaje: entra en el bloque', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockChatGPT(page, true);
  await page.addInitScript(() => {
    localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'acme/mini' }));
  });
  let turn = 0;
  await page.route(RESPONSES, route => {
    turn++;
    route.fulfill({ status:200, contentType:'text/event-stream', body: turn === 1
      ? streamResponse(responseCall('present_insight', { steps:[{
          ids:['btn-attach'], message:'Acá: tocá el ícono del clip junto al campo de mensaje para adjuntar el extracto.', label:'El clip'
        }] }))
      : streamResponse(responseText('Te marqué el clip junto al campo de mensaje. Tocá para adjuntar.')) });
  });
  await page.goto(URL_APP, { waitUntil:'load' });
  await page.waitForFunction(() => Boolean((window as any).AV?.AN));
  await page.waitForTimeout(500);

  await page.fill('#ask-in', 'donde cargo extractos en la app?');
  await page.press('#ask-in', 'Enter');
  await page.waitForFunction(() => !document.querySelector('#log .msg--thinking'), null, { timeout: 30_000 });
  await page.waitForTimeout(400);

  const messages = await page.locator('#log .msg--a:not(.msg--sys)').count();
  expect(messages, 'el registro tiene el bloque y además el mismo texto repetido').toBe(1);
  const list = await guides(page);
  expect(list.length).toBe(1);
  expect(list[0].text, 'el bloque perdió su mensaje').toContain('clip');
  expect(list[0].more.length, 'el texto repetido se agregó igual').toBe(0);
  expect(errors).toEqual([]);
});

test('G5 · un texto final distinto se suma adentro del bloque, nunca como otro mensaje', async ({ page }) => {
  await mockChatGPT(page, true);
  await page.addInitScript(() => {
    localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'acme/mini' }));
  });
  let turn = 0;
  await page.route(RESPONSES, route => {
    turn++;
    route.fulfill({ status:200, contentType:'text/event-stream', body: turn === 1
      ? streamResponse(responseCall('present_insight', { steps:[{
          ids:['pulso-lever'], message:'La palanca mueve el resultado del período.', label:'La palanca'
        }] }))
      : streamResponse(responseText('También podés arrastrar la palanca con las flechas del teclado.')) });
  });
  await page.goto(URL_APP, { waitUntil:'load' });
  await page.waitForFunction(() => Boolean((window as any).AV?.AN));
  await page.waitForTimeout(500);
  await page.fill('#ask-in', '¿dónde está la palanca?');
  await page.press('#ask-in', 'Enter');
  await page.waitForFunction(() => !document.querySelector('#log .msg--thinking'), null, { timeout: 30_000 });
  await page.waitForTimeout(400);

  expect(await page.locator('#log .msg--a:not(.msg--sys)').count(), 'hay un mensaje de más').toBe(1);
  const list = await guides(page);
  expect(list[0].more.join(' '), 'el aporte nuevo se perdió').toMatch(/flechas del teclado/i);
  expect(list[0].text).toContain('palanca');
});

test('G6 · el agente no duda: si la persona busca algo, ofrece la guía', async ({ page }) => {
  await boot(page);
  const preguntas = [
    'donde cargo extractos en la app?',
    'no encuentro el clip',
    'estoy perdido',
    'no sé dónde está la palanca'
  ];
  for(const pregunta of preguntas){
    const state = await page.evaluate(async (q: string) => {
      const AV = (window as any).AV;
      AV.Spot.stop();
      document.getElementById('log')!.querySelectorAll('.guide').forEach((node: any) => node.closest('.msg')?.remove());
      AV.answer(q);
      await new Promise(resolve => setTimeout(resolve, 700));
      const blocks = document.querySelectorAll('#log .guide');
      const last: any = blocks[blocks.length - 1];
      return { blocks: blocks.length, label:(last?.querySelector('.guide__actx')?.textContent || '').trim(), live: AV.Spot.live };
    }, pregunta);
    expect(state.blocks, 'sin botón para "' + pregunta + '"').toBeGreaterThan(0);
    expect(state.live, 'sin halo para "' + pregunta + '"').toBe(true);
    expect(state.label, 'el botón no quedó en «Ver otra vez» para "' + pregunta + '"').toMatch(/ver otra vez/i);
  }
});

test('G7 · la pregunta de análisis no queda secuestrada por la guía', async ({ page }) => {
  await boot(page);
  const state = await page.evaluate(async () => {
    const AV = (window as any).AV;
    AV.Spot.stop();
    AV.answer('donde se me va la plata');
    await new Promise(resolve => setTimeout(resolve, 700));
    const texts = Array.from(document.querySelectorAll('#log .msg--a .msg__b')).map((n: any) => n.textContent);
    return { last: texts[texts.length - 1] || '', live: AV.Spot.live };
  });
  expect(state.last, 'la pregunta de análisis no trae números').toMatch(/\d/);
  expect(state.live, 'la pregunta de análisis no señala el reparto').toBe(true);
});

test('G8 · el ritmo se configura más largo, y los valores viejos se migran', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => document.getElementById('btn-settings')!.click());
  await page.waitForTimeout(300);
  const options = await page.locator('#set-body [data-set="tourPace"] button').evaluateAll(nodes =>
    nodes.map((node: any) => node.dataset.v));
  expect(options, 'el control no ofrece un ritmo largo').toEqual(['4000', '8000', '15000']);
  await page.locator('#set-body [data-set="tourPace"] button[data-v="15000"]').click();
  await page.evaluate(() => document.getElementById('set-close')!.click());
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as any).AV.settings.tourPace)).toBe(15000);

  /* Cada valor viejo se mueve al nuevo que ocupa su lugar. */
  for(const [old, next] of [[2400, 4000], [3600, 8000], [5400, 15000]] as [number, number][]){
    await page.addInitScript(([stored]) => {
      localStorage.setItem('av.settings', JSON.stringify({ tourPace: stored }));
    }, [old]);
    await page.reload({ waitUntil:'load' });
    await page.evaluate(() => (window as any).AV.ready);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as any).AV.settings.tourPace), 'no migró ' + old).toBe(next);
  }
});

test('G9 · el ritmo se cuenta desde que el paso quedó encuadrado', async ({ page }) => {
  await boot(page);
  await setNavigation(page, 'auto');
  await page.evaluate(() => document.getElementById('btn-settings')!.click());
  await page.waitForTimeout(250);
  await page.evaluate(() => (document.querySelector('#set-body [data-set="tourPace"] button[data-v="4000"]') as HTMLElement).click());
  await page.evaluate(() => document.getElementById('set-close')!.click());
  await page.waitForTimeout(200);

  const state = await page.evaluate(async () => {
    const AV = (window as any).AV;
    await AV.sdk.tool('present_insight').run({ steps:[
      { ids:['pulso-lever'], message:'La palanca.', label:'La palanca' },
      { ids:['pulso-stage'], message:'El flujo diario.', label:'El flujo' }
    ] });
    await new Promise(resolve => setTimeout(resolve, 3400));
    const early = { index: AV.Spot.index, live: AV.Spot.live };
    await new Promise(resolve => setTimeout(resolve, 2200));
    const later = { index: AV.Spot.index, live: AV.Spot.live };
    AV.Spot.stop();
    return { early, later };
  });
  expect(state.early.index, 'el primer paso no duró el ritmo pedido').toBe(0);
  expect(state.early.live).toBe(true);
  expect(state.later.index, 'el recorrido no avanzó').toBe(1);
});

test('G10 · la transición entre pasos se anima, también cuando la persona la pasa a mano', async ({ page }) => {
  await boot(page);
  const measured = await page.evaluate(async () => {
    const AV = (window as any).AV;
    AV.Spot.start({ steps:[{ targets:['pulso-lever'], label:'A' }, { targets:['pulso-stage'], label:'B' }] });
    await new Promise(resolve => setTimeout(resolve, 900));
    const before = AV.Spot.rects[0];
    AV.Spot.next();
    const movingNow = AV.Spot.moving;
    await new Promise(resolve => setTimeout(resolve, 120));
    const mid = AV.Spot.rects[0];
    const movingMid = AV.Spot.moving;
    await new Promise(resolve => setTimeout(resolve, 600));
    const after = AV.Spot.rects[0];
    const movingAfter = AV.Spot.moving;
    AV.Spot.stop();
    const between = (v: number, a: number, b: number) => v > Math.min(a, b) + 1 && v < Math.max(a, b) - 1;
    return { movingNow, movingMid, movingAfter,
      beforeTop: Math.round(before.top), midTop: Math.round(mid.top), afterTop: Math.round(after.top),
      travelled: between(mid.top, before.top, after.top), transitionMs: AV.Spot.transitionMs };
  });
  expect(measured.transitionMs, 'la transición no tiene duración').toBeGreaterThan(120);
  expect(measured.movingNow, 'el avance manual arranca sin animación').toBe(true);
  expect(measured.movingMid, 'la animación no siguió corriendo').toBe(true);
  expect(measured.travelled, 'el halo saltó al destino en vez de viajar').toBe(true);
  expect(measured.movingAfter, 'la animación no terminó').toBe(false);
  expect(measured.afterTop).toBe(Math.min(measured.afterTop, measured.beforeTop));
});

test('G11 · la transición también corre en el avance automático', async ({ page }) => {
  await boot(page);
  await setNavigation(page, 'auto');
  await page.evaluate(() => document.getElementById('btn-settings')!.click());
  await page.waitForTimeout(250);
  await page.evaluate(() => (document.querySelector('#set-body [data-set="tourPace"] button[data-v="4000"]') as HTMLElement).click());
  await page.evaluate(() => document.getElementById('set-close')!.click());
  await page.waitForTimeout(200);

  const sawAnimation = await page.evaluate(async () => {
    const AV = (window as any).AV;
    await AV.sdk.tool('present_insight').run({ steps:[
      { ids:['pulso-lever'], message:'La palanca.', label:'La palanca' },
      { ids:['pulso-stage'], message:'El flujo diario.', label:'El flujo' }
    ] });
    const t0 = performance.now();
    let moving = false, advanced = false;
    while(performance.now() - t0 < 6500){
      if(AV.Spot.moving) moving = true;
      if(AV.Spot.index > 0) advanced = true;
      if(moving && advanced) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    AV.Spot.stop();
    return { moving, advanced };
  });
  expect(sawAnimation.advanced, 'el recorrido automático no avanzó').toBe(true);
  expect(sawAnimation.moving, 'el avance automático no animó la transición').toBe(true);
});

test('G12 · con la intervención apagada no aparece ningún bloque', async ({ page }) => {
  await boot(page);
  await setNavigation(page, 'off');
  const result = await page.evaluate(async () => {
    const res = await (window as any).AV.sdk.tool('present_insight').run({ steps:[{
      ids:['pulso-lever'], message:'La palanca.', label:'La palanca'
    }] });
    await new Promise(resolve => setTimeout(resolve, 300));
    return { res, blocks: document.querySelectorAll('#log .guide').length, live:(window as any).AV.Spot.live };
  });
  expect(result.res.presented).toBe(false);
  expect(result.blocks, 'apareció un botón con la intervención apagada').toBe(0);
  expect(result.live).toBe(false);
});
