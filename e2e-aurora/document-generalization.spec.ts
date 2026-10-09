import {expect,test} from '@playwright/test';
import {mockChatGPT} from './chatgpt-fixture';
const APP='http://localhost:4321/index.html';
test.beforeEach(async({page})=>{
  await mockChatGPT(page);await page.goto(APP);await page.waitForFunction(()=>(window as any).AV?.sdk);
  await page.evaluate(()=>(window as any).AV.ready);
});
for(const delimiter of [',',';','\t'])for(const currency of ['UYU','USD','EUR','GBP']){
  test(`250 rows: ${JSON.stringify(delimiter)} delimiter, preamble, quoted punctuation, ${currency}`,async({page})=>{
    const expected=Array.from({length:250},(_,i)=>({date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),description:`Comercio ficticio ${i}, sucursal; oeste`,amount:(i%5? -1:1)*(25001+i*53)/100}));
    const quote=(value:any)=>'"'+String(value).replace(/"/g,'""')+'"';
    const text=['EXTRACTO FICTICIO — cuenta de prueba',`Fecha${delimiter}Descripcion${delimiter}Importe${delimiter}Moneda`,...expected.map(row=>[row.date,row.description,row.amount.toFixed(2),currency].map(quote).join(delimiter))].join('\n');
    const result=await page.evaluate(async({text,currency})=>{
      const sdk=(window as any).AV.sdk;const f=sdk.stage('ficticio.csv',new TextEncoder().encode(text));
      const evidence=await sdk.tool('inspect_ledger').run({file_id:f.file_id,kind:'file',sheet:1,limit:300});
      const candidates=evidence.rows.map((row:any)=>row.movement_candidate).filter(Boolean);
      const receipt=await sdk.tool('import_statement').run({file_id:f.file_id,complete_file:true,
        movements:candidates.map((candidate:any)=>({source:candidate.source,account:'Cuenta de prueba',category:'Compras'}))});
      const rows:any[]=[];let offset=0,next:number|null=null;
      do{
        const part=await sdk.tool('inspect_ledger').run({kind:'rows',currency,contains:'Comercio ficticio',offset,limit:100});
        rows.push(...part.rows);next=part.next;offset=next??0;
      }while(next!==null);
      return {evidence,receipt,rows:rows.map((r:any)=>({date:r.date,description:r.description,amount:r.amount,currency:r.currency}))};
    },{text,currency});
    expect(result.evidence.ok,JSON.stringify(result.evidence)).toBe(true);
    expect(result.receipt,JSON.stringify(result.receipt)).toMatchObject({accepted_count:250,rejected_count:0,complete:true});
    expect(result.rows.slice().sort((a:any,b:any)=>a.date.localeCompare(b.date))).toEqual(expected.map(row=>({...row,currency})));
  });
}
test('source rows override fabricated values and incomplete append leaves exact rows pending',async({page})=>{
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;const f=sdk.stage('irregular.csv',new TextEncoder().encode('Fecha,Detalle,Importe,Moneda\n2026-09-01,Comercio local,-125.50,UYU\n2026-09-02,Librería ficticia,-40.00,UYU'));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:f.file_id,kind:'file',sheet:1,limit:20});
    const sourceRows=evidence.rows.filter((row:any)=>row.movement_candidate);
    const forged=await sdk.tool('import_statement').run({file_id:f.file_id,complete_file:true,movements:[
      {source:sourceRows[0].movement_candidate.source,category:'Servicios',date:'2026-09-01',description:'Comercio local',amount:-999,currency:'UYU',account:'Cuenta QA'}
    ]});
    const invalid=await sdk.tool('import_statement').run({file_id:f.file_id,complete_file:true,movements:[
      {source:{sheet:1,row:99,occurrence:1},account:'Cuenta QA',category:'Servicios'}
    ]});
    const repaired=await sdk.tool('import_statement').run({file_id:f.file_id,complete_file:true,movements:[
      {source:sourceRows[1].movement_candidate.source,account:'Cuenta QA',category:'Librería'}
    ]});
    const all=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'',limit:20});
    return {evidence,forged,invalid,repaired,rows:all.rows.map((r:any)=>({description:r.description,amount:r.amount,refs:r.sourceRefs})),before:0,after:(window as any).AV.TX.txns.length};
  });
  expect(result.evidence.rows.filter((row:any)=>row.movement_candidate)).toHaveLength(2);
  expect(result.forged).toMatchObject({accepted_count:1,complete:false});
  expect(result.invalid).toMatchObject({rejected_count:1,complete:false});
  expect(result.invalid.rejected[0].reason).toContain('fuera de la fuente');
  expect(result.repaired).toMatchObject({accepted_count:1,rejected_count:0,complete:true});
  expect(result.rows.map((r:any)=>[r.description,r.amount]).sort()).toEqual([['Comercio local',-125.5],['Librería ficticia',-40]].sort());
  expect(result.rows.every((r:any)=>r.refs.length===1&&r.refs[0].file_id)).toBe(true);
});
test('yearless credit-card lines use the explicit statement year and preserve small amounts',async({page})=>{
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;const f=sdk.stage('tarjeta.csv',new TextEncoder().encode('Estado de cuenta 2026\nFecha,Detalle,Importe,Moneda\n01/09,Café ficticio,-1.25,UYU\n02/09,Libro ficticio,-4.59,UYU'));
    const evidence=await sdk.tool('inspect_ledger').run({file_id:f.file_id,kind:'file',sheet:1,limit:20});
    const movements=evidence.rows.filter((row:any)=>row.movement_candidate).map((row:any)=>({source:row.movement_candidate.source,account:'Cuenta QA',category:'Compras'}));
    const receipt=await sdk.tool('import_statement').run({file_id:f.file_id,movements,complete_file:true});
    const rows=await sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'ficticio',limit:20});
    return {evidence,receipt,rows:rows.rows};
  });
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.evidence.rows.map((row:any)=>row.movement_candidate.date)).toEqual(['2026-09-01','2026-09-02']);
  expect(result.rows.map((r:any)=>r.amount)).toEqual([-1.25,-4.59]);
});

test('manual mapping cannot reinterpret a named balance column as movement amounts',async({page})=>{
  const result=await page.evaluate(async()=>{
    const av=(window as any).AV,before=av.TX.txns.length;
    const file=av.sdk.stage('saldo-ficticio.csv',new TextEncoder().encode('Fecha,Detalle,Importe,Saldo,Moneda\n2026-09-01,Café,-10,1000,UYU\n2026-09-02,Libro,-20,980,UYU'));
    const evidence=await av.sdk.tool('inspect_ledger').run({file_id:file.file_id,kind:'file',sheet:1,limit:20});
    const receipt=await av.sdk.tool('import_statement').run({file_id:file.file_id,complete_file:true,movements:
      evidence.rows.filter((row:any)=>row.movement_candidate).map((row:any)=>({source:row.movement_candidate.source,account:'Cuenta QA',category:'Hogar',amount:row.rawCells[3]}))});
    const rows=await av.sdk.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'Café',limit:20});
    return {evidence,receipt,before,after:av.TX.txns.length,rows:rows.rows};
  });
  expect(result.evidence.rows.map((row:any)=>row.movement_candidate.amount)).toEqual([-10,-20]);
  expect(result.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  expect(result.rows.map((row:any)=>row.amount)).toEqual([-10]);
  expect(result.after).toBe(result.before+2);
});
