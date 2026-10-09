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

test('client memory is searchable, its index is injected into agent context, encrypted at rest, and manageable',async({page})=>{
  await boot(page);
  const first=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const saved=await sdk.tool('manage_memory').run({
      action:'save',type:'statement_format',title:'BROU · movimientos',
      description:'BROU separa débitos y créditos; el saldo va aparte.',
      content:'CSV con fecha ISO; débito y crédito separados; saldo no es importe.',
      confidence:'high',basis:'verified_document',evidence_count:1
    });
    const tool=sdk.tool('manage_memory');
    return {saved,sealed:localStorage.getItem('av.vault.agent-memory'),descriptionField:!!tool.params.properties.description,itemIdField:!!tool.params.properties.items.items.properties.id,batchLimit:tool.params.properties.items.maxItems??null,toolDesc:tool.desc};
  });
  expect(first.saved).toMatchObject({ok:true,saved:true,persisted:true,updated:false});
  expect(first.saved.items[0].description).toBe('BROU separa débitos y créditos; el saldo va aparte.');
  expect(first.descriptionField).toBe(true);
  expect(first.itemIdField).toBe(true);
  expect(first.batchLimit).toBeNull();
  expect(first.toolDesc).toContain('máximo 128 caracteres');
  expect(first.toolDesc).toContain('sigue disponible después de cada resultado');
  expect(first.sealed).toMatch(/^av1\./);
  expect(first.sealed).not.toContain('BROU · movimientos');

  await page.reload();
  await page.waitForFunction(()=>(window as any).AV?.sdk);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    await (window as any).AV.ready;
    const loaded=await sdk.loadProfileMemory(true);
    const matches=await sdk.tool('manage_memory').run({action:'search',type:'statement_format',query:'BROU débito'});
    const descriptionMatch=await sdk.tool('manage_memory').run({action:'search',type:'statement_format',query:'saldo aparte'});
    const context=sdk.context();
    const longContent='# BROU · formato de cuenta\n\nColumnas de débito y crédito independientes.\n\n'+'Contexto del formato. '.repeat(120).trimEnd()+'\n\nmarcafinalrecuperable';
    const longDescription='BROU separa débitos y créditos y distingue el saldo final; '.repeat(4);
    const updated=await sdk.tool('manage_memory').run({
      action:'save',id:matches.items[0].id,type:'statement_format',title:'BROU · movimientos revisados',
      description:longDescription,content:longContent,
      confidence:'high',basis:'verified_document',evidence_count:2
    });
    const longSearch=await sdk.tool('manage_memory').run({action:'search',type:'statement_format',query:'marcafinalrecuperable'});
    const list=await sdk.tool('manage_memory').run({action:'list'});
    const writes={save:sdk.tool('manage_memory').write({action:'save'}),forget:sdk.tool('manage_memory').write({action:'forget'}),clear:sdk.tool('manage_memory').write({action:'clear'})};
    const cleared=await sdk.tool('manage_memory').run({action:'clear'});
    return {loaded,matches,descriptionMatch,context,updated,longSearch,longContent,longDescription,list,writes,cleared,after:localStorage.getItem('av.vault.agent-memory')};
  });

  expect(result.loaded.ok).toBe(true);
  expect(result.matches.items).toHaveLength(1);
  expect(result.matches.items[0].evidenceCount).toBe(1);
  expect(result.descriptionMatch.items).toHaveLength(1);
  expect(result.context).toContain('MEMORIA DURADERA DEL CLIENTE');
  expect(result.context).toContain('BROU · movimientos');
  expect(result.context).toContain('BROU separa débitos y créditos; el saldo va aparte.');
  expect(result.context).not.toContain('CSV con fecha ISO; débito y crédito separados; saldo no es importe.');
  expect(result.updated).toMatchObject({ok:true,saved:true,persisted:true,updated:true});
  expect(result.updated.id).toBe(result.matches.items[0].id);
  expect(result.updated.items[0].title).toBe('BROU · movimientos revisados');
  expect(result.longSearch.items).toHaveLength(1);
  expect(result.longSearch.items[0].content).toBe(result.longContent);
  expect(result.longSearch.items[0].content).toContain('\n\n');
  expect(result.longSearch.items[0].content.endsWith('marcafinalrecuperable')).toBe(true);
  expect(result.longSearch.items[0].content.length).toBeGreaterThan(900);
  expect(result.list.count).toBe(1);
  expect(result.list.items[0].evidenceCount).toBe(2);
  expect(result.list.items[0].id).toBe(result.matches.items[0].id);
  expect(result.list.items[0].title).toBe('BROU · movimientos revisados');
  expect(result.list.items[0].description).toBe(result.longDescription.slice(0,128));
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
  expect(result.context).toContain('índice completo con tipo, título y descripción/resumen');
  expect(result.context).toContain('No tenés que buscar por rutina');
  expect(result.context).not.toContain('una sola búsqueda manage_memory action search por tarea o tanda de archivos');
  expect(result.context).toContain('no tiene un cupo específico de memoria por tarea');
  expect(result.context).toContain('Si la persona pide ignorar la memoria');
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
      ? responseCall('manage_memory',{action:'save',items:[{type:'preference',title:'Agrupación de restaurantes',description:'Prefiere agrupar los restaurantes juntos.',content:'Agrupar restaurantes juntos.',confidence:'high',basis:'client_stated',evidence_count:1}]})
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
  expect(requests[0].instructions).toContain('Categorías preferidas');
  expect(requests[0].instructions).not.toContain('Agrupar restaurantes juntos.');
  expect(requests[0].tools[0].tools.some((tool:any)=>tool.name==='manage_memory')).toBe(true);
  expect(result.learned.some((item:any)=>item.title==='Agrupación de restaurantes')).toBe(true);
});

test('agent can answer without searching memory when no indexed preference applies',async({page})=>{
  await boot(page);
  const requests:any[]=[];
  await page.route('**/api/openai/responses',async route=>{
    requests.push(route.request().postDataJSON());
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('La moneda seleccionada es UYU.'))});
  });
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    await sdk.saveProfileMemory({type:'preference',title:'Agrupación de restaurantes',description:'Prefiere ver los restaurantes agrupados.',content:'Agrupar restaurantes juntos.',confidence:'high',basis:'client_stated',evidenceCount:1});
    sdk.configure({provider:'chatgpt',model:'fixture-model'});
    return await sdk.ask('¿Qué moneda está seleccionada?',{
      session:{access_token:'fixture-access-token'},confirm:async()=>true
    });
  });
  expect(result.ok).toBe(true);
  expect(requests).toHaveLength(1);
  expect(requests[0].instructions).toContain('Agrupación de restaurantes');
  expect(requests[0].instructions).not.toContain('Agrupar restaurantes juntos.');
  expect(requests[0].instructions).toContain('No tenés que buscar por rutina');
  const memoryTool=requests[0].tools[0].tools.find((tool:any)=>tool.name==='manage_memory');
  expect(memoryTool.parameters.properties.action.enum).toContain('search');
});

test('agent can make successive memory searches in the same turn',async({page})=>{
  await boot(page);
  const requests:any[]=[];
  let n=0;
  await page.route('**/api/openai/responses',async route=>{
    requests.push(route.request().postDataJSON());
    const response=n++<3
      ? responseCall('manage_memory',{action:'search',query:`preferencias ${n}`})
      : responseText('Ya revisé la memoria y continué con el libro.');
    await route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(response)});
  });
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const memoryTool=sdk.tool('manage_memory');
    const run=memoryTool.run;
    let searches=0;
    memoryTool.run=async(args:any)=>{if(args.action==='search')searches++;return run(args);};
    sdk.configure({provider:'chatgpt',model:'fixture-model'});
    const answer=await sdk.ask('Revisá el libro y analizá mis gastos.',{
      session:{access_token:'fixture-access-token'},confirm:async()=>true
    });
    return {answer,searches};
  });
  expect(result.answer.ok).toBe(true);
  expect(result.answer.text).toContain('continué con el libro');
  expect(result.searches).toBe(3);
  expect(requests).toHaveLength(4);
  for(const request of requests){
    const memoryTool=request.tools[0].tools.find((tool:any)=>tool.name==='manage_memory');
    expect(memoryTool.parameters.properties.action.enum).toContain('search');
  }
  expect(result.answer.steps.filter((step:any)=>step.name==='manage_memory'&&step.skipped)).toHaveLength(0);
});

test('memory index, item count, content, search results, and save batches have no small app cap',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const items=Array.from({length:150},(_,index)=>({
      type:'preference',title:`Tema guardado ${String(index).padStart(3,'0')}`,
      description:`resumen-tema-compartido ${'detalle concreto para reconocer este recuerdo '.repeat(4)} ${index}`,
      content:`Contexto persistente y cómo aplicar esta nota. ${'detalle adicional reutilizable '.repeat(120)} marca_final_${index}`,
      basis:'client_stated',confidence:'high',evidence_count:1
    }));
    const saved=await sdk.tool('manage_memory').run({action:'save',items});
    const listed=await sdk.tool('manage_memory').run({action:'list'});
    const matches=await sdk.tool('manage_memory').run({action:'search',query:'resumen-tema-compartido'});
    const fullNote=await sdk.tool('manage_memory').run({action:'search',query:'marca_final_149'});
    const agentContext=sdk.context();
    const indexStart=agentContext.indexOf('<memoria_cliente>')+'<memoria_cliente>'.length;
    const indexEnd=agentContext.indexOf('</memoria_cliente>',indexStart);
    const index=agentContext.slice(indexStart,indexEnd);
    return {savedCount:saved.savedCount,listCount:listed.count,matchCount:matches.count,indexLength:index.length,
      hasLast:index.includes('Tema guardado 149'),descriptionLength:listed.items[0].description.length,
      fullNoteLength:fullNote.items[0]?.content.length,fullNoteEnds:fullNote.items[0]?.content.endsWith('marca_final_149')};
  });
  expect(result.savedCount).toBe(150);
  expect(result.listCount).toBe(150);
  expect(result.matchCount).toBe(150);
  expect(result.indexLength).toBeGreaterThan(25_000);
  expect(result.hasLast).toBe(true);
  expect(result.descriptionLength).toBe(128);
  expect(result.fullNoteLength).toBeGreaterThan(900);
  expect(result.fullNoteEnds).toBe(true);
});

test('a stopped attachment turn stays in the conversation for a safe follow-up',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    sdk.configure({provider:'chatgpt',model:'fixture-model'});
    let notifyStarted!:()=>void;
    const started=new Promise<void>(resolve=>{notifyStarted=resolve;});
    const pending=sdk.ask('La persona envió archivos financieros sin texto. Leelos completos y cargá sus movimientos. [archivo: extracto.pdf; file_id: file-123]',{
      displayText:'Leé el archivo adjunto.\nAdjuntos: extracto.pdf',
      session:{access_token:'fixture-access-token'},
      fetchImpl:(_url:any,init:any)=>new Promise((_resolve,reject)=>{
        init.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});
        notifyStarted();
      })
    });
    await started;
    sdk.stop();
    const stopped=await pending;
    const interrupted=sdk.memory();
    sdk.restore(interrupted);
    return {stopped,history:sdk.memory(),context:sdk.context()};
  });
  expect(result.stopped).toMatchObject({ok:false,reason:'stopped'});
  expect(result.history).toHaveLength(2);
  expect(result.history[0].content).toContain('file_id: file-123');
  expect(result.history[0].displayContent).toBe('Leé el archivo adjunto.\nAdjuntos: extracto.pdf');
  expect(result.history[1].content).toContain('La respuesta se interrumpió');
  expect(result.context).toContain('Antes de decir que no había archivos o que no se cargó nada');
});

test('memory storage redacts exact currency amounts and long account-like numbers',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;
    const tooSoon=await sdk.saveProfileMemory({type:'financial_pattern',title:'Patrón sin evidencia',content:'Parece repetirse.',confidence:'low',basis:'repeated_observation',evidenceCount:2,periodsObserved:1});
    const unverified=await sdk.saveProfileMemory({type:'statement_format',title:'Formato sin documento',content:'Usa fecha ISO.',confidence:'medium',basis:'client_stated',evidenceCount:1});
    await sdk.saveProfileMemory({type:'financial_pattern',title:'Frecuencia de gasto 12345678',description:'Se repitió un gasto de UYU 1.234,56 en cuenta 12345678.',content:'UYU 1.234,56 repetido y cuenta 12345678.',confidence:'medium',basis:'repeated_observation',evidenceCount:3,periodsObserved:2});
    await sdk.saveProfileMemory({type:'preference',title:'Preferencia sin resumen',content:'Mantener la moneda original.',confidence:'high',basis:'client_stated'});
    const items=(await sdk.listProfileMemory()).items;
    return {tooSoon,unverified,saved:items.find((item:any)=>item.type==='financial_pattern'),fallback:items.find((item:any)=>item.title==='Preferencia sin resumen')};
  });
  const saved=result.saved;
  expect(result.tooSoon.ok).toBe(false);
  expect(result.unverified.ok).toBe(false);
  expect(saved.title).not.toContain('12345678');
  expect(saved.description).not.toContain('1.234,56');
  expect(saved.description).not.toContain('12345678');
  expect(saved.description).toContain('[importe omitido]');
  expect(saved.description).toContain('[número omitido]');
  expect(result.fallback.description).toBe('Preferencia sin resumen');
  expect(saved.content).not.toContain('1.234,56');
  expect(saved.content).not.toContain('12345678');
  expect(saved.content).toContain('[importe omitido]');
  expect(saved.content).toContain('[número omitido]');
});
