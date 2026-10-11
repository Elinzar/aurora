import { sameOrigin } from './api.js';

const activeRequests = new Map();
const earlyCancellations = new Map();
const PATHS = new Map([
  ['/api/openai/models', { method:'GET', upstream:'https://api.openai.com/v1/models' }],
  ['/api/openai/responses', { method:'POST', upstream:'https://api.openai.com/v1/responses' }],
]);
const failure = (message, status) => Response.json({ error:{ message } }, { status, headers:{ 'cache-control':'no-store' } });
/** Same-origin streaming transport. Credentials are read by Deno, never forwarded from page headers. */
export async function openaiRoute(req, url, deps = {}){
  if(!url.pathname.startsWith('/api/openai/')) return null;
  if(url.pathname === '/api/openai/cancel'){
    if(req.method !== 'POST' || !sameOrigin(req,url)) return failure('Cancelación no permitida.',403);
    let input; try { input = await req.json(); } catch { return failure('Cancelación inválida.',400); }
    if(typeof input.requestId !== 'string' || input.requestId.length > 80) return failure('Cancelación inválida.',400);
    const active = activeRequests.get(input.requestId);
    if(active) active.abort();
    else {
      for(const [id,expiry] of earlyCancellations) if(expiry < Date.now()) earlyCancellations.delete(id);
      if(earlyCancellations.size >= 1000) earlyCancellations.delete(earlyCancellations.keys().next().value);
      earlyCancellations.set(input.requestId, Date.now() + 30_000);
    }
    return Response.json({ ok:true }, { headers:{ 'cache-control':'no-store' } });
  }
  const target = PATHS.get(url.pathname);
  if(!target) return failure('Ruta de OpenAI desconocida.', 404);
  if(req.method !== target.method) return failure('Método no permitido.', 405);
  if(!sameOrigin(req, url)) return failure('Origen distinto al de Aurora.', 403);
  const fetchImpl = deps.fetchImpl || fetch;
  const getAuth = deps.getAuth || (async () => (await (await import('../bindings.js')).nativeSession()).live());
  const requestIdLocal = req.headers.get('x-aurora-request-id');
  if(requestIdLocal && (!/^[a-z0-9-]{1,80}$/i.test(requestIdLocal) || activeRequests.has(requestIdLocal))) return failure('Identificador de consulta inválido.',400);
  if(requestIdLocal && earlyCancellations.has(requestIdLocal)){
    const expiry = earlyCancellations.get(requestIdLocal); earlyCancellations.delete(requestIdLocal);
    if(expiry >= Date.now()) return failure('Consulta cancelada.',499);
  }
  const controller = new AbortController();
  // Keep long reasoning and large document responses streaming, but don't let
  // an upstream connection that stops producing bytes hold the chat forever.
  const streamIdleTimeoutMs = Number.isFinite(deps.streamIdleTimeoutMs)
    ? Math.max(1, deps.streamIdleTimeoutMs)
    : 180_000;
  if(requestIdLocal) activeRequests.set(requestIdLocal, controller);
  const release = () => { if(requestIdLocal) activeRequests.delete(requestIdLocal); };
  let handedOff = false;
  try {
    const auth = await getAuth();
    controller.signal.throwIfAborted();
    /* El permiso decide, y vive en un solo lugar: el scope otorgado. El campo
       `usePlan` del registro es la lectura de ese mismo scope, así que
       preguntar por los dos era preguntar dos veces lo mismo. */
    if(!auth?.access_token || !String(auth.scope || '').split(/\s+/).includes('chatgpt.tokens.use.direct'))
      return failure('Iniciá sesión y autorizá el uso de tu plan de ChatGPT.', 401);
    let body;
    if(req.method === 'POST'){
      body = await req.text();
      if(body.length > 16 * 1024 * 1024) return failure('La consulta es demasiado grande.', 413);
      let input;
      try { input = JSON.parse(body); } catch { return failure('La consulta no es JSON válido.', 400); }
      // Enforce the ChatGPT plan HTTP contract at the host boundary as well.
      body = JSON.stringify({ ...input, store:false, stream:true });
    }
    console.error('[openai network] ' + target.method + ' ' + url.pathname + ' start');
    const response = await fetchImpl(target.upstream, {
      method:target.method, body, redirect:'error',
      signal:AbortSignal.any([controller.signal, req.signal, AbortSignal.timeout(target.method === 'GET' ? 30_000 : 180_000)]),
      headers:{ authorization:'Bearer ' + auth.access_token, 'content-type':'application/json' },
    });
    const requestId = response.headers.get('x-request-id');
    console.error('[openai network] ' + url.pathname + ' HTTP ' + response.status + (requestId ? ' request_id=' + requestId : ''));
    const headers = new Headers({ 'content-type':response.headers.get('content-type') || 'application/json', 'cache-control':'no-store' });
    if(requestId) headers.set('x-request-id', requestId);
    // Pass the stream through immediately; no buffering, conversion or retry.
    let stream = response.body;
    if(stream && response.headers.get('content-type')?.includes('text/event-stream')){
      const decoder = new TextDecoder();
      let pending = '', terminal = false;
      stream = stream.pipeThrough(new TransformStream({
        transform(chunk, controller){
          controller.enqueue(chunk);
          pending += decoder.decode(chunk, { stream:true });
          let boundary;
          while((boundary = /\r?\n\r?\n/.exec(pending))){
            const frame = pending.slice(0, boundary.index);
            pending = pending.slice(boundary.index + boundary[0].length);
            const match = /"type"\s*:\s*"(response\.(?:completed|failed|incomplete)|error)"/.exec(frame);
            if(match) { terminal = true; console.error('[openai stream] ' + match[1]); }
          }
        },
        flush(){ if(!terminal) console.error('[openai stream] ended without a terminal event'); }
      }));
    }
    if(stream){
      const reader = stream.getReader();
      stream = new ReadableStream({
        async pull(output){
          let timer;
          try {
            const next = await Promise.race([
              reader.read(),
              new Promise((_, reject) => {
                timer = setTimeout(() => {
                  const error = new DOMException('La respuesta de OpenAI quedó sin actividad.', 'TimeoutError');
                  reject(error);
                }, streamIdleTimeoutMs);
              }),
            ]);
            if(next.done){ release(); output.close(); } else output.enqueue(next.value);
          } catch(error){
            controller.abort(error);
            release();
            await reader.cancel(error).catch(() => {});
            output.error(error);
          } finally { clearTimeout(timer); }
        },
        async cancel(reason){ controller.abort(); release(); await reader.cancel(reason); }
      });
      handedOff = true;
    }
    return new Response(stream, { status:response.status, headers });
  } catch (error){
    const name = error instanceof Error ? error.name : 'Error';
    console.error('[openai network] ' + url.pathname + ' failed (' + name + ')');
    return failure('Falló la conexión de Deno con OpenAI (' + name + ').', name === 'AbortError' ? 499 : 502);
  } finally { if(!handedOff) release(); }
}
