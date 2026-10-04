/*
 * BYTES ⇄ TEXT
 * ================================================================
 * Base64, five times over.
 *
 * The audit found this: `host/bindings.js`, `src/agent/sdk/tools.js`,
 * `src/agent/sdk/oauth.js`, `shared/seal.js` and — added by the same hand
 * that wrote this file's sibling — `host/lib/vault.js` each carried their
 * own byte-to-base64 loop. Three of them chunk it, two do not, and the two
 * that do not are the ones that would throw on a real statement: spreading
 * six hundred kilobytes into `String.fromCharCode` blows the argument limit,
 * so the copy without chunks works on the fixtures and fails on a bank
 * statement. A duplicated mechanism that behaves differently at two sizes is
 * the exact failure this repo keeps paying for.
 *
 * So: one implementation, four alphabets' worth of callers, no second copy.
 *
 * It lives in `shared/` because `host/lib/vault.js` and `src/app/vault.js`
 * both need it and a Deno module cannot import from the browser tree without
 * dragging the DOM in.
 */

/** `String.fromCharCode` takes about 65k arguments. Six hundred KB does not
 *  fit, and the failure is a `RangeError` thrown from inside a read. */
const CHUNK = 0x8000;

/**
 * Bytes → a binary string, chunked.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function toBinary(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    /* A plain loop rather than `.apply`: spreading a typed array needs a cast
       in a JSDoc-typed file, and a cast is a hole where a bug can live. */
    let s = "";
    for (let j = 0; j < slice.length; j++) s += String.fromCharCode(slice[j]);
    out += s;
  }
  return out;
}

/**
 * A binary string → bytes, over a plain `ArrayBuffer`.
 *
 * The buffer type matters: a `Uint8Array` whose buffer is only known to be
 * `ArrayBufferLike` might sit on a `SharedArrayBuffer`, and `crypto.subtle`
 * refuses those. Allocating the buffer explicitly is what makes it a real
 * `ArrayBuffer` — one word of difference between "it encrypts" and a type
 * error at every call site.
 *
 * @param {string} s
 * @returns {Uint8Array<ArrayBuffer>}
 */
export function fromBinary(s) {
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * Standard base64, with padding.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function b64(bytes) {
  return btoa(toBinary(bytes));
}

/**
 * @param {string} s
 * @returns {Uint8Array<ArrayBuffer>}
 */
export function unb64(s) {
  return fromBinary(atob(s));
}

/**
 * base64**url**, without padding — what an OAuth challenge and a JWT segment
 * are written in. A different alphabet from `b64`, which is why it is a
 * separate function and not a flag: the two are easy to confuse and confusing
 * them produces a 401 with no useful error.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function b64u(bytes) {
  return btoa(toBinary(bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * @param {string} str
 * @returns {Uint8Array<ArrayBuffer>}
 */
export function fromB64u(str) {
  const pad = str.replace(/-/g, "+").replace(/_/g, "/");
  return fromBinary(atob(pad + "===".slice((pad.length + 3) % 4)));
}

/**
 * A `data:` URL for an image, base64 inside.
 *
 * The prefix lives here rather than at the call site because the MIME type is
 * part of the contract with the model's vision input: a PDF page that arrives
 * labelled `image/png` is read by the model as a corrupt image and reported as
 * "I can't see this file".
 *
 * @param {Uint8Array} bytes
 * @param {string} [mime]
 * @returns {string}
 */
export function imageDataUri(bytes, mime = "image/png") {
  return `data:${mime};base64,${b64(bytes)}`;
}

/**
 * `n` bytes from the CSPRNG.
 *
 * Over an explicit `ArrayBuffer` for the same reason as `fromBinary`: a
 * `Uint8Array` whose buffer is only known to be `ArrayBufferLike` might sit on
 * a `SharedArrayBuffer`, and `crypto.subtle` rejects those. This value is
 * about to become an IV.
 *
 * @param {number} n
 * @returns {Uint8Array<ArrayBuffer>}
 */
export function randomBytes(n) {
  const b = new Uint8Array(new ArrayBuffer(n));
  crypto.getRandomValues(b);
  return b;
}

/**
 * @param {number} n bytes of entropy
 * @returns {string} base64url, for a PKCE verifier or a `state`
 */
export function randomB64u(n) {
  return b64u(randomBytes(n));
}
