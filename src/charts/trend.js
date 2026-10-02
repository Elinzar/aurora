import { N } from '../agent/places.js';
import { axisRow, stage } from './anim.js';
import { barLabels } from './labels.js';
import { recurrences } from '../data/analytics.js';
import { TX } from '../data/state.js';
import { set } from '../dom/writer.js';
import { DF_M, merchant, moneyC, n1, sum } from '../format.js';
import { $, A, T } from '../util/dom.js';
/* CHARTS/TREND */










function drawTrend(){
  const st = stage('#stage-trend'); if(!st) return;
  const cv = st.canvas, W = cv.clientWidth, H = cv.clientHeight;
  if(W < 40) return;
  st.begin();
  const rec = recurrences().filter(r => r.cur === TX.cur);
  const keys = {};
  rec.forEach(r => { keys[merchant(r.desc)] = r; });
  /* Only the months the extract actually covers. Drawing zeros for months
     before the file starts would claim "you spent nothing", which the data
     does not say — it says the file does not reach that far. */
  const rows = TX.txns.filter(t => t.amt < 0 && t.cur === TX.cur && keys[merchant(t.desc)]);
  const months = [];
  if(rows.length){
    const t0 = new Date(Math.min.apply(null, rows.map(t => t.date.getTime())));
    const a0 = new Date(t0.getFullYear(), t0.getMonth(), 1);
    const c0 = new Date(TX.today.getFullYear(), TX.today.getMonth(), 1);
    const n = Math.min(12, Math.max(1, (c0.getFullYear() - a0.getFullYear()) * 12 + (c0.getMonth() - a0.getMonth()) + 1));
    for(let i = n - 1; i >= 0; i--){
      const a = new Date(c0.getFullYear(), c0.getMonth() - i, 1);
      const b = new Date(c0.getFullYear(), c0.getMonth() - i + 1, 1);
      const v = rows.filter(t => t.date >= a && t.date <= (i === 0 ? TX.today : new Date(b.getTime() - 1)))
        .reduce((x, y) => x - y.amt, 0);
      months.push({ a, v, partial: i === 0 });
    }
  }
  if(!months.length){
    set($('#trend-hint'), 'tu extracto no alcanza para una serie mensual');
    st.end(); barLabels(cv, []); return;
  }
  const padL = 6, padR = 6, padT = 26, padB = 4;
  const plotH = H - padT - padB, plotW = W - padL - padR;
  const maxV = Math.max(1, ...months.map(m => m.v));
  /* Round the ceiling up to something a human reads, so the bar fills the
     frame instead of stopping at 87% of it. */
  const mag = Math.pow(10, Math.floor(Math.log10(maxV)));
  const top = Math.ceil(maxV / (mag / 2)) * (mag / 2) || maxV;
  const N = months.length, step = plotW / N, bw = Math.min(96, step * 0.52);
  [1/3, 2/3, 1].forEach(f => st.rect(padL, Math.round(padT + plotH * (1 - f)), plotW, 1, A(T.fg, f === 1 ? .26 : .07)));
  /* The mean of the closed months: the line that turns the bars into one claim. */
  const done = months.filter(m => !m.partial);
  const avg = done.length ? sum(done.map(m => m.v)) / done.length : 0;
  if(avg > 0){
    const y = Math.round(padT + plotH * (1 - avg / top));
    st.rect(padL, y, plotW, 1, A(T.fg, .40));
  }
  const labels = [];
  months.forEach((m, i) => {
    const x = padL + i * step + (step - bw) / 2;
    const h = Math.max(4, m.v / top * plotH);
    const last = i === N - 1;
    const y0 = padT + plotH - h;
    /* Measured, not guessed: a flat wash of white at 30% over a 13.5% canvas
       composites to roughly L38, which leaves 98.9% of this canvas below the
       contrast floor — the month was technically drawn and practically
       invisible, which is exactly what "no contrast" meant. The column now
       carries a body that lightens towards the top plus a lit cap, so the
       encoding survives on a dim screen and on a projector. */
    const hue = last ? T.accent : T.out;
    /* 64 franjas sin redondeo: el degradado tiene que ser invisible. Con pocas
       franjas y esquinas redondeadas el SDF deja un festón lateral por banda y
       la columna se ve rayada — que es exactamente el defecto que el usuario
       reports como "sin contraste". */
    const BANDS = 64;
    for(let s = 0; s < BANDS; s++){
      const f = s / (BANDS - 1);
      st.rect(x, y0 + h * s / BANDS, bw, h / BANDS + .4,
        A(hue, (last ? .34 : .30) + f * (last ? .46 : .50)), 0);
    }
    st.rect(x, y0, bw, 2.5, A(hue, 1), 1);
    /* The lit left edge is what gives the column depth; without it a wide
       rectangle reads as a slab of fog instead of a bar. */
    st.rect(x, y0, 1.5, h, A(T.fg, last ? .30 : .22));
    labels.push({ t: moneyC(m.v, TX.cur), p: ((i + 0.5) / N * 100), y: y0 - 8, last: last });
  });
  st.end();
  axisRow(cv, months.map((m, i) => ({ t: DF_M.format(m.a).toUpperCase(), p: ((i + 0.5) / N * 100) })));
  barLabels(cv, labels);
  /* The variation compares two CLOSED months. Comparing against the month in
     progress manufactures a collapse that is just the calendar. */
  const prev = done.length > 1 ? done[done.length - 2].v : 0, cur0 = done.length ? done[done.length - 1].v : 0;
  const d = prev > 0 ? (cur0 - prev) / prev : 0;
  const parts = ['carga fija · ' + N + (N === 1 ? ' mes' : ' meses') + ' de tu extracto'];
  if(done.length) parts.push('media ' + moneyC(avg, TX.cur));
  if(prev > 0 && Math.abs(d) > 0.02) parts.push('variación ' + n1(d * 100) + '%');
  if(months[N - 1].partial) parts.push('el último está en curso');
  set($('#trend-hint'), parts.join(' · '));
}

/* ---- 90-day density, brushable ---- */
export { drawTrend };
