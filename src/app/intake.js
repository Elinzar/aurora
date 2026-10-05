import { TX } from '../data/state.js';
import { DF_S, n0 } from '../format.js';
import { $, $$ } from '../util/dom.js';
/* APP/INTAKE */





let intakeOpen = false;
function openIntake(){
  renderIntake();
  intakeOpen = true;
  $('#intake').dataset.open = 'true';
  $('#intake-scrim').dataset.open = 'true';
  setTimeout(() => { if(!$('#intake-live').hidden) $('#umbral-drop').focus(); }, 60);
}
function closeIntake(){
  intakeOpen = false;
  $('#intake').dataset.open = 'false';
  $('#intake-scrim').dataset.open = 'false';
}
function renderIntake(){
  $('#umbral-src').textContent = TX.loaded ? (TX.demo ? 'demostración · ' : '') + TX.source : 'sin extracto cargado';
  $('#btn-extracto-lbl').textContent = TX.loaded ? (TX.demo ? 'demostración' : TX.source) : 'sin extracto';  $('#intake-live').hidden = TX.loaded;
  $('#umbral-readout').hidden = !TX.loaded;
  if(!TX.loaded) return;
  const cur0 = TX.currencies.join(' y ');
  $('#ro-movs').textContent = n0(TX.txns.length) + ' movimientos';
  $('#ro-accts').textContent = TX.accounts.join(' · ');
  $('#ro-curs').textContent = cur0;
  const ds = TX.txns.map(t => t.date.getTime());
  $('#ro-range').textContent = DF_S.format(new Date(Math.min.apply(null, ds))) + ' → ' + DF_S.format(new Date(Math.max.apply(null, ds)));
  $('#ro-cover').textContent = Math.round(TX.txns.length / 90 * 30) + ' movimientos/mes promedio';
}
function syncPeriod(){ $$('#seg-period button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.days === TX.days))); }
function syncCur(){
  const group=$('#seg-cur');
  for(const button of group.querySelectorAll('[data-imported-currency]')) if(!TX.currencies.includes(button.dataset.cur)) button.remove();
  for(const currency of TX.currencies){
    if(!/^[A-Z]{3}$/.test(currency)||Array.from(group.querySelectorAll('button')).some(button=>button.dataset.cur===currency)) continue;
    const button=document.createElement('button');button.type='button';button.dataset.cur=currency;button.dataset.importedCurrency='true';button.textContent=currency;group.append(button);
  }
  $$('#seg-cur button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cur === TX.cur)));
}
/** @type {any} */ let tT = 0;
function toast(msg){
  const t = $('#toast');
  t.textContent = msg; t.dataset.on = 'true';
  clearTimeout(tT); tT = setTimeout(() => { t.dataset.on = 'false'; }, 3600);
}
export { closeIntake, intakeOpen, openIntake, renderIntake, syncCur, syncPeriod, tT, toast };
