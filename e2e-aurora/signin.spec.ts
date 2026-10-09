import { test, expect } from '@playwright/test';
import { generateKeyPairSync, sign as nodeSign, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { pathToFileURL } from 'node:url';
import { decryptCredentials } from '../shared/credential-envelope.js';

/* ================================================================
   SIGN IN WITH CHATGPT, DE PRINCIPIO A FIN
   ------------------------------------------------------------
   El turno anterior terminó diciendo "no lo corrí de punta a punta,
   necesita tu cuenta". Eso era cierto y era incompleto: de todo el
   protocolo, sólo dos cosas le pertenecen a la cuenta —la página de
   consentimiento de OpenAI y su par de llaves—. Todo lo demás es
   código nuestro y se puede ejercitar de verdad.

   Así que acá se reemplazan exactamente esas dos:

     · la página de authorize  → un `xdg-open` falso que lee la URL que
       el host le pasó y vuelve al callback igual que lo haría el
       navegador, con el MISMO code, el MISMO state y el `client_id`
       emitido — que es la única forma de que ese id exista.
     · el par de llaves de OpenAI → un RSA de 2048 generado en el test.

   Y queda real, sin tocar:

     · el listener de loopback en 127.0.0.1:1455 y su comparación de state
     · el canje code→token, y cada parámetro que sale por el cable
     · la verificación RS256 con WebCrypto contra el JWKS
     · la escritura en disco del host
     · la decisión de la app sobre si la sesión existe

   La aserción que importa más es la última de la 22.5: un id_token
   firmado con OTRA llave tiene que ser rechazado. Si el test pasara
   con cualquier firma, estaría probando que existe una función llamada
   verificar, no que verifique.
   ================================================================ */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 4396;
const base = `http://127.0.0.1:${PORT}`;
const ISSUER = 'https://auth.openai.com';
const ISSUED = 'oaiapp_test_aurora_veil_0001';

const b64u = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A key pair that behaves like OpenAI's: private here, public in the JWKS. */
function makeIssuer(kid: string){
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  return {
    kid,
    jwk: { ...jwk, kid, alg: 'RS256', use: 'sig' },
    /** An RS256 ID token, signed for real. */
    mint(claims: Record<string, unknown>){
      const head = b64u(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
      const body = b64u(Buffer.from(JSON.stringify(claims)));
      const sig = b64u(nodeSign('RSA-SHA256', Buffer.from(head + '.' + body), privateKey));
      return head + '.' + body + '.' + sig;
    },
    /** The verifier for a challenge this issuer never issued, for the negative. */
    digest: (s: string) => createHash('sha256').update(s).digest('base64url'),
  };
}

type Session = { access_token?: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string };
type Spawned = { child: ChildProcess; cfg: string; dir: string; stderr: () => string; setIssuer: (handler: (route: any) => any) => void };

/**
 * The real Deno host, on its own port, with its own throwaway config dir.
 *
 * `XDG_CONFIG_HOME` is what decides where the session lands, so pointing it at
 * a temp dir means this test cannot read — or clobber — anybody's real session.
 *
 * The two guards are not ceremony. A host left over from a previous run holds
 * the port, the new spawn dies on EADDRINUSE, and every request then goes to
 * the OLD process — which has neither the new binding nor the fix under test.
 * That failure mode looks exactly like "the feature is broken", and it cost a
 * whole run before it was noticed.
 */
async function startHost(opts: { openScript: string; port?: number; secretStore?: boolean }): Promise<Spawned> {
  const port = opts.port || PORT;
  for (const p of [port, 1455]) {
    let taken = false;
    try { await fetch(`http://127.0.0.1:${p}/`, { signal: AbortSignal.timeout(1200) }); taken = true; } catch { /* nothing there */ }
    expect(taken, `el puerto ${p} lo tiene algo abierto. Matá el proceso viejo: pgrep -af 'host/main[.]js'`).toBe(false);
  }
  const dir = mkdtempSync(join(tmpdir(), 'av-signin-'));
  const cfg = join(dir, 'cfg');
  writeFileSync(join(dir, 'xdg-open'), opts.openScript);
  chmodSync(join(dir, 'xdg-open'), 0o755);
  // Isolate the host from the developer's actual Secret Service as well. Most
  // tests exercise the safe memory-only fallback; the persistence test below
  // uses this private store so it can verify an encrypted token rotation.
  const secretDir = join(dir, 'secret-store');
  const secretScript = opts.secretStore
    ? [
        '#!/bin/sh',
        'set -eu',
        'root=' + JSON.stringify(secretDir),
        'command="$1"; shift',
        "name=''",
        'while [ "$#" -gt 0 ]; do',
        '  if [ "$1" = "name" ]; then shift; name="$1"; fi',
        '  shift',
        'done',
        'file="$root/$name"',
        'case "$command" in',
        '  store) mkdir -p "$root"; cat > "$file" ;;',
        '  lookup) [ -f "$file" ] || exit 1; cat "$file" ;;',
        '  clear) rm -f "$file" ;;',
        '  *) exit 2 ;;',
        'esac',
        ''
      ].join('\n')
    : '#!/bin/sh\nexit 1\n';
  writeFileSync(join(dir, 'secret-tool'), secretScript);
  chmodSync(join(dir, 'secret-tool'), 0o755);
  let issuer: (route: any) => any = route => route.abort();
  const mockServer = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    const url = new URL(req.url || '/', 'http://localhost').searchParams.get('url') || '';
    try {
      await issuer({ request:() => ({ url:() => url, postData:() => body }),
        fulfill:async (value: any) => { res.writeHead(value.status || 200, { 'content-type':value.contentType || 'application/json' }); res.end(value.body || ''); },
        abort:async () => { res.writeHead(502); res.end('{}'); } });
    } catch(error) { res.writeHead(500); res.end(JSON.stringify({ error:String(error) })); }
  });
  await new Promise<void>(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  servers.add(mockServer);
  const mockPort = (mockServer.address() as any).port;
  const entry = join(dir, 'entry.js');
  writeFileSync(entry, `import { chatgptSession } from ${JSON.stringify(pathToFileURL(join(ROOT, 'host/lib/chatgpt-session.js')).href)};
import { invoke } from ${JSON.stringify(pathToFileURL(join(ROOT, 'host/bindings.js')).href)};
chatgptSession((name, args) => invoke(name, args, true), (url, init) => fetch('http://127.0.0.1:${mockPort}/?url=' + encodeURIComponent(url), init));
await import(${JSON.stringify(pathToFileURL(join(ROOT, 'host/main.js')).href)});`);
  const child = spawn('deno', ['run', '-A', entry], {
    cwd: ROOT,
    env: { ...process.env, PATH: dir + ':' + (process.env.PATH || ''), AV_PORT: String(port), XDG_CONFIG_HOME: cfg },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.add(child);
  let stderr = '';
  child.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });

  let up = false;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/index.html`)).ok) { up = true; break; } } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  expect(up, 'el host tiene que levantar en ' + port + '. stderr: ' + stderr.slice(-400)).toBe(true);

  /* And it is THIS host answering, not a leftover. `oauth_arm` is new, so
     its absence proves the request went somewhere else. */
  const probe: any = await (await fetch(`http://127.0.0.1:${port}/api/bridge/oauth_arm`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: '' }),
  })).json();
  expect(probe.ok === false && typeof probe.reason === 'string',
    'el host que contesta tiene que ser el de este test: ' + JSON.stringify(probe)).toBe(true);

  return { child, cfg, dir, stderr: () => stderr, setIssuer:handler => { issuer = handler; } };
}

/** The script that stands in for the browser the host opens. */
const browserScript = (code: string) => `#!/usr/bin/env bash
printf '%s\\n' "$1" >> "$AV_AUTHORIZE_LOG"
node -e '
const u = new URL(process.argv[1]);
if (u.pathname !== "/api/accounts/authorize") process.exit(3);
http = require("http");
const q = new URLSearchParams({ code: process.argv[2], state: u.searchParams.get("state") || "", client_id: process.argv[3] });
http.get("http://127.0.0.1:1455/auth/callback?" + q.toString(), r => { r.resume(); r.on("end", () => process.exit(0)); }).on("error", () => process.exit(4));
' "$1" "${code}" "${ISSUED}"
`;

/** A token response with a genuinely signed ID token. */
function tokenBody(issuer: ReturnType<typeof makeIssuer>, opts: {
  nonce: string; sub?: string; email?: string; scope?: string; clientId?: string;
}): Session {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: 'sk-sess-access-token',
    refresh_token: 'sess-refresh-token',
    expires_in: 3600,
    scope: opts.scope ?? 'openid profile email',
    id_token: issuer.mint({
      iss: ISSUER,
      aud: opts.clientId ?? ISSUED,
      sub: opts.sub ?? 'user-aurora-0001',
      email: opts.email ?? 'persona@ejemplo.com',
      name: 'Aurora Test',
      nonce: opts.nonce,
      iat: now,
      exp: now + 3600,
    }),
  };
}

/**
 * The nonce the app generated for this attempt, read off the wire.
 *
 * Read from the log rather than passed in, because the token request can
 * arrive before the test's own `await` has resumed — the host resolves the
 * callback and the page exchanges the code while the test is still parked in
 * its poll. Handing the mint an empty nonce fails for a reason that has
 * nothing to do with the code under test.
 */
function readNonce(): string {
  const log = process.env.AV_AUTHORIZE_LOG as string;
  if (!log || !existsSync(log)) return '';
  const lines = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
  /* The LAST one. Every attempt mints a fresh nonce — that is the product
     being right, since a nonce reused across attempts cannot detect a replay
     of the one it was issued for — so on a second sign-in the first line's
     nonce is stale. */
  const last = lines[lines.length - 1];
  if (!last) return '';
  return new URL(last).searchParams.get('nonce') || '';
}

/** Sign in through the same entry point the button uses. */
async function signInFromApp(page: import('@playwright/test').Page){
  return page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    return sdk.signIn();
  });
}

/** The first authorize URL the host handed to the browser. */
async function sentAuthorize(): Promise<URL> {
  await expect.poll(async () => {
    const log = process.env.AV_AUTHORIZE_LOG as string;
    return existsSync(log) ? (readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length) : 0;
  }, { timeout: 20_000 }).toBeGreaterThan(0);
  const log = process.env.AV_AUTHORIZE_LOG as string;
  const first = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)[0];
  return new URL(first);
}

test.describe.configure({ mode: 'serial' });

const running = new Set<ChildProcess>();
const servers = new Set<Server>();
/* A failed assertion skips the `kill` at the end of a test, and an orphaned
   host on a fixed port is what the next run then talks to instead of its own. */
test.afterEach(() => {
  for (const c of running) { try { c.kill('SIGKILL'); } catch { /* already gone */ } }
  running.clear();
  for(const server of servers) server.close();
  servers.clear();
});

/* ------------------------------------------------------------ */

test('22.1 · el primer registro llega completo a donde tiene que llegar', async ({ page }) => {
  const good = makeIssuer('kid-good');
  const authorizeLog = join(mkdtempSync(join(tmpdir(), 'av-')), 'authorize.log');
  process.env.AV_AUTHORIZE_LOG = authorizeLog;
  const host = await startHost({ openScript: browserScript('code-primer-registro') });
  const tokenRequests: string[] = [], browserOpenAIRequests: string[] = [];
  page.on('request', req => { if(new URL(req.url()).hostname.endsWith('openai.com')) browserOpenAIRequests.push(req.url()); });
  host.setIssuer( async (route) => {
    const req = route.request();
    if (req.url().includes('/api/accounts/oauth/token')) {
      tokenRequests.push(req.postData() || '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(tokenBody(good, { nonce: readNonce() })) });
    }
    if (req.url().includes('/.well-known/jwks.json')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ keys: [good.jwk] }) });
    }
    return route.abort();
  });

  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV?.sdk?.signIn);

  const pending = signInFromApp(page);
  const url = await sentAuthorize();
  expect(url.searchParams.get('nonce'), 'un nonce por intento, y no vacío').toBeTruthy();

  expect(url.origin + url.pathname, 'no es el /oauth/* genérico').toBe(ISSUER + '/api/accounts/authorize');
  expect(url.searchParams.get('response_type')).toBe('code');
  expect(url.searchParams.get('client_id'), 'el primer registro usa el cliente dinámico').toBe('dynamic_agent_client');
  expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:1455/auth/callback');
  expect(url.searchParams.get('redirect_uri')).not.toMatch(/localhost/);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect((url.searchParams.get('code_challenge') || '').length, 'un challenge S256').toBe(43);
  expect(url.searchParams.get('resource')).toBe('https://api.openai.com/v1');
  expect(url.searchParams.get('ext_agent_host_id'), 'identifica la instalación, siempre').toBeTruthy();
  /* A bare UUID here is the exact request OpenAI refuses — measured, not
     inferred: it answers `invalid_authorize_request` on this parameter and no
     page ever opens. It wants a URN. */
  expect(url.searchParams.get('ext_agent_host_id'), 'un URN, no un UUID pelado').toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
  expect(url.searchParams.get('agent_name_hint'), 'sólo en el registro inicial, con el nombre del producto').toBe('Aurora Agente Personal Financiero');
  expect(url.searchParams.get('id_token_hint'), 'no hay hint en el primer registro').toBeNull();

  const res: any = await pending;
  expect(res.ok, 'el registro tiene que completarse: ' + JSON.stringify(res)).toBe(true);
  expect(res.account?.email).toBe('persona@ejemplo.com');

  /* The exchange, byte for byte. A `client_credentials` in here is the exact
     error OpenAI answered with, so it is asserted absent rather than assumed. */
  expect(tokenRequests.length, 'un canje, uno solo').toBe(1);
  const body = new URLSearchParams(tokenRequests[0]);
  expect(body.get('grant_type'), 'este flujo nunca usa client_credentials').toBe('authorization_code');
  expect(body.get('client_id'), 'el canje usa el id EMITIDO, no el dinámico').toBe(ISSUED);
  expect(body.get('redirect_uri')).toBe('http://127.0.0.1:1455/auth/callback');
  expect(body.get('resource')).toBe('https://api.openai.com/v1');
  expect((body.get('code_verifier') || '').length, 'el verifier viaja siempre').toBe(43);
  expect(body.get('code')).toBe('code-primer-registro');

  /* And it reached the disk through the host's own store. */
  const authPath = join(host.cfg, 'aurora-veil', 'auth.json');
  expect(existsSync(authPath), 'la sesión tiene que estar en disco: ' + authPath).toBe(true);
  const raw = readFileSync(authPath, 'utf8');
  expect(raw).toContain(ISSUED);
  expect(raw).toContain('user-aurora-0001');

  /* If the platform keystore is unavailable, credentials stay in memory;
     the durable auth file must contain no token material. */
  expect(browserOpenAIRequests).toEqual([]);
  expect(res).not.toHaveProperty('access_token');
  expect(res.auth).not.toHaveProperty('refresh_token');
  expect(res.onDisk).toBe(false);
  expect(res.memoryOnly).toBe(true);
  expect(res.note).toMatch(/sólo en memoria/i);
  const where: any = await page.evaluate(async () => (window as any).AV.sdk.host('storage_report', {}));
  expect(where.ok).toBe(true);
  expect(where.keystore).toBe(false);
  expect(where.memoryOnly).toBe(true);
  expect(where.encrypted).toBe(false);
  expect(raw).not.toMatch(/access_token|refresh_token|id_token/);

  host.child.kill('SIGKILL');
});

test('22.2 · un token firmado con otra llave se rechaza', async ({ page }) => {
  /* The same flow, and the JWKS publishes only `kid-good`. A token minted by a
     different key pair is the one an attacker would hand you, and the payload
     of a token like that says everything right. If this passes, verification
     is decoration. */
  const good = makeIssuer('kid-good');
  const impostor = makeIssuer('kid-good');
  const authorizeLog = join(mkdtempSync(join(tmpdir(), 'av-')), 'authorize.log');
  process.env.AV_AUTHORIZE_LOG = authorizeLog;
  const host = await startHost({ openScript: browserScript('code-falso') });
  host.setIssuer( async (route) => {
    const req = route.request();
    if (req.url().includes('/oauth/token')) {
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(tokenBody(impostor, { nonce: readNonce() })) });
    }
    if (req.url().includes('jwks.json')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ keys: [good.jwk] }) });
    }
    return route.abort();
  });

  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV?.sdk?.signIn);
  const pending = signInFromApp(page);
  const res: any = await pending;

  expect(res.ok, 'una firma ajena no abre sesión').toBe(false);
  expect(res.reason).toBe('bad-token');
  expect(res.reason_es).toMatch(/firma/i);
  expect(existsSync(join(host.cfg, 'aurora-veil', 'auth.json')), 'nada se guarda de un token que no verificó').toBe(false);

  host.child.kill('SIGKILL');
});

test('22.3 · el permiso del plan sale del permiso OtorgADO, no del switch', async ({ page }) => {
  /* Sign in with the plan NOT granted, while the app's own toggle is on.
     The grant is OpenAI's answer; a switch in our settings has no authority
     over it, and a session that claims otherwise spends somebody's money. */
  const good = makeIssuer('kid-good');
  const authorizeLog = join(mkdtempSync(join(tmpdir(), 'av-')), 'authorize.log');
  process.env.AV_AUTHORIZE_LOG = authorizeLog;
  const host = await startHost({ openScript: browserScript('code-sin-plan') });
  /* The person's own preference is already ON: the switch says the app may
     spend their ChatGPT plan. OpenAI is about to grant identity only. */
  mkdirSync(join(host.cfg, 'aurora-veil'), { recursive: true });
  writeFileSync(join(host.cfg, 'aurora-veil', 'auth.json'), JSON.stringify({
    client_id: ISSUED, usePlan: true, account: { email: 'persona@ejemplo.com' },
  }));
  let planScopeAsked = '';
  host.setIssuer( async (route) => {
    const req = route.request();
    if (req.url().includes('/oauth/token')) {
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(tokenBody(good, { nonce: readNonce(), scope: 'openid profile email' })) });
    }
    if (req.url().includes('jwks.json')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ keys: [good.jwk] }) });
    }
    return route.abort();
  });

  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV?.sdk?.signIn);
  const pending = signInFromApp(page);
  const url = await sentAuthorize();
  planScopeAsked = url.searchParams.get('scope') || '';
  const res: any = await pending;

  expect(planScopeAsked, 'el switch pide el permiso, y OpenAI lo deniega').toContain('chatgpt.tokens.use.direct');
  expect(res.ok).toBe(true);
  expect(res.usePlan, 'identificarte no es permiso para gastar tu plan').toBe(false);
  /* Read as JSON, not matched as text: the file is written indented, so
     looking for `"usePlan":false` in it measures the pretty-printer. */
  const rec = JSON.parse(readFileSync(join(host.cfg, 'aurora-veil', 'auth.json'), 'utf8'));
  expect(rec.usePlan, 'lo que quedó guardado es lo que OpenAI otorgó').toBe(false);
  expect(rec.granted).toEqual(['openid', 'profile', 'email']);

  host.child.kill('SIGKILL');
});

test('22.4 · un rechazo del usuario es un rechazo, no un silencio', async ({ page }) => {
  /* `access_denied` arriving on a callback whose state matches is an answer.
     Reported as "no volví a escuchar", it sends a person to debug an app that
     did exactly what they asked. */
  const authorizeLog = join(mkdtempSync(join(tmpdir(), 'av-')), 'authorize.log');
  process.env.AV_AUTHORIZE_LOG = authorizeLog;
  const deny = `#!/usr/bin/env bash
printf '%s\\n' "$1" >> "$AV_AUTHORIZE_LOG"
node -e '
const u = new URL(process.argv[1]);
http = require("http");
const q = new URLSearchParams({ error: "access_denied", state: u.searchParams.get("state") || "" });
http.get("http://127.0.0.1:1455/auth/callback?" + q.toString(), r => { r.resume(); r.on("end", () => process.exit(0)); }).on("error", () => process.exit(4));
' "$1"
`;
  const host = await startHost({ openScript: deny });
  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV?.sdk?.signIn);

  const res: any = await signInFromApp(page);
  expect(res.ok).toBe(false);
  expect(res.reason).toBe('denied');
  expect(res.reason_es).toMatch(/no autorizaste/i);

  host.child.kill('SIGKILL');
});

test('22.5 · volver a entrar manda el hint y NO el nombre', async ({ page }) => {
  /* A second sign-in with an issued client id. Resending `agent_name_hint`
     re-opens OpenAI's naming screen instead of letting a known host back in —
     so the assertion is not "it is there" but "the other one is not". */
  const good = makeIssuer('kid-good');
  const authorizeLog = join(mkdtempSync(join(tmpdir(), 'av-')), 'authorize.log');
  process.env.AV_AUTHORIZE_LOG = authorizeLog;
  const host = await startHost({ openScript: browserScript('code-vuelta') });
  host.setIssuer( async (route) => {
    const req = route.request();
    if (req.url().includes('/oauth/token')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(tokenBody(good, { nonce: readNonce() })) });
    }
    if (req.url().includes('jwks.json')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ keys: [good.jwk] }) });
    }
    return route.abort();
  });

  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV?.sdk?.signIn);

  const first: any = await signInFromApp(page);
  expect(first.ok, 'el primer registro: ' + JSON.stringify(first)).toBe(true);

  const second: any = await signInFromApp(page);
  expect(second.ok, 'el regreso: ' + JSON.stringify(second)).toBe(true);

  const lines = readFileSync(authorizeLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => new URL(l));
  expect(lines.length, 'dos intentos, dos URLs').toBe(2);
  const back = lines[1];
  expect(back.searchParams.get('client_id'), 'ya no es el cliente dinámico').toBe(ISSUED);
  expect(back.searchParams.get('agent_name_hint'), 'el nombre sólo en el registro inicial').toBeNull();
  expect(back.searchParams.get('id_token_hint'), 'el hint del último token verificado').toBeTruthy();
  expect(back.searchParams.get('login_hint')).toBe('persona@ejemplo.com');
  expect(back.searchParams.get('ext_agent_host_id'), 'identifica la instalación, también al volver').toBeTruthy();

  host.child.kill('SIGKILL');
});

test('22.6 · requests share renewal, retain transient failures, and persist rotation', async ({ page }) => {
  const host = await startHost({ openScript: '#!/bin/sh\nexit 1\n', secretStore:true });
  mkdirSync(join(host.cfg, 'aurora-veil'), { recursive:true });
  const saved = Date.now() - 55 * 60_000;
  const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
  writeFileSync(join(host.cfg, 'aurora-veil', 'auth.json'), JSON.stringify({
    client_id:ISSUED, sub:'user', usePlan:true, scope,
    access_token:'old-access', refresh_token:'old-refresh', saved_at:saved, expires_at:saved + 3600_000
  }));
  let calls = 0;
  let failing = true;
  host.setIssuer( async route => {
    calls++;
    const body = new URLSearchParams(route.request().postData() || '');
    expect(body.get('resource')).toBe('https://api.openai.com/v1');
    expect(body.get('refresh_token')).toBe('old-refresh');
    await new Promise(resolve => setTimeout(resolve, 50));
    return route.fulfill({ status:failing ? 503 : 200, contentType:'application/json', body:JSON.stringify(failing
      ? { error:{ code:'temporarily_unavailable' } }
      : { access_token:'new-access', refresh_token:'new-refresh', expires_in:3600, scope }) });
  });
  await page.goto(base + '/index.html');
  await page.waitForFunction(async () => !!(await import(String('/src/agent/sdk/ui.js'))).SESSION?.authenticated);
  const first = await page.evaluate(async () => {
    const sdk = await import(String('/src/agent/sdk/ui.js'));
    const results = await Promise.all([sdk.liveSession(), sdk.liveSession()]);
    return { results, retained:sdk.SESSION.authenticated };
  });
  expect(calls).toBe(1);
  expect(first.results).toEqual([null, null]);
  expect(first.retained).toBe(true);
  failing = false;
  const second = await page.evaluate(async () => {
    const sdk = await import(String('/src/agent/sdk/ui.js'));
    return Promise.all([sdk.liveSession(), sdk.liveSession()]);
  });
  expect(calls).toBe(2);
  expect(second[0].authenticated).toBe(true);
  expect(second[0]).not.toHaveProperty('access_token');
  expect(second[1]).not.toHaveProperty('refresh_token');
  const stored = JSON.parse(readFileSync(join(host.cfg, 'aurora-veil', 'auth.json'), 'utf8'));
  expect(stored.credential_blob).toBeTruthy();
  expect(stored).not.toHaveProperty('refresh_token');
  expect(stored).not.toHaveProperty('access_token');
  const master = Buffer.from(readFileSync(join(host.dir, 'secret-store', 'chatgpt.encryption-key'), 'utf8'), 'base64');
  const credentials = JSON.parse(await decryptCredentials(ISSUED, stored.credential_blob, master));
  expect(credentials.refresh_token).toBe('new-refresh');
  expect(stored.saved_at).toBeGreaterThan(saved);
  expect(stored.expires_at - stored.saved_at).toBe(3600_000);
});

test('22.7 · returning sign-in rejects a different verified identity', async ({ page }) => {
  const good = makeIssuer('kid-good');
  process.env.AV_AUTHORIZE_LOG = join(mkdtempSync(join(tmpdir(), 'av-')), 'authorize.log');
  const host = await startHost({ openScript:browserScript('code-account-change') });
  let sub = 'original-account';
  host.setIssuer( async route => {
    if(route.request().url().includes('/oauth/token')) return route.fulfill({ status:200, contentType:'application/json',
      body:JSON.stringify(tokenBody(good, { nonce:readNonce(), sub })) });
    if(route.request().url().includes('jwks.json')) return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ keys:[good.jwk] }) });
    return route.abort();
  });
  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV?.sdk?.signIn);
  expect((await signInFromApp(page)).ok).toBe(true);
  sub = 'different-account';
  const result = await signInFromApp(page);
  expect(result.ok).toBe(false);
  expect(result.reason).toBe('account-mismatch');
  expect(JSON.parse(readFileSync(join(host.cfg, 'aurora-veil', 'auth.json'), 'utf8')).sub).toBe('original-account');
});

test('22.8 · a rejected saved client can be replaced without overlapping attempts', async ({ page }) => {
  const good = makeIssuer('kid-good');
  const log = join(mkdtempSync(join(tmpdir(), 'av-')), 'authorize.log');
  process.env.AV_AUTHORIZE_LOG = log;
  const host = await startHost({ openScript:browserScript('code-new-registration') });
  const file = join(host.cfg, 'aurora-veil', 'auth.json');
  mkdirSync(join(host.cfg, 'aurora-veil'), { recursive:true });
  writeFileSync(file, JSON.stringify({ client_id:'oaiapp_unavailable', sub:'old-account', access_token:'saved-access', usePlan:false }));
  host.setIssuer( async route => {
    if(route.request().url().includes('/oauth/token')) {
      // The old registration is preserved until the new exchange succeeds.
      expect(JSON.parse(readFileSync(file, 'utf8')).client_id).toBe('oaiapp_unavailable');
      return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(tokenBody(good, { nonce:readNonce(), sub:'new-account' })) });
    }
    if(route.request().url().includes('jwks.json')) return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ keys:[good.jwk] }) });
    return route.abort();
  });
  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!(window as any).AV?.sdk?.signIn);
  const results = await page.evaluate(async () => {
    const sdk = (window as any).AV.sdk;
    return Promise.all([sdk.signIn({ newRegistration:true }), sdk.signIn({ newRegistration:true })]);
  });
  expect(results.every(r => r.ok)).toBe(true);
  const urls = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
  expect(urls).toHaveLength(1);
  const query = new URL(urls[0]).searchParams;
  expect(query.get('client_id')).toBe('dynamic_agent_client');
  expect(query.has('id_token_hint')).toBe(false);
  expect(JSON.parse(readFileSync(file, 'utf8')).sub).toBe('new-account');
  expect(host.stderr()).toContain('"registration":true');
  expect(host.stderr()).not.toContain('saved-access');
});
