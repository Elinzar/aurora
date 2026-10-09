import { ACCEPT, forgetFiles, stage } from './picker.js';
import { push } from '../places.js';
import { esc, set } from '../../dom/writer.js';
import { $ } from '../../util/dom.js';
import { log } from '../../util/log.js';
/* AGENT/SDK/ATTACH
 * ================================================================
 * A file, handed to the conversation.
 * ------------------------------------------------------------
 * The pipeline already exists and it is the agent's: `stage()` holds
 * the bytes and hands back an id, and every decoder in the registry
 * reads by that id. So attaching does not add a second way in — it
 * calls the same door `pick_statements` calls, and the agent then
 * decides what to do with the file with its own tools, exactly as if
 * it had opened the dialog itself.
 *
 * Sending the composer with a financial attachment authorizes a
 * validated append and categories on the rows that append added. It
 * never authorizes replacement or deletion; every other write keeps
 * its visible confirmation. Merely staging a file does not start a
 * turn or write anything.
 *
 * With no model connected the same attachment goes to the app's own
 * file intake — the identical chain the window drop uses — and the
 * message says which of the two happened.
 * ================================================================ */

/** @type {{file_id:string, name:string, size:number, kind:string}[]} */
let items = [];

/** Bytes, the way every reader in this app wants them. */
const kb = (/** @type {number} */ n) => (n < 1024 ? n + ' B' : Math.round(n / 1024) + ' KB');

/**
 * Stage a list of `File`s and show them.
 *
 * A refusal is reported per file and never silently swallowed: an
 * unsupported extension dropped on the panel has to say so where the
 * person is looking.
 *
 * @param {FileList|File[]} list
 * @returns {Promise<{ok:boolean, added:number, refused:{name:string, why:string}[]}>}
 */
async function attach(list){
  const files = Array.from(list || []);
  log('attach', 'start count=' + files.length);
  const refused = [];
  let added = 0;
  for(const f of files){
    let bytes;
    try { bytes = new Uint8Array(await f.arrayBuffer()); }
    catch {
      log('attach', 'read failed type=' + (f.type || 'unknown') + ' size=' + (f.size || 0));
      refused.push({ name: f.name, why: 'no se pudo abrir' });
      continue;
    }
    let s;
    try { s = stage(f.name, bytes); }
    catch(e){
      log('attach', 'stage threw type=' + (f.type || 'unknown') + ' size=' + bytes.length + ' error=' + (e && e.name || 'Error'));
      refused.push({ name: f.name, why: e && e.message ? e.message : 'no se pudo adjuntar' });
      continue;
    }
    if(!s.ok){
      log('attach', 'stage refused type=' + (f.type || 'unknown') + ' size=' + bytes.length + ' reason=' + (s.reason || 'unknown'));
      refused.push({ name: f.name, why: s.reason_es || 'no sé leer ese formato' });
      continue;
    }
    items.push({ file_id: s.file_id, name: s.name, size: s.size, kind: s.kind });
    log('attach', 'staged kind=' + s.kind + ' bytes=' + bytes.length);
    added++;
  }
  render();
  /* A refusal is a sentence, said where the person is looking. The first
     version of this collected them and returned them, which is right for a
     caller and silent for a human: the drop simply did nothing and the
     paperclip looked broken. */
  if(refused.length){
    push('msg--sys', 'Sistema', refused.map(r =>
      '<b>' + esc(r.name) + '</b>: ' + esc(r.why)).join('<br>'));
  }
  log('attach', 'complete added=' + added + ' refused=' + refused.length);
  return { ok: added > 0, added, refused };
}

/**
 * The attachments, as the model needs to see them.
 *
 * Only descriptors — id, name, size, kind. The bytes stay in the
 * staging map and are read once, by id, by whichever decoder the model
 * reaches for. A bank statement in the conversation body would be a
 * statement in the log file, on disk, in whatever the provider keeps.
 *
 * @returns {string}
 */
function manifest(){
  if(!items.length) return '';
  const lines = items.map(f => '· ' + f.file_id + ' — ' + f.name + ' (' + kb(f.size) + ', ' + f.kind.toUpperCase() + ')').join('\n');
  return '\n\n[archivos adjuntos a esta pregunta, con su id]\n' + lines +
    '\nUsá las herramientas de lectura y perfilado sobre esos ids; no los adivines ni pidas que los peguen de nuevo.';
}

/** @returns {{file_id:string, name:string, size:number, kind:string}[]} */
function list(){ return items.slice(); }

/** Release one, or all of them. The bytes go with them. */
function release(file_id){
  if(file_id){
    const i = items.findIndex(f => f.file_id === file_id);
    if(i >= 0) items.splice(i, 1);
    forgetFiles(file_id);
  } else {
    items.forEach(f => forgetFiles(f.file_id));
    items = [];
  }
  render();
}

/**
 * Forget the chips, keep the bytes.
 *
 * `release()` answers "the person removed this", and it takes the staged bytes
 * with it. That is right for the × on a chip and wrong for the moment a turn
 * starts: the chips stop being a thing you can still cancel and become a list
 * of what this turn is reading, and the bytes have to outlive that moment by
 * however long the model takes.
 *
 * The two are separate because conflating them is what made an attachment
 * unreadable: the composer cleared the chips by releasing them, the bytes went
 * with them, and the first tool call came back with "No tengo ese archivo" about
 * a file that was sitting in the window a moment earlier.
 */
function detach(){
  items = [];
  render();
}

function render(){
  const box = $('#ask-files');
  if(!box) return;
  if(!items.length){ box.replaceChildren(); box.hidden = true; return; }
  box.hidden = false;
  set(box, items.map(f =>
    '<span class="att" data-att="' + esc(f.file_id) + '" data-od-id="att-' + esc(f.file_id) + '">' +
      '<b>' + esc(f.name) + '</b>' +
      '<span class="att__m">' + kb(f.size) + ' · ' + esc(f.kind.toUpperCase()) + '</span>' +
      '<button type="button" class="att__x" data-drop-att="' + esc(f.file_id) + '" aria-label="Quitar ' + esc(f.name) + '">' +
        '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>' +
      '</button>' +
    '</span>').join(''));
}

/**
 * Put the one accepted-format list on every file input the app owns.
 *
 * Both inputs used to carry their own `accept`, written by hand in the
 * markup, and both were wrong in a different way: the paperclip's list had
 * drifted from the decoders', and the intake's listed `.csv,.txt,text/csv,
 * text/plain` — so a person with a spreadsheet or a PDF opened the dialog and
 * saw nothing that looked like their statement. `accept` is only a hint, but a
 * hint that hides the file you came for is indistinguishable from a bug.
 *
 * There is one list, `ACCEPT`, and it is derived from the extensions the
 * decoders actually handle.
 */
function acceptSync(){
  for(const id of ['file', 'ask-file']){
    /* `querySelector` hands back `Element`; this is the one place that knows
       it asked for an `<input type="file">`, and the annotation says so rather
       than the assignment quietly doing nothing. */
    const el = /** @type {HTMLInputElement | null} */ (
      document.querySelector('input[type="file"]#' + id));
    if(el) el.accept = ACCEPT;
  }
}

/** A dropped file is an instruction to read it, sent through the composer. */
async function drop(files){
  log('attach', 'drop received');
  const result = await attach(files);
  if(result.added){
    const form = $('#ask');
    if(form){ log('attach', 'drop submit'); form.requestSubmit(); }
    else log('attach', 'drop submit failed: composer missing');
  }
  return result;
}

/**
 * Wire the panel: the clip, the hidden input, and the whole panel as a
 * drop target.
 *
 * The drop handler lives on the console rather than on the window
 * because the window already swallows drops to stop the browser from
 * navigating — the panel is where "put it here" is meant to be read.
 */
function wire(){
  const input = $('#ask-file');
  const clip = $('#btn-attach');
  const panel = $('#console');
  if(clip && input) clip.addEventListener('click', () => input.click());
  if(input) input.addEventListener('change', e => {
    const files = e.target.files;
    log('attach', 'picker change count=' + (files?.length || 0));
    if(files && files.length) void attach(files);
    e.target.value = '';
  });

  const strip = $('#ask-files');
  if(strip) strip.addEventListener('click', e => {
    const b = e.target.closest('[data-drop-att]');
    if(b) release(b.dataset.dropAtt);
  });

  if(!panel) return;
  let depth = 0;
  panel.addEventListener('dragenter', e => {
    e.preventDefault();
    depth++;
    panel.dataset.drop = 'true';
  });
  panel.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  panel.addEventListener('dragleave', () => {
    /* dragleave fires for every child crossed, so a counter is the only
       way the hint does not flicker off while the file is still over it. */
    depth = Math.max(0, depth - 1);
    if(!depth) panel.dataset.drop = 'false';
  });
  panel.addEventListener('drop', e => {
    e.preventDefault();
    e.stopPropagation();
    depth = 0;
    panel.dataset.drop = 'false';
    const files = e.dataTransfer && e.dataTransfer.files;
    if(!files || !files.length) return;
    log('attach', 'chat drop count=' + files.length);
    /* A drop is an instruction, not an attachment.
     * ------------------------------------------------------------
     * This handler used to stop at `attach(files)`, which staged the
     * bytes and drew the chip — and stopped. Nothing started a turn,
     * because only the form's `submit` handler starts one and a drop
     * fires no submit. So the file arrived, was proven to have
     * arrived, and went nowhere: the panel looked like it had eaten
     * the statement.
     *
     * It goes through the composer's own submit rather than a second
     * path into the loop, because that handler already treats "an
     * attachment with no question" as an intent — the exact thing a
     * dropped file is. One door, and the paperclip keeps its
     * different behaviour on purpose: attaching is an invitation to
     * type, dropping is a request to be read.
     */
    void drop(files);
  });
}

export { acceptSync, attach, detach, drop, list, manifest, wire };
