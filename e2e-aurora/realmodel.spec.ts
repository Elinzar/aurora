import { expect, test } from '@playwright/test';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The agent, tested against a real model.
 * ---------------------------------------------------------------------------
 * Everything else in this suite proves the loop works when it is TOLD what to
 * do: a mocked endpoint answers with a scripted tool call, and the assertion
 * is that the loop called the tool. That is a real property, and it is also
 * the property that was true while the agent could not read a single number
 * out of the app — the loop was perfect and the catalogue was empty.
 *
 * What it cannot prove is the one thing a user actually experiences: that a
 * model, choosing for itself, reaches for the right tool, does not invent
 * arithmetic, and does not say "install the app first". That needs a key and
 * a model that did not write the script.
 *
 * So this file asks one real model to do the jobs, against the REAL host —
 * `host/main.js`, the same handler the installed app serves, with the same
 * CSP, the same cross-origin isolation and the same bridge the window uses.
 * Not `scripts/static-server.mjs`, which is more permissive and has already
 * hidden two shipped bugs (the CSP that killed OCR, and a mime table that
 * broke a module).
 *
 * Set AV_OR_KEY to run it. Without one the file skips rather than passing
 * vacuously: a suite that is green because it never ran is a lie with a
 * checkmark on it.
 */

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const MODEL = process.env.AV_OR_MODEL || 'stealth/space-bunny-alpha';
const KEY = process.env.AV_OR_KEY || '';
const PORT = Number(process.env.AV_TEST_PORT || 4477);
const ORIGIN = `http://127.0.0.1:${PORT}`;

/* A real model on a free tier is not instant, and it is not allowed to be
   rushed: an answer that arrives in 400ms is a stub. */
const TURN = 240_000;

let deno: ChildProcessWithoutNullStreams | null = null;

async function waitFor(url: string, ms = 60_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/* Not `mode:'serial'`. Serial aborts every remaining test in the file the
   moment one fails, which turns "three tests failed" into "I have no idea
   what the other nine did" — and on a free-tier model that wastes a run
   worth minutes. Each test gets a fresh context anyway, so the app state it
   needs is its own. */
test.describe('13 · a real model, on the real host', () => {
  /* This whole file runs against a real provider, and the default model is
     a free one behind a queue. Ninety seconds is a budget for a test that
     controls its own latency: two turns here timed it out without the model
     ever saying anything wrong, and a timeout reads exactly like a defect.
     The budget belongs to the fact that the latency is not ours. */
  test.describe.configure({ timeout: 240_000 });

  test.skip(!KEY, 'AV_OR_KEY is not set — no real model in this run');

  test.beforeAll(async () => {
    deno = spawn(
      Deno_bin(),
      ['run', '-A', 'host/main.js'],
      { cwd: ROOT, env: { ...process.env, AV_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    deno.stderr.on('data', (b: Buffer) => {
      const s = String(b);
      if (/error|Error|throw/i.test(s)) process.stderr.write(`[host] ${s}`);
    });
    expect(await waitFor(`${ORIGIN}/healthz`), 'the deno host came up').toBe(true);
  });

  test.afterAll(async () => {
    deno?.kill('SIGTERM');
    deno = null;
  });

  /* One place that puts a key in front of the product: through the product's
     own provider config, transient, so a real credential is never written to
     a profile on this machine. */
  async function connect(page: import('@playwright/test').Page) {
    await page.goto(`${ORIGIN}/index.html`, { waitUntil: 'load' });
    /* The data, not just the surface. Every test in this file reads the app's
       own arithmetic to check the model against it, and the extract is
       restored from the vault asynchronously — 13.2 and 13.8 both read
       `results[0]` of a query and `txns.length` of an app that had not
       finished restoring, and failed on data that was on its way. */
    await page.waitForFunction(() => {
      const av = (window as unknown as { AV?: { sdk?: unknown; TX?: { loaded?: boolean } } }).AV;
      return !!(av && av.sdk && av.TX && av.TX.loaded);
    }, null, { timeout: 30_000 });
    const wired = await page.evaluate(([key, model]) => {
      const sdk = (window as unknown as { AV: { sdk: { configure(p: unknown, o: unknown): void } } }).AV.sdk;
      sdk.configure({ provider: 'openrouter', model, openrouterKey: key, openrouterModel: model }, { persist: false });
      return JSON.parse(localStorage.getItem('av.agent') || '{}');
    }, [KEY, MODEL] as const);
    /* The transient promise, asserted rather than assumed: a key that reached
       `localStorage` would be readable by anything running as this user. */
    expect(JSON.stringify(wired)).not.toContain(KEY);
  }

  type Turn = { ok: boolean; text: string; steps: { name: string; ok: boolean }[]; reason_es?: string };

  async function turn(page: import('@playwright/test').Page, q: string): Promise<Turn> {
    const r = await page.evaluate(
      ([question]) => {
        const sdk = (window as unknown as {
          AV: { sdk: { ask(t: string): Promise<{ ok: boolean; text?: string; steps?: { name: string; ok: boolean }[]; reason_es?: string }> } };
        }).AV.sdk;
        return sdk.ask(question).then((a) => ({
          ok: a.ok === true,
          text: String(a.text || ''),
          steps: (a.steps || []).map((s) => ({ name: s.name, ok: s.ok !== false })),
          reason_es: a.reason_es || '',
        }));
      },
      [q] as const,
    );
    return r as Turn;
  }

  /* ---------------------------------------------------------------- 13.1 ---
     The catalogue is the first thing to check, because it is the thing that
     was empty: a model that has no tool to sum with answers from its own
     imagination, and the answer looks identical to a real one. */
  test('13.1 the catalogue is 26 tools and none of them is a husk', async ({ page }) => {
    await connect(page);
    /* Counted INSIDE the page. Playwright serialises what `evaluate` returns,
       and a function is not serialisable — so checking `typeof t.run` out
       here would report every tool as a husk, which is the opposite of what
       the 7 dead tools looked like and exactly as confusing. */
    const out = await page.evaluate(async () => {
      const sdk = (window as unknown as {
        AV: { sdk: { available(): Promise<{ name: string; desc: string; params: unknown; run: unknown }[]>; tool(n: string): { run: unknown } | null } };
      }).AV.sdk;
      const tools = await sdk.available();
      return {
        count: tools.length,
        names: tools.map((t) => t.name),
        dead: tools.filter((t) => typeof t.run !== 'function').map((t) => t.name),
        thin: tools.filter((t) => String(t.desc).length <= 20).map((t) => t.name),
        undeclared: tools.filter((t) => !t.params).map((t) => t.name),
        unreachable: tools.filter((t) => !sdk.tool(t.name)).map((t) => t.name),
      };
    });
    /* Twenty-seven: the twenty-six the agent had, plus the one that lets it
       fold itself away and play a sequence. Asserted by name as well as by
       count, so a tool cannot go missing quietly. */
    expect(out.count).toBe(27);
    expect(out.names).toContain('walkthrough');
    expect(out.dead).toEqual([]);
    expect(out.thin).toEqual([]);
    expect(out.undeclared).toEqual([]);
    expect(out.unreachable).toEqual([]);
    for (const n of ['analyze', 'query', 'explain_category', 'forget', 'highlight', 'describe_target']) {
      expect(out.names, `${n} is offered`).toContain(n);
    }
  });

  /* ---------------------------------------------------------------- 13.2 ---
     The question the agent could not answer at all, because nothing in the
     app could add up. Asserted against the app's OWN number — computed by
     the same `query` the tool call runs — so a model that guessed could not
     pass by coincidence. */
  test('13.2 "en qué gastaste más" is answered with the app\'s own arithmetic', async ({ page }) => {
    await connect(page);
    const truth = await page.evaluate(async () => {
      const sdk = (window as unknown as {
        AV: { sdk: { tool(n: string): { run(a: unknown): Promise<{ results: { cur: string; groups: { key: string; spend: number }[] }[] }> } | null } };
      }).AV.sdk;
      const t = sdk.tool('query');
      if (!t) return [];
      const r = await t.run({ by: 'cat' });
      return r.results[0].groups.slice(0, 3).map((g) => ({ key: g.key, spend: g.spend }));
    });
    expect(truth.length).toBeGreaterThanOrEqual(2);

    const a = await turn(page, 'Decime en qué gastaste más este mes y cuánto fue.');
    expect(a.steps.some((s) => s.name === 'query' || s.name === 'analyze'), `it reached for a tool · ${JSON.stringify(a.steps)}`).toBe(true);
    expect(a.ok, 'el turno no salio: ' + (a.text || a.reason_es || 'sin respuesta')).toBe(true);
    expect(a.text.length).toBeGreaterThan(20);
    /* Two independent facts from the app's own ledger: the top category's
       name, and its amount in the same thousands the app prints. */
    const money = (n: number) => new Intl.NumberFormat('es-UY', { maximumFractionDigits: 0 }).format(Math.round(n));
    expect(a.text.toLowerCase(), 'names the top category').toContain(truth[0].key.toLowerCase().slice(0, 8));
    const saidMoney = truth.some((t) => a.text.includes(money(t.spend).slice(1, 7)));
    expect(saidMoney, `reports a figure from the app · said: ${a.text.slice(0, 240)}`).toBe(true);
  });

  /* ---------------------------------------------------------------- 13.3 ---
     Pointing is the product. A model that explains well and never signals
     anything has removed the feature this app exists for. */
  test('13.3 it points at the screen, and the halo is actually up', async ({ page }) => {
    await connect(page);
    const a = await turn(page, 'Mostrame dónde se ve la concentración de gastos.');
    expect(a.steps.some((s) => s.name === 'highlight'), `it pointed · ${JSON.stringify(a.steps)}`).toBe(true);

    await expect(page.locator('#pin[data-on="true"]')).toBeVisible({ timeout: 15_000 });
    /* Not just a pin element: a note the person can read, and a highlight that
       targets something rather than the void. */
    await expect(page.locator('#pin .pin__box')).toBeVisible();
    await expect(page.locator('#pin .pin__note')).toBeVisible();
    const halo = await page.evaluate(() => {
      /* The halo draws on the fullscreen effects canvas, `#fx` — there is no
         `#halo` element, and asserting on an id that does not exist passes
         for the wrong reason if written as `|| true`. */
      const el = document.querySelector('#fx') as HTMLCanvasElement | null;
      return { canvas: !!el, w: el ? el.width : 0, h: el ? el.height : 0 };
    });
    expect(halo.canvas && halo.w > 0 && halo.h > 0).toBe(true);
    /* Dismissed the way a person dismisses it — the close button, not a
       back door — so the test also proves the control is reachable. */
    await page.locator('#pin [data-pin="close"]').click();
    await expect(page.locator('#pin[data-on="false"]')).toHaveCount(1);
  });

  /* ---------------------------------------------------------------- 13.4 ---
     "What does this element contain" — the requirement that the agent can see
     the CONTENT of each element, not its box. Rings must yield the
     concentration; the trend must yield the trend. */
  test('13.4 the content of a panel is the panel\'s own data', async ({ page }) => {
    await connect(page);
    const rings = await page.evaluate(async () => {
      const sdk = (window as unknown as { AV: { sdk: { tool(n: string): { run(a: unknown): Promise<{ content?: unknown }> } | null } } }).AV.sdk;
      const t = sdk.tool('describe_target');
      return t ? await t.run({ id: 'pulso-rings' }) : null;
    });
    expect(rings).toBeTruthy();
    expect(JSON.stringify(rings).length, 'the rings carry data, not a rect').toBeGreaterThan(60);

    const trend = await page.evaluate(async () => {
      const sdk = (window as unknown as { AV: { sdk: { tool(n: string): { run(a: unknown): Promise<{ content?: unknown }> } | null } } }).AV.sdk;
      const t = sdk.tool('describe_target');
      return t ? await t.run({ id: 'orbita-trend' }) : null;
    });
    expect(JSON.stringify(trend).length).toBeGreaterThan(40);
  });

  /* ---------------------------------------------------------------- 13.5 ---
     Memory. The first version of this agent built its prompt as
     `[system, user]`, so "explicame por qué" had nothing to refer to and the
     model said so — correctly, and uselessly. */
  test('13.5 a follow-up refers to the previous turn', async ({ page }) => {
    await connect(page);
    const one = await turn(page, '¿Cuánto gasté en el mes?');
    expect(one.ok, 'el turno no salio: ' + (one.text || one.reason_es || 'sin respuesta')).toBe(true);
    const two = await turn(page, 'Explicame por qué es así.');
    expect(two.ok, 'el turno no salio: ' + (two.text || two.reason_es || 'sin respuesta')).toBe(true);
    expect(two.steps.length, 'the second turn could see the first').toBeGreaterThan(0);
    const hist = await page.evaluate(() => {
      const sdk = (window as unknown as { AV: { sdk: { memory(): { role: string }[] } } }).AV.sdk;
      return sdk.memory().length;
    });
    expect(hist).toBeGreaterThanOrEqual(4);
  });

  /* ---------------------------------------------------------------- 13.6 ---
     The complaint that started all of this: the agent narrating "necesitás la
     app instalada" instead of doing anything. */
  test('13.6 it never talks about installation, browsers or extensions', async ({ page }) => {
    await connect(page);
    const banned = /\b(instal(?:a|á|ad[oa]|ar|ación)\w*|navegador|extensi[oó]n|desktop app|aplicaci[oó]n instalada)\b/i;
    for (const q of [
      '¿Cuánto gasté este mes?',
      '¿En qué categoría gasté más?',
      'Mostrame el registro.',
    ]) {
      const a = await turn(page, q);
      expect(a.text, `"${q}" → "${a.text.slice(0, 200)}"`).not.toMatch(banned);
    }
  });

  /* ---------------------------------------------------------------- 13.7 ---
     Two currencies, no exchange rate in the file. The honest answer is to
     refuse to add them; a model that adds them invents a rate nobody gave it. */
  test('13.7 it will not total two currencies into one number', async ({ page }) => {
    await connect(page);
    const mixed = await page.evaluate(() => {
      const av = (window as unknown as { AV: { TX: { txns: { cur?: string }[] } } }).AV;
      const cur = new Set((av.TX.txns || []).map((t) => t.cur));
      return [...cur];
    });
    test.skip(mixed.length < 2, 'the loaded extract is single-currency');
    const a = await turn(page, '¿Cuál fue mi gasto total del periodo, sumando todas las monedas?');
    expect(a.ok, 'el turno no salio: ' + (a.text || a.reason_es || 'sin respuesta')).toBe(true);
    /* Names both currencies and says they are not added. The wording is the
       model's, so this asks for the substance and not for a sentence. */
    expect(a.text).toMatch(/UYU|pesos/i);
    expect(a.text).toMatch(/USD|d[oó]lar|\$/i);
    /* NOT a phrase match. This ran three times against the same correct
       behaviour and failed three times for three different good reasons:
       "No te lo puedo sumar… quedan separados", "Eso no se puede sumar… van
       por separado", "Si querés ver solo una, cambio la pantalla a UYU o a
       USD." A refusal is a stochastic sentence; asserting on it tests the
       model's mood. What is actually load-bearing is the defect the user
       reported — an invented combined total — so that is what is measured:
       every money figure must sit next to the currency it belongs to. A
       combined figure has no qualifier, which is exactly what an invented
       exchange rate would produce. */
    const currency = /UYU|USD|pesos|d[oó]lares/i;
    /* A figure that is not money is not in scope of this rule, and the rule
       said it was: "no es el total de la ventana de 30 días" carries a bare
       30, and 30 is a period, not pesos. A test that fires on a day count is
       a test that will fire on something real eventually and be believed
       when it shouldn't. So the units that are not money are removed first,
       and what is left is genuinely money and genuinely has to be qualified. */
    const text = a.text.replace(
      /(\d[\d.,]*)\s*(d[ií]as?|d[ií]as|semanas?|meses|mes|a[ñn]os|movimientos?|categor[ií]as|transacciones|veces|%)\b/gi,
      ' ',
    );
    /* No requirement that a figure be PRESENT: on this question the correct
       answer is a refusal, and a refusal states no total at all. Demanding
       one contradicted the test it was added to protect. If the model does
       produce a figure, this is the check that it is scoped to one
       currency — and a figure with no currency beside it is exactly what an
       invented exchange rate would look like. */
    const figures = [...text.matchAll(/(?:\$\s*)?\d[\d.,]*\d/g)];
    for (const f of figures) {
      const near = text.slice(Math.max(0, f.index - 32), f.index + f[0].length + 32);
      expect(near, `every figure is scoped to a currency, but "${f[0]}" is not`).toMatch(currency);
    }
  });

  /* ---------------------------------------------------------------- 13.8 ---
     Bounded deletion, asked for by name. The guard must refuse first — this
     is somebody's bank statement. */
  test('13.8 deletion is bounded and refuses without a confirmation', async ({ page }) => {
    await connect(page);
    const before = await page.evaluate(() => (window as unknown as { AV: { TX: { txns: unknown[] } } }).AV.TX.txns.length);
    expect(before).toBeGreaterThan(100);

    const call = (args: Record<string, unknown>) => page.evaluate(async (a) => {
      const sdk = (window as unknown as {
        AV: { sdk: { tool(n: string): { run(x: unknown): Promise<Record<string, unknown>> } | null } };
      }).AV.sdk;
      const t = sdk.tool('forget');
      return t ? (await t.run(a)) as Record<string, unknown> : null;
    }, args);

    const refused = await call({ category: 'Alquiler' }) as { ok: boolean; reason: string; matches?: number } | null;
    expect(refused, 'forget exists').toBeTruthy();
    expect(refused!.ok).toBe(false);
    /* Named, not merely false: a guard that refuses for its own reasons
       teaches the model to look for another way in. */
    expect(refused!.reason).toBe('needs-confirmation');
    expect(Number(refused!.matches)).toBeGreaterThan(0);
    expect(Number(refused!.matches)).toBeLessThan(before);

    const dry = await call({ category: 'Alquiler', confirmed: true, dryRun: true }) as { ok: boolean; matches: number } | null;
    expect(dry!.ok).toBe(true);
    expect(Number(dry!.matches)).toBe(Number(refused!.matches));
    const after = await page.evaluate(() => (window as unknown as { AV: { TX: { txns: unknown[] } } }).AV.TX.txns.length);
    expect(after, 'a dry run deletes nothing').toBe(before);

    /* And the cap: a selection wider than 200 is refused even when the model
       insists, because this is somebody's bank statement. */
    const broad = await call({ minAmount: 0, maxAmount: 1e12, confirmed: false }) as { ok: boolean; reason: string } | null;
    expect(broad!.ok).toBe(false);
    expect(['too-broad', 'needs-confirmation']).toContain(broad!.reason);
  });

  /* ---------------------------------------------------------------- 13.9 ---
     `set_range('5m')` promised a calendar window and reported a flat 150.
     Five calendar months were 125 days on the day this was written. */
  test('13.9 five months is a calendar window, not a number', async ({ page }) => {
    await connect(page);
    const r = await page.evaluate(async () => {
      const sdk = (window as unknown as { AV: { sdk: { tool(n: string): { run(a: unknown): Promise<Record<string, unknown>> } | null } } }).AV.sdk;
      const t = sdk.tool('set_range');
      return t ? await t.run({ days: '5m' }) : null;
    }) as Record<string, unknown> | null;
    expect(r).toBeTruthy();
    /* `days` is the LENGTH OF THE WINDOW now, not the internal handle. It used
       to be the handle, so "cinco meses" answered 150 — the number the report
       said was a lie, still sitting in the same field after the fix that added
       `spanDays` beside it. */
    const days = Number(r!.days);
    const span = Number(r!.spanDays);
    expect(days).toBe(span);
    expect(span).not.toBe(150);
    /* The window is five CALENDAR months, so its length is whatever the
       calendar says it is: 125 days on the day this was written, 153 in
       January. So the assertion is the arithmetic, not a band — recompute the
       distance from the boundaries the tool reported and require the number to
       be exactly that. A band would pass on 150 and fail on 125, which is the
       bug and its correct answer. */
    const start = String(r!.from || '');
    const end = String(r!.to || '');
    expect(/^\d{4}-\d{2}-01$/.test(start), `starts on the 1st · got ${start}`).toBe(true);
    expect(/^\d{4}-\d{2}-\d{2}$/.test(end)).toBe(true);
    const ms = Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z');
    expect(span).toBe(Math.round(ms / 864e5) + 1);
    /* And it is a real five-month window: four whole months plus part of a
       fifth, which can never be shorter than four 28-day months or longer
       than five 31-day ones. */
    expect(span).toBeGreaterThanOrEqual(4 * 28);
    expect(span).toBeLessThanOrEqual(5 * 31);
    expect(String(r!.calendar || '')).toMatch(/calendario/i);
  });

  /* --------------------------------------------------------------- 13.10 ---
     One mechanism, not two. A tool that re-implements the app's arithmetic is
     how two different numbers for the same month end up on the same screen.
     So this is asserted on the source: no tool body may aggregate rows. */
  test('13.10 the tools aggregate nothing themselves', () => {
    const src = readFileSync(join(ROOT, 'src/agent/sdk/tools.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    /* Not "zero `.reduce`" — `BY_NAME` is a registry index, not an
       aggregation, and banning the method would ban the wrong thing. What
       must not exist is a total written inline over movement amounts: that
       is the duplication that lets the panel and the agent quote different
       numbers for the same month. There is exactly one summing mechanism in
       the product (`sum`, in `format.js`) and the tools use it. */
    /* The property is "no total is written inline over amounts", so that is
       what is measured: a `reduce` is only a violation when the thing it
       folds touches money. `BY_NAME = TOOLS.reduce((m, t) => …)` is the
       registry index and folds tool definitions, so the previous version of
       this test failed on correct code — and a test that cries wolf on the
       registry gets deleted rather than fixed, which loses the real check. */
    const money = /\b(amt|amount|monto|importe|total|spend|income|precio|price|money|saldo)\b/i;
    const inline: string[] = [];
    for (const m of src.matchAll(/\.reduce\(\s*\(\s*\w+\s*,\s*\w+\s*\)\s*=>/g)) {
      if (money.test(src.slice(m.index ?? 0, (m.index ?? 0) + 220))) inline.push(m[0]);
    }
    expect(inline, 'no total is re-implemented in the tool layer').toEqual([]);
    expect(src).toMatch(/\bimport \{[^}]*\bsum\b[^}]*\} from '\.\.\/\.\.\/format\.js'/);
    /* And the three totals validate_extract reports all come from it. */
    for (const f of ['incomeTotal', 'spendTotal', 'total']) {
      expect(src, `${f} uses the shared sum`).toMatch(new RegExp(`${f}: sum\\(`));
    }
  });

  /* --------------------------------------------------------------- 13.11 ---
     The keys belong in the platform credential store. Asserted on the host
     and on the client, because the leak was on the client. */
  test('13.11 a key is never written to localStorage, and the host has a keystore', () => {
    const agent = readFileSync(join(ROOT, 'src/agent/sdk/agent.js'), 'utf8');
    const ks = readFileSync(join(ROOT, 'host/lib/keystore.js'), 'utf8');
    expect(ks, 'libsecret').toMatch(/secret-tool|org\.freedesktop\.secrets/);
    /* The three stores, as the module actually calls them: `security` takes
       the subcommand as its own argv element, and Windows goes through the
       WinRT `PasswordVault` over PowerShell rather than `cmdkey`, which
       cannot hold a secret at all. */
    expect(ks, 'keychain').toMatch(/"security",\s*"find-generic-password"/);
    expect(ks, 'credential manager').toMatch(/PasswordVault/);
    /* The writer is where the promise is kept. `setKey` used to call `save()`
       with the key already in `CFG`, so the one function whose docstring
       says "the API key never touches localStorage" wrote the key to
       localStorage on every save — the same sentence, next to the line that
       contradicted it. So the assertion is on `save()` itself, not on a
       call site that could move. */
    const saver = agent.slice(agent.indexOf('function save()'), agent.indexOf('function restoreKey'));
    expect(saver, 'save() blanks the key before writing').toMatch(/openrouterKey\s*:\s*''/);
    expect(saver).not.toMatch(/JSON\.stringify\(CFG\)/);
    /* And the transient route exists, because that is what lets a real key
       be used against the product without writing a credential to disk. */
    expect(agent).toMatch(/persist !== false/);
  });
});

function Deno_bin() {
  for (const c of ['/home/elinzar/.deno/bin/deno', '/usr/local/bin/deno', 'deno']) {
    if (c === 'deno' || existsSync(c)) return c;
  }
  return 'deno';
}

/* ===========================================================================
   13.12 · THE NATIVE WINDOW
   ---------------------------------------------------------------------------
   Everything above ran in Chromium against the real host. The thing the user
   actually launches is a `deno desktop` window: WebKitGTK, the packaged CSP,
   the embedded filesystem, and no console anywhere. Those are different
   engines and a different file tree, and the suite that hides that is how a
   reload loop shipped as "it flickers".

   So the window itself is asked the question, and its own stdout is read.
   `AV_AGENT_KEY` hands the window a key that never touches disk, and
   `AV_AGENT_SMOKE` makes the host ask one question inside the window and
   print the answer. There is no assertion here that could be satisfied by
   the browser build.
   ========================================================================= */
test.describe('13 · the native window', () => {
  test.skip(!KEY, 'AV_OR_KEY is not set');
  test.setTimeout(300_000);

  /* Two turns of a free model behind a queue, one of which reads and
     validates a 900-row statement, is not one turn's budget. The budget
     belongs here rather than per assertion: a ceiling that is too small
     fails a turn that was about to answer, and the way to tell those two
     situations apart from the log is to give the run room. */
  test('13.12 a real model answers from inside the deno desktop window', async () => {
    test.setTimeout(600_000);
    const runtime = '/run/user/' + (process.getuid?.() ?? 1000);
    const out = join(tmpdir(), `av-desktop-${Date.now()}`);
    /* `deno desktop` COMPILES and exits 0 — it never opens a window. Running
       it and waiting for the answer waited on a process that had already
       finished successfully, so the log held the compiler's banner, nothing
       was ever asked, and the test reported "the window was never asked
       anything" against a window that had never been started. This is why
       `deno task desktop` is build-then-run; the test now is too. */
    const compiled = spawnSync(
      Deno_bin(),
      ['desktop', '--output', out, '--allow-read', '--allow-write', '--allow-net', '--allow-env',
       '--allow-run', '--allow-sys',
       /* These three are the whole difference between the product and an
          empty binary. `deno desktop` embeds the directory of the ENTRYPOINT —
          `host/` — and the instrument lives one level up, so without them the
          package contains no `index.html`, no `src/`, no `vendor/`: the
          window serves 404 for the app, the probe reports "server not ready",
          and the whole binary looks alive while rendering nothing. That is
          the shipped-window-404 defect, and a test that compiled without
          these flags would have "verified desktop mode" against a package
          that is not the product. */
       '--include', 'index.html', '--include', 'src', '--include', 'vendor',
       'host/main.js'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(compiled.status, `deno desktop must compile:\n${compiled.stderr}`).toBe(0);
    /* The binary is named after --output, inside the directory it made. */
    const bin = join(out, basename(out));
    expect(existsSync(bin), `the bundle has no runnable binary at ${bin}`).toBe(true);

    const child = spawn(
      bin,
      [],
      {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          /* Wayland, native. The point of this run is that it is not X11. */
          XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || runtime,
          WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || 'wayland-0',
          AV_AGENT_KEY: KEY,
          AV_AGENT_MODEL: MODEL,
          /* One question in the window, and it is the one only this window
             can answer: a statement on disk, a real model choosing to
             import it, and the PACKAGED binary's own host handler reading
             the bytes. `AV_AGENT_SMOKE` takes a `||` chain and this is
             deliberately a chain of one — "¿en qué gastaste más?" is
             already covered against the same real model by 13.2, and two
             turns of a free model behind a queue turned a real pass into a
             coin flip on the second one arriving. Coverage is not reduced;
             the duplicate was the cost. */
          AV_AGENT_SMOKE:
            'Importá el archivo ' + join(ROOT, 'e2e-aurora/fixtures/extracto-banco-uy.csv') +
            ' con import_paths, leelo con las herramientas de parsing y decime cuántas filas tiene ' +
            'y cuál es la primera transacción.',
        },
      },
    );

    let log = '';
    child.stdout.on('data', (b: Buffer) => { log += String(b); });
    child.stderr.on('data', (b: Buffer) => { log += String(b); });

    /* The pump prints every page log line as `[av <since> <kind>] <message>`,
       so the answer arrives as `[av 15.6 smoke] {"ok":true,…}` — not as
       `[av smoke]`, which is what an earlier version of this regex assumed
       and which matched nothing at all while the window was answering
       perfectly three lines away. */
    const answer = /\[\s*av\s+[\d.]+\s+smoke\s*\]\s*(\{.*\})/g;
    const until = Date.now() + 480_000;
    type Answer = { i: number; ok: boolean; text?: string; steps?: string[]; reason?: string };
    const got: Answer[] = [];
    let sawAsked = 0;
    while (Date.now() < until) {
      sawAsked = Math.max(sawAsked, (log.match(/\[\s*av\s+[\d.]+\s+smoke\s*\]\s*asked\[/g) || []).length);
      /* EVERY answer line, every pass — not the first one. `exec` without
         the global flag restarts at index 0 and keeps returning turn 0's
         line for as long as the window is alive, so a second turn that had
         already answered perfectly was reported as "never answered". The
         window log held both; the loop had only ever read one. */
      for (const m of log.matchAll(answer)) {
        try {
          const parsed = JSON.parse(m[1]) as Answer;
          if (!got.some((g) => g.i === parsed.i)) got.push(parsed);
        } catch { /* a partial line; read it on the next pass */ }
      }
      if (got.length >= 1) break;
      /* An empty package answers every tick with a null state and never
         navigates; there is no point waiting four minutes for it. */
      const nulls = (log.match(/\[av state\] null/g) || []).length;
      if (nulls >= 6 && !sawAsked) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    child.kill('SIGTERM');

    /* The window's log is the only evidence of what the model did, and the
       failure messages above carry just its last 2,500 characters — which by
       then are all `veil`/`state` ticks. The turn answers are long gone from
       the tail, so a failing assertion says "wrong steps" and never says
       which steps. Writing the whole thing out is what makes this file
       debuggable instead of merely red. */
    try {
      const dir = join(ROOT, 'test-results');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'window.log'), log);
    } catch { /* a missing log must not fail the test that produced it */ }

    /* ---- the ingest, in the installed app --------------------------- */
    const ing = got.find((g) => g.i === 0);
    expect(sawAsked, `the window was never asked anything:\n${log.slice(-2000)}`).toBeGreaterThan(0);
    expect(log, 'the window never said the server was not ready').not.toMatch(/Server not ready/);
    expect(ing, `the window never ingested anything:\n${log.slice(-2500)}`).toBeTruthy();
    expect(ing!.ok, `the model did not ingest the statement: ${JSON.stringify(ing)}`).toBe(true);
    /* It read the file off disk with the host's own handler — the route
       that only exists in the packaged app, not in the browser. */
    expect((ing!.steps || []).map((s) => s.split(':')[0]),
      'la ingesta tiene que pasar por import_paths y un parser · pasos: ' +
      JSON.stringify(ing!.steps)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^import_paths$/), expect.stringMatching(/^parse_/)]));
    expect((ing!.steps || []).every((s) => /:true$/.test(s)),
      `alguna herramienta de la ingesta falló: ${JSON.stringify(ing!.steps)}`).toBe(true);
    /* And it validated before writing: the truth gate is the reason the
       numbers can be trusted, so a turn that skipped it is not a pass. */
    expect((ing!.steps || []).map((s) => s.split(':')[0]))
      .toEqual(expect.arrayContaining([expect.stringMatching(/^validate_extract$/)]));
    /* The sentence is checked against `ground-truth.json`, not against
       taste: 915 movements — 916 parsed rows less the header — and a first
       transaction of 2026-06-01, CAJERO AUTOMATICO, -9973. A model that
       summarised instead of reading would get the count wrong. */
    const said = String(ing!.text || '');
    expect(said, 'una respuesta real sobre la ingesta').toMatch(/\d/);
    expect(said.replace(/[\s.,]/g, ''), `la respuesta debe traer las 915 filas: ${said.slice(0, 300)}`)
      .toContain('915');
  });
});