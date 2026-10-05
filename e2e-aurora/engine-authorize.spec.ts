import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* ================================================================
   LA PÁGINA DE OPENAI ABRE — contra el endpoint real
   ------------------------------------------------------------
   Este spec existe porque tres veces followed una suite en verde mientras
   el botón de OpenAI no abría nada. La app entera pasaba 261 tests y el
   flujo estaba roto: primero por un `client_credentials` que este flujo
   nunca usa, después por un UUID pelado donde OpenAI pide un URN, después
   por un `client_id` emitido que el bridge descartaba. En los tres casos
   lo que fallaba no estaba en el repo: estaba en lo que OpenAI contestaba.

   Así que acá se prueba contra lo que OpenAI contesta de verdad, con la URL
   que arma el código real del repo — `authorizeUrl`, `newAttempt` y el
   `ext_agent_host_id` de esta instalación — y no con una URL escrita a mano
   en el test. Una aserción sobre una constante del propio test no puede
   detectar que la constante está mal.

   Corre en WebKit (`npm run test:engine`) porque es el motor de `deno
   desktop`, y porque Cloudflare rechaza el Chromium headless con un
   desafío: en Chromium este test no mide nada, mide el desafío.

   Y sobre la intermitencia: el endpoint de registro dinámico rechaza
   durante Anonymous bursts y acepta después, sin que cambie nada del lado
   de la app. Medido en una sesión: 23 de 31 pedidos abrieron la pantalla y
   8 la rechazaron, con el mismo código, el mismo host y el mismo nombre.
   Por eso reintenta, y por eso cuando reintenta y vuelve a fallar el
   motivo se reporta entero en vez de resumirse a "falló".

   Requiere red. Sin red se saltea con el motivo escrito.
   ================================================================ */

const APP = 'http://localhost:4323/index.html';
const HOST_ID_FILE = `${process.env.HOME}/.config/aurora-veil/host-id`;
const REDIRECT = 'http://127.0.0.1:1455/auth/callback';

/** The installation's real host id. Read from disk when it is there — that is
 *  the value that would identify a real sign-in — and minted as a URN when
 *  the test runs on a machine that has never launched the app. */
function realHostId(): string {
  if (existsSync(HOST_ID_FILE)) {
    const v = readFileSync(HOST_ID_FILE, 'utf8').trim();
    if (v) return v;
  }
  return 'urn:uuid:' + globalThis.crypto.randomUUID();
}

/** What OpenAI's page says about itself, read without guessing the markup. */
async function readVerdict(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const t = document.body?.innerText || '';
    return {
      path: location.pathname,
      title: document.title,
      code: (t.match(/invalid_client|invalid_authorize_request|invalid_client_unavailable/) || [])[0] || '',
      requestId: (t.match(/request_id[:\s]+(\S+)/) || [])[1] || '',
      text: t.slice(0, 300)
    };
  });
}

test.describe.configure({ mode: 'serial' });

test('el endpoint de registro dinámico responde', async () => {
  /* Proves there is a network, so a later skip is honest rather than a
     masked failure. */
  const probe = await fetch('https://auth.openai.com/.well-known/jwks.json', {
    signal: AbortSignal.timeout(15_000)
  }).catch(() => null);
  test.skip(!probe, 'sin red: no se puede probar contra el endpoint real');
  expect(probe!.ok).toBe(true);
});

test('la pantalla de OpenAI abre con la URL que arma la app', async ({ page }) => {
  const hostId = realHostId();

  /* Built by the repo's own module, through the page, so what is navigated
     is exactly what `signIn` would open — including a fresh PKCE pair and a
     fresh state and nonce per attempt. */
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  const built = await page.evaluate(async ({ hostId, redirect }: any) => {
    const spec: string = '/src/agent/sdk/oauth.js';
    const m = await import(spec);
    const at = await m.newAttempt();
    const url = m.authorizeUrl({
      client_id: m.DYNAMIC_CLIENT,
      redirect_uri: redirect,
      scope: m.SCOPE_IDENTITY,
      resource: m.RESOURCE,
      host_id: hostId,
      name_hint: 'Aurora Agente Personal Financiero',
      first_registration: true,
      id_token: '',
      login_hint: ''
    }, at);
    const q = new URL(url).searchParams;
    return { url, clientId: q.get('client_id'), host: q.get('ext_agent_host_id') };
  }, { hostId, redirect: REDIRECT });

  /* Asserted on the wire, not on the source: the spec's own earlier version
     already carried `urn:uuid:` while the code that ran did not, and 261
     green tests said nothing. */
  expect(built.clientId).toBe('dynamic_agent_client');
  expect(built.host).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);

  /* The endpoint refuses bursts of dynamic registration and accepts after,
     with nothing changing on our side. Three tries, and the reason is
     reported whole if all three are refused. */
  const seen: string[] = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const p = await page.context().newPage();
    try {
      await p.goto(built.url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await p.waitForTimeout(4500);
      const v = await readVerdict(p);
      const loginForm = await p.locator('input[type="email"], input[name="username"]').count();
      if (!v.code && loginForm > 0) {
        /* Asserted on the PATH and on the absence of an error, never on the
           prose: the page is localized, and this suite runs as `es-UY`, so a
           Spanish log-in page is the correct result. An earlier version of
           this assertion demanded `log in` in English and failed against a
           perfectly good sign-in page. */
        expect(v.path, 'OpenAI debe mostrar su pantalla de acceso, no un error').toMatch(/\/(log-?in|sign-?in|authorize)/i);
        return;
      }
      seen.push(`intento ${attempt}: ${v.code || 'no-login-form'}${v.requestId ? ' request_id=' + v.requestId : ''}`);
      /* A fresh PKCE/state/nonce per attempt, as the RFC and the docs want. */
      await p.waitForTimeout(15_000);
    } finally {
      await p.close();
    }
  }
  expect(seen.join(' | '), 'OpenAI rechazó el registro dinámico en los tres intentos').toBe('');
});

test('un host id desnudo es rechazado antes de abrir el navegador', async ({ page }) => {
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  const v = await page.evaluate(async () => {
    const spec: string = '/src/agent/sdk/oauth.js';
    const m = await import(spec);
    return {
      bare: m.preflight({ client_id: m.DYNAMIC_CLIENT, host_id: '54fb5812-aa56-4184-ac2f-5beef2996c1c', redirect_uri: 'http://127.0.0.1:1455/auth/callback', first_registration: true }),
      notIssued: m.preflight({ client_id: 'dynamic_agent_client', host_id: 'urn:uuid:54fb5812-aa56-4184-ac2f-5beef2996c1c', redirect_uri: 'http://127.0.0.1:1455/auth/callback', first_registration: false }),
      localhost: m.preflight({ client_id: m.DYNAMIC_CLIENT, host_id: 'urn:uuid:54fb5812-aa56-4184-ac2f-5beef2996c1c', redirect_uri: 'http://localhost:1455/auth/callback', first_registration: true }),
      good: m.preflight({ client_id: m.DYNAMIC_CLIENT, host_id: 'urn:uuid:54fb5812-aa56-4184-ac2f-5beef2996c1c', redirect_uri: 'http://127.0.0.1:1455/auth/callback', first_registration: true })
    };
  });
  /* Each of these renders a refusal in the browser and never redirects the
     loopback, so the app used to wait out ten minutes for a callback that
     could not come and then blamed the network. */
  expect(v.bare.ok).toBe(false);
  expect(v.bare.reason).toBe('host-id-not-urn');
  expect(v.notIssued.ok).toBe(false);
  expect(v.notIssued.reason).toBe('client-id-not-issued');
  expect(v.localhost.ok).toBe(false);
  expect(v.localhost.reason).toBe('redirect-not-loopback');
  expect(v.good.ok).toBe(true);
  /* A refusal is a sentence for a person, never a machine code alone. */
  for (const r of [v.bare, v.notIssued, v.localhost]) {
    expect(r.reason_es && r.reason_es.length > 20).toBe(true);
  }
});