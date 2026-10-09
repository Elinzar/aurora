import { go } from '../app/nav.js';
import { drawDens } from '../charts/density.js';
import { filterRows, windowRange } from '../data/analytics.js';
import { category as categoryFacts } from '../data/facts.js';
import { TX } from '../data/state.js';
import { esc, html, set } from '../dom/writer.js';
import { DF_L, DF_S, NF, money, moneyC, n0, n1, plusDays } from '../format.js';
import { Spot } from '../spot/spot.js';
import { $ } from '../util/dom.js';
/* VIEWS/REGISTRO */











/* ================================================================
   15 · REGISTRO
   ================================================================ */
const FILT = { q:'', cat:'', acct:'', cur:'', from:null, to:null, fromDate:null, toDate:null, startDate:null, endDate:null, anchor:null };
/** The table's rows. The predicate is `filterRows`, shared with the agent —
 *  so what the table shows and what the agent counts cannot disagree. */
function passFilters(){
  FILT.cur = TX.cur;
  FILT.anchor = TX.today;
  const period = windowRange(TX.days, TX.today, TX.range);
  FILT.startDate = FILT.fromDate || period.from;
  FILT.endDate = FILT.toDate || period.to;
  return filterRows(FILT);
}
function fillSelects(){
  const cs = new Set(), as = new Set();
  const period=windowRange(TX.days,TX.today,TX.range);
  TX.txns.forEach(t => {
    if(t.cur!==TX.cur||t.date<period.from||t.date>period.to) return;
    cs.add(t.cat); as.add(t.acct);
  });
  const c = $('#f-cat'), a = $('#f-acct');
  const cv = FILT.cat, av = FILT.acct;
  c.replaceChildren(html('<option value="">todas</option>' + Array.from(cs).sort().map(v => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('')));
  a.replaceChildren(html('<option value="">todas</option>' + Array.from(as).sort().map(v => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('')));
  c.value = cv; a.value = av;
}
const REG_CAP = 400;
function renderRegistro(){
  fillSelects();
  const rows = passFilters();
  const shown = rows.slice(0, REG_CAP);
  $('#reg-count').textContent = n0(rows.length) + (rows.length > REG_CAP ? ' de ' + n0(TX.txns.length) : '') + ' movimientos';
  set($('#reg-rows'), shown.length ? shown.map(t =>
    '<button class="tx" type="button" data-tx="' + esc(t.desc) + '|' + esc(t.cat) + '">' +
      '<span class="tx__d">' + DF_S.format(t.date) + '</span>' +
      '<span class="tx__n">' + esc(t.desc) + '</span>' +
      '<span class="tx__c">' + esc(t.cat) + '</span>' +
      '<span class="tx__a tx__cell" style="color:var(--muted)">' + esc(t.acct) + '</span>' +
      '<span class="tx__v" data-tone="' + (t.amt > 0 ? 'pos' : 'neg') + '">' + esc(t.cur) + ' ' + NF[t.cur].format(t.amt) + '</span></button>'
  ).join('') : '<div class="empty">Ningún movimiento con esos filtros.</div>');
  set($('#reg-note'), 'Mostrando ' + TX.cur + ' · filtrás sobre los ' + n0(TX.txns.length) + ' movimientos cargados' +
    (TX.currencies.length > 1 ? ', de ' + TX.currencies.length + ' monedas. Cada fila conserva su moneda original: el importe no se convierte.' : '.') +
    ' Tocá una fila para abrir el detalle de su categoría.');
  drawDens();
}
function openDrill(cat){
  const box = $('#reg-drill');
  const all = TX.txns.filter(t => t.cat === cat);
  if(!all.length){ box.hidden = true; return; }
  box.hidden = false;
  /* Every number in this panel comes from `categoryFacts`, which is also what
     the agent gets when it asks about a category. The panel and the answer
     are two renderings of one computation. */
  const f = categoryFacts(cat);
  if(!f){ box.hidden = true; return; }
  const cur = f.cur;
  const biggest = f.biggest;
  const maxD = Math.max(1, ...f.days);
  const bars = f.days.map((v) => '<i style="display:block;flex:1;min-width:0;height:' + Math.max(2, v / maxD * 46) +
    'px;background:' + (v > 0 ? 'color-mix(in oklch, var(--fg) 26%, transparent)' : 'transparent') + '"></i>').join('');
  set(box,
    '<div class="drill__head"><span class="micro">Detalle</span>' +
      '<h3 style="font-size:22px">' + esc(cat) + '</h3>' +
      '<span class="num" style="font-size:11px;color:var(--muted)">' + n0(f.moves) + ' movimientos · ' +
      esc(biggest ? biggest.acct : '') + '</span>' +
      '<div style="flex:1"></div>' +
      '<button class="link" type="button" id="drill-close">Cerrar</button></div>' +
    '<div class="drill__kpis">' +
      '<div class="drill__kpi"><div>Total</div><div>' + money(f.total, cur) + '</div></div>' +
      '<div class="drill__kpi"><div>Por movimiento</div><div>' + money(f.perMove, cur) + '</div></div>' +
      '<div class="drill__kpi"><div>Últimos 30 d</div><div>' + moneyC(f.last30, cur) + '</div></div>' +
      '<div class="drill__kpi"><div>vs. 30 d previos</div><div style="color:' + (f.last30 > f.prev30 ? 'var(--neg)' : 'var(--pos)') + '">' +
        (f.delta30 !== null ? ((f.delta30 > 0 ? '+' : '') + n1(f.delta30 * 100) + '%') : '—') + '</div></div>' +
      '<div class="drill__kpi"><div>El más caro</div><div>' + (biggest ? moneyC(biggest.amount, cur) : '—') + '</div></div>' +
    '</div>' +
    '<div style="margin-top:22px"><div class="micro" style="margin-bottom:9px">Últimos 90 días</div>' +
      '<div style="display:flex;align-items:flex-end;gap:2px;height:48px">' + bars + '</div></div>' +
    '<div class="rec" style="grid-template-columns:minmax(0,1fr) 120px;margin-top:14px;border-top:1px solid var(--border)">' +
      '<div><div class="rec__name">' + esc(biggest ? biggest.desc : '—') + '</div>' +
      '<div class="rec__meta">' + (biggest ? DF_L.format(biggest.date) : '') + ' · ' + (biggest ? biggest.acct : '') + '</div></div>' +
      '<div class="rec__cell">' + (biggest ? money(-biggest.amount, cur) : '—') + '</div></div>');
}
function drillTo(cat){
  FILT.cat = cat; FILT.q = ''; $('#f-q').value = '';
  go('registro');
  openDrill(cat);
  setTimeout(() => { renderRegistro(); openDrill(cat); }, 60);
  setTimeout(() => Spot.start({ targets:['reg-drill'], label:'Detalle · ' + cat, mode:'single' }), 120);
}
export { FILT, REG_CAP, drillTo, fillSelects, openDrill, passFilters, renderRegistro };
