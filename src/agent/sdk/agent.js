import { GROUPS, REASON_ES, TOOLS, tool } from './tools.js';
import { haveHost, host } from './bridge.js';
import { chat, complete, provider, responses } from './providers.js';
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
   ================================================================ */

const MAX_STEPS = 12;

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
  openrouterModel: ''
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
  try { localStorage.setItem(KEY, JSON.stringify(CFG)); } catch { /* private mode */ }
}
/** The API key is the one field that must not sit in localStorage where a
 *  shared-machine profile dump would expose it. The host keeps it, 0600. */
async function setKey(key){
  CFG.openrouterKey = key || '';
  save();
  if(key){
    const r = await host('token_put', { auth: { client_id:'openrouter', openrouter_key:key, host_id:'' } });
    return r.ok;
  }
  return true;
}

function config(){ return Object.assign({}, CFG); }
/** @param {Partial<typeof CFG>} patch */
function configure(patch){ CFG = Object.assign({}, CFG, patch); save(); }
function stop(){ ABORT = true; }
function isBusy(){ return BUSY; }

/**
 * The catalogue this turn can actually offer.
 *
 * Six of the tools need the installed app: a native file dialog, a PDF
 * rasteriser, the user's own network. Advertising them in a browser tab and
 * then failing is worse than not offering them, and it failed visibly — a
 * model that had been told it could open a dialog reached for
 * `pick_statements` to answer a one-word message, burned a step on it, and
 * wrote two paragraphs explaining a dialog it could not open.
 *
 * So the registry is filtered at the wire, per turn, by what is actually
 * behind the bridge. A tool the model cannot see is one it cannot call, and
 * the loop still answers honestly because `context()` names the gap.
 *
 * @returns {Promise<typeof TOOLS>}
 */
async function available(){
  return (await haveHost()) ? TOOLS.slice() : TOOLS.filter(t => !t.host);
}

/** Whether the app is in a state where the agent can do anything useful. */
async function status(session){
  const info = await host('env');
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
    toolsNeedingApp: TOOLS.filter(x => x.host).length,
    extract: here.current,
    busy: BUSY
  };
}

/** What the model knows about the app without calling a single tool.
 *  @param {typeof TOOLS} [tools] the catalogue this turn can offer */
function context(tools){
  tools = tools || TOOLS;
  const groups = [];
  tools.forEach(t => { if(groups.indexOf(t.group) < 0) groups.push(t.group); });
  const inv = tools.filter(t => t.host).map(t => t.name);
  const lines = [];
  lines.push('Estás dentro de Aurora Veil, un instrumento de finanzas. Hablás con alguien sobre sus propios movimientos bancarios.');
  lines.push('');
  lines.push('REGLAS, en este orden:');
  lines.push('1. No calcules nunca. No sumes, no promedies, no percentagees, no inventes un total. Para cada número llamá a una herramienta: analyze y validate_extract ya vienen con los cálculos hechos y son la única fuente de verdad.');
  lines.push('2. Nunca sumes UYU con USD, ni conviertas uno en el otro. Un extracto bancario no trae tipo de cambio. Si te preguntan el total y hay dos monedas, decí que no se puede y mostrame las dos por separado.');
  lines.push('3. No inventes una cifra que no salió de una herramienta. Si no la tenés, decí que no la tenés.');
  lines.push('4. Antes de escribir un extracto en la aplicación, corré validate_extract y leé el veredicto en voz alta. commit_extract borra lo anterior: nunca lo llames sin que la persona lo haya confirmado.');
  lines.push('5. Después de explicar un número, encerralo en pantalla con highlight. Una explicación sin señalar deja al otro mirando el lugar equivocado.');
  lines.push('6. Escribí en español rioplatense, en voz. Corto. Sin títulos, sin listas de tres puntos, sin repetir el número dos veces. Si la respuesta es corta, que sea corta.');
  lines.push('7. No digas "podés preguntarme". Hacé la pregunta que falta o señalá lo que falta.');
  lines.push('8. Si la persona saluda, te pregunta qué sabés hacer, escribe "test" o no está preguntando un número, contestá en voz y NO llames ninguna herramienta. Llamar una herramienta para responder algo que no la necesita es lo primero que hace que esto parezca roto.');
  lines.push('9. Si una herramienta te devuelve reason_es, leé esa frase tal cual en una sola oración y seguí. No la parafrasees, no la escribas dos veces, no le escribas un párrafo explicando por qué falló: la persona ya leyó el motivo en el registro.');
  lines.push('');
  lines.push('HERRAMIENTAS: ' + tools.length + ' en total. Grupos: ' + groups.map(g => (GROUPS.find(x => x[0] === g) || [0, g])[1]).join(', ') + '.');
  if(inv.length) lines.push('Estas necesitan la aplicación instalada y en el navegador no funcionan: ' + inv.join(', ') + '. Si te las piden en el navegador, decilo en una frase y ofrecé el CSV a mano.');
  else lines.push('Estás en el navegador: las herramientas de archivo no están disponibles. Si te piden cargar un extracto, decí que hace falta la aplicación instalada, en una frase, y ofrecé pegar el contenido de un CSV.');
  lines.push('Tres herramientas escriben y piden confirmación: save_bank_mapping, commit_extract, clear_extract.');
  lines.push('');
  lines.push('PARA LEER LA PANTALLA: find_targets primero (devuelve todo lo que tiene data-od-id, con su vista, su texto y si está oculto), después describe_target para saber qué es y cuánto espacio tiene la nota, después highlight con mode "single", "group" o "tour". La nota se escribe FUERA del halo, en una línea conductora: no puede tapar lo que señala.');
  return lines.join('\n');
}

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
  /* Probed once per turn, not once per tool call: `available()` asks the
     bridge whether this build is running inside the installed app, and the
     answer is cached there. */
  const menu = await available();
  const conv = [
    { role:'system', content: context(menu) },
    { role:'user', content: String(text || '') }
  ];
  const wireCfg = providerId === 'chatgpt'
    /* Always the constant, never CFG.model. The config is one flat record
       and both providers write to it, so reading it back here meant that
       picking `deepseek/deepseek-chat` under OpenRouter and then signing in
       with ChatGPT sent that id to api.openai.com. */
    ? { model: CHATGPT_MODEL, access_token: hooks.session && hooks.session.access_token }
    : { model: CFG.model, apiKey: CFG.openrouterKey };
  /* The catalogue handed to the provider is what this turn can actually
     offer: an agent that cannot see a tool cannot decide to use it, and a
     hidden tool is indistinguishable from a missing one — so a host-only
     tool is left out rather than offered and failed. */
  const tools = menu.map(t => ({ name:t.name, description:t.desc, params:t.params }));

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
  return { ok:true, text: final, steps: used, failures, history: conv };
}

export { CFG, CHATGPT_MODEL, DEFAULTS, KEY, MAX_STEPS, ask, available, chat, config, configure, context, isBusy, load, provider, responses, save, setKey, status, stop, tool };
