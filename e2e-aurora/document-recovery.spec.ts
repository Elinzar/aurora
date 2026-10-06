import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';
import { syntheticCsv, syntheticMixedScannedPdf, syntheticPdf, syntheticTruth, syntheticXlsx, type SyntheticRow } from './synthetic-statements';

const APP = 'http://localhost:4321/index.html';

async function boot(page: Page){
  await mockChatGPT(page);
  await page.goto(APP);
  await page.waitForFunction(() => !!(window as any).AV?.sdk);
  await page.evaluate(() => (window as any).AV.ready);
  await page.evaluate(() => (window as any).AV.sdk.forgetFiles());
}

async function recoverAndRead(page:Page,name:string,bytes:number[]|string,expected:SyntheticRow[]){
  return page.evaluate(async ({name,bytes,expected})=>{
    const sdk=(window as any).AV.sdk;
    const input=typeof bytes==='string'?new TextEncoder().encode(bytes):Uint8Array.from(bytes);
    const staged=sdk.stage(name,input);
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
    const lines:any[]=[];let docOffset=0,docNext:number|null=null,docMeta:any;
    do{
      const part=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,offset:docOffset,limit:100});
      docMeta=part;lines.push(...part.lines);docNext=part.next;docOffset=docNext??0;
    }while(docNext!==null);
    const document={...docMeta,lines};
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'replace'});
    const rows=[];let offset=0,next=0;
    do{
      const part=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',offset,limit:100});
      rows.push(...part.rows);next=part.next;offset=next??0;
    }while(next!==null);
    return {preview,committed,document,rows};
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

test('statement preview applies an explicit zero-based mapping to recover unfamiliar headers', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    const csv = [
      'Fecha,Detalle,Valor',
      '2026-09-01,Panadería ficticia,-125.50',
      '2026-09-02,Reembolso de prueba,40.00'
    ].join('\n');
    const first = await sdk.tool('import_statement').run({ stage:'preview', text:csv });
    const corrected = await sdk.tool('import_statement').run({
      stage:'preview', extract_id:first.extract_id,
      mapping:{date:0,desc:1,amount:2}, header_row:0, start_row:1,
      cur:'UYU', acct:'Cuenta de prueba', invert:false
    });
    return { first, corrected };
  });
  expect(result.first.ok).toBe(true);
  expect(result.corrected.ok).toBe(true);
  expect(result.corrected.sample.map((row:any) => [row.date,row.description,row.amount])).toEqual([
    ['2026-09-01','Panadería ficticia',-125.5],
    ['2026-09-02','Reembolso de prueba',40]
  ]);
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
    const source=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,offset:0,limit:20});
    const records=source.lines.filter((line:any)=>line.text.includes('2026-09-')).map((line:any,index:number)=>({
      date:`2026-09-0${index+1}`,description:index===0?'Compra local':'Transferencia recibida',
      amount:index===0?-12.5:20,currency:'UYU',account:'Extracto',source_ids:[line.id]
    }));
    const recovered=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,records,complete:true});
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:recovered.extract_id,mode:'append'});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'local',limit:10});
    const regularFile=sdk.stage('statement-with-issuer-preview.csv',new TextEncoder().encode(csv));
    const firstPreview=await sdk.tool('import_statement').run({stage:'preview',file_id:regularFile.file_id});
    const genericPreview=await sdk.tool('import_statement').run({stage:'preview',extract_id:firstPreview.extract_id,acct:'Extracto'});
    const ocaFile=sdk.stage('oca-statement.csv',new TextEncoder().encode(csv.replace('BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY','OCA S.A.')));
    const ocaInitial=await sdk.tool('import_statement').run({stage:'preview',file_id:ocaFile.file_id});
    const ocaGeneric=await sdk.tool('import_statement').run({stage:'preview',extract_id:ocaInitial.extract_id,acct:'Extracto'});
    return {source,recovered,committed,rows,firstPreview,genericPreview,ocaGeneric};
  });
  expect(result.source.lines).toHaveLength(4);
  expect(result.recovered.ok).toBe(true);
  expect(result.recovered.complete).toBe(true);
  expect(result.recovered.sample.map((row:any)=>row.account)).toEqual(['Banco República','Banco República']);
  expect(result.committed.ok).toBe(true);
  expect(result.rows.rows[0].account).toBe('Banco República');
  expect(result.genericPreview.sample.map((row:any)=>row.account)).toEqual(['Banco República','Banco República']);
  expect(result.ocaGeneric.sample.map((row:any)=>row.account)).toEqual(['OCA','OCA']);
});

test('mapping recovers a semicolon statement with preamble, day-first dates, and separate credit/debit columns',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const text=[
      'ESTADO DE CUENTA FICTICIO',
      'Cuenta: Muestra sintética',
      'Fecha;Texto;Débito;Crédito;Saldo',
      '03/09/2026;Compra ficticia;-12,50;;987,50',
      '04/09/2026;Devolución de prueba;;4,00;991,50'
    ].join('\n');
    const first=await sdk.tool('import_statement').run({stage:'preview',text});
    const corrected=await sdk.tool('import_statement').run({stage:'preview',extract_id:first.extract_id,
      mapping:{date:0,desc:1,debit:2,credit:3,balance:4},header_row:2,start_row:3,
      cur:'UYU',acct:'Cuenta sintética'});
    return {first,corrected};
  });
  expect(result.first.extract_id).toBeTruthy();
  expect(result.corrected.ok).toBe(true);
  expect(result.corrected.sample.map((row:any)=>[row.date,row.description,row.amount])).toEqual([
    ['2026-09-03','Compra ficticia',-12.5],['2026-09-04','Devolución de prueba',4]
  ]);
});

test('a generated 220-row CSV imports every exact fictional record', async ({page})=>{
  await boot(page);
  const expected=syntheticTruth(220);
  const result=await recoverAndRead(page,'synthetic-220.csv',syntheticCsv(220),expected);
  expect(result.preview.ok).toBe(true);
  expect(['sí','con reparos']).toContain(result.preview.verdict);
  expect(result.committed.ok).toBe(true);
  expectExactRows(result.rows,expected);
});

test('a generated 120-row workbook selects its statement sheet and imports exact records', async ({page})=>{
  await boot(page);
  const expected=syntheticTruth(120);
  const result=await recoverAndRead(page,'synthetic-120.xlsx',await syntheticXlsx(page,120),expected);
  expect(result.preview.ok).toBe(true);
  expect(['sí','con reparos']).toContain(result.preview.verdict);
  expect(result.document.lines.some((line:any)=>line.sheet==='Fictional ledger')).toBe(true);
  expect(result.committed.ok).toBe(true);
  expectExactRows(result.rows,expected);
});

test('irregular one-column source recovers every record in two source-cited batches',async({page})=>{
  await boot(page);
  const expected=syntheticTruth(120,'Recovery record');
  const csv=['FICTITIOUS IRREGULAR EXPORT',...expected.map(row=>`${row.date} ${row.description} ${row.amount.toFixed(2)} ${row.currency}`),'TOTAL CONTROL 0.00 UYU'].join('\n');
  const result=await page.evaluate(async({csv,expected})=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('one-column-recovery.csv',new TextEncoder().encode(csv));
    const pages:any[]=[];let offset=0,next:number|null=null;
    do{
      const part=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,offset,limit:100});
      pages.push(...part.lines);next=part.next;offset=next??0;
    }while(next!==null);
    const records=expected.map((row:any)=>{
      const source=pages.find(line=>line.text.includes(row.description));
      if(!source)throw new Error(`Missing original source row for ${row.description}`);
      return {date:row.date,description:row.description,amount:row.amount,currency:row.currency,source_ids:[source.id]};
    });
    const first=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,records:records.slice(0,100),complete:false});
    const second=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,extract_id:first.extract_id,
      records:records.slice(100),complete:true});
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:first.extract_id,mode:'replace'});
    const imported=[];let rowOffset=0,rowNext:number|null=null;
    do{
      const part=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Recovery record',currency:'UYU',offset:rowOffset,limit:100});
      imported.push(...part.rows);rowNext=part.next;rowOffset=rowNext??0;
    }while(rowNext!==null);
    return {first,second,committed,imported,sourceCount:pages.length};
  },{csv,expected});
  expect(result.sourceCount).toBeGreaterThan(120);
  expect(result.first.ok).toBe(true);
  expect(result.second.complete).toBe(true);
  expect(result.second.missing_source_ids).toHaveLength(0);
  expect(result.committed.ok).toBe(true);
  expectExactRows(result.imported,expected);
});

test('recovery rejects invented text and amounts that do not match the cited source line',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('forgery-check.csv',new TextEncoder().encode('Date,Description,Amount,Currency\n2026-09-01,Honest sample merchant,-12.25,UYU'));
    const source=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,offset:0,limit:10});
    const before=await sdk.tool('inspect_ledger').run({kind:'rows'});
    const candidate=source.lines.find((line:any)=>line.text.includes('Honest sample merchant'));
    const forged=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,complete:true,records:[{
      date:'2026-09-01',description:'Invented merchant',amount:-99.99,currency:'UYU',source_ids:[candidate.id]
    }]});
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:forged.extract_id,mode:'append'});
    const after=await sdk.tool('inspect_ledger').run({kind:'rows'});
    return {source,forged,committed,before,after};
  });
  expect(result.source.lines).toHaveLength(2);
  expect(result.forged.ok).toBe(false);
  expect(result.forged.reason).toBe('invalid-recovery');
  expect(result.committed.ok).toBe(false);
  expect(result.after.total).toBe(result.before.total);
});

test('a generated 120-row multi-page PDF imports every exact fictional record', async ({page})=>{
  await boot(page);
  const expected=syntheticTruth(120);
  const result=await recoverAndRead(page,'synthetic-120.pdf',Array.from(syntheticPdf(120)),expected);
  expect(result.preview.ok).toBe(true);
  expect(['sí','con reparos']).toContain(result.preview.verdict);
  expect(result.document.pages).toBeGreaterThan(1);
  expect(result.document.totalLines).toBeGreaterThan(120);
  expect(result.committed.ok).toBe(true);
  expectExactRows(result.rows,expected);
  expect(result.rows.some((row:any)=>row.description.includes('TOTAL CONTROL'))).toBe(false);
});

test('a failed corrected preview cannot commit partial rows', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    const before = await sdk.tool('inspect_ledger').run({ kind:'rows' });
    const first = await sdk.tool('import_statement').run({ stage:'preview', text:[
      'Fecha,Detalle,Valor,Saldo',
      '2026-09-03,Entrada ficticia,100.00,100.00',
      '2026-09-04,Segunda entrada ficticia,50.00,110.00'
    ].join('\n') });
    const corrected = await sdk.tool('import_statement').run({
      stage:'preview', extract_id:first.extract_id,
      mapping:{date:0,desc:1,amount:2,balance:3}, header_row:0, start_row:1,
      cur:'UYU', acct:'Cuenta de prueba', invert:false
    });
    const committed = await sdk.tool('import_statement').run({
      stage:'commit', extract_id:first.extract_id, mode:'append'
    });
    const after = await sdk.tool('inspect_ledger').run({ kind:'rows' });
    return { before, corrected, committed, after };
  });
  expect(result.corrected.verdict).toBe('no');
  expect(result.committed.ok).toBe(false);
  expect(result.after.total).toBe(result.before.total);
});

test('a corrected amount mapped to nonnumeric source cells is rejected and cannot be committed',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const before=await sdk.tool('inspect_ledger').run({kind:'rows'});
    const first=await sdk.tool('import_statement').run({stage:'preview',text:[
      'Fecha,Detalle,Valor,Moneda',
      '2026-09-05,Primera entrada de prueba,12.00,UYU',
      '2026-09-06,Segunda entrada de prueba,-4.00,UYU'
    ].join('\n')});
    const corrected=await sdk.tool('import_statement').run({
      stage:'preview',extract_id:first.extract_id,
      mapping:{date:0,desc:1,amount:3},header_row:0,start_row:1,cur:'UYU',acct:'Cuenta ficticia'
    });
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:first.extract_id,mode:'append'});
    const after=await sdk.tool('inspect_ledger').run({kind:'rows'});
    return {first,corrected,committed,before,after};
  });
  expect(result.first.extract_id).toBeTruthy();
  expect(result.corrected.ok).toBe(false);
  expect(result.committed.ok).toBe(false);
  expect(result.after.total).toBe(result.before.total);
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
    return sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,offset:0,limit:100});
  });
  expect(result.ok).toBe(true);
  expect(result.pages).toBe(2);
  expect(result.lines.some((line:any)=>line.id==='s1-r2'&&line.sheet==='UYU movements'&&line.text.includes('First sheet fictional market'))).toBe(true);
  expect(result.lines.some((line:any)=>line.id==='s2-r2'&&line.sheet==='USD movements'&&line.text.includes('Second sheet fictional books'))).toBe(true);
});

test('document inspection returns complete PDF text in stable pages across offset pagination', async ({ page }) => {
  await boot(page);
  const fixture = syntheticPdf(120);
  const result = await page.evaluate(async bytes => {
    const sdk = (window as any).AV.sdk;
    const staged = sdk.stage('fictional-recovery.pdf', bytes);
    const first = await sdk.tool('inspect_ledger').run({ kind:'document', file_id:staged.file_id, offset:0, limit:100 });
    const second = await sdk.tool('inspect_ledger').run({ kind:'document', file_id:staged.file_id, offset:first.next, limit:100 });
    return { first, second };
  }, Array.from(fixture));
  for(const part of [result.first,result.second]){
    expect(part.ok).toBe(true);
    expect(part.lines.length).toBeGreaterThan(0);
    expect(part.lines.every((line:any) => /^p\d+-l\d+$/.test(line.id) && line.page > 0 && typeof line.text === 'string' && Array.isArray(line.cells))).toBe(true);
  }
  const all = [result.first,result.second].flatMap((part:any) => part.lines);
  expect(new Set(all.map((line:any) => line.id)).size).toBe(all.length);
  expect(all.map((line:any) => line.text).join('\n')).toContain('Fictional shop 001');
  expect(result.first.totalLines).toBe(all.length);
  expect(result.first.pages).toBeGreaterThan(1);
  expect(result.first.lines).toHaveLength(100);
  expect(result.second.lines).toHaveLength(29);
  expect(result.first.next).toBe(100);
});

test('mixed PDF requires explicit page vision when only its cover text is selectable',async({page})=>{
  await boot(page);
  const bytes=await syntheticMixedScannedPdf(page);
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('fictional-mixed-scan.pdf',Uint8Array.from(bytes));
    const digital=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id});
    const implicit=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,records:[{...expected[0],page:1}],complete:true});
    const coverExclusion={source_ids:['p1'],reason:'Reviewed cover page, contains no transactions.'};
    const unviewed=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,visual:true,records:expected.slice(0,1).map(row=>({...row,page:2})),exclusions:[coverExclusion],complete:false});
    const cover=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,view:'image',page:1});
    const viewed=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,view:'image',page:2});
    const first=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,visual:true,records:expected.slice(0,10).map(row=>({...row,page:2})),exclusions:[coverExclusion],complete:false});
    const records=expected.slice(10).map(row=>({...row,page:2}));
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,extract_id:first.extract_id,visual:true,records,complete:true});
    const committed=preview.ok?await sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'replace'}):null;
    return {digital,implicit,unviewed,cover,viewed,first,preview,committed,rows:(window as any).AV.TX.txns.map((row:any)=>({date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),description:row.desc,amount:row.amt,currency:row.cur}))};
  },{bytes:Array.from(bytes),expected});
  expect(result.digital.ok).toBe(true);
  expect(result.digital.pages).toBe(2);
  expect(result.digital.lines.some((line:any)=>line.text.includes('FICTIONAL COVER 2026'))).toBe(true);
  expect(result.implicit.ok).toBe(false);
  expect(result.unviewed.ok).toBe(false);
  expect(result.cover.imagePages).toContain(1);
  expect(result.viewed.imagePages).toContain(2);
  expect(result.first.ok).toBe(true);
  expect(result.first.complete).toBe(false);
  expect(result.preview.ok).toBe(true);
  expect(result.preview.recovery.complete).toBe(true);
  expect(result.preview.rows).toBe(20);
  expect(result.committed.ok).toBe(true);
  expectExactRows(result.rows,expected);
  expect(result.preview.sample[0].sourceRefs[0].file_name).toBe('fictional-mixed-scan.pdf');
  expect(result.preview.sample[0].sourceRefs[0].source_sha256).toMatch(/^[a-f0-9]{64}$/);
});

test('a merchant-first TOTAL SERVICE line cannot be excluded as a summary',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('fictional-total-service.csv',new TextEncoder().encode('Description,Date,Amount,Currency\nTOTAL SERVICE,2026-09-01,-12.50,UYU'));
    const document=await sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id});
    const candidate=document.lines.find((line:any)=>line.text.includes('TOTAL SERVICE'));
    const rejected=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id,records:[],complete:true,exclusions:[{source_ids:[candidate.id],reason:'total summary metadata'}]});
    return {document,rejected};
  });
  expect(result.document.lines.some((line:any)=>line.text.includes('TOTAL SERVICE'))).toBe(true);
  expect(result.rejected.ok).toBe(false);
  expect(result.rejected.errors.join(' ')).toContain('source text identifying summary');
});
