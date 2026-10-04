/*
 * PERSISTENCE
 * ================================================================
 * The one place personal data is written.
 *
 * Four records, and every one of them is somebody's money:
 *
 *   extract   four thousand movements: descriptions, merchants, accounts
 *   thread    the conversation, where the agent repeated all of it back
 *   extracts  the history of what has been loaded
 *   maps      the column mappings, learned from your bank
 *
 * All four were going into `localStorage` as plain JSON. That is readable by
 * any script on the origin, it survives "clear cookies" by design, and it is
 * dumped in cleartext by anything that asks the browser for its storage.
 *
 * There are two honest ways to seal a record here, and this module picks
 * between them by asking what is actually behind the page — not by assuming:
 *
 *   · WITH A HOST. The key lives in the OS credential store (Keychain,
 *     Credential Manager, Secret Service) inside the host process. The page
 *     sends the plaintext over the loopback bridge and the host writes a
 *     sealed file at 0600. The key never crosses into the page, so a script
 *     injection here cannot read it.
 *
 *   · WITHOUT A HOST. There is no credential store in a browser, so this
 *     generates a non-extractable AES-GCM key and parks it in IndexedDB.
 *     "Non-extractable" is the operative word: JavaScript cannot read the
 *     key bytes back out, so neither can an extension or an injected script.
 *     It is scoped to the browser profile — clearing site data destroys it,
 *     and then the records are unreadable, which is the correct outcome.
 *
 * What this does NOT do is pretend. `vaultStatus()` reports which of the two
 * is in effect, and if the host has no keystore to put its key in, the host
 * refuses to write and says why. The settings dialog shows that sentence, so
 * the app never claims a protection it does not have.
 *
 * The envelope itself is `shared/seal.js`, imported unchanged by both sides —
 * one format, one set of decisions about IVs and version bytes.
 */

import { host } from '../agent/sdk/bridge.js';
import { open, seal } from '../../shared/seal.js';

const PREFIX = 'av.vault.';

/** @typedef {{ mode:'host'|'browser'|'memory', protected:boolean, where:string, reason?:string }} VaultStatus */

/** @type {VaultStatus} */
const STATUS = { mode: 'memory', protected: false, where: 'ninguno' };

/* ---------------------------------------------------------------
   The browser key. One per origin, non-extractable, in IndexedDB.
   --------------------------------------------------------------- */

const DB = 'aurora-veil';
const STORE = 'keys';
const KEY_ID = 'data-key';

/** @returns {Promise<IDBDatabase>} */
function db(){
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => {
      const d = rq.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}

/** @returns {Promise<CryptoKey|null>} */
async function browserKey(){
  if(!globalThis.indexedDB || !crypto.subtle) return null;
  let d;
  try { d = await db(); }
  catch { return null; }
  /** @type {any} */
  const tx = d.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const existing = await new Promise((res) => {
    const rq = store.get(KEY_ID);
    rq.onsuccess = () => res(rq.result || null);
    rq.onerror = () => res(null);
  });
  if(existing){ d.close(); return existing; }
  /* `extractable: false` is the whole point. A key that can be read back is
     a key that can be exfiltrated. */
  const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await new Promise((res) => {
    const rq = store.put(fresh, KEY_ID);
    rq.onsuccess = () => res(null);
    rq.onerror = () => res(null);
  });
  d.close();
  return fresh;
}

/* ---------------------------------------------------------------
   Where the bytes go
   --------------------------------------------------------------- */

/** @param {string} name */
const slot = (name) => PREFIX + name;

/**
 * Which of the two protections is actually available. Asked once, at boot,
 * by asking the host what it has — a missing credential store and a locked
 * keyring both have to be discovered by trying.
 *
 * @returns {Promise<VaultStatus>}
 */
async function resolve(){
  if(STATUS.mode !== 'memory') return STATUS;
  try {
    const info = await host('vault_status', {});
    if(info && info.ok){
      STATUS.mode = 'host';
      STATUS.protected = !!info.protected;
      STATUS.where = info.where || 'host';
      STATUS.reason = info.reason;
      return STATUS;
    }
  } catch { /* no host; the browser path below is the fallback */ }
  const key = await browserKey();
  if(key){
    STATUS.mode = 'browser';
    STATUS.protected = true;
    STATUS.where = 'clave del navegador (no exportable)';
    return STATUS;
  }
  /* Nothing to seal with. Rather than write plaintext — which is what this
     replaced — the record is held for this session only and the reason is
     reported. */
  STATUS.mode = 'memory';
  STATUS.protected = false;
  STATUS.where = 'esta sesión solamente';
  STATUS.reason = 'no hay almacén de credenciales ni IndexedDB en este runtime';
  return STATUS;
}

/** @returns {Promise<VaultStatus>} */
async function vaultStatus(){
  return await resolve();
}

/** @type {Map<string,string>} the session-only copy when there is no store */
const MEM = new Map();

/* Callers fire these without awaiting — a save on a keystroke should not block
   a keystroke — so two rapid writes to the same record could otherwise land
   out of order and leave the OLDER one on disk. One chain per record fixes it,
   and it is the reason `put` is allowed to be unawaited at all. */
/** @type {Map<string, Promise<any>>} */
const CHAINS = new Map();
/* …and an erase has to beat a write that is already in flight. The app boots
   by writing the extract, and "Borrar" can be pressed while that write is
   still encrypting six hundred kilobytes. Without a generation counter the
   erase lands first and the queued write then puts the record BACK: the user
   deletes their data, reloads, and it is all there again. Every `write`
   captures the generation it was made in and does nothing if it has moved. */
/** @type {Map<string, number>} */
const GEN = new Map();
const gen = (name) => GEN.get(name) || 0;

/**
 * @param {string} name
 * @param {string} text
 * @returns {Promise<{ok:boolean, where:string, reason?:string}>}
 */
async function put(name, text){
  const s = await resolve();
  if(s.mode === 'host'){
    const r = await host('vault_put', { name, text });
    /* A host that refuses — no keystore to hold the key — must not leave a
       plaintext copy behind as a "fallback". The data stays in memory and
       the refusal is reported, which is the honest version. */
    if(!r || !r.ok){
      STATUS.protected = false;
      STATUS.reason = (r && r.reason_es) || (r && r.reason) || 'el host no pudo guardar';
      return { ok: false, where: STATUS.where, reason: STATUS.reason };
    }
    STATUS.protected = true;
    return { ok: true, where: 'bóveda del sistema' };
  }
  if(s.mode === 'browser'){
    const key = await browserKey();
    if(!key) return { ok: false, where: s.where, reason: s.reason };
    try {
      /* Raw, not through the JSON writer: a sealed record is an envelope
         with its own `av1.` version prefix, and `JSON.stringify` wraps it
         in quotes — which fails verification on the way back, and the
         reader's answer to an unverifiable record is to delete it. That
         happened: eight tests went red and the extract was gone. */
      localStorage.setItem(slot(name), await seal(name, text, key));
      return { ok: true, where: s.where };
    } catch {
      /* Private mode, or the quota. Not a reason to fall back to plaintext. */
      return { ok: false, where: s.where, reason: 'el navegador no dejó escribir' };
    }
  }
  MEM.set(name, text);
  return { ok: false, where: s.where, reason: s.reason };
}

/**
 * The public writer: `put`, serialized and never rejecting.
 *
 * Every caller wants fire-and-forget, and every caller would have to add a
 * `.catch()` to get it safely. So this is the one they call, and a write that
 * fails is a no-op that leaves the previous good record in place.
 *
 * @param {string} name
 * @param {string} text
 * @returns {Promise<void>}
 */
function write(name, text){
  const mine = gen(name);
  const prev = CHAINS.get(name) || Promise.resolve();
  const next = prev.then(async () => {
    /* An erase between the call and the execution means this write is stale:
       the user asked for the data to be gone. */
    if (gen(name) !== mine) return;
    await put(name, text);
  }).catch(() => undefined);
  CHAINS.set(name, next);
  return next;
}

/**
 * @param {string} name
 * @returns {Promise<{ok:boolean, text?:string, reason?:string}>}
 */
async function get(name){
  const s = await resolve();
  if(s.mode === 'host'){
    const r = await host('vault_get', { name });
    return (r && r.ok) ? { ok: true, text: r.text } : { ok: false, reason: (r && r.reason) || 'no-existe' };
  }
  if(s.mode === 'browser'){
    const raw = localStorage.getItem(slot(name));
    if(!raw) return { ok: false, reason: 'no-existe' };
    const key = await browserKey();
    if(!key) return { ok: false, reason: 'sin-clave' };
    const out = await open(name, raw, key);
    /* A record that does not verify is a record to discard, not to keep
       retrying: it is either from another profile or tampered with, and
       neither is something to guess at. */
    if(!out.ok){ localStorage.removeItem(slot(name)); return { ok: false, reason: /** @type {any} */ (out).reason }; }
    return { ok: true, text: out.text };
  }
  return MEM.has(name) ? { ok: true, text: MEM.get(name) } : { ok: false, reason: 'no-existe' };
}

/** @param {string} name */
async function erase(name){
  /* Bump first, so a write queued behind the current one sees a new
     generation and skips. Then wait for the in-flight write to finish, so the
     erase is always the LAST thing to touch the record. */
  GEN.set(name, gen(name) + 1);
  const prev = CHAINS.get(name);
  if (prev) await prev.catch(() => undefined);
  CHAINS.delete(name);
  const s = await resolve();
  MEM.delete(name);
  if(s.mode === 'host'){ await host('vault_erase', { name }); return; }
  try { localStorage.removeItem(slot(name)); } catch { /* nothing to remove */ }
}

/** Every record this module owns, in memory and on disk. */
async function names(){
  const s = await resolve();
  const out = new Set(MEM.keys());
  if(s.mode === 'host'){
    try {
      const r = await host('vault_list', {});
      if(r && r.ok && Array.isArray(r.names)) r.names.forEach((/** @type {string} */ n) => out.add(n));
    } catch { /* the host lists what it can */ }
  } else {
    for(let i = 0; i < localStorage.length; i++){
      const k = localStorage.key(i);
      if(k && k.startsWith(PREFIX)) out.add(k.slice(PREFIX.length));
    }
  }
  return [...out];
}

/**
 * The migration. A previous version wrote these records in cleartext under
 * their old keys; leaving them there would defeat the whole thing, so they are
 * re-sealed and then removed. Runs once and is idempotent.
 *
 * @returns {Promise<{migrated:string[], removed:string[]}>}
 */
const LEGACY = { extract: 'av.v1', thread: 'av.agent.thread', maps: 'av.bankmaps', extracts: 'av.extracts' };

async function migrateLegacy(){
  const migrated = [], removed = [];
  for(const [name, old] of Object.entries(LEGACY)){
    let raw = null;
    try { raw = localStorage.getItem(old); } catch { continue; }
    if(!raw) continue;
    const current = localStorage.getItem(slot(name));
    if(current && current.startsWith('av1.')){
      /* A sealed record is already here. That is normally a run that did the
         work and died before removing the old copy — but it is ALSO what
         happens when the app booted first and wrote the demo sample, and then
         a real extract from the previous version is sitting in `av.v1`. Taking
         the sealed one on faith deletes somebody's actual bank statement and
         keeps a fiction.

         So the sealed record has to be READABLE before the old copy is thrown
         away. If it does not open, the legacy text is the only data there is
         and it wins. */
      const key = await browserKey();
      const r = key ? await open(name, current, key) : { ok: false, reason: 'sin-clave' };
      if (r.ok){
        try { localStorage.removeItem(old); removed.push(old); } catch {}
        continue;
      }
    }
    await put(name, raw);
    try { localStorage.removeItem(old); removed.push(old); } catch {}
    migrated.push(name);
  }
  return { migrated, removed };
}

/**
 * The resolved state, synchronously.
 *
 * `vaultStatus()` is the async version; this one exists because the settings
 * dialog builds its markup in a string and cannot await inside that. Before
 * the first resolve it reports the honest default — session only, not
 * protected — rather than optimistically claiming a protection.
 *
 * @returns {VaultStatus}
 */
function state(){ return STATUS; }

export { erase, get, migrateLegacy, names, put, state, vaultStatus, write };
