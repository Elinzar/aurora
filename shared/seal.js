/*
 * THE ENVELOPE
 * ================================================================
 * Aurora holds personal financial data: four thousand movements with
 * descriptions, merchant names, account numbers and amounts, plus the
 * conversation where the agent repeated all of it back. That was going
 * into `localStorage` as plain JSON — readable by any script on the
 * origin, and dumped in cleartext by whatever profile the browser handed
 * to a support tool.
 *
 * This module is the one place that knows how a record is sealed. It is
 * pure: no DOM, no Deno, no filesystem. The host imports it to seal with
 * a key from the OS credential store; the page imports it to seal with a
 * non-extractable browser key. Two runtimes, one implementation — because
 * a second copy of an AES-GCM envelope is a second set of decisions about
 * IVs and version bytes, and the two copies would drift.
 *
 * The format:
 *
 *   av1.<base64 iv>.<base64 ciphertext+tag>
 *
 * The record name is bound into the tag as additional data, so a sealed
 * file cannot be renamed onto a different one: the tag stops verifying
 * and the record is refused rather than silently loaded as somebody
 * else's data.
 *
 * What this is NOT: protection from an attacker who already runs code as
 * you. That is what the OS keystore is for — it keeps the key out of
 * reach of a browser extension or a stray `cat`. This module is what
 * makes the bytes on disk meaningless on their own.
 */

import { b64, randomBytes, unb64 } from './bytes.js';

const MAGIC = "av1";
const IV_BYTES = 12;

/** The tag is bound to the record name, so a sealed file cannot be renamed
 *  onto a different one. @param {string} name */
const aad = (name) => new TextEncoder().encode(`${MAGIC} ${name}`);

/**
 * @param {string} name  record name; bound into the tag
 * @param {string} text  plaintext
 * @param {CryptoKey} key
 * @returns {Promise<string>} the sealed envelope
 */
export async function seal(name, text, key) {
  const iv = randomBytes(IV_BYTES);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(name) }, key, new TextEncoder().encode(text)),
  );
  return `${MAGIC}.${b64(iv)}.${b64(ct)}`;
}

/**
 * @param {string} name
 * @param {string} blob
 * @param {CryptoKey} key
 * @returns {Promise<{ ok: true, text: string } | { ok: false, reason: string }>}
 */
export async function open(name, blob, key) {
  try {
    const parts = String(blob).split(".");
    if (parts.length !== 3 || parts[0] !== MAGIC) return { ok: false, reason: "formato" };
    const iv = unb64(parts[1]);
    if (iv.length !== IV_BYTES) return { ok: false, reason: "formato" };
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad(name) },
      key,
      unb64(parts[2]),
    );
    return { ok: true, text: new TextDecoder().decode(plain) };
  } catch {
    /* A wrong key, a renamed record and a truncated file are the same event
       from here: the tag does not verify. Reporting which one it was would
       tell an attacker something and would help nobody repair a file. */
    return { ok: false, reason: "no-verifica" };
  }
}

/**
 * @param {string} name
 * @returns {string}
 */
export function recordPath(name) {
  /* A record name crosses into a filename, so it is reduced to characters
     that cannot escape the directory. Callers pass fixed names; this is the
     belt to that braces. */
  return `${String(name).replace(/[^a-z0-9_-]/gi, "_").slice(0, 48).toLowerCase()}.av`;
}
