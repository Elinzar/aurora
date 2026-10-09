import { TX } from '../data/state.js';
import { DF_S, n0 } from '../format.js';
import { $, $$ } from '../util/dom.js';
import { ingestionReports } from '../agent/sdk/ingestion-router.js';
/* APP/INTAKE */

const num2 = value => new Intl.NumberFormat('es-UY', { minimumFractionDigits:2, maximumFractionDigits:2 }).format(Number(value)||0);
const routeLabel = report => report.route==='engine'
  ? (report.engine==='pdfjs-text' ? 'PDF con capa de texto' : 'planilla')
  : report.route==='vision' ? 'archivo sin texto · necesita visión'
  : report.route==='empty' ? 'sin movimientos' : 'no soportado';
/* El estado de cada archivo cargado: qué ruta tomó, cuántas filas escribió y
   cómo cierra su suma contra el total impreso. Sin esto la carga es un
   misterio y la persona no tiene nada que revisar. */
function renderIngestion(){
  const box = $('#umbral-ingesta'), list = $('#umbral-ingesta-lista');
  if(!box || !list) return;
  const all = ingestionReports();
  const reports = all.slice().reverse().slice(0,4);
  box.hidden = !all.length;
  if(!all.length){ list.textContent = ''; return; }
  const estado = $('#umbral-ingesta-estado');
  if(estado){
    const closed = all.filter(report => report.result?.complete === true).length;
    estado.textContent = n0(all.length) + (all.length===1?' archivo':' archivos') + ' · ' +
      n0(closed) + (closed===1?' cerrado':' cerrados') + ' · ' + n0(all.length-closed) + (all.length-closed===1?' abierto':' abiertos');
  }
  list.textContent = '';
  for(const report of reports){
    const item = document.createElement('li');
    const title = document.createElement('p');
    title.className = 'ingesta__title';
    title.textContent = (report.name || report.file_id) + ' · ' + routeLabel(report);
    item.append(title);
    const state = document.createElement('p');
    state.className = 'note';
    const result = report.result;
    state.textContent = !result
      ? (report.reason_es || 'No se cargó.')
      : (result.complete ? 'Cerrado · ' : 'Abierto · ') + n0(result.accepted_count) + ' movimientos' +
        (result.rejected_count ? ' · ' + n0(result.rejected_count) + ' rechazados' : '') +
        (result.pending_category_count ? ' · ' + n0(result.pending_category_count) + ' sin categoría' : '');
    item.append(state);
    const rows = result?.reconciliation?.rows || [];
    for(const row of rows){
      const line = document.createElement('p');
      line.className = 'note';
      line.textContent = row.currency + ': filas ' + num2(row.computed) + ' · documento ' + (row.label || num2(row.printed)) +
        (row.difference === 0 ? ' · cierra' : ' · diferencia ' + num2(row.difference) + (row.explanation ? ' (' + row.explanation + ')' : ' sin explicar'));
      item.append(line);
    }
    if(result?.reconciliation?.mode === 'coverage'){
      const line = document.createElement('p');
      line.className = 'note';
      line.textContent = 'El documento no imprime totales: cierra por cobertura de páginas.';
      item.append(line);
    }
    if(result && !result.complete && result.next){
      const line = document.createElement('p');
      line.className = 'note';
      line.textContent = result.next;
      item.append(line);
    }
    list.append(item);
  }
}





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
  renderIngestion();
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
function syncPeriod(){
  $$('#seg-period button[data-days]').forEach(b => b.setAttribute('aria-pressed', String(String(b.dataset.days) === String(TX.rangePreset))));
  const custom=$('#btn-period-custom');
  const quick=['7','30','90','150'].includes(String(TX.rangePreset));
  if(custom){custom.setAttribute('aria-pressed',String(!quick));custom.textContent=TX.rangePreset==='all'?'Todo':'Rango';}
}
function syncCur(){
  const group=$('#seg-cur');
  if(TX.loaded){
    for(const button of group.querySelectorAll('button[data-cur]')){
      if(!TX.currencies.includes(button.dataset.cur)) button.remove();
    }
  }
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
