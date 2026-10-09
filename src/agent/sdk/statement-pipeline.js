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
import { sniffImage, workbook } from './decode.js';
import { nativeDialog } from './bridge.js';
import { forgetFiles, pick, stage, staged, take, decodeText } from './picker.js';
import { banks, committed, dataRows, drop, factsOf, get, history, hold, mappingOf, pendingForFile, remember, rowsOf } from './store.js';
import { pickSheet } from './tables.js';
import { documentSource, inspectDocument } from './document-source.js';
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
    return { ok:true, name: f.name, bytes: f.bytes, text: f.text, file_id: f.id };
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

/* This had its own chunked byte-to-base64 loop, identical to the one
   `host/bindings.js` carried and to the one `shared/bytes.js` now owns. Three
   copies of one codec is three places for a RangeError to hide. */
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
    // Structured CSV/workbook rows must carry the same source provenance as
    // model-transcribed PDF/image rows. It lets the ledger trace each record
    // to the user's file without keeping the document bytes after commit.
    if(x.file_id){
      x.rows=x.rows.map(row=>row.sourceRefs?.length?row:{...row,sourceRefs:[{
        file_id:x.file_id,file_name:x.source||x.name,source_sha256:x.sourceSha256||'',
        line_id:`r${row.sourceRow||''}`,page:1
      }]});
    }
    /* A selection from the intake may contain several statements. The first
       valid file replaces a demo (or the current extract); later files in
       that same selection append. Never append fictional demo rows into a
       real extract even if a caller accidentally asks for it. */
    const append = args.mode === 'append' && TX.loaded && !TX.demo;
    TX.txns = append ? TX.txns.concat(x.rows) : x.rows;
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

/* One Responses request can carry a small page batch. This avoids paying one
   model round-trip per page while keeping source-page evidence explicit. */
const VISION_PAGES_PER_TURN = 4;

/** Return source pages as actual model vision inputs. */
async function visionPreview(file_id, pages, reason, replacedExtractId, options={}){
  const source=await documentSource(file_id);
  if(!source.ok) return source;
  file_id=source.file_id;
  const prior=replacedExtractId?get(replacedExtractId):pendingForFile(file_id);
  if(prior) drop(prior.id);
  const pageCount=Math.max(1,Number(source.pages)||1);
  const sourceTextAvailable=source.kind==='pdf'&&!options.forceVision&&source.lines.some(line=>String(line.text||'').trim());
  const sourceLines=sourceTextAvailable?source.lines.map(line=>({id:line.id,page:Number(line.page)||1,text:String(line.text||'')})):[];
  // PDF text extraction loses drawn column headers and cell alignment even
  // when every transaction line is selectable. The original page is needed
  // to distinguish an origin-currency amount from a booked UYU/USD amount.
  const pagesForVision=Array.from({length:pageCount},(_,index)=>index+1);
  const extract=hold({name:source.name,source:source.name,grid:[['Fecha','Concepto','Importe','Moneda']],
    metadata:source.lines.slice(0,24).map(line=>line.text||'').join('\n')});
  extract.rows=[];
  extract.file_id=file_id;
  extract.source=source.name;
  extract.sourceCoverage={complete:false,requires_more_pages:true,pages:pageCount,
    pages_with_rows:[],pages_without_movements:[],pending_pages:Array.from({length:pageCount},(_,index)=>index+1),
    ignored_unviewed_pages:[],accepted:0,skipped:0};
  /* Give the model both text and the original page layout. */
  const needed=pagesForVision.slice(0,VISION_PAGES_PER_TURN);
  const imagesByPage=await Promise.all(needed.map(async page=>{
    const inspected=await inspectDocument({file_id,kind:'document',view:'image',page,offset:0,limit:1});
    return inspected.ok?{page,images:inspected._images||[]}:{page,images:[],error:inspected};
  }));
  const failedImage=imagesByPage.find(item=>item.error);
  if(failedImage)return failedImage.error;
  const requested=imagesByPage.filter(item=>item.images.length).map(item=>item.page);
  const images=imagesByPage.flatMap(item=>item.images);
  if(!images.length&&!sourceTextAvailable) return {ok:false,reason:'vision-unavailable',reason_es:'No pude preparar páginas del archivo para enviarlas a visión.'};
  const remaining=pagesForVision.filter(page=>!requested.includes(page));
  const next=sourceTextAvailable
    ? `Este PDF tiene texto seleccionable y sus páginas originales adjuntas. Leé las sourceLines con page y mirá el encabezado y la alineación de las columnas en las imágenes antes de elegir cada importe. Sólo la columna de importe contabilizado es un movimiento; «importe origen» expresa la misma compra en otra moneda y no crea otra fila. Cuando un pago o cargo tenga dos importes contabilizados, uno en $ y otro en US$, cargá ambos por separado. Ejemplo: una fila PAGOS con importes negativos en ambas columnas contabilizadas son dos abonos positivos, no una sola fila; el saldo anterior junto a ella no es un movimiento. Cargá los movimientos de las páginas revisadas en una sola import_statement stage preview y excluí únicamente páginas de resumen, financiación o metadata que no contengan movimientos. Las páginas ${requested.join(', ')} están adjuntas; no las pidas otra vez.${remaining.length?` Quedan páginas para revisar: ${remaining.join(', ')}.`:''}`
    :remaining.length
      ? 'Las páginas '+requested.join(', ')+' ya están adjuntas y marcadas como vistas. Transcribí juntas sus filas en una sola import_statement stage preview usando file_id '+file_id+' y extract_id '+extract.id+'. Para reducir esperas, en esa misma respuesta podés inspeccionar cada una de las próximas páginas de nextPages (hasta 4 llamadas, una por página) con inspect_ledger kind document + view image. Aurora entregará esas imágenes juntas en el siguiente turno. No vuelvas a pedir páginas que ya aparecen en imagePages.'
      : 'Las páginas '+requested.join(', ')+' ya están adjuntas y marcadas como vistas. Transcribí juntas sus movimientos con una sola import_statement stage preview usando file_id '+file_id+' y extract_id '+extract.id+'; no vuelvas a inspeccionar las mismas páginas.';
  return {
    ok:true,stage:'vision',visionRequired:true,file_id,extract_id:extract.id,rows:0,
    sourceCoverage:extract.sourceCoverage,name:source.name,kind:source.kind,
    pages:pageCount,imagePages:requested,nextPages:remaining,
    ...(sourceTextAvailable?{sourceLines}:{}),
    reason_es:reason||'Leé las páginas adjuntas y cargá los movimientos visibles.',
    next,
    _images:images
  };
}

async function ingestById(file_id){
  const src = take(file_id);
  if(!src.ok) return src;
  file_id=src.id;

  if(sniffImage(src.bytes)) return await visionPreview(file_id,[1],
    'Este archivo es una imagen. La adjunté directamente a ChatGPT Vision; leé todos los movimientos visibles, identificá la institución y cargalos en el libro.');

  const kind = (src.name.split('.').pop() || '').toLowerCase();
  if(['jpg','jpeg','png'].includes(kind)) return {ok:false,stage:'decode',reason:'unreadable-image',reason_es:'No pude abrir esta imagen. El archivo puede estar vacío o dañado.'};
  if(!['pdf','xlsx','xls','ods','csv','txt','tsv'].includes(kind)) return {ok:false,stage:'decode',reason:'unsupported-format',reason_es:'Este formato no es compatible. Puedo leer PDF, imágenes, Excel, CSV y TXT.'};
  // A PDF can contain a clean transaction table followed by dates and
  // amounts for financing offers, balances or payment coupons. The table
  // decoder cannot decide which are actual ledger movements. Give its text
  // (and sparse/scanned pages as images) to the model before any append.
  if(kind==='pdf') return await visionPreview(file_id,[],
    'Leé todas las páginas del PDF, separá movimientos de saldos y opciones de financiación, y cargá los movimientos válidos.');
  const decoder = (kind === 'xlsx' || kind === 'xls' || kind === 'ods') ? parse_workbook : parse_delimited;
  const read = await decoder.run({ file_id, name:src.name });
  if(read.ok === false) return Object.assign({ stage:'decode' }, read);
  const pending=get(read.extract_id);
  if(pending){
    pending.file_id=file_id;
    if(src.bytes){
      const digest=await crypto.subtle.digest('SHA-256',src.bytes);
      pending.sourceSha256=[...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
    }
  }
  const profile = await profile_table.run({ extract_id: read.extract_id });
  const verdict = await validate_extract.run({ extract_id: read.extract_id });
  if(!verdict.ok){
    return {
      ok:false,stage:'preview',reason:verdict.reason||'invalid-statement',
      reason_es:verdict.reason_es||'No pude validar la estructura del archivo.',
      extract_id:read.extract_id,name:src.name,kind,rows:0,
      next:'Revisá la fuente y, si permite inferir moneda y columnas, corregí con import_statement stage preview usando este extract_id.'
    };
  }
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
