/**
 * The Windows secret key, sealed by Windows itself.
 *
 * Windows ships the Data Protection API in `crypt32.dll`. `CryptProtectData`
 * encrypts a buffer with a key that belongs to the logged-in Windows account;
 * `CryptUnprotectData` reverses it. No other account on that machine, and no
 * copy of the file on another machine, can open it.
 *
 * This replaced a PowerShell script that did the same job through the WinRT
 * password vault. PowerShell is a console program: launching it from a
 * graphical app gives it a console window, and that window appears and
 * disappears on screen. A person watching their own computer reads that as
 * malware, and no amount of hiding makes a program trustworthy — the honest
 * fix is to stop launching programs. A foreign function call starts no
 * process at all, so there is no window to hide.
 *
 * `Deno.dlopen` needs `--allow-ffi`, which the app's run and build commands
 * grant. The library is opened on first use, so Linux never looks for a
 * Windows DLL.
 *
 * A `DATA_BLOB` on 64-bit Windows is `{ DWORD cbData; BYTE *pbData; }`: the
 * length at byte 0, the pointer at byte 8, with padding between them. Both
 * blobs are built by hand rather than through a struct declaration, because
 * the layout is small and fixed and this way it is visible.
 */

/* Both take the same seven arguments: the input blob, a description, optional
   entropy, a reserved pointer, a prompt structure, flags, and the output blob. */

/** @type {Deno.ForeignLibraryInterface} */
const CRYPT32 = {
  CryptProtectData: {
    parameters: ["pointer", "pointer", "pointer", "pointer", "pointer", "u32", "pointer"],
    result: "i32",
  },
  CryptUnprotectData: {
    parameters: ["pointer", "pointer", "pointer", "pointer", "pointer", "u32", "pointer"],
    result: "i32",
  },
};

/** The buffer Windows returns has to be freed by Windows. */
/** @type {Deno.ForeignLibraryInterface} */
const KERNEL32 = { LocalFree: { parameters: ["pointer"], result: "pointer" } };

/** @type {{ protect:any, unprotect:any, free:any } | null} */
let api = null;

/**
 * The two libraries, opened on first use. A machine that refuses the
 * permission, or that has no `crypt32.dll`, makes this throw, and that is
 * what `available()` reports.
 *
 * @returns {{ protect:any, unprotect:any, free:any }}
 */
function load() {
  if (api) return api;
  const crypto = Deno.dlopen("crypt32.dll", CRYPT32);
  const kernel = Deno.dlopen("kernel32.dll", KERNEL32);
  const opened = {
    protect: crypto.symbols.CryptProtectData,
    unprotect: crypto.symbols.CryptUnprotectData,
    free: kernel.symbols.LocalFree,
  };
  api = opened;
  return opened;
}

/**
 * The header of an input blob. The bytes are copied so that the caller can
 * hand over a view of a larger buffer without risking a moved pointer.
 *
 * @param {Uint8Array} bytes
 */
function inputBlob(bytes) {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const header = new ArrayBuffer(16);
  const view = new DataView(header);
  view.setUint32(0, copy.length, true);
  view.setBigUint64(8, BigInt(Deno.UnsafePointer.value(Deno.UnsafePointer.of(copy))), true);
  return header;
}

/**
 * Read an output blob and release it. Windows allocated it, so Windows frees
 * it: skipping this leaks one block per call.
 *
 * @param {ArrayBuffer} header
 */
function outputBlob(header) {
  const view = new DataView(header);
  const length = view.getUint32(0, true);
  const pointer = Deno.UnsafePointer.create(view.getBigUint64(8, true));
  /* A length of zero comes back with no pointer at all. */
  if (!pointer) return new Uint8Array();
  /* `getArrayBuffer` is a view of Windows' own memory, not a copy. The copy
     comes first, because the next line frees what that view points at: the
     first version returned the view, and every byte handed back was memory
     Windows had already taken away — the same bytes in the same process often
     survive that, and the moment they are written to a file they do not. */
  const bytes = new Uint8Array(new Deno.UnsafePointerView(pointer).getArrayBuffer(length)).slice();
  load().free(pointer);
  return bytes;
}

/** @param {Uint8Array} bytes */
export function seal(bytes) {
  const { protect } = load();
  const output = new ArrayBuffer(16);
  const ok = protect(Deno.UnsafePointer.of(inputBlob(bytes)), null, null, null, null, 0, Deno.UnsafePointer.of(output));
  if (!ok) throw new Error("Windows no pudo sellar el secreto");
  return outputBlob(output);
}

/** @param {Uint8Array} sealed */
export function unseal(sealed) {
  const { unprotect } = load();
  const output = new ArrayBuffer(16);
  const ok = unprotect(Deno.UnsafePointer.of(inputBlob(sealed)), null, null, null, null, 0, Deno.UnsafePointer.of(output));
  if (!ok) throw new Error("Windows no pudo abrir el secreto");
  return outputBlob(output);
}

/** Whether this machine can seal at all. Asked before the store is trusted. */
export function available() {
  try {
    load();
    return true;
  } catch {
    return false;
  }
}
