import { createSession } from '../../src/agent/sdk/session.js';
import { oauthRequest } from './oauth-network.js';
let session;
/** One native lifecycle owner, shared by every window and inference request. */
export function chatgptSession(bridge, fetchImpl){
  if(!session) session = createSession({ bridge, fetchImpl:fetchImpl || (async (url, init = {}) => {
    const result = await oauthRequest({ url, method:init.method || 'GET', body:init.body || '' });
    if(!result.ok) throw new Error(result.reason_es || result.reason);
    return new Response(result.text, { status:result.status, headers:{ 'content-type':result.contentType || 'application/json' } });
  }), onEvent:event => console.error('[oauth session] ' + event.stage + ' ' + (event.ok ? 'ok' : 'failed: ' + event.code)) });
  return session;
}
/** Never expose access, refresh or identity tokens to the webview. */
export function publicSession(record){
  if(!record) return null;
  return { authenticated:!!record.access_token, account:record.account, usePlan:!!record.usePlan,
    scope:record.scope, saved_at:record.saved_at, expires_at:record.expires_at };
}
