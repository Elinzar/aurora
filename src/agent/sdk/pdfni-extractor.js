/* AGENT/SDK/PDFNI EXTRACTOR */

/*
 * Optional digital-PDF table extractor used as a geometry hint alongside
 * PDF.js. The importer validates its cell text against PDF.js before using it.
 *
 * pdfni reports page-local table cells in PDF points. The adapter preserves
 * those cell texts and boxes, adds stable source references, and combines a
 * one-cell description continuation with the preceding transaction while
 * retaining both original segments and both source rows.
 *
 * `confidence` is a deterministic layout heuristic, not a calibrated
 * probability and not an OCR confidence. pdfni does not expose confidence
 * scores. Scanned/image-only PDFs remain outside this module's scope.
 */

import { plainText } from '../../util/text.js';

const PDFNI_MODULE = new URL('../../../vendor/pdfni/pdfni.js', import.meta.url);
const PDFNI_WASM = new URL('../../../vendor/pdfni/pdfni_bg.wasm', import.meta.url);

/** @type {Promise<any>|null} */
let loading = null;

/** Load only the local vendored web package; Deno reads the same local WASM. */
async function pdfni(){
  if(!loading){
    loading = import(/* @vite-ignore */ PDFNI_MODULE.href).then(async module => {
      const deno = /** @type {any} */ (globalThis).Deno;
      const wasmInput = deno?.readFile
        ? await deno.readFile(PDFNI_WASM)
        : PDFNI_WASM;
      await module.default({ module_or_path:wasmInput });
      return module;
    }).catch(error => {
      loading = null;
      throw error;
    });
  }
  return loading;
}

/** @param {ArrayBuffer|ArrayBufferView|Uint8Array} value */
function bytesOf(value){
  if(value instanceof Uint8Array) return value;
  if(value instanceof ArrayBuffer) return new Uint8Array(value);
  if(ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError('extractPdfTables espera bytes PDF en Uint8Array, ArrayBuffer o vista.');
}

/** @param {any} box */
function boxOf(box){
  if(!box || ![box.left,box.top,box.right,box.bottom].every(Number.isFinite)) return null;
  return { left:box.left, top:box.top, right:box.right, bottom:box.bottom };
}

/** @param {string} method */
function confidenceOf(method){
  if(method === 'lattice') return 0.98;
  if(method === 'text') return 0.90;
  return 0.75;
}

/** @param {string} value */
function headerKey(value){
  return plainText(value, { compat:true }).trim();
}

/** @param {any[]} cells @returns {{date:number,description:number,amount:number,amountColumns:number[],currency:number}} */
function columnsOf(cells){
  const columns = { date:-1, description:-1, amount:-1, amountColumns:[], currency:-1 };
  for(let i=0;i<cells.length;i++){
    const key = headerKey(cells[i]?.text);
    if(columns.date < 0 && /^(date|fecha|transaction date|fecha operacion)$/.test(key)) columns.date = i;
    if(columns.description < 0 && /(description|detail|detalle|concept|concepto|glosa|movimiento|merchant|memo)/.test(key)) columns.description = i;
    if(/^(amount|importe|monto|valor|debit|credit|debito|credito|cargo|abono)$/.test(key)){
      if(columns.amount < 0) columns.amount = i;
      columns.amountColumns.push(i);
    }
    if(columns.currency < 0 && /^(cur|ccy|currency|moneda|divisa)$/.test(key)) columns.currency = i;
  }
  return columns;
}

/** @param {string} value */
function looksLikeDate(value){
  const s = String(value || '').trim();
  return /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(s) || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(s);
}

/** @param {string} value */
function startsWithDate(value){
  const s=String(value || '').trim();
  return /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:\s|$)/.test(s) || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}(?:\s|$)/.test(s);
}

/** @param {string} value */
function looksLikeAmount(value){
  const s = String(value || '').trim();
  return /^[\s(+-]*[$€£]?\s*\d[\d.,\s]*\)?$/.test(s);
}

/** @param {any} a @param {any} b */
function unionBox(a,b){
  if(!a) return b;
  if(!b) return a;
  return {
    left:Math.min(a.left,b.left), top:Math.min(a.top,b.top),
    right:Math.max(a.right,b.right), bottom:Math.max(a.bottom,b.bottom)
  };
}

/** @param {any} row */
function nonemptyIndexes(row){
  const out=[];
  for(let i=0;i<(row?.cells?.length || 0);i++) if(row.cells[i].text.trim()) out.push(i);
  return out;
}

/**
 * @param {any} previous
 * @param {any} orphan
 * @param {{date:number,description:number,amount:number,amountColumns:number[],currency:number}} columns
 */
function isDescriptionContinuation(previous,orphan,columns){
  const filled = nonemptyIndexes(orphan);
  if(filled.length !== 1 || columns.description < 0 || filled[0] !== columns.description) return false;
  const continuationText=orphan.cells[columns.description].text.trim();
  if(startsWithDate(continuationText)) return false;
  if(/^(?:(?:opening|closing|initial|ending)\s+balance|(?:saldo|balance)\s+(?:inicial|final|de apertura|de cierre|opening|closing))\b/i.test(continuationText)) return false;
  if(columns.date < 0 || !looksLikeDate(previous.cells[columns.date]?.text)) return false;
  if(columns.amountColumns.length && !columns.amountColumns.some(index=>looksLikeAmount(previous.cells[index]?.text))) return false;
  if(columns.currency >= 0 && !previous.cells[columns.currency]?.text.trim()) return false;
  return true;
}

/** @param {any} rawCell @param {number} pageIndex @param {number} tableIndex @param {number} rowIndex @param {number} columnIndex @param {number} confidence */
function makeCell(rawCell,pageIndex,tableIndex,rowIndex,columnIndex,confidence){
  const text = typeof rawCell?.text === 'string' ? rawCell.text : '';
  const rawBox = boxOf(rawCell?.bbox);
  const sourceRef = { pageIndex, tableIndex, rowIndex, columnIndex, bbox:rawBox };
  const segment = { text, sourceRef, bbox:rawBox };
  return {
    text,
    bbox:text.trim() ? rawBox : null,
    confidence:text.trim() ? confidence : 0,
    confidenceKind:'layout-heuristic',
    segments:text.trim() ? [segment] : [],
    sourceRefs:[sourceRef]
  };
}

/** @param {any[]} rawRows @param {number} pageIndex @param {number} tableIndex @param {number} baseConfidence */
function makeRows(rawRows,pageIndex,tableIndex,baseConfidence){
  return (rawRows || []).map((rawRow,rowIndex) => {
    const cells = (rawRow || []).map((cell,columnIndex) => makeCell(cell,pageIndex,tableIndex,rowIndex,columnIndex,baseConfidence));
    return {
      sourceRowIndex:rowIndex,
      confidence:baseConfidence,
      cells,
      sourceRefs:cells.flatMap(cell => cell.sourceRefs)
    };
  });
}

/** @param {any[]} rows @param {number} baseConfidence */
function joinDescriptionContinuations(rows,baseConfidence){
  if(rows.length < 3) return rows;
  const columns = columnsOf(rows[0].cells);
  if(columns.description < 0 || columns.date < 0) return rows;
  const out=[];
  for(const row of rows){
    const previous=out[out.length-1];
    if(previous && isDescriptionContinuation(previous,row,columns)){
      const target=previous.cells[columns.description];
      const continuation=row.cells[columns.description];
      target.text += `\n${continuation.text}`;
      target.bbox = unionBox(target.bbox,continuation.bbox);
      target.confidence = Math.min(target.confidence,continuation.confidence,baseConfidence*0.9);
      target.segments.push(...continuation.segments);
      target.sourceRefs.push(...continuation.sourceRefs);
      previous.sourceRefs.push(...row.sourceRefs);
      previous.confidence=Math.min(previous.confidence,row.confidence,target.confidence);
      previous.continuationRows=(previous.continuationRows || 0)+1;
      continue;
    }
    out.push(row);
  }
  return out;
}

/**
 * Extract digital PDF tables without OCR.
 *
 * @param {ArrayBuffer|ArrayBufferView|Uint8Array} input PDF bytes.
 * @param {{mode?:'auto'|'ruled'|'borderless'}} [options]
 * @returns {Promise<{pages:Array<{pageIndex:number,width:number,height:number,tables:Array<any>}>,confidenceKind:string} >}
 */
export async function extractPdfTables(input,options={}){
  const bytes=bytesOf(input);
  if(!bytes.length) throw new TypeError('El PDF está vacío.');
  const mode=['auto','ruled','borderless'].includes(options.mode || 'auto') ? options.mode || 'auto' : 'auto';
  const module=await pdfni();
  const raw=JSON.parse(module.extract_tables_from_pdf(bytes,JSON.stringify({mode})));
  if(!raw || !Array.isArray(raw.pages)) throw new Error('pdfni devolvió una respuesta de páginas inválida.');
  const pages=raw.pages.map((page,pagePosition) => ({
    pageIndex:Number.isInteger(page.index) ? page.index : pagePosition,
    width:Number(page.width) || 0,
    height:Number(page.height) || 0,
    tables:(page.tables || []).map((table,tableIndex) => {
      const confidence=confidenceOf(table.extraction_method);
      const rows=joinDescriptionContinuations(makeRows(table.data,page.index ?? pagePosition,tableIndex,confidence),confidence);
      return {
        tableIndex,
        method:table.extraction_method || 'unknown',
        bbox:boxOf(table.bbox),
        confidence,
        confidenceKind:'layout-heuristic',
        rowCount:rows.length,
        columnCount:Number(table.n_cols) || Math.max(0,...rows.map(row=>row.cells.length)),
        rows
      };
    })
  }));
  return { pages, confidenceKind:'layout-heuristic' };
}
