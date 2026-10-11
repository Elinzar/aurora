import { encryptCredentials, decryptCredentials } from '../../shared/credential-envelope.js';
import { b64, unb64, randomBytes } from '../../shared/bytes.js';
import { openUrl } from './open-url.js';
import { configDir } from './config-dir.js';
import { callbackResponse } from './oauth-page.js';
import { platform, secretGet, secretPut, secretDelete } from './keystore.js';

export const NAME = 'Aurora Agente Personal Financiero';
export const REDIRECT_HOST = '127.0.0.1';
export const REDIRECT_PORT = 1455;
export const REDIRECT_PATH = '/auth/callback';
export const REDIRECT_URI = `http://${REDIRECT_HOST}:${REDIRECT_PORT}${REDIRECT_PATH}`;
const TOKEN_FIELDS = ['access_token', 'refresh_token', 'id_token'];
let writes = Promise.resolve();
let volatileCredentials = null;
const ENCRYPTION_KEY = 'chatgpt.encryption-key';
/* The path has one owner, `config-dir.js`, so the credential store can find
   this directory without importing this module, which imports the store. */
export { configDir };
export function authPath(){ return configDir() + '/auth.json'; }

/* ------------------------------------------------------- attempt log ---
   What the app asked OpenAI for, and how far the sign-in got.

   This exists because the two failures that are impossible to tell apart
   from the outside — the browser never opened, and OpenAI refused — both
   end as "no volvió nada". The person can send this file; support can read
   the scopes and the stage without it. It carries no token of any kind:
   the authorization URL is never written, because a returning sign-in puts
   `id_token_hint` in it. */
export function attemptPath(){ return configDir() + '/oauth-attempt.log'; }
/** @param {{stage?: string, scope?: string, registration?: boolean, redirect_uri?: string, state?: string, code?: string}} entry */
export async function noteAttempt(entry){
  try {
    await directory();
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n';
    await Deno.writeTextFile(attemptPath(), line, { append:true, create:true, mode:0o600 });
  } catch { /* a sign-in must not fail because a note could not be written */ }
}
async function directory(){ await Deno.mkdir(configDir(), { recursive:true, mode:0o700 }); }
async function atomic(path, value){
  await directory();
  const tmp = path + '.' + crypto.randomUUID() + '.tmp';
  try {
    const file = await Deno.open(tmp, { createNew:true, write:true, mode:0o600 });
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(value, null, 2));
      let offset = 0; while(offset < bytes.length) offset += await file.write(bytes.subarray(offset));
      await file.sync();
    } finally { file.close(); }
    await Deno.rename(tmp, path);
    // Persist the directory entry too where the platform supports it. Windows
    // does not expose directory fsync through Deno, so the encrypted backup
    // remains the recovery path there.
    try {
      const slash = path.lastIndexOf('/');
      const dir = await Deno.open(slash < 0 ? '.' : path.slice(0, slash), { read:true });
      try { await dir.sync(); } finally { dir.close(); }
    } catch { /* unsupported on Windows and some filesystems */ }
  } finally { try { await Deno.remove(tmp); } catch { /* renamed already */ } }
}
async function readFile(){
  try { return JSON.parse(await Deno.readTextFile(authPath())); }
  catch (error){ if(error instanceof Deno.errors.NotFound) return null; throw error; }
}
async function readDurableFile(){
  let current;
  try { current = await readFile(); }
  catch (error){
    if(!(error instanceof SyntaxError)) throw error;
  }
  if(current?.cleared === true) return current;
  if(current && typeof current === 'object' && current.client_id?.startsWith('oaiapp_')) return current;
  let previous;
  try { previous = JSON.parse(await Deno.readTextFile(authPath() + '.previous')); }
  catch (error){
    if(error instanceof Deno.errors.NotFound || error instanceof SyntaxError) return null;
    throw error;
  }
  if(!previous?.client_id?.startsWith('oaiapp_') || !previous.credential_blob) return null;
  // The main file can disappear or be torn by a machine crash after a rename.
  // Restore the last complete encrypted generation before returning it.
  await atomic(authPath(), previous);
  return previous;
}
export async function hostId(){
  await directory();
  const path = configDir() + '/host-id';
  let existing = '';
  try { existing = (await Deno.readTextFile(path)).trim(); } catch (error){ if(!(error instanceof Deno.errors.NotFound)) throw error; }
  const uuid = existing.replace(/^urn:uuid:/, '');
  if(uuid && /^[a-f0-9-]{36}$/i.test(uuid)){
    const id = 'urn:uuid:' + uuid;
    if(id !== existing) await Deno.writeTextFile(path, id, { mode:0o600 });
    return id;
  }
  const id = 'urn:uuid:' + crypto.randomUUID();
  await Deno.writeTextFile(path, id, { mode:0o600 });
  return id;
}
export async function readAuth(){
  await writes;
  let value = await readDurableFile();
  if(!value?.client_id?.startsWith('oaiapp_')) return null;
  if(value.credential_blob){
    const master = await secretGet(ENCRYPTION_KEY);
    if(master){
      let credentials;
      try {
        credentials = JSON.parse(await decryptCredentials(value.client_id, value.credential_blob, unb64(master)));
        if(credentials?.client_id !== value.client_id) throw new Error('Las credenciales no corresponden a esta cuenta.');
      } catch (error){
        let previous;
        try { previous = JSON.parse(await Deno.readTextFile(authPath() + '.previous')); } catch { /* no recoverable generation */ }
        if(!previous?.client_id?.startsWith('oaiapp_') || !previous.credential_blob) throw error;
        credentials = JSON.parse(await decryptCredentials(previous.client_id, previous.credential_blob, unb64(master)));
        if(credentials?.client_id !== previous.client_id) throw new Error('Las credenciales no corresponden a esta cuenta.');
        await atomic(authPath(), previous);
        value = previous;
      }
      Object.assign(value, credentials);
    }
  } else if(value.credential_key){
    const raw = await secretGet(value.credential_key);
    if(raw){
      /* A damaged store is reported as a damaged store. Parsing it raw would
         surface a SyntaxError from inside the credential path. */
      let credentials;
      try { credentials = JSON.parse(raw); }
      catch { throw new Error('Las credenciales guardadas están dañadas y no se pueden usar.'); }
      if(credentials.client_id !== value.client_id) throw new Error('Las credenciales no corresponden a esta cuenta.');
      for(const field of TOKEN_FIELDS) if(credentials[field]) value[field] = credentials[field];
    }
  } else if(!value.storage_version){
    // Migrate the previous storage only when its registration is present.
    for(const [field, key] of [['access_token','auth-access'], ['refresh_token','auth-refresh'], ['id_token','auth-id']])
      if(!value[field]) value[field] = await secretGet(key) || undefined;
  }
  delete value.openrouter_key;
  if(!value.credential_key && volatileCredentials?.client_id === value.client_id) Object.assign(value, volatileCredentials);
  if(TOKEN_FIELDS.some(field => value[field]) && value.storage_version !== 4){
    await writeAuth(value); // migrate older plaintext records into the OS store or memory
  }
  return value;
}
export function writeAuth(record){
  const run = writes.catch(() => {}).then(async () => {
    if(!record?.client_id?.startsWith('oaiapp_')) throw new Error('La sesión no tiene un cliente emitido por OpenAI.');
    const previous = await readDurableFile();
    const value = { ...record, storage_version:4 };
    delete value.credential_key; delete value.credential_blob; delete value.openrouter_key;
    const credentials = { client_id:value.client_id };
    let hasTokens = false;
    for(const field of TOKEN_FIELDS) if(value[field]){ credentials[field] = value[field]; hasTokens = true; }
    let fellBack = false;
    if(hasTokens){
      let master = await secretGet(ENCRYPTION_KEY);
      if(master && unb64(master).length !== 32) master = null;
      if(!master){
        const fresh = b64(randomBytes(32));
        const result = await secretPut(ENCRYPTION_KEY, fresh);
        if(result.stored && await secretGet(ENCRYPTION_KEY) === fresh) master = fresh;
      }
      if(master){
        value.credential_blob = await encryptCredentials(value.client_id, JSON.stringify(credentials), unb64(master));
      } else {
        fellBack = true;
        volatileCredentials = credentials;
      }
      for(const field of TOKEN_FIELDS) delete value[field];
      value.credential_storage = fellBack ? 'memory' : 'encrypted';
    }
    // If the OS store has gone away during a refresh, keep the last durable
    // encrypted record. The new generation remains usable in memory, while a
    // crash can still restart from the older refresh token on disk.
    const preserveDurable = fellBack && !!(previous?.credential_blob || previous?.credential_key);
    try {
      if(!preserveDurable){
        // Keep one previous encrypted generation until the new file is durable.
        if(previous?.credential_blob) await atomic(authPath() + '.previous', previous);
        await atomic(authPath(), value);
      }
    }
    catch (error){
      throw error;
    }
    if(!preserveDurable && previous?.credential_key) await secretDelete(previous.credential_key);
    if(!fellBack) volatileCredentials = null;
    return { fellBack, memoryOnly:fellBack };
  });
  writes = run.then(() => {}, () => {});
  return run;
}
export async function clearAuth(){
  const run = writes.catch(() => {}).then(async () => {
    volatileCredentials = null;
    const previous = await readFile();
    // A durable tombstone prevents startup recovery from resurrecting a
    // session while sign-out removes the encrypted backup and current file.
    await atomic(authPath(), { storage_version:4, cleared:true });
    if(previous?.credential_key) await secretDelete(previous.credential_key);
    try { await Deno.remove(authPath() + '.previous'); } catch { /* no backup */ }
    try { await Deno.remove(authPath()); } catch (error){ if(!(error instanceof Deno.errors.NotFound)) throw error; }
  });
  writes = run.then(() => {}, () => {});
  return run;
}
export async function storageReport(){
  const value = await readDurableFile();
  return { keystore:!!(value?.credential_blob || value?.credential_key), memoryOnly:!!volatileCredentials, encrypted:!!value?.credential_blob, os:platform() };
}

let pending = null;
/* La vuelta se dibuja: es la última pantalla del inicio de sesión y la única
   que la persona ve fuera de la app. El documento vive en `oauth-page.js`
   porque no comparte nada con el host: otro origen, sin hoja de estilos y sin
   red. */
function page(kind, status = 200){
  return callbackResponse(kind, status);
}
export async function stopLoopback(state){
  const active = pending;
  if(!active || (state && active.state !== state)) return;
  pending = null;
  clearTimeout(active.timer);
  active.settle(null);
  await active.server.shutdown();
}
export async function armLoopback(state){
  if(!state) throw new Error('Falta el state de este inicio de sesión.');
  if(pending) throw new Error('Ya hay un inicio de sesión esperando respuesta.');
  let settle = (_result) => {};
  const arrived = new Promise(resolve => { settle = resolve; });
  let done = false;
  const handle = request => {
    let url;
    try { url = new URL(request.url); }
    catch { return page('invalid', 400); }
    if(url.pathname !== REDIRECT_PATH) return page('foreign', 404);
    if(request.method !== 'GET') return page('method', 405);
    if(url.searchParams.get('state') !== state) return page('mismatch', 400);
    if(done) return page('reused', 400);
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    if(!error && !code) return page('incomplete', 400);
    done = true;
    settle({ code:code || '', state, denied:error || undefined, client_id:url.searchParams.get('client_id') || undefined });
    /* La negativa de OpenAI viaja con su propio código (`access_denied` es el
       caso normal), así que la página puede decir cuál fue en vez de un
       "no se completó" que sirve para todo y no explica nada. */
    if(error) return error === 'access_denied' ? page('denied', 200) : callbackResponse('provider', 200, error);
    return page('ok');
  };
  let server;
  try { server = Deno.serve({ hostname:REDIRECT_HOST, port:REDIRECT_PORT, onListen:() => {} }, handle); }
  catch (error){
    if(!(error instanceof Deno.errors.AddrInUse)) throw error;
    server = Deno.serve({ hostname:REDIRECT_HOST, port:0, onListen:() => {} }, handle);
  }
  const uri = `http://${REDIRECT_HOST}:${server.addr.port}${REDIRECT_PATH}`;
  pending = { state, server, arrived, settle, uri, timer:setTimeout(() => { void stopLoopback(state); }, 600_000) };
  return { ok:true, armed:true, uri };
}
export async function awaitCallback(state, timeoutMs = 180_000){
  const active = pending;
  if(!active || active.state !== state) throw new Error('No hay un inicio de sesión pendiente con ese state.');
  const timer = setTimeout(() => active.settle(null), timeoutMs);
  try { return await active.arrived; }
  finally { clearTimeout(timer); await stopLoopback(state); }
}
/* Open the authorization page in the system browser.

   Only OpenAI's authorization endpoint is accepted here: this function hands
   a URL to somebody else's desktop, and an unrestricted one would open
   anything. The command chain itself belongs to `open-url.js`. */
export async function openExternal(url){
  let target;
  try { target = new URL(url); }
  catch { throw new Error('La dirección de autorización no es válida.'); }
  if(target.origin !== 'https://auth.openai.com' || target.pathname !== '/api/accounts/authorize') throw new Error('La dirección de autorización no es válida.');
  return openUrl(url);
}
