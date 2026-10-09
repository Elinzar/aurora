import { expect, test } from '@playwright/test';
import { mockChatGPT, responseCall, responseText, streamResponse } from './chatgpt-fixture';

const APP='http://localhost:4321/index.html';

async function boot(page:any){
  await mockChatGPT(page);
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.sdk);
  await page.evaluate(()=> (window as any).AV.ready);
}

test('custom period, currency, and Registro rows stay synchronized',async({page})=>{
  await boot(page);
  await expect.poll(()=>page.evaluate(()=>(window as any).AV.TX.rangePreset)).toBe('150');
  await expect(page.locator('#seg-period button[data-days="150"]')).toHaveAttribute('aria-pressed','true');
  const bounds=await page.evaluate(()=>{
    const rows=(window as any).AV.TX.txns;
    const fmt=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
    const dates=rows.map((row:any)=>row.date);
    return {from:fmt(new Date(Math.min(...dates.map((d:Date)=>d.getTime())))),to:fmt(new Date(Math.max(...dates.map((d:Date)=>d.getTime()))))};
  });
  await page.locator('#btn-period-custom').click();
  await page.locator('#period-from').fill(bounds.from);
  await page.locator('#period-to').fill(bounds.to);
  await page.getByRole('button',{name:'Aplicar período'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).AV.TX.rangePreset)).toBe('custom');
  await page.locator('.rail__btn[data-nav="registro"]').click();
  await expect(page.locator('#reg-rows .tx__v').first()).toHaveText(/^(UYU|USD)\s/);

  const currencies=await page.evaluate(()=>(window as any).AV.TX.currencies);
  const other=currencies.find((cur:string)=>cur!=='UYU');
  if(other){
    await page.locator('#seg-cur button[data-cur="' + other + '"]').click();
    await expect(page.locator('#reg-density-label')).toContainText(other);
    await expect(page.locator('#reg-rows .tx__v').first()).toHaveText(new RegExp('^'+other+'\\s'));
  }
});

test('three-year selection expands Registro density and a brush starting at its first bucket stays narrow',async({page})=>{
  await boot(page);
  await page.locator('#btn-period-custom').click();
  await page.locator('[data-period-preset="1095"]').click();
  await expect.poll(()=>page.evaluate(()=>(window as any).AV.TX.days)).toBe(1095);
  await expect(page.locator('#period-dialog')).not.toBeVisible();
  await page.locator('.rail__btn[data-nav="registro"]').click();
  await expect(page.locator('#reg-density-label')).toContainText('semana');

  const canvas=page.locator('#stage-dens');
  const box=(await canvas.boundingBox())!;
  const count=await page.evaluate(()=>(window as any).AV.DENS.count);
  const step=box.width/count;
  const y=box.y+box.height/2;
  await page.mouse.move(box.x+step*.5,y);
  await page.mouse.down();
  await page.mouse.move(box.x+step*4.5,y,{steps:5});
  await page.mouse.up();
  const selected=await page.evaluate(()=>{
    const av=(window as any).AV;
    return {from:av.DENS.from,to:av.DENS.to,fromDate:av.FILT.fromDate?.toISOString(),toDate:av.FILT.toDate?.toISOString()};
  });
  expect(selected.from).toBe(0);
  expect(selected.to).toBeGreaterThanOrEqual(3);
  expect(selected.fromDate).toBeTruthy();
  expect(selected.toDate).toBeTruthy();
  await expect(page.locator('#reg-rangehint')).toContainText('→');
});

test('each quick audit period applies immediately and closes its modal',async({page})=>{
  await boot(page);
  const choices=[
    {preset:'365',label:'1 año',check:(s:any)=>s.rangePreset==='365'&&s.days===365},
    {preset:'1095',label:'3 años',check:(s:any)=>s.rangePreset==='1095'&&s.days===1095},
    {preset:'all',label:'Todo el historial',check:(s:any)=>s.rangePreset==='all'&&!!s.range&&s.range.from<=s.range.to}
  ];
  for(const choice of choices){
    await page.locator('#btn-period-custom').click();
    await expect(page.locator('#period-dialog')).toBeVisible();
    await page.locator('[data-period-preset="'+choice.preset+'"]').click();
    await expect.poll(async()=>choice.check(await page.evaluate(()=>{
      const tx=(window as any).AV.TX;
      return {rangePreset:tx.rangePreset,days:tx.days,range:tx.range&&{
        from:tx.range.from.toISOString(),to:tx.range.to.toISOString()
      }};
    }))).toBe(true);
    await expect(page.locator('#period-dialog')).not.toBeVisible();
  }
});

test('clicking the composer frame focuses text input and same-view data refresh does not replay page entry',async({page})=>{
  await boot(page);
  await page.locator('#ask-box').click({position:{x:12,y:12}});
  await expect(page.locator('#ask-in')).toBeFocused();
  const state=await page.evaluate(()=>{
    const av=(window as any).AV;
    const view=document.getElementById('view-pulso')!;
    av.go(av.TX.view,{from:'ledger-update'});
    return {enter:view.getAttribute('data-enter')};
  });
  expect(state.enter).toBeNull();
});

test('the concentration ring stays selected while the pointer crosses a gap',async({page})=>{
  await boot(page);
  await page.locator('.rail__btn[data-nav="pulso"]').click();
  const canvas=page.locator('#stage-rings');
  await canvas.scrollIntoViewIfNeeded();
  await expect.poll(()=>page.evaluate(()=>(window as any).AV.ringGeom({width:document.querySelector('#stage-rings')!.getBoundingClientRect().width,height:document.querySelector('#stage-rings')!.getBoundingClientRect().height}).R)).toBeGreaterThan(30);
  const points=await page.evaluate(()=>{
    const av=(window as any).AV;
    const canvas=document.querySelector('#stage-rings')!;
    const rect=canvas.getBoundingClientRect();
    const g=av.ringGeom({width:rect.width,height:rect.height});
    return {ring:{x:rect.left+g.cx+g.R,y:rect.top+g.cy},gap:{x:rect.left+g.cx+g.R-g.step/2,y:rect.top+g.cy}};
  });
  await page.mouse.move(points.ring.x,points.ring.y);
  const selected=await page.locator('#rings-core').innerText();
  await page.mouse.move(points.gap.x,points.gap.y);
  await expect.poll(()=>page.locator('#rings-core').innerText()).toBe(selected);
});

test('memory saving has a live status and a dedicated animated confirmation',async({page})=>{
  await mockChatGPT(page);
  const calls=[
    streamResponse(responseCall('manage_memory',{action:'save',type:'preference',title:'Preferencia de prueba',description:'Prefiere conservar la moneda original.',content:'Mantener la moneda original.',confidence:'high',basis:'client_stated',evidence_count:1})),
    streamResponse(responseText('Listo, lo voy a recordar.'))
  ];
  await page.route('**/api/openai/responses',async route=>route.fulfill({status:200,contentType:'text/event-stream',body:calls.shift()||streamResponse(responseText('Listo.'))}));
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.sdk);
  await page.evaluate(async()=>{
    const tool=(window as any).AV.sdk.tool('manage_memory');
    const run=tool.run;
    tool.run=async(args:any)=>{
      (window as any).memoryActionStarted=true;
      await new Promise<void>(resolve=>{(window as any).releaseMemoryAction=resolve;});
      return run(args);
    };
  });
  await page.fill('#ask-in','Recordá mi preferencia.');
  await page.locator('#ask button[type="submit"]').click();
  const label=page.locator('.msg--thinking .thinking-label');
  await expect(label).toHaveText('Memorizando tu pedido');
  await expect(label).toHaveClass(/thinking-label--memory/);
  await expect.poll(()=>label.evaluate(el=>getComputedStyle(el).animationName)).toContain('memory-pulse');
  await expect(page.locator('#agent-state')).toHaveText('Memorizando tu pedido');
  await page.evaluate(()=>(window as any).releaseMemoryAction());
  await expect(page.locator('.msg--a .msg__b').filter({hasText:'Listo, lo voy a recordar.'})).toBeVisible();
  const saved=page.locator('.msg--memory-saved');
  await expect(saved).toBeVisible();
  await expect(saved.locator('.memory-saved__title')).toHaveText(/Memoria (guardada|disponible en esta sesión)/);
  await expect(saved.locator('.memory-saved__detail')).toContainText('Guardé en memoria: Prefiere conservar la moneda original.');
  await expect.poll(()=>saved.evaluate(el=>getComputedStyle(el).animationName)).toContain('memory-saved-enter');
});

test('completed tool progress moves on while the agent prepares its answer',async({page})=>{
  await mockChatGPT(page);
  const calls=[streamResponse(responseCall('inspect_ledger',{kind:'overview'}))];
  let releaseFinal:(()=>void)|null=null;
  let reportFinal!:()=>void;
  const finalStarted=new Promise<void>(resolve=>{reportFinal=resolve;});
  await page.route('**/api/openai/responses',async route=>{
    const body=calls.shift();
    if(body) return route.fulfill({status:200,contentType:'text/event-stream',body});
    await new Promise<void>(resolve=>{releaseFinal=resolve;reportFinal();});
    return route.fulfill({status:200,contentType:'text/event-stream',body:streamResponse(responseText('Ya revisé tus finanzas.'))});
  });
  await page.goto(APP);
  await page.waitForFunction(()=>(window as any).AV?.sdk);
  await page.evaluate(async()=>{
    const tool=(window as any).AV.sdk.tool('inspect_ledger');
    const run=tool.run;
    tool.run=async(args:any)=>{
      await new Promise<void>(resolve=>{(window as any).releaseLedgerAction=resolve;});
      return run(args);
    };
  });
  await page.fill('#ask-in','Revisá mis finanzas.');
  await page.locator('#ask button[type="submit"]').click();
  const label=page.locator('.msg--thinking .thinking-label');
  await expect(label).toHaveText('Analizando tus finanzas');
  await page.evaluate(()=>(window as any).releaseLedgerAction());
  await finalStarted;
  await expect(label).toHaveText('Integrando los resultados');
  await expect(page.locator('.msg--thinking')).toHaveClass(/msg--action-complete/);
  await expect(page.locator('.msg--thinking .thinking-dots')).toBeVisible();
  releaseFinal?.();
  await expect(page.locator('.msg--a .msg__b').filter({hasText:'Ya revisé tus finanzas.'})).toBeVisible();
});
