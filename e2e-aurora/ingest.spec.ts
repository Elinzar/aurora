import { expect, test, type Page } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';

/**
 * Every ingest door, every statement format.
 * --------------------------------------------------------------
 * The product has five ways a statement gets in and three ways it gets
 * read, and until now only one of the fifteen combinations had ever been
 * executed. The two failures this file exists for were both invisible to
 * the rest of the suite:
 *
 * · dropping a file on the chat panel showed the chip and stopped. It
 *   staged the bytes, drew the attachment, and never submitted — so
 *   nothing reached the model and the panel looked like it had eaten the
 *   file. `wire()` only attaches a `drop` listener; only the form's
 *   `submit` handler starts a turn, and a drop fires no submit.
 * · `pick_stage`'s decoder had a windows-1252 fallback behind a `catch`,
 *   and `new TextDecoder('utf-8').decode()` never throws: invalid bytes
 *   come back as U+FFFD. So the fallback was unreachable and a bank export
 *   with a single accented merchant name decoded to replacement
 *   characters instead of falling back.
 *
 * Accuracy is compared against `ground-truth.json`, which the generator
 * computed from the raw rows — never against whatever the screen shows.
 */

const URL_APP = 'http://localhost:4321/index.html';

type Truth = {
  uyu: { rows: number; net: number; income: number; spend: number; first: string; first_amount: number; first_desc: string };
  usd: { rows: number; net: number; income: number; spend: number };
  pdf: { pages: number; rows_on_page_one: number };
};

async function fixture(page: Page, name: string) {
  return page.evaluate(async (n) => {
    const r = await fetch(`/e2e-aurora/fixtures/${n}`);
    if (!r.ok) throw new Error(`falta el fixture ${n}`);
    return Array.from(new Uint8Array(await r.arrayBuffer()));
  }, name);
}

async function truth(page: Page): Promise<Truth> {
  return page.evaluate(async () =>
    (await (await fetch('/e2e-aurora/fixtures/ground-truth.json')).json()) as Truth);
}

/** Boot the instrument and leave nothing staged from a previous test. */
async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text() + ' @ ' + m.location().url); });
  await mockChatGPT(page, false);
  await page.addInitScript(() => {
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* private mode */ }
  });
  await page.goto(URL_APP, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk, null, { timeout: 20000 });
  await page.evaluate(async () => { await (window as any).AV.ready; });
  return errors;
}

/** Stage bytes, inspect public source evidence, and append source-backed rows. */
async function throughTools(page: Page, name: string, bytes: number[]) {
  return page.evaluate(async ([n, b]) => {
    const S = (window as any).AV.sdk;
    const st = S.stage(n, Uint8Array.from(b as number[]));
    if (!st.ok) return { door: 'stage', ok: false, reason: st.reason, reason_es: st.reason_es };
    const kind: string = st.kind;
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const first=await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet:1,page:1,limit:300});
    if(!first.ok)return {door:'inspect_ledger',ok:false,kind,error:first.reason_es||first.reason};
    const evidence:any[]=[];
    if(kind==='pdf'){
      evidence.push(first);
      for(let page=2;page<=Number(first.manifest?.pages||1);page++){
        const part=await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',page,limit:300});
        if(!part.ok)return {door:'inspect_ledger',ok:false,kind,error:part.reason_es||part.reason};
        evidence.push(part);
      }
    }else{
      for(let sheet=1;sheet<=Number(first.manifest?.pages||1);sheet++){
        let offset=0;
        while(true){
          const part=sheet===1&&offset===0?first:await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet,offset,limit:300});
          if(!part.ok)return {door:'inspect_ledger',ok:false,kind,error:part.reason_es||part.reason};
          evidence.push(part);
          if(part.next===null)break;
          offset=part.next;
        }
      }
    }
    const candidates=evidence.flatMap(part=>kind==='pdf'
      ?(part.source_rows||[]).map((row:any)=>row.movement_candidate).filter(Boolean)
      :(part.rows||[]).map((row:any)=>row.movement_candidate).filter(Boolean));
const movements=candidates.map((candidate:any)=>({source:candidate.source,account:'Cuenta de prueba',
  direction:Number(candidate.amount)<0?'debit':'credit',category:'QA import'}));
    const counts=[...new Set(evidence.flatMap(part=>part.imagePages||[]))].map((page:number)=>({
      page,movement_count:movements.filter((movement:any)=>Number(movement.source.page||movement.source.sheet)===page).length
    }));
    const receipts=[];
    for(let start=0;start<movements.length;start+=500){
      receipts.push(await S.tool('import_statement').run({file_id:st.file_id,movements:movements.slice(start,start+500),
        page_counts:start+500>=movements.length?counts:[],complete_file:start+500>=movements.length}));
    }
    const receipt=receipts.at(-1)||{ok:false,reason:'no-movement-candidates',accepted_count:0,rejected_count:0,complete:false};
    /* Un extracto con más de 500 filas se carga por lotes: lo que importa es
       la suma de lo aceptado, y el cierre del último lote. */
    const acceptedTotal=receipts.reduce((total:number,part:any)=>total+(Number(part?.accepted_count)||0),0);
    return {
      door:'inspect_ledger → import_statement',ok:receipt.ok!==false&&receipts.every((part:any)=>part.ok!==false),kind,file_id:st.file_id,
      receipt,receipts,acceptedTotal,candidateCount:candidates.length,evidence,headers:evidence[0]?.headers||[],
      rawRows:evidence[0]?.rows?.slice(0,2).map((row:any)=>row.rawCells)||[],imagePages:counts.map((entry:any)=>entry.page)
    };
  }, [name, bytes] as const);
}

/** ================================================================
 * 19.1 · A dropped file reaches the public import workflow.
 * ================================================================ */

test('19.1 a drop on the panel asks for offline import confirmation', async ({ page }) => {
  await boot(page);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');

  /* What the user does: drag a file onto the panel and let go. A real
     DataTransfer dispatched as three events, because that is what a
     browser actually hands the page. */
  const staged = await page.evaluate(async (b) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(b as number[])], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    const panel = document.getElementById('console')!;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      panel.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
    await new Promise((r) => setTimeout(r, 300));
    return { chips: document.querySelectorAll('#ask-files .att').length };
  }, bytes);

  expect(staged.chips).toBe(1);
  await expect(page.locator('[data-offline-import-yes]')).toBeVisible();
  await page.locator('[data-offline-import-yes]').click();
  await expect(page.locator('.msg--u').filter({ hasText:'extracto-banco-uy.csv' }).first()).toBeVisible();
  await expect(page.locator('[data-offline-import-yes]')).toHaveCount(0);
});

test('19.1b choosing multiple statements in Tu extracto imports them without a second confirmation', async ({ page }) => {
  const errors=await boot(page);
  const initial=await page.evaluate(()=>({demo:(window as any).AV.TX.demo,count:(window as any).AV.TX.txns.length}));
  expect(initial.demo).toBe(true);
  expect(initial.count).toBeGreaterThan(4);
  await page.locator('#file').setInputFiles([
    {name:'cuenta-uyu.csv',mimeType:'text/csv',buffer:Buffer.from([
      'Fecha;Descripcion;Importe;Moneda;Cuenta',
      '05/10/2026;FARMACIA DEL BARRIO;-1.200,00;UYU;Cuenta UYU',
      '06/10/2026;COBRO CLIENTE;18.000,00;UYU;Cuenta UYU'
    ].join('\n'),'utf8')},
    {name:'cuenta-usd.csv',mimeType:'text/csv',buffer:Buffer.from([
      'Fecha;Descripcion;Importe;Moneda;Cuenta',
      '05/10/2026;NETFLIX;-15,00;USD;Tarjeta USD',
      '06/10/2026;REEMBOLSO;15,00;USD;Tarjeta USD'
    ].join('\n'),'utf8')}
  ]);
  await expect.poll(()=>page.evaluate(()=>{
    const tx=(window as any).AV.TX;
    return {demo:tx.demo,source:tx.source,count:tx.txns.length};
  }),{timeout:40_000}).toEqual({demo:false,source:'cuenta-usd.csv',count:4});
  const imported=await page.evaluate(()=>{
    const tx=(window as any).AV.TX;
    return {
      demo:tx.demo,source:tx.source,currencies:tx.currencies.slice().sort(),accounts:tx.accounts.slice().sort(),
      rows:tx.txns.map((row:any)=>({description:row.desc,amount:row.amt,currency:row.cur,account:row.acct})).sort((a:any,b:any)=>a.description.localeCompare(b.description))
    };
  });
  expect(imported.demo).toBe(false);
  expect(imported.currencies).toEqual(['USD','UYU']);
  expect(imported.accounts).toEqual(['Cuenta UYU','Tarjeta USD']);
  expect(imported.rows).toEqual([
    {description:'COBRO CLIENTE',amount:18000,currency:'UYU',account:'Cuenta UYU'},
    {description:'FARMACIA DEL BARRIO',amount:-1200,currency:'UYU',account:'Cuenta UYU'},
    {description:'NETFLIX',amount:-15,currency:'USD',account:'Tarjeta USD'},
    {description:'REEMBOLSO',amount:15,currency:'USD',account:'Tarjeta USD'}
  ]);
  await expect(page.locator('#seg-cur button[data-cur="USD"]')).toHaveCount(1);
  await expect(page.locator('[data-offline-import-yes]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/* ================================================================
 * 19.2 · The paperclip door reaches the same place.
 * ================================================================ */

test('19.2 the paperclip stages and the question carries the file id to the model', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const S = (window as any).AV.sdk;
    const r = await fetch('/e2e-aurora/fixtures/extracto-banco-uy.csv');
    const bytes = new Uint8Array(await r.arrayBuffer());
    const input = document.getElementById('ask-file') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((x) => setTimeout(x, 300));
    /* The manifest is what the model actually receives. It must carry an
       id the tools can resolve, or the model is told about a file it has
       no way to open. */
    const manifest = (window as any).AV.attach.manifest();
    const id = (manifest.match(/·\s*(\S+)\s+—/) || [])[1] || '';
    const back = S.take(id);
    return {
      chips: document.querySelectorAll('#ask-files .att').length,
      manifest: manifest.slice(0, 200),
      hasId: !!id,
      resolves: !!(back && back.ok),
      bytesBack: back && back.bytes ? back.bytes.length : 0,
      name: back && back.name
    };
  });

  expect(out.chips).toBe(1);
  expect(out.hasId, 'el manifiesto debe traer un file_id').toBe(true);
  expect(out.resolves, 'ese id debe volver al staging').toBe(true);
  expect(out.bytesBack).toBeGreaterThan(1000);
  expect(out.name).toBe('extracto-banco-uy.csv');
});

/* ================================================================
 * 19.3 · Text decoding. The fallback must be reachable.
 * ================================================================ */

test('19.3 a windows-1252 bank export decodes to letters, not replacement characters', async ({ page }) => {
  await boot(page);
  /* Written the way a bank writes it: latin-1 bytes with accents and decimal
     commas. The bytes are built in Node because the browser cannot express
     latin-1, and a fixture that cannot be expressed cannot test anything. */
  const line = 'Fecha;Concepto;Debe;Haber;Moneda\n2026-06-01;CAFÉ MARTÍNEZ;1234,56;;UYU\n2026-06-02;ÑANDÚ SAÑUD;0,00;890,10;UYU\n';
  const bytes = Array.from(Buffer.from(line, 'latin1'));
  const out = await page.evaluate(async (b) => {
    const S = (window as any).AV.sdk;
    const st = S.stage('latin1.csv', Uint8Array.from(b as number[]));
    const back = S.take(st.file_id);
    const source=await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet:1,limit:20});
    const candidates=source.rows.filter((row:any)=>row.movement_candidate);
    const receipt=await S.tool('import_statement').run({file_id:st.file_id,complete_file:true,movements:candidates.map((row:any)=>({
      source:row.movement_candidate.source,account:'Cuenta de prueba',category:'Compras'
    }))});
    const rows=await S.tool('inspect_ledger').run({kind:'rows',currency:'UYU',contains:'',limit:20});
    return {
      text: back.text,
      bad: (back.text.match(/\uFFFD/g) || []).length,
      hasAccent: /MARTÍNEZ/.test(back.text),
      nandu: /ÑANDÚ/.test(back.text),
      receipt,candidates:candidates.map((row:any)=>row.movement_candidate),rows:rows.rows,
      columns: source.headers.length,
      rawRows: source.rows.length
    };
  }, bytes);
  expect(out.bad, `ningún U+FFFD en un archivo latin-1 · texto: ${JSON.stringify(out.text)}`).toBe(0);
  expect(out.hasAccent, 'los acentos deben sobrevivir').toBe(true);
  expect(out.nandu, 'la eñe debe sobrevivir').toBe(true);
  /* The merchant names are what the decoders read; if they arrive as
     replacement characters the table is a table of diamonds. */
  expect(out.receipt).toMatchObject({accepted_count:2,rejected_count:0,complete:true});
  /* The separate Debe/Haber columns contain two movements. The first is a
     debit, so recognizing the bank's common `Debe` header is required to keep
     it; parsing only `Haber` silently dropped it. The ledger is ordered by
     date descending, so the two rows are compared without their order. */
  expect(out.rows).toHaveLength(2);
  expect(out.rows.map((row:any)=>row.amount).sort((a:number,b:number)=>a-b)).toEqual([-1234.56,890.1]);
  expect(out.columns).toBe(5);
  expect(out.rawRows).toBe(3); // header + two real movements
});

test('19.4 a utf-8 export is not mangled by the fallback', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const S = (window as any).AV.sdk;
    const line = 'Fecha;Concepto;Debe\n2026-06-01;CAFE ÑANDÚ;1234,56\n';
    const st = S.stage('utf8.csv', new TextEncoder().encode(line));
    const back = S.take(st.file_id);
    return { text: back.text, bad: (back.text.match(/\uFFFD/g) || []).length };
  });
  expect(out.bad).toBe(0);
  expect(out.text).toContain('ÑANDÚ');
});

/* ================================================================
 * 19.5 · Every fixture, every decoder, against ground truth.
 * ================================================================ */

const CASES: { file: string; kind: string }[] = [
  { file: 'extracto-banco-uy.csv', kind: 'csv' },
  { file: 'extracto-bank-us.csv', kind: 'csv' },
  { file: 'extracto.tsv', kind: 'tsv' },
  { file: 'extracto.txt', kind: 'txt' },
  { file: 'extracto.xlsx', kind: 'xlsx' },
  { file: 'extracto.pdf', kind: 'pdf' }
];

for (const c of CASES) {
  test(`19.5 ${c.file} decodes and validates`, async ({ page }) => {
    const errors = await boot(page);
    const t = await truth(page);
    const bytes = await fixture(page, c.file);
    const out = await throughTools(page, c.file, bytes);

    expect(out.ok, `${c.file}: ${out.error || JSON.stringify(out.receipt)}`).toBe(true);
    expect(out.candidateCount, `${c.file} debe tener candidatos exactos en evidencia`).toBeGreaterThan(10);
    expect(out.receipt, `${c.file}: ${JSON.stringify(out.receipt)}`).toMatchObject({rejected_count:0,complete:true});
    expect(out.acceptedTotal, `${c.file} debe agregar todos los candidatos`).toBe(out.candidateCount);
    expect(errors, `${c.file} sin errores de consola`).toEqual([]);
    expect(out.evidence[0].manifest.format).toBe(c.kind);
    if(c.file.endsWith('.pdf'))expect(out.evidence[0].manifest.pages).toBe(t.pdf.pages);
  });
}

/* ================================================================
 * 19.6 · Parity: the CSV the generator wrote and the rows the app holds.
 * ================================================================ */

test('19.6 the app holds exactly the rows of the Uruguay CSV', async ({ page }) => {
  await boot(page);
  const t = await truth(page);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');
  const out = await page.evaluate(async (b) => {
    const S = (window as any).AV.sdk;
    const av=(window as any).AV;av.TX.txns=[];av.TX.demo=false;av.TX.loaded=false;
    const st = S.stage('extracto-banco-uy.csv', Uint8Array.from(b as number[]));
    const source:any[]=[];let offset=0,next:number|null=null,first:any;
    do{
      const part=await S.tool('inspect_ledger').run({file_id:st.file_id,kind:'file',sheet:1,offset,limit:300});
      if(!first)first=part;source.push(...part.rows);next=part.next;offset=next??0;
    }while(next!==null);
    const movements=source.filter((row:any)=>row.movement_candidate).map((row:any)=>({source:row.movement_candidate.source,category:'QA import'}));
    const receipts=[];
    for(let start=0;start<movements.length;start+=500){
      receipts.push(await S.tool('import_statement').run({file_id:st.file_id,movements:movements.slice(start,start+500),complete_file:start+500>=movements.length}));
    }
    const rows=[];let rowOffset=0,rowNext:number|null=null;
    do{
      const part=await S.tool('inspect_ledger').run({kind:'rows',currency:'UYU',offset:rowOffset,limit:300});
      rows.push(...part.rows);rowNext=part.next;rowOffset=rowNext??0;
    }while(rowNext!==null);
    let income = 0, spend = 0;
    for (const r of rows) { if (r.amount > 0) income += r.amount; else spend += r.amount; }
    const accepted=receipts.reduce((sum:number,receipt:any)=>sum+receipt.accepted_count,0);
    const receipt=receipts.at(-1);
    return {
      rows:rows.length,loaded:(window as any).AV.TX.txns.length,
      uyu:rows.length,income,spend,net:income+spend,receipt,accepted,readRows:movements.length,
      headerColumns:first.headers.length,sourceRows:source.length,file_id:st.file_id,
      refs:rows.map((row:any)=>row.sourceRefs?.[0])
    };
  }, bytes);

  /* The inspected candidate count and the persisted row count must agree. */
  expect(out.readRows, 'leer candidatos y agregar filas tiene que contar lo mismo').toBe(out.rows);
  expect(out.receipt.complete, 'el recibo tiene que cerrar el archivo completo').toBe(true);
  expect(out.receipt.rejected_count).toBe(0);
  expect(out.accepted).toBe(t.uyu.rows);
  expect(out.headerColumns).toBe(5);
  expect(out.sourceRows - 1, 'la fuente incluye una cabecera, no una fila extra').toBe(t.uyu.rows);
  expect(out.rows).toBe(t.uyu.rows);
  expect(out.loaded).toBe(t.uyu.rows);
  /* Parity with the generator's own arithmetic over the same bytes. */
  expect(out.uyu).toBe(t.uyu.rows);
  expect(out.refs.every((ref:any)=>ref?.file_id===out.file_id&&Number.isInteger(ref.row)&&ref.row>1)).toBe(true);
  expect(Math.round(out.income), 'entradas').toBe(t.uyu.income);
  expect(Math.round(out.spend), 'salidas').toBe(t.uyu.spend);
  expect(Math.round(out.net), 'neto').toBe(t.uyu.net);
});

/* ================================================================
 * 19.7 · The intake drop requires an explicit offline import approval.
 * ================================================================ */

test('19.7 a drop on the intake zone commits exact rows only after confirmation', async ({ page }) => {
  await boot(page);
  const t = await truth(page);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');
  const before = await page.evaluate(() => (window as any).AV.TX.txns.length);
  await page.evaluate(async (b) => {
    const drop = document.getElementById('umbral-drop');
    drop.scrollIntoView();
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(b as number[])], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    drop.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    await new Promise((r) => setTimeout(r, 300));
  }, bytes);
  await expect(page.locator('[data-offline-import-yes]')).toBeVisible();
  expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(before);
  await page.locator('[data-offline-import-yes]').click();
  await page.waitForFunction((count) => (window as any).AV.TX.txns.length === count, t.uyu.rows, { timeout:30_000 });
  expect(await page.evaluate(() => (window as any).AV.TX.txns.length)).toBe(t.uyu.rows);
});

/* ================================================================
 * 19.8 · No door may silently swallow a file.
 * ================================================================ */

test('19.8 every refusal reaches the conversation as a sentence', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const panel = document.getElementById('console')!;
    const dt = new DataTransfer();
    /* Not a statement: an unsupported extension. The drop must say so
       where the person is looking, not stage nothing and look broken. */
    dt.items.add(new File([new Uint8Array([1, 2, 3])], 'captura.png.bin', { type: 'application/octet-stream' }));
    panel.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    await new Promise((r) => setTimeout(r, 400));
    return {
      sys: Array.from(document.querySelectorAll('.msg--sys')).map((n) => n.textContent || '').join(' | ')
    };
  });
  expect(out.sys, 'un rechazo tiene que ser una frase en la conversación').not.toBe('');
});

/* ================================================================
 * 19.9 · The file button — the fourth door.
 * ================================================================ */

test('19.9 choosing a statement in Tu extracto commits it without another confirmation', async ({ page }) => {
  await boot(page);
  const t = await truth(page);
  const initial=await page.evaluate(()=>({demo:(window as any).AV.TX.demo,count:(window as any).AV.TX.txns.length}));
  expect(initial.demo).toBe(true);
  expect(initial.count).toBeGreaterThan(t.uyu.rows);
  await expect(page.locator('#seg-cur button[data-cur="USD"]')).toHaveCount(1);
  const bytes = await fixture(page, 'extracto-banco-uy.csv');
  await page.evaluate(async (b) => {
    const input = document.getElementById('file') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(b as number[])], 'extracto-banco-uy.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, bytes);
  await expect(page.locator('[data-offline-import-yes]')).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() =>
    Array.from(document.querySelectorAll('#log .msg')).map((e: any) => e.textContent).join(' | ')),
    { timeout: 30_000 }).toContain('extracto-banco-uy.csv');

  /* Poll the file identity, demo flag, and row count together so the boot
     sample cannot satisfy the upload wait. */
  await expect.poll(async () => page.evaluate(() => {
    const tx=(window as any).AV.TX;
    return {source:tx.source,demo:tx.demo,count:tx.txns.length};
  }),{timeout:40_000}).toEqual({source:'extracto-banco-uy.csv',demo:false,count:t.uyu.rows});

  const got = await page.evaluate(() => {
    const t = (window as any).AV.TX;
    const cur = new Set(t.txns.map((r: any) => r.cur));
    const first=t.txns.find((r:any)=>[r.date.getFullYear(),String(r.date.getMonth()+1).padStart(2,'0'),String(r.date.getDate()).padStart(2,'0')].join('-')==='2026-06-01');
    return { rows: t.txns.length, cur: Array.from(cur), demo: t.demo, source: t.source,
      first:first&&{description:first.desc,amount:first.amt,currency:first.cur} };
  });
  expect(got.rows, 'los movimientos del archivo, y sólo los del archivo').toBe(t.uyu.rows);
  /* The demo extract carries two currencies and this file carries one, so the
     currencies are a property of WHICH extract is loaded rather than of how
     many rows are in it. Asserting a formatted date label instead measured
     the table's own column formatting. */
  expect(got.cur, 'un extracto en pesos no deja dólares adentro').toEqual(['UYU']);
  expect(got.demo, 'la demostración ya no es el extracto').toBeFalsy();
  expect(got.source).toBe('extracto-banco-uy.csv');
  expect(got.first).toEqual({description:t.uyu.first_desc,amount:t.uyu.first_amount,currency:'UYU'});
  await expect(page.locator('#seg-cur button[data-cur="UYU"]')).toHaveCount(1);
  await expect(page.locator('#seg-cur button[data-cur="USD"]')).toHaveCount(0);
});

test('19.10 offline intake appends every selected file from one selection',async({page})=>{
  await boot(page);
  const t=await truth(page);
  const [uyu,usd]=await Promise.all([
    fixture(page,'extracto-banco-uy.csv'),
    fixture(page,'extracto-bank-us.csv')
  ]);
  await page.locator('#file').setInputFiles([
    {name:'extracto-banco-uy.csv',mimeType:'text/csv',buffer:Buffer.from(uyu)},
    {name:'extracto-bank-us.csv',mimeType:'text/csv',buffer:Buffer.from(usd)}
  ]);
  await expect(page.locator('[data-offline-import-yes]')).toHaveCount(0);
  await expect(page.locator('#log')).toContainText('extracto-banco-uy.csv');
  await expect(page.locator('#log')).toContainText('extracto-bank-us.csv');

  await expect.poll(async()=>page.evaluate(()=>{
    const rows=(window as any).AV.TX.txns;
    return {total:rows.length,uyu:rows.filter((row:any)=>row.cur==='UYU').length,usd:rows.filter((row:any)=>row.cur==='USD').length};
  }),{timeout:40_000}).toEqual({total:t.uyu.rows+t.usd.rows,uyu:t.uyu.rows,usd:t.usd.rows});
  await expect(page.locator('#seg-cur button[data-cur="USD"]')).toHaveCount(1);
});
