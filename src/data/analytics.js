import { TX } from './state.js';
import { day0, daySpan, dkey, median, merchant, norm, plusDays, sum } from '../format.js';
import { MIN_DATE, MAX_DATE } from '../util/time.js';
/* DATA/ANALYTICS */




/* ================================================================
   10 · ANALYTICS — every number on screen comes from here
   ================================================================ */
/* La ventana de lectura. "5 M" dice cinco meses y tiene que ser cinco meses:
   siete de los doce meses tienen 31 días, así que 150 días son cinco meses en
   junio y cuatro y medio en marzo — y una ventana que empieza a mitad de mes
   deja fuera el sueldo, que es el día 4, y convierte un mes sano en uno que
   parece perdidos. Un número de días no puede decir "cinco meses"; esta
   función sí. El resto de las ventanas son cuentas de días exactas. */
function windowStart(days, end){
  const e = day0(end || TX.today);
  if(days === 150) return new Date(e.getFullYear(), e.getMonth() - 4, 1);
  const s = new Date(e); s.setDate(s.getDate() - days + 1);
  return s;
}
function windowRange(days, end, range){
  const to = day0(range && range.to || end || TX.today);
  const from = day0(range && range.from || windowStart(days, to));
  return { from, to };
}
function slice(days, end, range){
  const period = windowRange(days, end, range);
  return TX.txns.filter(t => t.date >= period.from && t.date <= period.to);
}
function analyse(days, cur, range){
  const period = windowRange(days, TX.today, range);
  const all = slice(days, period.to, period);
  const rows = all.filter(t => t.cur === cur);
  const income = sum(rows.filter(t => t.amt > 0).map(t => t.amt));
  const spend  = -sum(rows.filter(t => t.amt < 0).map(t => t.amt));
  const end = period.to;
  const start = period.from;
  /* El largo real de la ventana, que no es el número que la pidió.
     "5 M" es de calendario: del 1º de junio a hoy son 125 días, no 150.
     Repartir el gasto entre 150 cuando sólo hubo 125 subestima el gasto
     diario en un 20% — y deja 25 columnas siempre vacías al final del
     gráfico, que es lo que hace que la ventana se vea rota. Para 7, 30 y
     90 los dos números coinciden y nada cambia. */
  const span = Math.max(1, daySpan(start, end) + 1);
  const byDay = [];
  for(let i = 0; i < span; i++){
    const d = new Date(start); d.setDate(d.getDate() + i);
    byDay.push({ date: d, inc: 0, out: 0, n: 0 });
  }
  rows.forEach(t => {
    const i = daySpan(start, t.date);
    if(i >= 0 && i < span){ byDay[i].n++; if(t.amt > 0) byDay[i].inc += t.amt; else byDay[i].out -= t.amt; }
  });
  const mean = byDay.map((_, i) => {
    const lo = Math.max(0, i - 6);
    const s = sum(byDay.slice(lo, i + 1).map(d => d.out));
    return s / (i - lo + 1);
  });
  const byCat = {};
  rows.filter(t => t.amt < 0).forEach(t => { byCat[t.cat] = (byCat[t.cat] || 0) - t.amt; });
  const cats = Object.keys(byCat).map(k => ({ cat:k, v:byCat[k], share: spend ? byCat[k] / spend : 0 })).sort((a, b) => b.v - a.v);
  const byAcct = {};
  rows.forEach(t => { byAcct[t.acct] = (byAcct[t.acct] || 0) + (t.amt < 0 ? -t.amt : 0); });
  const burn = spend / span, eq = income / span;
  return {
    /* `days` es la ventana que pidió la persona — 7/30/90/150 — y es lo que
       la prosa nombra ("los cinco meses"). `span` es cuántos días cubre de
       verdad, y es lo único con el que se puede dividir. Confundir los dos
       es lo que hacía que la palanca naciera muerta. */
    days, span, cur, range:period, rows, income, spend, net: income - spend, burn, eq, excess: burn - eq,
    byDay, mean, cats,
    accounts: Object.keys(byAcct).map(k => ({ acct:k, v:byAcct[k] })).sort((a, b) => b.v - a.v),
    n: rows.length,
    first: start, last: end
  };
}
/**
 * One filter, two callers.
 *
 * The Registro table has always filtered its rows here, and the agent now
 * needs to filter the same rows: "mostrame los Netflix de mayo", "cuánto
 * gasté en supermercado la semana pasada". Two implementations of "what
 * matches" drift — and the day they drift, the agent reports a total that
 * disagrees with the row list under it, which is the one thing an agent
 * reading your bank statement must never do.
 *
 * So the predicate lives here and `passFilters()` in the view became a call.
 *
 * @param {{q?: string, cat?: string, acct?: string, cur?: string,
 *          from?: number, to?: number, startDate?: Date, endDate?: Date,
 *          rows?: any[], anchor?: Date}} f
 */
function filterRows(f){
  f = f || {};
  let rows = f.rows || TX.txns;
  if(f.cur) rows = rows.filter(t => t.cur === f.cur);
  if(f.cat) rows = rows.filter(t => t.cat === f.cat);
  if(f.acct) rows = rows.filter(t => t.acct === f.acct);
  if(f.q){
    const q = norm(f.q);
    /* `indexOf('')` devuelve 0 en todas partes: comparar el importe contra
       una búsqueda sin dígitos hacía que "netflix" devolviera las 188 filas.
       Sólo tiene sentido comparar el número si el usuario escribió un número. */
    const digits = q.replace(/\D/g, '');
    rows = rows.filter(t => norm(t.desc).indexOf(q) >= 0 || norm(t.cat).indexOf(q) >= 0 || norm(t.acct).indexOf(q) >= 0
      || (digits.length > 0 && String(t.amt).replace('-', '').replace(/\D/g, '').indexOf(digits) >= 0));
  }
  /* `from`/`to` are day offsets from an anchor, which is what the density
     brush already produces and what a spoken "la semana pasada" becomes. */
  const anchor = f.anchor || TX.today;
  if(f.startDate || f.endDate){
    const lo = f.startDate ? day0(f.startDate) : MIN_DATE;
    const hi = f.endDate ? day0(f.endDate) : MAX_DATE;
    rows = rows.filter(t => t.date >= lo && t.date <= hi);
  } else if(f.from != null || f.to != null){
    const lo = f.from == null ? -Infinity : plusDays(anchor, f.from);
    const hi = f.to == null ? Infinity : plusDays(anchor, f.to);
    rows = rows.filter(t => t.date >= lo && t.date <= hi);
  }
  return rows;
}
function recurrences(){
  const win = slice(180);
  const g = {};
  win.filter(t => t.amt < 0).forEach(t => {
    const k = merchant(t.desc);
    if(k) (g[k] = g[k] || []).push(t);
  });
  const out = [];
  for(const k in g){
    const arr = g[k].sort((a, b) => a.date - b.date);
    /* Two hits in six months are an anecdote. The panel projects a bill
       forward to next month, and a projection needs a pattern, not a
       coincidence — especially once the extract is dense enough for
       coincidences to be common. */
    if(arr.length < 3) continue;
    const amts = arr.map(t => -t.amt);
    const med = median(amts);
    if(med <= 0) continue;
    if(median(amts.map(a => Math.abs(a - med))) > med * 0.2) continue;
    const gaps = [];
    for(let i = 1; i < arr.length; i++) gaps.push(daySpan(arr[i - 1].date, arr[i].date));
    const step = Math.round(median(gaps));
    if(step < 20 || step > 40) continue;
    /* A bill recurs on a schedule. Judging only by the median gap, two
       random purchases of a similar amount a few weeks apart are
       indistinguishable from a subscription — which is how "fui dos
       veces al mismo supermercado" ends up billed as a recurring charge.
       Every gap has to sit on the schedule, not just the middle one. */
    if(gaps.some(g => Math.abs(g - step) > 3)) continue;
    const last = arr[arr.length - 1];
    const next = new Date(last.date); next.setDate(next.getDate() + step);
    out.push({ key:k, desc:last.desc, cat:last.cat, cur:last.cur, acct:last.acct, step:step, amount:med,
      last:last.date, next:next, n:arr.length, first:arr[0].date, monthly: med * (30 / step) });
  }
  out.sort((a, b) => b.monthly - a.monthly);
  return out;
}
export { analyse, filterRows, recurrences, slice, windowRange, windowStart };
