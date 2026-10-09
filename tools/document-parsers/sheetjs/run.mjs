#!/usr/bin/env node
/** Read XLSX/CSV with SheetJS CE, outside the Aurora application runtime. */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const input = process.argv[2];
if (!input) {
  console.error('Usage: node tools/document-parsers/sheetjs/run.mjs INPUT.xlsx|INPUT.csv');
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let XLSX;
try {
  const require = (await import('node:module')).createRequire(import.meta.url);
  XLSX = require('xlsx');
} catch {
  const bundle = path.join(root, 'vendor/xlsx/xlsx.full.min.js');
  if (!fs.existsSync(bundle)) throw new Error('Install SheetJS with npm install xlsx or add vendor/xlsx/xlsx.full.min.js');
  const context = { console, Buffer, Uint8Array, ArrayBuffer, Date, Math, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(bundle, 'utf8'), context, { filename: bundle });
  XLSX = context.XLSX;
}
const workbook = XLSX.read(fs.readFileSync(input), { type: 'buffer', raw: true, cellDates: false, cellStyles: true, cellFormula: true, cellNF: true });
const sheets = workbook.SheetNames.map((name) => {
  const sheet = workbook.Sheets[name];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
  const hiddenRows = [];
  for (let index = 0; index < (sheet['!rows'] || []).length; index++) {
    if (sheet['!rows'][index]?.hidden) hiddenRows.push(index + 1);
  }
  const formulas = Object.entries(sheet).filter(([key, cell]) => !key.startsWith('!') && cell?.f).map(([cell, value]) => ({ cell, formula: value.f, cached: value.v }));
  return { name, rows, hidden_rows: hiddenRows, merges: (sheet['!merges'] || []).map((merge) => XLSX.utils.encode_range(merge)), formulas };
});
console.log(JSON.stringify({ tool: 'sheetjs-ce', status: 'ok', version: XLSX.version || 'unknown', sheets }, null, 2));
