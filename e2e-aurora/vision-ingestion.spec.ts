import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT, responseCall, responseText, streamResponse } from './chatgpt-fixture';
import { syntheticMixedScannedPdf, syntheticPdf, syntheticTruth, syntheticVisionJpeg } from './synthetic-statements';

const APP='http://localhost:4321/index.html';

async function boot(page:Page){
  await mockChatGPT(page);
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.sdk);
  await page.evaluate(async()=>{
    const av=(window as any).AV;
    await av.ready;
    av.sdk.forgetFiles();
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
  });
}

test('image evidence accepts exact transcribed rows with page provenance and counts',async({page})=>{
  await boot(page);
  const bytes=await syntheticVisionJpeg(page,'Fictional shop',20);
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const av=(window as any).AV,sdk=av.sdk;
    const staged=sdk.stage('Banco República (BROU) ficticio.jpg',Uint8Array.from(bytes));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page:1});
    const movements=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,
      direction:row.amount<0?'debit':'credit',currency:row.currency,account:'BROU',category:'Pan con queso',source:{page:1,row:index+1,occurrence:1}}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,
      page_counts:[{page:1,movement_count:expected.length}],complete_file:true});
    const ledger=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',limit:100});
    return {
      staged,evidence:{ok:evidence.ok,imagePages:evidence.imagePages,image:evidence._images?.[0]},receipt,rows:ledger.rows
    };
  },{bytes,expected});

  expect(result.evidence.ok).toBe(true);
  expect(result.evidence.imagePages).toEqual([1]);
  expect(result.evidence.image).toMatch(/^data:image\/jpeg;base64,/);
  expect(result.receipt).toMatchObject({accepted_count:expected.length,rejected_count:0,complete:true});
  expect(result.rows).toHaveLength(expected.length);
  for(const wanted of expected){
    const got=result.rows.find((row:any)=>row.description===wanted.description);
    expect(got).toMatchObject({date:wanted.date,amount:wanted.amount,currency:wanted.currency,
      account:'BROU',category:'Pan con queso'});
    expect(got.sourceRefs?.[0]).toMatchObject({file_id:result.staged.file_id,page:1,occurrence:1});
  }
});

test('manual visual rows require direction and store debit and credit signs exactly',async({page})=>{
  await boot(page);
  const bytes=await syntheticVisionJpeg(page,'Fictional shop',2);
  const expected=syntheticTruth(2);
  const result=await page.evaluate(async({bytes,expected})=>{
    const sdk=(window as any).AV.sdk;
    const file=sdk.stage('direction-check.jpeg',Uint8Array.from(bytes));
    await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1});
    const movement=(index:number,direction?:string)=>({date:expected[index].date,description:expected[index].description,
      amount:Math.abs(expected[index].amount),...(direction?{direction}:{}),currency:expected[index].currency,
      account:'Cuenta prueba',category:'Compras',source:{page:1,row:index+1,occurrence:1}});
    const first=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[movement(0),movement(1,'credit')],
      page_counts:[{page:1,movement_count:2}],complete_file:true});
    const completed=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[movement(0,'debit')],
      page_counts:[{page:1,movement_count:2}],complete_file:true});
    const ledger=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Fictional shop',limit:10});
    return {first,completed,rows:ledger.rows};
  },{bytes,expected});
  expect(result.first).toMatchObject({accepted_count:1,rejected_count:1,complete:false});
  expect(result.first.rejected[0].reason).toBe('sentido débito/crédito requerido');
  expect(result.completed).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.rows).toHaveLength(2);
  expect(result.rows.find((row:any)=>row.sourceRefs?.[0]?.row===1).amount).toBe(-Math.abs(expected[0].amount));
  expect(result.rows.find((row:any)=>row.sourceRefs?.[0]?.row===2).amount).toBe(Math.abs(expected[1].amount));
});

test('explicit category labels are saved and uncategorized visual rows remain pending',async({page})=>{
  await boot(page);
  const bytes=await syntheticVisionJpeg(page,'Fictional shop',2);
  const result=await page.evaluate(async bytes=>{
    const sdk=(window as any).AV.sdk;
    const file=sdk.stage('category-index.jpeg',Uint8Array.from(bytes));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1});
    const receipt=await sdk.tool('import_statement').run({file_id:file.file_id,complete_file:true,page_counts:[{page:1,movement_count:2}],movements:[
      {date:'2026-10-01',description:'PANADERIA PRUEBA',amount:-10,direction:'debit',currency:'UYU',account:'Banco Prueba',category:'Comida',source:{page:1,row:1,occurrence:1}},
      {date:'2026-10-02',description:'FARMACIA PRUEBA',amount:-20,direction:'debit',currency:'UYU',account:'Banco Prueba',category:'',source:{page:1,row:2,occurrence:1}}
    ]});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'PRUEBA'});
    return {evidence,receipt,categories:rows.rows.map((row:any)=>row.category).sort()};
  },Array.from(bytes));
  expect(result.evidence.imagePages).toEqual([1]);
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:false});
  expect(result.receipt.pending_category_ids).toHaveLength(1);
  expect(result.categories).toEqual(['','Comida']);
});

test('a visible attachment filename resolves to its staged id across inspection and append',async({page})=>{
  await boot(page);
  const bytes=await syntheticVisionJpeg(page,'Fictional shop',8);
  const expected=syntheticTruth(8);
  const result=await page.evaluate(async({bytes,expected})=>{
    const av=(window as any).AV,sdk=av.sdk;
    const name='WhatsApp statement.jpeg';
    const staged=sdk.stage(name,Uint8Array.from(bytes));
    const inspected=await sdk.tool('inspect_ledger').run({kind:'file',file_id:name,page:1});
    const movements=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,direction:row.amount<0?'debit':'credit',currency:row.currency,
      account:'OCA',category:'Compras',source:{page:1,row:index+1,occurrence:1}}));
    const receipt=await sdk.tool('import_statement').run({file_id:name,movements,page_counts:[{page:1,movement_count:expected.length}],complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',limit:50});
    return {staged,inspected:{ok:inspected.ok,file_id:inspected.file_id,imagePages:inspected.imagePages},receipt,rows:rows.rows};
  },{bytes,expected});
  expect(result.staged.ok).toBe(true);
  expect(result.inspected).toEqual({ok:true,file_id:result.staged.file_id,imagePages:[1]});
  expect(result.receipt).toMatchObject({file_id:result.staged.file_id,accepted_count:expected.length,rejected_count:0,complete:true});
  expect(result.rows).toHaveLength(expected.length);
  expect(result.rows.every((row:any)=>row.sourceRefs?.[0]?.file_id===result.staged.file_id)).toBe(true);
});

test('a partial visual append completes by file id without duplicating accepted rows',async({page})=>{
  await boot(page);
  const bytes=await syntheticVisionJpeg(page,'Fictional shop',6);
  const expected=syntheticTruth(6);
  const result=await page.evaluate(async({bytes,expected})=>{
    const av=(window as any).AV,sdk=av.sdk;
    const staged=sdk.stage('extract-id-only.jpeg',Uint8Array.from(bytes));
    await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page:1});
    const movements=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,direction:row.amount<0?'debit':'credit',currency:row.currency,
      account:'OCA',category:'Compras',source:{page:1,row:index+1,occurrence:1}}));
    const partial=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,complete_file:true});
    const completed=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,page_counts:[{page:1,movement_count:expected.length}],complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',limit:20});
    return {partial,completed,rows:rows.rows};
  },{bytes,expected});
  expect(result.partial).toMatchObject({accepted_count:expected.length,complete:false,page_count_status:{missing_page_counts:[1]}});
  expect(result.completed).toMatchObject({accepted_count:expected.length,rejected_count:0,complete:true});
  expect(result.rows).toHaveLength(expected.length);
});

test('scanned PDF pages are inspected and blank cover pages close with a zero count',async({page})=>{
  await boot(page);
  const bytes=await syntheticMixedScannedPdf(page,'Fictional shop');
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const av=(window as any).AV,sdk=av.sdk;
    const staged=sdk.stage('statement-with-scanned-page.pdf',Uint8Array.from(bytes));
    const cover=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page:1});
    const secondPage=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page:2});
    const repeated=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page:2});
    const movements=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,direction:row.amount<0?'debit':'credit',currency:row.currency,
      account:'Banco República',category:'Compras',source:{page:2,row:index+1,occurrence:1}}));
    const imagePages=[...new Set([...(cover.imagePages||[]),...(secondPage.imagePages||[])])];
    const pageCounts=imagePages.map((page:number)=>({page,movement_count:page===2?expected.length:0}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,page_counts:pageCounts,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',limit:100});
    return {cover,secondPage,repeated,receipt,rows:rows.rows};
  },{bytes:Array.from(bytes),expected});

  expect(result.cover.imagePages).toEqual([1]);
  expect(result.secondPage.imagePages).toEqual([2]);
  expect(result.secondPage._images).toHaveLength(1);
  expect(result.repeated).toMatchObject({ok:true,already_read:true,_images:[]});
  expect(result.receipt).toMatchObject({accepted_count:expected.length,rejected_count:0,complete:true});
  expect(result.rows).toHaveLength(expected.length);
  expect(result.rows.every((row:any)=>row.sourceRefs?.[0]?.page===2)).toBe(true);
});

test('each mixed PDF page is inspected once and blank pages receive zero movement counts',async({page})=>{
  await boot(page);
  const bytes=await syntheticMixedScannedPdf(page,'Fictional shop',true);
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const sdk=(window as any).AV.sdk;
    const staged=sdk.stage('statement-with-pending-blank-page.pdf',Uint8Array.from(bytes));
    const inspected=[];
    for(let page=1;page<=3;page++)inspected.push(await sdk.tool('inspect_ledger').run({file_id:staged.file_id,kind:'file',page}));
    const movements=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,direction:row.amount<0?'debit':'credit',currency:row.currency,
      account:'Banco República',category:'Compras',source:{page:2,row:index+1,occurrence:1}}));
    const visualPages=[...new Set(inspected.flatMap((part:any)=>part.imagePages||[]))];
    const pageCounts=visualPages.map((page:number)=>({page,movement_count:page===2?expected.length:0}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,page_counts:pageCounts,complete_file:true});
    return {inspected:inspected.map((part:any)=>({page:part.page,imagePages:part.imagePages,images:part._images?.length||0})),receipt};
  },{bytes:Array.from(bytes),expected});
  expect(result.inspected.map((part:any)=>part.page)).toEqual([1,2,3]);
  expect(result.inspected.flatMap((part:any)=>part.imagePages)).toEqual([1,2,3]);
  expect(result.inspected.every((part:any)=>part.images===1)).toBe(true);
  expect(result.receipt).toMatchObject({accepted_count:expected.length,rejected_count:0,complete:true});
});

test('after a visual page, the next model turn must transcribe it or explain its exclusion',async({page})=>{
  await boot(page);
  const bytes=await syntheticVisionJpeg(page,'Fictional shop',4);
  const file=await page.evaluate(bytes=>{
    const staged=(window as any).AV.sdk.stage('follow-up.jpeg',Uint8Array.from(bytes));
    return staged.file_id;
  },Array.from(bytes));
  let requests=0,nextText='',pageImages=0,importSchema='';
  await page.route('**/api/openai/responses',async route=>{
    requests++;
    if(requests===1){
      await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseCall('inspect_ledger',{
        kind:'file',file_id:file,page:1
      }))});
      return;
    }
    const body=route.request().postDataJSON();
    const userContent=(body.input||[]).filter((item:any)=>item.role==='user').flatMap((item:any)=>item.content||[]);
    nextText=userContent.filter((part:any)=>part.type==='input_text').map((part:any)=>part.text).join('\n');
    pageImages=userContent.filter((part:any)=>part.type==='input_image').length;
    const tools=(body.tools||[]).flatMap((group:any)=>group.tools||[]);
    importSchema=JSON.stringify(tools.find((tool:any)=>tool.name==='import_statement')?.parameters||{});
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('La página quedó revisada.'))});
  });
  const result=await page.evaluate(()=> (window as any).AV.sdk.ask('Revisá este documento.',{}));
  expect(requests).toBe(2);
  expect(pageImages).toBe(1);
  expect(nextText).toContain('source.page');
  expect(nextText).toContain('source.row');
  expect(importSchema).toContain('movements');
  expect(importSchema).toContain('page_counts');
  expect(importSchema).toContain('complete_file');
  expect(result).toMatchObject({ok:true,text:'La página quedó revisada.'});
});

test('visual count mismatches are exposed and corrected before the next page is read',async({page})=>{
  await boot(page);
  const bytes=await syntheticMixedScannedPdf(page,'Fictional shop',true);
  const expected=syntheticTruth(20);
  const file=await page.evaluate(bytes=>{
    const staged=(window as any).AV.sdk.stage('visual-count-recovery.pdf',Uint8Array.from(bytes));
    return {file_id:staged.file_id,name:staged.name};
  },Array.from(bytes));
  let requests=0,imagesPerRequest:number[]=[],imagePrompts:string[]=[],firstDeferred=false,countMismatchExposed=false,requestTrace:string[]=[];
  const movements=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,
    direction:row.amount<0?'debit':'credit',currency:row.currency,account:'Banco República',category:'Compras',
    source:{page:2,row:index+1,occurrence:1}}));
  await page.route('**/api/openai/responses',async route=>{
    requests++;
    if(requests===1){
      const output=[
        ...responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:1}).output,
        ...responseCall('import_statement',{file_id:file.file_id,movements:[],page_counts:[{page:1,movement_count:0}],complete_file:true}).output,
        ...responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:2}).output
      ];
      await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output})});
      return;
    }
    const body=route.request().postDataJSON(),userMessages=(body.input||[]).filter((item:any)=>item.role==='user');
    const imageMessages=userMessages.filter((item:any)=>(item.content||[]).some((part:any)=>part.type==='input_image'));
    imagesPerRequest.push(imageMessages.reduce((sum:number,item:any)=>sum+(item.content||[]).filter((part:any)=>part.type==='input_image').length,0));
    imagePrompts.push(imageMessages.flatMap((item:any)=>item.content||[]).filter((part:any)=>part.type==='input_text').map((part:any)=>part.text).join('\n'));
    requestTrace.push(`request=${requests} images=${imagesPerRequest.at(-1)} deferred=${JSON.stringify(body.input).includes('visual-page-pending')} prompt=${imagePrompts.at(-1)}`);
    if(requests===2){
      firstDeferred=JSON.stringify(body.input).includes('visual-page-pending');
      const output=[
        ...responseCall('import_statement',{file_id:file.file_id,movements:[],page_counts:[{page:1,movement_count:0}],complete_file:true}).output,
        ...responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:2}).output
      ];
      await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output})});
      return;
    }
    if(requests===3){
      const output=[
        ...responseCall('import_statement',{file_id:file.file_id,movements,page_counts:[{page:2,movement_count:expected.length-1}],complete_file:false}).output,
        ...responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:3}).output
      ];
      await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output})});
      return;
    }
    if(requests===4){
      const input=JSON.stringify(body.input);
      countMismatchExposed=input.includes('page_count_status')&&input.includes('overfilled_pages');
      const output=[
        ...responseCall('import_statement',{file_id:file.file_id,movements:[],page_counts:[{page:2,movement_count:expected.length}],complete_file:false}).output,
        ...responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:3}).output
      ];
      await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output})});
      return;
    }
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseCall('import_statement',{
      file_id:file.file_id,movements:[],page_counts:[{page:3,movement_count:0}],complete_file:true
    }))});
  });
  const result=await page.evaluate(async(file)=>{
    const av=(window as any).AV,trace:any[]=[];
    const turn=await av.sdk.ask('Leé y cargá este extracto adjunto.',{
      attachmentAuthorization:{files:[file],allowImport:true},
      onStep:({call,result}:any)=>trace.push({name:call.name,page:call.args?.page,pageCounts:call.args?.page_counts,
        ok:result?.ok,reason:result?.reason,status:result?.page_count_status&&{complete:result.page_count_status.complete,
          missing:result.page_count_status.missing_page_counts,underfilled:result.page_count_status.underfilled_pages,
          overfilled:result.page_count_status.overfilled_pages},pending:result?.coverage?.pending_pages})
    });
    const rows=av.TX.txns.map((row:any)=>({date:row.date,description:row.desc,amount:row.amt,currency:row.cur,source:row.sourceRefs?.[0]}));
    return {turn,trace,rows};
  },file);
  const {turn,trace,rows}=result;
  expect(requests,JSON.stringify({requestTrace,trace,turn:{ok:turn.ok,reason:turn.reason_es||turn.reason,attachments:turn.attachments,steps:turn.steps?.length},rows:rows.length})).toBe(5);
  /* La página 1 es el resumen: se cerró con su conteo aceptado, así que su
     imagen se liberó antes del pedido siguiente. La primera respuesta con
     imagen es la de la página 2. */
  expect(imagesPerRequest).toEqual([0,1,1,1]);
  expect(imagesPerRequest.slice(1).every(count=>count===1)).toBe(true);
  expect(imagePrompts[0]).toBe('');
  expect(imagePrompts[1]).toContain('Páginas 2');
  expect(imagePrompts[2]).toContain('Páginas 2');
  expect(imagePrompts[2]).not.toContain('Páginas 1');
  expect(imagePrompts[3]).toContain('Páginas 3');
  expect(imagePrompts[3]).not.toContain('Páginas 2');
  expect(firstDeferred).toBe(true);
  expect(countMismatchExposed).toBe(true);
  expect(turn).toMatchObject({ok:true,attachments:[{file_id:file.file_id,state:'committed'}]});
  expect(rows).toHaveLength(expected.length);
  expect(rows.every((row:any)=>row.source?.page===2)).toBe(true);
});

test('a grouped source read attaches one image per response',async({page})=>{
  await boot(page);
  const bytes=await syntheticMixedScannedPdf(page);
  const files=await page.evaluate(bytes=>[1,2,3,4].map(index=>{
    const staged=(window as any).AV.sdk.stage(`batch-image-${index}.pdf`,Uint8Array.from(bytes));
    return {file_id:staged.file_id,name:`batch-image-${index}.pdf`};
  }),Array.from(bytes));
  let requests=0,images=0,toolResults='';
  await page.route('**/api/openai/responses',async route=>{
    requests++;
    if(requests===1){
      const output=[{type:'function_call',call_id:'inspect-batch',name:'inspect_ledger',arguments:JSON.stringify({sources:files.map(file=>({file_id:file.file_id,page:1}))})}];
      await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output})});
      return;
    }
    const body=route.request().postDataJSON();
    images=(body.input||[]).flatMap((item:any)=>item.content||[]).filter((part:any)=>part.type==='input_image').length;
    toolResults=JSON.stringify(body.input);
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('Leé un archivo visual por llamada.'))});
  });
  const result=await page.evaluate(()=> (window as any).AV.sdk.ask('Leé estos archivos.',{}));
  expect(requests).toBe(2);
  /* El lote corre entero, pero sólo la primera fuente visual viaja como
     imagen: las demás esperan a la respuesta siguiente. Antes el lote se
     rechazaba con read-one-source-at-a-time, y eso contradecía el esquema
     que la propia herramienta publica. */
  expect(images).toBe(1);
  expect(toolResults).not.toContain('read-one-source-at-a-time');
  expect(toolResults).toContain('image_indexes');
  expect(result).toMatchObject({ok:true,text:'Leé un archivo visual por llamada.'});
});

test('a reviewed PDF summary page stays excluded and visually counted rows append exactly',async({page})=>{
  await boot(page);
  const expected=syntheticTruth(12,'Fictional shop');
  const bytes=Array.from(syntheticPdf(12,'Fictional shop',{summaryPage:true,summaryOptions:12}));
  const result=await page.evaluate(async({bytes,expected})=>{
    const av=(window as any).AV,sdk=av.sdk;
    const staged=sdk.stage('fictional-summary-statement.pdf',Uint8Array.from(bytes));
    const firstPage=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page:1});
    const secondPage=await sdk.tool('inspect_ledger').run({kind:'file',file_id:staged.file_id,page:2});
    const candidates=(firstPage.source_rows||[]).map((row:any)=>row.movement_candidate).filter(Boolean);
    const movements=expected.map((row:any,index:number)=>{
      const candidate=candidates.find((item:any)=>item.date===row.date&&item.description===row.description);
      return candidate?{source:candidate.source,account:'Banco República (BROU)',direction:row.amount<0?'debit':'credit',category:'Compras'}:{date:row.date,description:row.description,amount:row.amount,
        direction:row.amount<0?'debit':'credit',currency:row.currency,account:'Banco República (BROU)',category:'Compras',source:{page:1,row:index+1,occurrence:1}};
    });
    const imagePages=[...new Set([...(firstPage.imagePages||[]),...(secondPage.imagePages||[])])];
    const pageCounts=imagePages.map((page:number)=>({page,movement_count:movements.filter((movement:any)=>Number(movement.source.page||movement.source.sheet)===page).length}));
    const receipt=await sdk.tool('import_statement').run({file_id:staged.file_id,movements,page_counts:pageCounts,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Fictional shop',limit:50});
    return {firstPage,secondPage,receipt,rows:rows.rows};
  },{bytes,expected});
  expect(result.firstPage.manifest.pages).toBe(2);
  expect(result.secondPage.source_rows.every((row:any)=>!row.movement_candidate)).toBe(true);
  expect(result.receipt,JSON.stringify({receipt:result.receipt,page2Candidates:result.secondPage.source_rows.map((row:any)=>({location:row.location,description:row.movement_candidate?.description}))})).toMatchObject({accepted_count:expected.length,rejected_count:0,complete:true});
  expect(result.rows.slice().sort((a:any,b:any)=>a.date.localeCompare(b.date)).map((row:any)=>({
    date:row.date,description:row.description,amount:row.amount,currency:row.currency
  }))).toEqual(expected);
});

test('two identical visual source movements stay distinct and a completed-file retry is idempotent',async({page})=>{
  await boot(page);
  const bytes=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=900;canvas.height=300;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,900,300);
    ctx.fillStyle='#000';ctx.font='24px monospace';
    ctx.fillText('BANCO FICTICIO - EXTRACTO',30,50);
    ctx.fillText('2026-09-12 CAFE DEL PUERTO -125.00 UYU',30,110);
    ctx.fillText('2026-09-12 CAFE DEL PUERTO -125.00 UYU',30,155);
    const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/jpeg'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  const result=await page.evaluate(async(bytes)=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const file=av.sdk.stage('same-purchases.jpeg',Uint8Array.from(bytes));
    await av.sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',page:1});
    const movements=[1,2].map(row=>({date:'2026-09-12',description:'CAFE DEL PUERTO',amount:-125,direction:'debit',currency:'UYU',
      account:'Banco Ficticio',category:'Cafetería',source:{page:1,row,occurrence:1}}));
    const first=await av.sdk.tool('import_statement').run({file_id:file.file_id,movements,page_counts:[{page:1,movement_count:2}],complete_file:true});
    const second=await av.sdk.tool('import_statement').run({file_id:file.file_id,movements,page_counts:[{page:1,movement_count:2}],complete_file:true});
    const rows=await av.sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'CAFE DEL PUERTO'});
    return {file_id:file.file_id,first,second,rows:rows.rows};
  },bytes);
  expect(result.first).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.second).toMatchObject({already_complete:true,accepted_count:0,complete:true});
  expect(result.rows).toHaveLength(2);
  expect(new Set(result.rows.map((row:any)=>row.sourceRefs?.[0]?.row)).size).toBe(2);
  expect(result.rows.every((row:any)=>row.sourceRefs?.[0]?.file_id===result.file_id)).toBe(true);
});

test('the shipped client has no local image-recognition model or OCR tool',async({page,request})=>{
  await boot(page);
  const client=await page.evaluate(()=>{
    const sdk=(window as any).AV.sdk;
    return {tool:sdk.tool('ocr_pdf'),ocr:sdk.ocr,inventory:sdk.ocrInventory,warm:sdk.ocrWarm};
  });
  expect(client).toEqual({tool:null});
  const removed=await request.get('http://localhost:4321/vendor/rapidocr/models/det.onnx');
  expect(removed.status()).toBe(404);
});
