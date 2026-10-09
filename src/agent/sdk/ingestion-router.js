/* Router de ingesta
   ------------------------------------------------------------
   Regla: la ruta la decide la evidencia del propio archivo, nunca el
   modelo. Un archivo con capa de texto se lee con geometría y se carga
   solo; una imagen, o un PDF sin texto, necesita visión.

   El router no interpreta el contenido: pide el plan del motor y aplica
   esta tabla. Una sola fuente de verdad para cada hecho. */

import { filePlan, ingestDeterministic } from './ingestion-contract.js';

const SHEET_KINDS=new Set(['csv','tsv','txt','xlsx','xls','ods']);
const IMAGE_KINDS=new Set(['jpg','jpeg','png','image']);
/* Un solo lugar guarda el estado de la última carga por archivo: la superficie
   y las pruebas leen lo mismo. */
const reports=new Map();
export function ingestionReports(){return [...reports.values()];}
export function ingestionReport(file_id){return reports.get(String(file_id||''))||null;}

/**
 * Decide la ruta de un archivo ya decodificado.
 * @param {{ok?:boolean,kind?:string,rows?:number,candidates?:number,sheets?:number,totals?:any[],profile?:any,method?:string,reason?:string,reason_es?:string}} plan
 * @returns {{route:'engine'|'vision'|'empty'|'error',engine:string,reason:string,reason_es:string}}
 */
export function routeOf(plan){
  if(!plan?.ok)return {route:'error',engine:'none',reason:String(plan?.reason||'unreadable'),reason_es:String(plan?.reason_es||'No pude leer el archivo.')};
  const kind=String(plan.kind||'').toLowerCase();
  const rows=Number(plan.rows)||0;
  if(IMAGE_KINDS.has(kind))return {route:'vision',engine:'vision',reason:'image-source',reason_es:'Es una imagen: necesita lectura por visión.'};
  if(SHEET_KINDS.has(kind)){
    if(!rows)return {route:'empty',engine:'sheet-js',reason:'empty-statement',reason_es:'La planilla no tiene filas de movimiento.'};
    return {route:'engine',engine:'sheet-js',reason:'sheet-rows',reason_es:'La planilla trae filas y columnas declaradas: las lee el motor.'};
  }
  if(kind==='pdf'){
    if(rows)return {route:'engine',engine:'pdfjs-text',reason:plan.profile?.id?`text-layer:${plan.profile.id}`:'text-layer',reason_es:plan.profile?.id?`El PDF tiene capa de texto y perfil ${plan.profile.id}: lo lee el motor.`:'El PDF tiene capa de texto: lo lee el motor.'};
    return {route:'vision',engine:'vision',reason:'no-text-layer',reason_es:'El PDF no tiene capa de texto: necesita lectura por visión.'};
  }
  return {route:'error',engine:'none',reason:'unsupported-format',reason_es:'El formato del archivo no está soportado.'};
}

/** Plan + decisión, sin escribir. La superficie muestra esto. */
export async function planFile(file_id){
  const plan=await filePlan({file_id});
  return {...routeOf(plan),plan};
}

/**
 * Carga un adjunto por la ruta que le corresponde. Con capa de texto escribe
 * el lote completo y la compuerta decide si el archivo cierra; con imagen no
 * escribe: devuelve `needs_vision` para que lo lea el modelo.
 */
export async function ingestAttached(file_id){
  const decision=await planFile(file_id);
  const record=outcome=>{
    const result=outcome.result;
    const entry={file_id:String(outcome.plan?.file_id||file_id||''),name:String(outcome.plan?.name||''),route:outcome.route,engine:outcome.engine,reason:outcome.reason,reason_es:outcome.reason_es,
      plan:{kind:outcome.plan?.kind,rows:outcome.plan?.rows,pages:outcome.plan?.pages,method:outcome.plan?.method,profile:outcome.plan?.profile,totals:outcome.plan?.totals,header_numbers:outcome.plan?.header_numbers},
      result:result?{ok:result.ok!==false,complete:result.complete===true,accepted_count:result.accepted_count||0,rejected_count:result.rejected_count||0,reason:result.reason,reason_es:result.reason_es,next:result.next,pending_category_count:(result.pending_category_ids||[]).length,reconciliation:result.reconciliation}:null};
    reports.set(entry.file_id,entry);
    return entry;
  };
  if(decision.route!=='engine')return {ok:false,...decision,needs_vision:decision.route==='vision',report:record(decision)};
  const result=await ingestDeterministic({file_id:decision.plan.file_id});
  return {...decision,result,ok:result?.ok!==false,engine:decision.engine,report:record({...decision,result})};
}
