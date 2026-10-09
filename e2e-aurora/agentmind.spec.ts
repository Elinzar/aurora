import { streamResponse, mockChatGPT, responseText, responseCall } from './chatgpt-fixture';
import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { syntheticMixedScannedPdf, syntheticPdf, syntheticTruth } from './synthetic-statements';

/**
 * El agente: memoria, y herramientas que no saben dónde corren.
 * --------------------------------------------------------------
 * Five failures from one sitting, all of them structural, all of them
 * reproduced here:
 *
 * · "No tenés por acá el historial de mensajes anteriores" — `ask()`
 *   built its conversation as `[system, user]`, so every turn was
 *   answered by a model that had never seen the one before it.
 * · "No, necesitás la app instalada para cargar un excel" — `context()`
 *   told the model, in the system prompt, that six tools were unavailable
 *   outside a window. The model repeated it faithfully. The prompt was
 *   the bug, not the model.
 * · The catalogue was filtered by `haveHost()`, so those six tools were
 *   not merely failing — they were invisible, and a tool the model
 *   cannot see is a tool it cannot decide to use.
 * · "Explicame por qué" produced "decime qué querés que te explique",
 *   which is the same memory failure wearing a different hat.
 * · A dropped PDF or Excel said "No pude leer el archivo", because the
 *   window's own intake was a `readAsText` while the agent had just
 *   promised it could open exactly that.
 */

const URL_APP = 'http://localhost:4321/index.html';
const OR = '**/api/openai/responses';
const say = responseText;

type Turn = { say?: string };

async function boot(page: Page, opts: { thread?: unknown; provider?: boolean } = {}) {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await mockChatGPT(page, opts.provider !== false);
  await page.addInitScript((o) => {
    const on = o.provider !== false;
    localStorage.setItem('av.agent', JSON.stringify({
      provider:on ? 'chatgpt' : '', model:on ? 'gpt-5' : ''
    }));
    /* Deliberately no `removeItem` here. `addInitScript` runs on EVERY
       navigation, so clearing the thread unconditionally deleted the
       conversation the moment the test reloaded — and the failure read as
       "persistence is broken" rather than as "the test deleted it first".
       Isolation does not need it: Playwright hands each test a fresh
       context, so localStorage starts empty anyway. */
    if (o.thread) localStorage.setItem('av.agent.thread', JSON.stringify(o.thread));
  }, { thread: opts.thread ?? null, provider: opts.provider });
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
  await page.waitForTimeout(450);
  return errors;
}

/** Capture what actually went on the wire, turn by turn. */
async function watch(page: Page, turns: Turn[]) {
  const wire: any[][] = [];
  let n = 0;
  await page.route(OR, route => {
    const body = route.request().postDataJSON();
    wire.push([{role:'system', content:body.instructions}, ...(body.input || []).map((m:any) => ({...m, content:Array.isArray(m.content) ? m.content.map((c:any) => c.text || '').join('') : m.content}))]);
    const t = turns[Math.min(n, turns.length - 1)];
    n++;
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: streamResponse(say(t.say!)) });
  });
  return wire;
}

const ask1 = (page: Page, text: string) => page.evaluate((t) =>
  (window as any).AV.sdk.ask(t, {}), text);

test('the agent inspects a PDF summary page and completes the exact source-backed append',async({page})=>{
  await boot(page);
  const expected=syntheticTruth(12,'QA PURCHASE');
  const file=await page.evaluate(bytes=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const staged=av.sdk.stage('qa-summary.pdf',Uint8Array.from(bytes));
    return {file_id:staged.file_id,name:'qa-summary.pdf'};
  },Array.from(syntheticPdf(12,'QA PURCHASE',{summaryPage:true,summaryOptions:12})));
  let requests=0;
  const requestTrace:any[]=[];
  await page.route(OR,route=>{
    requests++;
    const body=route.request().postDataJSON();
    const outputs=(body.input||[]).filter((item:any)=>item.type==='function_call_output').map((item:any)=>JSON.parse(item.output||'{}'));
    requestTrace.push({request:requests,outputs:outputs.map((item:any)=>({file_id:item.file_id,reason:item.reason,complete:item.complete,
      accepted:item.accepted_count,sourceRows:item.source_rows?.length,imagePages:item.imagePages,page_count_status:item.page_count_status}))});
    let response:any;
    if(requests===1)response=responseCall('inspect_ledger',{file_id:file.file_id,kind:'file',page:1});
    else if(requests===2)response=responseCall('inspect_ledger',{file_id:file.file_id,kind:'file',page:2});
    else{
      const pages=outputs.filter((item:any)=>Array.isArray(item.source_rows));
      const candidates=pages.flatMap((part:any)=>(part.source_rows||[]).map((row:any)=>row.movement_candidate).filter(Boolean));
      const movements=expected.map((row:any,index:number)=>{
        const candidate=candidates.find((item:any)=>item.date===row.date&&item.description===row.description);
        return candidate?{source:candidate.source,account:'BROU',category:row.amount>0?'Ingresos':'Compras',...(candidate.directionRequired?{direction:row.amount<0?'debit':'credit'}:{})}
          :{...row,direction:row.amount<0?'debit':'credit',account:'BROU',category:row.amount>0?'Ingresos':'Compras',source:{page:1,row:index+1,occurrence:1}};
      });
      const imagePages=[...new Set(pages.flatMap((part:any)=>part.imagePages||[]))];
      response=responseCall('import_statement',{file_id:file.file_id,movements,
        page_counts:imagePages.map((page:number)=>({page,movement_count:movements.filter((movement:any)=>Number(movement.source.page||movement.source.sheet)===page).length})),complete_file:true});
    }
    route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const result=await page.evaluate(file=>(window as any).AV.sdk.ask('',{
    attachmentAuthorization:{fileIds:[file.file_id],files:[file],allowImport:true}
  }),file);
expect(requests).toBeGreaterThanOrEqual(2);
expect(requests,JSON.stringify({requestTrace,steps:result.steps.map((step:any)=>({name:step.name,ok:step.ok})),attachments:result.attachments})).toBeLessThanOrEqual(4);
expect(result).toMatchObject({ok:true,complete:true});
  expect(result.incompleteFiles).toEqual([]);
  const actual=await page.evaluate(()=>(window as any).AV.TX.txns.map((row:any)=>({
    date:[row.date.getFullYear(),String(row.date.getMonth()+1).padStart(2,'0'),String(row.date.getDate()).padStart(2,'0')].join('-'),
    description:row.desc,amount:row.amt,currency:row.cur,account:row.acct,category:row.cat
  })));
  expect(actual).toHaveLength(expected.length);
  for(const wanted of expected)expect(actual.find((row:any)=>row.description===wanted.description))
    .toMatchObject({...wanted,account:'BROU',category:wanted.amount>0?'Ingresos':'Compras'});
});

test('an unfinished attachment cannot be reported as a successful turn',async({page})=>{
  await boot(page);
  const file=await page.evaluate(()=>{
    const av=(window as any).AV;
    const staged=av.sdk.stage('qa-unfinished.csv',new TextEncoder().encode('date,description,amount,currency\n2026-10-01,QA FOOD,-5.00,UYU'));
    return {file_id:staged.file_id,name:'qa-unfinished.csv'};
  });
  let requests=0;
  await page.route(OR,route=>{
    requests++;
    route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('Listo.'))});
  });
  const result=await page.evaluate(file=>(window as any).AV.sdk.ask('',{
    attachmentAuthorization:{fileIds:[file.file_id],files:[file],allowImport:true}
  }),file);
  expect(requests).toBeLessThanOrEqual(4);
  expect(result).toMatchObject({ok:false,complete:false,reason:'incomplete-ingestion'});
  expect(result.incompleteFiles).toHaveLength(1);
});

test('the agent inspects and appends multiple files sequentially without crossing sources',async({page})=>{
  await boot(page);
  const files=await page.evaluate(input=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    return input.map(({name,bytes}:any)=>{
      const staged=av.sdk.stage(name,new TextEncoder().encode(bytes));
      return {file_id:staged.file_id,name};
    });
  },[
    {name:'source-a.csv',bytes:'date,description,account,currency,amount\n2026-09-01,SOURCE A 001,Cuenta A,UYU,12.25'},
    {name:'source-b.csv',bytes:'date,description,account,currency,amount\n2026-09-02,SOURCE B 001,Cuenta B,USD,-35.50'}
  ]);
  let requests=0;
  await page.route(OR,route=>{
    requests++;
    const first=files[0],second=files[1];
    let response:any;
    if(requests===1)response=responseCall('inspect_ledger',{file_id:first.file_id,kind:'file',sheet:1});
    else if(requests===2)response=responseCall('import_statement',{file_id:first.file_id,complete_file:true,movements:[{
      source:{sheet:1,row:2,occurrence:1},category:'Almacén',date:'2099-01-02',description:'FORGED A',amount:999,currency:'EUR',account:'Cuenta inventada'
    }]});
    else if(requests===3)response=responseCall('inspect_ledger',{file_id:second.file_id,kind:'file',sheet:1});
    else response=responseCall('import_statement',{file_id:second.file_id,complete_file:true,movements:[{
      source:{sheet:1,row:2,occurrence:1},category:'Transporte',date:'2099-01-01',description:'FORGED B',amount:999,currency:'EUR',account:'Cuenta inventada'
    }]});
    route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const result=await page.evaluate(files=>(window as any).AV.sdk.ask('',{
    attachmentAuthorization:{fileIds:files.map((file:any)=>file.file_id),files,allowImport:true}
  }),files);
  const rows=await page.evaluate(async()=>{
    const result=await (window as any).AV.sdk.tool('inspect_ledger').run({kind:'rows',contains:'SOURCE '});
    return result.rows.map((row:any)=>({date:row.date,description:row.description,amount:row.amount,currency:row.currency,
      account:row.account,source:row.sourceRefs?.[0]?.file_name,file_id:row.sourceRefs?.[0]?.file_id}));
  });
  expect(requests).toBe(4);
  expect(result).toMatchObject({ok:true,complete:true});
  expect(rows).toEqual(expect.arrayContaining([
    {date:'2026-09-01',description:'SOURCE A 001',amount:12.25,currency:'UYU',account:'Cuenta A',source:'source-a.csv',file_id:files[0].file_id},
    {date:'2026-09-02',description:'SOURCE B 001',amount:-35.5,currency:'USD',account:'Cuenta B',source:'source-b.csv',file_id:files[1].file_id}
  ]));
  expect(rows).toHaveLength(2);
});

test.describe('El agente · memoria', () => {
  test('7.1 el segundo turno lleva el primero', async ({ page }) => {
    const errors = await boot(page);
    const wire = await watch(page, [{ say: 'Gastás más en août.' }, { say: 'Es el mismo número.' }]);

    await ask1(page, '¿en qué gasté más?');
    await ask1(page, 'decime lo mismo otra vez');

    expect(wire.length).toBe(2);
    /* The first request obviously has only its own turn. */
    expect(wire[0].some((m: any) => m.role === 'user' && m.content === '¿en qué gasté más?')).toBe(true);

    /* The second request is the one that used to contain a single user
       message: the memory line. Both halves of the previous exchange must
       be in it, or "explicame por qué" has nothing to point back at. */
    const second = wire[1];
    expect(second.some((m: any) => m.role === 'user' && m.content === '¿en qué gasté más?')).toBe(true);
    expect(second.some((m: any) => m.role === 'assistant' && m.content === 'Gastás más en août.')).toBe(true);
    expect(second.some((m: any) => m.role === 'user' && m.content === 'decime lo mismo otra vez')).toBe(true);
    /* Order matters: the newest turn is last, or the model is reading the
       conversation backwards. */
    const roles = second.map((m: any) => m.role);
    expect(roles.indexOf('user')).toBeLessThan(roles.lastIndexOf('user'));
    expect(errors).toEqual([]);
  });

  test('7.2 la memoria son turnos de texto, no llamadas colgadas', async ({ page }) => {
    await boot(page);
    await watch(page, [{ say: 'Listo.' }]);
    const res = await ask1(page, 'hola');
    const h = res.history as any[];
    expect(Array.isArray(h)).toBe(true);
    expect(h.length).toBeGreaterThanOrEqual(2);
    /* `conv` used to be returned as `history`: it is full of assistant
       messages carrying `tool_calls` and tool messages carrying
       `tool_call_id`, and those pairs are valid for exactly one request.
       Persisted and replayed, the provider rejects the whole thing. */
    expect(h.every((m: any) => m.role === 'user' || m.role === 'assistant')).toBe(true);
    expect(h.some((m: any) => m.tool_calls || m.tool_call_id)).toBe(false);
  });

test('repeated identical tool results stop the loop and still return a final answer', async ({ page }) => {
    await boot(page);
    let requests=0;
    let closingToolCount=-1;
    await page.route(OR, route => {
      requests++;
      if(requests===3){
        const body=route.request().postDataJSON();
        closingToolCount=Array.isArray(body.tools)?body.tools.length:0;
        route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('Revisé tu resumen y ya puedo explicarlo.'))});
        return;
      }
      route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output:[{
        type:'function_call',call_id:`repeat-${requests}`,name:'inspect_ledger',
        arguments:JSON.stringify({kind:'overview'})
      }]})});
    });
    const result=await ask1(page,'Revisá mi resumen.');
    expect(requests).toBe(3);
    expect(closingToolCount).toBe(0);
    expect(result).toMatchObject({ok:true,text:'Revisé tu resumen y ya puedo explicarlo.'});
  expect(result.steps.filter((step:any)=>step.name==='inspect_ledger')).toHaveLength(2);
});

test('repeated read arguments stop even when the returned overview changes', async ({ page }) => {
  await boot(page);
  await page.evaluate(()=>{const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;});
  let requests=0;
  let closingToolCount=-1;
  let overviewChanged=false;
  await page.route(OR, async route => {
    requests++;
    if(requests===2){
      await page.evaluate(()=>{
        (window as any).AV.TX.txns.push({
          date:new Date(),desc:'QA dynamic loop guard',cat:'Loop guard dynamic category',
          acct:'QA',cur:'UYU',amt:-7
        });
      });
    }
    if(requests===3){
      const body=route.request().postDataJSON();
      closingToolCount=Array.isArray(body.tools)?body.tools.length:0;
      const outputs=(body.input||[]).filter((item:any)=>item.type==='function_call_output').slice(-2)
        .map((item:any)=>{try{return JSON.parse(item.output);}catch{return null;}});
      overviewChanged=outputs.length===2&&JSON.stringify(outputs[0]?.categories)!==JSON.stringify(outputs[1]?.categories);
      route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('Ya revisé el libro.'))});
      return;
    }
    route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output:[{
      type:'function_call',call_id:`changing-${requests}`,name:'inspect_ledger',
      arguments:JSON.stringify({kind:'overview'})
    }]})});
    });
    const result=await ask1(page,'Revisá mi resumen.');
    expect(requests).toBe(3);
  expect(closingToolCount).toBe(0);
  expect(overviewChanged).toBe(true);
  expect(result).toMatchObject({ok:true,text:'Ya revisé el libro.'});
  expect(result.steps.filter((step:any)=>step.name==='inspect_ledger')).toHaveLength(2);
});

test('an attachment import uses inspected source and finishes with its submitted category', async ({ page }) => {
  await boot(page);
  const file=await page.evaluate(()=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const csv='date,description,amount,currency,account\n2026-10-01,QA CAFE,-6.25,UYU,Cuenta QA';
    const staged=av.sdk.stage('qa-bank.csv',new TextEncoder().encode(csv));
    return {file_id:staged.file_id,name:'qa-bank.csv'};
  });
  let requests=0;
  await page.route(OR,async route=>{
    requests++;
    let name='inspect_ledger',args:any;
    if(requests===1){args={file_id:file.file_id,kind:'file',sheet:1};}
    else{name='import_statement';args={file_id:file.file_id,complete_file:true,movements:[{source:{sheet:1,row:2,occurrence:1},category:'Cafetería'}]};}
    route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse({output:[{
      type:'function_call',call_id:`attachment-loop-${requests}`,name,arguments:JSON.stringify(args)
    }]})});
  });
  const result=await page.evaluate(async(file)=>{
    return (window as any).AV.sdk.ask('Leé el archivo adjunto.',{
      attachmentAuthorization:{fileIds:[file.file_id],files:[file],allowImport:true}
    });
  },file);
expect(requests).toBeGreaterThanOrEqual(2);
expect(requests).toBeLessThanOrEqual(4);
expect(result).toMatchObject({ok:true});
  expect(result.text).toContain('Cargué y clasifiqué 1 movimiento de 1 archivo');
  expect(result.text).toContain('Cuenta QA');
  expect(result.text).toContain('Pulso y Registro');
  expect(result.steps.some((step:any)=>step.name==='inspect_ledger'&&step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='import_statement'&&step.args?.file_id===file.file_id&&step.args?.complete_file===true&&step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements')).toBe(false);
  expect(await page.evaluate(()=>((window as any).AV.TX.txns||[]).length)).toBe(1);
});

test('a complete authorized source append saves its model-selected category and finishes immediately',async({page})=>{
  await boot(page);
  const file=await page.evaluate(()=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const csv='date,description,amount,currency,account\n2026-10-02,QA PANADERIA,-12.50,UYU,Cuenta QA';
    const staged=av.sdk.stage('qa-auto-append.csv',new TextEncoder().encode(csv));
    return {file_id:staged.file_id,name:'qa-auto-append.csv'};
  });
  let requests=0;
  await page.route(OR,async route=>{
    requests++;
    const response=requests===1?responseCall('inspect_ledger',{file_id:file.file_id,kind:'file',sheet:1})
      :responseCall('import_statement',{file_id:file.file_id,complete_file:true,movements:[{source:{sheet:1,row:2,occurrence:1},category:'Panadería'}]});
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const result=await page.evaluate(async(file)=> (window as any).AV.sdk.ask('Leé el archivo adjunto.',{
    attachmentAuthorization:{fileIds:[file.file_id],files:[file],allowImport:true}
  }),file);
  expect(requests).toBe(2);
  expect(result).toMatchObject({ok:true});
  expect(result.text).toContain('Cargué y clasifiqué 1 movimiento de 1 archivo');
  expect(result.text).toContain('Panadería');
  expect(result.text).toContain('egresos 12,5, neto -12,5.');
  expect(result.text).toContain('Período cubierto: 02/10/2026–02/10/2026.');
  expect(result.steps.filter((step:any)=>step.name==='import_statement'&&step.args?.complete_file===true&&step.ok)).toHaveLength(1);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements')).toBe(false);
  expect(result.steps.some((step:any)=>step.name==='inspect_ledger'&&step.ok)).toBe(true);
  expect(await page.evaluate(()=>({rows:(window as any).AV.TX.txns.length,category:(window as any).AV.TX.txns[0]?.cat})))
    .toEqual({rows:1,category:'Panadería'});
  const prompt=await page.evaluate(()=>(window as any).AV.sdk.context());
  expect(prompt).toContain('complete_file');
  expect(prompt).toContain('source');
  expect(prompt).toContain('Procesá todos los adjuntos de este pedido');
});

test('a rejected visual page count is corrected without repeating the append or losing another file',async({page})=>{
  await boot(page);
  const files=await page.evaluate(async()=>{
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const csv='date,description,amount,currency,account\n2026-10-03,QA SUPERMERCADO,-18.25,UYU,Cuenta QA';
    const rows=av.sdk.stage('qa-fast.csv',new TextEncoder().encode(csv));
    const canvas=document.createElement('canvas');canvas.width=80;canvas.height=80;
    const context=canvas.getContext('2d')!;context.fillStyle='#fff';context.fillRect(0,0,80,80);
    const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/jpeg'));
    const visual=av.sdk.stage('qa-pending.jpeg',new Uint8Array(await blob.arrayBuffer()));
    return {rows:{file_id:rows.file_id,name:'qa-fast.csv'},visual:{file_id:visual.file_id,name:'qa-pending.jpeg'}};
  });
  let requests=0,recoverableValidationSeen=false;
  const requestSummary:any[]=[];
  const visualMovement={date:'2026-10-04',description:'QA VERDULERIA',amount:-7.25,direction:'debit',currency:'UYU',account:'Cuenta QA',category:'Verdulería',source:{page:1,row:1,occurrence:1}};
  await page.route(OR,async route=>{
    requests++;
    const body=route.request().postDataJSON();
    const outputs=(body.input||[]).filter((item:any)=>item.type==='function_call_output').map((item:any)=>{try{return JSON.parse(item.output||'{}');}catch{return {};}});
    const imageCount=(body.input||[]).filter((item:any)=>item.role==='user').flatMap((item:any)=>item.content||[]).filter((part:any)=>part.type==='input_image').length;
    requestSummary.push({request:requests,images:imageCount,outputs:outputs.map((item:any)=>({file_id:item.file_id,reason:item.reason,page_count_status:item.page_count_status}))});
    let response:any;
    if(requests===1)response=responseCall('inspect_ledger',{file_id:files.rows.file_id,kind:'file',sheet:1});
    else if(requests===2){
      const rowEvidence=outputs.find((item:any)=>item.file_id===files.rows.file_id&&Array.isArray(item.rows));
      const rowCandidate=rowEvidence.rows.find((row:any)=>row.movement_candidate)?.movement_candidate;
      response={output:[
        ...responseCall('import_statement',{file_id:files.rows.file_id,complete_file:true,movements:[{source:rowCandidate.source,category:'Compras del hogar'}]}).output,
        ...responseCall('inspect_ledger',{file_id:files.visual.file_id,kind:'file',page:1}).output
      ]};
    }else if(requests===3)response=responseCall('import_statement',{file_id:files.visual.file_id,complete_file:true,page_counts:[{page:1,movement_count:0}],movements:[visualMovement]});
    else{
      const rejected=outputs.find((item:any)=>item.file_id===files.visual.file_id&&item.page_count_status?.overfilled_pages?.length);
      recoverableValidationSeen=!!rejected;
      response=responseCall('import_statement',{file_id:files.visual.file_id,complete_file:true,page_counts:[{page:1,movement_count:1}],movements:[]});
    }
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const result=await page.evaluate(async(files)=>{
    const entries=[files.rows,files.visual].map(file=>({file_id:file.file_id,name:file.name}));
    return (window as any).AV.sdk.ask('Leé estos archivos.',{attachmentAuthorization:{fileIds:entries.map(file=>file.file_id),files:entries,allowImport:true}});
  },files);
  expect(requests,JSON.stringify(requestSummary)).toBe(4);
  expect(requestSummary.map((item:any)=>item.images)).toEqual([0,0,1,1]);
  expect(recoverableValidationSeen).toBe(true);
  expect(result).toMatchObject({ok:true});
  expect(result.steps.filter((step:any)=>step.name==='import_statement'&&step.ok)).toHaveLength(3);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements')).toBe(false);
  expect(await page.evaluate(()=>({rows:(window as any).AV.TX.txns.length,categories:[...new Set((window as any).AV.TX.txns.map((row:any)=>row.cat))].sort()})))
    .toEqual({rows:2,categories:['Compras del hogar','Verdulería']});
});

test('vision pages are sent once and attachment append stores its submitted category',async({page})=>{
  await boot(page);
  const file=await page.evaluate(async()=>{
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const canvas=document.createElement('canvas');canvas.width=120;canvas.height=60;
    const context=canvas.getContext('2d')!;context.fillStyle='#fff';context.fillRect(0,0,120,60);
    const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/jpeg'));
    const staged=av.sdk.stage('qa-vision-once.jpeg',new Uint8Array(await blob.arrayBuffer()));
    return {file_id:staged.file_id,name:'qa-vision-once.jpeg'};
  });
  let requests=0,visionImages=-1,finalTools:string[]=[];
  await page.route(OR,async route=>{
    requests++;
    const body=route.request().postDataJSON();
    let response:any;
    if(requests===1){
      response=responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:1});
    }else{
      visionImages=(body.input||[]).flatMap((item:any)=>item.role==='user'?item.content||[]:[]).filter((part:any)=>part.type==='input_image').length;
      finalTools=(body.tools||[]).flatMap((group:any)=>group.tools||[]).map((item:any)=>item.name);
      response=responseCall('import_statement',{file_id:file.file_id,complete_file:true,
        page_counts:[{page:1,movement_count:1}],movements:[{
          date:'2026-10-04',description:'QA SUPERMERCADO',amount:-8.5,direction:'debit',currency:'UYU',
          account:'Cuenta QA',category:'Supermercado',source:{page:1,row:1,occurrence:1}
        }]});
    }
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const result=await page.evaluate(async(file)=>{
    return (window as any).AV.sdk.ask('Leé el archivo adjunto.',{
      attachmentAuthorization:{fileIds:[file.file_id],files:[file],allowImport:true}
    });
  },file);
  expect(result).toMatchObject({ok:true});
  expect(result.text).toContain('Cargué y clasifiqué 1 movimiento de 1 archivo');
  expect(requests).toBe(2);
  expect(visionImages).toBe(1);
  expect(finalTools).toContain('import_statement');
  expect(result.steps.some((step:any)=>step.name==='categorize_movements')).toBe(false);
  expect(await page.evaluate(()=>({rows:(window as any).AV.TX.txns.length,category:(window as any).AV.TX.txns[0]?.cat,
    amount:(window as any).AV.TX.txns[0]?.amt,source:(window as any).AV.TX.txns[0]?.sourceRefs?.[0]})))
    .toMatchObject({rows:1,category:'Supermercado',amount:-8.5,source:{page:1,occurrence:1}});
});

test('a multi-page PDF appends rows only from its inspected transaction page',async({page})=>{
  await boot(page);
  await page.evaluate(()=>{const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;});
  const bytes=await syntheticMixedScannedPdf(page,'Fictional shop');
  const expected=syntheticTruth(20);
  const file=await page.evaluate(bytes=>{
    const staged=(window as any).AV.sdk.stage('qa-pending-page.pdf',Uint8Array.from(bytes));
    return {file_id:staged.file_id,name:'qa-pending-page.pdf'};
  },Array.from(bytes));
  let requests=0,imagesPerRequest:number[]=[],inspectionPrompts:string[]=[];
  await page.route(OR,async route=>{
    requests++;
    const body=route.request().postDataJSON();
    const imageMessages=(body.input||[]).filter((item:any)=>item.role==='user'&&(item.content||[]).some((part:any)=>part.type==='input_image'));
    const userContent=imageMessages.flatMap((item:any)=>item.content||[]);
    imagesPerRequest.push(userContent.filter((part:any)=>part.type==='input_image').length);
    inspectionPrompts.push(userContent.filter((part:any)=>part.type==='input_text').map((part:any)=>part.text).join('\n'));
    let output:any;
    if(requests===1)output=responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:1});
    else if(requests===2)output={output:[
      ...responseCall('import_statement',{file_id:file.file_id,complete_file:true,page_counts:[{page:1,movement_count:0}],movements:[]}).output,
      ...responseCall('inspect_ledger',{kind:'file',file_id:file.file_id,page:2}).output
    ]};
    else output=responseCall('import_statement',{file_id:file.file_id,complete_file:true,
      page_counts:[{page:2,movement_count:expected.length}],
      movements:expected.map((row:any,index:number)=>({date:row.date,description:row.description,amount:row.amount,
        direction:row.amount<0?'debit':'credit',currency:row.currency,account:'Banco República',
        category:row.amount>0?'Ingresos':'Compras',source:{page:2,row:index+1,occurrence:1}}))});
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(output)});
  });
  const result=await page.evaluate(async(file)=> (window as any).AV.sdk.ask('Leé este archivo adjunto.',{
    attachmentAuthorization:{fileIds:[file.file_id],files:[file],allowImport:true}
  }),file);
  expect(result).toMatchObject({ok:true});
  expect(requests).toBe(3);
  expect(imagesPerRequest).toEqual([0,1,1]);
  expect(inspectionPrompts[1]).toContain('Páginas 1');
  expect(inspectionPrompts[2]).toContain('Páginas 2');
  expect(inspectionPrompts[2]).not.toContain('Páginas 1');
  expect(result.text).toContain('Cargué y clasifiqué 20 movimientos de 1 archivo');
  expect(result.steps.some((step:any)=>step.name==='categorize_movements')).toBe(false);
  const imported=await page.evaluate(()=>({rows:(window as any).AV.TX.txns.map((row:any)=>({amount:row.amt,category:row.cat,source:row.sourceRefs?.[0]}))}));
  expect(imported.rows).toHaveLength(20);
  expect(imported.rows.every((row:any)=>row.source?.page===2)).toBe(true);
  const ordered=imported.rows.slice().sort((a:any,b:any)=>a.source.row-b.source.row);
  expect(ordered.map((row:any)=>row.amount)).toEqual(expected.map((row:any)=>row.amount));
  expect(ordered.map((row:any)=>row.category)).toEqual(expected.map((row:any)=>row.amount>0?'Ingresos':'Compras'));
});

test('7.3 la conversación sobrevive a recargar, y el saludo no la pisa', async ({ page }) => {
    await boot(page);
    await watch(page, [{ say: 'Gastás más en août.' }]);
    await ask1(page, '¿en qué gasté más?');
    /* Through the vault, not `localStorage`: the transcript used to be read
       from a plaintext key and no longer exists in one. Asserting on the old
       key would pass against a build that had thrown the conversation away,
       which is the failure this test exists to catch. */
    /* Polled, not read once: the loop persists through the vault, whose writes
       are deliberately unawaited so a keystroke never waits on an encryption.
       Sealing a transcript takes a tick, and reading immediately after the
       answer lands finds an empty record — which is indistinguishable from the
       bug this test is looking for. */
    await expect.poll(async () => page.evaluate(async () => {
      const r = await (window as any).AV.vault.get('thread');
      return r.ok ? JSON.parse(r.text).length : 0;
    }), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

    await page.reload({ waitUntil: 'load' });
    /* `AV.AN` is set by the first render, which now happens AFTER the vault
       restore — boot is asynchronous. Waiting only for the module graph would
       read an empty panel and blame the restore for a race in the test. */
    await page.waitForFunction(
      () => (window as any).AV && (window as any).AV.AN && (window as any).AV.sdk.memory().length > 0,
      null,
      { timeout: 20_000 }
    );
    await page.waitForTimeout(700);

    /* The welcome page is the conversation index; reopen the saved thread to
       verify that its encrypted transcript is restored into the active log. */
    await expect(page.locator('.chat-history').first()).toBeVisible();
    await page.locator('.chat-history').first().click();
    await page.waitForSelector('#log .msg--u .msg__b');

    /* Both halves are back ON SCREEN, not just in storage. */
    const log = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#log .msg__b')).map((n: any) => n.textContent.trim()));
    expect(log.some(t => t.includes('¿en qué gasté más?'))).toBe(true);
    expect(log.some(t => t.includes('Gastás más en août.'))).toBe(true);
    /* `push(cls, who, inner)` takes three arguments. Called with two, the
       text landed in the speaker slot and `undefined` was written into the
       body, so every restored message read "¿en qué gasté más?undefined" —
       restored correctly and rendered as garbage, which is worse than not
       restoring at all because it looks like it worked. */
    expect(log.some(t => t.includes('undefined'))).toBe(false);
    /* And each half carries the speaker it was said by. */
    const who = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#log .msg')).map((n: any) =>
        ((n.querySelector('.msg__t')?.textContent) || '').trim()));
    expect(who).toEqual(expect.arrayContaining(['Tu', 'Aurora']));

    /* And the boot greeting did not announce a fresh conversation into the
       middle of an existing one. */
    const all = log.join(' ');
    expect(all).not.toContain('Cargué');
    expect(all).not.toContain('¿Por dónde empezamos?');
  });

  test('7.4 empezar de nuevo borra la memoria y la pantalla', async ({ page }) => {
    await boot(page);
    await watch(page, [{ say: 'Gastás más en août.' }]);
    await ask1(page, '¿en qué gasté más?');
    expect(await page.evaluate(() => (window as any).AV.sdk.memory().length)).toBeGreaterThan(0);

    await page.click('#btn-clear-console');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as any).AV.sdk.memory().length)).toBe(0);
    expect(await page.evaluate(() => document.querySelectorAll('#log .msg').length)).toBe(0);
    /* The record itself, not the memory in RAM: "empezar de nuevo" that
       empties the panel and leaves the transcript on disk is the bug. */
    const rec = await page.evaluate(async () => (window as any).AV.vault.get('thread'));
    expect(rec.ok, 'el registro sigue existiendo y es legible').toBe(true);
    expect(JSON.parse(rec.text || '[]'), 'y está vacío').toEqual([]);
    expect(
      await page.evaluate(() => localStorage.getItem('av.agent.thread')),
      'y no quedó una copia en claro'
    ).toBeNull();
  });
});

test.describe('El agente · no sabe dónde corre', () => {
  test('7.5 el prompt no habla de instalación ni de navegador', async ({ page }) => {
    await boot(page);
    const ctx = await page.evaluate(() => (window as any).AV.sdk.context());
    /* Every one of these was in the prompt, and every one of them became
       something the model said out loud to a person offering it a file. */
    for (const phrase of ['instalada', 'instalado', 'navegador', 'aplicación instalada',
      'no funcionan', 'necesitás instalar', 'necesitás abrir el navegador']) {
      expect(ctx.toLowerCase().includes(phrase.toLowerCase())).toBe(false);
    }
    /* Current instructions make the agent complete the finance workflow and
       use the encrypted durable memory instead of inventing product limits. */
    expect(ctx).toMatch(/HACÉ EL TRABAJO COMPLETO/);
    expect(ctx).toMatch(/MEMORIA DURADERA DEL CLIENTE/);
    expect(ctx).toMatch(/manage_memory action search/);
  });

  test('7.6 el catálogo usa lectura visual de ChatGPT, sin OCR local', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const all = await S.available();
      return {
        total: S.TOOLS.length,
        offered: all.length,
        /* A `host: true` flag is what the filter keyed on. One surviving
           means the machinery is still there waiting to delete tools. */
        flagged: S.TOOLS.filter((t: any) => t.host).map((t: any) => t.name),
        names: all.map((t: any) => t.name),
        importDescription: S.tool('import_statement')?.desc || ''
      };
    });
    expect(r.flagged).toEqual([]);
    expect(r.offered).toBe(r.total);
    expect(r.total).toBe(9);
    expect(r.names).toContain('import_statement');
    expect(r.names).toContain('inspect_ledger');
    expect(r.names).toContain('manage_memory');
    expect(r.names).not.toContain('ocr_pdf');
  expect(r.importDescription).toMatch(/imágenes\/PDF escaneados/);
    expect(r.importDescription).not.toMatch(/\bOCR\b/i);
  });

  test('7.7 los decodificadores vienen del repo, no de un CDN', async ({ page }) => {
    const remote: string[] = [];
    page.on('request', req => {
      const u = new URL(req.url());
      if (u.hostname !== 'localhost' && u.protocol !== 'data:' && u.protocol !== 'blob:') {
        remote.push(req.url());
      }
    });
    /* No provider connected, so there is no reason for this boot to talk to
       anybody at all — which makes "nothing left the machine" a claim about
       the decoders rather than about a model endpoint. */
    await boot(page, { provider: false });
    /* Load every vendored library for real. */
    const got = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const X = await S.sheetjs();
      return { xlsx: !!(X && X.utils && X.utils.book_new) };
    });
    expect(got.xlsx).toBe(true);
    /* The only network the page may touch is the model provider, and this
       turn made no request at all. */
    expect(remote).toEqual([]);
  });
});

test.describe('El agente · cualquier extracto', () => {
  /** Build a real .xlsx in the page, from the vendored SheetJS. */
  async function makeXlsx(page: Page) {
    return page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      const X = await S.sheetjs();
      const rows = [
        ['Fecha', 'Concepto', 'Debito', 'Credito', 'Moneda'],
        ['04/03/2026', 'SUELDO ACME', '', '2700000', 'UYU'],
        ['06/03/2026', 'ALQUILER', '420000', '', 'UYU'],
        ['07/03/2026', 'SUPERMERCADO', '85300', '', 'UYU'],
        ['08/03/2026', 'NETFLIX', '4500', '', 'UYU']
      ];
      const ws = X.utils.aoa_to_sheet(rows);
      const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, ws, 'Portada');
      const cov = X.utils.aoa_to_sheet([['Resumen familiar'], ['Año 2026']]);
      X.utils.book_append_sheet(wb, cov, 'Resumen');
      const out = X.write(wb, { type: 'array', bookType: 'xlsx' });
      return Array.from(new Uint8Array(out));
    });
  }

  test('7.8 un Excel entra entero, sin host y sin pegar nada', async ({ page }) => {
    const errors = await boot(page);
    const bytes = await makeXlsx(page);
    const r = await page.evaluate(async (b) => {
      const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
      const S = av.sdk;
      const st = S.stage('extracto-marzo.xlsx', Uint8Array.from(b));
      const inspection = await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet:1,limit:20});
      const cover = await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet:2,limit:20});
      const candidates = inspection.rows.filter((row:any) => row.movement_candidate).map((row:any) => row.movement_candidate);
      const movements = candidates.map((candidate:any) => ({
        source:candidate.source,account:'Cuenta QA',category:candidate.amount > 0 ? 'Ingresos' : 'Compras'
      }));
      const receipt = await S.tool('import_statement').run({file_id:st.file_id,movements,complete_file:true});
      const ledger = await S.tool('inspect_ledger').run({kind:'rows',limit:100});
      const descriptions = ['SUELDO ACME','ALQUILER','SUPERMERCADO','NETFLIX'];
      return {file_id:st.file_id,inspection,cover,candidates,receipt,
        rows:ledger.rows.filter((row:any) => descriptions.includes(row.description))};
    }, bytes);
    expect(r.inspection.ok).toBe(true);
    expect(r.inspection.manifest.sheets).toEqual(['Portada','Resumen']);
    expect(r.inspection.headers).toEqual(['Fecha','Concepto','Debito','Credito','Moneda']);
    expect(r.candidates).toHaveLength(4);
    expect(r.cover.rows.some((row:any) => row.movement_candidate)).toBe(false);
    expect(r.receipt).toMatchObject({accepted_count:4,rejected_count:0,complete:true});
    expect(r.rows).toHaveLength(4);
    const expected = [
      ['SUELDO ACME',2700000,'UYU','Ingresos',2],
      ['ALQUILER',-420000,'UYU','Compras',3],
      ['SUPERMERCADO',-85300,'UYU','Compras',4],
      ['NETFLIX',-4500,'UYU','Compras',5]
    ];
    for (const [description,amount,currency,category,sourceRow] of expected as any[]) {
      const row = r.rows.find((item:any) => item.description === description);
      expect(row).toMatchObject({description,amount,currency,category,account:'Cuenta QA'});
      expect(row.sourceRefs?.[0]).toMatchObject({file_id:r.file_id,sheet:1,row:sourceRow,occurrence:1});
    }
    expect(errors).toEqual([]);
  });

  test('7.9 los bytes no viajan por la conversación', async ({ page }) => {
    await boot(page);
    const bytes = await makeXlsx(page);
    const r = await page.evaluate(async (b) => {
      const S = (window as any).AV.sdk;
      const st = S.stage('extracto.xlsx', Uint8Array.from(b));
      const inspected = await S.tool('inspect_ledger').run({kind:'file',file_id:st.file_id,sheet:1,limit:2});
      const staged = {file_id:st.file_id,name:st.name,size:st.size,kind:st.kind};
      return {staged,inspected,json:JSON.stringify({staged,inspected})};
    }, bytes);
    expect(r.staged.file_id).toBeTruthy();
    expect(r.staged.size).toBeGreaterThan(1000);
    expect(r.inspected.ok).toBe(true);
    expect(r.json).not.toMatch(/\"bytes\"/);
    expect(r.json.length).toBeLessThan(2000);
  });

  test('7.10 un Excel se importa con inspección y referencias de origen', async ({ page }) => {
    const errors = await boot(page);
    const bytes = await makeXlsx(page);
    const r = await page.evaluate(async (b) => {
      const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
      const S = av.sdk;
      const st = S.stage('arrastrado.xlsx', Uint8Array.from(b));
      const inspection = await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet:1,limit:20});
      const cover = await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet:2,limit:20});
      const candidates = inspection.rows.filter((row:any) => row.movement_candidate).map((row:any) => row.movement_candidate);
      const movements = candidates.map((candidate:any) => ({
        source:candidate.source,account:'Cuenta QA',category:candidate.amount > 0 ? 'Ingresos' : 'Compras'
      }));
      const committed = await S.tool('import_statement').run({file_id:st.file_id,movements,complete_file:true});
      const ledger = await S.tool('inspect_ledger').run({kind:'rows',limit:100});
      const descriptions = ['SUELDO ACME','ALQUILER','SUPERMERCADO','NETFLIX'];
      return {file_id:st.file_id,inspection,cover,committed,
        rows:ledger.rows.filter((row:any) => descriptions.includes(row.description))
          .sort((a:any,b:any) => a.sourceRefs?.[0]?.row-b.sourceRefs?.[0]?.row)};
    }, bytes);
    expect(r.inspection.ok).toBe(true);
    expect(r.cover.rows.some((row:any) => row.movement_candidate)).toBe(false);
    expect(r.committed).toMatchObject({accepted_count:4,rejected_count:0,complete:true});
    expect(r.rows).toHaveLength(4);
    expect(r.rows.map((row:any) => row.amount)).toEqual([2700000,-420000,-85300,-4500]);
    expect(r.rows.map((row:any) => row.currency)).toEqual(['UYU','UYU','UYU','UYU']);
    expect(r.rows.every((row:any) => row.sourceRefs?.[0]?.file_id===r.file_id && row.sourceRefs?.[0]?.sheet===1)).toBe(true);
    expect(r.rows.every((row:any) => row.account==='Cuenta QA')).toBe(true);
    expect(errors).toEqual([]);
  });

});

test.describe('El agente · el host sin ventana', () => {
  let deno: ChildProcess | null = null;
  let origin = '';

  test.beforeAll(async () => {
    const root = process.cwd();
    const port = 4391;
    origin = `http://127.0.0.1:${port}`;
    deno = spawn(process.env.DENO_BIN || 'deno',
      ['run', '--allow-read', '--allow-write', '--allow-net', '--allow-env', '--allow-run', '--allow-sys',
        'host/main.js'],
      { cwd: root, env: { ...process.env, AV_PORT:String(port), DISPLAY:'', WAYLAND_DISPLAY:'' }, stdio: 'pipe' });
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${origin}/healthz`);
        if (res.ok) return;
      } catch { /* not up yet */ }
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('el host de Deno no levantó');
  });

  test.afterAll(() => { deno?.kill(); });

test('7.13 remove_data conserva el libro hasta la confirmación y cancela en limpio', async ({ page }) => {
    const errors = await boot(page);
  /* The supported ledger deletion is previewed first and cannot erase data
     until the same confirmation gate used by the agent accepts it. */
  const before = await page.evaluate(() => (window as any).AV.TX.txns.length);
  expect(before).toBeGreaterThan(0);
  const preview = await page.evaluate(() => (window as any).AV.sdk.tool('remove_data').run({scope:'ledger',preview:true}));
  expect(preview).toMatchObject({ok:true,preview:true,matches:before});
  expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(before);
    /* The model has to actually reach for the tool, or the gate is never
       consulted and the test proves nothing about it. */
    await page.route(OR, route => {
      if(route.request().postDataJSON().input.some((m: any) => m.type === 'function_call_output'))
        return route.fulfill({ status: 200, contentType: 'text/event-stream',
          body: streamResponse(say('No lo borro sin que me confirmes.')) });
      return route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: streamResponse(responseCall('remove_data', {scope:'ledger'})) });
    });
    const declined = await page.evaluate(async () => {
      const S = (window as any).AV.sdk;
      let asked = 0;
      const res = await S.ask('borrá todo', { confirm: () => { asked++; return false; } });
      return { asked, ok: res.ok };
    });
    expect(declined.ok).toBe(true);
    expect(declined.asked).toBe(1);
  /* Declining leaves the original ledger alone. */
  expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(before);
    expect(errors).toEqual([]);
  });

  test('7.14 ⌘, abre y cierra Ajustes', async ({ page }) => {
    /* A shortcut bound to a function that does not exist. Every other
       shortcut in this window works, which is what makes one that silently
       does nothing read as "the app ignores me". */
    await boot(page);
    const isOpen = () => page.evaluate(() => document.getElementById('settings')?.getAttribute('data-open') === 'true');
    const open0 = await isOpen();
    expect(open0).toBe(false);
    await page.keyboard.press('Control+,');
    await page.waitForTimeout(350);
    expect(await isOpen()).toBe(true);
    await page.keyboard.press('Control+,');
    await page.waitForTimeout(350);
    expect(await isOpen()).toBe(false);
  });

  test('7.11 `deno run` sin ventana es un host completo', async () => {
    /* `bindAll(win)` needs a window, so under `deno task app` there used to
       be no bridge at all — and the agent, told so in its own prompt,
       answered "¿puedo darte un Excel?" with a paragraph about packaging.
       These are the SAME handlers, over HTTP, with no window anywhere. */
    const env = await fetch(`${origin}/api/bridge/env`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then(r => r.json());
    expect(env.ok).toBe(true);
    expect(env.host).toBe('deno');
    expect(env.transport).toBe('http');

    /* Credential and registration operations stay inside Deno. */
    const id = await fetch(`${origin}/api/bridge/host_id`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then(r => r.json());
    expect(id.ok).toBe(false);
    const status = await fetch(`${origin}/api/bridge/chatgpt_status`, { method:'POST', headers:{ 'content-type':'application/json' }, body:'{}' }).then(r => r.json());
    expect(status.ok).toBe(true);
    expect(JSON.stringify(status)).not.toContain('access_token');

    /* The route is closed to other origins: it opens the user's dialog. */
    const foreign = await fetch(`${origin}/api/bridge/env`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.test' },
      body: '{}'
    });
    expect(foreign.status).toBe(403);

    /* And an unknown name is a value, not a crash. */
    const bogus = await fetch(`${origin}/api/bridge/not_a_thing`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then(r => r.json());
    expect(bogus.ok).toBe(false);
  });

  test('7.12 la app servida por Deno ofrece el puente al agente', async ({ page }) => {
    await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.AN);
    /* The SDK probed over HTTP and found a host — so `pick_statements` can
       use the platform dialog instead of the browser's, and neither path is
       a reason to tell the user anything about installation. */
    const info = await page.evaluate(() => (window as any).AV.sdk.hostInfo());
    expect(info.ok).toBe(true);
    expect(info.host).toBe('deno');
  });

  test('7.15 sin pantalla NO es "el usuario canceló", y el selector de la app se abre', async ({ page }) => {
    /* `zenity` on a machine with no display exits non-zero and writes nothing
       to stdout — byte-identical to a person who closed the dialog. The host
       read that as a cancellation, `pick()` returned before reaching the
       `<input type="file">` fallback, and the agent told the user they had
       closed a dialog that was never on screen.

       So two things are asserted: the host says what is true, in a sentence
       rather than a code, and the app's own picker is what actually opens. */
    const r = await fetch(`${origin}/api/bridge/pick_statements`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    }).then((x) => x.json());

    expect(r.cancelled, 'sin pantalla no hay cancelación: no hay diálogo que cancelar').toBeUndefined();
    if (r.ok === false) {
      expect(typeof r.reason_es, 'el motivo llega como frase, no como código').toBe('string');
      expect(r.reason_es!.length, 'la frase tiene contenido').toBeGreaterThan(20);
      expect(r.reason_es).not.toBe(r.reason);
    }

    /* And the fallback is what the person gets. Playwright watches for the
       file chooser the same way it watches for a download.

       `pick()` deliberately is NOT awaited: it resolves when the person
       chooses or dismisses the dialog, and in a test nobody does either, so
       awaiting it is a guaranteed timeout that says nothing. What matters is
       the chooser opening. */
    await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 15_000 }),
      /* Fire and forget: this returns the same promise a user would be
         waiting on, and the chooser opens before it settles. */
      page.evaluate(() => { void (window as any).AV.sdk.pick(); }),
    ]);
    expect(chooser, 'no se abrió ningún selector de archivos').toBeTruthy();
  });
});
