import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';
import fs from 'node:fs';
import path from 'node:path';

const APP=(process.env.AV_DOCUMENT_HOST||'http://localhost:4321')+'/index.html';
async function boot(page:Page){await mockChatGPT(page);await page.goto(APP);await page.waitForFunction(()=>!!(window as any).AV?.sdk);await page.evaluate(()=> (window as any).AV.ready);await page.evaluate(()=>{const av=(window as any).AV;av.sdk.forgetFiles();av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;});}
function fixturePdf(lines:Array<{x:number;y:number;text:string}>){
  const esc=(value:string)=>value.replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
  const stream=lines.map(line=>`BT /F1 10 Tf ${line.x} ${line.y} Td (${esc(line.text)}) Tj ET`).join('\n');
  const streamBytes=new TextEncoder().encode(stream).length;
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${streamBytes} >>\nstream\n${stream}\nendstream`
  ];
  let body='%PDF-1.4\n';const offsets=[0];
  for(const [i,object] of objects.entries()){offsets.push(body.length);body+=`${i+1} 0 obj\n${object}\nendobj\n`;}
  const xrefOffset=body.length;
  body+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(body);
}

test('file evidence, incremental append and retry preserve exact values and real duplicates',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const csv='Date,Description,Account,Currency,Amount\n2025-04-02,QA doble,Cuenta f1,UYU,-12.50\n2025-04-02,QA doble,Cuenta f1,UYU,-12.50\n';
    const file=sdk.stage('contract.csv',new TextEncoder().encode(csv));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,sheet:1,limit:20});
    const repeatedRead=await sdk.tool('inspect_ledger').run({file_id:file.file_id,sheet:1,limit:20});
    const missingBatch=await sdk.tool('import_statement').run({file_id:file.file_id});
    const movements=[2,3].map(row=>({date:'2025-04-02',description:'QA doble',amount:-12.5,currency:'UYU',account:'Cuenta f1',category:'Almacén',source:{sheet:1,row,occurrence:1}}));
    const first=await sdk.tool('import_statement').run({file_id:file.file_id,movements,complete_file:true});
    const retry=await sdk.tool('import_statement').run({file_id:file.file_id,movements,complete_file:true});
    const readAfterRelease=await sdk.tool('inspect_ledger').run({file_id:file.file_id,sheet:1,limit:20});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'QA doble',currency:'UYU'});
    const secondFile=sdk.stage('other.csv',new TextEncoder().encode('Date,Description,Account,Currency,Amount\n2025-04-04,QA otro,Cuenta f2,USD,-9.25\n'));
    const secondEvidence=await sdk.tool('inspect_ledger').run({file_id:secondFile.file_id,sheet:1});
    const second=await sdk.tool('import_statement').run({file_id:secondFile.file_id,movements:[
      {date:'2025-04-04',description:'QA otro',amount:-9.25,currency:'USD',account:'Cuenta f2',category:'Servicios',source:{sheet:1,row:2,occurrence:1}},
      {date:'2025-04-04',description:'QA inválido',amount:'nan',currency:'USD',account:'Cuenta f2',category:'Servicios',source:{sheet:1,row:3,occurrence:1}}
    ],complete_file:true});
    const allRows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'QA '});
    return {file,evidence,repeatedRead,missingBatch,first,retry,readAfterRelease,rows,secondFile,secondEvidence,second,allRows};
  });
  expect(result.evidence.ok).toBe(true);
  expect(result.evidence.manifest.name).toBe('contract.csv');
  expect(result.evidence.rows[1].rawCells).toEqual(['2025-04-02','QA doble','Cuenta f1','UYU','-12.50']);
  expect(result.repeatedRead.rows[1].rawCells).toEqual(result.evidence.rows[1].rawCells);
  expect(result.missingBatch).toMatchObject({ok:false,reason:'empty-batch'});
  expect(result.first.accepted_count).toBe(2);
  expect(result.first.complete).toBe(true);
  expect(new Set(result.first.row_ids).size).toBe(2);
  expect(result.first.new_rows.every((row:any)=>String(row.sourceRef).startsWith(`${result.file.file_id}:${result.first.new_rows[0].sourceRef.split(':')[1]}:1:`))).toBe(true);
  expect(new Set(result.first.new_rows.map((row:any)=>row.sourceRef)).size).toBe(2);
  expect(result.retry).toMatchObject({already_complete:true,accepted_count:0,complete:true});
  expect(result.readAfterRelease).toMatchObject({complete:true,already_complete:true,source_rows:[]});
  expect(result.readAfterRelease._images).toEqual([]);
  expect(result.rows.total).toBe(2);
  expect(result.rows.rows.map((row:any)=>[row.date,row.amount,row.currency,row.account,row.category])).toEqual([
    ['2025-04-02',-12.5,'UYU','Cuenta f1','Almacén'],['2025-04-02',-12.5,'UYU','Cuenta f1','Almacén']
  ]);
  await page.reload();
  await page.evaluate(()=> (window as any).AV.ready);
  await page.waitForFunction(()=>Boolean((window as any).AV?.TX?.loaded));
  const persisted=await page.evaluate((fileId:string)=>{const row=(window as any).AV.TX.txns.find((item:any)=>item.sourceRefs?.some((source:any)=>source.file_id===fileId));return row?.sourceRefs?.[0]||null;},result.file.file_id);
  expect(persisted).toMatchObject({file_id:result.file.file_id,file_name:'contract.csv',row:2,sheet:1});
  expect(result.first.new_rows[0].sourceRefs?.[0]).toMatchObject({file_id:result.file.file_id,file_name:'contract.csv',row:2,sheet:1});
  expect(result.secondEvidence.manifest.file_id).toBe(result.secondFile.file_id);
  expect(result.second.accepted_count).toBe(1);
  expect(result.second.rejected_count).toBe(1);
  expect(result.second.complete).toBe(false);
  expect(result.allRows.rows.some((row:any)=>row.description==='QA otro'&&row.account==='Cuenta f2'&&row.currency==='USD')).toBe(true);
  expect(result.allRows.rows.some((row:any)=>row.description==='QA inválido')).toBe(false);
});

test('separate uploads of identical bytes retain separate file identities',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const bytes=new TextEncoder().encode('date,description,amount,currency,account\n2025-04-05,Identical source,-11,UYU,Cuenta idéntica\n');
    const movement={date:'2025-04-05',description:'Identical source',amount:-11,currency:'UYU',account:'Cuenta idéntica',category:'Compras',source:{sheet:1,row:2,occurrence:1}};
    const first=sdk.stage('same-one.csv',bytes),second=sdk.stage('same-two.csv',bytes);
    await sdk.tool('inspect_ledger').run({file_id:first.file_id,kind:'file',sheet:1});
    await sdk.tool('inspect_ledger').run({file_id:second.file_id,kind:'file',sheet:1});
    const a=await sdk.tool('import_statement').run({file_id:first.file_id,movements:[movement],complete_file:true});
    const b=await sdk.tool('import_statement').run({file_id:second.file_id,movements:[movement],complete_file:true});
    return {first:first.file_id,second:second.file_id,a,b};
  });
  expect(result.a.accepted_count).toBe(1);
  expect(result.b.accepted_count).toBe(1);
  expect(result.b.accepted[0].duplicate).toBeFalsy();
  expect(result.a.new_rows[0].sourceRef).not.toBe(result.b.new_rows[0].sourceRef);
});

test('single multi-file import call preserves independent IDs and exact source rows',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const files=[
      sdk.stage('batch-a.csv',new TextEncoder().encode('date,description,amount,currency,account\n2025-04-11,Compra A,-12.34,UYU,Cuenta A\n')),
      sdk.stage('batch-b.csv',new TextEncoder().encode('date,description,amount,currency,account\n2025-04-12,Compra B,-56.78,USD,Cuenta B\n'))
    ];
    const evidence=await sdk.tool('inspect_ledger').run({sources:files.map((f:any)=>({file_id:f.file_id,sheet:1}))});
    const statements=files.map((file:any,i:number)=>({file_id:file.file_id,complete_file:true,movements:[{source:{sheet:1,row:2,occurrence:1},category:i?'Transporte':'Almacén'}]}));
    const receipt=await sdk.tool('import_statement').run({statements});
    const ledger=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Compra '});
    return {files,evidence,receipt,ledger};
  });
  expect(result.evidence.results.map((item:any)=>item.file_id)).toEqual(result.files.map((item:any)=>item.file_id));
  expect(result.receipt).toMatchObject({ok:true,accepted_count:2,rejected_count:0,complete:true});
  expect(result.receipt.results.map((item:any)=>item.file_id)).toEqual(result.files.map((item:any)=>item.file_id));
  expect(result.receipt.results.every((item:any)=>item.complete&&item.accepted_count===1)).toBe(true);
  expect(result.ledger.rows.map((row:any)=>[row.date,row.description,row.amount,row.currency,row.account,row.category]).sort()).toEqual([
    ['2025-04-11','Compra A',-12.34,'UYU','Cuenta A','Almacén'],['2025-04-12','Compra B',-56.78,'USD','Cuenta B','Transporte']
  ].sort());
  expect(result.ledger.rows.every((row:any)=>row.sourceRefs?.length===1&&result.files.some((file:any)=>file.file_id===row.sourceRefs[0].file_id))).toBe(true);
});

test('agent runtime exposes single-file imports and appends attachments one at a time',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    sdk.configure({provider:'chatgpt',model:'gpt-6-luna'},{persist:false});
    const files=[
      sdk.stage('runtime-a.csv',new TextEncoder().encode('date,description,amount,currency,account\n2025-04-21,Runtime A,-21.25,UYU,Cuenta Runtime A\n')),
      sdk.stage('runtime-b.csv',new TextEncoder().encode('date,description,amount,currency,account\n2025-04-22,Runtime B,-22.50,USD,Cuenta Runtime B\n'))
    ];
    const requests:any[]=[],events=(value:any)=>`data: ${JSON.stringify(value)}\n\n`;
    const callResponse=(call:any)=>new Response(events({type:'response.completed',response:{output:[call]}}),{headers:{'content-type':'text/event-stream'}});
    const importFile=(file:any,callId:string,category:string)=>({type:'function_call',call_id:callId,namespace:'aurora',name:'import_statement',arguments:JSON.stringify({file_id:file.file_id,complete_file:true,movements:[{source:{sheet:1,row:2,occurrence:1},category}]})});
    const fetchImpl=async(_url:string,init:any)=>{
      const body=JSON.parse(init.body);requests.push(body);
      if(requests.length===1)return callResponse({type:'function_call',call_id:'read-a',namespace:'aurora',name:'inspect_ledger',arguments:JSON.stringify({file_id:files[0].file_id,sheet:1,kind:'file'})});
      if(requests.length===2)return callResponse(importFile(files[0],'append-a','Almacén'));
      if(requests.length===3)return callResponse({type:'function_call',call_id:'read-b',namespace:'aurora',name:'inspect_ledger',arguments:JSON.stringify({file_id:files[1].file_id,sheet:1,kind:'file'})});
      if(requests.length===4)return callResponse(importFile(files[1],'append-b','Transporte'));
      return callResponse({type:'message',role:'assistant',content:[{type:'output_text',text:'Se cargaron los dos archivos.'}]});
    };
    const turn=await sdk.ask('Adjuntos',{
      session:{access_token:'fixture-token'},fetchImpl,
      attachmentAuthorization:{files,allowImport:true}
    });
    return {fileIds:files.map((file:any)=>file.file_id),requests:requests.map(body=>({model:body.model,tools:body.tools?.[0]?.tools||[],priorCalls:body.input?.filter((item:any)=>item.type==='function_call')})),turn,rows:(window as any).AV.TX.txns.map((row:any)=>({date:row.date.toISOString().slice(0,10),description:row.desc,amount:row.amt,currency:row.cur,account:row.acct,category:row.cat,sourceRefs:row.sourceRefs}))};
  });
  expect(result.requests).toHaveLength(4);
  expect(result.requests.every((request:any)=>request.model==='gpt-6-luna')).toBe(true);
  const importDefinition=result.requests[0].tools.find((tool:any)=>tool.name==='import_statement');
  const schemas=importDefinition.parameters.oneOf||[importDefinition.parameters];
  const singleFileSchema=schemas.find((schema:any)=>schema.properties?.file_id&&schema.properties?.movements);
  expect(singleFileSchema).toBeTruthy();
  expect(singleFileSchema.properties.movements.maxItems).toBe(500);
  expect(schemas.some((schema:any)=>schema.properties?.statements)).toBe(false);
  expect(result.requests[1].priorCalls.some((call:any)=>call.name==='inspect_ledger')).toBe(true);
  expect(result.requests[2].priorCalls.some((call:any)=>call.name==='import_statement')).toBe(true);
  expect(result.requests[3].priorCalls.some((call:any)=>call.name==='inspect_ledger')).toBe(true);
  expect(result.turn).toMatchObject({ok:true,complete:true});
  const importSteps=result.turn.steps.filter((step:any)=>step.name==='import_statement');
  expect(importSteps).toHaveLength(2);
  expect(importSteps.map((step:any)=>step.args.file_id)).toEqual(result.fileIds);
  expect(importSteps.every((step:any)=>!Array.isArray(step.args.statements))).toBe(true);
  expect(result.rows.map((row:any)=>[row.date,row.description,row.amount,row.currency,row.account,row.category]).sort()).toEqual([
    ['2025-04-21','Runtime A',-21.25,'UYU','Cuenta Runtime A','Almacén'],['2025-04-22','Runtime B',-22.5,'USD','Cuenta Runtime B','Transporte']
  ].sort());
  expect(result.rows.every((row:any)=>row.sourceRefs.length===1&&result.turn.attachments.some((file:any)=>file.file_id===row.sourceRefs[0].file_id))).toBe(true);
});

test('born-digital PDF page uses exact native evidence without attaching a page image',async({page})=>{
  await boot(page);
  const lines=[
    {x:40,y:750,text:'Estado de cuenta — Moneda UYU'},
    {x:40,y:720,text:'FECHA'}, {x:130,y:720,text:'DESCRIPCION'}, {x:370,y:720,text:'IMPORTE'}, {x:500,y:720,text:'CUENTA'},
    {x:40,y:700,text:'2025-04-15'}, {x:130,y:700,text:'Compra de prueba'}, {x:370,y:700,text:'-19.25'}, {x:500,y:700,text:'Cuenta QA'}
  ];
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk;
    const file=sdk.stage('digital.pdf',Uint8Array.from(bytes));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,page:1});
    return {file,evidence};
  },Array.from(fixturePdf(lines)));
  expect(result.evidence.ok).toBe(true);
  expect(result.evidence.manifest.extraction_method).toContain('pdfjs-stream');
  expect(result.evidence.manifest.method_selection_reason).toContain('no image needed');
  expect(result.evidence._images).toEqual([]);
  expect(result.evidence.source_rows.some((row:any)=>row.movement_candidate?.description==='Compra de prueba')).toBe(true);
});

test('categorization applies free text to real IDs and reports missing IDs',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const file=sdk.stage('tag.csv',new TextEncoder().encode('date,description,amount,currency,account\n2025-04-03,QA tag,-3,UYU,Cuenta tags\n'));
    await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
    const loaded=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[{date:'2025-04-03',description:'QA tag',amount:-3,currency:'UYU',account:'Cuenta tags',category:'',source:{sheet:1,row:2,occurrence:1}}]});
    const id=loaded.row_ids?.[0]||'';
    const applied=await sdk.tool('categorize_movements').run({assignments:[{category:'Cuidado de mascotas',row_ids:[id,'mv-no-existe']}]});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'QA tag',currency:'UYU'});
    return {loaded,id,applied,rows};
  });
  expect(result.loaded).toMatchObject({ok:true});
  expect(result.loaded.row_ids).toHaveLength(1);
  expect(result.applied.updated_ids).toEqual([result.id]);
  expect(result.applied.missing_ids).toEqual(['mv-no-existe']);
  expect(result.rows.rows[0].category).toBe('Cuidado de mascotas');
  expect(result.rows.rows[0].amount).toBe(-3);
  expect(result.rows.rows[0].currency).toBe('UYU');
});

test('one 300-row inspection reads all 216 candidates and incomplete append returns exact omitted locations',async({page})=>{
  test.setTimeout(60000);
  await boot(page);
  const root=path.resolve('e2e-aurora/fixtures/agent-first-pass');
  const bytes=Array.from(fs.readFileSync(path.join(root,'valid/01-ceibo-2023-2025.csv')));
  const expected=JSON.parse(fs.readFileSync(path.join(root,'ground-truth.json'),'utf8')).banks['01-ceibo'];
  const started=Date.now();
  const result=await page.evaluate(async({bytes}:any)=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('large-ceibo.csv',Uint8Array.from(bytes));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet:1,offset:0,limit:300});
    if(!evidence.ok)throw new Error(JSON.stringify(evidence));
    const movements=evidence.rows.map((row:any)=>row.movement_candidate).filter(Boolean).map((row:any)=>({source:row.source,category:'Consumo de prueba'}));
    const first=await sdk.tool('import_statement').run({file_id:staged.file_id,movements:movements.slice(0,99),complete_file:true});
    const before=performance.now();
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements:movements.slice(99),complete_file:true});
    return {evidence,first,receipt,rangeCount:1,elapsedMs:performance.now()-before};
  },{bytes});
  console.log(`DIRECT-APPEND ${JSON.stringify({rows:expected.length,rangeCount:result.rangeCount,elapsedMs:result.elapsedMs,totalMs:Date.now()-started,firstAccepted:result.first.accepted_count,firstOmitted:result.first.omitted_source_locations?.length,accepted:result.receipt.accepted_count,rejected:result.receipt.rejected_count})}`);
  expect(result.evidence.rows.filter((row:any)=>row.movement_candidate).length).toBe(216);
  expect(result.evidence.next).toBeNull();
  expect(result.rangeCount).toBe(1);
  expect(result.first.accepted_count).toBe(99);
  expect(result.first.complete).toBe(false);
  expect(result.first.omitted_source_locations).toEqual(result.evidence.rows.slice(1).map((row:any)=>row.movement_candidate).filter(Boolean).slice(99).map((candidate:any)=>({sheet:1,row:candidate.source.row,occurrence:candidate.source.occurrence||1})));
  expect(result.receipt.accepted_count).toBe(117);
  expect(result.receipt.rejected_count).toBe(0);
  expect(result.receipt.complete).toBe(true);
  expect(result.elapsedMs).toBeLessThan(10000);
});

test('empty attachments close after review while corrupt files receive one terminal diagnosis',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const empty=sdk.stage('empty.csv',new TextEncoder().encode(''));
    const emptyEvidence=await sdk.tool('inspect_ledger').run({file_id:empty.file_id,sheet:1,limit:300});
    const emptyClose=await sdk.tool('import_statement').run({file_id:empty.file_id,movements:[],complete_file:true});
    const emptyAgain=await sdk.tool('inspect_ledger').run({file_id:empty.file_id,sheet:1,limit:300});
    const corrupt=sdk.stage('corrupt.csv',new TextEncoder().encode('date,description\n"unfinished'));
    const first=await sdk.tool('inspect_ledger').run({file_id:corrupt.file_id,sheet:1,limit:300});
    const second=await sdk.tool('inspect_ledger').run({file_id:corrupt.file_id,sheet:1,limit:300});
    const append=await sdk.tool('import_statement').run({file_id:corrupt.file_id,movements:[],complete_file:true});
    return {empty,emptyEvidence,emptyClose,emptyAgain,corrupt,first,second,append};
  });
  expect(result.emptyEvidence).toMatchObject({ok:true,coverage:{pending:[]}});
  expect(result.emptyClose).toMatchObject({ok:true,complete:true,terminal:true,accepted_count:0});
  expect(result.emptyAgain).toMatchObject({ok:true,complete:true,already_complete:true});
  expect(result.first).toMatchObject({ok:false,reason:'unreadable',terminal:true,read_state:'terminal-error',already_diagnosed:false});
  expect(result.second).toMatchObject({ok:false,reason:'unreadable',terminal:true,already_diagnosed:true});
  expect(result.append).toMatchObject({ok:false,reason:'unreadable',terminal:true,already_diagnosed:true});
});

test('empty completion cannot bypass unread PDF or image pages',async({page})=>{
  await boot(page);
  const root=path.resolve('e2e-aurora/fixtures/agent-first-pass');
  const pdf=Array.from(fs.readFileSync(path.join(root,'valid/03-rio-claro-2023-2025.pdf')));
  const image=Array.from(fs.readFileSync(path.join(root,'valid/04-nacar-statement-1-of-6.jpg')));
  const result=await page.evaluate(async({pdf,image}:any)=>{
    const sdk=(window as any).AV.sdk;
    const sources=[
      sdk.stage('unread.pdf',Uint8Array.from(pdf),'application/pdf'),
      sdk.stage('unread.jpg',Uint8Array.from(image),'image/jpeg')
    ];
    return Promise.all(sources.map((file:any)=>sdk.tool('import_statement').run({file_id:file.file_id,movements:[],complete_file:true})));
  },{pdf,image});
  expect(result[0]).toMatchObject({ok:true,complete:false,coverage:{complete:false,pending_pages:[1,2,3,4,5,6,7,8,9]}});
  expect(result[0].omitted_source_locations).toHaveLength(216);
  expect(result[1]).toMatchObject({ok:true,complete:false,coverage:{complete:false,pending_pages:[1]}});
  expect(result[1].omitted_source_locations).toEqual([]);
});

test('batched append returns exact omitted source rows for the next chunk',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('chunked.csv',new TextEncoder().encode('date,description,amount,currency,account\n2026-04-01,First,-1,UYU,Cuenta chunk\n2026-04-02,Second,-2,UYU,Cuenta chunk\n'));
    await sdk.tool('inspect_ledger').run({file_id:file.file_id,sheet:1,limit:300});
    const first=await sdk.tool('import_statement').run({statements:[{file_id:file.file_id,movements:[{source:{sheet:1,row:2,occurrence:1},category:'Prueba'}],complete_file:true}]});
    const second=await sdk.tool('import_statement').run({statements:[{file_id:file.file_id,movements:[{source:{sheet:1,row:3,occurrence:1},category:'Prueba'}],complete_file:true}]});
    return {first,second};
  });
  expect(result.first).toMatchObject({ok:true,complete:false,results:[{complete:false,omitted_source_locations:[{sheet:1,row:3,occurrence:1}]}]});
  expect(result.second).toMatchObject({ok:true,complete:true,results:[{complete:true,omitted_source_locations:[]}]});
});

test('agent closes no-movement files once and reports unreadable files without exposing internal controls',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    sdk.configure({provider:'chatgpt',model:'gpt-6-luna'},{persist:false});
    const empty=sdk.stage('cover.csv',new TextEncoder().encode('Portada del extracto\nSin movimientos para este período\n'));
    const corrupt=sdk.stage('broken.csv',new TextEncoder().encode('date,description\n"incomplete'));
    const calls:any[]=[];
    const events=(value:any)=>`data: ${JSON.stringify(value)}\n\n`;
    const toolResponse=(call:any)=>new Response(events({type:'response.completed',response:{output:[call]}}),{headers:{'content-type':'text/event-stream'}});
    const fetchImpl=async(_url:string,init:any)=>{
      const body=JSON.parse(init.body);calls.push(body);
      if(calls.length===1)return toolResponse({type:'function_call',call_id:'read-cover',namespace:'aurora',name:'inspect_ledger',arguments:JSON.stringify({file_id:empty.file_id,kind:'file',sheet:1,limit:300})});
      if(calls.length===2)return toolResponse({type:'function_call',call_id:'close-cover',namespace:'aurora',name:'import_statement',arguments:JSON.stringify({file_id:empty.file_id,movements:[],complete_file:true})});
      if(calls.length===3)return toolResponse({type:'function_call',call_id:'diagnose-broken',namespace:'aurora',name:'inspect_ledger',arguments:JSON.stringify({file_id:corrupt.file_id,kind:'file',sheet:1,limit:300})});
      throw new Error('unexpected provider retry');
    };
    const turn=await sdk.ask('Revisa estos adjuntos',{session:{access_token:'fixture-token'},fetchImpl,attachmentAuthorization:{files:[empty,corrupt],allowImport:true}});
    return {calls: calls.map(body=>body.input?.filter((item:any)=>item.type==='function_call').map((item:any)=>item.name)||[]),turn};
  });
  expect(result.calls).toHaveLength(3);
  expect(result.calls[0]).toEqual([]);
  expect(result.calls[1]).toEqual(['inspect_ledger']);
  expect(result.calls[2]).toEqual(['inspect_ledger','import_statement']);
  expect(result.turn).toMatchObject({ok:true,complete:true,attachments:[{state:'committed'},{state:'failed',reason:'unreadable'}]});
  expect(result.turn.text).toContain('no encontré movimientos para agregar');
  expect(result.turn.text).toContain('No pude leer');
  expect(result.turn.text).not.toMatch(/Control interno|inspect_ledger|import_statement|no-progress/i);
});

test('machine-readable three-year statements resolve exact movements from their source rows, not model transcription',async({page})=>{
  await boot(page);
  const root=path.resolve('e2e-aurora/fixtures/agent-first-pass');
  const fixtures=[
    ['01-ceibo','valid/01-ceibo-2023-2025.csv'],['02-ibira','valid/02-ibira-2023-2025.xlsx'],
    ['05-ombu','valid/05-ombu-2023-2025.txt'],['06-pampa','valid/06-pampa-2023-2025.csv'],
    ['07-horizonte','valid/07-horizonte-2023-2025.xlsx'],['09-esteros','valid/09-esteros-2023-2025.txt'],
    ['10-litoral','valid/10-litoral-2023-2025.csv']
  ].map(([bank,file]:any)=>({bank,file,bytes:Array.from(fs.readFileSync(path.join(root,file)))}));
  const truth=JSON.parse(fs.readFileSync(path.join(root,'ground-truth.json'),'utf8')).banks;
  const result=await page.evaluate(async({fixtures}:any)=>{
    const sdk=(window as any).AV.sdk,outcomes=[];
    for(const item of fixtures){
      (window as any).AV.TX.txns=[];
      const name=item.file.split('/').at(-1),file=sdk.stage(name,Uint8Array.from(item.bytes));
      let candidates:any[]=[],diagnostic:any[]=[];
      const first=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1,offset:0,limit:100});
      if(!first.ok)throw new Error(`${item.bank} inspect: ${JSON.stringify(first)}`);
      for(let sheet=1;sheet<=first.manifest.pages;sheet++){
        let offset=0;
        while(true){
          const evidence=sheet===1&&offset===0?first:await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet,offset,limit:100});
          if(!evidence.ok)throw new Error(`${item.bank} sheet ${sheet} inspect: ${JSON.stringify(evidence)}`);
          if(offset===0)diagnostic.push({sheet_name:evidence.sheet_name,headers:evidence.headers,sampleRows:evidence.rows.slice(0,5).map((row:any)=>row.rawCells),suggested_map:evidence.suggested_map,parsed_movement_rows:evidence.parsed_movement_rows,table_parse_error:evidence.table_parse_error});
          candidates.push(...evidence.rows.map((row:any)=>row.movement_candidate).filter(Boolean));
          if(evidence.next===null)break;offset=evidence.next;
        }
      }
      const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:candidates.map((row:any)=>({source:row.source,category:'QA verificable'})),complete_file:true});
      const rows=(window as any).AV.TX.txns.map((row:any)=>({date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),description:row.desc,amount:row.amt,currency:row.cur,account:row.acct}));
      outcomes.push({bank:item.bank,name,candidateCount:candidates.length,diagnostic,receipt,rows});
    }
    return outcomes;
  },{fixtures});
  for(const item of result){
    const expected=truth[item.bank];
    expect(item.candidateCount,`${item.name}: source candidates ${JSON.stringify(item.diagnostic)}`).toBe(expected.length);
    expect(item.receipt,`${item.name}: ${JSON.stringify(item.receipt.rejected?.slice(0,3))}`).toMatchObject({accepted_count:expected.length,rejected_count:0,complete:true});
    expect(item.rows,`${item.name}: exact source values`).toHaveLength(expected.length);
    const byKey=new Map<string,any>(item.rows.map((row:any)=>[`${row.date}|${row.description}`,row]));
    for(const wanted of expected){
      const actual=byKey.get(`${wanted.date}|${wanted.description}`);
      expect(actual,`${item.name}: ${wanted.date} ${wanted.description}`).toBeTruthy();
      expect(actual.amount,`${item.name}: cents ${wanted.description}`).toBe(wanted.amount);
      expect(actual.currency,`${item.name}: currency ${wanted.description}`).toBe(wanted.currency);
      expect(actual.account,`${item.name}: account ${wanted.description}`).toBe(wanted.account);
    }
  }
});

test('PDF and JPEG pages accept exact source-backed rows and preserve the independent oracle values',async({page})=>{
  await boot(page);
  const root=path.resolve('e2e-aurora/fixtures/agent-first-pass');
  const oracle=JSON.parse(fs.readFileSync(path.join(root,'ground-truth.json'),'utf8')).banks;
  const inputs=[
    {name:'03-rio-claro-2023-2025.pdf',bank:'03-rio-claro',mime:'application/pdf'},
    {name:'08-sol-2023-2025-scanned.pdf',bank:'08-sol',mime:'application/pdf'},
    {name:'04-nacar-statement-1-of-6.jpg',bank:'04-nacar',mime:'image/jpeg'},
  ].map(item=>({...item,bytes:Array.from(fs.readFileSync(path.join(root,'valid',item.name))),expected:oracle[item.bank][0]}));
  const result=await page.evaluate(async(inputs:any[])=>{
    const sdk=(window as any).AV.sdk;
    const outcomes=[];
    for(const item of inputs){
      const file=sdk.stage(item.name,Uint8Array.from(item.bytes),item.mime);
      const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1});
      const imageCount=evidence._images?.length||0;
      const nativeCandidate=item.bank==='03-rio-claro'?evidence.source_rows.find((row:any)=>row.movement_candidate)?.movement_candidate:null;
      delete evidence._images;
      const w=item.expected;
      const movement=nativeCandidate?{source:nativeCandidate.source,account:w.account,direction:w.amount<0?'debit':'credit',category:'Comidas y hogar'}:{
        date:w.date,description:w.description,amount:w.amount,direction:w.amount<0?'debit':'credit',currency:w.currency,
        account:w.account,category:'Comidas y hogar',source:{page:1,row:1,occurrence:1}
      };
      const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[movement],complete_file:true});
      outcomes.push({name:item.name,evidence,imageCount, receipt, rows:await sdk.tool('inspect_ledger').run({kind:'rows',contains:w.description,currency:w.currency})});
    }
    return outcomes;
  },inputs);
  for(const [index,item] of inputs.entries()){
    const actual=result[index],expected=item.expected;
    expect(actual.evidence.ok,item.name).toBe(true);
    expect(actual.evidence.manifest.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(actual.imageCount,item.name).toBe(item.bank==='03-rio-claro'?0:1);
    expect(actual.receipt.accepted_count,`${item.name}: ${JSON.stringify(actual.receipt)}`).toBe(1);
    expect(actual.receipt.rejected_count,item.name).toBe(0);
    expect(actual.rows.rows.some((row:any)=>row.date===expected.date&&row.description===expected.description&&row.amount===expected.amount&&row.currency===expected.currency&&row.account===expected.account&&row.category==='Comidas y hogar'),item.name).toBe(true);
  }
});

test('PDF native geometry candidate set matches all 29 adversarial movement source rows without extras',async({page})=>{
  await boot(page);
  const root=path.resolve('e2e-aurora/fixtures/agent-first-pass/adversarial-pdf');
  const corpus=JSON.parse(fs.readFileSync(path.join(root,'ground-truth.json'),'utf8'));
  const inputs=corpus.map((item:any)=>({name:item.name,bytes:Array.from(fs.readFileSync(path.join(root,item.name))),truth:item.truth}));
  const results=await page.evaluate(async(inputs:any[])=>{
    const sdk=(window as any).AV.sdk;
    const outcomes=[];
    for(const input of inputs){
      const file=sdk.stage(input.name,Uint8Array.from(input.bytes),'application/pdf');
      const manifest=await sdk.tool('inspect_ledger').run({file_id:file.file_id,page:1});
      const pages=Number(manifest.manifest?.pages||1);
      const candidates=[];
      for(let page=1;page<=pages;page++){
        const evidence=page===1?manifest:await sdk.tool('inspect_ledger').run({file_id:file.file_id,page});
        for(const row of evidence.source_rows||[])for(const candidate of row.movement_candidates||[])candidates.push(candidate);
      }
      outcomes.push({name:input.name,method:manifest.manifest?.extraction_method,signedCount:candidates.filter((candidate:any)=>candidate.signedExplicit).length,truth:input.truth,candidates});
    }
    return outcomes;
  },inputs);
  for(const item of results){
    const key=(row:any)=>[row.date,row.description,Number(row.amount),row.currency,row.source.page,row.source.row,Number(row.source.occurrence||1)].join('|');
    const expected=item.truth.map(key).sort(),actual=item.candidates.map(key).sort();
    expect(actual,`${item.name}: native candidate refs/values; expected ${expected.length}, got ${actual.length}`).toEqual(expected);
    if(item.name==='ruled-vector-grid.pdf')expect(item.method).toContain('pdfjs-lattice-columns');
  }
});

test('PDF debit/credit geometry resolves separate source cells and signs exactly',async({page})=>{
  await boot(page);
  const bytes=Array.from(fixturePdf([
    {x:40,y:750,text:'Moneda UYU'},
    {x:40,y:720,text:'FECHA'},{x:130,y:720,text:'DESCRIPCION'},{x:330,y:720,text:'DEBITO'},{x:400,y:720,text:'CREDITO'},{x:465,y:720,text:'MONEDA'},{x:525,y:720,text:'CUENTA'},
    {x:40,y:700,text:'2025-02-03'},{x:130,y:700,text:'Compra Demo'},{x:330,y:700,text:'125.00'},{x:465,y:700,text:'UYU'},{x:525,y:700,text:'Cuenta Prueba'},
    {x:40,y:680,text:'2025-02-04'},{x:130,y:680,text:'Pago Recibido'},{x:400,y:680,text:'500.00'},{x:465,y:680,text:'UYU'},{x:525,y:680,text:'Cuenta Prueba'}
  ]));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('debit-credit.pdf',Uint8Array.from(bytes),'application/pdf');
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1}),
      candidates=evidence.source_rows.map((row:any)=>row.movement_candidate).filter(Boolean);
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:candidates.map((candidate:any)=>({source:candidate.source,category:'QA'})),complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'',limit:100});
    return {evidence,candidates,receipt,rows:rows.rows};
  },bytes);
  expect(result.evidence.manifest.extraction_method).toBe('pdfjs-stream-columns');
  expect(result.candidates.map((candidate:any)=>[candidate.amount,candidate.source.occurrence,candidate.signedExplicit]).sort((a:any,b:any)=>a[0]-b[0])).toEqual([[-125,1,true],[500,1,true]]);
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.rows.map((row:any)=>[row.date,row.description,row.amount,row.currency,row.account]).sort((a:any,b:any)=>a[0].localeCompare(b[0]))).toEqual([
    ['2025-02-03','Compra Demo',-125,'UYU','Cuenta Prueba'],
    ['2025-02-04','Pago Recibido',500,'UYU','Cuenta Prueba']
  ]);
});

test('unsigned positive PDF amounts require an evidence-based debit/credit decision',async({page})=>{
  await boot(page);
  const bytes=Array.from(fixturePdf([
    {x:40,y:750,text:'Moneda: UYU'},
    {x:40,y:720,text:'FECHA'},{x:130,y:720,text:'DESCRIPCION'},{x:350,y:720,text:'IMPORTE'},{x:450,y:720,text:'MONEDA'},{x:510,y:720,text:'CUENTA'},
    {x:40,y:700,text:'2025-03-01'},{x:130,y:700,text:'Compra Tarjeta'},{x:350,y:700,text:'125.00'},{x:450,y:700,text:'UYU'},{x:510,y:700,text:'Tarjeta Prueba'}
  ]));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('unsigned-card.pdf',Uint8Array.from(bytes),'application/pdf');
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1});
    const candidate=evidence.source_rows.find((row:any)=>row.movement_candidate)?.movement_candidate,source=candidate?.source;
    const missingDirection=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[{source,category:'Compras'}],complete_file:true});
    const corrected=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[{source,direction:'debit',category:'Compras'}],complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Compra Tarjeta'});
    return {candidate,missingDirection,corrected,rows:rows.rows};
  },bytes);
  expect(result.candidate.signedExplicit).toBe(false);
  expect(result.missingDirection).toMatchObject({accepted_count:0,rejected_count:1,complete:false});
  expect(result.missingDirection.rejected[0].reason).toBe('sentido débito/crédito requerido');
  expect(result.missingDirection.rejected[0]).toMatchObject({source:{page:1,row:3,occurrence:1},source_available:true});
  expect(result.missingDirection.omitted_source_locations).toEqual([{page:1,row:3,occurrence:1}]);
  expect(result.corrected).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.rows[0]).toMatchObject({date:'2025-03-01',description:'Compra Tarjeta',amount:-125,currency:'UYU',account:'Tarjeta Prueba'});
});

test('credit-card directions override the statement balance sign before append',async({page})=>{
  await boot(page);
  const bytes=Array.from(fixturePdf([
    {x:40,y:750,text:'Itau Visa Estado de Cuenta'},
    {x:40,y:720,text:'FECHA'},{x:130,y:720,text:'DESCRIPCION'},{x:370,y:720,text:'IMPORTE UYU'},{x:500,y:720,text:'CUENTA'},
    {x:40,y:700,text:'2026-09-02'},{x:130,y:700,text:'COMPRA TARJETA'},{x:370,y:700,text:'125.00'},{x:500,y:700,text:'Itau Visa'},
    {x:40,y:680,text:'2026-09-03'},{x:130,y:680,text:'PAGOS'},{x:370,y:680,text:'-125.00'},{x:500,y:680,text:'Itau Visa'}
  ]));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('card-signs.pdf',Uint8Array.from(bytes),'application/pdf');
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1});
    const candidates=evidence.source_rows.map((row:any)=>row.movement_candidate).filter(Boolean);
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:candidates.map((candidate:any)=>({
      source:candidate.source,direction:candidate.description==='PAGOS'?'credit':'debit',category:'QA'
    })),complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'',limit:100});
    return {candidates:candidates.map((candidate:any)=>({description:candidate.description,amount:candidate.amount,signedExplicit:candidate.signedExplicit,directionRequired:candidate.directionRequired})),receipt,rows:rows.rows};
  },bytes);
  expect(result.candidates).toEqual([
    {description:'COMPRA TARJETA',amount:125,signedExplicit:false,directionRequired:true},
    {description:'PAGOS',amount:-125,signedExplicit:true,directionRequired:true}
  ]);
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.rows.map((row:any)=>[row.description,row.amount,row.currency,row.account]).sort()).toEqual([
    ['COMPRA TARJETA',-125,'UYU','Itau Visa'],
    ['PAGOS',125,'UYU','Itau Visa']
  ]);
});

test('born-digital PDF infers a single currency only from its explicit statement preamble',async({page})=>{
  await boot(page);
  const bytes=Array.from(fixturePdf([
    {x:40,y:750,text:'Estado de cuenta — Moneda UYU'},
    {x:40,y:720,text:'FECHA'},{x:130,y:720,text:'DESCRIPCION'},{x:370,y:720,text:'IMPORTE'},{x:500,y:720,text:'CUENTA'},
    {x:40,y:700,text:'2025-03-02'},{x:130,y:700,text:'Compra local'},{x:370,y:700,text:'-85.25'},{x:500,y:700,text:'Cuenta 0042'}
  ]));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('preamble-currency.pdf',Uint8Array.from(bytes),'application/pdf');
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,page:1,kind:'file'});
    const candidate=evidence.source_rows.find((row:any)=>row.movement_candidate)?.movement_candidate;
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[{source:candidate.source,direction:'debit',category:'Compras'}],complete_file:true});
    return {evidence,candidate,receipt};
  },bytes);
  expect(result.candidate).toMatchObject({date:'2025-03-02',description:'Compra local',amount:-85.25,currency:'UYU',account:'Cuenta 0042'});
  expect(result.receipt).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
});

test('born-digital PDF emits two exact candidates for dual-currency booked columns',async({page})=>{
  await boot(page);
  const bytes=Array.from(fixturePdf([
    {x:40,y:720,text:'FECHA'},{x:130,y:720,text:'DESCRIPCION'},{x:330,y:720,text:'IMPORTE UYU'},{x:420,y:720,text:'IMPORTE USD'},{x:520,y:720,text:'CUENTA'},
    {x:40,y:700,text:'2025-03-03'},{x:130,y:700,text:'Pago tarjeta'},{x:330,y:700,text:'950.00'},{x:420,y:700,text:'15.00'},{x:520,y:700,text:'Tarjeta 0088'}
  ]));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('dual-currency.pdf',Uint8Array.from(bytes),'application/pdf');
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,page:1,kind:'file'});
    const candidates=evidence.source_rows.find((row:any)=>row.text.includes('Pago tarjeta'))?.movement_candidates||[];
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:candidates.map((candidate:any)=>({source:candidate.source,direction:'credit',category:'Pago de tarjeta'})),complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Pago tarjeta',limit:100});
    return {candidates,receipt,rows:rows.rows};
  },bytes);
  expect(result.candidates.map((candidate:any)=>[candidate.amount,candidate.currency,candidate.source.occurrence])).toEqual([[950,'UYU',1],[15,'USD',2]]);
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.rows.map((row:any)=>[row.amount,row.currency,row.account]).sort((a:any,b:any)=>a[1].localeCompare(b[1]))).toEqual([[15,'USD','Tarjeta 0088'],[950,'UYU','Tarjeta 0088']]);
});

test('PDF geometry combines a split currency subheader with its amount columns',async({page})=>{
  await boot(page);
  const bytes=Array.from(fixturePdf([
    {x:40,y:730,text:'FECHA'},{x:130,y:730,text:'DESCRIPCION'},{x:330,y:730,text:'IMPORTE'},{x:420,y:730,text:'IMPORTE'},{x:520,y:730,text:'CUENTA'},
    {x:330,y:710,text:'UYU'},{x:420,y:710,text:'USD'},
    {x:40,y:680,text:'2025-03-05'},{x:130,y:680,text:'Pago tarjeta'},{x:330,y:680,text:'950.00'},{x:420,y:680,text:'15.00'},{x:520,y:680,text:'Tarjeta 0088'},
    {x:40,y:660,text:'2025-03-05'},{x:130,y:660,text:'Saldo anterior'},{x:330,y:660,text:'1200.00'},{x:520,y:660,text:'Tarjeta 0088'}
  ]));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('split-header.pdf',Uint8Array.from(bytes),'application/pdf');
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,page:1,kind:'file'});
    return {method:evidence.manifest.extraction_method,candidates:evidence.source_rows.find((row:any)=>row.text.includes('Pago tarjeta'))?.movement_candidates||[]};
  },bytes);
  expect(result.method).toContain('pdfjs-stream-split-header');
  expect(result.candidates.map((candidate:any)=>[candidate.amount,candidate.currency])).toEqual([[950,'UYU'],[15,'USD']]);
});

test('born-digital PDF joins a nearby description continuation while retaining source line provenance',async({page})=>{
  await boot(page);
  const bytes=Array.from(fixturePdf([
    {x:40,y:720,text:'FECHA'},{x:130,y:720,text:'DESCRIPCION'},{x:370,y:720,text:'IMPORTE UYU'},{x:500,y:720,text:'CUENTA'},
    {x:40,y:700,text:'2025-03-04'},{x:130,y:700,text:'Servicio de'},{x:370,y:700,text:'-44.00'},{x:500,y:700,text:'Cuenta 1180'},
    {x:130,y:686,text:'agua'}
  ]));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('continued-description.pdf',Uint8Array.from(bytes),'application/pdf');
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,page:1,kind:'file'});
    const candidate=evidence.source_rows.find((row:any)=>row.text.includes('Servicio de'))?.movement_candidate;
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[{source:candidate.source,direction:'debit',category:'Servicios'}],complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Servicio de agua'});
    return {candidate,receipt,rows:rows.rows};
  },bytes);
  expect(result.candidate.description).toBe('Servicio de agua');
  expect(result.candidate.source.related_rows).toEqual([3]);
  expect(result.receipt).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.rows[0]).toMatchObject({description:'Servicio de agua',amount:-44,currency:'UYU',account:'Cuenta 1180'});
  expect(result.rows[0].sourceRefs[0]).toMatchObject({page:1,row:2,related_rows:[3]});
});

test('inspect_ledger batches up to six attachment pages with exact image-to-file indexes',async({page})=>{
  await boot(page);
  const bytes=Array.from(fs.readFileSync(path.resolve('e2e-aurora/fixtures/agent-first-pass/valid/04-nacar-statement-1-of-6.jpg')));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,requests=[];
    for(let i=1;i<=4;i++)requests.push({file_id:sdk.stage(`batch-${i}.jpg`,Uint8Array.from(bytes),'image/jpeg').file_id,page:1});
    const batch=await sdk.tool('inspect_ledger').run({sources:requests});
    const imageCount=batch._images?.length||0;delete batch._images;
    const repeated=await sdk.tool('inspect_ledger').run({sources:requests});
    const repeatedCount=repeated._images?.length||0;delete repeated._images;
    return {requests,batch,imageCount,repeated,repeatedCount};
  },bytes);
  expect(result.batch.ok).toBe(true);
  expect(result.batch.results.map((entry:any)=>entry.file_id)).toEqual(result.requests.map((entry:any)=>entry.file_id));
  expect(result.batch.results.map((entry:any)=>entry.image_indexes)).toEqual([[1],[2],[3],[4]]);
  expect(result.imageCount).toBe(4);
  expect(result.repeatedCount).toBe(0);
  expect(result.repeated.results.map((entry:any)=>entry.already_read)).toEqual([true,true,true,true]);
});

test('digital PDF Stream geometry maps every exact source row across repeated page headers',async({page})=>{
  test.setTimeout(120000);
  await boot(page);
  const root=path.resolve('e2e-aurora/fixtures/agent-first-pass');
  const bytes=Array.from(fs.readFileSync(path.join(root,'valid/03-rio-claro-2023-2025.pdf')));
  const expected=JSON.parse(fs.readFileSync(path.join(root,'ground-truth.json'),'utf8')).banks['03-rio-claro'];
  const result=await page.evaluate(async({bytes,expected}:any)=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('rio-claro-digital.pdf',Uint8Array.from(bytes),'application/pdf');
    const pages=9,candidates:any[]=[];
    for(let start=1;start<=pages;start+=6){
      const sources=Array.from({length:Math.min(6,pages-start+1)},(_,i)=>({file_id:file.file_id,page:start+i}));
      const batch=await sdk.tool('inspect_ledger').run({sources});
      for(const result of batch.results){
        if(!result.ok)throw new Error(JSON.stringify(result));
        candidates.push(...result.source_rows.map((row:any)=>row.movement_candidate).filter(Boolean));
      }
    }
    const movements=candidates.map((candidate:any)=>{
      const expectedRow=expected.find((row:any)=>row.date===candidate.date&&row.description===candidate.description);
      if(!expectedRow)throw new Error(`No oracle row for ${candidate.date} ${candidate.description}`);
      return {source:candidate.source,account:expectedRow.account,direction:expectedRow.amount<0?'debit':'credit',category:'QA movimiento',occurrence:1};
    });
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements,complete_file:true});
    const rows:any[]=[];let offset=0;
    while(true){const result=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'',limit:100,offset});rows.push(...result.rows);if(result.next===null)break;offset=result.next;}
    return {candidateCount:candidates.length,receipt,rows:rows.map((row:any)=>({date:row.date,description:row.description,amount:row.amount,currency:row.currency,account:row.account,sourceRefs:row.sourceRefs}))};
  },{bytes,expected});
  expect(result.candidateCount).toBe(expected.length);
  expect(result.receipt).toMatchObject({accepted_count:expected.length,rejected_count:0,complete:true});
  expect(result.rows).toHaveLength(expected.length);
  const byKey=new Map(result.rows.map((row:any)=>[`${row.date}|${row.description}`,row]));
  for(const wanted of expected){
    const actual:any=byKey.get(`${wanted.date}|${wanted.description}`);
    expect(actual).toMatchObject({amount:wanted.amount,currency:wanted.currency,account:wanted.account});
    expect(actual.sourceRefs).toHaveLength(1);
    expect(actual.sourceRefs[0]).toMatchObject({file_id:result.receipt.file_id,file_name:'rio-claro-digital.pdf'});
  }
});

test('partial rejection retains source evidence and accepts corrected rows idempotently',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const file=sdk.stage('partial-retry.csv',new TextEncoder().encode('date,description,amount,currency,account\n2025-02-03,Alquiler,-12000,UYU,Cuenta hogar\n2025-02-04,UTE,-1900,UYU,Cuenta hogar\n'));
    const firstEvidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
    const rows=[
      {date:'2025-02-03',description:'Alquiler',amount:-12000,currency:'UYU',account:'Cuenta hogar',category:'Vivienda',source:{sheet:1,row:2,occurrence:1}},
      {date:'2025-02-04',description:'UTE',amount:-1900,currency:'XY',account:'Cuenta hogar',category:'Servicios',source:{sheet:1,row:99,occurrence:1}}
    ];
    const first=await sdk.tool('import_statement').run({file_id:file.file_id,movements:rows,complete_file:true});
    const retryEvidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1,retry:true});
    const corrected=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[{...rows[1],source:{sheet:1,row:3,occurrence:1}}],complete_file:true});
    const finalRetry=await sdk.tool('import_statement').run({file_id:file.file_id,movements:rows.map((r:any,i:number)=>i?{...r,source:{sheet:1,row:3,occurrence:1}}:r),complete_file:true});
    const ledger=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Alquiler',currency:'UYU'});
    const ute=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'UTE',currency:'UYU'});
    return {firstEvidence,first,retryEvidence,corrected,finalRetry,ledger,ute};
  });
  expect(result.firstEvidence.ok).toBe(true);
  expect(result.first).toMatchObject({accepted_count:1,rejected_count:1,complete:false});
  expect(result.retryEvidence.ok).toBe(true);
  expect(result.corrected).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.finalRetry.accepted.every((entry:any)=>entry.duplicate)).toBe(true);
  expect(result.ledger.rows.some((r:any)=>r.description==='Alquiler'&&r.amount===-12000&&r.currency==='UYU'&&r.account==='Cuenta hogar')).toBe(true);
  expect(result.ute.rows.some((r:any)=>r.description==='UTE'&&r.amount===-1900&&r.currency==='UYU'&&r.account==='Cuenta hogar')).toBe(true);
});

test('category-pending source stays available until verified free-text categorization completes it',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const file=sdk.stage('pending-category.csv',new TextEncoder().encode('date,description,amount,currency,account\n2025-02-05,Repuesto bicicleta,-88,UYU,Cuenta hogar\n'));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,complete_file:true,movements:[{date:'2025-02-05',description:'Repuesto bicicleta',amount:-88,currency:'UYU',account:'Cuenta hogar',category:'',source:{sheet:1,row:2,occurrence:1}}]});
    const retryEvidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1,retry:true});
    const categorized=await sdk.tool('categorize_movements').run({assignments:[{category:'Mantenimiento de bicicleta',row_ids:receipt.pending_category_ids}]});
    const closed=await sdk.tool('import_statement').run({file_id:file.file_id,complete_file:true,movements:[]});
    const afterRelease=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
    return {evidence,receipt,retryEvidence,categorized,closed,afterRelease};
  });
  expect(result.evidence.ok).toBe(true);
  expect(result.receipt).toMatchObject({accepted_count:1,complete:false,coverage:{complete:true}});
  expect(result.receipt.pending_category_ids).toHaveLength(1);
  expect(result.retryEvidence.ok).toBe(true);
  expect(result.categorized.updated_ids).toEqual(result.receipt.pending_category_ids);
  expect(result.closed.complete).toBe(true);
  expect(result.afterRelease.ok).toBe(true);
});

test('CSV, TSV, TXT, XLSX, XLS and ODS share exact source and append contracts',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const cases=[
      {name:'contract.csv',text:'date,description,amount,currency,account\n2025-03-01,CSV fila,-25.50,UYU,Cuenta CSV'},
      {name:'contract.tsv',text:'date\tdescription\tamount\tcurrency\taccount\n2025-03-02\tTSV fila\t-26.50\tUYU\tCuenta TSV'},
      {name:'contract.txt',text:'date,description,amount,currency,account\n2025-03-03,TXT fila,-27.50,UYU,Cuenta TXT'}
    ];
    const outcomes=[];
    for(const item of cases){
      const file=sdk.stage(item.name,new TextEncoder().encode(item.text));
      const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
      const row=evidence.rows[1].rawCells;
      const movement={date:row[0],description:row[1],amount:Number(row[2]),currency:row[3],account:row[4],category:'Prueba de formato',source:{sheet:1,row:2,occurrence:1}};
      const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[movement],complete_file:true});
      outcomes.push({name:item.name,evidence,receipt,movement});
    }
    const xlsxFile=sdk.stage('seed.xlsx',new TextEncoder().encode('date,description\n2025-03-04,semilla'));
    const seed=await sdk.tool('inspect_ledger').run({file_id:xlsxFile.file_id,kind:'file',sheet:1});
    const X=(window as any).XLSX;
    for(const bookType of ['xlsx','xls','ods']){
      const wb=X.utils.book_new();X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet([
        ['date','description','amount','currency','account'],
        [`2025-03-0${bookType==='xlsx'?4:bookType==='xls'?5:6}`,`${bookType.toUpperCase()} fila`,-30.5,'USD',`Cuenta ${bookType}`]
      ]),'Movimientos');
      const bytes=X.write(wb,{type:'array',bookType});
      const file=sdk.stage(`contract.${bookType}`,new Uint8Array(bytes));
      const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
      const row=evidence.rows[1].rawCells;
      const movement={date:row[0],description:row[1],amount:Number(row[2]),currency:row[3],account:row[4],category:'Prueba de formato',source:{sheet:1,row:2,occurrence:1}};
      const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[movement],complete_file:true});
      outcomes.push({name:file.name,evidence,receipt,movement});
    }
    return {outcomes,xlsxLibrary:!!X,seed:seed.ok};
  });
  expect(result.xlsxLibrary).toBe(true);
  expect(result.outcomes).toHaveLength(6);
  for(const item of result.outcomes){
    expect(item.evidence.ok,item.name).toBe(true);
    expect(item.receipt,`${item.name}: ${JSON.stringify(item.receipt.rejected)}`).toMatchObject({ok:true,accepted_count:1,rejected_count:0,complete:true});
    expect(item.receipt.new_rows[0]).toMatchObject({description:item.movement.description,amount:item.movement.amount,currency:item.movement.currency,account:item.movement.account,category:'Prueba de formato'});
  }
});

test('official SheetJS build parses hostile comment references without changing Object.prototype',async({page})=>{
  await boot(page);
  const bytes=Array.from(fs.readFileSync(path.resolve('e2e-aurora/fixtures/agent-first-pass/invalid/prototype-pollution.xlsx')));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk;
    const before=Object.getOwnPropertyNames(Object.prototype).sort();
    const file=sdk.stage('prototype-pollution.xlsx',Uint8Array.from(bytes));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
    return {version:(window as any).XLSX?.version,evidence,unchanged:JSON.stringify(before)===JSON.stringify(Object.getOwnPropertyNames(Object.prototype).sort()),polluted:(Object.prototype as any).polluted};
  },bytes);
  expect(result.version).toBe('0.20.3');
  expect(result.evidence.ok).toBe(true);
  expect(result.unchanged).toBe(true);
  expect(result.polluted).toBeUndefined();
});

test('PNG image contract passes; malformed formats return file errors and other evidence reads stay read-only',async({page})=>{
  await boot(page);
  const root=path.resolve('e2e-aurora/fixtures/agent-first-pass');
  const pngBytes=Array.from(fs.readFileSync(path.join(root,'valid/04-nacar-statement-1-of-6.jpg')));
  const negatives=['blank.csv','blank.pdf','blank.jpg','blank.xlsx','header-only.csv','header-only.txt','no-movements.csv','corrupt.pdf','corrupt.jpg','corrupt.xlsx','unsupported.zip','unsupported.docx','wrong-extension.jpg','not-a-statement.txt','unrelated-menu.pdf','unrelated-car.jpg']
    .map(name=>({name,bytes:Array.from(fs.readFileSync(path.join(root,'invalid',name)))}));
  const result=await page.evaluate(async({pngBytes,negatives}:any)=>{
    const sdk=(window as any).AV.sdk;
    const before=(window as any).AV.TX.txns.length;
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(pngBytes)],{type:'image/jpeg'}));
    const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap,0,0);bitmap.close();
    const png=await new Promise<Uint8Array>((resolve,reject)=>canvas.toBlob(async blob=>blob?resolve(new Uint8Array(await blob.arrayBuffer())):reject(new Error('PNG encode failed')),'image/png'));
    const file=sdk.stage('converted-page.png',png);
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1});
    const imageCount=evidence._images?.length||0;delete evidence._images;
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[{date:'2025-03-07',description:'Pago PNG',amount:120,direction:'credit',currency:'UYU',account:'Cuenta PNG',category:'Ajustes',source:{page:1,row:1,occurrence:1}}],page_counts:[{page:1,movement_count:1}],complete_file:true});
    const failures=[];
    for(const item of negatives){
      const staged=sdk.stage(item.name,Uint8Array.from(item.bytes));
      if(!staged.ok){failures.push({name:item.name,ok:false,reason:staged.reason});continue;}
      const read=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page:1,sheet:1});
      failures.push({name:item.name,ok:read.ok,reason:read.reason});
      sdk.forgetFiles(staged.file_id);
    }
    return {evidence,imageCount,receipt,failures,before,after:(window as any).AV.TX.txns.length};
  },{pngBytes,negatives});
  expect(result.evidence.ok).toBe(true);
  expect(result.evidence.manifest.format).toBe('image');
  expect(result.imageCount).toBe(1);
  expect(result.receipt).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.failures.map((x:any)=>x.name)).toEqual(negatives.map(x=>x.name));
  const hardFailures=new Set(['blank.pdf','blank.jpg','blank.xlsx','corrupt.pdf','corrupt.jpg','corrupt.xlsx','unsupported.zip','unsupported.docx','wrong-extension.jpg']);
  expect(result.failures.filter((x:any)=>hardFailures.has(x.name)&&x.ok),JSON.stringify(result.failures)).toEqual([]);
  expect(result.failures.filter((x:any)=>hardFailures.has(x.name)).every((x:any)=>typeof x.reason==='string')).toBe(true);
  expect(result.failures.filter((x:any)=>['blank.csv','header-only.csv','header-only.txt','not-a-statement.txt'].includes(x.name)&&x.ok).map((x:any)=>x.name)).toEqual(['blank.csv','header-only.csv','header-only.txt','not-a-statement.txt']);
  expect(result.after).toBe(result.before+1);
});

test('posted amounts, dual-currency payments, inferred insurance dates and financing exclusions stay exact',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const csv='date,description,amount,currency,account\n2025-03-21,Compra tienda,-487.25,UYU,Tarjeta de prueba\n2025-03-22,PAGO TARJETA,1000,UYU,Tarjeta de prueba\n2025-03-22,PAGO TARJETA,25,USD,Tarjeta de prueba\n2025-03-31,Seguro de vida sin fecha,-95,UYU,Tarjeta de prueba\n2025-03-22,Oferta de financiación 3 cuotas,300,UYU,Tarjeta de prueba\n';
    const file=sdk.stage('semantic-evidence.csv',new TextEncoder().encode(csv));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1});
    const movements=[2,3,4,5].map((row,index)=>({category:['Compras','Pago de tarjeta','Pago de tarjeta','Seguros'][index],source:{sheet:1,row,occurrence:1}}));
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,movements,complete_file:true});
    const ledger=await Promise.all(['Compra tienda','PAGO TARJETA','Seguro de vida sin fecha'].map(contains=>sdk.tool('inspect_ledger').run({kind:'rows',contains})));
    return {evidence,receipt,ledger};
  });
  expect(result.evidence.rows[1].rawCells.slice(2)).toEqual(['-487.25','UYU','Tarjeta de prueba']);
  expect(result.evidence.parsed_movement_rows).toBe(4);
  expect(result.evidence.rows.find((row:any)=>row.rawCells?.[1]==='Oferta de financiación 3 cuotas')?.movement_candidate).toBeUndefined();
  expect(result.receipt).toMatchObject({accepted_count:4,rejected_count:0,complete:true});
  const rows=result.ledger.flatMap((r:any)=>r.rows).filter((r:any)=>['Compra tienda','PAGO TARJETA','Seguro de vida sin fecha'].includes(r.description));
  expect(rows.map((r:any)=>[r.date,r.description,r.amount,r.currency,r.account,r.category])).toEqual([
    ['2025-03-21','Compra tienda',-487.25,'UYU','Tarjeta de prueba','Compras'],
    ['2025-03-22','PAGO TARJETA',1000,'UYU','Tarjeta de prueba','Pago de tarjeta'],
    ['2025-03-22','PAGO TARJETA',25,'USD','Tarjeta de prueba','Pago de tarjeta'],
    ['2025-03-31','Seguro de vida sin fecha',-95,'UYU','Tarjeta de prueba','Seguros']
  ]);
  expect(rows.some((r:any)=>r.description==='Oferta de financiación 3 cuotas')).toBe(false);
});
