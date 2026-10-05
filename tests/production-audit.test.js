import { auditProduction } from "../scripts/production-audit.js";
const assert = (ok) => {
  if (!ok) throw new Error("Assertion failed");
};
Deno.test("production audit rejects credentials and test state without printing secrets", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(root + "/src/data", { recursive: true });
    await Deno.mkdir(root + "/shared");
    await Deno.writeTextFile(root + "/shared/build-mode.js", "export const BUILD_MODE = 'production';");
    await Deno.writeTextFile(root + "/src/data/demo.js", "export function demoExtract(){ return []; }");
    assert((await auditProduction(root)).sampleRows === 0);
    const secret = "sk-proj-" + "a".repeat(40);
    await Deno.writeTextFile(root + "/src/secret.js", JSON.stringify(secret));
    let message = "";
    try {
      await auditProduction(root);
    } catch (e) {
      message = e.message;
    }
    assert(message.includes("Credential material") && !message.includes(secret));
    await Deno.remove(root + "/src/secret.js");
    await Deno.mkdir(root + "/vault");
    message = "";
    try {
      await auditProduction(root);
    } catch (e) {
      message = e.message;
    }
    assert(message.includes("Personal/test state"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
