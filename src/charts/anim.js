import { money } from '../format.js';
import { Stage } from '../gl/stage.js';
import { CALM, clamp } from '../util/dom.js';
/* CHARTS/ANIM */





/* ================================================================
   11 · STAGES + CHART LAYERS
   ================================================================ */
const S = {};
function stage(id){ if(!(id in S)) S[id] = Stage(id); return S[id]; }
const DOMROW = "position:relative;height:16px;margin-top:8px;";
const DOMLBL = "position:absolute;top:0;transform:translateX(-50%);font-family:var(--font-mono);font-size:10px;letter-spacing:.1em;color:var(--muted);white-space:nowrap;";
function axisRow(afterCanvas, labels){
  let row = afterCanvas.parentNode.querySelector('[data-axis]');
  if(!row){
    row = document.createElement('div');
    row.setAttribute('data-axis', '');
    row.style.cssText = DOMROW;
    afterCanvas.parentNode.insertBefore(row, afterCanvas.nextSibling);
  }
  row.replaceChildren();
  labels.forEach(l => {
    const s = document.createElement('span');
    s.style.cssText = DOMLBL;
    s.textContent = l.t;
    s.style.left = l.p + '%';
    row.appendChild(s);
  });
}
function coreLabel(host, cv){
  let el = host.querySelector('[data-core]');
  if(!el){
    el = document.createElement('div');
    el.setAttribute('data-core', '');
    el.style.cssText = "position:absolute;transform:translate(-50%,-50%);text-align:center;pointer-events:none;";
    host.appendChild(el);
  }
  const r = cv.getBoundingClientRect(), hr = host.getBoundingClientRect();
  el.style.left = (r.left - hr.left + r.width / 2) + 'px';
  el.style.top  = (r.top  - hr.top  + r.height / 2) + 'px';
  return el;
}

/* ---- one clock for every chart ----
   Bars grow from the baseline, arcs sweep, the line draws itself in. Data that
   arrives has a direction; a chart that pops in flat does not. */
const easeOut = p => 1 - Math.pow(1 - p, 3);
const seg = (t, i, n, lead) => clamp((t * (1 + lead) - (i / n) * lead) / 1, 0, 1);
function animateChart(draw, ms){
  if(CALM){ draw(1); return; }
  const t0 = performance.now(), D = ms || 620;
  (function tick(){
    const p = clamp((performance.now() - t0) / D, 0, 1);
    draw(easeOut(p));
    if(p < 1) requestAnimationFrame(tick);
  })();
}
/* ---- one choreography for the whole screen ----
   Several charts sharing one clock all reach full detail at the same instant,
   which reads as noise rather than as an instrument settling. Sequencing them
   —structure, then flow, then rings, then the curve— gives the eye an order to
   follow, and every stage overlaps the next so nothing ever waits. */
const chartRuns = new WeakMap();
function choreograph(host, beats){
  if(CALM){ beats.forEach(b => b.draw(1)); return; }
  const prev = chartRuns.get(host);
  if(prev) cancelAnimationFrame(prev);
  const t0 = performance.now();
  const total = beats.reduce((m, b) => Math.max(m, b.at + (b.ms || 520)), 0);
  (function tick(){
    const now = performance.now() - t0;
    beats.forEach(b => {
      const p = clamp((now - b.at) / (b.ms || 520), 0, 1);
      if(p > 0 || b.at === 0) b.draw(easeOut(p));
    });
    if(now < total) chartRuns.set(host, requestAnimationFrame(tick));
    else chartRuns.delete(host);
  })();
}
/* figures count to their new value, so a change reads as a change */
const countT = new WeakMap();
function countTo(el, val, cur, fmt){
  const f = fmt || (v => money(v, cur));
  const from = +el.dataset.v || 0;
  el.dataset.v = String(val);
  if(CALM || Math.abs(val - from) < 1){ el.textContent = val === 0 ? '—' : f(val); return; }
  if(countT.has(el)) cancelAnimationFrame(countT.get(el));
  const t0 = performance.now(), D = 680;
  (function tick(){
    const p = clamp((performance.now() - t0) / D, 0, 1);
    el.textContent = f(from + (val - from) * easeOut(p));
    if(p < 1) countT.set(el, requestAnimationFrame(tick));
    else countT.delete(el);
  })();
}
/* ---- daily flow: two honest bands, one scale each ---- */
export { DOMLBL, DOMROW, S, animateChart, axisRow, chartRuns, choreograph, coreLabel, countT, countTo, easeOut, seg, stage };
