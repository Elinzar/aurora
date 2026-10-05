#!/usr/bin/env node
/**
 * Servidor estático mínimo para servir el prototipo original
 * (asistente-financiero.html) en tests de paridad. Puerto por argv.
 */
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.argv[2] || 4000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  /* pdf.js ships as an ES module. Served as `application/octet-stream` the
     browser refuses to `import()` it, and the failure surfaces as "this PDF
     could not be opened" rather than as a MIME type. */
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.csv': 'text/csv; charset=utf-8',
  /* ORT's WASM runtime, and the ONNX models it streams. Both fell through
     to octet-stream, and for a streaming `WebAssembly.instantiate` that is
     a hard error with a very quiet message. */
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.onnx': 'application/octet-stream',
  /* The typefaces the artifact carries. Under nosniff a font served as
     octet-stream is refused, and the app falls back to whatever the host
     happens to have — the exact non-self-containment this product forbids. */
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** OCR runs ONNX Runtime's threaded build, which needs
 *  `SharedArrayBuffer`, which the browser only exposes to a
 *  cross-origin-isolated page. These two headers are what make the document
 *  isolated. Without them the code falls back to a single thread on its own
 *  (`crossOriginIsolated` is checked, not assumed) — so this is a speed
 *  header, never a correctness one, and it is safe here because every
 *  resource the app loads is same-origin or a data URI. */
const ISOLATION = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp'
};

/** The SAME policy the Deno host sends, verbatim.
 *
 * This was the reason the packaged app could not read a scanned statement
 * while the whole suite was green: the host sent `default-src 'self'`, ONNX
 * Runtime needs `wasm-unsafe-eval` to compile its WASM module, and the
 * development server sent no policy at all — so the tests exercised a
 * runtime that does not exist on the user's machine.
 *
 * A development server that is more permissive than the product is worse than
 * no server: it makes every test a lie about the shipped thing. Same bytes,
 * same headers, same failure. `scripts/static-server.mjs` and
 * `host/lib/serve.js` must be changed together. */
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; " +
  "style-src 'self' 'unsafe-inline'; connect-src 'self' https:; frame-src 'none'; worker-src 'self' blob:; " +
  "font-src 'self';";

createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (urlPath === '/api/app-mode') {
    const mode = process.env.AV_MODE === 'production' ? 'production' : 'development';
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...ISOLATION });
    res.end(JSON.stringify({ mode, demoEnabled:mode === 'development' && process.env.AV_DEMO !== '0' }));
    return;
  }

  /* The agent's bridge, answered the way the protocol says when there is no
     host behind the page. It used to fall through to the filesystem and 404,
     which is a correct HTTP status and a wrong answer: the bridge treats a
     404 as "no host" and carries on, but the browser logs a failed resource
     on every single load, and a console full of 404s is how a real fault
     stops being visible. A dev server with no host is not an error, it is
     the normal case for `npm run dev`. */
  if (urlPath.startsWith('/api/bridge/')) {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...ISOLATION });
    res.end(JSON.stringify({ ok: false, noHost: true, reason: 'no-host' }));
    return;
  }

  /* The directory root is the app, the same as the desktop host. `join(ROOT,'/')`
     is the root *directory*, which is not a file, so it fell through to a 404 —
     and the whole suite navigates to /index.html explicitly, so nothing noticed.
     A human who types the port gets a blank page. */
  const filePath = normalize(join(ROOT, urlPath === '/' ? '/index.html' : urlPath));
  if (!filePath.startsWith(normalize(ROOT))) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) throw new Error('not a file');
    res.writeHead(200, {
      'content-type': MIME[extname(filePath)] || 'application/octet-stream',
      ...ISOLATION,
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff'
    });
    res.end(readFileSync(filePath));
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(PORT, () => {
  console.log(`static server: http://localhost:${PORT}/`);
});
