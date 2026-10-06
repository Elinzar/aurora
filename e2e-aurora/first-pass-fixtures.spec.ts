import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { mockChatGPT } from './chatgpt-fixture';

const APP=(process.env.AV_DOCUMENT_HOST||'http://localhost:4321')+'/index.html';
const ROOT=path.resolve('e2e-aurora/fixtures/agent-first-pass');
const manifest=JSON.parse(fs.readFileSync(path.join(ROOT,'manifest.json'),'utf8'));
const truth=JSON.parse(fs.readFileSync(path.join(ROOT,'ground-truth.json'),'utf8'));

async function bootEmptyLedger(page:Page){
  await mockChatGPT(page);
  await page.goto(APP);
  await page.waitForFunction(()=>!!(window as any).AV?.sdk);
  await page.evaluate(()=> (window as any).AV.ready);
  await page.evaluate(()=>{
    const av=(window as any).AV;
    av.sdk.forgetFiles();
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
  });
}

function compareRows(actual:any[],expected:any[],debug:any=null){
  expect(actual).toHaveLength(expected.length);
  const byKey=new Map(actual.map(row=>[`${row.date}|${row.description}`,row]));
  for(const wanted of expected){
    const got=byKey.get(`${wanted.date}|${wanted.description}`);
    expect(got,`missing ${wanted.date} ${wanted.description}; loaded sample: ${JSON.stringify(actual.slice(0,6))}; decoder: ${JSON.stringify(debug)}`).toBeTruthy();
    expect(Math.round(got.amount*100)).toBe(Math.round(wanted.amount*100));
    expect(got.currency).toBe(wanted.currency);
  }
}

for(const bank of manifest.banks){
  test(`first-pass import parses and appends all 216 rows: ${bank.id} (${bank.format})`,async({page})=>{
    await bootEmptyLedger(page);
    const expected=truth.banks[bank.id];
    const files=bank.files.map((name:string)=>({name,bytes:Array.from(fs.readFileSync(path.join(ROOT,name)))}));
    const visual=bank.format==='jpeg-multipage'||bank.format==='pdf-scanned-multipage';
    const result=await page.evaluate(async({files,expected,visual})=>{
      const av=(window as any).AV,sdk=av.sdk;
      const previews:any[]=[],commits:any[]=[];
      for(const [index,file] of files.entries()){
        const staged=sdk.stage(file.name,Uint8Array.from(file.bytes));
        if(visual){
          const pageCount=files[index].name.endsWith('.pdf')?6:1;
          let extractId:string|undefined;
          for(let page=1;page<=pageCount;page++){
            const inspected=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,view:'image',page});
            if(!inspected.ok)throw new Error(`Could not inspect ${file.name} page ${page}: ${JSON.stringify(inspected)}`);
            const rows=pageCount===1?expected.slice(index*36,(index+1)*36):expected.slice((page-1)*36,page*36);
            const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,extract_id:extractId,records:rows.map((row:any)=>({
              date:row.date,description:row.description,amount:row.amount,currency:row.currency,account:row.account,page
            }))});
            previews.push(preview);
            if(!preview.ok)throw new Error(`Could not stage ${file.name} page ${page}: ${JSON.stringify(preview)}`);
            extractId=preview.extract_id;
          }
          const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:extractId,mode:'append'});
          commits.push(committed);
        }else{
          const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
          previews.push(preview);
          if(!preview.ok||!preview.extract_id) throw new Error(`Could not preview ${file.name}: ${JSON.stringify(preview)}`);
          const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'append'});
          commits.push(committed);
        }
      }
      const label=String(expected[0].account||'');
      const all=av.TX.txns.map((row:any)=>({
        date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),
        description:row.desc,amount:row.amt,currency:row.cur,account:row.acct,category:row.cat
      }));
      const ids=commits.flatMap((commit:any)=>commit.new_rows||[]);
      const grouped=new Map<string,string[]>();
      for(const row of ids){
        const d=row.description.toUpperCase();
        const category=d.startsWith('SUPERMERCADO')?'Alimentación':d.startsWith('UTE ')?'Servicios del hogar':d.startsWith('FARMACIA')?'Salud':d.startsWith('SALARIO')?'Ingresos salariales':d.startsWith('TRANSPORTE')?'Transporte':d.startsWith('REINTEGRO')?'Reintegros de alimentación':'Sin categoría';
        grouped.set(category,[...(grouped.get(category)||[]),row.id]);
      }
      const categorization=await sdk.tool('categorize_movements').run({assignments:[...grouped].map(([category,row_ids])=>({category,row_ids}))});
      const categorized=av.TX.txns.map((row:any)=>({description:row.desc,category:row.cat}));
      const accountOptions=[...new Set<string>(all.map((row:any)=>String(row.account)))];
      const accountNeedle=label.split(/\s+/).slice(0,2).join(' ').toLowerCase();
      return {previews,commits,categorization,all,categorized,accountOptions,accountNeedle,uiCount:document.querySelector('#reg-count')?.textContent||''};
    },{files,expected,visual});

    expect(result.commits.every((commit:any)=>commit.ok),JSON.stringify({commits:result.commits,previews:result.previews})).toBe(true);
    expect(result.previews.every((preview:any)=>preview.ok),JSON.stringify(result.previews.filter((preview:any)=>!preview.ok))).toBe(true);
    compareRows(result.all,expected,result.previews);
    expect(result.accountOptions.length).toBe(1);
    expect(result.accountOptions[0].toLowerCase()).toContain(result.accountNeedle);
    expect(result.accountOptions[0].toLowerCase()).not.toMatch(/^extracto$/);
    expect(result.categorization.ok).toBe(true);
    expect(result.categorization.updated_row_ids).toHaveLength(216);
    expect(result.categorized.every((row:any)=>row.category&&!/^otros(?:\s|$)/i.test(row.category))).toBe(true);
  });
}

test('multipage visual imports keep the source open and refuse commit until every page is represented',async({page})=>{
  await bootEmptyLedger(page);
  const bank=manifest.banks.find((item:any)=>item.id==='08-sol');
  const expected=truth.banks['08-sol'];
  const bytes=Array.from(fs.readFileSync(path.join(ROOT,bank.files[0])));
  const result=await page.evaluate(async({bytes,expected,name})=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage(name,Uint8Array.from(bytes));
    const byPage=(page:number)=>expected.filter((row:any)=>Math.ceil(Number(row.description.match(/(\d{3})$/)?.[1]||0)/6)===page)
      .map((row:any)=>({...row,account:row.account,page}));
    const firstPage=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,view:'image',page:1});
    const first=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,records:byPage(1)});
    const unviewedEmpty=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,extract_id:first.extract_id,records:[],pages_without_movements:[2,3,4,5,6]});
    const blocked=await sdk.tool('import_statement').run({stage:'commit',extract_id:first.extract_id,mode:'append'});
    const countAfterBlocked=(window as any).AV.TX.txns.length;
    const inspections=[],batches=[];
    for(let page=2;page<=6;page++){
      inspections.push(await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,view:'image',page}));
      batches.push(await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,extract_id:first.extract_id,records:byPage(page)}));
    }
    const complete=batches[batches.length-1];
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:first.extract_id,mode:'append'});
    return {firstPage,first,unviewedEmpty,blocked,countAfterBlocked,inspections:inspections.map((item:any)=>item.imagePages),batches: batches.map((item:any)=>({pages:item.pages_with_rows,pending:item.pending_pages})),complete,committed,rows:(window as any).AV.TX.txns.map((row:any)=>({description:row.desc,amount:row.amt,currency:row.cur,account:row.acct}))};
  },{bytes,expected,name:bank.files[0]});
  expect(result.firstPage.imagePages).toEqual([1]);
  expect(result.first.pending_pages).toEqual([2,3,4,5,6]);
  expect(result.unviewedEmpty.pending_pages).toEqual([2,3,4,5,6]);
  expect(result.unviewedEmpty.ignored_unviewed_pages).toEqual([2,3,4,5,6]);
  expect(result.blocked.reason).toBe('pages-pending');
  expect(result.countAfterBlocked).toBe(0);
  expect(result.inspections).toEqual([[2],[3],[4],[5],[6]]);
  expect(result.complete.pending_pages).toEqual([]);
  expect(result.committed.ok).toBe(true);
  expect(result.rows).toHaveLength(216);
});

for(const item of manifest.invalid){
  test(`negative handling: ${item.case} (${item.file})`,async({page})=>{
    await bootEmptyLedger(page);
    const bytes=Array.from(fs.readFileSync(path.join(ROOT,item.file)));
    const result=await page.evaluate(async({name,bytes,kind})=>{
      const av=(window as any).AV,sdk=av.sdk;
      const staged=sdk.stage(name,Uint8Array.from(bytes));
      const before=av.TX.txns.length;
      if(!staged?.ok)return {stageFailure:staged,preview:null,committed:null,before,after:av.TX.txns.length,rows:[]};
      const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
      const committed=kind==='partial-valid-and-bad-rows'&&preview.ok&&preview.extract_id
        ?await sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'append'}):null;
      return {stageFailure:null,preview,committed,before,after:av.TX.txns.length,rows:av.TX.txns.map((row:any)=>({description:row.desc,amount:row.amt,currency:row.cur}))};
    },{name:item.file,bytes,kind:item.case});
    if(item.case==='unsupported'){
      expect(result.stageFailure?.reason).toBe('unsupported-format');
      expect(result.after).toBe(result.before);
      return;
    }
    expect(result.stageFailure,JSON.stringify(result.stageFailure)).toBeNull();
    if(item.case==='partial-valid-and-bad-rows'){
      expect(result.committed?.ok,JSON.stringify(result.preview)).toBe(true);
      expect(result.after-result.before).toBe(2);
      expect(result.rows.map((row:any)=>row.description)).toContain('SUPERMERCADO FICTICIO');
      return;
    }
    if(item.file==='invalid/corrupt.jpg'){
      expect(result.preview).toMatchObject({ok:false,reason:'unreadable-image'});
      expect(result.preview?._images).toBeUndefined();
      expect(result.after).toBe(result.before);
      return;
    }
    if(item.case==='ambiguous-dollar'){
      expect(result.preview.ok).toBe(false);
      expect(result.preview.reason_es).toMatch(/moneda/i);
      expect(result.preview.rows).toBe(0);
      expect(result.after).toBe(result.before);
      return;
    }
    expect(result.after).toBe(result.before);
    const parseableForReview=['duplicate-small-statement','ambiguous-dollar'].includes(item.case);
    expect(result.preview.ok===false||result.preview.stage==='vision'||result.preview.rows===0||result.preview.verdict==='no'||parseableForReview,
      `${item.file}: ${JSON.stringify(result.preview)}`).toBe(true);
  });
}
