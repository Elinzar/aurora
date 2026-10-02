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

  /* The window may already be up and pointed at whatever the runtime's default
     page was. Navigating is idempotent here and guarantees the instrument is
     what the user sees even if the runtime's placeholder is still showing. */
  win.addEventListener("load", () => {
    try {
      const at = /** @type {any} */ (win).webContents?.getURL?.();
      if (!at || !at.startsWith(origin)) win.navigate(`${origin}/index.html`);
    } catch {
      win.navigate(`${origin}/index.html`);
    }
  });
}

if (import.meta.main) {
  console.log(`Aurora Veil en ${origin}${hasWindow ? "" : "  (headless)"}`);
}
