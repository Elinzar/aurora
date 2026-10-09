/* AGENT/SDK/STORE */

import { applyMapping, inferInstitution, profileTable, parseNum, parseDate, sniffHeader } from '../../data/ingest.js';
/* Aliased: this module already has a `get(id)` for the pending extract, and a
   second `get` in the same scope is a SyntaxError, not a merge conflict. */
import { get as vaultGet, write } from '../../app/vault.js';
import { daySpan } from '../../format.js';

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

const MAP_KEY = 'maps';
const HISTORY_KEY = 'extracts';
let seq = 0;

function nextId(prefix){
  seq++;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}
/* Both records hold the shape of a bank statement: merchant names, columns,
   account identifiers. They live in the vault, not in `localStorage`. */
async function restoreMaps(){
  const r = await vaultGet(MAP_KEY);
  if(!r.ok || !r.text) return 0;
  try {
    const raw = JSON.parse(r.text);
    if(raw && typeof raw === 'object') for(const k in raw) MAPPINGS[k] = raw[k];
    return Object.keys(MAPPINGS).length;
  } catch { return 0; /* corrupt: the maps are a convenience, not state */ }
}
function saveMaps(){ write(MAP_KEY, JSON.stringify(MAPPINGS)); }

/**
 * How many rows of a decoded grid are *movements*.
 *
 * The grid starts at the header, so a statement with 915 movements is 916
 * lines long. `profileTable` reports `start` — the first row after the header —
 * and that is the only honest place to learn which of the two a caller wants.
 * A file with no recognisable header has every row as data.
 *
 * A derived fact, deliberately not stored on the record: `x.rows` is the
 * decoded array, and a count written there reads as "already decoded" to the
 * code that has to decode it.
 *
 * @param {string[][]} grid
 * @param {{start?: number} | null} profile
 */
function dataRows(grid, profile){
  if(!Array.isArray(grid)) return 0;
  const start = profile && typeof profile.start === 'number' ? profile.start : 0;
  return Math.max(0, grid.length - start);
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
  if(profile){
    const leading=grid.slice(0,Math.max(profile.start||0,4)).flat().join(' ');
    profile.institution=inferInstitution([input.name,input.source,input.metadata,leading].filter(Boolean).join(' '))||profile.institution||'';
  }
  if(profile && input.metadata){
    const metadata = input.metadata;
    const currencies = [...new Set(metadata.match(/\b(?:USD|UYU|EUR|GBP)\b/g) || [])];
    if(currencies.length === 1) profile.declaredCurrency = currencies[0];
    profile.account = metadata.match(/(?:cuenta|compte|account)\s*:?\s*(?:USD|UYU|EUR|GBP)?\s*([0-9][0-9-]{5,})/i)?.[1] || profile.account;
  }
  PENDING.set(id, {
    id,
    name: input.name || 'extracto',
    source: input.source || 'sin nombre',
    bank: input.bank || '',
    grid,
    profile,
    profileError,
    metadata:input.metadata || '',
    /* The decoded movements, or null until a mapping has been applied. NOT a
     * count: `commit_extract` writes `x.rows` into the app and `factsOf` maps
     * over it, so this field is the array or it is nothing. The count is a
     * derived fact (`dataRows`) and lives where a count belongs — in what the
     * tool reports. */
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
function pendingForFile(file_id){
  const pending=[...PENDING.values()].reverse().find(item=>item.file_id===file_id&&item.sourceCoverage?.requires_more_pages===true);
  return pending||null;
}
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
 * @param {any} [opts]
 */
function rowsOf(id, opts){
  const x = PENDING.get(id);
  if(!x) return { error: 'No encuentro ese extracto. Volvé a leer el archivo.' };
  if(opts?.mapping){
    const map=opts.mapping,ncol=x.grid.reduce((max,row)=>Math.max(max,row.length),0);
    const allowed=['date','desc','amount','credit','debit','balance','direction','cur','acct','originalAmount','notes','counterparty'];
    for(const [role,col] of Object.entries(map)) if(!allowed.includes(role) || !Number.isInteger(col) || col<0 || col>=ncol) return {error:'El mapeo debe usar roles válidos e índices de columna desde cero.'};
    if(map.date===undefined || (map.amount===undefined && map.credit===undefined && map.debit===undefined)) return {error:'Indicá fecha e importe, o débito/crédito.'};
    const monetary=['amount','credit','debit','balance'].map(role=>map[role]).filter(col=>col!==undefined);
    if(new Set(monetary).size!==monetary.length) return {error:'Saldo e importes deben usar columnas distintas.'};
    const start=opts.start_row ?? ((opts.header_row ?? 0)+1),header=opts.header_row ?? start-1;
    if(!Number.isInteger(start)||start<0||start>=x.grid.length||!Number.isInteger(header)||header< -1||header>=x.grid.length) return {error:'Fila de inicio/encabezado fuera del documento (índices desde cero).'};
    for(const row of x.grid.slice(0,Math.min(start,50))){
      const named=sniffHeader(row);
      if(named?.date===undefined) continue;
      if(['amount','debit','credit'].some(role=>map[role]!==undefined&&(map[role]===named.balance||map[role]===named.acct))) return {error:'Una columna identificada como saldo o cuenta no es el importe del movimiento. Revisá la grilla original.'};
    }
    x.profile={rows:x.grid,ncol,map:{...map},start,headerIndex:header,named:true,roles:Object.entries(map).map(([role,col])=>({role,col,label:role,confidence:1})),sign:{invert:false},declaredCurrency:opts.cur||x.profile?.declaredCurrency||'',account:opts.acct||x.profile?.account||'',institution:x.profile?.institution||''};
    x.profileError=null;x.rows=null;x.bank='';
  }
  if(!x.profile) return { error: x.profileError || 'No pude leer las columnas de ese archivo.' };
  const saved = x.bank ? MAPPINGS[x.bank] : null;
  const prof = saved && saved.map
    ? Object.assign({}, x.profile, { map: saved.map, start: x.profile.start })
    : x.profile;
  if(['amount','debit','credit','balance'].some(role=>prof.map[role]!==undefined && prof.map[role]===prof.map.date)) return {error:'La fecha y los importes/saldo deben estar en columnas distintas. Revisá la fuente original.'};
  try {
    const fallbackAccount=prof.institution||prof.account||x.name;
    const requestedAccount=String(opts?.acct||'').trim();
    const genericAccount=/^(?:extracto|cuenta(?: del extracto)?|tarjeta|sin cuenta)$/i.test(requestedAccount);
    const rows = applyMapping(prof.rows, prof, Object.assign({},opts||{},{acct:genericAccount?fallbackAccount:(requestedAccount||fallbackAccount)}));
    const datedRows = prof.rows.slice(prof.start).filter(row => parseDate(row[prof.map.date])).length;
    /* A damaged or unusual row must not hide every well-formed movement in
       the same file. Keep the useful rows and report the difference after
       they are visible in the ledger. */
    x.rowCoverage={candidateRows:datedRows,parsedRows:rows.length,skippedRows:Math.max(0,datedRows-rows.length)};
    x.rows = rows;
    x.mapping = { map: prof.map, invert: !!(opts && opts.invert) };
    return { rows, mapping: x.mapping, saved: !!saved, rowCoverage:x.rowCoverage };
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
  write(HISTORY_KEY, JSON.stringify(HISTORY.slice(0, 12)));
}
async function restoreHistory(){
  const r = await vaultGet(HISTORY_KEY);
  if(!r.ok || !r.text) return 0;
  try {
    const raw = JSON.parse(r.text);
    if(!Array.isArray(raw)) return 0;
    for(const e of raw.slice(0, 12)){
      if(e && typeof e.id === 'string') HISTORY.push(e);
    }
    return HISTORY.length;
  } catch { return 0; }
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
  if(x.sourceCoverage?.complete===false) issues.push({level:'warn',text:'La lectura automática no confirmó todas las páginas o filas; los movimientos válidos igual se pueden cargar.'});
  if(x.sourceCoverage?.skipped) issues.push({level:'warn',text:`${x.sourceCoverage.skipped} filas no tenían los campos mínimos para cargarse.`});
  if(x.rowCoverage?.skippedRows) issues.push({level:'warn',text:`${x.rowCoverage.skippedRows} filas con fecha no se pudieron interpretar como movimiento.`});
  if(x.importNotes?.length) issues.push({level:'warn',text:`${x.importNotes.length} filas individuales no tenían fecha, concepto, importe o moneda válidos.`});
  const reconciliation = reconcile(x);
  if(reconciliation && !reconciliation.ok) issues.push({level:'warn',text:'Los movimientos y los saldos impresos no coinciden en todas las filas; se cargan los movimientos y el saldo queda para revisión.'});
  if(x.profileError) issues.push({ level: 'bad', text: x.profileError });
  if(p){
    for(const role of p.roles){
      if(role.confidence < 0.6) issues.push({ level: 'warn', text: `La columna ${role.col + 1} la tomé como ${role.label} y sólo ${Math.round(role.confidence * 100)}% de las filas encajan.` });
    }
    if(p.sign.invert) issues.push({ level: 'warn', text: p.sign.note });
    if(!p.named) issues.push({ level: 'info', text: 'No encontré una fila de encabezados; inferí las columnas por el contenido.' });
  }
  if(rows.length){
    const dates = rows.map(r => r.date.getTime()).sort((a, b) => a - b);
    const span = daySpan(dates[0], dates[dates.length - 1]);
    const seen = new Set();
    let dup = 0;
    for(const r of rows){
      const k = `${r.date.getTime()}|${r.amt}|${r.desc}`;
      if(seen.has(k)) dup++;
      seen.add(k);
    }
    const income = rows.filter(r => r.amt > 0);
    if(dup) issues.push({ level: 'warn', text: `${dup} movimientos aparecen dos veces con la misma fecha, importe y concepto.` });
    if(income.length === 0) issues.push({ level: 'warn', text: 'El archivo contiene sólo egresos. Verificá los encabezados y saldos antes de cambiar signos; esto no demuestra una inversión.' });
    if(span > 0 && rows.length / span > 40) issues.push({ level: 'info', text: `Son ${rows.length} movimientos en ${Math.round(span)} días, que es un volumen alto. Revisá que no estoy contando dos veces la misma cuenta.` });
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

export { MAPPINGS, PENDING, banks, committed, dataRows, drop, factsOf, forget, get, history, hold, mappingOf, pendingForFile, remember, restoreHistory, restoreMaps, rowsOf, take };

export function reconcile(staged){
  if(!staged?.rows?.length || staged.profile?.map.balance === undefined) return null;
  const rows = staged.rows; const money = value => Math.round(value * 100);
  const text = staged.metadata || staged.grid.slice(0,staged.profile.start).flat().join(' ');
  const match = text.match(/(?:saldo|solde|balance)\s+(?:inicial|initial|opening)\s*:?\s*([\d.,]+)/i);
  const opening = match ? parseNum(match[1]) : rows[0].balance - rows[0].amt;
  let prior = money(opening); const errors = [];
  for(const row of rows){ if(!Number.isFinite(row.balance) || prior + money(row.amt) !== money(row.balance)) errors.push(row.sourceRow); prior = money(row.balance); }
  return { ok:errors.length === 0, checkedRows:rows.length, opening, openingInferred:!match, closing:rows.at(-1).balance, errors };
}
