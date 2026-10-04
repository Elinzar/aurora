import { forgetFiles, stage } from './picker.js';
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
 * That matters in one direction more than the other: nothing is
 * ingested on attach. An attachment is a *reference*, and turning a
 * reference into 3,742 rows in the user's extract is a write, which
 * goes through the same confirmation the agent's own commits go
 * through. A paperclip that silently replaced the user's statement
 * would be the worst thing this panel could do.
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
  const refused = [];
  let added = 0;
  for(const f of files){
    let bytes;
    try { bytes = new Uint8Array(await f.arrayBuffer()); }
    catch {
      refused.push({ name: f.name, why: 'no se pudo abrir' });
      continue;
    }
    const s = stage(f.name, bytes);
    if(!s.ok){
      refused.push({ name: f.name, why: s.reason_es || 'no sé leer ese formato' });
      continue;
    }
    items.push({ file_id: s.file_id, name: s.name, size: s.size, kind: s.kind });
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
  if(added) log('attach', added + ' archivo(s) adjunto(s)');
  if(refused.length) log('attach', refused.length + ' rechazo(s)');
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
    if(e.target.files && e.target.files.length) attach(e.target.files);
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
    if(files && files.length) attach(files);
  });
}

export { attach, list, manifest, release, wire };
