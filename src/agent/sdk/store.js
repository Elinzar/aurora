/* AGENT/SDK/STORE */

import { applyMapping, profileTable } from '../../data/ingest.js';

/* ================================================================
   WHAT THE AGENT IS HOLDING
   ------------------------------------------------------------
   Three things, and they are deliberately separate:

   · an extract that has been DECODED and is waiting to be committed
   · a validation verdict about it, which the agent reads out loud
     before anything reaches the app
   · a bank mapping, remembered so the second statement from the same
     bank decodes with zero questions

   The separation is the whole point. An agent that can write four
   hundred rows into your finances from a file it has not yet checked
   is an agent you cannot let near your finances. Nothing here touches
   TX — the one function that does is commit_extract, and it is a write
   tool, so the product asks before it runs.
   ================================================================ */

/** @type {Map<string, any>} decoded, not yet committed */
const PENDING = new Map();
/** @type {{id: string, name: string, source: string, rows: number, at: number}[]} */
const HISTORY = [];
/** @type {Record<string, any>} bank name → column mapping */
const MAPPINGS = {};

const MAP_KEY = 'av.bankmaps';
let seq = 0;

function nextId(prefix){
  seq++;
  return prefix + '-' + Date.now().toString(36) + '-' + seq;
}
function loadMaps(){
  try {
    const raw = JSON.parse(localStorage.getItem(MAP_KEY) || '{}');
    if(raw && typeof raw === 'object') for(const k in raw) MAPPINGS[k] = raw[k];
  } catch { /* corrupt or absent; the maps are a convenience, not state */ }
}
function saveMaps(){
  try { localStorage.setItem(MAP_KEY, JSON.stringify(MAPPINGS)); } catch { /* private mode */ }
}

/**
 * Hold a decoded grid until it is validated and committed.
 *
 * @param {{name?: string, source?: string, grid: string[][]}} input
 */
/** @param {any} input */
function hold(input){
  const id = nextId('x');
  const grid = input.grid;
  let profile = null, profileError = null;
  try { profile = profileTable({ rows: grid, ncol: grid.reduce((m, r) => Math.max(m, r.length), 0) }); }
  catch (e){ profileError = (e && e.message) || String(e); }
  PENDING.set(id, {
    id,
    name: input.name || 'extracto',
    source: input.source || 'sin nombre',
    bank: input.bank || '',
    grid,
    profile,
    profileError,
    rows: null,
    mapping: null,
    validation: null,
    committed: false,
    at: Date.now()
  });
  return PENDING.get(id);
}

/** @param {string} id */
function get(id){ return PENDING.get(id) || null; }
/** @param {string} id */
function take(id){
  const x = PENDING.get(id);
  if(x) PENDING.delete(id);
  return x || null;
}
/** @param {string} id */
function drop(id){ return PENDING.delete(id); }

/**
 * Turn a held extract into transactions, using the stored profile and an
 * optional saved mapping for the bank.
 *
 * A saved mapping wins over a fresh inference, because a statement from a
 * bank you have already given me does not need to be guessed at again — and
 * a fresh inference that lands differently from last month is exactly the
 * kind of quiet change that makes someone stop trusting the app.
 *
 * @param {string} id
 * @param {{invert?: boolean, acct?: string, cur?: string}} [opts]
 */
function rowsOf(id, opts){
  const x = PENDING.get(id);
  if(!x) return { error: 'No encuentro ese extracto. Volvé a leer el archivo.' };
  if(!x.profile) return { error: x.profileError || 'No pude leer las columnas de ese archivo.' };
  const saved = x.bank ? MAPPINGS[x.bank] : null;
  const prof = saved && saved.map
    ? Object.assign({}, x.profile, { map: saved.map, start: x.profile.start })
    : x.profile;
  try {
    const rows = applyMapping(prof.rows, prof, Object.assign({ acct: x.name }, opts || {}));
    x.rows = rows;
    x.mapping = { map: prof.map, invert: !!(opts && opts.invert) };
    return { rows, mapping: x.mapping, saved: !!saved };
  } catch (e){
    return { error: (e && e.message) || String(e) };
  }
}

/** @param {string} bank @param {{map: any, invert?: boolean}} mapping */
function remember(bank, mapping){
  if(!bank) return false;
  MAPPINGS[bank] = { map: mapping.map, invert: !!mapping.invert, at: Date.now() };
  saveMaps();
  return true;
}
function banks(){ return Object.keys(MAPPINGS); }
function mappingOf(bank){ return MAPPINGS[bank] || null; }
function forget(bank){ delete MAPPINGS[bank]; saveMaps(); }

/** Record that an extract reached the app. */
function committed(id, name, rows){
  HISTORY.unshift({ id, name, source: name, rows, at: Date.now() });
  while(HISTORY.length > 12) HISTORY.pop();
  try { localStorage.setItem('av.extracts', JSON.stringify(HISTORY.slice(0, 12))); } catch { /* private mode */ }
}
function history(){
  if(HISTORY.length) return HISTORY.slice();
  try {
    const raw = JSON.parse(localStorage.getItem('av.extracts') || '[]');
    if(Array.isArray(raw)){ HISTORY.push(...raw); }
  } catch { /* ignore */ }
  return HISTORY.slice();
}

/**
 * The facts about a held extract, in a sentence rather than as a structure
 * the model has to interpret. This is what `validate_extract` returns.
 *
 * @param {string} id
 */
function factsOf(id){
  const x = PENDING.get(id);
  if(!x) return null;
  const rows = x.rows || [];
  const p = x.profile;
  const issues = [];
  if(x.profileError) issues.push({ level: 'bad', text: x.profileError });
  if(p){
    for(const role of p.roles){
      if(role.confidence < 0.6) issues.push({ level: 'warn', text: 'La columna ' + (role.col + 1) + ' la tomé como ' + role.label + ' y sólo ' + Math.round(role.confidence * 100) + '% de las filas encajan.' });
    }
    if(p.sign.invert) issues.push({ level: 'warn', text: p.sign.note });
    if(!p.named) issues.push({ level: 'info', text: 'No encontré una fila de encabezados; inferí las columnas por el contenido.' });
  }
  if(rows.length){
    const dates = rows.map(r => r.date.getTime()).sort((a, b) => a - b);
    const span = (dates[dates.length - 1] - dates[0]) / 86400000;
    const seen = new Set();
    let dup = 0;
    for(const r of rows){
      const k = r.date.getTime() + '|' + r.amt + '|' + r.desc;
      if(seen.has(k)) dup++;
      seen.add(k);
    }
    const income = rows.filter(r => r.amt > 0);
    if(dup) issues.push({ level: 'warn', text: dup + ' movimientos aparecen dos veces con la misma fecha, importe y concepto.' });
    if(income.length === 0) issues.push({ level: 'warn', text: 'No hay un solo ingreso. Un extracto suele traer al menos el sueldo: puede que el signo esté invertido.' });
    if(span > 0 && rows.length / span > 40) issues.push({ level: 'info', text: 'Son ' + rows.length + ' movimientos en ' + Math.round(span) + ' días, que es un volumen alto. Revisá que no estoy contando dos veces la misma cuenta.' });
    const amts = rows.map(r => Math.abs(r.amt)).sort((a, b) => a - b);
    const out99 = amts[Math.floor(amts.length * 0.99)] || 0;
    if(out99 > 0 && amts.some(a => a > out99 * 50)) issues.push({ level: 'warn', text: 'Hay importes muy por encima del resto. Un 1 pegado donde no va parece una fila mal leída.' });
    return {
      rows: rows.length, accounts: Array.from(new Set(rows.map(r => r.acct))),
      currencies: Array.from(new Set(rows.map(r => r.cur))),
      span: Math.round(span), duplicates: dup,
      /* A count, under a name that says so. `income` here meant "how many
       * deposits", and it reached the model next to `total` as if it were an
       * amount — twenty-two pesos, or twenty-two deposits, was not something
       * the reader could resolve. */
      incomeRows: income.length,
      incomeTotal: income.reduce((a, r) => a + r.amt, 0),
      spendTotal: rows.filter(r => r.amt < 0).reduce((a, r) => a + r.amt, 0),
      issues
    };
  }
  return { rows: 0, accounts: [], currencies: [], span: 0, duplicates: 0, incomeRows: 0, incomeTotal: 0, spendTotal: 0, issues };
}

export { MAPPINGS, PENDING, banks, committed, drop, factsOf, forget, get, history, hold, loadMaps, mappingOf, remember, rowsOf, take };
