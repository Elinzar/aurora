/* AGENT/SDK/BRIDGE */

/* ================================================================
   THE HOST BRIDGE
   ------------------------------------------------------------
   A bridge has two transports and one contract.

     · a `deno desktop` window INJECTS these functions into the page
     · a headless `deno task app` SERVES the same functions at
       POST /api/bridge/<name>

   Both are the same host, so `host()` no longer asks "is this the
   installed app?" — that question was the bug. It was asked once by
   `available()`, which then deleted six tools from the model's
   catalogue, and `context()` told the model in as many words that
   reading an Excel "necesitaba la aplicación instalada". The model
   repeated it back to the user, correctly, because it had been told.

   So there is no absence to report. The bridge is probed once, the
   answer is cached, and every tool is offered either way. What the
   host adds is a native dialog, real paths and a token store; what it
   does not add is the ability to read a PDF, because that is in the
   page and works in every runtime.

   Failures here are values, never exceptions, and they are values the
   tool layer can turn into a sentence. A tool that quietly returns
   zero rows because it could not open the file is how an agent
   destroys trust in the one thing this product is for.
   ================================================================ */

/** The webview's binding proxy, when a window injected one. */
function bindings(){
  try {
    // Under `deno desktop` this is a Proxy injected by the runtime. It is not
    // present anywhere else, and touching an undefined global throws in a
    // module context, so the lookup itself has to be guarded.
    const b = typeof globalThis !== 'undefined' ? globalThis.bindings : undefined;
    return b || null;
  } catch { return null; }
}

/** POST to the headless host. `null` when there is no route at all. */
async function overHttp(name, args){
  let res;
  try {
    res = await fetch('/api/bridge/' + encodeURIComponent(name), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(args || {})
    });
  } catch {
    return null;
  }
  /* A dev server (`scripts/static-server.mjs`, Playwright's webServer) has no
     such route. 404 is the answer that says "no host", not a failure. */
  if(res.status === 404 || res.status === 405) return null;
  try { return await res.json(); }
  catch { return { ok: false, reason: 'bad-response' }; }
}

let probed = null;
/** @returns {Promise<{ok: boolean, host?: string, os?: string, transport?: string, version?: string}>} */
async function hostInfo(){
  const b = bindings();
  if(b){
    try {
      const info = await b.env();
      if(info && info.ok) return info;
    } catch { /* the window may not have finished loading; HTTP may still work */ }
  }
  const viaHttp = await overHttp('env', {});
  if(viaHttp && viaHttp.ok) return viaHttp;
  /* Nothing behind the page at all. Not an error: the instrument is a web app
     and every one of its twenty-two tools still works without a host, because
     the decoders are in the page and the file picker is an `<input>`. */
  return { ok: false, transport: 'none' };
}
/** Is there anything behind the page that can do host-only things? */
async function haveHost(){
  if(probed === null) probed = await hostInfo();
  return !!probed.ok;
}
function resetHostProbe(){ probed = null; }

/**
 * Call a host capability, whichever transport is live.
 *
 * The window is tried first because it is in-process; the HTTP route is the
 * fallback and the normal case under `deno task app`. Neither is "the app",
 * and this function has no notion of one.
 *
 * @param {string} name
 * @param {any} [args]
 * @returns {Promise<any>}
 */
async function host(name, args){
  const b = bindings();
  if(b){
    try {
      const res = await b[name](args || {});
      if(res) return res;
    } catch {
      /* A name this window did not bind is not a broken host — it is a host
         that does not have this one. Try the other transport. */
    }
  }
  const viaHttp = await overHttp(name, args || {});
  if(viaHttp) return viaHttp;
  return {
    ok: false, noHost: true, reason: 'no-host',
    reason_es: 'No tengo forma de abrir archivos del sistema desde acá.'
  };
}

/**
 * Open the platform's own file dialog, if there is a platform under this.
 *
 * `picker.js` calls this and falls back to an `<input type="file">` when it
 * says no, so this is an optimisation and never a gate.
 *
 * @param {string} name
 * @param {any} [args]
 * @returns {Promise<any|null>}
 */
async function nativeDialog(name, args){
  const r = await host(name, args);
  return r && r.noHost ? null : r;
}

export { bindings, haveHost, host, hostInfo, nativeDialog, resetHostProbe };
/** Every inference request is sent to this app's own Deno host. */
async function inferenceFetch(input, init = {}){
  const paths = { 'https://api.openai.com/v1/models':'/api/openai/models', 'https://api.openai.com/v1/responses':'/api/openai/responses' };
  const path = paths[String(input)];
  if(!path) throw new Error('Endpoint de OpenAI no permitido.');
  const requestId = crypto.randomUUID();
  const cancel = () => { void fetch('/api/openai/cancel', { method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify({ requestId }), keepalive:true }).catch(() => {}); };
  init.signal?.addEventListener('abort', cancel, { once:true });
  try {
    const response = await fetch(path, { method:init.method || 'GET', body:init.body, headers:{ 'content-type':'application/json', 'x-aurora-request-id':requestId }, signal:init.signal });
    // Keep the abort listener until the streamed response has ended.
    if(!response.body){ init.signal?.removeEventListener('abort', cancel); return response; }
    const reader = response.body.getReader();
    return new Response(new ReadableStream({
      async pull(controller){
        try { const { value,done } = await reader.read(); if(done){ init.signal?.removeEventListener('abort',cancel); controller.close(); } else controller.enqueue(value); }
        catch(error){ init.signal?.removeEventListener('abort',cancel); controller.error(error); }
      },
      async cancel(reason){ cancel(); init.signal?.removeEventListener('abort',cancel); await reader.cancel(reason); }
    }), { status:response.status, headers:response.headers });
  } catch(error){ init.signal?.removeEventListener('abort',cancel); throw error; }
}
export { inferenceFetch };
