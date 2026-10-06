/* AGENT/SDK/TABLES */

/* `median` used to be defined here, verbatim, and also in `format.js`. Two
   copies of a statistic is two copies to change — and the one that mattered
   was not the copy, it was the reminder that a third copy existed somewhere.
   The format module owns it; this file has two hundred lines of geometry and
   no business owning an arithmetic primitive. */
import { median } from '../../format.js';

/* ================================================================
   REBUILDING A TABLE FROM POSITIONED TEXT
   ------------------------------------------------------------
   A PDF statement is not a table. It is a few thousand glyph runs
   scattered over a page, and the table only exists in the relationship
   between their coordinates. So this file puts it back together.

   Three passes, in this order, and the order matters:
     1. runs into rows   — cluster by baseline
     2. runs into cells  — merge adjacent runs separated by a small gap
     3. cells into columns — snap to shared x positions, then merge the
                            sparse ones

   Pass 3 is the one that gets skipped and it is the one that matters. A
   bank's amount column is right-aligned, so its cells all *end* at the
   same x and all *start* somewhere different; grouping by left edge
   makes every amount its own column and hands the reader eight columns
   of one. Cell centres are what line up.
   ================================================================ */

const TOL_MIN = 1.6;
const TOL_MAX = 16;



/** Merge values that fall within `tol` of each other. */
function cluster(values, tol){
  const s = values.slice().sort((a, b) => a - b);
  /** @type {{v: number, n: number}[]} */
  const out = [];
  for(const v of s){
    const last = out[out.length - 1];
    if(last && v - last.v <= tol){ last.n++; last.v = (last.v * last.n + v) / (last.n + 1); }
    else out.push({ v, n: 1 });
  }
  return out;
}

/** 1 · runs → rows, by baseline. PDF y grows upwards, so descending is
 *  top-down and the caller's grid reads in the order a human reads. */
function rowsOf(items){
  const hs = items.map(i => i.h).filter(h => h > 0);
  const tol = Math.min(TOL_MAX, Math.max(TOL_MIN, median(hs) * 0.55));
  const sorted = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  /** @type {{y: number, items: any[]}[]} */
  const rows = [];
  for(const it of sorted){
    const last = rows[rows.length - 1];
    if(last && Math.abs(last.y - it.y) <= tol) last.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  return rows;
}

/** 2 · runs → cells. Two runs separated by less than about a space belong to
 *  the same word, and PDF producers split words constantly. */
function cellsOf(rowItems){
  const xs = rowItems.slice().sort((a, b) => a.x - b.x);
  const widths = xs.map(i => i.w).filter(w => w > 0);
  /* A run's width is not always populated, so fall back to characters: a
     space is about half an em. */
  const space = Math.max(2, widths.length ? median(widths) / Math.max(1, median(xs.map(i => i.str.length)) || 4) : 6);
  const gap = space * 1.15;
  /** @type {{x: number, w: number, text: string}[]} */
  const cells = [];
  for(const it of xs){
    const last = cells[cells.length - 1];
    const right = last ? last.x + last.w : -Infinity;
    if(last && it.x - right <= gap){
      last.text += (last.text && it.str && !/\s$/.test(last.text) && !/^\s/.test(it.str) ? ' ' : '') + it.str;
      last.w = Math.max(last.w, it.x + it.w - last.x);
    } else cells.push({ x: it.x, w: it.w, text: it.str });
  }
  return cells.map(c => ({ x: c.x, cx: c.x + c.w / 2, text: c.text.trim() })).filter(c => c.text);
}

/**
 * 3 · cells → columns, by shared centre. Columns that only a couple of rows
 * reach are noise — a stray footnote, a page number — and get merged into
 * their neighbour rather than becoming a column that is 4% full.
 */
function columnsOf(rowCells, minRows){
  const centers = [];
  for(const cells of rowCells) for(const c of cells) centers.push(c.cx);
  const width = median(rowCells.flat().map(c => c.w || 0)) || 40;
  const tol = Math.max(3, width * 0.75);
  const cols = cluster(centers, tol).filter(c => c.n >= minRows);
  if(!cols.length) return [];
  /* Keep only the centres that survived, merged again: two clusters can sit
     within tol of each other and the filter above does not de-duplicate. */
  const kept = [];
  for(const c of cols){
    const last = kept[kept.length - 1];
    if(last && c.v - last.v <= tol) last.v = (last.v + c.v) / 2;
    else kept.push({ v: c.v });
  }
  return kept.map(k => k.v).sort((a, b) => a - b);
}

/**
 * Positional runs → a rectangular grid.
 *
 * @param {{page:number,str:string,x:number,y:number,w:number,h:number}[]} items
 * @param {{minColumnRows?: number, maxPages?: number}} [opts]
 * @returns {{grid: string[][], pages: number[], columns: number}}
 */
function bankPdfGrid(items, opts = {}){
  const pages = [...new Set(items.map(item => item.page || 1))].sort((a,b) => a-b);
  const grid = []; let found = false;
  const metadata = items.filter(item => item.page === pages[0]).slice(0,28).map(item => item.str).join(' ');
  for(const page of pages){
    const lines = rowsOf(items.filter(item => (item.page || 1) === page));
    let anchors = null;
    for(const line of lines){
      const runs = line.items.slice().sort((a,b) => a.x-b.x);
      const names = runs.map(item => String(item.str).trim().toLowerCase());
      if(names.includes('date') && names.includes('description') && names.includes('credit') && names.includes('debit')){
        anchors = runs; if(!found){ grid.push([metadata]); grid.push(runs.map(item => item.str)); found = true; } continue;
      }
      if(!anchors) continue;
      const row = anchors.map(() => '');
      for(const item of runs){
        let col = 0; for(let i=1;i<anchors.length;i++) if(item.x >= anchors[i].x - 3) col = i;
        row[col] += (row[col] ? ' ' : '') + item.str;
      }
      if(/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(row[0].trim())) grid.push(row);
      else if(row[1] && row.slice(2).every(value => !value) && !/sous.total|total general|page|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre/i.test(row[1]) && grid.length > 2){
        grid[grid.length-1][1] += ' ' + row[1];
      }
    }
  }
  return found ? { grid, pages, columns:grid[1].length } : null;
}

/* Statements with named PDF columns need header x positions as left-edge
   anchors. Clustering text centres shifts long descriptions into extra blank
   columns while leaving their header behind; movement descriptions are the
   variable-width field in almost every statement. */
function anchoredPdfGrid(items){
  const pages=[...new Set(items.map(item=>item.page||1))].sort((a,b)=>a-b);
  const grid=[];let anchors=null,roles=null,headerAdded=false;
  const firstPage=pages[0];
  const metadata=items.filter(item=>(item.page||1)===firstPage).slice(0,32).map(item=>item.str).join(' ');
  const roleOf=value=>{
    const text=String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
    if(/^(?:date|fecha|fec|valuedate|operationdate|transactiondate)$/.test(text))return 'date';
    if(/^(?:description|desc|detalle|concept|concepto|glosa|movement|movimiento|particulars?)$/.test(text))return 'desc';
    if(/^(?:amount|importe|monto|valor|debit|debitos?|cargo|credit|creditos?|abono|balance|saldo|solde|currency|currencycode|moneda|divisa|account|cuenta|tarjeta)$/.test(text))return text.includes('debit')||text.includes('credito')||text==='cargo'||text==='abono'?'amount':text;
    return '';
  };
  const dateLike=value=>/^(?:\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})$/.test(String(value||'').trim());
  for(const page of pages){
    const lines=rowsOf(items.filter(item=>(item.page||1)===page));
    for(const line of lines){
      const runs=line.items.slice().sort((a,b)=>a.x-b.x);
      const parsed=runs.map(item=>({item,role:roleOf(item.str)})).filter(entry=>entry.role);
      const hasDate=parsed.some(entry=>entry.role==='date'),hasDesc=parsed.some(entry=>entry.role==='desc');
      const hasAmount=parsed.some(entry=>['amount','debit','credit'].includes(entry.role));
      if(hasDate&&hasDesc&&hasAmount){
        anchors=parsed.map(entry=>({x:entry.item.x,text:entry.item.str.trim(),role:entry.role}));
        if(!headerAdded){
          grid.push([metadata]);grid.push(anchors.map(anchor=>anchor.text));
          roles=anchors.map(anchor=>anchor.role);headerAdded=true;
        }
        continue;
      }
      if(!anchors||!headerAdded)continue;
      const row=new Array(anchors.length).fill('');
      for(const item of runs){
        let col=0;for(let i=1;i<anchors.length;i++)if(item.x>=anchors[i].x-3)col=i;
        row[col]+=(row[col]?' ':'')+item.str;
      }
      const dateColumn=roles.indexOf('date'),descColumn=roles.indexOf('desc');
      if(dateLike(row[dateColumn]))grid.push(row.map(value=>value.trim()));
      else if(descColumn>=0&&row[descColumn].trim()&&grid.length>2&&
        row.every((value,index)=>index===descColumn||!value.trim())&&
        !/^(?:total|subtotal|page|p[aá]gina|summary|resumen|saldo final)\b/i.test(row[descColumn].trim())){
        grid[grid.length-1][descColumn]=`${grid[grid.length-1][descColumn]} ${row[descColumn].trim()}`.trim();
      }
    }
  }
  return headerAdded?{grid,pages,columns:anchors.length}:null;
}

function pdfToGrid(items, opts){
  opts = opts || {};
  const bank = bankPdfGrid(items || []); if(bank) return bank;
  const anchored=anchoredPdfGrid(items||[]);if(anchored)return anchored;
  const minRows = opts.minColumnRows || 3;
  const pages = [];
  const byPage = new Map();
  for(const it of items || []){
    if(!it || !String(it.str || '').trim()) continue;
    const p = it.page || 1;
    if(!byPage.has(p)){ byPage.set(p, []); pages.push(p); }
    byPage.get(p).push(it);
  }
  pages.sort((a, b) => a - b);
  const limit = opts.maxPages || pages.length;

  /** @type {string[][]} */
  const grid = [];
  const pageGrids=pages.slice(0,limit).map(page=>rowsOf(byPage.get(page)).map(row=>cellsOf(row.items)));
  const allRows=pageGrids.flat();
  const cols=columnsOf(allRows,Math.min(minRows,Math.max(1,Math.floor(allRows.length*0.25))));
  let columns = cols.length;
  for(let pi = 0; pi < pageGrids.length; pi++){
    const pageRows = pageGrids[pi];
    if(!pageRows.length) continue;
    /* Columns are detected across the whole document, not per page: a table
       that continues over a page break has the same columns on both, and
       detecting them per page invents a new set on the second. */
    // One coordinate schema for the document, including a short final page.
    for(const cells of pageRows){
      const row = new Array(cols.length).fill('');
      for(const c of cells){
        /* Assign to the nearest column centre. Nearest, not first-after: a
           run whose centre sits between two columns belongs to whichever it
           is closer to, and clamping the index keeps the row rectangular. */
        let best = 0, bd = Infinity;
        for(let i = 0; i < cols.length; i++){
          const d = Math.abs(cols[i] - c.cx);
          if(d < bd){ bd = d; best = i; }
        }
        const at = cols.length ? Math.min(cols.length - 1, Math.max(0, best)) : 0;
        row[at] = row[at] ? (row[at] + ' ' + c.text) : c.text;
      }
      if(row.some(c => c.trim())) grid.push(row.map(c => c.trim()));
    }
  }
  /* Trim empty columns from the outside in — a left gutter is common in
     generated statements and it shifts every column index by one. */
  while(grid.length && columns && grid.every(r => !r[0])){ grid.forEach(r => r.shift()); columns--; }
  while(grid.length && columns && grid.every(r => !r[columns - 1])){ grid.forEach(r => r.pop()); columns--; }
  return { grid, pages: pages.slice(0, limit), columns };
}

/* ---------------------------------------------------------------
   Choosing among sheets, and saying how sure we are
   --------------------------------------------------------------- */
const DIGIT = /[\d.,]/;
const DATELIKE = /\d{1,4}[\/\-.]\d{1,2}[\/\-.]\d{1,4}/;
const NUMLIKE = /^\s*[-+(]?\s*\$?\s*\d[\d.,]*\s*%?\)?\s*$/;

/** How much of a grid looks like money or dates. 0 means a cover page. */
function tabularity(grid){
  if(!grid.length) return 0;
  let hits = 0;
  for(const r of grid){
    if(!r || r.length < 2) continue;
    let money = 0;
    for(const c of r){
      const s = String(c || '');
      if(DATELIKE.test(s) || NUMLIKE.test(s)) money++;
    }
    if(money >= 2) hits++;
  }
  return hits / grid.length;
}

/**
 * Pick the sheet that holds the statement, and report the ranking rather than
 * only the winner. "Hoja 3, que es la única con fechas e importes" is
 * something the user can agree with; a silent choice is something they have
 * to find out about later, from the numbers.
 *
 * @param {{name: string, rows: string[][]}[]} sheets
 */
function pickSheet(sheets){
  const ranked = (sheets || []).map(s => {
    const rows = s.rows || [];
    const dates = countMatches(rows, DATELIKE);
    const nums = countMatches(rows, NUMLIKE);
    /* A score weighted toward dates, because a statement's rows are dated
       and a cover page's are not; a column of bare numbers appears on a
       summary sheet too. */
    const score = dates * 2 + nums + tabularity(rows) * 10;
    return { name: s.name, rows: rows.length, dates, nums, score };
  }).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  return {
    ranked,
    name: best && best.score > 0 ? best.name : null,
    confident: !!(best && best.dates >= 3 && best.nums >= 3),
    why: best && best.score > 0
      ? '"' + best.name + '" tiene ' + best.dates + ' fechas y ' + best.nums + ' importes'
      : 'ninguna hoja parece un extracto'
  };
}
function countMatches(grid, rx){
  let n = 0;
  for(const r of grid || []) for(const c of r || []) if(rx.test(String(c || ''))) n++;
  return n;
}

export { DATELIKE, NUMLIKE, cellsOf, cluster, columnsOf, countMatches, median, pdfToGrid, pickSheet, rowsOf, tabularity };
