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
    const result=await page.evaluate(async({text})=>{
      const sdk=(window as any).AV.sdk;const f=sdk.stage('ficticio.csv',new TextEncoder().encode(text));
      const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:f.file_id});
      const commit=await sdk.tool('import_statement').run({stage:'commit',extract_id:preview.extract_id,mode:'replace'});
      return {preview,commit,rows:(window as any).AV.TX.txns.map((r:any)=>({date:[r.date.getFullYear(),String(r.date.getMonth()+1).padStart(2,'0'),String(r.date.getDate()).padStart(2,'0')].join('-'),description:r.desc,amount:r.amt,currency:r.cur}))};
    },{text});
    expect(result.preview.ok,JSON.stringify(result.preview)).toBe(true);expect(result.commit.ok,JSON.stringify(result.commit)).toBe(true);
    expect(result.rows.slice().sort((a:any,b:any)=>a.date.localeCompare(b.date))).toEqual(expected.map(row=>({...row,currency})));
  });
}
test('structured recovery rejects fabricated values and refuses incomplete coverage',async({page})=>{
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;const f=sdk.stage('irregular.csv',new TextEncoder().encode('Fecha,Detalle,Importe,Moneda\n2026-09-01,TOTAL SERVICE,-125.50,UYU\n2026-09-02,Librería ficticia,-40.00,UYU'));
    const row={date:'2026-09-01',description:'TOTAL SERVICE',amount:-125.5,currency:'UYU',source_ids:['s1-r2']};
    const forged=await sdk.tool('import_statement').run({stage:'preview',file_id:f.file_id,records:[{...row,amount:-999}],complete:true});
    const partial=await sdk.tool('import_statement').run({stage:'preview',file_id:f.file_id,records:[row],complete:true});
    const commit=await sdk.tool('import_statement').run({stage:'commit',extract_id:partial.extract_id});
    const exclusion=await sdk.tool('import_statement').run({stage:'preview',file_id:f.file_id,extract_id:partial.extract_id,records:[],exclusions:[{source_ids:['s1-r3'],reason:'total summary'}],complete:true});
    const final=await sdk.tool('import_statement').run({stage:'preview',file_id:f.file_id,extract_id:partial.extract_id,records:[{date:'2026-09-02',description:'Librería ficticia',amount:-40,currency:'UYU',source_ids:['s1-r3']}],complete:true});
    const accepted=await sdk.tool('import_statement').run({stage:'commit',extract_id:final.extract_id,mode:'replace'});
    return {forged,partial,commit,exclusion,final,accepted,rows:(window as any).AV.TX.txns.map((r:any)=>({description:r.desc,amount:r.amt,refs:r.sourceRefs}))};
  });
  expect(result.forged.ok).toBe(false);expect(result.partial.verdict).toBe('no');expect(result.commit.ok).toBe(false);
  expect(result.exclusion.ok).toBe(false);expect(result.final.recovery.complete).toBe(true);expect(result.accepted.ok).toBe(true);
  expect(result.rows.slice().reverse().map((r:any)=>[r.description,r.amount])).toEqual([['TOTAL SERVICE',-125.5],['Librería ficticia',-40]]);
  expect(result.rows.every((r:any)=>r.refs.length===1)).toBe(true);
});
test('yearless credit-card lines use the explicit statement year and preserve small amounts',async({page})=>{
  const result=await page.evaluate(async()=>{
    const sdk=(window as any).AV.sdk;const f=sdk.stage('tarjeta.csv',new TextEncoder().encode('Estado de cuenta 2026\nFecha,Detalle,Importe,Moneda\n01/09,Café ficticio,-1.25,UYU\n02/09,Libro ficticio,-4.59,UYU'));
    const preview=await sdk.tool('import_statement').run({stage:'preview',file_id:f.file_id,records:[{date:'2026-09-01',description:'Café ficticio',amount:-1.25,currency:'UYU',source_ids:['s1-r3']},{date:'2026-09-02',description:'Libro ficticio',amount:-4.59,currency:'UYU',source_ids:['s1-r4']}],complete:true});
    return preview;
  });
  expect(result.ok,JSON.stringify(result)).toBe(true);expect(result.recovery.complete).toBe(true);expect(result.sample.map((r:any)=>r.amount)).toEqual([-1.25,-4.59]);
});

test('manual mapping cannot reinterpret a named balance column as movement amounts',async({page})=>{
  const result=await page.evaluate(async()=>{
    const av=(window as any).AV,before=av.TX.txns.length;
    const file=av.sdk.stage('saldo-ficticio.csv',new TextEncoder().encode('Fecha,Detalle,Importe,Saldo,Moneda\n2026-09-01,Café,-10,1000,UYU\n2026-09-02,Libro,-20,980,UYU'));
    const preview=await av.sdk.tool('import_statement').run({stage:'preview',file_id:file.file_id,mapping:{date:0,desc:1,amount:3,cur:4},header_row:0,start_row:1});
    return {preview,before,after:av.TX.txns.length};
  });
  expect(result.preview.ok).toBe(false);
  expect(result.preview.reason_es).toContain('saldo o cuenta');
  expect(result.after).toBe(result.before);
});
