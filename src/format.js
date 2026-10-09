import { DAY_MS, MIN_DATE, MAX_DATE } from './util/time.js';
/* FORMAT */
/* ================================================================
   5 · FORMAT
   ================================================================ */
const CURNAME = { UYU:'pesos uruguayos', USD:'dólares' };
const currencyFormats=compact=>({get(cache,code){
  if(typeof code!=='string'|| !/^[A-Z]{3}$/.test(code)) return cache[code];
  return cache[code] || (cache[code]=new Intl.NumberFormat('es-UY',{style:'currency',currency:code,maximumFractionDigits:2,currencyDisplay:'narrowSymbol',...(compact?{notation:'compact'}:{})}));
}});
const NF = new Proxy({
  UYU: new Intl.NumberFormat('es-UY', { style:'currency', currency:'UYU', maximumFractionDigits:0, currencyDisplay:'narrowSymbol' }),
  USD: new Intl.NumberFormat('es-UY', { style:'currency', currency:'USD', maximumFractionDigits:2, currencyDisplay:'narrowSymbol' })
},currencyFormats(false));
const NFC = new Proxy({
  UYU: new Intl.NumberFormat('es-UY', { style:'currency', currency:'UYU', notation:'compact', maximumFractionDigits:2, currencyDisplay:'narrowSymbol' }),
  USD: new Intl.NumberFormat('es-UY', { style:'currency', currency:'USD', notation:'compact', maximumFractionDigits:1, currencyDisplay:'narrowSymbol' })
},currencyFormats(true));
const NI = new Intl.NumberFormat('es-UY', { maximumFractionDigits:0 });
const ND = new Intl.NumberFormat('es-UY', { maximumFractionDigits:0 });
const DF_S = new Intl.DateTimeFormat('es-UY', { day:'2-digit', month:'2-digit' });
/* Contexto 2D aparte, sólo para medir texto. Los canvas de los gráficos son
   WebGL: pedirles un 2D devuelve null y el que lo pide revienta la vista
   entera. Un lienzo scratch es lo único que puede medir sin tocar la pantalla. */
const LBL_MEASURE = (() => {
  const c = document.createElement('canvas').getContext('2d');
  c.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  return s => c.measureText(s).width;
})();
const DF_L = new Intl.DateTimeFormat('es-UY', { weekday:'long', day:'numeric', month:'long' });
const DF_M = new Intl.DateTimeFormat('es-UY', { month:'short' });
const nospace = s => s.replace(/[\s\u00a0\u202f]/g, '');
const money = (v, c) => nospace(NF[c].format(Math.round(v)));
const moneyC = (v, c) => nospace(NFC[c].format(Math.round(v)));
const n0 = v => NI.format(Math.round(v));
const n1 = v => new Intl.NumberFormat('es-UY', { minimumFractionDigits:1, maximumFractionDigits:1 }).format(v);
const day0 = d => { const x = new Date(d); x.setHours(0,0,0,0); return x; };
const dkey = d => day0(d).getTime();

/* ---------------------------------------------------------------
   Day arithmetic. Two shapes, twenty-two call sites, one owner.
   ---------------------------------------------------------------
   The duplication audit found this: "how many days apart are these" and "the
   date N days from here" were written out by hand in nine files. And the two
   shapes were not even consistent with each other — some sites added
   `864e5 * n` milliseconds to a timestamp and some went through `day0()`
   first.

   That inconsistency is the bug. `getTime() + 864e5` on a local midnight
   lands on 23:00 the day before a daylight-saving change, or 01:00 after one,
   and a filter written as `t.date > new Date(TX.today.getTime() - 29*864e5)`
   then quietly includes or drops a day depending on which month the user
   happens to be looking at. Uruguay has no DST, so it would have been
   invisible here and real for anyone who opened the app in a country that
   does.

   `plusDays` walks the calendar with `setDate`, which is what "30 days ago"
   means to a person, and `daySpan` counts calendar days the same way. Neither
   can be off by an hour, let alone a day. */

/**
 * Whole calendar days from `a` to `b`. Negative when `b` is before `a`.
 *
 * @param {Date|number|string} a
 * @param {Date|number|string} b
 * @returns {number}
 */
const daySpan = (a, b) => Math.round((dkey(b) - dkey(a)) / DAY_MS);

/**
 * The same wall-clock day, `n` days away. DST-safe.
 *
 * @param {Date|number|string} d
 * @param {number} n
 * @returns {Date}
 */
function plusDays(d, n){
  const x = day0(d);
  x.setDate(x.getDate() + n);
  return x;
}
/**
 * A calendar day as `YYYY-MM-DD`.
 *
 * `dkey` returns a timestamp, which is right for arithmetic and unreadable
 * for anything that has to be said out loud or compared as text. This is
 * the same midnight-to-midnight conversion `dkey` already relies on, so
 * the two agree on which day a Date belongs to — including in the
 * negative-offset zones where a naive `toISOString()` would report the day
 * before, shifting every stated date by one.
 *
 * @param {Date} d
 * @returns {string}
 */
const isoDay = d => {
  const x = day0(d);
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
};
const CAP = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const sum = a => a.reduce((x, y) => x + y, 0);
const toCents = value => Math.round((Number(value)||0)*100);
const fromCents = value => value/100;
const roundMoney = (value,places=2) => {
  const scale=10**places;
  return Math.round(((Number(value)||0)+Number.EPSILON)*scale)/scale;
};
const sumMoney = values => fromCents(values.reduce((total,value)=>total+toCents(value),0));
/* Cómo se nombra cada ventana, en sus dos formas: la larga para una frase
   ("en los últimos cinco meses") y la corta para el sujeto ("los cinco meses
   cierran en rojo"). Centralizado porque el mismo ternario estaba copiado en
   cuatro lugares y con cinco meses los cuatro decían "el trimestre". */
const PER = {
  7:   ['la última semana',       'la semana'],
  30:  ['los últimos 30 días',     'el mes'],
  90:  ['los últimos 90 días',     'el trimestre'],
  150: ['los últimos cinco meses', 'los cinco meses']
};
const perLong  = n => (PER[n] || [n + ' días', n + ' días'])[0];
const perShort = n => (PER[n] || [n + ' días', n + ' días'])[1];
const CAPU = s => s.charAt(0).toUpperCase() + s.slice(1);
function median(a){ if(!a.length) return 0; const s = a.slice().sort((x,y)=>x-y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m-1] + s[m]) / 2; }
function norm(s){
  return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function merchant(desc){
  const t = norm(desc).split(' ').filter(w => w.length > 2 && !/^(sa|srl|srls|sas|sa$|the|debito|credito|compra|pago|transf)/.test(w));
  return t.slice(0, 3).join(' ');
}
/**
 * A stable identity for one transaction.
 *
 * Rows arrive from five different decoders with no id of their own, and
 * an array index is not one: `reindex()` sorts by date on every load, so
 * row 12 is a different movement on the next boot. Anything that has to
 * name a single row — the agent deleting one, the table pointing at one,
 * a test asserting on one — needs an identity that survives a reload.
 *
 * Derived from the row's own content, so it is stable across sessions and
 * identical for the same statement imported twice. FNV-1a: short, no
 * dependency, and collisions across a few thousand rows are not a
 * practical concern here. An explicitly transcribed statement can contain
 * two identical movements; sourceOccurrence distinguishes its second and
 * later copies while preserving existing IDs for the first copy.
 *
 * @param {{date: Date, desc: string, acct: string, cur: string, amt: number, sourceOccurrence?: number}} t
 * @returns {string}
 */
function rowId(t){
  const repeat=Number(t.sourceOccurrence)||0;
  const s = dkey(t.date) + '|' + t.cur + '|' + t.amt + '|' + norm(t.desc) + '|' + norm(t.acct || '') +
    (repeat>0?'|repeat:'+repeat:'');
  let h = 0x811c9dc5;
  for(let i = 0; i < s.length; i++){
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return 'mv-' + h.toString(36);
}

export { CAP, CAPU, CURNAME, DAY_MS, MIN_DATE, MAX_DATE, DF_L, DF_M, DF_S, LBL_MEASURE, ND, NF, NFC, NI, PER, day0, daySpan, dkey, fromCents, isoDay, median, merchant, money, moneyC, n0, n1, norm, nospace, perLong, perShort, plusDays, roundMoney, rowId, sum, sumMoney, toCents };
