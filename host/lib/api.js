/**
 * The bridge, over HTTP.
 *
 * `deno task app` runs this host headless: a port, no window. Under that
 * runtime there was no bridge at all, because `bindAll(win)` needs a window —
 * so the agent in the installed app could open a native dialog and the agent
 * under `deno task app` could not, and the difference was invisible to
 * everything except the model, which duly explained it to the user as
 * "necesitás la app instalada".
 *
 * The handlers in `host/bindings.js` do not care what they are called from.
 * This file is the second transport for the same map, so the two runtimes are
 * the same host with the same tools, and only the window is a window.
 *
 * The route is deliberately narrow: one path prefix, one verb, a fixed set of
 * names, and a same-origin check. The server binds to loopback, but a bridge
 * that opens the user's file dialog should not be reachable by a page that
 * happened to be pointed at this port.
 *
 * @typedef {object} HostRoute
 * @property {boolean} handled
 * @property {Response} [res]
 */

/** The prefix. Anything else is the instrument, or a 404. */
const PREFIX = "/api/bridge/";

/** Body cap. A statement is a few hundred KB; this is not a file server. */
const MAX_BODY = 64 * 1024 * 1024;

/**
 * Does this request come from the page we are serving?
 *
 * A `fetch` from our own page always sends `Origin` for a POST. A request with
 * no Origin at all is a non-browser client — which cannot be a cross-origin
 * page trying to reach us, because a browser always sends one.
 *
 * @param {Request} req
 * @param {URL} url
 */
function sameOrigin(req, url) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === url.host;
  } catch {
    return false;
  }
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/**
 * Handle a bridge request, or report that it was not one.
 *
 * @param {Request} req
 * @param {URL} url
 * @returns {Promise<HostRoute>}
 */
export async function route(req, url) {
  if (!url.pathname.startsWith(PREFIX)) return { handled: false };
  if (req.method !== "POST") {
    return { handled: true, res: json({ ok: false, reason: "Se usa POST para el puente." }, 405) };
  }
  if (!sameOrigin(req, url)) {
    return { handled: true, res: json({ ok: false, reason: "Origen distinto al que sirve la app." }, 403) };
  }

  const name = decodeURIComponent(url.pathname.slice(PREFIX.length)).replace(/[^a-z_]/g, "");
  if (!name) return { handled: true, res: json({ ok: false, reason: "Falta el nombre." }, 400) };

  /** @type {any} */
  let body = {};
  try {
    const text = await req.text();
    /* The body is read rather than trusted by size: `content-length` lies and
       a missing one is normal for a streamed body, so the text is measured
       after the fact and anything enormous is simply not JSON we will parse. */
    if (text.length > MAX_BODY) {
      return { handled: true, res: json({ ok: false, reason: "El pedido es demasiado grande." }, 413) };
    }
    if (text) body = JSON.parse(text);
  } catch {
    return { handled: true, res: json({ ok: false, reason: "El cuerpo no es JSON." }, 400) };
  }

  const { invoke } = await import("../bindings.js");
  return { handled: true, res: json(await invoke(name, body)) };
}

export { PREFIX, sameOrigin };