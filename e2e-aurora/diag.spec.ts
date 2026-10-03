import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Diagnostics, and the four failures that made them necessary.
 * --------------------------------------------------------------
 * The installed app reported nothing. Not "reported little" — nothing at
 * all, and every symptom looked like a design problem:
 *
 * · THE WINDOW RELOADED 153 TIMES IN 22 SECONDS. `host/main.js` navigated
 *   to the instrument from inside a `load` listener, and `load` fires on
 *   every navigation, so navigating fired `load`, which navigated again.
 *   The guard that was supposed to stop it read
 *   `win.webContents?.getURL?.()`; `Deno.BrowserWindow` has no
 *   `webContents` at all (its members are `navigate`, `reload`,
 *   `executeJs`, `openDevtools`, `onload`…), so `!at` was true on every
 *   pass and the guard never once said no. From inside the window that is
 *   "it flickers".
 *
 * · THE PAGE-SIDE REPORTER NEVER RAN. It was an inline `<script>` and the
 *   CSP is `script-src 'self'` with no `'unsafe-inline'`, so the browser
 *   blocked it before its first line. A logger that cannot log is worse
 *   than none: it looked like the page was healthy.
 *
 * · A LOST CONTEXT LEFT THE CANVAS BLANK FOREVER. Nothing anywhere
 *   listened for `webglcontextlost`, so without `preventDefault()` the
 *   browser would not restore it. That is indistinguishable from a CSS
 *   problem: the DOM is perfect and the field is gone.
 *
 * · THREE GL SURFACES STUBBED SILENTLY. `Veil`, `Halo` and `Stage` each
 *   returned an inert object when `getContext('webgl2')` came back null,
 *   which turns "this engine cannot draw the product" into a blank
 *   rectangle and no message.
 *
 * Each test below is one of those, written down so the next release fails
 * here instead of in someone's window.
 */

const URL_APP = 'http://localhost:4321/index.html';
/* `new URL(...).pathname` percent-encodes, and this project's own path
   contains a space — every read came back ENOENT on `Open%20Design`. */
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const host = (p: string) => readFileSync(ROOT + p, 'utf8');

/* Assertions about "this code must not do X" run against CODE. A comment
   explaining the exact mistake is the most useful thing in the file and the
   first thing a naive grep matches, which is how an assertion ends up
   forbidding its own documentation. */
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test.describe('12 · diagnostics', () => {
  test('12.1 the window navigates once, never from a load listener', async () => {
    const src = code(host('host/main.js'));
    /* The loop's shape is the bug, not one call site: a navigation inside
       a `load` handler is a reload loop on any runtime that re-fires the
       event, and this one does. */
    expect(src).not.toMatch(/addEventListener\(\s*['"]load['"]/);
    expect(src).toMatch(/win\.navigate\(\s*`\$\{origin\}\/index\.html`\s*\)\s*;/);
    /* And the API that was probed for a guard has to not exist, or someone
       will reintroduce the guard and the loop with it. */
    expect(src).not.toMatch(/webContents/);
  });

  test('12.2 the page logs through a module, never an inline script', async ({ page }) => {
    const html = host('index.html');
    /* `script-src 'self'` blocks inline scripts outright. The reporter is
       loaded as its own module so `src/util/log.js` installs its listeners
       before the app graph evaluates. */
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).toMatch(/<script type="module" src="src\/util\/log\.js">/);

    await page.goto(URL_APP, { waitUntil: 'load' });
    await page.waitForTimeout(600);
    const out = await page.evaluate(() => {
      const av = (window as unknown as { AV?: Record<string, unknown> }).AV;
      const log = av?.log as { dump(): { k: string; m: string }[] } | undefined;
      return { has: !!log, kinds: log ? log.dump().map((e) => e.k) : [] };
    });
    expect(out.has).toBe(true);
    /* Boot and the GL report are recorded before anything else, so their
       presence proves the module evaluated rather than merely loaded. */
    expect(out.kinds).toContain('boot');
    expect(out.kinds).toContain('gl');
  });

  test('12.3 the log reports what the instrument actually holds', async ({ page }) => {
    await page.goto(URL_APP, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const r = await page.evaluate(() => {
      const av = (window as unknown as { AV: { log: { report(): Record<string, unknown> } } }).AV;
      return av.log.report() as {
        txns: number; loaded: boolean; regions: number;
        canvases: string[]; at: string;
      };
    });
    expect(r.at).toMatch(/^\d+\.\d+$/);
    expect(r.loaded).toBe(true);
    expect(r.txns).toBeGreaterThan(100);
    expect(r.regions).toBeGreaterThan(20);
    /* A canvas with a real box, and the veil among the shown ones. A
       `position:fixed` canvas has no `offsetParent`, so the earlier
       visibility check reported the one canvas certainly on screen as
       hidden. */
    const shown = r.canvases.filter((c) => !c.includes(' off'));
    expect(shown.length).toBeGreaterThanOrEqual(3);
    expect(shown.some((c) => c.startsWith('veil:'))).toBe(true);
    /* And none of the shown ones is a zero-sized buffer. */
    for (const c of shown) {
      const m = c.match(/:(\d+)x(\d+)@/);
      expect(Number(m?.[1] ?? 0)).toBeGreaterThan(0);
      expect(Number(m?.[2] ?? 0)).toBeGreaterThan(0);
    }
  });

  test('12.4 a lost context is caught and the draw stride is whole', async ({ page }) => {
    await page.goto(URL_APP, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const r = await page.evaluate(() => {
      const av = (window as unknown as { AV: Record<string, unknown> }).AV;
      /* Only the canvases that were actually brought up carry a context, and
         only those can have a listener attached. A canvas on a view that has
         never been opened has no GL context at all, and asserting it is
         watched would be asserting that opening a screen is not necessary. */
      const live = [...document.querySelectorAll('canvas')].filter((c) => {
        const box = c.getBoundingClientRect();
        return c.width > 0 && c.height > 0 && box.width > 0 && box.height > 0;
      });
      const watched = live.map((c) => ({
        id: c.id,
        lost: (c as unknown as { __watched?: boolean }).__watched === true,
      }));
      const stage = av.stage as ((id: string) => { count(): string } | null) | undefined;
      const s = stage ? stage('#stage-pulso') : null;
      return { watched, count: s ? s.count() : 'no stage' };
    });
    expect(r.watched.length).toBeGreaterThan(0);
    expect(r.watched.filter((w) => !w.lost).map((w) => w.id)).toEqual([]);

    /* One rect is 9 floats and one segment is 9. Reading 8 produced
       `165.375s` — a fractional count is how a wrong stride announces
       itself rather than hiding. */
    const segs = Number(r.count.split('/')[1]?.replace('s', ''));
    expect(Number.isInteger(segs)).toBe(true);
    expect(segs).toBeGreaterThan(0);
  });

  test('12.5 the host pumps the page log to stdout', () => {
    const src = code(host('host/main.js'));
    expect(src).toMatch(/executeJs/);
    expect(src).toMatch(/AV\.log\.drain\(\)/);
    expect(src).toMatch(/AV\.log\.report\(\)/);
    /* The old transport was a POST to a /__diag route. The page-side half
       of it was an inline script and never ran, so the route was dead code
       that looked like it worked. */
    expect(src).not.toMatch(/__diag/);
  });

  test('12.6 no GL surface stubs silently', () => {
    for (const f of ['src/gl/veil.js', 'src/gl/halo.js', 'src/gl/stage.js']) {
      const src = code(host(f));
      /* Contexts come from ask2D, which says out loud what came back. */
      expect(src, f).not.toMatch(/getContext\(\s*['"]webgl2['"]/);
      expect(src, f).toMatch(/ask2D/);
    }
  });
});
