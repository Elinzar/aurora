import { host, haveHost } from './bridge.js';
import { b64u, fromB64u, randomB64u } from '../../../shared/bytes.js';
/* AGENT/SDK/OAUTH */

/* ================================================================
   SIGN IN WITH CHATGPT
   ------------------------------------------------------------
   Three decisions live here, and each of them is a decision about
   somebody's money.

   1 · IDENTITY BY DEFAULT. The default scope is `openid profile
       email`. Spending someone's ChatGPT subscription on model calls is
       a separate scope, and it is a toggle they have to flip knowing
       what it does — not something the app quietly assumes.

   2 · 127.0.0.1, NOT localhost. The authorization server compares
       scheme, host and path byte-for-byte between the authorize
       request and the token exchange. On a machine that resolves
       localhost to ::1 first, `localhost` fails with an error that
       says nothing about the cause.

   3 · THE SIGNATURE IS CHECKED. Not the claims. An ID token whose
       payload says the right things but whose signature was not made
       by OpenAI is exactly the token an attacker would hand you, and
       reading the payload is what makes that attack work. So this
       fetches the JWKS and verifies RS256 with WebCrypto before any
       claim is believed.
   ================================================================ */

/* These three paths are NOT `/oauth/*`. Sign in with ChatGPT runs its own
   routes under `/api/accounts`; the generic OAuth ones answer with
   "Invalid value" about a grant type that this flow never uses. */
const AUTH = 'https://auth.openai.com';
const AUTHORIZE = AUTH + '/api/accounts/authorize';
const TOKEN = AUTH + '/api/accounts/oauth/token';
const JWKS = AUTH + '/.well-known/jwks.json';
/** Required on both the authorize request and the exchange, byte for byte. */
const RESOURCE = 'https://api.openai.com/v1';

/** The dynamic client placeholder the agent exchanges for a real client id. */
const DYNAMIC_CLIENT = 'dynamic_agent_client';

export const SCOPE_IDENTITY = 'openid profile email';
/** The scopes that let the app spend the user's ChatGPT plan. Opt-in. */
export const SCOPE_PLAN = 'offline_access resource.invoke chatgpt.tokens.use.direct';

/* ---------------------------------------------------------------
   base64url + PKCE
   --------------------------------------------------------------- */
/* base64url lived here and standard base64 lived in four other files, each with
   its own byte loop. The alphabet genuinely differs — a challenge is not a
   ciphertext — but the loop underneath does not, and now neither does it.
   `b64u`, `fromB64u` and `randomB64u` all come from `shared/bytes.js`; keeping
   a local `randomB64u` next to the imported one is a redeclaration, not a
   preference. */
async function sha256(text){
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return new Uint8Array(digest);
}

/**
 * A fresh PKCE pair. RFC 7636 S256, 43 characters of verifier from 32
 * random bytes, and a fresh pair for every attempt — a reused verifier
 * is what makes an intercepted authorization code usable twice.
 */
async function pkce(){
  const verifier = randomB64u(32);
  const challenge = b64u(await sha256(verifier));
  return { verifier, challenge, method: 'S256' };
}

/**
 * Everything one sign-in attempt needs, generated fresh.
 *
 * `state` and `nonce` are generated together on purpose: a nonce reused
 * across attempts cannot detect a replay of the one it was issued for.
 */
export async function newAttempt(){
  const p = await pkce();
  return { verifier: p.verifier, challenge: p.challenge, method: p.method, state: randomB64u(24), nonce: randomB64u(24) };
}

/* There is deliberately NO registration function here.
   The first authorization sends `client_id=dynamic_agent_client` together
   with `agent_name_hint` and `ext_agent_host_id`; the browser comes back
   with the issued `oaiapp_…` id in the callback. Calling the token endpoint
   to "register" is what produces
   `Invalid value: 'client_credentials'` — this flow only ever exchanges an
   authorization_code or a refresh_token. */

/** The id OpenAI issued in a callback, or '' when it sent none. */
export function issuedFrom(got){
  return (got && typeof got.client_id === 'string') ? got.client_id : '';
}

/**
 * What the token response ACTUALLY granted, as a Set.
 *
 * This is not the scope that was requested. They differ exactly when it
 * matters: the user can sign in, approve identity, and decline to let the
 * app spend their ChatGPT plan — and a request is not a grant.
 *
 * @param {string|undefined} granted the space-separated `scope` from the response
 */
export function grantedScopes(granted){
  const set = new Set();
  for(const s of String(granted || '').split(' ')) if(s) set.add(s);
  return set;
}

/**
 * Whether the response authorised the app to spend the ChatGPT plan.
 *
 * A verified ID token is NOT enough on its own — it proves who the person
 * is, not what they agreed to pay with. Reading this off the grant is what
 * keeps the app from trying inference it has no right to make.
 *
 * @param {string|undefined} granted the response's space-separated `scope`
 */
export function planGranted(granted){
  return grantedScopes(granted).has('chatgpt.tokens.use.direct');
}

/**
 * The URL that opens the system browser.
 *
 * `redirect_uri` is only defaulted, never guessed: under the installed app
 * the host owns the loopback port, and the webview cannot know it.
 *
 * The three optional parameters have genuinely different lifetimes, and
 * collapsing them behind one flag is how they got lost:
 *
 *   `ext_agent_host_id`  REQUIRED on every request — it is what identifies
 *                        THIS installation to OpenAI, on registration and
 *                        on every return alike. The docs say to send the same
 *                        value for the same host.
 *   `agent_name_hint`    initial registration ONLY. Resending it with an
 *                        issued id re-opens the naming screen instead of
 *                        letting a known host back in.
 *   `id_token_hint`      returning sign-in ONLY, from the ID token retained
 *                        at the last successful sign-in. It skips the account
 *                        selector and redirects straight through — that is
 *                        the documented "expected returning sign-in".
 *   `login_hint`         returning sign-in ONLY, the email from that same
 *                        validated token, to pre-select the account.
 */
export function authorizeUrl(cfg, attempt){
  const p = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.client_id,
    redirect_uri: cfg.redirect_uri,
    scope: cfg.scope || SCOPE_IDENTITY,
    resource: cfg.resource || RESOURCE,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: attempt.challenge,
    code_challenge_method: attempt.method
  });
  /* Required every time. Absent it, a returning host is not identifiable. */
  if(cfg.host_id) p.set('ext_agent_host_id', cfg.host_id);
  if(cfg.first_registration){
    p.set('agent_name_hint', cfg.name_hint || 'Aurora Agente Personal Financiero');
  } else {
    /* A retained ID token identifies the account; it is a hint, not a
       session, so an expired one is still correct to send. */
    if(cfg.id_token) p.set('id_token_hint', cfg.id_token);
    if(cfg.login_hint) p.set('login_hint', cfg.login_hint);
  }
  return AUTHORIZE + '?' + p.toString();
}

/* ---------------------------------------------------------------
   preflight
   --------------------------------------------------------------- */
/* OpenAI answers a request it refuses IN THE BROWSER, at the authorize URL,
   and does not redirect the loopback. Measured against the live endpoint: a
   bare UUID for `ext_agent_host_id` renders

     {"error":{"message":"Invalid authorize request",
               "param":"ext_agent_host_id","code":"invalid_authorize_request"}}

   and a reauthorization sent `dynamic_agent_client` as if it were an issued
   id renders `invalid_client`. In every one of those cases the callback never
   arrives, so the app waits out its whole timeout and then reports the one
   thing that did not happen — "OpenAI no volvió a responder" — while the
   actual cause is sitting on the user's screen.

   So the faults that can be known before the browser opens are checked
   before it opens, and reported in our own words. What cannot be known — an
   endpoint that is temporarily refusing every request — still reaches the
   user as a wait; that one is OpenAI's to answer, and the timeout message
   says so. */

/** An issued dynamic client id, as OpenAI hands it back: `oaiapp_…`. */
const ISSUED_PREFIX = 'oaiapp_';
const HOST_URN_PREFIX = 'urn:uuid:';

/**
 * One shape for both answers, on purpose. `signIn` returns this straight to
 * the UI, which reads `reason_es` on a refusal and `account`/`note` on a
 * success — so a union whose `ok:true` branch lacks those fields makes the
 * caller's property access an error even though it is always guarded at
 * runtime. Every field is optional, because a refusal has no account and a
 * success has no reason.
 *
 * @typedef {{ok:boolean, reason?:string, reason_es?:string,
 *            account?:{email?:string, name?:string}, usePlan?:boolean,
 *            onDisk?:boolean, note?:string}} Verdict
 */

/**
 * Would this authorize request certainly be refused? Checked before the
 * browser opens, so a certain failure is a sentence instead of a ten-minute
 * wait for a callback that cannot come.
 *
 * @param {{client_id?:string, redirect_uri?:string, host_id?:string,
 *          first_registration?:boolean}} cfg
 * @returns {Verdict}
 */
export function preflight(cfg){
  const cid = String(cfg.client_id || '');
  const first = cfg.first_registration !== false;

  /* On a return the id must be one OpenAI issued. `dynamic_agent_client` is
     the first-time entrypoint and nothing else — the docs are explicit that it
     is "not the client ID to save or use for token exchange" — so a store
     holding it can only produce a refusal. */
  if(!first && cid.indexOf(ISSUED_PREFIX) !== 0){
    return { ok:false, reason:'client-id-not-issued',
      reason_es:'La sesión guardada no tiene un identificador de cliente válido. Escribí "empezar de nuevo" y conectate de cero.' };
  }
  if(first && cid && cid !== DYNAMIC_CLIENT){
    return { ok:false, reason:'unexpected-client-id',
      reason_es:'No puedo armar el pedido de acceso: el identificador de cliente no corresponde a un registro nuevo.' };
  }

  /* A bare UUID is refused with `param: ext_agent_host_id`. */
  const hid = String(cfg.host_id || '');
  if(hid.indexOf(HOST_URN_PREFIX) !== 0 || hid.length <= HOST_URN_PREFIX.length){
    return { ok:false, reason:'host-id-not-urn',
      reason_es:'No puedo armar el pedido de acceso: esta instalación no tiene un identificador de host válido.' };
  }

  /* Only the port may vary — scheme, host and path must match the exchange
     byte for byte, and `localhost` is not `127.0.0.1`. */
  let uri = null;
  try { uri = new URL(String(cfg.redirect_uri || '')); } catch { uri = null; }
  if(!uri || uri.protocol !== 'http:' || uri.hostname !== '127.0.0.1' || !uri.pathname || uri.pathname === '/'){
    return { ok:false, reason:'redirect-not-loopback',
      reason_es:'No puedo armar el pedido de acceso: la dirección de retorno no es un callback local válido.' };
  }

  return { ok:true };
}

/**
 * Trade the code for tokens. PKCE verifier is always sent; the host and the
 * redirect must match the authorize request byte for byte.
 *
 * @param {{client_id: string, redirect_uri: string, code: string, verifier: string, resource?: string}} args
 * @param {typeof fetch} [fetchImpl]
 */
async function exchange(args, fetchImpl){
  const res = await (fetchImpl || fetch)(TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: args.client_id,
      code: args.code,
      redirect_uri: args.redirect_uri,
      resource: args.resource || RESOURCE,
      code_verifier: args.verifier
    }).toString()
  });
  const json = await res.json().catch(() => null);
  if(!res.ok){
    const detail = (json && json.error && (json.error.description || json.error.message)) || ('HTTP ' + res.status);
    const err = new Error(detail);
    /** @type {any} */ (err).status = res.status;
    throw err;
  }
  return json;
}

/** Refresh, when there is a refresh token to use. */
async function refresh(rec, fetchImpl){
  if(!rec.refresh_token) throw new Error('Esta sesión no tiene permiso para renovarse. Volvé a iniciar sesión.');
  const res = await (fetchImpl || fetch)(TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: rec.client_id,
      refresh_token: rec.refresh_token
    }).toString()
  });
  const json = await res.json().catch(() => null);
  if(!res.ok){
    const err = new Error((json && json.error && json.error.description) || ('HTTP ' + res.status));
    /** @type {any} */ (err).status = res.status;
    throw err;
  }
  return json;
}

/* ---------------------------------------------------------------
   Token verification
   --------------------------------------------------------------- */
/** Decode a JWT part. NOT trusted — used to read `kid` and the claims, and
 *  the signature check in verifyIdToken is what makes any of it mean
 *  anything. A malformed token has to fail with a sentence, not a
 *  SyntaxError from somewhere three frames deep. */
function decodePart(jwt, index, what){
  const parts = String(jwt || '').split('.');
  if(parts.length !== 3) throw new Error('El token no tiene forma de JWT.');
  let json;
  try { json = JSON.parse(new TextDecoder().decode(fromB64u(parts[index]))); }
  catch { throw new Error('El ' + what + ' del token no se puede leer.'); }
  if(!json || typeof json !== 'object') throw new Error('El ' + what + ' del token está vacío.');
  return json;
}
/** The payload. Used to read claims, after the signature has been checked. */
export function decodeClaims(jwt){ return decodePart(jwt, 1, 'contenido'); }
function decodeHeader(jwt){ return decodePart(jwt, 0, 'encabezado'); }

/**
 * Verify an ID token: signature first, then claims.
 *
 * @param {string} jwt
 * @param {{jwks: {keys: any[]}, issuer: string, audience: string, nonce?: string, now?: number, clockTolerance?: number}} opts
 * @param {typeof crypto} [cryptoImpl]
 */
async function verifyIdToken(jwt, opts, cryptoImpl){
  const c = cryptoImpl || crypto;
  const parts = String(jwt || '').split('.');
  if(parts.length !== 3) throw new Error('El token no tiene forma de JWT.');
  const head = decodeHeader(jwt);
  const claims = decodeClaims(jwt);
  const jwk = (opts.jwks.keys || []).find(k => k.kid === head.kid);
  if(!jwk) throw new Error('La llave con la que firmó este token no está en el JWKS. No lo acepto.');
  const key = await c.subtle.importKey(
    'jwk', jwk, { name:'RSASSA-PKCS1-v1_5', hash:'SHA-256' }, false, ['verify']
  );
  const ok = await c.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, fromB64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  if(!ok) throw new Error('La firma de este token no es válida.');
  /* Claims are only read after the signature, and a token that fails
     verification has already thrown. */
  const now = Math.floor((opts.now === undefined ? Date.now() : opts.now) / 1000);
  /* A few seconds of clock skew. Zero tolerance rejects a token that is
     still inside its own lifetime on OpenAI's clock, and the user is told
     their session expired when it did not. */
  const skew = typeof opts.clockTolerance === 'number' ? opts.clockTolerance : 5;
  if(claims.iss !== opts.issuer) throw new Error('El token no es de OpenAI.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if(aud.indexOf(opts.audience) < 0) throw new Error('Este token no es para esta aplicación.');
  /* `sub` is the identity. A token without one verifies fine and identifies
     nobody, so it is required rather than tolerated as undefined. */
  if(typeof claims.exp !== 'number') throw new Error('El token no dice cuándo vence.');
  if(typeof claims.iat !== 'number') throw new Error('El token no dice cuándo se emitió.');
  if(typeof claims.sub !== 'string' || !claims.sub) throw new Error('El token no dice quién es.');
  if(claims.exp <= now - skew) throw new Error('El token ya venció.');
  if(typeof claims.nbf === 'number' && claims.nbf > now + skew) throw new Error('El token todavía no es válido.');
  if(opts.nonce && claims.nonce !== opts.nonce) throw new Error('El nonce no coincide con el de este intento.');
  return claims;
}

export async function fetchJwks(fetchImpl){
  const res = await (fetchImpl || fetch)(JWKS);
  if(!res.ok) throw new Error('No pude obtener las llaves públicas de OpenAI (' + res.status + ').');
  return res.json();
}

/** Whether the token is about to need a refresh. */
export function expiring(rec, skewMs = 60_000){
  if(!rec || !rec.expires_at) return true;
  return rec.expires_at - Date.now() <= skewMs;
}

/** The account a token describes, for display only. */
export function accountOf(claims){
  return { email: claims && claims.email, name: claims && claims.name };
}

export {
  AUTHORIZE, AUTH, DYNAMIC_CLIENT, JWKS, RESOURCE, TOKEN,
  b64u, decodeHeader, exchange, fromB64u, haveHost, host, pkce,
  refresh, sha256, verifyIdToken
};
