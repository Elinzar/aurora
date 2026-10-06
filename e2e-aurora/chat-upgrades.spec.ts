import { expect, test } from '@playwright/test';
import { mockChatGPT, responseCall, responseText, streamResponse } from './chatgpt-fixture';

const APP = 'http://localhost:4321/index.html';
const RESPONSES = '**/api/openai/responses';

async function boot(page: any){
  await mockChatGPT(page);
  await page.addInitScript(() => {
    localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'gpt-6-luna' }));
  });
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');
}

async function answerWith(page: any, answer: string){
  await page.route(RESPONSES, route => route.fulfill({
    status:200,
    contentType:'text/event-stream',
    body:streamResponse(responseText(answer))
  }));
}

test('the agent injects existing category tags, invents useful new tags, and categorizes the full batch', async ({ page }) => {
  await boot(page);
  const seed = await page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    const csv = [
      'Date,Description,Account,Currency,Amount',
      '2026-09-02,FRESH_TAG PANADERIA,Cuenta QA,UYU,-8.50',
      '2026-09-03,FRESH_TAG LOCAL,Cuenta QA,UYU,-11.20',
      '2026-09-04,FRESH_TAG ALMACEN,Cuenta QA,UYU,-20.00'
    ].join('\n');
    const preview = await sdk.tool('import_statement').run({ stage:'preview', text:csv });
    if(!preview.ok || preview.verdict === 'no') return { preview, committed:null, categorized:null, rows:null };
    const committed = await sdk.tool('import_statement').run({ stage:'commit', extract_id:preview.extract_id, mode:'append' });
    const before = await sdk.tool('inspect_ledger').run({ kind:'rows', contains:'FRESH_TAG', limit:10 });
    const categorized = await sdk.tool('categorize_movements').run({ assignments:[
      { row_ids:[before.rows[0].id], category:'Comidas favoritas' }
    ] });
    return { preview, committed, categorized, rowIds:before.rows.map((row:any)=>row.id) };
  });
  expect(seed.preview.ok).toBe(true);
  expect(seed.committed.ok).toBe(true);
  expect(seed.rowIds).toHaveLength(3);
  expect(seed.categorized.updated).toBe(1);

  const staticPrompt = await page.evaluate(() => (window as any).AV.sdk.context());
  expect(staticPrompt).toContain('Comidas favoritas');
  expect(staticPrompt).toMatch(/etiqueta de texto libre/);
  expect(staticPrompt).toMatch(/no hay una lista cerrada/i);
  expect(staticPrompt).toMatch(/tipo sí/);
  expect(staticPrompt).toMatch(/no conviertas todo en “Compras”/i);
  expect(staticPrompt).toMatch(/“Pan con queso”/);
  expect(staticPrompt).toMatch(/Revisá cada movimiento válido/);
  expect(staticPrompt).toMatch(/categorize_movements/);
  expect(staticPrompt).toMatch(/lotes de hasta 500 filas/);
  expect(staticPrompt).not.toMatch(/dejala como Sin categoría y preguntá/);

  let requests = 0;
  let wireInstructions = '';
  await page.route(RESPONSES, route => {
    const body = route.request().postDataJSON();
    wireInstructions = body.instructions;
    const response = requests++ === 0
      ? responseCall('categorize_movements', { assignments:[
          { row_ids:seed.rowIds.slice(1), category:'Pan con queso' }
        ] })
      : responseText('Listo. Ya quedaron categorizados todos los movimientos nuevos.');
    return route.fulfill({ status:200, contentType:'text/event-stream', body:streamResponse(response) });
  });
  await page.fill('#ask-in', 'Categorizá los movimientos nuevos que acabo de cargar.');
  await page.click('#ask button[type=submit]');
  await expect(page.locator('#log [data-confirm-tool="categorize_movements"] [data-ok]')).toBeVisible();
  await expect(page.locator('#log [data-confirm-tool="categorize_movements"] .confirm-preview')).toContainText('Pan con queso');
  await page.click('#log [data-confirm-tool="categorize_movements"] [data-ok]');
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Listo. Ya quedaron categorizados todos los movimientos nuevos.' })).toHaveCount(1);
  expect(wireInstructions).toContain('Comidas favoritas');
  expect(wireInstructions).toMatch(/no hay una lista cerrada/i);

  const after = await page.evaluate(async () => (window as any).AV.sdk.tool('inspect_ledger').run({ kind:'rows', contains:'FRESH_TAG', limit:10 }));
  expect(after.rows).toHaveLength(3);
  expect(after.rows[0].category).toBe('Comidas favoritas');
  expect(after.rows.slice(1).map((row:any)=>row.category)).toEqual(['Pan con queso','Pan con queso']);
});

test('sending only a statement file imports and categorizes it without a confirmation detour', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
  });
  let requests=0;
  await page.route(RESPONSES,route=>{
    const body=route.request().postDataJSON();
    const outputs=(body.input||[]).filter((item:any)=>item.type==='function_call_output').map((item:any)=>{
      try{return JSON.parse(item.output);}catch{return {};}
    });
    let response:any;
    if(requests===0){
      const text=JSON.stringify(body.input||[]);
      const fileId=text.match(/· ([^\s"\\]+) —/i)?.[1];
      expect(fileId).toBeTruthy();
      response=responseCall('import_statement',{stage:'preview',file_id:fileId});
    }else if(requests===1){
      const preview=outputs.find((item:any)=>item.extract_id);
      expect(preview?.extract_id).toBeTruthy();
      response=responseCall('import_statement',{stage:'commit',extract_id:preview.extract_id,mode:'append'});
    }else if(requests===2){
      response=responseCall('inspect_ledger',{kind:'rows',contains:'FILE_ONLY BAKERY',limit:10});
    }else if(requests===3){
      const listing=outputs.find((item:any)=>Array.isArray(item.rows));
      expect(listing?.rows).toHaveLength(3);
      response=responseCall('categorize_movements',{assignments:[{row_ids:listing.rows.map((row:any)=>row.id),category:'Panadería'}]});
    }else{
      response=responseText('Listo: cargué y categoricé los tres movimientos del archivo.');
    }
    requests++;
    return route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const csv='Fecha,Detalle,Valor,Moneda\n2026-09-02,FILE_ONLY BAKERY ESPIGA 001,-180.00,UYU\n2026-09-03,FILE_ONLY BAKERY ESPIGA 002,-210.00,UYU\n2026-09-04,FILE_ONLY BAKERY ESPIGA 003,-95.00,UYU';
  await page.evaluate(csv=>{
    (window as any).fileOnlyTurnDone=false;
    const file=new File([csv],'only-the-file.csv',{type:'text/csv'});
    (window as any).AV.chat.send({files:[file]}).then((result:any)=>{
      (window as any).fileOnlyTurn=result;(window as any).fileOnlyTurnDone=true;
    });
  },csv);
  await page.waitForFunction(()=>(window as any).fileOnlyTurnDone,null,{timeout:30000});
  const result=await page.evaluate(()=>(window as any).fileOnlyTurn);
  expect(result.ok).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='import_statement'&&step.args?.stage==='commit'&&step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements'&&step.ok)).toBe(true);
  expect(requests).toBe(5);
  await expect(page.locator('.msg--u').last().locator('.msg__b')).toHaveText('only-the-file.csv');
  await expect(page.locator('[data-confirm-tool]')).toHaveCount(0);
  const rows=await page.evaluate(async()=>(window as any).AV.sdk.tool('inspect_ledger').run({kind:'rows',contains:'FILE_ONLY BAKERY',limit:10}));
  expect(rows.rows).toHaveLength(3);
  expect(rows.rows.map((row:any)=>row.category)).toEqual(['Panadería','Panadería','Panadería']);
});

test('parser diagnostics stay available to Aurora but never flood the chat', async ({ page }) => {
  await boot(page);
  const diagnostic='La recuperación necesita corregirse: Record 1 date, amount, or description does not match its cited source text. Record 2 date, amount, or description does not match its cited source text.';
  await page.evaluate(diagnostic=>{
    const importer=(window as any).AV.sdk.tool('import_statement');
    importer.run=async()=>({ok:false,reason:'invalid-recovery',reason_es:diagnostic});
  },diagnostic);

  let requests=0;
  let privateDiagnostic='';
  await page.route(RESPONSES,route=>{
    const body=route.request().postDataJSON();
    for(const item of body.input||[]){
      if(item.type!=='function_call_output') continue;
      try{
        const output=JSON.parse(item.output);
        if(output.reason_es) privateDiagnostic=output.reason_es;
      }catch{}
    }
    requests++;
    return route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseCall('import_statement',{stage:'preview',text:'fixture'}))});
  });

  await page.fill('#ask-in','Leé el extracto adjunto.');
  await page.click('#ask button[type=submit]');
  await expect(page.locator('.msg--a .msg__b').filter({hasText:'No pude completar todos los pasos.'})).toHaveCount(1,{timeout:60000});

  expect(requests).toBe(32);
  expect(privateDiagnostic).toContain('Record 1 date, amount');
  await expect(page.locator('#log')).not.toContainText('Record 1 date, amount');
  await expect(page.locator('#log')).not.toContainText('La recuperación necesita corregirse');
  await expect(page.locator('#log .msg--sys')).toHaveCount(0);
});

test('committing one attached file keeps the other staged files readable', async ({ page }) => {
  await boot(page);
  const outcome=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const first=sdk.stage('first-multi.csv',new TextEncoder().encode('Fecha,Detalle,Valor,Moneda\n2026-09-02,FIRST MULTI PANADERIA,-2.00,UYU'));
    const second=sdk.stage('second-multi.csv',new TextEncoder().encode('Fecha,Detalle,Valor,Moneda\n2026-09-03,SECOND MULTI FARMACIA,-3.00,UYU'));
    const previewFirst=await sdk.tool('import_statement').run({stage:'preview',file_id:first.file_id});
    const previewSecond=await sdk.tool('import_statement').run({stage:'preview',file_id:second.file_id});
    const committed=await sdk.tool('import_statement').run({stage:'commit',extract_id:previewFirst.extract_id,mode:'append'});
    const readSecond=await sdk.tool('inspect_ledger').run({kind:'document',file_id:second.file_id,limit:10});
    const previewSecondAgain=await sdk.tool('import_statement').run({stage:'preview',file_id:second.file_id});
    return {first,second,previewFirst,previewSecond,committed,readSecond,previewSecondAgain};
  });
  expect(outcome.previewFirst.verdict).not.toBe('no');
  expect(outcome.previewFirst.ok).toBe(true);
  expect(outcome.previewSecond.verdict).not.toBe('no');
  expect(outcome.previewSecond.ok).toBe(true);
  expect(outcome.committed.ok).toBe(true);
  expect(outcome.readSecond.ok).toBe(true);
  expect(outcome.previewSecondAgain.verdict).not.toBe('no');
  expect(outcome.previewSecondAgain.ok).toBe(true);
});

test('thinking appears before session refresh or model network work starts', async ({ page }) => {
  await boot(page);
  let releaseLive!: () => void;
  let reportLive!: () => void;
  const liveRequest = new Promise<void>(resolve => { reportLive = resolve; });
  const liveGate = new Promise<void>(resolve => { releaseLive = resolve; });
  let responseRequests = 0;
  page.on('request', request => { if(request.url().endsWith('/api/openai/responses')) responseRequests++; });
  await page.route('**/api/bridge/chatgpt_live', async route => {
    reportLive();
    await liveGate;
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ok:true, auth:{
      authenticated:true, saved_at:Date.now(), expires_at:Date.now()+3600_000, expires_in:3600,
      scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      usePlan:true, account:{ email:'test@example.com' }
    } }) });
  });
  await answerWith(page, 'Ya terminé.');
  await page.fill('#ask-in', 'Leé esto');
  await page.click('#ask button[type=submit]');
  await liveRequest;
  await expect(page.locator('.msg--thinking .thinking-label')).toHaveText('Pensando');
  expect(responseRequests).toBe(0);
  releaseLive();
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Ya terminé.' })).toHaveCount(1);
});

test('the welcome replaces demo chat, fades as soon as the person types, and resumes encrypted history', async ({ page }) => {
  await boot(page);
  const welcome = page.locator('#chat-home');
  await expect(welcome).toBeVisible();
  await expect(welcome).toContainText('Tu espacio de lectura');
  await expect(welcome).not.toContainText('¿En qué gasté más?');
  await expect(page.locator('#log .msg')).toHaveCount(0);

  await page.fill('#ask-in', '¿Cómo quedó mi lectura?');
  await expect(welcome).toHaveAttribute('data-leaving', 'true');
  await expect(welcome).toHaveAttribute('inert', '');
  await expect(welcome).toHaveCount(0);

  await answerWith(page, 'Quedó **clara** y ordenada.');
  await page.click('#ask button[type=submit]');
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Quedó clara y ordenada.' })).toHaveCount(1);
  await page.waitForFunction(() => localStorage.getItem('av.vault.chats')?.startsWith('av1.') === true);
  const stored = await page.evaluate(() => localStorage.getItem('av.vault.chats'));
  expect(stored).not.toContain('¿Cómo quedó mi lectura?');

  await page.reload();
  await expect(page.locator('#chat-home')).toBeVisible();
  const history = page.locator('.chat-history').filter({ hasText:'¿Cómo quedó mi lectura?' });
  await expect(history).toHaveCount(1);
  await history.click();
  await expect(page.locator('.msg--u .msg__b').filter({ hasText:'¿Cómo quedó mi lectura?' })).toHaveCount(1);
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Quedó clara y ordenada.' })).toHaveCount(1);
  await expect(page.locator('.msg--a .msg__b b')).toHaveText('clara');
  expect(await page.evaluate(() => (window as any).AV.sdk.memory().map((row: any) => row.role))).toEqual(['user', 'assistant']);
});

test('the model picker starts at GPT-6 Luna, searches listed models, and accepts a custom ID', async ({ page }) => {
  await mockChatGPT(page);
  await page.route('**/api/openai/models', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ models:[
    { slug:'gpt-6-luna', display_name:'GPT-6 Luna', visibility:'list' },
    { slug:'gpt-5.6-mini', display_name:'GPT-5.6 Mini', visibility:'list' },
    { slug:'hidden-preview', display_name:'Preview', visibility:'hidden' }
  ] }) }));
  await page.addInitScript(() => localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'' })));
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');
  await page.click('#btn-settings');
  const input = page.locator('#set-model');
  await expect(input).toHaveValue('gpt-6-luna');
  await page.click('#model-toggle');
  await expect(page.locator('#model-options [data-model="gpt-6-luna"]')).toBeVisible();
  await input.fill('mini');
  await expect(page.locator('#model-options [data-model="gpt-5.6-mini"]')).toBeVisible();
  await expect(page.locator('#model-options [data-model="hidden-preview"]')).toHaveCount(0);
  await page.locator('#model-options [data-model="gpt-5.6-mini"]').click();
  await expect.poll(() => page.evaluate(() => (window as any).AV.sdk.config().model)).toBe('gpt-5.6-mini');

  await input.fill('team/private-model-v2');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).AV.sdk.config().model)).toBe('team/private-model-v2');
});

test('an existing GPT-5.6 Luna default migrates to GPT-6 Luna and is persisted',async({page})=>{
  await mockChatGPT(page);
  await page.addInitScript(()=>localStorage.setItem('av.agent',JSON.stringify({provider:'chatgpt',model:'gpt-5.6-luna'})));
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.sdk?.config().provider==='chatgpt');
  await expect.poll(()=>page.evaluate(()=>(window as any).AV.sdk.config().model)).toBe('gpt-6-luna');
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('av.agent')||'{}').model)).toBe('gpt-6-luna');
});

test('a custom chat name is saved through settings and rendered as text', async ({ page }) => {
  await boot(page);
  await page.click('#btn-settings');
  const name = page.getByLabel(/nombre/i);
  await expect(name).toBeVisible();
  const unsafeName = '<img src=x onerror=alert(1)>';
  await name.fill(unsafeName);
  await name.press('Tab');
  await page.click('#set-close');

  await answerWith(page, 'Listo.');
  await page.fill('#ask-in', 'Probá el nombre');
  await page.click('#ask button[type=submit]');
  const user = page.locator('.msg--u').last();
  await expect(user.locator('.msg__t')).toHaveText(unsafeName);
  await expect(user.locator('img')).toHaveCount(0);
  await expect(user.locator('.msg__b')).toHaveText('Probá el nombre');
});

test('OpenAI account name defaults the settings field and speaker while custom names take precedence', async ({ page }) => {
  await mockChatGPT(page);
  await page.route('**/api/bridge/chatgpt_*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ok:true, auth:{ authenticated:true, usePlan:true, scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', account:{ email:'account@example.com', name:'Nombre OpenAI' } } }) }));
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');
  await expect(page.locator('#chat-home')).toBeVisible();
  await page.click('#btn-settings');
  await expect(page.getByLabel('Tu nombre', { exact:true })).toHaveValue('Nombre OpenAI');
  await page.click('#set-close');
  await answerWith(page, 'Listo.');
  await page.fill('#ask-in', 'Probá la cuenta'); await page.click('#ask-send');
  await expect(page.locator('.msg--u .msg__t').last()).toHaveText('Nombre OpenAI');
  await expect(page.getByRole('button', { name:'Enviar', exact:true })).toBeVisible();
  await page.click('#btn-settings');
  const field = page.getByLabel('Tu nombre', { exact:true });
  await field.fill('Nombre elegido'); await field.press('Tab');
  await expect(page.locator('.msg--u .msg__t').last()).toHaveText('Nombre elegido');
  await field.fill(''); await field.press('Tab');
  await expect(page.locator('.msg--u .msg__t').last()).toHaveText('Nombre OpenAI');
});
