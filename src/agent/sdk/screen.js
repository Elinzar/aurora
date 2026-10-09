import { VLAB, VIEWS } from '../places.js';
import { score } from '../resolve.js';
import { go } from '../../app/nav.js';
import { intakeOpen } from '../../app/intake.js';
import { open as settingsOpen, SCHEMA, set_ } from '../../app/settings.js';
import { setCurrency, setDateRange, setRange } from '../../app/wire.js';
import { TX } from '../../data/state.js';
import { windowStart } from '../../data/analytics.js';
import { daySpan, isoDay, norm } from '../../format.js';
import { Spot } from '../../spot/spot.js';
import { contentOf } from './content.js';
/* AGENT/SDK/SCREEN */

/* ================================================================
   THE SCREEN, AS A FRAMEWORK
   ------------------------------------------------------------
   Nothing in this file knows the names of Aurora's regions.
   It enumerates whatever the markup has marked with data-od-id,
   reads each one's own text and role, and hands the model a searchable
   list.

   That is the difference between an agent that can guide someone
   through this product and one that can point at six hard-coded
   rectangles. A hard-coded list is correct until the third view
   exists; an enumerating one is correct because the product already
   declares its own addressable parts.
   ================================================================ */

const ROLE_NAME = {
  button:'botón', input:'campo de texto', select:'desplegable', a:'enlace',
  canvas:'gráfico', section:'sección', table:'tabla', h1:'título', h2:'título',
  nav:'navegación', aside:'panel'
};

/**
 * Everything the product has declared addressable, on every view.
 *
 * `liveRegions()` is what the deterministic agent may point at, and it
 * deliberately drops anything with no box — a region on an inactive view is
 * `display:none` and measures 0. That is right for pointing and wrong for
 * LOOKING: asked "where are the rings" from Órbita, it returned nothing,
 * so the model had to guess or say it did not know about a panel that has
 * been on screen the whole time.
 *
 * So the registry enumerates the same markup without the on-screen filter,
 * marks what cannot be seen yet, and keeps the view each region belongs to.
 * `highlight` navigates first, so a target on another screen is one
 * `view:` argument away rather than invisible.
 */
function declaredRegions(){
  const out = [];
  document.querySelectorAll('[data-od-id]').forEach(el => {
    if(!el.id) return;
    const sec = el.closest('.view');
    const view = sec && sec.id ? sec.id.replace('view-', '') : TX.view;
    out.push({
      id: el.id, el, view,
      label: (el.getAttribute('data-od-label') || el.getAttribute('aria-label') || '').trim().slice(0, 140)
    });
  });
  return out;
}

/**
 * Everything addressable, described from the DOM.
 *
 * `hidden` regions are included but marked, because the honest answer to
 * "where is the filters panel" when the drawer is shut is "behind this
 * control", not silence.
 */
function inventory(){
  const out = [];
  const closedDrawer = !intakeOpen;
  for(const r of declaredRegions()){
    const el = r.el;
    /* A closed drawer is not part of the product right now: offering to
       point at it is offering to point at nothing. */
    if(closedDrawer && el.closest('#intake')) continue;
    const rect = el.getBoundingClientRect();
    const tag = el.tagName.toLowerCase();
    const label = r.label;
    /* The text a human reads is the text of the region itself, not of its
       wrapper's children: a section's textContent is the whole screen. */
    const own = Array.from(el.childNodes)
      .filter(n => n.nodeType === 3)
      .map(n => String(n.textContent || '').trim())
      .join(' ')
      .trim();
    const text = (own || el.getAttribute('data-od-label') || '').slice(0, 120);
    const box = { w: Math.round(rect.width), h: Math.round(rect.height) };
    out.push({
      id: r.id,
      view: r.view,
      viewName: VLAB[r.view] || r.view,
      kind: ROLE_NAME[tag] || tag,
      interactive: tag === 'button' || tag === 'input' || tag === 'select' || tag === 'a' || el.hasAttribute('tabindex'),
      label: label.slice(0, 80),
      text: text,
      size: box,
      /* A region the user cannot see right now. The model needs this: it is
         the difference between saying "it's in the drawer" and saying
         "there it is" about something that isn't there. */
      hidden: rect.width < 2 || rect.height < 2,
      /* And which screen it is on, when it is not this one — so the answer
         to "where are the rings" from Órbita is "on Pulso", with a view to
         travel to, rather than nothing at all. */
      offView: r.view !== TX.view,
      nav: !!el.closest('.rail, #topbar, .console__head')
    });
  }
  return out;
}

/**
 * Semantic search across every registered region.
 *
 * @param {{query?: string, view?: string, limit?: number}} args
 */
function find_targets(args){
  args = args || {};
  const q = norm(String(args.query || ''));
  const all = inventory();
  const limit = Math.min(60, Math.max(1, Number(args.limit) || 20));
  let pool = all;
  if(args.view) pool = pool.filter(r => r.view === args.view);
  if(!q){
    /* No query is a browse, not a failure: the model is looking at the
       screen and deciding what is on it. */
    return { total: pool.length, regions: pool.slice(0, limit), view: TX.view };
  }
  const tokens = q.split(/\s+/).filter(w => w.length > 1);
  if(!tokens.length) return { total: pool.length, regions: pool.slice(0, limit), view: TX.view };
  const scored = pool.map(r => {
    /* Every string a human could have searched for. The id is included on
       purpose: "pulso-rings" and "los anillos" are the same target and the
       model should not have to know which vocabulary the markup uses. */
    const hay = norm([r.id, r.label, r.text, r.kind, r.viewName].filter(Boolean).join(' '));
    /* The id is scored SEPARATELY, and it is not cosmetic.
       `score` pays 12 for a whole word, 9 for a substring and 5 for an
       inflection — and the cut is `> 6`, so a query that only matches by
       inflection was silently discarded. "anillos" found the rings because
       the rendered readout happens to contain that word, while "rings",
       which is literally in the id, found nothing at all. An id that
       contains the query is the strongest thing a region says about itself. */
    const inId = Math.round(score(' ' + norm(r.id) + ' ', tokens) * 0.75);
    /* A region on another screen is a weaker hit than one you can already
       see, but never zero: the model can navigate there and then point. */
    const s = score(hay, tokens) + inId + (r.nav ? 2 : 0) + (r.hidden ? 0 : 1);
    return { r, s };
  }).filter(x => x.s > 6).sort((a, b) => b.s - a.s);
  return {
    total: scored.length,
    /* Which screen these results came from — the filter that was applied,
       not whatever happens to be on screen now. The field used to report
       `TX.view` regardless, so asking for Órbita and getting Órbita's
       regions back under a heading that said "pulso" is exactly the kind of
       contradiction that makes a model second-guess a correct answer. */
    view: args.view || TX.view,
    filtered: args.view || null,
    regions: scored.slice(0, limit).map(x => x.r),
    /* When nothing matched, hand back what IS on screen rather than an empty
       array: a model that can see the list can still answer. */
    fallback: scored.length ? null : pool.slice(0, limit)
  };
}

/**
 * What one element is, closely enough to write a note that fits its box.
 *
 * @param {{id: string}} args
 */
function describe_target(args){
  const id = String((args && args.id) || '');
  const r = inventory().find(x => x.id === id);
  if(!r) return { ok:false, reason:'not-found', id:id, hint:'Usá find_targets para ver qué hay.' };
  const el = document.getElementById(id);
  const rect = el.getBoundingClientRect();
  /* Neighbours inside the same view, so the model can say "está justo debajo
     de la curva" instead of only "está en Pulso". */
  const near = inventory()
    .filter(x => x.id !== id && x.view === r.view)
    .map(x => {
      const b = document.getElementById(x.id).getBoundingClientRect();
      return { id:x.id, d: Math.round(Math.hypot(b.left - rect.left, b.top - rect.top)) };
    })
    .sort((a, b) => a.d - b.d)
    .slice(0, 4)
    .map(x => x.id);
  /* The note rides on a leader outside the halo, so its own width is a
     constraint the model needs to know about before it writes prose. */
  const out = Object.assign({}, r, {
    ok: true,
    neighbours: near,
    boxPx: { w: Math.round(rect.width), h: Math.round(rect.height) },
    noteBudget: Math.round(Math.min(420, Math.max(180, rect.width))),
    figure: r.kind === 'gráfico' || /stage|rings|flow|pareto|dens|trend/.test(id)
  });
  /* What it SHOWS, not just where it is. For a panel that is the object
     the renderer drew from; for anything else it is the element's own
     text, so a heading or a filter chip can be quoted rather than
     guessed at. A canvas has no text to read, which is the whole reason
     the content registry exists. */
  const shown = contentOf(id);
  const extra = shown ? { content: shown } : (() => {
    const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
    return txt ? { text: txt.slice(0, 400) } : { content: { shows:'sin datos: es un control, no un panel' } };
  })();
  return Object.assign(out, extra);
}

/**
 * The halo. One element, several, or a guided sequence.
 *
 * @param {{ids: string[], mode?: string, note?: string, label?: string, steps?: any[], view?: string, alt?: string[]}} args
 */
/** @param {any} args */
function highlight(args){
  args = args || {};
  const mode = String(args.mode || 'single');
  if(mode === 'tour'){
    const steps = (args.steps || []).map(s => ({
      targets: (s.ids || s.targets || []).filter(Boolean),
      alt: (s.alt || []).filter(Boolean),
      view: s.view,
      label: s.label || '',
      note: s.note || ''
    })).filter(s => s.targets.length);
    if(!steps.length) return { ok:false, reason:'no-steps', reason_es:'Ninguno de los pasos que pediste tiene un alvo en pantalla. Usá find_targets para ver los ids que sí existen.' };
    const started = Spot.start({ steps: steps, bar: steps.length + ' pasos' });
    return { ok: started, mode: 'tour', steps: steps.length, live: Spot.live };
  }
  const ids = (args.ids || args.targets || []).filter(Boolean);
  if(!ids.length) return { ok:false, reason:'no-targets', reason_es:'No me diste ningún id. Pasame ids:["pulso-rings"] o usá find_targets para buscar lo que quieras señalar.' };
  /* Travel to the target's own screen when the model did not name one.
     `find_targets` hands back regions from every view, and the registry says
     which view each belongs to — so an id found while standing on Órbita
     used to highlight nothing at all unless the model also remembered to
     pass `view`. That is a rule every caller has to know and only the
     product knows, which is the wrong place for it. */
  let view = args.view;
  if(!view){
    const r = inventory().find(x => x.id === ids[0]);
    if(r && r.view !== TX.view) view = r.view;
  }
  if(view && view !== TX.view && VIEWS.includes(view)) go(view);
  const started = Spot.start({
    targets: ids,
    alt: (args.alt || []).filter(Boolean),
    label: args.label || '',
    note: args.note || ''
  });
  /* The `view` argument is now optional: a target found anywhere is travelled
   to automatically. It stays in the schema because a model that knows it
     is on another screen may as well say so. */
  if(!started){
    /* `ok:false` with nothing else is the only silent failure left in the
       screen tools: the model gets a refusal with no reason, no ids, and no
       next step, so it either invents a different id or tells the user
       nothing happened while the halo simply never appeared. Name the ids
       that do not exist and hand back the ones that do. */
    const known = ids.filter(id => !!document.getElementById(id));
    const missing = ids.filter(id => !document.getElementById(id));
    return {
      ok:false, reason:'not-found', ids: ids, missing: missing, resolvable: known,
      reason_es: 'No encounteron ' + (missing.length ? missing.join(', ') : 'ninguno de esos ids') +
        ' en la pantalla. ' + (known.length
          ? 'Estos sí existen: ' + known.join(', ') + '.'
          : '') + 'Usá find_targets con una palabra para buscarlo, o pasame el id exacto.'
    };
  }
  return { ok: true, mode: ids.length > 1 ? 'group' : 'single', ids: ids,
    view: view || TX.view, live: Spot.live };
}

function navigate(args){
  const to = String((args && args.view) || '');
  if(to === 'ajustes'){
    settingsOpen();
    return { ok:true, view:'ajustes', open:true };
  }
  if(VIEWS.indexOf(to) >= 0){
    go(to);
    return { ok:true, view: to, previous: TX.view };
  }
  return { ok:false, reason:'unknown-view', available: VIEWS.concat(['ajustes']) };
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
 * A setting, through the same setter the button calls.
 *
 * Validated against the real schema, because a key that does not exist
 * otherwise returns success and does nothing.
 */
function set_setting(args){
  const key = String((args && args.key) || '');
  /* Negated membership everywhere in this file. The affirmative form
     (`indexOf(x) >= 0`) is one character shorter and has been the source of
     a real precedence bug more than once. */
  const schema = SCHEMA[key];
  if(!schema) return { ok:false, reason:'unknown-setting', available: Object.keys(SCHEMA) };
  const val = args.value;
  if(!schema.opts){ if(typeof val !== 'string') return { ok:false, reason:'bad-value' }; set_(key, val.trim().slice(0,60)); return { ok:true, key, value:val }; }
  const coerced = schema.opts.indexOf(val) >= 0 ? val
    : (typeof schema.def === 'boolean' ? !!val : val);
  if(schema.opts.indexOf(coerced) >= 0) set_(key, coerced);
  else return { ok:false, reason:'bad-value', key:key, value:val, available: schema.opts };
  return { ok:true, key:key, value: coerced };
}

function describe_settings(){
  return Object.keys(SCHEMA).map(k => ({
    key: k,
    value: undefined,
    options: SCHEMA[k].opts
  }));
}

export { ROLE_NAME, describe_settings, describe_target, find_targets, highlight, inventory, navigate, set_currency, set_range, set_setting };
