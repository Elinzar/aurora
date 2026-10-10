/**
 * The Windows title bar, in the app's own colour.
 *
 * Windows draws the window's title bar itself, and it draws it light unless
 * the app asks otherwise. On a dark instrument that is a white strip along
 * the top of the window, which reads as someone else's window.
 *
 * The Desktop Window Manager takes the request through
 * `DwmSetWindowAttribute` in `dwmapi.dll`. This is a foreign function call:
 * no process, nothing to hide.
 *
 * The handle — Deno 2.9.7 does not give one.
 *
 * `windowHandle` in the type definitions belongs to `UnsafeWindowSurface` as
 * a *parameter*, not to the window. `getNativeWindow().windowHandle` throws
 * `TypeError: Cannot create surface outside of WebGPU context` on the first
 * line, and the exception lands after the window is already up. That was
 * measured: a 1.2.5 build logged `Uncaught (desktop): TypeError ... at
 * dark (host/main.js:144:41)`.
 *
 * Windows hands the window back when the app knows its title, and this
 * window is constructed with one. So the lookup is `FindWindowW` with a null
 * class name: one call, and the title is already the window's declared name.
 *
 * Three facts decide the rest:
 *
 * - The dark-mode attribute is 20 on Windows 11 and 10 1809+, and 19 on
 *   builds before 1809. The old number fails harmlessly where the new one
 *   works, so both are tried in that order.
 * - `DWMWA_CAPTION_COLOR` and its neighbours exist on Windows 11 only. On
 *   Windows 10 they fail, the caption keeps the dark colour the first flag
 *   asked for, and nothing else changes.
 * - The caption may not repaint until the window gets an event. The caller
 *   applies this again on the window's first load, which is the event it
 *   gets.
 *
 * Nothing here may stop the app. Every failure returns a reason instead of
 * throwing, because a white title bar is a cosmetic defect and a window that
 * does not open is not.
 *
 * The colours are the app's own, converted from `src/styles/tokens.css`:
 * `--bg` `oklch(13.5% 0.013 258)` is `#06080D`, and the caption text is the
 * light grey the app uses for type on that field.
 */

const DARK_MODE = 20;
const DARK_MODE_BEFORE_1809 = 19;
const BORDER_COLOR = 34;
const CAPTION_COLOR = 35;
const TEXT_COLOR = 36;

/** `#06080D` as Windows orders a colour: blue, then green, then red. */
const FIELD = 0x000d0806;
/** The app's light type colour, in the same order. */
const TYPE = 0x00eee8e6;

/** @type {Deno.ForeignLibraryInterface} */
const DWMAPI = {
  DwmSetWindowAttribute: { parameters: ["pointer", "u32", "pointer", "u32"], result: "i32" },
};

/** @type {Deno.ForeignLibraryInterface} */
const USER32 = {
  FindWindowW: { parameters: ["pointer", "buffer"], result: "pointer" },
};

/* `any`: the shape each library must have is the `ForeignLibraryInterface`
   above, which the FFI call itself enforces. Naming the members again here
   only gives the checker a second, narrower copy to disagree with. */
/** @type {any} */
let dwm = null;
/** @type {any} */
let user32 = null;

function load() {
  if (!dwm) dwm = Deno.dlopen("dwmapi.dll", DWMAPI).symbols;
  if (!user32) user32 = Deno.dlopen("user32.dll", USER32).symbols;
  return { dwm, user32 };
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
 * @param {Deno.PointerValue} window
 * @param {number} attribute
 * @param {number} value
 */
function set(window, attribute, value) {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setUint32(0, value, true);
  try {
    return load().dwm.DwmSetWindowAttribute(window, attribute, Deno.UnsafePointer.of(buffer), 4) === 0;
  } catch {
    return false;
  }
}

/**
 * La ventana que Windows conoce por ese título.
 *
 * @param {string} title
 * @returns {Deno.PointerValue | null}
 */
export function findWindow(title) {
  try {
    return load().user32.FindWindowW(null, wide(title));
  } catch {
    return null;
  }
}

/**
 * Ask Windows for a dark title bar on the window that carries this title.
 *
 * @param {string} title the title the window was constructed with
 * @returns {{ dark:boolean, chrome:boolean, reason?:string }}
 */
export function darkTitleBar(title) {
  let window = null;
  try {
    window = load().user32.FindWindowW(null, wide(title));
  } catch {
    return { dark: false, chrome: false, reason: "user32.dll no entregó la ventana" };
  }
  if (!window) {
    return { dark: false, chrome: false, reason: "ninguna ventana lleva ese título" };
  }

  let dark = set(window, DARK_MODE, 1);
  if (!dark) dark = set(window, DARK_MODE_BEFORE_1809, 1);

  /* Windows 11 lets the frame carry the app's colour. A failure here is the
     normal answer on Windows 10, and the dark flag above still stands. */
  const chrome = set(window, CAPTION_COLOR, FIELD);
  set(window, BORDER_COLOR, FIELD);
  set(window, TEXT_COLOR, TYPE);

  return dark ? { dark, chrome } : { dark, chrome, reason: "Windows no aceptó el modo oscuro" };
}
