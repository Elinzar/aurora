import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(await Deno.readTextFile(join(root, "deno.json")));
if (!/^\d+\.\d+\.\d+$/.test(config.version)) {
  throw new Error("Installer needs a numeric major.minor.patch version.");
}
const target = "x86_64-pc-windows-msvc";
const payload = join(root, "prod", "aurora-veil-" + target);
const output = join(root, "prod", `Aurora-${config.version}-windows-x64-setup.exe`);
const compiler = Deno.env.get("MAKENSIS") || "makensis";
const prerequisite = join(root, "prod", "MicrosoftEdgeWebview2Setup.exe");
const response = await fetch("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
if (
  !response.ok || new URL(response.url).protocol !== "https:" ||
  !new URL(response.url).hostname.endsWith(".microsoft.com")
) {
  throw new Error("Microsoft WebView2 download failed.");
}
const runtime = new Uint8Array(await response.arrayBuffer());
if (runtime[0] !== 0x4d || runtime[1] !== 0x5a) throw new Error("Invalid WebView2 bootstrapper.");
await Deno.writeFile(prerequisite, runtime);
const build = await new Deno.Command(Deno.execPath(), {
  cwd: root,
  args: ["task", "build:prod", "--target", target],
  stdout: "inherit",
  stderr: "inherit",
}).spawn().status;
if (!build.success) throw new Error("Production build failed; no installer produced.");
const define = Deno.build.os === "windows" ? "/D" : "-D";
const result = await new Deno.Command(compiler, {
  cwd: root,
  args: [
    define + "VERSION=" + config.version,
    define + "PAYLOAD=" + payload,
    define + "OUTPUT=" + output,
    define + "WEBVIEW=" + prerequisite,
    join(root, "packaging", "windows", "aurora.nsi"),
  ],
  stdout: "inherit",
  stderr: "inherit",
}).spawn().status;
if (!result.success) throw new Error("NSIS failed. Install NSIS 3 and set MAKENSIS if not on PATH.");
const bytes = await Deno.readFile(output);
if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) throw new Error("Installer is not a Windows executable.");
const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((v) =>
  v.toString(16).padStart(2, "0")
).join("");
await Deno.writeTextFile(output + ".sha256", hash + "  " + output.split(/[\\/]/).at(-1) + "\n");
console.log("Windows installer: " + output + "\nSHA-256: " + hash);
