import { analyse, recurrences, slice } from './analytics.js';
import { TX } from './state.js';
/* Six names were imported here and never used. It read like the file was
   reaching for formatters it did not call, and it is the exact shape of
   "dead code that looks wired" — the reason `sum` in `format.js` looked
   unused here when it is not. `sum`, `median`, `merchant` and `dkey` are the
   ones this module actually calls. */
import { dkey, median, merchant, sum } from '../format.js';
/* DATA/FACTS */

/* ================================================================
   10b · FACTS — what the product knows, computed exactly once
   ------------------------------------------------------------
   Every panel in Aurora Veil derives something: a Pareto count, a
   crossing day, a monthly series, a per-category total. Before this
   file those derivations lived inside the renderers that draw them,
   which is fine right up until a second consumer needs the same
   number.

   The second consumer was the agent. Asked "cuál es la concentración
   de gastos", the model had no way to ask the rings what the rings
   know — so the honest answer was "no tengo una herramienta para
   eso", and the agent could read the screen but not the product.

   So the derivations moved HERE. `concentration()` is what the rings
   draw and what the agent is told; `flow()` is what the flow chart
   draws and what the agent is told. Not two implementations that
   agree — one implementation with two callers. If the rings ever
   disagree with the agent's reading of them, this file is the only
   place that can be wrong, and both callers change together.

   Every function here is pure with respect to its inputs and returns
   plain numbers. Nothing formats currency into a sentence: the
   renderer turns a number into a label, the agent gets the number,
   and neither has to guess what the other meant.
   ================================================================ */

/**
 * The running balance across the window: money in minus money spent,
 * day by day. This is the top band of the flow chart.
 *
 * @param {ReturnType<typeof analyse>} an
 * @returns {{balance: number[], peak: number, trough: number, troughDay: number,
 *            crossedZero: boolean, crossIndex: number, crossDate: any, incomeDays: number}}
 */
function flow(an){
  const balance = [];
  let run = 0;
  for(let i = 0; i < an.byDay.length; i++){
    run += an.byDay[i].inc - an.byDay[i].out;
    balance.push(run);
  }
  let peak = -Infinity, trough = Infinity, troughDay = -1;
  balance.forEach((v, i) => {
    if(v > peak) peak = v;
    if(v < trough){ trough = v; troughDay = i; }
  });
  /* The day the period stopped making money. `findIndex` on the balance —
     the same array the chart strokes — so the sentence under the chart and
     the crossing the user can see are the same event. */
  const crossIndex = balance.findIndex(v => v < 0);
  return {
    balance,
    peak: isFinite(peak) ? peak : 0,
    trough: isFinite(trough) ? trough : 0,
    troughDay,
    crossedZero: crossIndex >= 0,
    crossIndex,
    crossDate: crossIndex >= 0 && an.byDay[crossIndex] ? an.byDay[crossIndex].date : null,
    /* How many days money actually arrived on. Four of thirty is the whole
       reason the top band cannot be income-as-bars. */
    incomeDays: an.byDay.filter(d => d.inc > 0).length
  };
}

/**
 * The bottom band of the flow chart: which days beat your own daily
 * average, and by how much.
 *
 * @param {ReturnType<typeof analyse>} an
 */
function dailySpend(an){
  const hot = [];
  let maxOut = 0, maxIn = 0;
  an.byDay.forEach((d, i) => {
    if(d.out > maxOut) maxOut = d.out;
    if(d.inc > maxIn) maxIn = d.inc;
    if(d.out > an.burn && d.out > 0){
      hot.push({ i, date: d.date, out: d.out, times: an.burn ? d.out / an.burn : 0 });
    }
  });
  hot.sort((a, b) => b.out - a.out);
  return {
    /* Every day whose spending exceeded the daily average. These are the
       days that decide the month, so the agent can name them. */
    overAverage: hot,
    overCount: hot.length,
    maxOut,
    maxIn,
    maxOutDate: an.byDay.reduce((best, d) => d.out > best.out ? d : best, { out: 0, date: null }).date,
    maxInDate: an.byDay.reduce((best, d) => d.inc > best.inc ? d : best, { inc: 0, date: null }).date
  };
}

/** How many categories carry 80% of the spend. The rings' whole purpose. */
/** @param {{cat: string, v: number, share: number}[]} cats */
function paretoCount(cats){
  let s = 0;
  for(let i = 0; i < cats.length; i++){ s += cats[i].share; if(s >= 0.8) return i + 1; }
  return cats.length;
}

/**
 * Concentration: the numbers behind the rings.
 *
 * @param {ReturnType<typeof analyse>} an
 */
function concentration(an){
  const cats = an.cats;
  const n = cats.length ? paretoCount(cats) : 0;
  const top = cats[0] || null;
  const top3 = cats.slice(0, 3).reduce((a, c) => a + c.share, 0);
  const rest = cats.slice(3).reduce((a, c) => a + c.share, 0);
  /* The one question the rings exist to answer: change one habit, what does
     the period actually do? 20% of the largest category is small enough to
     be real and large enough to be legible. */
  const cut = top ? top.v * 0.2 : 0;
  const netAfter = an.net + cut;
  const rec = recurrences().filter(r => r.cur === an.cur);
  const recInPeriod = rec.length ? sum(rec.map(r => r.monthly)) * an.days / 30 : 0;
  return {
    cur: an.cur,
    days: an.days,
    total: an.spend,
    count: cats.length,
    /* How many rings carry 80%. Zero is not "80% is nowhere" — it is "there
       are no expenses in this currency in this window", and the two have to
       be distinguishable by a reader. */
    pareto: n,
    paretoShare: cats.length ? Math.min(1, cats.slice(0, n).reduce((a, c) => a + c.share, 0)) : 0,
    top3Share: top3,
    restShare: rest,
    top: top ? { cat: top.cat, amount: top.v, share: top.share } : null,
    categories: cats.map(c => ({ cat: c.cat, amount: c.v, share: c.share })),
    /* Where the money actually goes, in one object: the cut, and what it
       would do to the period. */
    lever: top ? {
      category: top.cat,
      cut,
      cutShareOfSpend: an.spend ? cut / an.spend : 0,
      netBefore: an.net,
      netAfter,
      closesGreen: netAfter >= 0 && an.net < 0
    } : null,
    fixedShare: an.spend ? Math.min(1, recInPeriod / an.spend) : 0,
    fixedInPeriod: recInPeriod,
    recurringCount: rec.length
  };
}

/**
 * The monthly series the trend chart draws.
 *
 * Only the months the extract actually covers: drawing zeros for months
 * before the file starts would claim "you spent nothing", which is not what
 * the data says.
 *
 * @param {string} [cur]
 */
function monthlySeries(cur){
  const c = cur || TX.cur;
  const rec = recurrences().filter(r => r.cur === c);
  const keys = {};
  rec.forEach(r => { keys[merchant(r.desc)] = r; });
  const rows = TX.txns.filter(t => t.amt < 0 && t.cur === c && keys[merchant(t.desc)]);
  const months = [];
  if(rows.length){
    const t0 = new Date(Math.min.apply(null, rows.map(t => t.date.getTime())));
    const a0 = new Date(t0.getFullYear(), t0.getMonth(), 1);
    const c0 = new Date(TX.today.getFullYear(), TX.today.getMonth(), 1);
    const n = Math.min(12, Math.max(1, (c0.getFullYear() - a0.getFullYear()) * 12 + (c0.getMonth() - a0.getMonth()) + 1));
    for(let i = n - 1; i >= 0; i--){
      const a = new Date(c0.getFullYear(), c0.getMonth() - i, 1);
      const b = new Date(c0.getFullYear(), c0.getMonth() - i + 1, 1);
      const v = rows.filter(t => t.date >= a && t.date <= (i === 0 ? TX.today : new Date(b.getTime() - 1)))
        .reduce((x, y) => x - y.amt, 0);
      months.push({ a, v, partial: i === 0 });
    }
  }
  return months;
}

/**
 * The trend, as a slope rather than a picture: is recurring spend going up
 * or down, and by how much month over month.
 *
 * The chart draws the series; this says what it means. Asking "is it trending
 * up" of a picture is asking a human to eyeball it. Asking it of the numbers
 * the picture was drawn from is not.
 *
 * @param {string} [cur]
 */
function trend(cur){
  const months = monthlySeries(cur);
  const complete = months.filter(m => !m.partial);
  const last = complete.length ? complete[complete.length - 1] : null;
  const prev = complete.length > 1 ? complete[complete.length - 2] : null;
  const delta = last && prev && prev.v ? (last.v - prev.v) / prev.v : null;
  const direction = delta === null ? 'flat' : (delta > 0.02 ? 'up' : (delta < -0.02 ? 'down' : 'flat'));
  return {
    cur: cur || TX.cur,
    series: months.map(m => ({ month: m.a, amount: m.v, partial: m.partial })),
    count: months.length,
    last,
    prev,
    delta,
    direction,
    /* A 3-month average is the difference between "February was expensive"
       and "it is getting expensive". One month is noise; three is a trend. */
    average3: complete.length >= 3 ? median(complete.slice(-3).map(m => m.v)) : null,
    median: complete.length ? median(complete.map(m => m.v)) : null,
    spread: complete.length >= 2 ? Math.max.apply(null, complete.map(m => m.v)) - Math.min.apply(null, complete.map(m => m.v)) : null
  };
}

/**
 * One category, the way the drill-down shows it.
 *
 * @param {string} cat
 */
function category(cat){
  const all = TX.txns.filter(t => t.cat === cat);
  if(!all.length) return null;
  const spend = all.filter(t => t.amt < 0);
  const income = all.filter(t => t.amt > 0);
  const total = -sum(spend.map(t => t.amt));
  const cur = spend[0] ? spend[0].cur : (income[0] ? income[0].cur : TX.cur);
  const sorted = spend.slice().sort((a, b) => a.amt - b.amt);
  const last30 = all.filter(t => t.date > new Date(TX.today.getTime() - 29 * 864e5) && t.amt < 0);
  const prev30 = all.filter(t => t.date <= new Date(TX.today.getTime() - 29 * 864e5) && t.date > new Date(TX.today.getTime() - 59 * 864e5) && t.amt < 0);
  const t30 = -sum(last30.map(t => t.amt));
  const p30 = -sum(prev30.map(t => t.amt));
  /* Ninety days of daily spend, which is what the little bar strip in the
     drill-down draws. Computed here so the agent can name the expensive day
     instead of only the total. */
  const s = new Date(TX.today); s.setDate(s.getDate() - 89);
  const days = new Array(90).fill(0);
  spend.forEach(t => { const i = Math.round((dkey(t.date) - dkey(s)) / 864e5); if(i >= 0 && i < 90) days[i] -= t.amt; });
  const busiest = days.indexOf(Math.max.apply(null, days));
  return {
    cat,
    cur,
    total,
    moves: spend.length,
    incomeMoves: income.length,
    perMove: spend.length ? total / spend.length : 0,
    biggest: sorted[0] ? { desc: sorted[0].desc, amount: -sorted[0].amt, date: sorted[0].date, acct: sorted[0].acct } : null,
    last30: t30,
    prev30: p30,
    delta30: p30 ? (t30 - p30) / p30 : null,
    days,
    busiestDay: busiest >= 0 && days[busiest] > 0
      ? { date: new Date(s.getTime() + busiest * 864e5), amount: days[busiest] }
      : null,
    /* The merchants behind the category, so "dónde se me va" has an answer. */
    merchants: (function(){
      const g = {};
      spend.forEach(t => { const k = merchant(t.desc) || t.desc; g[k] = (g[k] || 0) - t.amt; });
      return Object.keys(g).map(k => ({ merchant: k, amount: g[k], share: total ? g[k] / total : 0 }))
        .sort((a, b) => b.amount - a.amount).slice(0, 6);
    })()
  };
}

/**
 * The fixed-cost picture Órbita is built on.
 *
 * @param {string} [cur]
 */
function fixedCosts(cur){
  const c = cur || TX.cur;
  const all = recurrences();
  const rec = all.filter(r => r.cur === c);
  const monthly = sum(rec.map(r => r.monthly));
  const an = analyse(30, c);
  return {
    cur: c,
    count: rec.length,
    monthly,
    median: rec.length ? median(rec.map(r => r.monthly)) : 0,
    shareOfSpend: an.spend ? monthly / an.spend : 0,
    newCount: rec.filter(r => (TX.today - r.first) / 864e5 < 60).length,
    heavyCount: rec.length ? rec.filter(r => r.monthly > median(rec.map(x => x.monthly)) * 1.6).length : 0,
    byCurrency: all.reduce((acc, r) => {
      acc[r.cur] = (acc[r.cur] || 0) + 1;
      return acc;
    }, {}),
    /* The rows themselves, not a copy. This panel and the agent are handed
       the same objects `recurrences()` produced, so there is no second
       place where a field can be renamed, re-derived or quietly dropped —
       which is exactly how `first` went missing once already. */
    items: rec
  };
}

/**
 * Group any set of rows by any field, with totals both ways.
 *
 * This is the answer to "en qué gastaste más" and "por cuenta", and it is
 * the same arithmetic `analyse()` already performs for the category column —
 * reached through one function, so the agent cannot report a total that
 * disagrees with the panel above it.
 *
 * @param {any[]} rows
 * @param {string} key one of: cat, acct, cur, desc, month, date, sign
 */
function group(rows, key){
  const g = new Map();
  for(const t of rows){
    let k;
    if(key === 'month') k = t.date.getFullYear() + '-' + String(t.date.getMonth() + 1).padStart(2, '0');
    else if(key === 'sign') k = t.amt > 0 ? 'income' : 'spend';
    else k = String(t[key]);
    let b = g.get(k);
    if(!b){ b = { key: k, count: 0, income: 0, spend: 0, net: 0 }; g.set(k, b); }
    b.count++;
    if(t.amt > 0) b.income += t.amt; else b.spend -= t.amt;
    b.net += t.amt;
  }
  const out = Array.from(g.values());
  const totalSpend = sum(out.map(b => b.spend));
  out.forEach(b => { b.share = totalSpend ? b.spend / totalSpend : 0; });
  /* Descending by spend, because "where did the money go" has no answer that
     is not ordered. Income-only groups would sort by spend = 0 and shuffle. */
  out.sort((a, b) => b.spend - a.spend || b.income - a.income);
  return out;
}

/**
 * The headline reading: the one number, and why.
 *
 * @param {ReturnType<typeof analyse>} an
 */
function verdict(an){
  const rec = recurrences().filter(r => r.cur === an.cur);
  return {
    cur: an.cur,
    days: an.days,
    from: an.first,
    to: an.last,
    income: an.income,
    spend: an.spend,
    net: an.net,
    burn: an.burn,
    equilibrium: an.eq,
    excess: an.excess,
    moves: an.n,
    tone: an.income === 0 ? 'flat' : (an.net < 0 ? 'neg' : 'pos'),
    /* The gap, expressed as the daily cut that would close it. A deficit is
       not actionable until you know what a day of it costs. */
    dailyGap: an.excess > 0 ? an.excess : 0,
    /* A month projects off the daily numbers; a 5-month window does not, and
       pretending otherwise is how a 150-day window invents a "monthly" figure
       that never happened. */
    projectsMonthly: an.days <= 31,
    fixedMonthly: rec.length ? sum(rec.map(r => r.monthly)) : 0,
    recurringCount: rec.length
  };
}

export {
  category, concentration, dailySpend, fixedCosts, flow, group,
  monthlySeries, paretoCount, trend, verdict
};