/**
 * Aurora Agente Personal Financiero, installed.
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
import { openUrl } from "./lib/open-url.js";
import { darkTitleBar } from "./lib/titlebar.js";


import { setWindowIcon } from "./lib/icon.js";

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

/* One title, two readers: the window is constructed with it, and the dark
   title bar finds the window by it. A second copy would be a second fact. */
const WINDOW_TITLE = "Aurora Agente Personal Financiero";

/* `Deno.BrowserWindow` exists only under `deno desktop`. Under plain
   `deno run` (which is what `deno task app` is) it is `undefined`, and
   constructing it unconditionally threw an uncaught TypeError that killed
   the process one tick after it had started listening — so the headless
   server served nothing. Feature-detect instead of branching on a flag. */
let hasWindow = typeof Deno.BrowserWindow === "function";

/* ------------------------------------------------------------ boot log ---
   One line per launch, in the same configuration directory the rest of the
   app uses. A packaged app that fails on somebody else's machine cannot be
   debugged from this side of the world; this file is what the person can
   send. Writing it never stops the app, and it never contains a secret. */
const CONFIG_BASE = Deno.env.get("XDG_CONFIG_HOME") ||
  (Deno.env.get("HOME") || Deno.env.get("USERPROFILE") || ".") + "/.config";
const PROFILE_DIR = CONFIG_BASE + "/aurora-veil";
const BOOT_LOG = PROFILE_DIR + "/aurora-boot.log";

/** @param {string} line */
async function bootLog(line) {
  try {
    await Deno.mkdir(PROFILE_DIR, { recursive: true, mode: 0o700 });
    await Deno.writeTextFile(BOOT_LOG, new Date().toISOString() + " " + line + "\n", {
      append: true,
      mode: 0o600,
    });
  } catch {
    /* A log that cannot be written must never be the reason the app stops. */
  }
}

/* ----------------------------------------------------------- WebView2 ---
   Windows installs the rendering runtime separately, and the desktop runtime
   fails on it silently: it writes one line to its own stderr, the process
   stays alive, loopback keeps serving the app, and the window stays blank.
   Nothing on screen says why. A person sees an app that does not work.

   So the runtime is looked for here, before the window is constructed. When
   it is absent the app opens the same origin in the system browser instead,
   and says so on the console and in the boot log.

   The registry holds the same fact, and reading it needs `reg.exe`, which is
   a console program: launching a console program from a graphical app opens
   a console window, and that window appears and disappears on screen. A
   person watching their own machine reads that as malware. So the folders
   Microsoft documents for the Evergreen runtime are read instead, and
   nothing is started. */

/** The documented locations of the Evergreen runtime, per Microsoft. */
function webView2Folders() {
  const roots = [];
  for (const name of ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"]) {
    const base = Deno.env.get(name);
    if (base) roots.push(base + "\\Microsoft\\EdgeWebView\\Application");
  }
  return roots;
}

/** @returns {Promise<boolean>} */
async function webView2Installed() {
  for (const folder of webView2Folders()) {
    try {
      for await (const version of Deno.readDir(folder)) {
        if (!version.isDirectory) continue;
        const inside = folder + "\\" + version.name + "\\msedgewebview2.exe";
        try {
          if ((await Deno.stat(inside)).isFile) return true;
        } catch { /* this version folder carries no runtime */ }
      }
    } catch { /* the runtime is not installed in this folder */ }
  }
  return false;
}

let webViewNote = "";
if (hasWindow && Deno.build.os === "windows") {
  if (!await webView2Installed()) {
    hasWindow = false;
    webViewNote = "Microsoft Edge WebView2 no está instalado";
    /* Same opener as the sign-in page, for the same reasons. `cmd /c start`
       used to be here: cmd is a console program, and it re-parses its command
       line, so the address would have lost every parameter after the first
       `&`. */
    openUrl(`${origin}/index.html`);
  }
}

if (hasWindow) {
  /* The first BrowserWindow constructed adopts the window the runtime opened
     and navigates it at our handler. Constructing a second one opens a new
     window, so this is written once and never in a loop. */
  const win = new Deno.BrowserWindow({
    title: WINDOW_TITLE,
    width: 1440,
    height: 940,
    /* No minimum is set because Deno 2.9.7's BrowserWindowOptions has no
       minimum-size field — every candidate name (minWidth, minInnerWidth,
       minSize, minimumSize, minWindowWidth) is rejected by `deno check`. The
       window is therefore free to be dragged narrow, and the app's own
       responsive rules are what have to hold at the bottom of that range. */
  });

  bindAll(win);

  /* Windows draws the caption light unless the app asks for dark, which on a
     dark instrument is a white strip along the top of the window. Asking is a
     foreign function call: no process, nothing to hide. */
  if (Deno.build.os === "windows") {
    const dark = () => darkTitleBar(WINDOW_TITLE);
    /* El título llega a Windows después de que la ventana existe, así que la
       primera mirada puede volver vacía. */
    let first = dark();
    for (let i = 0; i < 6 && !first.dark; i++) {
      await new Promise((s) => setTimeout(s, 250));
      first = dark();
    }
    await bootLog(
      `titlebar dark=${first.dark} chrome=${first.chrome}${first.reason ? " " + first.reason : ""}`,
    );
    /* The caption can keep the light paint until the window gets an event, and
       its first load is that event. */
    win.addEventListener("load", dark);

    /* La barra de tareas no lee el nombre del archivo: lee la ventana. Windows
       toma el icono de la ventana por mensaje, y el título llega un rato
       después, así que se insiste. */
    (async () => {
      for (let i = 0; i < 10; i++) {
        const r = setWindowIcon(WINDOW_TITLE);
        if (r.ok) {
          await bootLog("icono windows ok");
          break;
        }
        if (i === 9) await bootLog(`icono windows fallo ${r.reason || ""}`);
        await new Promise((s) => setTimeout(s, 300));
      }
      /* El icono no se sostiene solo: el motor vuelve a pintar el marco cuando
         la página carga y lo pierde. Se pide otra vez en cada carga. */
      win.addEventListener("load", () => setWindowIcon(WINDOW_TITLE));
    })();
  }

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
  const where = hasWindow ? "" : "  (sin ventana)";
  console.log(`Aurora Agente Personal Financiero en ${origin}${where}${webViewNote ? "  — " + webViewNote : ""}`);
  await bootLog(
    `start origin=${origin} window=${hasWindow} platform=${Deno.build.os}` +
      (webViewNote ? ` note="${webViewNote}"` : ""),
  );
}
