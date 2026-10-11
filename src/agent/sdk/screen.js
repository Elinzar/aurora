import { VLAB, VIEWS } from '../places.js';
import { score } from '../resolve.js';
import { catalogue } from './surface.js';
import { contentOf } from './content.js';
import { go } from '../../app/nav.js';
import { SCHEMA } from '../../app/settings.js';
import { setCurrency, setDateRange, setRange } from '../../app/wire.js';
import { TX } from '../../data/state.js';
import { windowStart } from '../../data/analytics.js';
import { daySpan, isoDay, norm } from '../../format.js';
/* AGENT/SDK/SCREEN */

/* ================================================================
   LA PANTALLA, COMO LISTA BUSCABLE
   ------------------------------------------------------------
   Este archivo ya no sabe qué regiones existen: se lo pregunta a
   `surface.js`, que enumera lo que el producto declara y todo lo que
   se puede operar. Lo que queda acá es lo único que el agente
   necesita además del inventario: buscarlo por palabras, y decir en
   qué pantalla está y qué hay que abrir para llegar.

   La consecuencia práctica es la que importaba: el agente puede
   hablar de una región que la persona no está mirando —el selector de
   período, una fila de Ajustes, el cajón de la ingesta— y decir el
   paso que la pone en pantalla, en vez de no encontrarla.
   ================================================================ */

/** Qué hay que hacer para llegar, dicho como paso. */
function howTo(entry){
  if(entry.state === 'conditional') return 'Existe, pero la app lo dibuja sólo cuando corresponde: depende de tus datos o de un clic.';
  if(!entry.gate.length) return entry.state === 'visible' ? '' : 'Está en pantalla; si no la ves, desplazá.';
  const parts = entry.gate.map(gate => gate.kind === 'view'
    ? 'voy a ' + (VLAB[gate.surface] || gate.label)
    : 'abro ' + gate.label);
  return 'Para señalarlo, ' + parts.join(' y ') + '.';
}

/** Una región del catálogo, con la forma que el agente ya conoce. */
function regionOf(entry){
  const el = entry.el;
  const own = Array.from(el.childNodes)
    .filter(node => node.nodeType === 3)
    .map(node => String(node.textContent || '').trim())
    .join(' ')
    .trim();
  const text = (own || el.getAttribute('data-od-label') || '').slice(0, 120);
  const isView = VIEWS.indexOf(entry.surface) >= 0;
  return {
    id: entry.id,
    /* `view` conserva su significado histórico —una de las tres vistas de
       lectura— y `surface` dice la verdad completa: ingesta, ajustes, rail,
       barra, agente. */
    view: isView ? entry.surface : TX.view,
    viewName: entry.surfaceLabel,
    surface: entry.surface,
    surfaceLabel: entry.surfaceLabel,
    kind: entry.role,
    interactive: entry.interactive,
    label: entry.label.slice(0, 80),
    text: text,
    size: entry.box,
    state: entry.state,
    hidden: entry.state !== 'visible',
    offView: entry.gate.some(gate => gate.kind === 'view'),
    gate: entry.gate.map(gate => gate.surface),
    how: howTo(entry),
    declared: entry.source === 'declared',
    nav: entry.surface === 'barra' || entry.surface === 'rail' || entry.surface === 'agente'
  };
}

/**
 * Búsqueda semántica sobre todo lo direccionable, en toda pantalla.
 *
 * @param {{query?: string, view?: string, limit?: number}} args
 */
function find_targets(args){
  args = args || {};
  const q = norm(String(args.query || ''));
  const all = catalogue().map(regionOf);
  const limit = Math.min(60, Math.max(1, Number(args.limit) || 20));
  let pool = all;
  if(args.view) pool = pool.filter(r => r.surface === args.view || r.view === args.view);
  if(!q){
    /* Sin consulta es un recorrido, no un fallo: el modelo está mirando la
       pantalla y decidiendo qué hay en ella. */
    return { total: pool.length, regions: pool.slice(0, limit), view: args.view || TX.view, filtered: args.view || null };
  }
  const tokens = q.split(/\s+/).filter(word => word.length > 1);
  if(!tokens.length) return { total: pool.length, regions: pool.slice(0, limit), view: args.view || TX.view, filtered: args.view || null };
  const scored = pool.map(r => {
    /* Cada cadena por la que una persona podría haber buscado. El id va a
       propósito: "pulso-rings" y "los anillos" son el mismo objetivo. */
    const hay = norm([r.id, r.label, r.text, r.kind, r.surfaceLabel].filter(Boolean).join(' '));
    /* El id se puntúa aparte: `score` paga 12 por palabra completa, 9 por
       subcadena y 5 por flexión, y el corte es `> 6`. Un id que contiene la
       consulta es lo más fuerte que una región dice de sí misma. */
    const inId = Math.round(score(' ' + norm(r.id) + ' ', tokens) * 0.75);
    /* Una región que el producto declara es un sujeto; un control es un medio.
       Con el mismo parecido, "señalamé la palanca" tiene que devolver la
       palanca y no un botón del chat que dice lo mismo. */
    const declared = r.declared ? 3 : 0;
    /* Una región en otra pantalla es un acierto más débil que una que ya se
       ve, pero nunca cero: se puede viajar y señalar. */
    const s = score(hay, tokens) + inId + declared + (r.nav ? 2 : 0) + (r.state === 'visible' ? 1 : 0);
    return { r, s };
  }).filter(x => x.s > 6).sort((a, b) => b.s - a.s);
  return {
    total: scored.length,
    /* De qué pantalla salieron estos resultados: el filtro que se aplicó, no
       la que está en pantalla. */
    view: args.view || TX.view,
    filtered: args.view || null,
    regions: scored.slice(0, limit).map(x => x.r),
    /* Cuando nada coincide, se devuelve lo que SÍ hay: un modelo que ve la
       lista todavía puede responder. */
    fallback: scored.length ? null : pool.slice(0, limit)
  };
}

/**
 * Qué muestra una región, además de dónde está.
 *
 * Se conserva porque es la mitad que el inventario no puede dar: un lienzo no
 * tiene texto, y su significado es su geometría. `content.js` le pregunta al
 * renderizador los mismos números que dibujó.
 *
 * @param {string} id
 */
function describe_region(id){
  const entry = catalogue().find(item => item.id === id);
  if(!entry) return { ok:false, reason:'not-found', id };
  const region = regionOf(entry);
  const rect = entry.el.getBoundingClientRect();
  const shown = contentOf(id);
  const extra = shown ? { content: shown } : (() => {
    const txt = (entry.el.innerText || '').replace(/\s+/g, ' ').trim();
    return txt ? { text: txt.slice(0, 400) } : { content: { shows:'sin datos: es un control, no un panel' } };
  })();
  return Object.assign(region, {
    ok: true,
    boxPx: { w: Math.round(rect.width), h: Math.round(rect.height) },
    noteBudget: Math.round(Math.min(420, Math.max(180, rect.width))),
    figure: entry.role === 'gráfico' || /stage|rings|flow|pareto|dens|trend/.test(id)
  }, extra);
}

/**
 * The reading window. `5m` is five calendar months, not 150 days — the
 * difference is the salary on the 4th, which a 150-day window starting on
 * the 6th quietly leaves out.
 */
function set_range(args){
  const raw = String((args && (args.days || args.range)) || '').toLowerCase();
  if(args?.start_date || args?.end_date){
    if(!args.start_date || !args.end_date) return { ok:false, reason:'incomplete-range', reason_es:'Indicá fecha inicial y fecha final.' };
    const result=setDateRange(args.start_date,args.end_date,'custom');
    return result.ok?{...result,label:'rango personalizado',window:'custom',spanDays:result.days}:result;
  }
  if(['all','todo','historial'].includes(raw)){
    const result=setRange('all');
    return result.ok?{...result,label:'todo el historial',window:'all',spanDays:result.days}:result;
  }
  const map = { '7':7, '7d':7, '7 d':7, '30':30, '30d':30, '30 d':30, '90':90, '90d':90, '90 d':90, '150':150, '5m':150, '5 m':150, '5 meses':150, 'cinco meses':150, 'mes':30, 'month':30, '1y':365, '1 año':365, '1 ano':365, '3y':1095, '3 años':1095, '3 anos':1095 };
  const d = map[raw];
  if(d === undefined) return { ok:false, reason:'unknown-range', available:['7','30','90','5m','1y','3y','all','start_date + end_date'] };
  const res = setRange(d);
  if(!res.ok) return res;
  /* `150` is the internal handle, not the window. Five calendar months run
     from the 1st of the month four back, so the span is not 150 days and
     saying "days:150" invited the reading that it was — which is how a
     window starting on the 6th quietly swallowed a salary on the 4th.
     Report the actual boundaries and the real length. */
  const from = windowStart(d, TX.today);
  const to = TX.today;
  return Object.assign({}, res, {
    label: d === 150 ? 'cinco meses' : d === 365 ? 'un año' : d === 1095 ? 'tres años' : d + ' días',
    from: isoDay(from), to: isoDay(to),
    spanDays: daySpan(from, to) + 1,
    /* `days` is the LENGTH OF THE WINDOW, whatever the window is. It used to
       be the internal handle, so "cinco meses" answered `days:150` — the
       exact number the report said was a lie, still there after the fix that
       added `spanDays` beside it. Two fields, one of them wrong, is worse
       than one. `window` keeps the handle for anything that needs it. */
    days: daySpan(from, to) + 1,
    window: d,
    calendar: d === 150
      ? 'Cinco meses calendario: del 1º del mes de hace cuatro meses hasta hoy. No son 150 días fijos.'
      : undefined
  });
}

function set_currency(args){
  const cur = String((args && args.currency) || '').toUpperCase();
  if(cur !== 'UYU' && cur !== 'USD') return { ok:false, reason:'unknown-currency', available: TX.currencies.slice() };
  const res = setCurrency(cur);
  if(!res.ok && res.reason === 'missing-currency'){
    /* The app refusing to sum two currencies is the point, and the reason
       has to travel with the refusal or the model invents a rate. */
    res.explain = 'Tu extracto no tiene movimientos en ' + cur + '. Las monedas no se suman entre sí: el archivo no trae tipo de cambio.';
  }
  return res;
}

/**
 * El catálogo de ajustes, para que el modelo sepa qué existe.
 *
 * No hay acá un `set_setting`: las preferencias se cambian por el camino que
 * ya usa el agente determinista —`doPref` en `answer.js`, que llama al mismo
 * `set_()` que el control—, y tener dos puertas para el mismo cambio era la
 * forma de que una de las dos quedara mintiendo sobre lo que pasó.
 */
function describe_settings(){
  return Object.keys(SCHEMA).map(k => ({
    key: k,
    value: undefined,
    options: SCHEMA[k].opts
  }));
}

export { describe_region, describe_settings, find_targets, set_currency, set_range };
