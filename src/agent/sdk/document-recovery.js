import { documentSource, viewedPages } from './document-source.js';
import { get, hold } from './store.js';
import { inferInstitution, parseDate, parseNum } from '../../data/ingest.js';
import { day0 } from '../../format.js';
import { classify } from '../../data/taxonomy.js';

const ISO = /^[A-Z]{3}$/;
const amountToken = /(?:\(?\s*-?\s*(?:\d{1,3}(?:[., ]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*-?\s*\)?)/g;

// Shared with preview callers: a candidate has a date token and monetary
// token elsewhere on the line. Yearless dates require an explicit document
// year when a recovered record is validated.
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

const err=(reason, errors=[], extra={})=>({ok:false,reason,reason_es:'La recuperación necesita corregirse: '+errors.join(' '),errors,...extra});
const stableIds=xs=>Array.isArray(xs)?xs.map(String):[];
/** Accumulate verified canonical rows on a pending extract. This never writes TX.
 * @returns {Promise<any>}
 */
export async function recoverDocument(args={}){
  const source=await documentSource(args.file_id);
  if(!source.ok) return err(source.reason||'source-unavailable',[source.message||source.reason||'Could not read document source.']);
  const institution=inferInstitution([source.name,...source.lines.slice(0,40).map(line=>line.text||'')].join(' '));
  const sourceSha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',source.bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
  let x=args.extract_id?get(args.extract_id):null;
  if(args.extract_id&&!x) return err('extract-not-found',['The extract_id does not identify a pending extract.']);
  if(x?.recovery?.source_sha256&&(x.recovery.source_sha256!==sourceSha256||x.recovery.file_name!==source.name)) return err('file-mismatch',['This pending recovery is already bound to a different source document.'],{extract_id:x.id});
  if(x?.recovery?.file_id&&!x.recovery.source_sha256&&x.recovery.file_id!==args.file_id) return err('file-mismatch',['This pending recovery is already bound to a different source file.'],{extract_id:x.id});

  // Empty-text PDFs need page vision by construction. A text-and-scan PDF
  // requires an explicit visual:true choice so text recovery never silently
  // loses its stronger per-line source checks.
  const isVisual=source.kind==='image'||(source.kind==='pdf'&&(!source.lines.length||args.visual===true||x?.recovery?.visual===true));
  if(x?.recovery&&x.recovery.visual!==isVisual) return err('recovery-mode-mismatch',['Continue this extract using the same digital or visual recovery mode.'],{extract_id:x.id});
  const viewed=isVisual?viewedPages(args.file_id):new Set();
  const fullYears=new Set(source.lines.flatMap(l=>[...String(l.text||'').matchAll(/\b(?:19|20)\d{2}\b/g)].map(m=>m[0])));
  const candidates=source.lines.filter(candidateLine);
  const candidateIds=new Set(isVisual
    ? Array.from({length:source.pages},(_,i)=>`p${i+1}`)
    : candidates.map(l=>l.id));
  const records=Array.isArray(args.records)?args.records:[];
  const exclusions=Array.isArray(args.exclusions)?args.exclusions:[];
  const errors=[];
  if(records.length>100) errors.push('Send at most 100 records per batch.');
  if(!Array.isArray(args.records)) errors.push('records must be an array.');
  if(isVisual){
    const missingPages=[];
    for(let p=1;p<=source.pages;p++) if(!viewed.has(p)) missingPages.push(p);
    if(missingPages.length) errors.push(`View every page before recovery; pages not viewed: ${missingPages.join(', ')}.`);
  }

  const staged=[];
  for(let i=0;i<records.length;i++){
    const r=records[i], ids=stableIds(r?.source_ids);
    if(!ids.length&&isVisual&&Number.isInteger(Number(r?.page))&&Number(r.page)>=1&&Number(r.page)<=source.pages) ids.push(`p${Number(r.page)}`);
    if(!r||!ids.length){errors.push(`Record ${i+1} needs source_ids.`);continue;}
    if(isVisual&&ids.some(id=>!candidateIds.has(id))){errors.push(`Record ${i+1} cites a page that was not viewed.`);continue;}
    const d=parseDate(r.date), amt=Number(r.amount), cur=String(r.currency||'').toUpperCase();
    if(!d||!Number.isFinite(d.getTime())||!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date))||`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`!==String(r.date)){errors.push(`Record ${i+1} needs a real YYYY-MM-DD date.`);continue;}
    if(typeof r.amount!=='number'||!Number.isFinite(amt)||amt===0){errors.push(`Record ${i+1} needs a nonzero signed amount.`);continue;}
    if(!ISO.test(cur)){errors.push(`Record ${i+1} needs an ISO 4217 currency code.`);continue;}
    const desc=String(r.description||'').trim();
    if(!desc){errors.push(`Record ${i+1} needs a description.`);continue;}
    const sourceLines=ids.map(id=>source.lines.find(l=>l.id===id)).filter(Boolean);
    // Ground the date and absolute amount in the cited source text.
    const sourceText=sourceLines.map(l=>l.text).join(' ');
    const candidateRefs=ids.filter(id=>candidateIds.has(id));
    if((isVisual&&!ids.every(id=>candidateIds.has(id)))||(!isVisual&&(!candidateRefs.length||ids.some(id=>!candidateIds.has(id)&&!sourceLines.some(l=>l.id===id))))){errors.push(`Record ${i+1} needs a candidate source line; other citations must be lines from this document.`);continue;}
    const sourceDate=isVisual||sourceLines.some(l=>{
      const hit=String(l.text).match(/\b(?:\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{1,2}\/\d{1,2})\b/);
      if(hit&&/^\d{1,2}\/\d{1,2}$/.test(hit[0])){
        const [a,b]=hit[0].split('/').map(Number);
        const month=b, day=a;
        return fullYears.has(String(d.getFullYear()))&&month===d.getMonth()+1&&day===d.getDate();
      }
      const parsed=hit&&parseDate(hit[0]);
      if(!parsed) return false;
      return day0(parsed).getTime()===day0(d).getTime();
    });
    const amountText=sourceText.replace(/\b(?:\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{1,2}\/\d{1,2})\b/g,' ').replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g,' ');
    amountToken.lastIndex=0; let match, amountFound=false;
    while((match=amountToken.exec(amountText))){if(Math.abs(parseNum(match[0]))===Math.abs(amt)){amountFound=true;break;}}
    if(isVisual) amountFound=true;
    const clean=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const descGrounded=isVisual||clean(sourceText).includes(clean(desc));
    if(!sourceDate||!amountFound||!descGrounded){errors.push(`Record ${i+1} date, amount, or description does not match its cited source text.`);continue;}
    let balance=null;
    if(r.balance!=null){balance=Number(r.balance);if(!Number.isFinite(balance)){errors.push(`Record ${i+1} balance must be finite when provided.`);continue;}}
    const suppliedAccount=String(r.account||'').trim();
    const genericAccount=/^(?:extracto|cuenta(?: del extracto)?|tarjeta|sin cuenta)$/i.test(suppliedAccount);
    const account=genericAccount?(institution||source.name.replace(/\.[^.]+$/,'')):(suppliedAccount||institution||source.name.replace(/\.[^.]+$/,''));
    staged.push({date:day0(d),desc,cat:classify(desc,amt),acct:account,cur,amt,
      originalCurrency:null,originalAmount:null,notes:'',counterparty:'',sourceRow:ids.join(','),balance,
      sourceRefs:ids.map(id=>({file_id:args.file_id,file_name:source.name,source_sha256:sourceSha256,line_id:id,page:isVisual?Number(id.slice(1)):source.lines.find(l=>l.id===id)?.page})),_visual:isVisual});
  }
  const excluded=new Set();
  for(const [i,e] of exclusions.entries()){
    const ids=stableIds(e?.source_ids),reason=String(e?.reason||'').trim();
    if(!ids.length||!reason){errors.push(`Exclusion ${i+1} needs source_ids and a reason.`);continue;}
    if(isVisual){
      if(!/(?:reviewed|visually checked|visually inspected|revisad[ao]|inspeccionad[ao]|v[eé]rifi[eé]|revue)/i.test(reason)||!/(?:no (?:transactions|movements)|without (?:transactions|movements)|cover page|sin (?:transacciones|movimientos)|no contiene (?:transacciones|movimientos)|portada|sans (?:transactions|mouvements)|page de couverture)/i.test(reason)){
        errors.push(`Visual-page exclusions must state that the viewed page was reviewed and contains no movements.`);continue;
      }
      for(const id of ids){
        const page=Number(String(id).match(/^p(\d+)$/)?.[1]);
        if(!Number.isInteger(page)||!viewed.has(page)){errors.push(`Exclusion ${i+1} must cite a viewed page.`);continue;}
        excluded.add(id);
      }
      continue;
    }
    if(!/\b(?:balance|saldo|opening|closing|header|total|subtotal|summary|metadata)\b/i.test(reason)){errors.push(`Exclusion ${i+1} must identify nonmovement summary or metadata.`);continue;}
    const marker=/^\s*(?:balance\b|saldo\b|opening balance\b|closing balance\b|header\b|subtotal\b|summary\b|metadata\b|brought forward\b|carried forward\b|(?:grand\s+)?total(?:\s+(?:control\s+-\s+not a movement|amount|debit|credit|transactions?|movements?|fees|taxes|income|expense|ingresos|egresos))?\s*(?:[:|]|$))/i;
    for(const id of ids){
      if(!candidateIds.has(id)){errors.push(`Exclusion ${i+1} cites a noncandidate line.`);continue;}
      const line=source.lines.find(l=>l.id===id);
      const txt=String(line?.text||''),dateAt=txt.search(/\b(?:\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})\b/);
      if(!line||!marker.test(dateAt<0?txt:txt.slice(0,dateAt))){errors.push(`Exclusion ${i+1} must cite source text identifying summary, balance, header, or metadata before its transaction data.`);continue;}
      excluded.add(id);
    }
  }
  if(errors.length) return err('invalid-recovery',errors,{extract_id:x?.id||null});

  if(!x){
    x=hold({name:source.name.replace(/\.[^.]+$/,''),source:source.name,grid:[['date','description','amount','currency']]});
    x.rows=[]; x.profileError=null;
    x.profile={rows:x.grid,ncol:4,map:{date:0,desc:1,amount:2,cur:3},start:0,headerIndex:-1,named:true,roles:[],sign:{invert:false},declaredCurrency:'',account:'',institution};
  }
  const prior=x.recovery||{records:[],excluded:[],complete:false};
  const all=[...prior.records,...staged];
  const seen=new Set();
  for(const row of all) for(const ref of row.sourceRefs||[]){
    if(!row._visual&&seen.has(ref.line_id)) return err('duplicate-source-id',[`Source line ${ref.line_id} is assigned more than once.`],{extract_id:x.id});
    seen.add(ref.line_id);
  }
  const allExcluded=new Set([...prior.excluded,...excluded]);
  const covered=new Set([...seen,...allExcluded]);
  const missing=[...candidateIds].filter(id=>!covered.has(id));
  const complete=!!args.complete&&all.length>0&&!missing.length&&(!isVisual||viewed.size>=source.pages);
  x.profileError=null;
  x.profile={rows:x.grid,ncol:4,map:{date:0,desc:1,amount:2,cur:3},start:0,headerIndex:-1,named:true,roles:[],sign:{invert:false},declaredCurrency:'',account:'',institution};
  x.sourceCoverage={complete,source_ids:[...covered],candidate_source_ids:[...candidateIds]};
  x.rows=all;
  x.recovery={complete,records:all,excluded:[...allExcluded],file_id:args.file_id,file_name:source.name,source_sha256:sourceSha256,visual:isVisual,missing_source_ids:missing,
    pages:source.pages,viewed_pages:[...viewed].sort((a,b)=>a-b),candidate_source_ids:[...candidateIds]};
  return {ok:true,extract_id:x.id,status:complete?'complete':(missing.length?'needs-coverage':'held'),rows:all.length,institution:institution||null,
    missing_source_ids:missing,excluded_source_ids:[...allExcluded],candidate_source_ids:[...candidateIds],
    viewed_pages:[...viewed].sort((a,b)=>a-b),complete};
}
