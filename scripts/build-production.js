import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditProduction } from "./production-audit.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_DIR = join(ROOT, "prod");
const TARGETS = new Set([
  "aarch64-apple-darwin",
  "x86_64-apple-darwin",
  "x86_64-pc-windows-msvc",
  "aarch64-unknown-linux-gnu",
  "x86_64-unknown-linux-gnu",
]);

function targetFromArgs(args) {
  const at = args.indexOf("--target");
  if (at < 0) {
    if (args.length) throw new Error("Usage: deno task build:prod [--target <supported-triple>]");
    return null;
  }
  if (args.length !== 2 || at !== 0 || !TARGETS.has(args[1])) {
    throw new Error("Unsupported target. Use one of: " + [...TARGETS].join(", "));
  }
  return args[1];
}

async function copyTree(source, target) {
  await Deno.mkdir(target, { recursive: true });
  for await (const entry of Deno.readDir(source)) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory) await copyTree(from, to);
    else if (entry.isFile) await Deno.copyFile(from, to);
  }
}

async function copyFile(name, target) {
  await Deno.copyFile(join(ROOT, name), join(target, name));
}

async function removeIfExists(path) {
  try {
    await Deno.remove(path, { recursive: true });
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

const target = targetFromArgs(Deno.args);
const name = target ? "aurora-veil-" + target : "aurora-veil";
const output = join(OUTPUT_DIR, name);
await Deno.mkdir(OUTPUT_DIR, { recursive: true });

/* Build in a sibling staging directory, so a failed compiler leaves the last
   working package intact. The final app directory keeps the same name during
   compilation; Deno uses it to name the launcher and support files. */
const stage = await Deno.makeTempDir({ dir: OUTPUT_DIR, prefix: ".production-" });
const source = join(stage, "source");
const stagedOutput = join(stage, basename(output));
try {
  for (const directory of ["host", "src", "vendor", "shared", "assets"]) {
    await copyTree(join(ROOT, directory), join(source, directory));
  }
  for (const file of ["index.html", "deno.json", "deno.lock"]) await copyFile(file, source);

  /* The app has a static import of demoExtract, so preserve the module's API
     with a zero-data implementation. The generated sample code and all root
     test fixtures stay out of the production snapshot. */
  await Deno.writeTextFile(
    join(source, "shared", "build-mode.js"),
    "// Pinned by scripts/build-production.js in the production source snapshot.\nexport const BUILD_MODE = 'production';\n",
  );
  await Deno.writeTextFile(
    join(source, "src", "data", "demo.js"),
    "// Production keeps the import contract without shipping the sample generator.\nexport function demoExtract(){ return []; }\n",
  );

  console.log("Production snapshot audit:", await auditProduction(source));

  const args = [
    "desktop",
    "--allow-read",
    "--allow-write",
    "--allow-net",
    "--allow-env",
    "--allow-run",
    "--allow-sys",
    /* The Windows credential store calls the Data Protection API in
       crypt32.dll instead of launching PowerShell. That is a foreign
       function call, and Deno gates it. */
    "--allow-ffi",
    "--exclude-unused-npm",
    "--include",
    "index.html",
    "--include",
    "host",
    "--include",
    "src",
    "--include",
    "vendor",
    "--include",
    "shared",
    /* El icono del ejecutable. Windows lo muestra en el Explorador, en el menú
       de inicio y en la barra de tareas, y lo lee del archivo, no de la
       ventana: sin esto, el ejecutable sale sin icono propio. */
    "--icon",
    "assets/brand/app-icon.ico",
  ];
  if (target) args.push("--target", target);
  args.push("--output", stagedOutput, "host/main.js");

  console.log("Building production desktop app" + (target ? " for " + target : "") + "…");
  const result = await new Deno.Command(Deno.execPath(), {
    args,
    cwd: source,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    env: { AV_MODE: "production" },
  }).output();
  if (result.code !== 0) throw new Error("deno desktop exited with status " + result.code);

  await removeIfExists(output);
  await Deno.rename(stagedOutput, output);
  console.log("Production app written to " + output);
} finally {
  await removeIfExists(stage);
}
