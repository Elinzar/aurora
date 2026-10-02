import { go } from '../app/nav.js';
import { drawDens } from '../charts/density.js';
import { TX } from '../data/state.js';
import { esc, html, set } from '../dom/writer.js';
import { DF_L, DF_S, NF, dkey, money, moneyC, n0, n1, norm, sum } from '../format.js';
import { Spot } from '../spot/spot.js';
import { $ } from '../util/dom.js';
/* VIEWS/REGISTRO */











/* ================================================================
   15 · REGISTRO
   ================================================================ */
const FILT = { q:'', cat:'', acct:'', from:null, to:null };
function passFilters(){
  let rows = TX.txns;
  if(FILT.cat) rows = rows.filter(t => t.cat === FILT.cat);
  if(FILT.acct) rows = rows.filter(t => t.acct === FILT.acct);
  if(FILT.q){
    const q = norm(FILT.q);
    /* `indexOf('')` devuelve 0 en todas partes: comparar el importe contra una
       búsqueda sin dígitos hacía que "netflix" devolviera las 188 filas. Sólo
       tiene sentido comparar el número si el usuario escribió un número. */
    const digits = q.replace(/\D/g, '');
    rows = rows.filter(t => norm(t.desc).indexOf(q) >= 0 || norm(t.cat).indexOf(q) >= 0 || norm(t.acct).indexOf(q) >= 0
      || (digits.length > 0 && String(t.amt).replace('-', '').replace(/\D/g, '').indexOf(digits) >= 0));
  }
  if(FILT.from != null){
    const s = new Date(TX.today); s.setDate(s.getDate() - 89);
    rows = rows.filter(t => t.date >= new Date(s.getTime() + FILT.from * 864e5) && t.date <= new Date(s.getTime() + FILT.to * 864e5));
  }
  return rows;
}
function fillSelects(){
  const cs = new Set(), as = new Set();
  TX.txns.forEach(t => { cs.add(t.cat); as.add(t.acct); });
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
      '<span class="tx__v" data-tone="' + (t.amt > 0 ? 'pos' : 'neg') + '">' + NF[t.cur].format(t.amt) + '</span></button>'
  ).join('') : '<div class="empty">Ningún movimiento con esos filtros.</div>');
  set($('#reg-note'), 'Filtrás sobre los ' + n0(TX.txns.length) + ' movimientos cargados' +
    (TX.currencies.length > 1 ? ', de ' + TX.currencies.length + ' monedas. Cada fila conserva su moneda original: el importe no se convierte.' : '.') +
    ' Tocá una fila para abrir el detalle de su categoría.');
  drawDens();
}
function openDrill(cat){
  const box = $('#reg-drill');
  const all = TX.txns.filter(t => t.cat === cat);
  if(!all.length){ box.hidden = true; return; }
  box.hidden = false;
  const spend = all.filter(t => t.amt < 0);
  const total = -sum(spend.map(t => t.amt));
  const biggest = spend.slice().sort((a, b) => a.amt - b.amt)[0];
  const last30 = all.filter(t => t.date > new Date(TX.today.getTime() - 29 * 864e5));
  const t30 = -sum(last30.filter(t => t.amt < 0).map(t => t.amt));
  const prev30 = all.filter(t => t.date <= new Date(TX.today.getTime() - 29 * 864e5) && t.date > new Date(TX.today.getTime() - 59 * 864e5));
  const p30 = -sum(prev30.filter(t => t.amt < 0).map(t => t.amt));
  const s = new Date(TX.today); s.setDate(s.getDate() - 89);
  const days = new Array(90).fill(0);
  spend.forEach(t => { const i = Math.round((dkey(t.date) - dkey(s)) / 864e5); if(i >= 0 && i < 90) days[i] -= t.amt; });
  const maxD = Math.max(1, ...days);
  const bars = days.map((v, i) => '<i style="display:block;flex:1;min-width:0;height:' + Math.max(2, v / maxD * 46) +
    'px;background:' + (v > 0 ? 'color-mix(in oklch, var(--fg) 26%, transparent)' : 'transparent') + '"></i>').join('');
  set(box,
    '<div class="drill__head"><span class="micro">Detalle</span>' +
      '<h3 style="font-size:22px">' + esc(cat) + '</h3>' +
      '<span class="num" style="font-size:11px;color:var(--muted)">' + n0(all.length) + ' movimientos · ' +
      esc(spend[0] ? spend[0].acct : '') + '</span>' +
      '<div style="flex:1"></div>' +
      '<button class="link" type="button" id="drill-close">Cerrar</button></div>' +
    '<div class="drill__kpis">' +
      '<div class="drill__kpi"><div>Total</div><div>' + money(total, spend[0] ? spend[0].cur : TX.cur) + '</div></div>' +
      '<div class="drill__kpi"><div>Por movimiento</div><div>' + money(spend.length ? total / spend.length : 0, spend[0] ? spend[0].cur : TX.cur) + '</div></div>' +
      '<div class="drill__kpi"><div>Últimos 30 d</div><div>' + moneyC(t30, spend[0] ? spend[0].cur : TX.cur) + '</div></div>' +
      '<div class="drill__kpi"><div>vs. 30 d previos</div><div style="color:' + (t30 > p30 ? 'var(--neg)' : 'var(--pos)') + '">' +
        (p30 ? ((t30 - p30) > 0 ? '+' : '') + n1((t30 - p30) / p30 * 100) + '%' : '—') + '</div></div>' +
      '<div class="drill__kpi"><div>El más caro</div><div>' + (biggest ? moneyC(-biggest.amt, biggest.cur) : '—') + '</div></div>' +
    '</div>' +
    '<div style="margin-top:22px"><div class="micro" style="margin-bottom:9px">Últimos 90 días</div>' +
      '<div style="display:flex;align-items:flex-end;gap:2px;height:48px">' + bars + '</div></div>' +
    '<div class="rec" style="grid-template-columns:minmax(0,1fr) 120px;margin-top:14px;border-top:1px solid var(--border)">' +
      '<div><div class="rec__name">' + esc(biggest ? biggest.desc : '—') + '</div>' +
      '<div class="rec__meta">' + (biggest ? DF_L.format(biggest.date) : '') + ' · ' + (biggest ? biggest.acct : '') + '</div></div>' +
      '<div class="rec__cell">' + (biggest ? money(-biggest.amt, biggest.cur) : '—') + '</div></div>');
}
function drillTo(cat){
  FILT.cat = cat; FILT.q = ''; $('#f-q').value = '';
  go('registro');
  openDrill(cat);
  setTimeout(() => { renderRegistro(); openDrill(cat); }, 60);
  setTimeout(() => Spot.start({ targets:['reg-drill'], label:'Detalle · ' + cat, mode:'single' }), 120);
}
export { FILT, REG_CAP, drillTo, fillSelects, openDrill, passFilters, renderRegistro };
