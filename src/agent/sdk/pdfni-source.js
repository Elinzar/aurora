/* Optional extraction stays behind PDF.js text detection. A scan-only PDF
   never initializes pdfni; adapter failures leave the existing text geometry
   available to the caller. */
export async function optionalPdfniTables(decoded, bytes, extractPdfni){
  if(!decoded?.ok || !Array.isArray(decoded.items) || !decoded.items.some(item=>String(item?.str||'').trim())) return null;
  if(typeof extractPdfni !== 'function') return null;
  try{
    const result=await extractPdfni(bytes);
    return result&&Array.isArray(result.pages)?result:null;
  }catch{
    return null;
  }
}
