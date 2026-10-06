#!/usr/bin/env node
/* EMIT-FIXTURES
 * ------------------------------------------------------------
 * Every format the agent claims it can read, generated from ONE
 * extract, so the tests can compare what the app ingested against what
 * the bank actually said.
 *
 * The source of truth is `datos-demo-5m.csv`, the extract the instrument
 * already ships and that `dataset.spec.ts` already proves the app reads.
 * This script does not invent transactions: it re-expresses the same
 * 1,154 rows in the shapes a real bank exports them, which is the only
 * way a claim like "reads any statement" can be tested rather than
 * asserted.
 *
 * Written with no dependencies on purpose. A fixture generator that needs
 * a PDF library and an Excel library is a fixture generator that tests
 * whether those libraries work; this one tests whether *we* do. The PDF
 * is hand-written (uncompressed, Helvetica, WinAnsi) and the XLSX is a
 * hand-written ZIP, both of which are the same files a bank sends.
 *
 *   node e2e-aurora/emit-fixtures.mjs
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, 'e2e-aurora', 'fixtures');

/* ================================================================
   The source extract
   ================================================================ */

const SRC = join(ROOT, 'datos-demo-5m.csv');

/** @param {string} line */
function splitCsv(line){
  const out = []; let cur = ''; let q = false;
  for(let i = 0; i < line.length; i++){
    const c = line[i];
    if(q){
      if(c === '"'){ if(line[i + 1] === '"'){ cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if(c === '"') q = true;
    else if(c === ','){ out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function readExtract(){
  if(!existsSync(SRC)) throw new Error('Falta ' + SRC + '. Corré `npm run dataset` primero.');
  const lines = readFileSync(SRC, 'utf8').split(/\r?\n/).filter((l) => l.trim());
  const head = splitCsv(lines[0]);
  const rows = lines.slice(1).map((l) => {
    const cells = splitCsv(l);
    const o = {};
    head.forEach((h, i) => { o[h.trim()] = (cells[i] || '').trim(); });
    return { date: o.Fecha, desc: o.Detalle, account: o.Cuenta, ccy: o.Moneda, amount: Number(o.Importe) };
  }).filter((r) => r.date && Number.isFinite(r.amount));
  if(!rows.length) throw new Error('El extracto no tiene filas.');
  return rows;
}

const rows = readExtract();
const uyu = rows.filter((r) => r.ccy === 'UYU');
const usd = rows.filter((r) => r.ccy === 'USD');

/* ================================================================
   Minimal ZIP, for the XLSX
   ================================================================ */

function crc32(buf){
  let c;
  if(!crc32.table){
    crc32.table = new Int32Array(256);
    for(let n = 0; n < 256; n++){
      c = n;
      for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      crc32.table[n] = c;
    }
  }
  let crc = -1;
  for(let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ crc32.table[(crc ^ buf[i]) & 0xFF];
  return (crc ^ -1) >>> 0;
}

/**
 * A ZIP with deflated entries, which is what an .xlsx is.
 * @param {{name: string, data: Buffer}[]} entries
 */
function zip(entries){
  const locals = [];
  const central = [];
  let offset = 0;
  for(const e of entries){
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const comp = deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

/* ================================================================
   Minimal PDF, uncompressed
   ================================================================ */

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const col = (n) => String(n);

/** Helvetica at 7.2pt is a hair under the usual 8pt of a statement, and
 *  7.2pt at 96 DPI is about 9.6 px tall — a real scan of a real page.
 *  Bigger and the layout becomes cramped; smaller and the digits fall below
 *  what is legible in the generated statement image. */
const PDF_FONT_SIZE = 7.2;
const PDF_LEAD = 9.4;

/** Column widths as fractions of the printable area. A statement's middle
 *  column is the description, and it is the one that needs the room: the
 *  longest merchant here is 42 characters, and at even shares it ran into
 *  the account column.
 *
 *  Only the LAST column is right-aligned. Right-aligning the last two put
 *  the account and the amount on the same edge, where they printed on top
 *  of each other — which is a broken fixture that looks exactly like a
 *  failed image-reading pass, and cost a full debugging round to tell apart. */
const COLS = [0.11, 0.42, 0.25, 0.22];

/**
 * A text-table PDF. Positions are absolute, one `Tm` per cell, because a
 * bank statement is a grid and pdf.js gives back glyph coordinates — which
 * is the whole reason the digital path can rebuild the table without a
 * template.
 *
 * @param {{title: string, head: string[], rows: string[][], foot?: string[]}[]}
 */
function pdfTable(pages){
  const objects = [];
  const push = (body) => { objects.push(body); return objects.length; };
  const font = push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  /* `@@PAGES@@` is a placeholder for the Pages object id. Reserving a slot
     for it up front needs the final object count, which depends on how many
     pages there are, which is not known until the pages are built — so the
     id is patched in afterwards. One token beats counting. */
  const PAGES_TOKEN = '@@PAGES@@';
  const pageIds = [];
  const kids = [];
  const A4 = [0, 0, 595.28, 841.89];
  const X0 = 40;
  const SPAN = A4[2] - 80;
  /* Helvetica is a half-em average per character at this size, which is
     what fits the columns below; the per-column character cap is derived
     from it so a long merchant truncates instead of crossing the gutter. */
  const CH = PDF_FONT_SIZE * 0.5;
  const widths = COLS.map((f) => f * SPAN);
  const at = (i) => X0 + widths.slice(0, i).reduce((a, b) => a + b, 0);
  const cap = (i) => Math.max(3, Math.floor(widths[i] / CH) - 1);
  for(const pg of pages){
    const lines = [];
    lines.push('BT /F2 11 Tf ' + X0 + ' ' + (A4[3] - 46).toFixed(2) + ' Td (' + esc(pg.title) + ') Tj ET');
    let y = A4[3] - 66;
    pg.head.forEach((h, i) => {
      const last = i === pg.head.length - 1;
      const w = String(h).length * CH;
      const x = last ? (X0 + SPAN - w) : at(i);
      lines.push('BT /F2 ' + PDF_FONT_SIZE + ' Tf ' + x.toFixed(2) + ' ' + y.toFixed(2) +
        ' Td (' + esc(String(h).slice(0, cap(i))) + ') Tj ET');
    });
    y -= 4;
    lines.push('0.6 w ' + X0 + ' ' + y.toFixed(2) + ' m ' + (X0 + SPAN).toFixed(2) + ' ' + y.toFixed(2) + ' l S');
    y -= PDF_LEAD;
    for(const r of pg.rows){
      if(y < 40) break;
      r.forEach((cell, i) => {
        if(!cell) return;
        const text = String(cell).slice(0, cap(i));
        const last = i === pg.head.length - 1;
        const x = last ? (X0 + SPAN - text.length * CH) : at(i);
        lines.push('BT /F1 ' + PDF_FONT_SIZE + ' Tf ' + x.toFixed(2) +
          ' ' + y.toFixed(2) + ' Td (' + esc(text) + ') Tj ET');
      });
      y -= PDF_LEAD;
    }
    for(const f of (pg.foot || [])){
      lines.push('BT /F2 ' + PDF_FONT_SIZE + ' Tf ' + X0 + ' ' + Math.max(24, y - 6).toFixed(2) + ' Td (' + esc(f) + ') Tj ET');
      y -= PDF_LEAD;
    }
    const stream = lines.join('\n');
    const content = push({ dict: '<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>', stream });
    const pid = push('<< /Type /Page /Parent ' + PAGES_TOKEN + ' 0 R /MediaBox [' + A4.join(' ') +
      '] /Resources << /Font << /F1 ' + font + ' 0 R /F2 ' + bold + ' 0 R >> >> /Contents ' + content + ' 0 R >>');
    pageIds.push(pid); kids.push(pid + ' 0 R');
  }
  const kidsId = push('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + pageIds.length + ' >>');
  const catId = push('<< /Type /Catalog /Pages ' + kidsId + ' 0 R >>');
  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets[i + 1] = Buffer.byteLength(pdf, 'latin1');
    const body = typeof o === 'string' ? o : (o.dict + '\nstream\n' + o.stream + '\nendstream');
    pdf += (i + 1) + ' 0 obj\n' + body.replace(new RegExp(PAGES_TOKEN, 'g'), String(kidsId)) + '\nendobj\n';
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  for(let i = 1; i <= objects.length; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root ' + catId + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

/* ================================================================
   The formats
   ================================================================ */

mkdirSync(OUT, { recursive: true });
const written = [];
/** @param {string} name @param {Buffer|string} data */
const emit = (name, data) => {
  writeFileSync(join(OUT, name), data);
  written.push({ name, bytes: Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data) });
};

const d2 = (n) => n.toFixed(2);
/* Uruguayan exports: `;` because the decimal separator is `,`, and
 * thousands with a dot. This is the single most common reason a naive CSV
 * reader returns one column of garbage.
 *
 * The sign is prepended, NOT taken from the absolute value: an export that
 * prints `9.973,00` for a payment of −9.973 is a file where every expense
 * reads as income, and the app's verdict inverts. Both formats put the
 * minus ahead of the digits, before the grouping dots. */
const esNum = (n) => (n < 0 ? '-' : '') + d2(Math.abs(n)).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const ptNum = (n) => (n < 0 ? '-' : '') + d2(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Write one delimited field, quoted when it has to be.
 *
 *  The US export uses `,` as the delimiter AND `,` as the thousands
 *  separator, so `1,234.56` has to travel inside quotes. Unquoted, that row
 *  arrives as six fields instead of five: the profiler then put an empty
 *  column at index 0 and every role landed one to the right, which is how
 *  a correct statement arrived as "no signed amounts found". */
const field = (v, delim) => {
  const s = String(v == null ? '' : v);
  return (s.indexOf(delim) >= 0 || s.indexOf('"') >= 0 || /[\r\n]/.test(s))
    ? '"' + s.replace(/"/g, '""') + '"'
    : s;
};

/** The rows one page holds, so a PDF is a realistic page count. */
const PER_PAGE = 46;

/* — 1. CSV, Uruguayan — */
{
  const out = [['Fecha', 'Detalle', 'Cuenta', 'Moneda', 'Importe'].map((h) => field(h, ';')).join(';')];
  for(const r of uyu) out.push([r.date, r.desc, r.account, r.ccy, esNum(r.amount)].map((v) => field(v, ';')).join(';'));
  emit('extracto-banco-uy.csv', out.join('\n') + '\n');
}

/* — 2. CSV, US format — */
{
  const out = [['Date', 'Description', 'Account', 'Currency', 'Amount'].map((h) => field(h, ',')).join(',')];
  for(const r of usd) out.push([r.date, r.desc, r.account, r.ccy, ptNum(r.amount)].map((v) => field(v, ',')).join(','));
  emit('extracto-bank-us.csv', out.join('\n') + '\n');
}

/* — 3. TSV — */
{
  const out = [['Fecha', 'Detalle', 'Cuenta', 'Moneda', 'Importe'].map((h) => field(h, '\t')).join('\t')];
  for(const r of uyu) out.push([r.date, r.desc, r.account, r.ccy, d2(r.amount)].map((v) => field(v, '\t')).join('\t'));
  emit('extracto.tsv', out.join('\n') + '\n');
}

/* — 4. Fixed width, no delimiter at all — */
{
  /* Every column is at least its widest value plus two spaces. A column
     exactly as wide as its content glues the next field onto it — the file
     parses as one column of `2026-06-01CAJERO AUTOMATICO`, which no amount
     of delimiter sniffing will recover. */
  const LABELS = ['Fecha', 'Detalle', 'Cuenta', 'Moneda', 'Importe'];
  const widest = (i, get) => Math.max(LABELS[i].length, ...rows.map((r) => String(get(r)).length));
  const widths = [
    widest(0, (r) => r.date) + 2,
    widest(1, (r) => r.desc) + 2,
    widest(2, (r) => r.account) + 2,
    widest(3, (r) => r.ccy) + 2,
    widest(4, (r) => d2(r.amount)) + 2
  ];
  const pad = (s, i) => String(s).padEnd(widths[i]).slice(0, widths[i]);
  const out = [LABELS.map(pad).join('')];
  for(const r of uyu) out.push([r.date, r.desc, r.account, r.ccy, d2(r.amount)].map(pad).join(''));
  emit('extracto.txt', out.join('\n') + '\n');
}

/* — 5. XLSX, three sheets, only one of which is the statement — */
{
  const cell = (ref, v) => {
    if(typeof v === 'number') return '<c r="' + ref + '"><v>' + v + '</v></c>';
    if(v === '' || v == null) return '';
    return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' +
      String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</t></is></c>';
  };
  const ref = (c, r) => {
    let s = '';
    let n = c + 1;
    while(n > 0){ const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s + r;
  };
  const sheet = (grid) => {
    let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
    grid.forEach((row, r) => {
      x += '<row r="' + (r + 1) + '">' + row.map((v, c) => cell(ref(c, r + 1), v)).join('') + '</row>';
    });
    return x + '</sheetData></worksheet>';
  };
  const total = (rs) => rs.reduce((a, r) => a + r.amount, 0);
  const portada = [
    ['Banco del Fútbol'], ['Extracto de cuenta'], ['Periodo', uyu[0].date + ' a ' + uyu[uyu.length - 1].date],
    ['Moneda', 'UYU'], ['Movimientos', String(uyu.length)], ['Total neto', total(uyu)]
  ];
  const resumen = [['Categoría', 'Cantidad', 'Total']];
  const byCat = new Map();
  for(const r of uyu){
    if(r.amount >= 0) continue;
    const cat = r.desc.split(/\s+/)[0];
    const e = byCat.get(cat) || { n: 0, t: 0 };
    e.n++; e.t += r.amount;
    byCat.set(cat, e);
  }
  [...byCat.entries()].sort((a, b) => a[1].t - b[1].t)
    .forEach(([cat, e]) => resumen.push([cat, e.n, e.t]));
  const mov = [['Fecha', 'Detalle', 'Cuenta', 'Moneda', 'Importe']];
  for(const r of uyu) mov.push([r.date, r.desc, r.account, r.ccy, r.amount]);
  const files = [
    { name: '[Content_Types].xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      [1, 2, 3].map((i) => '<Override PartName="/xl/worksheets/sheet' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
      '</Types>' },
    { name: '_rels/.rels', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>' },
    { name: 'xl/workbook.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      ['Portada', 'Resumen', 'Movimientos'].map((n, i) =>
        '<sheet name="' + n + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') +
      '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      [1, 2, 3].map((i) => '<Relationship Id="rId' + i +
        '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + i + '.xml"/>').join('') +
      '</Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', data: sheet(portada) },
    { name: 'xl/worksheets/sheet2.xml', data: sheet(resumen) },
    { name: 'xl/worksheets/sheet3.xml', data: sheet(mov) }
  ];
  emit('extracto.xlsx', zip(files));
}

/* — 6. PDF, digital, with a real text layer — */
{
  const head = ['Fecha', 'Detalle', 'Cuenta', 'Importe'];
  const pages = [];
  for(let i = 0; i < uyu.length; i += PER_PAGE){
    const slice = uyu.slice(i, i + PER_PAGE);
    pages.push({
      title: 'Banco del Fútbol · Extracto de cuenta UYU',
      head,
      rows: slice.map((r) => [r.date, r.desc, r.account, d2(r.amount)]),
      foot: i === 0 ? ['Titular: Ana Pérez · Documento 1.234.567-8', 'Página ' + (pages.length + 1)] : []
    });
  }
  emit('extracto.pdf', pdfTable(pages));
}

/* ================================================================
   Ground truth, for the tests to compare against
   ================================================================ */

const sum = (rs) => rs.reduce((a, r) => a + r.amount, 0);
/* Income and spend are reported separately from the net, because they are
 * different facts: a statement can be net-positive while spending three
 * times its income, and an app that only carries the net cannot say which. */
const incomeOf = (rs) => rs.filter((r) => r.amount > 0).reduce((a, r) => a + r.amount, 0);
const spendOf = (rs) => rs.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0);
const truth = {
  generated_from: 'datos-demo-5m.csv',
  total_rows: rows.length,
  uyu: {
    rows: uyu.length,
    first: uyu[0].date,
    last: uyu[uyu.length - 1].date,
    net: Number(sum(uyu).toFixed(2)),
    income: Number(incomeOf(uyu).toFixed(2)),
    spend: Number(spendOf(uyu).toFixed(2)),
    first_amount: uyu[0].amount,
    first_desc: uyu[0].desc
  },
  usd: {
    rows: usd.length,
    first: usd[0].date,
    last: usd[usd.length - 1].date,
    net: Number(sum(usd).toFixed(2)),
    income: Number(incomeOf(usd).toFixed(2)),
    spend: Number(spendOf(usd).toFixed(2))
  },
  /* The first PDF page, which is also rendered as a vision fixture. */
  pdf: { pages: Math.ceil(uyu.length / PER_PAGE), rows_on_page_one: Math.min(PER_PAGE, uyu.length) },
  files: written
};
emit('ground-truth.json', JSON.stringify(truth, null, 2));

const kb = (n) => (n / 1024).toFixed(1) + ' KB';
console.log('extractos de prueba en e2e-aurora/fixtures/');
for(const f of written) console.log('  ' + f.name.padEnd(28) + kb(f.bytes).padStart(10));
console.log('  ' + 'UYU'.padEnd(28) + truth.uyu.rows + ' filas, neto ' + truth.uyu.net);
console.log('  ' + 'USD'.padEnd(28) + truth.usd.rows + ' filas, neto ' + truth.usd.net);
console.log('  ' + 'PDF'.padEnd(28) + truth.pdf.pages + ' páginas de texto real');
