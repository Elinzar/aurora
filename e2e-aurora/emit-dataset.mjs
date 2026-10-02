/**
 * Emite el extracto de demostración como CSV, sin reimplementar nada.
 * ---------------------------------------------------------------------------
 * Copiar el generador a mano es la forma más fácil de que el archivo y la app
 * digan cosas distintas: mismo seed, distinta aritmética, dos verdades. En vez
 * de eso se lee el módulo real `src/data/demo.js` y se
 * importa, así que el CSV y lo que muestra la app salen de la misma función.
 *
 *   node e2e-aurora/emit-dataset.mjs [días] [salida.csv]
 */

import { readFileSync, writeFileSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

/** Todos los módulos de la app, concatenados: un bloque ya no vive en un archivo
    único, así que se busca donde esté. El orden es el de lectura del proyecto
    y sólo importa para que el error de "no encontré" apunte al archivo real. */
const FILES = [];
(function walk(dir) {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.js')) FILES.push(p);
  }
})(resolve(root, 'src'));
const src = FILES.map(p => readFileSync(p, 'utf8')).join('\n');

const DAYS = Number(process.argv[2] || 150);
const OUT = resolve(root, process.argv[3] || 'datos-demo-5m.csv');

/** Saca un bloque de nivel superior por nombre, equilibrando su delimitador. */
function block(name) {
  const kinds = [`function ${name}(`, `const ${name} =`, `const ${name}=`];
  const CLOSE = { '{': '}', '[': ']', '(': ')' };
  for (const k of kinds) {
    const i = src.indexOf(k);
    if (i < 0) continue;
    /* Una declaración de módulo se escribe igual que una global, pero el
       archivo de la que se copió ya no es el que se ejecuta: por eso esto
       sigue siendo una copia y no un import, y por eso hay que copiar la
       MISMA aritmética y no una reimplementación. */
    /* `const RULES = [` es un arreglo, no un objeto: buscar la primera llave
       devuelve un bloque truncado y el módulo exportado no compila. En una
       declaración `function f(` la cabeza termina en `(`, así que hay que
       saltar la lista de parámetros antes de mirar el delimitador. */
    let j = i + k.length;
    if (k.endsWith('(')) { const p = src.indexOf(')', j); if (p < 0) continue; j = p + 1; }
    while (j < src.length && /\s/.test(src[j])) j++;
    if (!CLOSE[src[j]]) {
      /* Flecha: `const day0 = d => {` — la cabeza es el parámetro, el bloque
         arranca en la primera llave o corchete que viene después. */
      const a = src.indexOf('{', j), b = src.indexOf('[', j);
      if (a < 0) continue;
      j = b >= 0 && b < a ? b : a;
    }
    const open = src[j];
    if (!CLOSE[open]) continue;
    let depth = 0, q = null;
    for (; j < src.length; j++) {
      const c = src[j];
      /* Los comentarios del generador traen apóstrofos ("outflow's magnitude")
         y corchetes de ejemplo ("[lo,hi]"). Contarlos como código desbalancea
         el bloque y hace fallar la extracción entera. */
      if (!q && c === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); if (j < 0) break; continue; }
      if (!q && c === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j) + 1; continue; }
      if (q) { if (c === '\\') j++; else if (c === q) q = null; continue; }
      if (c === '"' || c === '`') { q = c; continue; }
      /* Una comilla entre letras es apóstrofo, no apertura de cadena. */
      if (c === "'" && !/[A-Za-z0-9]/.test(src[j - 1] || ' ')) { q = c; continue; }
      if (c === open) depth++;
      else if (c === CLOSE[open] && --depth === 0) {
        return src.slice(i, c === '}' ? j + 1 : j + 2);
      }
    }
  }
  throw new Error(`no encontré el bloque ${name}`);
}

const parts = ['mulberry', 'day0', 'norm', 'RULES', 'classify', 'windowStart', 'demoExtract'].map(block);
const dir = mkdtempSync(join(tmpdir(), 'aurora-gen-'));
const modPath = join(dir, 'extract.mjs');
writeFileSync(modPath, parts.join('\n\n') + '\nexport { demoExtract, windowStart };\n', 'utf8');
const { demoExtract, windowStart } = await import(pathToFileURL(modPath).href);

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const rows = demoExtract();
const end = new Date();
end.setHours(0, 0, 0, 0);
/* La misma función que la app usa para recortar la ventana: si el archivo
   fuera 150 días y la app cinco meses, los dos darían números distintos y la
   paridad comprobada en la suite no valdría para nada. */
const from = windowStart(DAYS, end);
const inWindow = rows.filter(r => r.date >= from && r.date <= end)
  .sort((a, b) => a.date - b.date || a.desc.localeCompare(b.desc));

const q = s => /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
const lines = ['Fecha,Detalle,Cuenta,Moneda,Importe'];
for (const r of inWindow) {
  /* Importe con signo: la app no adivina el signo leyendo el texto. */
  lines.push([iso(r.date), q(r.desc), q(r.acct), r.cur, r.amt.toFixed(2)].join(','));
}
writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');

/* ---- lo que el archivo realmente contiene, medido y no supuesto ---- */
const stat = {};
for (const r of inWindow) {
  const s = stat[r.cur] || (stat[r.cur] = { rows: 0, ingresos: 0, egresos: 0, ti: 0, te: 0 });
  s.rows++;
  if (r.amt > 0) { s.ingresos++; s.ti += r.amt; } else { s.egresos++; s.te += -r.amt; }
}
const cats = new Set(), accts = new Set(), days = new Set();
for (const r of inWindow) { cats.add(r.cat); accts.add(r.acct); days.add(iso(r.date)); }

const out = {
  file: OUT.replace(root + '/', ''), days: DAYS, rows: inWindow.length,
  from: iso(from), to: iso(end), daysWithData: days.size,
  accounts: accts.size, categories: cats.size, currencies: {}, byMonth: {},
};
for (const k in stat) {
  out.currencies[k] = { rows: stat[k].rows, ingresos: stat[k].ingresos,
    egresos: stat[k].egresos, totalIngresos: Math.round(stat[k].ti), totalEgresos: Math.round(stat[k].te) };
}
/* Mes a mes: un extracto donde todos los meses dan lo mismo no le sirve a
   nadie — ni para ver una tendencia ni para que el agente diga algo cierto. */
for (const r of inWindow) {
  const ym = iso(r.date).slice(0, 7);
  const m = out.byMonth[ym] || (out.byMonth[ym] = { rows: 0, ti: 0, te: 0 });
  m.rows++;
  if (r.amt > 0) m.ti += r.amt; else m.te += -r.amt;
}
for (const ym in out.byMonth) {
  const m = out.byMonth[ym];
  m.ingresos = Math.round(m.ti); m.egresos = Math.round(m.te); m.neto = Math.round(m.ti - m.te);
  delete m.ti; delete m.te;
}
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
