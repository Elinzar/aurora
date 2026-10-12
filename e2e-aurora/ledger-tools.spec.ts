import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT, responseCall, responseText, streamResponse } from './chatgpt-fixture';

const APP = 'http://localhost:4321/index.html';
async function boot(page: Page){
  await mockChatGPT(page);
  await page.goto(APP);
  await page.waitForFunction(() => !!(window as any).AV?.sdk);
  await page.evaluate(() => (window as any).AV.ready);
}

async function seedRows(page: Page){
  return page.evaluate(async () => {
    const av=(window as any).AV,tx=av.TX;
    tx.txns=[
      {id:'mv-qa-cafe',date:new Date(2025,4,1),desc:'QA café',cat:'General',acct:'Cuenta QA',amt:-120.5,cur:'UYU'},
      {id:'mv-qa-mercado',date:new Date(2025,4,2),desc:'QA mercado',cat:'General',acct:'Cuenta QA',amt:-200,cur:'UYU'}
    ];
    tx.demo=false;tx.loaded=true;
    const {refresh}=await import(String('/src/agent/sdk/ingestion-contract.js'));
    await refresh();
    const inspected=await av.sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'QA '});
    return {inspected};
  });
}

const toolNames = (page: Page) => page.evaluate(() => (window as any).AV.sdk.TOOLS.map((tool: any) => tool.name).sort());

test('the model registry excludes ingestion tools and orders system instruction modules', async ({ page }) => {
  await boot(page);
  expect(await toolNames(page)).toEqual([
    'configure_view','edit_movements','export_ledger','inspect_ledger','manage_memory','present_insight','remove_data'
  ]);
  const result=await page.evaluate(async () => {
    const sdk=(window as any).AV.sdk,available=await sdk.available(),prompt=sdk.context();
    return {
      complete: sdk.TOOLS.every((tool:any)=>typeof tool.run==='function'&&tool.params?.type==='object'&&typeof tool.desc==='string'&&tool.desc.length>0),
      available:available.map((tool:any)=>tool.name).sort(),
      removed:[sdk.tool('import_statement'),sdk.tool('categorize_movements')],
      inspectParams:sdk.tool('inspect_ledger')?.params,
      prompt
    };
  });
  expect(result.complete).toBe(true);
  expect(result.available).toEqual(await toolNames(page));
  expect(result.removed).toEqual([null,null]);
  expect(result.inspectParams.properties.file_id).toBeUndefined();
  expect(result.inspectParams.properties.sources).toBeUndefined();
  expect(result.inspectParams.properties.kind.enum).toEqual(['screen','groups','category','rows']);
  const prompt=result.prompt;
  const order=['Sos Aurora','memoria local cifrada','Aurora consulta y analiza','Responde de forma directa','Usa sólo las herramientas'];
  const positions=order.map(text=>prompt.indexOf(text));
  expect(positions.every(position=>position>=0)).toBe(true);
  expect(positions).toEqual([...positions].sort((a,b)=>a-b));
  expect(prompt).not.toMatch(/import_statement|categorize_movements|movement_candidate|page_counts/);
  expect(await page.evaluate(() => ['parse_delimited','commit_extract','clear_extract','query','highlight','navigate','forget']
    .some(name => (window as any).AV.sdk.tool(name) !== null))).toBe(false);
});

test('edit_movements validates the whole batch before applying any correction', async ({ page }) => {
  await boot(page);
  const seeded = await seedRows(page);
  const ids = seeded.inspected.rows.map((row: any) => row.id);
  const result = await page.evaluate(async (rowIds) => {
    const sdk = (window as any).AV.sdk;
    const before = await sdk.tool('inspect_ledger').run({ kind:'rows', currency:'UYU', contains:'QA ' });
    const rejected = await sdk.tool('edit_movements').run({ changes:[
      { id:rowIds[0], description:'Should not partially apply' },
      { id:rowIds[1], date:'2025-02-30' }
    ] });
    const after = await sdk.tool('inspect_ledger').run({ kind:'rows', currency:'UYU', contains:'QA ' });
    const valid = await sdk.tool('edit_movements').run({preview:true,changes:[{id:rowIds[0],date:'2025-06-15'}]});
    return { before, rejected, after, valid };
  }, ids);
  expect(result.rejected.ok).toBe(false);
  expect(result.valid.ok).toBe(true);
  expect(result.valid.sample[0].after.date).toBe('2025-06-15');
  expect(result.after.rows.map((row: any) => row.description)).toEqual(result.before.rows.map((row: any) => row.description));
});

test('inspect_ledger returns saved row IDs and exact values required for later edits', async ({ page }) => {
  await boot(page);
  const result = await seedRows(page);
  expect(result.inspected.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ description:'QA café', amount:-120.5, currency:'UYU', account:'Cuenta QA' }),
    expect.objectContaining({ description:'QA mercado', amount:-200, currency:'UYU', account:'Cuenta QA' })
  ]));
  expect(new Set(result.inspected.rows.map((row: any) => row.id)).size).toBe(2);
});

test('soft presentation refuses offscreen targets without moving the view or scroll position', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const prefs = await import(String('/src/app/prefs.js'));
    prefs.P.navigation = 'soft';
    const target = document.getElementById('pulso-rings')!;
    target.style.position = 'fixed'; target.style.top = '-10000px';
    const main = document.getElementById('main')!;
    const before = { view:(window as any).AV.TX.view, mainScroll:main.scrollTop, windowScroll:window.scrollY };
    const presented = await (window as any).AV.sdk.tool('present_insight').run({ steps:[{ ids:['pulso-rings'], message:'Mirá la concentración' }] });
    const after = { view:(window as any).AV.TX.view, mainScroll:main.scrollTop, windowScroll:window.scrollY, spotlight:(window as any).AV.Spot.live };
    target.style.position = ''; target.style.top = '';
    return { presented, before, after };
  });
  expect(result.presented.presented).toBe(false);
  expect(result.presented.reason).toBe('not-visible');
  expect(result.after).toEqual({ ...result.before, spotlight:false });
});

test('button mode offers presentation and view changes, which happen only after a click', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const prefs = await import(String('/src/app/prefs.js'));
    prefs.P.navigation = 'button'; prefs.P.tourStart = 'auto';
    const initialView = (window as any).AV.TX.view;
    const presentation = await (window as any).AV.sdk.tool('present_insight').run({ steps:[{ ids:['pulso-rings'], message:'La concentración' }] });
    const queuedSpotlight = (window as any).AV.Spot.live;
    const viewChange = await (window as any).AV.sdk.tool('configure_view').run({ view:'orbita', message:'Abrir órbita' });
    return { initialView, presentation, queuedSpotlight, viewChange, currentView:(window as any).AV.TX.view };
  });
  expect(result.presentation.queued).toBe(true);
  expect(result.queuedSpotlight).toBe(false);
  expect(result.viewChange.queued).toBe(true);
  expect(result.currentView).toBe(result.initialView);

  /* La presentación encolada se ofrece como bloque de guía; el cambio de
     lectura sigue siendo un enlace en las acciones del mensaje. */
  await page.locator('#log .guide').first().click();
  await expect.poll(() => page.evaluate(() => (window as any).AV.Spot.live)).toBe(true);
  await page.evaluate(() => (window as any).AV.Spot.stop());
  await page.locator('.msg--a .msg__act button').last().click();
  await expect.poll(() => page.evaluate(() => (window as any).AV.TX.view)).toBe('orbita');
});

test('navigation off creates no action, and auto tours advance and finish at the configured pace', async ({ page }) => {
  await boot(page);
  const off = await page.evaluate(async () => {
    const prefs = await import(String('/src/app/prefs.js'));
    prefs.P.navigation = 'off';
    const count = document.querySelectorAll('#log .msg').length;
    const result = await (window as any).AV.sdk.tool('present_insight').run({ steps:[{ ids:['pulso-rings'], message:'Sin acción' }] });
    return { result, before:count, after:document.querySelectorAll('#log .msg').length };
  });
  expect(off.result.presented).toBe(false);
  expect(off.result.reason).toBe('preference-off');
  expect(off.after).toBe(off.before);

  await page.evaluate(async () => {
    const prefs = await import(String('/src/app/prefs.js'));
    prefs.P.navigation = 'auto'; prefs.P.tourStart = 'auto'; prefs.P.tourFinish = 'auto'; prefs.P.tourPace = 35;
    const result = await (window as any).AV.sdk.tool('present_insight').run({ steps:[
      { ids:['pulso-rings'], message:'Primer paso' },
      { ids:['answer-head'], message:'Segundo paso' }
    ] });
    if(!result.ok || !result.presented) throw new Error(JSON.stringify(result));
  });
  await expect.poll(() => page.evaluate(() => (window as any).AV.Spot.index)).toBe(1);
  await expect.poll(() => page.evaluate(() => (window as any).AV.Spot.live)).toBe(false);
});

test('model writes show a concrete preview and commit only after the product confirmation', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#chat-home')).toBeVisible();
  const seeded = await seedRows(page);
  const id = seeded.inspected.rows.find((row:any) => row.description === 'QA café').id;
  let calls = 0;
  await page.route('**/api/openai/responses', route => route.fulfill({ status:200, contentType:'text/event-stream', body:streamResponse(calls++ === 0 ? responseCall('edit_movements', { changes:[{id,category:'Café confirmado'}] }) : responseText('Categoría actualizada.')) }));
  await page.fill('#ask-in', 'Organizá el café');
  await page.click('#ask-send');
  await expect(page.locator('#log [data-ok]')).toBeVisible();
  await expect(page.locator('.confirm-preview')).toContainText('QA café');
  const before=await page.evaluate(async id=>{
    const result=await (window as any).AV.sdk.tool('inspect_ledger').run({kind:'rows',contains:'QA café'});
    return result.rows.find((row:any)=>row.id===id).category;
  },id);
  expect(before).not.toBe('Café confirmado');
  await page.click('#log [data-ok]');
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Categoría actualizada.' })).toHaveCount(1);
  const after=await page.evaluate(async()=>{
    const result=await (window as any).AV.sdk.tool('inspect_ledger').run({kind:'rows',contains:'QA café'});
    return result.rows[0].category;
  });
  expect(after).toBe('Café confirmado');
});
test('Stop cancels a pending write confirmation without changing movements', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#chat-home')).toBeVisible();
  const seeded = await seedRows(page);
  const id = seeded.inspected.rows.find((row:any) => row.description === 'QA café').id;
  await page.route('**/api/openai/responses', route => route.fulfill({ status:200, contentType:'text/event-stream', body:streamResponse(responseCall('edit_movements', { changes:[{id,category:'Nunca aplicar'}] })) }));
  await page.fill('#ask-in', 'Organizá esto'); await page.click('#ask-send');
  await expect(page.locator('#log [data-ok]')).toBeVisible();
  await page.getByRole('button', { name:'Detener respuesta' }).click();
  await expect(page.locator('#log [data-ok]')).toHaveCount(0);
  await expect(page.getByRole('button', { name:'Enviar', exact:true })).toBeVisible();
  const category=await page.evaluate(async()=>{
    const result=await (window as any).AV.sdk.tool('inspect_ledger').run({kind:'rows',contains:'QA café'});
    return result.rows[0].category;
  });
  expect(category).not.toBe('Nunca aplicar');
});

test('chat emphasis and Pretext highlight notes follow every selected accent', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#chat-home')).toBeVisible();
  await page.evaluate(async () => {
    const { P } = await import(String('/src/app/prefs.js'));
    const { push } = await import(String('/src/agent/places.js'));
    const { mdToHtml } = await import(String('/src/agent/prose.js'));
    P.navigation = 'auto'; P.tourFinish = 'manual'; P.notes = true;
    push('msg--a', 'Aurora', mdToHtml('La **categoría principal**, *este importe* y `inspect_ledger`.'));
    await (window as any).AV.sdk.tool('present_insight').run({ steps:[{ ids:['pulso-rings'], message:'Revisá **esta categoría**, *este importe* y `inspect_ledger`. <img src=x onerror=alert(1)>', label:'Tu lectura' }] });
  });
  /* Cada código en línea del agente y de la anotación, sin borde ni relleno:
     el estilo es del texto, no de una caja. Se miden todos y no el primero,
     porque el agente ahora escribe también dentro del bloque de guía. */
  for(const selector of ['.msg--a .msg__b code', '.pin__notx code']){
    const styles = await page.locator(selector).evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return { border: style.borderTopWidth, padding: style.paddingLeft };
    }));
    expect(styles.length, 'no hay ningún código en línea en ' + selector).toBeGreaterThan(0);
    for(const style of styles){
      expect(style.border).toBe('0px');
      expect(style.padding).toBe('0px');
    }
  }
  const note = page.locator('.pin__notx');
  await expect(note).toBeVisible();
  await expect(note).toHaveAttribute('data-text-layout', 'pretext');
  await expect(note.locator('b')).toHaveText('esta categoría');
  await expect(note.locator('img')).toHaveCount(0);
  for(const accent of ['gold','jade','cobalt']){
    await page.evaluate(accent => document.documentElement.dataset.accent = accent, accent);
    const colors = await page.evaluate(() => {
      const reference = document.createElement('span'); reference.style.color = 'var(--accent)'; document.body.appendChild(reference);
      const expected = getComputedStyle(reference).color; reference.remove();
      return { expected, actual:Array.from(document.querySelectorAll('.msg--a .msg__b b,.msg--a .msg__b em,.pin__notx b,.pin__notx em,.msg--a .msg__b code,.pin__notx code')).map(node => getComputedStyle(node).color) };
    });
    /* La afirmación es la consistencia, no el recuento: todo lo enfatizado en
       los mensajes del agente y en la anotación usa el acento elegido. Contar
       nodos ataba la prueba a cuántos mensajes escribe el agente, y eso cambia
       con cada mejora del chat. */
    expect(colors.actual.length).toBeGreaterThanOrEqual(6);
    for(const color of colors.actual) expect(color).toBe(colors.expected);
  }
});
