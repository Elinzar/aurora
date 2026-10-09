import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';
import { syntheticCsv, syntheticMixedScannedPdf, syntheticPdf, syntheticTruth, syntheticVisionJpeg, syntheticXlsx, type SyntheticRow } from './synthetic-statements';

const APP = 'http://localhost:4321/index.html';

async function boot(page: Page){
  await mockChatGPT(page);
  await page.goto(APP);
  await page.waitForFunction(() => !!(window as any).AV?.sdk);
  await page.evaluate(() => (window as any).AV.ready);
  await page.evaluate(() => {
    const av=(window as any).AV;
    av.sdk.forgetFiles();av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
  });
}

async function recoverAndRead(page:Page,name:string,bytes:number[]|string,expected:SyntheticRow[]){
  return page.evaluate(async ({name,bytes,expected})=>{
    const sdk=(window as any).AV.sdk;
    const input=typeof bytes==='string'?new TextEncoder().encode(bytes):Uint8Array.from(bytes);
    const staged=sdk.stage(name,input);
    const first=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet:1,page:1,limit:300});
    if(!first.ok)throw new Error(`Initial source inspection failed: ${JSON.stringify(first)}`);
    const manifest=first.manifest||{};
    const evidence:any[]=[];
    if(name.toLowerCase().endsWith('.pdf')){
      for(let page=1;page<=Number(manifest.pages||1);page++){
        const part=page===1?first:await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page,limit:300});
        if(!part.ok)throw new Error(`PDF page ${page} inspection failed: ${JSON.stringify(part)}`);
        evidence.push(part);
      }
    }else{
      for(let sheet=1;sheet<=Number(manifest.pages||1);sheet++){
        let offset=0;
        while(true){
          const part=sheet===1&&offset===0?first:await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet,offset,limit:300});
          if(!part.ok)throw new Error(`Sheet ${sheet} inspection failed: ${JSON.stringify(part)}`);
          evidence.push(part);
          if(part.next===null)break;
          offset=part.next;
        }
      }
    }
    const candidates=evidence.flatMap(part=>name.toLowerCase().endsWith('.pdf')
      ?(part.source_rows||[]).map((row:any)=>row.movement_candidate).filter(Boolean)
      :(part.rows||[]).map((row:any)=>row.movement_candidate).filter(Boolean));
    const movements:any[]=[];
    for(const wanted of expected){
      const candidate=candidates.find((row:any)=>row.date===wanted.date&&row.description===wanted.description);
    if(candidate){movements.push({source:candidate.source,account:candidate.account||'BROU',direction:wanted.amount<0?'debit':'credit',category:'Compras'});continue;}
      const sourceRow=evidence.flatMap(part=>part.source_rows||[]).find((row:any)=>String(row.text||'').includes(wanted.description));
      if(!sourceRow)throw new Error(`No inspected source row for ${wanted.description}`);
      const source=sourceRow.location||{};
      movements.push({date:wanted.date,description:wanted.description,amount:wanted.amount,direction:wanted.amount<0?'debit':'credit',
        currency:wanted.currency,account:'BROU',category:'Compras',source:{page:source.page,row:source.row,occurrence:1}});
    }
    const visualPages=[...new Set(evidence.flatMap(part=>part.imagePages||[]))];
    const pageCounts=visualPages.map((page:number)=>({page,movement_count:movements.filter(m=>Number(m.source.page||m.source.sheet)===page).length}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,page_counts:pageCounts,complete_file:true});
    const rows=[];let offset=0,next:number|null=null;
    do{
      const part=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',offset,limit:300});
      rows.push(...part.rows);next=part.next;offset=next??0;
    }while(next!==null);
    return {file:staged,evidence,manifest,candidates,receipt,rows};
  },{name,bytes,expected});
}

function expectExactRows(actual:any[],expected:SyntheticRow[]){
  expect(actual).toHaveLength(expected.length);
  const byDescription=new Map(actual.map(row=>[row.description,row]));
  for(const wanted of expected){
    const got=byDescription.get(wanted.description);
    expect(got).toBeTruthy();
    expect(got.date).toBe(wanted.date);
    expect(Math.round(got.amount*100)).toBe(Math.round(wanted.amount*100));
    expect(got.currency).toBe(wanted.currency);
  }
}

test('unprofiled headers return source evidence and refuse unsupported imported rows', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    const csv = [
      'Fecha,Detalle,Valor',
      '2026-09-01,Panadería ficticia,-125.50',
      '2026-09-02,Reembolso de prueba,40.00'
    ].join('\n');
    const staged=sdk.stage('unprofiled.csv',new TextEncoder().encode(csv));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet:1,limit:20});
    const movements=evidence.rows.map((row:any,index:number)=>({date:index?'2026-09-02':'2026-09-01',
      description:index?'Reembolso de prueba':'Panadería ficticia',amount:index?40:-125.5,currency:'UYU',account:'Cuenta de prueba',
      category:'Compras',source:{sheet:1,row:index+2,occurrence:1}}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'ficticia',currency:'UYU'});
    return {evidence,receipt,rows};
  });
  expect(result.evidence.ok).toBe(true);
  expect(result.evidence.rows).toHaveLength(3);
  expect(result.evidence.rows.filter((row:any)=>row.movement_candidate)).toHaveLength(0);
  expect(result.receipt).toMatchObject({ok:true,accepted_count:0,rejected_count:2,complete:false});
  expect(result.receipt.rejected.every((entry:any)=>entry.reason==='fila sin perfil de movimiento inequívoco')).toBe(true);
  expect(result.rows.total).toBe(0);
});

test('issuer metadata becomes the account name when recovery proposes generic Extracto',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const av=(window as any).AV,sdk=av.sdk;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const csv=[
      'BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY',
      'Fecha,Descripción,Importe,Moneda',
      '2026-09-01,Compra local,-12.50,UYU',
      '2026-09-02,Transferencia recibida,20.00,UYU'
    ].join('\n');
    const staged=sdk.stage('statement-with-issuer.csv',new TextEncoder().encode(csv));
    const stagedEvidence=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,sheet:1,limit:20});
    const movements=stagedEvidence.rows.filter((row:any)=>row.movement_candidate).map((row:any)=>({
      source:row.movement_candidate.source,account:'Banco República',category:'Compras'}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'',limit:10});
    const ocaFile=sdk.stage('oca-statement.csv',new TextEncoder().encode(csv.replace('BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY','OCA S.A.')));
    const ocaEvidence=await sdk.tool('inspect_ledger').run({kind:'file',file_id:ocaFile.file_id,sheet:1,limit:20});
    const ocaReceipt=await sdk.tool('import_statement').run({file_id:ocaFile.file_id,complete_file:true,movements:
      ocaEvidence.rows.filter((row:any)=>row.movement_candidate).map((row:any)=>({source:row.movement_candidate.source,account:'OCA',category:'Compras'}))});
    const ocaRows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Compra local',limit:10});
    return {stagedEvidence,receipt,rows,ocaEvidence,ocaReceipt,ocaRows};
  });
  expect(result.stagedEvidence.rows.filter((row:any)=>row.movement_candidate)).toHaveLength(2);
  expect(result.stagedEvidence.preamble.flatMap((row:any)=>row.rawCells||[]).join(' ')).toContain('BANCO DE LA REPUBLICA');
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.rows.rows.map((row:any)=>row.account)).toEqual(['Banco República','Banco República']);
  expect(result.ocaReceipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.ocaRows.rows.map((row:any)=>row.account)).toEqual(['OCA']);
});

test('source candidates preserve semicolon preambles, day-first dates, debit and credit signs',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const text=[
      'ESTADO DE CUENTA FICTICIO',
      'Cuenta: Muestra sintética',
      'Fecha;Texto;Débito;Crédito;Moneda;Cuenta;Saldo',
      '03/09/2026;Compra ficticia;12,50;;UYU;Cuenta sintética;987,50',
      '04/09/2026;Devolución de prueba;;4,00;UYU;Cuenta sintética;991,50'
    ].join('\n');
    const staged=sdk.stage('semicolon.csv',new TextEncoder().encode(text));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet:1,limit:20});
    const movements=evidence.rows.filter((row:any)=>row.movement_candidate).map((row:any)=>({source:row.movement_candidate.source,account:'Cuenta sintética',category:'Compras'}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'ficticia',currency:'UYU',limit:20});
    return {evidence,receipt,rows:rows.rows};
  });
  expect(result.evidence.preamble.length).toBeGreaterThan(0);
  expect(result.evidence.rows.map((row:any)=>row.movement_candidate.amount)).toEqual([-12.5,4]);
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.rows.map((row:any)=>[row.date,row.description,row.amount,row.currency,row.account])).toEqual([
    ['2026-09-03','Compra ficticia',-12.5,'UYU','Cuenta sintética'],['2026-09-04','Devolución de prueba',4,'UYU','Cuenta sintética']
  ]);
});

test('a generated 220-row CSV imports every exact fictional record', async ({page})=>{
  await boot(page);
  const expected=syntheticTruth(220);
  const result=await recoverAndRead(page,'synthetic-220.csv',syntheticCsv(220),expected);
  expect(result.evidence[0].rows).toHaveLength(221);
  expect(result.receipt).toMatchObject({accepted_count:220,rejected_count:0,complete:true});
  expectExactRows(result.rows,expected);
});

test('a generated 120-row workbook selects its statement sheet and imports exact records', async ({page})=>{
  await boot(page);
  const expected=syntheticTruth(120);
  const result=await recoverAndRead(page,'synthetic-120.xlsx',await syntheticXlsx(page,120),expected);
  expect(result.evidence[0].manifest.sheets).toContain('Fictional ledger');
  expect(result.candidates).toHaveLength(120);
  expect(result.receipt).toMatchObject({accepted_count:120,rejected_count:0,complete:true});
  expectExactRows(result.rows,expected);
});

test('irregular one-column source remains readable but does not accept guessed movements',async({page})=>{
  await boot(page);
  const expected=syntheticTruth(120,'Recovery record');
  const csv=['FICTITIOUS IRREGULAR EXPORT',...expected.map(row=>`${row.date} ${row.description} ${row.amount.toFixed(2)} ${row.currency}`),'TOTAL CONTROL 0.00 UYU'].join('\n');
  const result=await page.evaluate(async({csv,expected})=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('one-column-recovery.csv',new TextEncoder().encode(csv));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet:1,limit:300});
    const guessed=expected.slice(0,2).map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,
      currency:row.currency,account:'Cuenta QA',category:'Compras',source:{sheet:1,row:index+2,occurrence:1}}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements:guessed,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Recovery record',currency:'UYU'});
    return {evidence,receipt,rows,sourceCount:evidence.rows.length};
  },{csv,expected});
  expect(result.sourceCount).toBeGreaterThan(120);
  expect(result.evidence.rows.filter((row:any)=>row.movement_candidate)).toHaveLength(0);
  expect(result.receipt).toMatchObject({accepted_count:0,rejected_count:2,complete:false});
  expect(result.receipt.rejected.every((row:any)=>row.reason==='fila sin perfil de movimiento inequívoco')).toBe(true);
  expect(result.rows.total).toBe(0);
});

test('visually read rows append with explicit page and row provenance',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const canvas=document.createElement('canvas');canvas.width=900;canvas.height=180;
    const context=canvas.getContext('2d')!;context.fillStyle='#fff';context.fillRect(0,0,900,180);
    context.fillStyle='#000';context.font='24px monospace';context.fillText('2026-09-01 Honest sample merchant -12.25 UYU',25,90);
    const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/jpeg'));
    const staged=sdk.stage('visual-statement.jpeg',new Uint8Array(await blob.arrayBuffer()));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page:1});
    const before=await sdk.tool('inspect_ledger').run({kind:'rows'});
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,complete_file:true,page_counts:[{page:1,movement_count:1}],movements:[{
      date:'2026-09-01',description:'Honest sample merchant',amount:-12.25,currency:'UYU',account:'Cuenta de prueba',category:'Comidas',source:{page:1,row:1,occurrence:1}
    }]});
    const after=await sdk.tool('inspect_ledger').run({kind:'rows'});
    return {evidence,receipt,before,after};
  });
  expect(result.evidence).toMatchObject({ok:true,imagePages:[1]});
  expect(result.receipt).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.after.total).toBe(result.before.total+1);
  expect(result.after.rows[0].sourceRefs[0]).toMatchObject({file_name:'visual-statement.jpeg',page:1,row:1,occurrence:1});
});

test('a generated 120-row multi-page PDF imports every exact fictional record', async ({page})=>{
  await boot(page);
  const expected=syntheticTruth(120);
  const result=await recoverAndRead(page,'synthetic-120.pdf',Array.from(syntheticPdf(120)),expected);
  expect(result.manifest.pages).toBeGreaterThan(1);
  expect(result.evidence.flatMap((part:any)=>part.source_rows).length).toBeGreaterThan(120);
  expect(result.receipt).toMatchObject({accepted_count:120,rejected_count:0,complete:true});
  expectExactRows(result.rows,expected);
  expect(result.rows.some((row:any)=>row.description.includes('TOTAL CONTROL'))).toBe(false);
});

test('source amounts append exactly even when printed balances do not reconcile', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    const before = await sdk.tool('inspect_ledger').run({ kind:'rows' });
    const staged=sdk.stage('unreconciled.csv',new TextEncoder().encode([
      'Fecha,Detalle,Importe,Moneda,Cuenta,Saldo',
      '2026-09-03,Entrada ficticia,100.00,UYU,Cuenta QA,100.00',
      '2026-09-04,Segunda entrada ficticia,50.00,UYU,Cuenta QA,110.00'
    ].join('\n')));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet:1,limit:20});
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,complete_file:true,movements:
      evidence.rows.filter((row:any)=>row.movement_candidate).map((row:any)=>({source:row.movement_candidate.source,account:'Cuenta QA',category:'Ingresos'}))});
    const after = await sdk.tool('inspect_ledger').run({ kind:'rows' });
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'ficticia',limit:20});
    return { before, evidence, receipt, after, rows:rows.rows };
  });
  expect(result.evidence.rows.map((row:any)=>row.movement_candidate.amount)).toEqual([100,50]);
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.rows.map((row:any)=>row.amount)).toEqual([100,50]);
  expect(result.after.total).toBe(result.before.total+2);
});

test('model supplied values cannot override source candidates and invalid locations are rejected',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const before=await sdk.tool('inspect_ledger').run({kind:'rows'});
    const staged=sdk.stage('corrected-values.csv',new TextEncoder().encode([
      'Fecha,Detalle,Importe,Moneda,Cuenta',
      '2026-09-05,Primera entrada de prueba,12.00,UYU,Cuenta ficticia',
      '2026-09-06,Segunda entrada de prueba,-4.00,UYU,Cuenta ficticia'
    ].join('\n')));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',sheet:1,limit:20});
    const candidates=evidence.rows.filter((row:any)=>row.movement_candidate);
    const first=await sdk.tool('import_statement').run({file_id:staged.file_id,complete_file:true,movements:[
      {source:candidates[0].movement_candidate.source,category:'Ingresos',date:'2026-09-05',description:'Falso',amount:999,currency:'USD',account:'Otra cuenta'},
      {source:{sheet:1,row:99,occurrence:1},account:'Cuenta ficticia',category:'Ingresos'}
    ]});
    const after=await sdk.tool('inspect_ledger').run({kind:'rows'});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'entrada de prueba',limit:20});
    return {evidence,first,before,after,rows:rows.rows};
  });
  expect(result.evidence.rows.filter((row:any)=>row.movement_candidate)).toHaveLength(2);
  expect(result.first).toMatchObject({accepted_count:1,rejected_count:1,complete:false});
  expect(result.first.rejected[0].reason).toContain('fuera de la fuente');
  expect(result.rows.map((row:any)=>[row.date,row.description,row.amount,row.currency,row.account])).toEqual([
    ['2026-09-05','Primera entrada de prueba',12,'UYU','Cuenta ficticia']
  ]);
  expect(result.after.total).toBe(result.before.total+1);
});

test('document inspection preserves both transaction worksheets in a workbook',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;const X=await sdk.sheetjs();
    const book=X.utils.book_new();
    X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([
      ['Fecha','Detalle','Valor','Moneda'],['2026-09-01','First sheet fictional market',-12.25,'UYU']
    ]),'UYU movements');
    X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([
      ['Date','Description','Amount','Currency'],['2026-09-02','Second sheet fictional books',-5.5,'USD']
    ]),'USD movements');
    const bytes=new Uint8Array(X.write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer);
    const staged=sdk.stage('two-fictional-transaction-sheets.xlsx',bytes);
    const first=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,sheet:1,limit:100});
    const second=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,sheet:2,limit:100});
    return {first,second};
  });
  expect(result.first.ok).toBe(true);
  expect(result.first.manifest.sheets).toEqual(['UYU movements','USD movements']);
  expect(result.first.rows[1]).toMatchObject({sheet_name:'UYU movements',rawCells:['2026-09-01','First sheet fictional market',-12.25,'UYU']});
  expect(result.second.rows[1]).toMatchObject({sheet_name:'USD movements',rawCells:['2026-09-02','Second sheet fictional books',-5.5,'USD']});
  expect(result.first.rows[1].movement_candidate).toMatchObject({date:'2026-09-01',description:'First sheet fictional market',amount:-12.25,currency:'UYU'});
  expect(result.second.rows[1].movement_candidate).toMatchObject({date:'2026-09-02',description:'Second sheet fictional books',amount:-5.5,currency:'USD'});
});

test('file inspection returns stable PDF page evidence and source locations', async ({ page }) => {
  await boot(page);
  const fixture = syntheticPdf(120);
  const result = await page.evaluate(async bytes => {
    const sdk = (window as any).AV.sdk;
    const staged = sdk.stage('fictional-recovery.pdf', bytes);
    const first = await sdk.tool('inspect_ledger').run({ kind:'file', file_id:staged.file_id, page:1, limit:300 });
    const pages=[first];
    for(let page=2;page<=first.manifest.pages;page++)pages.push(await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page,limit:300}));
    return { first, pages };
  }, Array.from(fixture));
  for(const part of result.pages){
    expect(part.ok).toBe(true);
    expect(part.source_rows.length).toBeGreaterThan(0);
    expect(part.source_rows.every((row:any) => Number.isInteger(row.location?.page) && row.location.page===part.page && Number.isInteger(row.location?.row) && row.location.row>0 && typeof row.text==='string')).toBe(true);
  }
  const all = result.pages.flatMap((part:any) => part.source_rows);
  const locations=all.map((row:any)=>`${row.location.page}:${row.location.row}`);
  expect(new Set(locations).size).toBe(all.length);
  expect(all.map((row:any) => row.text).join('\n')).toContain('Fictional shop 001');
  expect(all.length).toBeGreaterThan(120);
  expect(result.first.manifest.pages).toBeGreaterThan(1);
  expect(result.pages.map((part:any)=>part.page)).toEqual(Array.from({length:result.first.manifest.pages},(_,index)=>index+1));
});

test('visual rows from a mixed PDF append with page counts and stable source citations',async({page})=>{
  await boot(page);
  const bytes=await syntheticMixedScannedPdf(page);
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('fictional-mixed-scan.pdf',Uint8Array.from(bytes));
    const pageOne=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page:1});
    const pageTwo=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page:2});
    const movements=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,
      currency:row.currency,account:'Banco República',category:'Compras',source:{page:2,row:index+1,occurrence:1}}));
    const imagePages=[...new Set([...(pageOne.imagePages||[]),...(pageTwo.imagePages||[])])];
    const pageCounts=imagePages.map((page:number)=>({page,movement_count:page===2?expected.length:0}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,page_counts:pageCounts,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',limit:100});
    return {pageOne,pageTwo,receipt,rows:rows.rows};
  },{bytes:Array.from(bytes),expected});
  expect(result.pageOne.manifest.pages).toBe(2);
  expect(result.pageOne.source_rows.some((row:any)=>String(row.text).includes('FICTIONAL COVER 2026'))).toBe(true);
  expect(result.pageOne.imagePages).toContain(1);
  expect(result.pageTwo.imagePages).toContain(2);
  expect(result.receipt).toMatchObject({accepted_count:20,rejected_count:0,complete:true});
  expectExactRows(result.rows,expected);
  expect(result.rows.every((row:any)=>row.sourceRefs?.[0]?.page===2&&row.sourceRefs?.[0]?.file_id===result.receipt.file_id)).toBe(true);
});

test('a merchant named TOTAL SERVICE is imported as a transaction, not filtered as a summary',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const canvas=document.createElement('canvas');canvas.width=900;canvas.height=180;
    const context=canvas.getContext('2d')!;context.fillStyle='#fff';context.fillRect(0,0,900,180);
    context.fillStyle='#000';context.font='24px monospace';context.fillText('2026-09-01 TOTAL SERVICE -12.50 UYU',25,90);
    const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/jpeg'));
    const staged=sdk.stage('fictional-total-service.jpeg',new Uint8Array(await blob.arrayBuffer()));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page:1});
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,complete_file:true,page_counts:[{page:1,movement_count:1}],movements:[{
      date:'2026-09-01',description:'TOTAL SERVICE',amount:-12.5,currency:'UYU',account:'Cuenta de prueba',category:'Servicios',source:{page:1,row:1,occurrence:1}
    }]});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'TOTAL SERVICE',currency:'UYU',limit:10});
    return {evidence,receipt,rows:rows.rows};
  });
  expect(result.evidence.imagePages).toEqual([1]);
  expect(result.receipt).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.rows).toContainEqual(expect.objectContaining({description:'TOTAL SERVICE',amount:-12.5,currency:'UYU'}));
});
