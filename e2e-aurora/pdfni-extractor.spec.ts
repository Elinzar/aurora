import { expect, test } from '@playwright/test';
import { pdfniFixtures } from './pdfni-fixtures.mjs';

const APP = 'http://localhost:4321/index.html';

test('vendored pdfni web WASM preserves synthetic statement rows, geometry, and source references', async ({ page }) => {
  const pageErrors:string[]=[];
  const assetRequests:string[]=[];
  const measurements:any[]=[];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {
    if(request.url().includes('/vendor/pdfni/')) assetRequests.push(request.url());
  });
  await page.goto(APP,{waitUntil:'domcontentloaded'});

  for(const fixture of await pdfniFixtures()){
    const expected=fixture.expectedRows as string[][];
    const result=await page.evaluate(async ({bytes,expectedRows})=>{
      const adapterUrl='/e2e-aurora/pdfni-extractor.js';
      const {extractPdfTables}=await import(/* @vite-ignore */ adapterUrl);
      const start=performance.now();
      const doc=await extractPdfTables(Uint8Array.from(bytes));
      const durationMs=performance.now()-start;
      const tables=doc.pages.flatMap(page=>page.tables.map(table=>({page,table})));
      const allRows=tables.flatMap(({page,table})=>table.rows.map(row=>({page,table,row})));
      const movementRows=allRows
        .filter(({row})=>/^\d{4}-\d{2}-\d{2}$/.test((row.cells[0]?.text || '').trim()))
        .map(({page,table,row})=>({page,table,row,values:row.cells.map(cell=>cell.text)}));
      const exactRows=movementRows.filter((row,index)=>row.values.length===expectedRows[index]?.length &&
        JSON.stringify(row.values)===JSON.stringify(expectedRows[index]));
      const headers=doc.pages.map(page=>page.tables[0]?.rows[0]?.cells.map(cell=>cell.text) || []);
      const allRefsPresent=movementRows.every(({page,table,row},index)=>row.cells.slice(0,expectedRows[index]?.length || 4).every(cell=>
        cell.sourceRefs.length>0 && cell.sourceRefs.every(ref=>ref.pageIndex===page.pageIndex && ref.tableIndex===table.tableIndex)));
      const allBboxesValid=movementRows.every(({row},index)=>row.cells.slice(0,expectedRows[index]?.length || 4).every(cell=>
        !cell.text.trim() || (cell.bbox && [cell.bbox.left,cell.bbox.top,cell.bbox.right,cell.bbox.bottom].every(Number.isFinite))));
      const confidenceValid=movementRows.every(({row},index)=>row.cells.slice(0,expectedRows[index]?.length || 4).every(cell=>
        cell.text.trim() ? cell.confidence>0 && cell.confidence<=1 : cell.confidence===0));
      const multiline=movementRows.find(({values})=>values[0]==='2025-01-03')?.row.cells[1];
      return {
        durationMs:+durationMs.toFixed(3),pageCount:doc.pages.length,
        tableCount:tables.length,rowCount:movementRows.length,exactRows:exactRows.length,
        methods:[...new Set(tables.map(({table})=>table.method))],headers,
        allRefsPresent,allBboxesValid,confidenceValid,
        multilineText:multiline?.text || '', multilineSegments:multiline?.segments.length || 0,
        multilineRefs:multiline?.sourceRefs || [],
        currencies:[...new Set(movementRows.map(({row})=>row.cells.at(-1).text))].sort(),
        descriptions:movementRows.map(({row})=>row.cells[1]?.text || ''),
        orphanDescriptions:allRows.filter(({row})=>!/^\d{4}-\d{2}-\d{2}$/.test((row.cells[0]?.text || '').trim()) &&
          row.cells[1]?.text.trim() && row.cells[1].text!=='DESCRIPTION').map(({row})=>row.cells[1].text)
      };
    },{bytes:Array.from(fixture.bytes),expectedRows:expected});

    expect(result.pageCount,fixture.name).toBe(fixture.pages);
    expect(result.rowCount,fixture.name).toBe(fixture.expectedRows.length);
    expect(result.exactRows,fixture.name).toBe(fixture.expectedRows.length);
    expect(result.methods,fixture.name).toContain(fixture.method);
    expect(result.allRefsPresent,fixture.name).toBe(true);
    expect(result.allBboxesValid,fixture.name).toBe(true);
    expect(result.confidenceValid,fixture.name).toBe(true);
    measurements.push({name:fixture.name,extractMs:result.durationMs,pages:result.pageCount,
      rows:result.rowCount,exact:result.exactRows,method:result.methods.join(',')});
    if(fixture.pages===9){
      expect(result.headers).toHaveLength(9);
      expect(result.headers.every(header=>header.join('|')==='DATE|DESCRIPTION|AMOUNT|CUR')).toBe(true);
    }
    if(fixture.name==='horizonte-digital-multicurrency') expect(result.currencies).toEqual(['USD','UYU']);
    if(fixture.name==='multiline-continuation'){
      expect(result.multilineText).toBe('SUPERMERCADO CEIBO SUCURSAL\nAVENIDA ITALIA LOCAL 09');
      expect(result.multilineSegments).toBe(2);
      expect(result.multilineRefs).toHaveLength(2);
      expect(result.multilineRefs.map(ref=>ref.rowIndex)).toEqual([1,2]);
    }
    if(fixture.name==='redteam-split-currency'){
      expect(result.rowCount).toBe(7);
      expect(result.descriptions).toContain('SALDO INICIAL');
      expect(result.descriptions).toContain('SALDO FINAL');
      expect(result.descriptions).toContain('COMPRA EN DOS LINEAS\nTERMINAL 009');
      expect(result.descriptions).toContain('REINTEGRO 2025-02-03');
      expect(result.descriptions).toContain('AJUSTE CREDITO');
      expect(result.orphanDescriptions).toContain('2025-02-05 RESUMEN DE ACTIVIDAD');
    }
    test.info().attach(`pdfni-${fixture.name}.json`,{
      body:JSON.stringify({name:fixture.name,durationMs:result.durationMs,pages:result.pageCount,
        rows:result.rowCount,exactRows:result.exactRows,methods:result.methods,currencies:result.currencies},null,2),
      contentType:'application/json'
    });
  }

  expect(assetRequests.some(url=>url.endsWith('/vendor/pdfni/pdfni.js'))).toBe(true);
  expect(assetRequests.some(url=>url.endsWith('/vendor/pdfni/pdfni_bg.wasm'))).toBe(true);
  expect(assetRequests.every(url=>new URL(url).origin==='http://localhost:4321')).toBe(true);
  expect(pageErrors).toEqual([]);
  console.log('PDFNI browser measurements',JSON.stringify(measurements));
});

test('the PDF document decoder uses pdfni geometry while retaining PDF.js page and row references',async({page})=>{
  const pageErrors:string[]=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(APP,{waitUntil:'domcontentloaded'});
  const fixture=(await pdfniFixtures())[0];
  const result=await page.evaluate(async({bytes})=>{
    const pickerUrl='/src/agent/sdk/picker.js';
    const documentSourceUrl='/src/agent/sdk/document-source.js';
    const pdfTablesUrl='/src/agent/sdk/pdf-native-tables.js';
    const [{stage},{documentSource},{pdfCandidatesWithPdfni}]=await Promise.all([
      import(/* @vite-ignore */ pickerUrl),
      import(/* @vite-ignore */ documentSourceUrl),
      import(/* @vite-ignore */ pdfTablesUrl)
    ]);
    const staged=stage('rio-claro.pdf',Uint8Array.from(bytes));
    const source=await documentSource(staged.file_id);
    if(!source.ok)return {ok:false,reason:source.reason};
    const candidates=[...pdfCandidatesWithPdfni(source,source.pdfniTables).entries()]
      .filter(([key])=>key.split(':').length===3).map(([,candidate])=>candidate);
    const pdfniRows=source.pdfniTables?.pages?.flatMap(page=>page.tables.flatMap(table=>table.rows))||[];
    return {
      ok:true,pages:source.pages,lineCount:source.lines.length,
      pdfniPageCount:source.pdfniTables?.pages?.length||0,
      candidateCount:candidates.length,
      referencesMatch:candidates.every(candidate=>source.lines.some(line=>line.page===candidate.source.page&&Number(line.id.split('-l')[1])===candidate.source.row)),
      pdfniRowRefsPresent:pdfniRows.some(row=>row.sourceRefs.length>0)
    };
  },{bytes:Array.from(fixture.bytes)});
  expect(result.ok).toBe(true);
  expect(result.pages).toBe(9);
  expect(result.pdfniPageCount).toBe(9);
  expect(result.candidateCount).toBeGreaterThan(0);
  expect(result.referencesMatch).toBe(true);
  expect(result.pdfniRowRefsPresent).toBe(true);
  expect(pageErrors).toEqual([]);
});
