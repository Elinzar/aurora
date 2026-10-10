/**
 * The host side of the agent's tool surface.
 *
 * Every binding returns a plain object with an `ok` field and never throws
 * across the boundary. A binding that throws reaches the caller as a bare
 * `{name, message, stack}`, which is a fine thing for a crash and a terrible
 * thing for a tool result: the model would have to guess whether "NotFound"
 * meant "no such statement" or "that the host is broken". Failures here are
 * values, and the tool layer turns them into sentences.
 *
 * The names match `src/agent/sdk/bridge.js` exactly. That file is the
 * contract; this one is the implementation.
 *
 * ── What lives here, and what does not ─────────────────────────────────
 * A handler is something ONLY a host process can do:
 *
 *   · open the platform's own file dialog
 *   · read a real filesystem path
 *   · keep a token on disk at 0600 and run an OAuth loopback listener
 *
 * Decoding is NOT here. Reading a PDF, a workbook or a scan happens in the
 * page, from `vendor/`, in every runtime — because the alternative was an
 * agent that could read a spreadsheet in the installed app and not in the
 * browser, which is not a capability boundary, it is a bug wearing a
 * capability's clothes. That move is also why `deno.json` no longer needs a
 * single npm package: the host is now plain Deno and the instrument is plain
 * JavaScript, and the only third-party code in the product is committed under
 * `vendor/`.
 *
 * ── One implementation, two transports ────────────────────────────────
 * `HANDLERS` is the single definition. `bindAll(win)` wires it into a
 * `deno desktop` window; `host/lib/api.js` serves the same map over HTTP at
 * `/api/bridge/<name>` for a headless `deno task app`. Both runtimes are the
 * same host, so the agent gets the same tools either way — which is the whole
 * point, and what used to be untrue.
 */

/** @param {string} msg */
const fail = (msg, extra = {}) => ({ ok: false, reason: msg, ...extra });

/* The byte codec is `shared/bytes.js`, not this file. It used to have its own
   chunked copy here, and so did `tools.js` and `oauth.js` and `seal.js` — four
   of them, two of them without chunking, which is the version that throws on a
   statement bigger than the test fixtures. */
import { b64 } from "../shared/bytes.js";
import { startWindowDrag } from "./lib/window-frame.js";

/**
 * @param {any} bytes
 * @returns {Uint8Array|null}
 */
function asBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  // JSON round-trips arrive as an object with numeric keys; the structured
  // clone path sends a real Uint8Array, so this is the fallback, not the norm.
  if (bytes && typeof bytes === "object") {
    const keys = Object.keys(bytes).map(Number).filter((n) => Number.isInteger(n));
    if (keys.length) {
      keys.sort((a, b) => a - b);
      return new Uint8Array(keys.map((k) => bytes[k]));
    }
  }
  return null;
}

/**
 * @param {string[]} paths
 * @returns {Promise<{ok: boolean, files: any[]}>}
 */
async function readAll(paths) {
  const { readPicked } = await import("./lib/dialog.js");
  const files = await readPicked(paths);
  return {
    ok: true,
    files: files.map((f) => ({
      path: f.path,
      name: f.name,
      ok: f.ok,
      size: f.size,
      reason: f.reason,
      /* Bytes travel base64, not as an array of 90,000 numbers: JSON with
       numeric keys is roughly six times the size of the file and takes the
       server's own JSON parser a measurable fraction of a second per
       statement. The browser turns it straight back into a Uint8Array. */
      /* The `f.bytes &&` is not redundant: `ok` is what says the read
         succeeded, and the type cannot narrow a sibling field through it. */
      bytes: f.ok && f.bytes ? b64(f.bytes) : undefined,
    })),
  };
}



export async function nativeSession(){
  const { chatgptSession } = await import('./lib/chatgpt-session.js');
  return chatgptSession((name, args) => invoke(name, args, true));
}
async function sessionAction(action, args){
  const session = await nativeSession();
  const { publicSession } = await import('./lib/chatgpt-session.js');
  try {
    let result;
    if(action === 'status') { await session.load(); result = { ok:true }; }
    else if(action === 'live') { const live = await session.live(); result = { ok:!!live, reason_es:session.error() }; }
    else if(action === 'login') result = await session.login(args);
    else if(action === 'logout') result = await session.logout();
    else result = await session.plan(!!args?.on);
    return { ...result, auth:publicSession(session.current()) };
  } catch (error){
    console.error('[oauth session] ' + action + ' failed');
    return fail(error instanceof Error ? error.message : 'session-failed', { auth:publicSession(session.current()) });
  }
}
const PRIVATE = new Set(['host_id', 'token_get', 'token_put', 'token_clear', 'redirect_uri',
  'oauth_request', 'oauth_arm', 'oauth_cancel', 'oauth_open', 'oauth_await', 'oauth_log']);
/** @type {Record<string, (args: any) => Promise<any>>} */
const HANDLERS = {
  chatgpt_status: async () => sessionAction('status'),
  chatgpt_live: async () => sessionAction('live'),
  chatgpt_login: async args => sessionAction('login', args),
  chatgpt_logout: async () => sessionAction('logout'),
  chatgpt_plan: async args => sessionAction('plan', args),
  /** What this is running on. Used by Ajustes, never by the system prompt:
   *  a model that knows whether it is in a browser starts explaining the
   *  difference to the user instead of doing the job. */
  env: async () => ({
    ok: true,
    host: "deno",
    os: Deno.build.os,
    arch: Deno.build.arch,
    version: (typeof Deno.desktopVersion === "string" ? Deno.desktopVersion : Deno.version.deno),
    transport: typeof Deno.BrowserWindow === "function" ? "window" : "http",
  }),

  /* ---- acquiring statements -------------------------------------- */
  pick_statements: async () => {
    const { openStatements } = await import("./lib/dialog.js");
    const picked = await openStatements();
    /* Both fields have to survive the trip. `reason` is the machine code the
       caller branches on; `reason_es` is the sentence the agent says out loud,
       and `fail()` was dropping it — so the model got `no-display` with no
       way to turn it into words, and the person heard a code. */
    if (!picked.ok) {
      return fail(picked.reason || "no hay diálogo nativo", { paths: [], reason_es: picked.reason_es });
    }
    if (!picked.paths.length) return { ok: true, cancelled: true, paths: [], files: [] };
    const read = await readAll(picked.paths);
    return { ok: true, cancelled: false, paths: picked.paths, files: read.files };
  },

  read_statements: async (args) => {
    const paths = Array.isArray(args?.paths) ? args.paths.filter((p) => typeof p === "string") : [];
    if (!paths.length) return fail("No me diste ninguna ruta.");
    return await readAll(paths);
  },

  /* ---- the vault: the personal data at rest ------------------------ */
  /* These four are not "host capabilities" in the same sense as the file
     dialog. They are here because the KEY has to live somewhere the page
     cannot reach, and the OS credential store is the only such place there
     is. The page seals and unseals through these and never holds the key. */
  vault_status: async () => {
    const { status } = await import("./lib/vault.js");
    const s = await status();
    return { ok: true, ...s };
  },

  vault_put: async (args) => {
    const { put } = await import("./lib/vault.js");
    const name = String(args?.name || "");
    if (!/^[a-z0-9_-]{1,48}$/i.test(name)) return fail("Nombre de registro inválido.");
    if (typeof args?.text !== "string") return fail("No me diste texto para guardar.");
    return await put(name, args.text);
  },

  vault_get: async (args) => {
    const { get } = await import("./lib/vault.js");
    const name = String(args?.name || "");
    if (!/^[a-z0-9_-]{1,48}$/i.test(name)) return fail("Nombre de registro inválido.");
    return await get(name);
  },

  vault_erase: async (args) => {
    const { erase, list } = await import("./lib/vault.js");
    const name = String(args?.name || "");
    if (name === "*") {
      const names = await list();
      for (const n of names) await erase(n);
      return { ok: true, erased: names.length };
    }
    if (!/^[a-z0-9_-]{1,48}$/i.test(name)) return fail("Nombre de registro inválido.");
    return await erase(name);
  },

  oauth_request: async (args) => {
    const { oauthRequest } = await import('./lib/oauth-network.js');
    return oauthRequest(args);
  },
  oauth_log: async (args) => {
    const stages = new Set(['load', 'callback', 'exchange', 'identity', 'save', 'complete']);
    const stage = stages.has(args?.stage) ? args.stage : 'unknown';
    const code = /^[a-z_-]{1,64}$/.test(args?.code || '') ? args.code : 'login-failed';
    console.error('[oauth session] ' + stage + ' ' + (args?.ok ? 'ok' : 'failed: ' + code));
    return { ok:true };
  },

  /* ---- the ChatGPT session ----------------------------------------- */
  host_id: async () => {
    const { hostId } = await import("./lib/auth.js");
    return { ok: true, id: await hostId() };
  },

  token_get: async () => {
    const { readAuth } = await import("./lib/auth.js");
    return { ok: true, auth: await readAuth() };
  },

  token_put: async (args) => {
    if (!args?.auth || typeof args.auth !== "object") return fail("No me diste una sesión.");
    try {
      const { writeAuth } = await import("./lib/auth.js");
      const w = await writeAuth(args.auth);
      /* Tokens are encrypted on disk with an OS-held key, or remain in memory. */
      return { ok:true, fellBack:false, memoryOnly:!!w.memoryOnly };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  },

  storage_report: async () => {
    try {
      const { storageReport } = await import("./lib/auth.js");
      return { ok: true, ...(await storageReport()) };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  },

  token_clear: async () => {
    const { clearAuth } = await import("./lib/auth.js");
    await clearAuth();
    return { ok: true };
  },

  redirect_uri: async () => {
    const { REDIRECT_URI } = await import("./lib/auth.js");
    return { ok: true, uri: REDIRECT_URI };
  },

  oauth_arm: async (args) => {
    const state = String(args?.state || "");
    if (!state) return fail("No me diste el state de este intento.");
    try {
      const { armLoopback } = await import("./lib/auth.js");
      return await armLoopback(state);
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  },

  oauth_cancel: async (args) => {
    const { stopLoopback } = await import('./lib/auth.js');
    await stopLoopback(String(args?.state || ''));
    return { ok:true };
  },

  oauth_open: async (args) => {
    const url = String(args?.url || "");
    // Only https, and only to OpenAI's own host: this binding exists to hand a
    // URL to the system browser, and an unrestricted one would be a way to ask
    // the user's desktop to open anything at all.
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return fail("Esa no es una dirección válida.");
    }
    if (parsed.protocol !== "https:") return fail("Sólo abro direcciones https.");
    if (!/(^|\.)openai\.com$/.test(parsed.hostname)) return fail("Sólo abro direcciones de openai.com.");
    // Preserve only non-secret request metadata; error-page redirects discard
    // the original URL, and id_token_hint must never reach logs.
    console.error('[oauth attempt] ' + JSON.stringify({
      client_id: parsed.searchParams.get('client_id'),
      registration: parsed.searchParams.get('client_id') === 'dynamic_agent_client',
      redirect_uri: parsed.searchParams.get('redirect_uri'),
      scope: parsed.searchParams.get('scope'),
    }));
    const { openExternal } = await import("./lib/auth.js");
    const opened = await openExternal(url);
    /* Whether a browser actually started is the difference between a sign-in
       that waits and a sign-in that can never finish. Say which one it was. */
    console.error(
      "[oauth open] started=" + opened.started +
        (opened.command ? " via " + opened.command : " refused=" + String(opened.refused)),
    );
    return { ok: true, started: opened.started };
  },

  oauth_await: async (args) => {
    const state = String(args?.state || "");
    if (!state) return fail("No me diste el state de este intento.");
    try {
      const { awaitCallback } = await import("./lib/auth.js");
      console.error('[oauth callback] waiting');
      const got = await awaitCallback(state, Math.min(600_000, Math.max(10_000, Number(args?.timeoutMs) || 180_000)));
      if (!got) return { ok: false, reason: "timeout", reason_es: "No volví a recibir el enlace. Podés intentar de nuevo." };
      if (got.denied) {
        return {
          ok: false,
          reason: got.denied === "access_denied" ? "denied" : "provider-error",
          reason_es: got.denied === "access_denied"
            ? "No autorizaste el acceso, así que no entró nada. Podés intentarlo otra vez cuando quieras."
            : "OpenAI no completó el inicio de sesión (" + got.denied + ").",
        };
      }
      console.error('[oauth callback] received; registration=' + !!got.client_id);
      /* `client_id` is the whole point of a first registration: it does not
         exist anywhere before this callback, so dropping it here made the
         registration permanently incomplete no matter what the page did. */
      return { ok: true, code: got.code, state: got.state, client_id: got.client_id || "" };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  },
};

/**
 * Wire every handler into a `deno desktop` window.
 *
 * @param {Deno.BrowserWindow} win
 */
export function bindAll(win) {
  for (const [name, fn] of Object.entries(HANDLERS)) {
    if(PRIVATE.has(name)) continue;
    win.bind(name, (args) => fn(args || {}));
  }
}

/**
 * The window's own controls, when there is a window to control.
 *
 * These are not in `HANDLERS`, because a headless `deno task app` has no
 * window to move. The page asks `window_controls` before it draws a frame of
 * its own, and over HTTP that question has no answer — which is the correct
 * answer, and the reason this needs no flag anywhere: one question, two
 * transports.
 *
 * `maximize` has no counterpart in Deno 2.9.7 — there is no `unmaximize` and
 * no `isMaximized` — so the toggle is remembered here and the restore falls
 * back to the size the window was opened with. A window dragged somewhere
 * else comes back where it started, which is a wart worth naming.
 *
 * @param {any} win
 * @param {string} title
 */
export function bindWindow(win, title) {
  /** @param {(args:any)=>any} fn */
  const safe = (fn) => (/** @type {any} */ args) => {
    try {
      return fn(args || {}) || { ok: true };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  };
  let maximized = false;
  win.bind("window_controls", () => ({ ok: true, frameless: true, os: Deno.build.os }));
  win.bind("window_minimize", safe(() => { win.minimize(); return { ok: true }; }));
  win.bind("window_maximize", safe(() => {
    if (!maximized) { win.maximize(); maximized = true; }
    else { win.setSize(1440, 940); win.setPosition(60, 60); maximized = false; }
    return { ok: true, maximized };
  }));
  win.bind("window_close", safe(() => {
    win.close();
    /* The runtime refuses to destroy a window that still holds a surface —
       "hiding window instead of destroying it" — and a close button that
       hides is not a close button. The session is already on disk, so leaving
       the process is safe. */
    setTimeout(() => Deno.exit(0), 400);
    return { ok: true };
  }));
  win.bind("window_drag", safe(() => startWindowDrag(title)));
}

/**
 * Invoke a handler by name, whatever went wrong coming in.
 *
 * The HTTP transport calls this with a body parsed from JSON, so a handler can
 * be handed anything at all; the `try` is the only thing between that and a
 * crashed server.
 *
 * @param {string} name
 * @param {any} [args]
 */
export async function invoke(name, args, internal = false) {
  if(PRIVATE.has(name) && !internal) return fail('Esa operación es interna de Deno.');
  const fn = Object.prototype.hasOwnProperty.call(HANDLERS, name) ? HANDLERS[name] : undefined;
  if (!fn) return { ok: false, reason: `No hay una herramienta de host llamada "${name}".` };
  try {
    const res = await fn(args || {});
    return res || { ok: false, reason: "empty" };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export { HANDLERS, asBytes, fail, readAll };