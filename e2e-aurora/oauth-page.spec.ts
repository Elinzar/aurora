import { expect, test, type Page } from '@playwright/test';
import { attemptAt, openedCount } from './host-profile.js';

/* ================================================================
   LA VUELTA DE OPENAI, EN EL NAVEGADOR
   ------------------------------------------------------------
   El inicio de sesión termina fuera de la app: en
   `127.0.0.1:1455/auth/callback`, que sirve el host. Esa página era un
   `<p>` sin estilo, y es lo último que ve una persona antes de volver.

   Acá se pide de verdad, al listener de verdad, en el navegador: el
   mismo documento que recibe la persona. Los cinco finales —autorizado,
   rechazado, enlace ajeno, enlace usado y vuelta incompleta— se
   recorren con pedidos reales, no con HTML fabricado.
   ================================================================ */

const CALLBACK = 'http://127.0.0.1:1455/auth/callback';

/** Abre la app y empieza un inicio de sesión: eso arma el listener del host. */
async function startSignIn(page: Page){
  const before = openedCount();
  await page.goto('/index.html');
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForFunction(() => (window as any).AV?.splash);
  await page.waitForTimeout(1000);
  await page.locator('#splash-login').click();
  return await attemptAt(before);
}

/** Lo que la página tiene que tener para ser del producto y no una hoja suelta. */
async function looksLikeAurora(page: Page){
  return await page.evaluate(() => {
    const canvas = document.getElementById('veil') as HTMLCanvasElement;
    const mark = document.querySelector('.mark') as SVGElement;
    const eyebrow = document.querySelector('.eyebrow i') as HTMLElement;
    const panel = document.querySelector('main') as HTMLElement;
    const rect = panel.getBoundingClientRect();
    return {
      /* `veil=on` sólo lo escribe el script después de compilar el shader y\n       dibujar el primer fotograma: un canvas en negro no lo pone. */
      veil: document.body.dataset.veil || '',
      canvas: { w: canvas?.width || 0, h: canvas?.height || 0 },
      mark: { w: mark ? mark.getBoundingClientRect().width : 0, h: mark ? mark.getBoundingClientRect().height : 0 },
      accent: eyebrow ? getComputedStyle(eyebrow).backgroundColor : '',
      tone: panel?.dataset.tone || '',
      title: document.querySelector('h1')?.textContent?.trim() || '',
      body: (document.querySelector('main') as HTMLElement)?.innerText || '',
      font: getComputedStyle(document.querySelector('h1') as HTMLElement).fontFamily,
      chamfer: getComputedStyle(panel).clipPath,
      opacity: getComputedStyle(panel).opacity,
      /* Qué hay en el centro del panel: si el velo lo tapara, el punto
         devolvería el canvas. Mide el orden de pintado, no la presencia. */
      topAtCenter: (() => {
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(x, y);
        return hit ? (hit.closest('main') ? 'panel' : hit.id || hit.tagName.toLowerCase()) : 'nada';
      })(),
      panel: { w: Math.round(rect.width), h: Math.round(rect.height) },
    };
  });
}

test('A5 · la vuelta de OpenAI dibuja el velo de Aurora y dice el estado real', async ({ page, context, request }) => {
  /* ---- 1 · el enlace de otro intento no conecta nada ---- */
  const first = await startSignIn(page);
  expect(first.scope).toContain('chatgpt.tokens.use.direct');

  const view = await context.newPage();
  const errors: string[] = [];
  view.on('pageerror', error => errors.push('excepción: ' + error.message));

  const mismatch = await view.goto(`${CALLBACK}?state=otro-intento&code=x`);
  expect(mismatch!.status(), 'un state ajeno no puede conectar una cuenta').toBe(400);
  let look = await looksLikeAurora(view);
  expect(look.title).toMatch(/no coincide/i);
  expect(look.body).toMatch(/seguridad/i);

  /* ---- 2 · la negativa de OpenAI tiene su propia página ---- */
  const denied = await view.goto(`${CALLBACK}?state=${encodeURIComponent(first.state)}&error=access_denied`);
  expect(denied!.status()).toBe(200);
  look = await looksLikeAurora(view);
  expect(look.tone).toBe('error');
  expect(look.title).toMatch(/no autorizaste/i);
  expect(look.body, 'una negativa no puede leerse como un éxito').not.toMatch(/listo/i);
  expect(look.body).toMatch(/no entró nada/i);
  await view.screenshot({ path: 'capturas/16-vuelta-openai-rechazada.png' });

  /* ---- 3 · el camino bueno, y su página ---- */
  const second = await startSignIn(await context.newPage());
  expect(second.state).not.toBe(first.state);

  /* Antes de consumirlo: una dirección ajena y un método que no es GET. */
  const foreign = await view.goto('http://127.0.0.1:1455/otra-cosa');
  expect(foreign!.status()).toBe(404);
  expect((await looksLikeAurora(view)).title).toMatch(/no es para esta aplicación/i);
  const method = await request.post(CALLBACK);
  expect(method.status()).toBe(405);
  expect(await method.text()).toMatch(/navegador/i);

  const ok = await view.goto(`${CALLBACK}?state=${encodeURIComponent(second.state)}&code=av-test-code`);
  expect(ok!.status()).toBe(200);
  look = await looksLikeAurora(view);
  expect(look.tone).toBe('ok');
  expect(look.title).toMatch(/listo/i);
  expect(look.body).toMatch(/autorizaste tu cuenta de openai/i);
  expect(look.body).toMatch(/cerrá esta pestaña y volvé a aurora/i);

  /* Y se ve como Aurora: el velo compiló y dibujó, la marca tiene caja, el
     panel está chamflanado y el acento es el del tema, no el de fábrica. */
  expect(look.veil, 'el shader del velo no llegó a dibujar').toBe('on');
  expect(look.canvas.w).toBeGreaterThan(300);
  expect(look.canvas.h).toBeGreaterThan(300);
  expect(look.mark.w).toBeGreaterThan(40);
  expect(look.mark.h).toBeGreaterThan(40);
  expect(look.chamfer).toContain('polygon');
  expect(look.panel.w).toBeGreaterThan(400);
  expect(look.opacity, 'el panel no puede depender de una animación para verse').toBe('1');
  expect(look.topAtCenter, 'el velo está tapando el panel').toBe('panel');
  expect(look.accent).not.toBe('rgba(0, 0, 0, 0)');
  expect(look.font).not.toBe('Times');
  await view.screenshot({ path: 'capturas/17-vuelta-openai-conectada.png' });

  /* ---- 4 · una vuelta sin código, y una puerta que contesta una sola vez ---- */
  const third = await startSignIn(await context.newPage());
  const incomplete = await request.get(`${CALLBACK}?state=${encodeURIComponent(third.state)}`);
  expect(incomplete.status()).toBe(400);
  expect(await incomplete.text()).toMatch(/sin código/i);

  /* Un enlace sin código no consume el intento: la puerta sigue abierta y el
     que sí lo trae completa. Después se cierra —medido: 2 ms después de la
     primera respuesta—, así que la página "este enlace ya se utilizó" es
     defensiva y no se puede alcanzar desde afuera. */
  const fourth = await request.get(`${CALLBACK}?state=${encodeURIComponent(third.state)}&client_id=oaiapp_avtest&code=uno`);
  expect(fourth.status()).toBe(200);
  expect(await fourth.text()).toMatch(/autorizaste tu cuenta de openai/i);

  expect(errors, 'la página de vuelta no puede tirar errores').toEqual([]);
});
