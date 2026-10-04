#!/usr/bin/env node
/*
 * THE DUPLICATION AUDIT
 * ================================================================
 * "No repeated code" is not a style preference in this repo, it is the
 * thing that has actually broken it. Three times now, the same logic was
 * written in two places and the two copies answered differently:
 *
 *   · the agent summed transaction amounts that `facts.js` already owned,
 *     so a total in the chat could disagree with the panel under it
 *   · the four decoders each carried their own copy of the column parser
 *   · `searching netflix returned all 188 rows`, because `indexOf('')`
 *     is 0 everywhere
 *
 * None of those were found by reading. They were found by a test that
 * compared two numbers. So the audit has to be a TOOL, not an opinion.
 *
 * WHAT IT DOES, in three passes:
 *
 *   1 · EXACT. Every function body, normalized — comments and strings
 *     stripped, whitespace collapsed, local names renamed to positional
 *     slots. Two bodies that are the same shape are the same code.
 *
 *   2 · NEAR. The same normalization, but identifier *shingles*: the set of
 *     3-token windows of identifiers and operators. Two functions that share
 *     most of their shingle vocabulary are the same algorithm wearing
 *     different names — which is exactly what "no repeated code" has to
 *     catch, and what a name-based search never will.
 *
 *   3 · CROSS-CUTTING. Hand-written predicates that cannot be caught by
 *     either pass because they are one line long: duplicated DECISIONS
 *     about money, dates, encoding and decryption. These are listed
 *     explicitly, because "reimplement the same rule" is the failure mode
 *     with the worst consequences here and the smallest token count.
 *
 *     node scripts/dup-audit.mjs           report
 *     node scripts/dup-audit.mjs --json    machine-readable
 *
 * It reports; it does not fail the build. `e2e-aurora/dupaudit.spec.ts`
 * is what turns a finding into a red suite.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIRS = ['src', 'host', 'shared'];
const JSON_OUT = process.argv.includes('--json');

/* `npm run audit | head` closes the pipe after six lines, and an EPIPE on
   stdout is an unhandled `error` event, which kills the process with a
   non-zero exit — so piping the tool to anything makes it look like it FAILED.
   That is the same trap as a test suite piped through `tail`: the code you read
   is the code of the last process in the pipe. Swallowing EPIPE is correct
   here: the report is already written. */
process.stdout.on('error', (e) => { if (e && e.code === 'EPIPE') process.exit(0); throw e; });

/** @returns {string[]} */
function walk(dir) {
  const out = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const p = join(ROOT, dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(join(dir, name)));
    else if (/\.(js|mjs)$/.test(name)) out.push(join(dir, name));
  }
  return out;
}

/**
 * Source with comments and string/template literals blanked out.
 *
 * Blank rather than delete: replacing with spaces keeps every offset stable,
 * so a finding can still be pointed at a line. This is also why the tool does
 * not count a mention of `media` inside a comment as a use of it — which is
 * how the previous ad-hoc grep produced eighteen false positives.
 */
function strip(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; out += ' '; i++;
      while (i < n && src[i] !== q) {
        /* A template's `${}` is CODE and stays; the text around it does not. */
        if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
          let depth = 0;
          while (i < n) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') { depth--; if (!depth) { i++; break; } }
            out += src[i]; i++;
          }
          continue;
        }
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        out += src[i] === '\n' ? '\n' : ' '; i++;
      }
      out += ' '; i++;
      continue;
    }
    out += c; i++;
  }
  return out;
}

/* ---------------------------------------------------------------
   Pass 1 + 2: functions, normalized
   --------------------------------------------------------------- */

/** @param {string} line */
function lineOf(src, index) { return src.slice(0, index).split('\n').length; }

/**
 * Find `function name(...) { … }` and `const name = (…) => { … }` bodies.
 *
 * Brace matching is done on the STRIPPED source so a brace inside a string or
 * a comment cannot close the body early — which is how a naive scanner ends up
 * reporting the whole rest of the file as one function.
 */
function functions(file, stripped) {
  const out = [];
  const re = /(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(=>|\{))/g;
  let m;
  while ((m = re.exec(stripped))) {
    const name = m[1] || m[2];
    /* A brace-less arrow — `const perShort = n => (PER[n] || …)[1]` — has NO
       body to compare, and searching for the next `{` attaches it to whichever
       function happens to follow. That is how a duplicate report came to blame
       `perShort` for code belonging to `median`: a finding that names the
       wrong function is worse than no finding, because it sends you to the
       wrong line.

       `m[3]` is undefined for a plain `function foo() {}`, and its body always
       has braces — treating that as "not a brace body" skipped every function
       declaration in the repo and turned 361 functions into 4. */
    const kind = m[3] === undefined ? '{' : m[3];
    if (kind !== '{') { re.lastIndex = m.index + m[0].length; continue; }
    const braceAt = stripped.indexOf('{', m.index + m[0].length - 1);
    if (braceAt < 0) continue;
    let depth = 0, i = braceAt;
    for (; i < stripped.length; i++) {
      if (stripped[i] === '{') depth++;
      else if (stripped[i] === '}') { depth--; if (!depth) break; }
    }
    if (depth !== 0) continue;
    const body = stripped.slice(braceAt, i + 1);
    if (body.length < 60) continue; /* too short to be a duplicated mechanism */
    out.push({ file, name, line: lineOf(stripped, braceAt), body });
    re.lastIndex = braceAt;
  }
  return out;
}

const KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'return', 'const', 'let', 'var', 'function', 'await', 'async',
  'new', 'typeof', 'of', 'in', 'true', 'false', 'null', 'undefined', 'try', 'catch', 'throw',
  'break', 'continue', 'switch', 'case', 'do', 'class', 'this', '=>', '&&', '||', '??', '?.', ';', ',', '{', '}', '(', ')',
]);

/**
 * Local names carry no information about what the code DOES — `a` and `b` are
 * as good as `rows` and `total` for the purpose of finding two copies. So
 * they are replaced by position, which is what lets two functions with
 * different names still compare equal.
 */
function normalize(body) {
  const toks = body.match(/[A-Za-z_$][\w$]*|\d+|[^\s\w]/g) || [];
  const slots = new Map();
  return toks.map((t) => {
    if (/^\d+$/.test(t)) return 'N';
    if (KEYWORDS.has(t) || /^[^\w]/.test(t)) return t;
    if (!slots.has(t)) slots.set(t, 'v' + slots.size);
    return slots.get(t);
  }).join(' ');
}

/** 3-token identifier/operator shingles: the fingerprint of an algorithm. */
function shingles(normalized, width = 3) {
  const toks = normalized.split(' ');
  const out = new Set();
  for (let i = 0; i + width <= toks.length; i++) out.add(toks.slice(i, i + width).join(' '));
  return out;
}

const files = DIRS.flatMap(walk).map((f) => ({ f, src: readFileSync(join(ROOT, f), 'utf8') }));
const all = files.flatMap(({ f, src }) => functions(f, strip(src)));

/* ---- pass 1: exact ---- */
const exact = new Map();
for (const fn of all) {
  const key = normalize(fn.body);
  if (!exact.has(key)) exact.set(key, []);
  exact.get(key).push(fn);
}
const exactDups = [...exact.values()].filter((g) => g.length > 1);

/* ---- pass 2: near ---- */
const sims = new Map();
for (const fn of all) sims.set(fn, shingles(normalize(fn.body)));
const near = [];
for (let i = 0; i < all.length; i++) {
  for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    if (a.file === b.file) continue;
    const A = sims.get(a), B = sims.get(b);
    /* Jaccard over shingles. Below this the two functions share vocabulary
       but not structure — `sort` and `format` both say `.map(` a lot. */
    let inter = 0;
    for (const s of A) if (B.has(s)) inter++;
    const union = A.size + B.size - inter;
    const score = union ? inter / union : 0;
    if (score >= 0.62) near.push({ a, b, score });
  }
}

/* ---- pass 3: cross-cutting decisions, which no token count will catch ---- */
/**
 * Rules that no token count will catch, because the duplicated thing is a
 * DECISION rather than a block of code.
 *
 * The rule that matters here is a distinction I got wrong the first time and
 * which made the tool useless: a rule must match a DEFINITION, not a USE.
 * `esc(...)` appearing in twelve files is twelve correct uses of one shared
 * escaper — reporting that as duplication trains you to ignore the report.
 * A hand-rolled `.replace(/&/g, '&amp;')` next to the shared `esc` is the
 * actual defect, and it looks nothing like the twelve.
 *
 * So each pattern below matches the act of IMPLEMENTING the rule.
 */
/* TWO RULES WERE HERE AND WERE REMOVED, AND WHY — because the next person to
   extend this file will try to add them back.

   `total de gasto` flagged every `filter(r => r.amt < 0).reduce(...)`. It
   matched five files and four of them were CORRECT: `analytics.js` owns the
   window total, `facts.js` wants a category over the whole extract,
   `store.js` wants the total of a file that has not been committed yet, and
   `answer.js` wants the previous period. Same expression, different questions.
   Duplication means the same logic answering the same question twice; this rule
   could not tell the difference, so it would have trained you to ignore it.

   `largo de ventana` matched `function\s+\w*(?:window|span|range|period)\w*\s*\(` —
   which matches `putWindows`, `getWindows`, `syncPeriod`, `setRange`, `n_period`
   and `set_range`. Six files, zero findings. The real risk, hand-rolled day
   arithmetic, is what the surviving `días → rango` rule checks, and it found all
   twenty-two sites.

   A rule that cries wolf is worse than no rule: the second time it fires you
   stop reading it, and the third finding is the one that mattered. */
const ONE_LINERS = [
  { id: 'días → rango', re: /864e5|86400000/, why: 'un día en ms medido a mano es exactamente donde nació la ventana de 5 M mal' },
  { id: 'escape a mano', re: /\.replace\(\s*\/&|\.replace\(\s*\/<|&amp;|&quot;/, why: 'escapar a mano tiene many formas de estar mal y sólo una de estar bien' },
  { id: 'base64', re: /btoa\(|atob\(/, why: 'el códec de bytes vive en shared/bytes.js; dos copias sin chunking revientan con un extracto real' },
  { id: 'bytes aleatorios', re: /crypto\.getRandomValues\(/, why: 'los bytes aleatorios salen de una implementación, y un IV repetido rompe el cifrado' },
  { id: 'csv → filas', re: /function\s+\w*(?:parseCsv|csvRows|lines)\w*\s*\(/i, why: 'parsear un CSV tiene muchas respuestas: comillas, CRLF, separador decimal' },
  { id: 'fecha → clave', re: /function\s+\w*(?:isoDay|dayKey|dkey)\w*\s*\(/i, why: 'la zona horaria convierte "hoy" en dos fechas distintas' },
  { id: 'normalizar texto', re: /\.normalize\(\s*['"]NFD/, why: 'comparar "Ahorro" con "ahorro" sin descomponer es un bug esperando' },
  { id: 'redondeo de dinero', re: /Math\.round\([^)]*(?:amt|monto|importe)/, why: 'redondear dos veces no es redondear: es un error de un peso por fila' },
];

/** Which ONE_LINERS appear in more than one file — that is the signal. */
const oneLinerHits = [];
for (const rule of ONE_LINERS) {
  const where = [];
  for (const { f, src } of files) {
    const stripped = strip(src);
    const lines = stripped.split('\n');
    lines.forEach((ln, idx) => { if (rule.re.test(ln)) where.push({ f, line: idx + 1, text: ln.trim().slice(0, 110) }); });
  }
  const distinct = new Set(where.map((w) => w.f));
  if (distinct.size > 1) oneLinerHits.push({ ...rule, files: distinct.size, where });
}

/* ---------------------------------------------------------------
   Report
   --------------------------------------------------------------- */
const report = {
  files: files.length,
  /* The list, not just the count: a walk that silently skips a directory is
     still green, and "the audit says 63 files" says nothing about WHICH 63. */
  fileList: files.map((x) => x.f).sort(),
  functions: all.length,
  exact: exactDups.map((g) => g.map((x) => ({ file: x.file, name: x.name, line: x.line }))),
  near: near
    .sort((a, b) => b.score - a.score)
    .map((x) => ({ a: { file: x.a.file, name: x.a.name, line: x.a.line }, b: { file: x.b.file, name: x.b.name, line: x.b.line }, score: Number(x.score.toFixed(3)) })),
  crossCutting: oneLinerHits.map((h) => ({ id: h.id, why: h.why, files: h.files, where: h.where })),
};

if (JSON_OUT) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  const line = (s) => process.stdout.write(s + '\n');
  line('AUDITORÍA DE DUPLICACIÓN');
  line('  ' + report.files + ' archivos · ' + report.functions + ' funciones\n');

  line('  1 · IDÉNTICAS  ' + (report.exact.length ? '✗ ' + report.exact.length : '· ninguna'));
  for (const g of report.exact) {
    line('      ' + g.map((x) => x.file + ':' + x.line + ' ' + x.name).join('   ==   '));
  }

  line('\n  2 · CASI IDÉNTICAS  ' + (report.near.length ? '✗ ' + report.near.length : '· ninguna'));
  for (const n of report.near) {
    line('      ' + (n.score * 100).toFixed(0) + '%  ' + n.a.file + ':' + n.a.line + ' ' + n.a.name);
    line('           ' + n.b.file + ':' + n.b.line + ' ' + n.b.name);
  }

  line('\n  3 · DECISIONES REPETIDAS EN VARIOS ARCHIVOS  ' + (report.crossCutting.length ? '✗ ' + report.crossCutting.length : '· ninguna'));
  for (const c of report.crossCutting) {
    line('      ' + c.id + '  (' + c.files + ' archivos) — ' + c.why);
    for (const w of c.where.slice(0, 8)) line('         ' + w.f + ':' + w.line + '  ' + w.text);
    if (c.where.length > 8) line('         … y ' + (c.where.length - 8) + ' más');
  }
  line('');
}
