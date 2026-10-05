import { b64, randomBytes, unb64 } from "../../shared/bytes.js";

/** Reuse the durable key across app versions. Never replace a lost/corrupt key
 * while encrypted records exist: replacement would make recovery impossible.
 * @param {{read:()=>Promise<string|null>, store:(value:string)=>Promise<boolean>, hasRecords:()=>Promise<boolean>}} backend
 */
export function createVaultKeyLoader(backend) {
  let pending;
  return () =>
    pending ||= (async () => {
      const stored = await backend.read();
      let raw;
      if (stored) {
        raw = unb64(stored);
        if (raw.length !== 32) throw new Error("La clave de la bóveda no es válida; no se reemplazó.");
      } else {
        if (await backend.hasRecords()) {
          throw new Error(
            "Falta la clave de la bóveda existente; los registros se conservaron para recuperación.",
          );
        }
        raw = randomBytes(32);
        if (!await backend.store(b64(raw))) return null;
      }
      return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    })();
}
