/**
 * Who owns the window frame.
 *
 * Windows, Linux and macOS each draw a title bar, and none of them draws the
 * app's. The three ways out were: ask the platform to repaint its own bar
 * (that is `titlebar.js`, and on Windows 11 it works), hide the bar and draw
 * one in the page, or live with a white strip on a dark instrument.
 *
 * The page's own bar is the one in use. It carries the mark, it is the same
 * colour as the rest of the app, and it is the same code on Windows and on
 * Linux, which the platform-repaint route is not.
 *
 * `frameless` is a real option in Deno 2.9.7 — the runtime lists `frameless`,
 * `transparent`, `transparentTitlebar`, `alwaysOnTop`, `noActivate` and
 * `opacity` — and so are `minimize`, `maximize`, `close`, `setSize`,
 * `setPosition`, `show` and `hide`. What the runtime does NOT have is
 * `unmaximize`, `isMaximized`, or any way to read the window's position, so
 * this file cannot un-maximise and cannot drag by arithmetic.
 *
 * Dragging is therefore the platform's own move loop: `ReleaseCapture` plus
 * `WM_NCLBUTTONDOWN` with `HTCAPTION`, which tells Windows "the user grabbed
 * the caption" and lets it run the drag it already knows how to run. That is
 * Windows only. On Linux the window manager's own gesture moves the window —
 * hold Super (GNOME) or Meta (KDE) and drag — and that is written down rather
 * than guessed at.
 *
 * macOS keeps its own title bar: the traffic lights are worth more than the
 * symmetry.
 */

import { findWindow } from "./titlebar.js";

/** `WM_NCLBUTTONDOWN`, and `HTCAPTION`: the values Windows itself uses. */
const WM_NCLBUTTONDOWN = 0x00a1;
const HTCAPTION = 2;

/** @type {Deno.ForeignLibraryInterface} */
const USER32 = {
  ReleaseCapture: { parameters: [], result: "i32" },
  SendMessageW: { parameters: ["pointer", "u32", "u64", "i64"], result: "i64" },
};

/** @type {any} */
let user32 = null;

function load() {
  if (!user32) user32 = Deno.dlopen("user32.dll", USER32).symbols;
  return user32;
}

/**
 * Hand the drag to Windows, which already knows how to move a window.
 *
 * @param {string} title the title the window was constructed with
 * @returns {{ok:boolean, reason?:string}}
 */
export function startWindowDrag(title) {
  if (Deno.build.os !== "windows") {
    return { ok: false, reason: "En Linux arrastrá la ventana con Super (o Meta) y el mouse." };
  }
  try {
    const window = findWindow(title);
    if (!window) return { ok: false, reason: "La ventana todavía no tiene nombre para Windows." };
    load().ReleaseCapture();
    load().SendMessageW(window, WM_NCLBUTTONDOWN, HTCAPTION, 0);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}