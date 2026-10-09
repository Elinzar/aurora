/* AGENT/SDK/DECODE */

/* ================================================================
   DECODING, IN THE RUNTIME THAT IS RUNNING
   ------------------------------------------------------------
   A bank statement arrives as one of five shapes: a delimited text
   file, a workbook, a digital PDF, a scanned PDF, or an image. Text,
   tables and workbooks are decoded here, in the page, from `vendor/` — with no
   dependency on a host process, a window, or a network.

   Photographs and scanned PDF pages go to ChatGPT Vision as image inputs.
   Aurora does not bundle a second image-recognition model.

   That is the change that decides whether this is an agent or a
   report. Previously the decoders lived in the Deno host, which meant
   that in any other runtime the model was told, truthfully but
   uselessly, that reading an Excel "necesitaba la app instalada". Now
   the decoder is the same code in every runtime, and the host — when
   there is one — is down to what only it can do: open a native
   dialog, read a real path, hold a token, show a window.

   The row assembly does NOT live here. `tables.js` owns what a cell
   is and how a PDF's scattered glyph runs become a table, so the
   scanned path and the digital path cannot disagree about a cell.

   Everything is loaded lazily. The instrument boots with none of it,
   and an app that never opens a file never downloads a byte of it.
   ================================================================ */

/* ---------------------------------------------------------------
   Loading the vendored libraries
   --------------------------------------------------------------- */

/** `/vendor` resolved against this module, so the path is right under the
 *  dev server, the Deno host and Playwright without any configuration.
 *
 *  Three levels, not two. This file is at `/src/agent/sdk/decode.js`, so
 *  `../` is `/src/agent/`, `../../` is `/src/`, and `../../vendor/` resolved
 *  to `/src/vendor/` — a 404 for every decoder, reported as "this PDF could
 *  not be opened" rather than as a missing file. */
const VENDOR = new URL('../../../vendor/', import.meta.url);
/** @param {string} rel */
const asset = (rel) => new URL(rel, VENDOR).href;

/** @type {Record<string, any>} */
const LOADING = {};

/** Which vendored files are actually present, so a failure can say which.
 *  @param {string} rel */
async function present(rel){
  try {
    const res = await fetch(asset(rel), { method: 'HEAD' });
    return res.ok;
  } catch { return false; }
}

/** SheetJS is UMD: it attaches to `window` and cannot be `import()`ed. So it
 *  is loaded as a script, once, and read off the global — the same shape a
 *  CDN build would have had. */
function script(rel, globalName){
  if(!LOADING[rel]){
    LOADING[rel] = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = asset(rel);
      el.async = true;
      el.onload = () => {
        const g = /** @type {any} */ (globalThis)[globalName];
        if(!g){
          reject(new Error('Se cargó ' + rel + ' pero no registró ' + globalName + '.'));
          return;
        }
        resolve(g);
      };
      el.onerror = () => reject(new Error('No está el archivo ' + rel + ' en /vendor. Verificá la instalación.'));
      document.head.appendChild(el);
    }).catch((e) => { LOADING[rel] = null; throw e; });
  }
  return LOADING[rel];
}

const xlsx = () => script('xlsx/xlsx.full.min.js', 'XLSX');

/** pdf.js is a real ES module, so it is imported — but the worker path has
 *  to be told before the first `getDocument`, and pdf.js resolves the worker
 *  against the document, so an absolute URL is the only form that is correct
 *  from every module in the tree. */
function pdfjs(){
  if(!LOADING.pdfjs){
    LOADING.pdfjs = import(/* @vite-ignore */ asset('pdfjs/pdf.min.mjs')).then((m) => {
      if(m.GlobalWorkerOptions) m.GlobalWorkerOptions.workerSrc = asset('pdfjs/pdf.worker.min.mjs');
      return m;
    }).catch((e) => { LOADING.pdfjs = null; throw e; });
  }
  return LOADING.pdfjs;
}

/** Load the optional table adapter only after a born-digital PDF is opened. */
function pdfniExtractor(){
  if(!LOADING.pdfniExtractor){
    LOADING.pdfniExtractor = import(/* @vite-ignore */ new URL('./pdfni-extractor.js', import.meta.url).href)
      .then(module => {
        if(typeof module.extractPdfTables !== 'function') throw new Error('El adaptador pdfni no expone extractPdfTables.');
        return module.extractPdfTables;
      })
      .catch(error => { LOADING.pdfniExtractor = null; throw error; });
  }
  return LOADING.pdfniExtractor;
}
/** @param {Uint8Array} bytes */
async function pdfniTables(bytes){
  const extract = await pdfniExtractor();
  return await extract(bytes);
}

/** Report what is missing, in a sentence a person can act on. */
async function decoderInventory(){
  const rows = [
    ['hojas de cálculo (XLSX, XLS, ODS)', 'xlsx/xlsx.full.min.js'],
    ['PDF con texto e imágenes', 'pdfjs/pdf.min.mjs']
  ];
  const out = [];
  for(const [what, file] of rows){
    if(!(await present(file))) out.push(what);
  }
  return out;
}

/* ---------------------------------------------------------------
   PDF · the text layer, with the coordinates that make a table
   --------------------------------------------------------------- */

/** pdf.js takes ownership of the buffer it is handed and detaches it, so it
 *  always gets a copy. A second read of the same staged file therefore still
 *  works — which it did not when the bytes were reused in place. */
async function openPdf(bytes){
  const lib = await pdfjs();
  return lib.getDocument({ data: new Uint8Array(bytes.slice()), isEvalSupported: false }).promise;
}

/** Collect only long, axis-aligned PDF path segments. PDF.js exposes
 *  normalized path operations through getOperatorList; unsupported curves are
 *  skipped so logos and illustrations cannot manufacture table boundaries. */
function pdfVectorRules(operatorList, OPS, pageNumber){
  if(!operatorList||!OPS)return [];
  const rules=[],stack=[];
  let ctm=[1,0,0,1,0,0],lineWidth=1,current=null,subpath=null;
  const multiply=(a,b)=>[
    a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],
    a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],
    a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]
  ];
  const point=(x,y)=>({x:ctm[0]*x+ctm[2]*y+ctm[4],y:ctm[1]*x+ctm[3]*y+ctm[5]});
  const add=(a,b)=>{
    if(!a||!b)return;
    const dx=Math.abs(b.x-a.x),dy=Math.abs(b.y-a.y),length=Math.max(dx,dy);
    if(length<28||Math.min(dx,dy)>2.5)return;
    rules.push({page:pageNumber,x1:a.x,y1:a.y,x2:b.x,y2:b.y,width:Math.max(0,lineWidth)});
  };
  const parsePath=(pathOps,pathArgs)=>{
    let cursor=0,at=null,start=null;
    const take=()=>Number(pathArgs?.[cursor++])||0;
    for(const op of pathOps||[]){
      if(op===OPS.moveTo){at=point(take(),take());start=at;}
      else if(op===OPS.lineTo){const next=point(take(),take());add(at,next);at=next;}
      else if(op===OPS.rectangle){
        const x=take(),y=take(),w=take(),h=take(),a=point(x,y),b=point(x+w,y),c=point(x+w,y+h),d=point(x,y+h);
        add(a,b);add(b,c);add(c,d);add(d,a);at=a;start=a;
      }else if(op===OPS.closePath){add(at,start);at=start;}
      else if(op===OPS.curveTo){const x1=take(),y1=take(),x2=take(),y2=take();at=point(take(),take());}
      else if(op===OPS.curveTo2){take();take();at=point(take(),take());}
      else if(op===OPS.curveTo3){take();take();at=point(take(),take());}
    }
  };
  const fnArray=operatorList.fnArray||[],argsArray=operatorList.argsArray||[];
  for(let i=0;i<fnArray.length;i++){
    const fn=fnArray[i],args=argsArray[i]||[];
    if(fn===OPS.save){stack.push({ctm:ctm.slice(),lineWidth});continue;}
    if(fn===OPS.restore){const saved=stack.pop();if(saved){ctm=saved.ctm;lineWidth=saved.lineWidth;}continue;}
    if(fn===OPS.transform&&args.length>=6){ctm=multiply(ctm,args.slice(0,6).map(Number));continue;}
    if(fn===OPS.setLineWidth){lineWidth=Number(args[0])||lineWidth;continue;}
    if(fn===OPS.constructPath){parsePath(args[0],args[1]);continue;}
    if(fn===OPS.moveTo){current=point(args[0],args[1]);subpath=current;continue;}
    if(fn===OPS.lineTo){const next=point(args[0],args[1]);add(current,next);current=next;continue;}
    if(fn===OPS.rectangle){parsePath([OPS.rectangle],args);continue;}
    if(fn===OPS.closePath){add(current,subpath);current=subpath;}
  }
  return rules;
}

/**
 * Glyph runs with their page coordinates, in PDF user space.
 * @param {Uint8Array} bytes
 * @returns {Promise<any>}
 */
async function pdfItems(bytes){
  let doc;
  try { doc = await openPdf(bytes); }
  catch (e){ return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) }; }
  const items = [], rules=[];
  try {
    const lib=await pdfjs();
    for(let p = 1; p <= doc.numPages; p++){
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      if(content.items?.some(item=>String(item.str||'').trim())){
        try{rules.push(...pdfVectorRules(await page.getOperatorList(),lib.OPS,p));}catch{/* optional vector evidence */}
      }
      for(const it of content.items){
        const str = String(it.str || '');
        if(!str.trim()) continue;
        const t = it.transform || [];
        items.push({
          page: p,
          str,
          x: t.length > 4 ? t[4] : 0,
          y: t.length > 5 ? t[5] : 0,
          w: it.width || 0,
          h: it.height || Math.abs(t[3] || 10)
        });
      }
    }
    return { ok: true, pages: doc.numPages, items, rules };
  } finally {
    try { await doc.destroy(); } catch { /* already gone */ }
  }
}

/* ---------------------------------------------------------------
   PDF · pages as images for ChatGPT Vision
   --------------------------------------------------------------- */

/** PDF user space is 72 units to the inch; that ratio is the whole of the
 *  dpi→scale conversion and getting it wrong squashes every page. */
const scaleOf = (dpi) => (dpi || 150) / 72;

/**
 * @param {Uint8Array} bytes
 * @param {number[]} pages 1-based
 * @param {number} [dpi]
 * @returns {Promise<any>}
 */
async function pdfPng(bytes, pages, dpi){
  let doc;
  try { doc = await openPdf(bytes); }
  catch (e){ return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) }; }
  const images = [];
  try {
    for(const p of pages || [1]){
      if(p < 1 || p > doc.numPages) continue;
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: scaleOf(dpi) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      /* White, not transparent. Scanned statements commonly have a white
         paper background; preserve it in the image sent for vision. */
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      if(!blob){
        return { ok: false, reason: 'render-failed',
          reason_es: 'No pude convertir la página ' + p + ' en imagen.' };
      }
      images.push({ page: p, png: new Uint8Array(await blob.arrayBuffer()) });
      /* A 300 DPI A4 canvas is 8 MB of pixels; holding twenty of them while
         the next one rasterises is how a desktop app runs out of memory on
         a document nobody asked it to open. */
      canvas.width = canvas.height = 0;
    }
    return { ok: true, images };
  } catch (e){
    return { ok: false, reason: 'render-failed', detail: (e && e.message) || String(e) };
  } finally {
    try { await doc.destroy(); } catch { /* already gone */ }
  }
}

/* ---------------------------------------------------------------
   Image formats
   --------------------------------------------------------------- */

/** Image magic numbers, so a photograph is recognised as one. "Any
 *  statement" includes the photo you took of one, and routing that to the
 *  PDF path reports a perfectly good JPEG as unreadable. */
function sniffImage(bytes){
  const b = bytes;
  const starts = (sig) => sig.every((v, i) => b[i] === v);
  if(starts([0x89, 0x50, 0x4E, 0x47])) return 'image/png';
  if(starts([0xFF, 0xD8, 0xFF])) return 'image/jpeg';
  if(b[0] === 0x42 && b[1] === 0x4D) return 'image/bmp';
  if(starts([0x49, 0x49, 0x2A, 0x00]) || starts([0x4D, 0x4D, 0x00, 0x2A])) return 'image/tiff';
  if(starts([0x52, 0x49, 0x46, 0x46]) && b[8] === 0x57) return 'image/webp';
  return null;
}

/* ---------------------------------------------------------------
   Workbooks
   --------------------------------------------------------------- */

/* ================================================================
   LAS FILAS QUE EL ARCHIVO ESCONDE NO SON MOVIMIENTOS
   ------------------------------------------------------------
   Un libro de Excel puede marcar filas con `hidden="1"`. SheetJS no lee
   esa marca en la edición comunitaria, asi que se lee del propio XML del
   libro, que ya viene descomprimido en `wb.files`. La fila escondida se
   deja en su lugar con las celdas vacias: el numero de fila de origen no
   se mueve y la fila no puede convertirse en un movimiento.
   ================================================================ */
/**
 * Los números de fila que el libro marca como escondidos, leídos de su propio
 * XML. Devuelve null cuando no hay ninguna o cuando la hoja no se puede
 * identificar con certeza.
 *
 * @returns {Set<number>|null}
 */
function hiddenRowNumbers(wb,sheetIndex,ref){
  const files=wb?.files;
  if(!files)return null;
  const xmlOf=name=>{
    const entry=files[name];
    if(!entry||!entry.content)return '';
    try { return new TextDecoder().decode(Uint8Array.from(entry.content)); } catch { return ''; }
  };
  const names=Object.keys(files).filter(name=>/^xl\/worksheets\/[^/]+\.xml$/i.test(name)).sort();
  if(!names.length)return null;
  const dimensionOf=name=>String(xmlOf(name).match(/<dimension[^>]*ref="([^"]+)"/i)?.[1]||'').replace(/\$/g,'');
  /* La hoja N y el archivo N coinciden en cualquier libro escrito por una
     herramienta normal; la dimension desempata cuando no coinciden. */
  let chosen=names[sheetIndex];
  if((dimensionOf(chosen||'')||'')!==ref){
    const matches=names.filter(name=>dimensionOf(name)===ref);
    if(matches.length!==1)return null;
    chosen=matches[0];
  }
  const xml=xmlOf(chosen);
  const hidden=new Set();
  for(const match of xml.matchAll(/<row\b[^>]*>/gi)){
    if(!/\bhidden\s*=\s*"(?:1|true)"/i.test(match[0]))continue;
    const number=Number(match[0].match(/\br="(\d+)"/i)?.[1]);
    if(Number.isInteger(number))hidden.add(number);
  }
  return hidden.size?hidden:null;
}

/**
 * Every sheet, as a grid of strings. No sheet is chosen here — `pickSheet`
 * does that, in pure code, and reports its ranking so the agent can say which
 * one it took and why.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<any>}
 */
async function workbook(bytes){
  let X;
  try { X = await xlsx(); }
  catch (e){ return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) }; }
  let wb;
  try {
    wb = X.read(bytes.slice(), { type: 'array', cellDates: true, cellNF: false, cellText: false, raw: true, bookFiles: true });
  } catch (e){
    return { ok: false, reason: 'unreadable', detail: (e && e.message) || String(e) };
  }
  const sheets = [];
  for(const [sheetIndex, name] of (wb.SheetNames || []).entries()){
    const sh = wb.Sheets[name];
    if(!sh || !sh['!ref']) continue;
    /* Values are read through `format_cell`, not `!ref` plus a manual walk,
       because a workbook's cells are sparse and a cell-by-cell loop over a
       range produces a grid full of holes in exactly the columns that
       matter. `sheet_to_json` collapses the holes. `blankrows:true` keeps
       the row numbers aligned with the file, including hidden rows. */
    const range = X.utils.decode_range(sh['!ref']);
    const hidden = hiddenRowNumbers(wb, sheetIndex, String(sh['!ref']).replace(/\$/g,''));
    const rows = X.utils.sheet_to_json(sh, {
      header: 1, raw: true, defval: '', blankrows: true
    });
    const grid = rows.map((row, offset) => hidden?.has((range.s.r || 0) + offset + 1)
      ? row.map(() => '')
      : row.map(c => c instanceof Date ? [c.getFullYear(), String(c.getMonth()+1).padStart(2,'0'), String(c.getDate()).padStart(2,'0')].join('-') : String(c == null ? '' : c)));
    if(grid.length) sheets.push({ name, rows: grid });
  }
  if(!sheets.length) return { ok: false, reason: 'no-sheets', reason_es: 'El archivo se abrió pero no tiene hojas con datos.' };
  return { ok: true, sheets };
}

export { decoderInventory, sniffImage, pdfItems, pdfPng, pdfniTables, scaleOf, workbook, xlsx as sheetjs };
