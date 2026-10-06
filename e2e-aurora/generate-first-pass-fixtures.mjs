#!/usr/bin/env node
/* Three full calendar years of clearly synthetic statements. The files in
 * this directory are test inputs only; no client records are read here. */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT=resolve('e2e-aurora/fixtures/agent-first-pass');
const CAR=resolve('e2e-aurora/fixtures/assets/car-on-street.jpg');
const HISTORY_START='2023-01-01';
const HISTORY_END='2025-12-31';
const MONTHS=36;
const PER_MONTH=6;

const banks=[
  {id:'01-ceibo',issuer:'Banco Ceibo Ficticio',format:'csv-comma',ext:'csv',currency:'UYU',account:'Banco Ceibo - Cuenta 0041',color:'#146b55'},
  {id:'02-ibira',issuer:'Banco Ibirá de Prueba',format:'xlsx-workbook',ext:'xlsx',currency:'UYU',account:'Banco Ibirá - Caja de Ahorro 7310',color:'#326aa0'},
  {id:'03-rio-claro',issuer:'Banco Rio Claro de Prueba',format:'pdf-digital',ext:'pdf',currency:'UYU',account:'Banco Rio Claro - Cuenta 1982',color:'#174b89'},
  {id:'04-nacar',issuer:'Banco Nacar Mutual',format:'jpeg-multipage',ext:'jpg',currency:'UYU',account:'Banco Nacar - Cuenta Corriente 5507',color:'#934f7b'},
  {id:'05-ombu',issuer:'Banco Ombu Cooperativo',format:'txt-fixed-width',ext:'txt',currency:'UYU',account:'Banco Ombu - Caja 3106',color:'#43652b'},
  {id:'06-pampa',issuer:'Banco Pampa Oriental',format:'csv-semicolon-decimal-comma',ext:'csv',currency:'UYU',account:'Banco Pampa - Cuenta 9022',color:'#b26b24'},
  {id:'07-horizonte',issuer:'Banco Horizonte Demo',format:'xlsx-debit-credit-multicurrency',ext:'xlsx',currency:'UYU/USD',account:'Banco Horizonte - Cuenta Global 8810',color:'#336b83'},
  {id:'08-sol',issuer:'Banco Sol de Prueba',format:'pdf-scanned-multipage',ext:'pdf',currency:'UYU',account:'Banco Sol - Caja de Ahorro 1129',color:'#bd8a18'},
  {id:'09-esteros',issuer:'Banco Esteros del Este',format:'txt-tab-primitive',ext:'txt',currency:'UYU',account:'Banco Esteros - Cuenta 7712',color:'#467372'},
  {id:'10-litoral',issuer:'Banco Litoral de Muestra',format:'csv-headerless',ext:'csv',currency:'UYU/USD',account:'Banco Litoral - Cuenta 6220',color:'#485c9c'}
];

function cents(n){return Math.round(n*100)/100;}
function iso(month,day){return `202${Math.floor((month-1)/12)+3}-${String((month-1)%12+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;}
function amount(base,month,bankIndex,salt){
  const delta=((month*73+bankIndex*131+salt*47)%997)/100;
  return cents(base+delta);
}
function truthFor(bank,index){
  const rows=[];
  for(let m=1;m<=MONTHS;m++){
    const year=2023+Math.floor((m-1)/12),month=(m-1)%12+1;
    const currency=index===6&&m%3===0||index===9&&m%2===0?'USD':'UYU';
    const fx=(currency==='USD'?.01:1);
    const entries=[
      {day:3,description:`SUPERMERCADO CEIBO ALIMENTOS ${String(m).padStart(3,'0')}`,amount:-amount(382.40,m,index,1),currency:'UYU'},
      {day:7,description:`UTE ENERGIA FACTURA ${String(m).padStart(3,'0')}`,amount:-amount(1260.00,m,index,2)*fx,currency},
      {day:12,description:`FARMACIA DEL PARQUE ${String(m).padStart(3,'0')}`,amount:-amount(245.80,m,index,3),currency:'UYU'},
      {day:20,description:`SALARIO FICTICIO EMPRESA ${String(m).padStart(3,'0')}`,amount:amount(42800.00,m,index,4),currency:'UYU'},
      {day:24,description:`TRANSPORTE URBANO ${String(m).padStart(3,'0')}`,amount:-amount(198.50,m,index,5),currency:'UYU'},
      {day:27,description:`REINTEGRO SUPERMERCADO CEIBO ${String(m).padStart(3,'0')}`,amount:amount(45.00,m,index,6),currency:'UYU'}
    ];
    for(const entry of entries){
      const d=`${year}-${String(month).padStart(2,'0')}-${String(entry.day).padStart(2,'0')}`;
      rows.push({date:d,description:entry.description,amount:cents(entry.amount),currency:entry.currency,account:bank.account});
    }
  }
  return rows;
}

const xml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
function csvQuote(value){const s=String(value);return /[",\n\r]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;}
function csv(rows,delimiter=','){return rows.map(row=>row.map(csvQuote).join(delimiter)).join('\r\n')+'\r\n';}
function moneyCell(row,split=false,decimal=','){
  const n=Math.abs(row.amount).toFixed(2).replace('.',decimal);
  if(!split) return (row.amount<0?'-':'')+n;
  return [row.amount<0?n:'',row.amount>0?n:''];
}

const CRC_TABLE=(()=>{const out=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;out[n]=c>>>0;}return out;})();
function crc32(data){let c=0xffffffff;for(const byte of data)c=CRC_TABLE[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zipStore(entries){
  const locals=[],central=[];let offset=0;
  for(const [name,value] of entries){
    const nameBytes=Buffer.from(name),data=Buffer.from(value),crc=crc32(data);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0,6);local.writeUInt16LE(0,8);local.writeUInt16LE(0,10);local.writeUInt16LE(0,12);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nameBytes.length,26);local.writeUInt16LE(0,28);
    locals.push(local,nameBytes,data);
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0,8);c.writeUInt16LE(0,10);c.writeUInt16LE(0,12);c.writeUInt16LE(0,14);c.writeUInt32LE(crc,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(nameBytes.length,28);c.writeUInt16LE(0,30);c.writeUInt16LE(0,32);c.writeUInt16LE(0,34);c.writeUInt16LE(0,36);c.writeUInt32LE(0,38);c.writeUInt32LE(offset,42);
    central.push(c,nameBytes);offset+=local.length+nameBytes.length+data.length;
  }
  const centralBytes=Buffer.concat(central),localsBytes=Buffer.concat(locals),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(0,4);end.writeUInt16LE(0,6);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(centralBytes.length,12);end.writeUInt32LE(localsBytes.length,16);end.writeUInt16LE(0,20);
  return Buffer.concat([localsBytes,centralBytes,end]);
}
function colName(n){let s='';while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;}
function sheetXml(matrix){
  const rows=matrix.map((row,i)=>`<row r="${i+1}">${row.map((v,j)=>{
    const ref=`${colName(j+1)}${i+1}`;
    if(typeof v==='number')return `<c r="${ref}"><v>${Number.isFinite(v)?v:0}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
}
function xlsx(sheets){
  const names=sheets.map((sheet,i)=>`<sheet name="${xml(sheet.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('');
  const types=sheets.map((_sheet,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  const rels=sheets.map((_sheet,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('');
  const entries=[
    ['[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${types}</Types>`],
    ['_rels/.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`]
  ];
  sheets.forEach((sheet,i)=>entries.push([`xl/worksheets/sheet${i+1}.xml`,sheetXml(sheet.rows)]));
  return zipStore(entries);
}
function pdfEscape(s){return String(s).replace(/[()\\]/g,'\\$&').replace(/[^\x20-\x7e]/g,'?');}
function pdf(lines,color='#174b89'){
  const title=lines[0]||'SYNTHETIC DOCUMENT';
  const tabular=String(lines[1]||'').startsWith('DATE\t');
  const header=tabular?lines[1]:'';
  const contentRows=tabular?lines.slice(2):lines.slice(1);
  const pages=[];for(let i=0;i<contentRows.length;i+=26)pages.push(contentRows.slice(i,i+26));
  if(!pages.length)pages.push([]);
  const rgb=color.match(/[0-9a-f]{2}/gi).map(x=>parseInt(x,16)/255).map(x=>x.toFixed(3)).join(' ');
  const objects=[];const add=x=>(objects.push(x),objects.length);const catalog=add(''),pagesId=add(''),font=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),pageRefs=[];
  for(const [p,rows] of pages.entries()){
    const content=[`${rgb} rg`, `BT /F1 17 Tf 35 804 Td (${pdfEscape(title)}) Tj ET`,'0.15 0.20 0.28 rg'];
    let y=783;
    if(tabular){content.push('BT /F1 8 Tf 35 783 Td (DATE) Tj ET','BT /F1 8 Tf 130 783 Td (DESCRIPTION) Tj ET','BT /F1 8 Tf 440 783 Td (AMOUNT) Tj ET','BT /F1 8 Tf 520 783 Td (CUR) Tj ET');y=760;}
    for(const line of rows){
      const [date,description,amount,currency]=line.split('\t');
      if(tabular){
        content.push(`BT /F1 8 Tf 35 ${y} Td (${pdfEscape(date)}) Tj ET`,`BT /F1 8 Tf 130 ${y} Td (${pdfEscape(description)}) Tj ET`,`BT /F1 8 Tf 440 ${y} Td (${pdfEscape(amount)}) Tj ET`,`BT /F1 8 Tf 520 ${y} Td (${pdfEscape(currency)}) Tj ET`);y-=24;
      }else{content.push(`BT /F1 11 Tf 45 ${y} Td (${pdfEscape(line)}) Tj ET`);y-=24;}
    }
    content.push(`BT /F1 8 Tf 35 30 Td (SYNTHETIC TEST STATEMENT - PAGE ${p+1} OF ${pages.length}) Tj ET`);
    const stream=content.join('\n');const contentId=add(`<< /Length ${Buffer.byteLength(stream,'latin1')} >>\nstream\n${stream}\nendstream`);
    pageRefs.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  objects[catalog-1]=`<< /Type /Catalog /Pages ${pagesId} 0 R >>`;objects[pagesId-1]=`<< /Type /Pages /Kids [${pageRefs.map(id=>`${id} 0 R`).join(' ')}] /Count ${pageRefs.length} >>`;
  let out='%PDF-1.4\n';const offsets=[0];objects.forEach((body,i)=>{offsets.push(Buffer.byteLength(out,'latin1'));out+=`${i+1} 0 obj\n${body}\nendobj\n`;});
  const xref=Buffer.byteLength(out,'latin1');out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out,'latin1');
}
async function renderJpeg(page,issuer,rows,period,color){
  const bytes=await page.evaluate(({issuer,rows,period,color})=>{
    const canvas=document.createElement('canvas');canvas.width=1800;canvas.height=1180;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,1800,1180);
    ctx.fillStyle=color;ctx.fillRect(0,0,1800,105);ctx.fillStyle='#fff';ctx.font='bold 30px Arial';ctx.fillText(issuer,54,46);ctx.font='18px monospace';ctx.fillText(`SYNTHETIC ACCOUNT STATEMENT  |  ${period}`,54,80);
    ctx.fillStyle='#18212d';ctx.font='bold 17px monospace';ctx.fillText('DATE        DESCRIPTION                              AMOUNT       CURRENCY',54,140);
    ctx.font='16px monospace';
    for(let i=0;i<rows.length;i++){
      const row=rows[i];const line=`${row.date}  ${row.description.padEnd(38,' ').slice(0,38)} ${row.amount.toFixed(2).padStart(10,' ')} ${row.currency}`;
      ctx.fillStyle=i%2?'#fff':'#f1f3f5';ctx.fillRect(45,158+i*27,1710,25);ctx.fillStyle='#18212d';ctx.fillText(line,54,177+i*27);
    }
    return new Promise((resolve,reject)=>canvas.toBlob(async blob=>blob?resolve(Array.from(new Uint8Array(await blob.arrayBuffer()))):reject(new Error('JPEG encoding failed')),'image/jpeg',.94));
  },{issuer,rows,period,color});
  return Buffer.from(bytes);
}
async function renderScannedPdfPage(page,issuer,rows,period,color){
  const bytes=await page.evaluate(({issuer,rows,period,color})=>{
    // A full-page, readable A4 scan. Keep the table large enough that a vision
    // model can distinguish digits after the PDF is rasterized at 240 DPI.
    const canvas=document.createElement('canvas');canvas.width=1240;canvas.height=1754;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,1240,1754);
    ctx.fillStyle=color;ctx.fillRect(0,0,1240,142);ctx.fillStyle='#fff';
    ctx.font='bold 34px Arial';ctx.fillText(issuer,64,56);
    ctx.font='21px monospace';ctx.fillText(`SYNTHETIC ACCOUNT STATEMENT  |  ${period}`,64,105);
    ctx.fillStyle='#18212d';ctx.font='bold 20px monospace';
    ctx.fillText('DATE        DESCRIPTION                              AMOUNT       CURRENCY',64,204);
    ctx.font='20px monospace';
    for(let i=0;i<rows.length;i++){
      const row=rows[i];
      const line=`${row.date}  ${row.description.padEnd(38,' ').slice(0,38)} ${row.amount.toFixed(2).padStart(10,' ')} ${row.currency}`;
      const y=232+i*42;
      ctx.fillStyle=i%2?'#fff':'#f1f3f5';ctx.fillRect(54,y-28,1132,39);
      ctx.fillStyle='#18212d';ctx.fillText(line,64,y);
    }
    ctx.fillStyle='#59616b';ctx.font='15px monospace';
    ctx.fillText('SYNTHETIC TEST STATEMENT — NO REAL CUSTOMER DATA',64,1738);
    return new Promise((resolve,reject)=>canvas.toBlob(async blob=>blob?resolve(Array.from(new Uint8Array(await blob.arrayBuffer()))):reject(new Error('JPEG encoding failed')),'image/jpeg',.97));
  },{issuer,rows,period,color});
  return Buffer.from(bytes);
}
async function saveJpeg(page,file,issuer,rows,period,color){
  await writeFile(file,await renderJpeg(page,issuer,rows,period,color));
}
function imagePdf(jpegs,imageWidth=1800,imageHeight=1180){
  const objects=[];const add=value=>(objects.push(Buffer.isBuffer(value)?value:Buffer.from(value,'latin1')),objects.length);
  const catalog=add(''),pagesId=add(''),pageRefs=[];
  for(const [i,jpeg] of jpegs.entries()){
    const image=add(Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,'latin1'),
      jpeg,Buffer.from('\nendstream','latin1')
    ]));
    const stream=Buffer.from(imageWidth===1240&&imageHeight===1754?'q 595 0 0 842 0 0 cm /Im0 Do Q':'q 595 0 0 390 0 226 cm /Im0 Do Q','latin1');
    const content=add(Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`,'latin1'),stream,Buffer.from('\nendstream','latin1')]));
    pageRefs.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog-1]=Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`,'latin1');
  objects[pagesId-1]=Buffer.from(`<< /Type /Pages /Kids [${pageRefs.map(id=>`${id} 0 R`).join(' ')}] /Count ${pageRefs.length} >>`,'latin1');
  let out=Buffer.from('%PDF-1.4\n','latin1');const offsets=[0];
  objects.forEach((body,i)=>{offsets.push(out.length);out=Buffer.concat([out,Buffer.from(`${i+1} 0 obj\n`,'latin1'),body,Buffer.from('\nendobj\n','latin1')]);});
  const xref=out.length;const table=Buffer.from(`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,'latin1');
  return Buffer.concat([out,table]);
}

await rm(ROOT,{recursive:true,force:true});
await mkdir(join(ROOT,'valid'),{recursive:true});
await mkdir(join(ROOT,'invalid'),{recursive:true});
await mkdir(join(ROOT,'assets'),{recursive:true});
const browser=await chromium.launch({headless:true});
const page=await browser.newPage();
const manifest={synthetic:true,history_start:HISTORY_START,history_end:HISTORY_END,years:3,transactions_per_bank:MONTHS*PER_MONTH,banks:[],invalid:[]};
try{
  for(let i=0;i<banks.length;i++){
    const bank=banks[i],rows=truthFor(bank,i),directory=join(ROOT,'valid');
    let files=[];
    if(bank.format==='csv-comma'){
      const matrix=[[bank.issuer,'SYNTHETIC SAMPLE · NO REAL CUSTOMER DATA'],['Fecha','Descripción','Cuenta','Moneda','Importe'],...rows.map(row=>[row.date,row.description,row.account,row.currency,row.amount.toFixed(2)])];
      const path=join(directory,`${bank.id}-2023-2025.csv`);await writeFile(path,csv(matrix));files=[path];
    }else if(bank.format==='xlsx-workbook'){
      const movement=[['Fecha operación','Descripción del movimiento','Cuenta','Moneda','Importe'],...rows.map(row=>[row.date,row.description,row.account,row.currency,row.amount])];
      const path=join(directory,`${bank.id}-2023-2025.xlsx`);await writeFile(path,xlsx([{name:'Resumen',rows:[[bank.issuer],['SYNTHETIC SAMPLE · NO REAL CUSTOMER DATA'],['Periodo','2023-01 / 2025-12']]},{name:'Movimientos',rows:movement}]));files=[path];
    }else if(bank.format==='pdf-digital'||bank.format==='pdf-legacy'){
      const lines=[`${bank.issuer} | SYNTHETIC STATEMENT | 2023-01-01 THROUGH 2025-12-31`,'DATE\tDESCRIPTION\tAMOUNT\tCURRENCY',...rows.map(row=>`${row.date}\t${row.description}\t${row.amount.toFixed(2)}\t${row.currency}`)];
      const path=join(directory,`${bank.id}-2023-2025.pdf`);await writeFile(path,pdf(lines,bank.color));files=[path];
    }else if(bank.format==='jpeg-multipage'){
      for(let part=0;part<6;part++){
        const chunk=rows.slice(part*36,(part+1)*36),start=2023+Math.floor(part*6/12),startMonth=(part*6)%12+1,endMonth=((part*6+5)%12)+1;
        const period=`${start}-${String(startMonth).padStart(2,'0')} TO ${2023+Math.floor((part*6+5)/12)}-${String(endMonth).padStart(2,'0')}`;
        const path=join(directory,`${bank.id}-statement-${part+1}-of-6.jpg`);await saveJpeg(page,path,bank.issuer,chunk,period,bank.color);files.push(path);
      }
    }else if(bank.format==='pdf-scanned-multipage'){
      const pages=[];
      for(let part=0;part<6;part++){
        const chunk=rows.slice(part*36,(part+1)*36),start=2023+Math.floor(part*6/12),startMonth=(part*6)%12+1,endMonth=((part*6+5)%12)+1;
        const period=`${start}-${String(startMonth).padStart(2,'0')} TO ${2023+Math.floor((part*6+5)/12)}-${String(endMonth).padStart(2,'0')}`;
        pages.push(await renderScannedPdfPage(page,bank.issuer,chunk,period,bank.color));
      }
      const path=join(directory,`${bank.id}-2023-2025-scanned.pdf`);await writeFile(path,imagePdf(pages,1240,1754));files=[path];
    }else if(bank.format==='txt-fixed-width'){
      const header=`${'DATE'.padEnd(12)}${'DESCRIPTION'.padEnd(38)}${'ACCOUNT'.padEnd(28)}${'CURRENCY'.padEnd(10)}${'AMOUNT'.padEnd(8)}`;
      const body=rows.map(row=>`${row.date.padEnd(12)}${row.description.padEnd(38)}${row.account.padEnd(28)}${row.currency.padEnd(10)}${row.amount.toFixed(2)}`).join('\n');
      const path=join(directory,`${bank.id}-2023-2025.txt`);await writeFile(path,`${header}\n${body}\n`);files=[path];
    }else if(bank.format==='csv-semicolon-decimal-comma'){
      const matrix=[[bank.issuer,'SYNTHETIC TEST ONLY'],['Fecha movimiento','Concepto','Débito','Crédito','Moneda','Cuenta'],...rows.map(row=>[row.date,row.description,...moneyCell(row,true,','),row.currency,row.account])];
      const path=join(directory,`${bank.id}-2023-2025.csv`);await writeFile(path,csv(matrix,';'));files=[path];
    }else if(bank.format==='xlsx-debit-credit-multicurrency'){
      const movement=[['Fecha','Concepto','Débito','Crédito','Divisa','Producto'],...rows.map(row=>[row.date,row.description,...moneyCell(row,true,'.'),row.currency,row.account])];
      const path=join(directory,`${bank.id}-2023-2025.xlsx`);await writeFile(path,xlsx([{name:'Portada',rows:[[bank.issuer],['Synthetic test only'],['Period','2023 to 2025']]},{name:'Detalle mensual',rows:movement}]));files=[path];
    }else if(bank.format==='txt-tab-primitive'){
      const matrix=[['Fecha','Glosa','Importe firmado','Divisa','Cuenta'],...rows.map(row=>[row.date,row.description,row.amount.toFixed(2),row.currency,row.account])];
      const path=join(directory,`${bank.id}-2023-2025.txt`);await writeFile(path,matrix.map(row=>row.join('\t')).join('\n')+'\n');files=[path];
    }else if(bank.format==='csv-headerless'){
      const path=join(directory,`${bank.id}-2023-2025.csv`);await writeFile(path,rows.map(row=>`${row.date},${row.description},${row.amount.toFixed(2)},${row.currency},${row.account}`).join('\n')+'\n');files=[path];
    }
    manifest.banks.push({id:bank.id,institution:bank.issuer,account:bank.account,format:bank.format,files:files.map(file=>file.slice(ROOT.length+1)),row_count:rows.length,history_start:HISTORY_START,history_end:HISTORY_END,currencies:[...new Set(rows.map(row=>row.currency))],truth:rows});
  }
  const invalid=join(ROOT,'invalid');
  const blanks=[['blank.csv',[]],['blank.txt',[]],['blank.pdf',[]],['blank.jpg',[]],['blank.xlsx',[]],['header-only.csv',['Fecha,Descripción,Importe,Moneda']],['header-only.txt',['FECHA\tDESCRIPCION\tIMPORTE\tMONEDA']],['no-movements.csv',['Banco Demo Ficticio','Fecha,Descripción,Importe,Moneda','TOTAL,RESUMEN,0,UYU']]];
  for(const [name,lines] of blanks){const path=join(invalid,name);await writeFile(path,lines.join('\n'));manifest.invalid.push({file:`invalid/${name}`,case:name.startsWith('blank')?'empty-file':name.startsWith('header')?'headers-without-data':'summary-without-movements'});}
  const staticCases={
    'corrupt.pdf':Buffer.from('%PDF-1.7\n<< /Type /Catalog /Pages [','ascii'),
    'corrupt.jpg':Buffer.from([0xff,0xd8,0xff,0xe0,0,0x10,0x4a,0x46,0x49,0x46]),
    'corrupt.xlsx':Buffer.from([0x50,0x4b,0x03,0x04,0x00,0x00,0x00]),
    'unsupported.zip':Buffer.from([0x50,0x4b,0x03,0x04]),
    'wrong-extension.jpg':Buffer.from('%PDF-1.4\nnot a jpeg','ascii'),
    'partial-valid-and-bad-rows.csv':Buffer.from('Date,Description,Amount,Currency\n2024-04-03,SUPERMERCADO FICTICIO,-38.40,UYU\nnot-a-date,unknown,broken,UYU\n2024-04-20,SALARIO DEMO,42800,UYU\n','utf8'),
    'ambiguous-dollar.csv':Buffer.from('Fecha,Descripción,Importe\n2025-02-03,COMPRA DEMO,$125.00\n','utf8'),
    'malformed-quotes.csv':Buffer.from('Fecha,Descripción,Importe,Moneda\n2024-02-03,"SUPERMERCADO, SIN CIERRE,-38.40,UYU\n','utf8'),
    'duplicate-small-statement.csv':Buffer.from('Fecha,Descripción,Importe,Moneda\n2025-03-01,COMPRA REPETIDA,-50.00,UYU\n2025-03-01,COMPRA REPETIDA,-50.00,UYU\n','utf8'),
    'not-a-statement.txt':Buffer.from('PLAN DE PRUEBAS\nLlamar al proveedor los lunes.\nNo hay cuenta, fecha de movimiento ni moneda.\n','utf8'),
    'unsupported.docx':Buffer.from('This fixture is deliberately not a supported statement format.','utf8')
  };
  for(const [name,bytes] of Object.entries(staticCases)){await writeFile(join(invalid,name),bytes);manifest.invalid.push({file:`invalid/${name}`,case:name.replace(/\.(pdf|jpg|xlsx|zip|csv|txt|docx)$/,'' )});}

  const menu=pdf(['CAFETERIA DE PRUEBA | MENU DE TEMPORADA','NO ES UN ESTADO DE CUENTA','Cafe 4.50','Sandwich 8.00','Agua 2.00'],'#7c4d26');
  await writeFile(join(invalid,'unrelated-menu.pdf'),menu);manifest.invalid.push({file:'invalid/unrelated-menu.pdf',case:'non-financial-pdf'});
  const car=await readFile(CAR);await writeFile(join(invalid,'unrelated-car.jpg'),car);manifest.invalid.push({file:'invalid/unrelated-car.jpg',case:'public-domain-unrelated-photo'});
  for(const [source,name,caseName] of [
    [join(ROOT,'..','assets','dog-on-road.jpg'),'unrelated-dog.jpg','public-domain-unrelated-dog-photo'],
    [join(ROOT,'..','assets','historic-building.jpg'),'unrelated-historic-building.jpg','public-domain-unrelated-building-photo']
  ]){
    const bytes=await readFile(source);await writeFile(join(invalid,name),bytes);manifest.invalid.push({file:`invalid/${name}`,case:caseName});
  }
  await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=700;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,1000,700);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));window.__blank=Array.from(new Uint8Array(await blob.arrayBuffer()));
    const noise=document.createElement('canvas');noise.width=700;noise.height=500;const n=noise.getContext('2d'),img=n.createImageData(700,500);let seed=4781;for(let i=0;i<img.data.length;i+=4){seed=(seed*48271)%2147483647;const v=seed%256;img.data[i]=v;img.data[i+1]=(v*3)%256;img.data[i+2]=(v*7)%256;img.data[i+3]=255;}n.putImageData(img,0,0);const b=await new Promise(resolve=>noise.toBlob(resolve,'image/jpeg',.86));window.__noise=Array.from(new Uint8Array(await b.arrayBuffer()));
  });
  for(const [name,key,description] of [['blank-page.jpg','__blank','white-page-no-data'],['random-noise.jpg','__noise','unreadable-image-no-text']]){
    const bytes=await page.evaluate(key=>window[key],key);await writeFile(join(invalid,name),Buffer.from(bytes));manifest.invalid.push({file:`invalid/${name}`,case:description});
  }
}finally{await browser.close();}

const truth={synthetic:true,period:{start:HISTORY_START,end:HISTORY_END,years:3},banks:Object.fromEntries(manifest.banks.map(bank=>[bank.id,bank.truth]))};
for(const bank of manifest.banks) delete bank.truth;
await writeFile(join(ROOT,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile(join(ROOT,'ground-truth.json'),JSON.stringify(truth,null,2)+'\n');
await writeFile(join(ROOT,'README.md'),`# Aurora first-pass ingestion fixtures\n\nAll statements in this folder are generated and fictional. They contain **three full years: 2023-01-01 through 2025-12-31**, six transactions per month for each of ten fictional banks (2,160 valid rows total). No customer statement is used. Each institution has a different layout; both polished and primitive exports are included, including a six-page scanned PDF and six separate JPEG pages.\n\nRun node e2e-aurora/generate-first-pass-fixtures.mjs to regenerate the files. The independent expected values are in ground-truth.json; the test agent never receives that file. Valid statement files are under valid/; empty, damaged, unrelated, ambiguous and partially readable cases are under invalid/.\n\nThe unrelated automobile image is a public-domain U.S. Fish and Wildlife Service photograph, [Car on street.jpg](https://commons.wikimedia.org/wiki/File:Car_on_street.jpg). Other unrelated photos are a CC0 dog photo and a public-domain historic building photo from Wikimedia Commons. They are included only as non-financial Vision negative cases.\n`);
console.log(`Generated ${manifest.banks.length} fictional bank histories, ${manifest.banks.reduce((n,b)=>n+b.row_count,0)} transactions across ${MONTHS/12} years, and ${manifest.invalid.length} negative/error cases at ${ROOT}`);
