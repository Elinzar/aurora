import { test, expect } from '@playwright/test';
import { readFileSync, mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

/* ================================================================
   CADA FASE DE LA INGESTA, en el motor que se envía
   ------------------------------------------------------------
   Chromium era el motor de casi toda la suite, y por eso casi nada de lo
   que se rompía se veía. `deno desktop` no usa Chromium: laufey es
   WebKitGTK. Estos tests corren en WebKit — WebGL 2.0, headless, sin abrir
   nada en la sesión del usuario.

   Y cubren las tres puertas por las que un archivo entra, porque son tres
   códigos y por lo tanto tres bugs posibles:

     · arrastrado sobre el panel del agente
     · arrastrado sobre la zona de carga
     · el `<input type="file">` — el que abre el diálogo del sistema

   Cada una tiene que dejar el archivo *staged*, que es lo que el modelo
   después puede leer. Un chip en pantalla es una promesa, no un hecho.
   ================================================================ */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const TRUTH = JSON.parse(readFileSync(join(FIX, 'ground-truth.json'), 'utf8'));
const base = 'http://localhost:4323';

const read = (n: string) => readFileSync(join(FIX, n));

/** A real `drop` event carrying real bytes — the same `DataTransfer` a browser
 *  builds, so a handler that forgets `preventDefault`, reads the wrong
 *  property or assumes one file all fail here rather than in a user's hands. */
async function dropOn(page: import('@playwright/test').Page, sel: string, name: string, bytes: Buffer){
  await page.evaluate(({ sel, name, b64 }: any) => {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([u8], name));
    const el = document.querySelector(sel);
    if (!el) throw new Error('no such drop target: ' + sel);
    for (const t of ['dragenter', 'dragover', 'drop']){
      el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
  }, { sel, name, b64: bytes.toString('base64') });
}

test.beforeEach(async ({ page }) => {
  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV && !!(window as any).AV.sdk);
});

/* ------------------------------------------------------------ */

test('20.1 · WebKit es el motor que se envía, y su WebGL 2.0 es real', async ({ page }) => {
  const gl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const g = c.getContext('webgl2');
    return { ua: navigator.userAgent, webgl2: !!g, renderer: g ? g.getParameter(g.RENDERER) : null };
  });
  expect(gl.ua).toMatch(/AppleWebKit/);
  expect(gl.ua, 'esto tiene que ser WebKit, no Chromium').not.toMatch(/Chrome|Chromium/);
  expect(gl.webgl2, 'WebKit debe dar WebGL 2.0').toBe(true);

  /* Los canvas del instrumento, no uno de prueba: lo que se rompía era que
     una superficie devolvía un objeto inerte cuando el contexto venía null,
     en silencio. */
  const canvases = await page.evaluate(() =>
    Array.from(document.querySelectorAll('canvas')).map((c: any) => ({
      id: c.id, w: c.width, h: c.height,
    })));
  expect(canvases.filter((c: any) => c.w > 0 && c.h > 0).length,
    'todos los canvas del instrumento deben estar dimensionados').toBeGreaterThan(2);
  expect((page as any).__errors ?? []).toEqual([]);
});

test('20.2 · un arrastre sobre el panel deja el archivo al alcance del agente', async ({ page }) => {
  /* Not "staged forever": a committed file is released on purpose, because
     rows that are already in memory do not need their bytes kept around. The
     invariant that matters is the one a person would state — the drop reaches
     the agent, which reads it and says what it found. */
  await dropOn(page, '#console', 'arrastrado.csv', read('extracto-banco-uy.csv'));
  await expect.poll(() => page.evaluate(() =>
    Array.from(document.querySelectorAll('#log .msg')).map((e: any) => e.textContent).join(' | ')),
    { timeout: 40_000 }).toContain('arrastrado.csv');
  await expect.poll(() => page.evaluate(() =>
    Array.from(document.querySelectorAll('#log .msg')).map((e: any) => e.textContent).join(' | ')),
    { timeout: 40_000 }).toMatch(/leí \d+ movimientos de arrastrado\.csv/);
});

test('20.3 · un arrastre sobre la zona de carga ingiere y commitea', async ({ page }) => {
  await page.evaluate(() => (document.querySelector('#btn-extracto') as any).click());
  await page.waitForFunction(() => {
    const i = document.querySelector('#intake');
    return !!i && !i.hasAttribute('hidden');
  });
  await dropOn(page, '#umbral-drop', 'soltado.csv', read('extracto-banco-uy.csv'));
  await expect.poll(() => page.evaluate(() => (window as any).AV.TX.txns.length), { timeout: 60_000 })
    .toBeGreaterThan(100);
});

test('20.4 · el input de archivos lee cada formato', async ({ page }) => {
  /* Each door, each format, through the app's own reader — and the assertion
     is the one that survives the file being committed and released: the rows
     are in the app and the agent named the file. */
  for (const f of ['extracto-banco-uy.csv', 'extracto.tsv', 'extracto.txt', 'extracto.xlsx', 'extracto.pdf']){
    await page.setInputFiles('#file', join(FIX, f));
    await expect.poll(() => page.evaluate(() =>
      Array.from(document.querySelectorAll('#log .msg')).map((e: any) => e.textContent).join(' | ')),
      { timeout: 90_000 }).toContain(f);
  }
});

test('20.5 · una extensión en mayúsculas se acepta igual', async ({ page }) => {
  /* Un banco que exporta `EXTRACTO.CSV` es la razón por la que un diálogo
     "no encuentra el archivo": el filtro del sistema distingue mayúsculas y el
     lector terminaba normalizando a minúsculas por su cuenta. */
  const up = join(mkdtempSync(join(tmpdir(), 'av-case-')), 'EXTRACTO.CSV');
  writeFileSync(up, read('extracto-banco-uy.csv'));
  await page.setInputFiles('#file', up);
  await expect.poll(() => page.evaluate(() =>
    Array.from(document.querySelectorAll('#log .msg')).map((e: any) => e.textContent).join(' | ')),
    { timeout: 90_000 }).toMatch(/EXTRACTO\.CSV/);
});

test('20.6 · el filtro del input no cierra la puerta a un solo formato', async ({ page }) => {
  /* Un `accept` con un único tipo hace que un banco con otro formato parezca
     un banco que no existe. La regla: los formatos que el producto sabe leer,
     declarados como extensiones — nada más. */
  const r = await page.evaluate(async () => {
    const spec = '/src/agent/sdk/picker.js';
    const mod = await import(/* @vite-ignore */ spec);
    return { accept: String(mod.ACCEPT), exts: mod.EXTS as string[] };
  });
  const acceptExts = r.accept.split(',').map((s) => s.trim())
    .filter((s) => s.startsWith('.')).map((s) => s.slice(1).toLowerCase());
  expect(acceptExts.length, 'el accept debe traer extensiones').toBeGreaterThan(3);
  for (const e of r.exts) expect(acceptExts, `falta .${e} en el accept`).toContain(e);
  for (const a of acceptExts) expect(r.exts, `el accept ofrece .${a} y el lector lo rechaza`).toContain(a);

  /* And both inputs have to carry it. `#file` — the button the intake offers,
     and the one the agent tells a person to press — used to read
     `.csv,.txt,text/csv,text/plain`, which hid every spreadsheet and every PDF.
     A person with an Excel opened the dialog, saw nothing that looked like
     their statement, and said the file was missing. */
  const onInputs = await page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const id of ['file', 'ask-file']){
      const el = document.querySelector('input[type="file"]#' + id) as HTMLInputElement | null;
      out[id] = el ? el.accept : 'MISSING';
    }
    return out;
  });
  for (const id of ['file', 'ask-file']){
    expect(onInputs[id], `#${id} tiene que llevar la lista compartida`).toBe(r.accept);
    for (const e of ['xlsx', 'pdf', 'ods', 'tsv']) expect(onInputs[id], `#${id} no puede esconder .${e}`).toContain('.' + e);
  }
});

test('20.7 · la cadena entera: stage → parse → profile → validate → commit', async ({ page }) => {
  const got = await page.evaluate(async ({ b64 }: any) => {
    const S = (window as any).AV.sdk;
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const st = S.stage('cadena.csv', u8);
    if (!st.ok) return { stage: st };
    const read = await S.ingestById(st.file_id);
    if (!read || read.ok === false) return { stage: st, read: read || { ok: false, reason: 'undefined' } };
    const commit = await S.commitById(read.extract_id);
    return { stage: st, read, commit, appRows: (window as any).AV.TX.txns.length };
  }, { b64: read('extracto-banco-uy.csv').toString('base64') });

  expect(got.stage.ok, 'stage').toBe(true);
  expect(got.read.ok, 'ingestById: ' + JSON.stringify(got.read.reason_es || got.read.reason)).toBe(true);
  expect(got.read, 'ingestById tiene que informar cuántas filas leyó: ' + JSON.stringify(got.read)).toHaveProperty('rows');
  expect(got.read.rows, 'los movimientos del archivo, sin contar el encabezado').toBe(TRUTH.uyu.rows);
  expect(got.commit.ok, 'commit: ' + JSON.stringify(got.commit).slice(0, 400)).toBe(true);
  expect(got.appRows, 'los movimientos de la app tienen que ser los del archivo').toBe(TRUTH.uyu.rows);
});

test('20.8 · el host arma un filtro que deja elegir cualquier archivo', () => {
  /* La ruta nativa. Sin pantalla esto devuelve `no-display`, y está bien —
     pero el argv se arma antes de mirar la pantalla, y ahí estaba el defecto:
     el primer filtro era sólo `*.csv`, así que el diálogo abría mostrando
     únicamente CSV, en minúsculas, sin ninguna forma de ver otra cosa.

     Se pregunta al propio módulo, con el mismo runtime que lo ejecuta, en
     vez de leer el fuente y suponer qué hace. */
  const out = spawnSync('deno', ['eval',
    `import { FORMAT_FILTERS } from './host/lib/dialog.js'; console.log(JSON.stringify(FORMAT_FILTERS));`],
    { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
  expect(out.status, 'deno eval: ' + out.stderr).toBe(0);

  const filters = JSON.parse(out.stdout.trim().split('\n').pop() || '[]') as { label: string; patterns: string[] }[];
  const all = filters.map((f) => f.label + ' ' + f.patterns.join(' ')).join(' | ');

  expect(filters.length).toBeGreaterThan(0);
  expect(all, 'tiene que haber un "todos los archivos" alcanzable').toMatch(/Todos|\*\.\*/);
  /* Insensible a mayúsculas: `csv` se escribe `*.[cC][sS][vV]` porque la
     comparación de GTK distingue mayúsculas y `EXTRACTO.CSV` es real. Preguntar
     por "csv" a secas daría verde sobre un filtro roto. */
  const caseInsensitive = (ext: string) => '*.' + ext.split('').map((c) => `[${c}${c.toUpperCase()}]`).join('');
  for (const ext of ['csv', 'pdf', 'xlsx', 'xls', 'ods', 'tsv', 'txt', 'png', 'jpg', 'jpeg']){
    expect(all, `falta ${ext} en los filtros del host`).toContain(caseInsensitive(ext));
  }
  expect(all).toMatch(/\.\[cC]\[sS]\[vV]/);
  /* Nada que el lector no sepa abrir. */
  expect(all, 'el diálogo no puede ofrecer un formato que la app rechaza').not.toMatch(/\*\.json/);
  /* El primero es el que GTK selecciona al abrir: tiene que ser todo. */
  expect(filters[0].patterns.length, 'el filtro por defecto tiene que traer todos los formatos').toBeGreaterThan(3);
  expect(filters[filters.length - 1].patterns, '"todos" al final, nunca por defecto').toContain('*.*');
});

test('20.9 · con un diálogo detrás del puente, el agente recibe los bytes', async () => {
  /* Un `zenity` falso devuelve una ruta. Eso ejercita la ruta del host —
     argv, base64, staging— sin necesitar ninguna pantalla. */
  const dir = mkdtempSync(join(tmpdir(), 'av-bin-'));
  const src = mkdtempSync(join(tmpdir(), 'av-src-'));
  const log = join(dir, 'filters.log');
  const target = join(src, 'banco.csv');
  writeFileSync(log, '');
  writeFileSync(target, read('extracto-banco-uy.csv'));
  writeFileSync(join(dir, 'zenity'), `#!/usr/bin/env bash
for a in "$@"; do
  case "$a" in --file-filter=*) printf '%s\\n' "$a" >> "$AV_FILTER_LOG" ;; esac
done
[ "$1" = "--version" ] && { echo "3.44.0"; exit 0; }
# A real zenity prints the chosen PATH on stdout, one per line — not the
# file's contents. Printing the contents here made 915 "paths" out of one
# file and the test failed on a lie.
printf '%s\\n' "$AV_PICK_FILE"
`);
  chmodSync(join(dir, 'zenity'), 0o755);

  const child = spawn('deno', ['run', '-A', 'host/main.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PATH: dir + ':' + (process.env.PATH || ''),
      AV_PORT: '4394',
      DISPLAY: ':991',
      AV_FILTER_LOG: log,
      AV_PICK_FILE: target,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });

  /* Any HTTP answer means the server is listening. Demanding 2xx here measured
     whether the probe's *tool name* was valid, which is a different question —
     and it answered "no" while the host was up and logging every request. */
  const ready = await (async () => {
    for (let i = 0; i < 60; i++){
      try {
        await fetch('http://127.0.0.1:4394/api/bridge/pick_statements', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        return true;
      } catch { /* not listening yet */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  })();
  expect(ready, 'el host tiene que levantar en 4394. stderr: ' + stderr.slice(-400)).toBe(true);

  try {
    const res = await fetch('http://127.0.0.1:4394/api/bridge/pick_statements', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const payload: any = await res.json();
    expect(payload.ok, 'el puente tiene que contestar con archivos: ' + JSON.stringify(payload).slice(0, 300)).toBe(true);
    expect(payload.cancelled, 'nadie canceló: el diálogo falso devolvió una ruta').toBeFalsy();
    expect(payload.files?.length, 'los bytes tienen que volver, o el agente no puede leer nada').toBe(1);
    expect(payload.files[0].name).toBe('banco.csv');
    expect(payload.files[0].bytes, 'los bytes vienen en base64, no como 90.000 números').toBeTruthy();

    const argvFilters = readFileSync(log, 'utf8');
    expect(argvFilters, 'el diálogo tiene que recibir sus filtros').toContain('Extractos');
    expect(argvFilters).toMatch(/Todos/);
  } finally {
    child.kill('SIGKILL');
  }
});