import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expiring, tokenTiming, refresh, RESOURCE } from '../src/agent/sdk/oauth.js';

test('renews at 55 minutes, including after restart and for legacy records', () => {
  const saved = 1_700_000_000_000;
  const rec = { access_token: 'access', ...tokenTiming({ access_token:'access', expires_in:3600 }, saved) };
  assert.equal(expiring(rec, undefined, saved + 55 * 60_000 - 1), false);
  assert.equal(expiring(JSON.parse(JSON.stringify(rec)), undefined, saved + 55 * 60_000), true);
  const legacy = { ...rec }; delete legacy.saved_at;
  assert.equal(expiring(legacy, undefined, saved + 55 * 60_000), true);
  assert.equal(expiring(rec, undefined, saved - 1), true);
});

test('shorter reported lifetimes and invalid credentials are respected', () => {
  const rec = { access_token:'access', ...tokenTiming({ access_token:'access', expires_in:600 }, 1000) };
  assert.equal(expiring(rec, undefined, 301000), true);
  assert.throws(() => tokenTiming({ access_token:'access', expires_in:0 }));
  assert.throws(() => tokenTiming({ expires_in:3600 }));
  assert.equal(expiring({ access_token:'access', expires_at:NaN }), true);
});

test('refresh uses issued client, resource, and returns replacement credentials', async () => {
  const replacement = { access_token:'new-access', refresh_token:'new-refresh', expires_in:3600 };
  const result = await refresh({ client_id:'oaiapp_test', refresh_token:'old-refresh' }, async (url, init) => {
    assert.equal(url, 'https://auth.openai.com/api/accounts/oauth/token');
    const body = new URLSearchParams(init.body);
    assert.equal(body.get('client_id'), 'oaiapp_test');
    assert.equal(body.get('resource'), RESOURCE);
    assert.equal(body.get('grant_type'), 'refresh_token');
    assert.equal(body.get('refresh_token'), 'old-refresh');
    assert.equal(body.has('scope'), false);
    return Response.json(replacement);
  });
  assert.deepEqual(result, replacement);
});

test('terminal refresh error codes survive for recovery decisions', async () => {
  await assert.rejects(refresh({ client_id:'oaiapp_test', refresh_token:'old' }, async () =>
    Response.json({ error:'invalid_grant' }, { status:400 })), err => err.code === 'invalid_grant' && err.status === 400);
});
