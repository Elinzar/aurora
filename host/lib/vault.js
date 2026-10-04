/*
 * THE VAULT
 * ================================================================
 * Where Aurora's personal data lives on disk, and who can read it.
 *
 * The extract is four thousand movements: descriptions, merchants, account
 * numbers, amounts. The thread is a conversation where the agent repeated
 * all of it back. Both were going into `localStorage` as plain JSON, which
 * means any script on the origin could read them, and any tool that asked
 * the browser for its storage got them in cleartext.
 *
 * So they get encrypted here, in the host, with a key that never leaves
 * this process:
 *
 *   · a random 256-bit data key is generated on first run
 *   · it is handed to the platform credential store — Keychain, Credential
 *     Manager, Secret Service — which asks the user for consent and keeps
 *     it out of the filesystem
 *   · records are sealed with AES-256-GCM through `shared/seal.js`, the same
 *     module the page imports
 *   · the files land in `~/.config/aurora-veil/vault/`, mode 0600 in a 0700
 *     directory, written to a temporary name and renamed so a crash mid-write
 *     cannot leave a half record that looks whole
 *
 * WHEN THERE IS NO KEYSTORE
 * `keystore.probe()` is asked rather than assumed: a missing binary and a
 * locked keyring both have to be discovered by trying. With no store there is
 * no honest way to keep a key off disk, so this module does not pretend:
 * it refuses to write, reports `protected:false` with the reason, and the
 * page says so out loud instead of implying the data is protected.
 *
 * The page never sees the key in either case.
 */

import { b64, randomBytes } from "../../shared/bytes.js";
import { open, recordPath, seal } from "../../shared/seal.js";
import { probe, secretDelete, secretGet, secretPut } from "./keystore.js";

const DIRNAME = "vault";
const KEY_NAME = "aurora-veil.data-key";

/** @returns {Promise<string>} */
async function dir() {
  const base = Deno.env.get("XDG_CONFIG_HOME") ||
    `${Deno.env.get("HOME") || Deno.env.get("USERPROFILE")}/.config`;
  const root = `${base.replace(/\/+$/, "")}/aurora-veil`;
  const dir = `${root}/${DIRNAME}`;
  await Deno.mkdir(dir, { recursive: true, mode: 0o700 });
  /* `mkdir` only applies the mode when it creates the directory; an existing
     one keeps whatever it had. */
  try {
    await Deno.chmod(dir, 0o700);
  } catch {
    /* a filesystem without POSIX modes — nothing to enforce, and saying so
       would be noise on every single write */
  }
  return dir;
}

/** @type {Promise<CryptoKey|null>|null} */
let keyPromise = null;

/** A fresh 256-bit key, or null when the platform has nowhere to keep it. */
async function dataKey() {
  if (keyPromise) return keyPromise;
  keyPromise = (async () => {
    const raw = randomBytes(32);
    const kept = await secretPut(KEY_NAME, b64(raw));
    /* `kept.stored === false` means the key would have gone to a file. There
       is no honest reading of "encrypted with a key that sits next to the
       ciphertext", so the vault reports it and writes nothing. */
    if (!kept.stored) return null;
    return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  })();
  return keyPromise;
}

/**
 * @returns {Promise<{ protected: boolean, where: string, reason?: string, ready?: boolean, dir?: string }>}
 */
export async function status() {
  const p = await probe();
  const stored = await secretGet(KEY_NAME);
  return {
    protected: p.ok,
    where: p.ok ? p.backend : "ninguno",
    reason: p.ok ? undefined : p.reason,
    /* A keystore with no key yet is the normal first run, not a failure. */
    ready: p.ok && !!stored,
    dir: await dir(),
  };
}

/**
 * @param {string} name
 * @param {string} text
 */
export async function put(name, text) {
  const key = await dataKey();
  if (!key) {
    const s = await status();
    return { ok: false, reason: "sin-bóveda", reason_es: s.reason || "esta máquina no tiene dónde guardar una clave." };
  }
  const blob = await seal(name, text, key);
  const path = `${await dir()}/${recordPath(name)}`;
  const tmp = `${path}.tmp`;
  await Deno.writeTextFile(tmp, blob, { mode: 0o600 });
  await Deno.rename(tmp, path);
  return { ok: true, bytes: blob.length };
}

/**
 * @param {string} name
 * @returns {Promise<{ ok: boolean, text?: string, reason?: string }>}
 */
export async function get(name) {
  /* `await a || b` parses as `(await a) || b`, so this used to hand an
     un-awaited Promise to `open()` on the second call. The parentheses are
     the fix, and they are load-bearing. */
  const key = await (keyPromise || dataKey());
  if (!key) return { ok: false, reason: "sin-bóveda" };
  const path = `${await dir()}/${recordPath(name)}`;
  let blob;
  try {
    blob = await Deno.readTextFile(path);
  } catch {
    return { ok: false, reason: "no-existe" };
  }
  const out = await open(name, blob, key);
  return out.ok ? { ok: true, text: out.text } : { ok: false, reason: out.reason };
}

/** @param {string} name */
export async function erase(name) {
  try {
    await Deno.remove(`${await dir()}/${recordPath(name)}`);
    return { ok: true };
  } catch {
    return { ok: true, reason: "no-existe" };
  }
}

/** Every record name present. Used by "borrar todo" in the settings. */
export async function list() {
  const out = [];
  for await (const e of Deno.readDir(await dir())) {
    if (e.isFile && e.name.endsWith(".av")) out.push(e.name.slice(0, -3));
  }
  return out.sort();
}

/** Wipes the data key too, which makes every remaining record unreadable. */
export async function destroy() {
  const names = await list();
  for (const n of names) await erase(n);
  await secretDelete(KEY_NAME);
  keyPromise = null;
  return { ok: true, erased: names.length };
}

export { KEY_NAME };
