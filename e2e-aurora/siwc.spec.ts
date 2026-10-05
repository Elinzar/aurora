/**
 * 21 · Sign in with ChatGPT — the wire, not the UI.
 *
 * The flow broke silently for a long time: nothing asserted what goes out on
 * the network, so a grant type OpenAI does not implement looked like an
 * OpenAI error. These read the CODE, never a comment about it.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

declare const AV: { sdk: Record<string, any> };

/** Source with comments and block comments removed, so prose can never pass a rule. */
function code(rel: string): string {
  const raw = readFileSync(fileURLToPath(new URL("../" + rel, import.meta.url)), "utf8");
  return raw.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
}

const attempt = { state: "s", nonce: "n", challenge: "c", method: "S256" };
const URL_APP = "http://localhost:4321/index.html";
const base = { redirect_uri: "http://127.0.0.1:1455/auth/callback", scope: "openid", host_id: "urn:uuid:host-1", name_hint: "Aurora Veil" };

test.describe("21 · Sign in with ChatGPT", () => {
  test("21.1 no grant type OpenAI rejects appears in any code", () => {
    /* This is the exact error the user hit: "Invalid value:
       'client_credentials'". This flow only exchanges an authorization_code
       or a refresh_token. */
    for (const f of ["src/agent/sdk/oauth.js", "src/agent/sdk/ui.js", "host/lib/auth.js"]) {
      expect(code(f), f).not.toMatch(/client_credentials/);
      expect(code(f), f).not.toMatch(/client_secret/);
      expect(code(f), f).not.toMatch(/'\/oauth\/(authorize|token)'/);
    }
  });

  test("21.2 there is no separate registration call to make", async ({ page }) => {
    /* OpenAI has no registration endpoint here: the issued `oaiapp_…` id
       arrives in the callback, and that is the only place it comes from. */
    expect(code("src/agent/sdk/oauth.js")).not.toMatch(/dynamicClient/);
    await page.goto(URL_APP, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    expect(await page.evaluate(() => AV.sdk.issuedFrom({ client_id: "oaiapp_x" }))).toBe("oaiapp_x");
    expect(await page.evaluate(() => AV.sdk.issuedFrom({}))).toBe("");
    expect(await page.evaluate(() => AV.sdk.issuedFrom(null))).toBe("");
  });

  test("21.3 the endpoints are the account routes", () => {
    const o = code("src/agent/sdk/oauth.js");
    expect(o).toContain("/api/accounts/authorize");
    expect(o).toContain("/api/accounts/oauth/token");
  });

  test("21.4 first registration carries the hint and the host id", async ({ page }) => {
    await page.goto(URL_APP, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    const url = await page.evaluate((cfg) => AV.sdk.authorizeUrl(cfg.b, cfg.a), {
      a: attempt,
      b: { ...base, client_id: "dynamic_agent_client", first_registration: true },
    });
    const u = new URL(url as string);
    expect(u.origin + u.pathname).toBe("https://auth.openai.com/api/accounts/authorize");
    expect(u.searchParams.get("client_id")).toBe("dynamic_agent_client");
    expect(u.searchParams.get("agent_name_hint")).toBe("Aurora Veil");
    expect(u.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:host-1");
    expect(u.searchParams.get("resource")).toBe("https://api.openai.com/v1");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("nonce")).toBe("n");
    /* "Do not substitute with localhost" — the redirect must be 127.0.0.1. */
    expect(u.searchParams.get("redirect_uri")).toBe(base.redirect_uri);
  });

  test("21.5 a returning sign-in keeps the host id and drops the naming hint", async ({ page }) => {
    await page.goto(URL_APP, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    const url = await page.evaluate((cfg) => AV.sdk.authorizeUrl(cfg.b, cfg.a), {
      a: attempt,
      b: {
        ...base,
        client_id: "oaiapp_already",
        first_registration: false,
        id_token: "eyJhbG.old.id",
        login_hint: "persona@example.com",
      },
    });
    const u = new URL(url as string);
    expect(u.searchParams.get("client_id")).toBe("oaiapp_already");
    /* Re-sending the naming hint re-opens the naming screen instead of
       letting a known host back in. */
    expect(u.searchParams.get("agent_name_hint")).toBeNull();
    /* But the host id is REQUIRED every time: it is what identifies THIS
       installation, and the docs say to send the same value for the same
       host. Gating it behind first registration meant a returning host was
       not identifiable at all. */
    expect(u.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:host-1");
    /* The documented "expected returning sign-in": with the retained id
       token the account selector is skipped entirely. */
    expect(u.searchParams.get("id_token_hint")).toBe("eyJhbG.old.id");
    expect(u.searchParams.get("login_hint")).toBe("persona@example.com");
    expect(u.searchParams.get("resource")).toBe("https://api.openai.com/v1");
  });

  test("21.5b a first registration never sends account hints", async ({ page }) => {
    /* There is no account yet, so there is nothing to hint. Sending an empty
       hint would be a blank selector rather than the naming screen. */
    await page.goto(URL_APP, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    const url = await page.evaluate((cfg) => AV.sdk.authorizeUrl(cfg.b, cfg.a), {
      a: attempt,
      b: { ...base, client_id: "dynamic_agent_client", first_registration: true, id_token: "x", login_hint: "y" },
    });
    const u = new URL(url as string);
    expect(u.searchParams.get("id_token_hint")).toBeNull();
    expect(u.searchParams.get("login_hint")).toBeNull();
    expect(u.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:host-1");
  });

  test("21.8 the plan permission is read from the grant, not from the toggle", async ({ page }) => {
    /* A request is not a grant. The person can approve the sign-in and
       decline to let the app spend their subscription, and if the app reads
       its own toggle it believes it has permission it does not have. */
    await page.goto(URL_APP, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    /* A Set does not survive the JSON round-trip out of page.evaluate —
       it arrives as {}. Return an array, which is the shape we assert on. */
    const granted = await page.evaluate((s) => Array.from(AV.sdk.grantedScopes(s)), "openid profile email chatgpt.tokens.use.direct");
    expect((granted as string[]).sort()).toEqual(["chatgpt.tokens.use.direct", "email", "openid", "profile"]);
    expect(await page.evaluate((s) => AV.sdk.planGranted(s), "openid profile email")).toBe(false);
    expect(await page.evaluate((s) => AV.sdk.planGranted(s), "openid profile email chatgpt.tokens.use.direct")).toBe(true);
    /* An identity token with no plan scope grants nothing — the specific
       case where a verified id_token is not enough on its own. */
    expect(await page.evaluate((s) => AV.sdk.planGranted(s), "")).toBe(false);
    expect(await page.evaluate((s) => AV.sdk.planGranted(s), undefined)).toBe(false);
  });

  test("21.9 a session with no verified identity is never stored", () => {
    /* Downgrading to "signed in, unattributed" would hand the app a session
       it cannot attribute to a person — and still act on it. */
    const ui = code("src/agent/sdk/ui.js");
    expect(ui).toMatch(/no-id-token/);
    expect(ui).toMatch(/typeof tokens\.id_token !== 'string'/);
    /* The identity claims are read after verification, not instead of it. */
    expect(ui).toContain("verifyIdToken");
  });

  test("21.10 the id token must carry sub, exp and iat", () => {
    /* The website flow names them required. Without `sub` the token verifies
       perfectly and identifies nobody. */
    const o = code("src/agent/sdk/oauth.js");
    expect(o).toMatch(/typeof claims\.sub !== 'string'/);
    expect(o).toMatch(/typeof claims\.exp !== 'number'/);
    expect(o).toMatch(/typeof claims\.iat !== 'number'/);
    /* And a few seconds of clock skew, so a token inside its own lifetime
       on OpenAI's clock is not reported as expired. */
    expect(o).toMatch(/clockTolerance/);
  });

  test("21.11 the id token lives in the keystore, not in the readable file", () => {
    /* It is retained on purpose — it is the `id_token_hint` for the next
       sign-in — which makes it exactly as much a credential as the other
       two, and it was being written to auth.json in the clear. */
    const h = code("host/lib/auth.js");
    expect(h).toMatch(/\["id_token", "auth-id"\]/);
    /* Every secret is named there, so one place decides what is locked. */
    expect(h).toMatch(/\["access_token", "auth-access"\]/);
    expect(h).toMatch(/\["refresh_token", "auth-refresh"\]/);
  });

  test("21.12 the issued client id survives the bridge", () => {
    /* auth.js collects it; if the binding drops it, a first registration can
       never complete no matter what the page does — the id exists nowhere
       else, before or after. This was exactly that bug. */
    const b = code("host/bindings.js");
    expect(b).toMatch(/client_id:\s*got\.client_id \|\| ""/);
  });

  test("21.13 a refusal is reported as a refusal", () => {
    /* access_denied is an answer. Collapsing it into "I never heard back"
       sends the user to debug an app that did precisely what they asked. */
    const a = code("host/lib/auth.js");
    expect(a).toMatch(/settle\(\{ code: "", state, denied: err \}\)/);
    /* And state is still checked first: somebody else's denial must not be
       echoed into this app's UI. */
    expect(a).toMatch(/state !== want/);
    expect(code("host/bindings.js")).toMatch(/"denied"/);
  });

  test("21.6 the loopback listener returns the issued id", () => {
    /* Without this the page has no way to learn its own client id. */
    const h = code("host/lib/auth.js");
    expect(h).toMatch(/client_id:\s*url\.searchParams\.get\("client_id"\)/);
    expect(h).not.toMatch(/["']localhost["']/);
    expect(h).toContain("1455");
  });

  test("21.7 a callback id that differs from the saved one is refused", () => {
    /* Silently adopting it would rebind this host to another account. */
    const ui = code("src/agent/sdk/ui.js");
    expect(ui).toContain("client-mismatch");
    expect(ui).toContain("registration-incomplete");
    expect(ui).toContain("issuedFrom(got)");
  });
});