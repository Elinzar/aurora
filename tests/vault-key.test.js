import { createVaultKeyLoader } from "../host/lib/vault-key.js";
import { open, seal } from "../shared/seal.js";
const assert = (ok, message = "Assertion failed") => {
  if (!ok) throw new Error(message);
};
Deno.test("vault key survives new processes and app upgrades without rotation", async () => {
  let stored = null, writes = 0, records = false;
  const backend = {
    read: async () => stored,
    store: async (value) => {
      stored = value;
      writes++;
      return true;
    },
    hasRecords: async () => records,
  };
  const first = createVaultKeyLoader(backend);
  const keys = await Promise.all([first(), first()]);
  assert(keys[0] === keys[1]);
  assert(writes === 1);
  const blob = await seal("extract", "saved ledger", keys[0]);
  records = true;
  const restarted = await createVaultKeyLoader(backend)();
  const read = await open("extract", blob, restarted);
  assert(read.ok && read.text === "saved ledger");
  assert(writes === 1, "Restart rotated the master key");
});
Deno.test("missing or corrupt vault keys preserve existing records and never overwrite the key", async () => {
  let writes = 0;
  for (const stored of [null, "invalid"]) {
    const load = createVaultKeyLoader({
      read: async () => stored,
      store: async () => {
        writes++;
        return true;
      },
      hasRecords: async () => true,
    });
    let failed = false;
    try {
      await load();
    } catch {
      failed = true;
    }
    assert(failed);
    assert(writes === 0);
  }
});
Deno.test("unavailable credential store creates no durable data key", async () => {
  const load = createVaultKeyLoader({
    read: async () => null,
    store: async () => false,
    hasRecords: async () => false,
  });
  assert(await load() === null);
});
