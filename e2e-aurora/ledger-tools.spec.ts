import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT, responseCall, responseText, streamResponse } from './chatgpt-fixture';

const APP = 'http://localhost:4321/index.html';
const CSV = [
  'Date,Description,Account,Currency,Amount',
  '2025-05-01,QA café,Cuenta QA,UYU,-120.50',
  '2025-05-02,QA mercado,Cuenta QA,UYU,-200.00'
].join('\n');

async function boot(page: Page){
  await mockChatGPT(page);
  await page.goto(APP);
  await page.waitForFunction(() => !!(window as any).AV?.sdk);
  await page.evaluate(() => (window as any).AV.ready);
}

async function seedRows(page: Page){
  return page.evaluate(async (csv) => {
    const sdk = (window as any).AV.sdk;
    const preview = await sdk.tool('import_statement').run({ stage:'preview', text:csv });
    if(!preview.ok || preview.verdict === 'no') return { preview };
    const committed = await sdk.tool('import_statement').run({ stage:'commit', extract_id:preview.extract_id, mode:'append' });
    const inspected = await sdk.tool('inspect_ledger').run({ kind:'rows', currency:'UYU', contains:'QA ' });
    return { preview, committed, inspected };
  }, CSV);
}

const toolNames = (page: Page) => page.evaluate(() => (window as any).AV.sdk.TOOLS.map((tool: any) => tool.name).sort());

test('the public model registry contains the supported finance and memory tools', async ({ page }) => {
  await boot(page);
  expect(await toolNames(page)).toEqual([
    'categorize_movements', 'configure_view', 'edit_movements', 'export_ledger',
    'import_statement', 'inspect_ledger', 'manage_memory', 'present_insight', 'remove_data'
  ]);
  expect(await page.evaluate(() => (window as any).AV.sdk.TOOLS.every((tool: any) =>
    typeof tool.run === 'function' && tool.params?.type === 'object' && tool.desc.length > 60
  ))).toBe(true);
  expect(await page.evaluate(() => ['parse_delimited','commit_extract','clear_extract','query','highlight','navigate','forget']
    .some(name => (window as any).AV.sdk.tool(name) !== null))).toBe(false);
});

test('CSV preview is valid, commit append imports rows, and a repeated append deduplicates them', async ({ page }) => {
  await boot(page);
  const result = await seedRows(page);
  expect(result.preview.ok).toBe(true);
  expect(['sí','con reparos']).toContain(result.preview.verdict);
  expect(result.preview.sample).toHaveLength(2);
  expect(result.preview.sample.map((row: any) => row.description)).toEqual(['QA café', 'QA mercado']);
  expect(result.committed.ok).toBe(true);
  expect(result.inspected.total).toBe(2);
  expect(result.inspected.rows.every((row: any) => row.id && row.id.startsWith('mv-'))).toBe(true);

  const duplicate = await page.evaluate(async (csv) => {
    const sdk = (window as any).AV.sdk;
    const preview = await sdk.tool('import_statement').run({ stage:'preview', text:csv });
    const committed = await sdk.tool('import_statement').run({ stage:'commit', extract_id:preview.extract_id, mode:'append' });
    const inspected = await sdk.tool('inspect_ledger').run({ kind:'rows', currency:'UYU', contains:'QA ' });
    return { preview, committed, inspected };
  }, CSV);
  expect(['sí','con reparos']).toContain(duplicate.preview.verdict);
  expect(duplicate.committed.ok).toBe(true);
  expect(duplicate.committed.added).toBe(0);
  expect(duplicate.committed.duplicates).toBe(2);
  expect(duplicate.inspected.total).toBe(2);
});

test('categorize preview leaves the ledger unchanged, then the confirmed call assigns categories', async ({ page }) => {
  await boot(page);
  const seeded = await seedRows(page);
  expect(seeded.committed.ok).toBe(true);
  const ids = seeded.inspected.rows.map((row: any) => row.id);
  const result = await page.evaluate(async (rowIds) => {
    const sdk = (window as any).AV.sdk;
    const args = { assignments:[{ row_ids:rowIds, category:'Gastos de prueba' }] };
    const preview = await sdk.tool('categorize_movements').run({ ...args, preview:true });
    const before = await sdk.tool('inspect_ledger').run({ kind:'rows', currency:'UYU', contains:'QA ' });
    const applied = await sdk.tool('categorize_movements').run(args);
    const after = await sdk.tool('inspect_ledger').run({ kind:'rows', currency:'UYU', contains:'QA ' });
    return { preview, before, applied, after };
  }, ids);
  expect(result.preview.ok).toBe(true);
  expect(result.preview.preview).toBe(true);
  expect(result.preview.matches).toBe(2);
  expect(result.before.rows.every((row: any) => row.category !== 'Gastos de prueba')).toBe(true);
  expect(result.applied.updated).toBe(2);
  expect(result.after.rows.every((row: any) => row.category === 'Gastos de prueba')).toBe(true);
});

test('edit_movements validates the whole batch before applying any correction', async ({ page }) => {
  await boot(page);
  const seeded = await seedRows(page);
  expect(seeded.committed.ok).toBe(true);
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

test('inspect_ledger returns the real row IDs and exact values required for later edits', async ({ page }) => {
  await boot(page);
  const result = await seedRows(page);
  expect(result.committed.ok).toBe(true);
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

  await page.locator('.msg--a .msg__act button').first().click();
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
  await page.route('**/api/openai/responses', route => route.fulfill({ status:200, contentType:'text/event-stream', body:streamResponse(calls++ === 0 ? responseCall('categorize_movements', { assignments:[{ row_ids:[id], category:'Café confirmado' }] }) : responseText('Categoría actualizada.')) }));
  await page.fill('#ask-in', 'Organizá el café');
  await page.click('#ask-send');
  await expect(page.locator('#log [data-ok]')).toBeVisible();
  await expect(page.locator('.confirm-preview')).toContainText('QA café');
  expect(await page.evaluate(id => (window as any).AV.sdk.tool('inspect_ledger').run({ kind:'rows', contains:'QA café' }).then((result:any) => result.rows.find((row:any) => row.id === id).category), id)).not.toBe('Café confirmado');
  await page.click('#log [data-ok]');
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Categoría actualizada.' })).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).AV.sdk.tool('inspect_ledger').run({ kind:'rows', contains:'QA café' }).then((result:any) => result.rows[0].category))).toBe('Café confirmado');
});
test('Stop cancels a pending write confirmation without changing movements', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#chat-home')).toBeVisible();
  const seeded = await seedRows(page);
  const id = seeded.inspected.rows.find((row:any) => row.description === 'QA café').id;
  await page.route('**/api/openai/responses', route => route.fulfill({ status:200, contentType:'text/event-stream', body:streamResponse(responseCall('categorize_movements', { assignments:[{ row_ids:[id], category:'Nunca aplicar' }] })) }));
  await page.fill('#ask-in', 'Organizá esto'); await page.click('#ask-send');
  await expect(page.locator('#log [data-ok]')).toBeVisible();
  await page.getByRole('button', { name:'Detener respuesta' }).click();
  await expect(page.locator('#log [data-ok]')).toHaveCount(0);
  await expect(page.getByRole('button', { name:'Enviar', exact:true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).AV.sdk.tool('inspect_ledger').run({ kind:'rows', contains:'QA café' }).then((result:any) => result.rows[0].category))).not.toBe('Nunca aplicar');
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
  for(const code of [page.locator('.msg--a .msg__b code'), page.locator('.pin__notx code')]){
    await expect(code).toHaveCSS('border-top-width', '0px');
    await expect(code).toHaveCSS('padding-left', '0px');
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
    expect(colors.actual.length).toBe(6);
    for(const color of colors.actual) expect(color).toBe(colors.expected);
  }
});
