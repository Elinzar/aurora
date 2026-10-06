import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT, responseCall, responseText, streamResponse } from './chatgpt-fixture';

const APP='http://localhost:4321/index.html';

async function boot(page:Page){
  await mockChatGPT(page,false);
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.sdk);
  await page.evaluate(async()=>{
    await (window as any).AV.ready;
    await (window as any).AV.sdk.clearProfileMemory();
  });
}

test('client memory is searchable, injected into agent context, encrypted at rest, and manageable',async({page})=>{
  await boot(page);
  const first=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const saved=await sdk.tool('manage_memory').run({
      action:'save',type:'statement_format',title:'BROU · movimientos',
      content:'CSV con fecha ISO; débito y crédito separados; saldo no es importe.',
      confidence:'high',basis:'verified_document',evidence_count:1
    });
    return {saved,sealed:localStorage.getItem('av.vault.agent-memory')};
  });
  expect(first.saved).toMatchObject({ok:true,saved:true,persisted:true,updated:false});
  expect(first.sealed).toMatch(/^av1\./);
  expect(first.sealed).not.toContain('BROU · movimientos');

  await page.reload();
  await page.waitForFunction(()=>(window as any).AV?.sdk);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    await (window as any).AV.ready;
    const loaded=await sdk.loadProfileMemory(true);
    const matches=await sdk.tool('manage_memory').run({action:'search',type:'statement_format',query:'BROU débito'});
    const context=sdk.context();
    const updated=await sdk.tool('manage_memory').run({
      action:'save',type:'statement_format',title:'BROU · movimientos',
      content:'CSV con fecha ISO y cargos/créditos separados; revisar el saldo final aparte.',
      confidence:'high',basis:'verified_document',evidence_count:2
    });
    const list=await sdk.tool('manage_memory').run({action:'list'});
    const writes={save:sdk.tool('manage_memory').write({action:'save'}),forget:sdk.tool('manage_memory').write({action:'forget'}),clear:sdk.tool('manage_memory').write({action:'clear'})};
    const cleared=await sdk.tool('manage_memory').run({action:'clear'});
    return {loaded,matches,context,updated,list,writes,cleared,after:localStorage.getItem('av.vault.agent-memory')};
  });

  expect(result.loaded.ok).toBe(true);
  expect(result.matches.items).toHaveLength(1);
  expect(result.matches.items[0].evidenceCount).toBe(1);
  expect(result.context).toContain('MEMORIA DURADERA DEL CLIENTE');
  expect(result.context).toContain('BROU · movimientos');
  expect(result.updated).toMatchObject({ok:true,saved:true,persisted:true,updated:true});
  expect(result.list.count).toBe(1);
  expect(result.list.items[0].evidenceCount).toBe(2);
  expect(result.writes).toEqual({save:false,forget:true,clear:true});
  expect(result.cleared).toMatchObject({ok:true,cleared:true});
  expect(result.after).toBeNull();
});

test('memory learns a batch in one manage_memory call and rejects invalid batches atomically',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const learned=await sdk.tool('manage_memory').run({action:'save',items:[
      {type:'preference',title:'Agrupación de categorías',content:'Agrupar los gastos cotidianos por rubro.',basis:'client_stated',confidence:'high',evidence_count:1},
      {type:'statement_format',title:'BROU · cuenta',content:'Identificar la cuenta por su cabecera; débito y crédito están separados.',basis:'verified_document',confidence:'high',evidence_count:1}
    ]});
    const before=(await sdk.tool('manage_memory').run({action:'list'})).items;
    const rejected=await sdk.tool('manage_memory').run({action:'save',items:[
      {type:'preference',title:'No debe quedar guardada',content:'La validación del lote debe ser atómica.',basis:'client_stated',confidence:'high',evidence_count:1},
      {type:'statement_format',title:'Formato no validado',content:'El perfil todavía no tiene una importación validada.',basis:'client_stated',confidence:'medium',evidence_count:1}
    ]});
    const after=(await sdk.tool('manage_memory').run({action:'list'})).items;
    return {learned,before,rejected,after,context:sdk.context()};
  });
  expect(result.learned).toMatchObject({ok:true,persisted:true,saved:true,savedCount:2});
  expect(result.before).toHaveLength(2);
  expect(result.rejected).toMatchObject({ok:false,item_index:1});
  expect(result.after).toHaveLength(2);
  expect(result.after.some((item:any)=>item.title==='No debe quedar guardada')).toBe(false);
  expect(result.context).toContain('una sola búsqueda manage_memory action search por tarea o tanda de archivos');
  expect(result.context).toContain('hasta 32 items');
  expect(result.context).toContain('Si la persona pide explícitamente ignorar la memoria');
});

test('agent requests include remembered context and the model can search it through the real tool loop',async({page})=>{
  await boot(page);
  const requests:any[]=[];
  let n=0;
  await page.route('**/api/openai/responses',async route=>{
    requests.push(route.request().postDataJSON());
    const response=n++===0
      ? responseCall('manage_memory',{action:'search',query:'categorías preferidas'})
      : n===2
        ? responseCall('manage_memory',{action:'save',items:[{type:'preference',title:'Agrupación de restaurantes',content:'Agrupar restaurantes juntos.',confidence:'high',basis:'client_stated',evidence_count:1}]})
        : responseText('Voy a usar tus preferencias de categorías guardadas.');
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    await sdk.saveProfileMemory({type:'preference',title:'Categorías preferidas',content:'Agrupar restaurantes juntos.',confidence:'high',basis:'client_stated',evidenceCount:1});
    sdk.configure({provider:'chatgpt',model:'fixture-model'});
    const result=await sdk.ask('Analizá mis gastos',{
      session:{access_token:'fixture-access-token'},
      confirm:async()=>true
    });
    return {...result,learned:(await sdk.listProfileMemory()).items};
  });
  expect(result.ok).toBe(true);
  expect(result.text).toContain('preferencias');
  expect(requests).toHaveLength(3);
  expect(requests[0].instructions).toContain('MEMORIA DURADERA DEL CLIENTE');
  expect(requests[0].instructions).toContain('Agrupar restaurantes juntos.');
  expect(requests[0].tools[0].tools.some((tool:any)=>tool.name==='manage_memory')).toBe(true);
  expect(result.learned.some((item:any)=>item.title==='Agrupación de restaurantes')).toBe(true);
});

test('memory storage redacts exact currency amounts and long account-like numbers',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const tooSoon=await sdk.saveProfileMemory({type:'financial_pattern',title:'Patrón sin evidencia',content:'Parece repetirse.',confidence:'low',basis:'repeated_observation',evidenceCount:2,periodsObserved:1});
    const unverified=await sdk.saveProfileMemory({type:'statement_format',title:'Formato sin documento',content:'Usa fecha ISO.',confidence:'medium',basis:'client_stated',evidenceCount:1});
    await sdk.saveProfileMemory({type:'financial_pattern',title:'Frecuencia de gasto 12345678',content:'UYU 1.234,56 repetido y cuenta 12345678.',confidence:'medium',basis:'repeated_observation',evidenceCount:3,periodsObserved:2});
    return {tooSoon,unverified,saved:(await sdk.listProfileMemory()).items[0]};
  });
  const saved=result.saved;
  expect(result.tooSoon.ok).toBe(false);
  expect(result.unverified.ok).toBe(false);
  expect(saved.title).not.toContain('12345678');
  expect(saved.content).not.toContain('1.234,56');
  expect(saved.content).not.toContain('12345678');
  expect(saved.content).toContain('[importe omitido]');
  expect(saved.content).toContain('[número omitido]');
});
