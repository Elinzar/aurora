import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
const root = process.env.AV_DOCUMENT_FIXTURES || '';
const origin = process.env.AV_DOCUMENT_HOST || 'http://127.0.0.1:4399';
const files = ['bancos/banco_delta/movimientos_delta_2026.xlsx','bancos/banco_costa/movimientos_costa_2026.csv','banques_fmtp/extrait_compte_fmtp_2026.pdf'];
const parseCSV = (text:string) => { const lines=text.trim().split(/\r?\n/); const headers=lines.shift()!.split(','); return lines.map(line=>{ const cells=line.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)!.filter((cell,i,all)=>i<all.length-1||cell!== '').map(cell=>cell.replace(/,$/,'').replace(/^"|"$/g,'').replace(/""/g,'"'));return Object.fromEntries(headers.map((key,i)=>[key,cells[i]])); }); };
let truth:any[];
test.beforeAll(()=>{test.skip(!root,'Set AV_DOCUMENT_FIXTURES to the read-only accounting-test-data directory.'); truth=parseCSV(fs.readFileSync(path.join(root,'ground_truth/transactions_canonical.csv'),'utf8'));});
test.beforeEach(async({page})=>{
  // Model/auth use the native Deno host; all test ledger/history writes stay
  // in this isolated browser context's encrypted vault.
  await page.route('**/api/bridge/vault_*',route=>route.fulfill({status:200,contentType:'application/json',body:'{"ok":false}'}));
  await page.goto(origin);await page.waitForFunction(()=>(window as any).AV?.chat && (window as any).AV.sdk.config().provider==='chatgpt');
  await expect(page.locator('#chat-home')).toBeVisible();
});
function verify(actual:any[], expected:any[]){
  expect(actual).toHaveLength(expected.length);
  actual = actual.slice().sort((a,b)=>new Date(a.date).getTime()-new Date(b.date).getTime());
  actual.forEach((row,i)=>{
    expect(new Date(row.date).toLocaleDateString('en-CA')).toBe(expected[i].date);
    expect(Math.round(row.amt*100)).toBe(Math.round(Number(expected[i].amount_signed_usd)*100));
    expect(row.cur).toBe('USD');
    expect(row.desc.startsWith(expected[i].description)).toBe(true);
    expect(Math.round(row.balance*100)).toBe(Math.round(Number(expected[i].balance_after_usd)*100));
    if(expected[i].currency==='UYU'){
      expect(row.originalCurrency).toBe('UYU');expect(row.originalAmount).toBe(Number(expected[i].amount_original));
    }
  });
}
for(const file of files) test('every source row reconciles: '+file,async({page})=>{
  const bytes=Array.from(fs.readFileSync(path.join(root,file)));
  const result=await page.evaluate(async({bytes,name})=>{
    const sdk=(window as any).AV.sdk;const staged=sdk.stage(name,Uint8Array.from(bytes));
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
    const store=await import(String('/src/agent/sdk/store.js')); const held=store.get(preview.extract_id);
    const evidence=await sdk.tool('inspect_ledger').run({kind:'statement',extract_id:preview.extract_id});
    return {preview,evidence,rows:held?.rows};
  },{bytes,name:path.basename(file)});
  expect(result.preview.verdict).toBe('sí');expect(result.preview.reconciliation.ok).toBe(true);
  expect(result.preview.reconciliation.checkedRows).toBe(result.rows.length);expect(result.evidence.headers).toContain(file.endsWith('.pdf')?'Solde':'Saldo');
  verify(result.rows,truth.filter(row=>row.source_file===file));
});
test('live Luna imports all three files through the chat API and explicit visible confirmation',async({page})=>{
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');test.setTimeout(600000);
  await page.evaluate(()=>{const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;av.sdk.configure({model:'gpt-5.6-luna'});});
  for(const file of files){
    const before = await page.evaluate(()=>(window as any).AV.TX.txns.length);
    const bytes=Array.from(fs.readFileSync(path.join(root,file)));
    await page.evaluate(({bytes,name})=>{
      (window as any).documentTurnDone=false;
      (window as any).AV.chat.send({text:'Leé el extracto adjunto y verificá las columnas, fechas, moneda de cuenta y saldos. Importá todos los movimientos válidos, sin invertir signos por intuición, sin incluir totales y agregando a los archivos ya cargados. Usá las herramientas, no sólo una explicación. Mostrá la confirmación de importación. Los datos son ejemplos ficticios.',files:[new File([Uint8Array.from(bytes)],name)]}).then((result:any)=>{(window as any).documentTurn=result;(window as any).documentTurnDone=true;});
    },{bytes,name:path.basename(file)});
    await expect(page.locator('#log [data-confirm-tool="import_statement"] [data-ok]')).toBeVisible({timeout:120000});
    expect(await page.evaluate(()=>(window as any).AV.TX.txns.length)).toBe(before);
    await page.evaluate(()=>(window as any).AV.chat.confirm(true));
    // The app's import workflow can also propose category assignments. Drive
    // each real confirmation, approving only that scoped post-import write.
    for(let approvals=0;approvals<10;approvals++){
      await page.waitForFunction(()=>(window as any).documentTurnDone||document.querySelector('#log [data-ok]'),null,{timeout:180000});
      if(await page.evaluate(()=>(window as any).documentTurnDone)) break;
      await expect(page.locator('#log [data-confirm-tool="categorize_movements"] [data-ok]')).toBeVisible();
      expect(await page.evaluate(()=>(window as any).AV.chat.confirm(true))).toBe(true);
    }
    expect(await page.evaluate(()=>(window as any).documentTurnDone)).toBe(true);
    expect(await page.evaluate(()=>(window as any).documentTurn.ok)).toBe(true);
    const rows=await page.evaluate(name=>(window as any).AV.TX.txns.filter((row:any)=>row.acct===name),file.includes('delta')?'0011-2233-4455':file.includes('costa')?'2233-4455':'7788-9900-1122');
    verify(rows,truth.filter(row=>row.source_file===file));
  }
  const rows=await page.evaluate(()=>(window as any).AV.TX.txns);
  expect(rows).toHaveLength(267);
  expect(Math.round(rows.reduce((sum:number,row:any)=>sum+row.amt,0)*100)).toBe(3974573);
  await expect(page.locator('#pulso-netcur')).toHaveText('USD');
  await expect(page.locator('#seg-cur button[data-cur=USD]')).toHaveAttribute('aria-pressed','true');
  await page.screenshot({path:'/tmp/aurora-document-live.png',fullPage:true});
});

test('a wrong sign correction fails reconciliation and cannot be committed',async({page})=>{
  const file=files[0];const bytes=Array.from(fs.readFileSync(path.join(root,file)));
  const result=await page.evaluate(async({bytes,name})=>{
    const sdk=(window as any).AV.sdk;const file=sdk.stage(name,Uint8Array.from(bytes));
    const first=await sdk.tool('import_statement').run({stage:'preview',file_id:file.file_id});
    const altered=await sdk.tool('import_statement').run({stage:'preview',extract_id:first.extract_id,invert:true});
    const before=(window as any).AV.TX.txns.length;
    const commit=await sdk.tool('import_statement').run({stage:'commit',extract_id:first.extract_id});
    return {altered,commit,before,after:(window as any).AV.TX.txns.length};
  },{bytes,name:path.basename(file)});
  expect(result.altered.verdict).toBe('no');expect(result.altered.reconciliation.ok).toBe(false);
  expect(result.commit.ok).toBe(false);expect(result.after).toBe(result.before);
});

test('imported data and original-currency evidence survive encrypted save and reload',async({page})=>{
  const bytes=Array.from(fs.readFileSync(path.join(root,files[1])));
  await page.evaluate(async bytes=>{
    const sdk=(window as any).AV.sdk; const staged=sdk.stage('costa.csv',Uint8Array.from(bytes));
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
    const result=await sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'replace'});
    if(!result.ok) throw new Error(JSON.stringify(result));
  },bytes);
  await page.waitForFunction(()=>localStorage.getItem('av.vault.extract')?.startsWith('av1.'));
  await page.reload();await page.waitForFunction(()=>(window as any).AV?.TX?.loaded && !(window as any).AV.TX.demo);
  verify(await page.evaluate(()=>(window as any).AV.TX.txns),truth.filter(row=>row.source_file===files[1]));
});

test('live Luna categorizes imported rows and presents UI guidance through the chat',async({page})=>{
  test.skip(process.env.AV_LIVE_DOCUMENTS!=='1','Live model requests are explicitly opt-in.');test.setTimeout(150000);
  const bytes=Array.from(fs.readFileSync(path.join(root,files[1])));
  await page.evaluate(async bytes=>{
    const av=(window as any).AV;const staged=av.sdk.stage('costa.csv',Uint8Array.from(bytes));
    const preview=await av.sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
    await av.sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'replace'});
    const {P}=await import(String('/src/app/prefs.js'));P.navigation='auto';P.tourFinish='manual';
    (window as any).categorizeDone=false;
    av.chat.send({text:'Asigná la categoría Suscripciones digitales a los movimientos cuya descripción contiene FIGMA usando categorize_movements. No cambies importes ni fechas. Luego usá present_insight para señalar el gráfico pulso-rings con el mensaje Así se distribuyen los egresos. Ejecutá las herramientas, no sólo una explicación.'}).then((result:any)=>{(window as any).categorizeResult=result;(window as any).categorizeDone=true;});
  },bytes);
  await expect(page.locator('#log [data-ok]')).toBeVisible({timeout:60000});
  await page.evaluate(()=>(window as any).AV.chat.confirm(true));
  await page.waitForFunction(()=>(window as any).categorizeDone,null,{timeout:60000});
  const result=await page.evaluate(()=>(window as any).categorizeResult);
  expect(result.ok).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='categorize_movements' && step.ok)).toBe(true);
  expect(result.steps.some((step:any)=>step.name==='present_insight' && step.ok)).toBe(true);
  const rows=await page.evaluate(()=>(window as any).AV.TX.txns);
  verify(rows,truth.filter(row=>row.source_file===files[1]));
  expect(rows.filter((row:any)=>row.desc.includes('FIGMA')).every((row:any)=>row.cat==='Suscripciones digitales')).toBe(true);
});

test('export preserves cents and exact-row deletion previews before removal',async({page})=>{
  const bytes=Array.from(fs.readFileSync(path.join(root,files[1])));
  await page.evaluate(async bytes=>{
    const sdk=(window as any).AV.sdk;const staged=sdk.stage('costa.csv',Uint8Array.from(bytes));
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:staged.file_id});
    await sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'replace'});
  },bytes);
  const download=page.waitForEvent('download');
  await page.evaluate(()=>(window as any).AV.sdk.tool('export_ledger').run({}));
  const stream=await (await download).createReadStream();const chunks:Buffer[]=[];for await(const chunk of stream!) chunks.push(chunk);
  const text=Buffer.concat(chunks).toString('utf8');
  expect(text.split(/\r?\n/)).toHaveLength(89);expect(text).toContain('"-189.92"');expect(text).toContain('"USD"');
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk; const listed=await sdk.tool('inspect_ledger').run({kind:'rows',limit:1});const id=listed.rows[0].id;
    const preview=await sdk.tool('remove_data').run({scope:'rows',row_ids:[id],preview:true});const before=(window as any).AV.TX.txns.length;
    const removed=await sdk.tool('remove_data').run({scope:'rows',row_ids:[id]});return {preview,before,removed,after:(window as any).AV.TX.txns.length};
  });
  expect(result.preview.ok).toBe(true);expect(result.before).toBe(88);expect(result.removed.ok).toBe(true);expect(result.after).toBe(87);
});
