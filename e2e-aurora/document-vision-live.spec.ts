import { expect, test, type Page } from '@playwright/test';
import { syntheticCsv, syntheticPdf, syntheticTruth, syntheticVisionJpeg, syntheticXlsx } from './synthetic-statements';

const origin=process.env.AV_DOCUMENT_HOST||'http://127.0.0.1:4399';

async function liveImport(page:Page,name:string,mime:string,bytes:number[]|string,prompt:string){
  const prior=await page.locator('#log [data-ok]').count();
  await page.evaluate(({name,mime,bytes,prompt})=>{
    (window as any).recoveryTurnDone=false;
    const content=typeof bytes==='string'?bytes:Uint8Array.from(bytes);
    const file=new File([content],name,{type:mime});
    (window as any).AV.chat.send({text:prompt,files:[file]}).then((result:any)=>{
      (window as any).recoveryTurn=result;(window as any).recoveryTurnDone=true;
    });
  },{name,mime,bytes,prompt});
  await page.waitForFunction(prior=>document.querySelectorAll('#log [data-ok]').length>prior||(window as any).recoveryTurnDone,prior,{timeout:90000});
  expect(await page.locator('#log [data-ok]').count()).toBeGreaterThan(prior);
  await expect(page.locator('#log [data-ok]').nth(prior)).toBeVisible();
  await page.evaluate(()=>(window as any).AV.chat.confirm(true));
  await page.waitForFunction(()=>(window as any).recoveryTurnDone,null,{timeout:90000});
  return page.evaluate(()=>(window as any).recoveryTurn);
}

function expectFixture(actual:any[],expected:any[]){
  expect(actual).toHaveLength(expected.length);
  const byDescription=new Map(actual.map(row=>[row.description,row]));
  for(const wanted of expected){
    const got:any=byDescription.get(wanted.description);
    expect(got).toBeTruthy();expect(got.date).toBe(wanted.date);
    expect(Math.round(got.amount*100)).toBe(Math.round(wanted.amount*100));
    expect(got.currency).toBe(wanted.currency);
  }
}

test.beforeEach(async({page})=>{
  if(process.env.AV_DOCUMENT_TRACE==='1') page.on('request',request=>{
    if(!request.url().endsWith('/api/openai/responses')) return;
    const body=request.postDataJSON();
    const summarize=(value:any)=>{
      try{
        const result=typeof value==='string'?JSON.parse(value):value;
        const coverage=result.sourceCoverage||result.recovery||{};
        return {ok:result.ok,reason:result.reason,reason_es:result.reason_es,verdict:result.verdict,
          rows:result.rows,complete:result.complete??coverage.complete,
          candidates:coverage.candidates??coverage.candidate_source_ids?.length,
          missing:coverage.missing_source_ids?.length,next:result.next,totalLines:result.totalLines,
          page:result.page,pages:result.pages,kind:result.kind,headers:result.headers,mapping:result.mapping,
          profile:result.profile?.map((role:any)=>({column:role.column,role:role.role,label:role.label}))};
      }catch{return String(value).slice(0,200);}
    };
    const calls=(body.input||[]).filter((item:any)=>item.type==='function_call').map((item:any)=>{
      let args:any={};try{args=JSON.parse(item.arguments||'{}');}catch{}
      return {name:item.name,stage:args.stage,kind:args.kind,file_id:args.file_id,extract_id:args.extract_id,
        offset:args.offset,limit:args.limit,page:args.page,complete:args.complete,
        records:args.records?.length,exclusions:args.exclusions?.length,mapping:args.mapping};
    });
    const outputs=(body.input||[]).filter((item:any)=>item.type==='function_call_output').map((item:any)=>summarize(item.output));
    console.log('Model request:',JSON.stringify({visualRecipe:body.instructions?.includes('Para JPEG/PNG'),
      recordsSchema:!!body.tools?.[0]?.tools?.[0]?.parameters?.properties?.records,
      images:body.input?.filter((item:any)=>item.role==='user').flatMap((item:any)=>item.content).filter((item:any)=>item.type==='input_image').length,
      toolCalls:calls,toolOutputs:outputs}));
  });
  await page.route('**/api/bridge/vault_*',route=>route.fulfill({status:200,contentType:'application/json',body:'{"ok":false}'}));
  await page.goto(origin);
  await page.waitForFunction(()=>(window as any).AV?.chat&&(window as any).AV.sdk.config().provider==='chatgpt');
  await expect(page.locator('#chat-home')).toBeVisible();
});

test('live Luna reads and imports all 20 records from a generated JPEG scan',async({page})=>{
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');
  test.setTimeout(240000);
  const bytes=await syntheticVisionJpeg(page);
  const source=await page.evaluate(async bytes=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;av.sdk.configure({model:'gpt-5.6-luna'});
    const staged=av.sdk.stage('fictional-vision-20.jpg',Uint8Array.from(bytes));
    const inspected=await av.sdk.tool('inspect_ledger').run({kind:'document',file_id:staged.file_id,view:'image',page:1});
    return {file_id:staged.file_id,ok:inspected.ok,pages:inspected.pages,totalLines:inspected.totalLines,actual_images:inspected.actual_images||inspected._images};
  },bytes);
  expect(source.ok).toBe(true);
  expect(source.pages).toBe(1);
  expect(source.totalLines).toBe(0);
  expect(source.actual_images?.length).toBe(1);
  expect(source.actual_images[0]).toMatch(/^data:image\/jpeg;base64,/);

  const buttonCount=await page.locator('#log [data-ok]').count();
  await page.evaluate(bytes=>{
    (window as any).visionTurnDone=false;
    const file=new File([Uint8Array.from(bytes)],'fictional-vision-20.jpg',{type:'image/jpeg'});
    (window as any).AV.chat.send({
      text:'Leé visualmente el extracto JPEG adjunto. Usá inspect_ledger con kind document y view image para ver la página completa. Recuperá e importá todos los movimientos visibles, conservando fecha, descripción, signo, importe y moneda. No adivines filas que no se lean. Mostrá la confirmación antes de guardar.',
      files:[file]
    }).then((result:any)=>{(window as any).visionTurn=result;(window as any).visionTurnDone=true;});
  },bytes);

  await page.waitForFunction(count=>document.querySelectorAll('#log [data-ok]').length>count||(window as any).visionTurnDone,buttonCount,{timeout:90000});
  expect(await page.locator('#log [data-ok]').count()).toBeGreaterThan(buttonCount);
  await expect(page.locator('#log [data-ok]').nth(buttonCount)).toBeVisible();
  expect(await page.evaluate(()=>(window as any).AV.TX.txns.length)).toBe(0);
  await page.evaluate(()=>(window as any).AV.chat.confirm(true));
  await page.waitForFunction(()=>(window as any).visionTurnDone,null,{timeout:90000});
  const result=await page.evaluate(()=>(window as any).visionTurn);
  expect(result.ok).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='inspect_ledger'&&step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='import_statement'&&step.ok)).toBe(true);

  const actual=await page.evaluate(()=>(window as any).AV.TX.txns.map((row:any)=>({
    date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),
    description:row.desc,amount:row.amt,currency:row.cur
  })));
  const expected=syntheticTruth(20);
  expect(actual).toHaveLength(expected.length);
  const byDescription=new Map(actual.map((row:any)=>[row.description,row]));
  for(const wanted of expected){
    const got:any=byDescription.get(wanted.description);
    expect(got).toBeTruthy();
    expect(got.date).toBe(wanted.date);
    expect(Math.round(got.amount*100)).toBe(Math.round(wanted.amount*100));
    expect(got.currency).toBe(wanted.currency);
  }
});

test('live Luna recovers CSV, workbook, and full multi-page PDF through visible confirmations',async({page})=>{
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');
  test.setTimeout(600000);
  await page.evaluate(()=>{
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    av.sdk.configure({model:'gpt-5.6-luna'});
  });
  const prompt='Leé el archivo adjunto completo. Usá las herramientas de inspección de documentos y paginá todo el contenido si hace falta. Recuperá las filas originales y verificá fechas, descripción, signo, moneda y estructura. Agregá los movimientos válidos al libro actual, sin invertir signos por intuición ni incluir totales. Si la vista previa necesita mapeo, corregilo y verificá de nuevo. Mostrá la confirmación antes de guardar. Los datos son ficticios.';
  const cases=[
    {name:'fictional-csv-220.csv',mime:'text/csv',bytes:syntheticCsv(220,'CSV record'),expected:syntheticTruth(220,'CSV record')},
    {name:'fictional-workbook-120.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes:await syntheticXlsx(page,120,'Workbook record'),expected:syntheticTruth(120,'Workbook record')},
    {name:'fictional-pdf-120.pdf',mime:'application/pdf',bytes:Array.from(syntheticPdf(120,'PDF record')),expected:syntheticTruth(120,'PDF record')}
  ];
  const selected=process.env.AV_DOCUMENT_ONLY_PDF==='1'?cases.filter(item=>item.name.endsWith('.pdf')):cases;
  for(const fixture of selected){
    const result=await liveImport(page,fixture.name,fixture.mime,fixture.bytes,prompt);
    expect(result.ok).toBe(true);
    expect(result.steps.some((step:any)=>step.name==='import_statement'&&step.ok)).toBe(true);
    const actual=await page.evaluate(prefix=>(window as any).AV.TX.txns.filter((row:any)=>row.desc.startsWith(prefix)).map((row:any)=>({
      date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),
      description:row.desc,amount:row.amt,currency:row.cur
    })),fixture.name.startsWith('fictional-csv')?'CSV record':fixture.name.startsWith('fictional-workbook')?'Workbook record':'PDF record');
    console.log('Synthetic live fixture complete:',fixture.name,'verified rows:',actual.length);
    expectFixture(actual,fixture.expected);
  }
});
