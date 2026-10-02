import { stage } from './anim.js';
import { TAU_ } from './density.js';
import { esc, set } from '../dom/writer.js';
import { moneyC, n1, sum } from '../format.js';
import { $, A, T, clamp, lerp } from '../util/dom.js';
import { AN, REC } from '../views/pulso.js';
/* CHARTS/RINGS */











let ringHover = -1;
function setRingHover(i){ ringHover = i; }
function getRingHover(){ return ringHover; }
/* ---- geometry: a column for the words, whatever is left for the rings ----
   The readout used to sit in the middle of the donut, where six categories put
   a dot under every line of it — the one thing this panel exists to do is make
   a share legible, and centred text inside a set of rings is not legible. It
   now owns the column on the left and the donut takes what remains, so neither
   has to be shrunk to make room for the other. */
const stepOf = R => Math.min(13, R * 0.11) + 9;
/* One quantisation, used by the measurer and by the element that gets drawn.
   They have to agree exactly: while the offscreen clone rounded the step one
   way and the live element the other, a half-pixel difference in font-size was
   enough to wrap the one line in the column that must never wrap. */
const qstep = R => Math.round(stepOf(R) * 4) / 4;
/* ---- the readout is sized against the ring, not against the window ----
   The type was a fixed 23px while the ring is solved in JS from the canvas
   box, and the two had nothing to do with each other. Measured across the
   ratios that matter, that is not a font-size that is slightly small, it is a
   balance that only holds in one of them:

     1920 → R 111, 23px = 1.09 pitches     1280 → R  53, 23px = 1.56 pitches
     1440 → R  84, 23px = 1.26 pitches     1024 → R  30, 23px = 1.87 pitches

   So the type cannot simply grow: on the narrow side it is already twice the
   ring's own module. What is actually wrong is that the ring collapses —at
   1024 the panel is 235px and a 146px text reserve leaves the donut the 30px
   floor — and that on the wide side up to 350px of nothing sits between the
   words and the rings.

   The lever is the step: the distance from one ring to the next, which is the
   module the eye reads the disc with. Everything the readout says is sized in
   multiples of it, so the balance holds by construction in any box instead of
   by getting a breakpoint right. There is no reference size to calibrate: the
   step the rings actually drew is the size the words are drawn at. */
const FIT = new WeakMap();
/* Column and ring depend on each other — the words take width, and the width
   left over is the radius — so they are solved together, over a fixed number of
   turns. Each turn takes the geometric mean of the radius it came from and the
   one it just solved, which is a contraction: the series converges instead of
   oscillating, and a fixed turn count cannot hang. It is cached per (analysis,
   width, height) because drawing runs on every frame and measuring a line of
   text forces layout. */
function ringFit(an, W, H){
  const R0 = Math.max(30, Math.min(H * 0.44, W * 0.42));
  const gut = clamp(R0 * 0.8, 52, 112);
  const hit = an ? FIT.get(an) : undefined;
  if(hit && Math.abs(hit.W - W) < 2 && Math.abs(hit.H - H) < 2) return hit;
  let R = R0, textW = 0;
  for(let i = 0; i < 6; i++){
    textW = clamp(coreWidth(an, an && an.cats, qstep(R)), 104, 300);
    const r = Math.max(30, Math.min(R0, (W - textW - gut) / 2 - 4));
    if(i > 0 && Math.abs(r - R) < 0.75) break;
    R = Math.sqrt(Math.max(1, R * r));
  }
  /* Last pass at the radius actually drawn, and the column takes the wider of
     the two. Erring wide is the only safe direction here: a number that
     overflows its column is clipped, a column one line wider than it needs is
     not. */
  textW = Math.max(textW, coreWidth(an, an && an.cats, qstep(R)), W * 0.22);
  const fit = { W, H, R0, gut, R, textW, rstep: qstep(R) };
  if(an) FIT.set(an, fit);
  return fit;
}
const ringGeom = (r) => {
  const W = r.width, H = r.height;
  const TH = 9;
  const an = AN;
  /* The text's measured width is allowed in here — as a column width, never as
     a radius. Letting it into the radius is what made the size of the words
     decide how big the disc explaining them looked. */
  const f = ringFit(an, W, H);
  const R = r.core !== undefined
    ? Math.max(30, Math.min(f.R0, (W - r.core - f.gut) / 2 - 4))
    : f.R;
  const gut = f.gut;
  const rstep = qstep(R);
  const textW = clamp(r.core !== undefined ? r.core : f.textW, 104, 300);
  const gap = Math.min(13, R * 0.11), step = gap + TH;
  /* The whole thing — words, brace, ring — centred in the box. Pinned to two
     opposite walls it leaves a third of the panel empty on a desktop and
     reads as abandoned space rather than as margin. */
  const unit = textW + gut + 2 * R;
  const x0 = Math.max(0, (W - unit) / 2);
  const cx = Math.min(W - R - 6, Math.max(x0 + textW + gut + R, R + 4));
  return { cx, cy: H / 2, R, TH, gap, step, textW, gut, x0, rstep };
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
/* ---- the leader that ties the words to the ring they are about ----
   A brace gathers the text on the left, a run crosses the gap, and an elbow
   lands on the arc's own tip — the one point on a nested set of rings that
   belongs to exactly one of them. It brightens along its length, so the part
   that has to cross the other rings stays faint and the landing is not. */
const LEAD_MS = 280;
function ringTip(g, an, i, k){
  const cats = an.cats.slice(0, 6), c = cats[i];
  if(!c) return null;
  const r = g.R - i * g.step;
  if(r < g.TH) return null;
  const maxShare = Math.max(0.0001, ...cats.map(x => x.share));
  const sweep = clamp(k * 1.45 - i * 0.07, 0, 1);
  const a1 = -Math.PI / 2 + TAU_ * 0.78 * (c.share / maxShare) * sweep;
  return [g.cx + Math.cos(a1) * r, g.cy + Math.sin(a1) * r];
}
/* A polyline whose alpha ramps from one end to the other. Splitting it into
   short segments is what makes the ramp possible: the batcher takes one colour
   per capsule. */
function polyline(st, pts, col, a0, a1, w){
  let total = 0, acc = 0;
  for(let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i-1][0], pts[i][1] - pts[i-1][1]);
  for(let i = 1; i < pts.length; i++){
    const x0 = pts[i-1][0], y0 = pts[i-1][1], x1 = pts[i][0], y1 = pts[i][1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if(len > 0.4){
      const n = Math.max(1, Math.round(len / 4));
      for(let s = 0; s < n; s++){
        const u0 = s / n, u1 = (s + 1) / n;
        const f = total > 0 ? (acc + len * u1) / total : 0;
        st.line(lerp(x0, x1, u0), lerp(y0, y1, u0), lerp(x0, x1, u1), lerp(y0, y1, u1), A(col, lerp(a0, a1, f)), w);
      }
    }
    acc += len;
  }
}
/* The readout is real text in real DOM: it keeps its own type and its own
   content and is never composited over the rings. Only its box moves — and it
   is anchored to the canvas' own box rather than to the panel's padding edge,
   which is not the same line. */
/* ---- how wide the words actually are ----
   Resolving the radius first and fitting the text afterwards is what puts a
   category name under the brace, and it cannot be undone from CSS afterwards.
   So the column is measured before the radius is solved, and the donut keeps
   whatever is left — the only thing that can honestly give way, and on any
   panel wide enough to be worth reading it keeps all of it.

   Measured in an offscreen clone rather than in the readout itself: the
   geometry is also asked for by the pointer hit-test, which runs on plain
   moves where nothing redraws, and a scratch line left in the live box would
   survive until the next hover. Cached per analysis, so hovering never
   resizes the panel out from under the pointer. */
const CORE_FIT = new WeakMap();
let _mhost = null;
function measurer(){
  if(!_mhost){
    _mhost = document.createElement('div');
    _mhost.className = 'ring-core';
    _mhost.setAttribute('aria-hidden', 'true');
    _mhost.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;';
    document.body.appendChild(_mhost);
  }
  return _mhost;
}
function coreWidth(an, cats, rstep){
  if(!an || !cats || !cats.length) return 0;
  const hit = CORE_FIT.get(an);
  /* Cached per step as well as per analysis: the solve below asks for the
     column at several steps before it settles on one, and measuring forces
     layout, so the same number asked twice must cost nothing. */
  const key = Math.round((rstep || stepOf(100)) * 4) / 4;
  if(hit && hit.step === key) return hit.w;
  const host = measurer();
  host.style.setProperty('--rstep', key.toFixed(2) + 'px');
  host.style.width = 'max-content';
  const line = html => {
    set(host, html);
    /* ceil alone is not enough: the clone and the live element lay the same
       line out at sub-pixel positions and can disagree in the last decimal.
       The extra pixel is the slack for that, and it costs nothing next to a
       104px column. */
    return Math.ceil(host.getBoundingClientRect().width) + 1;
  };
  let w = 0;
  /* Only the lines that must not break take part. The eyebrow is allowed to
     wrap onto a second line, and so is the count at the end of the secondary
     line — that is what the middot between them is for. */
  w = Math.max(w, line('<div class="ring-core__n">' + esc(cats[0].cat) + '</div>'));
  for(const c of cats){
    w = Math.max(w,
      line('<div class="ring-core__v num">' + moneyC(c.v, an.cur) + '</div>'),
      line('<div class="ring-core__s num">' + n1(c.share * 100) + '% del gasto</div>'));
  }
  CORE_FIT.set(an, { step: key, w });
  return w;
}
/* What the words say, apart from where they are put. Split out because the
   layout now has to happen *before* anything is drawn: the brace is sized from
   the height of the block it gathers, and that height only exists once the
   text is in the document. */
function coreHTML(an, cats){
  const top = cats[0];
  if(ringHover >= 0 && ringHover < cats.length){
    const c = cats[ringHover];
    const times = an.rows.filter(r => r.amt < 0 && r.cat === c.cat).length;
    return '<div class="ring-core__k">' + esc(c.cat) + '</div>' +
      '<div class="ring-core__v num">' + moneyC(c.v, an.cur) + '</div>' +
      '<div class="ring-core__s num"><span>' + n1(c.share * 100) + '% del gasto ·</span> <span>' + times + ' mov.</span></div>';
  }
  const pareto = paretoCount(an.cats);
  return '<div class="ring-core__k">Mayor categoría</div>' +
    '<div class="ring-core__n">' + esc(top ? top.cat : '—') + '</div>' +
    '<div class="ring-core__s num">' + (top ? n1(top.share * 100) + '% del gasto' : 'sin datos') + '</div>' +
    (top ? '<div class="ring-core__s num" style="opacity:.72">' + pareto + ' categorías = 80%</div>' : '');
}
/* The measured height of that block, cached against the text that produced it.
   Reading a box forces layout and this runs on every frame of the animation,
   while the block itself only changes when the pointer crosses a ring — so the
   number is read once per change, not sixty times a second. */
let _coreH = 0, _coreKey = '';
function coreHeight(el, key){
  if(_coreKey === key && _coreH > 4) return _coreH;
  const h = el.getBoundingClientRect().height;
  /* Zero means the content is not in the document yet. The key is not written,
     so the next frame asks again instead of keeping a wrong height forever. */
  if(h > 4){ _coreH = h; _coreKey = key; }
  return _coreH;
}
let _coreBody = null, _coreStep = null;
function coreLayout(host, cv, g, body){
  const el = $('#rings-core'); if(!el || !host || !cv) return null;
  const step = g.rstep.toFixed(2) + 'px';
  const w = g.textW + 'px';
  if(el.style.width !== w) el.style.width = w;
  /* The one variable the whole readout is sized from, written here because
     this is the only place that knows what the ring actually drew. */
  if(el.style.getPropertyValue('--rstep') !== step) el.style.setProperty('--rstep', step);
  /* The words were rebuilt on every frame of the animation — sixty
     replaceChildren a second for text that only changes when the pointer
     crosses a ring. Written when the text actually is different. */
  if(_coreStep !== step || _coreBody !== body){
    set(el, body); _coreBody = body; _coreStep = step; _coreH = 0;
  }
  const r = cv.getBoundingClientRect(), hr = host.getBoundingClientRect();
  /* From the composition's left edge, which is no longer the canvas' — and
     never was once the panel stopped pinning the words to one wall and the
     ring to the other. */
  const left = Math.round(r.left - hr.left + g.x0) + 'px';
  const top = Math.round(r.top - hr.top + r.height / 2) + 'px';
  if(el.style.left !== left) el.style.left = left;
  if(el.style.top !== top) el.style.top = top;
  return el;
}
let lastAct = -1, lastTip = null, LT = null;
function drawRings(an, t){
  const st = stage('#stage-rings'); if(!st) return;
  const cv = st.canvas;
  const W = cv.clientWidth, H = cv.clientHeight;
  if(W < 40 || H < 40) return;
  const k = t === undefined ? 1 : clamp(t, 0, 1);
  const cats = an.cats.slice(0, 6);
  const g = ringGeom({ width: W, height: H });
  const cx = g.cx, cy = g.cy, R = g.R, TH = g.TH, step = g.step;
  const maxShare = Math.max(0.0001, ...cats.map(c => c.share));
  const span = TAU_ * 0.78;
  /* Nothing selected is not nothing lit. The largest category is what this
     panel is about, so its ring carries the accent from the first frame — and
     the readout beside it already names it. */
  const act = ringHover >= 0 && ringHover < cats.length ? ringHover : 0;
  /* The words are laid out before the first draw call: the brace is sized from
     the height of the block it gathers, and that height is a fact about the
     document, not about the geometry. */
  const body = coreHTML(an, cats);
  const core = coreLayout($('#pulso-rings'), cv, g, body);
  const coreH = core ? coreHeight(core, g.rstep.toFixed(2) + '#' + body) : 0;
  st.begin();

  /* a faint 80% reference so the arcs have something to be measured against */
  cats.forEach((_, i) => {
    const r = R - i * step;
    if(r < TH) return;
    const a = clamp((k * 1.5 - i * 0.06) / 1, 0, 1);
    if(a <= 0) return;
    st.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU_ * a, A(T.fg, i === act ? .12 * a : .075 * a), TH);
  });
  cats.forEach((c, i) => {
    const r = R - i * step;
    if(r < TH) return;
    const on = i === act;
    const sweep = clamp(k * 1.45 - i * 0.07, 0, 1);
    if(sweep <= 0) return;
    const a1 = -Math.PI / 2 + span * (c.share / maxShare) * sweep;
    /* the filled arc, then a brighter cap so the leading edge reads */
    st.arc(cx, cy, r, -Math.PI / 2, a1, A(on ? T.accent : T.fg, on ? .92 : .62), on ? TH + 3 : TH);
    st.arc(cx, cy, r, Math.max(-Math.PI / 2, a1 - 0.055), a1, A(on ? T.accent : T.fg, .95), TH);
  });

  /* the leader — it tracks the arc's tip while the rings grow, and eases from
     one ring to the next when the pointer moves, so the eye is carried rather
     than teleported */
  const full = ringTip(g, an, act, 1);
  let tip = k < 1 ? ringTip(g, an, act, k) : full;
  if(k < 1){ LT = null; lastAct = act; lastTip = full; }
  else if(full){
    if(act !== lastAct){ LT = { from: lastTip || full, to: full, t0: performance.now() }; lastAct = act; }
    if(LT){
      const p = clamp((performance.now() - LT.t0) / LEAD_MS, 0, 1);
      const e = 1 - Math.pow(1 - p, 3);
      tip = [lerp(LT.from[0], LT.to[0], e), lerp(LT.from[1], LT.to[1], e)];
      if(p >= 1){ lastTip = LT.to; LT = null; }
    } else lastTip = full;
  }
  const la = clamp(k * 1.3, 0, 1);
  if(full && tip && la > 0.01){
    /* Stroke weight comes off the ring's own module instead of being a
       constant. A fixed 1.4px is a hairline beside a 9px arc at 1920 and a
       cable beside a 5px one at 1024, and it was too faint to follow at
       either. The brace is heavier than the run: it is the mark that groups
       the words; the run is only the connection to the ring. */
    const lwB = clamp(g.rstep * .135, 2, 3.2);
    const lwL = clamp(g.rstep * .105, 1.8, 2.6);
    /* The brace gathers the block, so the block's height is what sets it — and
       not the canvas'. Half of H was a number about the box: on a four-line
       readout it stopped between the second and the third line and left the
       two lines that explain the number standing outside the group, which is
       the one thing a brace must never do. Capped to the canvas so a tall
       block can never push it into the clipping. */
    const air = clamp(H * .05, 4, 12);
    const half = Math.min(coreH > 4 ? coreH / 2 + air : clamp(H * .24, 24, 40), H / 2 - 3);
    const arm = clamp(g.rstep * .42, 6, 11), cusp = clamp(g.rstep * .3, 4, 7);
    const braceR = g.x0 + g.textW + clamp(g.rstep * .5, 9, 14);
    polyline(st, [
      [braceR - arm, cy - half], [braceR, cy - half + arm], [braceR, cy - cusp],
      [braceR - cusp, cy], [braceR, cy + cusp], [braceR, cy + half - arm], [braceR - arm, cy + half]
    ], T.accent, .80 * la, .80 * la, lwB);
    const knee = [Math.max(braceR + lwB, cx - R - 13), cy];
    /* The ramp still brightens toward the landing, but its floor is now a
       visible line instead of a rumour — the part that crosses open canvas
       was starting at 0.18 and disappearing on dark backgrounds. */
    polyline(st, [[braceR + lwB * .8, cy], knee, tip], T.accent, .42 * la, .95 * la, lwL);
    /* a tick across the line where it lands, so the target reads as a point
       and not as a fade */
    const dx = tip[0] - knee[0], dy = tip[1] - knee[1];
    const L = Math.hypot(dx, dy) || 1;
    const hw = clamp(g.rstep * .22, 3.2, 5);
    st.line(tip[0] + dy / L * hw, tip[1] - dx / L * hw, tip[0] - dy / L * hw, tip[1] + dx / L * hw, A(T.accent, .95 * la), lwL);
  }
  st.end();
  if(LT && AN) requestAnimationFrame(() => drawRings(AN));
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
