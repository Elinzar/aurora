import { expect, test, type Page } from '@playwright/test';
import { attemptAt, openedCount } from './host-profile.js';

/* ================================================================
   LA BIENVENIDA Y EL PERMISO DE IA
   ------------------------------------------------------------
   Corre contra `deno task app` en un perfil vacío (ver
   `playwright.host.config.ts`), así que la app que se mide es la
   instalada: la que tiene bóveda, inicio de sesión y página de
   retorno. Un perfil limpio es una primera instalación de verdad,
   no un `localStorage` borrado a mano.

   Lo único que se sustituye es el navegador del sistema y la vuelta
   de OpenAI: nadie puede autorizar una cuenta desde una suite. Todo
   lo demás —el pedido de permisos, el estado en pantalla, la
   decisión recordada— es el producto.
   ================================================================ */

type SplashState = { open: boolean; state: string; reason: string; text: string; tone: string; answered: string; login: string };

/** La app lista, con la bienvenida ya decidida. */
async function boot(page: Page){
  await page.goto('/index.html');
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForFunction(() => Boolean((window as any).AV?.splash));
  /* `boot()` es asíncrono: pregunta al host y después decide. */
  await page.waitForTimeout(1200);
  return await page.evaluate(() => (window as any).AV.splash.state() as SplashState);
}

/** Una sesión conectada, sin pasar por OpenAI: el host contesta el estado. */
async function withSession(page: Page, scope: string){
  await page.route('**/api/bridge/chatgpt_status', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok:true, auth:{ authenticated:true, usePlan:scope.includes('chatgpt.tokens.use.direct'),
      scope, account:{ email:'persona@ejemplo.com', name:'Persona' } } }),
  }));
}

test('A1 · una instalación nueva abre en la bienvenida, con el pedido de la cuenta', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push('excepción: ' + error.message));
  page.on('console', message => { if(message.type() === 'error') errors.push('consola: ' + message.text()); });

  const state = await boot(page);
  expect(state.open, 'una instalación sin cuenta tiene que abrir en la bienvenida').toBe(true);
  expect(state.reason).toBe('first-install');

  /* Es el host de verdad: si esto corriera contra el servidor de desarrollo,
     la prueba estaría midiendo un producto que no existe. */
  expect(await page.evaluate(() => (window as any).AV.sdk.haveHost())).toBe(true);

  const panel = page.locator('#splash .splash__panel');
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box!.width).toBeGreaterThan(600);
  expect(box!.height).toBeGreaterThan(320);

  /* El botón principal es un control alcanzable, no un enlace perdido: la
     lección de Ajustes fue que un campo bajo el pliegue no es un campo. */
  const login = page.locator('#splash-login');
  const loginBox = await login.boundingBox();
  expect(loginBox!.height, 'el botón mide menos de 44px').toBeGreaterThanOrEqual(44);
  expect(loginBox!.y + loginBox!.height).toBeLessThan(900);
  expect(await login.textContent()).toContain('ChatGPT');

  /* Y dice de qué se trata: qué cuenta, para qué, y qué pasa con los archivos. */
  const text = await panel.innerText();
  expect(text).toContain('OpenAI');
  expect(text).toMatch(/no puede leer ni responder/i);
  expect(text).toMatch(/navegador/i);
  expect(text).toMatch(/se leen acá|se leen en este dispositivo/i);

  /* El velo sigue dibujando detrás: la bienvenida es la app, no una pantalla
     aparte. Un canvas negro sería una pantalla aparte. */
  const veil = await page.evaluate(() => {
    const canvas = document.getElementById('veil') as HTMLCanvasElement;
    return { w: canvas.width, h: canvas.height };
  });
  expect(veil.w).toBeGreaterThan(0);
  expect(veil.h).toBeGreaterThan(0);

  expect(errors, 'la bienvenida no puede tirar errores').toEqual([]);
  await page.screenshot({ path: 'capturas/18-bienvenida-primera-instalacion.png' });
});

test('A2 · el inicio de sesión pide el permiso de IA, y su estado se ve en la pantalla', async ({ page, request }) => {
  const before = openedCount();
  await boot(page);
  await page.locator('#splash-login').click();

  /* El host anota el intento —state y permisos, nunca un token— en su propio
     perfil. Es el archivo que el registro de release pide cuando un inicio de
     sesión falla en la máquina de otra persona, así que la prueba lee la
     misma fuente que se le pide a esa persona. */
  const attempt = await attemptAt(before);
  const scope = attempt.scope;
  expect(scope, 'el cliente tiene que pedir el permiso de uso de la IA').toContain('chatgpt.tokens.use.direct');
  expect(scope).toContain('offline_access');
  expect(scope).toContain('resource.invoke');
  expect(scope).toContain('openid');
  expect(attempt.registration, 'un registro nuevo pide identificador propio').toBe(true);
  expect(attempt.redirect_uri).toContain('/auth/callback');

  /* El intento está vivo y la pantalla lo dice, en vez de quedarse muda
     mientras el navegador espera. */
  const during = await page.evaluate(() => (window as any).AV.splash.state() as SplashState);
  expect(during.state).toBe('working');
  expect(during.tone).toBe('busy');
  expect(during.text).toMatch(/abrí el navegador|autorizá/i);
  expect(await page.locator('#splash-login').isDisabled()).toBe(true);
  await page.screenshot({ path: 'capturas/19-bienvenida-esperando-autorizacion.png' });

  /* Y la vuelta llega de verdad: el listener del host recibe el enlace. El
     código es inventado, así que el intercambio contra OpenAI falla — que es
     el camino de error que la persona tiene que poder leer. */
  const callback = await request.get(`http://127.0.0.1:1455/auth/callback?state=${encodeURIComponent(attempt.state)}&code=av-test-code`);
  expect(callback.status()).toBe(200);

  await page.waitForFunction(() => (window as any).AV.splash.state().state !== 'working', null, { timeout: 60_000 });
  const after = await page.evaluate(() => (window as any).AV.splash.state() as SplashState);
  expect(after.open, 'la bienvenida sigue abierta: no se conectó nada').toBe(true);
  expect(after.state).toBe('error');
  expect(after.tone).toBe('error');
  expect(after.text, 'el error tiene que decirse en la pantalla, no en la consola').toMatch(/inicio de sesión/i);
  /* Y sigue siendo operable: un error sin botón es un callejón. */
  await expect(page.locator('#splash-login')).toBeEnabled();
});

test('A3 · seguir sin la IA cierra la bienvenida, abre el extracto y no vuelve', async ({ page }) => {
  await boot(page);
  await page.locator('#splash-skip').click();
  await page.waitForFunction(() => (window as any).AV.splash.state().open === false);

  /* Detrás está la app, y en una instalación sin extracto eso es el cajón de
     carga: es la secuencia que pidió el usuario. */
  expect(await page.evaluate(() => document.getElementById('intake')!.dataset.open)).toBe('true');
  await expect(page.locator('#umbral-drop')).toBeVisible();
  await expect(page.locator('#splash .splash__panel')).toBeHidden();

  /* La decisión se recuerda: al recargar no vuelve a preguntar. */
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => (window as any).AV.splash.state() as SplashState);
  expect(after.open, 'la bienvenida volvió después de haberla respondido').toBe(false);
  expect(after.answered).toBe('skipped');
});

test('A4 · no existe ningún control que apague la IA, y el permiso no se puede bajar', async ({ page }) => {
  /* Una cuenta conectada sin el permiso de IA: el estado que dejaba el ajuste
     que se quitó. La app tiene que decir qué falta y ofrecer arreglarlo. */
  await withSession(page, 'openid profile email');
  const state = await boot(page);
  expect(state.open, 'una cuenta sin permiso de IA no puede quedar en silencio').toBe(true);
  expect(state.reason).toBe('missing-plan');
  expect(state.login).toContain('Autorizar');

  await page.locator('#splash-skip').click();
  await page.waitForTimeout(300);
  /* El cajón de carga se abre solo en una instalación sin extracto, y su velo
     tapa el rail: se cierra como lo cerraría una persona. */
  await page.locator('#intake-close').click();
  await page.waitForTimeout(300);

  /* En Ajustes: ni la casilla que apagaba la IA, ni una fila que lo insinúe. */
  await page.locator('#btn-settings').click();
  await page.waitForTimeout(600);
  const panel = page.locator('#settings .settings__panel');
  await expect(panel).toBeVisible();
  expect(await page.locator('#settings [data-plan]').count(), 'el interruptor de identidad sin IA sigue existiendo').toBe(0);
  const settingsText = await panel.innerText();
  expect(settingsText, 'la falta del permiso tiene que decirse').toMatch(/permisos otorgados/i);
  expect(settingsText).toMatch(/falta el permiso de uso de la ia/i);
  await expect(page.locator('#set-chatgpt-plan')).toBeVisible();
  await page.screenshot({ path: 'capturas/22-ajustes-sin-interruptor-de-ia.png' });
});

test('A5 · con la cuenta y el permiso ya otorgados la bienvenida no aparece', async ({ page }) => {
  await withSession(page, 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct');
  const state = await boot(page);
  expect(state.open).toBe(false);
  expect(state.reason).toBe('connected');
  expect(state.answered).toBe('connected');
});
