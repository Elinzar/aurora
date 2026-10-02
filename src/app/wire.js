import { answer } from '../agent/answer.js';
import { VIEWS, logEl, push, say } from '../agent/places.js';
import { readFile } from './files.js';
import { closeIntake, intakeOpen, openIntake, renderIntake, syncCur, syncPeriod, toast } from './intake.js';
import { go } from './nav.js';
import { redrawAll } from './redraw.js';
import { open, wireSettings } from './settings.js';
import { DENS, drawDens } from '../charts/density.js';
import { drawFlow, getFlowHover, setFlowHover } from '../charts/flow.js';
import { drawRings, getRingHover, ringAt, setRingHover } from '../charts/rings.js';
import { demoExtract } from '../data/demo.js';
import { TX, reindex } from '../data/state.js';
import { esc, set } from '../dom/writer.js';
import { CAP, DF_L, day0, moneyC, n0, n1 } from '../format.js';
import { Veil } from '../gl/veil.js';
import { Spot } from '../spot/spot.js';
import { $, $$, clamp } from '../util/dom.js';
import { AN, INS, leverSync } from '../views/pulso.js';
import { FILT, drillTo, openDrill, renderRegistro } from '../views/registro.js';
/* APP/WIRE */





















function wire(){
  $$('.rail__btn[data-nav]').forEach(b => b.addEventListener('click', () => go(b.dataset.nav)));
  $('#seg-period').addEventListener('click', e => {
    const b = e.target.closest('button[data-days]'); if(!b) return;
    if(!TX.loaded){ toast('Cargá un extracto primero.'); return; }
    TX.days = +b.dataset.days; syncPeriod(); save(); go(TX.view);
  });
  $('#seg-cur').addEventListener('click', e => {
    const b = e.target.closest('button[data-cur]'); if(!b) return;
    if(!TX.loaded){ toast('Cargá un extracto primero.'); return; }
    if(TX.loaded && TX.currencies.indexOf(b.dataset.cur) < 0){ toast('Tu extracto no tiene movimientos en ' + b.dataset.cur + '.'); return; }
    if(b.dataset.cur === TX.cur) return;
    TX.cur = b.dataset.cur; syncCur(); save(); go(TX.view);
  });
  $('#btn-console').addEventListener('click', () => toggleConsole());
  $('#btn-close-console').addEventListener('click', () => toggleConsole(false));
  $('#btn-file').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', e => { readFile(e.target.files[0]); e.target.value = ''; });
  const drop = $('#umbral-drop');
  drop.addEventListener('click', () => $('#file').click());
  drop.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); $('#file').click(); } });
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.dataset.over = 'true'; Veil.energy(1); }));
  ['dragleave', 'dragend'].forEach(ev => drop.addEventListener(ev, () => { drop.dataset.over = 'false'; Veil.energy(0); }));
  drop.addEventListener('drop', e => {
    e.preventDefault(); drop.dataset.over = 'false'; Veil.energy(0);
    if(e.dataTransfer.files && e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]);
  });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
  $('#btn-demo').addEventListener('click', () => {
    TX.txns = demoExtract(); TX.loaded = true; TX.source = 'extracto de demostración'; TX.demo = true;
    reindex(); save(); closeIntake(); renderIntake(); go('pulso');
    toast(n0(TX.txns.length) + ' movimientos de demostración cargados.');
    setTimeout(() => say('Cargué <b>' + n0(TX.txns.length) + '</b> movimientos ficticios, generados con semilla fija: sirven para ver la herramienta, no dicen nada sobre vos. Decime <em>"¿en qué gasté más?"</em>.'), 420);
  });
  window.addEventListener('keydown', e => { if(e.key === 'Escape' && intakeOpen && !Spot.live) closeIntake(); });
  $('#btn-extracto').addEventListener('click', () => intakeOpen ? closeIntake() : openIntake());
  $('#intake-close').addEventListener('click', closeIntake);
  $('#intake-scrim').addEventListener('click', closeIntake);
  $('#btn-open-read').addEventListener('click', () => { closeIntake(); go('pulso', { top:true }); });
  $('#btn-replace').addEventListener('click', () => { TX.loaded = false; renderIntake(); });
  $('#reading-order').addEventListener('click', e => {
    const b = e.target.closest('[data-goto]'); if(!b) return;
    const home = { 'pulso-stage':'pulso', 'pulso-rings':'pulso', 'orbita-fixed':'orbita', 'reg-tbl':'registro' }[b.dataset.goto];
    if(home && home !== TX.view) go(home);
    setTimeout(() => { const t = document.getElementById(b.dataset.goto); if(t) Spot.reveal(t.id); }, 90);
  });
  $('#lever-range').addEventListener('input', leverSync);
  $('#pulso-drivers').addEventListener('click', e => {
    const b = e.target.closest('[data-drill]'); if(!b) return;
    drillTo(b.dataset.drill);
  });
  $('#ins-list').addEventListener('click', e => {
    const b = e.target.closest('[data-ins]'); if(!b) return;
    const o = INS[+b.dataset.ins]; if(!o) return;
    if(o.view && o.view !== TX.view) go(o.view);
    if(!Spot.start(o)) toast('No encontré ese elemento en esta vista.');
  });
  const fc = $('#stage-pulso');
  fc.addEventListener('pointermove', e => {
    if(!AN) return;
    const r = fc.getBoundingClientRect(), n = AN.byDay.length;
    const step = (r.width - 12) / n;
    const i = clamp(Math.floor((e.clientX - r.left - 6) / step), 0, n - 1);
    if(i !== getFlowHover()){ setFlowHover(i); drawFlow(AN); }
    const d = AN.byDay[i], pin = $('#pulso-pin');
    set(pin, '<div><span>Día</span><span>' + CAP(DF_L.format(d.date)) + '</span></div>' +
      '<div><span>Entradas</span><span>' + (d.inc ? moneyC(d.inc, AN.cur) : '—') + '</span></div>' +
      '<div><span>Salidas</span><span>' + (d.out ? moneyC(d.out, AN.cur) : '—') + '</span></div>' +
      '<div><span>Media 7 d</span><span>' + moneyC(AN.mean[i], AN.cur) + '</span></div>');
    pin.dataset.on = 'true';
    pin.style.left = clamp(6 + (i + 0.5) * step, 86, r.width - 86) + 'px';
    pin.style.top = '40px';
  });
  fc.addEventListener('pointerleave', () => { setFlowHover(-1); $('#pulso-pin').dataset.on = 'false'; if(AN) drawFlow(AN); });
  const rc = $('#stage-rings');
  rc.addEventListener('pointermove', e => {
    if(!AN) return;
    const r = rc.getBoundingClientRect();
    const hit = ringAt(AN, r, e.clientX - r.left, e.clientY - r.top);
    if(hit !== getRingHover()){ setRingHover(hit); drawRings(AN); }
    rc.style.cursor = hit >= 0 ? 'pointer' : 'default';
    if(hit >= 0){
      const c = AN.cats[hit];
      const tip = $('#rings-pin');
      set(tip, '<div><span>Categoría</span><span>' + esc(c.cat) + '</span></div>' +
        '<div><span>Monto</span><span>' + moneyC(c.v, AN.cur) + '</span></div>' +
        '<div><span>Del gasto</span><span>' + n1(c.share * 100) + '%</span></div>');
      tip.dataset.on = 'true';
      tip.style.left = (e.clientX - r.left) + 'px';
      tip.style.top = (e.clientY - r.top - 16) + 'px';
    } else $('#rings-pin').dataset.on = 'false';
  });
  rc.addEventListener('pointerleave', () => {
    if(getRingHover() !== -1){ setRingHover(-1); drawRings(AN); }
    $('#rings-pin').dataset.on = 'false';
  });
  rc.addEventListener('click', e => {
    if(!AN) return;
    const r = rc.getBoundingClientRect();
    const hit = ringAt(AN, r, e.clientX - r.left, e.clientY - r.top);
    if(hit >= 0 && AN.cats[hit]) drillTo(AN.cats[hit].cat);
  });
  $('#pulso-rings-facts').addEventListener('click', e => {
    const b = e.target.closest('[data-go]');
    if(b) go(b.dataset.go);
  });
  const dc = $('#stage-dens');
  const dIdx = e => {
    const r = dc.getBoundingClientRect();
    return clamp(Math.floor((e.clientX - r.left) / (r.width / 90)), 0, 89);
  };
  dc.addEventListener('pointerdown', e => { dc.setPointerCapture(e.pointerId); DENS.drag = dIdx(e); DENS.from = DENS.to = DENS.drag; drawDens(); });
  dc.addEventListener('pointermove', e => {
    if(DENS.drag == null) return;
    const i = dIdx(e);
    DENS.from = Math.min(DENS.drag, i); DENS.to = Math.max(DENS.drag, i);
    drawDens();
  });
  dc.addEventListener('pointerup', e => {
    if(DENS.drag == null) return;
    if(DENS.from === DENS.to){ DENS.from = DENS.to = null; }
    /* DENS dibujaba el rango y FILT filtraba la tabla: son dos objetos y el
       brush sólo escribía en el primero, así que la selección se veía pero no
       acotaba nada. FILT es la única fuente de verdad de la tabla. */
    FILT.from = DENS.from; FILT.to = DENS.to;
    DENS.drag = null; drawDens(); renderRegistro();
  });
  $('#f-q').addEventListener('input', e => { FILT.q = e.target.value; renderRegistro(); });
  $('#f-cat').addEventListener('change', e => { FILT.cat = e.target.value; renderRegistro(); });
  $('#f-acct').addEventListener('change', e => { FILT.acct = e.target.value; renderRegistro(); });
  $('#f-clear').addEventListener('click', () => {
    FILT.q = ''; FILT.cat = ''; FILT.acct = ''; FILT.from = FILT.to = null;
    DENS.from = DENS.to = null;
    $('#f-q').value = ''; $('#reg-drill').hidden = true; renderRegistro();
  });
  $('#reg-rows').addEventListener('click', e => {
    const b = e.target.closest('[data-tx]'); if(!b) return;
    const p = b.dataset.tx.split('|');
    openDrill(p[1]);
    $('#main').scrollTo({ top: $('#reg-drill').offsetTop - 20, behavior:'smooth' });
    Spot.start({ targets:['reg-drill'], label:'Detalle · ' + p[1], mode:'single' });
  });
  $('#reg-drill').addEventListener('click', e => { if(e.target.closest('#drill-close')) { $('#reg-drill').hidden = true; } });
  $('#ask').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('#ask-in').value.trim();
    if(!v) return;
    $('#ask-in').value = '';
    push('msg--u', 'Vos', esc(v));
    logEl.scrollTop = logEl.scrollHeight;
    $('#agent-state').textContent = 'leyendo';
    $('#agent-dot').dataset.busy = 'true';
    setTimeout(() => { answer(v); $('#agent-state').textContent = 'esperando'; $('#agent-dot').dataset.busy = 'false'; }, 240);
  });
  ['#spot-next', '#spot-stop'].forEach(s => $(s).setAttribute('type', 'button'));
  window.addEventListener('pointermove', e => Veil.pointer(e.clientX, e.clientY), { passive:true });
  window.addEventListener('keydown', e => {
    if((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); openConsole(); $('#ask-in').focus(); }
    if((e.metaKey || e.ctrlKey) && e.key === ','){ e.preventDefault(); toggleSettings(); }
  });
  window.addEventListener('resize', () => setTimeout(redrawAll, 60));
  set($('#ask-sug'), ['¿En qué gasté más?', '¿Cuánto gasté?', '¿Cuándo entra mi sueldo?', '¿Qué suscripciones suben?', '¿En qué moneda estoy?', 'Señalamé la palanca']
    .map(q => '<button type="button" data-sug="' + esc(q) + '">' + esc(q) + '</button>').join(''));
  $('#ask-sug').addEventListener('click', e => {
    const b = e.target.closest('[data-sug]'); if(!b) return;
    $('#ask-in').value = b.dataset.sug;
    $('#ask').dispatchEvent(new Event('submit', { cancelable:true }));
  });
}
function openConsole(){ $('#shell').dataset.console = 'open'; $('#btn-console').setAttribute('aria-pressed', 'true'); }
function toggleConsole(force){
  const s = $('#shell');
  const open = force === undefined ? s.dataset.console !== 'open' : force;
  s.dataset.console = open ? 'open' : 'closed';
  $('#btn-console').setAttribute('aria-pressed', String(open));
  setTimeout(redrawAll, 300);
}
function save(){
  try {
    localStorage.setItem('av.v1', JSON.stringify({
      view: TX.view, cur: TX.cur, days: TX.days, source: TX.source, demo: TX.demo,
      txns: TX.txns.map(t => [Math.floor(t.date.getTime()), t.desc, t.cat, t.acct, t.cur, t.amt])
    }));
  } catch { /* storage may be unavailable */ }
}
function restore(){
  let d = null;
  try { d = JSON.parse(localStorage.getItem('av.v1') || 'null'); } catch { /* corrupt or absent */ }
  if(!d || !d.txns || !d.txns.length) return;
  TX.txns = d.txns.map(a => ({ date: day0(new Date(a[0])), desc: String(a[1]), cat: String(a[2]), acct: String(a[3]), cur: a[4], amt: +a[5] }))
    .filter(t => !isNaN(t.amt) && t.date.getTime() > 0);
  if(!TX.txns.length) return;
  TX.loaded = true; TX.source = d.source || 'sesión anterior'; TX.demo = !!d.demo;
  TX.view = VIEWS.indexOf(d.view) >= 0 ? d.view : 'pulso';
  TX.cur = d.cur || 'UYU'; TX.days = [7, 30, 90, 150].indexOf(d.days) >= 0 ? d.days : 30;
  reindex();
}
function init(){
  wireSettings();
  restore();
  syncPeriod(); syncCur();
  wire();
  if(TX.loaded){
    openConsole();
    go(TX.view);
    setTimeout(() => say('Recuperé tu extracto anterior: <b>' + n0(TX.txns.length) + '</b> movimientos. ¿Por dónde empezamos?', { targets:['answer-head'], label:'El veredicto', ask:'¿En qué gasté más?' }), 300);
  } else {
    /* First run: open on the instrument, not on an empty form. The sample is
       generated with a fixed seed and labelled as fiction everywhere it shows. */
    TX.txns = demoExtract(); TX.loaded = true; TX.source = 'extracto de demostración'; TX.demo = true;
    reindex(); save();
    openConsole();
    go('pulso');
    setTimeout(() => {
      say('Cargué <b>' + n0(TX.txns.length) + '</b> movimientos de <b>demostración</b>, generados con semilla fija: la herramienta es real, los números no. Te los marco como ficticios en todas partes. Decime <em>"¿en qué gasté más?"</em> o <em>"señalamé la palanca"</em>.',
        { targets:['answer-head'], label:'El veredicto', ask:'¿En qué gasté más?' });
    }, 340);
  }
}
/* A single handle for end-to-end tests: every part of the app is reachable
   from here, which is also how the agent's registry enumerates the screen. */
export { init, openConsole, restore, save, toggleConsole, wire };
