import { pdfniFixtures } from '../e2e-aurora/pdfni-fixtures.mjs';
import { extractPdfTables } from '../e2e-aurora/pdfni-extractor.js';

function assert(condition,message){
  if(!condition) throw new Error(message);
}

Deno.test('browser/web pdfni package imports in Deno and keeps both 216-row PDFs exact',async()=>{
  const fixtures=await pdfniFixtures();
  for(const fixture of fixtures.slice(0,2)){
    const doc=await extractPdfTables(fixture.bytes);
    const rows=doc.pages.flatMap(page=>page.tables.flatMap(table=>table.rows))
      .filter(row=>/^\d{4}-\d{2}-\d{2}$/.test((row.cells[0]?.text || '').trim()));
    assert(doc.pages.length===9,`${fixture.name}: expected 9 pages, got ${doc.pages.length}`);
    assert(rows.length===216,`${fixture.name}: expected 216 rows, got ${rows.length}`);
    for(let i=0;i<fixture.rows.length;i++){
      const expected=fixture.rows[i];
      const actual=rows[i].cells.slice(0,4).map(cell=>cell.text);
      const values=[expected.date,expected.description,Number(expected.amount).toFixed(2),expected.currency];
      assert(JSON.stringify(actual)===JSON.stringify(values),`${fixture.name}: mismatch at row ${i+1}`);
    }
  }
});

Deno.test('empty PDF input is rejected before loading the optional WASM',async()=>{
  let error;
  try{await extractPdfTables(new Uint8Array());}catch(value){error=value;}
  assert(error instanceof TypeError,'expected an empty-input TypeError');
  assert(error.message.includes('vacío'),'expected a clear empty-PDF reason');
});
