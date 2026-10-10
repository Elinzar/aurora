import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/* ================================================================
   EL PAQUETE INSTALADO, POR SU PROPIA SUPERFICIE
   ------------------------------------------------------------
   Las demás suites corren contra el servidor de desarrollo, que es más
   permisivo que el producto empaquetado. Esta prueba entra por el origen
   que imprime el binario ya instalado y lo maneja como lo haría la
   persona, así que mide el archivo que recibe el cliente.

   Se usa de dos maneras:
     · el .exe de Windows instalado, ejecutado bajo Wine en esta máquina;
     · el paquete del sistema anfitrión.

   Queda fuera lo que depende de WebView2 y del Credential Locker de
   Windows: Wine no tiene ninguno de los dos. El registro de release lo
   declara. */

const ORIGIN = process.env.AV_PACKAGE_ORIGIN || '';
const LOG = process.env.AV_PACKAGE_LOG || '';
const CORPUS = path.join(process.cwd(), 'experiments', 'document-parsing', 'corpus');

type Row = { id:string; date:string; description:string; account:string; amount:number; currency:string; sourceRef:string|null };

/* El proceso del paquete instalado sigue vivo entre las dos pruebas y la
   segunda carga filas, así que el libro en memoria se limpia al empezar.
   La limpieza es del arnés, nunca de la aplicación. */
async function openPackage(page: Page) {
  await page.goto(ORIGIN + '/index.html?av_test=1');
  await page.evaluate(() => (window as any).AV.ready);
  await page.evaluate(() => {
    const av = (window as any).AV;
    av.TX.txns = [];
    av.TX.demo = false;
    av.TX.loaded = false;
  });
  await page.waitForFunction(() => Boolean((window as any).AV?.test));
}

test('el paquete instalado arranca y sirve la interfaz real', async ({ page }) => {
  test.skip(!ORIGIN, 'Definí AV_PACKAGE_ORIGIN con el origen que imprimió el paquete instalado.');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push('excepción: ' + error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push('consola: ' + message.text());
  });

  await openPackage(page);

  /* La interfaz completa se dibujó: el marco, el registro y los controles. */
  await expect(page.locator('#log')).toHaveCount(1);
  await expect(page.locator('#file')).toHaveCount(1);
  await expect(page.locator('#btn-extracto')).toHaveCount(1);
  const boot = await page.evaluate(() => ({
    txns: (window as any).AV.TX?.txns?.length ?? -1,
    loaded: Boolean((window as any).AV.TX?.loaded),
    demo: Boolean((window as any).AV.TX?.demo),
    messages: document.querySelectorAll('#log .msg').length
  }));
  /* Un arranque limpio: sin libro precargado y sin datos de demostración. */
  expect(boot.demo).toBe(false);
  expect(boot.loaded).toBe(false);
  expect(boot.txns).toBe(0);

  await page.screenshot({ path: '/tmp/avx/wine-packaged-1.png' });
  expect(errors, errors.join(' | ')).toEqual([]);
});

test('el paquete instalado carga un extracto por el input real', async ({ page }) => {
  test.skip(!ORIGIN, 'Definí AV_PACKAGE_ORIGIN con el origen que imprimió el paquete instalado.');
  await openPackage(page);

  await page.setInputFiles('#file', path.join(CORPUS, 'statement.csv'));
  await page.waitForFunction(() => ((window as any).AV?.test?.ingestion?.() || []).length >= 1, null, { timeout:180000 });
  const rows: Row[] = await page.evaluate(() => (window as any).AV.test.ledger() as Row[]);
  expect(rows).toHaveLength(6);
  /* La suma la calcula Node sobre las filas del libro, nunca la aplicación. */
  const sums: Record<string, number> = {};
  for (const row of rows) sums[row.currency] = Math.round(((sums[row.currency] || 0) + row.amount) * 100) / 100;
  expect(sums).toEqual({ UYU:45542.29, USD:-113.2 });
  expect(await page.evaluate(() => Boolean((window as any).AV.TX.loaded))).toBe(true);
  await page.screenshot({ path: '/tmp/avx/wine-packaged-2.png' });
});

test('el botón de inicio de sesión pide abrir el navegador del sistema', async ({ page }) => {
  test.skip(!ORIGIN || !LOG, 'Definí AV_PACKAGE_ORIGIN y AV_PACKAGE_LOG con el registro del host.');
  /* Sin `av_test=1`: ese modo arma la aplicación para las pruebas y el botón
     de inicio de sesión no llega a pedir nada. */
  await page.goto(ORIGIN + '/index.html');
  await page.waitForSelector('#ask-chatgpt', { timeout:30000 });
  await page.locator('#ask-chatgpt').first().click({ timeout:15000 });
  /* El host anota si llegó a lanzar un navegador. Un clic que no lo lanza
     deja un inicio de sesión esperando una respuesta que nunca llega, y eso
     era el síntoma: el navegador no se abría. */
  await expect.poll(() => fs.readFileSync(LOG, 'utf8').includes('[oauth open] started='), { timeout:30000 }).toBe(true);
  const log = fs.readFileSync(LOG, 'utf8');
  expect(log, 'el host no lanzó ningún navegador').toContain('started=true via');
  expect(await page.locator('#log').innerText()).not.toContain('No pude abrir el navegador');
});
