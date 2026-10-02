import { axisRow, stage } from './anim.js';
import { TX } from '../data/state.js';
import { CAP, DF_S, dkey } from '../format.js';
import { $, A, T } from '../util/dom.js';
/* CHARTS/DENSITY */





const DENS = { from:null, to:null, drag:null };
function drawDens(){
  const st = stage('#stage-dens'); if(!st) return;
  const cv = st.canvas, W = cv.clientWidth, H = cv.clientHeight;
  if(W < 40) return;
  st.begin();
  const n = 90;
  const s = new Date(TX.today); s.setDate(s.getDate() - (n - 1));
  const counts = new Array(n).fill(0), spends = new Array(n).fill(0);
  TX.txns.forEach(t => {
    if(t.date < s || t.date > TX.today) return;
    const i = Math.round((dkey(t.date) - dkey(s)) / 86400000);
    if(i < 0 || i >= n) return;
    counts[i]++;
    if(t.amt < 0) spends[i] -= t.amt;
  });
  const maxC = Math.max(1, ...counts);
  const step = W / n, bw = Math.max(1.4, step - 1.6);
  counts.forEach((c, i) => {
    const h = Math.max(1.5, c / maxC * (H - 12));
    const inSel = !DENS.from || (i >= DENS.from && i <= DENS.to);
    st.rect(i * step, H - h, bw, h, inSel ? A(T.accent, .78) : A(T.fg, .14), 1);
  });
  if(DENS.from != null){
    const x0 = DENS.from * step, x1 = (DENS.to + 1) * step;
    st.rect(x0, 0, x1 - x0, H, A(T.accent, .07));
    [x0, x1].forEach(x => st.rect(Math.round(x) - 0.5, 0, 1, H, A(T.accent, .8)));
  }
  st.end();
  axisRow(cv, [
    { t: DF_S.format(s), p: 2 }, { t: DF_S.format(new Date(s.getTime() + 45 * 864e5)), p: 50 },
    { t: DF_S.format(TX.today), p: 98 }
  ]);
  const from = DENS.from != null ? new Date(s.getTime() + DENS.from * 864e5) : null;
  const to   = DENS.to   != null ? new Date(s.getTime() + DENS.to   * 864e5) : null;
  $('#reg-rangehint').textContent = from ? (CAP(DF_S.format(from)) + ' → ' + DF_S.format(to) + ' · click para soltar') : 'arrastrá para acotar un rango';
}
const TAU_ = Math.PI * 2;
export { DENS, TAU_, drawDens };
