import { analyse, filterRows, recurrences } from '../../data/analytics.js';
import { concentration, dailySpend, flow, monthlySeries, trend, verdict } from '../../data/facts.js';
import { TX } from '../../data/state.js';
import { AN } from '../../views/pulso.js';
import { FILT } from '../../views/registro.js';
import { isoDay } from '../../format.js';

/* ================================================================
   CONTENT — what each region is actually showing, right now
   ------------------------------------------------------------
   `describe_target` used to return a rectangle: where it is, how big,
   what is near it. Enough to point at a thing. Not enough to talk
   about it, which is why the agent could circle the concentration
   rings and then have nothing to say except "este es el gráfico de
   concentración".

   The obvious fix — scrape the DOM — is wrong here. A canvas has no
   text; a chart's meaning is its geometry, not its markup. So instead
   of reading what the screen happens to have written, this registry
   asks the same functions the renderer asked. `pulso-rings` resolves
   to `concentration(AN)`, which is the object the rings were built
   from this frame. The agent is not told what the picture looks like;
   it is handed the picture's numbers.

   Two consequences worth stating:

   - The reading and the panel cannot disagree, because there is one
     value. If the rings ever showed a different number, the bug would
     be in the renderer, not in a reconciliation this file invented.
   - A region with no entry is a region with no data, and it says so
     rather than returning an empty object the model would describe as
     "sin información" — a phrase that reads like a failure of the
     product when it is only a control with no number to hold.
   ================================================================ */

/**
 * The analysis the panel is drawing. `AN` is the live binding the view
 * assigns during its own render, so this is the same object the rings
 * used — not a second analysis that happens to agree. The fallback only
 * covers a region being described before its view has rendered.
 */
function analysis(){
  return AN || analyse(TX.days, TX.cur);
}

/**
 * The rows the table is showing. Same reasoning: `FILT` is what
 * `renderRegistro` filtered, so the agent quoting "42 filas" is quoting
 * the table's own count.
 */
function shownRows(){
  return filterRows(FILT);
}

/** A short, bounded sample — enough to identify rows, not to page them all. */
function sample(rows, n){
  return rows.slice(0, n || 5).map(t => ({
    date: isoDay(t.date),
    desc: t.desc, cat: t.cat, acct: t.acct,
    amount: t.amt, cur: t.cur
  }));
}

/**
 * id → a function returning what that region shows.
 *
 * @type {Record<string, () => any>}
 */
const CONTENT = {
  /* ---- Pulso: the verdict ---- */
  'pulso-verdict': () => ({ shows:'el veredicto del período', verdict: verdict(analysis()) }),

  /* ---- Pulso: the concentration rings ---- */
  'pulso-rings': () => ({ shows:'la concentración del gasto por categoría', concentration: concentration(analysis()) }),
  'rings-core': () => ({ shows:'la categoría que señalás con el puntero', concentration: concentration(analysis()) }),
  'pulso-rings-facts': () => ({ shows:'las dos consecuencias de la concentración', concentration: concentration(analysis()) }),

  /* ---- Pulso: the daily flow chart ---- */
  'pulso-stage': () => {
    const an = analysis();
    const f = flow(an);
    return {
      shows:'el flujo diario: el saldo acumulado arriba y el gasto por día abajo',
      flow: f,
      daily: dailySpend(an)
    };
  },

  /* ---- Pulso: the lever and its projection ---- */
  'pulso-lever': () => {
    const an = analysis();
    const rec = recurrences().filter(r => r.cur === an.cur);
    return {
      shows:'la palanca: cuánto recortar por día para que el período cierre en verde',
      verdict: verdict(an)
    };
  },
  'lever-range': () => ({ shows:'el control de la palanca, en pesos por día', verdict: verdict(analysis()) }),

  /* ---- Órbita: the five-month trend ---- */
  'orbita-trend': () => ({
    shows:'la evolución mes a mes',
    trend: trend(TX.cur),
    monthly: monthlySeries(TX.cur)
  }),

  /* ---- Registro: the table ---- */
  'reg-tbl': () => {
    const rows = shownRows();
    return {
      shows:'la tabla de movimientos',
      filter: { q:FILT.q || '', cat:FILT.cat || '', acct:FILT.acct || '' },
      shown: rows.length,
      ofTotal: TX.txns.length,
      sample: sample(rows)
    };
  },
  'reg-density': () => ({ shows:'el cepillo de densidad: qué días del período estás mirando', filter: { from:FILT.from, to:FILT.to } }),
  'reg-drill': () => {
    const rows = shownRows();
    return { shows:'el detalle abierto de una categoría', filter: { cat:FILT.cat || '', acct:FILT.acct || '' }, shown: rows.length, sample: sample(rows, 8) };
  },
  'reg-filters': () => ({ shows:'los filtros activos de la tabla', filter: FILT }),

  /* ---- Chrome: no numbers, but the state is worth knowing ---- */
  'topbar': () => ({
    shows:'la barra superior',
    state: { view:TX.view, currency:TX.cur, days:TX.days, loaded:TX.loaded, source:TX.source, demo:TX.demo, rows:TX.txns.length, currencies:TX.currencies.slice() }
  })
};

/**
 * What a region shows, or null when it shows no data.
 *
 * @param {string} id
 * @returns {any}
 */
function contentOf(id){
  const f = CONTENT[id];
  if(!f) return null;
  try{ return f(); }
  catch(e){ return { error:String((e && e.message) || e) }; }
}

const CONTENT_IDS = Object.keys(CONTENT);

export { CONTENT, CONTENT_IDS, contentOf };