import { createSession } from '../../src/agent/sdk/session.js';
import { oauthRequest } from './oauth-network.js';
import { configDir as nativeConfigDir } from './auth.js';
import { withSessionLock } from './session-lock.js';
let session;
/** Create a session whose refresh and credential mutations are coordinated
 * with other native host processes sharing the same config directory. */
export function createLockedSession(bridge, fetchImpl, configDir=nativeConfigDir()){
  const inner=createSession({ bridge, fetchImpl:fetchImpl || (async (url, init = {}) => {
    const result = await oauthRequest({ url, method:init.method || 'GET', body:init.body || '' });
    if(!result.ok) throw new Error(result.reason_es || result.reason);
    return new Response(result.text, { status:result.status, headers:{ 'content-type':result.contentType || 'application/json' } });
  }), onEvent:event => console.error('[oauth session] ' + event.stage + ' ' + (event.ok ? 'ok' : 'failed: ' + event.code)) });
  const locked=fn=>withSessionLock(configDir,async()=>{await inner.reload();return fn();});
  let liveFlight=null;
  const live=()=>{
    if(liveFlight) return liveFlight;
    liveFlight=locked(()=>inner.live()).finally(()=>{ liveFlight=null; });
    return liveFlight;
  };
  return {
    ...inner,
    live,
    logout:()=>locked(()=>inner.logout()),
    plan:on=>on?inner.plan(true):locked(()=>inner.plan(false))
  };
}
/** One native lifecycle owner, shared by every window and inference request. */
export function chatgptSession(bridge, fetchImpl){
  if(!session) session = createLockedSession(bridge,fetchImpl);
  return session;
}
/** Never expose access, refresh or identity tokens to the webview. */
export function publicSession(record){
  if(!record) return null;
  return { authenticated:!!record.access_token, account:record.account, usePlan:!!record.usePlan,
    scope:record.scope, saved_at:record.saved_at, expires_at:record.expires_at };
}
