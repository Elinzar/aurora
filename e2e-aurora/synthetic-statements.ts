import type { Page } from '@playwright/test';

export type SyntheticRow = { date:string; description:string; amount:number; currency:string };

/** Independently computed expected values for the deterministic fixtures. */
export function syntheticTruth(count:number,label='Fictional shop'): SyntheticRow[]{
  return Array.from({length:count},(_,i)=>({
    date:new Date(Date.UTC(2026,8,i+1)).toISOString().slice(0,10),
    description:`${label} ${String(i+1).padStart(3,'0')}`,
    amount:(i%7===0?1:-1)*(125+(i*37)%987)/100,
    currency:'UYU'
  }));
}

export function syntheticCsv(count=220,label='Fictional shop'){
  const truth=syntheticTruth(count,label);
  return ['BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY · ESTADO FICTICIO','Fecha,Detalle,Valor,Moneda',...truth.map(row=>`${row.date},${row.description},${row.amount.toFixed(2)},${row.currency}`)].join('\n');
}

/** A generated, uncompressed PDF with selectable fictional text and multiple pages. */
export function syntheticPdf(count=120,label='Fictional shop'){
  const truth=syntheticTruth(count,label);
  const pages:Array<string[]> = [];
  for(let i=0;i<truth.length;i+=38){
    const rows=truth.slice(i,i+38);
    pages.push(['BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY · ESTADO FICTICIO','Fecha | Detalle | Valor | Moneda',...rows.map(r=>`${r.date}\t${r.description}\t${r.amount.toFixed(2)}\t${r.currency}`)]);
  }
  const net=truth.reduce((sum,row)=>sum+row.amount,0);
  pages[pages.length-1].push(`TOTAL\tTOTAL CONTROL - NOT A MOVEMENT\t${net.toFixed(2)}\tUYU`);
  const objects:string[]=[];
  const push=(body:string)=>{objects.push(body);return objects.length;};
  const catalog=push('');
  const pagesId=push('');
  const font=push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds:number[]=[];
  for(const lines of pages){
    const stream=lines.map((line,i)=>{
      const y=805-i*19;
      const esc=(value:string)=>value.replace(/[()\\]/g,'\\$&');
      const centers=[75,270,455,540];
      const place=(cell:string,j:number)=>`BT /F1 9 Tf ${centers[j]-cell.length*2.25} ${y} Td (${esc(cell)}) Tj ET`;
      if(i===0)return `BT /F1 9 Tf 30 ${y} Td (${esc(line)}) Tj ET`;
      if(i===1)return ['Fecha','Detalle','Valor','Moneda'].map(place).join('\n');
      const [date,description,amount,currency]=line.split('\t');
      return [date,description,amount,currency].map(place).join('\n');
    }).join('\n');
    const content=push(`<< /Length ${Buffer.byteLength(stream,'latin1')} >>\nstream\n${stream}\nendstream`);
    pageIds.push(push(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog-1]=`<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId-1]=`<< /Type /Pages /Kids [${pageIds.map(id=>`${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let pdf='%PDF-1.4\n';
  const offsets=[0];
  objects.forEach((body,i)=>{offsets.push(Buffer.byteLength(pdf,'latin1'));pdf+=`${i+1} 0 obj\n${body}\nendobj\n`;});
  const xref=Buffer.byteLength(pdf,'latin1');
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for(const offset of offsets.slice(1)) pdf+=`${String(offset).padStart(10,'0')} 00000 n \n`;
  pdf+=`trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(pdf,'latin1'));
}

/** Create a real multirow XLSX in the app's vendored SheetJS runtime. */
export async function syntheticXlsx(page:Page,count=120,label='Fictional shop'):Promise<number[]>{
  const generated=await page.evaluate(async ({n,label}:{n:number;label:string})=>{
    const sdk=(window as any).AV.sdk;
    const X=await sdk.sheetjs();
    const rows=[['Fecha','Detalle','Valor','Moneda'],...Array.from({length:n},(_,i)=>{
      const date=new Date(Date.UTC(2026,8,i+1)).toISOString().slice(0,10),amount=(i%7===0?1:-1)*(125+(i*37)%987)/100;
      return [date,`${label} ${String(i+1).padStart(3,'0')}`,amount,'UYU'];
    })];
    const book=X.utils.book_new();
    X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY · ESTADO FICTICIO'],['Synthetic fixture'],[],...rows]),'Fictional ledger');
    X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['No transactions here']]),'Cover');
    return Array.from(new Uint8Array(X.write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer));
  },{n:count,label});
  return generated as number[];
}

/** A 20-row JPEG scan generated from canvas; no image fixture is checked in. */
export async function syntheticVisionJpeg(page:Page,label='Fictional shop',count=20){
  return page.evaluate(async ({label,count})=>{
    const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=1100;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#111';ctx.font='bold 28px sans-serif';ctx.fillText('BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY · ESTADO FICTICIO',70,60);
    ctx.font='22px monospace';
    for(let i=0;i<count;i++){
      const date=new Date(Date.UTC(2026,8,i+1)).toISOString().slice(0,10),amount=(i%7===0?1:-1)*(125+(i*37)%987)/100;
      const line=`${date} ${label} ${String(i+1).padStart(3,'0')} ${amount.toFixed(2)} UYU`;
      ctx.fillText(line,70,120+i*45);
    }
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('canvas JPEG generation failed')),'image/jpeg',0.94));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  },{label,count});
}

/** A PDF with selectable cover text and a scanned JPEG transaction page. */
export async function syntheticMixedScannedPdf(page:Page,label='Fictional shop'){
  const jpeg=Buffer.from(await syntheticVisionJpeg(page,label));
  const objects:Buffer[]=[];
  const add=(value:string|Buffer)=>{objects.push(Buffer.isBuffer(value)?value:Buffer.from(value,'latin1'));return objects.length;};
  const catalog=add('');
  const pages=add('');
  const font=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const image=add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1600 /Height 1100 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),jpeg,Buffer.from('\nendstream')]));
  const coverStream='BT /F1 12 Tf 30 560 Td (BANCO DE LA REPUBLICA ORIENTAL DEL URUGUAY - ESTADO FICTICIO - FICTIONAL COVER 2026) Tj ET';
  const coverContent=add(`<< /Length ${Buffer.byteLength(coverStream,'latin1')} >>\nstream\n${coverStream}\nendstream`);
  const scanStream='q 842 0 0 579 0 0 cm /Im0 Do Q\nBT /F1 9 Tf 20 585 Td (FICTIONAL SCAN 2026) Tj ET';
  const scanContent=add(`<< /Length ${Buffer.byteLength(scanStream,'latin1')} >>\nstream\n${scanStream}\nendstream`);
  const coverPage=add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${coverContent} 0 R >>`);
  const scanPage=add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im0 ${image} 0 R >> >> /Contents ${scanContent} 0 R >>`);
  objects[catalog-1]=Buffer.from(`<< /Type /Catalog /Pages ${pages} 0 R >>`);
  objects[pages-1]=Buffer.from(`<< /Type /Pages /Kids [${coverPage} 0 R ${scanPage} 0 R] /Count 2 >>`);
  const chunks:Buffer[]=[Buffer.from('%PDF-1.4\n')],offsets=[0];let length=chunks[0].length;
  objects.forEach((body,i)=>{offsets.push(length);const head=Buffer.from(`${i+1} 0 obj\n`),tail=Buffer.from('\nendobj\n');chunks.push(head,body,tail);length+=head.length+body.length+tail.length;});
  const xref=length;let table=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for(const offset of offsets.slice(1)) table+=`${String(offset).padStart(10,'0')} 00000 n \n`;
  chunks.push(Buffer.from(`${table}trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Uint8Array.from(Buffer.concat(chunks));
}
