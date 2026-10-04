import { test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/* Throwaway: what does ingestById actually hand back? */
const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));

test('probe: ingestById shape', async ({ page }) => {
  await page.goto('http://localhost:4323/index.html');
  await page.waitForFunction(() => !!(window as any).AV && !!(window as any).AV.sdk);

  const got = await page.evaluate(async ({ b64 }: any) => {
    const S = (window as any).AV.sdk;
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const st = S.stage('cadena.csv', u8);
    if (!st.ok) return { stage: st };
    let read: any;
    try { read = await S.ingestById(st.file_id); }
    catch (e) { return { stage: st, threw: String(e) }; }
    const store = await import('/src/agent/sdk/store.js');
    const x: any = store.get(read.extract_id);
    let facts: any = null, rows: any = null;
    try { facts = store.factsOf(read.extract_id); } catch (e) { facts = { threw: String(e) }; }
    try { rows = store.rowsOf(read.extract_id); } catch (e) { rows = { threw: String(e) }; }
    const commit = await S.commitById(read.extract_id);
    return {
      extract_id: read.extract_id,
      xRows: x && x.rows ? x.rows.length : null,
      xMapping: x && x.mapping ? Object.keys(x.mapping) : null,
      xGrid: x && x.grid ? x.grid.length : null,
      xProfileStart: x && x.profile ? x.profile.start : null,
      xValidation: x && x.validation ? x.validation.verdict : null,
      factsRows: facts && facts.rows ? facts.rows.length : facts,
      rowsOut: Array.isArray(rows) ? rows.length : rows,
      commit,
    };
  }, { b64: readFileSync(join(FIX, 'extracto-banco-uy.csv')).toString('base64') });

  console.log('PROBE ' + JSON.stringify(got, null, 2).slice(0, 1400));
});