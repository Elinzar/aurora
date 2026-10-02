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
  /* tesseract's WASM core, and the gzipped English model it loads. Both
     were falling through to octet-stream, which for a `WebAssembly`
     streaming instantiate is a hard error with a very quiet message. */
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.traineddata': 'application/octet-stream',
};

createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  /* The agent's bridge, answered the way the protocol says when there is no
     host behind the page. It used to fall through to the filesystem and 404,
     which is a correct HTTP status and a wrong answer: the bridge treats a
     404 as "no host" and carries on, but the browser logs a failed resource
     on every single load, and a console full of 404s is how a real fault
     stops being visible. A dev server with no host is not an error, it is
     the normal case for `npm run dev`. */
  if (urlPath.startsWith('/api/bridge/')) {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, noHost: true, reason: 'no-host' }));
    return;
  }

  const filePath = normalize(join(ROOT, urlPath));
  if (!filePath.startsWith(normalize(ROOT))) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) throw new Error('not a file');
    res.writeHead(200, { 'content-type': MIME[extname(filePath)] || 'application/octet-stream' });
    res.end(readFileSync(filePath));
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(PORT, () => {
  console.log(`static server: http://localhost:${PORT}/asistente-financiero.html`);
});