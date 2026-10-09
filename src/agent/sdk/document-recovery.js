import { documentSource, viewedPages } from './document-source.js';
import { get, hold, pendingForFile } from './store.js';
import { inferInstitution, parseDate, parseNum } from '../../data/ingest.js';
import { day0, dkey, norm } from '../../format.js';

const ISO_CURRENCY = /^[A-Z]{3}$/;
const amountToken = /(?:\(?\s*-?\s*(?:\d{1,3}(?:[., ]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*-?\s*\)?)/g;

// Keep the digital parser's candidate hint for deciding when a PDF should be
// sent to Vision. It is a hint about extraction quality, never a write gate.
export function candidateLine(line){
  const s=String(line?.text||'');
  if(/\b(?:opening balance|closing balance|saldo inicial|saldo final)\b/i.test(s)) return false;
  const dateRe=/\b(?:\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{1,2}\/\d{1,2})\b/g;
  dateRe.lastIndex=0;
  const dateHits=[...s.matchAll(dateRe)];
  if(!dateHits.length) return false;
  const prefix=s.slice(0,dateHits[0].index);
  if(/\b(?:period|statement period|from|to|per[ií]odo|del|al|issued|emitted|emitido|edit(?:ed|é|e)\s+(?:on|le|el)|address|adresse|opening|ouverture|generated)\b/i.test(prefix)) return false;
  const rest=s.replace(dateRe,' ').replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g,' ');
  amountToken.lastIndex=0;
  let m;
  while((m=amountToken.exec(rest))){
    const n=parseNum(m[0]);
    if(Number.isFinite(n) && n!==0) return true;
  }
  return false;
}

/** @returns {any} */
const err=(reason, message, extra={})=>({ok:false,reason,reason_es:message,...extra});
const fileLabel=name=>String(name||'extracto').replace(/\.[^.]+$/,'');
const genericAccount=/^(?:extracto|cuenta(?: del extracto)?|tarjeta|sin cuenta)$/i;

function validDate(value){
  const text=String(value||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed=parseDate(text);
  if(!parsed || !Number.isFinite(parsed.getTime())) return null;
  return `${parsed.getFullYear()}-${String(parsed.getMonth()+1).padStart(2,'0')}-${String(parsed.getDate()).padStart(2,'0')}`===text ? day0(parsed) : null;
}

function cleanSourceIds(value, source){
  const ids=Array.isArray(value)?value.map(String):[];
  return ids.filter(id=>source.lines.some(line=>line.id===id)||/^p\d+$/.test(id)&&Number(id.slice(1))<=source.pages);
}

function visualReviewRequired(source,page){
  if(source.kind==='image') return true;
  if(source.kind!=='pdf') return false;
  return !source.lines.some(line=>Number(line.page)===page&&String(line.text||'').trim());
}

/**
 * Turn a visual/table transcription into ordinary pending ledger rows.
 *
 * Document references are retained when supplied, but they are annotations:
 * extracted PDF text often reflows multi-column statements and OCR/vision
 * cannot be validated by literal substring comparison. A bad individual row
 * is reported while all well-formed rows remain available to append.
 */
export async function stageRecords(args={}){
  let existing=args.extract_id?get(args.extract_id):null;
  const requestedFileId=args.file_id||existing?.file_id;
  if(!requestedFileId) return err('missing-file','No pude asociar estas filas con el archivo adjunto o su extracto pendiente.');
  const source=await documentSource(requestedFileId);
  if(!source.ok) return err(source.reason||'source-unavailable',source.message||source.reason_es||'No pude leer este archivo.');
  if(!Array.isArray(args.records)) return err('missing-records','Necesito las filas que se leyeron del archivo.');
  if(args.records.length>500) return err('too-many-records','El archivo trae más de 500 filas en esta tanda; dividilas en lotes y continuá con el mismo archivo.');

  const institution=inferInstitution([source.name,...source.lines.slice(0,40).map(line=>line.text||'')].join(' '));
  const sourceSha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',source.bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
  if(existing?.file_id&&existing.file_id!==source.file_id) return err('extract-file-mismatch','Ese extracto pertenece a otro archivo. Usá el extract_id de la vista previa de este adjunto.');
  // Vision previews create the pending extract before the model transcribes.
  // If a model omits or hallucinates that id, continue the open extract for
  // this exact staged file instead of discarding an otherwise valid batch.
  if(!existing) existing=pendingForFile(source.file_id);
  const fileId=source.file_id;
  const visuallyViewedPages=viewedPages(fileId);

  /** @type {any[]} */
  const rows=[];
  const skipped=[];
  let modelCategoryCount=0;
  for(let i=0;i<args.records.length;i++){
    const record=args.records[i]||{};
    const date=validDate(record.date);
    const amount=Number(record.amount);
    const currency=String(record.currency||'').trim().toUpperCase();
    const description=String(record.description||'').trim().slice(0,200);
    const sourceIds=cleanSourceIds(record.source_ids,source);
    const sourcePages=sourceIds.map(id=>source.lines.find(line=>line.id===id)?.page||(/^p\d+$/.test(id)?Number(id.slice(1)):null)).filter(Number.isInteger);
    const suppliedPage=Number(record.page);
    const page=Number.isInteger(suppliedPage)&&suppliedPage>=1&&suppliedPage<=source.pages
      ?suppliedPage:(sourcePages.length&&new Set(sourcePages).size===1?sourcePages[0]:(source.pages===1?1:null));
    const problem=!date?'fecha inválida':(!Number.isFinite(amount)||amount===0?'importe inválido':(!ISO_CURRENCY.test(currency)?'moneda inválida':(!description?'concepto vacío':(!page?'falta la página de origen':(visualReviewRequired(source,page)&&!visuallyViewedPages.has(page)?`la página ${page} no fue inspeccionada`:'')))));
    if(problem){skipped.push({row:i+1,reason:problem});continue;}

    const givenAccount=String(record.account||'').trim();
    // The model may distinguish multiple accounts/products at one issuer.
    // The detected institution is a fallback, not an override of that choice.
    const account=(!givenAccount||genericAccount.test(givenAccount))?(institution||fileLabel(source.name)):givenAccount.slice(0,100);
    const proposedCategory=String(record.category||'').trim().slice(0,80);
    const category=/^(?:\d+|otros?(?:\s|$)|otras?(?:\s|$)|other(?:\s|$)|misc(?:ellaneous)?(?:\s|$)|sin categor[ií]a(?:\s|$))/i.test(proposedCategory)?'':proposedCategory;
    if(category) modelCategoryCount++;
    const refs=[...new Set(sourceIds.length?sourceIds:(page?[`p${page}`]:[]))].map(id=>({
      file_id:fileId,
      file_name:source.name,
      source_sha256:sourceSha256,
      line_id:id,
      page:/^p\d+$/.test(id)?Number(id.slice(1)):source.lines.find(line=>line.id===id)?.page
    }));
    rows.push({
      date,desc:description,cat:category,acct:account,cur:currency,amt:amount,
      originalCurrency:null,originalAmount:null,notes:String(record.notes||'').trim().slice(0,200),counterparty:'',sourceRow:sourceIds.join(',')||(page?`p${page}`:''),
      balance:Number.isFinite(Number(record.balance))&&record.balance!==''?Number(record.balance):null,
      sourceRefs:refs
    });
  }

  const emptyPageClaims=Array.isArray(args.pages_without_movements)?args.pages_without_movements.map(item=>({
    page:Number(item?.page),reason:String(item?.reason||'').trim()
  })):[];
  const malformedEmptyPages=emptyPageClaims.filter(claim=>!Number.isInteger(claim.page)||claim.page<1||claim.page>source.pages||!claim.reason);
  if(malformedEmptyPages.length) return err('empty-page-reason-required','Para excluir una página, indicá su número y explicá brevemente qué revisaste y por qué no contiene movimientos.',{
    invalid_empty_pages:malformedEmptyPages.map(claim=>claim.page).filter(Number.isInteger)
  });
  const claimedEmptyPages=emptyPageClaims.map(claim=>claim.page);
  // A date/amount regex also matches financing offers and payment coupons.
  // Only actual submitted movements contradict an empty-page declaration.
  const occupiedPages=new Set([...(existing?.rows||[]),...rows].flatMap(row=>(row.sourceRefs||[]).map(ref=>Number(ref.page))));
  const conflictingPages=claimedEmptyPages.filter(page=>occupiedPages.has(page));
  if(conflictingPages.length) return err('page-has-movements','Esa página ya tiene movimientos enviados. Conservá sus filas y excluí sólo las páginas sin movimientos.',{
    rejected_empty_pages:conflictingPages,pending_pages:existing?.sourceCoverage?.pending_pages||[]
  });
  const ignoredUnviewedPages=[...new Set(claimedEmptyPages.filter(page=>!visuallyViewedPages.has(page)))];
  const needsVisualReview=page=>visualReviewRequired(source,page);
  const rejectedEmptyPages=[...new Set(claimedEmptyPages.filter(page=>needsVisualReview(page)&&!visuallyViewedPages.has(page)))];
  if(rejectedEmptyPages.length) return err('unverified-empty-page',`Antes de excluir las páginas ${rejectedEmptyPages.join(', ')}, inspeccionalas visualmente y confirmá que son resumen, financiación u otra información sin movimientos.`,{
    rejected_empty_pages:rejectedEmptyPages,pending_pages:existing?.sourceCoverage?.pending_pages||[]
  });
  const verifiedEmptyPages=claimedEmptyPages;
  const priorEmptyPages=new Set((existing?.sourceCoverage?.pages_without_movements||[]).map(Number));
  const newlyVerifiedEmptyPages=verifiedEmptyPages.filter(page=>!priorEmptyPages.has(page));
  if(existing&&rows.length===0&&newlyVerifiedEmptyPages.length===0){
    const pendingPages=existing.sourceCoverage?.pending_pages||[];
    const reviewedPending=pendingPages.filter(page=>visuallyViewedPages.has(page));
    const unreviewedPending=pendingPages.filter(page=>!visuallyViewedPages.has(page));
    const next=reviewedPending.length
      ? `Ya inspeccionaste visualmente la(s) página(s) ${reviewedPending.join(', ')}. No las abras otra vez: enviá sus movimientos con la página exacta o declaralas sin movimientos en esta misma vista previa con pages_without_movements:[{page,reason}].${unreviewedPending.length?` Todavía no viste las páginas ${unreviewedPending.join(', ')}; inspeccioná hasta cuatro juntas.`:''}`
      : `La vista previa no agregó movimientos. Inspeccioná hasta cuatro páginas pendientes (${pendingPages.join(', ')}) en una misma respuesta y, después, cargá sus filas o declaralas sin movimientos con pages_without_movements:[{page,reason}].`;
    return err('no-progress',next,{
      file_id:fileId,extract_id:existing.id,page_count:source.pages,pending_pages:pendingPages,viewed_pages:[...visuallyViewedPages],
      next,skipped:skipped.slice(0,8),skipped_count:skipped.length
    });
  }
  if(!rows.length&&!existing&&!verifiedEmptyPages.length) return err('no-readable-movements',`No encontré filas con fecha, concepto, importe y moneda válidos. ${skipped.length} filas no se pudieron cargar.`,{skipped:skipped.slice(0,8),skipped_count:skipped.length,ignored_unviewed_pages:ignoredUnviewedPages});

  const x=existing||hold({name:fileLabel(source.name),source:source.name,grid:[['fecha','concepto','importe','moneda']],metadata:source.lines.slice(0,24).map(line=>line.text).join('\n')});
  const previousRows=Array.isArray(x.rows)?x.rows.length:0;
  const previousCategoriesComplete=previousRows===0?x.modelCategoriesComplete!==false:x.modelCategoriesComplete===true;
  x.source=source.name;
  x.file_id=fileId;
  x.bank=institution||'';
  // Two same-day card charges can have the same merchant and amount. Keep
  // both, with stable IDs across an import of the same statement. A replayed
  // model batch must not manufacture extra occurrences.
  const batchKey=JSON.stringify(args.records);
  const submitted=x.submittedRecordBatches||new Set();
  const freshRows=submitted.has(batchKey)?[]:rows;
  if(freshRows.length) submitted.add(batchKey);
  x.submittedRecordBatches=submitted;
  const occurrenceKey=row=>[dkey(row.date),row.cur,row.amt,norm(row.desc),norm(row.acct)].join('|');
  const occurrences=new Map();
  for(const row of x.rows||[]){
    const key=occurrenceKey(row);
    occurrences.set(key,Math.max(occurrences.get(key)||0,(Number(row.sourceOccurrence)||0)+1));
  }
  for(const row of freshRows){
    const key=occurrenceKey(row);
    row.sourceOccurrence=occurrences.get(key)||0;
    occurrences.set(key,row.sourceOccurrence+1);
  }
  x.rows=[...(x.rows||[]),...freshRows];
  x.modelCategoriesComplete=previousCategoriesComplete&&modelCategoryCount===rows.length;
  x.profileError=null;
  const pageCount=Math.max(1,Number(source.pages)||1);
const rowCounts=new Map(Array.from({length:pageCount},(_,index)=>[index+1,0]));
for(const row of x.rows||[]){
  const pages=new Set((row.sourceRefs||[]).map(ref=>Number(ref.page)).filter(page=>Number.isInteger(page)&&page>=1&&page<=pageCount));
  if(!pages.size&&pageCount===1) pages.add(1);
  for(const page of pages) rowCounts.set(page,(rowCounts.get(page)||0)+1);
}
const pagesWithRows=[...rowCounts].filter(([,count])=>count>0).map(([page])=>page);
const pagesWithoutMovements=new Set([
    ...(x.sourceCoverage?.pages_without_movements||[]),
    ...verifiedEmptyPages
].map(Number).filter(page=>Number.isInteger(page)&&page>=1&&page<=pageCount));
const pendingPages=Array.from({length:pageCount},(_,index)=>index+1)
  .filter(page=>{
    if(pagesWithoutMovements.has(page)) return false;
    // Coverage records the model's page-level reading, not a guessed number
    // of transactions from PDF line breaks. Candidate counts are only hints.
    return !rowCounts.get(page);
  });
  const requiresMorePages=pendingPages.length>0;
  x.sourceCoverage={complete:!requiresMorePages,requires_more_pages:requiresMorePages,
    pages:pageCount,pages_with_rows:[...pagesWithRows].sort((a,b)=>a-b),
    pages_without_movements:[...pagesWithoutMovements].sort((a,b)=>a-b),pending_pages:pendingPages,
    ignored_unviewed_pages:ignoredUnviewedPages,
    accepted:freshRows.length,skipped:skipped.length};
  x.importNotes=skipped;
  return {
    ok:true,extract_id:x.id,name:source.name,institution:institution||null,
    rows:x.rows.length,accepted:freshRows.length,skipped_count:skipped.length,
    model_categories_complete:x.modelCategoriesComplete,
    skipped:skipped.slice(0,8),complete:!requiresMorePages,requires_more_pages:requiresMorePages,
    page_count:pageCount,pages_with_rows:[...pagesWithRows].sort((a,b)=>a-b),
    pages_without_movements:[...pagesWithoutMovements].sort((a,b)=>a-b),pending_pages:pendingPages,
    ignored_unviewed_pages:ignoredUnviewedPages,
    next:requiresMorePages?`Inspeccioná las páginas ${pendingPages.join(', ')} y agregá sus filas con stage preview y el mismo extract_id antes de confirmar la carga.`:'Todas las páginas tienen filas o fueron marcadas sin movimientos; confirmá la carga.',
    note_es:skipped.length?`Quedaron listas ${rows.length} filas válidas; ${skipped.length} filas individuales necesitan revisión.`:`Quedaron listas ${rows.length} filas para cargar.`
  };
}
