/* AGENT/SDK/OPENROUTER */

/* ================================================================
   THE FALLBACK PROVIDER
   ------------------------------------------------------------
   The user pastes their own key and picks a model. Two things have to
   be true for that picker to be worth having:

   · The list is real, and it does not exist without a key. A menu
     full of models the user cannot call is a menu of lies: it invites
     a choice that fails, and it goes stale within weeks. So there is
     no fallback list — not a curated one, not a cached one. Without a
     key the picker is not rendered, and with one it is fetched from
     OpenRouter and filtered to the models that can actually call
     tools. A model that cannot call a tool is not a cheaper option, it
     is a dead end discovered mid-conversation.

   · The test is real. "Save" does not tell you whether a model can
     call tools. So saving runs one genuine round-trip with one tool
     declared and checks that the model actually invoked it. That
     single call is the difference between a setting and a coin flip.
   ================================================================ */

const CATALOGUE = 'https://openrouter.ai/api/v1/models';
const CHAT = 'https://openrouter.ai/api/v1/chat/completions';

/** What the picker shows when it has nothing to show. Never a list. */
const NO_MODELS = { ok:false, models: [], live:false, total:0, reason:'no-key' };

/** Prices arrive per token. A menu showing "0.0000002" teaches nobody. */
function perMillion(v){
  const n = Number(v);
  if(!isFinite(n) || n <= 0) return null;
  return Math.round(n * 1000000 * 100) / 100;
}

/**
 * Normalise the live catalogue to the same shape as CURATED.
 * @param {any} json
 */
function normalise(json){
  const rows = (json && json.data) || [];
  const out = [];
  for(const m of rows){
    const params = m.supported_parameters || [];
    const tools = params.indexOf('tools') >= 0 || params.indexOf('tool_choice') >= 0;
    if(!tools) continue;
    const prompt = perMillion(m.pricing && m.pricing.prompt);
    const completion = perMillion(m.pricing && m.pricing.completion);
    if(prompt === null) continue;
    out.push({
      id: m.id,
      name: m.name || m.id,
      context: m.context_length || 0,
      prompt: prompt,
      completion: completion === null ? 0 : completion,
      tools: true
    });
  }
  /* Cheapest first, and a context window nobody can use is not a feature. */
  return out.sort((a, b) => (a.prompt - b.prompt) || (a.completion - b.completion));
}

/**
 * OpenRouter's catalogue, filtered to models that can call tools.
 *
 * There is no key, no list. That is not a limitation being worked
 * around — it is the honest answer. Without a key there is no model
 * this user can run, so a menu of 376 unrunnable entries is noise
 * dressed as a feature, and a hand-written fallback is worse still
 * because it is out of date the day it is written and never says so.
 *
 * @param {{apiKey?: string, fetchImpl?: typeof fetch}} opts
 */
async function fetchModels(opts){
  opts = opts || {};
  if(!opts.apiKey) return Object.assign({}, NO_MODELS);
  const f = opts.fetchImpl || fetch;
  try {
    const res = await f(CATALOGUE, {
      headers: { authorization: 'Bearer ' + opts.apiKey }
    });
    if(!res.ok) return { ok:false, models: [], live:false, total:0, reason:'HTTP ' + res.status };
    const models = normalise(await res.json());
    /* An empty live list is a blocked request or a changed schema, not
       an answer. Reporting it beats rendering an empty picker that looks
       like a bug. */
    if(!models.length) return { ok:false, models: [], live:false, total:0, reason:'La lista vino vacía.' };
    return { ok:true, models: models, live:true, total: models.length };
  } catch (e){
    return { ok:false, models: [], live:false, total:0, reason: (e && e.message) || String(e) };
  }
}

const PROBE = {
  type:'function',
  function:{
    name:'probe_tools',
    description:'Responde con el nombre de esta función. Sirve para comprobar que el modelo puede llamar funciones.',
    parameters:{ type:'object', properties:{}, additionalProperties:false }
  }
};

/**
 * A real tool round-trip.
 *
 * One request, one tool declared, and the check is whether the model
 * *called the tool* — not whether it returned 200. Plenty of models
 * answer a tool-bearing request with plain prose, which means the agent
 * would run with no tools and quietly answer everything from memory.
 *
 * @param {{apiKey: string, model: string, fetchImpl?: typeof fetch}} opts
 */
async function testConnection(opts){
  opts = opts || {};
  if(!opts.apiKey) return { ok:false, reason:'no-key', reason_es:'Falta la clave de OpenRouter.' };
  if(!opts.model) return { ok:false, reason:'no-model', reason_es:'Elegí un modelo.' };
  const f = opts.fetchImpl || fetch;
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let json = null;
  try {
    const res = await f(CHAT, {
      method:'POST',
      headers:{ 'content-type':'application/json', authorization:'Bearer ' + opts.apiKey },
      body: JSON.stringify({
        model: opts.model,
        messages:[{ role:'user', content:'Llamá a la función probe_tools.' }],
        tools: [PROBE],
        tool_choice: 'auto',
        max_tokens: 128,
        stream: false
      })
    });
    json = await res.json().catch(() => null);
    if(!res.ok){
      const detail = (json && json.error && (json.error.message || json.error.code)) || ('HTTP ' + res.status);
      return { ok:false, reason:'request-failed', reason_es:'El modelo rechazó la petición: ' + detail };
    }
  } catch (e){
    return { ok:false, reason:'unreachable', reason_es:'No pude llegar a OpenRouter: ' + ((e && e.message) || String(e)) };
  }
  const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  const msg = (json.choices && json.choices[0] && json.choices[0].message) || {};
  const called = (msg.tool_calls || []).some(c => c.function && c.function.name === 'probe_tools');
  if(!called){
    return {
      ok:false, reason:'no-tool-calls', ms: ms, tools:false,
      reason_es:'Este modelo respondió sin llamar a la herramienta. Sirve para conversar, pero no para manejar los números de tu extracto.'
    };
  }
  return {
    ok:true, ms: ms, tools:true,
    model: json.model || opts.model,
    usage: json.usage || null,
    reason_es:'Conectado. Late ' + ms + ' ms y llama herramientas correctamente.'
  };
}

/** Free-text filter over the catalogue, for the searchable picker. */
function search(models, q){
  const needle = String(q || '').trim().toLowerCase();
  if(!needle) return models;
  return models.filter(m => m.id.toLowerCase().indexOf(needle) >= 0 || String(m.name).toLowerCase().indexOf(needle) >= 0);
}

/** What one line of the picker shows. Prices are per million tokens. */
function label(m){
  const ctx = m.context ? Math.round(m.context / 1000) + 'K' : '—';
  return m.name + ' · ' + ctx + ' · $' + m.prompt + ' / $' + m.completion;
}

export { CATALOGUE, CHAT, NO_MODELS, label, normalise, perMillion, search, testConnection, fetchModels };
