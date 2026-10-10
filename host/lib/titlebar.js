/**
 * The window Windows knows by its title.
 *
 * Deno 2.9.7 gives no handle. `windowHandle` in the type definitions belongs
 * to `UnsafeWindowSurface` as a *parameter*, not to the window, and
 * `getNativeWindow().windowHandle` throws `TypeError: Cannot create surface
 * outside of WebGPU context` on its first line. That was measured: a 1.2.5
 * build logged the uncaught error right after the window came up.
 *
 * Windows hands the window back when the app knows its title, and this window
 * is constructed with one. So the lookup is `FindWindowW` with a null class
 * name: one call, no process, nothing to hide.
 *
 * ── What used to be here ──────────────────────────────────────────────
 * `darkTitleBar`: `DwmSetWindowAttribute` with the dark-mode flag and the
 * app's colours, for the white caption strip. It worked — the log line
 * `titlebar dark=true chrome=true` is what verified it — and it is gone
 * because the app now draws its own window bar and the platform's is hidden.
 * Blue paint on a frame nobody sees is a line to maintain for no one. The
 * commit that removed it has the whole story if the native frame ever comes
 * back.
 *
 * Two consumers, one lookup: the app's own bar starts a drag with this
 * handle, and nothing else needs it.
 *
 * `FindWindowW` answers an empty pointer until Windows receives the title,
 * which happens a moment after the window object exists. Callers must be
 * ready to ask again — that race is real and was measured, not imagined.
 */

/** @type {Deno.ForeignLibraryInterface} */
const USER32 = {
  FindWindowW: { parameters: ["pointer", "buffer"], result: "pointer" },
};

/** @type {any} */
let user32 = null;

function load() {
  if (!user32) user32 = Deno.dlopen("user32.dll", USER32).symbols;
  return user32;
}

/**
 * The title as UTF-16, which is what a `…W` call reads.
 *
 * @param {string} text
 * @returns {Uint16Array}
 */
function wide(text) {
  const units = new Uint16Array(text.length + 1);
  for (let i = 0; i < text.length; i++) units[i] = text.charCodeAt(i);
  return units;
}

/**
 * @param {string} title
 * @returns {Deno.PointerValue}
 */
export function findWindow(title) {
  try {
    return load().user32.FindWindowW(null, wide(title));
  } catch {
    return null;
  }
}