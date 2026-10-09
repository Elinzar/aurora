import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document={createElement:()=>({getContext:()=>({measureText:text=>({width:String(text).length*5})})})};
const { optionalPdfniTables } = await import('../src/agent/sdk/pdfni-source.js');
const { pdfCandidatesWithPdfni } = await import('../src/agent/sdk/pdf-native-tables.js');

function source(){
  return {pages:1,rules:[],lines:[
    {id:'p1-l1',page:1,y:760,text:'CURRENCY: UYU',cells:[{x:40,w:120,text:'CURRENCY: UYU'}]},
    {id:'p1-l2',page:1,y:730,text:'DATE DESCRIPTION AMOUNT CURRENCY',cells:[{x:40,w:380,text:'DATE DESCRIPTION AMOUNT CURRENCY'}]},
    {id:'p1-l3',page:1,y:700,text:'2026-01-02 MARKET -12.50 UYU',cells:[{x:40,w:320,text:'2026-01-02 MARKET -12.50 UYU'}]}
  ]};
}
function pdfniCell(text,left,rowIndex,columnIndex){
  const bbox={left,top:100-rowIndex*20,right:left+Math.max(20,String(text).length*5),bottom:110-rowIndex*20};
  const sourceRef={pageIndex:0,tableIndex:0,rowIndex,columnIndex,bbox};
  return {text,bbox,confidence:0.98,confidenceKind:'layout-heuristic',segments:text?[{text,sourceRef,bbox}]:[],sourceRefs:[sourceRef]};
}
function tableDocument({description='MARKET',confidence=0.98}={}){
  const rows=[
    ['DATE','DESCRIPTION','AMOUNT','CURRENCY'].map((text,column)=>pdfniCell(text,[40,130,360,500][column],0,column)),
    ['2026-01-02',description,'-12.50','UYU'].map((text,column)=>pdfniCell(text,[40,130,360,500][column],1,column))
  ].map((cells,rowIndex)=>({sourceRowIndex:rowIndex,confidence,cells,sourceRefs:cells.flatMap(cell=>cell.sourceRefs)}));
  return {confidenceKind:'layout-heuristic',pages:[{pageIndex:0,width:595,height:842,tables:[{tableIndex:0,method:'text',confidence,rowCount:rows.length,columnCount:4,rows}]}]};
}

test('scan-only PDFs skip pdfni, and an optional adapter failure leaves the caller on PDF.js fallback',async()=>{
  let calls=0;
  const scanned=await optionalPdfniTables({ok:true,items:[]},new Uint8Array([1]),async()=>{calls++;return {pages:[]};});
  assert.equal(scanned,null);
  assert.equal(calls,0);

  const failed=await optionalPdfniTables({ok:true,items:[{str:'DATE'}]},new Uint8Array([1]),async()=>{throw new Error('WASM unavailable');});
  assert.equal(failed,null);
});

test('pdfni geometry recovers a candidate only after every cell matches the same PDF.js page and keeps PDF.js row provenance',()=>{
  const result=pdfCandidatesWithPdfni(source(),tableDocument());
  const candidates=[...result.entries()].filter(([key])=>key.split(':').length===3).map(([,candidate])=>candidate);
  assert.equal(candidates.length,1);
  assert.deepEqual([candidates[0].date,candidates[0].description,candidates[0].amount,candidates[0].currency],['2026-01-02','MARKET',-12.5,'UYU']);
  assert.deepEqual({page:candidates[0].source.page,row:candidates[0].source.row,occurrence:candidates[0].source.occurrence},{page:1,row:3,occurrence:1});
  assert.deepEqual(Object.keys(candidates[0].source).sort(),['occurrence','page','row']);
  assert.equal(tableDocument().pages[0].tables[0].rows[1].sourceRefs.length,4);
  assert.match(candidates[0].method,/^pdfni-confirmed\+/);
});

test('low-confidence or text-mismatched pdfni tables cannot create accepted candidates',()=>{
  const lowConfidence=pdfCandidatesWithPdfni(source(),tableDocument({confidence:0.75}));
  assert.equal(lowConfidence.size,0);
  assert.equal(lowConfidence.method,'vision-fallback');

  const mismatched=pdfCandidatesWithPdfni(source(),tableDocument({description:'UNSUPPORTED VALUE'}));
  assert.equal(mismatched.size,0);
  assert.equal(mismatched.method,'vision-fallback');
});
