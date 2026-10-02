/**
 * The host side of the agent's tool surface.
 *
 * Every binding returns a plain object with an `ok` field and never throws
 * across the boundary. A binding that throws reaches the webview as a bare
 * `{name, message, stack}`, which is a fine thing for a crash and a terrible
 * thing for a tool result: the model would have to guess whether "NotFound"
 * meant "no such statement" or "the host is broken". Failures here are
 * values, and the tool layer turns them into sentences.
 *
 * The names match `src/agent/sdk/bridge.js` exactly. That file is the
 * contract; this one is the implementation.
 */

/** @param {string} msg */
const fail = (msg, extra = {}) => ({ ok: false, reason: msg, ...extra });

/**
 * @param {any} bytes
 * @returns {Uint8Array|null}
 */
function asBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  // JSON round-trips arrive as an object with numeric keys; the structured
  // clone path sends a real Uint8Array, so this is the fallback, not the norm.
  if (bytes && typeof bytes === "object") {
    const keys = Object.keys(bytes).map(Number).filter((n) => Number.isInteger(n));
    if (keys.length) {
      keys.sort((a, b) => a - b);
      return new Uint8Array(keys.map((k) => bytes[k]));
    }
  }
  return null;
}

/**
 * @param {Deno.BrowserWindow} win
 */
export function bindAll(win) {
  /** What this app is running on. The tool layer uses it to explain, before
   *  the user asks, that six of the tools need the installed app. */
  win.bind("env", async () => ({
    ok: true,
    host: "deno-desktop",
    os: Deno.build.os,
    arch: Deno.build.arch,
    version: Deno.desktopVersion || "dev",
    cwd: "app",
  }));

  /* ---- acquiring statements -------------------------------------- */
  win.bind("pick_statements", async () => {
    const { openStatements } = await import("./lib/dialog.js");
    const picked = await openStatements();
    if (!picked.ok) return fail(picked.reason || "no hay diálogo nativo", { paths: [] });
    if (!picked.paths.length) return { ok: true, paths: [], cancelled: true };
    const { readPicked } = await import("./lib/dialog.js");
    const files = await readPicked(picked.paths);
    return {
      ok: true,
      cancelled: false,
      files: files.map((f) => ({ path: f.path, name: f.name, ok: f.ok, size: f.size, reason: f.reason })),
    };
  });

  win.bind("read_statements", async (args) => {
    const { readPicked } = await import("./lib/dialog.js");
    const paths = Array.isArray(args?.paths) ? args.paths : [];
    if (!paths.length) return fail("No me diste ninguna ruta.");
    const files = await readPicked(paths);
    return { ok: true, files };
  });

  /* ---- decoding ----------------------------------------------------- */
  win.bind("pdf_items", async (args) => {
    const bytes = asBytes(args?.bytes);
    if (!bytes) return fail("No llegó el archivo.");
    try {
      const { pdf_items } = await import("./lib/parse.js");
      const res = await pdf_items(bytes);
      /* A PDF with zero text runs is the interesting case, not an error: it is
         a scan, and the caller has to switch to OCR rather than report an
         empty statement. */
      return { ok: true, pages: res.pages, items: res.items, empty: res.items.length === 0 };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  });

  win.bind("pdf_png", async (args) => {
    const bytes = asBytes(args?.bytes);
    if (!bytes) return fail("No llegó el archivo.");
    const pages = Array.isArray(args?.pages) && args.pages.length ? args.pages : [1];
    try {
      const { pdf_png } = await import("./lib/parse.js");
      const images = await pdf_png(bytes, pages, Math.min(300, Math.max(72, Number(args?.dpi) || 150)));
      return { ok: true, images };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  });

  win.bind("workbook_sheets", async (args) => {
    const bytes = asBytes(args?.bytes);
    if (!bytes) return fail("No llegó el archivo.");
    try {
      const { workbook_sheets } = await import("./lib/parse.js");
      const sheets = await workbook_sheets(bytes);
      return { ok: true, sheets };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  });

  win.bind("ocr_pdf", async (args) => {
    const bytes = asBytes(args?.bytes);
    if (!bytes) return fail("No llegó el archivo.");
    const pages = Array.isArray(args?.pages) && args.pages.length ? args.pages : [1];
    try {
      const { ocr_pdf } = await import("./lib/ocr.js");
      return await ocr_pdf(bytes, pages, Math.min(300, Math.max(150, Number(args?.dpi) || 200)));
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  });

  /* ---- the ChatGPT session ----------------------------------------- */
  win.bind("host_id", async () => {
    const { hostId } = await import("./lib/auth.js");
    return { ok: true, id: await hostId() };
  });

  win.bind("token_get", async () => {
    const { readAuth } = await import("./lib/auth.js");
    return { ok: true, auth: await readAuth() };
  });

  win.bind("token_put", async (args) => {
    if (!args?.auth || typeof args.auth !== "object") return fail("No me diste una sesión.");
    try {
      const { writeAuth } = await import("./lib/auth.js");
      await writeAuth(args.auth);
      return { ok: true };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  });

  win.bind("token_clear", async () => {
    const { clearAuth } = await import("./lib/auth.js");
    await clearAuth();
    return { ok: true };
  });

  win.bind("redirect_uri", async () => {
    const { REDIRECT_URI } = await import("./lib/auth.js");
    return { ok: true, uri: REDIRECT_URI };
  });

  win.bind("oauth_open", async (args) => {
    const url = String(args?.url || "");
    // Only https, and only to OpenAI's own host: this binding exists to hand a
    // URL to the system browser, and an unrestricted one would be a way to ask
    // the user's desktop to open anything at all.
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return fail("Esa no es una dirección válida.");
    }
    if (parsed.protocol !== "https:") return fail("Sólo abro direcciones https.");
    if (!/(^|\.)openai\.com$/.test(parsed.hostname)) return fail("Sólo abro direcciones de openai.com.");
    const { openExternal } = await import("./lib/auth.js");
    openExternal(url);
    return { ok: true };
  });

  win.bind("oauth_await", async (args) => {
    const state = String(args?.state || "");
    if (!state) return fail("No me diste el state de este intento.");
    try {
      const { awaitCallback } = await import("./lib/auth.js");
      const got = await awaitCallback(state, Math.min(600_000, Math.max(10_000, Number(args?.timeoutMs) || 180_000)));
      if (!got) return { ok: false, reason: "timeout", reason_es: "No volví a recibir el enlace. Podés intentar de nuevo." };
      return { ok: true, code: got.code, state: got.state };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  });
}

export { asBytes, fail };
