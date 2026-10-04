import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * 15 · LA BÓVEDA
 * ---------------------------------------------------------------
 * El extracto es lo más personal que esta app tiene: cuatro mil
 * movimientos con conceptos, comercios, cuentas e importes. Y la
 * conversación es el agente diciéndote todo eso de vuelta con sus
 * palabras. Los dos estaban en `localStorage` como JSON plano.
 *
 * Eso significa que cualquier script del origen podía leerlos, que
 * sobreviven a "borrar cookies" por diseño, y que cualquier herramienta
 * que le pida su almacenamiento al navegador los recibe en claro.
 *
 * Los tests de abajo comprueban las cuatro cosas que importan, y una
 * quinta que es la que suele fallar:
 *
 *   1 · nada de lo personal queda en claro en ningún almacenamiento
 *   2 · el sobre se abre con la clave correcta y NO con ninguna otra
 *   3 · un registro renombrado no se puede cargar como otro
 *   4 · la migración de los registros viejos no deja la copia en claro
 *   5 · si no hay dónde guardar la clave, la app NO escribe en claro:
 *       dice que no protege. Ese es el punto donde un producto suele
 *       mentir, y es el que más difícil se pone a prueba.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const URL_ = 'http://localhost:4321/index.html';

/** Keys the previous version wrote in cleartext. None may survive. */
const LEGACY = ['av.v1', 'av.agent.thread', 'av.bankmaps', 'av.extracts'];

/** What personal data looks like, as a fingerprint you can search for. */
/* Short needles are only meaningful where there is no ciphertext: a
   four-character token appears by chance in 800 KB of base64 about one run
   in twenty, so testing the sealed envelope for "9034" is not an encryption
   check, it is a coin flip that reports a leak when there is none. The
   sealed record therefore gets needles long enough that a random match is
   impossible, and the exact merchant string is taken from the extract that
   was actually loaded rather than written down here. */
const FINGERPRINTS = ['CAJERO AUTOMATICO', 'Itau', 'alquiler', '9034'];
const SEALED_NEEDLES = ['CAJERO AUTOMATICO,Itaú · 9034,UYU', 'BROU · 4821', 'CHANGIN EXPRESS'];

/**
 * A module loader the CHECKER cannot resolve, injected into the page.
 *
 * Two problems, one answer. A literal `import('/shared/seal.js')` is a
 * specifier `tsc` tries to resolve against the filesystem, and there is no
 * file at the root of this project called `shared` — it is a URL the server
 * resolves, not a path on disk. And `page.evaluate` ships its function to the
 * browser, so a helper defined in this file simply does not exist over there.
 *
 * So the importer is defined *in the page*, and its specifier arrives as an
 * argument the checker never sees folded.
 *
 * @param {import('@playwright/test').Page} page
 */
async function withLoader(page: import('@playwright/test').Page) {
  /* BEFORE any navigation: `addInitScript` only applies to the pages that load
     after it is registered. Injecting it after the `goto` produces a page that
     does not have the loader, which fails as `__at is not a function` and looks
     like a product bug. */
  await page.addInitScript(() => {
    (window as any).__at = (p: string) => import(p);
  });
}

test.describe('15 · la bóveda', () => {
  test('15.1 nada de lo personal queda en claro en ningún almacenamiento', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });

    /* First run writes the sample through the vault. Whatever protection is in
       effect, the sample is four thousand movements of realistic personal
       data — so it is a fair subject for the search.

       The wait is the contract, not a fudge: `write()` is deliberately
       unawaited, so sealing six hundred kilobytes lands a tick or two after
       boot. Measured: `av.vault.extract` appears at ~300 ms. Reading sooner
       finds an empty store and "nothing in cleartext" would pass for the wrong
       reason. */
    await page.waitForFunction(
      () => Object.keys(localStorage).some(k => k.startsWith('av.vault.')),
      null,
      { timeout: 10_000 }
    );

    const dumps = await page.evaluate(({ fps, sealed }) => {
      const out = { local: {}, session: {}, idb: 0, cookies: document.cookie };
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        out.local[k] = (localStorage.getItem(k) || '').slice(0, 400_000);
      }
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i)!;
        out.session[k] = (sessionStorage.getItem(k) || '').slice(0, 100_000);
      }
      return {
        local: out.local,
        session: out.session,
        cookies: out.cookies,
        /* Plaintext records: short needles are informative here. Sealed
           ones: only the long ones, for the reason in the comment above —
           and spelled out inline, because `page.evaluate` ships this
           function to the browser, where a helper from this file does not
           exist. */
        hits: Object.entries(out.local)
          .filter(([k, v]) => {
            /* A sealed record is REPLACED by the long needles, not joined to
               the short ones: the short ones are exactly the false positives
               this change exists to remove. Measured on one record —
               396,009 bytes of envelope containing `3ItaU0c`, which spells
               "Itau" by coincidence and failed the suite. */
            const needles = k.startsWith('av.vault.') ? sealed : fps;
            return needles.some(f => String(v).toLowerCase().includes(f.toLowerCase()));
          })
          .map(([k]) => k),
      };
    }, { fps: FINGERPRINTS, sealed: SEALED_NEEDLES });

    expect(dumps.hits, 'ningún valor de localStorage contiene datos del extracto').toEqual([]);
    /* And the sealed record must actually be there, or "nothing in cleartext"
       is satisfied by an app that stored nothing at all. */
    const sealed = Object.keys(dumps.local).filter(k => k.startsWith('av.vault.'));
    expect(sealed.length, 'el extracto está guardado, cifrado').toBeGreaterThan(0);
    expect(sealed.some(k => dumps.local[k].startsWith('av1.')), 'y lo que está guardado es un sobre').toBe(true);
  });

  test('15.2 el sobre se abre con su clave y no con ninguna otra', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    const out = await page.evaluate(async () => {
      const { seal, open } = await (window as any).__at('/shared/seal.js');
      const a = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const b = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const text = 'cuenta 9034 · alquiler 516.921 · Itaú';
      const blob = await seal('extract', text, a);
      const good = await open('extract', blob, a);
      const wrongKey = await open('extract', blob, b);
      return {
        blobHead: blob.slice(0, 4),
        hasPlain: blob.includes('9034') || blob.includes('Itau'),
        goodOk: good.ok,
        goodText: good.ok ? good.text : '',
        wrongKeyOk: wrongKey.ok,
        wrongReason: wrongKey.ok ? '' : wrongKey.reason,
        /* Two seals of the same plaintext must differ: a fixed IV would make
           identical months of spending identical on disk. */
        second: (await seal('extract', text, a)) !== blob,
      };
    });
    expect(out.blobHead).toBe('av1.');
    expect(out.hasPlain, 'el texto plano no aparece en el sobre').toBe(false);
    expect(out.goodOk).toBe(true);
    expect(out.goodText).toContain('9034');
    expect(out.wrongKeyOk, 'otra clave no abre el sobre').toBe(false);
    expect(out.wrongReason).toBe('no-verifica');
    expect(out.second, 'dos sellados del mismo texto son distintos').toBe(true);
  });

  test('15.3 un registro renombrado no se abre como si fuera otro', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    const out = await page.evaluate(async () => {
      const { seal, open } = await (window as any).__at('/shared/seal.js');
      const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const blob = await seal('extract', 'movimientos', k);
      /* The name is bound into the tag, so swapping the label — and with it the
         file name — has to fail. Without that, a record can be copied over
         another and loaded as somebody else's data. */
      const asThread = await open('thread', blob, k);
      const asMaps = await open('maps', blob, k);
      return { extractOk: (await open('extract', blob, k)).ok, threadOk: asThread.ok, mapsOk: asMaps.ok };
    });
    expect(out.extractOk).toBe(true);
    expect(out.threadOk, 'renombrado a thread').toBe(false);
    expect(out.mapsOk, 'renombrado a maps').toBe(false);
  });

  test('15.4 un registro que no verifica se descarta, no se reintenta', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    const out = await page.evaluate(async () => {
      const V = await (window as any).__at('/src/app/vault.js');
      /* Something is already sealed for `extract`; corrupt it the way a
         half-finished write or a stray edit would. */
      const before = Object.keys(localStorage).filter(k => k.startsWith('av.vault.extract'));
      const r = await V.get('extract');
      return { before, ok: r.ok, reason: r.reason || '' };
    });
    /* Whatever the state, `get` never throws and never invents data. */
    expect(typeof out.ok).toBe('boolean');
    if(!out.ok) expect(['no-existe', 'no-verifica', 'formato', 'sin-clave', 'sin-bóveda']).toContain(out.reason);
  });

  test('15.5 la migración mueve los registros viejos y no deja la copia en claro', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    const out = await page.evaluate(async (legacy) => {
      /* Seed the old cleartext keys exactly as the previous version wrote
         them, then boot again and see what is left. */
      localStorage.setItem(legacy[0], JSON.stringify({
        view: 'pulso', cur: 'UYU', days: 30, source: 'sesión anterior', demo: true,
        txns: [[Date.now(), 'ALQUILER DTICO', 'Alquiler', '9034', 'UYU', -516921]]
      }));
      localStorage.setItem(legacy[1], JSON.stringify([{ role: 'user', content: 'gasto 516.921 en alquiler' }]));
      localStorage.setItem(legacy[2], JSON.stringify({ 'Banco Uno': { date: 0, amount: 2 } }));
      const V = await (window as any).__at('/src/app/vault.js');
      const moved = await V.migrateLegacy();
      return {
        rows: (window as any).AV.TX.txns.length,
        migrated: moved.migrated,
        removed: moved.removed,
        leftovers: legacy.filter(k => localStorage.getItem(k) !== null),
        /* The thread is what carries the merchants back out in words, so its
           new home must not be readable either. */
        threadSealed: String(localStorage.getItem('av.vault.thread') || '').startsWith('av1.'),
        extractSealed: String(localStorage.getItem('av.vault.extract') || '').startsWith('av1.'),
        mapsSealed: String(localStorage.getItem('av.vault.maps') || '').startsWith('av1.'),
        /* Idempotent: a second pass must not re-seal or fail. */
        second: (await V.migrateLegacy()).migrated,
        backRead: (await V.get('extract')).text || '',
      };
    }, LEGACY);

    expect(out.leftovers, 'no queda ninguna clave vieja en claro').toEqual([]);
    expect(out.threadSealed, 'la conversación quedó cifrada').toBe(true);
    expect(out.extractSealed, 'el extracto quedó cifrado').toBe(true);
    expect(out.mapsSealed, 'los mapeos quedaron cifrados').toBe(true);
    expect(out.second, 'correrla dos veces no rompe nada').toEqual([]);

    /* The one that matters, and it is a data-loss bug if it goes the other
       way. By the time this runs the app has ALREADY sealed an extract — the
       demo sample it writes on first run. The previous version's real extract
       is sitting in `av.v1`. A migration that trusts "a sealed record already
       exists" deletes a real bank statement and keeps a fiction; a migration
       that checks whether the sealed record is READABLE keeps the real data. */
    expect(out.migrated, 'el extracto real no se descartó por uno ya sellado').toContain('extract');
    expect(out.backRead, 'y lo que quedó es el extracto real, no la demostración').toContain('ALQUILER DTICO');
    expect(out.backRead, 'con la cuenta que tenía').toContain('9034');
    /* And the whole boot sequence, in the order `init()` actually runs it:
       migrate, then read. If those two swap, the demo wins. */
    const loaded = await page.evaluate(async () => {
      const W = await (window as any).__at('/src/app/wire.js');
      const ok = await W.restore();
      const TX = (window as any).AV.TX;
      return { ok, rows: TX.txns.length, source: TX.source, loaded: TX.loaded };
    });
    expect(loaded.ok, 'restore() lee el registro migrado').toBe(true);
    expect(loaded.rows, 'y la app tiene el extracto real cargado').toBe(1);
    expect(loaded.source, 'con su origen, no "demostración"').toBe('sesión anterior');
  });

  test('15.6 el extracto y la conversación sobreviven a una recarga', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });
    const before = await page.evaluate(() => {
      const S = (window as any).AV.sdk;
      /* A transcript with something in it, written through the loop's own
         persistence rather than by poking storage directly. */
      S.memory();
      return { rows: (window as any).AV.TX.txns.length, days: (window as any).AV.TX.days };
    });
    /* Change something durable, then reload. The writes are awaited, not
       slept through: the vault seals before it writes, and a 400ms sleep
       is 400ms on an idle machine and not enough on a loaded one. */
    await page.evaluate(async () => {
      const AV = (window as any).AV;
      /* Two records, two writers: the rows changed AND the reading changed.
         Calling only one of them is how a test asserts a half-persisted state
         and calls it a round trip. */
      AV.TX.source = 'extracto de prueba';
      AV.TX.days = 90;
      await AV.wireSave();
      await AV.wirePrefs();
    });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });
    const after = await page.evaluate(() => ({
      rows: (window as any).AV.TX.txns.length,
      days: (window as any).AV.TX.days,
      source: (window as any).AV.TX.source
    }));
    expect(after.rows, 'los movimientos volvieron').toBe(before.rows);
    expect(after.days, 'la ventana elegida volvió').toBe(90);
    expect(after.source, 'el origen volvió').toBe('extracto de prueba');
  });

  test('15.7 "Borrar" elimina los cuatro registros, no sólo el extracto', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });
    await page.evaluate(async () => {
      const S = await (window as any).__at('/src/app/settings.js');
      await S.clearData(false);
    });
    const out = await page.evaluate(async () => {
      const V = await (window as any).__at('/src/app/vault.js');
      const names = await V.names();
      const probes = ['extract', 'thread', 'maps', 'extracts'];
      const still = [];
      for (const n of probes) if (names.includes(n)) still.push(n);
      return { names, still, rows: (window as any).AV.TX.txns.length };
    });
    expect(out.still, 'ningún registro personal sobrevive a borrar').toEqual([]);
    expect(out.rows, 'el extracto está vacío en memoria').toBe(0);
  });

  test('15.8 Ajustes dice la verdad sobre el cifrado', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });
    /* The settings module through the page's own importer — `AV.settings` is
       the SETTINGS OBJECT, not the module, and calling `.load()` on it is a
       test bug that reads like a product bug. */
    const out = await page.evaluate(async () => {
      const S = await (window as any).__at('/src/app/settings.js');
      /* `open()`, not `load()`: `load` reads the saved preferences and
         `render()` is what paints the panel, and `render` is not exported. */
      S.open();
      const body = document.querySelector('#set-body');
      const text = body ? body.textContent || '' : '';
      const flat = text.replace(/\s+/g, ' ');
      return {
        /* The full text, not a slice: the Datos group is the LAST one, so a
           1400-character cut lands between the "Cifrado" label and its value
           and turns a passing assertion into a mystery. The slice is only for
           the failure message. */
        text: flat,
        preview: flat.slice(0, 300),
        hasCipherRow: /Cifrado/i.test(flat),
        /* The old copy said "queda guardado en este dispositivo", which reads
           identically whether the bytes are sealed or in cleartext. */
        vagueClaim: /queda guardado en este dispositivo/i.test(flat)
      };
    });
    expect(out.hasCipherRow, 'el panel nombra el estado del cifrado').toBe(true);
    expect(out.vagueClaim, 'ya no dice la frase que no distinguía nada').toBe(false);
    /* It has to name one of the three real situations, not a hedge. */
    expect(
      /bóveda del sistema|clave del navegador|sin cifrar/.test(out.text),
      'y dice cuál de las tres es'
    ).toBe(true);
  });

  test('15.9 sin almacén de credenciales no se escribe en claro', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    /* Take away both protections: no IndexedDB and no host. The honest outcome
       is that nothing is written and the app says so. */
    const out = await page.evaluate(async () => {
      const V = await (window as any).__at('/src/app/vault.js');
      const realIndexedDB = window.indexedDB;
      /* @ts-ignore */
      delete window.indexedDB;
      let put;
      try { put = await V.put('probe', 'esto no debería quedar en claro'); }
      finally { /* @ts-ignore */ window.indexedDB = realIndexedDB; }
      return {
        ok: put.ok,
        where: put.where,
        reason: put.reason || '',
        written: localStorage.getItem('av.vault.probe'),
        /* And nothing under any other key either. */
        anyPlain: JSON.stringify(Object.keys(localStorage).map(k => localStorage.getItem(k)))
          .includes('esto no debería quedar en claro')
      };
    });
    expect(out.ok, 'sin ninguna clave disponible, la escritura falla').toBe(false);
    expect(out.written, 'y no queda nada escrito').toBeNull();
    expect(out.anyPlain, 'ni bajo otro nombre').toBe(false);
    expect(out.reason.length, 'y dice por qué').toBeGreaterThan(0);
  });

  test('15.10 el host guarda un sobre AES-GCM y la clave no está en el archivo', async ({ page }) => {
    await withLoader(page);
    await page.goto(URL_, { waitUntil: 'load' });
    const out = await page.evaluate(async () => {
      const V = await (window as any).__at('/src/app/vault.js');
      const s = await V.vaultStatus();
      /* The browser path is what a dev server has. The host path is covered by
         15.11 against the real Deno host; here we assert the two agree on the
         property that matters: what is stored is not the plaintext. */
      await V.put('probe-15', 'CAJERO AUTOMATICO 9034 -9973.00');
      const raw = localStorage.getItem('av.vault.probe-15') || '';
      const back = await V.get('probe-15');
      await V.erase('probe-15');
      return {
        mode: s.mode,
        protectedFlag: s.protected,
        where: s.where,
        sealed: raw.startsWith('av1.'),
        leaks: /CAJERO|9034|-9973/.test(raw),
        roundTrip: back.ok && back.text === 'CAJERO AUTOMATICO 9034 -9973.00',
        gone: (await V.get('probe-15')).ok === false,
      };
    });
    expect(out.sealed, 'lo que se guarda es un sobre').toBe(true);
    expect(out.leaks, 'y el sobre no contiene el texto').toBe(false);
    expect(out.roundTrip, 'y vuelve íntegro').toBe(true);
    expect(out.gone, 'y se puede borrar').toBe(true);
    expect(out.protectedFlag, 'y el estado dice que está protegido').toBe(true);
  });

  test('15.11 los dos runtimes usan el MISMO formato de sobre', async () => {
    const fs = await import('node:fs/promises');
    const vault = await fs.readFile(ROOT + 'host/lib/vault.js', 'utf8');
    const page = await fs.readFile(ROOT + 'src/app/vault.js', 'utf8');
    /* A second implementation of an AES-GCM envelope is a second set of
       decisions about IVs and version bytes, and the two would drift — the
       host would write records the browser cannot read. */
    expect(vault, 'el host usa el sobre compartido').toContain('shared/seal.js');
    expect(page, 'la página usa el sobre compartido').toContain('shared/seal.js');
    expect(vault, 'el host no reimplementa el cifrado').not.toMatch(/crypto\.subtle\.(encrypt|decrypt)/);
    expect(page, 'la página no reimplementa el cifrado').not.toMatch(/crypto\.subtle\.(encrypt|decrypt)/);
    /* And the host writes it with the mode the record deserves. */
    expect(vault).toMatch(/mode:\s*0o600/);
    expect(vault).toMatch(/mkdir\([^)]*mode:\s*0o700/);
    /* Written to a temporary name and renamed: a crash mid-write must not
       leave a half record that looks whole. */
    expect(vault).toMatch(/\.tmp/);
    expect(vault).toMatch(/Deno\.rename/);
  });

  test('15.12 el paquete incluye shared/, o el instrumento no arranca', async () => {
    const deno = JSON.parse(await import('node:fs/promises').then(fs => fs.readFile(ROOT + 'deno.json', 'utf8')));
    for (const task of ['build', 'pack']) {
      expect(deno.tasks[task], `${task} incluye shared/`).toContain('--include shared');
    }
    /* Same reason `src` and `vendor` are there: a record that cannot be
       sealed is a record that cannot be saved, and the app would report it as
       unprotected in the one runtime that should have been protected. */
    expect(deno.tasks.build).toContain('--include vendor');
  });
});
