import { publicSession } from '../host/lib/chatgpt-session.js';
import { invoke } from '../host/bindings.js';
const assert = value => { if(!value) throw new Error('Assertion failed'); };
Deno.test('webview status excludes all credentials and registration hints', () => {
  const result = publicSession({ client_id:'oaiapp_test', id_token:'secret-id', access_token:'secret-access', refresh_token:'secret-refresh', host_id:'private-host', sub:'private-sub', account:{ email:'test@example.com' }, usePlan:true, saved_at:1, expires_at:2, scope:'openid' });
  assert(result.authenticated && result.account.email === 'test@example.com');
  assert(!JSON.stringify(result).includes('secret'));
  for(const key of ['client_id','id_token','access_token','refresh_token','host_id','sub']) assert(!Object.hasOwn(result, key));
});
Deno.test('webview cannot call internal token or OAuth transport operations', async () => {
  for(const name of ['token_get', 'token_put', 'oauth_request', 'oauth_arm', 'oauth_open', 'host_id']) assert(!(await invoke(name, {})).ok);
});
