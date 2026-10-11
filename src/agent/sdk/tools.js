import { TX } from '../../data/state.js';
import { rowId } from '../../format.js';
import { P } from '../../app/prefs.js';
import { analyze, query, explain_category } from './analysis.js';
import { describe_region, describe_settings, find_targets, set_currency, set_range } from './screen.js';
import { present, configureView } from './presentation.js';
import { removeRows, eraseLedger, exportLedger } from './statement-pipeline.js';
import { refresh, inspectSource, inspectBatch, computeTotals, ingestDeterministic, appendMovements, categorizeMovements } from './ingestion-contract.js';
import { PROFILE_MEMORY_TYPES, clearProfileMemory, forgetProfileMemory, listProfileMemory, saveProfileMemory, saveProfileMemories, searchProfileMemory } from './profile-memory.js';
const string = { type:'string' };
const strings = { type:'array', items:string, maxItems:500 };
const object = properties => ({ type:'object', properties, additionalProperties:false });
const reason = text => ({ ok:false, reason:'bad-value', reason_es:text });
const snapshot = row => ({ id:rowId(row), date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'), description:row.desc, category:row.cat, account:row.acct, amount:row.amt, currency:row.cur, balance:row.balance ?? null, originalCurrency:row.originalCurrency ?? null, originalAmount:row.originalAmount ?? null, sourceRow:row.sourceRow ?? null, sourceRefs:row.sourceRefs ?? [] });
function select(ids){
  if(!Array.isArray(ids) || !ids.length || ids.length > 500) return null;
  const wanted = new Set(ids);
  const rows = TX.txns.filter(row => wanted.has(rowId(row)));
  return wanted.size === new Set(rows.map(rowId)).size ? rows : null;
}
const movement = object({
  source:object({ sheet:{type:'integer',minimum:1}, page:{type:'integer',minimum:1}, row:{type:'integer',minimum:1}, occurrence:{type:'integer',minimum:1} }),
  date:string, description:string, amount:{type:'number'}, currency:string, account:string,
  direction:{type:'string',enum:['debit','credit']}, category:string, notes:string
});
const printedTotals = { type:'array', maxItems:12, items:object({ currency:string, amount:{type:'number'} }) };
const explanations = { type:'array', maxItems:12, items:object({ currency:string, amount:{type:'number'}, reason:string }) };
const pageCounts = { type:'array', maxItems:300, items:object({ page:{type:'integer',minimum:1}, movement_count:{type:'integer',minimum:0} }) };
const fileArgs = {
  file_id:string, movements:{ type:'array', maxItems:500, items:movement },
  printed_totals:printedTotals, explanations, page_counts:pageCounts,
  complete_file:{type:'boolean'}, totals_receipt:string, mode:{type:'string',enum:['append','replace']}
};
const inspect_ledger = {
  name:'inspect_ledger', group:'ledger',
  desc:'Consultar movimientos guardados, resumir categorías o encontrar y describir elementos visibles. Con kind screen buscás regiones por palabra (devuelve su id, su estado y qué hay que abrir para llegar). Con kind region y un id devolvés lo que esa región está MOSTRANDO ahora —los números que el renderizador dibujó, no el texto del marcado—, que es lo que hace falta para hablar de un gráfico. Con kind file lee el documento adjunto que le pasás en file_id: devuelve sus renglones con su fila de origen, los totales impresos que encontró y, en una imagen o una página escaneada, la imagen de la página para que la leas. Lee una página por vez. No agrega datos al libro.',
  params:object({
    kind:{type:'string',enum:['screen','region','groups','category','rows','file']},
    query:string, view:string, limit:{type:'integer',minimum:1,maximum:300}, id:string,
    by:string, currency:string, days:string, category:string, contains:string,
    offset:{type:'integer',minimum:0},
    file_id:string, sheet:{type:'integer',minimum:1}, page:{type:'integer',minimum:1}, retry:{type:'boolean'},
    sources:{type:'array',maxItems:6,items:object({ file_id:string, sheet:{type:'integer',minimum:1}, page:{type:'integer',minimum:1}, offset:{type:'integer',minimum:0}, limit:{type:'integer',minimum:1} })}
  }),
  run:async args => {
    if(Array.isArray(args.sources)&&args.sources.length) return inspectBatch(args);
    if(args.kind === 'file' || args.file_id) return inspectSource({ ...args, kind:'file' });
    const limit = Math.min(100, Math.max(1, Number(args.limit) || 30));
    if(args.kind&&!['screen','region','groups','category','rows'].includes(args.kind)) return {ok:false,reason:'unsupported-inspection'};
    if(args.kind === 'screen') return find_targets({ query:args.query, view:args.view, limit });
    if(args.kind === 'region'){
      if(!args.id) return { ok:false, reason:'bad-value', reason_es:'Indicá el id de la región. Los ids salen de kind screen.' };
      return describe_region(String(args.id));
    }
    if(args.kind === 'groups') return query.run({ ...args, limit, by:args.by || 'cat' });
    if(args.kind === 'category') return explain_category.run({ cat:args.category, currency:args.currency });
    if(args.kind === 'rows'){
      const rows = TX.txns.filter(row => (!args.currency || row.cur === args.currency) && (!args.category || row.cat === args.category) && (!args.contains || row.desc.toLowerCase().includes(args.contains.toLowerCase())));
      const offset = Math.max(0, Number(args.offset) || 0);
      return { ok:true, total:rows.length, offset, next:offset + limit < rows.length ? offset + limit : null, rows:rows.slice(offset,offset+limit).map(snapshot) };
    }
    return { ok:true, analysis:await analyze.run({ currency:args.currency, days:args.days }), preferences:{ ...P }, categories:[...new Set(TX.txns.map(row => row.cat))] };
  }
};
/* La calculadora. El modelo no suma: pide la suma y repite lo que vuelve. */
const compute_totals = {
  name:'compute_totals', group:'ledger',
  desc:'Calcula un lote de filas sin escribir nada y devuelve la suma por moneda, el total impreso del documento, la diferencia de cada moneda, si cierra y el totals_receipt. Usá esta herramienta para cada número que necesites: no sumes, no restes ni promedies vos. import_statement acepta el totals_receipt que devuelve esta llamada.',
  params:object(fileArgs),
  run:args => computeTotals(args)
};
const import_statement = {
  name:'import_statement', group:'ledger',
  desc:'Cargar en el libro los movimientos de un archivo adjunto. Con movements vacío el motor lee solo un documento con texto digital y carga sus filas. Para una imagen o un PDF escaneado, leé cada página con inspect_ledger kind file y enviá acá las filas exactas que ves, cada una con su source: página, fila y ocurrencia. Repetí las filas de las páginas que ya enviaste si volvés a llamar; el archivo se cierra cuando todas sus páginas tienen recuento y la suma del libro iguala el total impreso, o cada diferencia está declarada en explanations con su motivo. Una fila que no podés leer se informa, no se inventa.',
  params:object(fileArgs),
  write:() => true,
  run:async args => {
    const fileId = String(args.file_id || '');
    if(!fileId) return reason('Necesito el file_id del archivo adjunto. La persona lo adjunta en el chat o lo suelta en la ventana.');
    if(args.mode === 'replace') return reason('Adjuntar un archivo autoriza agregar movimientos validados, no reemplazar el libro. Usá mode append.');
    const movements = Array.isArray(args.movements) ? args.movements : [];
    const counts = Array.isArray(args.page_counts) ? args.page_counts : [];
    /* Sin filas ni recuentos que corregir, el motor lee solo el documento con
       texto digital. Un llamado sin filas nuevas sólo corrige recuentos. */
    if(!movements.length && !counts.length && args.complete_file !== true){
      const engine = await ingestDeterministic({ ...args, file_id:fileId });
      if(engine?.reason === 'no-deterministic-rows') return { ...engine, reason_es:'Este archivo no tiene texto digital con filas de movimiento. Leelo con inspect_ledger kind file, página por página, y enviá las filas que veas.' };
      return engine;
    }
    /* El recibo es de la calculadora, nunca del modelo. Si el modelo no lo
       pidió antes, la herramienta lo pide por él: los números son los mismos. */
    let call = { ...args, file_id:fileId, movements };
    let computed = null;
    if(movements.length && !args.totals_receipt){
      computed = await computeTotals(call);
      if(computed.ok !== true) return computed;
      call = { ...call, totals_receipt:computed.totals_receipt };
    }
    const written = await appendMovements(call);
    if(!computed) return written;
    return { ...written, computed:{ rows:computed.resolved_rows, totals:computed.computed, differences:computed.differences, balanced:computed.balanced } };
  }
};
const categorize_movements = {
  name:'categorize_movements', group:'ledger',
  desc:'Asignar a cada movimiento una categoría de texto libre elegida por vos, usando su concepto, comercio, signo y preferencias guardadas. Tras un import, usá los row_ids o new_rows que devolvió import_statement y agrupá todos los IDs por categoría en una llamada (hasta 500). Reemplazá categorías provisionales como Otros cuando haya una clase defendible. Una fila inválida no cancela las demás: la respuesta incluye updated_row_ids y skipped_count. No cambies fecha, importe ni moneda.',
  params:object({ assignments:{ type:'array', maxItems:500, items:object({ category:string, row_ids:strings }) } }),
  write:() => true,
  run:args => categorizeMovements(args)
};
const edit_movements = {
  name:'edit_movements', group:'ledger',
  desc:'Corregir movimientos por ID exacto, con validación atómica de todos los cambios. Campos opcionales: description, category, account, amount, currency, date (YYYY-MM-DD). preview:true muestra antes/después; nunca inventes un importe o fecha que la persona no dio.',
  params:object({ changes:{ type:'array', maxItems:100, items:object({ id:string, description:string, category:string, account:string, amount:{ type:'number' }, currency:string, date:string }) }, preview:{ type:'boolean' } }),
  write:args => args.preview !== true,
  run:async args => {
    if(!Array.isArray(args.changes) || !args.changes.length || args.changes.length > 100) return reason('Necesito entre 1 y 100 correcciones.');
    const prepared = [];
    for(const change of args.changes){
      const rows = select([change.id]); if(!rows || rows.length !== 1) return reason('ID inexistente o ambiguo; elegí un movimiento único.');
      const next = { ...rows[0] };
      for(const [field,key] of [['description','desc'],['category','cat'],['account','acct'],['currency','cur']]){
        if(change[field] !== undefined){ const value = String(change[field]).trim(); if(!value || value.length > 200) return reason('Texto vacío o demasiado largo.'); next[key] = value; }
      }
      if(change.amount !== undefined){ if(typeof change.amount !== 'number' || !Number.isFinite(change.amount)) return reason('El importe no es válido.'); next.amt = change.amount; }
      if(change.date !== undefined){
        if(!/^\d{4}-\d{2}-\d{2}$/.test(change.date)) return reason('La fecha debe ser YYYY-MM-DD.');
        const date = new Date(change.date + 'T00:00:00'); if(!Number.isFinite(date.getTime()) || [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-') !== change.date) return reason('La fecha no existe.'); next.date = date;
      }
      if(!/^[A-Z]{3}$/.test(next.cur)) return reason('La moneda debe ser un código de tres letras.');
      prepared.push({ row:rows[0], next });
    }
    const sample = prepared.map(({ row,next }) => ({ before:snapshot(row), after:snapshot(next) }));
    if(args.preview) return { ok:true, preview:true, sample };
    for(const { row,next } of prepared) Object.assign(row,next);
    refresh(); return { ok:true, updated:prepared.length, sample };
  }
};
const present_insight = {
  name:'present_insight', group:'presentation',
  desc:'Presentar una explicación con uno o varios objetivos, un grupo o un recorrido de pasos. Cada paso tiene ids devueltos por inspect_ledger kind screen, view opcional, message y label. Aurora aplica preferencias de navegación/scroll/botón/apagado y de inicio/final/ritmo automáticamente. No fuerces navegación ni cambios de preferencias.',
  params:object({ steps:{ type:'array', minItems:1, maxItems:12, items:object({ ids:strings, view:{ type:'string', enum:['pulso','orbita','registro'] }, message:string, label:string }) } }),
  run:present
};
const configure_view = {
  name:'configure_view', group:'presentation',
  desc:'Cambiar ventana de lectura, moneda o vista. Respeta las preferencias: modo botón ofrece una acción; suave/apagado no mueve la pantalla. No cambia ajustes de privacidad ni intervención del agente.',
  params:object({ view:{ type:'string', enum:['pulso','orbita','registro'] }, days:{ type:'string', enum:['7','30','90','5m','1y','3y','all'] }, start_date:string, end_date:string, currency:string, message:string }),
  run:configureView
};
const export_ledger = { name:'export_ledger', group:'ledger', desc:'Exportar los movimientos actuales como CSV, conservando centavos y moneda.', params:object({}), run:exportLedger };
const remove_data = {
  name:'remove_data', group:'ledger', desc:'Eliminar IDs exactos o el extracto completo. preview:true muestra la selección y no borra. La interfaz pide confirmación antes de borrar. scope ledger elimina extracto y conversaciones; scope rows sólo la selección.',
  params:object({ scope:{ type:'string', enum:['rows','ledger'] }, row_ids:strings, preview:{ type:'boolean' } }),
  write:args => args.preview !== true,
  run:async args => {
    if(args.scope === 'ledger') return args.preview ? { ok:true, preview:true, matches:TX.txns.length } : eraseLedger();
    if(!select(args.row_ids)) return reason('Necesito IDs exactos que existan.');
    return removeRows({ row_ids:args.row_ids, dryRun:args.preview === true, confirmed:true });
  }
};
const manage_memory = {
  name:'manage_memory', group:'memory',
  desc:'Consultar y mantener la memoria local cifrada. <memoria_cliente> ya incluye el índice completo (tipo, título y description) antes de cada respuesta; la description es el resumen de búsqueda, con máximo 128 caracteres. Escribí un resumen concreto y autosuficiente: tema + regla/aprendizaje distintivo + términos que permitan reconocer cuándo aplica y buscar el cuerpo completo. `search` recupera las notas completas que coincidan; usala cuando necesites recordar o confirmar detalles. Si necesitás más contexto o una búsqueda distinta, podés volver a llamarla: `search` sigue disponible después de cada resultado y no tiene un cupo específico de memoria por tarea. No busques por rutina si no aporta. `list` muestra el perfil completo. `save` guarda notas completas sin tope pequeño de longitud o cantidad; `items` permite guardar varias juntas. El campo content debe explicar contexto, evidencia, alcance, excepciones y cómo aplicar el recuerdo, con términos concretos para encontrarlo. Para reescribir una nota existente, incluí el id devuelto por `search` o `list`; podés actualizar título, description y content. Sin id, mismo tipo+título actualiza la nota. `forget` elimina por id o texto; `clear` borra toda la memoria y requiere confirmación. La description se muestra en la confirmación del chat. Indicá basis (client_stated, correction, verified_document o repeated_observation), evidence_count y periods_observed. Guardá aprendizajes reutilizables y respaldados, nunca filas, archivos, números de cuenta/tarjeta, transacciones ni importes exactos.',
  params:object({ action:{type:'string',enum:['search','list','save','forget','clear']}, query:string, id:string,
    type:{type:'string',enum:PROFILE_MEMORY_TYPES}, title:string, description:string, content:string,
    confidence:{type:'string',enum:['low','medium','high']}, basis:{type:'string',enum:['client_stated','correction','verified_document','repeated_observation']}, evidence_count:{type:'integer',minimum:1,maximum:10000}, periods_observed:{type:'integer',minimum:1,maximum:1000},
    items:{type:'array',minItems:1,items:object({id:string,type:{type:'string',enum:PROFILE_MEMORY_TYPES},title:string,description:string,content:string,confidence:{type:'string',enum:['low','medium','high']},basis:{type:'string',enum:['client_stated','correction','verified_document','repeated_observation']},evidence_count:{type:'integer',minimum:1,maximum:10000},periods_observed:{type:'integer',minimum:1,maximum:1000}})} }),
  write:args => args.action==='forget'||args.action==='clear',
  run:async args => {
    if(args.action==='list') return await listProfileMemory();
    if(args.action==='search') return await searchProfileMemory(args.query||'',args.type||'');
    if(args.action==='save'){
      const normalize=item=>({id:item.id,type:item.type,title:item.title,description:item.description,content:item.content,confidence:item.confidence,basis:item.basis,evidenceCount:item.evidence_count,periodsObserved:item.periods_observed});
      if(Array.isArray(args.items)) return await saveProfileMemories(args.items.map(normalize));
      return await saveProfileMemory(normalize(args));
    }
    if(args.action==='forget'){
      if(!args.id&&!String(args.query||'').trim()) return reason('Indicá qué recuerdo querés olvidar.');
      return await forgetProfileMemory({id:args.id||'',query:args.query||''});
    }
    if(args.action==='clear') return await clearProfileMemory();
    return reason('Elegí una acción válida para administrar la memoria.');
  }
};
/** @type {any[]} */
export const TOOLS = [import_statement, inspect_ledger, compute_totals, categorize_movements, edit_movements, present_insight, configure_view, export_ledger, remove_data, manage_memory];
export const BY_NAME = Object.fromEntries(TOOLS.map(tool => [tool.name,tool]));
export const GROUPS = [['ledger','Tu extracto'],['presentation','Cómo te lo muestro'],['memory','Memoria privada']];
export const REASON_ES = {};
export const tool = name => BY_NAME[name] || null;
export const inventoryOf = () => GROUPS.map(([group,label]) => ({ group,label, tools:TOOLS.filter(tool => tool.group === group).map(tool => ({ name:tool.name,write:!!tool.write,desc:tool.desc })) }));
export const settingsCatalogue = () => describe_settings();
