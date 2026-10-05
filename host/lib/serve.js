import { BUILD_MODE } from '../../shared/build-mode.js';
/**
 * Static host for the instrument.
 *
 * `Deno.serve` needs no port here: under `deno desktop` the runtime picks a
 * loopback address, publishes it as DENO_SERVE_ADDRESS and points the window
 * at it. The file graph under the project root is served byte-for-byte, so
 * `index.html` and the 34 modules in `src/` are exactly the ones the browser
 * dev server and the Playwright suite run against. The instrument does not
 * know which host it booted on, and that is the point — the same product
 * under three runtimes has to be the same product.
 *
 * JSDoc rather than TypeScript: this repo also type-checks its browser code
 * with `tsc`, and a `tsconfig.json` has no way to see the Deno globals or the
 * deno.json import map, so every Deno reference here would be reported as an
 * undefined name by a checker that is wrong about this file. `deno check
 * --checkJs` validates the same annotations with the right globals.
 */

/** @type {Record<string,string>} */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",
  /* ONNX Runtime's models. ORT streams them itself, so the type is only
     ever reported, never interpreted — octet-stream is the honest one. */
  ".onnx": "application/octet-stream",
  ".gz": "application/gzip",
  ".txt": "text/plain; charset=utf-8",
};

/** Cross-origin isolation, so OCR gets threads.
 *
 *  ONNX Runtime's threaded build needs `SharedArrayBuffer`, and the browser
 *  only exposes that to a cross-origin-isolated document. These two headers
 *  are what grant it. The code checks `crossOriginIsolated` rather than
 *  assuming, so a host that cannot send them still works on one thread — this
 *  is a speed header, never a correctness one. Every resource Aurora loads
 *  is same-origin or a data URI, so `require-corp` costs nothing.
 *
 *  @type {Record<string,string>} */
const ISOLATION = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
};

/* serve.js lives in host/lib/, so the project root is two levels up. `../`
   resolved to host/ itself: the server started, answered, and 404'd every
   real asset — index.html, the modules, the demo CSV. Nothing about the
   response said "wrong directory", it just looked like an empty package.

   The same expression is also correct inside the compiled app, and that is not
   a coincidence worth breaking. In a `deno compile`/`deno desktop` binary
   `import.meta.url` is a path inside the payload's virtual filesystem, so
   this resolves to the root of that snapshot — and `--include` in the build
   task is what decides whether the snapshot has anything in it. Without those
   flags the packaged window opened on "404 — no está en el paquete" while
   the headless build served the whole product: identical code, two different
   filesystems. */
const ROOT = new URL("../../", import.meta.url);

import { route } from "./api.js";
import { openaiRoute } from "./openai.js";

/** @param {string} p */
function mimeOf(p) {
  const i = p.lastIndexOf(".");
  return i < 0 ? "application/octet-stream" : (MIME[p.slice(i).toLowerCase()] ?? "application/octet-stream");
}

/**
 * Resolve a URL path to a file inside the root, or null.
 *
 * The desktop host serves from an embedded snapshot of the project, and a
 * `..` that escapes it is not a 404 — it is a read of something the user
 * never asked us to show. Reject before touching the filesystem.
 *
 * @param {string} path
 * @returns {URL|null}
 */
export function resolve(path) {
  let rel;
  try {
    rel = decodeURIComponent(path.split("?")[0].split("#")[0]);
  } catch {
    return null; // malformed percent-encoding
  }
  if (rel === "/" || rel === "") rel = "/index.html";
  if (rel.includes("\0")) return null;

  const out = new URL("." + rel, ROOT);
  if (out.protocol !== "file:") return null;
  // `new URL` already collapses `..`, so the only way left to escape is an
  // absolute-looking path; compare against the root either way.
  if (!out.href.startsWith(ROOT.href)) return null;
  return out;
}

/** @type {Map<string, {at: number, body: Uint8Array<ArrayBuffer>}>} */
const CACHE = new Map();
/** Short TTL: it keeps a packaged app from re-reading 34 modules on every
 *  navigate without ever serving a stale file after an edit. */
const TTL = 4000;

/** @param {URL} url
 *  @returns {Promise<Uint8Array<ArrayBuffer>|null>} */
async function body(url) {
  const key = url.href;
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.body;
  try {
    const stat = await Deno.stat(url);
    if (!stat.isFile) return null;
    const bytes = await Deno.readFile(url);
    /* The bytes. Caching `body` — the function — instead made the second
       request for any file return the function itself, which `new Response`
       coerced to its own source: the packaged app served JavaScript text
       where a module was expected. Nothing caught it because the browser
       build runs scripts/static-server.mjs, not this. */
    CACHE.set(key, { at: Date.now(), body: bytes });
    return bytes;
  } catch {
    return null;
  }
}

const notFound = () =>
  new Response("404 — no está en el paquete", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

/** @param {Request} req */
export async function handler(req) {
  // A Request that reached a server always carries a parsed url, but this
  // handler is also reachable from tests with a hand-built Request, and an
  // unparseable url should be a 404 rather than a crash that takes the window
  // down with it.
  let parsed;
  try {
    parsed = new URL(req.url);
  } catch {
    return notFound();
  }
  const pathname = parsed.pathname;
  if(pathname === '/api/app-mode') return Response.json({ mode:Deno.env.get('AV_MODE') || BUILD_MODE, demoEnabled:(Deno.env.get('AV_MODE') || BUILD_MODE) === 'development' && Deno.env.get('AV_DEMO') !== '0' }, { headers:{ 'cache-control':'no-store' } });
  if (pathname !== "/healthz") console.error("[req]", req.method, pathname);
  if (pathname === "/healthz") return new Response("ok", { headers: { "content-type": "text/plain" } });

  /* A native window is the one place where a JavaScript error is invisible to
     the person who launched it: the window renders, the error does not appear
     anywhere, and the app underneath is dead. There is no devtools and no
     console to read. So the page ships one line that posts anything thrown,
     and the host prints it where stdout is kept. */
  if (pathname === "/__diag" && req.method === "POST") {
    try {
      const entry = JSON.parse((await req.text()) || "{}");
      console.error("[diag]", entry.kind, entry.text);
    } catch {
      console.error("[diag] unreadable");
    }
    return new Response("ok", { headers: { "content-type": "text/plain" } });
  }

  /* The bridge, before the filesystem. Under `deno desktop` the webview has
     these functions injected and never reaches this route; under a headless
     `deno task app` this is how the page gets them, which is what makes both
     runtimes the same host instead of one of them being short six tools. */
  const openai = await openaiRoute(req, parsed);
  if(openai) return openai;
  const bridge = await route(req, parsed);
  if (bridge.handled) return bridge.res ?? notFound();

  // Anything that is not the instrument itself is the embedded 404 rather than
  // a directory listing: this server is local-only and is never a browsable
  // filesystem.
  const target = resolve(pathname);
  if (!target) return notFound();

  const bytes = await body(target);
  if (bytes === null) return notFound();
  return new Response(bytes, {
    headers: {
      "content-type": mimeOf(target.pathname),
      "cache-control": "no-store",
      // Cross-origin isolation, so OCR gets threads. See ISOLATION above: a
      // speed header, and the code copes without it.
      ...ISOLATION,
      // The instrument loads no remote script, style or frame. Saying so here
      // means a future edit that adds one fails loudly in the packaged app
      // instead of quietly working on the machine that made it.
      //
      // `wasm-unsafe-eval` is ONNX Runtime's whole reason for being here: it
      // compiles a WASM module at load, and `default-src 'self'` refuses that
      // with "Compiling or instantiating WebAssembly module violates the
      // following Content Security policy". So the packaged app could not read
      // a scanned statement at all, while every test passed — the development
      // server sent no policy at all, so nothing there could catch it.
      //
      // It is the narrowest grant that fixes it: `wasm-unsafe-eval` permits
      // WebAssembly compilation and nothing else. It does NOT enable `eval()`
      // or `new Function()`, and it does not loosen `default-src`, so the
      // guarantee above still holds — no remote script, ever.
      "content-security-policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' https:; frame-src 'none'; worker-src 'self' blob:; font-src 'self';",
      "x-content-type-options": "nosniff",
    },
  });
}
