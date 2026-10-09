import { TX } from './state.js';
import { classify } from './taxonomy.js';
import { day0, norm } from '../format.js';
/* DATA/INGEST */




/* ================================================================
   8 · INGEST — a tolerant bank reader, in three stages
   ------------------------------------------------------------
   bytes → grid → roles → transactions

   It used to be one function with the three stages welded together, which
   was fine as long as the only caller was a file input that either worked
   or didn't. The agent needs to stop in the middle: "I don't recognise a
   column" and "this file inverts every sign" are both facts the user has
   to be told *before* four hundred rows land in the app, not after. So
   each stage is separately callable and returns what it knows, including
   how sure it is. `ingestText` at the bottom is still all three in a row,
   and still behaves exactly as it did.
   ================================================================ */
function splitRows(text, delim){
  text = text.replace(/^﻿/, '');
  if(!delim) delim = sniffDelim(text);
  const rows = []; let row = [], cur = '', q = false;
  for(let i = 0; i < text.length; i++){
    const ch = text[i];
    if(q){ if(ch === '"'){ if(text[i+1] === '"'){ cur += '"'; i++; } else q = false; } else cur += ch; }
    else if(ch === '"') q = true;
    else if(ch === delim){ row.push(cur); cur = ''; }
    else if(ch === '\n'){ row.push(cur); rows.push(row); row = []; cur = ''; }
    else if(ch !== '\r') cur += ch;
  }
  if(cur !== '' || row.length){ row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}
/* Look for a consistent table, allowing account metadata before its header.
   Quoted description punctuation does not vote for a delimiter. */
function sniffDelim(text){
  const sample=String(text).slice(0,65536);
  let best=';',score=0;
  for(const delim of [';',',','\t']){
    const counts=new Map();
    for(const row of splitRows(sample,delim).slice(0,40)){
      if(row.length>1) counts.set(row.length,(counts.get(row.length)||0)+1);
    }
    for(const [columns,lines] of counts){
      const candidate=lines*100+Math.min(columns,50);
      if(candidate>score){best=delim;score=candidate;}
    }
  }
  return best;
}

/* ---------------------------------------------------------------
   Fixed width, and why it is a real case rather than a curiosity.
   --------------------------------------------------------------
   A bank that exports a plain text statement very often aligns its
   columns with runs of spaces instead of writing a delimiter:

       Fecha       Detalle        Cuenta      Moneda  Importe      $
       2026-06-01  CAJERO AUTOM.  ItaU-9034   UYU     -9973.00     $

   `sniffDelim` counts `;`, `,` and tab, finds none of the three, and
   falls back to `;` — so the whole line becomes ONE cell. Nothing then
   parses as a number, the profile reports no amount column, and the
   verdict says "I found no signed amounts in the file". That is a
   truthful sentence about the wrong parse, and it is the sentence a
   person sees when they hand the app a statement it should have read.

   The columns are recovered by position instead: the header's runs of
   two or more spaces are the gaps, and every row is sliced on those
   character ranges. It is the same rule a person uses reading a
   terminal printout, and it is why the `$` sentinel column and the
   right-aligned amounts land where they belong.
   -------------------------------------------------------------- */

/** Column ranges from the gaps in the header's runs of 2+ spaces.
 *  @param {string} text
 *  @returns {number[]|null} boundaries, or null when this is not fixed width */
function fixedBounds(text){
  const first = String(text || '').split('\n')[0] || '';
  if(/\d{3,}/.test(first)) return null;
  const bounds = [0];
  let run = 0;
  for(let i = 0; i <= first.length; i++){
    if(first[i] === ' '){ run++; continue; }
    if(run >= 2){
      const at = i - run;
      /* The next header starts at `i`, and that is the boundary the data
         rows share. Cutting at the gap start uses the short header label as
         the previous column width (e.g. `Fecha` is 5 chars while dates are
         10), which splits values before the next column begins. Ignore the
         header's trailing padding; the final boundary below covers it. */
      if(at > bounds[bounds.length - 1] && i < first.length) bounds.push(i);
    }
    run = 0;
  }
  bounds.push(first.length);
  return bounds.length >= 4 ? bounds : null;
}

/** @param {string} text @param {number[]} bounds */
function splitFixed(text, bounds){
  const rows = [];
  for(const line of String(text).split('\n')){
    if(!line.trim()) continue;
    const row = [];
    for(let i = 0; i < bounds.length - 1; i++){
      row.push(line.slice(bounds[i], bounds[i + 1]).trim());
    }
    rows.push(row);
  }
  return rows.filter(r => r.some(c => c !== ''));
}
const HDR = {
  date:   ['fecha','date','fec','fecha operacion','fecha de operacion','fecha movimiento','fecha valor','f operacion','dia'],
  originalAmount:['importeoriginal','importe original'],
  notes:['observaciones','notes'],
  counterparty:['contraparte','ordenantebeneficiario'],
  desc:   ['description','detalle','descripcion','concepto','glosa','movimiento','referencia','texto','beneficiario','observacion'],
  debit:  ['debe','debito','debitos','salida','gasto','cargo','monto debito','importe debito','egreso','retiro','debit'],
  credit: ['credito','creditos','ingreso','entrada','haber','monto credito','importe credito','acredito','deposito','abono','credit'],
  balance:['saldo','solde','balance'],
  direction:['tipo','signo','debit credit'],
  amount: ['importe','monto','amount','valor','total'],
  cur:    ['moneda','currency','divisa'],
  /* La cuenta es tan parte del extracto como el importe: sin ella todo el
     archivo queda etiquetado con el nombre del archivo y el filtro por cuenta
     no tiene nada que filtrar. */
  acct:   ['cuenta','account','caja','tarjeta','medio de pago','iban','alias']
};
const ROLE_LABEL = {
  date:'fecha', desc:'concepto', debit:'débito', credit:'crédito',
  amount:'importe con signo', cur:'moneda', acct:'cuenta'
};
function sniffHeader(row){
  const map = {};
  row.forEach((cell, i) => {
    const n = norm(cell);
    if(!n || n.length > 28) return;
    for(const key in HDR){
      for(const h of HDR[key]){
        if(n === h || n.indexOf(h) === 0){
          if(map[key] === undefined) map[key] = i;
          return;
        }
      }
    }
  });
  return Object.keys(map).length >= 2 ? map : null;
}
function parseNum(v){
  if(v == null) return NaN;
  let t = String(v).trim();
  if(!t) return NaN;
  // Merchant names and document IDs containing digits are not amounts.
  const letters=t.replace(/\b(?:[A-Z]{3}|CR|DR)\b/g,'');
  if(/[a-záéíóú]/i.test(letters)) return NaN;
  let neg = /\bDR\s*$/i.test(t);
  t=t.replace(/\b(?:CR|DR)\s*$/i,'');
  if(/^\(.*\)$/.test(t)){ neg = true; t = t.slice(1, -1); }
  if(/-$/.test(t)){ neg = true; t = t.replace(/-$/, ''); }
  if(/^-/.test(t)){ neg = true; t = t.slice(1); }
  t = t.replace(/[^\d.,]/g, '');
  if(!t) return NaN;
  if(t.indexOf(',') >= 0 && t.indexOf('.') >= 0){
    if(t.lastIndexOf(',') > t.lastIndexOf('.')) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/,/g, '');
  } else if(t.indexOf(',') >= 0) t = t.replace(',', '.');
  const n = parseFloat(t);
  return isNaN(n) ? NaN : (neg ? -n : n);
}
function parseDate(v){
  const s = String(v == null ? '' : v).trim();
  if(!s) return null;
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if(m){
    let a = +m[1], b = +m[2], y = +m[3];
    if(y < 100) y += y < 70 ? 2000 : 1900;
    if(a > 12) return new Date(y, b - 1, a);
    return new Date(y, a > 12 ? b - 1 : b - 1, a > 12 ? b : a);
  }
  m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if(m) return new Date(+m[1], +m[2] - 1, +m[3]);
  // Date.parse accepts amounts such as 1.25 as a calendar date. Only
  // explicitly written month names may use that fallback.
  if(!/[a-záéíóú]{3,}/i.test(s) || !/\b(?:19|20)\d{2}\b/.test(s)) return null;
  const t = Date.parse(s);
  return isNaN(t) ? null : new Date(t);
}

/* ---------------------------------------------------------------
   Stage 1 · bytes → grid. No interpretation at all.
   --------------------------------------------------------------- */
function parseDelimited(text){
  text = String(text || '');
  const delim = sniffDelim(text);
  let rows = splitRows(text, delim);
  /* No delimiter and no columns means every line came back as a single
     cell — which is what a fixed-width export looks like to a
     delimiter sniffer. Column positions are the other way in. */
  let shape = delim === '\t' ? 'tab' : delim === ',' ? 'coma' : delim === ';' ? 'punto y coma' : delim;
  if(rows.length && Math.max.apply(null, rows.map(r => r.length)) < 3){
    const bounds = fixedBounds(text);
    if(bounds){
      const fixed = splitFixed(text, bounds);
      if(fixed.length && Math.max.apply(null, fixed.map(r => r.length)) > Math.max.apply(null, rows.map(r => r.length))){
        rows = fixed;
        shape = 'anchos fijos';
      }
    }
  }
  if(rows.length < 2) throw new Error('No encontré filas de datos en el archivo.');
  return {
    rows,
    delim: shape,
    ncol: Math.max.apply(null, rows.map(r => r.length))
  };
}

/* ---------------------------------------------------------------
   Stage 2 · grid → roles, with a confidence for each one.

   The confidence is not decoration. It is the fraction of sampled rows
   that actually parse in that role, so "column 4 is the date" can be
   reported as 98 of 100 rows parsed rather than as an assertion. A role
   under 0.6 is what the agent has to say out loud before committing.

   The sign convention is reported the same way. A statement can carry one
   signed column, or a debit/credit pair, and a file whose signed column is
   written credits-first inverts the entire ledger without a single row
   failing to parse — so "85% of the values are positive" is a fact the
   user needs, not a detail.
   --------------------------------------------------------------- */
function inferColumns(rows, ncol){
  const map = {};
  const numAt = [], txtAt = [];
  for(let c = 0; c < ncol; c++){
    let num = 0, txt = 0, dat = 0, currencyLike = 0, accountLike = 0, accountLabelLike = 0;
    const categories=new Set(), accountValues=new Set();
    for(const r of rows){
      const v = r[c]; if(v == null || !String(v).trim()) continue;
      const value=String(v).trim();
      if(parseDate(v) && /\d/.test(v)) dat++;
      else if(/^[A-Z]{3}$/.test(value)){currencyLike++;categories.add(value);txt++;}
      else if(/\b(?:cuenta|account|tarjeta|card|iban)\b|\d{4,}/i.test(value)){
        accountLike++;txt++;accountValues.add(value.toLowerCase());
        if(/\b(?:cuenta|account|tarjeta|card|iban)\b/i.test(value)) accountLabelLike++;
      }
      else if(!isNaN(parseNum(v))) num++;
      else if(value.length > 2) txt++;
    }
    if(dat > rows.length * 0.6) map.date = c;
    else if(num > rows.length * 0.6) numAt.push(c);
    else if(txt > rows.length * 0.6) txtAt.push(c);
    if(currencyLike > rows.length * 0.6 && categories.size <= 10) map.cur=c;
    if(accountLabelLike > rows.length * 0.6 || accountLike > rows.length * 0.6 && accountValues.size <= Math.max(10,rows.length * 0.05)) map.acct=c;
  }
  const descriptionColumn=txtAt.find(col=>col!==map.cur&&col!==map.acct);
  if(descriptionColumn!==undefined) map.desc = descriptionColumn;
  if(numAt.length === 1) map.amount = numAt[0];
  else if(numAt.length >= 2){ map.credit = numAt[0]; map.debit = numAt[1]; }
  return map;
}
function confidenceOf(rows, map, role, start){
  const col = map[role];
  if(col === undefined) return 0;
  let ok = 0, seen = 0;
  const lim = Math.min(rows.length, start + 300);
  for(let i = start; i < lim; i++){
    const v = rows[i][col];
    if(v == null || !String(v).trim()) continue;
    seen++;
    const good = role === 'date' ? !!parseDate(v)
      : role === 'amount' || role === 'debit' || role === 'credit' ? !isNaN(parseNum(v))
      : String(v).trim().length > 0;
    if(good) ok++;
  }
  return seen ? ok / seen : 0;
}
function signOf(rows, map, start){
  const pair = map.credit !== undefined || map.debit !== undefined;
  if(pair || map.direction !== undefined) return { mode:'debit-credit pair', pos:0, neg:0, n:0, share:1, invert:false };
  if(map.amount === undefined) return { mode:'none', pos:0, neg:0, n:0, share:0, invert:false };
  let pos = 0, neg = 0, n = 0;
  const lim = Math.min(rows.length, start + 400);
  for(let i = start; i < lim; i++){
    const v = parseNum(rows[i][map.amount]);
    if(isNaN(v) || v === 0) continue;
    n++; if(v > 0) pos++; else neg++;
  }
  const share = n ? pos / n : 0;
  return {
    mode:'single signed column', pos, neg, n,
    share,
    invert: share > 0.8,
    note: share > 0.8
      ? 'Casi todos los importes vienen positivos. Si tu banco escribe los débitos como positivos, hay que invertir el signo de la columna.'
      : (share < 0.2 ? 'Casi todos los importes vienen negativos.' : 'El signo está repartido, como corresponde a una columna con ingresos y egresos.')
  };
}

/** Infer an issuer from statement heading/metadata, never from a merchant
 * chosen merely because it appears in a movement description. Callers pass
 * the document's leading text and may use the result as an account label. */
function inferInstitution(value){
  const text=String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').toUpperCase();
  /** @type {[RegExp,string][]} */
  const known=[
    [/\b(?:BANCO\s+(?:DE\s+LA\s+)?REPUBLICA(?:\s+ORIENTAL(?:\s+DEL\s+URUGUAY)?)?|BROU|RED\s*BROU)\b/,'Banco República'],
    [/\bOCA(?:\s*S\.?\s*A\.?)?\b/,'OCA'],
    [/\bITAU\b/,'Itaú'],
    [/\bSANTANDER\b/,'Santander'],
    [/\bSCOTIABANK\b/,'Scotiabank'],
    [/\bBBVA\b/,'BBVA'],
    [/\bHSBC\b/,'HSBC'],
    [/\b(?:BANCO\s+)?NACION(?:AL)?\b/,'Banco Nación']
  ];
  for(const [pattern,name] of known) if(pattern.test(text)) return name;
  const generic=text.match(/\b(?:BANCO|BANK|BANQUE)\s+(?:DE\s+LA\s+|DEL\s+)?([A-Z][A-Z0-9'-]*(?:\s+(?:[A-Z][A-Z0-9'-]*|DE|DEL|LA|LOS|Y)){0,4})/);
  if(!generic) return '';
  const words=('Banco '+generic[1].toLowerCase()).split(/\s+/);
  return words.map((word,index)=>index>1&&['de','del','la','los','y'].includes(word)?word:word[0].toUpperCase()+word.slice(1)).join(' ');
}

function profileTable(grid){
  const rows = grid && grid.rows ? grid.rows : grid;
  if(!rows || rows.length < 2) throw new Error('No hay filas suficientes para leer columnas.');
  const ncol = grid && grid.ncol ? grid.ncol : Math.max.apply(null, rows.map(r => r.length));
  let hi = -1, map = null, named = false;
  for(let i = 0; i < Math.min(rows.length, 50); i++){
    const m = sniffHeader(rows[i]);
    if(m && m.date !== undefined && (m.amount !== undefined || m.debit !== undefined || m.credit !== undefined)){ hi = i; map = m; named = true; break; }
  }
  if(!map || hi < 0){ hi = -1; map = inferColumns(rows, ncol); }
  else {
    /* A named header can be PARTLY legible, and that is the normal case for
     * a scanned statement: the recogniser read `cuenta` and `Fecha` and
     * turned `Importe` into `lmporte`, because a capital I and an l are the
     * same nine pixels at 7.2 pt. The named pass returned
     * `{date, desc, acct}` and the amount was simply absent — so every row
     * was skipped and the extract was reported as "no signed amounts found",
     * which is a statement about the user's bank statement and is wrong.
     *
     * The fix is to keep everything the header named and infer only what it
     * missed. The header is trusted for the roles it recognised because a
     * name is a stronger signal than a type, but it is not treated as
     * complete.
     */
    const guess = inferColumns(rows, ncol);
    // Named money columns are authoritative. Never infer another monetary
    // role from a running balance or override a signed-amount column.
    for(const role of ['date','desc','acct','cur']) if(map[role] === undefined && guess[role] !== undefined) map[role] = guess[role];
    if(map.amount === undefined && map.credit === undefined && map.debit === undefined){
      const money = Object.entries(guess).filter(([role,col]) => ['amount','credit','debit'].includes(role) && col !== map.balance);
      for(const [role,col] of money) map[role] = col;
    }
  }
  const start = hi < 0 ? 0 : hi + 1;
  if(map.date === undefined) throw new Error('No encontré una columna de fecha reconocible.');
  const conf = {};
  const roles = [];
  for(const role in map){
    if(map[role] === undefined) continue;
    conf[role] = confidenceOf(rows, map, role, start);
    roles.push({ col: map[role], role, label: ROLE_LABEL[role] || role, confidence: conf[role], named: named });
  }
  const metadata = rows.slice(0, Math.max(start, 4)).flat().join(' ');
  const currencies = [...new Set(metadata.match(/\b(?:USD|UYU|EUR|GBP)\b/g) || [])];
  const declaredCurrency = currencies.length === 1 ? currencies[0] : '';
  const account = metadata.match(/(?:cuenta|compte|account)\s*:?\s*(?:USD|UYU|EUR|GBP)?\s*([0-9][0-9-]{5,})/i)?.[1] || '';
  const institution = inferInstitution(metadata);
  const sign = signOf(rows, map, start);
  return {
    rows, ncol, map, conf, roles, sign, declaredCurrency, account, institution,
    headerIndex: hi, start,
    named,
    sample: rows.slice(start, start + 3)
  };
}

/* ---------------------------------------------------------------
   Stage 3 · roles → transactions.
   `invert` is off by default, which is what `ingestText` has always done;
   the agent has to be the one to decide, out loud, to turn it on.
   --------------------------------------------------------------- */
function applyMapping(rows, prof, opts){
  opts = opts || {};
  const map = prof.map;
  const acctName = opts.acct || prof.institution || prof.account || 'Extracto';
  /* The currency currently selected in the dashboard is a view preference,
     not evidence about the file being imported. Falling back to TX.cur made
     a bare "$125" silently become UYU on this machine and USD on another. */
  const cur = opts.cur || prof.declaredCurrency || '';
  const invert = !!opts.invert;
  const start = prof.start;
  const out = [];
  for(let i = start; i < rows.length; i++){
    const r = rows[i];
    const d = parseDate(r[map.date]);
    if(!d || isNaN(d.getTime())) continue;
    let amt = NaN;
    if(map.credit !== undefined || map.debit !== undefined){
      const c = map.credit !== undefined ? parseNum(r[map.credit]) : 0;
      const db = map.debit !== undefined ? parseNum(r[map.debit]) : 0;
      amt = (isNaN(c) ? 0 : c) - (isNaN(db) ? 0 : Math.abs(db));
    } else if(map.amount !== undefined) amt = parseNum(r[map.amount]);
    if(map.direction !== undefined && map.amount !== undefined && map.credit === undefined && map.debit === undefined){
      const direction = norm(r[map.direction]);
      if(/debito|debit|cargo|egreso/.test(direction)) amt = -Math.abs(amt);
      else if(/credito|credit|abono|ingreso/.test(direction)) amt = Math.abs(amt);
      else throw new Error('Tipo de movimiento desconocido en la fila ' + (i + 1));
    }
    if(isNaN(amt) || amt === 0) continue;
    if(invert) amt = -amt;
    const desc = (map.desc !== undefined ? r[map.desc] : '') || 'Movimiento';
    let rowCur = cur;
    if(map.cur !== undefined && !(prof.declaredCurrency && /operacion/i.test(String(rows[prof.headerIndex]?.[map.cur] || '')))){
      const cv = norm(r[map.cur]);
      if(/usd|dolar|dólar/.test(cv)) rowCur = 'USD';
      else if(/uyu|peso/.test(cv)) rowCur = 'UYU';
      else if(/^[a-z]{3}$/.test(cv)) rowCur = cv.toUpperCase();
      else if(/eur|euro/.test(cv)) rowCur = 'EUR';
      else if(/gbp|libra/.test(cv)) rowCur = 'GBP';
      else if(cv) throw new Error('Moneda no reconocida en la fila ' + (i + 1) + ': ' + r[map.cur]);
    }
    if(!rowCur) throw new Error('El archivo no identifica la moneda de forma inequívoca. Leé el código o la cabecera de la fuente y aplicá una moneda sólo si esa evidencia la respalda.');
    const rowAcct = (map.acct !== undefined ? String(r[map.acct] || '').trim() : '') || acctName;
    /* NO rounding here. `Math.round(amt)` used to sit in this line, and it is
       invisible in every fixture — the generated statements write whole pesos
       with two decimals (`-9.973,00`), so rounding a thousand rows changes
       nothing and the drift measures exactly zero.

       A real statement says `-9.973,47`. Then every row loses up to half a
       peso, and across three thousand rows the app's total stops agreeing with
       the bank's by an amount nobody can explain. Rounding is DISPLAY's job and
       `money()` already does it; arithmetic has to be the file's arithmetic. */
    let originalCurrency = '', originalAmount = null;
    const notes = map.notes !== undefined ? String(r[map.notes] || '') : '';
    if(map.cur !== undefined && rowCur !== String(r[map.cur]).trim()){
      originalCurrency = String(r[map.cur]).trim(); originalAmount = map.originalAmount !== undefined ? parseNum(r[map.originalAmount]) : null;
    }
    const original = notes.match(/(?:UYU|USD)\s+([\d.,]+)/i);
    if(original){ originalCurrency = original[0].split(/\s/)[0]; originalAmount = parseNum(original[1]); }
    out.push({ date: day0(d), desc: String(desc).trim(), cat: classify(desc, amt), acct: rowAcct, cur: rowCur, amt, originalCurrency:originalCurrency || null, originalAmount:Number.isFinite(originalAmount) ? originalAmount : null, notes, counterparty:map.counterparty !== undefined ? String(r[map.counterparty] || '') : '', sourceRow:i + 1, balance:map.balance !== undefined ? parseNum(r[map.balance]) : null });
  }
  if(!out.length) throw new Error('No encontré importes con signo en el archivo. Revisá la columna de monto.');
  return out;
}

/* The one-call path the file input still uses. */
function ingestText(text, acctName){
  const grid = parseDelimited(text);
  const prof = profileTable(grid);
  return applyMapping(prof.rows, prof, { acct: acctName });
}
export { HDR, ROLE_LABEL, applyMapping, inferInstitution, ingestText, inferColumns, parseDate, parseDelimited, parseNum, profileTable, signOf, sniffDelim, sniffHeader, splitRows };
