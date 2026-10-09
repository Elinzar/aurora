import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';

/** @typedef {{date:string,description:string,amount:number,currency:string,account?:string}} Row */

const ROOT = new URL('./fixtures/agent-first-pass/', import.meta.url);
const ESCAPE = value => String(value).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
const text = (x,y,value,{size=8,bold=false}={}) => `BT /${bold?'F2':'F1'} ${size} Tf ${x} ${y} Td (${ESCAPE(value)}) Tj ET`;

/** Write the small, uncompressed PDF forms used by this deterministic test. */
function pdfFromPages(contents){
  const objects=[];
  const add=value => (objects.push(value),objects.length);
  const catalog=add('');
  const pages=add('');
  const regular=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pageRefs=[];
  for(const content of contents){
    const stream=content.join('\n');
    const streamId=add(`<< /Length ${Buffer.byteLength(stream,'latin1')} >>\nstream\n${stream}\nendstream`);
    pageRefs.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${streamId} 0 R >>`));
  }
  objects[catalog-1]=`<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objects[pages-1]=`<< /Type /Pages /Kids [${pageRefs.map(id=>`${id} 0 R`).join(' ')}] /Count ${pageRefs.length} >>`;
  let output='%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets=[0];
  for(let i=0;i<objects.length;i++){
    offsets.push(Buffer.byteLength(output,'latin1'));
    output+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref=Buffer.byteLength(output,'latin1');
  output+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  output+=offsets.slice(1).map(value=>`${String(value).padStart(10,'0')} 00000 n \n`).join('');
  output+=`trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(output,'latin1'));
}

/** @param {Row[]} rows @param {string} title */
function statementPdf(rows,title){
  const pages=[];
  for(let offset=0;offset<rows.length;offset+=26){
    const content=[text(35,804,title,{size:11,bold:true}),
      text(35,783,'DATE',{bold:true}),text(130,783,'DESCRIPTION',{bold:true}),
      text(440,783,'AMOUNT',{bold:true}),text(520,783,'CUR',{bold:true})];
    let y=760;
    for(const row of rows.slice(offset,offset+26)){
      content.push(text(35,y,row.date),text(130,y,row.description),
        text(440,y,Number(row.amount).toFixed(2)),text(520,y,row.currency));
      y-=24;
    }
    pages.push(content);
  }
  return pdfFromPages(pages);
}

/** @param {Row[]} rows @param {boolean} ruled */
function layoutPdf(rows,ruled){
  const headers=['DATE','DESCRIPTION','AMOUNT','CUR'];
  const xs=ruled?[35,125,405,485,550]:[35,130,430,520];
  const content=[];
  if(ruled){
    const top=770,rowHeight=22,bottom=top-rowHeight*(rows.length+1);
    content.push('0.35 w');
    for(const x of xs) content.push(`${x} ${bottom} m ${x} ${top} l S`);
    for(let i=0;i<=rows.length+1;i++){
      const y=top-rowHeight*i;
      content.push(`${xs[0]} ${y} m ${xs.at(-1)} ${y} l S`);
    }
    headers.forEach((value,i)=>content.push(text(xs[i]+4,top-15,value,{bold:true})));
    rows.forEach((row,rowIndex)=>{
      const values=[row.date,row.description,Number(row.amount).toFixed(2),row.currency];
      values.forEach((value,column)=>content.push(text(xs[column]+4,top-rowHeight*(rowIndex+1)-15,value)));
    });
  }else{
    content.push(text(35,770,'SYNTHETIC BORDERLESS STATEMENT',{size:11,bold:true}));
    headers.forEach((value,i)=>content.push(text(xs[i],740,value,{bold:true})));
    rows.forEach((row,rowIndex)=>{
      const values=[row.date,row.description,Number(row.amount).toFixed(2),row.currency];
      values.forEach((value,column)=>content.push(text(xs[column],718-rowIndex*22,value)));
    });
  }
  return pdfFromPages([content]);
}

function multilinePdf(){
  const content=[];
  ['DATE','DESCRIPTION','AMOUNT','CUR'].forEach((value,i)=>content.push(text([35,130,430,520][i],770,value,{bold:true})));
  content.push(text(35,744,'2025-01-03'),text(130,744,'SUPERMERCADO CEIBO SUCURSAL'),
    text(130,734,'AVENIDA ITALIA LOCAL 09'),text(430,744,'-386.22'),text(520,744,'UYU'));
  content.push(text(35,706,'2025-01-07'),text(130,706,'UTE FACTURA ENERGIA'),
    text(430,706,'-12.64'),text(520,706,'USD'));
  return pdfFromPages([content]);
}

function splitCurrencyPdf(){
  const xs=[35,115,340,415,490,550];
  const rows=[
    ['2025-02-01','COMPRA CAFE','5.00','','UYU'],
    ['2025-02-02','REINTEGRO 2025-02-03','','12.34','USD'],
    ['2025-02-03','SALDO INICIAL','1000.00','','UYU'],
    ['2025-02-04','COMPRA EN DOS LINEAS','8.50','','UYU'],
    ['','TERMINAL 009','','',''],
    ['2025-02-05','AJUSTE CREDITO','','3.25','USD'],
    ['','2025-02-05 RESUMEN DE ACTIVIDAD','','',''],
    ['2025-02-06','SALDO FINAL','','980.00','UYU'],
    ['2025-02-07','CARGO PEQUENO','0.50','','UYU']
  ];
  const top=770,rowHeight=22,bottom=top-rowHeight*(rows.length+1);
  const content=['0.35 w'];
  for(const x of xs) content.push(`${x} ${bottom} m ${x} ${top} l S`);
  for(let i=0;i<=rows.length+1;i++){
    const y=top-rowHeight*i;
    content.push(`${xs[0]} ${y} m ${xs.at(-1)} ${y} l S`);
  }
  const headers=['DATE','DESCRIPTION','DEBIT','CREDIT','CURRENCY'];
  headers.forEach((value,column)=>content.push(text(xs[column]+4,top-15,value,{bold:true})));
  rows.forEach((row,rowIndex)=>row.forEach((value,column)=>{
    if(!value) return;
    const y=top-rowHeight*(rowIndex+1)-15;
    const rightAligned=column===2 || column===3;
    const x=rightAligned ? xs[column+1]-4-value.length*4.2 : xs[column]+4;
    content.push(text(x,y,value));
  }));
  return pdfFromPages([content]);
}

function expectedFourColumns(rows){
  return rows.map(row=>[row.date,row.description,Number(row.amount).toFixed(2),row.currency]);
}

/** Return synthetic PDFs and their independently stored expected rows. */
export async function pdfniFixtures(){
  const truth=JSON.parse(await readFile(new URL('ground-truth.json',ROOT),'utf8'));
  const digital03=await readFile(new URL('valid/03-rio-claro-2023-2025.pdf',ROOT));
  const rioClaro=truth.banks['03-rio-claro'];
  const horizonte=truth.banks['07-horizonte'];
  const layoutRows=rioClaro.slice(0,12);
  const splitRows=[
    {date:'2025-02-01',description:'COMPRA CAFE',debit:'5.00',credit:'',currency:'UYU'},
    {date:'2025-02-02',description:'REINTEGRO 2025-02-03',debit:'',credit:'12.34',currency:'USD'},
    {date:'2025-02-03',description:'SALDO INICIAL',debit:'1000.00',credit:'',currency:'UYU'},
    {date:'2025-02-04',description:'COMPRA EN DOS LINEAS\nTERMINAL 009',debit:'8.50',credit:'',currency:'UYU'},
    {date:'2025-02-05',description:'AJUSTE CREDITO',debit:'',credit:'3.25',currency:'USD'},
    {date:'2025-02-06',description:'SALDO FINAL',debit:'',credit:'980.00',currency:'UYU'},
    {date:'2025-02-07',description:'CARGO PEQUENO',debit:'0.50',credit:'',currency:'UYU'}
  ];
  const multilineRows=[
    {date:'2025-01-03',description:'SUPERMERCADO CEIBO SUCURSAL\nAVENIDA ITALIA LOCAL 09',amount:-386.22,currency:'UYU'},
    {date:'2025-01-07',description:'UTE FACTURA ENERGIA',amount:-12.64,currency:'USD'}
  ];
  return [
    {name:'rio-claro-digital-multipage',bytes:new Uint8Array(digital03),rows:rioClaro,expectedRows:expectedFourColumns(rioClaro),method:'text',pages:9},
    {name:'horizonte-digital-multicurrency',bytes:statementPdf(horizonte,'SYNTHETIC MULTICURRENCY ACCOUNT 8810'),rows:horizonte,expectedRows:expectedFourColumns(horizonte),method:'text',pages:9},
    {name:'ruled-grid',bytes:layoutPdf(layoutRows,true),rows:layoutRows,expectedRows:expectedFourColumns(layoutRows),method:'lattice',pages:1},
    {name:'borderless-text',bytes:layoutPdf(layoutRows,false),rows:layoutRows,expectedRows:expectedFourColumns(layoutRows),method:'text',pages:1},
    {name:'multiline-continuation',bytes:multilinePdf(),rows:multilineRows,expectedRows:expectedFourColumns(multilineRows),method:'text',pages:1},
    {name:'redteam-split-currency',bytes:splitCurrencyPdf(),rows:splitRows,
      expectedRows:splitRows.map(row=>[row.date,row.description,row.debit,row.credit,row.currency]).filter(row=>row[0]),
      method:'lattice',pages:1}
  ];
}
