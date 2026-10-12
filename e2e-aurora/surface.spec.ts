import { expect, test, type Page } from '@playwright/test';

/* ================================================================
   LA SUPERFICIE: TODO LO QUE HAY, EN TODAS LAS PANTALLAS
   ------------------------------------------------------------
   Corre contra `deno task app` (ver `playwright.host.config.ts`), o sea
   sobre el mismo handler que el paquete instalado.

   Lo que se mide acá es la promesa del sistema de navegación del agente:

     1 · el catálogo ve todo lo que el producto tiene —lo que declara y
         lo que se puede operar— en toda pantalla, cerrada o no;
     2 · una región nueva se ve y se señala sin tocar el agente;
     3 · un objetivo detrás de un cajón, de los ajustes o de otra vista
         se abre y se encierra, sin pedirle a la persona que navegue;
     4 · el halo dura lo que dice el ajuste, y el nuevo default dura más.

   Cada afirmación se mide sobre la pantalla real: cajas, estados y el
   índice del paso que el halo está mostrando.
   ================================================================ */

type Entry = { id: string; label: string; surface: string | null; state: string; gate: { kind: string; surface: string }[]; source: string; box: { w: number; h: number } };

async function boot(page: Page){
  await page.goto('/index.html');
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForFunction(() => Boolean((window as any).AV?.surface));
  await page.waitForTimeout(900);
  /* La bienvenida tapa todo hasta que se responde. */
  await page.evaluate(() => (window as any).AV.splash.state().open && (window as any).AV.splash.skip());
  await page.waitForTimeout(250);
}

/** La intervención en pantalla, por su control en Ajustes: es el camino real. */
async function setNavigation(page: Page, value: string){
  await page.evaluate(() => document.getElementById('btn-settings')!.click());
  await page.waitForTimeout(300);
  await page.locator(`#set-body [data-set="navigation"] button[data-v="${value}"]`).click();
  await page.evaluate(() => document.getElementById('set-close')!.click());
  await page.waitForTimeout(200);
}

const catalogue = (page: Page) => page.evaluate(() => (window as any).AV.surface.catalogue() as Entry[]);

test('A6 · el catálogo enumera la app entera, y cada región se alcanza', async ({ page }) => {
  await boot(page);
  const entries = await catalogue(page);
  expect(entries.length, 'el catálogo está vacío').toBeGreaterThan(80);

  /* Las nueve superficies del producto están representadas. */
  const surfaces = new Set(entries.map(entry => entry.surface));
  for(const surface of ['pulso', 'orbita', 'registro', 'ingesta', 'ajustes', 'agente', 'barra', 'rail']){
    expect(surfaces.has(surface), 'el catálogo no ve la superficie ' + surface).toBe(true);
  }

  /* Lo que el marcado declara está en el catálogo, sin excepción salvo la
     bienvenida: cuando esa pantalla está en pantalla todavía no hay agente a
     quien preguntarle, y su camino —conectar la cuenta— vive en Ajustes. */
  const missing = await page.evaluate(() => {
    const cat = (window as any).AV.surface.catalogue();
    const known = new Set(cat.map((entry: Entry) => entry.id));
    return Array.from(document.querySelectorAll('[data-od-id]'))
      .map(el => el.id)
      .filter(id => id && !known.has(id));
  });
  expect(missing, 'regiones declaradas que el catálogo no lista: ' + missing.join(', ')).toEqual(['splash']);

  /* Y lo operable sin declarar también: el selector de período, el de moneda,
     las filas de Ajustes. Antes de esto no existían para el agente.

     La comparación es por elemento, no por id: un control que no declara su
     propio nombre entra al catálogo con un id derivado, y ese es justamente
     el caso que hay que cubrir. */
  const controls = await page.evaluate(() => {
    const cat = (window as any).AV.surface.catalogue();
    const known = new Set(cat.map((entry: any) => entry.el));
    const settings = document.getElementById('settings') as HTMLElement;
    return Array.from(settings.querySelectorAll('button, input, select'))
      .filter(el => !known.has(el))
      .map(el => el.tagName.toLowerCase() + ':' + (el.textContent || '').trim().slice(0, 20));
  });
  expect(controls, 'controles de Ajustes que el agente no ve: ' + controls.join(', ')).toEqual([]);

  /* Cada región del catálogo se puede llevar a la pantalla. Las que no,
     tienen que declararse como condicionales —y ser pocas, y estar todas
     dentro de la vista que ya está abierta—: una región que no se alcanza ni
     se declara es la falla silenciosa que este sistema existe para evitar. */
  const report = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const out: { id: string; ok: boolean; w: number; h: number; state: string; conditional: boolean; surface: string | null }[] = [];
    for(const entry of AV.surface.catalogue() as Entry[]){
      if(entry.state === 'conditional'){ out.push({ id: entry.id, ok: false, w: 0, h: 0, state: entry.state, conditional: true, surface: entry.surface }); continue; }
      const revealed = await AV.surface.reveal(entry.id);
      const box = revealed.element ? revealed.element.getBoundingClientRect() : { width: 0, height: 0 };
      out.push({ id: entry.id, ok: !!revealed.ok, w: Math.round(box.width), h: Math.round(box.height), state: revealed.state, conditional: false, surface: entry.surface });
    }
    return out;
  });
  const unreachable = report.filter(item => !item.conditional && (!item.ok || item.w < 2 || item.h < 2));
  expect(unreachable, 'regiones que el agente no puede poner en pantalla: ' + unreachable.map(item => item.id).join(', ')).toEqual([]);
  const conditional = report.filter(item => item.conditional);
  expect(conditional.length, 'demasiadas regiones condicionales: ' + conditional.map(item => item.id).join(', ')).toBeLessThan(30);
  /* Una región de una vista que no está abierta no puede ser condicional: eso
     sería llamar "depende de los datos" a algo que se alcanza viajando. */
  const activeView = await page.evaluate(() => (window as any).AV.TX.view);
  const mislabelled = conditional.filter(item => item.surface && ['pulso', 'orbita', 'registro'].includes(item.surface) && item.surface !== activeView);
  expect(mislabelled, 'condicionales en una vista inactiva, que deberían ser alcanzables: ' + mislabelled.map(item => item.id).join(', ')).toEqual([]);
});

test('A7 · una región nueva, sin marcado y sin id, se ve y se señala sin tocar el agente', async ({ page }) => {
  await boot(page);
  /* Un control que el producto no declara: sin `data-od-id`, sin id, sólo su
     nombre accesible. Es lo que agrega cualquiera que sume un botón. */
  const injected = await page.evaluate(() => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', 'ajuste rápido de prueba');
    button.textContent = 'Ajuste rápido';
    button.style.cssText = 'margin-top:24px;padding:10px 16px';
    document.getElementById('view-pulso')!.appendChild(button);
    return true;
  });
  expect(injected).toBe(true);

  const found = await page.evaluate(() => {
    const entry = (window as any).AV.surface.catalogue().find((item: Entry) => /ajuste rápido/i.test(item.label));
    return entry ? { id: entry.id, surface: entry.surface, source: entry.source, interactive: (entry as any).interactive } : null;
  });
  expect(found, 'el catálogo no ve un control nuevo').not.toBeNull();
  expect(found!.surface).toBe('pulso');
  expect(found!.source).toBe('structural');

  /* Y el agente lo señala por ese id derivado, sin que nadie le enseñe nada. */
  await setNavigation(page, 'auto');
  const result = await page.evaluate(async (id: string) => {
    const AV = (window as any).AV;
    const res = await AV.sdk.tool('present_insight').run({ steps: [{ ids: [id], message: 'Este botón es nuevo.', label: 'Ajuste rápido' }] });
    await new Promise(resolve => setTimeout(resolve, 700));
    const target = AV.surface.elementOf(id) as HTMLElement;
    const box = target.getBoundingClientRect();
    return { ok: res.ok, live: AV.Spot.live, targets: (AV.Spot.steps[AV.Spot.index] || { targets: [] }).targets, box: { w: Math.round(box.width), h: Math.round(box.height) }, hits: AV.Spot.hits(target) };
  }, found!.id);
  expect(result.ok, 'el agente rechazó un objetivo que existe').toBe(true);
  expect(result.live).toBe(true);
  expect(result.targets).toContain(found!.id);
  expect(result.box.w, 'el control nuevo no tiene caja').toBeGreaterThan(2);
  expect(result.hits, 'el halo no está encima del control nuevo').toBe(true);
});

test('A8 · señala adentro de un cajón cerrado, de los ajustes y de otra vista', async ({ page }) => {
  await boot(page);

  /* 1 · la ingesta está cerrada: se abre y encierra algo de adentro. El
     objetivo se elige del catálogo —lo primero operable que el producto
     ofrece dentro del cajón— para que la prueba valga con o sin extracto
     cargado, que es lo único que cambia lo que hay adentro. */
  await page.evaluate(() => document.getElementById('intake-close')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await page.waitForTimeout(350);
  const ingesta = await page.evaluate(() => {
    const cat = (window as any).AV.surface.catalogue() as Entry[];
    const inside = cat.filter(entry => entry.surface === 'ingesta' && entry.state === 'closed' && (entry as any).interactive);
    return { target: inside.length ? inside[0].id : null, all: cat.filter(entry => entry.surface === 'ingesta').map(entry => entry.id + ':' + entry.state).join(', ') };
  });
  expect(ingesta.target, 'el catálogo no ve nada operable dentro de la ingesta · ' + ingesta.all).not.toBeNull();
  const target = ingesta.target;
  const drawer = await page.evaluate(async (id: string) => {
    const AV = (window as any).AV;
    const before = document.getElementById('intake')!.dataset.open;
    const started = AV.Spot.start({ targets: [id], label: 'Tu extracto', note: 'Acá está lo que se leyó del archivo.' });
    await new Promise(resolve => setTimeout(resolve, 1600));
    const el = AV.surface.elementOf(id) as HTMLElement;
    const box = el.getBoundingClientRect();
    return { id, before, started, open: document.getElementById('intake')!.dataset.open, live: AV.Spot.live, any: AV.Spot.anyVisible(), box: { w: Math.round(box.width), h: Math.round(box.height) } };
  }, target!);
  expect(drawer.before, 'el cajón tenía que estar cerrado para que la prueba valga').toBe('false');
  expect(drawer.started, 'no pudo señalar algo que estaba detrás del cajón').toBe(true);
  expect(drawer.open, 'el cajón no se abrió').toBe('true');
  expect(drawer.live).toBe(true);
  expect(drawer.any, 'el halo no está sobre nada visible (' + drawer.id + ')').toBe(true);
  expect(drawer.box.w).toBeGreaterThan(100);
  await page.screenshot({ path: 'capturas/23-senala-en-el-cajon-cerrado.png' });

  /* 2 · un control de Ajustes, que el agente sólo conoce por su nombre. */
  await page.evaluate(() => { (window as any).AV.Spot.stop(); document.getElementById('intake-close')!.click(); });
  await page.waitForTimeout(300);
  const settings = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const entry = AV.surface.catalogue().find((item: Entry) => item.surface === 'ajustes' && /^claro$/i.test(item.label));
    if(!entry) return { missing: true };
    const started = AV.Spot.start({ targets: [entry.id], label: 'Tema claro' });
    await new Promise(resolve => setTimeout(resolve, 1800));
    const el = AV.surface.elementOf(entry.id) as HTMLElement;
    const box = el.getBoundingClientRect();
    const fx = document.getElementById('fx') as HTMLCanvasElement;
    return { id: entry.id, missing: false, started, open: document.getElementById('settings')!.dataset.open, live: AV.Spot.live, any: AV.Spot.anyVisible(), box: { w: Math.round(box.width), h: Math.round(box.height) }, halo: fx.dataset.on };
  });
  expect(settings.missing, 'el catálogo no conoce el control de tema').toBe(false);
  expect(settings.id, 'un control de Ajustes sin id propio').toContain('settings:');
  expect(settings.started).toBe(true);
  expect(settings.open, 'Ajustes no se abrió').toBe('true');
  expect(settings.live).toBe(true);
  expect(settings.any).toBe(true);
  expect(settings.halo, 'el halo no se dibuja: quedaría detrás del diálogo').toBe('true');
  expect(settings.box.w).toBeGreaterThan(20);

  /* 3 · otra vista: viaja y encierra. */
  await page.evaluate(() => { (window as any).AV.Spot.stop(); document.getElementById('set-close')!.click(); });
  await page.waitForTimeout(300);
  const view = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const started = AV.Spot.start({ targets: ['reg-density'], label: 'La densidad' });
    await new Promise(resolve => setTimeout(resolve, 1500));
    const el = AV.surface.elementOf('reg-density') as HTMLElement;
    const box = el.getBoundingClientRect();
    return { started, live: AV.Spot.live, view: AV.TX.view, any: AV.Spot.anyVisible(), box: { w: Math.round(box.width), h: Math.round(box.height) } };
  });
  expect(view.started).toBe(true);
  expect(view.view, 'no viajó a la vista del objetivo').toBe('registro');
  expect(view.live).toBe(true);
  expect(view.any).toBe(true);
  expect(view.box.h).toBeGreaterThan(60);
});

test('A9 · el apuntamiento dura lo que dice el ajuste, y el default dura más', async ({ page }) => {
  await boot(page);
  /* El ajuste se cambia por su control, en Ajustes: es el camino real. */
  await page.evaluate(() => document.getElementById('btn-settings')!.click());
  await page.waitForTimeout(400);
  const control = page.locator('#set-body [data-set="tourPace"] button[data-v="4000"]');
  await expect(control, 'el control de ritmo no está en el panel').toBeVisible();
  await control.click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).AV.settings.tourPace)).toBe(4000);
  await page.evaluate(() => document.getElementById('set-close')!.click());

  /* Un recorrido de dos pasos, con avance automático. */
  await setNavigation(page, 'auto');
  const tour = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const res = await AV.sdk.tool('present_insight').run({ steps: [
      { ids: ['pulso-lever'], message: 'La palanca.', label: 'La palanca' },
      { ids: ['pulso-stage'], message: 'El flujo diario.', label: 'El flujo' }
    ] });
    const started = { ok: res.ok, live: AV.Spot.live, steps: AV.Spot.steps.length, pace: AV.settings.tourPace };
    /* A los 3,4 s —casi el ritmo entero— el primer paso tiene que seguir: el
       reloj se cuenta desde que el paso quedó encuadrado. */
    await new Promise(resolve => setTimeout(resolve, 3400));
    const mid = { index: AV.Spot.index, live: AV.Spot.live };
    /* Y a los 5,6 s tiene que haber avanzado. */
    await new Promise(resolve => setTimeout(resolve, 2200));
    const after = { index: AV.Spot.index, live: AV.Spot.live };
    AV.Spot.stop();
    return { started, mid, after };
  });
  expect(tour.started.ok).toBe(true);
  expect(tour.started.steps).toBe(2);
  expect(tour.started.pace, 'el ritmo no salió del ajuste').toBe(4000);
  expect(tour.mid.index, 'el primer paso no duró su ritmo: el apuntamiento se acortó').toBe(0);
  expect(tour.mid.live).toBe(true);
  expect(tour.after.index, 'el recorrido no avanzó').toBe(1);
});

test('A11 · el agente puede preguntar qué muestra una región, no sólo dónde está', async ({ page }) => {
  await boot(page);
  /* Un lienzo no tiene texto: lo que muestra son los números con los que se
     dibujó. `kind region` los devuelve, y es lo que permite explicar un
     gráfico en vez de describir su rectángulo. */
  const chart = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const res = await AV.sdk.tool('inspect_ledger').run({ kind: 'region', id: 'pulso-rings' });
    return { ok: res.ok, id: res.id, content: res.content, figure: res.figure, state: res.state };
  });
  expect(chart.ok).toBe(true);
  expect(chart.id).toBe('pulso-rings');
  expect(chart.figure, 'los anillos no se reconocen como gráfico').toBe(true);
  expect(chart.content, 'la región no devolvió lo que muestra').toBeTruthy();
  expect(JSON.stringify(chart.content)).toMatch(/\d/);

  /* Un control dice que no tiene números, en vez de devolver un objeto vacío
     que el modelo leería como "sin información". */
  const control = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const entry = AV.surface.catalogue().find((item: any) => item.surface === 'ajustes' && /^claro$/i.test(item.label));
    return await AV.sdk.tool('inspect_ledger').run({ kind: 'region', id: entry.id });
  });
  expect(control.ok).toBe(true);
  expect(control.state).toBe('closed');
  expect(JSON.stringify(control.content || control.text || ''), 'un control no tiene cifras que mostrar').not.toMatch(/\d{3}/);

  /* Y una región que no existe se rechaza con el nombre. */
  const missing = await page.evaluate(async () => (window as any).AV.sdk.tool('inspect_ledger').run({ kind: 'region', id: 'no-existe' }));
  expect(missing.ok).toBe(false);
  expect(missing.reason).toBe('not-found');
});

test('A10 · el ritmo guardado por la versión anterior se mueve al nuevo default', async ({ page }) => {
  /* Una instalación que tocó el control antes tiene 2400 guardado. */
  await page.addInitScript(() => { localStorage.setItem('av.settings', JSON.stringify({ tourPace: 2400, theme: 'dark' })); });
  await page.goto('/index.html');
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForTimeout(700);
  const pace = await page.evaluate(() => (window as any).AV.settings.tourPace);
  expect(pace, 'un 2400 guardado dejó el apuntamiento corto').toBe(4000);

  /* Y una elección explícita de otro valor se respeta. */
  await page.addInitScript(() => { localStorage.setItem('av.settings', JSON.stringify({ tourPace: 15000 })); });
  await page.reload();
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => (window as any).AV.settings.tourPace)).toBe(15000);
});
