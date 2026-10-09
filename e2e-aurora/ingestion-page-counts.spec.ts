import {expect,test} from '@playwright/test';
import {mockChatGPT} from './chatgpt-fixture';
import {syntheticMixedScannedPdf,syntheticTruth} from './synthetic-statements';

const APP='http://localhost:4321/index.html';

test.beforeEach(async({page})=>{
  await mockChatGPT(page);await page.goto(APP);await page.waitForFunction(()=>(window as any).AV?.sdk);
  await page.evaluate(()=>(window as any).AV.ready);
  await page.evaluate(()=>{const av=(window as any).AV;av.sdk.forgetFiles();av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;});
});

test('visual PDF completion requires page counts to match unique accepted source refs and allows zero-movement pages',async({page})=>{
  const bytes=Array.from(await syntheticMixedScannedPdf(page,'Fictional shop',true));
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('page-count-contract.pdf',Uint8Array.from(bytes));
    const inspections=[];
    for(let page=1;page<=3;page++)inspections.push(await sdk.tool('inspect_ledger').run({kind:'document',file_id:file.file_id,view:'image',page}));
    const rows=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,direction:row.amount<0?'debit':'credit',currency:row.currency,account:'Banco Ficticio',category:'Pruebas',source:{page:2,row:index+1,occurrence:1}}));
    const counts=[{page:1,movement_count:0},{page:2,movement_count:20},{page:3,movement_count:0}];
    const partial=await sdk.tool('import_statement').run({file_id:file.file_id,movements:rows.slice(0,5),page_counts:counts,complete_file:true});
    const duplicateReplay=await sdk.tool('import_statement').run({file_id:file.file_id,movements:rows.slice(0,5),page_counts:counts,complete_file:true});
    const finished=await sdk.tool('import_statement').run({file_id:file.file_id,movements:rows.slice(5),page_counts:counts,complete_file:true});
    const afterComplete=await sdk.tool('import_statement').run({file_id:file.file_id,movements:rows,page_counts:counts,complete_file:true});
    const ledger=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Fictional shop',currency:'UYU',limit:100});
    return {file:file.file_id,inspections:inspections.map((item:any)=>({ok:item.ok,page:item.page,imagePages:item.imagePages,coverage:item.coverage})),partial,duplicateReplay,finished,afterComplete,rows:ledger.rows,total:ledger.total};
  },{bytes,expected});

  expect(result.inspections).toHaveLength(3);
  expect(result.partial).toMatchObject({ok:true,complete:false,accepted_count:5,reason:'incomplete-page-coverage'});
  expect(result.partial.page_count_status).toMatchObject({
    expected_by_page:{'1':0,'2':20,'3':0},
    accepted_by_page:{'1':0,'2':5,'3':0},
    missing_page_counts:[],
    underfilled_pages:[{page:2,expected:20,accepted:5,missing:15}],
    overfilled_pages:[]
  });
  expect(result.partial.reason_es).toContain('faltan 15 movimientos');
  expect(result.duplicateReplay.page_count_status.accepted_by_page['2']).toBe(5);
  expect(result.duplicateReplay.complete).toBe(false);
  expect(result.finished).toMatchObject({ok:true,complete:true,accepted_count:15});
  expect(result.finished.page_count_status).toMatchObject({complete:true,accepted_by_page:{'1':0,'2':20,'3':0}});
  expect(result.afterComplete).toMatchObject({ok:true,already_complete:true,complete:true});
  expect(result.total).toBe(20);
  expect(result.rows).toHaveLength(20);
});

test('a visual page count can be corrected without resending accepted rows',async({page})=>{
  const bytes=Array.from(await syntheticMixedScannedPdf(page,'Fictional shop',true));
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('count-correction.pdf',Uint8Array.from(bytes));
    for(let page=1;page<=3;page++)await sdk.tool('inspect_ledger').run({kind:'document',file_id:file.file_id,view:'image',page});
    const rows=expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,
      direction:row.amount<0?'debit':'credit',currency:row.currency,account:'Banco Ficticio',category:'Pruebas',
      source:{page:2,row:index+1,occurrence:1}}));
    const initial=await sdk.tool('import_statement').run({file_id:file.file_id,movements:rows,page_counts:[
      {page:1,movement_count:0},{page:2,movement_count:19},{page:3,movement_count:0}
    ],complete_file:false});
    const corrected=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[],page_counts:[{page:2,movement_count:20}],complete_file:false});
    const ledger=await sdk.tool('inspect_ledger').run({kind:'rows',contains:'Fictional shop',currency:'UYU',limit:100});
    return {initial,corrected,total:ledger.total,rows:ledger.rows};
  },{bytes,expected});
  expect(result.initial).toMatchObject({ok:true,accepted_count:20,complete:false});
  expect(result.initial.page_count_status.overfilled_pages).toEqual([{page:2,expected:19,accepted:20,extra:1}]);
  expect(result.corrected).toMatchObject({ok:true,accepted_count:0,complete:false});
  expect(result.corrected.page_count_status).toMatchObject({complete:true,accepted_by_page:{'1':0,'2':20,'3':0}});
  expect(result.total).toBe(20);
  expect(result.rows).toHaveLength(20);
});

test('every reviewed visual page requires an explicit count, including zero',async({page})=>{
  const bytes=Array.from(await syntheticMixedScannedPdf(page,'Fictional shop',true));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('unseen-page-count.pdf',Uint8Array.from(bytes));
    for(let page=1;page<=3;page++)await sdk.tool('inspect_ledger').run({kind:'document',file_id:file.file_id,view:'image',page});
    const accepted=await sdk.tool('import_statement').run({file_id:file.file_id,movements:[],page_counts:[
      {page:1,movement_count:0},{page:3,movement_count:0}
    ],complete_file:true});
    return accepted;
  },bytes);
  expect(result.complete).toBe(false);
  expect(result.invalid_page_counts).toEqual([]);
  expect(result.coverage.pending_pages).toEqual([]);
  expect(result.page_count_status.missing_page_counts).toEqual([2]);
  expect(result.reason_es).toContain('páginas 2 en page_counts');
});

test('visual page counts cannot be declared before that page was inspected',async({page})=>{
  const bytes=Array.from(await syntheticMixedScannedPdf(page,'Fictional shop',true));
  const result=await page.evaluate(async(bytes:number[])=>{
    const sdk=(window as any).AV.sdk,file=sdk.stage('unseen-page-count.pdf',Uint8Array.from(bytes));
    await sdk.tool('inspect_ledger').run({kind:'document',file_id:file.file_id,view:'image',page:1});
    await sdk.tool('inspect_ledger').run({kind:'document',file_id:file.file_id,view:'image',page:2});
    return sdk.tool('import_statement').run({file_id:file.file_id,movements:[],page_counts:[
      {page:1,movement_count:0},{page:2,movement_count:20},{page:3,movement_count:0}
    ],complete_file:true});
  },bytes);
  expect(result.complete).toBe(false);
  expect(result.invalid_page_counts).toEqual([{index:2,page:3,reason:'página todavía no inspeccionada'}]);
  expect(result.coverage.pending_pages).toEqual([3]);
  expect(result.reason_es).toContain('todavía no inspeccionada');
});
