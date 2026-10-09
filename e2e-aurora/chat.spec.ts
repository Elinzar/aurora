import { streamResponse, mockChatGPT, responseText, responseCall } from './chatgpt-fixture';
import { expect, test, type Page } from '@playwright/test';

/**
 * El chat.
 * --------------------------------------------------------------
 * These are not styling preferences. Each one is a thing that shipped
 * broken and made the product look dead:
 *
 * · seven of the twenty-two tools reached the loop with no `run`, so the
 *   agent could not point, navigate or change the window AT ALL — and a
 *   real model, told to call a tool for every number, spent all twelve
 *   steps failing the same call and returned nothing
 * · a turn that ended in silence rendered an empty Agente bubble with no
 *   reason in it: a broken key, a rate limit and a broken app looked alike
 * · six wrapped suggestion chips measured 152px — more than half the
 *   composer
 * · the composer was an <input>, so a two-line question did not fit
 * · somebody already running on an ChatGPT key was being told they
 *   could also use an ChatGPT key
 */

const URL_APP = 'http://localhost:4321/index.html';
const RESPONSES = '**/api/openai/responses';
const say = responseText;
const calls = responseCall;

type Turn = { calls?: [string, Record<string, unknown>]; say?: string };

async function boot(page: Page, provider: 'chatgpt' | '' = 'chatgpt') {
  await mockChatGPT(page, !!provider);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript((p) => {
    localStorage.setItem('av.agent', JSON.stringify({
      provider: p, model: p ? 'acme/mini' : '',

    }));
  }, provider);
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
  await page.waitForTimeout(500);
  return errors;
}

async function script(page: Page, turns: Turn[]) {
  let n = 0;
  await page.route(RESPONSES, route => {
    const t = turns[Math.min(n, turns.length - 1)];
    n++;
    route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: streamResponse(t.calls ? calls(t.calls[0], t.calls[1]) : say(t.say!)) });
  });
  return () => n;
}

const logOf = (page: Page) => page.evaluate(() =>
  Array.from(document.querySelectorAll('#log .msg')).map((m: any) => ({
    who: (m.querySelector('.msg__t')?.textContent || '').trim(),
    text: (m.querySelector('.msg__b')?.textContent || '').trim()
  })));

test.describe('El chat', () => {
  test('6.1 las veintidós herramientas se pueden ejecutar', async ({ page }) => {
    await boot(page);
    /* The failure this replaces: seven tools had no `run`, no `params` and
       no `desc`, so the model saw a tool in the catalogue and got
       "t.run is not a function" the moment it reached for one. */
    const bad = await page.evaluate(() => {
      const S = (window as any).AV.sdk;
      return S.TOOLS.filter((t: any) => typeof t.run !== 'function' || !t.params || !t.desc)
        .map((t: any) => t.name);
    });
    expect(bad).toEqual([]);

    /* And every one is declared to the model, not merely callable. */
    const declared = await page.evaluate(() => {
      const S = (window as any).AV.sdk;
      return S.TOOLS.every((t: any) => t.params.type === 'object' && t.desc.length > 60);
    });
    expect(declared).toBe(true);
  });

test('6.2 el agente puede configurar la lectura y presentar una señal', async ({ page }) => {
    await boot(page);
    /* The three that make this an app rather than a report, run through the
       same `run(args)` the loop calls — not through the UI. */
    const config = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      return await S.tool('configure_view').run({ view:'orbita', currency:'UYU', days:'90' });
    });
    expect(config.ok).toBe(true);
    if(config.queued) await page.locator('.msg__act button').first().click();
    await expect.poll(() => page.evaluate(() => (window as any).AV.TX.view)).toBe('orbita');
    const r = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const found = await S.tool('inspect_ledger').run({ kind:'screen', query:'anillos', view:'pulso' });
      const hi = await S.tool('present_insight').run({ steps:[{ids:['pulso-rings'],view:'pulso',message:'Acá están los anillos.'}] });
      return { n:found.regions.length, ids:(found.regions||[]).map((x:any)=>x.id), hi };
    });
    expect(r.n).toBeGreaterThan(0);
    expect(r.ids).toContain('pulso-rings');
    expect(r.hi.ok).toBe(true);
    if(r.hi.queued) await page.locator('.msg__act button').last().click();
    await expect.poll(() => page.evaluate(() => (window as any).AV.Spot.live)).toBe(true);
  });

  test('6.2b la búsqueda encuentra lo que la persona llama a las cosas', async ({ page }) => {
    await boot(page);
    /* The framework is only real if a region is findable by the words a
       person uses for it and not only by the id the markup happens to have.
       `score` pays 12 for a whole word, 9 for a substring and 5 for an
       inflection against a cut of `> 6`, so "rings" — literally inside
       `pulso-rings` — was discarded while "anillos" survived on a word that
       only exists in the rendered readout. */
    const hits = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const out: Record<string, string> = {};
      for (const q of ['rings', 'ring', 'anillos', 'palanca', 'la palanca', 'curva', 'densidad']) {
        const f = await S.tool('inspect_ledger').run({ kind:'screen', query:q });
        out[q] = (f.regions || [])[0]?.id || '';
      }
      return out;
    });
    expect(hits.rings).toBe('pulso-rings');
    expect(hits.ring).toBe('pulso-rings');
    expect(hits.anillos).toBe('pulso-rings');
    expect(hits.palanca).toBe('pulso-lever');
    expect(hits['la palanca']).toBe('pulso-lever');
    expect(hits.curva).toBe('pulso-stage');
    expect(hits.densidad).toBe('reg-density');
  });

  test('6.3 un turno que termina en silencio dice por qué', async ({ page }) => {
    const errors = await boot(page);
    /* A model that only ever calls a tool that does not exist: twelve
       steps, no prose. This is what produced the empty bubble. */
  const requestCount = await script(page, [{ calls: ['no_such_tool', {}] }]);
  await page.fill('#ask-in', '¿en qué gasté más?');
  await page.click('#ask button[type=submit]');
  await expect(page.locator('#log .msg--a .msg__b').last())
    .toContainText('No pude completar todos los pasos', { timeout: 20_000 });
  expect(requestCount()).toBeLessThanOrEqual(2);

    const log = await logOf(page);
    const last = log[log.length - 1];
    /* It must be the agent's own voice, not a grey system line, and it
       must name the failure rather than apologise for it. */
    expect(last.who).toBe('Aurora');
    expect(last.text.length).toBeGreaterThan(40);
    expect(last.text).toContain('No pude completar todos los pasos');
    expect(last.text).not.toContain('no_such_tool');
    expect(last.text).not.toContain('podés preguntarme');
    expect(errors).toEqual([]);
  });

  test('6.4 un límite de uso se explica en vez de desaparecer', async ({ page }) => {
    await boot(page);
    /* The free tier of ChatGPT rate-limits hard; 429 used to render as
       one 11px grey line reading "El modelo no respondió: Rate limit
       exceeded", which is the provider's words, not an explanation. */
    await page.route(RESPONSES, r => r.fulfill({ status: 429, contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Rate limit exceeded' } }) }));
    await page.fill('#ask-in', '¿en qué gasté más?');
    await page.click('#ask button[type=submit]');
    await page.waitForTimeout(4000);

    const log = await logOf(page);
    const last = log[log.length - 1];
    expect(last.who).toBe('Aurora');
    expect(last.text).toContain('límite de uso');
    /* And the way out is offered as a button, not as advice. */
    expect(await page.locator('#log .msg--a [data-settings]').count()).toBeGreaterThan(0);
  });

  test('6.5 las sugerencias ocupan una sola fila', async ({ page }) => {
    await boot(page);
    const g = await page.evaluate(() => {
      const s = document.querySelector('#ask-sug') as HTMLElement;
      const r = s.getBoundingClientRect();
      return { h: Math.round(r.height), n: s.querySelectorAll('button').length,
        wrap: getComputedStyle(s).flexWrap, x: s.scrollWidth > s.clientWidth };
    });
    expect(g.n).toBeGreaterThan(3);
    expect(g.wrap).toBe('nowrap');
    /* Was 152. The composer plus one strip of chips is now under 96. */
    expect(g.h).toBeLessThan(96);
  });

  test('6.6 el cuadro crece con la pregunta y Enter la manda', async ({ page }) => {
    await boot(page);
    const one = await page.locator('#ask-in').evaluate((e: any) => Math.round(e.getBoundingClientRect().height));

    await page.locator('#ask-in').fill('Compará los últimos cinco meses mes a mes y decime en cuál pesó más el alquiler, y si ese mes coincide con el que más ingresos tuvo.');
    await page.waitForTimeout(150);
    const many = await page.locator('#ask-in').evaluate((e: any) => ({
      h: Math.round(e.getBoundingClientRect().height),
      lines: Math.round(e.getBoundingClientRect().height / 19.5)
    }));
    expect(many.h).toBeGreaterThan(one + 20);
    expect(many.lines).toBeGreaterThanOrEqual(2);

    /* It is a textarea, so it must not be scrollable while it fits. */
    const scrolls = await page.locator('#ask-in').evaluate((e: any) => e.scrollHeight > e.clientHeight + 2);
    expect(scrolls).toBe(false);

    /* Enter sends. Shift+Enter breaks the line. */
    await page.locator('#ask-in').click();
    await page.locator('#ask-in').press('Shift+Enter');
    await page.locator('#ask-in').type('otra línea');
    expect(await page.locator('#ask-in').inputValue()).toContain('\n');

    await page.locator('#ask-in').press('Enter');
    await page.waitForTimeout(2500);
    const log = await logOf(page);
    expect(log.some(m => m.who === 'Tu' && m.text.includes('otra línea'))).toBe(true);

    /* And it shrinks back down rather than staying huge forever. */
    const after = await page.locator('#ask-in').evaluate((e: any) => Math.round(e.getBoundingClientRect().height));
    expect(after).toBeLessThan(many.h);
  });

  test('6.7 conectado con ChatGPT no queda botón de ChatGPT', async ({ page }) => {
    await boot(page, 'chatgpt');
    await page.waitForTimeout(700);
    const s = await page.evaluate(() => {
      const vis = (id: string) => {
        const e = document.querySelector(id) as HTMLElement;
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return { hidden: e.hasAttribute('hidden'), w: Math.round(r.width) };
      };
      return { cg: vis('#ask-chatgpt'), alt: vis('#ask-alt'), who: vis('#ask-who'),
        name: (document.querySelector('#ask-who-name') as HTMLElement)?.textContent,
        kind: (document.querySelector('#ask-who-kind') as HTMLElement)?.textContent };
    });
    expect(s.cg!.hidden).toBe(true);
    expect(s.cg!.w).toBe(0);
    /* The line that used to tell somebody already on ChatGPT that they
       could use an ChatGPT key. */
    expect(s.alt).toBeNull();
    expect(s.who!.hidden).toBe(false);
    expect(s.name).toBe('test@example.com');
    expect(s.kind).toBe('ChatGPT');
    /* One line, and a way to change it. */
    expect(s.who!.w).toBeGreaterThan(0);
    expect(await page.locator('#ask-open-settings-2').count()).toBe(1);
  });

  test('6.8 desconectado ofrece solamente ChatGPT', async ({ page }) => {
    await boot(page, '');
    await page.waitForTimeout(700);
    /* Exactly one AI button in the chat, and the alternative is a text
       link — never a second filled control. */
    expect(await page.locator('.askc .chatgpt').count()).toBe(1);
    expect(await page.locator('.askc .chatgpt').isVisible()).toBe(true);
    expect(await page.locator('#ask-alt').count()).toBe(0);
    expect(await page.locator('.askc .sbtn, .askc button.sbtn--primary').count()).toBe(0);
    expect(await page.locator('#ask-who').isVisible()).toBe(false);
  });

  test('6.9 el turno completo llega hasta el halo', async ({ page }) => {
    const errors = await boot(page);
    /* The whole chain, through the model: a tool call, the tool runs, the
       answer arrives, and the halo is on screen with its note outside it. */
    await script(page, [
    { calls: ['present_insight', { steps:[{ids:['pulso-rings'],view:'pulso',message:'Acá está el 80%.'}] }] },
      { say: 'El 80% está en **Supermercado**.' }
    ]);
    await page.fill('#ask-in', '¿en qué gasté más?');
  await page.click('#ask button[type=submit]');
  const action = page.locator('#log .msg__act button').last();
  await expect(action).toBeVisible();
  await action.click();
    /* Waiting on the halo proves only the first tool call landed. The turn
       is two requests, so the reply is what actually ends the exchange. */
    await page.waitForFunction(() => (window as any).AV.Spot.live === true, null, { timeout: 15000 });
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('#log .msg--a')).some((m: any) =>
        /Supermercado/.test(m.textContent || '')), null, { timeout: 15000 });

    const log = await logOf(page);
    const reply = log.filter(m => m.who === 'Aurora').pop();
    expect(reply!.text).toContain('Supermercado');
    expect(await page.locator('#spotbar-txt').textContent()).not.toBe('—');
    expect(errors).toEqual([]);
  });

  /* --------------------------------------------------------------
     6.20 — the composer's text was black.
     --------------------------------------------------------------
     `tokens.css` declared `button,input,select{ color: inherit }` and
     left `textarea` out. Form controls do not inherit `color` from the
     page — the UA gives them `fieldtext`, which is black — so every other
     control in the app was rescued by that rule and the composer, the
     only <textarea>, was not. A typed question rendered as black type on
     a surface at 13.5% lightness. */
  test('6.20 lo que se escribe en el chat se lee', async ({ page }) => {
    await boot(page);

    /* Typed text, not the placeholder: the placeholder had its own rule
       and would have hidden the bug. */
    await page.fill('#ask-in', 'decime cuánto gasté en supermercado');
    const typed = await page.evaluate(() => {
      const el = document.getElementById('ask-in') as HTMLTextAreaElement;
      const box = el.closest('.ask__box')!;
      const page = getComputedStyle(document.body);
      /* Canvas normalises whatever colour syntax the token uses — oklch() in
         this theme — down to the sRGB the eye actually sees, which is the only
         way to compute a real ratio here. */
      const cv = document.createElement('canvas');
      cv.width = cv.height = 1;
      const g = cv.getContext('2d')!;
      const srgb = (c: string) => {
        g.clearRect(0, 0, 1, 1);
        g.fillStyle = '#000';
        g.fillStyle = c;
        g.fillRect(0, 0, 1, 1);
        const d = g.getImageData(0, 0, 1, 1).data;
        return [d[0], d[1], d[2]];
      };
      const lum = (c: string) => {
        const n = srgb(c);
        const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(n[0]) + 0.7152 * f(n[1]) + 0.0722 * f(n[2]);
      };
      const cs = getComputedStyle(el);
      const bg = getComputedStyle(box).backgroundColor;
      const L1 = lum(cs.color), L2 = lum(bg);
      return {
        color: cs.color,
        fill: cs.webkitTextFillColor,
        bodyInk: page.color,
        bg,
        srgb: srgb(cs.color),
        ratio: (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
      };
    });
    /* The control paints the page's own ink — not a UA default. */
    expect(typed.color).toBe(typed.bodyInk);
    expect(typed.srgb[0] + typed.srgb[1] + typed.srgb[2]).toBeGreaterThan(400);
    expect(typed.ratio).toBeGreaterThan(4.5);

    /* The whole class of bug, not just this one control: every form field
       on the screen must resolve its colour to a token, never to `black`. */
    const raw = await page.evaluate(() => {
      const out: any[] = [];
      document.querySelectorAll<HTMLElement>('input, textarea, select, button').forEach(el => {
        if (!(el as any).offsetParent && getComputedStyle(el).position !== 'fixed') return;
        out.push({ tag: el.tagName, id: el.id || el.className, color: getComputedStyle(el).color });
      });
      return out;
    });
    expect(raw.length).toBeGreaterThan(4);
    expect(raw.filter(r => r.color === 'rgb(0, 0, 0)')).toEqual([]);
  });

  /* --------------------------------------------------------------
     6.21 — "test" opened the file dialog.
     --------------------------------------------------------------
     Six tools need the installed app. In a browser tab they were still in
     the catalogue handed to the model, so it reached for `pick_statements`
     to answer a one-word message, burned a step, and wrote two paragraphs
     explaining a dialog it could not open. A tool the model cannot see is
     a tool it cannot call. */
  test('6.21 el catálogo que ve el modelo es el que existe de verdad', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const menu = await S.available();
      return { advertised: menu.map((t: any) => t.name), total: S.TOOLS.length };
    });
    /* This test used to assert the opposite. It required at least one tool
       to be withheld from the model, that the withheld ones were exactly the
       host-only ones, and that the prompt said "navegador". All three were
       true, and all three are why a person offering the agent an Excel was
       told it needed the installed app: the catalogue shrank, the prompt
       said why, and the model repeated it faithfully.

       So the invariant is now the opposite one. Nothing is ever withheld,
       and there is no flag left that a future change could filter on. */
    expect(r.advertised.length).toBe(r.total);
    expect(r.advertised.sort()).toEqual((await page.evaluate(() =>
      (window as any).AV.sdk.TOOLS.map((t: any) => t.name))).sort());
    const flagged = await page.evaluate(() =>
      (window as any).AV.sdk.TOOLS.filter((t: any) => t.host).map((t: any) => t.name));
    expect(flagged).toEqual([]);

    /* And the prompt no longer reports on where it is running. A model that
       knows it is in a browser starts explaining the difference instead of
       doing the job. */
    const prompt = await page.evaluate(() => (window as any).AV.sdk.context());
    expect(prompt).not.toContain('navegador');
    expect(prompt).not.toContain('instalada');
  });

  /* --------------------------------------------------------------
     6.22 — the rule that caused it.
     --------------------------------------------------------------
     Rule 1 told the model to call a tool for every number, and nothing
     told it the converse: that a message with no number in it must be
     answered in words. "test" therefore spent a step on a tool. */
  test('6.22 una herramienta retirada se rechaza sin abrir un diálogo ni filtrar errores', async ({ page }) => {
    const errors = await boot(page);
    let requests = 0;
    let sawTools: any[] = [];
    await page.route(RESPONSES, async route => {
      requests++;
      const body = JSON.parse(route.request().postData() || '{}');
      sawTools = (body.tools || []).flatMap((t: any) => t.tools || [t]);
    /* A stale model call reaches for a removed picker; the current registry
       must reject it and keep the raw tool name out of the conversation. */
      if (requests === 1){
        await route.fulfill({ status: 200, contentType: 'text/event-stream',
          body: streamResponse(calls('pick_statements', {})) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'text/event-stream',
        body: streamResponse(say('Hola. Decime en qué gastaste más y lo miro.')) });
    });
    await page.fill('#ask-in', 'test');
    /* The console opens with the agent's own briefing, so waiting for "an
       Agente bubble exists" would pass before the turn was ever sent — this
       waits for the specific answer the mock returns on the second request. */
    await page.click('#ask button[type=submit]');
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('#log .msg--a')).some(m =>
        /Decime en qué gastaste/.test(m.textContent || '')), null, { timeout: 15000 });

    /* `pick_statements` IS advertised now — that is the whole point of the
       change: the agent can open a file in every runtime, so hiding it was
       hiding a capability. What is refused is opening a dialog with no
       reason on screen, which is a different thing entirely. */
    const names = sawTools.map((t: any) => t.function?.name || t.name);
    expect(names).toEqual(['import_statement','inspect_ledger','categorize_movements','edit_movements',
      'present_insight','configure_view','export_ledger','remove_data','manage_memory']);

  /* The model receives the tool error and still gets to finish the turn. */
    expect(requests).toBe(2);

    const log = await logOf(page);
    expect(log.some(m => m.text.includes('pick_statements'))).toBe(false);
    expect(errors).toEqual([]);
  });

  /* --------------------------------------------------------------
     6.23 — the log said everything twice.
     --------------------------------------------------------------
     Each step logged its own name and outcome as it ran, and then a
     "Sistema · Herramientas usadas: …" line repeated the same names
     verbatim, in the one place that is supposed to be the agent's voice. */
  test('6.23 el registro no repite lo que ya dijo', async ({ page }) => {
    await boot(page);
    await script(page, [
      { calls: ['present_insight', { steps:[{ids:['pulso-rings'],view:'pulso',message:'Acá está el 80%.'}] }] },
      { say: 'El 80% está en **Supermercado**.' }
    ]);
    await page.fill('#ask-in', '¿en qué gasté más?');
  await page.click('#ask button[type=submit]');
  const action = page.locator('#log .msg__act button').last();
  await expect(action).toBeVisible();
  await action.click();
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('#log .msg--a')).some((m: any) =>
        /Supermercado/.test(m.textContent || '')), null, { timeout: 15000 });

    const log = await logOf(page);
    expect(log.filter(m => /Herramientas usadas/.test(m.text))).toEqual([]);
    /* The custom message is shown once; the tool name stays internal. */
    expect(log.filter(m => m.text.includes('Acá está el 80%.')).length).toBe(1);
    expect(log.some(m => /present_insight/.test(m.text))).toBe(false);
  });

});
