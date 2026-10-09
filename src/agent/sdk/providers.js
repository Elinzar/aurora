import { inferenceFetch } from './bridge.js';
import { log } from '../../util/log.js';
/** @typedef {{role: string, content: string, calls?: any[], callId?: string, name?: string, images?: string[], imageDetail?: 'high'|'original'}} Msg */

/* ---------------------------------------------------------------
   Responses — ChatGPT
   --------------------------------------------------------------- */
const responses = {
  id: 'chatgpt',
  label: 'ChatGPT',
  dialect: 'responses',
  /** Instructions are separate from the conversation input. */
  endpoint: 'https://api.openai.com/v1/responses',

  headers(cfg){
    return {
      'content-type': 'application/json',
      ...(cfg.access_token ? { authorization:'Bearer ' + cfg.access_token } : {}),
      'openai-beta': 'responses=v1'
    };
  },

  build(cfg, conv, tools){
    const sys = conv.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    /** @type {any[]} */
    const input = [];
    let compactAt = null;
    for(let i=0;i<conv.length;i++){
      const items=conv[i]?.role==='response'&&Array.isArray(conv[i].items)?conv[i].items:[];
      for(let j=0;j<items.length;j++) if(items[j]?.type==='compaction') compactAt={conversation:i,item:j};
    }
    const start=compactAt?.conversation??0;
    for(let i=start;i<conv.length;i++){
      const m=conv[i];
      if(m.role === 'system') continue;
      if(m.role === 'response'){
        const items=Array.isArray(m.items)?m.items:[];
        input.push(...(compactAt?.conversation===i?items.slice(compactAt.item):items));
        continue;
      }
      if(m.role === 'user'){ input.push({ role:'user', content:[{ type:'input_text', text:m.content }, ...(m.images || []).map(image_url=>({type:'input_image',image_url,detail:m.imageDetail||'high'}))] }); continue; }
      if(m.role === 'assistant'){
        if(m.content) input.push({ role:'assistant', content:[{ type:'output_text', text:m.content }] });
        for(const c of m.calls || []){
          input.push({ type:'function_call', call_id:c.id, namespace:'aurora', name:c.name, arguments:JSON.stringify(c.args || {}) });
        }
        continue;
      }
      if(m.role === 'tool'){
        input.push({ type:'function_call_output', call_id:m.callId, output:m.content });
      }
    }
    // An opaque compaction summary cannot replace source pixels. The agent
    // removes settled pages from these messages; carry unfinished evidence
    // across compaction until those pages have been processed.
    if(compactAt){
      for(const m of conv.slice(0,start)){
        if(m.role==='user'&&m.sourceFileId&&m.images?.length){
          input.push({role:'user',content:[{type:'input_text',text:m.content},
            ...m.images.map(image_url=>({type:'input_image',image_url,detail:m.imageDetail||'high'}))]});
        }
      }
    }
    return {
      model: cfg.model,
      reasoning:{effort:'low'},
      instructions: sys,
      input: input,
      // Optional workflow fields must stay optional: automatic strict schema
      // normalization can require unused mapping roles and fabricated values.
      tools: tools.length ? [{ type:'namespace', name:'aurora', description:'Herramientas de Aurora', tools:tools.map(t => ({ type:'function', name:t.name, description:t.description, parameters:t.params, strict:false })) }] : [],
      tool_choice: 'auto',
      // Independent statements are a natural parallel tool workload. Keep
      // Responses from serializing one file per request round trip.
      parallel_tool_calls: true,
      /* Nothing about somebody's bank statement belongs in a server-side
         conversation store. Not retention — just not sending it. */
      store: false,
      stream: true,
      context_management:[{type:'compaction',compact_threshold:50000}]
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
    return { text: text || ((json && json.output_text) || ''), calls: out,
      items:Array.isArray(json?.output)?json.output:[], usage:json?.usage||null };
  }
};

const BY_ID = { chatgpt:responses };
function provider(id){ return BY_ID[id] || null; }

/**
 * One request. `fetchImpl` is injectable so the whole adapter can be tested
 * against a scripted response without a network or a key.
 *
 * @param {string} id
 * @param {{model: string, access_token?: string}} cfg
 * @param {Msg[]} conv
 * @param {{name: string, description: string, params: any}[]} tools
 * @param {typeof fetch} [fetchImpl]
 * @param {Function} [onText]
 * @param {AbortSignal} [signal]
 * @param {Function} [onProgress]
 */
async function complete(id, cfg, conv, tools, fetchImpl, onText, signal, onProgress){
  const p = provider(id);
  if(!p) throw new Error('Proveedor desconocido: ' + id);
  if(!cfg.model){
    const catalog = await (fetchImpl || inferenceFetch)('https://api.openai.com/v1/models', { headers:p.headers(cfg), signal });
    if(!catalog.ok) throw new Error('No pude consultar los modelos de ChatGPT: HTTP ' + catalog.status);
    const json = await catalog.json();
    const model = (json.models || []).find(m => m.visibility === 'list' && m.slug);
    if(!model) throw new Error('La cuenta no tiene modelos disponibles.');
    cfg = { ...cfg, model:model.slug };
  }
  const fetcher=fetchImpl||inferenceFetch;
  const body=p.build(cfg,conv,tools);
  const request=payload=>fetcher(p.endpoint,{
    method:'POST',signal,headers:p.headers(cfg),body:JSON.stringify(payload)
  });
  const started=performance.now();
  const images=conv.reduce((count,message)=>count+(Array.isArray(message.images)?message.images.length:0),0);
  log('provider', 'request start model=' + cfg.model + ' turns=' + conv.length +
    ' tools=' + tools.length + ' images=' + images);
  if(onProgress) onProgress({type:'request-start',model:cfg.model,tools:tools.length,images});
  let res=await request(body);
  log('provider', 'response status=' + res.status +
    ' elapsed_ms=' + Math.round(performance.now()-started));
  if(onProgress) onProgress({type:'response-start',status:res.status});
  let errorJson=null;
  if(!res.ok&&body.context_management){
    try{errorJson=await res.clone().json();}catch{/* non-JSON HTTP error */}
    const detail=String(errorJson?.error?.message||errorJson?.message||'');
    const unsupported=String(errorJson?.error?.param||'')==='context_management'||
      (/context_management|compaction/i.test(detail)&&/unknown|unrecognized|unsupported|not supported|does not support|invalid|not allowed/i.test(detail));
    if(unsupported){
      /* The Responses endpoint supports server compaction, but account-plan
         proxies can lag the public API schema. Retry only that explicit
         capability error; the ordinary bounded transcript remains usable. */
      delete body.context_management;
      log('provider', 'retry without optional compaction field');
      res=await request(body);
      log('provider', 'retry response status=' + res.status +
        ' elapsed_ms=' + Math.round(performance.now()-started));
      errorJson=null;
    }
  }
  if(!res.ok){
    let json;
    try { json = errorJson || await res.json(); } catch { /* non-JSON HTTP error */ }
    const err = new Error(json?.error?.message || json?.error?.code || json?.message || ('HTTP ' + res.status));
    Object.assign(err, { status:res.status, provider:id });
    throw err;
  }
  const parsed=p.parse(await readStream(res, onText, onProgress));
  log('provider', 'stream complete elapsed_ms=' + Math.round(performance.now()-started) +
    ' tool_calls=' + parsed.calls.length + ' text_chars=' + (parsed.text || '').length +
    ' usage=' + !!parsed.usage);
  return parsed;
}

async function readStream(res, onText, onProgress){
  if(!res.body) throw new Error('Respuesta sin stream de OpenAI.');
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let pending = '';
  const outputs = new Map();
  const consume = frame => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if(!data || data === '[DONE]') return null;
    const event = JSON.parse(data);
    if(event.type === 'response.failed' || event.type === 'response.incomplete' || event.type === 'error'){
      throw new Error(event.response?.error?.message || event.response?.error?.code || event.error?.message || event.message || event.type);
    }
    if((event.type === 'response.created' || event.type === 'response.in_progress') && onProgress){
      onProgress({type:event.type});
    }
    if(event.type === 'response.output_item.added' && event.item?.type === 'function_call' && onProgress){
      onProgress({type:'tool-start',name:event.item.name || ''});
    }
    if(event.type === 'response.output_text.delta' && typeof event.delta === 'string' && onText) onText(event.delta);
    if(event.type === 'response.output_item.done') outputs.set(event.output_index, event.item);
    if(event.type === 'response.completed'){
      const response = event.response || {};
      return { ...response, output:response.output?.length ? response.output : Array.from(outputs.entries()).sort((a, b) => a[0] - b[0]).map(([, item]) => item) };
    }
    return null;
  };
  try {
    while(true){
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream:!done });
      let boundary;
      while((boundary = /\r?\n\r?\n/.exec(pending))){
        const frame = pending.slice(0, boundary.index);
        pending = pending.slice(boundary.index + boundary[0].length);
        const completed = consume(frame);
        if(completed) return completed;
      }
      if(done) break;
    }
    if(pending.trim()) { const completed = consume(pending); if(completed) return completed; }
    throw new Error('El stream terminó sin response.completed.');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export { BY_ID, complete, provider, responses, readStream };
