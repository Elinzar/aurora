import { expect, test } from '@playwright/test';

const ORIGIN = process.env.AV_ORIGIN || 'http://127.0.0.1:4321';

/* ================================================================
   LA BARRA DE LA VENTANA, EN EL NAVEGADOR
   ------------------------------------------------------------
   Dentro de la ventana el host inyecta un proxy y contesta
   `window_controls`. En el navegador esa ruta no existe, así que la
   prueba hace lo que hace el host: intercepta la respuesta.

   Lo que se verifica es que la página dibuja su barra, con la marca y
   los tres controles, y que el alto de la grilla deja el lugar. Lo que
   NO se verifica acá es la ventana nativa: el arrastre y los botones
   contra la API de Deno solo se pueden probar en la ventana de verdad.
   ================================================================ */

test('la barra propia reemplaza al marco cuando el host la pide', async ({ page }) => {
  await page.route('**/api/bridge/window_controls', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, frameless: true, os: 'windows' }) }),
  );
  await page.goto(ORIGIN + '/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-frame', 'own');
  const bar = page.locator('#wbar');
  await expect(bar).toBeVisible();
  await expect(bar.locator('.wbar__mark')).toBeVisible();
  await expect(bar.locator('#wbar-min')).toBeVisible();
  await expect(bar.locator('#wbar-max')).toBeVisible();
  await expect(bar.locator('#wbar-close')).toBeVisible();
  /* La grilla empieza donde termina la barra: si no, tapa el primer renglón. */
  /* La barra no tapa el contenido: su borde de abajo queda por encima. */
  const barBox = (await bar.boundingBox())!;
  const shellBox = (await page.locator('.shell').boundingBox())!;
  expect(barBox.height).toBeGreaterThan(20);
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(shellBox.y + 1);
  await page.screenshot({ path: 'capturas/22-barra-en-el-navegador.png' });
});

test('sin host que pida marco, no hay barra y el marco del sistema se queda', async ({ page }) => {
  await page.goto(ORIGIN + '/index.html');
  await expect(page.locator('body')).not.toHaveAttribute('data-frame', 'own');
  await expect(page.locator('#wbar')).toBeHidden();
});

test('en Linux el marco del compositor manda: no dibujamos una barra encima', async ({ page }) => {
  /* El pedido de ventana sin marco no saca el marco del compositor en Linux.
     Con dos barras la aplicacion se ve rota, asi que ahi usa la del sistema. */
  await page.route('**/api/bridge/window_controls', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, frameless: true, os: 'linux' }) }),
  );
  await page.goto(ORIGIN + '/index.html');
  await expect(page.locator('body')).not.toHaveAttribute('data-frame', 'own');
  await expect(page.locator('#wbar')).toBeHidden();
});
