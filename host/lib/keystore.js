/*
 * The platform credential store.
 * ---------------------------------------------------------------
 * Aurora stores ChatGPT session credentials on a personal machine.
 * These previously lived in a
 * JSON file under `~/.config/aurora-veil`, protected by `0600` — which
 * is a *file* permission, not a *secret*. Anything running as that user
 * can read it: a browser extension, a backup agent, a stray `cat` in a
 * shell history, another app's crash reporter.
 *
 * The native host uses each platform's store to protect one random master
 * key. Credentials themselves are encrypted with that key before the
 * crash-safe auth metadata file is updated. If no OS store is available,
 * credentials stay in process memory only; no plaintext file fallback exists.
 *
 * The supported stores are:
 *
 *   macOS    Keychain, via `/usr/bin/security`
 *   Windows  Credential Manager, via the `PasswordVault` WinRT API
 *   Linux    the Secret Service (GNOME Keyring, KWallet), via
 *            `secret-tool` from libsecret
 *
 * Linux and Windows receive secret values over stdin rather than in process
 * arguments. This module reports honestly when no OS store works.
 */

const SERVICE = "aurora-veil";

import { b64 } from "../../shared/bytes.js";

/**
 * @param {string[]} cmd
 * @param {Record<string,string>} [env]
 * @returns {Promise<{ code:number, out:string }>}
 */
async function run(cmd, env) {
  const p = new Deno.Command(cmd[0], {
    args: cmd.slice(1),
    stdout: "piped",
    stderr: "piped",
    env: env || undefined,
  });
  const out = await p.output();
  const text = new TextDecoder().decode(out.stdout);
  return { code: out.code, out: out.success ? text : text + new TextDecoder().decode(out.stderr) };
}

function platform() {
  const os = (Deno.build.os || "linux");
  if (os === "darwin") return "macos";
  if (os === "windows") return "windows";
  return "linux";
}

/* ---------------------------------------------------------------
   macOS — the login Keychain
   --------------------------------------------------------------- */

/** @param {string} name @param {string} value */
async function putMac(name, value) {
  const r = await run([
    "security", "add-generic-password",
    "-a", SERVICE, "-s", SERVICE + "/" + name,
    "-D", "application password", "-j", "Aurora Agente Personal Financiero",
    "-w", value, "-U",
  ]);
  /* The exit code, not an unconditional true: `security` fails when the
     keychain is locked, and a write that did not happen must not be
     reported as one that did. */
  return r.code === 0;
}

/** @param {string} name */
async function getMac(name) {
  const r = await run(["security", "find-generic-password", "-a", SERVICE, "-s", SERVICE + "/" + name, "-w"]);
  return r.code === 0 ? r.out.trim() : null;
}

/** @param {string} name */
async function delMac(name) {
  await run(["security", "delete-generic-password", "-a", SERVICE, "-s", SERVICE + "/" + name]);
  return true;
}

/* ---------------------------------------------------------------
   Linux — the Secret Service through libsecret's CLI
   --------------------------------------------------------------- */

/** @param {string} name @param {string} value */
async function putLinux(name, value) {
  // `secret-tool` reads the secret from stdin, so it never appears in the
  // process table where any other local user could read it with `ps`.
  const p = new Deno.Command("secret-tool", {
    args: ["store", "--label=Aurora Agente Personal Financiero", "service", SERVICE, "name", name],
    stdin: "piped", stdout: "null", stderr: "null",
  });
  const child = p.spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(value));
  await writer.close();
  const out = await child.output();
  return out.success;
}

/** @param {string} name */
async function getLinux(name) {
  const r = await run(["secret-tool", "lookup", "service", SERVICE, "name", name]);
  return r.code === 0 && r.out.trim() ? r.out.trim() : null;
}

/** @param {string} name */
async function delLinux(name) {
  await run(["secret-tool", "clear", "service", SERVICE, "name", name]);
  return true;
}

/* ---------------------------------------------------------------
   Windows — Credential Manager through the WinRT password vault
   --------------------------------------------------------------- */

/**
 * PowerShell is used rather than a native binding so the host stays a
 * single-file program with no build step, which is the whole reason it
 * runs under `deno desktop`.
 *
 * The value is sent over stdin, never put in the process arguments or script
 * text, so PowerShell cannot parse credential characters as code.
 *
 * @param {string} script
 */
function ps(script) {
  const types = '$ErrorActionPreference = "Stop"; [void][Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime]; [void][Windows.Security.Credentials.PasswordCredential,Windows.Security.Credentials,ContentType=WindowsRuntime]; ';
  return ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", types + script];
}

/** @param {string} name @param {string} value */
async function putWindows(name, value) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$value = [Console]::In.ReadToEnd()',
    '$v = New-Object Windows.Security.Credentials.PasswordVault',
    `$c = New-Object -TypeName Windows.Security.Credentials.PasswordCredential -ArgumentList @("${SERVICE}", "${SERVICE}/${name}", $value)`,
    '$v.Add($c)',
  ].join('; ');
  const command = ps(script);
  const child = new Deno.Command(command[0], { args:command.slice(1), stdin:'piped', stdout:'null', stderr:'null' }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(value)); await writer.close();
  return (await child.output()).success;
}

/** @param {string} name */
async function getWindows(name) {
  const script = [
    '$v = New-Object Windows.Security.Credentials.PasswordVault',
    `$c = $v.Retrieve("${SERVICE}", "${SERVICE}/${name}")`,
    '$c.RetrievePassword()',
    '[Console]::Out.Write($c.Password)',
  ].join("; ");
  const r = await run(ps(script));
  return r.code === 0 && r.out ? r.out : null;
}

/** @param {string} name */
async function delWindows(name) {
  const script = [
    '$v = New-Object Windows.Security.Credentials.PasswordVault',
    `$c = $v.Retrieve("${SERVICE}", "${SERVICE}/${name}")`,
    '$v.Remove($c)',
  ].join("; ");
  await run(ps(script));
  return true;
}

const BACKEND = {
  macos: { put: putMac, get: getMac, del: delMac },
  linux: { put: putLinux, get: getLinux, del: delLinux },
  windows: { put: putWindows, get: getWindows, del: delWindows },
};

/** @type {{ ok:boolean, backend:string, reason?:string } | null} */
let probed = null;

/**
 * Whether this machine actually has a usable store. Probed once, by
 * running the reader for a name that does not exist: a missing binary and
 * a locked keyring both have to be discovered by asking, not assumed.
 */
export async function probe() {
  if (probed) return probed;
  const which = BACKEND[platform()];
  if (!which) { probed = { ok:false, backend:"none", reason:"plataforma desconocida" }; return probed; }
  /* A LOOKUP proves nothing about a STORE.
     `which.get()` cannot throw for a key that was never set — every backend
     here answers "not found" with null — so probing by lookup reported a
     working keystore on a machine where `secret-tool` exists but cannot reach
     a Secret Service daemon. The app then deleted the session from its own
     file on the strength of that probe, and the credentials existed nowhere.
     A person signs in, everything works, and the next launch is signed out.
     So the probe WRITES, reads back, and deletes. */
  const scratch = "aurora-veil-probe-" + crypto.randomUUID();
  try {
    const wrote = await which.put(scratch, "probe");
    if (!wrote) throw new Error("el almacén no aceptó la escritura");
    const back = await which.get(scratch);
    if (back !== "probe") throw new Error("lo que se guardó no es lo que se escribió");
    probed = { ok:true, backend:platform() };
  } catch (e) {
    const msg = String((/** @type {any} */ (e) && /** @type {any} */ (e).message) || e);
    probed = {
      ok:false, backend:"none",
      reason: platform() === "linux"
        ? "el Secret Service no respondió. Si falta, instalá libsecret-tools (secret-tool), las credenciales no se guardan en disco."
        : msg,
    };
  } finally {
    try { await which.del(scratch); } catch { /* nothing to clean */ }
  }
  return probed;
}

/**
 * @param {string} name
 * @param {string} value
 * @returns {Promise<{ stored:boolean, where:string, reason?:string }>}
 */
export async function secretPut(name, value) {
  const p = await probe();
  if(p.ok){
    /* The ANSWER is the write's, not the probe's. The probe can be true while
       the write fails — a daemon that went away, a store that is read-only —
       and reporting `stored` from the probe is how a credential ends up
       deleted from the file and stored nowhere. */
    const ok = await BACKEND[p.backend].put(name, value);
    if (!ok) return { stored:false, where:"ninguno", reason: "el almacén del sistema rechazó la escritura" };
    return { stored:true, where:p.backend };
  }
  return { stored:false, where:"ninguno", reason: p.reason };
}

/** @param {string} name */
export async function secretGet(name) {
  const p = await probe();
  if(!p.ok) return null;
  try { return await BACKEND[p.backend].get(name); } catch { return null; }
}

/** @param {string} name */
export async function secretDelete(name) {
  const p = await probe();
  if(!p.ok) return false;
  try { await BACKEND[p.backend].del(name); return true; } catch { return false; }
}

export { platform, SERVICE };
