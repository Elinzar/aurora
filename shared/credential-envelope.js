import { b64, unb64, randomBytes } from './bytes.js';
const encoder = new TextEncoder();
async function derive(master, salt, client){
  if(!(master instanceof Uint8Array) || master.length !== 32) throw new Error('Clave de credenciales inválida.');
  if(typeof client !== 'string' || !client) throw new Error('Cuenta de credenciales inválida.');
  // Copy into a plain ArrayBuffer-backed view: Deno's DOM typings intentionally
  // reject BufferSource values that could be backed by SharedArrayBuffer.
  const material = await crypto.subtle.importKey('raw', new Uint8Array(master), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name:'HKDF', hash:'SHA-256', salt, info:encoder.encode('Aurora credentials v1 ' + client) }, material, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}
export async function encryptCredentials(client, text, master){
  if(typeof text !== 'string') throw new Error('Credenciales inválidas.');
  const salt = randomBytes(32), nonce = randomBytes(12);
  const key = await derive(master, salt, client);
  const data = await crypto.subtle.encrypt({ name:'AES-GCM', iv:nonce, additionalData:encoder.encode(client) }, key, encoder.encode(text));
  return { version:1, salt:b64(salt), nonce:b64(nonce), data:b64(new Uint8Array(data)) };
}
export async function decryptCredentials(client, envelope, master){
  if(envelope?.version !== 1) throw new Error('Formato de credenciales desconocido.');
  let salt, nonce, data;
  try { salt = unb64(envelope.salt); nonce = unb64(envelope.nonce); data = unb64(envelope.data); }
  catch { throw new Error('Credenciales dañadas.'); }
  if(salt.length !== 32 || nonce.length !== 12) throw new Error('Credenciales dañadas.');
  const key = await derive(master, salt, client);
  try {
    const plaintext = await crypto.subtle.decrypt({ name:'AES-GCM', iv:nonce, additionalData:encoder.encode(client) }, key, data);
    return new TextDecoder('utf-8', { fatal:true }).decode(plaintext);
  } catch { throw new Error('Las credenciales no se pudieron autenticar.'); }
}
