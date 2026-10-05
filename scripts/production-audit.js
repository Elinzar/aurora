import { join, relative } from "node:path";
/** Reject secrets or personal-state files before embedding release sources.
 * Public OAuth metadata/URLs and token field names are not credentials.
 * @param {string} root
 */
export async function auditProduction(root) {
  let files = 0;
  async function walk(dir) {
    for await (const entry of Deno.readDir(dir)) {
      const file = join(dir, entry.name), name = relative(root, file).replaceAll("\\", "/");
      if (entry.isSymlink) throw new Error("Production snapshot contains a symlink: " + name);
      if (
        /(^|\/)(?:\.env(?:\..*)?|auth\.json(?:\..*)?|vault|test-results|e2e-aurora|node_modules|ground_truth|\.git)$/
          .test(name)
      ) throw new Error("Personal/test state in production: " + name);
      if (entry.isDirectory) {
        await walk(file);
        continue;
      }
      if (!entry.isFile) continue;
      files++;
      if (!/\.(?:js|mjs|json|html|css|txt|pem|key)$/i.test(name)) continue;
      const text = await Deno.readTextFile(file);
      if (
        /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/.test(text) ||
        /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/.test(text) ||
        /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)
      ) throw new Error("Credential material detected in " + name + " (value suppressed).");
    }
  }
  await walk(root);
  const mode = await Deno.readTextFile(join(root, "shared", "build-mode.js"));
  const demo = await Deno.readTextFile(join(root, "src", "data", "demo.js"));
  if (!/BUILD_MODE\s*=\s*'production'/.test(mode) || !/demoExtract\(\)\{ return \[\]; \}/.test(demo)) {
    throw new Error("Production mode/sample-data guard failed.");
  }
  return { files, mode: "production", sampleRows: 0 };
}
