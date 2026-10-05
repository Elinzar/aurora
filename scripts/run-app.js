const mode = Deno.args[0];
if (mode !== "development" && mode !== "production") {
  throw new Error("Usage: deno task app:dev | app:prod");
}

/* Set the host mode in-process so these tasks behave the same in Bash,
   PowerShell, and cmd.exe. The app task without a mode remains development
   through shared/build-mode.js. */
Deno.env.set("AV_MODE", mode);
await import("../host/main.js");
