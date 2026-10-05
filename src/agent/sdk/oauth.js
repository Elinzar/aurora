import { b64u, fromB64u, randomB64u } from '../../../shared/bytes.js';

export const AUTH = 'https://auth.openai.com';
export const AUTHORIZE = AUTH + '/api/accounts/authorize';
export const TOKEN = AUTH + '/api/accounts/oauth/token';
export const JWKS = AUTH + '/.well-known/jwks.json';
export const RESOURCE = 'https://api.openai.com/v1';
export const DYNAMIC_CLIENT = 'dynamic_agent_client';
export const SCOPE_IDENTITY = 'openid profile email';
export const SCOPE_PLAN = 'offline_access resource.invoke chatgpt.tokens.use.direct';
export { b64u, fromB64u };

export async function pkce(){
  const verifier = randomB64u(32);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge:b64u(new Uint8Array(digest)), method:'S256' };
}
export async function newAttempt(){
  return { ...await pkce(), state:randomB64u(32), nonce:randomB64u(32) };
}
export function issuedFrom(callback){ return typeof callback?.client_id === 'string' ? callback.client_id : ''; }
export function grantedScopes(scope){ return new Set(String(scope || '').split(/\s+/).filter(Boolean)); }
export function planGranted(scope){ return grantedScopes(scope).has('chatgpt.tokens.use.direct'); }
export function accountOf(claims){ return { email:claims.email, name:claims.name }; }

export function preflight(cfg){
  const first = cfg.first_registration !== false;
  const cid = String(cfg.client_id || '');
  const refusal = (reason, reason_es) => ({ ok:false, reason, reason_es });
  if(!first && !/^oaiapp_.+/.test(cid)) return refusal('client-id-not-issued', 'La cuenta guardada no tiene un cliente emitido válido. Conectá una cuenta nueva.');
  if(first && cid && cid !== DYNAMIC_CLIENT) return refusal('unexpected-client-id', 'Un registro nuevo debe pedir un identificador nuevo a OpenAI.');
  if(!String(cfg.host_id || '').startsWith('urn:uuid:') || String(cfg.host_id).length <= 9) return refusal('host-id-not-urn', 'Esta instalación no tiene un identificador de host válido.');
  try {
    const uri = new URL(cfg.redirect_uri);
    if(uri.protocol !== 'http:' || uri.hostname !== '127.0.0.1' || uri.pathname !== '/auth/callback') throw new Error();
  } catch { return refusal('redirect-not-loopback', 'La dirección de retorno debe ser un callback local válido.'); }
  return { ok:true };
}
export function authorizeUrl(cfg, attempt){
  const params = new URLSearchParams({ client_id:cfg.client_id, response_type:'code',
    redirect_uri:cfg.redirect_uri, resource:RESOURCE, scope:cfg.scope || SCOPE_IDENTITY,
    ext_agent_host_id:cfg.host_id, state:attempt.state, nonce:attempt.nonce,
    code_challenge:attempt.challenge, code_challenge_method:'S256' });
  if(cfg.first_registration) params.set('agent_name_hint', cfg.name_hint || 'Aurora Agente Personal Financiero');
  else {
    if(cfg.id_token) params.set('id_token_hint', cfg.id_token);
    if(cfg.login_hint) params.set('login_hint', cfg.login_hint);
    if(cfg.request_consent) params.set('prompt', 'consent');
  }
  return AUTHORIZE + '?' + params.toString();
}

export class OAuthError extends Error {
  constructor(code, message, status = 0){ super(message); this.code = code; this.status = status; }
}
async function postToken(body, fetchImpl = fetch){
  const response = await fetchImpl(TOKEN, { method:'POST',
    headers:{ 'content-type':'application/x-www-form-urlencoded' }, signal:AbortSignal.timeout(30_000), body:new URLSearchParams(body).toString() });
  const data = await response.json().catch(() => null);
  if(!response.ok){
    const code = typeof data?.error === 'string' ? data.error : data?.error?.code;
    throw new OAuthError(code || 'token-request-failed', data?.error?.message || data?.error?.description || `OpenAI rechazó el acceso (HTTP ${response.status}).`, response.status);
  }
  if(!data || typeof data !== 'object') throw new OAuthError('invalid-token-response', 'OpenAI devolvió una respuesta de token inválida.');
  return data;
}
export function exchange(args, fetchImpl){
  return postToken({ grant_type:'authorization_code', client_id:args.client_id, code:args.code,
    code_verifier:args.verifier, redirect_uri:args.redirect_uri, resource:RESOURCE }, fetchImpl);
}
export function refresh(record, fetchImpl){
  if(!record.refresh_token) throw new OAuthError('no-refresh-token', 'Esta sesión necesita un nuevo inicio de sesión.');
  return postToken({ grant_type:'refresh_token', client_id:record.client_id,
    refresh_token:record.refresh_token, resource:RESOURCE }, fetchImpl);
}
export async function revoke(record, fetchImpl = fetch){
  if(!record?.refresh_token) return;
  const metadata = await fetchImpl(AUTH + '/.well-known/openid-configuration', { signal:AbortSignal.timeout(30_000) });
  if(!metadata.ok) throw new OAuthError('revocation-failed', 'No pude confirmar la revocación remota.');
  const endpoint = (await metadata.json()).revocation_endpoint;
  const url = new URL(endpoint);
  if(url.origin !== AUTH) throw new OAuthError('revocation-failed', 'El endpoint de revocación no es de OpenAI.');
  const response = await fetchImpl(url.href, { method:'POST', signal:AbortSignal.timeout(30_000), headers:{ 'content-type':'application/x-www-form-urlencoded' },
    body:new URLSearchParams({ token:record.refresh_token, token_type_hint:'refresh_token', client_id:record.client_id }).toString() });
  if(!response.ok) throw new OAuthError('revocation-failed', 'No pude confirmar la revocación remota.', response.status);
}
export function tokenTiming(tokens, now = Date.now()){
  const lifetime = tokens?.expires_in === undefined ? 3600 : Number(tokens.expires_in);
  if(!tokens?.access_token || typeof tokens.access_token !== 'string' || !Number.isFinite(lifetime) || lifetime <= 0)
    throw new OAuthError('invalid-token-response', 'OpenAI no devolvió un token de acceso con duración válida.');
  return { saved_at:now, expires_in:lifetime, expires_at:now + lifetime * 1000 };
}
export function expiring(record, margin = 300_000, requestAt = Date.now()){
  return !record?.access_token || !Number.isFinite(record.expires_at) || record.expires_at - requestAt <= margin ||
    (Number.isFinite(record.saved_at) && (requestAt < record.saved_at || requestAt - record.saved_at >= 55 * 60_000));
}
function decode(jwt, part){
  const segments = String(jwt || '').split('.');
  if(segments.length !== 3) throw new OAuthError('bad-token', 'El token de identidad no es un JWT válido.');
  try { return JSON.parse(new TextDecoder().decode(fromB64u(segments[part]))); }
  catch { throw new OAuthError('bad-token', 'No pude leer el token de identidad.'); }
}
export function decodeClaims(jwt){ return decode(jwt, 1); }
export async function fetchJwks(fetchImpl = fetch){
  const response = await fetchImpl(JWKS, { signal:AbortSignal.timeout(30_000) });
  if(!response.ok) throw new OAuthError('jwks-failed', 'No pude obtener las llaves de OpenAI.', response.status);
  return response.json();
}
export async function verifyIdToken(jwt, opts, cryptoImpl = crypto){
  const header = decode(jwt, 0), claims = decodeClaims(jwt);
  const jwk = opts.jwks.keys?.find(key => key.kid === header.kid && key.kty === 'RSA');
  if(header.alg !== 'RS256' || !jwk) throw new OAuthError('bad-token', 'La llave de firma no es válida.');
  const key = await cryptoImpl.subtle.importKey('jwk', jwk, { name:'RSASSA-PKCS1-v1_5', hash:'SHA-256' }, false, ['verify']);
  const parts = jwt.split('.');
  if(!await cryptoImpl.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1])))
    throw new OAuthError('bad-token', 'La firma del token de identidad no es válida.');
  const now = (opts.now ?? Date.now()) / 1000, skew = opts.clockTolerance ?? 5;
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if(claims.iss !== opts.issuer || !audiences.includes(opts.audience) || typeof claims.sub !== 'string' || !claims.sub ||
    typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) ||
    claims.exp <= now - skew || claims.iat > now + skew || (claims.nbf !== undefined && claims.nbf > now + skew) ||
    (opts.nonce && claims.nonce !== opts.nonce)) throw new OAuthError('bad-token', 'La identidad, duración o nonce del token no coincide con este inicio de sesión.');
  return claims;
}
