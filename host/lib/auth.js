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

/* The product's own name. OpenAI shows it to the person on the consent
   screen, so it is the name the product answers to — not a build label. */
export const NAME = "Aurora Agente Personal Financiero";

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
import { platform, secretDelete, secretGet, secretPut } from "./keystore.js";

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

/* OpenAI does not accept a bare UUID here. Asked for one, the authorize
   endpoint answers

     {"error":{"message":"Invalid authorize request",
               "param":"ext_agent_host_id",
               "code":"invalid_authorize_request"}}

   and no page ever opens. It wants a URN, and its own credential records are
   written `urn:uuid:<uuid>`. Measured against the live endpoint: a bare UUID is
   refused, `urn:uuid:` opens the consent page. */
const HOST_URN = "urn:uuid:";

/** The stable per-installation id the authorize request carries, as a URN. */
export async function hostId() {
  const path = join(configDir(), "host-id");
  try {
    const existing = (await Deno.readTextFile(path)).trim();
    if (existing) {
      /* A value written before the URN requirement was known still identifies
         this installation — prefixing it keeps the identity instead of
         minting a second one for the same machine. */
      if (existing.startsWith(HOST_URN)) return existing;
      const fixed = HOST_URN + existing;
      await ensureDir();
      await Deno.writeTextFile(path, fixed + "\n", { mode: 0o600 });
      return fixed;
    }
  } catch {
    // first run, or the config directory is gone
  }
  const id = HOST_URN + crypto.randomUUID();
  await ensureDir();
  await Deno.writeTextFile(path, id + "\n", { mode: 0o600 });
  return id;
}

/* The fields that are credentials. Everything else — client id, expiry,
   scopes — is metadata and is fine in a readable file. */
const SECRETS = [
  ["access_token", "auth-access"],
  ["refresh_token", "auth-refresh"],
  /* The ID token is a bearer credential for as long as it is valid, AND the
     docs require it to be retained so the next sign-in can send it as
     `id_token_hint`. Two reasons to keep it and one reason to lock it. */
  ["id_token", "auth-id"],
  ["openrouter_key", "openrouter-key"],
];

/** @returns {Promise<StoredAuth|null>} */
export async function readAuth() {
  let parsed;
  try {
    const raw = await Deno.readTextFile(authPath());
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const rec = /** @type {Record<string, unknown>} */ (parsed);
  if (typeof rec.client_id !== "string" || !rec.client_id) return null;
  /* Only `client_id` is trusted to exist. Every other field is read through
     optional accessors by the caller, so a record written by an older build
     degrades to "not signed in" instead of throwing. */
  const out = /** @type {StoredAuth} */ (/** @type {unknown} */ (Object.assign({}, rec)));
  /* Secrets are not in the file any more. If the platform store has them,
     hydrate from there; if it does not, whatever the older build left in
     the file is still honoured so an upgrade does not sign the user out. */
  for (const [field, key] of SECRETS) {
    if (out[field]) continue;
    const v = await secretGet(key);
    if (v) out[field] = v;
  }
  return out;
}

/** @param {StoredAuth} rec */
export async function writeAuth(rec) {
  await ensureDir();
  const path = authPath();
  /* Credentials go to the platform store — Keychain, Credential Manager or
     the Secret Service — which ties them to the login session and keeps
     them out of the filesystem. The file keeps only what is not secret, so
     a readable `auth.json` is no longer a readable session. */
  const onDisk = /** @type {Record<string, unknown>} */ (Object.assign({}, rec));
  let fellBack = false;
  for (const [field, key] of SECRETS) {
    const v = onDisk[field];
    if (typeof v === "string" && v) {
      const r = await secretPut(key, v);
      /* If the platform refused, the secret must still survive a restart,
         so it stays in the file — and the caller is told, so the app can
         say out loud that this key is on disk rather than implying the OS
         is protecting it. */
      if (r.stored) delete onDisk[field];
      else fellBack = true;
    } else {
      delete onDisk[field];
      await secretDelete(key);
    }
  }
  const tmp = path + "." + crypto.randomUUID().slice(0, 8) + ".tmp";
  await Deno.writeTextFile(tmp, JSON.stringify(onDisk, null, 2), { mode: 0o600 });
  await Deno.rename(tmp, path);
  if (fellBack) console.warn("aurora: el almacén de credenciales del sistema no respondió; la clave quedó en un archivo 0600");
  /* And the app is told, because a warning on the host's stdout is a warning
     nobody sees. Reporting "your key is in the OS keychain" when it is in a
     0600 file is the kind of claim this product is not allowed to make. */
  return { fellBack };
}

/**
 * Where the credentials actually are, so the app can say so out loud.
 *
 * `keystore` false means the platform store did not answer and the secrets
 * live in a 0600 file instead — protected by the filesystem, not by the
 * login session, and a different thing to tell somebody than "the OS holds
 * your key".
 */
export async function storageReport() {
  const has = await secretGet("auth-access");
  const hasOr = await secretGet("openrouter-key");
  return { keystore: has !== null || hasOr !== null, os: platform() };
}
export async function clearAuth() {
  try {
    await Deno.remove(authPath());
  } catch {
    // already gone
  }
  for (const [, key] of SECRETS) await secretDelete(key);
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
/** The armed listener's pending resolve, kept so arming and waiting are two
 *  separate acts. */
let armed = null;

const PAGE = (body) =>
  `<!doctype html><meta charset="utf-8"><title>${NAME}</title>` +
  `<body style="font:15px/1.6 system-ui;max-width:34rem;margin:18vh auto;padding:0 2rem;background:#0b0d10;color:#e8e6e1">` +
  `<h1 style="font-size:19px;font-weight:600;letter-spacing:-.01em">${NAME}</h1><p>${body}</p></body>`;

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
 * Bind the loopback port and return immediately.
 *
 * This has to happen BEFORE the browser is opened, and it used to happen
 * after. The difference is invisible when a person takes four seconds to
 * pick an account, and it is a guaranteed "connection refused" the moment
 * they do not — a returning sign-in that redirects straight through, or any
 * provider faster than a human. The symptom lands on the wrong side of the
 * app: the callback never arrives, and a callback that never arrives is
 * reported as "OpenAI no volvió a responder".
 *
 * @param {string} want the state this attempt generated
 */
export async function armLoopback(want) {
  await stopLoopback();

  /** @type {(v: {code: string, state: string, client_id?: string, denied?: string}|null) => void} */
  let finish = () => {};
  const arrived = new Promise((resolve) => {
    finish = resolve;
  });
  /* Generous, because this clock starts before the person does: it has to
     cover the whole of their time in the browser, not the wait afterwards. */
  const timer = setTimeout(() => finish(null), 600_000);

  /** @param {{code: string, state: string, client_id?: string, denied?: string}|null} v */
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
    /* `state` is validated BEFORE the error is reported. A denial arriving
       on an unverified callback is somebody else's denial, and echoing it
       into this app's UI is a way to make the user chase a flow they never
       started. */
    if (err) {
      if (state !== want) {
        settle(null);
        return html("Ese enlace no coincide con el que esta aplicación abrió. Podés cerrar esta pestaña.");
      }
      /* Denied is an ANSWER, not a missing callback. Reporting it as "I
         never heard back" sends the user to look for a broken app instead of
         at the choice they just made. */
      settle({ code: "", state, denied: err });
      return html(err === "access_denied"
        ? "No autorizaste el acceso, así que no entró nada. Podés cerrar esta pestaña."
        : `No se pudo completar el inicio de sesión: <b>${err}</b>. Podés cerrar esta pestaña.`);
    }
    if (!code || !state || state !== want) {
      settle(null);
      return html("El enlace no coincide con el que esta aplicación abrió. Podés cerrar esta pestaña.");
    }
    /* The issued `client_id` comes back HERE, in the callback — a first
       registration has no issued id before this point, and OpenAI has no
       separate registration endpoint. Sending back whatever arrived means
       the page never has to guess it. */
    settle({ code, state, client_id: url.searchParams.get("client_id") || undefined });
    return html("Listo. Podés volver a " + NAME + ".");
  });

  server = /** @type {{shutdown(): Promise<void>}} */ (
    /** @type {unknown} */ (srv)
  );
  armed = { want, arrived, settle };
  return { ok: true, armed: true };
}

/**
 * Wait for the provider's redirect, exactly once.
 *
 * `state` is compared inside the handler rather than after it: a loopback
 * endpoint that accepts any `state` is a token-injection target, and the
 * comparison is cheap enough that there is no reason to leave that window
 * open. Arming first is what makes a fast redirect survivable; this only
 * waits for a port that is already bound.
 *
 * @param {string} want the state this attempt generated
 * @param {number} [timeoutMs]
 * @returns {Promise<{code: string, state: string, client_id?: string, denied?: string}|null>}
 */
export async function awaitCallback(want, timeoutMs = 180_000) {
  if (!armed || armed.want !== want) {
    /* A caller that skipped the arm still gets a working wait — it just
       forfeits the guarantee above. */
    await armLoopback(want);
  }
  const current = /** @type {NonNullable<typeof armed>} */ (armed);
  const timer = setTimeout(() => current.settle(null), Math.min(timeoutMs, 590_000));
  const result = await current.arrived;
  clearTimeout(timer);
  armed = null;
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
