/* API de prueba
   ================================================================
   Existe sólo si la URL trae `av_test=1`. No la usa la aplicación: es la
   puerta que usan las pruebas para leer el libro y el estado de ingesta sin
   depender de la pantalla.

   Lo que devuelve es lo mismo que ve la persona: las filas del libro y el
   informe de conciliación que la superficie muestra en la ingesta.
   ================================================================ */

import { TX } from '../data/state.js';
import { rowId } from '../format.js';
import { ingestionReports, planFile, ingestAttached } from '../agent/sdk/ingestion-router.js';
import { appendMovements, computeTotals, inspectSource } from '../agent/sdk/ingestion-contract.js';
import { staged as stagedFiles } from '../agent/sdk/picker.js';
import { renderAttachmentProgress } from '../agent/sdk/ui.js';

const dateOf = date => date ? [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-') : null;

export function mountTestApi(){
  if(!new URLSearchParams(location.search).has('av_test')) return null;
  const api = {
    plan: file_id => planFile(file_id),
    ingest: file_id => ingestAttached(file_id),
    /* Las tres puertas del contrato, para probar el recibo y la compuerta sin
       pasar por el modelo: leer, calcular y escribir. */
    inspect: args => inspectSource(args),
    compute: args => computeTotals(args),
    append: (args, options) => appendMovements(args, options),
    ingestion: () => ingestionReports(),
    ledger: () => TX.txns.map(row => ({ id:rowId(row), date:dateOf(row.date), description:row.desc, category:row.cat, account:row.acct, amount:row.amt, currency:row.cur, sourceRef:row.sourceRef||null, sourceRow:row.sourceRow??null })),
    staged: () => stagedFiles().map(file => ({ file_id:file.file_id, name:file.name, size:file.size, kind:file.kind })),
    /* La barra de carga se prueba sin modelo: la prueba emite el mismo evento
       que el agente emite durante una carga real, y mira la misma pantalla. */
    progress: event => renderAttachmentProgress(event || {})
  };
  globalThis.AV = globalThis.AV || {};
  globalThis.AV.test = api;
  return api;
}
