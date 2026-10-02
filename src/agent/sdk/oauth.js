import { host, haveHost } from './bridge.js';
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

const AUTH = 'https://auth.openai.com';
const AUTHORIZE = AUTH + '/oauth/authorize';
const TOKEN = AUTH + '/oauth/token';
const JWKS = AUTH + '/.well-known/jwks.json';

/** The dynamic client placeholder the agent exchanges for a real client id. */
const DYNAMIC_CLIENT = 'dynamic_agent_client';

export const SCOPE_IDENTITY = 'openid profile email';
/** The scopes that let the app spend the user's ChatGPT plan. Opt-in. */
export const SCOPE_PLAN = 'offline_access resource.invoke chatgpt.tokens.use.direct';

/* ---------------------------------------------------------------
   base64url + PKCE
   --------------------------------------------------------------- */
function b64u(bytes){
  let s = '';
  for(let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64u(str){
  const pad = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(pad + '==='.slice((pad.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function randomB64u(n){
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b64u(b);
}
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

/**
 * Exchange the placeholder for a real client id.
 *
 * The dynamic client is how a local app gets an identity without the
 * developer having to register one first. What comes back — and only what
 * comes back — is stored: the placeholder is not a credential and must
 * never be treated as one.
 *
 * @param {{name_hint?: string, host_id: string}} opts
 * @param {typeof fetch} [fetchImpl]
 */
async function dynamicClient(opts, fetchImpl){
  const f = fetchImpl || fetch;
  const res = await f(TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: DYNAMIC_CLIENT,
      grant_type: 'client_credentials',
      agent_name_hint: opts.name_hint || 'Aurora Veil',
      ext_agent_host_id: opts.host_id
    }).toString()
  });
  const json = await res.json().catch(() => null);
  const issued = json && (json.client_id || json.clientId || (json.issued_client_id));
  if(!res.ok || !issued){
    const detail = (json && json.error && (json.error.message || json.error.description)) || ('HTTP ' + res.status);
    const err = new Error(detail);
    /** @type {any} */ (err).status = res.status;
    throw err;
  }
  return issued;
}

/**
 * The URL that opens the system browser.
 *
 * `redirect_uri` is only defaulted, never guessed: under the installed app
 * the host owns the loopback port, and the webview cannot know it.
 */
export function authorizeUrl(cfg, attempt){
  const p = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.client_id,
    redirect_uri: cfg.redirect_uri,
    scope: cfg.scope || SCOPE_IDENTITY,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: attempt.challenge,
    code_challenge_method: attempt.method
  });
  return AUTHORIZE + '?' + p.toString();
}

/**
 * Trade the code for tokens. PKCE verifier is always sent; the host and the
 * redirect must match the authorize request byte for byte.
 *
 * @param {{client_id: string, redirect_uri: string, code: string, verifier: string}} args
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
 * @param {{jwks: {keys: any[]}, issuer: string, audience: string, nonce?: string, now?: number}} opts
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
  if(claims.iss !== opts.issuer) throw new Error('El token no es de OpenAI.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if(aud.indexOf(opts.audience) < 0) throw new Error('Este token no es para esta aplicación.');
  if(typeof claims.exp === 'number' && claims.exp <= now) throw new Error('El token ya venció.');
  if(typeof claims.nbf === 'number' && claims.nbf > now) throw new Error('El token todavía no es válido.');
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
  AUTHORIZE, AUTH, DYNAMIC_CLIENT, JWKS, TOKEN,
  b64u, decodeHeader, dynamicClient, exchange, fromB64u, haveHost, host, pkce, refresh, sha256, verifyIdToken
};
