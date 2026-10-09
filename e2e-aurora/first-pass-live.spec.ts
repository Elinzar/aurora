import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT=path.resolve(process.env.AV_FIRST_PASS_FIXTURES||'e2e-aurora/fixtures/agent-first-pass');
const origin=process.env.AV_DOCUMENT_HOST||'http://127.0.0.1:4399';
const manifest=JSON.parse(fs.readFileSync(path.join(ROOT,'manifest.json'),'utf8'));
const truth=JSON.parse(fs.readFileSync(path.join(ROOT,'ground-truth.json'),'utf8'));

function mime(name:string){
  const ext=path.extname(name).toLowerCase();
  return ({'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.pdf':'application/pdf','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','.xls':'application/vnd.ms-excel','.ods':'application/vnd.oasis.opendocument.spreadsheet','.csv':'text/csv','.txt':'text/plain'} as Record<string,string>)[ext]||'application/octet-stream';
}
function readFiles(paths:string[]){
  return paths.map(name=>({name:path.basename(name),bytes:Array.from(fs.readFileSync(path.join(ROOT,name))),mime:mime(name)}));
}
async function connectFreshModel(page:Page){
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Run through the isolated Deno host with --live.');
  if(process.env.AV_DOCUMENT_TRACE==='1')page.on('console',message=>{if(message.text().startsWith('LUNA-TRACE'))console.log(message.text());});
  if(process.env.AV_DOCUMENT_TRACE==='1'){
    let requestNumber=0;
    page.on('request',request=>{
      if(!request.url().endsWith('/api/openai/responses'))return;
      try{
        const body=request.postDataJSON();
        const outputs=(body.input||[]).filter((item:any)=>item.type==='function_call_output');
        const calls=(body.input||[]).filter((item:any)=>item.type==='function_call');
        const byId=new Map<string,any>(calls.map((item:any)=>[item.call_id,item]));
        const shortCall=(item:any)=>{
          let args:any={};try{args=JSON.parse(item.arguments||'{}');}catch{}
          return {name:item.name,stage:args.stage,file_id:args.file_id,extract_id:args.extract_id,
            kind:args.kind,view:args.view,page:args.page,records:args.records?.length,
            movements:args.movements?.length,
            statements:(args.statements||[]).map((statement:any)=>({file_id:statement.file_id,movements:statement.movements?.length,complete_file:statement.complete_file})),
            recordPages:[...new Set([...(args.records||[]),...(args.movements||[])].map((row:any)=>row.source?.page||row.source?.sheet||row.page).filter(Boolean))],
            assignments:args.assignments?.length,assignedRows:(args.assignments||[]).reduce((n:number,a:any)=>n+(a.row_ids||[]).length,0)};
        };
        const shortOutput=(item:any)=>{
          let value:any={};try{value=JSON.parse(item.output||'{}');}catch{}
          const coverage=value.sourceCoverage||value.recovery||{};
          const rows=Array.isArray(value.results)?value.results:[value];
          return {name:byId.get(item.call_id)?.name,ok:value.ok,reason:value.reason,extract_id:value.extract_id,
            rows:value.rows?.length??value.row_count??value.count,page_count:value.page_count,
            page:value.page,pages:value.pages,pending_pages:value.pending_pages??coverage.pending_pages,
            complete:value.complete??coverage.complete,accepted:value.accepted_count,rejected:value.rejected_count,
            omitted:value.omitted_source_locations?.length,missing:coverage.missing_source_ids?.length,
            results:rows.length>1?rows.map((row:any)=>({file_id:row.file_id,ok:row.ok,complete:row.complete,accepted:row.accepted_count,rejected:row.rejected_count,omitted:row.omitted_source_locations?.length,reason:row.reason})):undefined,
            next:value.next,totalLines:value.totalLines};
        };
        console.log('LUNA-TRACE REQUEST',JSON.stringify({number:++requestNumber,
          priorToolOutputs:outputs.length,lastCalls:calls.slice(-8).map(shortCall),
          lastResults:outputs.slice(-8).map(shortOutput)}));
      }catch{console.log('LUNA-TRACE REQUEST',JSON.stringify({number:++requestNumber,body:'unreadable'}));}
    });
    page.on('response',async response=>{
      if(!response.url().endsWith('/api/openai/responses'))return;
      try{
        await response.finished();
        const stream=(await response.body()).toString('utf8');
        const events=stream.split(/\r?\n\r?\n/).flatMap((frame:string)=>{
          const data=frame.split(/\r?\n/).filter((line:string)=>line.startsWith('data:'))
            .map((line:string)=>line.slice(5).trimStart()).join('\n');
          try{return data&&data!=='[DONE]'?[JSON.parse(data)]:[];}catch{return [];}
        });
        const items=events.filter((event:any)=>event.type==='response.output_item.done').map((event:any)=>event.item);
        const calls=items.filter((item:any)=>item?.type==='function_call').map((item:any)=>{
          let args:any={};try{args=JSON.parse(item.arguments||'{}');}catch{}
          return {name:item.name,stage:args.stage,file_id:args.file_id,extract_id:args.extract_id,
            kind:args.kind,page:args.page,records:args.records?.length,
            recordPages:[...new Set((args.records||[]).map((row:any)=>row.page).filter(Boolean))],
            assignments:args.assignments?.length};
        });
        const terminal=events.find((event:any)=>/^response\.(completed|failed|incomplete)$/.test(event.type)||event.type==='error');
        const text=(items||[]).filter((item:any)=>item?.type==='message').reduce((n:number,item:any)=>n+
          (item.content||[]).reduce((m:number,part:any)=>m+(part.text||'').length,0),0);
        console.log('LUNA-TRACE RESPONSE',JSON.stringify({status:response.status(),calls,textChars:text,
          terminal:terminal?.type,error:terminal?.response?.error?.message||terminal?.error?.message}));
      }catch(error){console.log('LUNA-TRACE RESPONSE',JSON.stringify({status:response.status(),error:String(error)}));}
    });
  }
  await page.route('**/api/bridge/vault_*',route=>route.fulfill({status:200,contentType:'application/json',body:'{"ok":false}'}));
  await page.goto(origin);
  await page.waitForFunction(()=>(window as any).AV?.chat&&(window as any).AV.sdk.config().provider==='chatgpt',null,{timeout:90000});
  await page.evaluate(async()=>{
    const av=(window as any).AV;await av.ready;
    av.sdk.forgetFiles();av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    av.sdk.configure({model:'gpt-6-luna'});
    (window as any).firstPassTurnDone=false;
  });
}
async function sendAttachmentOnly(page:Page,files:any[],timeout=1200000){
  await page.evaluate(files=>{
    const attachments=files.map(({name,mime,bytes}:any)=>new File([Uint8Array.from(bytes)],name,{type:mime}));
    (window as any).firstPassTurnDone=false;
    (window as any).AV.chat.send({files:attachments}).then((result:any)=>{
      (window as any).firstPassTurn=result;(window as any).firstPassTurnDone=true;
    }).catch((error:any)=>{
      (window as any).firstPassTurn={ok:false,reason:'send-failed',reason_es:String(error)};
      (window as any).firstPassTurnDone=true;
    });
  },files);
  await page.waitForFunction(()=>(window as any).firstPassTurnDone||document.querySelector('[data-confirm-tool]'),null,{timeout});
  const pending=await page.locator('[data-confirm-tool]').count();
  expect(pending,'attachment-only import must not stop for another approval').toBe(0);
  return page.evaluate(()=>(window as any).firstPassTurn);
}
function readLedger(page:Page){
  return page.evaluate(()=>(window as any).AV.TX.txns.map((row:any)=>({
    date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),
    description:row.desc,amount:row.amt,currency:row.cur,account:row.acct,category:row.cat,sourceRefs:row.sourceRefs||[]
  })));
}
function assertProvenance(actual:any[],bank:any,files:any[],result:any){
  const attached=new Map<string,string>((result.attachments||[]).map((file:any)=>[String(file.file_id),String(file.name)]));
  const hashes=new Map(files.map((file:any)=>[file.name,createHash('sha256').update(Uint8Array.from(file.bytes)).digest('hex')]));
  const refs=new Set<string>();
  for(const row of actual){
    expect(row.sourceRefs,`${bank.id}: source refs for ${row.description}`).toHaveLength(1);
    const ref=row.sourceRefs[0];
    expect(ref.file_id,`${bank.id}: source file ID`).toBeTruthy();
    const name=attached.get(ref.file_id);
    expect(name,`${bank.id}: source file belongs to this upload`).toBeTruthy();
    expect(name,`${bank.id}: allowed source name`).toBeTruthy();
    expect(hashes.has(name),`${bank.id}: source file name`).toBe(true);
    expect(ref.file_name,`${bank.id}: source file name in reference`).toBe(name);
    expect(ref.source_sha256,`${bank.id}: exact source hash`).toBe(hashes.get(name));
    expect(ref.source_sha256).toMatch(/^[a-f0-9]{64}$/);
    const pageOrSheet=Number(ref.page||ref.sheet);
    const sourceRow=Number(ref.row);
    expect(Number.isInteger(pageOrSheet)&&pageOrSheet>=1&&pageOrSheet<=20,`${bank.id}: source page/sheet in range`).toBe(true);
    expect(Number.isInteger(sourceRow)&&sourceRow>=1&&sourceRow<=500,`${bank.id}: source row in range`).toBe(true);
    const occurrence=Number(ref.occurrence||1);
    expect(Number.isInteger(occurrence)&&occurrence>=1,`${bank.id}: source occurrence`).toBe(true);
    const key=[ref.file_id,ref.page||`s${ref.sheet}`,sourceRow,occurrence].join(':');
    expect(refs.has(key),`${bank.id}: duplicate source location+occurrence ${key}`).toBe(false);
    refs.add(key);
  }
}
function assertExactRows(actual:any[],expected:any[],issuer:string){
  expect(actual,`${issuer}: ledger row count`).toHaveLength(expected.length);
  const key=(row:any)=>`${row.date}|${row.description}`;
  const expectedKeys=expected.map(key);
  expect(new Set(expectedKeys).size,`${issuer}: fixture contains unique source rows`).toBe(expected.length);
  const actualKeys=actual.map(key);
  expect(new Set(actualKeys).size,`${issuer}: duplicate movements in the ledger`).toBe(actual.length);
  const byKey=new Map(actual.map(row=>[key(row),row]));
  for(const wanted of expected){
    const row=byKey.get(`${wanted.date}|${wanted.description}`);
    expect(row,`${issuer}: missing ${wanted.date} ${wanted.description}`).toBeTruthy();
    expect(Math.round(row.amount*100),`${issuer}: amount for ${wanted.description}`).toBe(Math.round(wanted.amount*100));
    expect(row.currency,`${issuer}: currency for ${wanted.description}`).toBe(wanted.currency);
    const categoryClass=/^SUPERMERCADO CEIBO/.test(wanted.description)?/supermercad|comida|hogar/i
      :/^UTE ENERGIA/.test(wanted.description)?/electricidad|servicios/i
      :/^FARMACIA/.test(wanted.description)?/farmacia|salud/i
      :/^SALARIO/.test(wanted.description)?/sueldo|ingreso|salario/i
      :/^TRANSPORTE/.test(wanted.description)?/transporte/i
      :/^REINTEGRO/.test(wanted.description)?/cr[eé]dito|reintegro|devoluci[oó]n|supermercad/i:null;
    expect(row.category,`${issuer}: semantic category class for ${wanted.description}`).toMatch(categoryClass||/.+/);
    expect(row.category,`${issuer}: provisional category for ${wanted.description}`).not.toMatch(/^otros(?:\s|$)/i);
    expect(row.category,`${issuer}: category must be a financial label`).not.toMatch(/^(revisar|pendiente|por revisar|sin clasificar)/i);
  }
  const accounts=[...new Set<string>(actual.map(row=>String(row.account||'')))];
  const marker=issuer.split(/\s+/).slice(0,2).join(' ').toLowerCase();
  expect(accounts.length,`${issuer}: distinct account labels ${accounts.join(' · ')}`).toBe(1);
  expect(accounts[0],`${issuer}: exact account label`).toBe(expected[0].account);
}

test.beforeEach(async({page})=>connectFreshModel(page));

for(const bank of manifest.banks){
  test(`real Luna loads and categorizes the attachment-only three-year ${bank.id} statement on its first turn`,async({page})=>{
    test.setTimeout(1500000);
    const fixtureFiles=readFiles(bank.files);
    const started=Date.now();
    const result=await sendAttachmentOnly(page,fixtureFiles);
    expect(result?.ok,`${bank.id}: ${JSON.stringify(result?.failures||result?.reason_es||result)}`).toBe(true);
    const imports=result.steps.filter((step:any)=>step.name==='import_statement'&&step.ok);
    const importedFileIds=new Set(imports.flatMap((step:any)=>Array.isArray(step.args?.statements)
      ?step.args.statements.map((statement:any)=>String(statement?.file_id||''))
      :[String(step.args?.file_id||'')]).filter(Boolean));
    expect(importedFileIds.size,`${bank.id}: no successful append for every source file; ${JSON.stringify(result.steps)}`).toBe(bank.files.length);
    expect((result.attachments||[]).filter((file:any)=>file.state==='committed'),`${bank.id}: every attachment must close as committed`).toHaveLength(bank.files.length);
    const rows=await readLedger(page);
    assertExactRows(rows,truth.banks[bank.id],bank.institution);
    assertProvenance(rows,bank,fixtureFiles,result);
    // assertExactRows verifies the final category on every row. The importer
    // can assign useful initial tags itself, so tool-call volume is not a
    // reliable proxy for category coverage.
    expect(await page.locator('[data-confirm-tool]').count()).toBe(0);
    const categoryCounts=Object.fromEntries([...new Set(rows.map((row:any)=>row.category))].map(category=>[category,rows.filter((row:any)=>row.category===category).length]));
    console.log(`FIRST-PASS ${JSON.stringify({bank:bank.id,expected:truth.banks[bank.id].length,actual:rows.length,account:new Set(rows.map((row:any)=>row.account)).values().next().value,categories:categoryCounts,elapsedMs:Date.now()-started,modelTurns:result.steps.length,toolCalls:result.steps.length,imports:imports.length,categorizeCalls:result.steps.filter((step:any)=>step.name==='categorize_movements').length,attachmentOnly:true})}`);
  });
}

const neverImport=new Set(['partial-valid-and-bad-rows','duplicate-small-statement']);
const invalidFiles=manifest.invalid.filter((item:any)=>!neverImport.has(item.case));
const invalidGroups=[];for(let i=0;i<invalidFiles.length;i+=6)invalidGroups.push(invalidFiles.slice(i,i+6));
for(const [index,group] of invalidGroups.entries()){
  const cases=group.map((item:any)=>item.case);
  test(`real Luna leaves invalid attachment batch ${index+1} out of the ledger (${cases.join(', ')})`,async({page})=>{
    test.setTimeout(360000);
    const result=await sendAttachmentOnly(page,readFiles(group.map((item:any)=>item.file)),300000);
    expect(result?.ok,`${cases.join(', ')}: ${JSON.stringify(result?.failures||result?.reason_es||result)}`).toBe(true);
    expect(await readLedger(page),`non-statement/error attachments must not create transactions: ${cases.join(', ')}`).toHaveLength(0);
  });
}

test('real Luna appends the readable rows of a partially damaged statement in the same attachment-only turn',async({page})=>{
  test.setTimeout(360000);
  const files=manifest.invalid.filter((item:any)=>['partial-valid-and-bad-rows','duplicate-small-statement'].includes(item.case));
  const result=await sendAttachmentOnly(page,readFiles(files.map((item:any)=>item.file)),300000);
  expect(result?.ok,JSON.stringify(result?.failures||result?.reason_es||result)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='import_statement'&&step.ok)).toBe(true);
  const rows=await readLedger(page);
  expect(rows.length).toBeGreaterThanOrEqual(2);
  expect(rows.length).toBeLessThanOrEqual(4);
  expect(rows.some((row:any)=>row.description==='SUPERMERCADO FICTICIO')).toBe(true);
  expect(rows.some((row:any)=>row.description==='SALARIO DEMO')).toBe(true);
  expect(rows.every((row:any)=>row.category&&!/^otros(?:\s|$)/i.test(row.category))).toBe(true);
});
