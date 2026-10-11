import { expect, test, type Page } from '@playwright/test';

/* ================================================================
   EL PAQUETE QUE SE ENVÍA, EN WINDOWS, BAJO WINE
   ------------------------------------------------------------
   La suite del host corre contra `deno task app`, que es el mismo
   handler y no el mismo archivo. Esta prueba entra por el origen que
   imprime el `.exe` ya instalado —bajo Wine, en esta máquina— y mide
   lo que recibe un cliente de Windows: la pantalla de bienvenida, la
   cuenta que ya estaba conectada, y el catálogo de superficie del
   agente.

   Lo que Wine no puede probar: WebView2 no dibuja la ventana, así que
   se mide el origen de loopback, que es el archivo que el cliente
   recibe. Y el perfil de este prefijo tiene una cuenta real de
   pruebas, así que la decisión automática de "primera instalación" se
   prueba contra el host (A1–A5) y acá se prueba que el paquete sirve
   esa pantalla entera y la abre cuando corresponde.

   Uso:
     AV_PACKAGE_ORIGIN="http://127.0.0.1:<puerto>" npx playwright test \
       --config playwright.host.config.ts e2e-aurora/wine-surface.spec.ts
   ================================================================ */

const ORIGIN = process.env.AV_PACKAGE_ORIGIN || '';

test.skip(!ORIGIN, 'Definí AV_PACKAGE_ORIGIN con el origen que imprimió el paquete instalado.');

async function boot(page: Page){
  const errors: string[] = [];
  page.on('pageerror', error => errors.push('excepción: ' + error.message));
  page.on('console', message => { if(message.type() === 'error') errors.push('consola: ' + message.text()); });
  await page.goto(ORIGIN + '/index.html');
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForFunction(() => Boolean((window as any).AV?.surface));
  await page.waitForTimeout(1200);
  return errors;
}

test('el paquete sirve la bienvenida completa, y la abre cuando no hay cuenta', async ({ page }) => {
  const errors = await boot(page);
  /* La pantalla viaja en el paquete: su marcado, sus estilos y su marca. */
  await page.evaluate(() => (window as any).AV.splash.open('first-install'));
  await page.waitForTimeout(400);
  const state = await page.evaluate(() => (window as any).AV.splash.state());
  expect(state.open, 'el paquete no sirve la pantalla de bienvenida').toBe(true);
  expect(state.login).toContain('ChatGPT');

  const panel = page.locator('#splash .splash__panel');
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box!.width).toBeGreaterThan(600);
  const text = await panel.innerText();
  expect(text).toContain('OpenAI');
  expect(text).toMatch(/no puede leer ni responder/i);
  const login = page.locator('#splash-login');
  const loginBox = await login.boundingBox();
  expect(loginBox!.height, 'el botón principal mide menos de 44px').toBeGreaterThanOrEqual(44);
  /* El velo se dibuja detrás: la bienvenida es la app, no una hoja aparte. */
  expect(await page.evaluate(() => (document.getElementById('veil') as HTMLCanvasElement).width)).toBeGreaterThan(0);
  await page.screenshot({ path: 'capturas/20-paquete-windows-bienvenida.png' });

  /* Y detrás está el cajón del extracto: la secuencia de la primera vez. */
  await page.locator('#splash-skip').click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.getElementById('intake')!.dataset.open)).toBe('true');
  expect(errors, 'el paquete no puede tirar errores').toEqual([]);
});

test('el paquete con una cuenta ya conectada entra directo, y Ajustes muestra el permiso otorgado', async ({ page }) => {
  await boot(page);
  const status = await page.evaluate(async () => {
    const response = await fetch('/api/bridge/chatgpt_status', { method:'POST', headers:{ 'content-type':'application/json' }, body:'{}' });
    return await response.json();
  });
  test.skip(!status?.auth?.authenticated, 'Este prefijo no tiene una cuenta conectada.');

  /* Con sesión, la bienvenida no aparece: ya hay con quién trabajar. */
  expect(await page.evaluate(() => (window as any).AV.splash.state().open)).toBe(false);

  /* El cajón del extracto se abre solo en una instalación sin extracto, y su
     velo tapa el rail: se cierra como lo cerraría una persona. */
  await page.evaluate(() => document.getElementById('intake-close')?.dispatchEvent(new MouseEvent('click', { bubbles:true })));
  await page.waitForTimeout(400);
  await page.locator('#btn-settings').click();
  await page.waitForTimeout(600);
  const block = page.locator('#set-chatgpt-block');
  await expect(block).toBeVisible();
  await expect(page.locator('#set-signout')).toBeVisible();
  /* El permiso de la IA, como hecho y no como interruptor. */
  await expect(page.locator('#settings [data-plan]')).toHaveCount(0);
  await expect(block).toContainText('Permisos otorgados');
  await expect(block).toContainText('chatgpt.tokens.use.direct');
});

test('el catálogo de superficie del paquete alcanza lo que está detrás de una puerta', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as any).AV.splash.state().open && (window as any).AV.splash.skip());
  await page.waitForTimeout(400);

  const catalogue = await page.evaluate(() => {
    const cat = (window as any).AV.surface.catalogue();
    const surfaces = new Set(cat.map((entry: any) => entry.surface));
    return { total: cat.length, surfaces: Array.from(surfaces), gated: cat.filter((entry: any) => entry.gate.length).length };
  });
  expect(catalogue.total, 'el catálogo del paquete está vacío').toBeGreaterThan(80);
  expect(catalogue.gated, 'ninguna región del paquete está detrás de una puerta').toBeGreaterThan(20);
  for(const surface of ['pulso', 'ingesta', 'ajustes', 'agente']){
    expect(catalogue.surfaces, 'el paquete no ve la superficie ' + surface).toContain(surface);
  }

  /* Y señala de verdad: un control de Ajustes, que exige abrir el diálogo. */
  const pointed = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const entry = AV.surface.catalogue().find((item: any) => item.surface === 'ajustes' && /^claro$/i.test(item.label));
    const started = AV.Spot.start({ targets: [entry.id], label: 'Tema claro' });
    await new Promise(resolve => setTimeout(resolve, 1800));
    return { id: entry.id, started, live: AV.Spot.live, any: AV.Spot.anyVisible(), open: document.getElementById('settings')!.dataset.open, halo: (document.getElementById('fx') as HTMLCanvasElement).dataset.on };
  });
  expect(pointed.started).toBe(true);
  expect(pointed.open, 'Ajustes no se abrió en el paquete').toBe('true');
  expect(pointed.live).toBe(true);
  expect(pointed.any, 'el halo no está sobre nada visible').toBe(true);
  expect(pointed.halo, 'el halo no se dibujó').toBe('true');
  await page.screenshot({ path: 'capturas/21-paquete-windows-apuntando.png' });
});
