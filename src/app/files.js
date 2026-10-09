import { push, say } from '../agent/places.js';
import { toast } from './intake.js';
import { ingestAttached } from '../agent/sdk/ingestion-router.js';
import { TX } from '../data/state.js';
import { esc } from '../dom/writer.js';
import { moneyC, n0, perLong } from '../format.js';
import { analyse } from '../data/analytics.js';
import { log } from '../util/log.js';
/* APP/FILES */

/* ================================================================
   UN ARCHIVO ELEGIDO O SOLTADO EN LA VENTANA
   ------------------------------------------------------------
   El motor elige la ruta por el formato del archivo: una planilla o un PDF
   con capa de texto se leen con geometría y se cargan solos; una imagen
   necesita visión. Nadie suma de memoria: la suma con signo por moneda y el
   recibo los calcula el motor, y la compuerta compara contra el total
   impreso antes de cerrar el archivo.
   ================================================================ */

const money = value => new Intl.NumberFormat('es-UY', { minimumFractionDigits:2, maximumFractionDigits:2 }).format(Number(value)||0);

/** Una frase por moneda: cuánto suman las filas y qué dice el documento. */
function reconciliationSentence(report){
  if(!report) return '';
  if(report.mode === 'coverage') return 'El documento no imprime totales: cerré el archivo por cobertura de páginas.';
  const parts = (report.rows||[]).map(row => {
    const label = row.label ? row.label : money(row.printed);
    if(row.difference === 0) return row.currency + ' ' + money(row.computed) + ' contra ' + label + ' del documento coincide';
    return row.currency + ' ' + money(row.computed) + ' contra ' + label + ' del documento: diferencia ' + money(row.difference) + ' por ' + (row.explanation || 'un motivo no declarado');
  });
  return parts.join('; ') + '.';
}

/**
 * Carga local de un adjunto. No usa el modelo: decodifica, elige la ruta,
 * escribe el lote completo y reporta la conciliación.
 *
 * @param {string} file_id
 * @param {string} name
 */
async function ingestStaged(file_id, name){
  log('file-ingest', 'read start');
  /* El resultado mezcla la decisión de ruta con el informe; la superficie lee
     los dos y no necesita el tipo exacto de cada variante. */
  const outcome = /** @type {any} */ (await ingestAttached(file_id));
  const plan = outcome.plan || {};
  log('file-ingest', 'route=' + String(outcome.route) + ' engine=' + String(outcome.engine) +
    ' rows=' + (Number(plan.rows)||0) + ' reason=' + String(outcome.reason || 'none'));

  if(outcome.route === 'vision'){
    const reason_es = 'Este archivo necesita visión de ChatGPT. Conectá ChatGPT y volvé a elegirlo para leerlo y cargarlo.';
    toast(reason_es);
    push('msg--sys', 'Sistema', esc(reason_es));
    return { ok:false, reason:'vision-required', reason_es };
  }
  if(outcome.route === 'empty'){
    const reason_es = 'El archivo no tiene movimientos para cargar.';
    toast(reason_es);
    push('msg--sys', 'Sistema', esc(reason_es));
    return { ok:false, reason:'empty-statement', reason_es };
  }
  if(outcome.route === 'error' || !outcome.result){
    const reason_es = outcome.reason_es || 'No pude leer el archivo.';
    toast(reason_es);
    push('msg--sys', 'Sistema', esc(reason_es));
    return { ok:false, reason: outcome.reason || 'unreadable', reason_es };
  }

  const result = outcome.result;
  const written = Number(result.accepted_count) || 0;
  const sentence = reconciliationSentence(result.reconciliation);
  if(!result.complete){
    const reason_es = String(result.reason_es || 'El archivo no cerró; revisá la lectura antes de confiar en las filas.');
    log('file-ingest', 'incomplete reason=' + String(result.reason || 'unknown'));
    toast('Cargué ' + n0(written) + ' movimientos, pero el archivo no cerró');
    push('msg--sys', 'Sistema', esc(reason_es));
    say('Leí <b>' + n0(written) + '</b> movimientos de <b>' + esc(name) + '</b> y quedaron cargados. ' +
      'Todavía no cierro el archivo: <em>' + esc(reason_es) + '</em>');
    return { ok:false, reason: result.reason || 'incomplete', reason_es, rows:written, reconciliation:result.reconciliation };
  }

  log('file-ingest', 'complete rows=' + written + ' mode=' + String(result.reconciliation?.mode || 'totals'));
  toast(n0(written) + ' movimientos cargados de ' + name);
  const an = analyse(TX.days, TX.cur, TX.range);
  say('Cargué <b>' + n0(written) + '</b> movimientos de <b>' + esc(name) + '</b>. ' +
    esc(sentence) + ' ' +
    (result.pending_category_ids?.length ? 'Quedan <b>' + n0(result.pending_category_ids.length) + '</b> sin categoría, para revisar. ' : '') +
    (an.income ? 'En ' + perLong(an.days) + ' entrá' + (an.income > 1000 ? 'n' : '') + ' ' + moneyC(an.income, an.cur) + ' y salís con ' + moneyC(an.spend, an.cur) + '. ' : '') +
    'Decime <em>"¿en qué gasté más?"</em> o <em>"señalamé la palanca"</em>.');
  return { ok:true, rows:written, reconciliation:result.reconciliation, file_id:result.file_id };
}

export { ingestStaged };
