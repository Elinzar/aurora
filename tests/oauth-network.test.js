import { oauthRequest } from '../host/lib/oauth-network.js';
const assert = (condition) => { if(!condition) throw new Error('Assertion failed'); };
Deno.test('native OAuth transport restricts endpoints, verbs and redirects', async () => {
  let calls = 0;
  const fake = async (url, init) => {
    calls++;
    assert(url === 'https://auth.openai.com/.well-known/jwks.json');
    assert(init.redirect === 'error');
    assert(init.signal instanceof AbortSignal);
    return Response.json({ keys:[] });
  };
  for(const args of [{ url:'https://example.com' }, { url:'https://auth.openai.com/.well-known/jwks.json', method:'POST' }, { url:'https://auth.openai.com/.well-known/jwks.json?redirect=evil' }]) {
    assert(!(await oauthRequest(args, fake)).ok);
  }
  const result = await oauthRequest({ url:'https://auth.openai.com/.well-known/jwks.json' }, fake);
  assert(result.ok && result.status === 200 && JSON.parse(result.text).keys.length === 0);
  assert(calls === 1);
});
Deno.test('native network failure is surfaced without logging request secrets', async () => {
  const result = await oauthRequest({ url:'https://auth.openai.com/api/accounts/oauth/token', method:'POST', body:'code=secret' }, () => { throw new TypeError('request secret'); });
  assert(!result.ok && result.reason_es.includes('TypeError') && !result.reason_es.includes('secret'));
});
