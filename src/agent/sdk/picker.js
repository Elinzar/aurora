import { nativeDialog } from './bridge.js';
import { unb64 } from '../../../shared/bytes.js';
import { EXTENSIONS, TEXT } from '../../../shared/formats.js';
/* AGENT/SDK/PICKER */

/* ================================================================
   ACQUIRING A FILE, WHATEVER IS UNDERNEATH
   ------------------------------------------------------------
   The agent used to be told, by its own system prompt, that it could
   not read an Excel "porque necesitás la app instalada" — and then it
   said exactly that, at length, to a person who had offered it a file.

   That sentence was not the model's opinion. It was ours, written into
   `context()` on purpose, and it was true only in the narrowest sense:
   there was no way to get the bytes.

   So this module is the way to get the bytes. There are two, and they
   return the same object:

     · a native dialog, when a host is behind the bridge
       (a native window, or `deno run` serving an /api/bridge route)

     · an ordinary `<input type="file">`, which every browser and every
       OS webview has always had

   The second is not a degraded mode. It is the same mode.

   And the bytes never travel through the model. A 90 KB workbook is
   90,000 numbers, which as a JSON tool result is both a context-window
   catastrophe and a place where a file's contents get summarised by a
   language model before a parser has seen them. Files are staged here
   and referred to by a short id; `parse_workbook` takes the id.
   ================================================================ */

/** What the decoders accept. Anything else is refused with a reason.
 *
 *  Only extensions, never MIME types. `accept` with a MIME type is a
 *  *hint* to the picker, and the way different engines turn a mixed list
 *  of types and extensions into a visible filter is not the same in any two
 *  of them — which is how a dialog ends up showing one format and calling
 *  it a bank statement. An extension list is what every engine matches on
 *  directly. The list itself is shared with the host's native dialog: one
 *  list, so what the dialog offers and what this reader accepts cannot
 *  drift apart.
 */
const ACCEPT = EXTENSIONS.map((e) => '.' + e).join(',');
const EXTS = EXTENSIONS;

/** How much can be staged at once. Generous enough for a year of statements. */
const MAX_FILES = 12;
const MAX_BYTES = 160 * 1024 * 1024;

/** @type {Map<string, {id: string, name: string, size: number, ext: string, bytes: Uint8Array, at: number}>} */
const STAGED = new Map();
let seq = 0;

const extOf = (name) => (String(name || '').split('.').pop() || '').toLowerCase();

/**
 * Hold the bytes and hand back a reference the model can carry.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 */
function stage(name, bytes){
  const ext = extOf(name);
  if(EXTS.indexOf(ext) < 0){
    return { ok: false, reason: 'unsupported-format',
      reason_es: 'No sé leer un ' + (ext ? '.' + ext : 'archivo sin extensión') + '. Necesito un PDF, una imagen (JPEG, PNG), una hoja de cálculo (XLSX, XLS, ODS) o un texto (CSV, TSV, TXT).' };
  }
  if(STAGED.size >= MAX_FILES) throw new Error('Ya tengo ' + MAX_FILES + ' archivos esperando. Ingerí alguno antes de agregar más.');
  if(bytes.length > MAX_BYTES) throw new Error('El archivo pesa ' + Math.round(bytes.length / 1048576) + ' MB y el límite es 160 MB.');
  const id = 'f' + (++seq);
  STAGED.set(id, { id, name: String(name), size: bytes.length, ext, bytes, at: Date.now() });
  return { ok: true, file_id: id, name: String(name), size: bytes.length, kind: ext };
}

const isText = (ext) => TEXT.indexOf(ext) >= 0;

/**
 * Read a text statement in whatever encoding the bank wrote it.
 *
 * The previous version had a windows-1252 fallback sitting behind a
 * `catch`, and `new TextDecoder('utf-8').decode()` never throws:
 * invalid bytes come back as U+FFFD. So the fallback was unreachable
 * code, and a bank export with one accented merchant name — `CAFÉ
 * MARTÍNEZ`, `ÑANDÚ` — decoded into a table of diamonds.
 *
 * The replacement character is the signal instead of the exception. The
 * fallback is only accepted when it actually removes the damage, so a
 * genuine utf-8 file that contains one literal U+FFFD keeps its own bytes
 * rather than being reinterpreted as latin-1.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function decodeText(bytes){
  if(bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF){
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  if(utf8.indexOf('\uFFFD') >= 0){
    const win = new TextDecoder('windows-1252').decode(bytes);
    if(win.indexOf('\uFFFD') < 0) return win;
  }
  return utf8;
}

/** What the model gets for a staged file: never the bytes. */
function describe(f){
  return { file_id: f.id, name: f.name, size: f.size, kind: f.ext };
}

/** Resolve the opaque id the UI gives the model, with an exact unique-name
 * fallback for calls that accidentally use the visible attachment name. */
function resolve(id){
  const key=String(id||'');
  const byId=STAGED.get(key);
  if(byId) return {ok:true,file:byId,matched_by:'id'};
  const byName=Array.from(STAGED.values()).filter(file=>file.name===key);
  if(byName.length===1) return {ok:true,file:byName[0],matched_by:'name'};
  if(byName.length>1) return {ok:false,reason:'ambiguous-file',reason_es:'Hay varios adjuntos con ese nombre. Usá el file_id que aparece junto al nombre.',files:byName.map(describe)};
  return {ok:false,reason:'no-such-file',reason_es:'No encuentro ese adjunto. Usá el file_id que aparece junto al nombre del archivo.',requested_file_id:key};
}

/** Return the canonical opaque id, even when the caller used a unique name. */
function resolveFileId(id){
  const result=resolve(id);
  return result.ok?{ok:true,file_id:result.file.id,matched_by:result.matched_by}:result;
}

/**
 * The bytes of a staged file, by id (or exact unique visible filename).
 * @param {string} id
 * @returns {any}
 */
function take(id){
  const resolved=resolve(id);
  if(!resolved.ok) return resolved;
  const f=resolved.file;
  if(isText(f.ext)){
    try {
      return Object.assign({ ok: true, matched_by:resolved.matched_by }, f, { text: decodeText(f.bytes) });
    } catch (err) {
      return Object.assign({ ok: false }, f, { reason: 'undecodable',
        reason_es: 'No pude decodificar el archivo. Volvelo a guardar como UTF-8 o como Windows-1252.' });
    }
  }
  return Object.assign({ ok: true, matched_by:resolved.matched_by }, f);
}

const staged = () => Array.from(STAGED.values()).map(describe);
/** Release staged bytes. Called when an extract is committed and when the
 *  data is cleared — a file that has already been read into rows has no
 *  reason to sit in memory, least of all in a long session.
 *  @param {string} [id] one file, or all of them */
function forgetFiles(id){ return id ? STAGED.delete(id) : STAGED.clear(); }

/* ---------------------------------------------------------------
   Route 1 · a native dialog
   --------------------------------------------------------------- */
/** Bytes arrive base64 over the HTTP bridge and as a typed array from a
 *  window binding. Both are accepted because both are the same host.
 *  @param {any} raw */
function toBytes(raw){
  if(!raw) return new Uint8Array();
  if(raw instanceof Uint8Array) return raw;
  if(typeof raw === 'string') return unb64(raw);
  if(raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if(Array.isArray(raw)) return Uint8Array.from(raw);
  return new Uint8Array();
}

/**
 * @returns {Promise<{ok: boolean, files?: any[], cancelled?: boolean, reason?: string, reason_es?: string}>}
 */
async function viaHost(){
  const r = await nativeDialog('pick_statements');
  /* `null` is the answer "there is no platform dialog here" — the caller
     falls through to the file input, which every runtime has. */
  if(!r) return { ok: false, reason: 'no-dialog' };
  if(r.cancelled) return { ok: true, cancelled: true, files: [] };
  if(r.ok === false){
    /* A host that exists but has no screen, or has no zenity and no kdialog,
       is not a cancellation and not a dead end. Saying so out loud is what
       makes the fallback — the app's own `<input type="file">`, which opens
       the same OS picker — reachable instead of skipped.

       `reason` is the machine code; `reason_es` is what the agent says. They
       were crossed: the host sends both, and this handed the model the code
       (`no-display`), so the person was told "no-display" instead of a
       sentence. The sentence is the product; the code is for us. */
    return {
      ok: false,
      reason: r.reason || 'dialog-failed',
      reason_es: r.reason_es || '',
    };
  }
  const out = [];
  for(const f of r.files || []){
    const staged0 = stage(f.path || f.name, toBytes(f.bytes));
    if(staged0.ok) out.push(Object.assign(staged0, { path: f.path }));
    else return staged0;
  }
  return { ok: true, files: out };
}

/* ---------------------------------------------------------------
   Route 2 · an ordinary file input
   ---------------------------------------------------------------
   The one every browser has. It is created off-screen, used once and
   removed, so there is no hidden input sitting in the DOM for the rest
   of the session claiming to be something it is not.
   --------------------------------------------------------------- */
/** @returns {Promise<File[]>} */
function viaInput(multiple){
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !!multiple;
    input.accept = ACCEPT;
    input.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;';
    let settled = false;
    const done = (files) => {
      if(settled) return;
      settled = true;
      /* `cancel` is not universally supported, so focus is the backstop: a
         dialog dismissed with Escape hands focus back and fires no event at
         all, which used to leave this promise pending forever. */
      window.removeEventListener('focus', onFocus, true);
      input.remove();
      resolve(files);
    };
    const onFocus = () => {
      /* Only a blur that arrives while no file was chosen is a dismissal. */
      setTimeout(() => { if(!(input.files && input.files.length)) done([]); }, 700);
    };
    input.addEventListener('change', () => done(Array.from(input.files || [])), { once: true });
    window.addEventListener('focus', onFocus, true);
    document.body.appendChild(input);
    try { input.click(); }
    catch (e){ settled = true; input.remove(); reject(e); }
  });
}

/**
 * Ask the person for their statements.
 *
 * This is what `pick_statements` calls, and it is the reason the agent can
 * be told, truthfully, that it reads a PDF, an Excel or a CSV no matter how
 * Aurora was started.
 *
 * @param {{multiple?: boolean}} [opts]
 * @returns {Promise<any>}
 */
async function pick(opts){
  opts = opts || {};
  const multiple = opts.multiple !== false;
  /* The native dialog is better when it exists — it gives real paths, and its
     filters are the user's own. It is not a gate: a host that is absent, that
     fails, or that has no chooser installed all land on the file input, which
     opens the same OS picker through the same browser engine. */
  const native = await viaHost();
  if(native.ok) return native;
  if(native.cancelled) return native;
  const files = await viaInput(multiple);
  if(!files.length){
    /* Cancelled on the fallback with nothing staged. A cancellation is not a
       failure, and it must not be reported as one: the model would apologise
       for something the user chose. */
    return { ok: true, cancelled: true, files: [] };
  }
  const out = [];
  for(const f of files){
    const bytes = new Uint8Array(await f.arrayBuffer());
    const staged0 = stage(f.name, bytes);
    if(!staged0.ok) return staged0;
    out.push(staged0);
  }
  return { ok: true, files: out };
}

/**
 * Stage files the person handed to the app by some other route — a drag onto
 * the window, a paste, the intake drawer. Registered here so the agent can
 * reach them by id exactly as if it had opened the dialog itself, which is
 * what makes "el archivo que acabás de arrastrar" answerable.
 *
 * @param {{name: string, bytes: Uint8Array}[]} files
 */
function stageAll(files){
  const out = [];
  for(const f of files || []){
    const s = stage(f.name, f.bytes);
    if(s.ok) out.push(s);
  }
  return out;
}

export { ACCEPT, EXTS, decodeText, describe, forgetFiles, pick, resolveFileId, stage, stageAll, staged, take };
