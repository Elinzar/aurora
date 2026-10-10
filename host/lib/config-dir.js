/**
 * The one place that answers "where does Aurora keep its own files?".
 *
 * It has an answer of its own for a reason: `auth.js` writes the session
 * there, the lock file lives there, and now the sealed secrets live there
 * too. The credential store cannot import `auth.js` to ask — `auth.js`
 * imports the store, and the cycle would be real.
 */

export function configDir() {
  const base = Deno.env.get("XDG_CONFIG_HOME") ||
    (Deno.env.get("HOME") || Deno.env.get("USERPROFILE") || ".") + "/.config";
  return base + "/aurora-veil";
}

/** The directory, created if this is the first run. */
export async function configDirectory() {
  const dir = configDir();
  await Deno.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}
