/** OAuth HTTPS lives in Deno: signing-key endpoints need not support CORS. */
const ENDPOINTS = new Map([
  ['https://auth.openai.com/api/accounts/oauth/token', 'POST'],
  ['https://auth.openai.com/.well-known/jwks.json', 'GET'],
  ['https://auth.openai.com/.well-known/openid-configuration', 'GET'],
  ['https://auth.openai.com/api/accounts/oauth/revoke', 'POST'],
]);
export async function oauthRequest(args, fetchImpl = fetch){
  const url = String(args?.url || ''), method = String(args?.method || 'GET').toUpperCase();
  if(ENDPOINTS.get(url) !== method) return { ok:false, reason:'oauth-endpoint-denied' };
  const path = new URL(url).pathname;
  console.error('[oauth network] ' + method + ' ' + path + ' start');
  try {
    const response = await fetchImpl(url, { method, redirect:'error', signal:AbortSignal.timeout(30_000),
      headers:method === 'POST' ? { 'content-type':'application/x-www-form-urlencoded' } : {},
      body:method === 'POST' ? String(args?.body || '') : undefined });
    const text = await response.text();
    console.error('[oauth network] ' + path + ' HTTP ' + response.status);
    return { ok:true, status:response.status, text, contentType:response.headers.get('content-type') || 'application/json' };
  } catch (error){
    const name = error instanceof Error ? error.name : 'Error';
    console.error('[oauth network] ' + path + ' failed (' + name + ')');
    return { ok:false, reason:'oauth-network-failed', reason_es:'Falló la conexión con OpenAI en ' + path + ' (' + name + ').' };
  }
}
