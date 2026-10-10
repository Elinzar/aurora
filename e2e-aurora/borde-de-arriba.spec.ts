import { expect, test } from '@playwright/test';

/* La grilla tiene que arrancar en el borde de arriba, sin franja.

   Regresión medida: el SVG que guarda el degradado de la marca quedó en línea
   al principio del cuerpo. Medía 0×0, pero un elemento en línea arma un renglón
   del alto de la línea, y la grilla entera empezaba en y=23. Eso cortaba las
   líneas verticales del riel y del agente. */

test('la grilla arranca en el borde de arriba', async ({ page }) => {
  await page.goto(process.env.AV_ORIGIN || 'http://127.0.0.1:4321/index.html');
  await page.waitForTimeout(1200);
  const caja = await page.evaluate(() => {
    const y = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? Math.round(el.getBoundingClientRect().y) : -1;
    };
    return { shell: y('.shell'), rail: y('.rail'), topbar: y('#topbar') };
  });
  expect(caja.rail).toBe(0);
  expect(caja.topbar).toBe(0);
  expect(caja.shell).toBe(0);
});
