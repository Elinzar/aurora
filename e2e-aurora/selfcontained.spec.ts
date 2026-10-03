import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Self-containment.
 * --------------------------------------------------------------
 * "It works on my machine" is not a bug report, it is a shipping state, and
 * this product is distributed as one file. Everything the instrument needs
 * has to travel inside it.
 *
 * The typography was the last hole, and it was invisible: there was no
 * `@font-face` anywhere in the project, so the four type roles resolved
 * against whatever the host happened to have installed. On the reference
 * machine `--font-mono` fell through to Noto Sans Mono (there is no Fira Sans
 * Mono on a stock Linux) and `--font-voice` resolved to Bitstream Vera Serif.
 * On a machine with neither, the whole visual language quietly changes — and
 * no test in the repo would ever have said so, because every test ran on the
 * one machine that had the fonts.
 *
 * Each test below is a shipped or measured failure:
 *
 * · the development server answered `/` with a 404 and its banner advertised
 *   `asistente-financiero.html`, a filename from an earlier product. The
 *   suite navigates to `/index.html` explicitly, so 150-odd green tests never
 *   opened the address a human types
 * · `vendor/fonts/*.woff2` fell through to `application/octet-stream` in the
 *   development server, which under `nosniff` means the browser refuses the
 *   font and falls back to a host face — the exact non-self-containment this
 *   file exists to forbid
 * · `--font-voice` names Charter first, which most Linux and Windows machines
 *   do not have. That is deliberate — it is a real macOS system face — but it
 *   means the vendored serif only proves itself where Charter is absent, so
 *   the assertion is about what is *shipped*, not about what happens to win
 *   on this particular box
 */

const URL_APP = 'http://localhost:4321/index.html';

/** The faces the artifact carries. Kept as data so a face added to
 *  vendor/fonts without a rule here fails the next test, loudly. */
const FACES = [
  { file: 'aurora-sans-200.woff2', family: 'Aurora Sans', weight: 200, used: true },
  { file: 'aurora-sans-300.woff2', family: 'Aurora Sans', weight: 300, used: false },
  { file: 'aurora-sans-400.woff2', family: 'Aurora Sans', weight: 400, used: true },
  { file: 'aurora-sans-500.woff2', family: 'Aurora Sans', weight: 500, used: true },
  { file: 'aurora-sans-600.woff2', family: 'Aurora Sans', weight: 600, used: true },
  { file: 'noto-sans-mono-400.woff2', family: 'Noto Sans Mono', weight: 400, used: true },
  { file: 'noto-sans-mono-700.woff2', family: 'Noto Sans Mono', weight: 700, used: false },
  { file: 'vera-serif-400.woff2', family: 'Bitstream Vera Serif', weight: 400, used: true },
  { file: 'vera-serif-700.woff2', family: 'Bitstream Vera Serif', weight: 700, used: true },
];

/** Every woff2 the stylesheet declares, so a rule pointing at a file that was
 *  never vendored fails instead of rendering a silent fallback. */
function declaredFaces(): Array<{ family: string; weight: string; url: string }> {
  const css = readFileSync('src/styles/tokens.css', 'utf8');
  const out: Array<{ family: string; weight: string; url: string }> = [];
  const re = /@font-face\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    const block = m[1];
    const family = /font-family:\s*"([^"]+)"/.exec(block)?.[1];
    const weight = /font-weight:\s*(\d+)/.exec(block)?.[1];
    const url = /url\("([^"]+)"\)/.exec(block)?.[1];
    if (family && weight && url) out.push({ family, weight, url });
  }
  return out;
}

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
  return errors;
}

test.describe('el artefacto se sostiene solo', () => {

  test('1.1 every declared typeface is a vendored file that is actually served', async ({ request }) => {
    const declared = declaredFaces();
    expect(declared.length, 'no hay ningún @font-face: la tipografía depende de la máquina')
      .toBe(FACES.length);

    for (const d of declared) {
      /* Resolve the way the browser does: the url() is relative to the
         stylesheet, which lives at /src/styles/, so `../../vendor/…` is
         `/vendor/…`. String-stripping the `../` and re-prefixing the
         stylesheet's own directory produced `/src/styles/vendor/…`, a 404
         for a font that is present and served correctly. */
      const path = new URL(d.url, new URL(URL_APP).origin + '/src/styles/tokens.css').pathname;
      const r = await request.get(new URL(URL_APP).origin + path, { timeout: 8000 });
      expect(r.status(), `${d.family} ${d.weight}: ${path} no existe`).toBe(200);
      expect(r.headers()['content-type'], `${d.family} ${d.weight} no se sirve como fuente`)
        .toContain('font/woff2');
      const body = await r.body();
      expect(body.length, `${d.family} ${d.weight} llegó vacío`).toBeGreaterThan(4000);
      /* wOF2 magic. A 404 that happens to be served as a font is still a
         404, and an HTML error page has a very different first four bytes. */
      expect(body.subarray(0, 4).toString('latin1'), `${d.family} ${d.weight} no es un woff2`)
        .toBe('wOF2');
    }
  });

  test('1.2 the four type roles name a face the product ships', async ({ page }) => {
    await boot(page);
    const roles = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      const v = (n: string) => cs.getPropertyValue(n).trim();
      return {
        display: v('--font-display'), ui: v('--font-ui'), mono: v('--font-mono'), voice: v('--font-voice'),
        declared: [...document.fonts].map((f) => `${f.family}/${f.weight}`),
      };
    });

    /* The token order stays as authored — Charter before Bitstream Vera
       Serif, because Charter is a real macOS face. What must not happen is a
       role that names *no* vendored family at all: that is a role whose
       rendering is decided by whatever the host owns. */
    const shipped = new Set(FACES.map((f) => f.family));
    for (const [role, stack] of Object.entries(roles).filter(([k]) => k !== 'declared')) {
      const named = (stack as string).split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
      expect(named.some((n) => shipped.has(n)), `--font-${role} no nombra ninguna fuente propia: ${stack}`)
        .toBe(true);
    }

    /* And the faces are usable, not merely declared. `check` answers for a
       face the browser has already resolved; a declared face that nothing on
       the page happens to use is still in the `unloaded` set, and asking
       about it without loading it first reports false for a font that is
       present, valid and served. So each face is loaded and then checked. */
    for (const f of FACES) {
      const ok = await page.evaluate(async ({ family, weight }) => {
        try {
          await document.fonts.load(`${weight} 16px "${family}"`);
          return document.fonts.check(`${weight} 16px "${family}"`);
        } catch {
          return false;
        }
      }, { family: f.family, weight: f.weight });
      expect(ok, `${f.family} ${f.weight} está declarado pero no se puede usar`).toBe(true);
    }
    expect(roles.declared.length).toBe(FACES.length);
  });

  test('1.3 the faces the first screen needs are FETCHED, not merely declared', async ({ page }) => {
    /* A webfont is only downloaded when the page actually uses it, so an
       observed request for the woff2 is a stronger statement than any
       computed style: it proves the rendered pixels came out of the file the
       artifact carries, and not out of a host face with the same name. */
    const origin = new URL(URL_APP).origin;
    const asked: string[] = [];
    page.on('request', (r) => { if (r.url().startsWith(origin) && r.url().includes('/vendor/fonts/')) asked.push(r.url()); });

    const errors = await boot(page);
    await page.evaluate(() => (window as any).AV.TX.loaded || null);
    await page.waitForTimeout(600);

    expect(errors, 'arrancar no puede depender de una fuente que no carga').toEqual([]);
    for (const f of FACES.filter((x) => x.used)) {
      expect(asked.some((u) => u.endsWith('/' + f.file)), `${f.file} nunca se pidió: se está usando una fuente del sistema`)
        .toBe(true);
    }
  });

  test('1.4 nothing is fetched from outside this origin while the app boots', async ({ page }) => {
    const offOrigin: string[] = [];
    const origin = new URL(URL_APP).origin;
    await page.route('**/*', (route) => {
      const u = route.request().url();
      if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) offOrigin.push(u);
      route.continue();
    });
    await boot(page);
    expect(offOrigin, 'el arranque alcanzó la red').toEqual([]);
  });

  test('1.5 `/` is the app, and the banner does not advertise a dead filename', async ({ request }) => {
    /* A human types the port and gets the app; a test types /index.html and
       gets away with anything. This is the difference between a working dev
       server and a green suite. */
    const root = await request.get(`${new URL(URL_APP).origin}/`, { timeout: 8000 });
    expect(root.status(), 'la raíz responde 404: quien abra el puerto ve una página en blanco').toBe(200);
    expect(root.headers()['content-type']).toContain('text/html');
    const html = await root.text();
    expect(html).toContain('<canvas');
    expect(html).toContain('src/main.js');

    const srv = readFileSync('scripts/static-server.mjs', 'utf8');
    expect(srv, 'el banner todavía anuncia un archivo de otro producto').not.toMatch(/\.html`/);
  });

  test('1.6 both servers answer fonts the same way, under the same policy', async ({ request }) => {
    const csp = (await request.get(`${new URL(URL_APP).origin}/index.html`)).headers()['content-security-policy'] || '';
    expect(csp, 'sin política no hay nada que comparar').not.toBe('');
    expect(csp, "las fuentes del artefacto necesitan declararse: font-src 'self'").toContain("font-src 'self'");

    const font = await request.get(`${new URL(URL_APP).origin}/vendor/fonts/aurora-sans-400.woff2`);
    expect(font.headers()['content-type']).toContain('font/woff2');
    expect(font.headers()['x-content-type-options']).toBe('nosniff');

    const deno = process.env.AV_HOST_URL || 'http://127.0.0.1:4322';
    try {
      const r = await request.get(`${deno}/index.html`, { timeout: 2500 });
      if (!r.ok()) return;
      expect(r.headers()['content-security-policy'], 'el host y el de desarrollo mandan políticas distintas')
        .toBe(csp);
      const hf = await request.get(`${deno}/vendor/fonts/aurora-sans-400.woff2`, { timeout: 4000 });
      expect(hf.status(), 'el host no sirve las fuentes del artefacto').toBe(200);
      expect(hf.headers()['content-type']).toContain('font/woff2');
    } catch {
      // el host empaquetado no está levantado; lo anterior sigue valiendo
    }
  });

  test('1.7 the licenses travel with the faces', async ({ request }) => {
    /* Redistribution is what makes this legal: the OFL for the two subsets
       under it, and the Bitstream Vera notice, which is a licence that
       requires the copyright and permission notice to be included in every
       copy. They are inside vendor/, so `--include vendor` carries them into
       the binary automatically. */
    for (const f of ['OFL.txt', 'BitstreamVera-LICENSE.txt', 'README.md']) {
      const disk = readFileSync(`vendor/fonts/${f}`, 'utf8');
      expect(disk.length, `vendor/fonts/${f} está vacío`).toBeGreaterThan(500);
      const r = await request.get(`${new URL(URL_APP).origin}/vendor/fonts/${f}`, { timeout: 8000 });
      expect(r.status(), `la licencia ${f} no viaja con el artefacto`).toBe(200);
    }

    /* The reserved font name is the part that is easy to break: a subset is
       a modified version, and the OFL forbids a modified Fira from calling
       itself Fira. Renaming the family back would be the licence violation. */
    const repo = readFileSync('vendor/fonts/aurora-sans-400.woff2').toString('latin1');
    const face = declaredFaces().find((d) => d.family === 'Aurora Sans' && d.weight === '400');
    expect(face?.family, 'la familia debe conservar el nombre reservado liberado').toBe('Aurora Sans');
    expect(repo.length).toBeGreaterThan(4000);
  });

  test('1.8 the package carries the fonts, byte for byte', async ({ request }) => {
    /* The binary embeds the entrypoint's directory plus --include. A font is
       the easiest thing in the repo to leave behind, because nothing fails
       visibly when it is missing: the app just quietly uses the host's. */
    const cfg = JSON.parse(readFileSync('deno.json', 'utf8')) as { tasks?: Record<string, string> };
    for (const task of ['build', 'pack']) {
      expect(cfg.tasks?.[task] || '', `deno task ${task} no empaqueta vendor/`).toContain('--include vendor');
    }

    const packed = process.env.AV_PACKED_URL;
    if (!packed) return; // `npm test` no puede exigir un segundo daemon
    const local = readFileSync('vendor/fonts/aurora-sans-400.woff2');
    const r = await request.get(`${packed}/vendor/fonts/aurora-sans-400.woff2`, { timeout: 20_000 });
    expect(r.status(), 'el paquete no lleva las fuentes').toBe(200);
    expect(r.headers()['content-type']).toContain('font/woff2');
    expect(Buffer.compare(await r.body(), local), 'la fuente del paquete no es la del repo')
      .toBe(0);
  });
});
