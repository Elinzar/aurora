/* AGENT/SDK/PROVIDERS */

/* ================================================================
   TWO DIALECTS, ONE TURN
   ------------------------------------------------------------
   ChatGPT speaks the Responses API. OpenRouter speaks Chat
   Completions. They disagree about where a system prompt lives, about
   the shape of a tool declaration, and about what a tool result is
   called — and getting any of those wrong produces an error that reads
   like a bad API key.

   So each provider translates the same internal conversation into its
   own wire format and translates the answer back into one shape:

     { text, calls: [{ id, name, args }] }

   Everything above this file deals only in that shape.
   ================================================================ */

/** @typedef {{role: string, content: string, calls?: any[], callId?: string, name?: string}} Msg */

/* ---------------------------------------------------------------
   Responses — ChatGPT
   --------------------------------------------------------------- */
const responses = {
  id: 'chatgpt',
  label: 'ChatGPT',
  dialect: 'responses',
  /** Responses is the only one of the two with a separate instructions
      field rather than a leading system message. */
  endpoint: 'https://api.openai.com/v1/responses',

  headers(cfg){
    return {
      'content-type': 'application/json',
      authorization: 'Bearer ' + cfg.access_token,
      'openai-beta': 'responses=v1'
    };
  },

  build(cfg, conv, tools){
    const sys = conv.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    /** @type {any[]} */
    const input = [];
    for(const m of conv){
      if(m.role === 'system') continue;
      if(m.role === 'user'){ input.push({ role:'user', content:[{ type:'input_text', text:m.content }] }); continue; }
      if(m.role === 'assistant'){
        if(m.content) input.push({ role:'assistant', content:[{ type:'output_text', text:m.content }] });
        for(const c of m.calls || []){
          input.push({ type:'function_call', call_id:c.id, name:c.name, arguments:JSON.stringify(c.args || {}) });
        }
        continue;
      }
      if(m.role === 'tool'){
        input.push({ type:'function_call_output', call_id:m.callId, output:m.content });
      }
    }
    return {
      model: cfg.model,
      instructions: sys,
      input: input,
      tools: tools.map(t => ({ type:'function', name:t.name, description:t.description, parameters:t.params })),
      tool_choice: 'auto',
      /* Nothing about somebody's bank statement belongs in a server-side
         conversation store. Not retention — just not sending it. */
      store: false
    };
  },

  parse(json){
    const out = [];
    let text = '';
    for(const item of (json && json.output) || []){
      if(item.type === 'function_call'){
        let args = {};
        try { args = item.arguments ? JSON.parse(item.arguments) : {}; }
        catch { args = { _unparseable: item.arguments }; }
        out.push({ id: item.call_id || item.id, name: item.name, args: args });
      } else if(item.type === 'message'){
        for(const c of item.content || []) if(c.type === 'output_text' && c.text) text += c.text;
      }
    }
    return { text: text || ((json && json.output_text) || ''), calls: out };
  }
};

/* ---------------------------------------------------------------
   Chat Completions — OpenRouter
   --------------------------------------------------------------- */
const chat = {
  id: 'openrouter',
  label: 'OpenRouter',
  dialect: 'chat',
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',

  headers(cfg){
    return {
      'content-type': 'application/json',
      authorization: 'Bearer ' + cfg.apiKey,
      /* OpenRouter attributes usage when it knows who is calling. Two
         headers, both optional, both from configuration. */
      'http-referer': cfg.referer || 'https://aurora-veil.local',
      'x-title': cfg.title || 'Aurora Agente Personal Financiero'
    };
  },

  build(cfg, conv, tools){
    return {
      model: cfg.model,
      messages: conv.map(m => {
        if(m.role === 'assistant' && (m.calls || []).length){
          return {
            role: 'assistant',
            content: m.content || null,
            tool_calls: m.calls.map(c => ({
              id: c.id, type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.args || {}) }
            }))
          };
        }
        if(m.role === 'tool') return { role:'tool', tool_call_id:m.callId, content:m.content };
        return { role: m.role, content: m.content };
      }),
      tools: tools.map(t => ({
        type: 'function',
        function: { name:t.name, description:t.description, parameters:t.params }
      })),
      tool_choice: 'auto',
      stream: false
    };
  },

  parse(json){
    const msg = (json && json.choices && json.choices[0] && json.choices[0].message) || {};
    const calls = (msg.tool_calls || []).map(c => {
      let args = {};
      try { args = c.function && c.function.arguments ? JSON.parse(c.function.arguments) : {}; }
      catch { args = { _unparseable: c.function && c.function.arguments }; }
      return { id: c.id, name: c.function && c.function.name, args: args };
    }).filter(c => !!c.name);
    return { text: msg.content || '', calls: calls };
  }
};

const BY_ID = { chatgpt: responses, openrouter: chat };
function provider(id){ return BY_ID[id] || null; }

/**
 * One request. `fetchImpl` is injectable so the whole adapter can be tested
 * against a scripted response without a network or a key.
 *
 * @param {string} id
 * @param {{model: string, access_token?: string, apiKey?: string}} cfg
 * @param {Msg[]} conv
 * @param {{name: string, description: string, params: any}[]} tools
 * @param {typeof fetch} [fetchImpl]
 */
async function complete(id, cfg, conv, tools, fetchImpl){
  const p = provider(id);
  if(!p) throw new Error('Proveedor desconocido: ' + id);
  const res = await (fetchImpl || fetch)(p.endpoint, {
    method: 'POST',
    headers: p.headers(cfg),
    body: JSON.stringify(p.build(cfg, conv, tools))
  });
  let json = null;
  try { json = await res.json(); } catch { /* an HTML error page, not JSON */ }
  if(!res.ok){
    /* Providers put the useful part in three different places. Reading only
       `error.message` reports "Bad Request" for a model that cannot call
       tools, which is the single most common thing to get wrong here. */
    const detail = (json && json.error && (json.error.message || json.error.code)) ||
      (json && json.message) || ('HTTP ' + res.status);
    const err = new Error(detail);
    /** @type {any} */ (err).status = res.status;
    /** @type {any} */ (err).provider = id;
    throw err;
  }
  return p.parse(json);
}

export { BY_ID, chat, complete, provider, responses };
