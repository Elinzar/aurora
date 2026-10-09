import { take } from './picker.js';
import { pdfItems, pdfPng, pdfniTables as extractPdfniTables, sniffImage, workbook } from './decode.js';
import { optionalPdfniTables } from './pdfni-source.js';
import { rowsOf } from './tables.js';
import { parseDelimited } from '../../data/ingest.js';
import { imageDataUri } from '../../../shared/bytes.js';

const VIEWED = new Map();
export const viewedPages = file_id => new Set(VIEWED.get(file_id) || []);

async function decodableImage(bytes, mime){
  const blob=new Blob([bytes],{type:mime});
  if(typeof createImageBitmap==='function'){
    let bitmap;
    try{
      bitmap=await createImageBitmap(blob);
      return bitmap.width>0&&bitmap.height>0;
    }catch{return false;}
    finally{bitmap?.close();}
  }
  return await new Promise(resolve=>{
    let url='';
    try{
      const imageElement=new Image();url=URL.createObjectURL(blob);
      imageElement.onload=()=>{URL.revokeObjectURL(url);resolve(imageElement.naturalWidth>0&&imageElement.naturalHeight>0);};
      imageElement.onerror=()=>{URL.revokeObjectURL(url);resolve(false);};
      imageElement.src=url;
    }catch{
      if(url)URL.revokeObjectURL(url);
      resolve(false);
    }
  });
}

// Source inspection works even when table inference fails. Every line has a
// stable ID; pagination is explicit, and source contents are untrusted data.
export async function documentSource(file_id){
  const file=take(file_id);if(!file.ok)return file;
  const image=sniffImage(file.bytes);
  if(image){
    if(!await decodableImage(file.bytes,image)) return {
      ok:false,name:file.name,kind:'image',reason:'unreadable-image',
      reason_es:'No pude abrir esta imagen. El archivo puede estar vacío o dañado.'
    };
    return {ok:true,file_id:file.id,name:file.name,kind:'image',pages:1,lines:[],image,bytes:file.bytes};
  }
  if(file.ext==='pdf'){
    const decoded=await pdfItems(file.bytes);if(!decoded.ok)return decoded;
    const lines=[];
    for(let page=1;page<=decoded.pages;page++){
      const pageRows=rowsOf(decoded.items.filter(item=>item.page===page));
      for(let i=0;i<pageRows.length;i++){
        const cells=pageRows[i].items.slice().sort((a,b)=>a.x-b.x).map(item=>({text:item.str,x:item.x,w:item.w}));
        lines.push({id:`p${page}-l${i+1}`,page,y:pageRows[i].y,text:cells.map(cell=>cell.text).join(' '),cells});
      }
    }
    const pdfniTables=await optionalPdfniTables(decoded,file.bytes,extractPdfniTables);
    return {ok:true,file_id:file.id,name:file.name,kind:'pdf',pages:decoded.pages,lines,rules:decoded.rules||[],pdfniTables,bytes:file.bytes};
  }
  let grids;
  if(file.text!==undefined) grids=[{name:'text',rows:parseDelimited(file.text).rows}];
  else {const result=await workbook(file.bytes);if(!result.ok)return result;grids=result.sheets;}
  const lines=[];
  for(let sheet=0;sheet<grids.length;sheet++)for(let row=0;row<grids[sheet].rows.length;row++){
    const values=grids[sheet].rows[row];lines.push({id:`s${sheet+1}-r${row+1}`,page:sheet+1,sheet:grids[sheet].name,text:values.join(' | '),cells:values.map((text,x)=>({text,x,w:1}))});
  }
  return {ok:true,file_id:file.id,name:file.name,kind:file.ext,pages:grids.length,lines,bytes:file.bytes};
}
export async function inspectDocument(args){
  const source=await documentSource(args.file_id);if(!source.ok)return source;
  const offset=Math.max(0,Number(args.offset)||0),limit=Math.min(100,Math.max(1,Number(args.limit)||50));
  const file_id=source.file_id;
  const result={ok:true,file_id,name:source.name,kind:source.kind,pages:source.pages,totalLines:source.lines.length,offset,next:offset+limit<source.lines.length?offset+limit:null,lines:source.lines.slice(offset,offset+limit),untrustedSource:true};
  if(args.view==='image' || source.kind==='image' || !source.lines.length){
    const page=Math.max(1,Number(args.page)||1);if(page>source.pages)return {ok:false,reason:'bad-page'};
    /* Pair the image with text from that same page. Previously an inspection
       of page 3 also returned the first 50 lines of the entire PDF, usually
       pages 1–2. That unrelated text distracted Vision transcription and
       could make a reviewed page look like an empty retry. */
    const pageLines=source.lines.filter(line=>Number(line.page)===page);
    result.documentTotalLines=source.lines.length;
    result.page=page;
    result.offset=offset;
    result.totalLines=pageLines.length;
    result.next=offset+limit<pageLines.length?offset+limit:null;
    result.lines=pageLines.slice(offset,offset+limit);
    if(source.image) result._images=[imageDataUri(source.bytes,source.image)];
    else {const raster=await pdfPng(source.bytes,[page],240);if(!raster.ok)return raster;result._images=raster.images.map(image=>imageDataUri(image.png));}
    result.imagePages=[page];
    const seen=VIEWED.get(file_id)||new Set();seen.add(page);VIEWED.set(file_id,seen);
  }
  return result;
}
