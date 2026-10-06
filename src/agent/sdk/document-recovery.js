import { documentSource, viewedPages } from './document-source.js';
import { get, hold } from './store.js';
import { inferInstitution, parseDate, parseNum } from '../../data/ingest.js';
import { day0 } from '../../format.js';
import { classify } from '../../data/taxonomy.js';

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

/**
 * Turn a visual/table transcription into ordinary pending ledger rows.
 *
 * Document references are retained when supplied, but they are annotations:
 * extracted PDF text often reflows multi-column statements and OCR/vision
 * cannot be validated by literal substring comparison. A bad individual row
 * is reported while all well-formed rows remain available to append.
 */
export async function stageRecords(args={}){
  if(!args.file_id) return err('missing-file','No pude asociar estas filas con el archivo adjunto.');
  const source=await documentSource(args.file_id);
  if(!source.ok) return err(source.reason||'source-unavailable',source.message||source.reason_es||'No pude leer este archivo.');
  if(!Array.isArray(args.records)) return err('missing-records','Necesito las filas que se leyeron del archivo.');
  if(args.records.length>500) return err('too-many-records','El archivo trae más de 500 filas en esta tanda; dividilas en lotes y continuá con el mismo archivo.');

  const institution=inferInstitution([source.name,...source.lines.slice(0,40).map(line=>line.text||'')].join(' '));
  const sourceSha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',source.bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
  const existing=args.extract_id?get(args.extract_id):null;
  if(args.extract_id&&!existing) return err('extract-not-found','No encuentro ese archivo en curso.');
  const visuallyViewedPages=viewedPages(args.file_id);

  const rows=[], skipped=[];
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
    const problem=!date?'fecha inválida':(!Number.isFinite(amount)||amount===0?'importe inválido':(!ISO_CURRENCY.test(currency)?'moneda inválida':(!description?'concepto vacío':(!page?'falta la página de origen':(!visuallyViewedPages.has(page)?`la página ${page} no fue inspeccionada` :'')))));
    if(problem){skipped.push({row:i+1,reason:problem});continue;}

    const givenAccount=String(record.account||'').trim();
    const account=(!givenAccount||genericAccount.test(givenAccount))?(institution||fileLabel(source.name)):givenAccount.slice(0,100);
    const refs=[...new Set(sourceIds.length?sourceIds:(page?[`p${page}`]:[]))].map(id=>({
      file_id:args.file_id,
      file_name:source.name,
      source_sha256:sourceSha256,
      line_id:id,
      page:/^p\d+$/.test(id)?Number(id.slice(1)):source.lines.find(line=>line.id===id)?.page
    }));
    rows.push({
      date,desc:description,cat:classify(description,amount),acct:account,cur:currency,amt:amount,
      originalCurrency:null,originalAmount:null,notes:'',counterparty:'',sourceRow:sourceIds.join(',')||(page?`p${page}`:''),
      balance:Number.isFinite(Number(record.balance))&&record.balance!==''?Number(record.balance):null,
      sourceRefs:refs
    });
  }

  const claimedEmptyPages=Array.isArray(args.pages_without_movements)?args.pages_without_movements.map(Number):[];
  const ignoredUnviewedPages=[...new Set(claimedEmptyPages.filter(page=>Number.isInteger(page)&&page>=1&&page<=source.pages&&!visuallyViewedPages.has(page)))];
  const verifiedEmptyPages=claimedEmptyPages.filter(page=>Number.isInteger(page)&&page>=1&&page<=source.pages&&visuallyViewedPages.has(page));
  if(!rows.length&&!existing&&!verifiedEmptyPages.length) return err('no-readable-movements',`No encontré filas con fecha, concepto, importe y moneda válidos. ${skipped.length} filas no se pudieron cargar.`,{skipped:skipped.slice(0,8),skipped_count:skipped.length,ignored_unviewed_pages:ignoredUnviewedPages});

  const x=existing||hold({name:fileLabel(source.name),source:source.name,grid:[['fecha','concepto','importe','moneda']],metadata:source.lines.slice(0,24).map(line=>line.text).join('\n')});
  x.source=source.name;
  x.file_id=args.file_id;
  x.bank=institution||'';
  x.rows=[...(x.rows||[]),...rows];
  x.profileError=null;
  const pageCount=Math.max(1,Number(source.pages)||1);
  const pagesWithRows=new Set((x.rows||[]).flatMap(row=>(row.sourceRefs||[])
    .map(ref=>Number(ref.page)).filter(page=>Number.isInteger(page)&&page>=1&&page<=pageCount)));
  if(pageCount===1&&x.rows.length)pagesWithRows.add(1);
  const pagesWithoutMovements=new Set([
    ...(x.sourceCoverage?.pages_without_movements||[]),
    ...verifiedEmptyPages
  ].map(Number).filter(page=>Number.isInteger(page)&&page>=1&&page<=pageCount&&visuallyViewedPages.has(page)));
  const pendingPages=Array.from({length:pageCount},(_,index)=>index+1)
    .filter(page=>!pagesWithRows.has(page)&&!pagesWithoutMovements.has(page));
  const requiresMorePages=pendingPages.length>0;
  x.sourceCoverage={complete:!requiresMorePages,requires_more_pages:requiresMorePages,
    pages:pageCount,pages_with_rows:[...pagesWithRows].sort((a,b)=>a-b),
    pages_without_movements:[...pagesWithoutMovements].sort((a,b)=>a-b),pending_pages:pendingPages,
    ignored_unviewed_pages:ignoredUnviewedPages,
    accepted:rows.length,skipped:skipped.length};
  x.importNotes=skipped;
  return {
    ok:true,extract_id:x.id,name:source.name,institution:institution||null,
    rows:x.rows.length,accepted:rows.length,skipped_count:skipped.length,
    skipped:skipped.slice(0,8),complete:!requiresMorePages,requires_more_pages:requiresMorePages,
    page_count:pageCount,pages_with_rows:[...pagesWithRows].sort((a,b)=>a-b),
    pages_without_movements:[...pagesWithoutMovements].sort((a,b)=>a-b),pending_pages:pendingPages,
    ignored_unviewed_pages:ignoredUnviewedPages,
    next:requiresMorePages?`Inspeccioná las páginas ${pendingPages.join(', ')} y agregá sus filas con stage preview y el mismo extract_id antes de confirmar la carga.`:'Todas las páginas tienen filas o fueron marcadas sin movimientos; confirmá la carga.',
    note_es:skipped.length?`Quedaron listas ${rows.length} filas válidas; ${skipped.length} filas individuales necesitan revisión.`:`Quedaron listas ${rows.length} filas para cargar.`
  };
}
