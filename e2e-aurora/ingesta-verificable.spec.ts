import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/* ================================================================
   INGESTA VERIFICABLE POR LA SUPERFICIE REAL
   ------------------------------------------------------------
   Las pruebas cargan los archivos por el mismo `<input type=file>` que usa
   la persona, sin modelo conectado, y después cuentan las filas del libro en
   Node. Los importes que afirman salen del documento impreso y de la suma
   que esta prueba calcula, nunca de un número que la aplicación informó.

   Los cuatro resúmenes reales del cliente viven fuera del repositorio: la
   prueba se saltea si no se indica `AV_REAL_DOCS`.
   ================================================================ */

const ORIGIN = 'http://localhost:4321';
const CORPUS = path.join(process.cwd(), 'experiments', 'document-parsing', 'corpus');
const REAL = process.env.AV_REAL_DOCS || '';
const realFile = (name: string) => path.join(REAL, name);
const hasReal = (name: string) => Boolean(REAL) && fs.existsSync(realFile(name));

type Row = { id:string; date:string; description:string; category:string; account:string; amount:number; currency:string; sourceRef:string|null; sourceRow:number|null };
type Report = { file_id:string; name:string; route:string; engine:string; plan:Record<string, any>; result:Record<string, any> | null };

const cents = (value: number) => Math.round(Number(value) * 100) / 100;
const sumsOf = (rows: Row[]) => {
  const totals: Record<string, number> = {};
  for(const row of rows) totals[row.currency] = cents((totals[row.currency] || 0) + row.amount);
  return totals;
};

async function importThroughUi(page: any, files: string[]): Promise<Row[]> {
  await page.setInputFiles('#file', files);
  await page.waitForFunction((count: number) => ((window as any).AV?.test?.ingestion?.() || []).length >= count, files.length, { timeout: 180000 });
  return await page.evaluate(() => ((window as any).AV.test.ledger() as Row[]).filter(row => row.sourceRef));
}

const rowsOf = (rows: Row[], report: Report) => rows.filter(row => row.sourceRef!.startsWith(report.file_id + ':'));

test.beforeEach(async ({ page }) => {
  /* El vault nativo vive en el host Deno, que esta prueba no levanta: cada
     contexto arranca con el libro vacío. El motor de ingesta no usa la red. */
  await page.route('**/api/bridge/vault_*', route => route.fulfill({ status:200, contentType:'application/json', body:'{"ok":false}' }));
  await page.goto(ORIGIN + '/index.html?av_test=1');
  /* El arranque carga el extracto guardado y despuÉs decide la vista. Sin
     esperar `AV.ready`, una carga disparada antes del final del arranque se
     pierde cuando el arranque reemplaza el libro. */
  await page.evaluate(() => (window as any).AV.ready);
  await page.waitForFunction(() => Boolean((window as any).AV?.test));
});

test('planilla y PDF con texto: el motor carga el corpus ficticio completo', async ({ page }) => {
  const names = ['statement.csv', 'statement.xlsx', 'statement.digital.pdf'];
  test.skip(names.some(name => !fs.existsSync(path.join(CORPUS, name))), 'Falta el corpus sintético.');
  const rows = await importThroughUi(page, names.map(name => path.join(CORPUS, name)));
  const reports = await page.evaluate(() => (window as any).AV.test.ingestion() as Report[]);

  expect(reports).toHaveLength(3);
  expect(rows).toHaveLength(18);
  /* La fila de resumen del mes no es un movimiento y no puede estar. */
  expect(rows.filter(row => /RESUMEN/i.test(row.description))).toHaveLength(0);
  for(const report of reports){
    expect(report.route, 'ruta de ' + report.name).toBe('engine');
    expect(report.result?.complete, 'cierre de ' + report.name).toBe(true);
    expect(report.result?.accepted_count, 'filas de ' + report.name).toBe(6);
    expect(report.result?.rejected_count, 'rechazos de ' + report.name).toBe(0);
    const own = rowsOf(rows, report);
    expect(own, 'filas propias de ' + report.name).toHaveLength(6);
    expect(sumsOf(own), 'suma de ' + report.name).toEqual({ UYU:45542.29, USD:-113.2 });
  }
});

test('después de cargar, la app sabe que hay extracto y el período se aplica', async ({ page }) => {
  const names = ['statement.csv'];
  test.skip(names.some(name => !fs.existsSync(path.join(CORPUS, name))), 'Falta el corpus sintético.');
  /* El arranque trae el extracto de demostración cargado. Se vacía para
     medir el paso de «sin extracto» a «con extracto» de la carga real. */
  await page.evaluate(() => { const tx = (window as any).AV.TX; tx.txns = []; tx.demo = false; tx.loaded = false; });
  expect(await page.evaluate(() => Boolean((window as any).AV.TX.loaded)), 'el libro queda vacío antes de cargar').toBe(false);
  await importThroughUi(page, names.map(name => path.join(CORPUS, name)));
  /* Sin esta marca la app sigue creyendo que no hay extracto: el diálogo de
     período contestaba «No pude aplicar ese período» con el libro cargado. */
  expect(await page.evaluate(() => Boolean((window as any).AV.TX.loaded))).toBe(true);
  await page.click('#btn-period-custom');
  await page.fill('#period-from', '2026-09-02');
  await page.fill('#period-to', '2026-09-05');
  await page.click('#period-form button[type=submit]');
  await expect(page.locator('#period-dialog')).not.toBeVisible();
  expect(await page.locator('#period-error').textContent()).toBe('');
  expect(await page.evaluate(() => ({ from: (window as any).AV.TX.range.from.toISOString().slice(0, 10), to: (window as any).AV.TX.range.to.toISOString().slice(0, 10) })))
    .toEqual({ from: '2026-09-02', to: '2026-09-05' });
});

test('una imagen no se adivina: el motor la manda a visión y no escribe', async ({ page }) => {
  const image = path.join(CORPUS, 'statement.scan.png');
  test.skip(!fs.existsSync(image), 'Falta el corpus sintético.');
  const rows = await importThroughUi(page, [image]);
  const reports = await page.evaluate(() => (window as any).AV.test.ingestion() as Report[]);
  expect(reports).toHaveLength(1);
  expect(reports[0].route).toBe('vision');
  expect(reports[0].result).toBeNull();
  expect(rows).toHaveLength(0);
  expect(await page.locator('#log').innerText()).toContain('necesita visión');
});

test('el mismo archivo elegido dos veces no se carga dos veces', async ({ page }) => {
  const csv = path.join(CORPUS, 'statement.csv');
  test.skip(!fs.existsSync(csv), 'Falta el corpus sintético.');
  const first = await importThroughUi(page, [csv]);
  expect(first).toHaveLength(6);
  const second = await importThroughUi(page, [csv]);
  expect(second).toHaveLength(6);
  const reports = await page.evaluate(() => (window as any).AV.test.ingestion() as Report[]);
  expect(reports).toHaveLength(2);
  expect(reports[1].result?.accepted_count).toBe(0);
});

test('sin recibo de cálculo no se escribe nada', async ({ page }) => {
  const csv = path.join(CORPUS, 'statement.csv');
  test.skip(!fs.existsSync(csv), 'Falta el corpus sintético.');
  const bytes = Array.from(fs.readFileSync(csv));
  const staged = await page.evaluate(({ bytes, name }) => (window as any).AV.sdk.stage(name, Uint8Array.from(bytes)), { bytes, name:'statement.csv' });
  const inspected = await page.evaluate((file_id: string) => (window as any).AV.test.inspect({ file_id }), staged.file_id);
  expect(inspected.ok).toBe(true);
  /* Cada movimiento lleva su categoría: sin categoría útil el archivo no
     cierra, y esa regla es del contrato, no de la prueba. */
  const movements = inspected.rows.filter((row: any) => row.movement_candidate).map((row: any) => ({ source:{ sheet:inspected.sheet, row:row.location.row }, category:'Compras' }));
  expect(movements).toHaveLength(6);

  const refused = await page.evaluate(({ file_id, movements }) => (window as any).AV.test.append({ file_id, movements }), { file_id:staged.file_id, movements });
  expect(refused.ok).toBe(false);
  expect(refused.reason).toBe('totals-receipt-required');
  expect(await page.evaluate(() => ((window as any).AV.test.ledger() as Row[]).filter(row => row.sourceRef))).toHaveLength(0);

  const computed = await page.evaluate(({ file_id, movements }) => (window as any).AV.test.compute({ file_id, movements }), { file_id:staged.file_id, movements });
  expect(computed.ok).toBe(true);
  expect(computed.resolved_rows).toBe(6);
  expect(computed.totals_receipt).toHaveLength(32);

  const written = await page.evaluate(({ file_id, movements, receipt }) => (window as any).AV.test.append({ file_id, movements, totals_receipt:receipt, complete_file:true }), { file_id:staged.file_id, movements, receipt:computed.totals_receipt });
  expect(written.ok).toBe(true);
  expect(written.accepted_count).toBe(6);
  expect(written.complete).toBe(true);
  const rows = await page.evaluate(() => ((window as any).AV.test.ledger() as Row[]).filter(row => row.sourceRef));
  expect(sumsOf(rows)).toEqual({ UYU:45542.29, USD:-113.2 });
});

test('los resúmenes reales del cliente cierran con sus totales impresos', async ({ page }) => {
  test.skip(!hasReal('0285232.pdf') || !hasReal('Detalle_Movimiento_Cuenta.pdf'),
    'Definí AV_REAL_DOCS con la carpeta de los resúmenes del cliente.');
  const rows = await importThroughUi(page, [realFile('0285232.pdf'), realFile('Detalle_Movimiento_Cuenta.pdf')]);
  const reports = await page.evaluate(() => (window as any).AV.test.ingestion() as Report[]);
  const itau = reports.find(report => report.name.includes('0285232'))!;
  const brou = reports.find(report => report.name.includes('Detalle'))!;

  /* Itaú Visa: la suma con signo del libro contra el saldo contado impreso. */
  expect(itau.route).toBe('engine');
  expect(itau.engine).toBe('pdfjs-text');
  expect(itau.result?.complete).toBe(true);
  expect(itau.result?.accepted_count).toBe(53);
  expect(itau.result?.reconciliation?.mode).toBe('totals');
  const itauRows = rowsOf(rows, itau);
  expect(itauRows).toHaveLength(53);
  /* Los importes del cliente no viven en el repositorio. La prueba compara la
     suma del libro con la suma que informó la conciliación, y la compuerta
     del motor es la que exige que esa suma coincida con el total impreso. */
  const itauSums = sumsOf(itauRows);
  for(const total of itau.result?.reconciliation?.rows || []){
    expect(itauSums[total.currency], 'suma del libro en ' + total.currency).toBeCloseTo(Number(total.computed), 2);
  }

  /* La diferencia en dólares está declarada, explicada y validada contra un
     número impreso del encabezado. */
  const usd = (itau.result?.reconciliation?.rows || []).find((row: any) => row.currency === 'USD');
  expect(usd.explained).toBe(true);
  expect(Number(usd.difference)).not.toBe(0);
  expect(Number(usd.printed)).toBeCloseTo(Number(usd.computed) - Number(usd.difference), 2);
  expect(String(usd.explanation)).toContain('Recargo por consumos en el exterior');

  /* El saldo anterior y su pago no son movimientos de este período. */
  expect(itauRows.filter(row => /^pagos$/i.test(row.description.trim()))).toHaveLength(0);
  expect(itauRows.filter(row => /saldo del estado/i.test(row.description))).toHaveLength(0);
  /* Las cuatro reducciones de IVA sí son movimientos: están dentro del total. */
  expect(itauRows.filter(row => /REDUC\. IVA/i.test(row.description))).toHaveLength(4);

  /* BROU: cuenta corriente sin totales impresos. Cierra por cobertura. */
  expect(brou.route).toBe('engine');
  expect(brou.result?.complete).toBe(true);
  expect(brou.result?.reconciliation?.mode).toBe('coverage');
  const brouRows = rowsOf(rows, brou);
  expect(brouRows).toHaveLength(41);
  expect(Object.keys(sumsOf(brouRows))).toEqual(['UYU']);
  expect(brouRows.filter(row => row.amount < 0)).toHaveLength(36);
  expect(brouRows.filter(row => row.amount > 0)).toHaveLength(5);

  /* El panel de la ingesta muestra la misma conciliación que la prueba leyó. */
  await page.click('#btn-extracto');
  const panel = await page.locator('#umbral-ingesta').textContent();
  expect(panel).toContain('0285232.pdf');
  expect(panel).toContain('Recargo por consumos en el exterior');
  expect(panel).toContain('Detalle_Movimiento_Cuenta.pdf');
});

test('los dos resúmenes en imagen quedan para visión y no escriben filas', async ({ page }) => {
  const images = ['WhatsApp Image 2026-10-05 at 13.49.52.jpeg', 'WhatsApp Image 2026-10-05 at 13.49.53.jpeg'];
  test.skip(!images.every(hasReal), 'Definí AV_REAL_DOCS con la carpeta de los resúmenes del cliente.');
  const rows = await importThroughUi(page, images.map(realFile));
  const reports = await page.evaluate(() => (window as any).AV.test.ingestion() as Report[]);
  expect(reports).toHaveLength(2);
  for(const report of reports){
    expect(report.route).toBe('vision');
    expect(report.result).toBeNull();
  }
  expect(rows).toHaveLength(0);
});
