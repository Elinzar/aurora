import { armLoopback, awaitCallback, authPath, clearAuth, hostId, readAuth, stopLoopback, writeAuth } from '../host/lib/auth.js';
const assert = (condition, message = 'Assertion failed') => { if(!condition) throw new Error(message); };
Deno.test('credential generations, callback validation, cancellation, and port fallback', async () => {
  const dir = await Deno.makeTempDir({ prefix:'aurora-auth-test-' });
  const oldConfig = Deno.env.get('XDG_CONFIG_HOME'), oldPath = Deno.env.get('PATH');
  Deno.env.set('XDG_CONFIG_HOME', dir);
  Deno.env.set('PATH', dir + ':' + oldPath);
  Deno.env.set('AV_TEST_CREDENTIALS', dir);
  await Deno.writeTextFile(dir + '/secret-tool', `#!/bin/sh
for arg do key="$arg"; done
[ "$AV_TEST_FAIL" = 1 ] && exit 1
case "$1" in
 store) cat > "$AV_TEST_CREDENTIALS/$key" ;;
 lookup) cat "$AV_TEST_CREDENTIALS/$key" 2>/dev/null ;;
 clear) rm -f "$AV_TEST_CREDENTIALS/$key" ;;
esac
`, { mode:0o700 });
  let occupied;
  try {
    const host = await hostId(); assert(host === await hostId(), 'Host identity must survive restart');
    const first = { client_id:'oaiapp_test', host_id:host, sub:'user', access_token:'secret-access', refresh_token:'secret-refresh', id_token:'secret-id', saved_at:1, expires_at:2 };
    assert(!(await writeAuth(first)).fellBack);
    const disk = JSON.parse(await Deno.readTextFile(authPath()));
    assert(!disk.access_token && !disk.refresh_token && !disk.id_token, 'Credentials must stay out of the metadata file');
    assert(disk.credential_blob?.version === 1 && disk.credential_blob.salt && disk.credential_blob.nonce, 'Persisted credentials must use a salted encrypted envelope');
    assert((await readAuth()).access_token === first.access_token);
    assert(((await Deno.stat(authPath())).mode & 0o777) === 0o600);
    await writeAuth({ ...first, access_token:'next', refresh_token:'next-refresh' });
    assert((await readAuth()).refresh_token === 'next-refresh');
    assert(!disk.credential_key, 'New storage must not keep a plaintext credential-store reference');
    await Deno.writeTextFile(authPath(), '{ interrupted write');
    assert((await readAuth()).access_token === first.access_token, 'A damaged current file must recover the last durable encrypted generation');
    assert((await Deno.readTextFile(authPath())).includes('credential_blob'), 'The recovered generation must be restored atomically');

    const legacy = { client_id:first.client_id, host_id:host, access_token:'legacy-access', refresh_token:'legacy-refresh' };
    await Deno.writeTextFile(authPath(), JSON.stringify(legacy));
    assert((await readAuth()).refresh_token === legacy.refresh_token, 'Legacy plaintext credentials must migrate');
    const migrated = JSON.parse(await Deno.readTextFile(authPath()));
    assert(!migrated.access_token && migrated.credential_blob, 'Migration must remove plaintext tokens from disk');

    Deno.env.set('AV_TEST_FAIL', '1');
    const memory = await writeAuth({ ...first, access_token:'memory-access', refresh_token:'memory-refresh' });
    assert(memory.fellBack && memory.memoryOnly, 'Unavailable OS storage must be reported as memory-only');
    const memoryDisk = JSON.parse(await Deno.readTextFile(authPath()));
    assert(!memoryDisk.access_token && !memoryDisk.refresh_token && memoryDisk.credential_blob, 'Refresh fallback must preserve the last durable encrypted generation');
    assert(!(await Deno.readTextFile(authPath())).includes('memory-access'), 'Memory-only credentials must not reach disk');
    assert((await readAuth()).access_token === 'memory-access', 'Memory-only credentials must remain usable in the current process');
    Deno.env.delete('AV_TEST_FAIL');
    await writeAuth({ client_id:first.client_id, host_id:host, sub:'user' });
    assert(!(await readAuth()).access_token, 'Sign-out metadata must not rehydrate old tokens');
    await clearAuth(); assert(await readAuth() === null);

    try { occupied = Deno.serve({ hostname:'127.0.0.1', port:1455, onListen:() => {} }, () => new Response('occupied')); }
    catch (error){ if(!(error instanceof Deno.errors.AddrInUse)) throw error; }
    const listener = await armLoopback('expected-state');
    assert(new URL(listener.uri).port !== '1455', 'Busy default port must select another port');
    const wrong = await fetch(listener.uri + '?state=wrong&code=bad'); await wrong.text(); assert(wrong.status === 400);
    const missing = await fetch(listener.uri + '?state=expected-state'); await missing.text(); assert(missing.status === 400);
    const waiting = awaitCallback('expected-state', 5000);
    const reply = await fetch(listener.uri + '?state=expected-state&code=valid&client_id=oaiapp_new'); await reply.text();
    const callback = await waiting;
    assert(callback.code === 'valid' && callback.client_id === 'oaiapp_new');
    await armLoopback('cancel-state');
    const cancelled = awaitCallback('cancel-state', 5000);
    await stopLoopback('cancel-state'); assert(await cancelled === null);
  } finally {
    await stopLoopback(); await occupied?.shutdown();
    if(oldConfig === undefined) Deno.env.delete('XDG_CONFIG_HOME'); else Deno.env.set('XDG_CONFIG_HOME', oldConfig);
    if(oldPath !== undefined) Deno.env.set('PATH', oldPath);
    Deno.env.delete('AV_TEST_CREDENTIALS');
    Deno.env.delete('AV_TEST_FAIL');
    await Deno.remove(dir, { recursive:true });
  }
});
