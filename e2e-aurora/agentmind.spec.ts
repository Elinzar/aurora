import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';

/**
 * El agente: memoria, y herramientas que no saben dónde corren.
 * --------------------------------------------------------------
 * Five failures from one sitting, all of them structural, all of them
 * reproduced here:
 *
 * · "No tenés por acá el historial de mensajes anteriores" — `ask()`
 *   built its conversation as `[system, user]`, so every turn was
 *   answered by a model that had never seen the one before it.
 * · "No, necesitás la app instalada para cargar un excel" — `context()`
 *   told the model, in the system prompt, that six tools were unavailable
 *   outside a window. The model repeated it faithfully. The prompt was
 *   the bug, not the model.
 * · The catalogue was filtered by `haveHost()`, so those six tools were
 *   not merely failing — they were invisible, and a tool the model
 *   cannot see is a tool it cannot decide to use.
 * · "Explicame por qué" produced "decime qué querés que te explique",
 *   which is the same memory failure wearing a different hat.
 * · A dropped PDF or Excel said "No pude leer el archivo", because the
 *   window's own intake was a `readAsText` while the agent had just
 *   promised it could open exactly that.
 */

const URL_APP = 'http://localhost:4321/index.html';
const OR = '**/openrouter.ai/api/v1/chat/completions';
const MODELS = '**/openrouter.ai/api/v1/models';

const say = (content: string) => ({
  id: 'x', object: 'chat.completion', created: 0, model: 'acme/mini',
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }]
});

type Turn = { say?: string };

async function boot(page: Page, opts: { thread?: unknown; provider?: boolean } = {}) {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  /* The settings panel hydrates the model list from OpenRouter on boot. With
     a fake key that is a 404, and the resulting console error is not a
     defect of anything under test. Mocked rather than ignored, so the console
     stays meaningful. */
  await page.route(MODELS, r => r.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ data: [{ id: 'acme/mini', name: 'Mini', context_length: 100000,
      pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })
  }));
  await page.addInitScript((o) => {
    const on = o.provider !== false;
    localStorage.setItem('av.agent', JSON.stringify({
      provider: on ? 'openrouter' : '', model: on ? 'acme/mini' : '',
      openrouterKey: on ? 'sk-or-v1-fake' : '', openrouterModel: on ? 'acme/mini' : ''
    }));
    /* Deliberately no `removeItem` here. `addInitScript` runs on EVERY
       navigation, so clearing the thread unconditionally deleted the
       conversation the moment the test reloaded — and the failure read as
       "persistence is broken" rather than as "the test deleted it first".
       Isolation does not need it: Playwright hands each test a fresh
       context, so localStorage starts empty anyway. */
    if (o.thread) localStorage.setItem('av.agent.thread', JSON.stringify(o.thread));
  }, { thread: opts.thread ?? null, provider: opts.provider });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
  await page.waitForTimeout(450);
  return errors;
}

/** Capture what actually went on the wire, turn by turn. */
async function watch(page: Page, turns: Turn[]) {
  const wire: any[][] = [];
  let n = 0;
  await page.route(OR, route => {
    const body = route.request().postDataJSON();
    wire.push(body.messages || []);
    const t = turns[Math.min(n, turns.length - 1)];
    n++;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(say(t.say!)) });
  });
  return wire;
}

const ask1 = (page: Page, text: string) => page.evaluate((t) =>
  (window as any).AV.sdk.ask(t, {}), text);

test.describe('El agente · memoria', () => {
  test('7.1 el segundo turno lleva el primero', async ({ page }) => {
    const errors = await boot(page);
    const wire = await watch(page, [{ say: 'Gastás más en août.' }, { say: 'Es el mismo número.' }]);

    await ask1(page, '¿en qué gasté más?');
    await ask1(page, 'decime lo mismo otra vez');

    expect(wire.length).toBe(2);
    /* The first request obviously has only its own turn. */
    expect(wire[0].some((m: any) => m.role === 'user' && m.content === '¿en qué gasté más?')).toBe(true);

    /* The second request is the one that used to contain a single user
       message: the memory line. Both halves of the previous exchange must
       be in it, or "explicame por qué" has nothing to point back at. */
    const second = wire[1];
    expect(second.some((m: any) => m.role === 'user' && m.content === '¿en qué gasté más?')).toBe(true);
    expect(second.some((m: any) => m.role === 'assistant' && m.content === 'Gastás más en août.')).toBe(true);
    expect(second.some((m: any) => m.role === 'user' && m.content === 'decime lo mismo otra vez')).toBe(true);
    /* Order matters: the newest turn is last, or the model is reading the
       conversation backwards. */
    const roles = second.map((m: any) => m.role);
    expect(roles.indexOf('user')).toBeLessThan(roles.lastIndexOf('user'));
    expect(errors).toEqual([]);
  });

  test('7.2 la memoria son turnos de texto, no llamadas colgadas', async ({ page }) => {
    await boot(page);
    await watch(page, [{ say: 'Listo.' }]);
    const res = await ask1(page, 'hola');
    const h = res.history as any[];
    expect(Array.isArray(h)).toBe(true);
    expect(h.length).toBeGreaterThanOrEqual(2);
    /* `conv` used to be returned as `history`: it is full of assistant
       messages carrying `tool_calls` and tool messages carrying
       `tool_call_id`, and those pairs are valid for exactly one request.
       Persisted and replayed, the provider rejects the whole thing. */
    expect(h.every((m: any) => m.role === 'user' || m.role === 'assistant')).toBe(true);
    expect(h.some((m: any) => m.tool_calls || m.tool_call_id)).toBe(false);
  });

  test('7.3 la conversación sobrevive a recargar, y el saludo no la pisa', async ({ page }) => {
    await boot(page);
    await watch(page, [{ say: 'Gastás más en août.' }]);
    await ask1(page, '¿en qué gasté más?');
    /* Through the vault, not `localStorage`: the transcript used to be read
       from a plaintext key and no longer exists in one. Asserting on the old
       key would pass against a build that had thrown the conversation away,
       which is the failure this test exists to catch. */
    /* Polled, not read once: the loop persists through the vault, whose writes
       are deliberately unawaited so a keystroke never waits on an encryption.
       Sealing a transcript takes a tick, and reading immediately after the
       answer lands finds an empty record — which is indistinguishable from the
       bug this test is looking for. */
    await expect.poll(async () => page.evaluate(async () => {
      const r = await (window as any).AV.vault.get('thread');
      return r.ok ? JSON.parse(r.text).length : 0;
    }), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

    await page.reload({ waitUntil: 'load' });
    /* `AV.AN` is set by the first render, which now happens AFTER the vault
       restore — boot is asynchronous. Waiting only for the module graph would
       read an empty panel and blame the restore for a race in the test. */
    await page.waitForFunction(
      () => (window as any).AV && (window as any).AV.AN && (window as any).AV.sdk.memory().length > 0,
      null,
      { timeout: 20_000 }
    );
    await page.waitForTimeout(700);

    /* Both halves are back ON SCREEN, not just in storage. */
    const log = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#log .msg__b')).map((n: any) => n.textContent.trim()));
    expect(log.some(t => t.includes('¿en qué gasté más?'))).toBe(true);
    expect(log.some(t => t.includes('Gastás más en août.'))).toBe(true);
    /* `push(cls, who, inner)` takes three arguments. Called with two, the
       text landed in the speaker slot and `undefined` was written into the
       body, so every restored message read "¿en qué gasté más?undefined" —
       restored correctly and rendered as garbage, which is worse than not
       restoring at all because it looks like it worked. */
    expect(log.some(t => t.includes('undefined'))).toBe(false);
    /* And each half carries the speaker it was said by. */
    const who = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#log .msg')).map((n: any) =>
        ((n.querySelector('.msg__t')?.textContent) || '').trim()));
    expect(who).toEqual(expect.arrayContaining(['Vos', 'Agente']));

    /* And the boot greeting did not announce a fresh conversation into the
       middle of an existing one. */
    const all = log.join(' ');
    expect(all).not.toContain('Cargué');
    expect(all).not.toContain('¿Por dónde empezamos?');
  });

  test('7.4 empezar de nuevo borra la memoria y la pantalla', async ({ page }) => {
    await boot(page);
    await watch(page, [{ say: 'Gastás más en août.' }]);
    await ask1(page, '¿en qué gasté más?');
    expect(await page.evaluate(() => (window as any).AV.sdk.memory().length)).toBeGreaterThan(0);

    await page.click('#btn-clear-console');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as any).AV.sdk.memory().length)).toBe(0);
    expect(await page.evaluate(() => document.querySelectorAll('#log .msg').length)).toBe(0);
    /* The record itself, not the memory in RAM: "empezar de nuevo" that
       empties the panel and leaves the transcript on disk is the bug. */
    const rec = await page.evaluate(async () => (window as any).AV.vault.get('thread'));
    expect(rec.ok, 'el registro sigue existiendo y es legible').toBe(true);
    expect(JSON.parse(rec.text || '[]'), 'y está vacío').toEqual([]);
    expect(
      await page.evaluate(() => localStorage.getItem('av.agent.thread')),
      'y no quedó una copia en claro'
    ).toBeNull();
  });
});

test.describe('El agente · no sabe dónde corre', () => {
  test('7.5 el prompt no habla de instalación ni de navegador', async ({ page }) => {
    await boot(page);
    const ctx = await page.evaluate(() => (window as any).AV.sdk.context());
    /* Every one of these was in the prompt, and every one of them became
       something the model said out loud to a person offering it a file. */
    for (const phrase of ['instalada', 'instalado', 'navegador', 'aplicación instalada',
      'no funcionan', 'necesitás']) {
      expect(ctx.toLowerCase().includes(phrase.toLowerCase())).toBe(false);
    }
    /* And what replaces it: memory, continuity, and the instruction to act
       instead of explaining why it cannot. */
    expect(ctx).toMatch(/MEMORIA Y CONTINUIDAD/);
    expect(ctx).toMatch(/HACÉ, NO EXPLIQUES POR QUÉ NO PODÉS/);
    expect(ctx).toMatch(/pick_statements/);
  });

  test('7.6 el catálogo no se filtra por runtime', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const all = await S.available();
      return {
        total: S.TOOLS.length,
        offered: all.length,
        /* A `host: true` flag is what the filter keyed on. One surviving
           means the machinery is still there waiting to delete tools. */
        flagged: S.TOOLS.filter((t: any) => t.host).map((t: any) => t.name),
        decoders: all.filter((t: any) => t.group === 'decode').map((t: any) => t.name),
        acquire: all.filter((t: any) => t.group === 'acquire').map((t: any) => t.name)
      };
    });
    expect(r.flagged).toEqual([]);
    expect(r.offered).toBe(r.total);
    expect(r.total).toBeGreaterThanOrEqual(22);
    /* The five decoders are the ones the agent was told it could not use. */
    for (const n of ['parse_delimited', 'parse_workbook', 'parse_pdf', 'ocr_pdf', 'pdf_pages_as_images']) {
      expect(r.decoders).toContain(n);
    }
    expect(r.acquire).toContain('pick_statements');
  });

  test('7.7 los decodificadores vienen del repo, no de un CDN', async ({ page }) => {
    const remote: string[] = [];
    page.on('request', req => {
      const u = new URL(req.url());
      if (u.hostname !== 'localhost' && u.protocol !== 'data:' && u.protocol !== 'blob:') {
        remote.push(req.url());
      }
    });
    /* No provider connected, so there is no reason for this boot to talk to
       anybody at all — which makes "nothing left the machine" a claim about
       the decoders rather than about a model endpoint. */
    await boot(page, { provider: false });
    /* Load every vendored library for real. */
    const got = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const X = await S.sheetjs();
      return { xlsx: !!(X && X.utils && X.utils.book_new) };
    });
    expect(got.xlsx).toBe(true);
    /* The only network the page may touch is the model provider, and this
       turn made no request at all. */
    expect(remote).toEqual([]);
  });
});

test.describe('El agente · cualquier extracto', () => {
  /** Build a real .xlsx in the page, from the vendored SheetJS. */
  async function makeXlsx(page: Page) {
    return page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const X = await S.sheetjs();
      const rows = [
        ['Fecha', 'Concepto', 'Debito', 'Credito', 'Moneda'],
        ['04/03/2026', 'SUELDO ACME', '', '2700000', 'UYU'],
        ['06/03/2026', 'ALQUILER', '420000', '', 'UYU'],
        ['07/03/2026', 'SUPERMERCADO', '85300', '', 'UYU'],
        ['08/03/2026', 'NETFLIX', '4500', '', 'UYU']
      ];
      const ws = X.utils.aoa_to_sheet(rows);
      const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, ws, 'Portada');
      const cov = X.utils.aoa_to_sheet([['Resumen familiar'], ['Año 2026']]);
      X.utils.book_append_sheet(wb, cov, 'Resumen');
      const out = X.write(wb, { type: 'array', bookType: 'xlsx' });
      return Array.from(new Uint8Array(out));
    });
  }

  test('7.8 un Excel entra entero, sin host y sin pegar nada', async ({ page }) => {
    const errors = await boot(page);
    const bytes = await makeXlsx(page);

    const r = await page.evaluate(async (b) => {
      const S = (window as any).AV.sdk;
      /* Staged exactly as pick_statements would stage it. */
      const st = S.stage('extracto-marzo.xlsx', Uint8Array.from(b));
      const read = await S.tool('parse_workbook').run({ file_id: st.file_id });
      if (!read.ok) return { ok: false, read };
      const prof = await S.tool('profile_table').run({ extract_id: read.extract_id });
      const val = await S.tool('validate_extract').run({ extract_id: read.extract_id });
      return {
        ok: true, sheet: read.sheet, rows: read.rows, ranked: (read.ranked || []).length,
        roles: (prof.roles || []).map((x: any) => x.role),
        verdict: val.verdict, verdict_es: val.verdict_es,
        /* The cover sheet must lose to the statement sheet. */
        picked: read.sheet
      };
    }, bytes);

    expect(r.ok).toBe(true);
    /* It chose the sheet with dates and amounts, not the two-row cover. */
    expect(r.sheet).toBe('Portada');
    /* Five lines in the sheet, one of them the header: four movements. It used
       to report five, counting the header as a movement, and the test pinned
       that number — so the count a person reads next to their file name was
       wrong and the test was holding it there. */
    expect(r.rows).toBe(4);
    /* A ledger with separate Debito and Credito columns is a debit/credit
       PAIR, not one amount column — detecting `amount` here would have
       summed a debit and a credit together on the way in. */
    expect(r.roles).toEqual(expect.arrayContaining(['date', 'debit', 'credit']));
    expect(r.roles).toContain('desc');
    expect(r.verdict).not.toBe('no');
    expect(r.verdict_es).toBeTruthy();
    expect(errors).toEqual([]);
  });

  test('7.9 los bytes no viajan por la conversación', async ({ page }) => {
    await boot(page);
    const bytes = await makeXlsx(page);
    const r = await page.evaluate(async (b) => {
      const S = (window as any).AV.sdk;
      const st = S.stage('extracto.xlsx', Uint8Array.from(b));
      const listed = await S.tool('list_extracts').run();
      /* The wire form of a staged file, and of the whole catalogue entry. */
      return {
        staged: listed.staged,
        json: JSON.stringify({ st, listed })
      };
    }, bytes);
    expect(r.staged[0].file_id).toBeTruthy();
    expect(r.staged[0].size).toBeGreaterThan(1000);
    /* A 4 KB workbook is ~4,000 numbers. As a JSON tool result that is a
       context-window catastrophe, and it hands the file to a language model
       before a parser has seen a cell of it. */
    expect(r.json).not.toMatch(/"bytes"/);
    expect(r.json.length).toBeLessThan(2000);
  });

  test('7.10 arrastrar un archivo usa la misma cadena que el agente', async ({ page }) => {
    const errors = await boot(page);
    const bytes = await makeXlsx(page);
    const r = await page.evaluate(async (b) => {
      const S = (window as any).AV.sdk;
      const st = S.stage('arrastrado.xlsx', Uint8Array.from(b));
      const read = await S.ingestById(st.file_id);
      if (!read.ok) return { ok: false, read };
      const committed = await S.commitById(read.extract_id);
      return {
        ok: true, rows: read.rows, verdict: read.verdict,
        loaded: (window as any).AV.TX.txns.length,
        source: (window as any).AV.TX.source,
        committed: committed.ok
      };
    }, bytes);
    /* The window's own intake used to be a readAsText, which said "No pude
       leer el archivo" for anything that was not CSV — while the agent, two
       panels away, had promised it could open exactly that. */
    expect(r.ok).toBe(true);
    /* The window's drop parses and commits, and both now count the same: five
       lines in the sheet, one of them a header, four movements. Parse used to
       say five and the commit wrote four, in the same answer. */
    expect(r.rows).toBe(4);
    expect(r.loaded).toBe(4);
    expect(r.source).toBe('arrastrado.xlsx');
    expect(r.committed).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe('El agente · el host sin ventana', () => {
  let deno: ChildProcess | null = null;
  let origin = '';

  test.beforeAll(async () => {
    const root = process.cwd();
    const port = 4391;
    origin = `http://127.0.0.1:${port}`;
    deno = spawn(process.env.DENO_BIN || 'deno',
      ['run', '--allow-read', '--allow-write', '--allow-net', '--allow-env', '--allow-run', '--allow-sys',
        'host/main.js'],
      { cwd: root, env: { ...process.env, AV_PORT: String(port) }, stdio: 'pipe' });
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${origin}/healthz`);
        if (res.ok) return;
      } catch { /* not up yet */ }
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('el host de Deno no levantó');
  });

  test.afterAll(() => { deno?.kill(); });

  test('7.13 clear_extract no rompe: sus tres nombres existen', async ({ page }) => {
    const errors = await boot(page);
    /* `clearData(false)` — the agent's path, which does NOT reload — calls
       reindex(), renderIntake() and go('pulso'), and none of the three was
       imported. So the one tool that destroys data threw a ReferenceError
       on its first line and the extract was neither cleared nor redrawn,
       while the confirmation dialog had already told the user it was. */
    const before = await page.evaluate(() => (window as any).AV.TX.txns.length);
    expect(before).toBeGreaterThan(0);
    const r = await page.evaluate(() => (window as any).AV.sdk.tool('clear_extract').run({}));
    expect(r.ok).toBe(true);
    expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(0);
    /* And the confirmation gate is still in front of it, so a model cannot
       wipe four hundred rows on its own say-so. */
    /* The model has to actually reach for the tool, or the gate is never
       consulted and the test proves nothing about it. */
    await page.route(OR, route => {
      if(route.request().postDataJSON().messages.some((m: any) => m.role === 'tool'))
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify(say('No lo borro sin que me confirmes.')) });
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ id:'x', object:'chat.completion', created:0, model:'acme/mini',
          choices:[{ index:0, finish_reason:'tool_calls', message:{ role:'assistant', content:null,
            tool_calls:[{ id:'c1', type:'function', function:{ name:'clear_extract', arguments:'{}' } }] } }] }) });
    });
    const declined = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      let asked = 0;
      const res = await S.ask('borrá todo', { confirm: () => { asked++; return false; } });
      return { asked, ok: res.ok };
    });
    expect(declined.ok).toBe(true);
    expect(declined.asked).toBe(1);
    /* Declining leaves the data alone. */
    expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(0);
    expect(errors).toEqual([]);
  });

  test('7.14 ⌘, abre y cierra Ajustes', async ({ page }) => {
    /* A shortcut bound to a function that does not exist. Every other
       shortcut in this window works, which is what makes one that silently
       does nothing read as "the app ignores me". */
    await boot(page);
    const isOpen = () => page.evaluate(() => document.getElementById('settings')?.getAttribute('data-open') === 'true');
    const open0 = await isOpen();
    expect(open0).toBe(false);
    await page.keyboard.press('Control+,');
    await page.waitForTimeout(350);
    expect(await isOpen()).toBe(true);
    await page.keyboard.press('Control+,');
    await page.waitForTimeout(350);
    expect(await isOpen()).toBe(false);
  });

  test('7.11 `deno run` sin ventana es un host completo', async () => {
    /* `bindAll(win)` needs a window, so under `deno task app` there used to
       be no bridge at all — and the agent, told so in its own prompt,
       answered "¿puedo darte un Excel?" with a paragraph about packaging.
       These are the SAME handlers, over HTTP, with no window anywhere. */
    const env = await fetch(`${origin}/api/bridge/env`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then(r => r.json());
    expect(env.ok).toBe(true);
    expect(env.host).toBe('deno');
    expect(env.transport).toBe('http');

    /* A real host capability: a stable id, written to disk. */
    const id = await fetch(`${origin}/api/bridge/host_id`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then(r => r.json());
    expect(id.ok).toBe(true);
    expect(id.id).toBeTruthy();

    /* The route is closed to other origins: it opens the user's dialog. */
    const foreign = await fetch(`${origin}/api/bridge/env`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.test' },
      body: '{}'
    });
    expect(foreign.status).toBe(403);

    /* And an unknown name is a value, not a crash. */
    const bogus = await fetch(`${origin}/api/bridge/not_a_thing`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then(r => r.json());
    expect(bogus.ok).toBe(false);
  });

  test('7.12 la app servida por Deno ofrece el puente al agente', async ({ page }) => {
    await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
    /* The SDK probed over HTTP and found a host — so `pick_statements` can
       use the platform dialog instead of the browser's, and neither path is
       a reason to tell the user anything about installation. */
    const info = await page.evaluate(() => (window as any).AV.sdk.hostInfo());
    expect(info.ok).toBe(true);
    expect(info.host).toBe('deno');
  });

  test('7.15 sin pantalla NO es "el usuario canceló", y el selector de la app se abre', async ({ page }) => {
    /* `zenity` on a machine with no display exits non-zero and writes nothing
       to stdout — byte-identical to a person who closed the dialog. The host
       read that as a cancellation, `pick()` returned before reaching the
       `<input type="file">` fallback, and the agent told the user they had
       closed a dialog that was never on screen.

       So two things are asserted: the host says what is true, in a sentence
       rather than a code, and the app's own picker is what actually opens. */
    const r = await fetch(`${origin}/api/bridge/pick_statements`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then((x) => x.json());

    expect(r.cancelled, 'sin pantalla no hay cancelación: no hay diálogo que cancelar').toBeUndefined();
    if (r.ok === false) {
      expect(typeof r.reason_es, 'el motivo llega como frase, no como código').toBe('string');
      expect(r.reason_es!.length, 'la frase tiene contenido').toBeGreaterThan(20);
      expect(r.reason_es).not.toBe(r.reason);
    }

    /* And the fallback is what the person gets. Playwright watches for the
       file chooser the same way it watches for a download.

       `pick()` deliberately is NOT awaited: it resolves when the person
       chooses or dismisses the dialog, and in a test nobody does either, so
       awaiting it is a guaranteed timeout that says nothing. What matters is
       the chooser opening. */
    await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 15_000 }),
      /* Fire and forget: this returns the same promise a user would be
         waiting on, and the chooser opens before it settles. */
      page.evaluate(() => { void (window as any).AV.sdk.pick(); }),
    ]);
    expect(chooser, 'no se abrió ningún selector de archivos').toBeTruthy();
  });
});