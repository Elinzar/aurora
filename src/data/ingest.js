
import { TX } from './state.js';
import { classify } from './taxonomy.js';
import { day0, norm } from '../format.js';
import { $ } from '../util/dom.js';
/* DATA/INGEST */

/* ================================================================
   8 · INGEST — tolerant bank CSV
   ================================================================ */
function splitRows(text){
  text = text.replace(/^﻿/, '');
  const head = text.slice(0, text.indexOf('\n') + 1 || 400);
  const cnt = { ';':0, ',':0, '\t':0 };
  for(const ch of head) if(ch in cnt) cnt[ch]++;
  const delim = Object.keys(cnt).reduce((a, b) => cnt[b] > cnt[a] ? b : a, ';');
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
const HDR = {
  date:   ['fecha','date','fec','fecha operacion','fecha de operacion','fecha movimiento','fecha valor','f operacion','dia'],
  desc:   ['detalle','descripcion','concepto','glosa','movimiento','referencia','texto','beneficiario','observacion'],
  debit:  ['debito','debitos','salida','gasto','cargo','monto debito','importe debito','egreso','retiro'],
  credit: ['credito','creditos','ingreso','entrada','haber','monto credito','importe credito','acredito','deposito'],
  amount: ['importe','monto','amount','valor','total'],
  cur:    ['moneda','currency','divisa'],
  /* La cuenta es tan parte del extracto como el importe: sin ella todo el
     archivo queda etiquetado con el nombre del archivo y el filtro por cuenta
     no tiene nada que filtrar. */
  acct:   ['cuenta','account','caja','tarjeta','medio de pago','iban','alias']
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
  let neg = false;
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
  const t = Date.parse(s);
  return isNaN(t) ? null : new Date(t);
}
function ingestText(text, acctName){
  const rows = splitRows(text);
  if(rows.length < 2) throw new Error('No encontré filas de datos en el archivo.');
  let hi = -1, map = null;
  for(let i = 0; i < Math.min(rows.length, 10); i++){
    const m = sniffHeader(rows[i]);
    if(m && (m.date !== undefined || m.amount !== undefined || m.debit !== undefined)){ hi = i; map = m; break; }
  }
  const acct = acctName || 'Extracto';
  const out = [];
  if(hi < 0){
    /* No usable header: infer — one date column, one text column, one or two numeric columns. */
    const ncol = Math.max.apply(null, rows.map(r => r.length));
    const numAt = [], txtAt = [];
    for(let c = 0; c < ncol; c++){
      let num = 0, txt = 0, dat = 0;
      for(const r of rows){
        const v = r[c]; if(v == null || !String(v).trim()) continue;
        if(parseDate(v) && /\d/.test(v)) dat++;
        else if(!isNaN(parseNum(v))) num++;
        else if(String(v).trim().length > 2) txt++;
      }
      if(dat > rows.length * 0.6) map = Object.assign(map || {}, { date:c });
      else if(num > rows.length * 0.6) numAt.push(c);
      else if(txt > rows.length * 0.6) txtAt.push(c);
    }
    if(txtAt.length) map = Object.assign(map || {}, { desc: txtAt[0] });
    if(numAt.length === 1) map = Object.assign(map || {}, { amount: numAt[0] });
    else if(numAt.length >= 2){ map = Object.assign(map || {}, { credit: numAt[0], debit: numAt[1] }); }
    if(map.date === undefined) throw new Error('No encontré una columna de fecha reconocible.');
  }
  const start = hi < 0 ? 0 : hi + 1;
  for(let i = start; i < rows.length; i++){
    const r = rows[i];
    if(map.date !== undefined){
      const d = parseDate(r[map.date]);
      if(!d || isNaN(d.getTime())) continue;
      var D = d;
    }
    let amt = NaN;
    if(map.credit !== undefined || map.debit !== undefined){
      const c = map.credit !== undefined ? parseNum(r[map.credit]) : 0;
      const db = map.debit !== undefined ? parseNum(r[map.debit]) : 0;
      amt = (isNaN(c) ? 0 : c) - (isNaN(db) ? 0 : Math.abs(db));
    } else if(map.amount !== undefined) amt = parseNum(r[map.amount]);
    if(isNaN(amt) || amt === 0) continue;
    const desc = (map.desc !== undefined ? r[map.desc] : '') || 'Movimiento';
    let cur = TX.cur;
    if(map.cur !== undefined){
      const cv = norm(r[map.cur]);
      if(/usd|dolar|dólar/.test(cv)) cur = 'USD';
      else if(/uyu|peso/.test(cv)) cur = 'UYU';
    }
    const rowAcct = (map.acct !== undefined ? String(r[map.acct] || '').trim() : '') || acct;
    out.push({ date: day0(D), desc: String(desc).trim(), cat: classify(desc, amt), acct: rowAcct, cur: cur, amt: Math.round(amt) });
  }
  if(!out.length) throw new Error('No encontré importes con signo en el archivo. Revisá la columna de monto.');
  return out;
}
export { HDR, ingestText, parseDate, parseNum, sniffHeader, splitRows };
