import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mockChatGPT, responseText, streamResponse } from './chatgpt-fixture';

const APP = 'http://localhost:4321/index.html';
const RESPONSES = '**/api/openai/responses';
const DEMO_CSV = readFileSync(join(process.cwd(),'datos-demo-5m.csv'),'utf8');

test('intake explains every supported statement format and exposes them in its file picker',async({page})=>{
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.ready);
  await page.evaluate(()=>(window as any).AV.ready);
  await page.evaluate(()=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.loaded=false;av.TX.demo=false;
    (document.querySelector('#btn-extracto') as HTMLButtonElement).click();
  });
  await expect(page.locator('#umbral-drop .micro')).toHaveText('Arrastrá tu archivo acá');
  await expect(page.locator('#umbral-drop .note')).toContainText(/TXT\/CSV, Excel, PDF o imagen/);
  await expect(page.locator('#umbral-spec')).toContainText(/Leo TXT\/CSV, Excel, PDF o imagen/);
  for(const input of ['#file','#ask-file']){
    const accept=(await page.locator(input).getAttribute('accept'))||'';
    for(const extension of ['.csv','.txt','.xlsx','.xls','.ods','.pdf','.png','.jpg','.jpeg']) expect(accept).toContain(extension);
  }
  await expect(page.locator('#file')).toHaveAttribute('multiple','');
});

test('selecting several files in the intake submits them together to the agent',async({page})=>{
  await mockChatGPT(page);
  await page.addInitScript(()=>localStorage.setItem('av.agent',JSON.stringify({provider:'chatgpt',model:'fixture-model'})));
  const requests:any[]=[];
  await page.route(RESPONSES,async route=>{
    requests.push(route.request().postDataJSON());
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('Leí los archivos adjuntos.'))});
  });
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.sdk?.config().provider==='chatgpt');
  await page.evaluate(()=>(window as any).AV.ready);
  await page.evaluate(()=>{
    const av=(window as any).AV;
    av.TX.txns=[];av.TX.loaded=false;av.TX.demo=false;
    (document.querySelector('#btn-extracto') as HTMLButtonElement).click();
  });
  await expect(page.locator('#btn-file')).toBeVisible();
  await page.evaluate(()=>{
    const original=HTMLInputElement.prototype.click;
    (window as any).intakeChooserCalls=0;
    HTMLInputElement.prototype.click=function(this:HTMLInputElement){
      if(this.id==='file'){(window as any).intakeChooserCalls++;return;}
      original.call(this);
    };
  });
  await page.locator('#btn-file').click();
  expect(await page.evaluate(()=>(window as any).intakeChooserCalls)).toBe(1);
  await page.locator('#file').setInputFiles([
    {name:'movimientos.csv',mimeType:'text/csv',buffer:Buffer.from('Fecha,Concepto,Importe\\n2026-10-01,Comercio,125.00')},
    {name:'movimientos.txt',mimeType:'text/plain',buffer:Buffer.from('Fecha\\tConcepto\\tImporte\\n2026-10-02\\tServicio\\t75.00')}
  ]);

  await expect(page.locator('#shell')).toHaveAttribute('data-console','open');
  await expect(page.locator('#log .msg--u').first()).toContainText('movimientos.csv');
  await expect(page.locator('#log .msg--u').first()).toContainText('movimientos.txt');
  await expect(page.locator('#log')).toContainText('Leí los archivos adjuntos.');
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests[0])).toContain('movimientos.csv');
  expect(JSON.stringify(requests[0])).toContain('movimientos.txt');
});

test('dropping supported statement formats from the main view sends every file through chat', async ({ page }) => {
  await mockChatGPT(page);
  await page.addInitScript(() => {
    localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'gpt-6-luna' }));
  });
  await page.route(RESPONSES, route => route.fulfill({
    status:200,
    contentType:'text/event-stream',
    body:streamResponse(responseText('Recibí los archivos y puedo revisarlos.'))
  }));
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.sdk?.config().provider === 'chatgpt');

  /* A loaded dashboard hides the intake drop zone. The agent also starts
     minimized at narrow sizes, so the window handler must recover the drop
     and reveal the composer from either state. */
  await page.evaluate(async(csv)=>{
    const importer=(window as any).AV.sdk.tool('import_statement');
    const preview=await importer.run({stage:'preview',text:csv});
    if(!preview.ok||preview.verdict==='no') throw new Error(preview.reason_es||preview.verdict_es||'No se pudo preparar el extracto de prueba.');
    const committed=await importer.run({stage:'commit',extract_id:preview.extract_id,mode:'replace'});
    if(!committed.ok) throw new Error(committed.reason_es||'No se pudo cargar el extracto de prueba.');
  },DEMO_CSV);
  await page.waitForFunction(() => (window as any).AV.TX.loaded && (window as any).AV.TX.txns.length > 0);
  await expect(page.locator('#umbral-drop')).toBeHidden();
  if(await page.locator('#shell').getAttribute('data-console') !== 'closed'){
    await page.locator('#btn-console').click();
  }
  await expect(page.locator('#shell')).toHaveAttribute('data-console', 'closed');

  const before = await page.evaluate(() => (window as any).AV.TX.txns.length);
  await page.evaluate(() => {
    const files = [
      new File([new Uint8Array([1, 2, 3])], 'estado.pdf', { type:'application/pdf' }),
      new File([new Uint8Array([4, 5, 6])], 'foto.jpg', { type:'image/jpeg' }),
      new File([new Uint8Array([7, 8, 9])], 'captura.png', { type:'image/png' }),
      new File([new Uint8Array([10, 11, 12])], 'movimientos.xlsx', { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      new File([new Uint8Array([13, 14, 15])], 'movimientos.csv', { type:'text/csv' }),
    ];
    const transfer = new DataTransfer();
    files.forEach(file => transfer.items.add(file));
    window.dispatchEvent(new DragEvent('drop', {
      dataTransfer:transfer, bubbles:true, cancelable:true
    }));
  });

  await expect(page.locator('#shell')).toHaveAttribute('data-console', 'open');
  await expect(page.locator('.msg--u').filter({ hasText:'estado.pdf' })).toContainText('foto.jpg');
  const message = page.locator('.msg--u').filter({ hasText:'estado.pdf' }).first();
  await expect(message).toContainText('captura.png');
  await expect(message).toContainText('movimientos.xlsx');
  await expect(message).toContainText('movimientos.csv');
  await expect(page.locator('.msg--a .msg__b').filter({ hasText:'Recibí los archivos' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(before);
});

test('offline drop asks before importing and cancellation keeps the files queued', async ({ page }) => {
  await page.goto(APP);
  await page.waitForFunction(() => (window as any).AV?.ready);
  await page.waitForFunction(() => !(window as any).AV.sdk.config().provider);

  const before = await page.evaluate(() => (window as any).AV.TX.txns.length);
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([1, 2, 3])], 'offline.csv', { type:'text/csv' }));
    window.dispatchEvent(new DragEvent('drop', {
      dataTransfer:transfer, bubbles:true, cancelable:true
    }));
  });

  await expect(page.locator('#ask-files .att')).toHaveCount(1);
  await expect(page.locator('#log')).toContainText('No hay un modelo conectado');
  await expect(page.locator('[data-offline-import-yes]')).toBeVisible();
  await page.locator('[data-offline-import-no]').click();
  await expect(page.locator('[data-offline-import-no]')).toHaveCount(0);
  await expect(page.locator('#ask-files .att')).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(before);
});
