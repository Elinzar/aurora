import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';
import { syntheticMixedScannedPdf, syntheticTruth, syntheticVisionJpeg } from './synthetic-statements';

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

test('image files are handed to ChatGPT Vision and can be recovered and appended',async({page})=>{
  await boot(page);
  const bytes=await syntheticVisionJpeg(page,'Fictional shop',20);
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const av=(window as any).AV,sdk=av.sdk;
    const staged=sdk.stage('banco-republica-ficticio.jpg',Uint8Array.from(bytes));
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
    const records=expected.map((row:any)=>({
      date:row.date,description:row.description,amount:row.amount,currency:row.currency,
      account:'Banco República',source_ids:['p1']
    }));
    const recovered=await sdk.tool('import_statement').run({
      stage:'preview',file_id:staged.file_id,records,complete:true
    });
    const committed=await sdk.tool('import_statement').run({
      stage:'commit',extract_id:recovered.extract_id,mode:'append'
    });
    return {
      preview:{ok:preview.ok,stage:preview.stage,visionRequired:preview.visionRequired,
        pages:preview.pages,imagePages:preview.imagePages,nextPages:preview.nextPages,
        image:preview._images?.[0]},
      recovered:{ok:recovered.ok,complete:recovered.recovery?.complete,
        missing:recovered.recovery?.missing_source_ids,rows:recovered.rows},
      committed,rows:av.TX.txns.map((row:any)=>({date:row.date.toISOString().slice(0,10),description:row.desc,
        amount:row.amt,currency:row.cur,account:row.acct}))
    };
  },{bytes,expected});

  expect(result.preview.ok).toBe(true);
  expect(result.preview.stage).toBe('vision');
  expect(result.preview.visionRequired).toBe(true);
  expect(result.preview.pages).toBe(1);
  expect(result.preview.imagePages).toEqual([1]);
  expect(result.preview.nextPages).toEqual([]);
  expect(result.preview.image).toMatch(/^data:image\/jpeg;base64,/);
  expect(result.recovered.ok).toBe(true);
  expect(result.recovered.complete).toBe(true);
  expect(result.recovered.missing).toEqual([]);
  expect(result.committed.ok).toBe(true);
  expect(result.rows).toHaveLength(expected.length);
  for(const wanted of expected){
    const got=result.rows.find((row:any)=>row.description===wanted.description);
    expect(got).toMatchObject({date:wanted.date,amount:wanted.amount,currency:wanted.currency,account:'Banco República'});
  }
});

test('an irregular scanned PDF is handed to Vision page by page, including a reviewed cover',async({page})=>{
  await boot(page);
  const bytes=await syntheticMixedScannedPdf(page,'Fictional shop');
  const expected=syntheticTruth(20);
  const result=await page.evaluate(async({bytes,expected})=>{
    const av=(window as any).AV,sdk=av.sdk;
    const staged=sdk.stage('statement-with-scanned-page.pdf',Uint8Array.from(bytes));
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
    const records=expected.map((row:any)=>({
      date:row.date,description:row.description,amount:row.amount,currency:row.currency,
      account:'Banco República',source_ids:['p2'],page:2
    }));
    const recovered=await sdk.tool('import_statement').run({
      stage:'preview',file_id:staged.file_id,records,complete:true,visual:true,
      exclusions:[{source_ids:['p1'],reason:'Página 1 revisada visualmente: no contiene movimientos.'}]
    });
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:recovered.extract_id,mode:'append'});
    return {preview:{ok:preview.ok,stage:preview.stage,pages:preview.pages,
      imagePages:preview.imagePages,nextPages:preview.nextPages,images:preview._images},
      recovered:{ok:recovered.ok,complete:recovered.recovery?.complete,missing:recovered.recovery?.missing_source_ids,
        viewed:recovered.recovery?.viewed_pages},committed,rows:av.TX.txns.length};
  },{bytes:Array.from(bytes),expected});

  expect(result.preview.ok).toBe(true);
  expect(result.preview.stage).toBe('vision');
  expect(result.preview.pages).toBe(2);
  expect(result.preview.imagePages).toEqual([1,2]);
  expect(result.preview.nextPages).toEqual([]);
  expect(result.preview.images).toHaveLength(2);
  expect(result.preview.images.every((image:string)=>image.startsWith('data:image/png;base64,'))).toBe(true);
  expect(result.recovered.ok).toBe(true);
  expect(result.recovered.complete).toBe(true);
  expect(result.recovered.missing).toEqual([]);
  expect(result.recovered.viewed).toEqual([1,2]);
  expect(result.committed.ok).toBe(true);
  expect(result.rows).toBe(expected.length);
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
