import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Ajustes → Conexión.
 * --------------------------------------------------------------
 * These are not style preferences. Each one is a specific failure that
 * shipped once and is now nailed down:
 *
 * · the tool inventory pushed the key field 1400px below the fold, so the
 *   one control a person needs to make the agent work was effectively absent
 * · ChatGPT and OpenRouter were two rows in one list, which reads as two
 *   options for the same decision when they are two different decisions
 * · the key field had no `<label>`, so it was a box, not a field
 * · the model list was a hand-written array of nine ids, out of date the
 *   day it was written and never saying so
 * · the ChatGPT path read the stored model, so an OpenRouter pick leaked
 *   into api.openai.com
 */

const URL_APP = 'http://localhost:4321/index.html';

/** The catalogue OpenRouter would answer with — two models, one unusable. */
const FAKE_CATALOGUE = {
  data: [
    { id: 'acme/toolmaker-1', name: 'Toolmaker 1', context_length: 200000,
      pricing: { prompt: '0.0000012', completion: '0.000004' },
      supported_parameters: ['tools', 'tool_choice'] },
    { id: 'acme/toolmaker-2', name: 'Toolmaker 2', context_length: 40000,
      pricing: { prompt: '0.0000004', completion: '0.0000012' },
      supported_parameters: ['tools'] },
    /* No tool support: it must never reach the picker. */
    { id: 'acme/poet-1', name: 'Poet 1', context_length: 8000,
      pricing: { prompt: '0.0000001', completion: '0.0000001' },
      supported_parameters: [] }
  ]
};

async function boot(page: Page, key = '') {
  await page.addInitScript(k => {
    localStorage.setItem('av.agent', JSON.stringify({
      provider: '', model: '', openrouterKey: k, openrouterModel: ''
    }));
  }, key);
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
  await page.waitForTimeout(500);
  await page.click('#btn-settings');
  await page.waitForTimeout(400);
}

test.describe('Ajustes · Conexión', () => {
  test('5.1 el grupo de Conexión va primero en el diálogo', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await boot(page);

    const order = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#set-body > .sgroup')).map((n: any) =>
        (n.querySelector('.micro')?.textContent || '?').trim()));
    console.log('  grupos:', order.join(' → '));

    expect(order[0]).toBe('Conexión');
    /* No second heading called "Agente": two groups with one name means the
       reader cannot tell which of them owns what. */
    expect(await page.locator('#set-body .micro', { hasText: /^Agente$/ }).count()).toBe(0);
    expect(errors).toEqual([]);
  });

  test('5.2 la lista de herramientas no está en Ajustes', async ({ page }) => {
    await boot(page);
    const text = (await page.locator('#set-agent').innerText()).toLowerCase();
    expect(text).not.toContain('herramientas alcanzables');
    expect(text).not.toContain('tinv');
    expect(await page.locator('.tinv').count()).toBe(0);
    /* The group used to be 2506px tall — taller than the panel — which is
       how a two-field form became unreachable. */
    const h = await page.evaluate(() => Math.round(document.querySelector('#set-agent')!.getBoundingClientRect().height));
    console.log('  alto del grupo:', h);
    expect(h).toBeLessThan(700);
  });

  test('5.3 ChatGPT y OpenRouter son bloques separados', async ({ page }) => {
    await boot(page);
    const info = await page.evaluate(() => {
      const cg = document.querySelector('#set-chatgpt-block')!;
      const or = document.querySelector('#set-openrouter-block')!;
      return {
        bothSiblings: cg.parentElement === or.parentElement,
        separated: !!document.querySelector('#set-agent > .ssep'),
        cgHasSelect: !!cg.querySelector('select'),
        orHasKey: !!or.querySelector('#set-or-key'),
        cgHasKey: !!cg.querySelector('#set-or-key'),
        cgText: (cg.textContent || ''),
        orText: (or.textContent || '')
      };
    });
    console.log('  ChatGPT:', info.cgText.trim().slice(0, 90));
    console.log('  OpenRouter:', info.orText.trim().slice(0, 90));

    expect(info.bothSiblings).toBe(true);
    expect(info.separated).toBe(true);
    /* Neither block reaches into the other: the key belongs to OpenRouter and
       nothing about signing in to OpenAI lives in the OpenRouter block. */
    expect(info.orHasKey).toBe(true);
    expect(info.cgHasKey).toBe(false);
    /* OpenAI does not publish a model menu for this flow, so there is no
       picker to put in the ChatGPT block. */
    expect(info.cgHasSelect).toBe(false);
  });

  test('5.4 el campo de clave es un campo: visible, con etiqueta y ancho', async ({ page }) => {
    await boot(page);
    const f = await page.evaluate(() => {
      const el = document.querySelector('#set-or-key') as HTMLInputElement;
      const label = document.querySelector('label[for="set-or-key"]');
      const b = el.getBoundingClientRect();
      const panel = (document.querySelector('.settings__panel') as HTMLElement).getBoundingClientRect();
      return {
        type: el.type, w: Math.round(b.width), h: Math.round(b.height),
        panelW: Math.round(panel.width),
        label: label ? (label.textContent || '').trim() : null,
        placeholder: el.placeholder
      };
    });
    console.log('  campo:', JSON.stringify(f));

    expect(f.label).toBe('Clave de API');
    expect(f.type).toBe('password');
    expect(f.h).toBeGreaterThanOrEqual(44);
    /* It was 194px pinned to the right margin, which is why it read as
       decoration rather than as the control for this whole block. */
    expect(f.w).toBeGreaterThan(300);
    expect(f.w).toBeLessThan(f.panelW);
  });

  test('5.5 la lista de modelos está DEBAJO del título de OpenRouter', async ({ page }) => {
    await boot(page, 'sk-or-v1-fixture');
    const geo = await page.evaluate(() => {
      const or = document.querySelector('#set-openrouter-block')!;
      const title = or.querySelector('.srow__k')!.getBoundingClientRect();
      const key = or.querySelector('#set-or-key')!.getBoundingClientRect();
      const sel = or.querySelector('#set-or-model')!.getBoundingClientRect();
      return {
        titleBottom: Math.round(title.bottom), keyTop: Math.round(key.top),
        keyBottom: Math.round(key.bottom), selTop: Math.round(sel.top),
        selBottom: Math.round(sel.bottom)
      };
    });
    console.log('  título termina en', geo.titleBottom, '· clave', geo.keyTop, '→', geo.keyBottom,
      '· lista', geo.selTop, '→', geo.selBottom);

    /* Title first, then the field, then the list. Never the other way round:
       a heading has to label what follows it. */
    expect(geo.keyTop).toBeGreaterThanOrEqual(geo.titleBottom - 1);
    expect(geo.selTop).toBeGreaterThan(geo.keyBottom);

    /* And the picker is actually reachable: scrolling the panel brings it
       into view. A control the scroll container cannot reach is not a
       control. Conexión is the FIRST group, so "scroll to the end" would
       carry it off the top — the check scrolls it to where a person would. */
    const reach = await page.evaluate(() => {
      const panel = document.querySelector('.settings__panel') as HTMLElement;
      const sel = document.querySelector('#set-or-model') as HTMLElement;
      panel.scrollTop += sel.getBoundingClientRect().top - panel.getBoundingClientRect().top - 24;
      const p = panel.getBoundingClientRect();
      const s = sel.getBoundingClientRect();
      return s.bottom <= p.bottom + 1 && s.top >= p.top - 1;
    });
    expect(reach).toBe(true);
  });

  test('5.6 sin clave no hay lista, y la red ni se toca', async ({ page }) => {
    let hits = 0;
    await page.route('**/openrouter.ai/api/v1/models', async r => { hits++; await r.continue(); });
    await boot(page);

    expect(await page.locator('#set-or-model').count()).toBe(0);
    expect(await page.locator('#set-or-find').count()).toBe(0);
    expect(hits).toBe(0);
    await expect(page.locator('#set-or-state')).toContainText('Sin clave no hay modelos');
    console.log('  pedidos a la red sin clave:', hits);
  });

  test('5.7 la lista se llena con lo que OpenRouter devuelve al darle la clave', async ({ page }) => {
    const asked: string[] = [];
    await page.route('**/openrouter.ai/api/v1/models', async route => {
      asked.push(route.request().headers().authorization || '');
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FAKE_CATALOGUE) });
    });
    await boot(page);

    /* Nothing yet. */
    expect(await page.locator('#set-or-model').count()).toBe(0);
    expect(asked.length).toBe(0);

    await page.fill('#set-or-key', 'sk-or-v1-pega');
    await page.locator('#set-or-key').blur();

    await expect(page.locator('#set-or-models')).toBeVisible();
    /* Six rows land ~230px under the key field, which is past the bottom of
       the panel: pasting a key and looking away used to appear to do nothing.
       The panel scrolls just enough to show it. Polled, because the reveal
       happens after the fetch settles. */
    const inView = () => page.evaluate(() => {
      const panel = document.querySelector('.settings__panel')!;
      const sel = document.querySelector('#set-or-model') as HTMLElement;
      if(!sel) return false;
      const p = panel.getBoundingClientRect();
      const s = sel.getBoundingClientRect();
      return s.bottom <= p.bottom - 4 && s.top >= p.top;
    });
    await expect.poll(inView, { timeout: 8000 }).toBe(true);

    const opts = await page.evaluate(() => Array.from(
      (document.querySelector('#set-or-model') as HTMLSelectElement).options).map((o: any) => o.value));
    console.log('  opciones:', JSON.stringify(opts), '· auth:', asked[0] || '(vacío)');

    /* Exactly what OpenRouter said, and nothing else — cheapest first, so
       the top of the list is the one most people can afford to run. */
    expect(opts.slice().sort()).toEqual(['acme/toolmaker-1', 'acme/toolmaker-2']);
    expect(opts).toEqual(['acme/toolmaker-2', 'acme/toolmaker-1']);
    expect(opts.join()).not.toContain('poet-1');
    expect(asked[0]).toBe('Bearer sk-or-v1-pega');
    await expect(page.locator('#set-or-state')).toContainText('2 modelos');

    /* The search box filters what actually arrived. */
    await page.fill('#set-or-find', 'toolmaker-2');
    const filtered = await page.evaluate(() => Array.from(
      (document.querySelector('#set-or-model') as HTMLSelectElement).options).map((o: any) => o.value));
    expect(filtered).toEqual(['acme/toolmaker-2']);
  });

  test('5.8 una consulta fallida dice que falló y no inventa una lista', async ({ page }) => {
    await page.route('**/openrouter.ai/api/v1/models', route =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await boot(page);
    await page.fill('#set-or-key', 'sk-or-v1-rota');
    await page.locator('#set-or-key').blur();

    await expect(page.locator('#set-or-state')).toContainText('No pude consultar la lista');
    const opts = await page.evaluate(() => Array.from(
      (document.querySelector('#set-or-model') as HTMLSelectElement).options).map((o: any) => o.textContent));
    console.log('  opciones tras el fallo:', JSON.stringify(opts));
    expect(opts.length).toBe(1);
    expect(opts[0]).toContain('todavía no consulté la lista');
  });

  test('5.9 la ruta de ChatGPT nunca hereda un modelo de OpenRouter', async ({ page }) => {
    /* Seed a config whose `model` is an OpenRouter id — the exact shape the
       old code produced after picking a model there and then signing in. */
    await page.addInitScript(() => {
      localStorage.setItem('av.agent', JSON.stringify({
        provider: 'chatgpt', model: 'deepseek/deepseek-chat',
        openrouterKey: 'sk-or-v1-fixture', openrouterModel: 'deepseek/deepseek-chat'
      }));
    });
    await page.goto(URL_APP, { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
    await page.waitForTimeout(500);

    const wire = await page.evaluate(async () => {
      const sdk = (window as any).AV.sdk;
      const cfg = sdk.config();
      let seen: any = null;
      let url = '';
      /* The real request path, with the network replaced. Whatever `ask`
         assembles is what lands in this body. */
      const fakeFetch = async (u: string, init: any) => {
        url = String(u);
        seen = JSON.parse(init.body);
        return new Response(JSON.stringify({
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      const r = await sdk.ask('hola', { session: { access_token: 'at' }, fetchImpl: fakeFetch });
      return { cfgModel: cfg.model, wireModel: seen && seen.model, url, ok: r.ok };
    });
    console.log('  config.model =', wire.cfgModel, '· a la red =', wire.wireModel, '·', wire.url);

    expect(wire.url).toContain('api.openai.com');
    /* Whichever way the config reads, what goes to OpenAI is not an id that
       belongs to openrouter.ai. */
    expect(wire.wireModel).not.toContain('deepseek');
    expect(wire.wireModel).not.toContain('/');
  });

  test('5.10 la clave guardada no se imprime en el diálogo', async ({ page }) => {
    await boot(page, 'sk-or-v1-secreto');
    await page.waitForTimeout(300);
    const text = await page.locator('#set-agent').innerText();
    expect(text).not.toContain('sk-or-v1-secreto');
    /* It is in the field as a masked value, which is the one place it may be. */
    expect(await page.locator('#set-or-key').inputValue()).toBe('sk-or-v1-secreto');
  });

  test('5.11 la lista de reserva no existe en el código', () => {
    /* A hand-written menu of models is a list that is wrong the moment it is
       written. There must be no second source of models anywhere: no id
       literal, no cached default, nothing to fall back on. */
    const src = readFileSync('src/agent/sdk/openrouter.js', 'utf8');
    /* An OpenRouter id is namespaced — `vendor/model`. None may be hardcoded. */
    expect(src).not.toMatch(/id:\s*'[a-z0-9-]+\/[a-z0-9.:-]+'/i);
    expect(src).not.toMatch(/'[a-z0-9-]+\/(?:llama|deepseek|gemini|claude|gpt|grok|mistral)/i);
    expect(src).toContain('NO_MODELS');
    /* And the "reference list" wording is gone: it described a fallback that
       no longer exists. */
    expect(readFileSync('src/agent/sdk/ui.js', 'utf8')).not.toContain('lista de referencia');
    expect(readFileSync('src/agent/sdk/ui.js', 'utf8')).not.toContain('referencia');
  });

  /**
   * The shapes below are copied from a live OpenRouter catalogue, because
   * a fixture invented for the test would have hidden the bug. Pricing
   * "0" means free — and three of the nineteen free models carry no
   * ":free" suffix, so filtering on the suffix drops exactly the model
   * that was reported missing. A "-1" price is a router: decided per
   * request, not absent.
   */
  const REAL_SHAPES = {
    data: [
      { id: 'stealth/space-bunny-alpha', name: 'Space Bunny Alpha', context_length: 1000000,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['tools', 'tool_choice'] },
      { id: 'acme/cheap:free', name: 'Acme Cheap (free)', context_length: 8000,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['tools'] },
      { id: 'acme/guard:free', name: 'Acme Guard (free)', context_length: 8000,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: [] },
      { id: 'acme/paid-1', name: 'Paid 1', context_length: 200000,
        pricing: { prompt: '0.0000012', completion: '0.000004' },
        supported_parameters: ['tools', 'tool_choice'] },
      { id: 'openrouter/auto', name: 'Auto Router', context_length: 2000000,
        pricing: { prompt: '-1', completion: '-1' },
        supported_parameters: ['tools', 'tool_choice'] }
    ]
  };

  test('5.12 un precio de 0 es un modelo gratis, no un precio ausente', async ({ page }) => {
    await page.route('**/openrouter.ai/api/v1/models', route => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(REAL_SHAPES)
    }));
    await boot(page);
    await page.fill('#set-or-key', 'sk-or-v1-pega');
    await page.locator('#set-or-key').blur();
    await expect(page.locator('#set-or-models')).toBeVisible();

    await expect.poll(async () => page.evaluate(() => {
      const sel = document.querySelector('#set-or-model') as HTMLSelectElement | null;
      return sel ? sel.options.length : 0;
    }), { timeout: 8000 }).toBeGreaterThan(1);

    const opts = await page.evaluate(() => Array.from(
      (document.querySelector('#set-or-model') as HTMLSelectElement).options)
      .map((o: any) => ({ id: o.value, text: (o.textContent || '').trim() })));
    console.log('  opciones:', JSON.stringify(opts, null, 0));
    expect(opts.length).toBeGreaterThan(1);

    const ids = opts.map((o: any) => o.id);

    /* The two reported symptoms. Both are price-zero models, and one of
       them has no ":free" suffix — so a suffix filter would still miss it. */
    expect(ids).toContain('stealth/space-bunny-alpha');
    expect(ids).toContain('acme/cheap:free');
    expect(opts.find((o: any) => o.id === 'stealth/space-bunny-alpha')!.text).not.toContain(':free');

    /* Free leads the list: it is sorted cheapest-first, so a $0 model has
       to sit above the paid ones rather than at the bottom. */
    expect(ids.indexOf('stealth/space-bunny-alpha')).toBeLessThan(ids.indexOf('acme/paid-1'));

    /* "$0 / $0" reads as broken data. A free model says so. */
    const bunny = opts.find((o: any) => o.id === 'stealth/space-bunny-alpha')!;
    expect(bunny.text).toContain('gratis');
    expect(bunny.text).not.toContain('$0');

    /* A router's "-1" is a price decided per request, not a missing one.
       Dropping it deleted openrouter/auto — the one entry that needs no
       opinion about which model to run. */
    expect(ids).toContain('openrouter/auto');
    expect(opts.find((o: any) => o.id === 'openrouter/auto')!.text).toContain('precio por request');

    /* Still the rule that got the picker here: no tools, no row. Being
       free does not buy a model the agent cannot drive. */
    expect(ids.join()).not.toContain('guard:free');

    /* And the search box reaches the free tier by name. */
    await page.fill('#set-or-find', 'bunny');
    const found = await page.evaluate(() => Array.from(
      (document.querySelector('#set-or-model') as HTMLSelectElement).options).map((o: any) => o.value));
    expect(found).toEqual(['stealth/space-bunny-alpha']);
  });
});
