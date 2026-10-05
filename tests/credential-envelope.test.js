import { decryptCredentials, encryptCredentials } from '../shared/credential-envelope.js';
import { unb64 } from '../shared/bytes.js';

const assert = (condition, message = 'Assertion failed') => { if(!condition) throw new Error(message); };

Deno.test('credential envelopes use fresh salt and nonce and authenticate ciphertext and account', async () => {
  const master = crypto.getRandomValues(new Uint8Array(32));
  const value = JSON.stringify({ client_id:'oaiapp_envelope-test', refresh_token:'synthetic-refresh-token' });
  const first = await encryptCredentials('oaiapp_envelope-test', value, master);
  const second = await encryptCredentials('oaiapp_envelope-test', value, master);
  assert(unb64(first.salt).length === 32 && unb64(first.nonce).length === 12, 'Envelope must carry a 32-byte salt and 12-byte nonce');
  assert(first.salt !== second.salt && first.nonce !== second.nonce && first.data !== second.data, 'Each write must use independent randomness');
  assert(await decryptCredentials('oaiapp_envelope-test', first, master) === value);

  const changed = { ...first, data:first.data.slice(0, -4) + 'AAAA' };
  await assertRejects(() => decryptCredentials('oaiapp_envelope-test', changed, master));
  await assertRejects(() => decryptCredentials('oaiapp_other-account', first, master));
  await assertRejects(() => decryptCredentials('oaiapp_envelope-test', first, crypto.getRandomValues(new Uint8Array(32))));
});

async function assertRejects(action){
  let rejected = false;
  try { await action(); } catch { rejected = true; }
  assert(rejected, 'Tampered or mismatched credentials must be rejected');
}
