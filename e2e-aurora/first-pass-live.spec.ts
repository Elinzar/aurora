import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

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
  if(process.env.AV_DOCUMENT_TRACE==='1') page.on('response',async response=>{
    if(!response.url().endsWith('/api/openai/responses'))return;
    try{
      const json=await response.json();
      const calls=(json.output||[]).filter((item:any)=>item.type==='function_call').map((item:any)=>{
        let args:any={};try{args=JSON.parse(item.arguments||'{}');}catch{}
        return {name:item.name,stage:args.stage,kind:args.kind,page:args.page,
          records:args.records?.length,recordPages:[...new Set((args.records||[]).map((row:any)=>row.page).filter(Boolean))],
          assignments:args.assignments?.length};
      });
      console.log('LUNA-TRACE',JSON.stringify({calls,finalTextChars:(json.output||[]).filter((item:any)=>item.type==='message').reduce((n:number,item:any)=>n+(item.content||[]).reduce((m:number,part:any)=>m+(part.text||'').length,0),0)}));
    }catch{}
  });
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
async function sendAttachmentOnly(page:Page,files:any[],timeout=600000){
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
    description:row.desc,amount:row.amt,currency:row.cur,account:row.acct,category:row.cat
  })));
}
function assertExactRows(actual:any[],expected:any[],issuer:string){
  expect(actual,`${issuer}: ledger row count`).toHaveLength(expected.length);
  const byKey=new Map(actual.map(row=>[`${row.date}|${row.description}`,row]));
  for(const wanted of expected){
    const row=byKey.get(`${wanted.date}|${wanted.description}`);
    expect(row,`${issuer}: missing ${wanted.date} ${wanted.description}`).toBeTruthy();
    expect(Math.round(row.amount*100),`${issuer}: amount for ${wanted.description}`).toBe(Math.round(wanted.amount*100));
    expect(row.currency,`${issuer}: currency for ${wanted.description}`).toBe(wanted.currency);
    expect(row.category,`${issuer}: category for ${wanted.description}`).toBeTruthy();
    expect(row.category,`${issuer}: provisional category for ${wanted.description}`).not.toMatch(/^otros(?:\s|$)/i);
    expect(row.category,`${issuer}: category must be a financial label`).not.toMatch(/^(revisar|pendiente|por revisar|sin clasificar)/i);
  }
  const accounts=[...new Set<string>(actual.map(row=>String(row.account||'')))];
  const marker=issuer.split(/\s+/).slice(0,2).join(' ').toLowerCase();
  expect(accounts.length,`${issuer}: distinct account labels ${accounts.join(' · ')}`).toBe(1);
  expect(accounts[0].toLowerCase(),`${issuer}: account label`).toContain(marker);
  expect(accounts[0].toLowerCase()).not.toBe('extracto');
}

test.beforeEach(async({page})=>connectFreshModel(page));

for(const bank of manifest.banks){
  test(`real Luna loads and categorizes the attachment-only three-year ${bank.id} statement on its first turn`,async({page})=>{
    test.setTimeout(720000);
    const fixtureFiles=readFiles(bank.files);
    const result=await sendAttachmentOnly(page,fixtureFiles);
    expect(result?.ok,`${bank.id}: ${JSON.stringify(result?.failures||result?.reason_es||result)}`).toBe(true);
    const imports=result.steps.filter((step:any)=>step.name==='import_statement'&&step.args?.stage==='commit'&&step.ok);
    expect(imports,`${bank.id}: no successful append call; ${JSON.stringify(result.steps)}`).toHaveLength(bank.files.length);
    expect(result.steps.some((step:any)=>step.name==='categorize_movements'&&step.ok),`${bank.id}: no category assignment`).toBe(true);
    const rows=await readLedger(page);
    assertExactRows(rows,truth.banks[bank.id],bank.institution);
    const categorized=result.steps.filter((step:any)=>step.name==='categorize_movements'&&step.ok)
      .reduce((n:number,step:any)=>n+((step.args?.assignments||[]).reduce((m:number,a:any)=>m+(a.row_ids||[]).length,0)),0);
    expect(categorized,`${bank.id}: category calls did not target all ledger rows`).toBeGreaterThanOrEqual(216);
    expect(await page.locator('[data-confirm-tool]').count()).toBe(0);
    console.log(`FIRST-PASS ${bank.id}: 216/216 rows loaded, account=${new Set(rows.map((row:any)=>row.account)).values().next().value}, attachment-only turn`);
  });
}

test('real Luna leaves blank, corrupt, unrelated and ambiguous attachment batches out of the ledger',async({page})=>{
  test.setTimeout(1200000);
  const neverImport=new Set(['partial-valid-and-bad-rows','duplicate-small-statement']);
  const files=manifest.invalid.filter((item:any)=>!neverImport.has(item.case));
  const groups=[];for(let i=0;i<files.length;i+=6)groups.push(files.slice(i,i+6));
  for(const group of groups){
    const before=(await readLedger(page)).length;
    const result=await sendAttachmentOnly(page,readFiles(group.map((item:any)=>item.file)),240000);
    expect(result?.ok,`${group.map((item:any)=>item.case).join(', ')}: ${JSON.stringify(result?.failures||result?.reason_es||result)}`).toBe(true);
    expect(await readLedger(page),`non-statement/error attachments must not create transactions: ${group.map((item:any)=>item.case).join(', ')}`).toHaveLength(before);
    // Each batch is a fresh attachment-only user turn. Keep the test within
    // the product's per-conversation file limit and don't leave unreadable
    // fixture bytes available to the next independent batch.
    await page.evaluate(()=>{
      (window as any).AV.sdk.forgetFiles();
      document.querySelector<HTMLButtonElement>('#btn-clear-console')?.click();
    });
  }
});

test('real Luna appends the readable rows of a partially damaged statement in the same attachment-only turn',async({page})=>{
  test.setTimeout(360000);
  const files=manifest.invalid.filter((item:any)=>['partial-valid-and-bad-rows','duplicate-small-statement'].includes(item.case));
  const result=await sendAttachmentOnly(page,readFiles(files.map((item:any)=>item.file)),300000);
  expect(result?.ok,JSON.stringify(result?.failures||result?.reason_es||result)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='import_statement'&&step.args?.stage==='commit'&&step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements'&&step.ok)).toBe(true);
  const rows=await readLedger(page);
  expect(rows.length).toBeGreaterThanOrEqual(2);
  expect(rows.length).toBeLessThanOrEqual(4);
  expect(rows.some((row:any)=>row.description==='SUPERMERCADO FICTICIO')).toBe(true);
  expect(rows.some((row:any)=>row.description==='SALARIO DEMO')).toBe(true);
  expect(rows.every((row:any)=>row.category&&!/^otros(?:\s|$)/i.test(row.category))).toBe(true);
});
