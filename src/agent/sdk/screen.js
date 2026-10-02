import { VLAB, VIEWS } from '../places.js';
import { liveRegions, score } from '../resolve.js';
import { go } from '../../app/nav.js';
import { open as settingsOpen, SCHEMA, set_ } from '../../app/settings.js';
import { setCurrency, setRange } from '../../app/wire.js';
import { TX } from '../../data/state.js';
import { norm } from '../../format.js';
import { Spot } from '../../spot/spot.js';
/* AGENT/SDK/SCREEN */

/* ================================================================
   THE SCREEN, AS A FRAMEWORK
   ------------------------------------------------------------
   Nothing in this file knows the names of Aurora Veil's regions.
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
 * Everything addressable on the current screen, described from the DOM.
 *
 * `hidden` regions are included but marked, because the honest answer to
 * "where is the filters panel" when the drawer is shut is "behind this
 * control", not silence.
 */
function inventory(){
  const out = [];
  for(const r of liveRegions()){
    const el = r.el;
    const rect = el.getBoundingClientRect();
    const tag = el.tagName.toLowerCase();
    const label = r.label || el.getAttribute('aria-label') || '';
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
    const s = score(hay, tokens) + (r.nav ? 2 : 0) + (r.hidden ? 0 : 1);
    return { r, s };
  }).filter(x => x.s > 6).sort((a, b) => b.s - a.s);
  return {
    total: scored.length,
    view: TX.view,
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
  return Object.assign({}, r, {
    ok: true,
    neighbours: near,
    boxPx: { w: Math.round(rect.width), h: Math.round(rect.height) },
    noteBudget: Math.round(Math.min(420, Math.max(180, rect.width))),
    figure: r.kind === 'gráfico' || /stage|rings|flow|pareto|dens|trend/.test(id)
  });
}

/**
 * The halo. One element, several, or a guided sequence.
 *
 * @param {{ids: string[], mode?: string, note?: string, label?: string, steps?: any[], view?: string, alt?: string[]}} args
 */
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
    if(!steps.length) return { ok:false, reason:'no-steps' };
    const started = Spot.start({ steps: steps, bar: steps.length + ' pasos' });
    return { ok: started, mode: 'tour', steps: steps.length, live: Spot.live };
  }
  const ids = (args.ids || args.targets || []).filter(Boolean);
  if(!ids.length) return { ok:false, reason:'no-targets' };
  if(args.view && args.view !== TX.view) go(args.view);
  const started = Spot.start({
    targets: ids,
    alt: (args.alt || []).filter(Boolean),
    label: args.label || '',
    note: args.note || ''
  });
  /* `ok:false` here is not a failure of the tool — it is the tool reporting
     that the region it was given is not on the screen, which is exactly what
     the model needs in order to say something true instead of pretending. */
  return { ok: started, mode: ids.length > 1 ? 'group' : 'single', ids: ids, live: Spot.live };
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
  const map = { '7':7, '7d':7, '7 d':7, '30':30, '30d':30, '30 d':30, '90':90, '90d':90, '90 d':90, '150':150, '5m':150, '5 m':150, '5 meses':150, 'cinco meses':150, 'mes':30, 'month':30 };
  const d = map[raw];
  if(d === undefined) return { ok:false, reason:'unknown-range', available:['7','30','90','5m'] };
  const res = setRange(d);
  if(!res.ok) return res;
  return Object.assign({}, res, { label: d === 150 ? 'cinco meses' : d + ' días' });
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
