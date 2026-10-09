/* Rebuilt, file-scoped contracts for statement reading and append. */
import { TX, reindex } from '../../data/state.js';
import { parseDelimited, profileTable, applyMapping, parseNum, parseDate } from '../../data/ingest.js';
import { rowId, sumMoney } from '../../format.js';
import { analyse, recurrences } from '../../data/analytics.js';
import { setAnalysis, setRecurrences } from '../../views/pulso.js';
import { save } from '../../app/wire.js';
import { syncCur, syncPeriod, renderIntake } from '../../app/intake.js';
import { go } from '../../app/nav.js';
import { take, resolveFileId, forgetFiles } from './picker.js';
import { documentSource, inspectDocument } from './document-source.js';
import { pdfCandidatesWithPdfni } from './pdf-native-tables.js';
import { workbook } from './decode.js';
import { imageDataUri } from '../../../shared/bytes.js';
import { cents, compareTotals, receiptFor } from './reconciliation.js';

const cache=new Map(), covered=new Map(), readRanges=new Map(), readResults=new Map(), terminalDiagnostics=new Map();
const visionPages=new Map(), pageMovementCounts=new Map();
const receipts=new Map();
/* El cierre es una propiedad del documento, no de la copia adjuntada: el
   mismo archivo elegido dos veces no se carga dos veces. */
const digestReceipts=new Map();
const NON_MOVEMENT_DESC=/^(?:total\b|subtotal\b|saldo\b|balance\b|opening balance\b|closing balance\b|total a pagar\b|m[ií]nimo a pagar\b|pago m[ií]nimo\b|minimum payment\b|amount due\b|payment slip\b|coupon\b|cup[oó]n de pago\b)|\b(?:oferta|opciones?|plan)\s+(?:de\s+)?financiaci[oó]n\b|\b(?:financing|installment)\s+options?\b|\b(?:not a transaction|not a movement|no es un movimiento|no son movimientos|no son transacciones)\b|\bpago\s+m(?:[ií]|\s)nimo\b/i;
const dateKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const fileError=reason=>({ok:false,reason,reason_es:({ 'no-such-file':'No encuentro ese archivo adjunto.','unsupported-format':'El formato del archivo no está soportado.','unreadable':'No pude leer el archivo; puede estar dañado o vacío.','empty-statement':'El archivo no contiene filas o movimientos.'})[reason]||'No pude procesar este archivo.'});
function terminalFailure(fileId,result){
  if(!['unreadable','empty-statement'].includes(result?.reason))return result;
  const failure={...result,file_id:String(fileId||''),terminal:true,read_state:'terminal-error',already_diagnosed:false};
  if(fileId)terminalDiagnostics.set(String(fileId),failure);
  return failure;
}
async function sha(bytes){
  try { const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join(''); }
  catch { return ''; }
}
function hasUnclosedQuote(text){
  let quoted=false;
  for(let i=0;i<text.length;i++){
    if(text[i]!=='"')continue;
    if(quoted&&text[i+1]==='"'){i++;continue;}
    quoted=!quoted;
  }
  return quoted;
}
function rawTextGrid(text){
  const lines=String(text||'').replace(/^\uFEFF/,'').split(/\r?\n/).filter(line=>line.trim());
  const delimiters=[',','\t',';','|'],delimiter=delimiters.map(value=>({value,count:Math.max(0,...lines.slice(0,10).map(line=>line.split(value).length-1))})).sort((a,b)=>b.count-a.count)[0];
  const rows=lines.map(line=>delimiter?.count?line.split(delimiter.value):[line]);
  return {rows,ncol:Math.max(0,...rows.map(row=>row.length))};
}
async function decoded(fileId){
  const requested=String(fileId||'');if(terminalDiagnostics.has(requested))return {...terminalDiagnostics.get(requested),already_diagnosed:true};if(cache.has(requested))return {ok:true,...cache.get(requested)};
  const resolved=resolveFileId(fileId);if(!resolved.ok)return resolved;
  if(terminalDiagnostics.has(resolved.file_id))return {...terminalDiagnostics.get(resolved.file_id),already_diagnosed:true};
  if(cache.has(resolved.file_id))return {ok:true,...cache.get(resolved.file_id)};
  const file=take(resolved.file_id);if(!file.ok)return file;
  if(!new Set(['csv','tsv','txt','xlsx','xls','ods','pdf','jpg','jpeg','png']).has(String(file.ext||'').toLowerCase().replace(/^\./,'')))return fileError('unsupported-format');
  const digest=await sha(file.bytes);if(!digest)return terminalFailure(resolved.file_id,fileError('unreadable'));
  let source;
  try {
    source=file.text!==undefined
      ? {ok:true,file_id:resolved.file_id,name:file.name,kind:file.ext,pages:1,lines:[],bytes:file.bytes}
      : await documentSource(resolved.file_id);
  } catch { return terminalFailure(resolved.file_id,fileError('unreadable')); }
  if(!source.ok)return source.reason==='unsupported-format'?fileError('unsupported-format'):terminalFailure(resolved.file_id,fileError('unreadable'));
  const kind=source.kind;
  let sheets=[];
  if(file.text!==undefined){
    if(!String(file.text).trim())sheets=[{name:'text',rows:[],ncol:0}];
    else if(hasUnclosedQuote(file.text))return terminalFailure(resolved.file_id,fileError('unreadable'));
    else {
      let grid;
      try{grid=parseDelimited(file.text);}
      catch(error){if(!/No encontré filas de datos/i.test(String(error?.message||error)))return terminalFailure(resolved.file_id,fileError('unreadable'));grid=rawTextGrid(file.text);}
      sheets=[{name:'text',rows:grid.rows,ncol:grid.ncol}];
    }
  }
  else if(['xlsx','xls','ods'].includes(file.ext)){
    const book=await workbook(file.bytes);if(!book.ok)return book.reason==='unsupported-format'?fileError('unsupported-format'):terminalFailure(resolved.file_id,fileError('unreadable'));sheets=book.sheets;
  }
  const tableCandidates=sheets.map(sheet=>{
    try{
      const grid={rows:sheet.rows,ncol:sheet.ncol||Math.max(0,...sheet.rows.map(row=>row.length))};
      const profile=profileTable(grid),parsed=applyMapping(sheet.rows,profile,{acct:file.name});
      const headers=profile.headerIndex>=0?sheet.rows[profile.headerIndex].map(String):[];
      const amountHeader=headers[profile.map.amount]||'';
      const hasPosted=headers.some(value=>/(?:posted|contabiliz|procesad|charged)/i.test(value));
      const ambiguousMoney=/original|origen/i.test(amountHeader)&&hasPosted;
      return {profile,byRow:new Map(ambiguousMoney?[]:parsed.map(row=>[Number(row.sourceRow),row]))};
    }catch(error){return {profile:null,byRow:new Map(),error:String(error?.message||error)};}
  });
  const item={file_id:resolved.file_id,name:file.name,kind,digest,source:{...source,bytes:undefined},sheets,tableCandidates};
  if(kind==='pdf')item.pdfCandidates=pdfCandidatesWithPdfni(source,source.pdfniTables);
  cache.set(resolved.file_id,item);
  return {ok:true,...item};
}
function ref(digest,location,occurrence=1){return `${digest}:${location}:${occurrence}`;}
function sourceRows(item){
  if(item.sheets.length)return item.sheets.flatMap((sheet,s)=>sheet.rows.map((cells,r)=>({location:{sheet:s+1,row:r+1},sheet:sheet.name,rawCells:cells,ref:ref(item.digest,`s${s+1}r${r+1}`)})));
  return item.source.lines.map(line=>({location:{page:line.page,row:Number(String(line.id).split('-l')[1])||1},y:line.y,text:line.text,cells:line.cells,ref:ref(item.digest,`p${line.page}l${Number(String(line.id).split('-l')[1])||1}`)}));
}
function suggestions(rows){
  const tests={date:/date|fecha/i,description:/desc|concept|detalle|merchant|comercio/i,amount:/amount|importe|monto/i,debit:/debit|d[eé]bito/i,credit:/credit|cr[eé]dito/i,currency:/currency|moneda|divisa/i,account:/account|cuenta|tarjeta|producto|product/i};
  let winner=null,winnerScore=0;
  for(const row of rows.slice(0,20)){
    if(!row.rawCells?.length)continue;
    const words=row.rawCells.map(x=>String(x||'').trim());
    const score=Object.values(tests).filter(re=>words.some(x=>re.test(x))).length;
    if(score>winnerScore){winner=row;winnerScore=score;}
  }
  const headers=winner?.rawCells||[];
  const columns=Object.fromEntries(Object.entries(tests).map(([name,re])=>[name,headers.findIndex(x=>re.test(String(x||'')))]));
  return {header_row:winnerScore>=2?winner.location.row:null,columns:winnerScore>=2?columns:Object.fromEntries(Object.keys(tests).map(name=>[name,-1]))};
}
function markPage(map,id,value){if(!map.has(id))map.set(id,new Set());map.get(id).add(value);}
function reviewed(item){
  const total=item.source.pages||item.sheets.length||1, set=covered.get(item.file_id)||new Set();
  const done=[...set].map(Number).filter(Number.isInteger),pending=Array.from({length:total},(_,i)=>i+1).filter(n=>!set.has(String(n)));
  return {total,done,pending};
}
function visualPageCountStatus(item){
  const pages=[...(visionPages.get(item.file_id)||new Set())].filter(page=>Number.isInteger(page)&&page>=1&&page<=(item.source.pages||1)).sort((a,b)=>a-b);
  const expected=pageMovementCounts.get(item.file_id)||new Map();
  const prefix=`${item.file_id}:${item.digest}:`;
  const refsByPage=new Map(pages.map(page=>[page,new Set()]));
  for(const row of TX.txns){
    const ref=String(row.sourceRef||'');
    if(!ref.startsWith(prefix))continue;
    const [pagePart]=ref.slice(prefix.length).split(':');
    const page=Number(pagePart);
    if(refsByPage.has(page))refsByPage.get(page).add(ref);
  }
  const missingPageCounts=pages.filter(page=>!expected.has(page));
  const underfilledPages=[],overfilledPages=[];
  for(const page of pages){
    if(!expected.has(page))continue;
    const expectedCount=expected.get(page),acceptedCount=refsByPage.get(page)?.size||0;
    if(acceptedCount<expectedCount)underfilledPages.push({page,expected:expectedCount,accepted:acceptedCount,missing:expectedCount-acceptedCount});
    else if(acceptedCount>expectedCount)overfilledPages.push({page,expected:expectedCount,accepted:acceptedCount,extra:acceptedCount-expectedCount});
  }
  const complete=missingPageCounts.length===0&&underfilledPages.length===0&&overfilledPages.length===0;
  const message=[];
  if(missingPageCounts.length)message.push(`Indicá el recuento visual de movimientos para las páginas ${missingPageCounts.join(', ')} en page_counts; usá 0 si una página no tiene movimientos.`);
  if(underfilledPages.length)message.push(underfilledPages.map(entry=>`página ${entry.page}: ${entry.accepted}/${entry.expected}; faltan ${entry.missing} movimientos`).join('; ')+'. Agregá sólo las filas faltantes con referencias de origen nuevas; las ya aceptadas permanecen cargadas.');
  if(overfilledPages.length)message.push(overfilledPages.map(entry=>`página ${entry.page}: hay ${entry.accepted} referencias únicas y declaraste ${entry.expected}`).join('; ')+'. Revisá el recuento visual o las referencias de fila/ocurrencia antes de completar.');
  return {pages,expected_by_page:Object.fromEntries(pages.filter(page=>expected.has(page)).map(page=>[page,expected.get(page)])),accepted_by_page:Object.fromEntries(pages.map(page=>[page,refsByPage.get(page)?.size||0])),missing_page_counts:missingPageCounts,underfilled_pages:underfilledPages,overfilled_pages:overfilledPages,complete,message_es:message.join(' ')};
}
function updatePageMovementCounts(item,value){
  const counts=Array.isArray(value)?value:[];
  const prior=pageMovementCounts.get(item.file_id)||new Map(),review=reviewed(item),reviewedPages=new Set(review.done);
  const next=new Map(prior),invalid=[],seen=new Set();
  for(const [index,entry] of counts.entries()){
    const page=Number(entry?.page),count=Number(entry?.movement_count);
    let reason='';
    if(!Number.isInteger(page)||page<1||page>(item.source.pages||1))reason='página inválida';
    else if(!Number.isInteger(count)||count<0)reason='movement_count debe ser un entero igual o mayor que 0';
    else if(seen.has(page))reason='recuento duplicado para la página';
    else if(!reviewedPages.has(page))reason='página todavía no inspeccionada';
    if(reason){invalid.push({index,page:Number.isInteger(page)?page:null,reason});continue;}
    seen.add(page);next.set(page,count);
  }
  if(next.size)pageMovementCounts.set(item.file_id,next);
  return {invalid};
}
function deterministicSourceLocations(item){
  const locations=[];
  if(item.sheets?.length){
    for(let sheet=0;sheet<item.tableCandidates.length;sheet++)for(const [row,candidate] of item.tableCandidates[sheet]?.byRow||[])if(!excludedMovementCandidate(candidate))locations.push({page:sheet+1,row:Number(row),occurrence:1});
  }else if(item.kind==='pdf'){
    for(const [key,candidate] of item.pdfCandidates?.entries()||[]){
      if(String(key).split(':').length!==3||excludedMovementCandidate(candidate))continue;
      locations.push({page:Number(candidate.source.page),row:Number(candidate.source.row),occurrence:Number(candidate.source.occurrence)||1});
    }
  }
  const unique=new Map(locations.map(location=>[`${location.page}:${location.row}:${location.occurrence}`,location]));
  return [...unique.values()].sort((a,b)=>a.page-b.page||a.row-b.row||a.occurrence-b.occurrence);
}
function sourceLocationLabel(item,location){
  return item.sheets?.length?{sheet:location.page,row:location.row,occurrence:location.occurrence}:{page:location.page,row:location.row,occurrence:location.occurrence};
}
function excludedMovementCandidate(candidate){return NON_MOVEMENT_DESC.test(String(candidate?.desc||candidate?.description||'').trim());}
function omittedSourceLocations(item){
  const prefix=`${item.file_id}:${item.digest}:`,imported=new Set(TX.txns.filter(row=>String(row.sourceRef||'').startsWith(prefix)).map(row=>String(row.sourceRef).slice(prefix.length)));
  return deterministicSourceLocations(item).filter(location=>!imported.has(`${location.page}:${location.row}:${location.occurrence}`)).map(location=>sourceLocationLabel(item,location));
}
export async function inspectSource(args={}){
  const id=String(args.file_id||'');if(!id)return fileError('no-such-file');
  const item=await decoded(id);if(!item.ok)return item;
  if(receipts.get(item.file_id)?.complete||item.complete===true)return {ok:true,file_id:item.file_id,name:item.name,read_state:'complete',complete:true,already_complete:true,reason:'already-complete',reason_es:'Este archivo ya está completo; seguí con los demás adjuntos.',manifest:{file_id:item.file_id,name:item.name,sha256:item.digest,format:item.kind,read_state:'complete'},source_rows:[],imagePages:[],_images:[],coverage:reviewed(item)};
  const rows=sourceRows(item),cov=reviewed(item),kind=item.kind;
  if(['png','jpg','jpeg','pdf'].includes(kind)||kind==='image'){
    const page=Number(args.page||1);if(!Number.isInteger(page)||page<1||page>(item.source.pages||1))return {...fileError('page-not-found'),file_id:item.file_id,pages:item.source.pages,reason_es:`La página ${page} no existe: este archivo tiene ${item.source.pages} ${item.source.pages===1?'página':'páginas'}. Pedí una página entre 1 y ${item.source.pages}, o llamá import_statement con este file_id y sin movimientos para que el motor lo lea completo.`};
    const rangeKey=`${item.file_id}:page:${page}`;
    if(cov.done.includes(page)&&args.retry!==true){const prior=readResults.get(rangeKey);return prior?{...prior,_images:[],imagePages:[],already_read:true,read_state:'already-read',reason:'already-read',reason_es:'Esta página ya fue leída y sus imágenes no se vuelven a adjuntar. Usá retry:true sólo para corregir filas rechazadas.',coverage:reviewed(item)}:{ok:false,reason:'already-read',file_id:item.file_id,page,reason_es:'Esta página ya fue leída en este lote. Usá retry:true sólo para corregir filas rechazadas.'};}
    const nativePdfPage=kind==='pdf'&&item.pdfCandidates?.size&&[...item.pdfCandidates.values()].some(candidate=>candidate.source?.page===page);
    const inspected=nativePdfPage?{ok:true,_images:[]}:await inspectDocument({kind:'document',file_id:item.file_id,view:'image',page,offset:0,limit:100});
    if(!inspected.ok)return terminalFailure(item.file_id,fileError('unreadable'));markPage(covered,item.file_id,String(page));
    if(kind!=='pdf'||!nativePdfPage)markPage(visionPages,item.file_id,Number(page));
    const pageRows=rows.filter(r=>r.location.page===page).map(row=>{
      const candidates=[...item.pdfCandidates?.entries()||[]].filter(([key,candidate])=>key.startsWith(`${page}:${row.location.row}:`)&&!excludedMovementCandidate(candidate)).map(([,candidate])=>candidate).sort((a,b)=>a.source.occurrence-b.source);
      return {...row,movement_candidate:candidates[0],movement_candidates:candidates};
    });
    const engineReadable=Boolean(item.pdfCandidates?.size);
    const result={ok:true,file_id:item.file_id,name:item.name,manifest:{file_id:item.file_id,name:item.name,sha256:item.digest,format:kind,pages:item.source.pages,extraction_method:kind?(item.pdfCandidates?.method||'vision-fallback'):'vision',method_selection_reason:nativePdfPage?'born-digital table geometry found; exact values remain PDF.js text, no image needed':item.pdfCandidates?.size?'native-text geometry found a confident column header; source values remain PDF.js text':'no confident native-text table; use Vision transcription',read_state:'read',available_range:{start:1,end:item.source.pages},currency_hints:[],account_hints:[]},page,imagePages:nativePdfPage?[]:[page],source_rows:pageRows,_images:inspected._images,read_state:'read',engine_readable:engineReadable,next:engineReadable?'El motor ya reconoció la tabla de este PDF. Llamá import_statement con este file_id y sin movimientos: lee el documento completo y verifica sus totales impresos. No hace falta transcribir página por página.':'',coverage:reviewed(item)};
    readResults.set(rangeKey,result);return result;
  }
  const sheet=Number(args.sheet||args.page||1),limit=Math.min(300,Math.max(1,Number(args.limit)||300)),offset=Math.max(0,Number(args.offset)||0);
  if(!Number.isInteger(sheet)||sheet<1||sheet>item.sheets.length)return {...fileError('page-not-found'),file_id:item.file_id,sheets:item.sheets.length,reason_es:`La hoja ${sheet} no existe: este archivo tiene ${item.sheets.length} ${item.sheets.length===1?'hoja':'hojas'}. Pedí una hoja entre 1 y ${item.sheets.length}, o llamá import_statement con este file_id y sin movimientos para que el motor lo lea completo.`};
  const rangeKey=`${item.file_id}:${sheet}:${offset}:${limit}`;
  if(readRanges.get(item.file_id)?.has(rangeKey)&&args.retry!==true){const prior=readResults.get(rangeKey);return prior?{...prior,coverage:reviewed(item)}:{ok:false,reason:'already-read',file_id:item.file_id,sheet,offset,reason_es:'Este lote ya fue leído. Usá retry:true sólo para corregir filas rechazadas.'};}
  if(!readRanges.has(item.file_id))readRanges.set(item.file_id,new Set());readRanges.get(item.file_id).add(rangeKey);
  const selected=rows.filter(r=>r.location.sheet===sheet);
  if(!selected.length){
    markPage(covered,item.file_id,String(sheet));
    const result={ok:true,file_id:item.file_id,name:item.name,terminal:true,empty:true,reason:'empty-statement',read_state:'terminal-empty',manifest:{file_id:item.file_id,name:item.name,sha256:item.digest,format:kind,pages:item.sheets.length,sheets:item.sheets.map(s=>s.name),read_state:'terminal-empty',available_range:{start:1,end:0},currency_hints:[],account_hints:[]},sheet,sheet_name:item.sheets[sheet-1].name,headers:[],preamble:[],rows:[],offset,next:null,suggested_map:{header_row:null,columns:{}},parsed_movement_rows:0,coverage:reviewed(item)};
    readResults.set(rangeKey,result);return result;
  }
  const nextOffset=offset+limit<selected.length?offset+limit:null;
  if(nextOffset===null&&!cov.done.includes(sheet))markPage(covered,item.file_id,String(sheet));
  const map=suggestions(selected),headerIndex=selected.findIndex(r=>r.location.row===map.header_row);
  const currencyHints=[...new Set(selected.flatMap(r=>(r.rawCells||[]).flatMap(c=>String(c).match(/\b[A-Z]{3}\b/g)||[])))];
  const accountIndex=map.columns.account,accountHints=accountIndex>=0?Array.from(new Set(selected.slice(Math.max(0,headerIndex+1)).map(r=>String(r.rawCells?.[accountIndex]||'').trim()).filter(Boolean))).slice(0,20):[];
  const visible=selected.slice(offset,offset+limit).map(sourceRow=>{
    const parsed=item.tableCandidates?.[sheet-1]?.byRow.get(sourceRow.location.row);
    if(!parsed||excludedMovementCandidate(parsed))return sourceRow;
    const account=accountIndex>=0?String(sourceRow.rawCells?.[accountIndex]||'').trim():String(parsed.acct||'').trim();
    return {...sourceRow,movement_candidate:{date:dateKey(parsed.date),description:String(parsed.desc||'').trim(),amount:parsed.amt,currency:String(parsed.cur||'').trim(),account,source:{sheet,row:sourceRow.location.row,occurrence:1}}};
  });
  const candidateCount=[...(item.tableCandidates?.[sheet-1]?.byRow.values()||[])].filter(candidate=>!excludedMovementCandidate(candidate)).length;
  const hasDataRows=map.header_row!==null&&selected.some(r=>r.location.row>map.header_row&&(r.rawCells||[]).some(v=>String(v||'').trim()));
  const terminalEmpty=map.header_row!==null&&!hasDataRows;
  const result={ok:true,file_id:item.file_id,name:item.name,...(terminalEmpty?{terminal:true,empty:true,reason:'empty-statement',read_state:'terminal-empty'}:{}),engine_readable:true,engine_next:terminalEmpty?'':`El motor lee esta planilla completa. Llamá import_statement con este file_id y sin movimientos: carga todas las filas y verifica la suma contra el total impreso si existe.`,manifest:{file_id:item.file_id,name:item.name,sha256:item.digest,format:kind,pages:item.sheets.length,sheets:item.sheets.map(s=>s.name),read_state:terminalEmpty?'terminal-empty':nextOffset===null?'read':'partial',available_range:{start:1,end:selected.length},currency_hints:currencyHints,account_hints:accountHints},sheet,sheet_name:item.sheets[sheet-1].name,headers:headerIndex>=0?selected[headerIndex].rawCells:[],preamble:map.header_row?selected.filter(r=>r.location.row<map.header_row):selected.slice(0,1),rows:visible,offset,next:nextOffset,suggested_map:map,parsed_movement_rows:candidateCount,table_parse_error:item.tableCandidates?.[sheet-1]?.error||undefined,coverage:reviewed(item)};
  readResults.set(rangeKey,result);return result;
}
export async function inspectBatch(args={}){
  const requests=Array.isArray(args.sources)?args.sources:[];
  if(!requests.length||requests.length>6)return {ok:false,reason:'bad-batch-size',reason_es:'Indicá entre 1 y 6 archivos o páginas por lote.'};
  const results=await Promise.all(requests.map(source=>inspectSource({...source,kind:'file'})));
  const images=[];
  const evidence=results.map((result,index)=>{
    result={...result,file_id:result?.file_id||requests[index].file_id,page:result?.page||requests[index].page,sheet:result?.sheet||requests[index].sheet,offset:result?.offset??requests[index].offset,limit:result?.limit||requests[index].limit};
    if(!result?._images)return result;
    const start=images.length;images.push(...result._images);const { _images,...rest}=result;
    return {...rest,image_indexes:Array.from({length:_images.length},(_,i)=>start+i+1)};
  });
  return {ok:true,results:evidence,image_count:images.length,_images:images};
}
export function refresh(){reindex();setAnalysis(analyse(TX.days,TX.cur,TX.range));setRecurrences(recurrences());syncCur();syncPeriod();renderIntake();go(TX.view,{from:'ledger-update'});return save();}
function validDate(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;const d=new Date(`${value}T00:00:00`);return Number.isFinite(d.getTime())&&dateKey(d)===value?d:null;}
function usefulCategory(value){const category=String(value||'').trim();return !!category&&!/^\d+$/.test(category)&&! /^(?:otros?(?:\s|$)|otras?(?:\s|$)|other(?:\s|$)|misc(?:ellaneous)?(?:\s|$)|sin categor[ií]a(?:\s|$))/i.test(category);}
function usefulAccount(value){const account=String(value||'').trim();return !!account&&!/^(?:extracto|cuenta (?:no identificada|desconocida)|unknown account)$/i.test(account);}
const moneyES=value=>new Intl.NumberFormat('es-UY',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value)||0);
function submittedTotals(args){
  const list=Array.isArray(args.printed_totals)?args.printed_totals:[];
  return list.map(entry=>({currency:String(entry?.currency||'').trim().toUpperCase(),amount:Number(entry?.amount)})).filter(entry=>/^[A-Z]{3}$/.test(entry.currency)&&Number.isFinite(entry.amount));
}
function submittedExplanations(args){
  const list=Array.isArray(args.explanations)?args.explanations:[];
  return list.map(entry=>({currency:String(entry?.currency||'').trim().toUpperCase(),amount:Number(entry?.amount),reason:String(entry?.reason||'').trim()})).filter(entry=>/^[A-Z]{3}$/.test(entry.currency)&&Number.isFinite(entry.amount)&&entry.reason);
}
/** Los totales impresos que el motor leyó del documento, en el marco del libro. */
function engineTotals(item){
  const totals=item?.pdfCandidates?.totals;
  if(!Array.isArray(totals)||!totals.length)return [];
  const flip=item?.pdfCandidates?.profile?.flip===true;
  const byCurrency=new Map();
  for(const total of totals){
    const currency=String(total.currency||'').toUpperCase();
    const amount=Number(total.amount);
    if(!/^[A-Z]{3}$/.test(currency)||!Number.isFinite(amount))continue;
    byCurrency.set(currency,cents((byCurrency.get(currency)||0)+(flip?-amount:amount)));
  }
  return [...byCurrency].map(([currency,amount])=>({currency,amount}));
}
/* El total impreso efectivo: el del documento manda. Lo que envía el modelo
   sólo se acepta si coincide, así no puede inyectar una suma propia. */
function effectivePrinted(item,submitted){
  const engine=engineTotals(item);
  const mismatch=engine.length&&submitted.length
    ? engine.filter(entry=>!submitted.some(other=>other.currency===entry.currency&&cents(other.amount)===cents(entry.amount)))
        .concat(submitted.filter(entry=>!engine.some(other=>other.currency===entry.currency&&cents(other.amount)===cents(entry.amount))))
    : [];
  return {printed:engine.length?engine:submitted,mismatch};
}
function ledgerSums(rows){
  const byCurrency=new Map();
  for(const row of rows){
    const currency=String(row.cur||'').toUpperCase();
    const amount=Number(row.amt);
    if(!/^[A-Z]{3}$/.test(currency)||!Number.isFinite(amount))continue;
    const entry=byCurrency.get(currency)||{currency,count:0,net:0};
    entry.count+=1;entry.net=cents(entry.net+amount);
    byCurrency.set(currency,entry);
  }
  return [...byCurrency.values()];
}
/** Diferencia declarada por el perfil, validada contra un número impreso. */
function engineExplanations(item,expected,sums){
  const numbers=new Set((item?.pdfCandidates?.header_numbers||[]).map(amount=>cents(amount)));
  const specs=item?.pdfCandidates?.differences||[];
  if(!numbers.size||!specs.length)return [];
  const out=[];
  for(const spec of specs){
    const currency=String(spec.currency||'').toUpperCase();
    const total=(expected||[]).find(entry=>String(entry.currency||'').toUpperCase()===currency);
    if(!total)continue;
    const sum=(sums||[]).find(entry=>entry.currency===currency);
    const difference=cents((sum?sum.net:0)-Number(total.amount));
    if(!difference||!numbers.has(Math.abs(difference)))continue;
    out.push({currency,amount:difference,reason:String(spec.reason||'')});
  }
  return out;
}
function candidateFor(item,page,row,occurrence){
  return item.sheets.length
    ? item.tableCandidates?.[page-1]?.byRow.get(row)
    : item.pdfCandidates?.get(`${page}:${row}:${occurrence}`)||item.pdfCandidates?.get(`${page}:${row}`)||null;
}
/* Una sola resolución de fila para calcular y para escribir. Si las dos
   resolvieran distinto, el recibo no coincidiría y la escritura se rechaza. */
function resolveRow(item,r,index){
  const loc=r?.source||{};const visualSource=['pdf','jpg','jpeg','png','image'].includes(String(item.kind||'').toLowerCase());
  const page=Number(visualSource?loc.page:(loc.page||loc.sheet||1)),row=Number(loc.row||0),occ=Math.max(1,Number(loc.occurrence)||1);
  const category=String(r?.category||'').trim();
  const sourceCandidate=candidateFor(item,page,row,occ);
  const excludedSummaryRow=excludedMovementCandidate(sourceCandidate);
  const parsed=sourceCandidate;
  const sourceRowsForSheet=item.sheets[page-1]?.rows||[];
  const accountIndex=item.sheets.length?suggestions(sourceRowsForSheet.map((cells,rowIndex)=>({location:{row:rowIndex+1},rawCells:cells}))).columns.account:-1;
  const explicitAccountColumn=item.sheets.length?(accountIndex>=0||item.tableCandidates?.[page-1]?.profile?.map?.acct!==undefined):!!parsed?.accountExplicit;
  const tableCandidate=item.sheets.length||item.kind==='pdf'?parsed:null;
  const dateValue=tableCandidate?(tableCandidate.date instanceof Date?dateKey(tableCandidate.date):tableCandidate.date):r?.date;
  let amountValue=tableCandidate?(tableCandidate.amt??tableCandidate.amount):r?.amount;
  /* Un diseño que imprime los consumos en positivo: el importe del libro es el
     opuesto del impreso, y la fuente ya lo declara. */
  const flip=item.pdfCandidates?.profile?.flip===true;
  if(flip&&tableCandidate)amountValue=-Number(amountValue);
  const requiresDirection=!flip&&(Boolean(tableCandidate?.directionRequired)||(visualSource&&!tableCandidate));
  if(requiresDirection){
    const direction=String(r?.direction||'').toLowerCase();
    amountValue=direction==='debit'?-Math.abs(Number(amountValue)):direction==='credit'?Math.abs(Number(amountValue)):NaN;
  }
  const currencyValue=tableCandidate?(tableCandidate.cur??tableCandidate.currency):r?.currency;
  const parsedAccount=tableCandidate?(tableCandidate.acct??tableCandidate.account):'';
  const accountValue=tableCandidate?(explicitAccountColumn?(item.sheets.length?(accountIndex>=0?String(sourceRowsForSheet[row-1]?.[accountIndex]||'').trim():parsedAccount):parsedAccount):(usefulAccount(parsedAccount)?parsedAccount:r?.account)):r?.account;
  const descriptionValue=tableCandidate?(tableCandidate.desc??tableCandidate.description):r?.description;
  const date=validDate(String(dateValue||'')),amount=Number(amountValue),currency=String(currencyValue||'').trim().toUpperCase(),account=String(accountValue||'').trim(),description=String(descriptionValue||'').trim();
  let issue='';if(!date)issue='fecha inválida';else if(!Number.isFinite(amount))issue=requiresDirection?'sentido débito/crédito requerido':'importe inválido';else if(!/^[A-Z]{3}$/.test(currency))issue='moneda explícita inválida';else if(!usefulAccount(account))issue='cuenta legible requerida';else if(!description)issue='descripción requerida';else if(visualSource&&!Number.isInteger(Number(loc.page)))issue='página de origen requerida para PDF o imagen';else if(!Number.isInteger(page)||page<1||!Number.isInteger(row)||row<1)issue='ubicación de origen inválida';
  if(!issue&&excludedSummaryRow)issue='fila de resumen no importable';
  else if(!issue&&item.sheets.length&&!tableCandidate)issue='fila sin perfil de movimiento inequívoco';
  if(!issue&&item.sheets.length){
    if(page>item.sheets.length||row>item.sheets[page-1].rows.length)issue='ubicación fuera de la fuente';
    else {
      const ranges=readRanges.get(item.file_id)||new Set();
      const rowWasRead=[...ranges].some(key=>{const [,sheet,offset,limit]=key.split(':');const start=Number(offset),count=Number(limit);return Number(sheet)===page&&row-1>=start&&row-1<start+count;});
      if(!rowWasRead)issue='fila de origen no inspeccionada';
    }
  }
  if(!issue&&!item.sheets.length){
    if(page>(Number(item.source?.pages)||0))issue='página fuera de la fuente';
    else if(!(covered.get(item.file_id)||new Set()).has(String(page)))issue='página de origen no inspeccionada';
  }
  if(issue){
    const sourceAvailable=item.sheets.length
      ? [...(readRanges.get(item.file_id)||new Set())].some(key=>{const [,readSheet,offset,limit]=key.split(':');const start=Number(offset),count=Number(limit);return Number(readSheet)===page&&row-1>=start&&row-1<start+count;})
      : (covered.get(item.file_id)||new Set()).has(String(page));
    return {ok:false,index,source:{page,row,occurrence:occ},source_available:sourceAvailable,reason:issue};
  }
  const location=`${item.file_id}:${item.digest}:${page}:${row}:${occ}`;
  const sourceRefs=[{file_id:item.file_id,file_name:item.name,source_sha256:item.digest,line_id:item.sheets?.length?`s${page}r${row}`:`p${page}l${row}`,page:item.sheets?.length?undefined:page,sheet:item.sheets?.length?page:undefined,row,occurrence:occ,related_rows:parsed?.source?.related_rows}];
  const notes=String(r?.notes||'').trim();
  return {ok:true,index,page,row,occurrence:occ,location,sourceRefs,fields:{date,desc:description,cat:category,acct:account,cur:currency,amt:amount,notes:notes||undefined}};
}
function batchRowsOf(resolved){
  return resolved.map(outcome=>({date:dateKey(outcome.fields.date),description:outcome.fields.desc,amount:outcome.fields.amt,currency:outcome.fields.cur,location:outcome.location}));
}
function batchTotalsOf(resolved){
  const byCurrency=new Map();
  for(const outcome of resolved){
    const entry=byCurrency.get(outcome.fields.cur)||{currency:outcome.fields.cur,count:0,net:0};
    entry.count+=1;entry.net=cents(entry.net+outcome.fields.amt);
    byCurrency.set(outcome.fields.cur,entry);
  }
  return [...byCurrency.values()].sort((a,b)=>a.currency.localeCompare(b.currency));
}
/**
 * Lo que el motor sabe de un archivo antes de decidir la ruta: formato,
 * filas de geometría, totales impresos y perfil. No escribe nada.
 */
export async function filePlan(args={}){
  const id=String(args.file_id||'');if(!id)return fileError('no-such-file');
  const item=await decoded(id);if(!item.ok)return item;
  const rows=deterministicSourceLocations(item);
  const sheetCount=item.sheets?.length||0;
  const pages=sheetCount?sheetCount:(Number(item.source?.pages)||1);
  const candidates=sheetCount?(item.tableCandidates||[]).reduce((total,sheet)=>total+(sheet.byRow?.size||0),0):(item.pdfCandidates?.size||0);
  const totals=(item.pdfCandidates?.totals||[]).map(total=>({currency:String(total.currency||'').toUpperCase(),amount:Number(total.amount),label:total.label}));
  return {ok:true,file_id:item.file_id,name:item.name,kind:String(item.kind||'').toLowerCase(),digest:item.digest,sheets:sheetCount,sheet_names:(item.sheets||[]).map(sheet=>sheet.name),pages,rows:rows.length,candidates,
    text_layer:sheetCount>0||candidates>0,method:item.pdfCandidates?.method||(sheetCount?'sheet-js':'vision'),
    profile:item.pdfCandidates?.profile||null,totals,totals_labels:totals.map(total=>`${total.currency} ${moneyES(total.amount)}`),
    header_numbers:item.pdfCandidates?.header_numbers||[],explanations:(item.pdfCandidates?.differences||[]).map(spec=>spec.currency),
    complete:Boolean(receipts.get(item.file_id)?.complete||item.complete===true),coverage:reviewed(item)};
}
export async function appendMovements(args={},options={}){
  const requested=String(args.file_id||'');
  if(receipts.get(requested)?.complete)return {ok:true,file_id:requested,already_complete:true,accepted:[],accepted_count:0,rejected:[],rejected_count:0,complete:true,reason:'already-complete',reason_es:'Este archivo ya se agregó por completo; no se modificó el libro.'};
  let item=await decoded(requested);
  if(!item.ok&&receipts.has(requested))item={ok:true,...receipts.get(requested)};
  if(!item.ok)return item;
  if(digestReceipts.has(item.digest)||receipts.get(item.file_id)?.complete||item.complete===true)return {ok:true,file_id:item.file_id,already_complete:true,accepted:[],accepted_count:0,rejected:[],rejected_count:0,complete:true,reason:'already-complete',reason_es:'Este archivo ya se agregó por completo; no se modificó el libro.'};
  const records=Array.isArray(args.movements)?args.movements:[];
  if(records.length>500)return {ok:false,reason:'batch-too-large'};
  const hasPageCounts=Array.isArray(args.page_counts)&&args.page_counts.length>0;
  if(records.length===0&&args.complete_file!==true&&!hasPageCounts)return {ok:false,reason:'empty-batch',reason_es:'Este llamado no contiene movimientos ni recuentos nuevos y no marca complete_file. No avancé ni confirmé el archivo. Transcribí las filas de la evidencia más reciente; si ya revisaste todas las páginas y no queda ninguna fila por agregar, enviá movements:[] con complete_file:true.'};
  const resolved=[],rejected=[];
  for(const [index,r] of records.entries()){
    const outcome=resolveRow(item,r,index);
    if(outcome.ok)resolved.push(outcome);else rejected.push(outcome);
  }
  const {printed:expectedTotals,totalsMismatch}=(()=>{const effective=effectivePrinted(item,submittedTotals(args));return {printed:effective.printed,totalsMismatch:effective.mismatch};})();
  const totalsReceipt=await receiptFor(item.file_id,item.digest,batchRowsOf(resolved),expectedTotals);
  /* Un llamado sin filas nuevas no escribe nada: sólo corrige recuentos o
     cierra el archivo, y el recibo no tiene nada que cubrir. */
  if(resolved.length&&(!totalsReceipt||String(args.totals_receipt||'')!==totalsReceipt)){
    return {ok:false,file_id:item.file_id,reason:'totals-receipt-required',reason_es:'Este lote no trae el recibo de compute_totals, o el recibo es de otras filas. No escribí nada. Enviá las mismas filas a compute_totals y volvé con ese totals_receipt exacto.',movement_count:records.length,resolved_count:resolved.length,rejected,rejected_count:rejected.length,accepted_count:0,complete:false};
  }
  /* El extracto de demostración es de mentira: la primera carga verificada lo
     reemplaza. El nombre del archivo pasa a ser la fuente que muestra la app. */
  if(resolved.length){
    if(TX.demo===true)TX.txns=[];
    TX.demo=false;
    TX.source=item.name||TX.source;
    /* El libro queda cargado. Sin esta marca la app sigue creyendo que no hay
       extracto: el diálogo de período contestaba «No pude aplicar ese
       período» y el encabezado seguía diciendo «sin extracto». */
    TX.loaded=true;
  }
  const accepted=[],newRows=[],pendingCategories=[];
  for(const outcome of resolved){
    const {index,location,sourceRefs,fields}=outcome;
    const duplicate=TX.txns.find(t=>t.sourceRef===location);
    if(duplicate){accepted.push({index,id:rowId(duplicate),duplicate:true});continue;}
    if(item.complete){rejected.push({index,source:{page:outcome.page,row:outcome.row,occurrence:outcome.occurrence},source_available:false,reason:'archivo completado y fuente liberada'});continue;}
    const same=TX.txns.filter(t=>t.date?.getTime()===fields.date.getTime()&&t.desc===fields.desc&&t.acct===fields.acct&&t.cur===fields.cur&&t.amt===fields.amt).length;
    const tx={...fields,sourceRef:location,sourceOccurrence:same?same+1:outcome.occurrence,sourceRow:outcome.row,sourceRefs};
    if(!tx.notes)delete tx.notes;
    TX.txns.push(tx);const id=rowId(tx);accepted.push({index,id});newRows.push(tx);
    /* El camino del motor no inventa categorías: deja la fila marcada para
       que la persona la revise, y el archivo puede cerrar igual. */
    if(!options.categories_pending&&!usefulCategory(fields.cat))pendingCategories.push(id);
  }
  if(newRows.length)await refresh();
  const pageCountUpdate=updatePageMovementCounts(item,args.page_counts);
  const pageCountStatus=visualPageCountStatus(item);
  const cov=reviewed(item),omitted=omittedSourceLocations(item);
  const coverageComplete=args.complete_file===true&&cov.pending.length===0&&omitted.length===0;
  const unresolvedCategoryIds=options.categories_pending?[]:TX.txns.filter(t=>String(t.sourceRef||'').startsWith(`${item.file_id}:${item.digest}:`)&&!usefulCategory(t.cat)).map(rowId);
  const allPendingCategories=[...new Set([...pendingCategories,...unresolvedCategoryIds])];
  /* La compuerta: lo que está escrito en el libro tiene que sumar el total
     impreso, o cada diferencia tiene que estar declarada y validada. */
  const fileSums=ledgerSums(TX.txns.filter(t=>String(t.sourceRef||'').startsWith(`${item.file_id}:${item.digest}:`)));
  const reconciliation=compareTotals(fileSums,expectedTotals,[...submittedExplanations(args),...engineExplanations(item,expectedTotals,fileSums)]);
  const reconciliationMode=expectedTotals.length?'totals':'coverage';
  const reconciliationReady=reconciliationMode==='coverage'||(reconciliation.balanced&&!totalsMismatch.length);
  const reconciliationMessage=!coverageComplete?'':totalsMismatch.length
    ? `Las sumas impresas que enviaste no coinciden con las del documento (${totalsMismatch.map(entry=>`${entry.currency} ${moneyES(entry.amount)}`).join(', ')}). Volvé a leer el total impreso.`
    : !reconciliation.balanced
      ? `El archivo no cierra: ${reconciliation.message_es} Corregí las filas o declarí la diferencia con su motivo y su importe.`
      : '';
  const completeFile=coverageComplete&&rejected.length===0&&allPendingCategories.length===0&&pageCountStatus.complete&&pageCountUpdate.invalid.length===0&&reconciliationReady;
  if(coverageComplete&&completeFile){
    receipts.set(item.file_id,{file_id:item.file_id,name:item.name,kind:item.kind,digest:item.digest,complete:true});
    digestReceipts.set(item.digest,{file_id:item.file_id,name:item.name,kind:item.kind,digest:item.digest,complete:true});
    item.complete=true;
    // Keep decoded, byte-free evidence and read receipts so duplicate inspect
    // calls remain answerable after staged bytes are released. This is also
    // what prevents a completed file from making the next attachment vanish.
    forgetFiles(item.file_id);
  }
  const totals={};for(const t of newRows){totals[t.cur]??={currency:t.cur,count:0,net:0};totals[t.cur].count++;totals[t.cur].net=sumMoney([totals[t.cur].net,t.amt]);}
  const invalidPageCountMessage=pageCountUpdate.invalid.length
    ? `No completé el archivo: ${pageCountUpdate.invalid.map(entry=>`página ${entry.page??'?'} (${entry.reason})`).join('; ')}.`
    : '';
  const incompleteMessage=[invalidPageCountMessage,reconciliationMessage,pageCountStatus.message_es,cov.pending.length?`Inspeccioná las páginas pendientes ${cov.pending.join(', ')}.`:'',omitted.length?`Todavía faltan filas de origen ${omitted.slice(0,8).map(loc=>`p${loc.page||loc.sheet}r${loc.row}`).join(', ')}${omitted.length>8?' y otras':''}.`:'',rejected.length?`Hay ${rejected.length} movimiento(s) rechazado(s); corregí sólo esas filas usando sus referencias indicadas.`:'',allPendingCategories.length?`Hay ${allPendingCategories.length} movimiento(s) sin categoría útil.`:''].filter(Boolean).join(' ');
  const reconciliationReport={mode:reconciliationMode,balanced:reconciliation.balanced,ready:reconciliationReady,printed:expectedTotals.map(entry=>({currency:entry.currency,amount:entry.amount,label:entry.label})),computed:fileSums,rows:reconciliation.rows,unexplained:reconciliation.unexplained,header_numbers:item.pdfCandidates?.header_numbers||[],message_es:reconciliation.message_es};
  return {ok:true,file_id:item.file_id,accepted,rejected,accepted_count:accepted.length,rejected_count:rejected.length,row_ids:accepted.map(x=>x.id),new_rows:newRows.map(t=>({id:rowId(t),description:t.desc,category:t.cat,account:t.acct,amount:t.amt,currency:t.cur,sourceRef:t.sourceRef,sourceRefs:t.sourceRefs})),pending_category_ids:allPendingCategories,coverage:{reviewed_pages:cov.done,pending_pages:cov.pending,complete:coverageComplete&&pageCountStatus.complete},page_count_status:pageCountStatus,invalid_page_counts:pageCountUpdate.invalid,omitted_source_locations:omitted,reconciliation:reconciliationReport,complete:completeFile,...(!completeFile&&args.complete_file===true?{reason:reconciliationReady?'incomplete-page-coverage':'unreconciled-totals',reason_es:incompleteMessage||'No marqué el archivo completo. Revisá la cobertura de páginas y los recuentos de movimientos.'}:{}),next:completeFile?'Todas las páginas tienen sus movimientos importados y el recuento visual coincide.':incompleteMessage||undefined,terminal:completeFile&&newRows.length===0&&deterministicSourceLocations(item).length===0,totals:Object.values(totals),ledger_rows:TX.txns.length};
}
/**
 * Calcula el lote sin escribir nada y devuelve el recibo que la escritura
 * exige. El modelo no suma: pide la suma.
 */
export async function computeTotals(args={}){
  const id=String(args.file_id||'');if(!id)return fileError('no-such-file');
  const item=await decoded(id);if(!item.ok)return item;
  const records=Array.isArray(args.movements)?args.movements:[];
  if(!records.length)return {ok:false,reason:'empty-batch',reason_es:'Enviá las filas del lote en movements para calcularlas.'};
  if(records.length>500)return {ok:false,reason:'batch-too-large'};
  const resolved=[],rejected=[];
  for(const [index,r] of records.entries()){
    const outcome=resolveRow(item,r,index);
    if(outcome.ok)resolved.push(outcome);else rejected.push({...outcome,ok:undefined});
  }
  const computed=batchTotalsOf(resolved);
  const {printed:expected,totalsMismatch}=effectivePrinted(item,submittedTotals(args));
  const differences=expected.map(total=>{
    const sum=computed.find(entry=>entry.currency===total.currency);
    return {currency:total.currency,computed:sum?sum.net:0,printed:cents(total.amount),difference:cents((sum?sum.net:0)-cents(total.amount))};
  });
  const explanations=[...submittedExplanations(args),...engineExplanations(item,expected,computed)];
  const review=compareTotals(computed,expected,explanations);
  const totalsReceipt=await receiptFor(item.file_id,item.digest,batchRowsOf(resolved),expected);
  const unresolved=differences.filter(row=>row.difference!==0&&!review.rows.some(entry=>entry.currency===row.currency&&entry.explained));
  const next=rejected.length
    ? `Corregí las ${rejected.length} fila(s) rechazada(s) y volvé a calcular; sin recibo válido no puedo escribir.`
    : unresolved.length
      ? `La diferencia no está declarada (${unresolved.map(row=>`${row.currency} ${moneyES(row.difference)}`).join(', ')}). Corregí las filas o declarí el motivo exacto con su importe; el archivo no se cierra hasta que cierre la suma.`
      : `Enviá import_statement con los mismos movements, printed_totals y totals_receipt:"${totalsReceipt}".`;
  return {ok:true,file_id:item.file_id,name:item.name,document_rows:records.length,resolved_rows:resolved.length,rejected,rejected_count:rejected.length,computed,printed:expected,totals_mismatch:totalsMismatch,differences,explanations,balanced:review.balanced&&!unresolved.length&&!rejected.length,totals_receipt:totalsReceipt,header_numbers:item.pdfCandidates?.header_numbers||[],message_es:review.message_es,next};
}
/**
 * Camino sin modelo: la geometría del texto ya tiene cada fila y cada total.
 * Se escribe el lote completo y la compuerta decide si el archivo cierra.
 */
export async function ingestDeterministic(args={}){
  const id=String(args.file_id||'');if(!id)return fileError('no-such-file');
  const item=await decoded(id);if(!item.ok)return item;
  if(digestReceipts.has(item.digest)||receipts.get(item.file_id)?.complete||item.complete===true)return {ok:true,file_id:item.file_id,already_complete:true,accepted_count:0,rejected_count:0,complete:true,reason:'already-complete',reason_es:'Este archivo ya se agregó por completo; no se modificó el libro.'};
  const locations=deterministicSourceLocations(item);
  if(!locations.length)return {ok:false,file_id:item.file_id,reason:'no-deterministic-rows',reason_es:'La geometría del texto no encontró filas de movimiento; este archivo necesita lectura por visión.'};
  const pages=item.sheets?.length?item.sheets.map((_,index)=>index+1):Array.from({length:item.source.pages||1},(_,index)=>index+1);
  for(const page of pages)markPage(covered,item.file_id,String(page));
  /* El motor leyó la planilla entera con su perfil de columnas: lo declara
     para que cada fila tenga su rango inspeccionado. */
  if(item.sheets?.length){
    const ranges=new Set();
    for(const [index,sheet] of item.sheets.entries())ranges.add(`${item.file_id}:${index+1}:0:${sheet.rows.length}`);
    readRanges.set(item.file_id,ranges);
  }
  const counts=new Map(pages.map(page=>[page,0]));
  for(const location of locations)counts.set(location.page,(counts.get(location.page)||0)+1);
  pageMovementCounts.set(item.file_id,counts);
  if(!item.sheets?.length)for(const page of pages)markPage(visionPages,item.file_id,page);
  /* El motor no inventa el sentido: si un renglon imprime el importe sin signo
     en una columna sin signo, esa fila se rechaza y el archivo queda abierto. */
  const movements=locations.map(location=>({source:location}));
  /* El motor también pasa por la calculadora: no hay camino privilegiado que
     escriba sin el recibo del cálculo. Un archivo grande se escribe por lotes
     de 500 filas, como cualquier otro: el recuento y el cierre van en el último. */
  const CHUNK=500,chunks=[];
  for(let index=0;index<movements.length;index+=CHUNK)chunks.push(movements.slice(index,index+CHUNK));
  let result=null,computed=null;
  for(const [index,chunk] of chunks.entries()){
    const part=await computeTotals({file_id:item.file_id,movements:chunk});
    if(part.ok!==true)return part;
    if(part.rejected_count)return {ok:false,file_id:item.file_id,reason:'rows-rejected',reason_es:`La geometría del texto no pudo resolver ${part.rejected_count} fila(s); no escribí nada. Este archivo necesita visión o un perfil de columnas nuevo.`,rejected:part.rejected};
    if(!part.totals_receipt)return {ok:false,file_id:item.file_id,reason:'receipt-unavailable',reason_es:'No pude emitir el recibo del cálculo; no escribí nada.'};
    const last=index===chunks.length-1;
    computed=part;
    result=await appendMovements({file_id:item.file_id,movements:chunk,printed_totals:part.printed.map(total=>({currency:total.currency,amount:total.amount})),page_counts:last?[...counts].map(([page,movement_count])=>({page,movement_count})):[],complete_file:last,totals_receipt:part.totals_receipt}, {categories_pending:true});
    if(result.ok===false)return result;
  }
  return {...result,deterministic:true,source:'engine-geometry',method:item.pdfCandidates?.method||'table',profile:item.pdfCandidates?.profile||null,computed:{rows:computed.resolved_rows,totals:computed.computed}};
}
export async function categorizeMovements(args={}){
  const assignments=Array.isArray(args.assignments)?args.assignments:[],updated=[],missing=[],rejected=[],expected=new Map();
  for(const group of assignments){const category=String(group?.category||'').trim(),ids=Array.isArray(group?.row_ids)?group.row_ids.map(String):[];
    if(!category||category.length>100){rejected.push({category,reason:'categoría vacía o demasiado larga'});continue;}
    for(const id of ids){const row=TX.txns.find(t=>rowId(t)===id);if(!row){missing.push(id);continue;}row.cat=category;updated.push(id);expected.set(id,category);}
  }
  if(updated.length)await refresh();
  const verified=updated.filter(id=>TX.txns.some(t=>rowId(t)===id&&t.cat===expected.get(id)));
  return {ok:true,updated_ids:verified,updated_row_ids:verified,missing_ids:missing,rejected,updated:verified.length};
}


