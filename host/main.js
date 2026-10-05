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
    title: "Aurora Agente Personal Financiero",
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

  /* ------------------------------------------------- session config ---
     A native window has no place to paste a key: there is no dev server
     console, no settings dialog you can reach before the app boots, and the
     two obvious answers are both wrong. Writing the key into the platform
     credential store from a test would install a credential on somebody's
     machine as a side effect of running one. Putting it in the page's
     `localStorage` is the thing `setKey` refuses to do on purpose.

     So the host can hand the window a key that exists only in memory, for
     as long as the window lives. `configure(patch, { persist: false })` is
     the only route to it, so the key never reaches `localStorage`, never
     reaches the keystore, and is gone the moment the window closes. This is
     how the real-model tests drive the actual `deno desktop` window rather
     than a browser pretending to be one. */
  const key = Deno.env.get("AV_AGENT_KEY");
  const model = Deno.env.get("AV_AGENT_MODEL");
  if (key) {
    console.error(
      "[av agent] session key for " + (model || "default") +
        " — in memory only, nothing stored",
    );
  }

  /* One question, asked in the window's own engine, printed to stdout.
     The whole point of a native window is that it is the one runtime the
     suite cannot reach: WebKitGTK, the packaged CSP, the real network. A
     green suite run against Chromium says nothing about any of that. */
  const smoke = Deno.env.get("AV_AGENT_SMOKE");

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
  /* Wait for the app to be the thing that exists before touching it: the
     window is pointed at the page and the page's modules are still
     evaluating. `executeJs` on a page with no `AV` is not an error worth
     reporting — it is the first second of boot. */
  let ready = 0;
  const arm = setInterval(async () => {
    if (ready || !key) return;
    try {
      const r = /** @type {{ok: boolean, value?: string}} */ (
        await win.executeJs(
          "(window.AV && AV.sdk) ? 'yes' : null",
        )
      );
      if (!r || r.ok !== true || r.value !== "yes") return;
      const cfg = JSON.stringify({
        provider: "openrouter",
        model: model || "",
        openrouterKey: key,
        openrouterModel: model || "",
      });
      const c = await win.executeJs(
        "AV.sdk.configure(" + cfg + ", {persist:false}); 'ok'",
      );
      ready = 1;
      console.error("[av agent] configured · " + JSON.stringify(c));
    } catch {
      /* Mid-navigation. The next tick finds the page again. */
    }
  }, 400);

  /* One question, asked in the window's own engine, answered over the log.
     The whole point of a native window is that it is the one runtime the
     suite cannot reach: WebKitGTK, the packaged CSP, the real network. A
     green suite run against Chromium says nothing about any of that.

     It cannot come back through `executeJs`: that call does not await, and a
     Promise comes back as `{"ok":false,"value":"Unsupported result type"}` —
     which is exactly what it did, so the window ran a real turn against a
     real model and the answer was discarded. The page's own log is the
     channel that works: the pump above already drains it every 900ms and
     prints it where stdout survives. So the page logs the answer and the
     host only has to read what it already reads. */
  if (smoke) {
    /* Several questions, asked in order, separated by `||`.
     * ------------------------------------------------------------
     * One window run used to be one question, which meant that verifying
     * the agent's file intake in the real app cost a second compile and
     * a second window — and a compile is minutes. A chain costs neither:
     * the same packaged binary, the same WebKitGTK, the same real model,
     * asking in sequence the way a person would.
     *
     * The whole chain lives in the PAGE, not here. It was first written
     * host-side, recursing as soon as `executeJs` returned — and
     * `executeJs` returns the moment the script returns 'sent', long
     * before `ask()` settles, so question two was fired while question
     * one was still reading a file off disk. `executeJs` also cannot await
     * a promise of its own ("Unsupported result type"), so the sequence
     * can only be awaited where the promise is. Each result carries its
     * turn index so the test can tell the answers apart.
     */
    const QUESTIONS = String(smoke).split("||").map((q) => q.trim()).filter(Boolean);
    let started = false;
    const ask = setInterval(() => {
      if (started || !ready) return;
      started = true;
      clearInterval(ask);
      try {
        win.executeJs(
          "(async function(){var qs=" + JSON.stringify(QUESTIONS) + ";" +
            "for(var i=0;i<qs.length;i++){" +
              "AV.log.log('smoke','asked['+i+']: '+qs[i]);" +
              "try{var r=await AV.sdk.ask(qs[i]);" +
                "AV.log.log('smoke',JSON.stringify({i:i,ok:r&&r.ok===true,text:(r&&r.text)||''," +
                  "steps:((r&&r.steps)||[]).map(function(s){return s.name+':'+s.ok;})," +
                  "reason:(r&&r.reason_es)||''}));" +
              "}catch(e){AV.log.log('smoke',JSON.stringify({i:i,ok:false," +
                "reason:String((e&&e.message)||e)}));}" +
            "}" +
            "return 'chain-started';})()"
        ).catch((e) => console.error("[av smoke] threw: " + (e?.message ?? e)));
      } catch (e) {
        console.error("[av smoke] threw: " + (/** @type {any} */ (e)?.message ?? e));
      }
    }, 500);
  }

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
    clearInterval(arm);
  });
}

if (import.meta.main) {
  console.log(`Aurora Agente Personal Financiero en ${origin}${hasWindow ? "" : "  (headless)"}`);
}
