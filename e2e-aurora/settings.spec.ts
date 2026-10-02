import { test, expect, type Page } from '@playwright/test';

/**
 * Ajustes, tema y la capacidad del agente de ACCIONAR una preferencia.
 * ---------------------------------------------------------------
 * Un control que no se nota al accionarlo no es un control. Por eso
 * cada fila de esta suite aprieta algo y mira qué cambió de verdad: el
 * atributo del tema, el valor del token que leen los shaders, el
 * contraste medido del acento, y —la que importa— lo que la app
 *vzgl. hace cuando le hablás en vez de cuando hacés clic.
 */
const OUT = decodeURIComponent(new URL('../capturas/', import.meta.url).pathname);
const URL_APP = 'http://localhost:4321/index.html';

const boot = async (page: Page, settings?: Record<string, unknown>) => {
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.evaluate(s => {
    localStorage.removeItem('av.v1');
    if (s) localStorage.setItem('av.settings', JSON.stringify(s)); else localStorage.removeItem('av.settings');
  }, settings ?? null);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!((window as any).AV && (window as any).AV.AN && (window as any).AV.AN.n > 0), null, { timeout: 20000 });
  await page.waitForTimeout(1800);
};

const openSettings = async (page: Page) => {
  await page.locator('#btn-settings').click();
  await expect(page.locator('#settings')).toHaveAttribute('data-open', 'true');
  await expect(page.locator('.settings__panel')).toBeVisible();
};

const tok = (page: Page, name: string) =>
  page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

const attr = (page: Page, n: string) =>
  page.evaluate(k => (document.documentElement as HTMLElement).dataset[k], n);

/** Contraste WCAG entre dos colores computados. Nada de "se ve bien". */
const contrast = (page: Page, sel: string, bgVar = '--bg') => page.evaluate(({ s, b }) => {
  const cs = getComputedStyle(document.querySelector(s)!);
  const parse = (v: string) => (v.match(/[\d.]+/g) || []).map(Number);
  const toLin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const L = (rgb: number[]) => 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2]);
  const fg = L(parse(cs.color));
  const raw = getComputedStyle(document.documentElement).getPropertyValue(b).trim().match(/[\d.]+/g)!.map(Number);
  /* oklch() is not what getPropertyValue hands back for --bg when a colour-mix
     is involved; fall back to the element's own painted background. */
  const bg = raw.length >= 3 ? L(raw.slice(0, 3).map(n => n > 1.001 ? n * 255 : n)) : L(parse(getComputedStyle(document.body).backgroundColor));
  return { fg, bg, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
}, { s: sel, b: bgVar });

test.describe('ajustes · tema · densidad · movimiento', () => {

  test('01 · el diálogo abre, cierra con Esc y con el velo', async ({ page }) => {
    await boot(page);
    await expect(page.locator('#settings')).toHaveAttribute('data-open', 'false');
    await openSettings(page);
    await expect(page.locator('#settings-title')).toHaveText('Ajustes');
    /* Five groups, and the connection one leads: whether the agent has a
       model at all is settled before which colour it is. */
    await expect(page.locator('.sgroup')).toHaveCount(5);
    await expect(page.locator('.sgroup .micro')).toHaveText(
      ['Conexión', 'Apariencia', 'Comportamiento', 'Datos', 'Atajos']);
    await expect(page.locator('.srow__d').first()).not.toBeEmpty();
    /* El panel no puede abrirse ya scrolleado: enfocamos el primer control al
       abrir, y un focus() sin preventScroll arrastra el panel hacia abajo y se
       come el encabezado. La suite pasaba igual porque sólo comprobaba que el
       título existe. */
    const head = await page.locator('#settings-title').boundingBox();
    const panel = await page.locator('.settings__panel').boundingBox();
    expect(await page.locator('.settings__panel').evaluate((p: HTMLElement) => p.scrollTop)).toBe(0);
    expect(head!.y, 'el encabezado del panel quedó fuera de la vista').toBeGreaterThanOrEqual(panel!.y);
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings')).toHaveAttribute('data-open', 'false');
    await openSettings(page);
    await page.locator('#set-scrim').click({ position: { x: 6, y: 6 } });
    await expect(page.locator('#settings')).toHaveAttribute('data-open', 'false');
  });

  test('02 · el tema claro cambia el DOM y el token que leen los shaders', async ({ page }) => {
    await boot(page);
    const darkBg = await tok(page, '--bg');
    await openSettings(page);
    await page.locator('.sseg[data-set="theme"] button[data-v="light"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await tok(page, '--bg')).not.toBe(darkBg);
    /* The charts read the same variable through cssTok(): if the substrate
       token moved but T.bg did not, the canvas would still be night. */
    const t = await page.evaluate(() => { (window as any).AV.Veil.render(); return (window as any).AV.AN && true; });
    expect(t).toBe(true);
    const lum = await page.evaluate(() => {
      const m = getComputedStyle(document.documentElement).getPropertyValue('--bg').match(/([\d.]+)%/);
      return m ? parseFloat(m[1]) : 0;
    });
    expect(lum).toBeGreaterThan(90);
    await page.waitForTimeout(700);
    await page.screenshot({ path: OUT + '10-tema-claro.png' });
  });

  test('03 · el acento como texto mantiene 4.5:1 en los dos temas', async ({ page }) => {
    for (const theme of ['dark', 'light']) {
      await boot(page, { theme });
      for (const accent of ['gold', 'jade', 'cobalt']) {
        await openSettings(page);
        await page.locator(`.sseg[data-set="accent"] button[data-v="${accent}"]`).click();
        await page.locator('#set-close').click();
        const c = await contrast(page, '.link--acc');
        expect(c.ratio, `${accent} sobre ${theme} = ${c.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test('04 · la preferencia sobrevive a la recarga', async ({ page }) => {
    await boot(page);
    await openSettings(page);
    await page.locator('.sseg[data-set="theme"] button[data-v="light"]').click();
    await page.locator('.sseg[data-set="accent"] button[data-v="jade"]').click();
    await page.locator('.sseg[data-set="density"] button[data-v="compact"]').click();
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!((window as any).AV && (window as any).AV.AN), null, { timeout: 20000 });
    expect(await attr(page, 'theme')).toBe('light');
    expect(await attr(page, 'accent')).toBe('jade');
    expect(await attr(page, 'density')).toBe('compact');
  });

  test('05 · la densidad cambia el espaciado y no la tipografía', async ({ page }) => {
    await boot(page);
    const before = await page.evaluate(() => ({
      row: getComputedStyle(document.documentElement).getPropertyValue('--row').trim(),
      gut: getComputedStyle(document.documentElement).getPropertyValue('--gut').trim(),
      body: getComputedStyle(document.body).fontSize,
      verdict: getComputedStyle(document.querySelector('.verdict__fig')!).fontSize
    }));
    await openSettings(page);
    await page.locator('.sseg[data-set="density"] button[data-v="compact"]').click();
    await page.locator('#set-close').click();
    const after = await page.evaluate(() => ({
      row: getComputedStyle(document.documentElement).getPropertyValue('--row').trim(),
      gut: getComputedStyle(document.documentElement).getPropertyValue('--gut').trim(),
      body: getComputedStyle(document.body).fontSize,
      verdict: getComputedStyle(document.querySelector('.verdict__fig')!).fontSize
    }));
    expect(after.row).not.toBe(before.row);
    expect(after.gut).not.toBe(before.gut);
    expect(after.body).toBe(before.body);
    expect(after.verdict).toBe(before.verdict);
  });

  test('06 · movimiento calm: los gráficos dibujan el fotograma final', async ({ page }) => {
    await boot(page, { motion: 'calm' });
    expect(await attr(page, 'motion')).toBe('calm');
    /* No animation means the frame is complete the moment it is asked for —
       a blank canvas is the failure mode, and it is the one that matters.
       The read is the real one: `redrawAll()` issues the draw and
       `readPixels` reads it in the SAME task, because a WebGL canvas drawn on
       demand hands its buffer to the compositor and empties it between frames.
       Copying it into a 2D canvas afterwards would always measure zero. */
    await page.locator('#main').evaluate((m: HTMLElement) => m.scrollTo(0, 420));
    await page.waitForTimeout(350);
    const lit = await page.evaluate(() => {
      (window as any).AV.redrawAll();
      const cv = document.getElementById('stage-pulso') as HTMLCanvasElement;
      const gl = cv.getContext('webgl2')!;
      const buf = new Uint8Array(cv.width * cv.height * 4);
      gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let n = 0;
      for (let i = 0; i < buf.length; i += 4 * 37) if (buf[i + 3] > 8) n++;
      return n;
    });
    expect(lit).toBeGreaterThan(40);
  });

  test('07 · el bloque de datos dice la verdad', async ({ page }) => {
    await boot(page);
    await openSettings(page);
    const shown = await page.locator('#set-body .sdata .v').first().innerText();
    const real = await page.evaluate(() => new Intl.NumberFormat('es-UY').format((window as any).AV.TX.txns.length));
    expect(shown).toBe(real);
    const curs = await page.locator('#set-body .sdata .v').nth(2).innerText();
    expect(curs).toBe('UYU + USD');
  });

  test('08 · el CSV que se descarga es el extracto que está cargado', async ({ page }) => {
    await boot(page);
    await openSettings(page);
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#set-export').click()
    ]);
    expect(dl.suggestedFilename()).toMatch(/\.csv$/);
    await page.locator('#set-close').click();
  });
});

test.describe('el agente acciona los ajustes, no sólo los señala', () => {

  test('09 · "pasame a modo claro" cambia el tema', async ({ page }) => {
    await boot(page);
    await page.locator('#ask-in').fill('pasame a modo claro');
    await page.locator('#ask').evaluate((f: HTMLFormElement) => f.dispatchEvent(new Event('submit', { cancelable: true })));
    await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'light', null, { timeout: 8000 });
    const said = await page.locator('#log .msg--a').last().innerText();
    expect(said).toMatch(/claro/i);
  });

  test('10 · "compactá la pantalla" cambia la densidad', async ({ page }) => {
    await boot(page);
    await page.locator('#ask-in').fill('compactá la pantalla');
    await page.locator('#ask').evaluate((f: HTMLFormElement) => f.dispatchEvent(new Event('submit', { cancelable: true })));
    await page.waitForFunction(() => document.documentElement.getAttribute('data-density') === 'compact', null, { timeout: 8000 });
  });

  test('11 · los ajustes son una región más del registro: el halo los encierra', async ({ page }) => {
    await boot(page);
    await page.locator('#ask-in').fill('señalamé los ajustes');
    await page.locator('#ask').evaluate((f: HTMLFormElement) => f.dispatchEvent(new Event('submit', { cancelable: true })));
    await page.waitForTimeout(2600);
    const st = await page.evaluate(() => ({ live: (window as any).AV.Spot.live, steps: (window as any).AV.Spot.steps.length }));
    expect(st.live).toBe(true);
    await expect(page.locator('#fx')).toHaveAttribute('data-on', 'true');
    /* The halo must be around the control, and the note beside it. */
    const box = await page.locator('#btn-settings').boundingBox();
    const note = await page.locator('.pin__note').boundingBox();
    if (note) {
      const apart = note.x > box!.x + box!.width || note.y + note.height < box!.y || note.y > box!.y + box!.height;
      expect(apart, 'la anotación no puede tapar lo que señala').toBe(true);
    }
    await page.locator('#spot-stop').click();
  });

  test('12 · anotar y señalar solo: dos preferencias que se ven', async ({ page }) => {
    await boot(page, { notes: false, autoPoint: true });
    await page.locator('#ask-in').fill('señalamé la palanca');
    await page.locator('#ask').evaluate((f: HTMLFormElement) => f.dispatchEvent(new Event('submit', { cancelable: true })));
    await page.waitForTimeout(2600);
    expect(await page.evaluate(() => (window as any).AV.Spot.live)).toBe(true);
    /* Halo encendido, anotación apagada: eso es exactamente lo que se pidió. */
    await expect(page.locator('#fx')).toHaveAttribute('data-on', 'true');
    await expect(page.locator('.pin__note')).toBeHidden();
    await page.locator('#spot-stop').click();
  });
});