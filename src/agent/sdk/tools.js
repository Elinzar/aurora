import { openConsole } from '../../app/wire.js';
import { clearData, exportCsv } from '../../app/settings.js';
import { analyse, filterRows, recurrences } from '../../data/analytics.js';
import { TX, reindex } from '../../data/state.js';
import { day0, daySpan, dkey, n0, rowId, sum } from '../../format.js';
import { setAnalysis, setRecurrences } from '../../views/pulso.js';
import { redrawAll } from '../../app/redraw.js';
import { save } from '../../app/wire.js';
import { analyze, explain_category, query } from './analysis.js';
import { ocr, pdfItems, pdfPng, workbook } from './decode.js';
import { nativeDialog } from './bridge.js';
import { forgetFiles, pick, stage, staged, take, decodeText } from './picker.js';
import { run as runSequence } from './sequence.js';
import { describe_settings, describe_target, find_targets, highlight, navigate, set_currency, set_range, set_setting } from './screen.js';
import { banks, committed, dataRows, factsOf, get, history, hold, mappingOf, remember, rowsOf } from './store.js';
import { ocrToGrid, pdfToGrid, pickSheet } from './tables.js';
import { imageDataUri, unb64 } from '../../../shared/bytes.js';
/* AGENT/SDK/TOOLS */










/* ================================================================
   THE TWENTY-TWO
   ------------------------------------------------------------
   One governing rule, and the number of tools follows from it:

   THE MODEL NEVER DOES ARITHMETIC.

   Aurora's analytics engine already knows that two currencies are not
   summed without a rate, that a recurring charge needs three hits on a
   schedule rather than two coincidences, and that five months is five
   calendar months. Every tool here exposes those exact functions. The
   model decides which to call and how to phrase it; the engine produces
   the numbers.

   That is what stops an agent from inventing an exchange rate, and it
   is why these are tools and not a prompt asking the model to be
   careful.

   Three of them write — commit_extract, save_bank_mapping,
   clear_extract — and each is marked `write`, which is what makes the
   product ask before it runs. The agent cannot quietly destroy four
   hundred rows of somebody's finances.
   ================================================================ */

const NO_TXNS = 'No hay ningn extracto cargado todavía.';
const REASON_ES = {
  'missing-currency': 'Tu extracto no tiene esa moneda.',
  'unknown-range': 'Ese período no existe.',
  'unknown-view': 'Esa pantalla no existe.',
  'unknown-setting': 'Ese ajuste no existe.',
  'bad-value': 'Ese valor no es una opción de ese ajuste.',
  'not-found': 'No encontré ese elemento en la pantalla.',
  'no-such-file': 'No tengo ese archivo. Volvé a elegirlo con pick_statements.',
  'unsupported-format': 'No sé leer ese formato. Necesito un PDF, una hoja de cálculo o un texto separado por comas.'
};
const say = (r, fallback) => (r && (r.reason_es || REASON_ES[r.reason])) || fallback || 'No pude hacerlo.';

/* ---------------------------------------------------------------
   A · acquiring statements

   The agent does not ask the user to paste a CSV. It asks for the
   file, opens the platform's own chooser — or, where there is no
   platform under it, an `<input type="file">`, which opens the same
   chooser — and hands back a short `file_id`.

   The bytes never cross the wire into the conversation. A 90 KB
   workbook is 90,000 numbers, which would be a context-window
   catastrophe and would let a language model paraphrase somebody's
   bank statement before a parser has seen a single cell of it.
   --------------------------------------------------------------- */
const pick_statements = {
  name: 'pick_statements', group: 'acquire', opensDialog: true,
  desc: 'Pedirle a la persona que elija sus extractos bancarios: PDF, XLSX, XLS, ODS, CSV, TSV o TXT. Se le abre el diálogo de archivos del sistema. Devuelve un file_id por archivo y el nombre; no los lee todavía. Con el file_id, llamá a parse_workbook, parse_pdf o parse_delimited según el formato (kind). Escribile a la persona una frase pidiendo el archivo ANTES de llamar esta herramienta, para que sepa que se le va a abrir una ventana.',
  params: { type:'object', properties:{}, additionalProperties:false },
  run: async () => {
    const r = await pick({ multiple: true });
    if(r.ok === false) return { ok:false, reason: r.reason, reason_es: r.reason_es || say(r) };
    if(r.cancelled) return { ok:true, cancelled:true, files:[], note:'La persona cerró el diálogo sin elegir nada.' };
    return {
      ok:true, files: r.files,
      /* The next step, named. A model that has to infer the chain from six
         tool descriptions wastes a step per link, and the wasted step is
         usually the one where it guesses a tool name that does not exist. */
      next: r.files.map(f => f.kind === 'pdf'
        ? 'parse_pdf({file_id:"' + f.file_id + '"})'
        : (f.kind === 'csv' || f.kind === 'tsv' || f.kind === 'txt'
          ? 'parse_delimited({file_id:"' + f.file_id + '"})'
          : 'parse_workbook({file_id:"' + f.file_id + '"})')).join('  ·  ')
    };
  }
};

/**
 * The error every decode tool returns for an id it does not have.
 *
 * Four tools used to answer "no such file" with the same three words. The
 * model was left holding a bare id and no way to tell which of the four it
 * had passed, so it either retried the same call or told the user a file
 * was missing when the file was fine and the id was simply a PDF id handed
 * to a workbook reader. Each tool names what it expected, which is the one
 * piece of information that actually distinguishes the four.
 *
 * @param {string[]} expects
 * @param {string} id
 */
function wrongFile(expects, id){
  return {
    ok:false, reason:'not-found', file_id:id, expected:expects,
    reason_es:'No tengo ese archivo. "' + id + '" no es un id de ' + expects.join(' ni ') +
      '. Usá list_extracts para ver los que sí tengo, o pick_statements para cargar uno nuevo.'
  };
}

const import_paths = {
  name: 'import_paths', group: 'acquire', opensDialog: true,
  desc: 'Leer archivos de una lista de rutas exactas del disco, cuando la persona ya te dio una ruta o querés volver a leer un archivo anterior. Devuelve un file_id por archivo. Solo funciona si Aurora está corriendo como aplicación; si no, usá pick_statements, que siempre está disponible.',
  params: {
    type:'object',
    properties:{ paths:{ type:'array', items:{ type:'string' }, description:'Rutas absolutas de los archivos.' } },
    required:['paths']
  },
  run: async (args) => {
    const r = await nativeDialog('read_statements', { paths: args.paths });
    if(!r){
      return { ok:false, reason:'no-paths-here', reason_es:
        'No tengo acceso a rutas del disco. Pedile el archivo con pick_statements y te lo abro con el diálogo del sistema.' };
    }
    if(r.ok === false) return { ok:false, reason: r.reason, reason_es: say(r) };
    const files = [];
    for(const f of r.files || []){
      if(!f.ok){ files.push({ name: f.name, ok: false, reason: f.reason }); continue; }
      /* One decoder, from `shared/bytes.js`. This loop was a third copy of the
         same base64 walk, in a file that also had a fourth. */
      const bytes = typeof f.bytes === 'string' ? unb64(f.bytes) : new Uint8Array();
      /* Staged through the same registry as the picker, so a path-imported
         file and a dialog-chosen file are indistinguishable downstream. */
      const s = stage(f.name, bytes);
      files.push(s.ok ? Object.assign(s, { path: f.path }) : { name: f.name, ok: false, reason: s.reason_es });
    }
    const unreadable = files.filter(f => f.ok === false);
    /* `ok:true` with nothing in `files` and the reason buried in
       `unreadable` is the worst of both: the model reads a success, moves
       on, and the user hears nothing until they ask why nothing happened.
       A path that reads nothing is a failure, and it says so. */
    if(!files.some(f => f.ok !== false))
      return { ok:false, reason:'unreadable', reason_es:'No pude leer ninguno de esos archivos: ' +
        (unreadable.map(f => f.name + ' (' + (f.reason || 'ilegible') + ')').join(', ') || 'ninguno') };
    return { ok:true, files: files.filter(f => f.ok !== false), unreadable: unreadable };
  }
};

const list_extracts = {
  name: 'list_extracts', group: 'acquire',
  desc: 'Qué hay cargado ahora, qué archivos están esperando a ser leídos, qué extractos se han cargado antes y qué bancos ya tienen su formato mapeado. Un banco con mapping se decodifica sin preguntas la próxima vez. Llamala si no sabés qué archivo tenés delante.',
  params: { type:'object', properties:{}, additionalProperties:false },
  run: async () => ({
    current: TX.loaded
      ? { source: TX.source, demo: TX.demo, rows: TX.txns.length, currencies: TX.currencies.slice(), accounts: TX.accounts.slice() }
      : null,
    /* Files staged but not yet decoded. Without this the model has no way to
       recover the `file_id` of a file the person chose a moment ago, and the
       only visible symptom is it asking for the same file twice. */
    staged: staged(),
    history: history().map(h => ({ id:h.id, name:h.name, rows:h.rows, at:h.at })),
    banks: banks().map(b => ({ bank:b, savedAt: (mappingOf(b) || {}).at }))
  })
};

/* ---------------------------------------------------------------
   B · decoding

   Every one of these runs in the page, from `vendor/`. None of them
   asks what runtime it is in, because there is no longer a question to
   ask: the decoder is the same code in the installed app, under
   `deno task app`, and in a plain browser tab, which is what finally
   makes "leé este Excel" something the agent can simply do.
   --------------------------------------------------------------- */

/**
 * The bytes for a decode call.
 *
 * `file_id` is the normal route: `pick_statements` staged the file and named
 * it. `bytes` is still accepted so a caller that already holds the buffer
 * does not have to make a pointless round trip through the registry.
 *
 * @param {any} args
 * @param {string[]} [expects] what this particular tool reads, for the error
 */
function sourceOf(args, expects){
  if(args.file_id){
    const f = take(args.file_id);
    if(!f.ok){
      /* `no-such-file` used to come back from all four decoders with the
         same three words, which told the model nothing about which tool it
         had just called. Naming what was expected is the one piece of
         information that separates them. */
      if(expects && f.reason === 'no-such-file')
        return Object.assign(wrongFile(expects, String(args.file_id)), { ok:false });
      return f;
    }
    return { ok:true, name: f.name, bytes: f.bytes, text: f.text, file_id: args.file_id };
  }
  if(args.bytes){
    return { ok:true, name: args.name || 'archivo', bytes: Uint8Array.from(args.bytes) };
  }
  return {
    ok:false, reason:'no-file',
    reason_es:'Necesito el file_id que te dio pick_statements, o el texto del archivo.'
  };
}

function finishHold(name, source, grid, extra){
  if(!grid || grid.length < 2) return { ok:false, reason:'empty-grid', rows: grid ? grid.length : 0,
    reason_es:'Del archivo no salieron filas con datos. ¿Es un extracto o es una carátula?' };
  const x = hold({ name:name, source:source, grid: grid });
  return Object.assign({
    ok:true, extract_id: x.id, name: x.name,
    /* Movements, not lines. `grid` starts at the header, so a statement with 915
       movements is 916 lines; reporting `grid.length` said "leí 916 movimientos"
       about a file with 915, which is the kind of error that teaches a reader
       to stop trusting the next number. */
    rows: dataRows(grid, x.profile),
    lines: grid.length,
    columns: x.profile ? x.profile.ncol : 0,
    /* The whole point of stopping here: the agent can read the verdict
       before anything is committed. */
    next: 'profile_table → validate_extract → commit_extract'
  }, extra || {});
}

const parse_delimited = {
  name: 'parse_delimited', group: 'decode',
  desc: 'Leer un CSV, TSV o TXT como tabla, detectando delimitador, fila de encabezado y si el signo va en la columna o en un par débito/crédito. Acepta el file_id de pick_statements, o `text` si la persona te pegó el contenido. NO modifica nada: guarda el resultado a la espera de que lo valides.',
  params: {
    type:'object',
    properties:{
      file_id:{ type:'string', description:'El archivo que te dio pick_statements.' },
      text:{ type:'string', description:'El contenido completo, si te lo pegaron en el chat.' }
    }
  },
  run: async (args) => {
    const src = args.text
      ? { ok:true, name: args.name || 'texto', text: String(args.text) }
      : sourceOf(args);
    if(!src.ok) return src;
    /* One decoder for the whole app. A second `TextDecoder('utf-8')` here
       is the bug that let a windows-1252 export reach the profiler as a
       table of replacement characters: `take()` had the right fallback and
       this line bypassed it. */
    const text = src.text !== undefined ? src.text : decodeText(src.bytes);
    if(text.indexOf('\uFFFD') >= 0){
      return { ok:false, reason:'undecodable',
        reason_es:'El archivo tiene caracteres que no son texto legible en UTF-8 ni en Windows-1252. Volvelo a exportar como CSV o PDF.' };
    }
    const grid = [];
    try {
      const mod = await import('../../data/ingest.js');
      const g = mod.parseDelimited(text);
      for(const r of g.rows){
        grid.push(r);
        if(grid.length > 20000) break;
      }
      return finishHold((src.name || 'extracto').replace(/\.[^.]+$/, ''), src.name || 'texto', grid, { delimiter: g.delim });
    } catch (e){
      return { ok:false, reason:'unreadable', reason_es: (e && e.message) || String(e) };
    }
  }
};

const parse_workbook = {
  name: 'parse_workbook', group: 'decode',
  desc: 'Leer una hoja de cálculo (XLSX, XLS u ODS) y quedarse con la hoja que parece un extracto. Devuelve también el ranking de hojas, para que puedas decir cuál eligió y por qué. Necesita el file_id de pick_statements.',
  params: {
    type:'object',
    properties:{
      file_id:{ type:'string', description:'El archivo que te dio pick_statements.' },
      name:{ type:'string' },
      sheet:{ type:'string', description:'Forzar una hoja concreta en lugar de elegirla.' }
    }
  },
  run: async (args) => {
    const src = sourceOf(args, ['XLSX', 'XLS', 'ODS']);
    if(!src.ok) return src;
    let r;
    try { r = await workbook(src.bytes); }
    catch (e){ return { ok:false, reason:'unreadable', reason_es: (e && e.message) || String(e) }; }
    if(!r.ok) return { ok:false, reason: r.reason || 'unreadable',
      reason_es: r.reason_es || ('No pude abrir el archivo: ' + (r.detail || 'formato desconocido')) };
    const sheets = r.sheets || [];
    if(!sheets.length) return { ok:false, reason:'no-sheets', reason_es:'El archivo se abrió pero no tiene hojas con datos.' };
    const chosen = args.sheet ? sheets.find(s => s.name === args.sheet) : null;
    const pick = chosen || pickSheet(sheets);
    if(!pick.name) return { ok:false, reason:'no-statement-sheet', reason_es:'Ninguna hoja parece un extracto: ' + pick.why, ranked: pick.ranked };
    const sheet = sheets.find(s => s.name === pick.name);
    return finishHold((args.name || pick.name).replace(/\.[^.]+$/, ''), args.name || pick.name, sheet.rows, {
      sheet: pick.name, why: pick.why, confident: pick.confident,
      /* Every sheet, and why each was scored. Choosing between three sheets
       * and saying nothing is a decision the user cannot check — "Movimientos
       * tiene 915 fechas" is a sentence they can agree with, and without the
       * alternatives there is nothing to disagree with. */
      sheets: sheets.map((s) => s.name),
      ranked: pick.ranked,
      /* Not confident is not an error, it is a question. A cover sheet and a
         statement sheet both have rows; only one of them has dates in it. */
      caution: pick.confident ? null : 'No estoy seguro de que esta sea la hoja del extracto. Decile al usuario antes de seguir.'
    });
  }
};

const parse_pdf = {
  name: 'parse_pdf', group: 'decode',
  desc: 'Leer un PDF digital devolviendo el texto con sus coordenadas y reconstruir la tabla por posición. Necesita el file_id de pick_statements. Si dice que es un PDF escaneado, usá ocr_pdf en su lugar.',
  params: {
    type:'object',
    properties:{
      file_id:{ type:'string', description:'El archivo que te dio pick_statements.' },
      name:{ type:'string' },
      maxPages:{ type:'number', description:'Máximo de páginas a reconstruir. Por defecto, todas.' }
    }
  },
  run: async (args) => {
    const src = sourceOf(args, ['un PDF']);
    if(!src.ok) return src;
    const r = await pdfItems(src.bytes);
    if(!r.ok) return { ok:false, reason:'unreadable',
      reason_es:'No pude abrir el PDF: ' + (r.detail || 'puede estar dañado o protegido con contraseña') };
    if(!r.items.length){
      return { ok:false, reason:'scanned', pages:r.pages,
        reason_es:'Este PDF no tiene texto: es una imagen escaneada. Usá ocr_pdf, o pdf_pages_as_images si tenés visión.' };
    }
    const built = pdfToGrid(r.items, { maxPages: args.maxPages });
    return finishHold((args.name || src.name || 'extracto').replace(/\.[^.]+$/, ''), args.name || src.name || 'PDF', built.grid, {
      pages: built.pages, columns: built.columns, items: r.items.length
    });
  }
};

const ocr_pdf = {
  name: 'ocr_pdf', group: 'decode',
  desc: 'Leer un PDF escaneado o una foto de un estado de cuenta con reconocimiento óptico. Tarda: es una lectura real de la imagen. Devuelve las filas con una confianza por página. Si la confianza es baja, decilo antes de ingerir: un dígito mal leído en un escaneo es indistinguible de uno bien leído.',
  params: {
    type:'object',
    properties:{
      file_id:{ type:'string', description:'El archivo que te dio pick_statements.' },
      pages:{ type:'array', items:{ type:'number' }, description:'Páginas 1-based. Por defecto sólo la primera.' },
      dpi:{ type:'number', description:'150 a 400. Por defecto 300, que es donde la lectura acierta más: sobre una página real, 300 leyó 45 de 46 filas completas y los 46 importes, contra 31 de 200.' },
      name:{ type:'string' }
    }
  },
  run: async (args) => {
    const src = sourceOf(args, ['un PDF escaneado']);
    if(!src.ok) return src;
    const r = await ocr(src.bytes, args.pages, args.dpi);
    if(!r.ok) return { ok:false, reason: r.reason || 'ocr-unavailable',
      reason_es: r.reason_es || ('No pude correr el OCR: ' + (r.detail || 'motivo desconocido')),
      missing: r.missing };
    /* The row assembly lives in tables.js with the rest of the geometry, so
       the scanned path and the digital path agree on what a cell is. */
    const flat = [];
    for(const p of r.pages || []) for(const row of p.rows || []) flat.push(row);
    const built = ocrToGrid(flat);
    if(!built.grid.length){
      /* Three numbers, because "nothing came back" has three different
         causes and one sentence cannot tell the user which one to act on:
         no text found at all, boxes found but none legible, or rows found
         that were not two columns wide. */
      const how = (r.boxes || 0) === 0
        ? 'No encontré texto en la imagen. Probá con una página escaneada más nítida, o con pdf_pages_as_images si tenés un modelo con visión.'
        : (r.lines || 0) === 0
          ? 'Encontré ' + r.boxes + ' zonas de texto pero no pude leer ninguna. La imagen es de muy baja resolución.'
          : 'Leí ' + r.lines + ' líneas pero ninguna en dos columnas: este archivo no parece un extracto.';
      return { ok:false, reason:'empty', reason_es: how, boxes: r.boxes, lines: r.lines };
    }
    /* `source` is the file the person recognises, not the kind of file.
     * `commit_extract` puts it in the header, and it says so: "mostrar
     * 'arrastrado' cuando dejaron 'arrastrado.xlsx' es una pérdida de
     * confianza a cambio de nada". Passing 'PDF escaneado' as the source
     * quietly undid that for every scanned statement — the only format where
     * the filename is the user's own name for their statement. The kind
     * travels in `kind` instead, where it is a fact about the read rather
     * than a substitute for the file. */
    return finishHold((args.name || src.name || 'extracto').replace(/\.[^.]+$/, ''), src.name || 'extracto', built.grid, {
      kind: 'PDF escaneado',
      columns: built.columns, meanConf: built.meanConf, ocr: true,
      /* Reported, so the agent can tell the user what this read was worth
         *before* the numbers go on screen rather than after. */
      read: { boxes: r.boxes, lines: r.lines, rows: r.rows, dpi: r.dpi ?? null, threads: r.threads, ms: r.ms },
      /* This caution is UNCONDITIONAL, and that is the correction. It used to
         be gated on a confidence below 80, which could never fire: measured on
         a real page at 300 DPI the mean confidence was 96 while one row in
         forty-six was still misread, and a wrong row scored 0.89 against 0.96
         for a right one — close enough that no threshold on the mean
         separates them. The recogniser does not know it is wrong. A digit read
         from an image is indistinguishable from one that was printed, so the
         honest sentence is that this was read at an image and a digit may be
         off, always, with the confidence and the measured rate attached. */
      caution: 'Leído a imagen a ' + (r.dpi ?? 'la resolución original') + ' DPI. Confianza ' +
        built.meanConf + '%: en pruebas, 300 DPI leyó bien 45 de cada 46 filas y los 46 importes, ' +
        'pero un dígito mal leído es indistinguible de uno bien leído. Revisá los importes antes de confiar en el total.',
      /* Separately, so a caller can escalate: the reading whose numbers moved
         most between two reads is the one to look at. */
      lowConfidence: built.meanConf < 97
    });
  }
};

const pdf_pages_as_images = {
  name: 'pdf_pages_as_images', group: 'decode',
  desc: 'Convertir páginas de un PDF o de una foto en imágenes PNG, para pasárselas a un modelo con visión. Usarlo sólo si ocr_pdf no alcanza: sellos, celdas combinadas o bloques rotados.',
  params: {
    type:'object',
    properties:{
      file_id:{ type:'string', description:'El archivo que te dio pick_statements.' },
      pages:{ type:'array', items:{ type:'number' } },
      dpi:{ type:'number', description:'150 por defecto; hasta 300.' }
    }
  },
  run: async (args) => {
    const src = sourceOf(args, ['un PDF, para leerlo con visión']);
    if(!src.ok) return src;
    const r = await pdfPng(src.bytes, args.pages && args.pages.length ? args.pages : [1], args.dpi || 150);
    if(!r.ok) return { ok:false, reason:'unreadable',
      reason_es:'No pude convertir la página en imagen: ' + (r.reason_es || r.detail || 'motivo desconocido') };
    return {
      ok:true,
      images: (r.images || []).map(i => ({
        page: i.page,
        /* data URI rather than raw bytes: the vision API takes an image part,
           and a 400 KB byte array is not one. */
        mime: 'image/png',
        dataUri: bytesToDataUri(i.png)
      }))
    };
  }
};

/* This had its own chunked byte-to-base64 loop, identical to the one
   `host/bindings.js` carried and to the one `shared/bytes.js` now owns. Three
   copies of one codec is three places for a RangeError to hide. */
function bytesToDataUri(bytes){ return imageDataUri(bytes, 'image/png'); }

/* ---------------------------------------------------------------
   C · schema inference
   --------------------------------------------------------------- */
const profile_table = {
  name: 'profile_table', group: 'schema',
  desc: 'Mirar qué columnas encontró y con qué seguridad. Devuelve una confianza por columna — la fracción de filas que realmente encajan en ese papel — y la convención de signo de la columna de importes. Leelo en voz alta antes de ingerir.',
  params: {
    type:'object',
    properties:{ extract_id:{ type:'string' } },
    required:['extract_id']
  },
  run: async (args) => {
    const x = get(args.extract_id);
    if(!x) return { ok:false, reason:'not-found', reason_es:'No encuentro ese extracto. Vuelvé a leer el archivo.' };
    if(!x.profile) return { ok:false, reason:'unreadable', reason_es: x.profileError };
    const p = x.profile;
    return {
      ok:true, extract_id: x.id, name: x.name,
      headerRow: p.headerIndex,
      /* A named header is worth saying out loud: the agent did not guess. */
      headerNamed: p.named,
      roles: p.roles.map(r => ({
        column: r.col + 1, role: r.role, label: r.label,
        confidence: Math.round(r.confidence * 100),
        /* The values OF this column, down the page. It used to be
         * `p.sample[r.col]`, which indexes a row array by a column index
         * and therefore answered with the whole first row — so the agent
         * saw one date, one concept, one account and one amount labelled
         * "date column", and learned nothing about the column. */
        sample: p.rows.slice(p.start, p.start + 3).map(row => String(row[r.col] == null ? '' : row[r.col]).slice(0, 40))
      })),
      /* The column map itself, 1-based to match `column` above, plus where
       * the data starts. The agent needs both to be able to say "tomé la
       * columna 4 como importe y salte la primera fila", which is the
       * sentence that makes a reading checkable by the user. */
      map: p.map,
      start: p.start,
      ncol: p.ncol,
      sign: p.sign,
      dataRows: p.rows.length - p.start,
      /* One scale, everywhere. The roles above are reported 0–100 because a
         percentage is what a threshold gets written against, and returning
         the raw 0–1 here meant the same column read as `100` in one place
         and `1` in another — so any "reject below 80" check the model wrote
         fired on the confidence that was strongest and passed the weakest.
         `scale` is stated so the unit is never a guess. */
      weakest: (() => {
        const w = p.roles.slice().sort((a, b) => a.confidence - b.confidence)[0];
        if(!w) return null;
        /* `w.col`, not `w.column`. The mapped roles above publish `column`
           as `r.col + 1` precisely because the model is told columns are
           1-based; a role object has `col`, so reading `column` here
           returned `undefined` — the one field a person needs in order to
           go and look at the column the agent was least sure about. */
        return { role:w.role, column: w.col + 1, label: w.label, confidence: Math.round(w.confidence * 100) };
      })(),
      scale: '0-100'
    };
  }
};

const apply_mapping = {
  name: 'apply_mapping', group: 'schema',
  desc: 'Convertir la tabla a movimientos usando el perfil guardado, o con correcciones: invert invierte el signo de la columna de importes, acct fuerza el nombre de cuenta. Sirve para probar una corrección antes de decidirla.',
  params: {
    type:'object',
    properties:{
      extract_id:{ type:'string' },
      invert:{ type:'boolean', description:'Invertir el signo. Sólo si el perfil lo marcó como sospechoso.' },
      acct:{ type:'string' },
      cur:{ type:'string', description:'UYU o USD, si el archivo no trae la columna.' }
    },
    required:['extract_id']
  },
  run: async (args) => {
    const res = rowsOf(args.extract_id, { invert: args.invert, acct: args.acct, cur: args.cur });
    if(res.error) return { ok:false, reason:'unreadable', reason_es: res.error };
    const rows = res.rows;
    const income = rows.filter(r => r.amt > 0);
    const spend = rows.filter(r => r.amt < 0);
    return {
      ok:true, extract_id: args.extract_id, rows: rows.length,
      fromSavedMapping: !!res.saved,
      mapping: res.mapping,
      /* `incomeRows` and `spendRows` are COUNTS. This used to publish them as
       * `income` and `spend`, which read as amounts — and a model given
       * `income: 22` next to `total: -2031` has no way to tell that 22 is
       * twenty-two deposits rather than twenty-two pesos, so it either
       * repeats the number as money or ignores it. Both halves are now
       * named for what they count, and both totals are here as sums. */
      incomeRows: income.length,
      spendRows: spend.length,
      /* `sum` is the one summing mechanism in the product — it already lives
       * in `format.js` and the panels use it through `facts.js`. These three
       * totals were the remaining inline `.reduce`s in the tool layer, so the
       * validation a model reads before committing an extract was computed by
       * code that exists nowhere else. Same operation, same implementation. */
      incomeTotal: sum(income.map(r => r.amt)),
      spendTotal: sum(spend.map(r => r.amt)),
      total: sum(rows.map(r => r.amt)),
      currencies: Array.from(new Set(rows.map(r => r.cur))),
      accounts: Array.from(new Set(rows.map(r => r.acct))),
      /* The two numbers that catch an inverted ledger immediately. */
      largest: rows.slice().sort((a, b) => Math.abs(b.amt) - Math.abs(a.amt))[0] || null
    };
  }
};

const save_bank_mapping = {
  name: 'save_bank_mapping', group: 'schema', write: true,
  desc: 'Recordar el formato de columnas de un banco para que el próximo archivo se lea sin preguntas. Sólo después de que el usuario haya confirmado que los números están bien.',
  params: {
    type:'object',
    properties:{
      bank:{ type:'string', description:'Nombre del banco tal como lo diría el usuario.' },
      extract_id:{ type:'string' },
      invert:{ type:'boolean' }
    },
    required:['bank','extract_id']
  },
  run: async (args) => {
    const x = get(args.extract_id);
    if(!x) return { ok:false, reason:'not-found', reason_es:'No encuentro ese extracto.' };
    if(!x.mapping){
      const pre = rowsOf(args.extract_id, { invert: args.invert });
      if(pre.error) return { ok:false, reason:'unreadable', reason_es: pre.error };
    }
    const mapping = x.mapping || { map: x.profile.map, invert: !!args.invert };
    remember(args.bank, mapping);
    return { ok:true, bank: args.bank, mapping: mapping, saved: banks() };
  }
};

/* ---------------------------------------------------------------
   D · the truth gate
   --------------------------------------------------------------- */
const validate_extract = {
  name: 'validate_extract', group: 'validate',
  desc: 'Auditar un extracto ANTES de escribirlo: cantidad de filas, cuentas, monedas, período, duplicados y todo lo que resulte sospechoso. Leé el veredicto en voz alta. No modifica nada.',
  params: {
    type:'object',
    properties:{ extract_id:{ type:'string' } },
    required:['extract_id']
  },
  run: async (args) => {
    const x = get(args.extract_id);
    if(!x) return { ok:false, reason:'not-found', reason_es:'No encuentro ese extracto.' };
    if(!x.rows){ const pre = rowsOf(args.extract_id); if(pre.error) return { ok:false, reason:'unreadable', reason_es: pre.error }; }
    const f = factsOf(args.extract_id);
    const bad = f.issues.filter(i => i.level === 'bad');
    const warn = f.issues.filter(i => i.level === 'warn');
    return {
      ok:true, extract_id: args.extract_id, name: x.name,
      rows: f.rows, accounts: f.accounts, currencies: f.currencies,
      spanDays: f.span, duplicates: f.duplicates,
      /* Counts, named as counts — see the note in `profile_table`. */
      incomeRows: f.incomeRows,
      /* And the sums, which are what a sentence about money needs. */
      incomeTotal: f.incomeTotal,
      spendTotal: f.spendTotal,
      issues: f.issues,
      /* A verdict, not a boolean the model has to interpret. "Se ve bien"
         and "hay dos problemas" are both more useful than `valid: true`. */
      verdict: bad.length ? 'no' : (warn.length ? 'con reparos' : 'sí'),
      verdict_es: bad.length
        ? 'No lo ingiero: ' + bad.map(i => i.text).join(' ')
        : (warn.length
          ? 'Se puede ingerir, pero avisale al usuario: ' + warn.map(i => i.text).join(' ')
          : 'Se ve bien: ' + n0(f.rows) + ' movimientos, ' + f.accounts.length + ' cuenta(s), ' + f.currencies.join(' y ') + '.')
    };
  }
};

const commit_extract = {
  name: 'commit_extract', group: 'validate', write: true,
  desc: 'Escribir los movimientos en la aplicación y redibujar. Sólo después de que validate_extract dio un veredicto y el usuario confirmó. Reemplaza el extracto anterior.',
  params: {
    type:'object',
    properties:{
      extract_id:{ type:'string' },
      asDemo:{ type:'boolean', description:'Marcarlo como demostración en vez de dato real.' }
    },
    required:['extract_id']
  },
  run: async (args) => {
    const x = get(args.extract_id);
    if(!x) return { ok:false, reason:'not-found', reason_es:'No encuentro ese extracto.' };
    if(!x.rows){ const pre = rowsOf(args.extract_id); if(pre.error) return { ok:false, reason:'unreadable', reason_es: pre.error }; }
    const facts = factsOf(args.extract_id);
    if(!facts.rows) return { ok:false, reason:'empty', reason_es:'No hay movimientos para escribir.' };
    TX.txns = x.rows;
    TX.loaded = true;
    /* `source` is the file the person recognises; `name` is the extract's
       label with the extension stripped. Showing "arrastrado" when they
       dropped "arrastrado.xlsx" is a small loss of confidence for no gain. */
    TX.source = x.source || x.name;
    TX.demo = !!args.asDemo;
    reindex();
    /* Recompute the analysis HERE, not when the agent next answers or when
     * the view happens to redraw.
     *
     * This was the one step the tool left out, and it made the product look
     * broken in the exact place it promised not to be: the agent reads a
     * statement, validates it, commits it, and is told `el número que acaba
     * de aparecer` — while the screen is still showing the demo extract.
     * Measured, not assumed: after a 44-row scan was committed, the analysis
     * still held the demo's 219 rows.
     *
     * `views/pulso.js` is imported for its two setters only. That is the
     * same dependency `agent/answer.js` already has, and `views/` imports
     * nothing from `agent/`, so there is no cycle. The alternative — leaving
     * the refresh to the render path — is what made this stale, and it also
     * makes the result depend on whether the model happens to navigate next.
     */
    setAnalysis(analyse(TX.days, TX.cur));
    setRecurrences(recurrences());
    /* `save()` is the app's own persistence. This block used to duplicate it
       verbatim, which meant a change to the stored shape had to be made in
       two places and would silently diverge. */
    save();
    committed(x.id, x.name, x.rows.length);
    /* The source file has done its job. Its bytes are somebody's bank
       statement and there is no reason for them to stay in memory after
       the rows they produced are committed — nor, in a long session, for a
       dozen of them to accumulate. */
    forgetFiles(args.file_id);
    /* Navigate by hand rather than through `go`: importing nav.js here would
       make the tool layer part of the render path, and the redraw has to
       happen after the section is actually visible to have a size. */
    const view = document.getElementById('view-pulso');
    if(view) view.dataset.active = 'true';
    try { openConsole(); } catch { /* the panel may be a closed drawer */ }
    return {
      ok:true, rows: TX.txns.length, currencies: TX.currencies.slice(),
      accounts: TX.accounts.slice(), source: TX.source, demo: TX.demo,
      next: 'go a Pulso y describí el número que acaba de aparecer'
    };
  }
};

/* ---------------------------------------------------------------
   F · the app
   --------------------------------------------------------------- */
const export_rows = {
  name: 'export_rows', group: 'app',
  desc: 'Descargar los movimientos actuales como CSV, con las columnas fecha, concepto, categoría, cuenta, moneda e importe. Usa el mismo botón que Ajustes → Datos.',
  params: {
    type:'object',
    properties:{ format:{ type:'string', enum:['csv'], description:'Por defecto, csv.' } },
    additionalProperties:false
  },
  run: async () => {
    if(!TX.txns.length) return { ok:false, reason:'empty', reason_es: NO_TXNS };
    exportCsv();
    return { ok:true, rows: TX.txns.length, file:(TX.demo ? 'aurora-demo' : 'aurora-extracto') + '.csv' };
  }
};

/* ---------------------------------------------------------------
   F · Borrado acotado — remove what was named, not everything
   ---------------------------------------------------------------
   `clear_extract` is all or nothing, and for good reason: a vague
   "sacame esto" must not take 3,742 rows with it. But all-or-nothing
   is only safe if there is also a way to do the small thing, and there
   wasn't — so the honest options were "delete my whole bank statement"
   or "leave the duplicate I noticed in place".

   `forget` is that middle path. It takes either exact row ids or a
   predicate, shows what it matched BEFORE deleting anything, and
   refuses a selection wider than FORGET_CAP unless the user confirmed
   it. Deleting is not reversible from inside the app, so the guard is
   on the size of the blast radius rather than on the model's confidence.
   --------------------------------------------------------------- */

/** How many rows may go in one unconfirmed call. */
const FORGET_CAP = 200;

const forget = {
  name: 'forget', group: 'app', write: true,
  desc: 'Borrar UNA selección de movimientos: por id exacto, o por un filtro (categoría, cuenta, texto, fecha, importe). ' +
    'Sirve para corregir algo puntual — un movimiento repetido, un importe mal leído, una categoría equivocada. ' +
    'NO borra el extracto entero: para eso está clear_extract. ' +
    'Primero llamalo en seco (dryRun:true) y mostrale al usuario qué va a borrar; borra sólo después de que confirme. ' +
    'Si la selección es más grande que 200 movimientos, se niega y hay que achicarla.',
  params: {
    type:'object',
    properties:{
      row_ids:{ type:'array', items:{ type:'string' }, description:'Ids exactos (mv-…), como los devuelve query con detail o describe_target.' },
      category:{ type:'string' }, account:{ type:'string' },
      contains:{ type:'string', description:'Comercio o categoría que contenga este texto.' },
      currency:{ type:'string' },
      from:{ type:'string', description:'Fecha inicial, YYYY-MM-DD.' },
      to:{ type:'string', description:'Fecha final, YYYY-MM-DD.' },
      minAmount:{ type:'number' }, maxAmount:{ type:'number' },
      confirmed:{ type:'boolean', description:'true sólo si el usuario ya dijo que borre esto.' },
      dryRun:{ type:'boolean', description:'true para ver qué se borraría sin borrar nada.' }
    }
  },
  run: async (args) => {
    if(!TX.txns.length) return { ok:false, reason:'no-data', reason_es:'No hay movimientos cargados.' };
    let doomed;
    if(Array.isArray(args.row_ids) && args.row_ids.length){
      /* One row per id unless `all` is set: two identical movements share a
         content hash, and deleting both because the model named one is the
         same class of accident this tool exists to prevent. */
      const want = args.row_ids.map(String);
      doomed = [];
      want.forEach(id => {
        const i = TX.txns.findIndex(t => rowId(t) === id);
        if(i >= 0 && doomed.indexOf(i) < 0) doomed.push(i);
      });
      const missing = want.filter(id => !TX.txns.some(t => rowId(t) === id));
      if(doomed.length !== want.length)
        return { ok:false, reason:'not-found', reason_es:'No encontré ' + (missing.length) + ' de esos movimientos: ' + missing.slice(0, 5).join(', ') };
    }else{
      /* The same search the table runs, so "borrá los Netflix" and what the
         user is looking at agree on which rows that is. */
      doomed = filterRows({
        cur: args.currency ? String(args.currency).toUpperCase() : undefined,
        cat: args.category, acct: args.account, q: args.contains,
        from: args.from ? daySpan(TX.today, args.from + 'T00:00:00') : undefined,
        to: args.to ? daySpan(TX.today, args.to + 'T00:00:00') : undefined
      }).map(t => TX.txns.indexOf(t)).filter(i => i >= 0);
    }
    if(!doomed.length)
      return { ok:false, reason:'empty', reason_es:'Ningún movimiento coincide con eso. Probá query para ver qué hay.' };
    if(doomed.length > FORGET_CAP && !args.confirmed)
      return {
        ok:false, reason:'too-broad', matches: doomed.length,
        reason_es:'Eso matchea ' + doomed.length + ' movimientos, más del tope de ' + FORGET_CAP + '. ' +
          'No lo borro sin que el usuario confirme: mostrale el total y decime si sigue queriendo.'
      };
    const pick = doomed.map(i => TX.txns[i]);
    const preview = {
      matches: pick.length,
      of: TX.txns.length,
      sample: pick.slice(0, 8).map(t => ({ id:rowId(t), date:dkey(t.date), desc:t.desc, cat:t.cat, acct:t.acct, amount:t.amt, cur:t.cur }))
    };
    if(args.dryRun) return { ok:true, dryRun:true, ...preview, note:'Nada se borró todavía. Pedile confirmación y volvé a llamar con dryRun:false y confirmed:true.' };
    if(!args.confirmed)
      return { ok:false, reason:'needs-confirmation', ...preview,
        reason_es:'Esto matchea ' + pick.length + ' movimientos. Mostráselo al usuario y llamame otra vez con confirmed:true si dice que sí.' };
    const set = new Set(doomed);
    TX.txns = TX.txns.filter((_t, i) => !set.has(i));
    reindex();
    save();
    setAnalysis(analyse(TX.days, TX.cur));
    setRecurrences(recurrences());
    redrawAll();
    return { ok:true, deleted: pick.length, remaining: TX.txns.length, ids: pick.map(t => rowId(t)),
      note:'Se borraron ' + pick.length + ' movimientos y quedaron ' + TX.txns.length + '.' };
  }
};

const clear_extract = {
  name: 'clear_extract', group: 'app', write: true,
  desc: 'Borrar el extracto actual de la aplicación. Destruye los datos: siempre hay que confirmar antes.',
  params: { type:'object', properties:{}, additionalProperties:false },
  run: async () => {
    const had = TX.txns.length;
    /* Awaited: the tool's return value says the data is gone, and that has to
       be true by the time it is returned rather than one microtask later. */
    await clearData(false);
    /* Staged files go with the extract. "Borrar el extracto" that leaves the
       PDF on disk in memory, still readable by the agent, is not a deletion. */
    forgetFiles();
    return { ok:true, cleared: had, note:'El extracto se borró. La pantalla quedó en vacío.' };
  }
};

/* ---------------------------------------------------------------
   E · La pantalla — the seven that make this an app and not a report
   ---------------------------------------------------------------
   `screen.js` exports the IMPLEMENTATIONS as plain functions. They were
   dropped straight into the registry, which expects tool objects, so every
   one of them reached the loop with no `run`, no `params` and no `desc`:

       find_targets · describe_target · highlight · navigate
       set_range · set_currency · set_setting      → t.run is not a function

   Fifteen tools worked; these seven did not — and they are the ones the
   system prompt tells the model to reach for on every single question
   ("para cada número llamá a una herramienta", "encerralo en pantalla con
   highlight"). So a real model spent all twelve steps failing the same
   call and then returned nothing at all, which is what the user saw as a
   chat that does not work.

   The implementations are unchanged. What is added here is the declaration
   the model actually reads: what it is for, when to use it, and what it
   returns. `run` is a thin adapter so the shared `say()` voice and the
   `set()` writer stay the only two ways anything reaches the DOM.
   --------------------------------------------------------------- */

/** @param {Function} fn @param {any} spec */
function screenTool(fn, spec){
  return Object.assign({ group:'screen', run: fn }, spec);
}

const T_find_targets = screenTool(find_targets, {
  name: 'find_targets',
  desc: 'Buscar elementos en TODA la pantalla — la vista abierta y las demás. Devuelve id, vista, texto visible, tamaño en píxeles, si está oculto y si es un control de navegación. Usá esto primero para cualquier cosa que quieras señalar: no hace falta saber el id de antemano. Sin query devuelve todo lo que hay en pantalla.',
  params: {
    type:'object',
    properties:{
      query:{ type:'string', description:'Qué estás buscando: "los anillos", "la palanca", "el filtro de fecha". Se busca en el id, la etiqueta y el texto visible.' },
      view:{ type:'string', enum:['pulso','orbita','registro'], description:'Limitar a una vista. Omitilo para buscar en todas.' },
      limit:{ type:'integer', description:'Máximo de resultados (por defecto 20).' }
    },
    additionalProperties:false
  }
});

const T_describe_target = screenTool(describe_target, {
  name: 'describe_target',
  desc: 'Ampliar un elemento que devuelve find_targets: qué es, sus vecinos más cercanos en la misma vista, su tamaño real en píxeles y cuántos caracteres caben en la nota. Llamalo antes de highlight si la nota tiene que caber al lado del halo.',
  params: {
    type:'object',
    properties:{ id:{ type:'string', description:'El data-od-id devuelto por find_targets.' } },
    required:['id'], additionalProperties:false
  }
});

const T_highlight = screenTool(highlight, {
  name: 'highlight',
  desc: 'ENCERRAR EN PANTALLA con el halo. mode "single" señala un elemento, "group" varios a la vez con un marco que los abarca, y "tour" encadena varios pasos con botones ‹ ›. La nota se escribe FUERA del círculo, sobre una línea conductora: nunca tapa lo que señala. Llamalo SIEMPRE después de explicar un número.',
  params: {
    type:'object',
    properties:{
      ids:{ type:'array', items:{ type:'string' }, description:'Los data-od-id a encerrar. Varios = un grupo.' },
      mode:{ type:'string', enum:['single','group','tour'], description:'Por defecto "single".' },
      note:{ type:'string', description:'La anotación, corta: una frase que se lea junto al círculo.' },
      label:{ type:'string', description:'Título breve del halo.' },
      view:{ type:'string', enum:['pulso','orbita','registro'], description:'A qué vista llevar la pantalla antes de señalar.' },
      alt:{ type:'array', items:{ type:'string' }, description:'Ids alternativos si el principal no está en pantalla (por ejemplo, el que abre un panel cerrado).' },
      steps:{ type:'array', description:'Sólo para mode "tour". Cada paso: {ids:[...], note:"...", label:"..."}.',
        items:{ type:'object', properties:{
          ids:{ type:'array', items:{ type:'string' } },
          alt:{ type:'array', items:{ type:'string' } },
          note:{ type:'string' }, label:{ type:'string' }, view:{ type:'string' }
        } } }
    },
    additionalProperties:false
  }
});

const T_navigate = screenTool(navigate, {
  name: 'navigate',
  desc: 'Cambiar de pantalla: pulso (el resumen y el flujo diario), orbita (concentración y recurrencias), registro (la tabla de movimientos) o ajustes. Usalo sólo si la respuesta necesita algo que no está en la vista actual.',
  params: {
    type:'object',
    properties:{ view:{ type:'string', enum:['pulso','orbita','registro','ajustes'] } },
    required:['view'], additionalProperties:false
  }
});

const T_set_range = screenTool(set_range, {
  name: 'set_range',
  desc: 'Cambiar la ventana de lectura: "7", "30", "90" días o "5m" para cinco meses CALENDARIO (que no es lo mismo que 150 días: una ventana de 150 días puede empezar después del sueldo y dejar la quincena entera afuera).',
  params: {
    type:'object',
    properties:{ days:{ type:'string', enum:['7','30','90','5m'], description:'La ventana que querés.' } },
    required:['days'], additionalProperties:false
  }
});

const T_set_currency = screenTool(set_currency, {
  name: 'set_currency',
  desc: 'Cambiar la moneda que muestra la pantalla: UYU o USD. NO convierte ni suma: las dos monedas de un extracto no se puedencombine sin tipo de cambio, y por eso esta herramienta nunca devuelve un totalcombined.',
  params: {
    type:'object',
    properties:{ currency:{ type:'string', enum:['UYU','USD'] } },
    required:['currency'], additionalProperties:false
  }
});

const T_set_setting = screenTool(set_setting, {
  name: 'set_setting',
  desc: 'Cambiar un ajuste de la aplicación por el mismo camino que el botón: "theme" (dark|light|auto), "accent", "density", "notes" (annotaciones al señalar), "autopoint" (señalar sin pedirlo). El valor se valida contra el esquema real: una clave inexistente devuelve error en vez de decir que salió bien.',
  params: {
    type:'object',
    properties:{
      key:{ type:'string', description:'La clave del ajuste.' },
      value:{ type:'string', description:'El valor nuevo.' }
    },
    required:['key','value'], additionalProperties:false
  }
});

/* ---------------------------------------------------------------
   The registry
   --------------------------------------------------------------- */
  /**
 * Decode → profile → validate, for a file that is already staged.
 *
 * This is the chain the agent walks one tool call at a time, because it has
 * to narrate each step and because `commit_extract` is gated on a person
 * saying yes. It is also what the window itself runs when somebody drops an
 * Excel on it — through the SAME four tools, in the same order, so that a
 * file read by drag-and-drop and the same file read by the agent produce the
 * same rows, the same warnings and the same verdict.
 *
 * It existed as two code paths before, and the other one only handled CSV:
 * `readFile()` did `FileReader.readAsText` and toasted "No pude leer el
 * archivo" for anything else. So the app could not open an Excel that its own
 * agent had just promised it could open.
 *
 * @param {string} file_id
 */
async function ingestById(file_id){
  const src = take(file_id);
  if(!src.ok) return src;

  const kind = (src.name.split('.').pop() || '').toLowerCase();
  const decoder = (kind === 'pdf')
    ? parse_pdf
    : ((kind === 'xlsx' || kind === 'xls' || kind === 'ods') ? parse_workbook : parse_delimited);

  const read = await decoder.run({ file_id, name: src.name });
  if(read.ok === false) return Object.assign({ stage:'decode' }, read);
  const profile = await profile_table.run({ extract_id: read.extract_id });
  const verdict = await validate_extract.run({ extract_id: read.extract_id });
  return {
    ok:true, extract_id: read.extract_id, name: src.name, kind,
    rows: read.rows, columns: read.columns,
    profile: profile.ok ? profile.roles : null,
    verdict: verdict.ok ? verdict.verdict : 'no',
    verdict_es: verdict.ok ? verdict.verdict_es : (verdict.reason_es || 'No pude verificar el archivo.'),
    issues: verdict.ok ? verdict.issues : [],
    caution: read.caution || null,
    next: 'commit_extract'
  };
}

/** Commit what `ingestById` verified. The last step of the same chain. */
async function commitById(extract_id, opts){
  return await commit_extract.run(Object.assign({ extract_id }, opts || {}));
}

const DATA_TOOLS = [
  pick_statements, import_paths, list_extracts,
  parse_delimited, parse_workbook, parse_pdf, ocr_pdf, pdf_pages_as_images,
  profile_table, apply_mapping, save_bank_mapping,
  validate_extract, commit_extract,
  export_rows, clear_extract, forget
];
const SCREEN_TOOLS = [
  T_find_targets, T_describe_target, T_highlight, T_navigate,
  T_set_range, T_set_currency, T_set_setting
];

/* ---------------------------------------------------------------
   The agent explaining itself, out of its own panel
   ------------------------------------------------------------ */
const walkthrough = {
  name: 'walkthrough', group: 'self',
  desc: 'Explicar algo como una secuencia que se reproduce sola: el agente se achica en la barra superior, y cada paso dice su parte ahí y puede señalar o cambiar algo en la pantalla, uno después del otro. ' +
    'Usala para una explicación que sea un recorrido ("mirá el veredicto, después los anillos, después la palanca"), no para una respuesta: si alcanza con texto, contestá con texto. ' +
    'Devuelve enseguida, con la reproducción ya empezada — no esperes a que termine para seguir hablando. ' +
    'Cada paso corre su herramienta en el momento en que se muestra, así que la persona ve la pantalla y la explicación al mismo tiempo.',
  params: {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        description: 'Los pasos, en orden. Entre 1 y 12.',
        items: {
          type: 'object',
          properties: {
            say: { type: 'string', description: 'Lo que dice este paso. Sale en la píldora de arriba, corta: un rótulo, no un párrafo.' },
            tool: { type: 'string', description: 'Herramienta a correr en este paso (navigate, highlight, set_range…). Opcional.' },
            args: { type: 'object', description: 'Argumentos de esa herramienta. Opcional.' },
            hold_ms: { type: 'number', description: 'Cuánto se queda el paso en pantalla. Entre 400 y 4000; por defecto 1600.' }
          },
          required: ['say']
        }
      },
      reopen: { type: 'boolean', description: 'Si al terminar vuelve el panel (por defecto sí). Poné false para dejarlo arriba.' }
    },
    required: ['steps']
  },
  run: async (args) => runSequence(args, async (name, a) => {
    const t = BY_NAME[name];
    if(!t) return { ok:false, reason:'no-tool', reason_es:'No tengo esa herramienta (' + name + ').' };
    return await t.run(a || {});
  })
};

/* The numbers first, before the file tools: "en qué gastaste más" is a
   question about data already here, and it should not require the model to
   walk the acquisition chain to reach an answer. */
const ANALYSIS_TOOLS = [analyze, query, explain_category];

/* The agent's own panel. Its own group, because a model told it has a
   hundred tools will not find one buried among the screens. */
const SELF_TOOLS = [walkthrough];
const TOOLS = [...ANALYSIS_TOOLS, ...DATA_TOOLS, ...SCREEN_TOOLS, ...SELF_TOOLS];
/* The numbers first, before the file tools: "en qué gastaste más" is a
   question about data already here, and it should not require the model to
   walk the acquisition chain to reach an answer. */
const BY_NAME = TOOLS.reduce((m, t) => { m[t.name] = t; return m; }, {});
const GROUPS = [
  ['analyze','Los números'],
  ['acquire','Adquirir extractos'],
  ['decode','Descifrar el archivo'],
  ['schema','Entender las columnas'],
  ['validate','Verificar antes de escribir'],
  ['app','La aplicación'],
  ['screen','La pantalla'],
  ['self','El agente mismo']
];

/** One tool by name, for the loop. */
function tool(name){ return BY_NAME[name] || null; }

/** The inventory the settings dialog renders: what the agent can touch. */
function inventoryOf(){
  return GROUPS.map(([g, label]) => ({
    group: g, label,
    tools: TOOLS.filter(t => t.group === g).map(t => ({
      name: t.name, write: !!t.write,
      desc: t.desc.split('.')[0] + '.'
    }))
  }));
}

/** Every setting, with its current value, so the model never guesses a key. */
function settingsCatalogue(){
  const out = describe_settings();
  for(const s of out) s.value = undefined;
  return out;
}

export {
  ANALYSIS_TOOLS, BY_NAME, DATA_TOOLS, GROUPS, REASON_ES, SCREEN_TOOLS, TOOLS,
  commitById, ingestById, inventoryOf, say, settingsCatalogue, tool
};
