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
  for(let approval=0;approval<16;approval++){
    if(await page.evaluate(()=>(window as any).recoveryTurnDone)) break;
    await expect(page.locator('#log [data-ok]').last()).toBeVisible({timeout:120000});
    await page.evaluate(()=>(window as any).AV.chat.confirm(true));
    await page.waitForFunction(()=>(window as any).recoveryTurnDone||document.querySelector('#log [data-ok]'),null,{timeout:120000});
  }
  expect(await page.evaluate(()=>(window as any).recoveryTurnDone)).toBe(true);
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
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');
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
  test.setTimeout(360000);
  const bytes=await syntheticVisionJpeg(page);
  const source=await page.evaluate(async bytes=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;av.sdk.configure({model:'gpt-6-luna'});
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
  for(let approval=0;approval<4;approval++){
    await page.waitForFunction(()=>document.querySelector('#log [data-ok]')||(window as any).visionTurnDone,null,{timeout:120000});
    if(await page.evaluate(()=>(window as any).visionTurnDone))break;
    const tool=await page.locator('#log [data-ok]').first().evaluate((button:any)=>button.closest('[data-confirm-tool]')?.getAttribute('data-confirm-tool')||'');
    await page.evaluate(()=>(window as any).AV.chat.confirm(true));
    if(tool)await expect(page.locator(`#log [data-confirm-tool="${tool}"] [data-ok]`)).toHaveCount(0,{timeout:120000});
  }
  await page.waitForFunction(()=>(window as any).visionTurnDone,null,{timeout:120000});
  const result=await page.evaluate(()=>(window as any).visionTurn);
  expect(result.ok).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='inspect_ledger'&&step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='import_statement'&&step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements'&&step.ok)).toBe(true);

  const actual=await page.evaluate(()=>(window as any).AV.TX.txns.map((row:any)=>({
    date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),
    description:row.desc,amount:row.amt,currency:row.cur,account:row.acct,category:row.cat
  })));
  const expected=syntheticTruth(20);
  expect(actual).toHaveLength(expected.length);
  const byDescription=new Map<string,any>(actual.map((row:any)=>[row.description,row]));
  for(const wanted of expected){
    const got:any=byDescription.get(wanted.description);
    expect(got).toBeTruthy();
    expect(got.date).toBe(wanted.date);
    expect(Math.round(got.amount*100)).toBe(Math.round(wanted.amount*100));
    expect(got.currency).toBe(wanted.currency);
    expect(got.category).toBeTruthy();
    expect(got.category.toLowerCase()).not.toBe('otros');
  }
});

test('live Luna imports and categorizes JPEG, CSV, workbook, and PDF sent with no user text',async({page})=>{
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');
  test.setTimeout(720000);
  const cases=[
    {name:'fictional-supermarket-scan.jpg',mime:'image/jpeg',bytes:await syntheticVisionJpeg(page,'SUPERMERCADO TATA',20),expected:syntheticTruth(20,'SUPERMERCADO TATA'),category:/super|almac[eé]n|aliment|comida/i},
    {name:'fictional-bakery.csv',mime:'text/csv',bytes:syntheticCsv(8,'PANADERIA LA ESPIGA'),expected:syntheticTruth(8,'PANADERIA LA ESPIGA'),category:/pan|comida|aliment|super/i},
    {name:'fictional-utilities.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes:await syntheticXlsx(page,8,'UTE ENERGIA'),expected:syntheticTruth(8,'UTE ENERGIA'),category:/servicio|electric|energ[ií]a|ute/i},
    {name:'fictional-pharmacy.pdf',mime:'application/pdf',bytes:Array.from(syntheticPdf(8,'FARMACIA CENTRAL')),expected:syntheticTruth(8,'FARMACIA CENTRAL'),category:/salud|farmacia/i}
  ];
  await page.evaluate(()=>{
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    av.sdk.configure({model:'gpt-6-luna'});
    (window as any).fileOnlyTurnDone=false;
  });
  const visionImageCounts:number[]=[];
  page.on('request',request=>{
    if(!request.url().endsWith('/api/openai/responses'))return;
    const body=request.postDataJSON();
    const count=(body.input||[]).filter((item:any)=>item.role==='user')
      .flatMap((item:any)=>item.content||[]).filter((item:any)=>item.type==='input_image').length;
    visionImageCounts.push(count);
  });
  await page.evaluate(fixtures=>{
    const files=fixtures.map(({name,mime,bytes}:any)=>new File([typeof bytes==='string'?bytes:Uint8Array.from(bytes)],name,{type:mime}));
    (window as any).AV.chat.send({files}).then((result:any)=>{
      (window as any).fileOnlyTurn=result;(window as any).fileOnlyTurnDone=true;
    });
  },cases);
  await page.waitForFunction(()=>(window as any).fileOnlyTurnDone,null,{timeout:660000});
  const result=await page.evaluate(()=>(window as any).fileOnlyTurn);
  expect(result.ok).toBe(true);
  expect(visionImageCounts.some(count=>count>0)).toBe(true);
  const imports=result.steps.filter((step:any)=>step.name==='import_statement'&&step.ok&&step.args?.stage==='commit');
  expect(imports).toHaveLength(4);
  expect(new Set(imports.map((step:any)=>step.args.extract_id)).size).toBe(4);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements'&&step.ok)).toBe(true);
  await expect(page.locator('.msg--u').last().locator('.msg__b')).toHaveText(cases.map(item=>item.name).join(' · '));
  await expect(page.locator('[data-confirm-tool]')).toHaveCount(0);
  const actual=await page.evaluate(()=>(window as any).AV.TX.txns.map((row:any)=>({
    date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),
    description:row.desc,amount:row.amt,currency:row.cur,account:row.acct,category:row.cat
  })));
  expect(actual).toHaveLength(44);
  const truth=cases.flatMap(item=>item.expected);
  expectFixture(actual,truth);
  const accountLabels:string[]=[...new Set<string>(actual.map((row:any)=>String(row.account||'')))];
  expect(accountLabels.every(label=>/rep[uú]blica|brou/i.test(label)),`Account labels returned by the import: ${accountLabels.join(' · ')}`).toBe(true);
  for(const fixture of cases){
    const rows=actual.filter(row=>row.description.startsWith(fixture.expected[0].description.replace(/ 001$/,'')));
    expect(rows).toHaveLength(fixture.expected.length);
    for(const row of rows){
      expect(row.category).toBeTruthy();
      expect(row.category.toLowerCase()).not.toMatch(/^otros(?:\s|$)/);
      if(row.amount>0){
        const merchantCategory=fixture.category.test(row.category);
        const explicitCredit=/ingreso|reintegro|devoluci[oó]n|cr[eé]dito/i.test(row.category);
        expect(merchantCategory||explicitCredit).toBe(true);
      }else expect(row.category).toMatch(fixture.category);
    }
  }
});

test('live Luna uses current user tags and creates useful categories for all recognizable synthetic expenses',async({page})=>{
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');
  test.setTimeout(240000);
  const rows=await page.evaluate(async()=>{
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    av.sdk.configure({model:'gpt-6-luna'});
    const csv=[
      'Date,Description,Account,Currency,Amount',
      '2026-09-02,PANADERIA LA ESPIGA,Cuenta QA,UYU,-180.00',
      '2026-09-03,QUESERIA LA OVEJA,Cuenta QA,UYU,-530.00',
      '2026-09-04,TALLER MECANICO EL RAYO,Cuenta QA,UYU,-2800.00',
      '2026-09-05,LIBRERIA EL ESTUDIANTE,Cuenta QA,UYU,-420.00',
      '2026-09-06,CAFETERIA LA PLAZA,Cuenta QA,UYU,-100.00'
    ].join('\n');
    const preview=await av.sdk.tool('import_statement').run({stage:'preview',text:csv});
    if(!preview.ok||preview.verdict==='no')throw new Error(JSON.stringify(preview));
    const imported=await av.sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'append'});
    if(!imported.ok)throw new Error(JSON.stringify(imported));
    const listed=await av.sdk.tool('inspect_ledger').run({kind:'rows',limit:20});
    const preferred=listed.rows.find((row:any)=>row.description==='CAFETERIA LA PLAZA');
    const saved=await av.sdk.tool('categorize_movements').run({assignments:[{row_ids:[preferred.id],category:'Comidas favoritas'}]});
    if(!saved.ok)throw new Error(JSON.stringify(saved));
    return listed.rows.map((row:any)=>({id:row.id,description:row.description,date:row.date,amount:row.amount,currency:row.currency,sourceCategory:row.category}));
  });
  expect(rows).toHaveLength(5);
  const before=new Map(rows.map((row:any)=>[row.id,row]));
  let injectedInstructions='';
  page.on('request',request=>{
    if(!injectedInstructions&&request.url().endsWith('/api/openai/responses'))
      injectedInstructions=request.postDataJSON().instructions;
  });
  await page.evaluate(()=>{
    (window as any).categoryTurnDone=false;
    (window as any).AV.chat.send({text:'Categorizá todos estos movimientos según los comercios. Reutilizá mis categorías si encajan y creá las etiquetas nuevas que te parezcan más útiles. No me pidas que elija una categoría para cada fila.'}).then((result:any)=>{
      (window as any).categoryTurn=result;(window as any).categoryTurnDone=true;
    });
  });
  await expect(page.locator('#log [data-confirm-tool="categorize_movements"] [data-ok]')).toBeVisible({timeout:120000});
  await expect.poll(()=>injectedInstructions).toContain('Comidas favoritas');
  await expect.poll(()=>injectedInstructions).toMatch(/no hay una lista cerrada/i);
  await page.evaluate(()=>(window as any).AV.chat.confirm(true));
  await page.waitForFunction(()=>(window as any).categoryTurnDone,null,{timeout:90000});
  const result=await page.evaluate(()=>(window as any).categoryTurn);
  expect(result.ok).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements'&&step.ok)).toBe(true);
  const actual=await page.evaluate(async()=>{
    const result=await (window as any).AV.sdk.tool('inspect_ledger').run({kind:'rows',limit:20});
    return result.rows;
  });
  expect(actual).toHaveLength(5);
  const byDescription=new Map<string,any>(actual.map((row:any)=>[row.description,row]));
  expect(byDescription.get('CAFETERIA LA PLAZA').category).toBe('Comidas favoritas');
  for(const name of ['PANADERIA LA ESPIGA','QUESERIA LA OVEJA','TALLER MECANICO EL RAYO','LIBRERIA EL ESTUDIANTE']){
    const row:any=byDescription.get(name);
    expect(row.category).toBeTruthy();
    expect(row.category.toLowerCase()).not.toBe('otros');
  }
  expect(actual.some((row:any)=>!new Set(rows.map((source:any)=>source.sourceCategory)).has(row.category))).toBe(true);
  for(const row of actual){
    const source:any=before.get(row.id);
    expect(row.date).toBe(source.date);
    expect(row.amount).toBe(source.amount);
    expect(row.currency).toBe(source.currency);
  }
});

test('live Luna recovers CSV, workbook, and full multi-page PDF through visible confirmations',async({page})=>{
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');
  test.setTimeout(600000);
  await page.evaluate(()=>{
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    av.sdk.configure({model:'gpt-6-luna'});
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
