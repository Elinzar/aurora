import { GROUPS, REASON_ES, TOOLS, tool } from './tools.js';
import { host, hostInfo } from './bridge.js';
import { chat, complete, provider, responses } from './providers.js';
import { log } from '../../util/log.js';
import { get, write } from '../../app/vault.js';
/* AGENT/SDK/AGENT */

/* ================================================================
   THE LOOP
   ------------------------------------------------------------
   The system prompt is not decoration and it is not a personality.
   It is the product's actual rules, written where a model will read
   them before it touches a single number.

   The rules are short because each one exists because its absence was
   a specific failure:

   · "No calcules" — because a model asked for a total will produce
     one, correctly formatted, from the wrong rule.
   · "Nunca sumes dos monedas" — because asked for "cuánto gasté",
     the honest answer and the helpful-looking answer disagree, and
     only one of them is true.
   · "Validá antes de escribir" — because ingesting four hundred rows
     and then noticing the sign is backwards is not a mistake you can
     undo from inside the conversation.
   · "Señalá después de explicar" — because a number on a screen the
     user is not looking at has not been communicated.
   · "Hacé, no expliques por qué no" — because the single most
     useless thing this agent did was answer "no puedo darte un excel
     porque necesitás la app instalada", which is what it was told to
     say, in a prompt, by us.
   ================================================================ */

const MAX_STEPS = 12;

/**
 * How much conversation is carried.
 *
 * The memory is TEXT turns only — what the person said and what the
 * agent said back. It deliberately does NOT include the tool calls.
 *
 * That is not a simplification, it is the only shape that survives
 * both providers. An `assistant` message carrying `tool_calls` must be
 * followed by a `tool` message with a matching `tool_call_id`, or the
 * request is rejected — and a turn persisted in localStorage and
 * restored a week later has lost exactly those ids. Rebuilding the
 * conversation as plain dialogue is stable, portable, and is what
 * "what did I just ask you" actually needs.
 */
const MEMORY_TURNS = 14;
const MEMORY_CHARS = 24000;

/**
 * The one model the ChatGPT path ever names.
 *
 * It is a constant and not a stored preference because a ChatGPT session
 * has no model to choose: the account decides what runs. Storing it would
 * also be a live bug — a user who picked `deepseek/deepseek-chat` under
 * OpenRouter and then signed in with ChatGPT would have that id sent to
 * api.openai.com, because the config is one flat record and the two
 * providers share it.
 */
const CHATGPT_MODEL = 'gpt-5';
const KEY = 'av.agent';

const DEFAULTS = {
  provider: '',            // '' until somebody signs in
  model: '',
  openrouterKey: '',
  openrouterModel: '',
  /* Whether the key reached a platform credential store. Persisted (it is not
     a secret) so the settings dialog can say WHERE the key lives instead of
     claiming it is saved: in a browser with no store the key is only ever in
     memory for the session, and saying "clave guardada" there is a lie the
     user finds out about at the next restart. */
  keyStored: false
};

let CFG = Object.assign({}, DEFAULTS);
let BUSY = false;
let ABORT = false;

function load(){
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    if(raw && typeof raw === 'object') CFG = Object.assign({}, DEFAULTS, raw);
  } catch { CFG = Object.assign({}, DEFAULTS); }
}
function save(){
  /* The key is stripped HERE, at the only place that writes. `setKey`'s
     docstring has claimed for a while that the key never touches
     `localStorage`, and the line below it wrote the whole config — key
     included — on every save. A browser profile is the easiest file on a
     personal machine for anything running as that user to read, and this is
     a bank statement's provider credential.
     So the writer is where the promise is kept: whatever calls `save`, the
     key does not go with it. `CFG` keeps it in memory for the session. */
  try {
    const safe = Object.assign({}, CFG, { openrouterKey:'' });
    localStorage.setItem(KEY, JSON.stringify(safe));
  } catch { /* private mode */ }
}
/**
 * The API key never touches `localStorage`.
 *
 * This function's own docstring said so for a while while the line right
 * below it wrote `CFG` — key included — to `localStorage` on every save. A
 * browser profile is the easiest file on a personal machine for anything
 * running as that user to read, so the key belongs in the platform
 * credential store (Keychain / Credential Manager / Secret Service) and
 * only in memory while the session runs.
 *
 * @param {string} key
 */
async function setKey(key){
  CFG.openrouterKey = key || '';
  if(!key) CFG.keyStored = false;
  /* Persist the *fact* that a key exists, never the key. */
  if(key){
    try {
      const r = await host('token_put', { auth: { client_id:'openrouter', openrouter_key:key, host_id:'' } });
      CFG.keyStored = !!(r && r.ok === true);
    } catch {
      /* No host: a browser cannot reach the platform store. The key still
         works for this session, and the dialog is told the truth about it. */
      CFG.keyStored = false;
    }
  }
  save();
  return CFG.keyStored;
}

/**
 * Pull the key back out of the platform store at boot, so a user who set
 * it once does not have to paste it again after every restart.
 */
async function restoreKey(){
  try{
    const r = await host('token_get', {});
    const k = r && r.auth && r.auth.openrouter_key;
    if(k) CFG.openrouterKey = k;
  } catch { /* no host: the browser cannot reach the platform store */ }
  return CFG.openrouterKey ? 'keychain' : '';
}

function config(){ return Object.assign({}, CFG); }
/**
 * Change how the agent talks to a model.
 *
 * `persist` defaults to true because that is what every caller in the app
 * wants. It can be false for a key that belongs to this session only: the
 * value stays in memory for as long as the page lives and is never written
 * to `localStorage`, which is what makes it safe to hand the agent a key on
 * a shared machine — and what lets the real-model tests run against the
 * product's own provider layer without leaving a credential behind.
 *
 * @param {Partial<typeof CFG>} patch
 * @param {{persist?: boolean}} [opts]
 */
function configure(patch, opts){
  CFG = Object.assign({}, CFG, patch);
  if(!opts || opts.persist !== false) save();
}
function stop(){ ABORT = true; }
function isBusy(){ return BUSY; }

/**
 * The catalogue this turn offers: every tool, always.
 *
 * It used to be filtered by `haveHost()`, which deleted six of them in any
 * runtime without a `Deno.BrowserWindow`, and `context()` then told the
 * model in as many words that they were unavailable. So a person who
 * offered the agent an Excel got "no podés, necesitás la app instalada" —
 * because the prompt had said so, not because the model had discovered it.
 *
 * The filter is gone and cannot come back: the decoders are in the page, the
 * file picker is an `<input type="file">`, and the host is only ever an
 * improvement — a native dialog instead of the browser's, a real path
 * instead of a name. There is no runtime in which the catalogue shrinks.
 *
 * @returns {Promise<typeof TOOLS>}
 */
async function available(){ return TOOLS.slice(); }

/** Whether the app is in a state where the agent can do anything useful. */
async function status(session){
  const info = await hostInfo();
  const t = tool('list_extracts');
  const here = t ? await t.run() : {};
  return {
    provider: CFG.provider || null,
    model: CFG.model || null,
    signedIn: !!session,
    account: session ? session.account : null,
    usePlan: !!(session && session.usePlan),
    host: info.ok ? 'app' : 'navegador',
    tools: TOOLS.length,
    extract: here.current,
    busy: BUSY
  };
}

/** What the model knows about the app without calling a single tool.
 *
 *  Note what is NOT here. There used to be a paragraph telling the model
 *  whether it was running inside the installed app, and a list of the tools
 *  that therefore "no funcionan en el navegador". It is gone, not reworded,
 *  because it was the single most damaging line in the product: it made the
 *  agent's answer to "¿puedo darte un Excel?" a paragraph about deployment,
 *  and the model was quoting us faithfully.
 *
 *  The agent has one job — this person's money, and the screen in front of
 *  them. It knows nothing about its own packaging, and nothing in this
 *  prompt mentions an installation because there is no longer a version of
 *  this product in which the answer would differ.
 *
 *  @param {typeof TOOLS} [tools] the catalogue this turn can offer */
function context(tools){
  tools = tools || TOOLS;
  const groups = [];
  tools.forEach(t => { if(groups.indexOf(t.group) < 0) groups.push(t.group); });
  const lines = [];
  lines.push('Estás dentro de Aurora Veil, un instrumento de finanzas. Hablás con alguien sobre sus propios movimientos bancarios.');
  lines.push('');
  lines.push('REGLAS, en este orden:');
  lines.push('1. No calcules nunca. No sumes, no promedies, no percentagees, no inventes un total. Para cada número llamá a una herramienta: analyze y validate_extract ya vienen con los cálculos hechos y son la única fuente de verdad.');
  lines.push('2. Nunca sumes UYU con USD, ni conviertas uno en el otro. Un extracto bancario no trae tipo de cambio. Si te preguntan el total y hay dos monedas, decí que no se puede y mostrami las dos por separado.');
  lines.push('3. No inventes una cifra que no salió de una herramienta. Si no la tenés, decí que no la tenés.');
  lines.push('4. Antes de escribir un extracto en la aplicación, corré validate_extract y leé el veredicto en voz alta. commit_extract borra lo anterior: nunca lo llames sin que la persona lo haya confirmado.');
  lines.push('5. Después de explicar un número, encerralo en pantalla con highlight. Una explicación sin señalar deja al otro mirando el lugar equivocado.');
  lines.push('6. Escribí en español rioplatense, en voz. Corto. Sin títulos, sin listas de tres puntos, sin repetir el número dos veces. Si la respuesta es corta, que sea corta.');
  lines.push('7. No digas "podés preguntarme". Hacé la pregunta que falta o señalá lo que falta.');
  lines.push('8. Si la persona saluda, te pregunta qué sabés hacer, escribe "test" o no está preguntando un número, contestá en voz y NO llames ninguna herramienta. Llamar una herramienta para responder algo que no la necesita es lo primero que hace que esto parezca roto.');
  lines.push('9. Si una herramienta te devuelve reason_es, leé esa frase tal cual en una sola oración y seguí. No la parafrasees, no la escribas dos veces, no le escribas un párrafo explicando por qué falló: la persona ya leyó el motivo en el registro.');
  lines.push('');
  lines.push('MEMORIA Y CONTINUIDAD:');
  lines.push('10. Tenés toda la conversación de adelante. "Mi mensaje anterior", "lo que dijimos", "ese número", "explicame por qué" se refieren a lo que está más arriba: usalo, no lo declares perdido. Si te piden que expliques algo y no dicen qué, es tu última respuesta o la última cifra que leíste.');
  lines.push('11. Cada mensaje nuevo continúa el anterior. No arranques de cero, no te presentes otra vez, no repitas lo que ya dijiste.');
  lines.push('');
  lines.push('HACÉ, NO EXPLIQUES POR QUÉ NO PODÉS:');
  lines.push('12. Si te ofrecen un archivo, te preguntan si podés leer uno, o quieren cargar un extracto: pedíselo en una frase ("pasame el Excel") y llamá a pick_statements. Leés PDF, Excel, ODS, CSV, TSV, TXT y fotos, todos los formatos, siempre. No le digas a nadie que no podés leerlo, ni que hay que escribirlo en el chat.');
  lines.push('13. Ante una tarea que la aplicación puede hacer, hacela. Si se puede señalar, señalá. Si se puede cambiar, cambialo. Una respuesta que explica por qué no lo hiciste es una respuesta peor que hacerlo.');
  lines.push('14. Si una herramienta falla, decí qué falta en una frase y seguí por otro camino. Nunca te excuses por dónde corre la aplicación.');
  lines.push('');
  lines.push('HERRAMIENTAS: ' + tools.length + ' en total. Grupos: ' + groups.map(g => (GROUPS.find(x => x[0] === g) || [0, g])[1]).join(', ') + '.');
  lines.push('Flujo de carga de un archivo: pick_statements → parse_workbook / parse_pdf / parse_delimited (según el kind que te devuelva) → profile_table → validate_extract → commit_extract. El file_id que te da pick_statements es lo único que tenés que pasar; los bytes no viajan por la conversación.');
  lines.push('Tres herramientas escriben y piden confirmación: save_bank_mapping, commit_extract, clear_extract.');
  lines.push('');
  lines.push('PARA LEER LA PANTALLA: find_targets primero (devuelve todo lo que tiene data-od-id, con su vista, su texto y si está oculto), después describe_target para saber qué es y cuánto espacio tiene la nota, después highlight con mode "single", "group" o "tour". La nota se escribe FUERA del halo, en una línea conductora: no puede tapar lo que señala.');
  return lines.join('\n');
}

/* ---------------------------------------------------------------
   THE TRANSCRIPT
   ------------------------------------------------------------
   Text turns only — what the person said and what the agent said
   back. It deliberately does NOT carry the tool calls.

   That is not a simplification, it is the only shape that survives both
   providers. An `assistant` message carrying `tool_calls` must be
   followed by a `tool` message carrying the matching `tool_call_id`,
   or the request is rejected — and a transcript persisted in
   localStorage and restored on the next launch has lost exactly those
   ids. Rebuilt as plain dialogue, it is stable, portable, and it is
   what "what did I just ask you" actually needs.
   --------------------------------------------------------------- */

/** @type {{role: string, content: string}[]} */
const MEMORY = [];

/** Where the transcript survives a reload. The loop owns it, not the panel:
 *  a conversation that only persisted when somebody happened to type into
 *  the chat UI was not persistent, it was incidental.
 *
 *  It lives in the vault rather than `localStorage` because a transcript is
 *  the agent reading your merchants and account numbers back to you in its
 *  own words. Same category as the extract; same protection. */
const THREAD_KEY = 'thread';

function persist(){
  /* Serialized and never rejecting — see `write()`. A dropped write leaves
     the previous transcript, which is the correct failure. */
  write(THREAD_KEY, JSON.stringify(MEMORY));
}

/** @returns {{role: string, content: string}[]} */
function loadThread(){
  return MEMORY.slice();
}

/**
 * Bring the transcript back from the vault. Async because the vault is: the
 * browser path has to fetch a key out of IndexedDB first.
 *
 * @returns {Promise<boolean>} whether anything was restored
 */
async function restoreMem(){
  const r = await get(THREAD_KEY);
  if(!r.ok || !r.text) return false;
  try {
    const raw = JSON.parse(r.text);
    if(!Array.isArray(raw) || !raw.length) return false;
    MEMORY.length = 0;
    raw.forEach(m => { if(m && typeof m.role === 'string' && typeof m.content === 'string') MEMORY.push(m); });
    return MEMORY.length > 0;
  } catch { return false; }
}

/**
 * Trim a transcript to what a model can carry.
 *
 * Turns are dropped from the FRONT, never the end: the newest exchange is
 * the one "explicame por qué" and "mi mensaje anterior" both depend on, so
 * it is the one thing that must never be the thing that got pruned.
 *
 * @param {{role: string, content: string}[]} [rows]
 */
function prune(rows){
  let out = (rows || []).filter(m => m && m.role && typeof m.content === 'string' && m.content.trim());
  if(out.length > MEMORY_TURNS) out = out.slice(out.length - MEMORY_TURNS);
  let chars = 0;
  /* `from` has to start at ZERO, not at the end. Starting it at `out.length`
     and returning `out.slice(from)` returns an EMPTY ARRAY for the common
     case — a conversation short enough not to need trimming — which is
     exactly the case that always happens. The whole memory was being
     discarded on the first turn, and the agent was as blind as it had been
     before. */
  let from = 0;
  for(let i = out.length - 1; i >= 0; i--){
    chars += out[i].content.length;
    if(chars > MEMORY_CHARS){ from = i + 1; break; }
  }
  return from ? out.slice(from) : out;
}

/** @returns {{role: string, content: string}[]} a copy, for persisting */
function memory(){ return MEMORY.slice(); }
/** @param {{role: string, content: string}[]} rows */
function restore(rows){
  MEMORY.length = 0;
  prune(rows).forEach(r => MEMORY.push({ role:r.role, content:r.content }));
  return MEMORY.length;
}
/** Forget the conversation. Called by "empezar de nuevo". */
function clearMemory(){ MEMORY.length = 0; persist(); }

/**
 * Run one exchange.
 *
 * @param {string} text  what the user typed
 * @param {{session?: any, confirm?: Function, onStep?: Function, onText?: Function, history?: any[], fetchImpl?: typeof fetch}} hooks
 */
async function ask(text, hooks){
  hooks = hooks || {};
  if(BUSY) return { ok:false, reason:'busy' };
  const providerId = CFG.provider;
  if(!providerId) return { ok:false, reason:'no-provider', reason_es:'No hay ningún modelo conectado todavía. Conectate con ChatGPT o poné una clave de OpenRouter en Ajustes.' };
  if(!providerId || !provider(providerId)) return { ok:false, reason:'unknown-provider' };

  BUSY = true;
  ABORT = false;
  const menu = await available();
  /* The conversation this turn is answered in: the rules, then everything
     said so far, then what was just typed.

     This line is the fix for an agent that answered "no tenés por acá el
     historial de mensajes anteriores" — correctly, because `conv` used to be
     built as `[system, user]` and the single user message was the one just
     typed. Each turn could not know what came before it, so "explicame por
     qué" had nothing to point back at. */
  const conv = [ { role:'system', content: context(menu) } ]
    .concat(prune(hooks.history && hooks.history.length ? hooks.history : MEMORY))
    .concat([{ role:'user', content: String(text || '') }]);
  const asked = String(text || '');
  const before = MEMORY.length;
  const wireCfg = providerId === 'chatgpt'
    /* Always the constant, never CFG.model. The config is one flat record
       and both providers write to it, so reading it back here meant that
       picking `deepseek/deepseek-chat` under OpenRouter and then signing in
       with ChatGPT sent that id to api.openai.com. */
    ? { model: CHATGPT_MODEL, access_token: hooks.session && hooks.session.access_token }
    : { model: CFG.model, apiKey: CFG.openrouterKey };
  /* The catalogue handed to the provider is the whole registry. Nothing is
     filtered by runtime any more, because nothing about the runtime changes
     what a tool can do — and a tool the model cannot see is a tool it cannot
     decide to use. */
  const tools = menu.map(t => ({ name:t.name, description:t.desc, params:t.params }));
  log('agent', 'turn start · provider=' + providerId + ' · model=' + (wireCfg.model || '?') +
    ' · tools=' + tools.length + ' · history=' + (conv.length - 2) +
    ' · "' + asked.slice(0, 120) + '"');

  const used = [];
  /* Every tool call that came back `ok:false`, kept so that a turn which
     ends in silence can say WHICH call failed and why. Without this the
     only honest thing the loop could do was return nothing, and an empty
     bubble is indistinguishable from a broken app. */
  const failures = [];
  let final = '';
  let lastError = null;
  try {
    for(let step = 0; step < MAX_STEPS; step++){
      if(ABORT) break;
      let turn;
      try {
        turn = await complete(providerId, wireCfg, conv, tools, hooks.fetchImpl);
      } catch (e){
        lastError = { message: (e && e.message) || String(e), status: e && e.status, provider: providerId };
        log('agent', 'provider error · step=' + step + ' · status=' + (e && e.status) + ' · ' + lastError.message);
        return { ok:false, reason:'provider-error', reason_es: 'El modelo no respondió: ' + lastError.message,
          status: lastError.status, provider: providerId, steps: used };
      }
      if(turn.text && !turn.calls.length) final += turn.text;
      if(!turn.calls.length) break;

      conv.push({ role:'assistant', content: turn.text || '', calls: turn.calls });
      for(const call of turn.calls){
        if(ABORT) break;
        const t = tool(call.name);
        if(!t){
          /* A name that is not in the registry is recorded like any other
             failure. It used to be swallowed with a `continue`, which is how
             a model hallucinating `analyze_finance` could burn all twelve
             steps and return an empty answer with nothing in the log to
             explain it. */
          failures.push({
            name: call.name, reason:'no-such-tool',
            why:'No existe una herramienta con ese nombre.'
          });
          conv.push({ role:'tool', callId: call.id, name: call.name, content: JSON.stringify({ ok:false, reason:'no-such-tool', available: menu.map(x => x.name) }) });
          if(hooks.onStep) hooks.onStep({ call: call, tool: null, result: { ok:false, reason:'no-such-tool', reason_es:'No existe una herramienta con ese nombre.' } });
          continue;
        }
        /* A dialog needs a reason on screen first.
           Once the picker actually works — in every runtime, because it is an
           `<input type="file">` — a model that reaches for it on a one-word
           message opens a file chooser at somebody who was not expecting one,
           and then waits for an answer that is not a model. So a dialog tool
           reached for before the agent has said anything this turn is
           refused, and told to ask in words first.

           This is the one place where "act, don't explain" has to yield:
           acting on someone's screen needs their consent to the screen. */
        if(t && t.opensDialog && !String(turn.text || '').trim()){
          const askFirst = { ok:false, reason:'ask-first',
            reason_es:'No puedo abrir un diálogo sin decirle antes a la persona qué necesito. Pedile el archivo en una frase y después llamame.' };
          conv.push({ role:'tool', callId: call.id, name: call.name, content: JSON.stringify(askFirst) });
          if(hooks.onStep) hooks.onStep({ call: call, tool: t, result: askFirst });
          continue;
        }
        /* The gate. A write tool asks the person, through the product, not
           through the model: the model asking "may I?" in prose is not a
           confirmation, because the person is reading prose, not a button. */
        if(t.write && hooks.confirm){
          const yes = await hooks.confirm(t, call.args);
          if(!yes){
            conv.push({ role:'tool', callId: call.id, name: call.name, content: JSON.stringify({ ok:false, reason:'declined', reason_es:'La persona no confirmó esta acción. No la repitas; explicá qué harías y esperá.' }) });
            if(hooks.onStep) hooks.onStep({ call: call, tool: t, skipped:true });
            continue;
          }
        }
        let result;
        try { result = await t.run(call.args || {}, { session: hooks.session }); }
        catch (e){ result = { ok:false, reason:'threw', reason_es: (e && e.message) || String(e) }; }
        /* Every call is on record with its arguments and its verdict. A model
           that calls the wrong tool twelve times is a specific, fixable bug,
           and without this line the only evidence is a silence. */
        log('tool', call.name + ' → ' + (result && result.ok !== false ? 'ok' : 'FAIL ' + (result && result.reason || '?')) +
          ' · ' + JSON.stringify(call.args || {}).slice(0, 220) +
          (result && result.ok === false && result.reason_es ? ' · ' + result.reason_es : ''));
        used.push({ name: call.name, args: call.args, ok: result && result.ok !== false });
        if(result && result.ok === false){
          failures.push({
            name: call.name,
            reason: result.reason || 'threw',
            why: result.reason_es || (result.reason ? REASON_ES[result.reason] : '') || ''
          });
        }
        if(hooks.onStep) hooks.onStep({ call: call, tool: t, result: result });
        conv.push({ role:'tool', callId: call.id, name: call.name, content: JSON.stringify(result === undefined ? null : result) });
      }
    }
  } finally {
    BUSY = false;
    ABORT = false;
  }
  /* Silence is a result, and it has to travel as one.
     A model that spends all twelve steps on tools and never speaks is the
     single most common way this loop ends badly, and it used to reach the
     user as an empty Agente bubble with nothing in it: no answer, no
     reason, no way to tell a broken key from a broken app. */
  if(!String(final).trim()){
    return {
      ok:false,
      reason:'silent',
      reason_es: ABORT ? 'Corto antes de que terminara.' : 'El modelo no llegó a una respuesta.',
      steps: used, failures, exhausted: used.length >= MAX_STEPS
    };
  }
  /* The exchange joins the transcript.
     A failed turn does not: a question that came back as a provider error is
     not part of what was said, and remembering it would have the model
     apologise for an outage again a dozen messages later. */
  if(asked.trim()){
    MEMORY.length = before;
    MEMORY.push({ role:'user', content: asked });
    MEMORY.push({ role:'assistant', content: String(final).trim() });
    /* Replaced by its contents, not resized to a length: `MEMORY.length = n`
       truncates or pads in place and would leave the surviving turns
       misaligned with the ones they were pruned for. */
    const kept = prune(MEMORY);
    MEMORY.length = 0;
    for(const m of kept) MEMORY.push(m);
    persist();
  }
  /* `history` is the TEXT transcript, never `conv`.
     `conv` is this turn's wire format and it is full of assistant messages
     carrying `tool_calls` and tool messages carrying `tool_call_id` — pairs
     that are only valid inside a single request. Handing that to the UI to
     persist produced a stored transcript that was rejected by the provider
     on the next turn, which is worse than having no memory at all. */
  return { ok:true, text: final, steps: used, failures, history: memory() };
}

export { CFG, CHATGPT_MODEL, DEFAULTS, KEY, MAX_STEPS, THREAD_KEY, ask, available, chat, clearMemory, config, configure, context, isBusy, load, loadThread, memory, persist, provider, responses, restore, restoreMem, save, setKey, restoreKey, status, stop, tool };
