import { go } from '../app/nav.js';
import { coreLabel, stage } from './anim.js';
import { TAU_ } from './density.js';
import { esc, set } from '../dom/writer.js';
import { moneyC, n1, sum } from '../format.js';
import { $, A, T, clamp, lerp } from '../util/dom.js';
import { REC } from '../views/pulso.js';
/* CHARTS/RINGS */











let ringHover = -1, ringPick = -1;
function setRingHover(i){ ringHover = i; }
function getRingHover(){ return ringHover; }
const ringGeom = r => {
  const W = r.width, H = r.height;
  const R = Math.min(W * 0.40, H * 0.44);
  const TH = 9, gap = Math.min(13, R * 0.11);
  return { cx: W / 2, cy: H / 2, R, TH, gap, step: gap + TH };
};
function ringAt(an, r, px, py){
  const g = ringGeom(r), n = Math.min(6, an.cats.length);
  const d = Math.hypot(px - g.cx, py - g.cy);
  let best = -1, bd = Infinity;
  for(let i = 0; i < n; i++){
    const rad = g.R - i * g.step;
    /* El centro del disco es el hueco, no el anillo más interno: drawRings no
       dibuja anillos con radio menor que el grosor, así que tampoco se pueden
       señalar. Sin esta guarda el punto exacto del centro "acertaba" el
       sexto anillo y el tooltip nombraba una categoría que nadie ve. */
    if(rad < g.TH) continue;
    const dd = Math.abs(d - rad);
    if(dd < bd && dd < g.TH * 0.9){ bd = dd; best = i; }
  }
  return best;
}
function drawRings(an, t){
  const st = stage('#stage-rings'); if(!st) return;
  const cv = st.canvas;
  const W = cv.clientWidth, H = cv.clientHeight;
  if(W < 40 || H < 40) return;
  const k = t === undefined ? 1 : clamp(t, 0, 1);
  st.begin();
  const g = ringGeom({ width: W, height: H });
  const cx = g.cx, cy = g.cy, R = g.R, TH = g.TH, step = g.step;
  const cats = an.cats.slice(0, 6);
  const maxShare = Math.max(0.0001, ...cats.map(c => c.share));
  const span = TAU_ * 0.78;

  /* a faint 80% reference so the arcs have something to be measured against */
  cats.forEach((c, i) => {
    const r = R - i * step;
    if(r < TH) return;
    const a = clamp((k * 1.5 - i * 0.06) / 1, 0, 1);
    if(a <= 0) return;
    st.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU_ * a, A(T.fg, i === ringHover ? .12 * a : .075 * a), TH);
  });
  cats.forEach((c, i) => {
    const r = R - i * step;
    if(r < TH) return;
    const on = i === ringHover;
    const sweep = clamp(k * 1.45 - i * 0.07, 0, 1);
    if(sweep <= 0) return;
    const a1 = -Math.PI / 2 + span * (c.share / maxShare) * sweep;
    /* the filled arc, then a brighter cap so the leading edge reads */
    st.arc(cx, cy, r, -Math.PI / 2, a1, A(on ? T.accent : T.fg, on ? .92 : .62), on ? TH + 3 : TH);
    st.arc(cx, cy, r, Math.max(-Math.PI / 2, a1 - 0.055), a1, A(on ? T.accent : T.fg, .95), TH);
  });
  st.end();

  const core = coreLabel($('#pulso-rings'), cv);
  const top = cats[0];
  if(ringHover >= 0 && ringHover < cats.length){
    const c = cats[ringHover];
    const times = an.rows.filter(r => r.amt < 0 && r.cat === c.cat).length;
    set(core, '<div class="ring-core__k">' + esc(c.cat) + '</div>' +
      '<div class="ring-core__v num">' + moneyC(c.v, an.cur) + '</div>' +
      '<div class="ring-core__s num">' + n1(c.share * 100) + '% del gasto · ' + times + ' mov.</div>');
  } else {
    const pareto = paretoCount(an.cats);
    set(core, '<div class="ring-core__k">Mayor categoría</div>' +
      '<div class="ring-core__n">' + esc(top ? top.cat : '—') + '</div>' +
      '<div class="ring-core__s num">' + (top ? n1(top.share * 100) + '% del gasto' : 'sin datos') + '</div>' +
      (top ? '<div class="ring-core__s num" style="opacity:.72">' + pareto + ' categorías = 80%</div>' : ''));
  }
}
/* ---- the Pareto curve ----
   The rings say where the money goes; the curve says how few places it takes
   to cover most of it, and — the part that matters — what one realistic cut
   would actually do to the month's result. A picture without a decision is
   wallpaper. */
function drawPareto(an, t){
  const st = stage('#stage-pareto'); if(!st) return;
  const cv = st.canvas, W = cv.clientWidth, H = cv.clientHeight;
  if(W < 60 || H < 40) return;
  const cats = an.cats;
  if(!cats.length) return;
  const k = t === undefined ? 1 : clamp(t, 0, 1);
  const padL = 2, padR = 10, padT = 10, padB = 16;
  const W2 = W - padL - padR, H2 = H - padT - padB;
  st.begin();
  /* the 80% rule: the height the curve has to cross for the fact to be true */
  const y80 = padT + H2 * 0.20;
  st.rect(padL, Math.round(y80), W2, 1, A(T.fg, .16));
  st.rect(padL, padT, 1, H2, A(T.fg, .12));
  st.rect(padL, Math.round(padT + H2), W2, 1, A(T.fg, .12));

  const n = cats.length;
  const xAt = i => padL + (n === 1 ? W2 : W2 * (i / (n - 1)));
  let cum = 0;
  const pts = cats.map((c, i) => {
    cum += c.share;
    return [xAt(i), padT + H2 * (1 - clamp(cum, 0, 1))];
  });
  /* the area under the curve, drawn first so the stroke sits on top of it */
  for(let i = 0; i < pts.length - 1; i++){
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const steps = Math.max(2, Math.round(Math.abs(x2 - x1) / 6));
    const cw = Math.abs(x2 - x1) / steps + 0.8;
    for(let s = 0; s < steps; s++){
      const u = s / steps;
      const x = lerp(x1, x2, u), y = lerp(y1, y2, u);
      st.rect(x, y, cw, Math.max(1, padT + H2 - y), A(T.accent, .04 + .09 * (i + u) / (pts.length - 1) * k));
    }
  }
  /* the curve itself, dimmed past the crossing so the decision point reads */
  const nc = paretoCount(cats);
  for(let i = 0; i < pts.length - 1; i++){
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    st.line(x1, y1, x2, y2, A(T.fg, i < nc - 1 ? .82 : .26), 1.5);
  }
  pts.forEach(([x, y], i) => {
    if(i > 5) return;
    const d = i < nc ? 3.4 : 2.4;
    st.rect(x - d / 2, y - d / 2, d, d, A(i < nc ? T.accent : T.fg, i < nc ? .95 : .40), d / 2);
  });
  /* where the curve crosses 80% */
  const cross = pts[clamp(nc - 1, 0, n - 1)];
  if(cross){
    st.line(cross[0], padT, cross[0], padT + H2, A(T.accent, .40), 1);
    st.rect(cross[0] - 2.5, y80 - 2.5, 5, 5, A(T.accent, .85), 1);
  }
  st.end();
  set($('#pareto-hint'), n + ' categorías · las ' + nc + ' primeras = 80%');
}
function paretoCount(cats){
  let s = 0;
  for(let i = 0; i < cats.length; i++){ s += cats[i].share; if(s >= 0.8) return i + 1; }
  return cats.length;
}
/* The rings say where; these three lines say what it means. Without them the
   panel is a picture of something already listed on the left. */
function renderRingFacts(an){
  const cats = an.cats;
  const host = $('#pulso-rings-facts');
  if(!cats.length){ set(host, '<div class="empty">Sin salidas en esta moneda durante el período.</div>'); return; }
  const n = paretoCount(cats);
  const top = cats[0];
  const top3 = cats.slice(0, 3).reduce((a, c) => a + c.share, 0);
  const rest = cats.slice(3).reduce((a, c) => a + c.share, 0);
  const vsSecond = cats[1] ? top.v / cats[1].v : 0;
  const rec = (REC || []).filter(r => r.cur === an.cur);
  const recShare = rec.length ? sum(rec.map(r => r.monthly)) * an.days / 30 : 0;
  /* The one question this panel exists to answer: if I change a single habit,
     what does the period actually do? A cut of 20% of the top category is
     small enough to be real and large enough to be legible. */
  const cut = top ? top.v * 0.2 : 0;
  const netAfter = an.net + cut;
  const lever = top ? {
    k: 'Un solo corte',
    v: (netAfter < 0
      ? 'Bajar <b>20%</b> de <b>' + esc(top.cat) + '</b> deja el período en <b>' + moneyC(netAfter, an.cur) + '</b>.'
      : 'Bajar <b>20%</b> de <b>' + esc(top.cat) + '</b> suma <b>' + moneyC(cut, an.cur) + '</b> al resultado.'),
    s: 'Son ' + moneyC(cut, an.cur) + ' sobre ' + moneyC(top.v, an.cur) + '. ' +
       (an.net < 0
         ? (netAfter < 0 ? 'Todavía no alcanza para cerrar en verde: harían falta ' + moneyC(-netAfter, an.cur) + ' más.' : 'Con ese solo cambio el período cierra en verde.')
         : 'El período ya está en verde; esto es margen, no rescate.'),
    go: null
  } : null;
  const rows = [
    { k: 'Reparto 80/20', v: n === 1
        ? 'Una sola categoría explica el 80% de tu gasto.'
        : '<b>' + n + ' categorías</b> concentran el 80% de lo que gastaste.',
      s: 'Las ' + Math.max(0, cats.length - n) + ' restantes suman ' + n1((1 - cats.slice(0, n).reduce((a, c) => a + c.share, 0)) * 100) + '%.' },
    { k: 'Peso del top 3', v: '<b>' + n1(top3 * 100) + '%</b> del gasto en tres categorías.',
      s: cats.length > 3 ? 'Las otras ' + (cats.length - 3) + ' suman ' + n1(rest * 100) + '%.' : 'No hay una cuarta categoría que valga la pena.' },
    rec.length
      ? { k: 'Carga fija dentro del gasto', v: '<b>' + n1(clamp(recShare / (an.spend || 1), 0, 1) * 100) + '%</b> de lo que gastaste se va solo.',
          s: 'Son ' + rec.length + ' cargos recurrentes: ' + moneyC(recShare, an.cur) + ' en ' + an.days + ' días.', go: 'orbita' }
      : { k: 'Carga fija dentro del gasto', v: 'No detecté cargos mensuales repetidos.',
          s: 'Casi todo lo que gastaste es de pago único.', go: 'orbita' }
  ];
  if(lever) rows.push(lever);
  set(host, rows.map((r, i) =>
    '<button class="rf" type="button" id="rf-' + i + '" data-od-id="ring-fact-' + i + '"' + (r.go ? ' data-go="' + r.go + '"' : '') + '>' +
      '<span class="rf__k">' + r.k + '</span>' +
      '<span class="rf__v">' + r.v + '</span>' +
      '<span class="rf__s num">' + r.s + '</span>' +
    '</button>').join(''));
  set($('#rings-hint'), n === 1 ? 'todo cae en un anillo' : n + ' anillos = 80% del gasto');
}

/* ---- six months of fixed load ---- */
/* ---- per-bar values, laid out from the same geometry that drew the bars ----
   A bar you have to measure against a gridline is a bar you cannot read.
   The number sits on the bar, so the chart answers its own question. */
export { drawPareto, drawRings, getRingHover, paretoCount, renderRingFacts, ringAt, ringGeom, setRingHover };
