import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT=process.env.AV_REAL_DOCS_DIR||'';
const origin=process.env.AV_DOCUMENT_HOST||'http://127.0.0.1:4399';
const name=process.env.AV_REAL_DOC_NAME||'0285232.pdf';
/* Recuentos y reparto por moneda, no importes: los importes de los resúmenes
   del cliente no viven en el repositorio. La exactitud de cada suma la exige
   la compuerta del motor contra el total impreso del documento. */
const expectations:Record<string,any>={
  '0285232.pdf':{count:53,currencyCounts:{UYU:38,USD:15},account:/ita[uú]|visa|285232/i},
  'Detalle_Movimiento_Cuenta.pdf':{count:41,currencyCounts:{UYU:41},account:/brou|rep[uú]blica/i},
  'WhatsApp Image 2026-10-05 at 13.49.52.jpeg':{count:22,currencyCounts:{UYU:18,USD:4},account:/oca/i},
  'WhatsApp Image 2026-10-05 at 13.49.53.jpeg':{count:15,currencyCounts:{UYU:15},account:/oca/i}
};
function readFile(){return {name,mime:name.toLowerCase().endsWith('.pdf')?'application/pdf':'image/jpeg',bytes:Array.from(fs.readFileSync(path.join(ROOT,name)))};}
async function connectFreshModel(page:Page){
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Run through a host with AV_LIVE_DOCUMENTS=1.');
  await page.route('**/api/bridge/vault_*',route=>route.fulfill({status:200,contentType:'application/json',body:'{"ok":false}'}));
  await page.goto(origin);
  await page.waitForFunction(()=>!!(window as any).AV?.sdk,null,{timeout:90000});
  await page.evaluate(async()=>{
    const av=(window as any).AV;await av.ready;
    av.sdk.configure({provider:'chatgpt',model:'gpt-6-luna'},{persist:false});
    av.sdk.forgetFiles();av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
  });
}

test('real model imports one financial document with exact signs and provenance',async({page})=>{
  test.setTimeout(1500000);
  test.skip(process.env.AV_REAL_DOC_AUDIT==='1','Read-only audit run.');
  test.skip(!ROOT,'Set AV_REAL_DOCS_DIR to the local verification folder.');
  await connectFreshModel(page);
  const expected=expectations[name];
  expect(expected,`No oracle for ${name}`).toBeTruthy();
  const file=readFile(),sourceHash=createHash('sha256').update(Uint8Array.from(file.bytes)).digest('hex'),started=Date.now();
  const result=await page.evaluate(async(file:any)=>{
    const sdk=(window as any).AV.sdk,trace:any[]=[];
    const staged=sdk.stage(file.name,Uint8Array.from(file.bytes),file.mime);
    const turn=await sdk.ask('Leé y cargá los movimientos válidos de este documento adjunto.',{
      attachmentAuthorization:{files:[staged],allowImport:true},
      onStep:({call,result}:any)=>{
        if(!result)return;
        const args=call.args||{};
        trace.push({name:call.name,input:{page:args.page,kind:args.kind,movements:args.movements?.length,complete_file:args.complete_file,page_counts:args.page_counts?.map((entry:any)=>({page:entry.page,count:entry.movement_count}))},output:{ok:result.ok!==false,reason:result.reason||'',complete:result.complete,page:result.page,sourceRows:result.source_rows?.length,imagePages:result.imagePages,pendingPages:result.pending_pages,accepted:result.accepted_count,rejected:result.rejected_count,missingCounts:result.missing_page_counts?.length,underfilledPages:result.underfilled_pages?.length,omitted:result.omitted_source_locations?.length}});
      }
    });
    const rows=(window as any).AV.TX.txns.map((row:any)=>({date:row.date instanceof Date?row.date.toISOString().slice(0,10):String(row.date),description:row.desc,
      amount:row.amt,currency:row.cur,account:row.acct,category:row.cat,sourceRefs:row.sourceRefs||[]}));
    return {file_id:staged.file_id,turn,trace,rows};
  },file);
  const cents:any={};
  for(const row of result.rows)cents[row.currency]=(cents[row.currency]||0)+Math.round(Number(row.amount)*100);
  console.log(`REAL-DOCUMENT ${JSON.stringify({name,turn:{ok:result.turn.ok,reason:result.turn.reason_es||result.turn.reason,steps:result.turn.steps?.length,attachments:result.turn.attachments},trace:result.trace,rows:result.rows.length,cents,elapsedMs:Date.now()-started})}`);
  if(process.env.AV_REAL_DOC_TRACE==='1')console.log(`REAL-DOCUMENT-ROWS ${JSON.stringify(result.rows.map((row:any)=>{const ref=row.sourceRefs[0]||{};return {page:ref.page,row:ref.row,occurrence:ref.occurrence,date:row.date,amount:row.amount,currency:row.currency};}))}`);
  expect(result.turn.ok).toBe(true);
  expect(result.turn.attachments?.some((file:any)=>file.file_id&&file.state==='committed')).toBe(true);
  expect(result.rows).toHaveLength(expected.count);
  const currencyCounts=result.rows.reduce((counts:any,row:any)=>{counts[row.currency]=(counts[row.currency]||0)+1;return counts;},{});
  expect(currencyCounts).toEqual(expected.currencyCounts);
  expect(result.rows.every((row:any)=>/^\d{4}-\d\d-\d\d$/.test(row.date)&&expected.account.test(row.account)&&row.category&&
    !/^(?:otros?|other|sin categor[ií]a)$/i.test(row.category.trim()))).toBe(true);
  const sourceRefs=result.rows.flatMap((row:any)=>row.sourceRefs);
  expect(sourceRefs).toHaveLength(expected.count);
  const sourceLocations=sourceRefs.map((ref:any)=>`${ref.page}:${ref.row}:${ref.occurrence}`);
  expect(new Set(sourceLocations).size).toBe(expected.count);
  expect(sourceRefs.every((ref:any)=>ref.file_id===result.file_id&&ref.file_name===name&&ref.source_sha256===sourceHash&&
    Number.isInteger(ref.page)&&Number.isInteger(ref.row)&&Number.isInteger(ref.occurrence))).toBe(true);
  if(name==='0285232.pdf'){
    const expectedLocations=['1:9:1','1:12:1','1:12:2',...Array.from({length:37},(_,i)=>`1:${i+13}:1`),
      ...Array.from({length:14},(_,i)=>`2:${i+11}:1`),'2:25:1','2:25:2'].sort();
    expect(sourceLocations.slice().sort()).toEqual(expectedLocations);
    const rowAt=(page:number,row:number,occurrence:number)=>result.rows.find((item:any)=>item.sourceRefs.some((ref:any)=>ref.page===page&&ref.row===row&&ref.occurrence===occurrence));
    /* El recargo del encabezado entra una sola vez, en dólares y en negativo;
       la fila bimoneda deja sus dos importes contabilizados separados. */
    const surcharge=rowAt(1,9,1);
    expect(surcharge&&surcharge.currency).toBe('USD');
    expect(surcharge&&surcharge.amount<0).toBe(true);
    const dual=rowAt(1,12,1),dualUsd=rowAt(1,12,2);
    expect(dual&&dual.currency).toBe('UYU');
    expect(dualUsd&&dualUsd.currency).toBe('USD');
    expect(dual&&dualUsd&&dual.amount!==dualUsd.amount).toBe(true);
  }
  /* La suma por moneda queda en el registro de la corrida para la auditoría
     de la persona; la prueba no la compara contra un número escrito acá. */
  const sums:any={};
  for(const row of result.rows)sums[row.currency]=(sums[row.currency]||0)+Math.round(Number(row.amount)*100);
  expect(Object.keys(sums).sort()).toEqual(Object.keys(expected.currencyCounts).sort());
});

test('read-only real document source audit',async({page})=>{
  test.skip(process.env.AV_REAL_DOC_AUDIT!=='1','Enable only for a read-only source audit.');
  test.skip(!ROOT,'Set AV_REAL_DOCS_DIR to the local verification folder.');
  await page.route('**/api/bridge/vault_*',route=>route.fulfill({status:200,contentType:'application/json',body:'{"ok":false}'}));
  await page.goto(origin);
  await page.waitForFunction(()=>(window as any).AV?.sdk,null,{timeout:90000});
  await page.evaluate(async()=>{const av=(window as any).AV;await av.ready;av.sdk.forgetFiles();av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;});
  const file=readFile();
  const audit=await page.evaluate(async(file:any)=>{
    const sdk=(window as any).AV.sdk,staged=sdk.stage(file.name,Uint8Array.from(file.bytes),file.mime);
    const first=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page:1});
    const pages=[first];
    for(let page=2;page<=Number(first.manifest?.pages||1);page++)pages.push(await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page}));
    return {manifest:first.manifest,pages:pages.map((part:any)=>({page:part.page,imagePages:part.imagePages,rows:(part.source_rows||[]).map((row:any)=>({location:row.location,text:row.text,
      candidates:(row.movement_candidates||[]).map((candidate:any)=>({date:candidate.date,description:candidate.description,amount:candidate.amount,currency:candidate.currency,source:candidate.source,directionRequired:candidate.directionRequired}))}))}))};
  },file);
  console.log(`REAL-SOURCE-AUDIT ${JSON.stringify({name,manifest:audit.manifest,pages:audit.pages})}`);
});
