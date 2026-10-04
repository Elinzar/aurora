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

  test("21.5 a returning sign-in sends neither hint", async ({ page }) => {
    await page.goto(URL_APP, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.sdk);
    const url = await page.evaluate((cfg) => AV.sdk.authorizeUrl(cfg.b, cfg.a), {
      a: attempt,
      b: { ...base, client_id: "oaiapp_already", first_registration: false },
    });
    const u = new URL(url as string);
    expect(u.searchParams.get("client_id")).toBe("oaiapp_already");
    /* Re-sending the hint re-opens the naming screen instead of returning. */
    expect(u.searchParams.get("agent_name_hint")).toBeNull();
    expect(u.searchParams.get("ext_agent_host_id")).toBeNull();
    expect(u.searchParams.get("resource")).toBe("https://api.openai.com/v1");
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