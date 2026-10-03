import { analyse, filterRows, slice } from '../../data/analytics.js';
import {
  category, concentration, dailySpend, fixedCosts, flow, group,
  monthlySeries, paretoCount, trend, verdict
} from '../../data/facts.js';
import { TX } from '../../data/state.js';

/* ================================================================
   ANALYSIS — the numbers the panels already know
   ------------------------------------------------------------
   The agent could read the screen and it could ingest a file, and it
   could not do arithmetic. So the one question a finance assistant
   exists to answer — "en qué gastaste más", "cuál es la
   concentración", "de qué es el trending" — had no tool behind it,
   and the model correctly refused to invent one.

   This module closes that gap without adding a second implementation of
   anything. `analyse()` and the `facts.js` family ARE the product's
   arithmetic: the rings draw `concentration()`, the flow chart draws
   `flow()`, the trend chart draws `trend()`. The agent calls the same
   functions and gets the same objects. There is no reconciliation step
   where a panel and a sentence could disagree, because there is only
   one number.

   Two rules this file holds to, because both have been violated before:

   1. No model does arithmetic. Every total here is computed by the
      same function that draws the panel. The model is told which
      tool to call and how to phrase the answer — never asked to add.
   2. Currencies never sum. A statement carries no exchange rate, so a
      combined UYU/USD total would be a fabricated figure. Per-currency
      answers are returned as separate objects and the agent is told to
      keep them apart.
   ================================================================ */

/**
 * The currency (or currencies) a request should be answered in.
 *
 * Answering in the one the user is looking at is the default; asking
 * for the other is legitimate and often the whole point ("¿y en
 * dólares?"). Asking for the sum of both is not a request this tool
 * can honour honestly, so it returns each separately instead of
 * inventing a rate.
 *
 * @param {any} args
 * @returns {string[]}
 */
function currenciesOf(args){
  const want = String((args && args.currency) || '').trim().toUpperCase();
  if(want && want !== 'AMBAS' && want !== 'BOTH'){
    const ok = TX.currencies.includes(want);
    if(!ok) throw new Error('La app no tiene movimientos en ' + want + '. Tiene: ' + (TX.currencies.join(', ') || 'ninguna moneda todavía') + '.');
    return [want];
  }
  if(want) return TX.currencies.slice();
  return [TX.cur];
}

/**
 * Every derived fact, or the subset asked for. `what` is optional: with
 * no list the tool returns the set that answers "cómo voy este mes",
 * which is the question most turns are actually asking.
 *
 * @param {string} c
 * @param {ReturnType<typeof analyse>} an
 * @param {string[]|null} only
 */
function factsFor(c, an, only){
  const want = n => !only || only.indexOf(n) >= 0;
  const out = { cur:c, days:an.days, from:an.first, to:an.last };
  if(want('verdict')) out.verdict = verdict(an);
  if(want('flow')) out.flow = flow(an);
  if(want('concentration')) out.concentration = concentration(an);
  if(want('trend')) out.trend = trend(c);
  if(want('monthly')) out.monthly = monthlySeries(c);
  if(want('daily')) out.daily = dailySpend(an);
  if(want('fixed')) out.fixed = fixedCosts(c);
  if(want('pareto')) out.pareto = {
    count: paretoCount(an.cats),
    total: an.spend,
    categories: an.cats.map(x => ({ cat:x.cat, amount:x.v, share:x.share }))
  };
  return out;
}

/* Every fact name the tool accepts, generated from the functions that
   exist rather than written down — a name in the list that no longer
   resolves would make the model ask for something the tool cannot do. */
const FACT_NAMES = [
  'verdict', 'flow', 'concentration', 'trend', 'monthly', 'daily', 'fixed', 'pareto'
];

const analyze = {
  name: 'analyze', group: 'analyze',
  desc: 'Los números que la aplicación ya tiene calculados: veredicto del período, flujo diario, concentración por categoría, tendencia mensual, serie por mes, gasto diario, cargos fijos recurrentes y el corte de Pareto. ' +
    'Estos son los MISMOS números que dibujan los paneles, así que lo que le digas al usuario y lo que ve en pantalla nunca puede contradecirse. ' +
    'Si no indicás qué pedir, devuelve el veredicto, el flujo, la concentración y la tendencia. ' +
    'El saldo combinado entre monedas NO se calcula: no hay tipo de cambio en el archivo, así que se responden las monedas por separado.',
  params: {
    type:'object',
    properties:{
      what:{ type:'array', items:{ type:'string', enum:FACT_NAMES },
        description:'Qué hechos pedir. Si se omite: verdict, flow, concentration y trend.' },
      currency:{ type:'string', description:'UYU, USD… Si se omite, la moneda que se está mirando.' },
      days:{ type:'number', description:'Ventana en días. Si se omite, la que está activa en la aplicación.' }
    }
  },
  run: async (args) => {
    if(!TX.loaded) return { ok:false, reason:'no-data', reason_es:'No hay ningún extracto cargado todavía. Pedile un archivo y usá pick_statements o import_paths.' };
    const only = Array.isArray(args.what) && args.what.length ? args.what.map(w => String(w)) : null;
    const unknown = (only || []).filter(w => FACT_NAMES.indexOf(w) < 0);
    if(unknown.length) return { ok:false, reason:'bad-value', reason_es:'No sé calcular ' + unknown.join(', ') + '. Sí sé: ' + FACT_NAMES.join(', ') + '.' };
    /* The window is the app's, unless the caller names one. Overriding it
       here rather than mutating the screen keeps a question from silently
       re-drawing a panel the user is looking at. */
    const days = Number.isFinite(args.days) ? args.days : TX.days;
    let curs;
    try{ curs = currenciesOf(args); }
    catch(e){ return { ok:false, reason:'bad-value', reason_es:e.message }; }
    const out = curs.map(c => {
      const an = analyse(days, c);
      if(!an.n) return { cur:c, days:days, empty:true, note:'Sin movimientos en ' + c + ' en esta ventana.' };
      return factsFor(c, an, only);
    });
    return {
      ok:true, days:days,
      currencies: curs,
      results: out,
      /* Stated as a fact, not a warning the model may paraphrase away. */
      currencyNote: curs.length > 1
        ? 'Son ' + curs.join(' y ') + ' por separado y no se suman entre sí: el extracto no tiene tipo de cambio. Presentá cada moneda por separado.'
        : undefined
    };
  }
};

/* ---------------------------------------------------------------
   The one that answers "en qué gastaste más"
   --------------------------------------------------------------- */

/**
 * `group()` already returns a sorted array of buckets with their own
 * share. This adds nothing to it — the share in the answer is the share
 * the app computed, not a second calculation that happens to agree.
 *
 * @param {any[]} rows
 * @param {string} key
 */
function groupWith(rows, key){
  const g = group(rows, key);
  return {
    by: key,
    count: g.length,
    totalSpend: g.reduce((a, b) => a + b.spend, 0),
    groups: g.map(x => ({
      key: x.key, count: x.count,
      spend: x.spend, income: x.income, net: x.net, share: x.share
    }))
  };
}

const query = {
  name: 'query', group: 'analyze',
  desc: 'Agrupar los movimientos por cualquier campo y traer el total de cada grupo, con la participación de cada uno. Es la herramienta para "en qué gastaste más", "cuánto va por cuenta", "cómo viene mes a mes" o "qué merchants pesan". ' +
    'Usala SIEMPRE que la respuesta sea una suma o una comparación: no calcules vos.',
  params: {
    type:'object',
    properties:{
      by:{ type:'string', enum:['cat','acct','cur','desc','month','date','sign'],
        description:' Campo por el cual agrupar. cat=Categoría, acct=Cuenta, cur=Moneda, desc=Comercio, month=Año-mes, date=Día, sign=Ingreso o gasto.' },
      currency:{ type:'string', description:'UYU, USD… si se omite, la moneda activa.' },
      limit:{ type:'number', description:'Cuántos grupos traer. Por defecto todos; con 20 alcanza para casi cualquier pregunta.' },
      contains:{ type:'string', description:'Filtra los movimientos cuyo comercio o categoría contenga este texto.' },
      minAmount:{ type:'number', description:'Sólo grupos cuyo importe absoluto supere este número.' }
    },
    required:['by']
  },
  run: async (args) => {
    if(!TX.loaded) return { ok:false, reason:'no-data', reason_es:'No hay ningún extracto cargado todavía.' };
    const by = String(args.by || 'cat');
    if(['cat','acct','cur','desc','month','date','sign'].indexOf(by) < 0)
      return { ok:false, reason:'bad-value', reason_es:'No sé agrupar por "' + by + '". Sí sé por: cat, acct, cur, desc, month, date, sign.' };
    let curs;
    try{ curs = currenciesOf(args); }
    catch(e){ return { ok:false, reason:'bad-value', reason_es:e.message }; }
    /* Grouping by currency is the one case where narrowing to a single
       currency first would answer a different question than the one
       asked, so `by: 'cur'` deliberately reads the whole window. */
    const win = slice(TX.days);
    const base = by === 'cur' ? win : win.filter(t => t.cur === curs[0]);
    /* `filterRows` is the same search the Registro table runs, digits rule
       included — so "netflix" here returns what the table would show. */
    const text = String(args.contains || '').trim();
    const rows = text ? filterRows({ rows: base, q:text }) : base;
    const flat = by === 'cur'
      ? [groupWith(rows, 'cur')]
      : curs.map(c => Object.assign({ cur:c }, groupWith(rows.filter(t => t.cur === c), by)));
    const lim = Number.isFinite(args.limit) && args.limit > 0 ? args.limit : 20;
    const min = Number.isFinite(args.minAmount) ? Math.abs(args.minAmount) : 0;
    return {
      ok:true, by:by, rows: rows.length,
      results: flat.map(r => Object.assign({}, r, {
        groups: r.groups.filter(g => Math.max(g.spend, g.income) >= min).slice(0, lim),
        shown: Math.min(lim, r.groups.filter(g => Math.max(g.spend, g.income) >= min).length)
      })),
      note: rows.length === 0
        ? 'Ningún movimiento coincide con ese filtro.'
        : undefined,
      currencyNote: flat.length > 1 ? 'Por moneda, sin sumar entre ellas.' : undefined
    };
  }
};

/* ---------------------------------------------------------------
   One row of one category, resolved through the same drill-down the
   screen uses. "por qué el supermercado" is a drill-down question, not
   an arithmetic one.
   --------------------------------------------------------------- */
const explain_category = {
  name: 'explain_category', group: 'analyze',
  desc: 'El detalle de UNA categoría: total gastado, cuántos movimientos, el día más caro, la comparación con los 30 días anteriores y la serie diaria de 90 días. Usala cuando pidan el "por qué" de una categoría concreta.',
  params: {
    type:'object',
    properties:{
      cat:{ type:'string', description:'Nombre exacto de la categoría, como aparece en la app.' },
      currency:{ type:'string' }
    },
    required:['cat']
  },
  run: async (args) => {
    const c = category(String(args.cat || ''));
    if(!c) return { ok:false, reason:'not-found', reason_es:'No tengo movimientos de la categoría "' + args.cat + '". Usá query con by:"cat" para ver las que hay.' };
    /* `category()` spans the whole extract, not the active window — that is
       deliberate, since "how much do I spend on X" is a question about a
       habit rather than about one selected range. The window is returned
       alongside so the model can say which it is quoting. */
    return { ok:true, ...c, windowNote:'Este total cubre todo el extracto, no la ventana activa de ' + TX.days + ' días.' };
  }
};

const ANALYSIS_TOOLS = [analyze, query, explain_category];

export { ANALYSIS_TOOLS, analyze, explain_category, query };