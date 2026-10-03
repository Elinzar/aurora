/**
 * Aurora Veil, installed.
 *
 * A `deno desktop` app is a `Deno.serve` handler and a window. This file is
 * both, and nothing else — the instrument itself is untouched: the same
 * `index.html` and the same modules in `src/` that the browser dev server and
 * the Playwright suite run against. Which host the product booted on is not
 * something the product knows, and that is the property worth protecting.
 *
 * `deno task app` runs this headless on a port for development;
 * `deno task desktop` opens the window; `deno task build` produces the
 * distributable.
 */

import { bindAll } from "./bindings.js";
import { handler } from "./lib/serve.js";

/* `Deno.serve` with no port reads DENO_SERVE_ADDRESS, which the desktop
   runtime sets to the loopback address the window is already pointed at.
   Under `deno task app` nothing set it, so a fixed port is used instead —
   which is what makes the installed app and the dev server the same file. */
const servePort = Deno.env.get("DENO_SERVE_ADDRESS")
  ? undefined
  : Number(Deno.env.get("AV_PORT") || 4322);

const server = servePort === undefined
  ? Deno.serve(handler)
  : Deno.serve({ port: servePort, hostname: "127.0.0.1" }, handler);

const addr = /** @type {{hostname?: string, port: number}} */ (
  /** @type {unknown} */ (server.addr)
);
const origin = `http://${addr.hostname || "127.0.0.1"}:${addr.port}`;

/* `Deno.BrowserWindow` exists only under `deno desktop`. Under plain
   `deno run` (which is what `deno task app` is) it is `undefined`, and
   constructing it unconditionally threw an uncaught TypeError that killed
   the process one tick after it had started listening — so the headless
   server served nothing. Feature-detect instead of branching on a flag. */
const hasWindow = typeof Deno.BrowserWindow === "function";

if (hasWindow) {
  /* The first BrowserWindow constructed adopts the window the runtime opened
     and navigates it at our handler. Constructing a second one opens a new
     window, so this is written once and never in a loop. */
  const win = new Deno.BrowserWindow({
    title: "Aurora Veil",
    width: 1440,
    height: 940,
    /* No minimum is set because Deno 2.9.7's BrowserWindowOptions has no
       minimum-size field — every candidate name (minWidth, minInnerWidth,
       minSize, minimumSize, minWindowWidth) is rejected by `deno check`. The
       window is therefore free to be dragged narrow, and the app's own
       responsive rules are what have to hold at the bottom of that range. */
  });

  bindAll(win);

  /* ---------------------------------------------------- navigate ---
     ONCE. The previous version navigated from inside a `load` listener,
     and `load` fires on every navigation — so navigating fired `load`,
     which navigated again. 153 full boots in 22 seconds, which is what
     "it flickers" looks like from the other side of the window.

     The guard that was supposed to prevent it read
     `win.webContents?.getURL?.()`. That API does not exist on
     Deno.BrowserWindow: its own properties are windowId, navigate,
     reload, executeJs, openDevtools, onload, onclose and the input
     handlers. `webContents` was undefined, `getURL` was never called,
     `!at` was true, and the guard let every pass through.

     Navigating once, outside the listener, is what makes the loop
     structurally impossible rather than guarded against. */
  win.navigate(`${origin}/index.html`);

  /* --------------------------------------------------- diagnostics ---
     A native window is the only place in this product where a thrown
     error has nowhere to go: there is no console and no devtools wired
     to a terminal, so the window renders, the app underneath is dead,
     and nothing says so. `executeJs` reads the page's own log out of
     the renderer and prints it here, where it survives.

     This replaces an earlier version that posted to a `/__diag` route.
     That never produced a single line — not because the route was
     wrong, but because the page-side reporter was an inline <script>
     and the CSP is `script-src 'self'`, so the browser blocked it
     before it ran. The log is now a module and this is the transport. */
  const PUMP = setInterval(async () => {
    try {
      const r = /** @type {{ok: boolean, value: string} | null} */ (
        await win.executeJs(
          "(window.AV && AV.log) ? JSON.stringify(AV.log.drain()) : null",
        )
      );
      if (!r || r.ok !== true) return;
      for (const e of JSON.parse(String(r.value))) {
        console.error("[av " + e.t + " " + e.k + "] " + e.m);
      }
    } catch {
      /* The window is closed or mid-navigation. Nothing to report and
         nothing to recover: the next tick will find the page again. */
    }
  }, 900);

  /* The state snapshot. The log says what happened; this says what the
     product currently IS — the extract that arrived, the screens that
     measured, the chart that submitted no geometry. A window can look
     entirely plausible while holding none of that. */
  let ticks = 0;
  const REPORT = setInterval(async () => {
    if(++ticks % 6) return;
    try {
      const r = /** @type {{ok: boolean, value: string} | null} */ (
        await win.executeJs(
          "(window.AV && AV.log) ? JSON.stringify(AV.log.report()) : null",
        )
      );
      if (r && r.ok === true) console.error("[av state] " + String(r.value));
      else console.error("[av state] raw=" + JSON.stringify(r));
    } catch (e) {
      console.error("[av state] threw: " + (/** @type {any} */ (e)?.message ?? e));
    }
  }, 1500);

  win.addEventListener("close", () => {
    clearInterval(PUMP);
    clearInterval(REPORT);
  });
}

if (import.meta.main) {
  console.log(`Aurora Veil en ${origin}${hasWindow ? "" : "  (headless)"}`);
}
