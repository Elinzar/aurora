import { expect, test } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';

const URL_APP = 'http://localhost:4321/index.html';

async function boot(page: import('@playwright/test').Page){
  await mockChatGPT(page, true);
  await page.addInitScript(() => {
    localStorage.setItem('av.agent', JSON.stringify({ provider:'chatgpt', model:'fixture-model' }));
  });
  await page.goto(URL_APP, { waitUntil:'load' });
  await page.waitForFunction(() => !!(window as any).AV?.AN);
  await page.evaluate(() => (window as any).AV.ready);
}

test('los adjuntos se ven y un error del proveedor no muestra el texto privado', async ({ page }) => {
  await boot(page);
  const files = [
    { name:'WhatsApp Image 2026-10-05 at 13.49.53.jpeg', type:'image/jpeg' },
    { name:'WhatsApp Image 2026-10-05 at 13.49.52.jpeg', type:'image/jpeg' },
    { name:'Detalle_Movimiento_Cuenta.pdf', type:'application/pdf' },
    { name:'0285232.pdf', type:'application/pdf' },
  ];
  const privateWireText='La persona envió archivos financieros sin texto. Leelos completos, agregá al libro en modo append';
  let requestCount=0;
  let requestBody='';
  await page.route('**/api/openai/responses', async route => {
    requestCount++;
    requestBody=route.request().postData() || '';
    await route.fulfill({
      status:413,
      contentType:'application/json',
      body:JSON.stringify({ error:{ message:'La consulta es demasiado grande. Detalle privado del proveedor.' } }),
    });
  });

  await page.evaluate(async descriptors => {
    const attachments=descriptors.map(({name,type}:any) => new File([Uint8Array.from([0x41,0x55,0x52,0x4f])],name,{type}));
    return await (window as any).AV.chat.send({ files:attachments });
  }, files);

  const userMessage=page.locator('#log .msg--u').last();
  await expect(userMessage).toBeVisible();
  for(const file of files) await expect(userMessage).toContainText(file.name);

  const errorMessage=page.locator('#log .msg--a').last();
  await expect(errorMessage).toContainText('La consulta supera el tamaño que ChatGPT puede procesar');
  const visibleText=await page.locator('#log').innerText();
  expect(visibleText).not.toContain(privateWireText);
  expect(visibleText).not.toContain('[archivos adjuntos a esta pregunta, con su id]');
  expect(visibleText).not.toContain('Detalle privado del proveedor');
  await expect(errorMessage.locator('[data-ask]')).toHaveCount(0);

  expect(requestCount).toBe(1);
  expect(requestBody).toContain(privateWireText);
  for(const file of files) expect(requestBody).toContain(file.name);
});

test('el historial actual conserva los nombres de los adjuntos y oculta el texto interno', async ({ page }) => {
  await boot(page);
  const filenames=[
    'Estado OCA (julio).jpeg',
    'Detalle_Movimiento_Cuenta.pdf',
    '0285232.pdf',
  ];
  const publicText='Leé los archivos adjuntos.\nAdjuntos: '+filenames.join(' · ');
  const currentChat={
    id:'current-format-chat',
    title:'Título que se actualizará',
    at:Date.now(),
    rows:[{
      role:'user',
      content:'INSTRUCCIÓN PRIVADA DE AURORA: '+
        'La persona envió archivos financieros sin texto. [archivos adjuntos a esta pregunta, con su id] f1 — Estado OCA (julio).jpeg',
      displayContent:publicText,
    }],
  };
  await page.evaluate(async chat => {
    const vault=await import('/src/app/vault.js');
    await vault.write('chats',JSON.stringify([chat]));
  }, currentChat);
  await page.reload({ waitUntil:'load' });
  await page.waitForFunction(() => !!(window as any).AV?.AN);
  await expect(page.locator('#chat-home .chat-history').first()).toBeVisible();
  await page.locator('#chat-home .chat-history').first().click();

  const restoredMessage=page.locator('#log .msg--u').last();
  await expect(restoredMessage).toBeVisible();
  for(const filename of filenames) await expect(restoredMessage).toContainText(filename);
  const visibleText=await page.locator('#log').innerText();
  expect(visibleText).not.toContain('INSTRUCCIÓN PRIVADA DE AURORA');
  expect(visibleText).not.toContain('[archivos adjuntos a esta pregunta, con su id]');
});
