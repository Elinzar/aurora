/* AGENT/SDK/BRIDGE */

/* ================================================================
   THE HOST BRIDGE
   ------------------------------------------------------------
   Six of the agent's twenty-one tools need something a browser tab
   cannot do: open a file dialog, rasterise a PDF, reach the network as
   the user's own process. Those live in the Deno host.

   The rule here is that the app never pretends. A tool that needs the
   host and does not have it returns a sentence saying so, and the agent
   reads that sentence out loud instead of inventing a result. The
   alternative — a tool that quietly returns zero rows because it could
   not open the file — is how an agent destroys trust in the one thing
   this product is for.
   ================================================================ */

/** The webview's binding proxy, when there is a host behind it. */
function bindings(){
  try {
    // Under `deno desktop` this is a Proxy injected by the runtime. It is not
    // present in a browser tab, and touching an undefined global throws in a
    // module context, so the lookup itself has to be guarded.
    const b = typeof globalThis !== 'undefined' ? globalThis.bindings : undefined;
    return b || null;
  } catch { return null; }
}

/**
 * True when this build is running inside the installed app.
 *
 * Probed once, lazily, and the answer is cached: `env` is a binding call, and
 * a binding call before the window has finished loading rejects.
 */
let probed = null;
/** @returns {Promise<{ok: boolean, host?: string, os?: string, version?: string, reason?: string}>} */
async function hostInfo(){
  const b = bindings();
  if (!b) return { ok: false, reason: 'no-host' };
  try {
    const info = await b.env();
    if (info && info.ok) return info;
    return { ok: false, reason: (info && info.reason) || 'host-unanswered' };
  } catch (e){
    return { ok: false, reason: (e && e.message) || 'host-unreachable' };
  }
}
/** @returns {Promise<boolean>} */
async function haveHost(){
  if (probed === null) probed = await hostInfo();
  return !!probed.ok;
}
/** Force the next `haveHost()` to ask again — after the window loads. */
function resetHostProbe(){ probed = null; }

/** The one sentence every host-only tool fails with, in the app's voice. */
const NO_HOST = 'Esta herramienta necesita la aplicación instalada. En el navegador puedo leer CSV, pero no abrir un diálogo ni descifrar un PDF. Andá a Ajustes para ver qué está disponible.';

/**
 * Call a host binding.
 *
 * The host returns `{ok:false, reason}` for anything that went wrong, and
 * throws only if the binding itself is missing — so both paths are folded
 * into one result shape here and nothing above this line has to know which
 * happened.
 *
 * @param {string} name
 * @param {any} [args]
 * @returns {Promise<any>}
 */
async function host(name, args){
  const b = bindings();
  if (!b) return { ok: false, hostUnavailable: true, reason: 'no-host', reason_es: NO_HOST };
  if (!await haveHost()) return { ok: false, hostUnavailable: true, reason: 'no-host', reason_es: NO_HOST };
  try {
    const res = await b[name](args || {});
    return res || { ok: false, reason: 'empty' };
  } catch (e){
    /* A binding that rejects means the name was not registered, which is a
       packaging bug and not something the user can do anything about. It is
       reported as such rather than as a file problem. */
    const msg = (e && e.message) || String(e);
    return { ok: false, hostUnavailable: true, reason: 'binding-failed', reason_es: 'La aplicación instalada no expone "' + name + '".', detail: msg };
  }
}

export { NO_HOST, bindings, haveHost, host, hostInfo, resetHostProbe };
