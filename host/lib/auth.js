/**
 * Where the ChatGPT session lives, and how the browser finds it again.
 *
 * Two facts shape this file.
 *
 * The loopback redirect has to be `127.0.0.1` and not `localhost`: the
 * authorization server compares scheme, host and path byte-for-byte between
 * the authorize request and the token exchange, and only the port is allowed
 * to differ. Behind a system that resolves `localhost` to `::1` the exchange
 * fails with an error that says nothing useful.
 *
 * The token is a credential, so it is written 0600 through a temporary file
 * and renamed into place. A half-written token is worse than no token: the
 * next launch would fail to parse it and the user would conclude their login
 * had been revoked.
 */

const DIRNAME = "aurora-veil";

/**
 * @typedef {object} StoredAuth
 * @property {string} client_id
 * @property {string} [access_token]
 * @property {string} [refresh_token]
 * @property {string} [id_token]
 * @property {number} [expires_at]
 * @property {string} [scope]
 * @property {{email?: string, name?: string}} [account]
 * @property {boolean} [usePlan]
 * @property {string} host_id
 */

/** `join` for two path components, and nothing more. A config path is the
 *  only thing this file builds, and a runtime dependency to spell out a slash
 *  is a dependency that can fail to resolve on an offline install. */
function join(a, b) {
  return a + (a.endsWith("/") ? "" : "/") + b;
}

export function configDir() {
  const xdg = Deno.env.get("XDG_CONFIG_HOME");
  const home = Deno.env.get("HOME") || Deno.env.get("USERPROFILE") || ".";
  return join(xdg && xdg.trim() ? xdg : join(home, ".config"), DIRNAME);
}

export function authPath() {
  return join(configDir(), "auth.json");
}

async function ensureDir() {
  await Deno.mkdir(configDir(), { recursive: true, mode: 0o700 });
}

/** The stable per-installation id the authorize request carries. */
export async function hostId() {
  const path = join(configDir(), "host-id");
  try {
    const existing = (await Deno.readTextFile(path)).trim();
    if (existing) return existing;
  } catch {
    // first run, or the config directory is gone
  }
  const id = crypto.randomUUID();
  await ensureDir();
  await Deno.writeTextFile(path, id + "\n", { mode: 0o600 });
  return id;
}

/** @returns {Promise<StoredAuth|null>} */
export async function readAuth() {
  try {
    const raw = await Deno.readTextFile(authPath());
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const rec = /** @type {Record<string, unknown>} */ (parsed);
    if (typeof rec.client_id !== "string" || !rec.client_id) return null;
    /* Only `client_id` is trusted to exist. Every other field is read through
       optional accessors by the caller, so a file written by an older build
       degrades to "not signed in" instead of throwing. */
    return /** @type {StoredAuth} */ (/** @type {unknown} */ (rec));
  } catch {
    return null;
  }
}

/** @param {StoredAuth} rec */
export async function writeAuth(rec) {
  await ensureDir();
  const path = authPath();
  const tmp = path + "." + crypto.randomUUID().slice(0, 8) + ".tmp";
  await Deno.writeTextFile(tmp, JSON.stringify(rec, null, 2), { mode: 0o600 });
  await Deno.rename(tmp, path);
}

export async function clearAuth() {
  try {
    await Deno.remove(authPath());
  } catch {
    // already gone
  }
}

/* ---------------------------------------------------------------
   The loopback listener
   --------------------------------------------------------------- */
export const REDIRECT_HOST = "127.0.0.1";
export const REDIRECT_PORT = 1455;
export const REDIRECT_PATH = "/auth/callback";
/** The one address the authorize request and the token exchange must agree
 *  on, byte for byte. Built once so neither call site can drift. */
export const REDIRECT_URI = `http://${REDIRECT_HOST}:${REDIRECT_PORT}${REDIRECT_PATH}`;

/** @type {{shutdown(): Promise<void>}|null} */
let server = null;

const PAGE = (body) =>
  `<!doctype html><meta charset="utf-8"><title>Aurora Veil</title>` +
  `<body style="font:15px/1.6 system-ui;max-width:34rem;margin:18vh auto;padding:0 2rem;background:#0b0d10;color:#e8e6e1">` +
  `<h1 style="font-size:19px;font-weight:600;letter-spacing:-.01em">Aurora Veil</h1><p>${body}</p></body>`;

const html = (body) => new Response(PAGE(body), { headers: { "content-type": "text/html; charset=utf-8" } });

export async function stopLoopback() {
  const s = server;
  server = null;
  if (!s) return;
  try {
    await s.shutdown();
  } catch {
    // already closed
  }
}

/**
 * Wait for the provider's redirect, exactly once.
 *
 * `state` is compared inside the handler rather than after it: a loopback
 * endpoint that accepts any `state` is a token-injection target, and the
 * comparison is cheap enough that there is no reason to leave that window
 * open.
 *
 * @param {string} want the state this attempt generated
 * @param {number} [timeoutMs]
 * @returns {Promise<{code: string, state: string}|null>}
 */
export async function awaitCallback(want, timeoutMs = 180_000) {
  await stopLoopback();

  /** @type {(v: {code: string, state: string}|null) => void} */
  let finish = () => {};
  const arrived = new Promise((resolve) => {
    finish = resolve;
  });
  const timer = setTimeout(() => finish(null), timeoutMs);

  /** @param {{code: string, state: string}|null} v */
  const settle = (v) => {
    clearTimeout(timer);
    finish(v);
    queueMicrotask(() => void stopLoopback());
  };

  const srv = Deno.serve({ hostname: REDIRECT_HOST, port: REDIRECT_PORT, onListen: () => {} }, (req) => {
    let url;
    try {
      url = new URL(req.url);
    } catch {
      return html("Ese enlace no es para esta aplicación.");
    }
    if (url.pathname !== REDIRECT_PATH) return html("Ese enlace no es para esta aplicación.");

    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const err = url.searchParams.get("error");
    if (err) {
      settle(null);
      return html(`No se pudo completar el inicio de sesión: <b>${err}</b>. Podés cerrar esta pestaña.`);
    }
    if (!code || !state || state !== want) {
      settle(null);
      return html("El enlace no coincide con el que esta aplicación abrió. Podés cerrar esta pestaña.");
    }
    settle({ code, state });
    return html("Listo. Podés volver a Aurora Veil.");
  });

  server = /** @type {{shutdown(): Promise<void>}} */ (
    /** @type {unknown} */ (srv)
  );

  const result = await arrived;
  await stopLoopback();
  return result;
}

/** Hand the URL to the system browser during a sign-in. */
export function openExternal(url) {
  const cmd = Deno.build.os === "darwin"
    ? "open"
    : Deno.build.os === "windows"
    ? "explorer"
    : "xdg-open";
  try {
    new Deno.Command(cmd, { args: [url], stdout: "null", stderr: "null" }).spawn();
  } catch {
    // No file manager to hand it to. The UI shows the URL too, so the user
    // can copy it rather than being left with nothing at all.
  }
}
