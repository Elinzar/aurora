import { axisRow, seg, stage } from './anim.js';
import { set } from '../dom/writer.js';
import { DF_M, DF_S, LBL_MEASURE, moneyC } from '../format.js';
import { $, A, T, clamp } from '../util/dom.js';
/* CHARTS/FLOW */






let flowHover = -1;
/* El puntero sobre el gráfico es estado del gráfico. Quien lo mueve —el
   handler del cableado— pasa por acá; escribir el binding desde afuera no es
   una operación válida entre módulos. */
function setFlowHover(i){ flowHover = i; }
function getFlowHover(){ return flowHover; }
function drawFlow(an, t){
  const st = stage('#stage-pulso'); if(!st) return;
  const cv = st.canvas, W = cv.clientWidth, H = cv.clientHeight;
  if(W < 40 || H < 40) return;
  st.begin();
  const n = an.byDay.length;
  const padL = 6, padR = 6, padT = 14, padB = 6, gap = 40;
  const topH = (H - padT - padB - gap) * 0.46, botH = (H - padT - padB - gap) * 0.54;
  const y1 = padT, y2 = padT + topH + gap;
  const plotW = W - padL - padR, step = plotW / n;
  const bw = Math.max(1.6, step - Math.max(1, step * 0.22));
  const maxOut = Math.max(1, ...an.byDay.map(d => d.out));
  const k = t === undefined ? 1 : clamp(t, 0, 1);
  /* TOP BAND — the running balance of the period.
     Income is lumpy: it landed on four of thirty days, and the largest deposit
     is 28x the median one. Bar-charting that leaves 26 columns flat on the
     baseline, which is what made this band read as "nothing happens here". The
     balance curve is the same data with the lumpiness turned into the shape
     that matters: it climbs when money arrives and slopes the whole time you
     spend it, and where it crosses the line is where the month is decided. */
  const bal = [];
  let run = 0;
  an.byDay.forEach(d => { run += d.inc - d.out; bal.push(run); });
  const bMax = Math.max(1, ...bal), bMin = Math.min(0, ...bal);
  const yb = v => y1 + topH * (1 - (v - bMin) / (bMax - bMin || 1));
  const yZero = yb(0);
  [1/3, 2/3].forEach(f => st.rect(padL, Math.round(y1 + topH * f), plotW, 1, A(T.fg, .08)));
  st.rect(padL, Math.round(y1 + topH), plotW, 1, A(T.fg, .34));
  const SUB = Math.max(1, Math.round(step / 2));
  for(let i = 0; i < n; i++){
    for(let s = 0; s < SUB; s++){
      const f = s / SUB, nx = bal[i + 1];
      const v = nx === undefined ? bal[i] : bal[i] + (nx - bal[i]) * f;
      const yy = yb(v), x = padL + (i + f) * step;
      const hgt = Math.max(1.2, Math.abs(yy - yZero));
      const c = v >= 0 ? T.pos : T.neg;
      st.rect(x, Math.min(yy, yZero), 2 + step / SUB, hgt, A(c, .26), 0);
      /* A lit edge just under the line: without it the area reads as a fog
         instead of a quantity, which is the same failure as the columns. */
      const lip = Math.min(18, hgt * .45);
      st.rect(x, Math.min(yy, yZero) + (yy < yZero ? 0 : hgt - lip), 2 + step / SUB, lip, A(c, .34), 0);
    }
  }
  /* The zero line is the only line on this chart that is not a decoration:
     above it the period has made money so far, below it has not. */
  st.rect(padL, Math.round(yZero), plotW, 1, A(T.fg, .42));
  let bpx = padL, bpy = yb(bal[0]);
  for(let i = 1; i <= n; i++){
    const v = bal[Math.min(i, n - 1)], x = padL + i * step, yy = yb(v);
    st.line(bpx, bpy, x, yy, A(T.fg, .22), 5.2);
    st.line(bpx, bpy, x, yy, A(bal[Math.min(i, n - 1)] >= 0 ? T.pos : T.neg, 1), 2.2);
    bpx = x; bpy = yy;
  }
  /* A square on every day money arrived: the four or five moments that built
     the whole period, drawn on the curve that spent it. */
  an.byDay.forEach((d, i) => { if(d.inc > 0) st.rect(padL + (i + .5) * step - 3, yb(bal[i]) - 3, 6, 6, A(T.pos, 1), 1); });

  for(let g = 1; g <= 2; g++){
    const yy = g === 1 ? y1 : y2, bh = g === 1 ? topH : botH;
    [1/3, 2/3].forEach(f => st.rect(padL, Math.round(yy + bh * (1 - f)), plotW, 1, A(T.fg, .085)));
    st.rect(padL, Math.round(yy + bh), plotW, 1, A(T.fg, .36));
  }
  an.byDay.forEach((d, i) => {
    const e = seg(k, i, n, 0.55);
    if(e <= 0) return;
    const x = padL + i * step, on = i === flowHover;
    if(d.out > 0){
      /* BOTTOM BAND — one column per day, coloured by whether that day beat
         your own daily average. The hue is not decoration: nine of thirty days
         decide this month, and they should be findable without reading a
         number. */
      const hot = d.out > an.burn;
      const h = Math.max(1.4, d.out / maxOut * botH) * e;
      st.rect(x, y2 + botH - h, bw, h, A(hot ? T.neg : T.out, on ? .96 : hot ? .80 : .62), 1);
      st.rect(x, y2 + botH - h, bw, Math.min(3, h), A(hot ? T.neg : T.out, 1), 1);
      if(hot) st.rect(x, y2 + botH - h + Math.min(3, h), 1.5, Math.max(0, h - 3), A(T.fg, .18));
    }
  });
  /* The 7-day mean, filled so it reads as a shape rather than a hairline. */
  const mp = clamp((k - 0.32) / 0.68, 0, 1);
  let px = 0, py = 0;
  const upto = Math.max(1, Math.round(mp * an.mean.length));
  const pts = [];
  an.mean.forEach((m, i) => {
    if(i >= upto) return;
    pts.push([padL + (i + 0.5) * step, y2 + botH - Math.max(1, m / maxOut * botH)]);
  });
  for(let i = 1; i < pts.length; i++){
    const a = pts[i - 1], b = pts[i];
    st.rect(a[0], b[1], b[0] - a[0], Math.max(1, a[1] - b[1]), A(T.fg, .07));
  }  pts.forEach((p, i) => {
    if(i){
      st.line(px, py, p[0], p[1], A(T.fg, .10), 6);
      st.line(px, py, p[0], p[1], A(T.fg, .14), 3.4);
      st.line(px, py, p[0], p[1], A(T.fg, .92), 1.7);
    }
    px = p[0]; py = p[1];
  });
  if(pts.length) st.rect(px - 2.5, py - 2.5, 5, 5, A(T.fg, .95), 2.5);
  set($('#lg-in'), moneyC(run, an.cur));
  set($('#lg-out'), moneyC(an.burn, an.cur));
  /* Two facts the curve can answer and a bar chart never could: when the
     period stopped making money, and how deep it went. */
  const cross = bal.findIndex(v => v < 0);
  const parts = [];
  parts.push(cross >= 0 ? 'cruzó el cero el ' + DF_S.format(an.byDay[cross].date) : 'nunca cruzó el cero');
  parts.push('abajo, el gasto diario');
  $('#pulso-stage-hint').textContent = parts.join(' · ');
  if(flowHover >= 0 && flowHover < n){
    const x = Math.round(padL + (flowHover + 0.5) * step);
    st.rect(x, y1 - 6, 1, topH + botH + gap + 12, A(T.accent, .6));
    st.rect(x - 3.5, y1 - 9, 8, 8, A(T.accent, .95), 1);
  }
  st.end();
  /* Cuántas fechas caben en el eje sin encimarse. La regla anterior cuenta
     columnas —si la columna es ancha, ralla menos días— y con eso cinco meses
     dan 155 rótulos sobre 900 píxeles: un borrón. acá lo que decide es el
     ancho real del texto, medido, y si la ventana abarca más de un mes se
     rotula por mes, que es lo que un lector de un gráfico de cinco meses
     busca. */
  const maxLab = Math.max(2, Math.floor(plotW / (LBL_MEASURE('00/00') + 16)));
  const months = new Set(an.byDay.map(d => d.date.getMonth() + '|' + d.date.getFullYear()));
  let lbl = [];
  if(months.size > 1 && months.size <= maxLab){
    /* Todos los rótulos son meses: el rango exacto ya está escrito arriba, en
       "01/06 → 02/10", y mezclar "01/06" con "jul" en la misma línea se lee
       como dos clases de información que en realidad son la misma. */
    an.byDay.forEach((d, i) => {
      if(i && d.date.getDate() !== 1) return;
      lbl.push({ t: DF_M.format(d.date).toUpperCase(), p: ((i + 0.5) / n * 100) });
    });
    if(lbl.length < 2) lbl = [];
  }
  if(!lbl.length){
    const el = Math.max(1, Math.ceil(n / maxLab));
    for(let i = 0; i < n; i += el) lbl.push({ t: DF_S.format(an.byDay[i].date), p: ((i + 0.5) / n * 100) });
  }
  axisRow(cv, lbl);
}

/* ---- concentration: concentric arcs, falloff made visible ---- */
export { drawFlow, getFlowHover, setFlowHover };
