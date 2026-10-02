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
 * · somebody already running on an OpenRouter key was being told they
 *   could also use an OpenRouter key
 */

const URL_APP = 'http://localhost:4321/index.html';
const OR = '**/openrouter.ai/api/v1/chat/completions';

const say = (content: string) => ({
  id: 'x', object: 'chat.completion', created: 0, model: 'acme/mini',
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }]
});
const calls = (name: string, args: unknown) => ({
  id: 'x', object: 'chat.completion', created: 0, model: 'acme/mini',
  choices: [{ index: 0, finish_reason: 'tool_calls', message: {
    role: 'assistant', content: null,
    tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }]
  } }]
});

type Turn = { calls?: [string, Record<string, unknown>]; say?: string };

async function boot(page: Page, provider: 'openrouter' | 'chatgpt' | '' = 'openrouter') {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript((p) => {
    localStorage.setItem('av.agent', JSON.stringify({
      provider: p, model: p ? 'acme/mini' : '',
      openrouterKey: p ? 'sk-or-v1-fake' : '', openrouterModel: p ? 'acme/mini' : ''
    }));
  }, provider);
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
  await page.waitForTimeout(500);
  return errors;
}

async function script(page: Page, turns: Turn[]) {
  let n = 0;
  await page.route(OR, route => {
    const t = turns[Math.min(n, turns.length - 1)];
    n++;
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify(t.calls ? calls(t.calls[0], t.calls[1]) : say(t.say!)) });
  });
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

  test('6.2 el agente puede señalar, navegar y cambiar la ventana', async ({ page }) => {
    await boot(page);
    /* The three that make this an app rather than a report, run through the
       same `run(args)` the loop calls — not through the UI. */
    const r = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const nav = await S.tool('navigate').run({ view: 'orbita' });
      const cur = await S.tool('set_currency').run({ currency: 'UYU' });
      const rng = await S.tool('set_range').run({ days: '90' });
      const found = await S.tool('find_targets').run({ query: 'anillos' });
      const hi = await S.tool('highlight').run({ ids: ['pulso-rings'], note: 'acá' });
      return { nav, cur, rng, n: found.regions.length, ids: (found.regions || []).map((x: any) => x.id), hi };
    });
    expect(r.nav.ok).toBe(true);
    expect(r.cur.ok).toBe(true);
    expect(r.rng.ok).toBe(true);
    expect(r.n).toBeGreaterThan(0);
    expect(r.ids).toContain('pulso-rings');
    expect(r.hi.live).toBe(true);
  });

  test('6.2b la búsqueda encuentra lo que la persona llama a las cosas', async ({ page }) => {
    await boot(page);
    /* The framework is only real if a region is findable by the words a
       person uses for it and not only by the id the markup happens to have.
       `score` pays 12 for a whole word, 9 for a substring and 5 for an
       inflection against a cut of `> 6`, so "rings" — literally inside
       `pulso-rings` — was discarded while "anillos" survived on a word that
       only exists in the rendered readout. */
    const hits = await page.evaluate(() => {
      const S = (window as any).AV.sdk;
      const out: Record<string, string> = {};
      for (const q of ['rings', 'ring', 'anillos', 'palanca', 'la palanca', 'curva', 'densidad']) {
        const f = S.tool('find_targets').run({ query: q });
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
    await script(page, [{ calls: ['no_such_tool', {}] }]);
    await page.fill('#ask-in', '¿en qué gasté más?');
    await page.click('#ask button[type=submit]');
    await page.waitForTimeout(6000);

    const log = await logOf(page);
    const last = log[log.length - 1];
    /* It must be the agent's own voice, not a grey system line, and it
       must name the failure rather than apologise for it. */
    expect(last.who).toBe('Agente');
    expect(last.text.length).toBeGreaterThan(40);
    expect(last.text).toContain('no_such_tool');
    expect(last.text).not.toContain('podés preguntarme');
    expect(errors).toEqual([]);
  });

  test('6.4 un límite de uso se explica en vez de desaparecer', async ({ page }) => {
    await boot(page);
    /* The free tier of OpenRouter rate-limits hard; 429 used to render as
       one 11px grey line reading "El modelo no respondió: Rate limit
       exceeded", which is the provider's words, not an explanation. */
    await page.route(OR, r => r.fulfill({ status: 429, contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Rate limit exceeded' } }) }));
    await page.fill('#ask-in', '¿en qué gasté más?');
    await page.click('#ask button[type=submit]');
    await page.waitForTimeout(4000);

    const log = await logOf(page);
    const last = log[log.length - 1];
    expect(last.who).toBe('Agente');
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
    expect(log.some(m => m.who === 'Vos' && m.text.includes('otra línea'))).toBe(true);

    /* And it shrinks back down rather than staying huge forever. */
    const after = await page.locator('#ask-in').evaluate((e: any) => Math.round(e.getBoundingClientRect().height));
    expect(after).toBeLessThan(many.h);
  });

  test('6.7 conectado con OpenRouter no queda botón de ChatGPT', async ({ page }) => {
    await boot(page, 'openrouter');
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
    /* The line that used to tell somebody already on OpenRouter that they
       could use an OpenRouter key. */
    expect(s.alt!.hidden).toBe(true);
    expect(s.who!.hidden).toBe(false);
    expect(s.name).toBe('acme/mini');
    expect(s.kind).toBe('OpenRouter');
    /* One line, and a way to change it. */
    expect(s.who!.w).toBeGreaterThan(0);
    expect(await page.locator('#ask-open-settings-2').count()).toBe(1);
  });

  test('6.8 desconseado ofrece ChatGPT y la otra vía, una sola vez', async ({ page }) => {
    await boot(page, '');
    await page.waitForTimeout(700);
    /* Exactly one AI button in the chat, and the alternative is a text
       link — never a second filled control. */
    expect(await page.locator('.askc .chatgpt').count()).toBe(1);
    expect(await page.locator('.askc .chatgpt').isVisible()).toBe(true);
    expect(await page.locator('#ask-alt').isVisible()).toBe(true);
    expect(await page.locator('.askc .sbtn, .askc button.sbtn--primary').count()).toBe(0);
    expect(await page.locator('#ask-who').isVisible()).toBe(false);
  });

  test('6.9 el turno completo llega hasta el halo', async ({ page }) => {
    const errors = await boot(page);
    /* The whole chain, through the model: a tool call, the tool runs, the
       answer arrives, and the halo is on screen with its note outside it. */
    await script(page, [
      { calls: ['highlight', { ids: ['pulso-rings'], note: 'Acá está el 80%.' }] },
      { say: 'El 80% está en **Supermercado**.' }
    ]);
    await page.fill('#ask-in', '¿en qué gasté más?');
    await page.click('#ask button[type=submit]');
    /* Waiting on the halo proves only the first tool call landed. The turn
       is two requests, so the reply is what actually ends the exchange. */
    await page.waitForFunction(() => (window as any).AV.Spot.live === true, null, { timeout: 15000 });
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('#log .msg--a')).some((m: any) =>
        /Supermercado/.test(m.textContent || '')), null, { timeout: 15000 });

    const log = await logOf(page);
    const reply = log.filter(m => m.who === 'Agente').pop();
    expect(reply!.text).toContain('Supermercado');
    expect(await page.locator('#spotbar-txt').textContent()).not.toBe('—');
    expect(errors).toEqual([]);
  });
});