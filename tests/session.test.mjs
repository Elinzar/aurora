import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../src/agent/sdk/session.js';
const time = 1_700_000_000_000;
const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
function fixture(fetchImpl, { failWrite = false } = {}){
  let stored = { client_id:'oaiapp_unit', access_token:'old', refresh_token:'refresh-old',
    saved_at:time-55*60_000, expires_at:time+5*60_000, usePlan:true, scope, sub:'subject' };
  let writes = 0;
  let failNextRead = false;
  const bridge = async (name, args) => {
    if(name === 'token_get'){ if(failNextRead){failNextRead=false;return {ok:false,reason:'read-failed'};} return { ok:true, auth:structuredClone(stored) }; }
    if(name === 'token_put'){
      writes++;
      if(failWrite && writes === 1) return { ok:false, reason:'write-failed' };
      stored = structuredClone(args.auth); return { ok:true };
    }
    if(name === 'token_clear'){ stored=null; return {ok:true}; }
    return { ok:true };
  };
  return { manager:createSession({ bridge, fetchImpl, now:() => time }), stored:() => stored, writes:() => writes, clear:()=>bridge('token_clear'), failNextRead:()=>{failNextRead=true;} };
}
test('concurrent requests rotate once and persist the replacement', async () => {
  let calls = 0;
  const f = fixture(async () => {
    calls++; await new Promise(resolve => setTimeout(resolve, 5));
    return Response.json({ access_token:'new', refresh_token:'refresh-new', expires_in:3600, scope });
  });
  const results = await Promise.all([f.manager.live(), f.manager.live(), f.manager.live()]);
  assert.equal(calls, 1); assert.ok(results.every(r => r.access_token === 'new'));
  assert.equal(f.stored().refresh_token, 'refresh-new'); assert.equal(f.stored().saved_at, time);
});
test('a failed write is retried without reusing the consumed refresh token', async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; return Response.json({ access_token:'new', refresh_token:'rotated', expires_in:3600 }); }, { failWrite:true });
  assert.equal(await f.manager.live(), null);
  assert.equal((await f.manager.live()).access_token, 'new');
  assert.equal(calls, 1); assert.equal(f.writes(), 2); assert.equal(f.stored().refresh_token, 'rotated');
});
test('reload does not resurrect an unsaved rotation after another owner clears durable auth',async()=>{
  let calls=0;
  const f=fixture(async()=>{calls++;return Response.json({access_token:'new',refresh_token:'rotated',expires_in:3600});},{failWrite:true});
  assert.equal(await f.manager.live(),null);
  assert.equal(f.manager.current().refresh_token,'rotated');
  await f.clear();
  await f.manager.reload();
  assert.equal(f.manager.current(),null);
  assert.equal(f.stored(),null);
  assert.equal(calls,1);
});
test('a transient durable read failure preserves an unsaved rotation for a later write retry',async()=>{
  let calls=0;
  const f=fixture(async()=>{calls++;return Response.json({access_token:'new',refresh_token:'rotated',expires_in:3600});},{failWrite:true});
  assert.equal(await f.manager.live(),null);
  f.failNextRead();
  await assert.rejects(f.manager.reload());
  assert.equal(f.manager.current().refresh_token,'rotated');
  assert.equal(f.stored().refresh_token,'refresh-old');
  assert.equal(f.writes(),1);
  await f.manager.reload();
  assert.equal(f.manager.current().refresh_token,'rotated');
  assert.equal(f.stored().refresh_token,'rotated');
  assert.equal(f.writes(),2);
  assert.equal(calls,1);
});
test('transient failures preserve credentials and can be retried', async () => {
  let failed = true;
  const f = fixture(async () => failed ? Response.json({ error:{ code:'temporarily_unavailable' } }, { status:503 }) :
    Response.json({ access_token:'new', refresh_token:'rotated', expires_in:3600 }));
  assert.equal(await f.manager.live(), null); assert.equal(f.manager.current().refresh_token, 'refresh-old');
  failed = false; assert.equal((await f.manager.live()).access_token, 'new');
});
test('terminal failures clear credentials but preserve registration and identity', async () => {
  const f = fixture(async () => Response.json({ error:'invalid_grant' }, { status:400 }));
  assert.equal(await f.manager.live(), null); assert.equal(f.stored().client_id, 'oaiapp_unit');
  assert.equal(f.stored().sub, 'subject'); assert.equal(f.stored().access_token, undefined); assert.equal(f.stored().refresh_token, undefined);
});
test('invalid_client does not erase a potentially recoverable registration', async () => {
  const f = fixture(async () => Response.json({ error:'invalid_client' }, { status:400 }));
  assert.equal(await f.manager.live(), null); assert.equal(f.stored().refresh_token, 'refresh-old'); assert.equal(f.writes(), 0);
});
test('revocation uses discovery, form encoding and the retained issued client', async () => {
  const requests = [];
  const f = fixture(async (url, init) => {
    requests.push({ url, init });
    if(url.endsWith('openid-configuration')) return Response.json({ revocation_endpoint:'https://auth.openai.com/revoke' });
    return new Response(null, { status:200 });
  });
  const result = await f.manager.logout();
  assert.equal(result.ok, true);
  const body = new URLSearchParams(requests[1].init.body);
  assert.equal(body.get('client_id'), 'oaiapp_unit'); assert.equal(body.get('token'), 'refresh-old');
  assert.equal(f.stored().access_token, undefined); assert.equal(f.stored().client_id, 'oaiapp_unit');
});
test('unconfirmed remote revocation is reported and local credentials are cleared', async () => {
  const f = fixture(async () => { throw new Error('offline'); });
  const result = await f.manager.logout();
  assert.match(result.note, /revocación remota/); assert.equal(f.stored().refresh_token, undefined);
});
