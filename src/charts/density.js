import { axisRow, stage } from './anim.js';
import { windowRange } from '../data/analytics.js';
import { TX } from '../data/state.js';
import { CAP, DF_S, daySpan, plusDays } from '../format.js';
import { $, A, T, clamp } from '../util/dom.js';
/* CHARTS/DENSITY */

const DENS = { from:null, to:null, drag:null, count:0 };

function densityWindow(){
  const { from, to } = windowRange(TX.days, TX.today, TX.range);
  const span = Math.max(1, daySpan(from, to) + 1);
  /* Keep a day per bar for useful short audits. At longer ranges one bar
     represents a week, so a three-year ledger remains readable and each
     brush bucket still maps back to exact inclusive dates. */
  const count = span <= 210 ? span : Math.min(180, Math.ceil(span / 7));
  return { from, to, span, count, unit:span <= 210 ? 'día' : 'semana' };
}

function bucketDates(fromIndex, toIndex, period=densityWindow()){
  if(!period.count || fromIndex == null || toIndex == null) return null;
  const first = Math.min(fromIndex, toIndex), last = Math.max(fromIndex, toIndex);
  const startOffset = Math.floor(first * period.span / period.count);
  const endOffset = Math.max(startOffset, Math.ceil((last + 1) * period.span / period.count) - 1);
  return { from:plusDays(period.from, startOffset), to:plusDays(period.from, Math.min(period.span - 1, endOffset)) };
}

function drawDens(){
  const st = stage('#stage-dens'); if(!st) return;
  const cv = st.canvas, W = cv.clientWidth, H = cv.clientHeight;
  if(W < 40) return;
  const period = densityWindow();
  const n = period.count;
  DENS.count = n;
  st.begin();
  const counts = new Array(n).fill(0);
  TX.txns.forEach(t => {
    if(t.cur !== TX.cur || t.date < period.from || t.date > period.to) return;
    const offset = daySpan(period.from, t.date);
    const i = Math.min(n - 1, Math.floor(offset * n / period.span));
    if(i >= 0) counts[i]++;
  });
  const maxC = Math.max(1, ...counts);
  const step = W / n, bw = Math.max(1.2, step - Math.min(1.8, step * .16));
  counts.forEach((c, i) => {
    const h = Math.max(1.5, c / maxC * (H - 12));
    const inSel = DENS.from == null || (i >= DENS.from && i <= DENS.to);
    st.rect(i * step, H - h, bw, h, inSel ? A(T.accent, .78) : A(T.fg, .14), 1);
  });
  if(DENS.from != null){
    const x0 = DENS.from * step, x1 = (DENS.to + 1) * step;
    st.rect(x0, 0, x1 - x0, H, A(T.accent, .07));
    [x0, x1].forEach(x => st.rect(Math.round(x) - 0.5, 0, 1, H, A(T.accent, .8)));
  }
  st.end();
  const mid = plusDays(period.from, Math.floor((period.span - 1) / 2));
  axisRow(cv, [
    { t: DF_S.format(period.from), p: 2 }, { t: DF_S.format(mid), p: 50 },
    { t: DF_S.format(period.to), p: 98 }
  ]);
  const selected = bucketDates(DENS.from, DENS.to, period);
  $('#reg-rangehint').textContent = selected
    ? CAP(DF_S.format(selected.from)) + ' → ' + DF_S.format(selected.to) + ' · click para soltar'
    : 'arrastrá para acotar un rango';
  const label = $('#reg-density-label');
  if(label) label.textContent = 'Densidad · ' + period.unit + ' · ' + TX.cur;
}

function densityIndex(clientX, rect){
  return clamp(Math.floor((clientX - rect.left) / (rect.width / Math.max(1, DENS.count))), 0, Math.max(0, DENS.count - 1));
}

const TAU_ = Math.PI * 2;
export { DENS, TAU_, bucketDates, densityIndex, densityWindow, drawDens };
