import { push, say } from '../agent/places.js';
import { closeIntake, renderIntake, toast } from './intake.js';
import { go } from './nav.js';
import { commitById, ingestById } from '../agent/sdk/tools.js';
import { stage } from '../agent/sdk/picker.js';
import { TX } from '../data/state.js';
import { esc } from '../dom/writer.js';
import { moneyC, n0, perLong } from '../format.js';
import { analyse } from '../data/analytics.js';
import { $ } from '../util/dom.js';
/* APP/FILES */

/* ================================================================
   A FILE DROPPED ON THE WINDOW
   ------------------------------------------------------------
   This used to be a `FileReader.readAsText` and nothing else, which
   meant that dropping a PDF or an Excel on the instrument produced a
   toast saying "No pude leer el archivo" — while the agent, two
   panels away, had just promised it could read exactly that.

   It now runs the agent's own chain: `ingestById` decodes the file,
   profiles its columns and validates it, and `commitById` writes the
   rows. Same four tools, same order, same verdict. There is one
   pipeline and three doors into it — the agent, the file button, and
   the drop target — and none of them can disagree about what a bank
   statement is.
   ================================================================ */

/**
 * @param {File} f
 * @returns {Promise<void>}
 */
async function readFile(f){
  if(!f) return;
  let bytes;
  try { bytes = new Uint8Array(await f.arrayBuffer()); }
  catch(e){
    toast('No pude abrir ' + f.name + '.');
    push('msg--sys', 'Sistema', esc('No pude abrir <b>' + esc(f.name) + '</b>: ' + esc(e.message || 'archivo ilegible') + '.'));
    return;
  }

  const box = $('#file-state');
  if(box) box.textContent = 'Leyendo ' + f.name + '…';

  /* Staging happens first and its own refusal is the one we report: an
     unsupported extension is a different conversation from a corrupt
     file, and lumping them together is how a user ends up thinking the
     app cannot read anything. */
  const st = stage(f.name, bytes);
  if(!st.ok){
    toast(st.reason_es || 'No sé leer ese archivo.');
    push('msg--sys', 'Sistema', esc(st.reason_es || 'No sé leer ese formato.'));
    if(box) box.textContent = '';
    return;
  }
  await ingestStaged(st.file_id, f.name, box);
}

/**
 * Everything that happens once the bytes are held: decode, profile,
 * validate, and — only if the verdict is clean — write the rows.
 *
 * This is the half of the chain a chat attachment shares, so it exists
 * once. `readFile` is the front door that stages a `File` and calls it;
 * an attachment is already staged by the time it gets here, so it calls it
 * directly. Two doors, one pipeline: what a dropped PDF means and what a
 * paperclipped PDF means cannot drift apart, because there is only one
 * thing that happens next.
 *
 * @param {string} file_id
 * @param {string} name
 * @param {any} [box] the intake drawer's caption, when one is on screen
 */
async function ingestStaged(file_id, name, box){
  const read = await ingestById(file_id);
  if(!read.ok){
    /* The verdict the decoder produced is already a sentence written for a
       person. Saying it verbatim is both the honest and the shortest
       option. */
    toast('No pude leer el archivo');
    push('msg--sys', 'Sistema', esc(read.reason_es || read.reason || 'No pude leer el archivo.'));
    if(box) box.textContent = '';
    return { ok: false, reason: read.reason, reason_es: read.reason_es };
  }

  /* The findings are stated BEFORE the rows are written, not after: a warning
     about a misread sign convention is only worth anything while the user can
     still stop it. */
  const said = [read.verdict_es].concat(read.caution ? [read.caution] : []).join(' ');
  if(read.verdict === 'no'){
    toast('El archivo tiene problemas');
    push('msg--sys', 'Sistema', esc(said));
    say('Leí <b>' + n0(read.rows) + '</b> filas de <b>' + esc(name) + '</b> pero hay algo que no cierra: ' +
      esc(read.verdict_es) + ' <em>No lo cargué. Decime cómo seguimos.</em>');
    if(box) box.textContent = '';
    return { ok: false, reason: 'verdict', verdict: 'no', rows: read.rows };
  }

  await commitById(read.extract_id);
  closeIntake(); renderIntake(); go('pulso');
  toast(n0(read.rows) + ' movimientos leídos de ' + name);
  if(box) box.textContent = '';

  const an = analyse(30, TX.cur);
  say('Listo: leí <b>' + n0(read.rows) + '</b> movimientos de <b>' + esc(name) + '</b> en ' + TX.currencies.join(' y ') + '. ' +
    (an.income ? 'En ' + perLong(an.days) + ' entrá' + (an.income > 1000 ? 'n' : '') + ' ' + moneyC(an.income, an.cur) + ' y salís con ' + moneyC(an.spend, an.cur) + '.' : 'No veo ingresos en el período.') +
    ' Decime <em>"¿en qué gasté más?"</em> o <em>"señalamé la palanca"</em>.');
  return { ok: true, rows: read.rows, extract_id: read.extract_id };
}

export { ingestStaged, readFile };