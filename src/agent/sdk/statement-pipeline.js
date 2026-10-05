import { syncCur, syncPeriod, renderIntake } from '../../app/intake.js';
import { go } from '../../app/nav.js';
import { openConsole } from '../../app/wire.js';
import { clearData, exportCsv } from '../../app/settings.js';
import { analyse, filterRows, recurrences } from '../../data/analytics.js';
import { TX, reindex } from '../../data/state.js';
import { day0, daySpan, dkey, n0, rowId, sum } from '../../format.js';
import { setAnalysis, setRecurrences } from '../../views/pulso.js';
import { redrawAll } from '../../app/redraw.js';
import { save } from '../../app/wire.js';
import { ocr, pdfItems, pdfPng, workbook } from './decode.js';
import { nativeDialog } from './bridge.js';
import { forgetFiles, pick, stage, staged, take, decodeText } from './picker.js';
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
  'no-such-file': 'No tengo ese archivo. Volvé a elegirlo con import_statement.',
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
      '. Usá inspect_ledger kind overview para ver los que sí tengo, o import_statement para cargar uno nuevo.'
  };
}



const statementStatus = { run: async () => ({
    current: TX.loaded
      ? { source: TX.source, demo: TX.demo, rows: TX.txns.length, currencies: TX.currencies.slice(), accounts: TX.accounts.slice() }
      : null,
    /* Files staged but not yet decoded. Without this the model has no way to
       recover the `file_id` of a file the person chose a moment ago, and the
       only visible symptom is it asking for the same file twice. */
    staged: staged(),
    history: history().map(h => ({ id:h.id, name:h.name, rows:h.rows, at:h.at })),
    banks: banks().map(b => ({ bank:b, savedAt: (mappingOf(b) || {}).at }))
  }) };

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
 * `file_id` is the normal route: `import_statement` staged the file and named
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
    reason_es:'Necesito el file_id que te dio import_statement, o el texto del archivo.'
  };
}

function finishHold(name, source, grid, extra){
  if(!grid || grid.length < 2) return { ok:false, reason:'empty-grid', rows: grid ? grid.length : 0,
    reason_es:'Del archivo no salieron filas con datos. ¿Es un extracto o es una carátula?' };
  const x = hold({ name:name, source:source, grid: grid, metadata:extra?.metadata });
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
    next:'import_statement stage commit after reviewing validation'
  }, extra || {});
}

const parse_delimited = { run: async (args) => {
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
        if(grid.length > 100001) return { ok:false, reason:'statement-too-large', reason_es:'El extracto supera 100.000 movimientos. Dividilo en archivos más chicos; no importé una parte incompleta.' };
      }
      return finishHold((src.name || 'extracto').replace(/\.[^.]+$/, ''), src.name || 'texto', grid, { delimiter: g.delim });
    } catch (e){
      return { ok:false, reason:'unreadable', reason_es: (e && e.message) || String(e) };
    }
  } };

const parse_workbook = { run: async (args) => {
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
      metadata:sheets.map(sheet => sheet.rows.slice(0,10).flat().join(' ')).join(' '),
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
  } };

const parse_pdf = { run: async (args) => {
    const src = sourceOf(args, ['un PDF']);
    if(!src.ok) return src;
    const r = await pdfItems(src.bytes);
    if(!r.ok) return { ok:false, reason:'unreadable',
      reason_es:'No pude abrir el PDF: ' + (r.detail || 'puede estar dañado o protegido con contraseña') };
    if(!r.items.length){
      return { ok:false, reason:'scanned', pages:r.pages,
        reason_es:'Este PDF no tiene texto: es una imagen escaneada. Usá inspect_ledger kind document view image para leer cada página con visión y recuperar los movimientos.' };
    }
    const built = pdfToGrid(r.items, { maxPages: args.maxPages });
    return finishHold((args.name || src.name || 'extracto').replace(/\.[^.]+$/, ''), args.name || src.name || 'PDF', built.grid, {
      pages: built.pages, columns: built.columns, items: r.items.length, metadata:r.items.filter(item=>item.page===1).slice(0,40).map(item=>item.str).join(" ")
    });
  } };

const ocr_pdf = { run: async (args) => {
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
        ? 'No encontré texto en la imagen. Probá con una página escaneada más nítida, o con inspect_ledger kind document view image.'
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
  } };



/* This had its own chunked byte-to-base64 loop, identical to the one
   `host/bindings.js` carried and to the one `shared/bytes.js` now owns. Three
   copies of one codec is three places for a RangeError to hide. */
function bytesToDataUri(bytes){ return imageDataUri(bytes, 'image/png'); }

/* ---------------------------------------------------------------
   C · schema inference
   --------------------------------------------------------------- */
const profile_table = { run: async (args) => {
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
  } };

const apply_mapping = { run: async (args) => {
    const res = rowsOf(args.extract_id, { invert: args.invert, acct: args.acct, cur: args.cur, mapping:args.mapping, start_row:args.start_row, header_row:args.header_row });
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
  } };



/* ---------------------------------------------------------------
   D · the truth gate
   --------------------------------------------------------------- */
const validate_extract = { run: async (args) => {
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
  } };

const commit_extract = { run: async (args) => {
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
    syncCur(); syncPeriod(); renderIntake(); go(TX.view, {from:'statement-import'});
    try { openConsole(); } catch { /* the panel may be a closed drawer */ }
    return {
      ok:true, rows: TX.txns.length, currencies: TX.currencies.slice(),
      accounts: TX.accounts.slice(), source: TX.source, demo: TX.demo,
      next: 'go a Pulso y describí el número que acaba de aparecer'
    };
  } };

/* ---------------------------------------------------------------
   F · the app
   --------------------------------------------------------------- */
const export_rows = { run: async () => {
    if(!TX.txns.length) return { ok:false, reason:'empty', reason_es: NO_TXNS };
    exportCsv();
    return { ok:true, rows: TX.txns.length, file:(TX.demo ? 'aurora-demo' : 'aurora-extracto') + '.csv' };
  } };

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

const forget = { run: async (args) => {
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
  } };

const clear_extract = { run: async () => {
    const had = TX.txns.length;
    /* Awaited: the tool's return value says the data is gone, and that has to
       be true by the time it is returned rather than one microtask later. */
    await clearData(false);
    /* Staged files go with the extract. "Borrar el extracto" that leaves the
       PDF on disk in memory, still readable by the agent, is not a deletion. */
    forgetFiles();
    return { ok:true, cleared: had, note:'El extracto se borró. La pantalla quedó en vacío.' };
  } };

async function ingestById(file_id){
  const src = take(file_id);
  if(!src.ok) return src;

  const kind = (src.name.split('.').pop() || '').toLowerCase();
  const decoder = (kind === 'pdf')
    ? parse_pdf
    : ((kind === 'xlsx' || kind === 'xls' || kind === 'ods') ? parse_workbook : parse_delimited);

  let read = /\.(png|jpe?g|webp|bmp)$/i.test(src.name) ? await ocr_pdf.run({ file_id, name:src.name }) : await decoder.run({ file_id, name:src.name });
  if(read.reason === 'scanned') read = await ocr_pdf.run({ file_id, name:src.name, pages:Array.from({ length:read.pages || 1 }, (_,index) => index + 1) });
  if(read.ok === false) return Object.assign({ stage:'decode' }, read);
  const profile = await profile_table.run({ extract_id: read.extract_id });
  const verdict = await validate_extract.run({ extract_id: read.extract_id });
  return {
    ok:true, extract_id: read.extract_id, name: src.name, kind,
    rows: verdict.rows || read.rows, decodedLines:read.lines, columns: read.columns,
    profile: profile.ok ? profile.roles : null,
    verdict: verdict.ok ? verdict.verdict : 'no',
    verdict_es: verdict.ok ? verdict.verdict_es : (verdict.reason_es || 'No pude verificar el archivo.'),
    issues: verdict.ok ? verdict.issues : [],
    caution: read.caution || null,
    next:'import_statement stage commit'
  };
}

/** Commit what `ingestById` verified. The last step of the same chain. */
async function commitById(extract_id, opts){
  return await commit_extract.run(Object.assign({ extract_id }, opts || {}));
}

// Parser implementations stay private. The model sees one import workflow.
export { ingestById, commitById };
export const pipelineStatus = () => statementStatus.run();
export const previewText = async text => {
  const read = await parse_delimited.run({ text });
  if(!read.ok) return read;
  const verdict = await validate_extract.run({ extract_id:read.extract_id });
  return { ...read, ...verdict };
};
export const correctMapping = args => apply_mapping.run(args);
export const validateStatement = id => validate_extract.run({ extract_id:id });
export const removeRows = args => forget.run(args);
export const eraseLedger = () => clear_extract.run();
export const exportLedger = () => export_rows.run();
